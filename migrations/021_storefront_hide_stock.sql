-- ==========================================================================
--  021_storefront_hide_stock.sql — Phase 1.4: no stock quantities to customers
--
--  * No public RPC payload exposes a stock quantity (real, phantom, sellable
--    total or backorder count). storefront_product returns booleans only
--    (available / in_stock); storefront_check_backorder returns {product_id,
--    variant_id, backorder: true}; storefront_order_summary items carry
--    boolean backorder instead of numeric backorder_qty.
--  * New setting max_qty_per_line (default 10, validated 1..999), exposed by
--    storefront_settings(). storefront_place_order rejects any line above the
--    cap with one number-free message:
--      «این تعداد از «نام محصول» در حال حاضر قابل سفارش نیست.»
--  * The same generic message replaces count-bearing stock errors. Discount
--    reservation, order insert, stock movements and sidecars run inside one
--    subtransaction; a race-time shortage from apply_stock_delta or a phantom
--    decrement rolls everything back and is translated to the generic reply.
--  * Internal orders.items.backorder_qty (manager-only) stays unchanged.
--
--  Additive, idempotent, one transaction. Rollback: 021_..._down.sql.
--  Apply on staging first, then production after a backup.
-- ==========================================================================

begin;

insert into public.settings (key, value) values ('max_qty_per_line', '10')
on conflict (key) do nothing;

create or replace function public.storefront_settings()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'post_fee', public.setting_int('post_fee', 190000),
    'max_qty_per_line', least(999, greatest(1, public.setting_int('max_qty_per_line', 10))),
    'bank_name', coalesce((select value from public.settings where key = 'storefront_bank_name'), ''),
    'card_number', coalesce((select value from public.settings where key = 'storefront_card_number'), ''),
    'card_holder', coalesce((select value from public.settings where key = 'storefront_card_holder'), ''),
    'hero_desktop', coalesce((select value from public.settings where key = 'storefront_hero_desktop'), ''),
    'hero_mobile', coalesce((select value from public.settings where key = 'storefront_hero_mobile'), ''),
    'alopeyk_cities', public.alopeyk_cities()
  );
$$;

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
  elsif p_key = 'max_qty_per_line' then
    if v !~ '^[0-9]{1,3}$' or v::int < 1 or v::int > 999 then
      raise exception 'حداکثر تعداد هر قلم باید بین ۱ تا ۹۹۹ باشد';
    end if;
    v := v::int::text;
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

-- Customers only ever see booleans (available / in_stock); no stock quantity
-- is exposed by any public RPC.
create or replace function public.storefront_product(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', v.id, 'slug', v.slug, 'name', v.name, 'brand', v.brand,
    'price', v.price, 'compare_at', v.compare_at_price,
    'available', v.available,
    'in_stock', v.available,
    'image', v.image,
    'short_description', v.short_description, 'categories', v.categories,
    'description', s.description,
    'seo_title', s.seo_title, 'seo_description', s.seo_description,
    'details', jsonb_build_object(
      'shade_code', s.detail_shade_code, 'volume', s.detail_volume,
      'weight', s.detail_weight, 'country', s.detail_country,
      'skin_type', s.detail_skin_type, 'usage', s.detail_usage,
      'ingredients', s.detail_ingredients, 'how_to_use', s.detail_how_to_use,
      'warnings', s.detail_warnings, 'authenticity', s.detail_authenticity),
    'images', (select coalesce(jsonb_agg(jsonb_build_object(
                        'path', m.path, 'alt', m.alt, 'kind', m.kind)
                        order by m.sort_order, m.created_at), '[]'::jsonb)
                 from public.product_media m where m.product_id = v.id),
    'variants', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', pv.id, 'name', pv.name,
                        'price', coalesce(pv.sale_price, v.price),
                        'available', pv.available,
                        'in_stock', pv.available,
                        'swatch_color', pv.swatch_color,
                        'swatch_image', pv.swatch_image_path)
                        order by pv.sort_order, pv.name), '[]'::jsonb)
                  from public.product_variants pv
                 where pv.product_id = v.id and not pv.archived))
  from public.storefront_visible_products v
  join public.products p on p.id = v.id
  join public.product_storefront s on s.product_id = v.id
  where lower(v.slug) = lower(trim(coalesce(p_slug, '')))
  limit 1;
