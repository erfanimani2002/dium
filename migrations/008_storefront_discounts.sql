-- ==========================================================================
--  008_storefront_discounts.sql — Phase 4b (part A): discount codes.
--
--  A code applies to the GOODS subtotal only (orders.discount), reducing net
--  and profit exactly like a manager-side discount. The server is the only
--  authority: the client may preview with storefront_check_discount but
--  storefront_place_order re-resolves the code inside the same transaction and
--  reserves one use atomically before the order is written, so a code can never
--  be over-used. Cancelling/expiring an order releases its reserved use.
--
--  Image receipt upload is a separate Edge Function (part B) and is not here.
-- ==========================================================================

begin;

-- ------------------------------------------------------------- 1. tables
create table if not exists public.discount_codes (
  id               uuid primary key default gen_random_uuid(),
  code             text not null,
  kind             text not null check (kind in ('percent', 'amount')),
  value            bigint not null check (value > 0),
  min_subtotal     bigint not null default 0 check (min_subtotal >= 0),
  max_uses         integer check (max_uses is null or max_uses > 0),
  used_count       integer not null default 0 check (used_count >= 0),
  max_per_customer integer not null default 1 check (max_per_customer >= 1),
  starts_at        timestamptz,
  ends_at          timestamptz,
  active           boolean not null default true,
  archived         boolean not null default false,
  note             text not null default '',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (kind <> 'percent' or value <= 100),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);
create unique index if not exists discount_codes_code_key on public.discount_codes (upper(code));
create index if not exists discount_codes_used_idx on public.discount_codes (used_count);
alter table public.discount_codes enable row level security;

-- one row per order that used a code; deleting it releases the reservation
create table if not exists public.order_discounts (
  order_id     uuid primary key references public.orders(id) on delete cascade,
  code_id      uuid not null references public.discount_codes(id),
  code         text not null,
  kind         text not null,
  value        bigint not null,
  amount       bigint not null check (amount >= 0),
  customer_key text not null default '',
  created_at   timestamptz not null default now()
);
create index if not exists order_discounts_code_idx on public.order_discounts (code_id);
create index if not exists order_discounts_customer_idx on public.order_discounts (code_id, customer_key);
alter table public.order_discounts enable row level security;

-- -------------------------------------------------- 2. resolve a code
create or replace function public.storefront_norm_code(p text)
returns text language sql immutable set search_path = public as $$
  select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9_-]', '', 'g'));
$$;

create or replace function public.storefront_resolve_discount(
  p_code text, p_subtotal bigint, p_phone text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_code text := public.storefront_norm_code(p_code);
  v_key text := right(regexp_replace(public.normalize_digits(coalesce(p_phone, '')), '[^0-9]', '', 'g'), 10);
  d record;
  v_amount bigint;
  v_used_by_customer integer;
begin
  if v_code = '' then
    return jsonb_build_object('ok', false, 'reason', 'empty', 'message', 'کد تخفیف را وارد کنید');
  end if;
  if v_code !~ '^[A-Z0-9_-]{3,32}$' then
    return jsonb_build_object('ok', false, 'reason', 'format', 'message', 'کد تخفیف نامعتبر است');
  end if;
  if p_subtotal is null or p_subtotal <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'subtotal', 'message', 'مبلغ سفارش نامعتبر است');
  end if;
  select * into d from public.discount_codes where upper(code) = v_code limit 1;
  if not found or d.archived then
    return jsonb_build_object('ok', false, 'reason', 'not_found', 'message', 'کد تخفیف نامعتبر است');
  end if;
  if not d.active then
    return jsonb_build_object('ok', false, 'reason', 'inactive', 'message', 'این کد تخفیف غیرفعال است');
  end if;
  if d.starts_at is not null and d.starts_at > now() then
    return jsonb_build_object('ok', false, 'reason', 'not_started', 'message', 'این کد تخفیف هنوز فعال نشده است');
  end if;
  if d.ends_at is not null and d.ends_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'expired', 'message', 'مهلت این کد تخفیف به پایان رسیده است');
  end if;
  if p_subtotal < d.min_subtotal then
    return jsonb_build_object('ok', false, 'reason', 'min_subtotal',
      'message', 'این کد برای خرید از ' || d.min_subtotal || ' تومان به بالا است');
  end if;
  if d.max_uses is not null and d.used_count >= d.max_uses then
    return jsonb_build_object('ok', false, 'reason', 'exhausted', 'message', 'ظرفیت این کد تخفیف تکمیل شده است');
  end if;
  if v_key <> '' then
    select count(*) into v_used_by_customer
      from public.order_discounts od
      join public.orders o on o.id = od.order_id
     where od.code_id = d.id and o.status <> 'cancelled'
       and right(regexp_replace(public.normalize_digits(o.phone), '[^0-9]', '', 'g'), 10) = v_key;
    if v_used_by_customer >= d.max_per_customer then
      return jsonb_build_object('ok', false, 'reason', 'per_customer',
        'message', 'شما پیش‌تر از این کد تخفیف استفاده کرده‌اید');
    end if;
  end if;

  if d.kind = 'percent' then
    v_amount := (p_subtotal * d.value) / 100;   -- integer floor
  else
    v_amount := d.value;
  end if;
  v_amount := least(greatest(v_amount, 0), p_subtotal);

  return jsonb_build_object('ok', true, 'code_id', d.id, 'code', upper(d.code),
    'kind', d.kind, 'value', d.value, 'amount', v_amount);
