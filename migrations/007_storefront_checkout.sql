-- ==========================================================================
--  007_storefront_checkout.sql — Phase 4a: guest checkout, card-to-card,
--  text receipts, owner review, 30-minute hold + expiry, card settings.
--
--  Server-authoritative: the anon RPC accepts only ids/quantities and customer
--  fields, recomputes prices/stock/totals with order_amounts + apply_stock_delta,
--  and is idempotent. It never accepts a price, total or discount from the client.
--
--  Not included here (4b): discount codes, image receipt upload UI, the public
--  order-code tracker (Phase 5). The schema already allows kind='image' and a
--  private receipt bucket for the image Edge Function.
-- ==========================================================================

begin;

-- --------------------------------------------------------- 1. settings keys
create or replace function public.set_setting(p_key text, p_value text)
returns void language plpgsql security definer set search_path = public as $$
declare v text := trim(coalesce(p_value, ''));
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
  else
    raise exception 'کلید تنظیم ناشناخته است';
  end if;

  insert into public.settings (key, value) values (p_key, v)
  on conflict (key) do update set value = excluded.value;
end;
$$;

create or replace function public.storefront_settings()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'post_fee', public.setting_int('post_fee', 190000),
    'bank_name', coalesce((select value from public.settings where key = 'storefront_bank_name'), ''),
    'card_number', coalesce((select value from public.settings where key = 'storefront_card_number'), ''),
    'card_holder', coalesce((select value from public.settings where key = 'storefront_card_holder'), '')
  );
$$;

-- ------------------------------------------------------- 2. order sidecars
create table if not exists public.order_storefront (
  order_id        uuid primary key references public.orders(id) on delete cascade,
  public_code     text not null unique,
  source          text not null default 'storefront' check (source in ('storefront', 'manager')),
  idempotency_key text unique,
  expires_at      timestamptz not null,
  review_deadline timestamptz,
  province        text not null default '',
  city            text not null default '',
  created_at      timestamptz not null default now()
);
create index if not exists order_storefront_expiry_idx on public.order_storefront (expires_at);
alter table public.order_storefront enable row level security;

create table if not exists public.order_payments (
  order_id        uuid primary key references public.orders(id) on delete cascade,
  method          text not null default 'card' check (method in ('card')),
  status          text not null default 'unpaid'
                    check (status in ('unpaid', 'awaiting_review', 'confirmed', 'rejected', 'expired')),
  amount          bigint not null default 0 check (amount >= 0),
  review_deadline timestamptz,
  confirmed_at    timestamptz,
  rejected_reason text not null default '',
  updated_at      timestamptz not null default now()
);
create index if not exists order_payments_status_idx on public.order_payments (status);
alter table public.order_payments enable row level security;

create table if not exists public.order_receipts (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references public.orders(id) on delete cascade,
  kind         text not null check (kind in ('text', 'image')),
  text_content text not null default '',
  storage_path text not null default '',
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reason       text not null default '',
  created_at   timestamptz not null default now(),
  reviewed_by  uuid,
  reviewed_at  timestamptz
);
create index if not exists order_receipts_order_idx on public.order_receipts (order_id, created_at desc);
alter table public.order_receipts enable row level security;

create table if not exists public.storefront_attempts (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  ip_hash    text not null default '',
  phone_hash text not null default ''
);
create index if not exists storefront_attempts_ip_idx on public.storefront_attempts (ip_hash, at);
create index if not exists storefront_attempts_phone_idx on public.storefront_attempts (phone_hash, at);
alter table public.storefront_attempts enable row level security;

-- -------------------------------------------------------- 3. RLS + grants
drop policy if exists order_storefront_select on public.order_storefront;
create policy order_storefront_select on public.order_storefront
  for select to authenticated using (public.is_member());

drop policy if exists order_payments_select on public.order_payments;
create policy order_payments_select on public.order_payments
  for select to authenticated using (public.is_member());