$$;

-- Checkout calls this to learn which lines need sourcing. It returns only a
-- boolean backorder flag per line, never any quantity or stock split.
create or replace function public.storefront_check_backorder(p_items jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_lines jsonb;
  v_out jsonb := '[]'::jsonb;
  rec record;
  pr record;
  vr record;
  v_real integer;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 100 then
    return '[]'::jsonb;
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
       where coalesce(e->>'product_id', '')
               ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         and coalesce(public.normalize_digits(e->>'qty'), '') ~ '^[1-9][0-9]{0,2}$'
         and (not (e ? 'variant_id') or e->>'variant_id' is null or e->>'variant_id' = ''
              or (e->>'variant_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
       group by 1, 2
    ) t;

  for rec in
    select (e->>'product_id')::uuid as pid,
           nullif(e->>'variant_id', '')::uuid as vid,
           (e->>'qty')::integer as qty
      from jsonb_array_elements(v_lines) as e
  loop
    select * into pr from public.products where id = rec.pid;
    if not found or pr.archived or pr.manual_unavailable then continue; end if;
    if rec.vid is not null then
      select * into vr from public.product_variants
       where id = rec.vid and product_id = pr.id;
      if not found or vr.archived then continue; end if;
      v_real := greatest(0, coalesce(vr.stock, 0));
    else
      if exists (select 1 from public.product_variants
                  where product_id = pr.id and not archived) then continue; end if;
      v_real := greatest(0, coalesce(pr.stock, 0));
    end if;
    if rec.qty > v_real then
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'product_id', pr.id, 'variant_id', rec.vid, 'backorder', true));
    end if;
  end loop;
  return v_out;
