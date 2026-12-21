-- ==========================================================================
--  017_shipping_method.sql — Phase 2: checkout shipping method selection
--
--  The storefront lets the customer choose between:
--    * post    — Iran Post, adds the admin post_fee to the order total
--                (orders.shipping_method = 'post'); the default and the
--                backward-compatible behaviour for older callers.
--    * alopeyk — Alopeyk courier, pay-on-delivery (orders.shipping_method =
--                'courier'); the courier collects its own fee, so the
--                storefront total carries no post_fee.
--
--  * settings: alopeyk_cities (JSON text array of allowed Tehran-province
--    cities, default ["تهران"] when absent; [] disables Alopeyk everywhere).
--  * alopeyk_cities() / alopeyk_available(province, city): private helpers
--    (revoked from every API role) using brand_name_key for normalisation.
--  * storefront_settings() exposes alopeyk_cities so the checkout can render
--    the selector and degrade safely before this migration is applied.
--  * storefront_place_order() gains p_shipping_method text default 'post'
--    as its 12th argument, validates it server-side, rejects Alopeyk outside
--    the allowed cities, and computes the total with the matching fee.
--  * set_setting() validates/normalises the alopeyk_cities JSON array.
--
--  Additive, idempotent, one transaction. Rollback: 017_..._down.sql.
--  Apply on staging first, then production after a backup.
-- ==========================================================================

begin;

-- ---------------------------------------------------------------- helpers
-- Alopeyk availability: allowed Tehran-province cities come from the
-- `alopeyk_cities` setting (JSON array, default ["تهران"], [] disables it).
-- Location comparison uses brand_name_key (NFKC/lower, Arabic yeh/kaf ->
-- Persian, digits folded, ZWNJ/ZWJ/harakat/whitespace dropped).
create or replace function public.alopeyk_cities()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v text;
  j jsonb;
  v_out jsonb := '[]'::jsonb;
  v_i integer;
  v_name text;