end;
$$;

-- public preview (read-only); the real decision is re-made in place_order
create or replace function public.storefront_check_discount(
  p_code text, p_phone text, p_subtotal bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  select public.storefront_resolve_discount(p_code, p_subtotal, p_phone);
$$;

-- ------------------------------------- 3. summary carries the discount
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
    'discount_code', (select od.code from public.order_discounts od where od.order_id = o.id),
    'created_at', o.created_at, 'expires_at', s.expires_at,
    'review_deadline', p.review_deadline,
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
                 'name', coalesce(i->>'name', ''),
                 'brand', coalesce(i->>'brand', ''),
                 'variant_name', coalesce(i->>'variant_name', ''),
                 'qty', (i->>'qty')::int,
                 'sale', (i->>'sale')::bigint)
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

-- -------------------------------------- 4. guest order placement (+code)
-- the 10-argument form (phase 4a) is replaced by the 11-argument form below
drop function if exists public.storefront_place_order(
  jsonb, text, text, text, text, text, text, text, text, boolean);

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
  p_discount_code text default ''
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
  v_ship_fee := v_post_fee;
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
    v_items, 'cash', 'post', 'cash', v_ship_fee, v_mult, v_step,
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

-- ------------------------------- 5. cancellation releases the reservation
create or replace function public.cancel_order_internal(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o record; it record;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'سفارش پیدا نشد'; end if;
  if o.status = 'cancelled' then return; end if;
  if o.status in ('shipped', 'delivered') then
    raise exception 'این سفارش ارسال شده و قابل لغو نیست؛ برای پیگیری سنجاق کنید';
  end if;
  if not o.stock_restored then
    for it in
      select (e->>'product_id')::uuid as pid,
             nullif(e->>'variant_id', '')::uuid as vid,
             (e->>'qty')::integer as qty
        from jsonb_array_elements(o.items) as e
    loop
      if exists (select 1 from public.products where id = it.pid) then
        perform public.apply_stock_delta(it.pid, it.vid, it.qty, 'cancel_restore', o.id, null, 'لغو سفارش');
      end if;
    end loop;
  end if;
  -- release a discount reservation held by this order (idempotent: the row is
  -- deleted, and a second cancel returns early above)
  update public.discount_codes d
     set used_count = greatest(0, d.used_count - 1), updated_at = now()
    from public.order_discounts od
   where od.order_id = p_order_id and od.code_id = d.id;
  delete from public.order_discounts where order_id = p_order_id;
  update public.orders
     set status = 'cancelled', stock_restored = true, last_actor = auth.uid(),
         status_history = status_history || public.order_history_entry('cancelled', null)
   where id = p_order_id;
end;
$$;

-- -------------------------------------------------------- 6. owner RPCs
create or replace function public.admin_discount_codes()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'code', c.code, 'kind', c.kind, 'value', c.value,
      'min_subtotal', c.min_subtotal, 'max_uses', c.max_uses, 'used_count', c.used_count,
      'max_per_customer', c.max_per_customer,
      'starts_at', c.starts_at, 'ends_at', c.ends_at,
      'active', c.active, 'archived', c.archived, 'note', c.note,
      'created_at', c.created_at) order by c.created_at desc)
    from public.discount_codes c), '[]'::jsonb);
end;
$$;