end;
$$;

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
  v_order_id uuid := gen_random_uuid();
  v_code text;
  v_expires timestamptz;
  v_hist jsonb;
  v_expected integer := 0;
  v_seen integer := 0;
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
  v_real integer;
  v_back integer;
  v_max_qty integer;
  v_fail_name text;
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
  v_max_qty := least(999, greatest(1, public.setting_int('max_qty_per_line', 10)));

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
    if v_qty > v_max_qty then
      return jsonb_build_object('ok', false, 'reason', 'quantity',
        'message', 'این تعداد از «' || pr.name || '» در حال حاضر قابل سفارش نیست.');
    end if;
    v_brand := null;
    if pr.brand_id is not null then select b.name into v_brand from public.brands b where b.id = pr.brand_id; end if;
    if rec.vid is not null then
      select * into vr from public.product_variants where id = rec.vid and product_id = pr.id for update;
      if not found then return jsonb_build_object('ok', false, 'reason', 'variant', 'message', 'نوع انتخاب‌شده پیدا نشد'); end if;
      if vr.archived then return jsonb_build_object('ok', false, 'reason', 'variant', 'message', 'نوع انتخاب‌شده بایگانی شده است'); end if;
      v_sale := coalesce(vr.sale_price, pr.sale_price);
      v_cost := coalesce(vr.purchase_price, pr.purchase_price);
      v_real := greatest(0, coalesce(vr.stock, 0));
      if v_qty > v_real + greatest(0, coalesce(vr.phantom_stock, 0)) then
        return jsonb_build_object('ok', false, 'reason', 'stock',
          'message', 'این تعداد از «' || pr.name || '» در حال حاضر قابل سفارش نیست.');
      end if;
      v_back := greatest(0, v_qty - v_real);
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'product_id', pr.id, 'variant_id', vr.id,
        'name', pr.name, 'variant_name', vr.name,
        'brand_id', pr.brand_id, 'brand', v_brand, 'legacy_name', false,
        'qty', v_qty, 'sale', v_sale, 'cost', v_cost, 'backorder_qty', v_back));
    else
      if exists (select 1 from public.product_variants where product_id = pr.id and not archived) then
        return jsonb_build_object('ok', false, 'reason', 'variant', 'message', 'برای «' || pr.name || '» ابتدا نوع را انتخاب کنید');
      end if;
      v_sale := pr.sale_price;
      v_cost := pr.purchase_price;
      v_real := greatest(0, coalesce(pr.stock, 0));
      if v_qty > v_real + greatest(0, coalesce(pr.phantom_stock, 0)) then
        return jsonb_build_object('ok', false, 'reason', 'stock',
          'message', 'این تعداد از «' || pr.name || '» در حال حاضر قابل سفارش نیست.');
      end if;
      v_back := greatest(0, v_qty - v_real);
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'product_id', pr.id, 'variant_id', null,
        'name', pr.name, 'variant_name', null,
        'brand_id', pr.brand_id, 'brand', v_brand, 'legacy_name', false,
        'qty', v_qty, 'sale', v_sale, 'cost', v_cost, 'backorder_qty', v_back));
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

  begin
    if v_disc_id is not null then
      -- reserve one use atomically inside the order subtransaction: any stock
      -- failure below rolls the reservation, order and movements back together
      update public.discount_codes
         set used_count = used_count + 1, updated_at = now()
       where id = v_disc_id and (max_uses is null or used_count < max_uses);
      if not found then
        return jsonb_build_object('ok', false, 'reason', 'exhausted',
          'message', 'ظرفیت این کد تخفیف تکمیل شده است');
      end if;
    end if;

    insert into public.orders (
      id, customer, phone, address, postal_code, items, method, shipping_method,
      shipping_payment_method, shipping_fee, snapp_multiplier, rounding_step,
      discount, sub, net, cogs, profit, total, payout,
      snapp_part, snapp_charge, cash_charge, snapp_fee, snapp_deposit,
      fee_in_snapp, status, status_history, note, last_actor)
    values (
      v_order_id,
      v_customer, v_phone, v_province || '، ' || v_city || '، ' || trim(p_address), v_postal,
      v_items, 'cash', v_db_shipping, 'cash', v_ship_fee, v_mult, v_step,
      v_discount, v_sub, v_net, v_cogs, v_profit, v_total, v_payout,
      0, v_snapp_charge, v_cash_charge, v_snapp_fee, v_snapp_deposit,
      true, 'new', v_hist, left(v_note, 1000), null)
    returning id into v_order_id;

    for rec in
      select (e->>'product_id')::uuid as pid,
             nullif(e->>'variant_id', '')::uuid as vid,
             (e->>'qty')::integer as qty,
             coalesce((e->>'backorder_qty')::integer, 0) as backorder_qty,
             coalesce(e->>'name', '') as name
        from jsonb_array_elements(v_items) as e
    loop
      v_fail_name := rec.name;
      if rec.qty - rec.backorder_qty > 0 then
        perform public.apply_stock_delta(
          rec.pid, rec.vid, -(rec.qty - rec.backorder_qty), 'sale', v_order_id, null, null);
      end if;
      if rec.backorder_qty > 0 then
        if rec.vid is not null then
          update public.product_variants
             set phantom_stock = phantom_stock - rec.backorder_qty
           where id = rec.vid and product_id = rec.pid
             and phantom_stock >= rec.backorder_qty;
          if not found then
            raise exception 'موجودی کاذب کافی نیست';
          end if;
          perform public.refresh_product_availability(rec.pid);
        else
          update public.products
             set phantom_stock = phantom_stock - rec.backorder_qty
           where id = rec.pid and phantom_stock >= rec.backorder_qty;
          if not found then
            raise exception 'موجودی کاذب کافی نیست';
          end if;
        end if;
      end if;
    end loop;

    insert into public.order_storefront (order_id, public_code, source, idempotency_key, expires_at, province, city)
    values (v_order_id, v_code, 'storefront', v_idem, v_expires, v_province, v_city);
    insert into public.order_payments (order_id, method, status, amount)
    values (v_order_id, 'card', 'unpaid', v_total);
    if v_disc_id is not null then
      insert into public.order_discounts (order_id, code_id, code, kind, value, amount, customer_key)
      values (v_order_id, v_disc_id, v_disc_code, v_disc_kind, v_disc_value, v_discount, v_phone);
    end if;
  exception when others then
    -- race-time stock shortage from apply_stock_delta or a phantom decrement:
    -- never leak counts or internal labels, report one generic message
    if sqlerrm like '%کافی نیست%' or sqlerrm like '%موجودی:%' then
      return jsonb_build_object('ok', false, 'reason', 'stock',
        'message', 'این تعداد از «' || coalesce(nullif(v_fail_name, ''), 'این محصول') || '» در حال حاضر قابل سفارش نیست.');
    end if;
    raise;
  end;

  return jsonb_build_object('ok', true, 'public_code', v_code, 'order_id', v_order_id,
    'total', v_total, 'discount', v_discount, 'expires_at', v_expires);