drop policy if exists order_receipts_select on public.order_receipts;
create policy order_receipts_select on public.order_receipts
  for select to authenticated using (public.is_member());

revoke all on public.order_storefront, public.order_payments, public.order_receipts
  from public, anon, authenticated, service_role;
grant select on public.order_storefront, public.order_payments, public.order_receipts to authenticated;
grant all on public.order_storefront, public.order_payments, public.order_receipts to service_role;

revoke all on public.storefront_attempts from public, anon, authenticated, service_role;
revoke all on sequence public.storefront_attempts_id_seq from public, anon, authenticated;
grant all on public.storefront_attempts to service_role;
grant usage, select on sequence public.storefront_attempts_id_seq to service_role;

-- -------------------------------------------- 4. internal cancellation (cron)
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
  update public.orders
     set status = 'cancelled', stock_restored = true, last_actor = auth.uid(),
         status_history = status_history || public.order_history_entry('cancelled', null)
   where id = p_order_id;
end;
$$;

create or replace function public.cancel_order(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  perform public.cancel_order_internal(p_order_id);
end;
$$;

-- ---------------------------------------------------- 5. guest order placement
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
  p_terms boolean default false
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_customer text := trim(coalesce(p_customer, ''));
  v_phone text;
  v_postal text;
  v_province text := trim(coalesce(p_province, ''));
  v_city text := trim(coalesce(p_city, ''));
  v_note text := coalesce(p_note, '');
  v_idem text := nullif(trim(coalesce(p_idempotency_key, '')), '');
  v_lines jsonb;
  v_items jsonb := '[]'::jsonb;
  v_sub bigint := 0;
  v_cogs bigint := 0;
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

  v_post_fee := public.setting_int('post_fee', 190000);
  v_mult := public.setting_num('snapp_multiplier', 1.15);
  v_step := public.setting_int('rounding_step', 5000);
  v_ship_fee := v_post_fee;
  select a.o_net, a.o_total, a.o_payout, a.o_profit, a.o_snapp_charge,
         a.o_cash_charge, a.o_snapp_deposit, a.o_snapp_fee
    into v_net, v_total, v_payout, v_profit, v_snapp_charge, v_cash_charge, v_snapp_deposit, v_snapp_fee
    from public.order_amounts(v_sub, v_cogs, 0, v_ship_fee, 'cash', null, null, v_mult, v_step, 'cash') as a;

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
    0, v_sub, v_net, v_cogs, v_profit, v_total, v_payout,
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

  return jsonb_build_object('ok', true, 'public_code', v_code, 'order_id', v_order_id,
    'total', v_total, 'expires_at', v_expires);
end;
$$;

-- ---------------------------------------------------- 6. customer order status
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
    'total', o.total, 'sub', o.sub, 'shipping_fee', o.shipping_fee,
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

-- ------------------------------------------------------------ 7. receipts
create or replace function public.storefront_submit_receipt(
  p_code text, p_phone text,
  p_kind text default 'text', p_text text default '', p_path text default ''
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_phone text;
  v_code text;
  v_order record;
  v_pay record;
  v_id uuid;
  v_deadline timestamptz := now() + interval '24 hours';
begin
  v_phone := right(regexp_replace(public.normalize_digits(coalesce(p_phone, '')), '[^0-9]', '', 'g'), 10);
  v_code := upper(trim(coalesce(p_code, '')));
  if char_length(v_phone) <> 10 or char_length(v_code) < 6 then
    return jsonb_build_object('ok', false, 'status', 'invalid');
  end if;
  select o.* into v_order
    from public.orders o join public.order_storefront s on s.order_id = o.id
   where s.public_code = v_code
     and right(regexp_replace(public.normalize_digits(o.phone), '[^0-9]', '', 'g'), 10) = v_phone
   for update;
  if not found then return jsonb_build_object('ok', false, 'status', 'not_found'); end if;
  if v_order.status = 'cancelled' then return jsonb_build_object('ok', false, 'status', 'closed'); end if;
  select * into v_pay from public.order_payments where order_id = v_order.id for update;
  if not found then return jsonb_build_object('ok', false, 'status', 'not_found'); end if;
  if v_pay.status = 'confirmed' then return jsonb_build_object('ok', false, 'status', 'already_confirmed'); end if;
  if v_pay.status = 'expired' then return jsonb_build_object('ok', false, 'status', 'expired'); end if;
  if v_pay.status = 'awaiting_review' then return jsonb_build_object('ok', false, 'status', 'pending'); end if;
  if coalesce(p_kind, 'text') not in ('text', 'image') then
    return jsonb_build_object('ok', false, 'status', 'invalid');
  end if;
  if p_kind = 'text' then
    if char_length(trim(coalesce(p_text, ''))) = 0 or char_length(p_text) > 1000 then
      return jsonb_build_object('ok', false, 'status', 'receipt_text');
    end if;
  else
    if char_length(trim(coalesce(p_path, ''))) = 0 then
      return jsonb_build_object('ok', false, 'status', 'receipt_file');
    end if;
  end if;
  insert into public.order_receipts (order_id, kind, text_content, storage_path, status)
  values (v_order.id, p_kind,
          case when p_kind = 'text' then trim(p_text) else '' end,
          case when p_kind = 'image' then p_path else '' end, 'pending')
  returning id into v_id;
  update public.order_payments
     set status = 'awaiting_review', review_deadline = v_deadline,
         rejected_reason = '', updated_at = now()
   where order_id = v_order.id;
  insert into public.outbox (kind, order_id, actor, payload)
  values ('receipt_submitted', v_order.id, null, jsonb_build_object('receipt_id', v_id, 'kind', p_kind));
  return jsonb_build_object('ok', true, 'status', 'awaiting_review', 'review_deadline', v_deadline);
end;
$$;

-- ------------------------------------------------------- 8. owner review
create or replace function public.admin_pending_payments()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'order_id', o.id, 'public_code', s.public_code,
      'customer', o.customer, 'phone', o.phone, 'total', o.total,
      'created_at', o.created_at, 'payment_status', p.status,
      'review_deadline', p.review_deadline,
      'receipt', (select jsonb_build_object('id', r.id, 'kind', r.kind,
                     'text', r.text_content, 'path', r.storage_path, 'created_at', r.created_at)
                   from public.order_receipts r
                  where r.order_id = o.id and r.status = 'pending'
                  order by r.created_at desc limit 1))
      order by o.created_at desc)
    from public.order_payments p
    join public.orders o on o.id = p.order_id
    join public.order_storefront s on s.order_id = o.id
   where p.status = 'awaiting_review'), '[]'::jsonb);