begin
  select value into v from public.settings where key = 'alopeyk_cities';
  if v is null or trim(v) = '' then return '["تهران"]'::jsonb; end if;
  begin
    j := trim(v)::jsonb;
  exception when others then
    return '["تهران"]'::jsonb;
  end;
  if jsonb_typeof(j) <> 'array' then return '["تهران"]'::jsonb; end if;
  for v_i in 0 .. jsonb_array_length(j) - 1 loop
    if jsonb_typeof(j -> v_i) = 'string' then
      v_name := trim((j -> v_i) #>> '{}');
      if v_name <> '' then v_out := v_out || jsonb_build_array(v_name); end if;
    end if;
  end loop;
  return v_out;
end;
$$;

create or replace function public.alopeyk_available(p_province text, p_city text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.brand_name_key(coalesce(p_province, '')) = public.brand_name_key('تهران')
     and public.brand_name_key(coalesce(p_city, '')) <> ''
     and exists (
       select 1
         from jsonb_array_elements(public.alopeyk_cities()) as t(e)
        where jsonb_typeof(e) = 'string'
          and public.brand_name_key(e #>> '{}') = public.brand_name_key(coalesce(p_city, ''))
     );
$$;

revoke all on function public.alopeyk_cities() from public, anon, authenticated, service_role;
revoke all on function public.alopeyk_available(text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- settings RPC
-- The checkout reads alopeyk_cities from storefront_settings().
create or replace function public.storefront_settings()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'post_fee', public.setting_int('post_fee', 190000),
    'bank_name', coalesce((select value from public.settings where key = 'storefront_bank_name'), ''),
    'card_number', coalesce((select value from public.settings where key = 'storefront_card_number'), ''),
    'card_holder', coalesce((select value from public.settings where key = 'storefront_card_holder'), ''),
    'hero_desktop', coalesce((select value from public.settings where key = 'storefront_hero_desktop'), ''),
    'hero_mobile', coalesce((select value from public.settings where key = 'storefront_hero_mobile'), ''),
    'alopeyk_cities', public.alopeyk_cities()
  );
$$;
revoke all on function public.storefront_settings() from public, anon, authenticated, service_role;
grant execute on function public.storefront_settings() to anon, authenticated, service_role;

-- ---------------------------------------------------------------- set_setting
-- Replaces set_setting with the validated alopeyk_cities branch.
create or replace function public.set_setting(p_key text, p_value text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v text := trim(coalesce(p_value, ''));
  v_json jsonb;
  v_out jsonb;
  v_elem jsonb;
  v_i integer;
  v_name text;
  v_key text;
  v_keys text[];
  v_count integer := 0;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_key is null then raise exception 'کلید تنظیم نامعتبر است'; end if;

  if p_key in ('post_fee', 'rounding_step', 'low_stock_threshold') then
    if v !~ '^[0-9]{1,15}$' then raise exception 'مقدار تنظیم باید عدد صحیح باشد'; end if;
  elsif p_key = 'snapp_multiplier' then
    if v !~ '^[0-9]+(\.[0-9]+)?$' or v::numeric <= 0 or v::numeric > 10 then
      raise exception 'ضریب اسنپ‌پی نامعتبر است';
    end if;
  elsif p_key in ('telegram_paused', 'allow_negative_stock') then
    if v not in ('0', '1', 'true', 'false') then raise exception 'مقدار تنظیم نامعتبر است'; end if;
    v := case when v in ('1', 'true') then '1' else '0' end;
  elsif p_key = 'expense_categories' then
    if jsonb_typeof(v::jsonb) <> 'array' then raise exception 'دسته‌های هزینه نامعتبر است'; end if;
  elsif p_key in ('storefront_bank_name', 'storefront_card_holder') then
    if char_length(v) > 80 then raise exception 'حداکثر ۸۰ کاراکتر است'; end if;
  elsif p_key = 'storefront_card_number' then
    if v <> '' and v !~ '^[0-9 \-]{8,40}$' then raise exception 'شماره کارت نامعتبر است'; end if;
  elsif p_key in ('storefront_hero_desktop', 'storefront_hero_mobile') then
    if char_length(v) > 300 or (v <> '' and (v !~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$' or v like '%..%')) then
      raise exception 'نشانی تصویر نامعتبر است';
    end if;
  elsif p_key = 'storefront_hero_interval' then
    if v !~ '^[0-9]{1,2}$' or v::int > 60 then
      raise exception 'فاصله چرخش باید بین ۰ تا ۶۰ ثانیه باشد';
    end if;
    v := v::int::text;
  elsif p_key = 'alopeyk_cities' then
    begin
      v_json := v::jsonb;
    exception when others then
      raise exception 'فهرست شهرهای الوپیک نامعتبر است';
    end;
    if jsonb_typeof(v_json) <> 'array' then
      raise exception 'فهرست شهرهای الوپیک باید آرایه باشد';
    end if;
    if jsonb_array_length(v_json) > 200 then
      raise exception 'حداکثر ۲۰۰ شهر مجاز است';
    end if;
    v_out := '[]'::jsonb;
    v_keys := '{}'::text[];
    for v_i in 0 .. jsonb_array_length(v_json) - 1 loop
      v_elem := v_json -> v_i;
      if jsonb_typeof(v_elem) <> 'string' then
        raise exception 'نام شهر باید متن باشد';
      end if;
      v_name := trim(v_elem #>> '{}');
      if v_name = '' or char_length(v_name) > 80 then
        raise exception 'نام شهر نامعتبر است';
      end if;
      v_key := public.brand_name_key(v_name);
      if v_key = '' then
        raise exception 'نام شهر نامعتبر است';
      end if;
      if v_key = any(v_keys) then continue; end if;
      v_keys := array_append(v_keys, v_key);
      v_out := v_out || jsonb_build_array(v_name);
      v_count := v_count + 1;
    end loop;
    v := v_out::text;
  else
    raise exception 'کلید تنظیم ناشناخته است';
  end if;

  insert into public.settings (key, value) values (p_key, v)
  on conflict (key) do update set value = excluded.value;
end;
$$;

-- ---------------------------------------------------------------- place order (12 args)
-- Replaces the 11-argument storefront_place_order. The new argument is last
-- and defaults to 'post', so existing callers keep working unchanged.
drop function if exists public.storefront_place_order(
  jsonb, text, text, text, text, text, text, text, text, boolean, text);

create or replace function public.storefront_place_order(
  p_items jsonb,
  p_customer text,
  p_phone text,
  p_address text,
  p_postal_code text,
  p_province text default '',
  p_city text default '',
  p_note text default '',
  p_idempotency_key text default null,
  p_terms boolean default false,
  p_discount_code text default '',
  p_shipping_method text default 'post'
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_customer text := trim(coalesce(p_customer, ''));
  v_phone text;
  v_postal text;
  v_province text := trim(coalesce(p_province, ''));
  v_city text := trim(coalesce(p_city, ''));
  v_note text := coalesce(p_note, '');
  v_idem text := nullif(trim(coalesce(p_idempotency_key, '')), '');
  v_discount_code text := trim(coalesce(p_discount_code, ''));
  v_shipping_method text := coalesce(nullif(lower(trim(coalesce(p_shipping_method, ''))), ''), 'post');
  v_db_shipping text;
  v_lines jsonb;
  v_items jsonb := '[]'::jsonb;
  v_sub bigint := 0;
  v_cogs bigint := 0;
  v_discount bigint := 0;
  v_disc jsonb;
  v_disc_id uuid;
  v_disc_code text;
  v_disc_kind text;
  v_disc_value bigint;
  v_ship_fee bigint;
  v_net bigint;
  v_profit bigint;
  v_total bigint;
  v_payout bigint;
  v_snapp_charge bigint;
  v_cash_charge bigint;
  v_snapp_deposit bigint;
  v_snapp_fee bigint;
  v_post_fee bigint;
  v_mult numeric;
  v_step bigint;
  v_order_id uuid;
  v_code text;
  v_expires timestamptz;
  v_hist jsonb;
  v_expected integer := 0;
  v_seen integer := 0;
  v_allow boolean := public.setting_bool('allow_negative_stock', false);
  v_ip text;
  v_ip_hash text;
  v_phone_hash text;
  v_attempts integer;
  v_open integer;
  v_existing record;
  rec record;
  pr record;
  vr record;
  v_qty integer;
  v_sale bigint;
  v_cost bigint;
  v_brand text;
begin
  if not coalesce(p_terms, false) then
    return jsonb_build_object('ok', false, 'reason', 'terms', 'message', 'پذیرش قوانین فروشگاه الزامی است');
  end if;
  if char_length(v_customer) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'customer', 'message', 'نام و نام خانوادگی الزامی است');
  end if;
  if char_length(v_customer) > 160 then
    return jsonb_build_object('ok', false, 'reason', 'customer', 'message', 'نام خیلی بلند است');
  end if;
  v_phone := right(regexp_replace(public.normalize_digits(coalesce(p_phone, '')), '[^0-9]', '', 'g'), 10);
  if char_length(v_phone) <> 10 then
    return jsonb_build_object('ok', false, 'reason', 'phone', 'message', 'شماره موبایل معتبر نیست');
  end if;
  v_postal := regexp_replace(public.normalize_digits(coalesce(p_postal_code, '')), '[^0-9]', '', 'g');
  if char_length(v_postal) <> 10 then
    return jsonb_build_object('ok', false, 'reason', 'postal', 'message', 'کد پستی باید دقیقاً ۱۰ رقم باشد');
  end if;
  if char_length(trim(coalesce(p_address, ''))) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'address', 'message', 'آدرس الزامی است');
  end if;
  if v_province = '' or v_city = '' then
    return jsonb_build_object('ok', false, 'reason', 'location', 'message', 'استان و شهر الزامی است');
  end if;
  if v_shipping_method not in ('post', 'alopeyk') then
    return jsonb_build_object('ok', false, 'reason', 'shipping_method', 'message', 'روش ارسال نامعتبر است');
  end if;
  if v_shipping_method = 'alopeyk' and not public.alopeyk_available(v_province, v_city) then
    return jsonb_build_object('ok', false, 'reason', 'shipping_method',
      'message', 'ارسال با الوپیک فقط برای تهران امکان‌پذیر است');
  end if;
  v_db_shipping := case when v_shipping_method = 'alopeyk' then 'courier' else 'post' end;
  if v_idem is not null then
    select s.*, o.total as order_total into v_existing
      from public.order_storefront s join public.orders o on o.id = s.order_id
     where s.idempotency_key = v_idem;
    if found then
      return jsonb_build_object('ok', true, 'idempotent', true,
        'public_code', v_existing.public_code, 'order_id', v_existing.order_id,
        'total', v_existing.order_total, 'expires_at', v_existing.expires_at);
    end if;
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'items', 'message', 'سبد خرید خالی است');
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as e
     where coalesce(e->>'product_id', '')
             !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or coalesce(public.normalize_digits(e->>'qty'), '') !~ '^[1-9][0-9]{0,2}$'
        or (e ? 'variant_id' and e->>'variant_id' is not null and e->>'variant_id' <> ''
            and (e->>'variant_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  ) then
    return jsonb_build_object('ok', false, 'reason', 'items', 'message', 'اطلاعات کالاها نامعتبر است');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'product_id', pid, 'variant_id', vid, 'qty', qty) order by ord), '[]'::jsonb)
    into v_lines
    from (
      select (e->>'product_id')::uuid as pid,
             nullif(e->>'variant_id', '')::uuid as vid,
             sum(public.normalize_digits(e->>'qty')::integer) as qty,
             min(ord) as ord
        from jsonb_array_elements(p_items) with ordinality as t(e, ord)
       group by 1, 2
    ) t;

  begin
    v_ip := coalesce((current_setting('request.headers', true))::jsonb->>'x-forwarded-for', '');
  exception when others then
    v_ip := '';
  end;
  v_ip_hash := md5(v_ip || '|' || v_phone);
  v_phone_hash := md5(v_phone);
  select count(*) into v_attempts
    from public.storefront_attempts
   where at > now() - interval '10 minutes'
     and (ip_hash = v_ip_hash or phone_hash = v_phone_hash);
  if v_attempts >= 20 then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited',
      'message', 'تعداد تلاش‌ها زیاد است؛ چند دقیقه بعد دوباره امتحان کنید');
  end if;
  insert into public.storefront_attempts (ip_hash, phone_hash) values (v_ip_hash, v_phone_hash);
  select count(*) into v_open
    from public.orders o
    join public.order_payments p on p.order_id = o.id
   where o.phone = v_phone and o.status <> 'cancelled'
     and p.status in ('unpaid', 'awaiting_review')
     and o.created_at > now() - interval '24 hours';
  if v_open >= 5 then
    return jsonb_build_object('ok', false, 'reason', 'too_many_open',
      'message', 'سفارش‌های پرداخت‌نشدهٔ زیادی دارید؛ ابتدا آن‌ها را تکمیل یا لغو کنید');
  end if;

  v_expected := jsonb_array_length(v_lines);
  v_seen := 0;
  for rec in
    select (e->>'product_id')::uuid as pid,
           nullif(e->>'variant_id', '')::uuid as vid,
           (e->>'qty')::integer as qty
      from jsonb_array_elements(v_lines) as e
     for update
  loop
    v_seen := v_seen + 1;
    v_qty := rec.qty;
    select * into pr from public.products where id = rec.pid for update;
    if not found then return jsonb_build_object('ok', false, 'reason', 'product', 'message', 'یکی از محصولات پیدا نشد'); end if;
    if pr.archived then return jsonb_build_object('ok', false, 'reason', 'product', 'message', 'محصول «' || pr.name || '» دیگر در فروشگاه نیست'); end if;
    if pr.manual_unavailable then return jsonb_build_object('ok', false, 'reason', 'stock', 'message', 'محصول «' || pr.name || '» موجود نیست'); end if;
    v_brand := null;
    if pr.brand_id is not null then select b.name into v_brand from public.brands b where b.id = pr.brand_id; end if;
    if rec.vid is not null then
      select * into vr from public.product_variants where id = rec.vid and product_id = pr.id for update;
      if not found then return jsonb_build_object('ok', false, 'reason', 'variant', 'message', 'نوع انتخاب‌شده پیدا نشد'); end if;
      if vr.archived then return jsonb_build_object('ok', false, 'reason', 'variant', 'message', 'نوع انتخاب‌شده بایگانی شده است'); end if;
      v_sale := coalesce(vr.sale_price, pr.sale_price);
      v_cost := coalesce(vr.purchase_price, pr.purchase_price);
      if not v_allow and (vr.stock < v_qty or not vr.available) then
        return jsonb_build_object('ok', false, 'reason', 'stock', 'message', 'موجودی «' || pr.name || ' / ' || vr.name || '» کافی نیست');
      end if;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'product_id', pr.id, 'variant_id', vr.id,
        'name', pr.name, 'variant_name', vr.name,
        'brand_id', pr.brand_id, 'brand', v_brand, 'legacy_name', false,
        'qty', v_qty, 'sale', v_sale, 'cost', v_cost));
    else
      if exists (select 1 from public.product_variants where product_id = pr.id and not archived) then
        return jsonb_build_object('ok', false, 'reason', 'variant', 'message', 'برای «' || pr.name || '» ابتدا نوع را انتخاب کنید');
      end if;
      v_sale := pr.sale_price;
      v_cost := pr.purchase_price;
      if not v_allow and (pr.stock < v_qty or not pr.available) then
        return jsonb_build_object('ok', false, 'reason', 'stock', 'message', 'موجودی «' || pr.name || '» کافی نیست');
      end if;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'product_id', pr.id, 'variant_id', null,
        'name', pr.name, 'variant_name', null,
        'brand_id', pr.brand_id, 'brand', v_brand, 'legacy_name', false,
        'qty', v_qty, 'sale', v_sale, 'cost', v_cost));
    end if;
    v_sub := v_sub + v_qty * v_sale;
    v_cogs := v_cogs + v_qty * v_cost;
  end loop;
  if v_seen <> v_expected then
    return jsonb_build_object('ok', false, 'reason', 'items', 'message', 'یکی از کالاها پیدا نشد');
  end if;

  if v_discount_code <> '' then
    v_disc := public.storefront_resolve_discount(v_discount_code, v_sub, v_phone);
    if not coalesce((v_disc->>'ok')::boolean, false) then
      return jsonb_build_object('ok', false,
        'reason', coalesce(nullif(v_disc->>'reason', ''), 'discount'),
        'message', coalesce(v_disc->>'message', 'کد تخفیف نامعتبر است'));
    end if;
    v_discount := (v_disc->>'amount')::bigint;
    v_disc_id := (v_disc->>'code_id')::uuid;
    v_disc_code := v_disc->>'code';
    v_disc_kind := v_disc->>'kind';
    v_disc_value := (v_disc->>'value')::bigint;
    -- reserve one use atomically; nothing has been written yet, so a return
    -- here leaves the database untouched
    update public.discount_codes
       set used_count = used_count + 1, updated_at = now()
     where id = v_disc_id and (max_uses is null or used_count < max_uses);
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'exhausted',
        'message', 'ظرفیت این کد تخفیف تکمیل شده است');
    end if;
  end if;

  v_post_fee := public.setting_int('post_fee', 190000);
  v_mult := public.setting_num('snapp_multiplier', 1.15);
  v_step := public.setting_int('rounding_step', 5000);
  v_ship_fee := case when v_shipping_method = 'alopeyk' then 0 else v_post_fee end;
  select a.o_net, a.o_total, a.o_payout, a.o_profit, a.o_snapp_charge,
         a.o_cash_charge, a.o_snapp_deposit, a.o_snapp_fee
    into v_net, v_total, v_payout, v_profit, v_snapp_charge, v_cash_charge, v_snapp_deposit, v_snapp_fee
    from public.order_amounts(v_sub, v_cogs, v_discount, v_ship_fee, 'cash', null, null, v_mult, v_step, 'cash') as a;

  v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));
  v_expires := now() + interval '30 minutes';
  v_hist := jsonb_build_array(jsonb_build_object('status', 'new', 'at', now(), 'by', null, 'note', 'سفارش فروشگاه'));

  insert into public.orders (
    customer, phone, address, postal_code, items, method, shipping_method,
    shipping_payment_method, shipping_fee, snapp_multiplier, rounding_step,
    discount, sub, net, cogs, profit, total, payout,
    snapp_part, snapp_charge, cash_charge, snapp_fee, snapp_deposit,
    fee_in_snapp, status, status_history, note, last_actor)
  values (
    v_customer, v_phone, v_province || '، ' || v_city || '، ' || trim(p_address), v_postal,
    v_items, 'cash', v_db_shipping, 'cash', v_ship_fee, v_mult, v_step,
    v_discount, v_sub, v_net, v_cogs, v_profit, v_total, v_payout,
    0, v_snapp_charge, v_cash_charge, v_snapp_fee, v_snapp_deposit,
    true, 'new', v_hist, left(v_note, 1000), null)
  returning id into v_order_id;

  for rec in
    select (e->>'product_id')::uuid as pid,
           nullif(e->>'variant_id', '')::uuid as vid,
           (e->>'qty')::integer as qty
      from jsonb_array_elements(v_items) as e
  loop
    perform public.apply_stock_delta(rec.pid, rec.vid, -rec.qty, 'sale', v_order_id, null, null);
  end loop;

  insert into public.order_storefront (order_id, public_code, source, idempotency_key, expires_at, province, city)
  values (v_order_id, v_code, 'storefront', v_idem, v_expires, v_province, v_city);
  insert into public.order_payments (order_id, method, status, amount)
  values (v_order_id, 'card', 'unpaid', v_total);
  if v_disc_id is not null then
    insert into public.order_discounts (order_id, code_id, code, kind, value, amount, customer_key)
    values (v_order_id, v_disc_id, v_disc_code, v_disc_kind, v_disc_value, v_discount, v_phone);
  end if;

  return jsonb_build_object('ok', true, 'public_code', v_code, 'order_id', v_order_id,
    'total', v_total, 'discount', v_discount, 'expires_at', v_expires);
end;
$$;

-- ---------------------------------------------------------------- grants
revoke all on function public.storefront_place_order(jsonb, text, text, text, text, text, text, text, text, boolean, text, text) from public, anon, authenticated, service_role;
grant execute on function public.storefront_place_order(jsonb, text, text, text, text, text, text, text, text, boolean, text, text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';

commit;