end;
$$;

create or replace function public.storefront_order_summary(p_code text, p_phone text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_phone text; v_code text; v jsonb;
begin
  v_phone := right(regexp_replace(public.normalize_digits(coalesce(p_phone, '')), '[^0-9]', '', 'g'), 10);
  v_code := upper(trim(coalesce(p_code, '')));
  if char_length(v_phone) <> 10 or char_length(v_code) < 6 then
    return jsonb_build_object('ok', false, 'status', 'invalid');
  end if;
  select jsonb_build_object(
    'ok', true, 'public_code', s.public_code,
    'order_status', o.status, 'payment_status', p.status,
    'total', o.total, 'sub', o.sub, 'discount', o.discount, 'shipping_fee', o.shipping_fee,
    'shipping_method', o.shipping_method,
    'discount_code', (select od.code from public.order_discounts od where od.order_id = o.id),
    'created_at', o.created_at, 'expires_at', s.expires_at,
    'review_deadline', p.review_deadline,
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
                 'name', coalesce(i->>'name', ''),
                 'brand', coalesce(i->>'brand', ''),
                 'variant_name', coalesce(i->>'variant_name', ''),
                 'qty', (i->>'qty')::int,
                 'sale', (i->>'sale')::bigint,
                 'backorder', (coalesce((i->>'backorder_qty')::int, 0) > 0))
               order by ord), '[]'::jsonb)
              from jsonb_array_elements(o.items) with ordinality as t(i, ord)))
    into v
    from public.order_storefront s
    join public.orders o on o.id = s.order_id
    join public.order_payments p on p.order_id = s.order_id
   where s.public_code = v_code
     and right(regexp_replace(public.normalize_digits(o.phone), '[^0-9]', '', 'g'), 10) = v_phone
   limit 1;
  if v is null then return jsonb_build_object('ok', false, 'status', 'not_found'); end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------- grants
revoke all on function public.storefront_settings() from public, anon, authenticated, service_role;
grant execute on function public.storefront_settings() to anon, authenticated, service_role;
revoke all on function public.set_setting(text, text) from public, anon, authenticated, service_role;
grant execute on function public.set_setting(text, text) to authenticated;
revoke all on function public.storefront_product(text) from public, anon, authenticated, service_role;
grant execute on function public.storefront_product(text) to anon, authenticated, service_role;
revoke all on function public.storefront_check_backorder(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.storefront_check_backorder(jsonb) to anon, authenticated, service_role;
revoke all on function public.storefront_place_order(jsonb, text, text, text, text, text, text, text, text, boolean, text, text) from public, anon, authenticated, service_role;
grant execute on function public.storefront_place_order(jsonb, text, text, text, text, text, text, text, text, boolean, text, text) to anon, authenticated, service_role;
revoke all on function public.storefront_order_summary(text, text) from public, anon, authenticated, service_role;
grant execute on function public.storefront_order_summary(text, text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';

select '021_storefront_hide_stock applied' as migration;

commit;