end;
$$;

create or replace function public.admin_review_receipt(
  p_order_id uuid, p_approve boolean, p_reason text default ''
) returns void language plpgsql security definer set search_path = public as $$
declare
  o record; p record; r record;
  v_reason text := left(trim(coalesce(p_reason, '')), 300);
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'سفارش پیدا نشد'; end if;
  if o.status = 'cancelled' then raise exception 'این سفارش لغو یا منقضی شده است'; end if;
  select * into p from public.order_payments where order_id = p_order_id for update;
  if not found then raise exception 'پرداخت پیدا نشد'; end if;
  if p.status <> 'awaiting_review' then raise exception 'این پرداخت در انتظار بررسی نیست'; end if;
  select * into r from public.order_receipts
   where order_id = p_order_id and status = 'pending'
   order by created_at desc limit 1 for update;
  if not found then raise exception 'رسیدی در انتظار بررسی نیست'; end if;

  if coalesce(p_approve, false) then
    update public.order_receipts set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now() where id = r.id;
    update public.order_payments
       set status = 'confirmed', confirmed_at = now(), review_deadline = null, updated_at = now()
     where order_id = p_order_id;
    update public.orders
       set status = 'paid', last_actor = auth.uid(),
           status_history = status_history || public.order_history_entry('paid', 'تأیید رسید فروشگاه')
     where id = p_order_id;
    perform public.audit_write('order', p_order_id::text, 'payment_approved', null,
      jsonb_build_object('receipt_id', r.id));
  else
    if v_reason = '' then raise exception 'دلیل رد رسید را وارد کنید'; end if;
    update public.order_receipts set status = 'rejected', reason = v_reason,
      reviewed_by = auth.uid(), reviewed_at = now() where id = r.id;
    update public.order_payments
       set status = 'rejected', rejected_reason = v_reason, review_deadline = null, updated_at = now()
     where order_id = p_order_id;
    update public.order_storefront set expires_at = now() + interval '30 minutes' where order_id = p_order_id;
    perform public.audit_write('order', p_order_id::text, 'payment_rejected', null,
      jsonb_build_object('receipt_id', r.id, 'reason', v_reason));
  end if;