create or replace function public.save_discount_code(
  p_id uuid,
  p_code text,
  p_kind text,
  p_value bigint,
  p_min_subtotal bigint default 0,
  p_max_uses integer default null,
  p_max_per_customer integer default 1,
  p_starts_at timestamptz default null,
  p_ends_at timestamptz default null,
  p_active boolean default true,
  p_note text default ''
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_code text := public.storefront_norm_code(p_code);
  v_id uuid;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if v_code !~ '^[A-Z0-9_-]{3,32}$' then
    raise exception 'کد باید ۳ تا ۳۲ کاراکتر انگلیسی، عدد، خط تیره یا زیرخط باشد';
  end if;
  if p_kind not in ('percent', 'amount') then raise exception 'نوع تخفیف نامعتبر است'; end if;
  if p_value is null or p_value <= 0 then raise exception 'مقدار تخفیف باید بزرگ‌تر از صفر باشد'; end if;
  if p_kind = 'percent' and p_value > 100 then raise exception 'درصد تخفیف بیشتر از ۱۰۰ نیست'; end if;
  if coalesce(p_min_subtotal, 0) < 0 then raise exception 'حداقل مبلغ خرید نامعتبر است'; end if;
  if p_max_uses is not null and p_max_uses <= 0 then raise exception 'سقف استفاده نامعتبر است'; end if;
  if coalesce(p_max_per_customer, 1) <= 0 then raise exception 'سقف استفاده هر مشتری نامعتبر است'; end if;
  if p_starts_at is not null and p_ends_at is not null and p_ends_at <= p_starts_at then
    raise exception 'پایان بازه باید بعد از شروع آن باشد';
  end if;
  if exists (select 1 from public.discount_codes
              where upper(code) = v_code and (p_id is null or id <> p_id)) then
    raise exception 'این کد تخفیف قبلاً ثبت شده است';
  end if;

  if p_id is null then
    insert into public.discount_codes
      (code, kind, value, min_subtotal, max_uses, max_per_customer, starts_at, ends_at, active, note)
    values (v_code, p_kind, p_value, coalesce(p_min_subtotal, 0), p_max_uses,
            coalesce(p_max_per_customer, 1), p_starts_at, p_ends_at,
            coalesce(p_active, true), left(coalesce(p_note, ''), 200))
    returning id into v_id;
  else
    update public.discount_codes
       set code = v_code, kind = p_kind, value = p_value, min_subtotal = coalesce(p_min_subtotal, 0),
           max_uses = p_max_uses, max_per_customer = coalesce(p_max_per_customer, 1),
           starts_at = p_starts_at, ends_at = p_ends_at, active = coalesce(p_active, true),
           note = left(coalesce(p_note, ''), 200), updated_at = now()
     where id = p_id
     returning id into v_id;
    if v_id is null then raise exception 'کد تخفیف پیدا نشد'; end if;
  end if;
  return v_id;
end;
$$;

create or replace function public.archive_discount_code(p_id uuid, p_archived boolean default true)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  update public.discount_codes set archived = coalesce(p_archived, true), updated_at = now() where id = p_id;
  if not found then raise exception 'کد تخفیف پیدا نشد'; end if;
end;
$$;

-- -------------------------------------------------------- 7. RLS + grants
drop policy if exists discount_codes_select on public.discount_codes;
create policy discount_codes_select on public.discount_codes
  for select to authenticated using (public.is_member());
drop policy if exists order_discounts_select on public.order_discounts;
create policy order_discounts_select on public.order_discounts
  for select to authenticated using (public.is_member());

revoke all on public.discount_codes, public.order_discounts from public, anon, authenticated, service_role;
grant select on public.discount_codes, public.order_discounts to authenticated;
grant all on public.discount_codes, public.order_discounts to service_role;

revoke all on function public.storefront_norm_code(text) from public, anon, authenticated, service_role;
revoke all on function public.storefront_resolve_discount(text, bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.storefront_check_discount(text, text, bigint) from public, anon, authenticated, service_role;
revoke all on function public.admin_discount_codes() from public, anon, authenticated, service_role;
revoke all on function public.save_discount_code(uuid, text, text, bigint, bigint, integer, integer, timestamptz, timestamptz, boolean, text) from public, anon, authenticated, service_role;
revoke all on function public.archive_discount_code(uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function public.storefront_place_order(jsonb, text, text, text, text, text, text, text, text, boolean, text) from public, anon, authenticated, service_role;

grant execute on function public.storefront_check_discount(text, text, bigint) to anon, authenticated, service_role;
grant execute on function public.storefront_place_order(jsonb, text, text, text, text, text, text, text, text, boolean, text) to anon, authenticated, service_role;
grant execute on function public.admin_discount_codes() to authenticated;
grant execute on function public.save_discount_code(uuid, text, text, bigint, bigint, integer, integer, timestamptz, timestamptz, boolean, text) to authenticated;
grant execute on function public.archive_discount_code(uuid, boolean) to authenticated;

notify pgrst, 'reload schema';

commit;