end;
$$;

-- ------------------------------------------------------- 9. expiry (cron)
create or replace function public.expire_storefront_orders()
returns integer language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  for r in
    select s.order_id
      from public.order_storefront s
      join public.orders o on o.id = s.order_id
      join public.order_payments p on p.order_id = s.order_id
     where o.status <> 'cancelled'
       and (
         (p.status in ('unpaid', 'rejected') and s.expires_at < now())
         or (p.status = 'awaiting_review' and p.review_deadline is not null and p.review_deadline < now())
       )
     for update of s, p
  loop
    begin
      perform public.cancel_order_internal(r.order_id);
      update public.order_payments
         set status = 'expired', review_deadline = null, updated_at = now()
       where order_id = r.order_id;
      n := n + 1;
    exception when others then
      null;
    end;
  end loop;
  return n;
end;
$$;

do $$
declare r record;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    for r in select jobid from cron.job where jobname = 'dium-storefront-expiry' loop
      perform cron.unschedule(r.jobid);
    end loop;
    perform cron.schedule('dium-storefront-expiry', '* * * * *', 'select public.expire_storefront_orders()');
  end if;
exception when others then
  raise warning 'storefront expiry cron skipped: %', sqlerrm;
end $$;

-- --------------------------------------------------- 10. private receipt bucket
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('order-receipts', 'order-receipts', false, 3145728,
            array['image/webp', 'image/jpeg', 'image/png'])
    on conflict (id) do update set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
    execute 'drop policy if exists dium_receipts_read on storage.objects';
    execute 'create policy dium_receipts_read on storage.objects for select to authenticated
             using (bucket_id = ''order-receipts'' and public.is_member())';
  end if;
exception when others then
  raise warning 'order-receipts storage setup skipped: %', sqlerrm;
end $$;

-- ---------------------------------------------------------------- 11. grants
revoke all on function public.cancel_order_internal(uuid) from public, anon, authenticated, service_role;
revoke all on function public.storefront_place_order(jsonb, text, text, text, text, text, text, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.storefront_order_summary(text, text) from public, anon, authenticated, service_role;
revoke all on function public.storefront_submit_receipt(text, text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_pending_payments() from public, anon, authenticated, service_role;
revoke all on function public.admin_review_receipt(uuid, boolean, text) from public, anon, authenticated, service_role;
revoke all on function public.expire_storefront_orders() from public, anon, authenticated, service_role;

grant execute on function public.storefront_place_order(jsonb, text, text, text, text, text, text, text, text, boolean) to anon, authenticated, service_role;
grant execute on function public.storefront_order_summary(text, text) to anon, authenticated, service_role;
grant execute on function public.storefront_submit_receipt(text, text, text, text, text) to anon, authenticated, service_role;
grant execute on function public.admin_pending_payments() to authenticated;
grant execute on function public.admin_review_receipt(uuid, boolean, text) to authenticated;
grant execute on function public.expire_storefront_orders() to service_role;

notify pgrst, 'reload schema';

commit;