-- ==========================================================================
--  dium manager — setup.sql
--  One clean, idempotent greenfield schema (single owner, role `admin`).
--  Safe to run twice. On the existing (legacy Delsana) project run
--  `soft-reset.sql` first, then this file.
--
--  Contents
--    0  extensions, settings, profiles, helper functions
--    1  catalog: products, product_variants, stock_movements
--    2  orders + order_amounts (the ONE money implementation)
--    3  order RPCs: create, status, tracking, pin, info, bulk
--    4  returns
--    5  expenses + audit log
--    6  reports (summary, series, products, receivables, inventory)
--    7  notifications: outbox, telegram, push, cron
--    8  public tracking RPC
--    9  storage bucket + policies
--   10  grants (the final block never swallows errors silently)
-- ==========================================================================

-- ---------------------------------------------------------------- 0. basics
do $$ begin
  create extension if not exists pgcrypto;
exception when others then
  raise warning 'pgcrypto not installed: %', sqlerrm;
end $$;

do $$ begin
  create extension if not exists pg_net;
exception when others then
  raise warning 'pg_net not installed: %', sqlerrm;
end $$;

do $$ begin
  create extension if not exists pg_cron;
exception when others then
  raise warning 'pg_cron not installed: %', sqlerrm;
end $$;

-- normalise Persian/Arabic digits to ASCII (used by phone/postal handling)
create or replace function public.normalize_digits(t text)
returns text language sql immutable as $$
  select translate(coalesce(t, ''),
    '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩',
    '01234567890123456789');
$$;

-- exact half-away-from-zero rounding to a step (matches Calc.roundToStep)
create or replace function public.round_to_step(x numeric, step bigint)
returns bigint language sql immutable as $$
  select (round(x / greatest(1, abs(step))) * greatest(1, abs(step)))::bigint;
$$;

-- profiles: existing rows are kept and forced to the single role
create table if not exists public.profiles (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  role       text not null default 'admin',
  created_at timestamptz not null default now()
);
alter table public.profiles add column if not exists created_at timestamptz not null default now();
update public.profiles set role = 'admin' where role is distinct from 'admin';
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role = 'admin');
alter table public.profiles enable row level security;

create or replace function public.is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where user_id = auth.uid());
$$;

-- kept for code that still calls it; identical to is_member now
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_member();
$$;

create or replace function public.my_role()
returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where user_id = auth.uid();
$$;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated using (user_id = auth.uid());

-- settings: key/value, updatable only through the validated policy below
create table if not exists public.settings (
  key   text primary key,
  value text not null default ''
);
alter table public.settings enable row level security;

insert into public.settings (key, value) values
  ('post_fee', '190000'),
  ('snapp_multiplier', '1.15'),
  ('rounding_step', '5000'),
  ('telegram_paused', '0'),
  ('allow_negative_stock', '0'),
  ('low_stock_threshold', '3'),
  ('max_qty_per_line', '10'),
  ('expense_categories', '["بسته‌بندی","پست","تبلیغات","حقوق","سایر"]')
on conflict (key) do nothing;

drop policy if exists settings_select on public.settings;
create policy settings_select on public.settings
  for select to authenticated using (public.is_member());

-- settings are written only by public.set_setting(text, text)

create or replace function public.setting_int(p_key text, p_default bigint)
returns bigint language plpgsql stable security definer set search_path = public as $$
declare v text;
begin
  select value into v from public.settings where key = p_key;
  if v is null or v = '' then return p_default; end if;
  if v !~ '^[0-9]{1,15}$' then raise exception 'تنظیمات نامعتبر است'; end if;
  return v::bigint;
end;
$$;

create or replace function public.setting_num(p_key text, p_default numeric)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare v text;
begin
  select value into v from public.settings where key = p_key;
  if v is null or v = '' then return p_default; end if;
  if v !~ '^[0-9]+(\.[0-9]+)?$' then raise exception 'تنظیمات نامعتبر است'; end if;
  if v::numeric <= 0 then raise exception 'تنظیمات نامعتبر است'; end if;
  return v::numeric;
end;
$$;

create or replace function public.setting_bool(p_key text, p_default boolean)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare v text;
begin
  select value into v from public.settings where key = p_key;
  if v is null or v = '' then return p_default; end if;
  return v = '1';
end;
$$;

-- --------------------------------------------------------------- 1. catalog
-- Brand normalization: NFKC, lower case, Arabic yeh/kaf -> Persian, drop
-- ZWNJ/ZWJ, tatweel, harakat and all whitespace, fold Persian + Arabic digits
-- to ASCII. Mirrored in brands.js (parity test).
create or replace function public.brand_name_key(p_name text)
returns text language sql immutable set search_path = public as $$
  select regexp_replace(
    translate(
      lower(normalize(coalesce(p_name, ''), NFKC)),
      U&'\064A\0643\0660\0661\0662\0663\0664\0665\0666\0667\0668\0669\06F0\06F1\06F2\06F3\06F4\06F5\06F6\06F7\06F8\06F9',
      U&'\06CC\06A9' || '01234567890123456789'),
    '[' || chr(8204) || chr(8205) || chr(1600) ||
      U&'\064B-\0652\0670\06D6-\06ED' ||
      '\s' || chr(160) || U&'\2000-\200A\202F\205F\3000' || ']', '', 'g');
$$;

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

create table if not exists public.brands (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  name_key   text not null,
  archived   boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.brands add column if not exists updated_at timestamptz not null default now();
create unique index if not exists brands_name_key_idx on public.brands (name_key);
create index if not exists brands_archived_idx on public.brands (archived);
alter table public.brands enable row level security;

drop policy if exists brands_select on public.brands;
create policy brands_select on public.brands
  for select to authenticated using (public.is_member());

create table if not exists public.products (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null,
  brand_id           uuid references public.brands(id) on delete restrict,
  photo_path         text not null default '',
  sale_price         bigint not null default 0 check (sale_price >= 0),
  purchase_price     bigint not null default 0 check (purchase_price >= 0),
  stock              integer not null default 0,
  manual_unavailable boolean not null default false,
  available          boolean not null default false,
  archived           boolean not null default false,
  sort_order         integer not null default 0,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
alter table public.products add column if not exists brand_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'products_brand_id_fkey') then
    alter table public.products
      add constraint products_brand_id_fkey
      foreign key (brand_id) references public.brands(id) on delete restrict;
  end if;
end $$;
create index if not exists products_brand_idx on public.products (brand_id);
alter table public.products enable row level security;

create table if not exists public.product_variants (
  id             uuid primary key default gen_random_uuid(),
  product_id     uuid not null references public.products(id) on delete cascade,
  name           text not null,
  sale_price     bigint check (sale_price is null or sale_price >= 0),
  purchase_price bigint check (purchase_price is null or purchase_price >= 0),
  stock          integer not null default 0,
  available      boolean not null default false,
  archived       boolean not null default false,
  sort_order     integer not null default 0,
  created_at     timestamptz not null default now(),
  unique (product_id, name)
);
alter table public.product_variants enable row level security;

create table if not exists public.stock_movements (
  id           bigserial primary key,
  created_at   timestamptz not null default now(),
  product_id   uuid not null references public.products(id) on delete cascade,
  variant_id   uuid references public.product_variants(id) on delete set null,
  kind         text not null check (kind in (
                 'in', 'out', 'adjust', 'sale', 'cancel_restore',
                 'return_restock', 'stocktake')),
  delta        integer not null,
  stock_before integer not null,
  stock_after  integer not null,
  order_id     uuid,
  return_id    uuid,
  note         text not null default '',
  actor        uuid
);
alter table public.stock_movements enable row level security;
create index if not exists stock_movements_product_idx on public.stock_movements (product_id, created_at desc);
create index if not exists stock_movements_created_idx on public.stock_movements (created_at desc);

drop policy if exists products_select on public.products;
create policy products_select on public.products
  for select to authenticated using (public.is_member());

drop policy if exists variants_select on public.product_variants;
create policy variants_select on public.product_variants
  for select to authenticated using (public.is_member());

drop policy if exists movements_select on public.stock_movements;
create policy movements_select on public.stock_movements
  for select to authenticated using (public.is_member());

create index if not exists products_name_idx on public.products (name);
create index if not exists products_archived_idx on public.products (archived);
create index if not exists variants_product_idx on public.product_variants (product_id);

-- availability: variant.available mirrors stock; product.available is
-- recomputed from its active variants (or its own stock for simple products)
create or replace function public.refresh_product_availability(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
  v_stock integer;
  v_manual boolean;
  v_any boolean;
begin
  select count(*) into v_count
    from public.product_variants
   where product_id = p_id and not archived;
  select manual_unavailable into v_manual from public.products where id = p_id;
  if v_manual is null then return; end if;

  if v_count > 0 then
    select coalesce(sum(stock), 0), coalesce(bool_or(available and stock > 0), false)
      into v_stock, v_any
      from public.product_variants
     where product_id = p_id and not archived;
    update public.products
       set stock = v_stock,
           available = (not v_manual and v_any),
           updated_at = now()
     where id = p_id;
  elsif exists (select 1 from public.product_variants where product_id = p_id) then
    -- every variant is archived: the product is not a simple product again
    update public.products
       set stock = 0, available = false, updated_at = now()
     where id = p_id;
  else
    update public.products
       set available = (not v_manual and stock > 0),
           updated_at = now()
     where id = p_id;
  end if;
end;
$$;

create or replace function public.trg_products_availability()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_count integer; v_total integer;
begin
  select count(*) filter (where not archived), count(*)
    into v_count, v_total
    from public.product_variants where product_id = NEW.id;
  if v_total > 0 and v_count = 0 then
    NEW.stock := 0;
    NEW.available := false;
  elsif v_count > 0 then
    NEW.available := (not NEW.manual_unavailable and exists (
      select 1 from public.product_variants
       where product_id = NEW.id and not archived and available and stock > 0));
  else
    NEW.available := (not NEW.manual_unavailable and NEW.stock > 0);
  end if;
  NEW.updated_at := now();
  return NEW;
end;
$$;

drop trigger if exists products_availability on public.products;
create trigger products_availability
  before insert or update on public.products
  for each row execute function public.trg_products_availability();

create or replace function public.trg_variants_availability()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  NEW.available := (not NEW.archived and NEW.stock > 0);
  if TG_OP = 'UPDATE' and NEW.product_id <> OLD.product_id then
    perform public.refresh_product_availability(OLD.product_id);
  end if;
  return NEW;
end;
$$;

drop trigger if exists variants_availability on public.product_variants;
create trigger variants_availability
  before insert or update on public.product_variants
  for each row execute function public.trg_variants_availability();

create or replace function public.trg_variants_refresh()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.refresh_product_availability(coalesce(NEW.product_id, OLD.product_id));
  return coalesce(NEW, OLD);
end;
$$;

drop trigger if exists variants_refresh on public.product_variants;
create trigger variants_refresh
  after insert or update or delete on public.product_variants
  for each row execute function public.trg_variants_refresh();

-- apply one stock delta to a product or variant and log it (callers hold the lock)
create or replace function public.apply_stock_delta(
  p_product_id uuid,
  p_variant_id uuid,
  p_delta integer,
  p_kind text,
  p_order_id uuid default null,
  p_return_id uuid default null,
  p_note text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_before integer;
  v_after integer;
  v_name text;
  v_allow boolean := public.setting_bool('allow_negative_stock', false);
begin
  if p_delta = 0 then return; end if;
  if p_variant_id is not null then
    select stock, name into v_before, v_name
      from public.product_variants where id = p_variant_id for update;
    if not found then raise exception 'نوع محصول پیدا نشد'; end if;
    v_after := v_before + p_delta;
    if v_after < 0 and not v_allow then
      raise exception 'موجودی «%» کافی نیست (موجودی: %)', v_name, v_before;
    end if;
    update public.product_variants set stock = v_after where id = p_variant_id;
    perform public.refresh_product_availability(p_product_id);
  else
    select stock, name into v_before, v_name
      from public.products where id = p_product_id for update;
    if not found then raise exception 'محصول پیدا نشد'; end if;
    v_after := v_before + p_delta;
    if v_after < 0 and not v_allow then
      raise exception 'موجودی «%» کافی نیست (موجودی: %)', v_name, v_before;
    end if;
    update public.products set stock = v_after where id = p_product_id;
  end if;

  insert into public.stock_movements
    (product_id, variant_id, kind, delta, stock_before, stock_after,
     order_id, return_id, note, actor)
  values
    (p_product_id, p_variant_id, p_kind, p_delta, v_before, v_after,
     p_order_id, p_return_id, coalesce(p_note, ''), auth.uid());
end;
$$;

-- ---------------------------------------------------------------- 2. orders
create table if not exists public.orders (
  id                      uuid primary key default gen_random_uuid(),
  created_at              timestamptz not null default now(),
  customer                text not null default '',
  phone                   text not null default '',
  address                 text not null default '',
  postal_code             text not null default '',
  -- [{product_id, variant_id, name, variant_name, qty, sale, cost}]
  items                   jsonb not null default '[]'::jsonb,
  method                  text not null check (method in ('cash', 'snapp', 'mixed')),
  shipping_method         text not null check (shipping_method in ('post', 'courier')),
  shipping_payment_method text not null default 'cash'
                            check (shipping_payment_method in ('cash', 'snapp')),
  shipping_fee            bigint not null default 0 check (shipping_fee >= 0),
  snapp_multiplier        numeric not null default 1.15,
  rounding_step           bigint not null default 5000,
  discount                bigint not null default 0 check (discount >= 0),
  sub                     bigint not null default 0 check (sub >= 0),
  net                     bigint not null default 0 check (net >= 0),
  cogs                    bigint not null default 0 check (cogs >= 0),
  profit                  bigint not null default 0,
  total                   bigint not null default 0 check (total >= 0),
  payout                  bigint not null default 0 check (payout >= 0),
  snapp_part              bigint not null default 0 check (snapp_part >= 0),
  snapp_charge            bigint not null default 0 check (snapp_charge >= 0),
  cash_charge             bigint not null default 0 check (cash_charge >= 0),
  fee_in_snapp            boolean not null default true,
  snapp_fee               bigint not null default 0 check (snapp_fee >= 0),
  snapp_deposit           bigint not null default 0 check (snapp_deposit >= 0),
  status                  text not null default 'new'
                            check (status in ('new', 'awaiting_snapp', 'paid',
                                              'settled', 'shipped', 'delivered',
                                              'cancelled')),
  status_history          jsonb not null default '[]'::jsonb,
  tracking                text not null default '',
  note                    text not null default '',
  pinned                  boolean not null default false,
  pin_note                text not null default '',
  pinned_at               timestamptz,
  stock_restored          boolean not null default false,
  last_actor              uuid,
  tg_channel_msg_id       bigint,
  tg_channel_hash         text,
  tracking_reminded_at    timestamptz
);
alter table public.orders enable row level security;

-- add columns for databases created by an earlier version of this file
alter table public.orders add column if not exists sub bigint not null default 0;
alter table public.orders add column if not exists net bigint not null default 0;
alter table public.orders add column if not exists cogs bigint not null default 0;
alter table public.orders add column if not exists profit bigint not null default 0;
alter table public.orders add column if not exists stock_restored boolean not null default false;
alter table public.orders add column if not exists last_actor uuid;
alter table public.orders add column if not exists tg_channel_msg_id bigint;
alter table public.orders add column if not exists tg_channel_hash text;
alter table public.orders add column if not exists tracking_reminded_at timestamptz;

do $$ begin
  alter table public.orders drop constraint if exists orders_amounts_invariants_check;
  alter table public.orders add constraint orders_amounts_invariants_check
    check (snapp_charge + cash_charge = total
           and snapp_deposit + cash_charge = payout
           and profit + cogs = net
           and sub - discount = net
           and total = payout + snapp_fee
           and snapp_fee >= 0
           and snapp_charge = snapp_deposit + snapp_fee
           and (method <> 'mixed' or (
             snapp_charge = snapp_part
               + (case when shipping_payment_method = 'snapp' then shipping_fee else 0 end)
             and snapp_deposit = snapp_part - snapp_fee
               + (case when shipping_payment_method = 'snapp' then shipping_fee else 0 end)))
           and (method <> 'cash' or snapp_fee = 0)
           and (method <> 'cash' or snapp_charge =
             (case when shipping_payment_method = 'snapp' then shipping_fee else 0 end))
           and (method <> 'snapp' or (
             snapp_charge = net + snapp_fee
               + (case when shipping_payment_method = 'snapp' then shipping_fee else 0 end)
             and snapp_deposit = net
               + (case when shipping_payment_method = 'snapp' then shipping_fee else 0 end))));
end $$;

drop policy if exists orders_select on public.orders;
create policy orders_select on public.orders
  for select to authenticated using (public.is_member());

create index if not exists orders_created_at_idx on public.orders (created_at desc);
create index if not exists orders_status_idx on public.orders (status);
create index if not exists orders_tracking_idx on public.orders (tracking);
create index if not exists orders_pinned_idx on public.orders (pinned) where pinned = true;
create index if not exists orders_phone10_idx
  on public.orders (right(regexp_replace(public.normalize_digits(phone), '[^0-9]', '', 'g'), 10));

-- the ONE money implementation; create_order and admin_update_order call it
create or replace function public.order_amounts(
  p_sub bigint,
  p_cogs bigint,
  p_discount bigint,
  p_ship_fee bigint,
  p_method text,
  p_snapp_part bigint,
  p_cash_part bigint,
  p_mult numeric,
  p_step bigint,
  p_ship_pay text,
  out o_net bigint,
  out o_total bigint,
  out o_payout bigint,
  out o_profit bigint,
  out o_snapp_part bigint,
  out o_snapp_charge bigint,
  out o_cash_charge bigint,
  out o_snapp_deposit bigint,
  out o_snapp_fee bigint
)
language plpgsql immutable set search_path = public as $$
declare
  v_net bigint;
  v_payout bigint;
  v_total bigint;
  v_ship_snap bigint;
  v_remaining bigint;
  v_expected bigint;
  v_fee bigint;
  v_rounded bigint;
begin
  if p_sub is null or p_cogs is null or p_ship_fee is null then
    raise exception 'خطای محاسباتی: ورودی نامعتبر است';
  end if;
  if p_method not in ('cash', 'snapp', 'mixed') then
    raise exception 'روش پرداخت نامعتبر است';
  end if;
  if coalesce(p_ship_pay, 'cash') not in ('cash', 'snapp') then
    raise exception 'روش پرداخت هزینه ارسال نامعتبر است';
  end if;
  if p_discount is null or p_discount < 0 then
    raise exception 'تخفیف نمی‌تواند منفی باشد';
  end if;
  if p_discount > p_sub then
    raise exception 'تخفیف از مبلغ کالاها بیشتر است';
  end if;
  if p_cogs < 0 then raise exception 'بهای تمام‌شده نامعتبر است'; end if;

  v_net := p_sub - p_discount;
  o_net := v_net;
  v_payout := v_net + p_ship_fee;
  o_payout := v_payout;
  o_profit := v_net - p_cogs;
  v_ship_snap := case when coalesce(p_ship_pay, 'cash') = 'snapp' then p_ship_fee else 0 end;

  o_snapp_part := 0;
  o_snapp_charge := 0;
  o_cash_charge := 0;
  o_snapp_deposit := 0;
  o_snapp_fee := 0;

  if p_method = 'mixed' then
    if p_cash_part is null or p_snapp_part is null then
      raise exception 'مبلغ نقدی و مبلغ اسنپ‌پی برای پرداخت ترکیبی الزامی است';
    end if;
    if p_cash_part < 0 then
      raise exception 'مبلغ نقدی باید عدد صحیح و ۰ یا بیشتر باشد';
    end if;
    if p_snapp_part < 1 then
      raise exception 'مبلغ اسنپ‌پی باید عدد صحیح و حداقل ۱ باشد';
    end if;
    if p_mult is null or p_mult <= 0 or p_mult > 10 then
      raise exception 'ضریب اسنپ‌پی نامعتبر است';
    end if;
    v_remaining := v_net - p_cash_part;
    if v_remaining <= 0 then
      raise exception 'مبلغ نقدی نباید از مبلغ کالاها پس از تخفیف بیشتر یا برابر باشد؛ برای پرداخت کامل از روش نقدی استفاده کنید';
    end if;
    v_expected := public.round_to_step(v_remaining::numeric * p_mult, 1000);
    if v_expected < v_remaining then
      v_expected := ((v_remaining + 999) / 1000) * 1000;
    end if;
    if p_snapp_part < v_remaining then
      raise exception 'مبلغ اسنپ‌پی واردشده % تومان از باقی‌مانده کالاها (% تومان) بعد از نقدی کمتر است؛ نقدی و مبلغ اسنپ‌پی را با هم بررسی کنید',
        p_snapp_part, v_remaining;
    end if;
    if abs(p_snapp_part - v_expected) > 5000 then
      raise exception 'مبلغ اسنپ‌پی واردشده % تومان با نقدی % تومان هم‌خوانی ندارد؛ مبلغ مورد انتظار اسنپ‌پی % تومان است',
        p_snapp_part, p_cash_part, v_expected;
    end if;
    v_fee := p_cash_part + p_snapp_part - v_net;
    if v_fee < 0 then
      raise exception 'مبلغ اسنپ‌پی واردشده % تومان از باقی‌مانده کالاها (% تومان) بعد از نقدی کمتر است؛ نقدی و مبلغ اسنپ‌پی را با هم بررسی کنید',
        p_snapp_part, v_remaining;
    end if;
    o_snapp_part := p_snapp_part;
    o_snapp_fee := v_fee;
    o_snapp_charge := p_snapp_part + v_ship_snap;
    o_cash_charge := p_cash_part + (p_ship_fee - v_ship_snap);
    o_snapp_deposit := v_remaining + v_ship_snap;
    v_total := o_snapp_charge + o_cash_charge;
  elsif p_method = 'snapp' then
    if coalesce(p_snapp_part, 0) <> 0 then
      raise exception 'مبلغ اسنپ‌پی فقط برای پرداخت ترکیبی است';
    end if;
    if p_mult is null or p_mult <= 0 or p_mult > 10 then
      raise exception 'ضریب اسنپ‌پی نامعتبر است';
    end if;
    if p_step is null or p_step <= 0 then
      raise exception 'تنظیمات نامعتبر است';
    end if;
    v_rounded := public.round_to_step(v_net::numeric * p_mult, p_step);
    if v_rounded < v_net then
      v_rounded := ((v_net + p_step - 1) / p_step) * p_step;
    end if;
    o_snapp_fee := v_rounded - v_net;
    v_total := v_rounded + p_ship_fee;
    o_snapp_charge := v_rounded + v_ship_snap;
    o_cash_charge := p_ship_fee - v_ship_snap;
    o_snapp_deposit := v_net + v_ship_snap;
  else
    if coalesce(p_snapp_part, 0) <> 0 or coalesce(p_cash_part, 0) <> 0 then
      raise exception 'مبلغ اسنپ‌پی فقط برای پرداخت ترکیبی است';
    end if;
    v_total := v_net + p_ship_fee;
    o_snapp_charge := v_ship_snap;
    o_cash_charge := v_net + (p_ship_fee - v_ship_snap);
    o_snapp_deposit := v_ship_snap;
  end if;
  o_total := v_total;

  if o_snapp_charge + o_cash_charge <> o_total
     or o_snapp_deposit + o_cash_charge <> o_payout
     or o_profit + p_cogs <> o_net
     or o_total <> o_payout + o_snapp_fee
     or o_snapp_charge <> o_snapp_deposit + o_snapp_fee
     or o_snapp_fee < 0 then
    raise exception 'خطای محاسباتی: سهم‌ها با پرداختی برابر نیستند';
  end if;
end;
$$;

-- ------------------------------------------------------- 3. order RPCs
create or replace function public.order_history_entry(p_status text, p_note text)
returns jsonb language plpgsql as $$
begin
  return jsonb_build_object(
    'status', p_status,
    'at', now(),
    'by', auth.uid(),
    'note', coalesce(nullif(trim(p_note), ''), null)
  );
end;
$$;

create or replace function public.create_order(
  p_items jsonb,                       -- [{product_id, variant_id?, qty}]
  p_customer text,
  p_phone text,
  p_address text,
  p_postal_code text,
  p_shipping_method text,
  p_method text,
  p_discount bigint default 0,
  p_note text default null,
  p_status text default null,
  p_snapp_part bigint default null,
  p_shipping_payment_method text default null,
  p_cash_part bigint default null,
  p_snapp_multiplier numeric default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_postal text;
  v_lines jsonb;
  v_sub bigint := 0;
  v_cogs bigint := 0;
  v_discount bigint := coalesce(p_discount, 0);
  v_ship_fee bigint;
  v_net bigint;
  v_profit bigint;
  v_total bigint;
  v_payout bigint;
  v_snapp_part bigint;
  v_snapp_charge bigint;
  v_cash_charge bigint;
  v_snapp_deposit bigint;
  v_snapp_fee bigint;
  v_ship_pay text;
  v_post_fee bigint;
  v_mult numeric;
  v_step bigint;
  v_status text;
  v_order_id uuid;
  v_items jsonb := '[]'::jsonb;
  v_expected integer := 0;
  v_seen integer := 0;
  v_hist jsonb;
  rec record;
  pr record;
  vr record;
  v_sale bigint;
  v_cost bigint;
  v_qty integer;
  v_brand text;
  v_allow boolean := public.setting_bool('allow_negative_stock', false);
begin
  if v_uid is null then raise exception 'ابتدا وارد شوید'; end if;
  if not public.is_member() then raise exception 'پروفایل شما یافت نشد'; end if;

  if p_shipping_method not in ('post', 'courier') then
    raise exception 'روش ارسال نامعتبر است';
  end if;
  if p_method not in ('cash', 'snapp', 'mixed') then
    raise exception 'روش پرداخت نامعتبر است';
  end if;
  v_ship_pay := coalesce(nullif(trim(p_shipping_payment_method), ''),
                         case when p_method = 'mixed' then 'cash' else p_method end);
  if v_ship_pay not in ('cash', 'snapp') then
    raise exception 'روش پرداخت هزینه ارسال نامعتبر است';
  end if;
  if v_discount < 0 then raise exception 'تخفیف نمی‌تواند منفی باشد'; end if;

  if char_length(trim(coalesce(p_customer, ''))) = 0 then
    raise exception 'نام مشتری اجباری است';
  end if;
  v_postal := regexp_replace(public.normalize_digits(coalesce(p_postal_code, '')), '[^0-9]', '', 'g');
  if char_length(v_postal) <> 10 then
    raise exception 'کد پستی باید دقیقاً ۱۰ رقم باشد';
  end if;
  if char_length(trim(coalesce(p_address, ''))) = 0 then
    raise exception 'آدرس اجباری است';
  end if;
  if char_length(trim(public.normalize_digits(coalesce(p_phone, '')))) < 10 then
    raise exception 'شماره تماس معتبر نیست';
  end if;
  if coalesce(p_note, '') <> '' and char_length(p_note) > 1000 then
    raise exception 'یادداشت خیلی بلند است';
  end if;

  v_post_fee := public.setting_int('post_fee', 190000);
  v_mult := public.setting_num('snapp_multiplier', 1.15);
  v_step := public.setting_int('rounding_step', 5000);
  if p_snapp_multiplier is not null then
    if p_snapp_multiplier <= 0 or p_snapp_multiplier > 10 then
      raise exception 'ضریب اسنپ‌پی نامعتبر است';
    end if;
    v_mult := p_snapp_multiplier;
  end if;

  if p_method = 'mixed' and p_cash_part is null then
    raise exception 'مبلغ نقدی برای پرداخت ترکیبی الزامی است';
  end if;

  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'حداقل یک کالا انتخاب کنید';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as e
     where coalesce(e->>'product_id', '')
             !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or coalesce(public.normalize_digits(e->>'qty'), '') !~ '^[1-9][0-9]{0,5}$'
        or (e ? 'variant_id' and e->>'variant_id' is not null and e->>'variant_id' <> ''
            and (e->>'variant_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  ) then
    raise exception 'اطلاعات کالاهای سفارش نامعتبر است';
  end if;

  -- merge duplicates, keeping the order in which each line first appears
  select coalesce(jsonb_agg(jsonb_build_object(
           'product_id', pid,
           'variant_id', vid,
           'qty', qty) order by ord), '[]'::jsonb)
    into v_lines
    from (
      select (e->>'product_id')::uuid as pid,
             nullif(e->>'variant_id', '')::uuid as vid,
             sum(public.normalize_digits(e->>'qty')::integer) as qty,
             min(ord) as ord
        from jsonb_array_elements(p_items) with ordinality as t(e, ord)
       group by 1, 2
    ) t;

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
    if v_qty is null or v_qty < 1 then raise exception 'تعداد کالا نامعتبر است'; end if;

    select * into pr from public.products where id = rec.pid for update;
    if not found then raise exception 'یکی از محصولات انتخاب‌شده وجود ندارد'; end if;
    if pr.archived then raise exception 'محصول «%» بایگانی شده است', pr.name; end if;
    if pr.manual_unavailable then raise exception 'محصول «%» ناموجود است', pr.name; end if;

    -- snapshot the brand text: renaming/archiving a brand never rewrites history
    v_brand := null;
    if pr.brand_id is not null then
      select b.name into v_brand from public.brands b where b.id = pr.brand_id;
    end if;

    if rec.vid is not null then
      select * into vr from public.product_variants
       where id = rec.vid and product_id = pr.id for update;
      if not found then raise exception 'نوع انتخاب‌شده برای «%» پیدا نشد', pr.name; end if;
      if vr.archived then raise exception 'نوع «%» بایگانی شده است', pr.name; end if;
      v_sale := coalesce(vr.sale_price, pr.sale_price);
      v_cost := coalesce(vr.purchase_price, pr.purchase_price);
      if vr.stock < v_qty and not v_allow then
        raise exception 'موجودی «%» کافی نیست (موجودی: %)', pr.name || ' / ' || vr.name, vr.stock;
      end if;
      if not v_allow and not vr.available then
        raise exception 'محصول «%» ناموجود است', pr.name || ' / ' || vr.name;
      end if;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'product_id', pr.id, 'variant_id', vr.id,
        'name', pr.name, 'variant_name', vr.name,
        'brand_id', pr.brand_id, 'brand', v_brand, 'legacy_name', false,
        'qty', v_qty, 'sale', v_sale, 'cost', v_cost));
    else
      if exists (select 1 from public.product_variants
                  where product_id = pr.id and not archived) then
        raise exception 'برای «%» ابتدا نوع محصول را انتخاب کنید', pr.name;
      end if;
      v_sale := pr.sale_price;
      v_cost := pr.purchase_price;
      if pr.stock < v_qty and not v_allow then
        raise exception 'موجودی «%» کافی نیست (موجودی: %)', pr.name, pr.stock;
      end if;
      if not v_allow and not pr.available then
        raise exception 'محصول «%» ناموجود است', pr.name;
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
    raise exception 'یکی از محصولات انتخاب‌شده وجود ندارد';
  end if;
  if v_discount > v_sub then
    raise exception 'تخفیف از مبلغ کالاها بیشتر است';
  end if;

  v_ship_fee := case when p_shipping_method = 'post' then v_post_fee else 0 end;

  select a.o_net, a.o_total, a.o_payout, a.o_profit, a.o_snapp_part,
         a.o_snapp_charge, a.o_cash_charge, a.o_snapp_deposit, a.o_snapp_fee
    into v_net, v_total, v_payout, v_profit, v_snapp_part,
         v_snapp_charge, v_cash_charge, v_snapp_deposit, v_snapp_fee
    from public.order_amounts(
      v_sub, v_cogs, v_discount, v_ship_fee, p_method,
      p_snapp_part, p_cash_part, v_mult, v_step, v_ship_pay) as a;

  if p_method = 'snapp' or p_method = 'mixed' or v_ship_pay = 'snapp' then
    v_status := 'awaiting_snapp';
  else
    v_status := coalesce(p_status, 'new');
    if v_status not in ('new', 'paid') then
      raise exception 'وضعیت اولیه برای سفارش نقدی باید new یا paid باشد';
    end if;
  end if;

  v_hist := jsonb_build_array(jsonb_build_object(
    'status', v_status, 'at', now(), 'by', v_uid));

  insert into public.orders (
    customer, phone, address, postal_code, items, method, shipping_method,
    shipping_payment_method, shipping_fee, snapp_multiplier, rounding_step,
    discount, sub, net, cogs, profit, total, payout,
    snapp_part, snapp_charge, cash_charge, snapp_fee, snapp_deposit,
    fee_in_snapp, status, status_history, note, last_actor
  ) values (
    trim(p_customer), trim(public.normalize_digits(p_phone)), trim(p_address), v_postal,
    v_items, p_method, p_shipping_method, v_ship_pay, v_ship_fee, v_mult, v_step,
    v_discount, v_sub, v_net, v_cogs, v_profit, v_total, v_payout,
    v_snapp_part, v_snapp_charge, v_cash_charge, v_snapp_fee, v_snapp_deposit,
    true, v_status, v_hist, coalesce(p_note, ''), v_uid
  ) returning id into v_order_id;

  -- stock down, one movement per line
  for rec in
    select (e->>'product_id')::uuid as pid,
           nullif(e->>'variant_id', '')::uuid as vid,
           (e->>'qty')::integer as qty
      from jsonb_array_elements(v_items) as e
  loop
    perform public.apply_stock_delta(rec.pid, rec.vid, -rec.qty, 'sale', v_order_id, null, null);
  end loop;

  return v_order_id;
end;
$$;

create or replace function public.set_order_status(
  p_order_id uuid,
  p_status text,
  p_tracking text default null,
  p_note text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  o record;
  v_next text[];
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_status not in ('new','awaiting_snapp','paid','settled','shipped','delivered','cancelled') then
    raise exception 'وضعیت نامعتبر است';
  end if;

  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'سفارش پیدا نشد'; end if;
  if o.status = p_status then raise exception 'سفارش همین وضعیت را دارد'; end if;

  if p_status = 'cancelled' then
    perform public.cancel_order(p_order_id);
    return;
  end if;

  v_next := case o.status
    when 'new' then array['paid','cancelled']
    when 'awaiting_snapp' then array['paid','cancelled']
    when 'paid' then array['settled','cancelled']
    when 'settled' then array['shipped','cancelled']
    when 'shipped' then array['delivered']
    else array[]::text[]
  end;
  if not (p_status = any(v_next)) then
    raise exception 'تغییر وضعیت از «%» به «%» مجاز نیست', o.status, p_status;
  end if;

  update public.orders
     set status = p_status,
         tracking = case when p_status = 'shipped'
                              and char_length(trim(coalesce(p_tracking, ''))) > 0
                         then left(trim(p_tracking), 60) else tracking end,
         last_actor = auth.uid(),
         status_history = status_history || public.order_history_entry(p_status, p_note)
   where id = p_order_id;
end;
$$;

create or replace function public.cancel_order(p_order_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  o record;
  it record;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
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
     set status = 'cancelled',
         stock_restored = true,
         last_actor = auth.uid(),
         status_history = status_history || public.order_history_entry('cancelled', null)
   where id = p_order_id;
end;
$$;

create or replace function public.bulk_set_status(p_order_ids uuid[], p_target text)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_from text[];
  v_count integer := 0;
  r record;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  v_from := case p_target
    when 'paid' then array['new','awaiting_snapp']
    when 'settled' then array['paid']
    when 'shipped' then array['settled']
    when 'delivered' then array['shipped']
    else null
  end;
  if v_from is null then raise exception 'وضعیت مقصد نامعتبر است'; end if;

  for r in
    select id from public.orders
     where id = any(p_order_ids) and status = any(v_from)
     order by created_at for update
  loop
    update public.orders
       set status = p_target,
           last_actor = auth.uid(),
           status_history = status_history || public.order_history_entry(p_target, null)
     where id = r.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create or replace function public.set_tracking(p_order_id uuid, p_tracking text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if not exists (select 1 from public.orders where id = p_order_id) then
    raise exception 'سفارش پیدا نشد';
  end if;
  update public.orders
     set tracking = left(trim(coalesce(p_tracking, '')), 60),
         last_actor = auth.uid()
   where id = p_order_id and status <> 'cancelled';
  if not found then raise exception 'سفارش لغوشده است و قابل ویرایش نیست'; end if;
end;
$$;

create or replace function public.update_order_info(
  p_order_id uuid, p_customer text, p_phone text,
  p_address text, p_postal_code text, p_note text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare o record; v_postal text;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'سفارش پیدا نشد'; end if;
  if o.status = 'cancelled' then raise exception 'سفارش لغوشده قابل ویرایش نیست'; end if;
  if char_length(trim(coalesce(p_customer, ''))) = 0 then raise exception 'نام مشتری اجباری است'; end if;
  v_postal := regexp_replace(public.normalize_digits(coalesce(p_postal_code, '')), '[^0-9]', '', 'g');
  if char_length(v_postal) <> 10 then raise exception 'کد پستی باید دقیقاً ۱۰ رقم باشد'; end if;
  if char_length(trim(coalesce(p_address, ''))) = 0 then raise exception 'آدرس اجباری است'; end if;
  if char_length(trim(public.normalize_digits(coalesce(p_phone, '')))) < 10 then
    raise exception 'شماره تماس معتبر نیست';
  end if;
  if coalesce(p_note, '') <> '' and char_length(p_note) > 1000 then
    raise exception 'یادداشت خیلی بلند است';
  end if;
  update public.orders
     set customer = trim(p_customer),
         phone = trim(public.normalize_digits(p_phone)),
         address = trim(p_address),
         postal_code = v_postal,
         note = coalesce(p_note, ''),
         last_actor = auth.uid()
   where id = p_order_id;
end;
$$;

create or replace function public.set_pin(p_order_id uuid, p_pinned boolean, p_pin_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  update public.orders
     set pinned = p_pinned,
         pin_note = case when p_pinned then left(coalesce(p_pin_note, ''), 300) else '' end,
         pinned_at = case when p_pinned then now() else null end,
         last_actor = auth.uid()
   where id = p_order_id;
  if not found then raise exception 'سفارش پیدا نشد'; end if;
end;
$$;

create or replace function public.bulk_set_tracking(
  p_items jsonb, p_overwrite boolean default false, p_mark_shipped boolean default false
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  e record;
  o record;
  v_updated integer := 0;
  v_skipped jsonb := '[]'::jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 500 then
    raise exception 'فهرست کدهای رهگیری نامعتبر است';
  end if;
  for e in select * from jsonb_array_elements(p_items) loop
    begin
      select * into o from public.orders
       where id = (e->>'order_id')::uuid for update;
      if not found then raise exception 'سفارش پیدا نشد';
      elsif o.status = 'cancelled' then raise exception 'سفارش لغو شده است';
      elsif o.tracking <> '' and not p_overwrite then raise exception 'کد رهگیری دارد';
      end if;
      update public.orders
         set tracking = left(trim(e->>'tracking'), 60),
             status = case when p_mark_shipped and status in ('paid','settled')
                           then 'shipped' else status end,
             status_history = case when p_mark_shipped and status in ('paid','settled')
                              then status_history || public.order_history_entry('shipped', 'ورود کد از فهرست پست')
                              else status_history end,
             last_actor = auth.uid()
       where id = o.id;
      v_updated := v_updated + 1;
    exception when others then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object(
        'order_id', e->>'order_id', 'reason', sqlerrm));
    end;
  end loop;
  return jsonb_build_object('updated', v_updated, 'skipped', v_skipped);
end;
$$;

-- --------------------------------------------------------------- 4. returns
create table if not exists public.order_returns (
  id            uuid primary key default gen_random_uuid(),
  order_id      uuid not null references public.orders(id) on delete cascade,
  created_at    timestamptz not null default now(),
  lines         jsonb not null default '[]'::jsonb,  -- [{item_index, qty, restock}]
  refund_amount bigint not null default 0 check (refund_amount >= 0),
  refund_method text not null default 'cash',
  restock_cogs  bigint not null default 0,
  note          text not null default '',
  voided        boolean not null default false,
  voided_at     timestamptz,
  actor         uuid
);
alter table public.order_returns enable row level security;
create index if not exists returns_order_idx on public.order_returns (order_id);
create index if not exists returns_created_idx on public.order_returns (created_at);

drop policy if exists returns_select on public.order_returns;
create policy returns_select on public.order_returns
  for select to authenticated using (public.is_member());

create or replace function public.create_return(
  p_order_id uuid,
  p_lines jsonb,
  p_refund bigint default null,
  p_refund_method text default 'cash',
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  o record;
  v_return_id uuid;
  v_default bigint := 0;
  v_cogs bigint := 0;
  v_restock integer := 0;
  e record;
  item jsonb;
  v_idx integer;
  v_qty integer;
  v_sold integer;
  v_prev integer;
  v_sale bigint;
  v_cost bigint;
  v_line_total bigint;
  v_refund bigint;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'سفارش پیدا نشد'; end if;
  if o.status = 'cancelled' then raise exception 'سفارش لغو شده قابل مرجوعی نیست'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'حداقل یک قلم برای مرجوعی انتخاب کنید';
  end if;

  for e in select value as v from jsonb_array_elements(p_lines) loop
    v_idx := (e.v->>'item_index')::integer;
    v_qty := (e.v->>'qty')::integer;
    if v_idx is null or v_idx < 0 or v_idx >= jsonb_array_length(o.items) then
      raise exception 'قلم مرجوعی نامعتبر است';
    end if;
    if v_qty is null or v_qty < 1 then raise exception 'تعداد مرجوعی نامعتبر است'; end if;
    item := o.items -> v_idx;
    v_sold := (item->>'qty')::integer;
    select coalesce(sum((l->>'qty')::integer), 0) into v_prev
      from public.order_returns r, jsonb_array_elements(r.lines) l
     where r.order_id = o.id and not r.voided
       and (l->>'item_index')::integer = v_idx;
    if v_prev + v_qty > v_sold then
      raise exception 'تعداد مرجوعی «%» از تعداد فروخته‌شده بیشتر است', item->>'name';
    end if;

    v_sale := (item->>'sale')::bigint;
    v_cost := (item->>'cost')::bigint;
    v_line_total := v_qty * v_sale;
    v_default := v_default + v_line_total
      - case when o.sub > 0 then round(o.discount::numeric * v_line_total / o.sub)::bigint else 0 end;
    if coalesce((e.v->>'restock')::boolean, false) then
      v_restock := v_restock + v_qty;
      v_cogs := v_cogs + v_qty * v_cost;
    end if;
  end loop;

  v_refund := coalesce(p_refund, v_default);
  if v_refund < 0 then raise exception 'مبلغ مرجوعی نامعتبر است'; end if;

  insert into public.order_returns (order_id, lines, refund_amount, refund_method, restock_cogs, note, actor)
  values (o.id, p_lines, v_refund, coalesce(nullif(p_refund_method, ''), 'cash'), v_cogs, coalesce(p_note, ''), auth.uid())
  returning id into v_return_id;

  for e in select value as v from jsonb_array_elements(p_lines) loop
    if coalesce((e.v->>'restock')::boolean, false) then
      item := o.items -> ((e.v->>'item_index')::integer);
      perform public.apply_stock_delta(
        (item->>'product_id')::uuid,
        nullif(item->>'variant_id', '')::uuid,
        (e.v->>'qty')::integer,
        'return_restock', o.id, v_return_id, 'مرجوعی');
    end if;
  end loop;

  return v_return_id;
end;
$$;

create or replace function public.void_return(p_return_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  r record;
  o record;
  e record;
  item jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select * into r from public.order_returns where id = p_return_id for update;
  if not found then raise exception 'مرجوعی پیدا نشد'; end if;
  if r.voided then return; end if;
  select * into o from public.orders where id = r.order_id;
  for e in select value as v from jsonb_array_elements(r.lines) loop
    if coalesce((e.v->>'restock')::boolean, false) then
      item := o.items -> ((e.v->>'item_index')::integer);
      if exists (select 1 from public.products where id = (item->>'product_id')::uuid) then
        perform public.apply_stock_delta(
          (item->>'product_id')::uuid,
          nullif(item->>'variant_id', '')::uuid,
          -(e.v->>'qty')::integer,
          'return_restock', o.id, r.id, 'ابطال مرجوعی');
      end if;
    end if;
  end loop;
  update public.order_returns set voided = true, voided_at = now() where id = p_return_id;
end;
$$;

-- ------------------------------------------------------ 5. expenses + audit
create table if not exists public.expenses (
  id         uuid primary key default gen_random_uuid(),
  spent_on   date not null default current_date,
  amount     bigint not null check (amount > 0),
  category   text not null default 'سایر',
  note       text not null default '',
  voided     boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid
);
alter table public.expenses enable row level security;
create index if not exists expenses_date_idx on public.expenses (spent_on desc);

drop policy if exists expenses_select on public.expenses;
create policy expenses_select on public.expenses
  for select to authenticated using (public.is_member());

create or replace function public.add_expense(
  p_spent_on date, p_amount bigint, p_category text, p_note text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'مبلغ هزینه باید بیشتر از صفر باشد'; end if;
  if coalesce(trim(p_category), '') = '' then raise exception 'دسته هزینه الزامی است'; end if;
  insert into public.expenses (spent_on, amount, category, note, created_by)
  values (coalesce(p_spent_on, current_date), p_amount, trim(p_category), coalesce(p_note, ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.update_expense(
  p_id uuid, p_spent_on date, p_amount bigint, p_category text, p_note text default null
) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'مبلغ هزینه باید بیشتر از صفر باشد'; end if;
  update public.expenses
     set spent_on = coalesce(p_spent_on, spent_on),
         amount = p_amount,
         category = trim(p_category),
         note = coalesce(p_note, '')
   where id = p_id and not voided;
  if not found then raise exception 'هزینه پیدا نشد'; end if;
end;
$$;

create or replace function public.delete_expense(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  update public.expenses set voided = true where id = p_id and not voided;
  if not found then raise exception 'هزینه پیدا نشد'; end if;
end;
$$;

create table if not exists public.audit_log (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  actor      uuid,
  entity     text not null,
  entity_id  text not null,
  action     text not null,
  before     jsonb,
  after      jsonb
);
alter table public.audit_log enable row level security;
create index if not exists audit_log_entity_idx on public.audit_log (entity, entity_id, at desc);

create or replace function public.audit_write(
  p_entity text, p_entity_id text, p_action text, p_before jsonb, p_after jsonb
) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (actor, entity, entity_id, action, before, after)
  values (auth.uid(), p_entity, p_entity_id, p_action, p_before, p_after);
end;
$$;

-- admin edit: restores the old stock, applies the new lines, recomputes money
create or replace function public.admin_update_order(p_order_id uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  o record;
  it record;
  rec record;
  pr record;
  vr record;
  v_lines jsonb;
  v_items jsonb := '[]'::jsonb;
  v_sub bigint := 0;
  v_cogs bigint := 0;
  v_discount bigint;
  v_ship_fee bigint;
  v_total bigint; v_payout bigint; v_net bigint; v_profit bigint;
  v_snapp_part bigint; v_snapp_charge bigint; v_cash_charge bigint;
  v_snapp_deposit bigint; v_snapp_fee bigint;
  v_method text; v_ship text; v_ship_pay text;
  v_postal text;
  v_mult numeric; v_step bigint; v_post_fee bigint;
  v_qty integer; v_sale bigint; v_cost bigint;
  v_brand text;
  v_allow boolean := public.setting_bool('allow_negative_stock', false);
  v_before jsonb;
  v_after jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'سفارش پیدا نشد'; end if;

  v_before := to_jsonb(o);

  -- restore the old quantities first (one transaction: a failure rolls all back)
  if not o.stock_restored then
    for it in
      select (e->>'product_id')::uuid as pid, nullif(e->>'variant_id', '')::uuid as vid,
             (e->>'qty')::integer as qty
        from jsonb_array_elements(o.items) as e
    loop
      if exists (select 1 from public.products where id = it.pid) then
        perform public.apply_stock_delta(it.pid, it.vid, it.qty, 'adjust', o.id, null, 'ویرایش سفارش');
      end if;
    end loop;
  end if;

  v_lines := coalesce(p_data->'items', o.items);
  v_method := coalesce(p_data->>'method', o.method);
  v_ship := coalesce(p_data->>'shipping_method', o.shipping_method);
  v_ship_pay := coalesce(p_data->>'shipping_payment_method', o.shipping_payment_method);
  v_discount := coalesce((p_data->>'discount')::bigint, o.discount);
  v_mult := coalesce((p_data->>'snapp_multiplier')::numeric, o.snapp_multiplier);
  v_step := coalesce((p_data->>'rounding_step')::bigint, o.rounding_step);
  v_post_fee := public.setting_int('post_fee', 190000);
  if v_method not in ('cash','snapp','mixed') then raise exception 'روش پرداخت نامعتبر است'; end if;
  if v_ship not in ('post','courier') then raise exception 'روش ارسال نامعتبر است'; end if;
  if v_ship_pay not in ('cash','snapp') then raise exception 'روش پرداخت هزینه ارسال نامعتبر است'; end if;

  if jsonb_typeof(v_lines) <> 'array' or jsonb_array_length(v_lines) = 0 then
    raise exception 'حداقل یک کالا انتخاب کنید';
  end if;

  for rec in
    select (e->>'product_id')::uuid as pid,
           nullif(e->>'variant_id', '')::uuid as vid,
           sum((e->>'qty')::integer) as qty
      from jsonb_array_elements(v_lines) with ordinality as t(e, ord)
     group by 1, 2
     order by min(ord)
  loop
    v_qty := rec.qty;
    if v_qty is null or v_qty < 1 then raise exception 'تعداد کالا نامعتبر است'; end if;
    select * into pr from public.products where id = rec.pid for update;
    if not found then raise exception 'یکی از محصولات انتخاب‌شده وجود ندارد'; end if;
    if pr.archived then raise exception 'محصول «%» بایگانی شده است', pr.name; end if;

    v_brand := null;
    if pr.brand_id is not null then
      select b.name into v_brand from public.brands b where b.id = pr.brand_id;
    end if;

    if rec.vid is not null then
      select * into vr from public.product_variants
       where id = rec.vid and product_id = pr.id for update;
      if not found then raise exception 'نوع محصول پیدا نشد'; end if;
      v_sale := coalesce(vr.sale_price, pr.sale_price);
      v_cost := coalesce(vr.purchase_price, pr.purchase_price);
      if vr.stock < v_qty and not v_allow then raise exception 'موجودی «%» کافی نیست (موجودی: %)', pr.name, vr.stock; end if;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'product_id', pr.id, 'variant_id', vr.id,
        'name', pr.name, 'variant_name', vr.name,
        'brand_id', pr.brand_id, 'brand', v_brand, 'legacy_name', false,
        'qty', v_qty, 'sale', v_sale, 'cost', v_cost));
    else
      v_sale := pr.sale_price;
      v_cost := pr.purchase_price;
      if pr.stock < v_qty and not v_allow then raise exception 'موجودی «%» کافی نیست (موجودی: %)', pr.name, pr.stock; end if;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'product_id', pr.id, 'variant_id', null,
        'name', pr.name, 'variant_name', null,
        'brand_id', pr.brand_id, 'brand', v_brand, 'legacy_name', false,
        'qty', v_qty, 'sale', v_sale, 'cost', v_cost));
    end if;
    v_sub := v_sub + v_qty * v_sale;
    v_cogs := v_cogs + v_qty * v_cost;
  end loop;

  if v_discount < 0 or v_discount > v_sub then
    raise exception 'تخفیف از مبلغ کالاها بیشتر است';
  end if;
  v_ship_fee := case when v_ship = 'post' then v_post_fee else 0 end;

  select a.o_net, a.o_total, a.o_payout, a.o_profit, a.o_snapp_part,
         a.o_snapp_charge, a.o_cash_charge, a.o_snapp_deposit, a.o_snapp_fee
    into v_net, v_total, v_payout, v_profit, v_snapp_part,
         v_snapp_charge, v_cash_charge, v_snapp_deposit, v_snapp_fee
    from public.order_amounts(
      v_sub, v_cogs, v_discount, v_ship_fee, v_method,
      (p_data->>'snapp_part')::bigint, (p_data->>'cash_part')::bigint,
      v_mult, v_step, v_ship_pay) as a;

  v_postal := regexp_replace(public.normalize_digits(coalesce(p_data->>'postal_code', o.postal_code)), '[^0-9]', '', 'g');
  if char_length(v_postal) <> 10 then raise exception 'کد پستی باید دقیقاً ۱۰ رقم باشد'; end if;
  if char_length(trim(coalesce(p_data->>'customer', o.customer))) = 0 then
    raise exception 'نام مشتری اجباری است';
  end if;
  if char_length(trim(coalesce(p_data->>'address', o.address))) = 0 then
    raise exception 'آدرس اجباری است';
  end if;

  update public.orders set
    customer = trim(coalesce(p_data->>'customer', o.customer)),
    phone = trim(public.normalize_digits(coalesce(p_data->>'phone', o.phone))),
    address = trim(coalesce(p_data->>'address', o.address)),
    postal_code = v_postal,
    note = coalesce(p_data->>'note', o.note),
    items = v_items,
    method = v_method,
    shipping_method = v_ship,
    shipping_payment_method = v_ship_pay,
    shipping_fee = v_ship_fee,
    snapp_multiplier = v_mult,
    rounding_step = v_step,
    discount = v_discount,
    sub = v_sub, net = v_net, cogs = v_cogs, profit = v_profit,
    total = v_total, payout = v_payout,
    snapp_part = v_snapp_part, snapp_charge = v_snapp_charge,
    cash_charge = v_cash_charge, snapp_fee = v_snapp_fee,
    snapp_deposit = v_snapp_deposit,
    fee_in_snapp = true,
    tracking = left(trim(coalesce(p_data->>'tracking', o.tracking)), 60),
    stock_restored = false,
    last_actor = auth.uid()
  where id = o.id;

  for rec in
    select (e->>'product_id')::uuid as pid, nullif(e->>'variant_id', '')::uuid as vid,
           (e->>'qty')::integer as qty
      from jsonb_array_elements(v_items) as e
  loop
    perform public.apply_stock_delta(rec.pid, rec.vid, -rec.qty, 'adjust', o.id, null, 'ویرایش سفارش');
  end loop;

  select to_jsonb(x) into v_after from public.orders x where x.id = o.id;
  perform public.audit_write('order', o.id::text, 'update', v_before, v_after);
end;
$$;

create or replace function public.admin_delete_order(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o record; it record;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'سفارش پیدا نشد'; end if;
  if not o.stock_restored then
    for it in
      select (e->>'product_id')::uuid as pid, nullif(e->>'variant_id', '')::uuid as vid,
             (e->>'qty')::integer as qty
        from jsonb_array_elements(o.items) as e
    loop
      if exists (select 1 from public.products where id = it.pid) then
        perform public.apply_stock_delta(it.pid, it.vid, it.qty, 'adjust', null, null, 'حذف سفارش');
      end if;
    end loop;
  end if;
  perform public.audit_write('order', o.id::text, 'delete', to_jsonb(o), null);
  delete from public.orders where id = o.id;
end;
$$;

create or replace function public.admin_restore_order(p_audit_id bigint)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  a record; v_before jsonb; v_id uuid; it record;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select * into a from public.audit_log where id = p_audit_id and entity = 'order' and action = 'delete';
  if not found then raise exception 'رکورد حذف پیدا نشد'; end if;
  v_before := a.before;
  v_id := coalesce((v_before->>'id')::uuid, gen_random_uuid());
  if exists (select 1 from public.orders where id = v_id) then
    raise exception 'این سفارش قبلاً بازیابی شده است';
  end if;

  for it in
    select (e->>'product_id')::uuid as pid, nullif(e->>'variant_id', '')::uuid as vid,
           (e->>'qty')::integer as qty
      from jsonb_array_elements(v_before->'items') as e
  loop
    perform public.apply_stock_delta(it.pid, it.vid, -it.qty, 'adjust', v_id, null, 'بازیابی سفارش');
  end loop;

  insert into public.orders (
    id, created_at, customer, phone, address, postal_code, items, method,
    shipping_method, shipping_payment_method, shipping_fee, snapp_multiplier,
    rounding_step, discount, sub, net, cogs, profit, total, payout, snapp_part,
    snapp_charge, cash_charge, fee_in_snapp, snapp_fee, snapp_deposit, status,
    status_history, tracking, note, pinned, pin_note, pinned_at, stock_restored,
    last_actor
  ) values (
    v_id,
    coalesce((v_before->>'created_at')::timestamptz, now()),
    v_before->>'customer', v_before->>'phone', v_before->>'address', v_before->>'postal_code',
    v_before->'items', v_before->>'method', v_before->>'shipping_method',
    v_before->>'shipping_payment_method', (v_before->>'shipping_fee')::bigint,
    (v_before->>'snapp_multiplier')::numeric, (v_before->>'rounding_step')::bigint,
    (v_before->>'discount')::bigint, (v_before->>'sub')::bigint, (v_before->>'net')::bigint,
    (v_before->>'cogs')::bigint, (v_before->>'profit')::bigint, (v_before->>'total')::bigint,
    (v_before->>'payout')::bigint, (v_before->>'snapp_part')::bigint,
    (v_before->>'snapp_charge')::bigint, (v_before->>'cash_charge')::bigint,
    coalesce((v_before->>'fee_in_snapp')::boolean, true), (v_before->>'snapp_fee')::bigint,
    (v_before->>'snapp_deposit')::bigint, v_before->>'status', v_before->'status_history',
    coalesce(v_before->>'tracking', ''), coalesce(v_before->>'note', ''),
    coalesce((v_before->>'pinned')::boolean, false), coalesce(v_before->>'pin_note', ''),
    (v_before->>'pinned_at')::timestamptz, false, auth.uid()
  );
  perform public.audit_write('order', v_id::text, 'restore', null, v_before);
  return v_id;
end;
$$;

create or replace function public.admin_list_audit(p_limit integer default 100)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(a)) from (
      select id, at, actor, entity, entity_id, action, before, after
        from public.audit_log order by id desc limit greatest(1, least(p_limit, 500))
    ) a), '[]'::jsonb);
end;
$$;

-- ------------------------------------- 5.6 catalog writes (single owner)

drop function if exists public.save_product(uuid, text, text, bigint, bigint, boolean, boolean, integer, integer);
create or replace function public.save_product(
  p_id uuid default null,
  p_name text default '',
  p_photo_path text default '',
  p_sale bigint default 0,
  p_cost bigint default 0,
  p_manual_unavailable boolean default false,
  p_archived boolean default false,
  p_sort integer default 0,
  p_initial_stock integer default 0,
  p_brand_id uuid default null,
  p_clear_brand boolean default false
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_name text := trim(coalesce(p_name, ''));
  v_before jsonb;
  v_brand uuid;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if char_length(v_name) = 0 then raise exception 'نام محصول الزامی است'; end if;
  if coalesce(p_sale, 0) < 0 or coalesce(p_cost, 0) < 0 then
    raise exception 'قیمت نباید منفی باشد';
  end if;
  if coalesce(p_initial_stock, 0) < 0 then
    raise exception 'موجودی اولیه نباید منفی باشد';
  end if;

  if p_brand_id is not null then
    select b.id into v_brand from public.brands b
     where b.id = p_brand_id and not b.archived;
    if not found then raise exception 'برند انتخاب‌شده پیدا نشد یا بایگانی است'; end if;
  end if;

  if p_id is null then
    insert into public.products
      (name, photo_path, sale_price, purchase_price,
       manual_unavailable, archived, sort_order, brand_id)
    values
      (v_name, coalesce(p_photo_path, ''), coalesce(p_sale, 0), coalesce(p_cost, 0),
       coalesce(p_manual_unavailable, false), coalesce(p_archived, false), coalesce(p_sort, 0),
       case when coalesce(p_clear_brand, false) then null else v_brand end)
    returning id into v_id;

    if coalesce(p_initial_stock, 0) > 0 then
      perform public.apply_stock_delta(v_id, null, p_initial_stock, 'in', null, null, 'موجودی اولیه');
    end if;
  else
    select to_jsonb(p) into v_before from public.products p where p.id = p_id for update;
    if not found then raise exception 'محصول پیدا نشد'; end if;

    update public.products
       set name = v_name,
           photo_path = coalesce(p_photo_path, photo_path),
           sale_price = coalesce(p_sale, sale_price),
           purchase_price = coalesce(p_cost, purchase_price),
           manual_unavailable = coalesce(p_manual_unavailable, manual_unavailable),
           archived = coalesce(p_archived, archived),
           sort_order = coalesce(p_sort, sort_order),
           brand_id = case
                        when coalesce(p_clear_brand, false) then null
                        when v_brand is not null then v_brand
                        else brand_id
                      end,
           updated_at = now()
     where id = p_id;
    perform public.refresh_product_availability(p_id);
    v_id := p_id;
  end if;

  perform public.audit_write('product', v_id::text,
    case when p_id is null then 'create' else 'update' end,
    v_before, (select to_jsonb(p) from public.products p where p.id = v_id));
  return v_id;
end;
$$;

-- ------------------------------------------------------------- brand RPCs
-- Removes the brand from the start or the end of a product name, comparing
-- through brand_name_key. Never returns an empty string.
create or replace function public.strip_brand_from_name(p_name text, p_brand text)
returns text language plpgsql immutable set search_path = public as $$
declare
  v_words text[];
  v_n integer;
  v_i integer;
  v_key text := public.brand_name_key(p_brand);
  v_candidate text;
  v_rest text;
begin
  if v_key = '' then return p_name; end if;
  v_words := regexp_split_to_array(btrim(coalesce(p_name, '')), '\s+');
  v_n := coalesce(array_length(v_words, 1), 0);
  if v_n < 2 then return p_name; end if;

  -- trailing brand: longest suffix first, always leaving at least one word
  for v_i in reverse 2..v_n loop
    v_candidate := array_to_string(v_words[v_i:v_n], ' ');
    if public.brand_name_key(v_candidate) = v_key then
      v_rest := btrim(array_to_string(v_words[1:v_i - 1], ' '));
      v_rest := regexp_replace(v_rest, '[\s\-–—:,،/|]+$', '');
      return coalesce(nullif(v_rest, ''), p_name);
    end if;
  end loop;

  -- leading brand: longest prefix first, always leaving at least one word
  for v_i in 1..(v_n - 1) loop
    v_candidate := array_to_string(v_words[1:v_i], ' ');
    if public.brand_name_key(v_candidate) = v_key then
      v_rest := btrim(array_to_string(v_words[v_i + 1:v_n], ' '));
      v_rest := regexp_replace(v_rest, '^[\s\-–—:,،/|]+', '');
      return coalesce(nullif(v_rest, ''), p_name);
    end if;
  end loop;

  return p_name;
end;
$$;

create or replace function public.save_brand(p_id uuid default null, p_name text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_name text;
  v_key text;
  v_id uuid := p_id;
  v_before jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  v_name := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  if char_length(v_name) = 0 then raise exception 'نام برند الزامی است'; end if;
  if char_length(v_name) > 80 then raise exception 'نام برند حداکثر ۸۰ کاراکتر است'; end if;
  v_key := public.brand_name_key(v_name);
  if v_key = '' then raise exception 'نام برند معتبر نیست'; end if;

  if exists (select 1 from public.brands b
              where b.name_key = v_key and b.id is distinct from v_id) then
    raise exception 'برندی با این نام از قبل وجود دارد';
  end if;

  if v_id is null then
    insert into public.brands (name, name_key) values (v_name, v_key)
    returning id into v_id;
    perform public.audit_write('brand', v_id::text, 'create', null,
      (select to_jsonb(b) from public.brands b where b.id = v_id));
  else
    select to_jsonb(b) into v_before from public.brands b where b.id = v_id for update;
    if not found then raise exception 'برند پیدا نشد'; end if;
    update public.brands
       set name = v_name, name_key = v_key, updated_at = now()
     where id = v_id;
    perform public.audit_write('brand', v_id::text, 'update', v_before,
      (select to_jsonb(b) from public.brands b where b.id = v_id));
  end if;
  return v_id;
end;
$$;

create or replace function public.archive_brand(p_id uuid, p_archived boolean default true)
returns void language plpgsql security definer set search_path = public as $$
declare v_before jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select to_jsonb(b) into v_before from public.brands b where b.id = p_id for update;
  if not found then raise exception 'برند پیدا نشد'; end if;
  update public.brands
     set archived = coalesce(p_archived, true), updated_at = now()
   where id = p_id;
  perform public.audit_write('brand', p_id::text,
    case when coalesce(p_archived, true) then 'archive' else 'unarchive' end,
    v_before, (select to_jsonb(b) from public.brands b where b.id = p_id));
end;
$$;

create or replace function public.merge_brands(p_from uuid, p_to uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_from record;
  v_to record;
  v_moved integer := 0;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_from is null or p_to is null then raise exception 'دو برند را انتخاب کنید'; end if;
  if p_from = p_to then raise exception 'برند مبدأ و مقصد یکی است'; end if;

  select * into v_from from public.brands where id = p_from for update;
  if not found then raise exception 'برند مبدأ پیدا نشد'; end if;
  select * into v_to from public.brands where id = p_to for update;
  if not found then raise exception 'برند مقصد پیدا نشد'; end if;
  if v_to.archived then raise exception 'برند مقصد بایگانی شده است'; end if;

  update public.products
     set brand_id = p_to, updated_at = now()
   where brand_id = p_from;
  get diagnostics v_moved = row_count;

  update public.brands set archived = true, updated_at = now() where id = p_from;

  perform public.audit_write('brand', p_from::text, 'merge', to_jsonb(v_from),
    jsonb_build_object('into', p_to, 'moved_products', v_moved));
  perform public.audit_write('brand', p_to::text, 'merge_target', to_jsonb(v_to),
    jsonb_build_object('from', p_from, 'moved_products', v_moved));
  return v_moved;
end;
$$;

create or replace function public.delete_brand(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_before jsonb;
  v_used integer;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select to_jsonb(b) into v_before from public.brands b where b.id = p_id for update;
  if not found then raise exception 'برند پیدا نشد'; end if;
  select count(*) into v_used from public.products where brand_id = p_id;
  if v_used > 0 then
    raise exception 'این برند در % محصول استفاده شده و قابل حذف نیست؛ ابتدا محصولات را به برند دیگری منتقل کنید', v_used;
  end if;
  delete from public.brands where id = p_id;
  perform public.audit_write('brand', p_id::text, 'delete', v_before, null);
end;
$$;

-- Bulk assign; ONE audit row so the cleanup wizard can offer a single undo.
create or replace function public.set_products_brand(
  p_product_ids uuid[],
  p_brand_id uuid default null,
  p_strip_from_name boolean default false
) returns integer language plpgsql security definer set search_path = public as $$
declare
  rec record;
  v_brand text;
  v_name text;
  v_before jsonb := '[]'::jsonb;
  v_after jsonb := '[]'::jsonb;
  v_count integer := 0;
  v_ids uuid[];
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_product_ids is null or coalesce(array_length(p_product_ids, 1), 0) = 0 then
    raise exception 'هیچ محصولی انتخاب نشده است';
  end if;
  v_ids := (select array_agg(distinct x) from unnest(p_product_ids) as x);

  if p_brand_id is not null then
    select b.name into v_brand from public.brands b where b.id = p_brand_id;
    if not found then raise exception 'برند پیدا نشد'; end if;
    if (select b.archived from public.brands b where b.id = p_brand_id) then
      raise exception 'این برند بایگانی شده است؛ ابتدا آن را بازگردانید';
    end if;
  end if;

  for rec in
    select * from public.products where id = any(v_ids) order by name, id for update
  loop
    v_name := rec.name;
    if coalesce(p_strip_from_name, false) and p_brand_id is not null then
      v_name := public.strip_brand_from_name(v_name, v_brand);
    end if;
    v_before := v_before || jsonb_build_array(jsonb_build_object(
      'id', rec.id, 'name', rec.name, 'brand_id', rec.brand_id));
    update public.products
       set brand_id = p_brand_id, name = v_name, updated_at = now()
     where id = rec.id;
    v_after := v_after || jsonb_build_array(jsonb_build_object(
      'id', rec.id, 'name', v_name, 'brand_id', p_brand_id));
    v_count := v_count + 1;
  end loop;

  if v_count > 0 then
    perform public.audit_write('product_batch', coalesce(p_brand_id::text, 'none'),
      'brand_assign',
      jsonb_build_object('items', v_before),
      jsonb_build_object('items', v_after, 'count', v_count));
  end if;
  return v_count;
end;
$$;

create or replace function public.undo_brand_batch(p_audit_id bigint default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_audit record;
  rec record;
  v_count integer := 0;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_audit_id is null then
    select * into v_audit from public.audit_log
     where entity = 'product_batch' and action = 'brand_assign'
     order by id desc limit 1;
  else
    select * into v_audit from public.audit_log
     where id = p_audit_id and entity = 'product_batch' and action = 'brand_assign';
  end if;
  if not found then raise exception 'تغییر قابل بازگردانی پیدا نشد'; end if;

  for rec in select value as e from jsonb_array_elements(v_audit.before->'items') loop
    update public.products
       set name = rec.e->>'name',
           brand_id = nullif(rec.e->>'brand_id', '')::uuid,
           updated_at = now()
     where id = (rec.e->>'id')::uuid;
    v_count := v_count + 1;
  end loop;

  perform public.audit_write('product_batch', v_audit.entity_id, 'brand_assign_undo',
    v_audit.after, v_audit.before);
  return v_count;
end;
$$;

create or replace function public.save_variant(
  p_id uuid default null,
  p_product_id uuid default null,
  p_name text default '',
  p_sale bigint default null,
  p_cost bigint default null,
  p_initial_stock integer default 0,
  p_archived boolean default false,
  p_sort integer default 0
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_name text := trim(coalesce(p_name, ''));
  v_product uuid := p_product_id;
  v_before jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if char_length(v_name) = 0 then raise exception 'نام نوع الزامی است'; end if;
  if p_sale is not null and p_sale < 0 then raise exception 'قیمت نباید منفی باشد'; end if;
  if p_cost is not null and p_cost < 0 then raise exception 'قیمت نباید منفی باشد'; end if;
  if coalesce(p_initial_stock, 0) < 0 then raise exception 'موجودی اولیه نباید منفی باشد'; end if;

  if p_id is null then
    if v_product is null then raise exception 'محصول پیدا نشد'; end if;
    if not exists (select 1 from public.products where id = v_product) then
      raise exception 'محصول پیدا نشد';
    end if;
    begin
      insert into public.product_variants
        (product_id, name, sale_price, purchase_price, archived, sort_order)
      values
        (v_product, v_name, p_sale, p_cost, coalesce(p_archived, false), coalesce(p_sort, 0))
      returning id into v_id;
    exception when unique_violation then
      raise exception 'نوعی با این نام برای این محصول وجود دارد';
    end;

    if coalesce(p_initial_stock, 0) > 0 then
      perform public.apply_stock_delta(v_product, v_id, p_initial_stock, 'in', null, null, 'موجودی اولیه');
    end if;
    perform public.refresh_product_availability(v_product);
  else
    select to_jsonb(v) into v_before from public.product_variants v where v.id = p_id for update;
    if not found then raise exception 'نوع محصول پیدا نشد'; end if;
    v_product := v_before->>'product_id';
    begin
      update public.product_variants
         set name = v_name,
             sale_price = p_sale,
             purchase_price = p_cost,
             archived = coalesce(p_archived, archived),
             sort_order = coalesce(p_sort, sort_order)
       where id = p_id;
    exception when unique_violation then
      raise exception 'نوعی با این نام برای این محصول وجود دارد';
    end;
    v_id := p_id;
    perform public.refresh_product_availability(v_product::uuid);
  end if;

  perform public.audit_write('variant', v_id::text,
    case when p_id is null then 'create' else 'update' end,
    v_before, (select to_jsonb(v) from public.product_variants v where v.id = v_id));
  return v_id;
end;
$$;

create or replace function public.update_prices(p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  e record;
  n integer := 0;
  v_product uuid;
  v_variant uuid;
  v_sale bigint;
  v_cost bigint;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 300 then
    raise exception 'فهرست قیمت‌ها نامعتبر است';
  end if;

  for e in select value as v from jsonb_array_elements(p_items) loop
    if jsonb_typeof(e.v) <> 'object'
       or coalesce(e.v->>'product_id', '') = ''
       or (not (e.v ? 'sale_price') and not (e.v ? 'purchase_price')) then
      raise exception 'فهرست قیمت‌ها نامعتبر است';
    end if;
    v_product := (e.v->>'product_id')::uuid;
    v_variant := nullif(e.v->>'variant_id', '')::uuid;
    /* Only keys present on the item are written. On a variant an explicit
       JSON null clears the override (inherit the product price); an absent
       key leaves that column untouched. The base price of a simple product
       is never null, so a null value there keeps the current price. */
    v_sale := null;
    v_cost := null;
    if e.v ? 'sale_price' then
      begin
        v_sale := (e.v->>'sale_price')::bigint;
      exception when others then
        raise exception 'قیمت نامعتبر است';
      end;
      if v_sale is not null and v_sale < 0 then raise exception 'قیمت نباید منفی باشد'; end if;
    end if;
    if e.v ? 'purchase_price' then
      begin
        v_cost := (e.v->>'purchase_price')::bigint;
      exception when others then
        raise exception 'قیمت نامعتبر است';
      end;
      if v_cost is not null and v_cost < 0 then raise exception 'قیمت نباید منفی باشد'; end if;
    end if;

    if v_variant is null then
      update public.products
         set sale_price = case when (e.v ? 'sale_price') then coalesce(v_sale, sale_price) else sale_price end,
             purchase_price = case when (e.v ? 'purchase_price') then coalesce(v_cost, purchase_price) else purchase_price end,
             updated_at = now()
       where id = v_product;
      if not found then raise exception 'محصول پیدا نشد'; end if;
    else
      update public.product_variants pv
         set sale_price = case when (e.v ? 'sale_price') then v_sale else pv.sale_price end,
             purchase_price = case when (e.v ? 'purchase_price') then v_cost else pv.purchase_price end
       where pv.id = v_variant
         and pv.product_id = v_product;
      if not found then raise exception 'نوع محصول پیدا نشد'; end if;
      update public.products set updated_at = now() where id = v_product;
    end if;
    n := n + 1;
  end loop;
  perform public.audit_write('price', 'bulk', 'update', null, p_items);
  return n;
end;
$$;

create or replace function public.adjust_stock(
  p_product_id uuid,
  p_variant_id uuid,
  p_mode text,
  p_value integer,
  p_note text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_before integer;
  v_delta integer;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_mode not in ('in', 'out', 'adjust') then raise exception 'نوع تغییر موجودی نامعتبر است'; end if;
  if p_value is null or p_value < 0 then raise exception 'تعداد نباید منفی باشد'; end if;

  if p_variant_id is null then
    select stock into v_before from public.products where id = p_product_id for update;
  else
    select stock into v_before from public.product_variants
     where id = p_variant_id and product_id = p_product_id for update;
  end if;
  if not found then raise exception 'کالا پیدا نشد'; end if;

  if p_mode = 'in' then v_delta := p_value;
  elsif p_mode = 'out' then v_delta := -p_value;
  else v_delta := p_value - v_before;
  end if;
  if v_delta = 0 then return; end if;

  perform public.apply_stock_delta(p_product_id, p_variant_id, v_delta, p_mode,
    null, null, coalesce(nullif(trim(p_note), ''), ''));
end;
$$;

create or replace function public.adjust_stock_batch(p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  e record;
  n integer := 0;
  v_product uuid;
  v_variant uuid;
  v_mode text;
  v_value integer;
  v_note text;
  v_before integer;
  v_delta integer;
  v_after integer;
  v_name text;
  v_active integer;
  v_audit jsonb := '[]'::jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 500 then
    raise exception 'فهرست تغییر موجودی نامعتبر است';
  end if;

  for e in select value as v from jsonb_array_elements(p_items) loop
    if jsonb_typeof(e.v) <> 'object'
       or coalesce(e.v->>'product_id', '')
          !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'فهرست تغییر موجودی نامعتبر است';
    end if;
    v_product := (e.v->>'product_id')::uuid;
    v_variant := nullif(e.v->>'variant_id', '')::uuid;
    v_mode := coalesce(nullif(lower(trim(coalesce(e.v->>'mode', ''))), ''), 'adjust');
    if v_mode not in ('in', 'out', 'adjust') then
      raise exception 'نوع تغییر موجودی نامعتبر است';
    end if;
    if e.v->>'value' is null
       or public.normalize_digits(e.v->>'value') !~ '^[0-9]+$' then
      raise exception 'تعداد نباید منفی باشد';
    end if;
    v_value := public.normalize_digits(e.v->>'value')::integer;
    if v_value < 0 then raise exception 'تعداد نباید منفی باشد'; end if;
    v_note := trim(coalesce(e.v->>'note', ''));

    if v_variant is null then
      select stock, name into v_before, v_name
        from public.products where id = v_product for update;
      if not found then raise exception 'محصول پیدا نشد'; end if;
      select count(*) into v_active from public.product_variants
       where product_id = v_product and not archived;
      if v_active > 0 then
        raise exception 'برای محصول نوع‌دار، نوع را انتخاب کنید';
      end if;
    else
      select pv.stock, pv.name into v_before, v_name
        from public.product_variants pv
       where pv.id = v_variant and pv.product_id = v_product for update;
      if not found then raise exception 'نوع محصول پیدا نشد'; end if;
    end if;

    if v_mode = 'in' then v_delta := v_value;
    elsif v_mode = 'out' then v_delta := -v_value;
    else v_delta := v_value - v_before;
    end if;
    if v_delta = 0 then continue; end if;

    v_after := v_before + v_delta;
    if v_after < 0 and not public.setting_bool('allow_negative_stock', false) then
      raise exception 'موجودی «%» کافی نیست (موجودی: %)', v_name, v_before;
    end if;
    perform public.apply_stock_delta(v_product, v_variant, v_delta, v_mode,
      null, null, v_note);
    v_audit := v_audit || jsonb_build_array(jsonb_build_object(
      'product_id', v_product, 'variant_id', v_variant, 'mode', v_mode,
      'value', v_value, 'before', v_before, 'after', v_after,
      'delta', v_delta, 'note', v_note));
    n := n + 1;
  end loop;

  if n > 0 then
    perform public.audit_write('stock', 'batch', 'adjust', null, v_audit);
  end if;
  return n;
end;
$$;

create or replace function public.add_variants_batch(p_product_id uuid, p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  e record;
  n integer := 0;
  v_name text;
  v_sale bigint;
  v_cost bigint;
  v_stock integer;
  v_phantom integer;
  v_sort integer;
  v_id uuid;
  v_ids jsonb := '[]'::jsonb;
  v_existing integer;
  v_prod record;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_product_id is null then raise exception 'محصول پیدا نشد'; end if;
  select id, stock, phantom_stock into v_prod
    from public.products where id = p_product_id for update;
  if not found then raise exception 'محصول پیدا نشد'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 200 then
    raise exception 'فهرست انواع نامعتبر است';
  end if;

  select count(*) into v_existing from public.product_variants
   where product_id = p_product_id;
  if v_existing = 0
     and (coalesce(v_prod.stock, 0) > 0 or coalesce(v_prod.phantom_stock, 0) > 0) then
    raise exception 'این محصول موجودی دارد؛ ابتدا موجودی آن را صفر کنید';
  end if;

  for e in select value as v, ordinality as ord
             from jsonb_array_elements(p_items) with ordinality loop
    if jsonb_typeof(e.v) <> 'object' then
      raise exception 'فهرست انواع نامعتبر است';
    end if;
    v_name := trim(coalesce(e.v->>'name', ''));
    if char_length(v_name) = 0 then raise exception 'نام نوع الزامی است'; end if;
    if char_length(v_name) > 120 then raise exception 'نام نوع خیلی بلند است'; end if;

    v_sale := null;
    if e.v ? 'sale_price' and nullif(trim(e.v->>'sale_price'), '') is not null then
      begin
        v_sale := public.normalize_digits(e.v->>'sale_price')::bigint;
      exception when others then
        raise exception 'قیمت نامعتبر است';
      end;
      if v_sale < 0 then raise exception 'قیمت نباید منفی باشد'; end if;
    end if;
    v_cost := null;
    if e.v ? 'purchase_price' and nullif(trim(e.v->>'purchase_price'), '') is not null then
      begin
        v_cost := public.normalize_digits(e.v->>'purchase_price')::bigint;
      exception when others then
        raise exception 'قیمت نامعتبر است';
      end;
      if v_cost < 0 then raise exception 'قیمت نباید منفی باشد'; end if;
    end if;
    v_stock := 0;
    if e.v ? 'initial_stock' and nullif(trim(e.v->>'initial_stock'), '') is not null then
      begin
        v_stock := public.normalize_digits(e.v->>'initial_stock')::integer;
      exception when others then
        raise exception 'موجودی اولیه نامعتبر است';
      end;
      if v_stock < 0 then raise exception 'موجودی اولیه نباید منفی باشد'; end if;
    end if;
    v_phantom := 0;
    if e.v ? 'phantom_stock' and nullif(trim(e.v->>'phantom_stock'), '') is not null then
      begin
        v_phantom := public.normalize_digits(e.v->>'phantom_stock')::integer;
      exception when others then
        raise exception 'موجودی کاذب نامعتبر است';
      end;
      if v_phantom < 0 then raise exception 'موجودی کاذب نباید منفی باشد'; end if;
    end if;
    begin
      v_sort := coalesce(nullif(trim(e.v->>'sort_order'), '')::integer, e.ord::integer);
    exception when others then
      raise exception 'ترتیب نوع نامعتبر است';
    end;

    begin
      insert into public.product_variants
        (product_id, name, sale_price, purchase_price, stock, archived, sort_order, phantom_stock)
      values
        (p_product_id, v_name, v_sale, v_cost, 0, false, v_sort, v_phantom)
      returning id into v_id;
    exception when unique_violation then
      raise exception 'نوعی با این نام برای این محصول وجود دارد: %', v_name;
    end;

    if v_stock > 0 then
      perform public.apply_stock_delta(p_product_id, v_id, v_stock, 'in',
        null, null, 'موجودی اولیه');
    end if;
    v_ids := v_ids || jsonb_build_array(v_id);
    n := n + 1;
  end loop;

  perform public.refresh_product_availability(p_product_id);
  perform public.audit_write('variant', p_product_id::text, 'bulk_create', null,
    jsonb_build_object('product_id', p_product_id, 'count', n,
      'variant_ids', v_ids, 'items', p_items));
  return n;
end;
$$;

create or replace function public.stocktake_items(p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  e record;
  n integer := 0;
  v_before integer;
  v_product uuid;
  v_variant uuid;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 500 then
    raise exception 'فهرست انبارگردانی نامعتبر است';
  end if;

  for e in select value as v from jsonb_array_elements(p_items) loop
    v_product := (e.v->>'product_id')::uuid;
    v_variant := nullif(e.v->>'variant_id', '')::uuid;
    if (e.v->>'counted') is null or (e.v->>'counted')::integer < 0 then
      raise exception 'موجودی شمارش‌شده نباید منفی باشد';
    end if;

    if v_variant is null then
      select stock into v_before from public.products where id = v_product for update;
      if not found then raise exception 'محصول پیدا نشد'; end if;
      if exists (select 1 from public.product_variants
                  where product_id = v_product and not archived) then
        raise exception 'برای محصول نوع‌دار، نوع را انتخاب کنید';
      end if;
    else
      select stock into v_before from public.product_variants
       where id = v_variant and product_id = v_product for update;
      if not found then raise exception 'نوع محصول پیدا نشد'; end if;
    end if;

    if (e.v->>'counted')::integer <> v_before then
      perform public.apply_stock_delta(v_product, v_variant,
        (e.v->>'counted')::integer - v_before, 'stocktake', null, null, 'انبارگردانی');
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

create or replace function public.set_setting(p_key text, p_value text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v text := trim(coalesce(p_value, ''));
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
  else
    raise exception 'کلید تنظیم ناشناخته است';
  end if;

  insert into public.settings (key, value) values (p_key, v)
  on conflict (key) do update set value = excluded.value;
end;
$$;

-- ------------------------------------------------ 6. reports (server-side)
create or replace function public.report_summary(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_net bigint := 0; v_cogs bigint := 0; v_orders integer := 0;
  v_refunds bigint := 0; v_restock_cogs bigint := 0;
  v_expenses bigint := 0; v_receivable bigint := 0; v_recv_count integer := 0;
  v_oldest integer := 0; v_inv_cost bigint := 0; v_inv_sale bigint := 0;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select coalesce(sum(net),0), coalesce(sum(cogs),0), count(*)
    into v_net, v_cogs, v_orders
    from public.orders
   where status <> 'cancelled'
     and (created_at at time zone 'Asia/Tehran')::date between p_from and p_to;
  select coalesce(sum(refund_amount),0), coalesce(sum(restock_cogs),0)
    into v_refunds, v_restock_cogs
    from public.order_returns
   where not voided
     and (created_at at time zone 'Asia/Tehran')::date between p_from and p_to;
  select coalesce(sum(amount),0) into v_expenses
    from public.expenses
   where not voided and spent_on between p_from and p_to;
  select coalesce(sum(snapp_deposit),0), count(*), coalesce(max(
           (now() at time zone 'Asia/Tehran')::date
           - (created_at at time zone 'Asia/Tehran')::date), 0)
    into v_receivable, v_recv_count, v_oldest
    from public.orders
   where status = 'awaiting_snapp' and snapp_deposit > 0;
  select coalesce(sum(round_price.stock * round_price.cost),0),
         coalesce(sum(round_price.stock * round_price.sale),0)
    into v_inv_cost, v_inv_sale
    from (
      select p.stock,
             coalesce(v.purchase_price, p.purchase_price) as cost,
             coalesce(v.sale_price, p.sale_price) as sale
        from public.products p
        join public.product_variants v on v.product_id = p.id
       where not p.archived and not v.archived
      union all
      select p.stock, p.purchase_price, p.sale_price
        from public.products p
       where not p.archived
         and not exists (select 1 from public.product_variants v
                          where v.product_id = p.id and not v.archived)
    ) round_price;

  v_net := v_net - v_refunds;
  v_cogs := v_cogs - v_restock_cogs;
  return jsonb_build_object(
    'net_sales', v_net,
    'cogs', v_cogs,
    'gross_profit', v_net - v_cogs,
    'margin', case when v_net > 0 then round((v_net - v_cogs)::numeric / v_net * 100, 1) else 0 end,
    'expenses', v_expenses,
    'net_profit', v_net - v_cogs - v_expenses,
    'order_count', v_orders,
    'avg_order', case when v_orders > 0 then round(v_net::numeric / v_orders)::bigint else 0 end,
    'returns_total', v_refunds,
    'snapp_receivable', v_receivable,
    'receivable_count', v_recv_count,
    'oldest_age_days', v_oldest,
    'inventory_cost', v_inv_cost,
    'inventory_sale', v_inv_sale
  );
end;
$$;

create or replace function public.report_payment_split(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_cash bigint := 0; v_snapp bigint := 0; v_mixed bigint := 0;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  with orders_in_period as (
    select method, coalesce(sum(net), 0)::bigint as amount
      from public.orders
     where status <> 'cancelled'
       and (created_at at time zone 'Asia/Tehran')::date between p_from and p_to
     group by method
  ), returns_in_period as (
    select o.method, -coalesce(sum(r.refund_amount), 0)::bigint as amount
      from public.order_returns r
      join public.orders o on o.id = r.order_id
     where not r.voided
       and (r.created_at at time zone 'Asia/Tehran')::date between p_from and p_to
     group by o.method
  ), combined as (
    select method, sum(amount)::bigint as amount
      from (select * from orders_in_period union all select * from returns_in_period) u
     group by method
  )
  select coalesce(sum(amount) filter (where method = 'cash'), 0),
         coalesce(sum(amount) filter (where method = 'snapp'), 0),
         coalesce(sum(amount) filter (where method = 'mixed'), 0)
    into v_cash, v_snapp, v_mixed
    from combined;
  return jsonb_build_object(
    'cash', v_cash,
    'snapp', v_snapp,
    'mixed', v_mixed,
    'total', v_cash + v_snapp + v_mixed
  );
end;
$$;

create or replace function public.report_expenses(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_total bigint := 0; v_cats jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  with cats as (
    select category, coalesce(sum(amount), 0)::bigint as amount
      from public.expenses
     where not voided and spent_on between p_from and p_to
     group by category
  )
  select coalesce(sum(amount), 0),
         coalesce(jsonb_agg(jsonb_build_object(
           'category', category, 'amount', amount)
           order by amount desc, category), '[]'::jsonb)
    into v_total, v_cats
    from cats;
  return jsonb_build_object('total', v_total, 'categories', v_cats);
end;
$$;

create or replace function public.report_series(p_from date, p_to date, p_grain text default 'day')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_grain not in ('day','week','month') then raise exception 'بازه نامعتبر است'; end if;
  with buckets as (
    select generate_series(
      date_trunc(p_grain, p_from::timestamp),
      date_trunc(p_grain, p_to::timestamp),
      case p_grain when 'day' then interval '1 day'
                   when 'week' then interval '1 week'
                   else interval '1 month' end)::date as bucket
  ), agg as (
    select date_trunc(p_grain, (created_at at time zone 'Asia/Tehran')::date::timestamp)::date as bucket,
           coalesce(sum(net),0) as net_sales,
           coalesce(sum(profit),0) as profit,
           count(*) as orders
      from public.orders
     where status <> 'cancelled'
       and (created_at at time zone 'Asia/Tehran')::date between p_from and p_to
     group by 1
  ), returned as (
    select date_trunc(p_grain, (created_at at time zone 'Asia/Tehran')::date::timestamp)::date as bucket,
           -coalesce(sum(refund_amount),0) as net_sales,
           coalesce(sum(restock_cogs - refund_amount),0) as profit
      from public.order_returns
     where not voided
       and (created_at at time zone 'Asia/Tehran')::date between p_from and p_to
     group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'bucket', to_char(b.bucket, 'YYYY-MM-DD'),
    'net_sales', coalesce(a.net_sales,0) + coalesce(r.net_sales,0),
    'profit', coalesce(a.profit,0) + coalesce(r.profit,0),
    'orders', coalesce(a.orders,0)) order by b.bucket), '[]'::jsonb)
    into v
    from buckets b
    left join agg a on a.bucket = b.bucket
    left join returned r on r.bucket = b.bucket;
  return v;
end;
$$;

create or replace function public.report_products(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_top jsonb; v_top_qty jsonb; v_top_profit jsonb;
        v_low jsonb; v_slow jsonb; v_out jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  with sold as (
    select coalesce(i.item->>'name','') ||
             coalesce(' / ' || nullif(i.item->>'variant_name',''), '') as name,
           coalesce(nullif(i.item->>'brand',''), '') as brand,
           coalesce((i.item->>'legacy_name')::boolean, false) as legacy,
           (i.item->>'qty')::int as qty,
           (i.item->>'qty')::bigint * (i.item->>'sale')::bigint as sales,
           (i.item->>'qty')::bigint * ((i.item->>'sale')::bigint - (i.item->>'cost')::bigint) as profit
      from public.orders o, jsonb_array_elements(o.items) as i(item)
     where o.status <> 'cancelled'
       and (o.created_at at time zone 'Asia/Tehran')::date between p_from and p_to
  ), returned as (
    select coalesce(i.item->>'name','') ||
             coalesce(' / ' || nullif(i.item->>'variant_name',''), '') as name,
           coalesce(nullif(i.item->>'brand',''), '') as brand,
           coalesce((i.item->>'legacy_name')::boolean, false) as legacy,
           -(l.v->>'qty')::int as qty,
           -((l.v->>'qty')::bigint * (i.item->>'sale')::bigint) as sales,
           -((l.v->>'qty')::bigint * ((i.item->>'sale')::bigint - (i.item->>'cost')::bigint)) as profit
      from public.order_returns r
      join public.orders o on o.id = r.order_id
      cross join lateral jsonb_array_elements(r.lines) as l(v)
      cross join lateral (select o.items -> ((l.v->>'item_index')::int) as item) i
     where not r.voided
       and (r.created_at at time zone 'Asia/Tehran')::date between p_from and p_to
  ), agg as (
    select name, brand, bool_or(legacy) as legacy,
           sum(qty)::bigint as qty,
           sum(sales)::bigint as sales,
           sum(profit)::bigint as profit
      from (select * from sold union all select * from returned) u
     group by name, brand
     having sum(qty) > 0
  ), labelled as (
    select *, case when legacy or brand = '' then name else name || ' ' || brand end as label
      from agg
  )
  select
    (select coalesce(jsonb_agg(jsonb_build_object(
              'name', name, 'brand', brand, 'label', label,
              'qty', qty, 'sales', sales, 'profit', profit)
              order by qty desc, name), '[]'::jsonb)
       from (select * from labelled order by qty desc, name limit 20) x),
    (select coalesce(jsonb_agg(jsonb_build_object(
              'name', name, 'brand', brand, 'label', label,
              'qty', qty, 'sales', sales, 'profit', profit)
              order by qty desc, name), '[]'::jsonb)
       from (select * from labelled order by qty desc, name limit 10) x),
    (select coalesce(jsonb_agg(jsonb_build_object(
              'name', name, 'brand', brand, 'label', label,
              'qty', qty, 'sales', sales, 'profit', profit)
              order by profit desc, qty desc, name), '[]'::jsonb)
       from (select * from labelled order by profit desc, qty desc, name limit 10) x)
    into v_top, v_top_qty, v_top_profit;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'name', p.name, 'brand', coalesce(b.name, ''), 'stock', p.stock,
    'threshold', public.setting_int('low_stock_threshold', 3))), '[]'::jsonb)
    into v_low
    from public.products p
    left join public.brands b on b.id = p.brand_id
   where not p.archived and p.stock > 0
     and p.stock <= public.setting_int('low_stock_threshold', 3);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'name', p.name, 'brand', coalesce(b.name, ''), 'stock', p.stock)), '[]'::jsonb)
    into v_out
    from public.products p
    left join public.brands b on b.id = p.brand_id
   where not p.archived and p.stock <= 0;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'name', p.name, 'brand', coalesce(b.name, ''), 'stock', p.stock)), '[]'::jsonb)
    into v_slow
    from public.products p
    left join public.brands b on b.id = p.brand_id
   where not p.archived and p.stock > 0
     and not exists (
       select 1 from public.orders o, jsonb_array_elements(o.items) it
        where o.status <> 'cancelled'
          and o.created_at > now() - interval '30 days'
          and (it->>'product_id')::uuid = p.id);

  return jsonb_build_object('top', v_top, 'top_qty', v_top_qty,
                            'top_profit', v_top_profit,
                            'low_stock', v_low, 'out_of_stock', v_out, 'slow', v_slow);
end;
$$;

create or replace function public.report_brands(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_rows jsonb;
  v_total_profit bigint := 0;
  v_total_sales bigint := 0;
  v_low integer := public.setting_int('low_stock_threshold', 3);
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  with sold as (
    select coalesce(nullif(i.item->>'brand', ''), '') as brand,
           (i.item->>'qty')::bigint as qty,
           (i.item->>'qty')::bigint * (i.item->>'sale')::bigint as sales,
           (i.item->>'qty')::bigint * (i.item->>'cost')::bigint as cogs
      from public.orders o, jsonb_array_elements(o.items) as i(item)
     where o.status <> 'cancelled'
       and (o.created_at at time zone 'Asia/Tehran')::date between p_from and p_to
  ), returned as (
    select coalesce(nullif(i.item->>'brand', ''), '') as brand,
           -(l.v->>'qty')::bigint as qty,
           -((l.v->>'qty')::bigint * (i.item->>'sale')::bigint) as sales,
           -((l.v->>'qty')::bigint * (i.item->>'cost')::bigint) as cogs
      from public.order_returns r
      join public.orders o on o.id = r.order_id
      cross join lateral jsonb_array_elements(r.lines) as l(v)
      cross join lateral (select o.items -> ((l.v->>'item_index')::int) as item) i
     where not r.voided
       and (r.created_at at time zone 'Asia/Tehran')::date between p_from and p_to
  ), sales_agg as (
    select brand,
           sum(qty)::bigint as units,
           sum(sales)::bigint as sales,
           sum(cogs)::bigint as cogs
      from (select * from sold union all select * from returned) u
     group by brand
  ), stock_agg as (
    select coalesce(b.name, '') as brand,
           count(*) filter (where p.stock > 0 and p.stock <= v_low) as low_count,
           coalesce(sum(greatest(p.stock, 0)), 0)::bigint as stock_units,
           coalesce(sum(greatest(p.stock, 0) * p.purchase_price), 0)::bigint as stock_cost,
           coalesce(sum(greatest(p.stock, 0) * p.sale_price), 0)::bigint as stock_sale
      from public.products p
      left join public.brands b on b.id = p.brand_id
     where not p.archived
     group by coalesce(b.name, '')
  ), merged as (
    select coalesce(sa.brand, st.brand) as brand,
           coalesce(sa.units, 0) as units,
           coalesce(sa.sales, 0) as sales,
           coalesce(sa.cogs, 0) as cogs,
           coalesce(sa.sales, 0) - coalesce(sa.cogs, 0) as gross_profit,
           coalesce(st.stock_units, 0) as stock_units,
           coalesce(st.stock_cost, 0) as stock_cost,
           coalesce(st.stock_sale, 0) as stock_sale,
           coalesce(st.low_count, 0) as low_stock
      from sales_agg sa
      full join stock_agg st on st.brand = sa.brand
  ), shared as (
    select merged.*,
           case when sum(gross_profit) over () <> 0
                then round(gross_profit::numeric * 100 / sum(gross_profit) over (), 1)
                else 0 end as share
      from merged
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'brand', brand,
           'brandless', brand = '',
           'units', units,
           'sales', sales,
           'cogs', cogs,
           'gross_profit', gross_profit,
           'margin', case when sales > 0 then round(gross_profit::numeric * 100 / sales, 1) else 0 end,
           'share', share,
           'stock_units', stock_units,
           'stock_cost', stock_cost,
           'stock_sale', stock_sale,
           'low_stock', low_stock)
         order by gross_profit desc, brand), '[]'::jsonb),
         coalesce(sum(gross_profit), 0),
         coalesce(sum(sales), 0)
    into v_rows, v_total_profit, v_total_sales
    from shared;

  return jsonb_build_object('rows', v_rows,
                            'total_profit', v_total_profit,
                            'total_sales', v_total_sales,
                            'from', p_from, 'to', p_to);
end;
$$;

create or replace function public.report_receivables()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  return jsonb_build_object(
    'not_arrived', (select jsonb_build_object(
        'count', count(*), 'amount', coalesce(sum(total),0))
      from public.orders where status = 'new'),
    'awaiting_snapp', (select jsonb_build_object(
        'count', count(*), 'amount', coalesce(sum(snapp_deposit),0),
        'oldest_days', coalesce(max((now() at time zone 'Asia/Tehran')::date
          - (created_at at time zone 'Asia/Tehran')::date), 0))
      from public.orders where status = 'awaiting_snapp' and snapp_deposit > 0),
    'ready_to_ship', (select jsonb_build_object(
        'count', count(*), 'amount', coalesce(sum(total),0))
      from public.orders where status in ('paid','settled')),
    'tracking_missing', (select jsonb_build_object(
        'count', count(*))
      from public.orders where status = 'shipped'
        and shipping_method = 'post' and tracking = '')
  );
end;
$$;

create or replace function public.report_inventory()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb; v_units bigint := 0; v_cost bigint := 0; v_sale bigint := 0;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  with rows as (
    select p.id as product_id, p.name, coalesce(b.name, '') as brand,
           p.photo_path, p.stock,
           p.purchase_price as cost, p.sale_price as sale,
           null::uuid as variant_id, null::text as variant_name
      from public.products p
      left join public.brands b on b.id = p.brand_id
     where not p.archived
       and not exists (select 1 from public.product_variants v
                        where v.product_id = p.id and not v.archived)
    union all
    select p.id, p.name, coalesce(b.name, ''), p.photo_path, v.stock,
           coalesce(v.purchase_price, p.purchase_price),
           coalesce(v.sale_price, p.sale_price),
           v.id, v.name
      from public.products p
      left join public.brands b on b.id = p.brand_id
      join public.product_variants v on v.product_id = p.id
     where not p.archived and not v.archived
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'product_id', product_id, 'name', name, 'brand', brand,
           'photo_path', photo_path, 'stock', stock, 'cost', cost, 'sale', sale,
           'variant_id', variant_id, 'variant_name', variant_name,
           'margin', case when sale > 0 then round((sale - cost)::numeric / sale * 100, 1) else 0 end)
         order by brand, name, variant_name), '[]'::jsonb),
         coalesce(sum(stock),0),
         coalesce(sum(stock * cost),0),
         coalesce(sum(stock * sale),0)
    into v_rows, v_units, v_cost, v_sale
    from rows;
  return jsonb_build_object('rows', v_rows, 'units', v_units,
                            'value_cost', v_cost, 'value_sale', v_sale);
end;
$$;

drop function if exists public.list_customers();
create or replace function public.list_customers(p_sort text default 'last')
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_sort text := coalesce(p_sort, 'last');
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if v_sort not in ('last', 'spent', 'orders', 'name') then
    raise exception 'ترتیب مشتریان نامعتبر است';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'phone', c.phone,
      'name', c.name,
      'orders', c.orders,
      'spent', c.spent,
      'avg', c.avg,
      'last_at', c.last_at) order by
        case when v_sort = 'spent'  then c.spent  end desc nulls last,
        case when v_sort = 'orders' then c.orders end desc nulls last,
        case when v_sort = 'name'   then c.name   end asc nulls last,
        c.last_at desc)
    from (
      select right(regexp_replace(public.normalize_digits(o.phone), '[^0-9]', '', 'g'), 10) as phone,
             coalesce((array_agg(nullif(trim(o.customer), '') order by o.created_at desc))[1], '') as name,
             count(*)::int as orders,
             sum(o.net - coalesce(r.refund, 0))::bigint as spent,
             round(sum(o.net - coalesce(r.refund, 0))::numeric / count(*))::bigint as avg,
             max(o.created_at) as last_at
        from public.orders o
        left join lateral (
          select coalesce(sum(rr.refund_amount), 0) as refund
            from public.order_returns rr
           where rr.order_id = o.id and not rr.voided
        ) r on true
       where o.status <> 'cancelled'
       group by 1
    ) c
    where char_length(c.phone) = 10
  ), '[]'::jsonb);
end;
$$;

-- ------------------------------------------------- 7. notifications (kept)
create schema if not exists app_private;
create table if not exists app_private.config (key text primary key, value text not null);
revoke all on schema app_private from anon, authenticated;
revoke all on all tables in schema app_private from anon, authenticated;
do $$ begin
  grant usage on schema app_private to service_role;
  grant all on all tables in schema app_private to service_role;
exception when others then null; end $$;

create table if not exists public.outbox (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  kind text not null,
  order_id uuid,
  actor uuid,
  payload jsonb not null default '{}'::jsonb,
  processed_at timestamptz,
  attempts int not null default 0,
  last_error text
);
create index if not exists outbox_pending_idx on public.outbox (id) where processed_at is null;
alter table public.outbox enable row level security;

create table if not exists public.telegram_links (
  token text primary key,
  user_id uuid not null references auth.users on delete cascade,
  expires_at timestamptz not null,
  used boolean not null default false
);
alter table public.telegram_links enable row level security;

create table if not exists public.telegram_chats (
  user_id uuid primary key references auth.users on delete cascade,
  chat_id bigint not null unique,
  connected_at timestamptz not null default now(),
  active boolean not null default true
);
alter table public.telegram_chats enable row level security;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz
);
alter table public.push_subscriptions enable row level security;

create or replace function public.create_telegram_link()
returns text language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  delete from public.telegram_links where user_id = auth.uid() and not used;
  v := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.telegram_links (token, user_id, expires_at)
  values (v, auth.uid(), now() + interval '15 minutes');
  return v;
end;
$$;

create or replace function public.my_notification_status()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  return jsonb_build_object(
    'telegram_connected', exists (
      select 1 from public.telegram_chats where user_id = auth.uid() and active),
    'push_devices', (select count(*) from public.push_subscriptions where user_id = auth.uid())
  );
end;
$$;

create or replace function public.disconnect_telegram()
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  update public.telegram_chats set active = false where user_id = auth.uid();
end;
$$;

create or replace function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null
) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, p_user_agent)
  on conflict (endpoint) do update
    set user_id = auth.uid(), p256dh = excluded.p256dh,
        auth = excluded.auth, user_agent = excluded.user_agent;
end;
$$;

create or replace function public.remove_push_subscription(p_endpoint text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
end;
$$;

create or replace function public.orders_outbox()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if TG_OP = 'INSERT' then
    insert into public.outbox (kind, order_id, actor, payload)
    values ('order_created', NEW.id, NEW.last_actor, '{}'::jsonb);
    return NEW;
  end if;
  if NEW.status is distinct from OLD.status then
    insert into public.outbox (kind, order_id, actor, payload)
    values ('status_changed', NEW.id, NEW.last_actor,
            jsonb_build_object('from', OLD.status, 'to', NEW.status));
  end if;
  if coalesce(NEW.tracking, '') is distinct from coalesce(OLD.tracking, '') then
    insert into public.outbox (kind, order_id, actor, payload)
    values ('tracking_changed', NEW.id, NEW.last_actor,
            jsonb_build_object('from', coalesce(OLD.tracking, ''), 'to', coalesce(NEW.tracking, '')));
  end if;
  if NEW.pinned is distinct from OLD.pinned
     or (NEW.pinned and NEW.pin_note is distinct from OLD.pin_note) then
    insert into public.outbox (kind, order_id, actor, payload)
    values ('pin_changed', NEW.id, NEW.last_actor,
            jsonb_build_object('pinned', NEW.pinned, 'note', NEW.pin_note));
  end if;
  return NEW;
end;
$$;

drop trigger if exists orders_outbox_trg on public.orders;
create trigger orders_outbox_trg
  after insert or update on public.orders
  for each row execute function public.orders_outbox();
drop trigger if exists products_outbox on public.products;

create or replace function public.wake_notifier()
returns void language plpgsql security definer set search_path = public as $$
declare v_url text; v_secret text;
begin
  select value into v_url from app_private.config where key = 'notify_url';
  select value into v_secret from app_private.config where key = 'webhook_secret';
  if v_url is null or v_url = '' then return; end if;
  begin
    perform net.http_post(
      url := v_url,
      headers := jsonb_build_object('Content-Type', 'application/json',
                                    'x-webhook-secret', coalesce(v_secret, '')),
      body := '{}'::jsonb);
  exception when others then
    raise warning 'wake_notifier failed: %', sqlerrm;
  end;
end;
$$;

create or replace function public.tg_outbox_wake()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform public.wake_notifier();
  exception when others then null;   -- a notification can never roll back an order
  end;
  return NEW;
end;
$$;

drop trigger if exists outbox_wake on public.outbox;
create trigger outbox_wake
  after insert on public.outbox
  for each row execute function public.tg_outbox_wake();

create or replace function public.claim_outbox(p_limit integer default 50)
returns setof public.outbox
language plpgsql security definer set search_path = public as $$
begin
  return query
  update public.outbox o
     set attempts = o.attempts + 1
   where o.id in (
     select id from public.outbox
      where processed_at is null and attempts < 5
      order by id limit greatest(1, least(p_limit, 100))
      for update skip locked)
  returning o.*;
end;
$$;

create or replace function public.queue_tracking_missing()
returns integer language plpgsql security definer set search_path = public as $$
declare v_ids uuid[]; v_id uuid;
begin
  select coalesce(array_agg(id), '{}'::uuid[]) into v_ids
    from public.orders
   where status = 'shipped' and shipping_method = 'post' and tracking = ''
     and (tracking_reminded_at is null or tracking_reminded_at < now() - interval '2 days')
     and exists (
       select 1 from jsonb_array_elements(status_history) h
        where h->>'status' = 'shipped'
          and (h->>'at')::timestamptz < now() - interval '3 days');
  if coalesce(array_length(v_ids, 1), 0) = 0 then return 0; end if;
  insert into public.outbox (kind, payload)
  values ('tracking_missing', jsonb_build_object('order_ids', to_jsonb(v_ids)));
  foreach v_id in array v_ids loop
    update public.orders set tracking_reminded_at = now() where id = v_id;
  end loop;
  return array_length(v_ids, 1);
end;
$$;

do $$
declare r record;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    for r in select jobid from cron.job
              where jobname in ('delsana-notify','dium-notify','dium-reminder') loop
      perform cron.unschedule(r.jobid);
    end loop;
    perform cron.schedule('dium-notify', '*/2 * * * *', 'select public.wake_notifier()');
    perform cron.schedule('dium-reminder', '30 6 * * *', 'select public.queue_tracking_missing()');
  end if;
exception when others then
  raise warning 'cron scheduling skipped: %', sqlerrm;
end $$;

-- --------------------------------------------- 8. public tracking (anon)
create or replace function public.normalize_person_name(t text)
returns text language sql immutable as $$
  select regexp_replace(
    translate(coalesce(t, ''),
      'يىئككأإآةۀؤۍ',
      'یییککاااههوو'),
    '[\s\u200C\u200B\u200E\u200F\u064B-\u065F\u0670]', '', 'g');
$$;

create table if not exists public.track_attempts (
  id bigserial primary key,
  at timestamptz not null default now(),
  ip_hash text not null default '',
  phone_hash text not null default ''
);
alter table public.track_attempts enable row level security;
alter table public.track_attempts
  add column if not exists ip_hash text not null default '';
alter table public.track_attempts
  add column if not exists phone_hash text not null default '';
-- upgraded databases still carry migration 014's `ok boolean not null`, which
-- this version of track_orders never writes; a default keeps inserts valid.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'track_attempts'
                and column_name = 'ok') then
    alter table public.track_attempts alter column ok set default true;
  end if;
end $$;
create index if not exists track_attempts_ip_idx on public.track_attempts (ip_hash, at);
create index if not exists track_attempts_phone_idx on public.track_attempts (phone_hash, at);
revoke all on public.track_attempts from public, anon, authenticated;
do $$ begin
  grant all on public.track_attempts to service_role;
  grant usage, select on sequence public.track_attempts_id_seq to service_role;
exception when others then null; end $$;

create or replace function public.track_orders(p_phone text, p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_phone text;
  v_name text;
  v_ip text;
  v_n integer;
  v_orders jsonb;
begin
  v_phone := right(regexp_replace(public.normalize_digits(coalesce(p_phone, '')), '[^0-9]', '', 'g'), 10);
  v_name := public.normalize_person_name(p_name);
  if char_length(v_phone) < 10 or char_length(v_name) < 2 then
    return jsonb_build_object('status', 'invalid');
  end if;

  v_ip := coalesce(current_setting('request.headers', true)::jsonb->>'x-forwarded-for', '');
  v_ip := md5(v_ip || '|' || v_phone);

  select count(*) into v_n
    from public.track_attempts
   where at > now() - interval '30 minutes'
     and (ip_hash = md5(v_ip) or phone_hash = md5(v_phone));
  if v_n >= 20 then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  insert into public.track_attempts (ip_hash, phone_hash) values (md5(v_ip), md5(v_phone));

  select coalesce(jsonb_agg(jsonb_build_object(
           'created_at', x.created_at,
           'stage', x.stage,
           'shipping_method', x.shipping_method,
           'tracking', x.tracking,
           'shipped_at', x.shipped_at,
           'delivered_at', x.delivered_at,
           'items', x.items)
         order by x.created_at desc), '[]'::jsonb)
    into v_orders
    from (
      select o.created_at, o.shipping_method, o.tracking,
             case
               when o.status = 'cancelled' then 'cancelled'
               when o.status = 'delivered' then 'delivered'
               when o.status = 'shipped' then 'shipped'
               else 'preparing'
             end as stage,
             (select min((h->>'at')::timestamptz) from jsonb_array_elements(o.status_history) h
               where h->>'status' = 'shipped') as shipped_at,
             (select min((h->>'at')::timestamptz) from jsonb_array_elements(o.status_history) h
               where h->>'status' = 'delivered') as delivered_at,
             (select coalesce(jsonb_agg(jsonb_build_object(
                       'name', (case when coalesce((i->>'legacy_name')::boolean, false)
                                     then coalesce(i->>'name','')
                                     else btrim(coalesce(i->>'name','') || ' ' || coalesce(i->>'brand',''))
                                end) ||
                               coalesce(' / ' || nullif(i->>'variant_name',''), ''),
                       'qty', (i->>'qty')::int)), '[]'::jsonb)
                from jsonb_array_elements(o.items) i) as items
        from public.orders o
       where o.status <> 'draft'
         and right(regexp_replace(public.normalize_digits(o.phone), '[^0-9]', '', 'g'), 10) = v_phone
         and public.normalize_person_name(o.customer) like '%' || v_name || '%'
         and o.created_at > now() - interval '2 years'
       order by o.created_at desc limit 20
    ) x;

  if jsonb_array_length(v_orders) = 0 then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok', 'orders', v_orders);
end;
$$;

-- -------------------------------------------------------------- 9. storage
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('product-photos', 'product-photos', true, 524288,
            array['image/webp','image/jpeg','image/png'])
    on conflict (id) do update set public = true;

    execute 'drop policy if exists dium_photos_read on storage.objects';
    execute 'create policy dium_photos_read on storage.objects for select to public
             using (bucket_id = ''product-photos'')';
    execute 'drop policy if exists dium_photos_insert on storage.objects';
    execute 'create policy dium_photos_insert on storage.objects for insert to authenticated
             with check (bucket_id = ''product-photos'' and public.is_member())';
    execute 'drop policy if exists dium_photos_update on storage.objects';
    execute 'create policy dium_photos_update on storage.objects for update to authenticated
             using (bucket_id = ''product-photos'' and public.is_member())';
    execute 'drop policy if exists dium_photos_delete on storage.objects';
    execute 'create policy dium_photos_delete on storage.objects for delete to authenticated
             using (bucket_id = ''product-photos'' and public.is_member())';
  end if;
exception when others then
  raise warning 'storage setup skipped: %', sqlerrm;
end $$;

-- ------------------------------------------------- 9b. historical backfill
-- Old order lines keep their stored `name` (which already contains the brand)
-- and gain brand_id/brand + legacy_name = true, so they render exactly as
-- before. Items whose product is gone stay brandless. Money is not touched.
update public.orders o
   set items = (
     select jsonb_agg(
              case when i.item ? 'legacy_name' then i.item
                   else i.item || jsonb_build_object(
                          'brand_id', p.brand_id,
                          'brand', b.name,
                          'legacy_name', true)
              end order by i.ord)
       from jsonb_array_elements(o.items) with ordinality as i(item, ord)
       left join public.products p on p.id = (i.item->>'product_id')::uuid
       left join public.brands b on b.id = p.brand_id
   )
 where jsonb_typeof(o.items) = 'array'
   and exists (
     select 1 from jsonb_array_elements(o.items) as i(item)
      where not (i.item ? 'legacy_name'));

-- ------------------------------------------------------------- 10. grants
-- table reads are granted to `authenticated`; RLS decides which rows.
grant usage on schema public to anon, authenticated, service_role;
-- Supabase grants EXECUTE on every new function to anon, authenticated and
-- service_role by default. Revoke all three (and PUBLIC) first, then grant back
-- only the intended RPCs below, so a signed-in non-member can never reach an
-- internal writer such as apply_stock_delta, claim_outbox or
-- queue_tracking_missing.
revoke all on all functions in schema public from public, anon, authenticated, service_role;

grant select on public.profiles to authenticated;
grant select on public.settings to authenticated;
grant select on public.brands to authenticated;
grant select on public.products to authenticated;
grant select on public.product_variants to authenticated;
grant select on public.stock_movements to authenticated;
grant select on public.orders to authenticated;
grant select on public.order_returns to authenticated;
grant select on public.expenses to authenticated;

-- soft-reset guard (used by soft-reset.sql; testable in tests/reset_guard.sql)
create or replace function public.assert_soft_reset_allowed(p_confirm boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_orders bigint := 0;
  v_products bigint := 0;
  v_brands bigint := 0;
  v_audit bigint := 0;
begin
  begin
    select count(*) into v_orders from public.orders;
  exception when undefined_table then v_orders := 0; end;
  begin
    select count(*) into v_products from public.products;
  exception when undefined_table then v_products := 0; end;
  begin
    select count(*) into v_brands from public.brands;
  exception when undefined_table then v_brands := 0; end;
  begin
    select count(*) into v_audit from public.audit_log;
  exception when undefined_table then v_audit := 0; end;
  if not p_confirm and (v_orders + v_products + v_brands + v_audit) > 0 then
    raise exception 'soft reset refused: business rows exist (orders=%, products=%, brands=%, audit=%). Export CSV first, then set confirm_data_loss = true.',
      v_orders, v_products, v_brands, v_audit;
  end if;
end;
$$;

-- created after the revoke above, so it needs its own revoke: only soft-reset.sql
-- (run as the database owner) may call it
revoke all on function public.assert_soft_reset_allowed(boolean)
  from public, anon, authenticated, service_role;

do $$ begin
  execute 'revoke all on function public.is_member() from public';
  execute 'grant execute on function public.is_member() to authenticated, service_role';
  execute 'grant execute on function public.is_admin() to authenticated, service_role';
  execute 'grant execute on function public.my_role() to authenticated, service_role';
  execute 'grant execute on function public.add_expense(date, bigint, text, text) to authenticated';


  execute 'grant execute on function public.update_prices(jsonb) to authenticated';
  execute 'grant execute on function public.adjust_stock(uuid, uuid, text, integer, text) to authenticated';
  execute 'grant execute on function public.adjust_stock_batch(jsonb) to authenticated';
  execute 'grant execute on function public.add_variants_batch(uuid, jsonb) to authenticated';
  execute 'grant execute on function public.stocktake_items(jsonb) to authenticated';
  execute 'grant execute on function public.set_setting(text, text) to authenticated';
  execute 'grant execute on function public.list_customers(text) to authenticated';
  execute 'grant execute on function public.admin_list_audit(integer) to authenticated';
  execute 'grant execute on function public.admin_restore_order(bigint) to authenticated';
  execute 'grant execute on function public.admin_update_order(uuid, jsonb) to authenticated';
  execute 'grant execute on function public.admin_delete_order(uuid) to authenticated';
  execute 'grant execute on function public.create_order(jsonb, text, text, text, text, text, text, bigint, text, text, bigint, text, bigint, numeric) to authenticated';
  execute 'grant execute on function public.create_return(uuid, jsonb, bigint, text, text) to authenticated';
  execute 'grant execute on function public.void_return(uuid) to authenticated';
  execute 'grant execute on function public.delete_expense(uuid) to authenticated';
  execute 'grant execute on function public.report_inventory() to authenticated';
  execute 'grant execute on function public.report_products(date, date) to authenticated';
  execute 'grant execute on function public.report_brands(date, date) to authenticated';
  execute 'grant execute on function public.save_brand(uuid, text) to authenticated';
  execute 'grant execute on function public.archive_brand(uuid, boolean) to authenticated';
  execute 'grant execute on function public.merge_brands(uuid, uuid) to authenticated';
  execute 'grant execute on function public.delete_brand(uuid) to authenticated';
  execute 'grant execute on function public.set_products_brand(uuid[], uuid, boolean) to authenticated';
  execute 'grant execute on function public.undo_brand_batch(bigint) to authenticated';
  execute 'grant execute on function public.report_receivables() to authenticated';
  execute 'grant execute on function public.report_series(date, date, text) to authenticated';
  execute 'grant execute on function public.report_summary(date, date) to authenticated';
  execute 'grant execute on function public.report_payment_split(date, date) to authenticated';
  execute 'grant execute on function public.report_expenses(date, date) to authenticated';
  execute 'grant execute on function public.update_expense(uuid, date, bigint, text, text) to authenticated';
  execute 'grant execute on function public.bulk_set_tracking(jsonb, boolean, boolean) to authenticated';
  execute 'grant execute on function public.bulk_set_status(uuid[], text) to authenticated';
  execute 'grant execute on function public.cancel_order(uuid) to authenticated';
  execute 'grant execute on function public.set_order_status(uuid, text, text, text) to authenticated';
  execute 'grant execute on function public.set_pin(uuid, boolean, text) to authenticated';
  execute 'grant execute on function public.set_tracking(uuid, text) to authenticated';
  execute 'grant execute on function public.update_order_info(uuid, text, text, text, text, text) to authenticated';
  execute 'grant execute on function public.create_telegram_link() to authenticated';
  execute 'grant execute on function public.my_notification_status() to authenticated';
  execute 'grant execute on function public.disconnect_telegram() to authenticated';
  execute 'grant execute on function public.save_push_subscription(text, text, text, text) to authenticated';
  execute 'grant execute on function public.remove_push_subscription(text) to authenticated';
  execute 'grant execute on function public.track_orders(text, text) to anon, authenticated, service_role';
  execute 'grant execute on function public.claim_outbox(integer) to service_role';
  execute 'grant execute on function public.wake_notifier() to service_role';
  execute 'grant execute on function public.queue_tracking_missing() to service_role';
exception when others then
  -- report, never hide: a missing function means a broken deployment
  raise warning 'grant block failed: %', sqlerrm;
end $$;

-- ===================================================== 11. storefront foundation
-- Mirrors migrations/002_storefront_foundation.sql (fresh installs).
-- ------------------------------------------------------------- 1. categories
create table if not exists public.categories (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  slug            text not null,
  image_path      text not null default '',
  icon            text not null default '',
  sort_order      integer not null default 0,
  active          boolean not null default true,
  seo_title       text not null default '',
  seo_description text not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists categories_slug_key on public.categories (lower(slug));
create index if not exists categories_active_idx on public.categories (active, sort_order);
alter table public.categories enable row level security;

-- ------------------------------------- 2. product <-> category (many-to-many)
create table if not exists public.product_categories (
  product_id  uuid not null references public.products(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  is_primary  boolean not null default false,
  primary key (product_id, category_id)
);
create index if not exists product_categories_category_idx on public.product_categories (category_id);
create unique index if not exists product_categories_one_primary_idx
  on public.product_categories (product_id) where is_primary;
alter table public.product_categories enable row level security;

-- ------------------------------- 3. product storefront sidecar (identity/SEO)
create table if not exists public.product_storefront (
  product_id         uuid primary key references public.products(id) on delete cascade,
  slug               text,
  storefront_visible boolean not null default false,
  short_description  text not null default '',
  description        text not null default '',
  seo_title          text not null default '',
  seo_description    text not null default '',
  compare_at_price   bigint check (compare_at_price is null or compare_at_price >= 0),
  detail_shade_code  text not null default '',
  detail_volume      text not null default '',
  detail_weight      text not null default '',
  detail_country     text not null default '',
  detail_skin_type   text not null default '',
  detail_usage       text not null default '',
  detail_ingredients text not null default '',
  detail_how_to_use  text not null default '',
  detail_warnings    text not null default '',
  detail_authenticity text not null default '',
  search_key         text not null default '',
  updated_at         timestamptz not null default now()
);
create unique index if not exists product_storefront_slug_key
  on public.product_storefront (lower(slug)) where slug is not null;
create index if not exists product_storefront_visible_idx
  on public.product_storefront (storefront_visible);
alter table public.product_storefront enable row level security;

-- ------------------------------------ 4. ordered media (gallery + optional video)
create table if not exists public.product_media (
  id         uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  kind       text not null default 'image' check (kind in ('image', 'video')),
  path       text not null,
  alt        text not null default '',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists product_media_product_idx on public.product_media (product_id, sort_order);
alter table public.product_media enable row level security;

-- ------------------------------------------------ 5. brand storefront sidecar
create table if not exists public.brand_storefront (
  brand_id        uuid primary key references public.brands(id) on delete cascade,
  slug            text,
  logo_path       text not null default '',
  banner_path     text not null default '',
  description     text not null default '',
  seo_title       text not null default '',
  seo_description text not null default '',
  updated_at      timestamptz not null default now()
);
create unique index if not exists brand_storefront_slug_key
  on public.brand_storefront (lower(slug)) where slug is not null;
alter table public.brand_storefront enable row level security;

create or replace function public.brand_auto_slug(p_id uuid, p_name text)
returns text language plpgsql stable security definer set search_path = public as $$
declare v_base text; v_key text;
begin
  v_base := left(regexp_replace(regexp_replace(lower(btrim(coalesce(p_name, ''))),
    '[^a-z0-9]+', '-', 'g'), '(^-+|-+$)', '', 'g'), 60);
  if v_base = '' then
    return 'brand-' || substr(replace(p_id::text, '-', ''), 1, 8);
  end if;
  select name_key into v_key from public.brands where id = p_id;
  if exists (select 1 from public.brand_storefront s
              where s.brand_id <> p_id
                and lower(btrim(coalesce(s.slug, ''))) = v_base)
     or exists (select 1 from public.brands b
                 where b.id <> p_id and not b.archived
                   and left(regexp_replace(regexp_replace(lower(btrim(coalesce(b.name, ''))),
                     '[^a-z0-9]+', '-', 'g'), '(^-+|-+$)', '', 'g'), 60) = v_base
                   and (coalesce(b.name_key, '') < coalesce(v_key, '')
                        or (coalesce(b.name_key, '') = coalesce(v_key, '') and b.id < p_id))) then
    return v_base || '-' || substr(replace(p_id::text, '-', ''), 1, 6);
  end if;
  return v_base;
end;
$$;

create or replace function public.brand_effective_slug(p_id uuid, p_name text, p_slug text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(nullif(lower(btrim(coalesce(p_slug, ''))), ''),
                  public.brand_auto_slug(p_id, p_name));
$$;

revoke all on function public.brand_auto_slug(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.brand_effective_slug(uuid, text, text) from public, anon, authenticated, service_role;

-- ------------------------------------- 6. variant swatches (nullable columns)
alter table public.product_variants add column if not exists swatch_color text;
alter table public.product_variants add column if not exists swatch_image_path text;

-- ------------------------------------------- 7. RLS: manager reads, no anon
drop policy if exists categories_select on public.categories;
create policy categories_select on public.categories
  for select to authenticated using (public.is_member());

drop policy if exists product_categories_select on public.product_categories;
create policy product_categories_select on public.product_categories
  for select to authenticated using (public.is_member());

drop policy if exists product_storefront_select on public.product_storefront;
create policy product_storefront_select on public.product_storefront
  for select to authenticated using (public.is_member());

drop policy if exists product_media_select on public.product_media;
create policy product_media_select on public.product_media
  for select to authenticated using (public.is_member());

drop policy if exists brand_storefront_select on public.brand_storefront;
create policy brand_storefront_select on public.brand_storefront
  for select to authenticated using (public.is_member());

-- ------------------------- 8. internal safe view (never granted to a client)
-- Definer view: it runs as the migration owner and filters visibility itself.
-- Only the SECURITY DEFINER RPCs below read it.
create or replace view public.storefront_visible_products as
select
  p.id,
  s.slug,
  p.name,
  p.brand_id,
  coalesce(b.name, '') as brand,
  p.sale_price as price,
  s.compare_at_price,
  p.available,
  p.photo_path as image,
  s.short_description,
  p.sort_order,
  p.created_at,
  (select coalesce(jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name)
                             order by c.sort_order, c.name), '[]'::jsonb)
     from public.product_categories pc
     join public.categories c on c.id = pc.category_id
    where pc.product_id = p.id and c.active) as categories
from public.products p
join public.product_storefront s on s.product_id = p.id
left join public.brands b on b.id = p.brand_id
where s.storefront_visible
  and s.slug is not null
  and not p.archived
  and (p.brand_id is null or not b.archived);

revoke all on public.storefront_visible_products from public, anon, authenticated, service_role;

-- --------------------------------------------- 9. public read RPCs (anon-safe)
create or replace function public.storefront_catalog(p_limit int default 24, p_offset int default 0)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', v.id, 'slug', v.slug, 'name', v.name, 'brand', v.brand,
             'price', v.price, 'compare_at', v.compare_at_price,
             'available', v.available, 'image', v.image,
             'short_description', v.short_description, 'categories', v.categories)
           order by v._ord), '[]'::jsonb)
    from (
      select id, slug, name, brand, price, compare_at_price, available, image,
             short_description, categories,
             row_number() over (order by sort_order, created_at desc) as _ord
        from public.storefront_visible_products
       order by sort_order, created_at desc
       limit greatest(1, least(coalesce(p_limit, 24), 60))
      offset greatest(0, coalesce(p_offset, 0))
    ) v;
$$;

create or replace function public.storefront_product(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', v.id, 'slug', v.slug, 'name', v.name, 'brand', v.brand,
    'price', v.price, 'compare_at', v.compare_at_price,
    'available', v.available, 'stock', p.stock,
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
                        'available', pv.available, 'stock', pv.stock,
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

create or replace function public.storefront_brands()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', b.id, 'name', b.name,
           'slug', public.brand_effective_slug(b.id, b.name, bs.slug),
           'logo', coalesce(bs.logo_path, ''), 'description', coalesce(bs.description, ''))
           order by b.name), '[]'::jsonb)
    from public.brands b
    left join public.brand_storefront bs on bs.brand_id = b.id
   where not b.archived
     and exists (select 1 from public.storefront_visible_products v where v.brand_id = b.id);
$$;

create or replace function public.storefront_brand(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', b.id, 'name', b.name,
    'slug', public.brand_effective_slug(b.id, b.name, bs.slug),
    'logo', coalesce(bs.logo_path, ''), 'banner', coalesce(bs.banner_path, ''),
    'description', coalesce(bs.description, ''),
    'products', (select coalesce(jsonb_agg(jsonb_build_object(
                    'id', v.id, 'slug', v.slug, 'name', v.name, 'brand', v.brand,
                    'price', v.price, 'compare_at', v.compare_at_price,
                    'available', v.available, 'image', v.image,
                    'short_description', v.short_description, 'categories', v.categories)
                    order by v.sort_order, v.created_at desc), '[]'::jsonb)
                   from public.storefront_visible_products v where v.brand_id = b.id))
    from public.brands b
    left join public.brand_storefront bs on bs.brand_id = b.id
   where lower(public.brand_effective_slug(b.id, b.name, bs.slug)) = lower(trim(coalesce(p_slug, '')))
     and not b.archived
   limit 1;
$$;

create or replace function public.storefront_category(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'slug', c.slug,
    'image', coalesce(nullif(c.image_path, ''), fb.image, ''),
    'image_kind', case
      when nullif(c.image_path, '') is not null then 'media'
      when fb.image is not null then 'product'
      else ''
    end,
    'seo_title', c.seo_title, 'seo_description', c.seo_description,
    'products', (select coalesce(jsonb_agg(jsonb_build_object(
                    'id', v.id, 'slug', v.slug, 'name', v.name, 'brand', v.brand,
                    'price', v.price, 'compare_at', v.compare_at_price,
                    'available', v.available, 'image', v.image,
                    'short_description', v.short_description, 'categories', v.categories)
                    order by v.sort_order, v.created_at desc), '[]'::jsonb)
                   from public.storefront_visible_products v
                   join public.product_categories pc on pc.product_id = v.id
                  where pc.category_id = c.id))
    from public.categories c
    left join lateral (
      select v.image
        from public.storefront_visible_products v
        join public.product_categories pc on pc.product_id = v.id
       where pc.category_id = c.id and coalesce(v.image, '') <> ''
       order by v.sort_order, v.created_at desc
       limit 1
    ) fb on true
   where lower(c.slug) = lower(trim(coalesce(p_slug, '')))
     and c.active
   limit 1;
$$;

create or replace function public.storefront_home()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'categories', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', c.id, 'name', c.name, 'slug', c.slug,
                        'image', coalesce(nullif(c.image_path, ''), fb.image, ''),
                        'image_kind', case
                          when nullif(c.image_path, '') is not null then 'media'
                          when fb.image is not null then 'product'
                          else ''
                        end,
                        'icon', c.icon)
                        order by c.sort_order, c.name), '[]'::jsonb)
                     from public.categories c
                     left join lateral (
                       select v.image
                         from public.storefront_visible_products v
                         join public.product_categories pc on pc.product_id = v.id
                        where pc.category_id = c.id and coalesce(v.image, '') <> ''
                        order by v.sort_order, v.created_at desc
                        limit 1
                     ) fb on true
                     where c.active),
    'brands', public.storefront_brands(),
    'products', public.storefront_catalog(12, 0)
  );
$$;

-- new tables: no anon grants; manager may read; the backend keeps all
revoke all on public.categories, public.product_categories, public.product_storefront,
              public.product_media, public.brand_storefront
  from public, anon, authenticated, service_role;
grant select on public.categories, public.product_categories, public.product_storefront,
                public.product_media, public.brand_storefront to authenticated;
grant all on public.categories, public.product_categories, public.product_storefront,
             public.product_media, public.brand_storefront to service_role;

revoke all on function public.storefront_catalog(int, int)   from public, anon, authenticated, service_role;
revoke all on function public.storefront_product(text)       from public, anon, authenticated, service_role;
revoke all on function public.storefront_brands()            from public, anon, authenticated, service_role;
revoke all on function public.storefront_brand(text)         from public, anon, authenticated, service_role;
revoke all on function public.storefront_category(text)      from public, anon, authenticated, service_role;
revoke all on function public.storefront_home()              from public, anon, authenticated, service_role;

grant execute on function public.storefront_catalog(int, int) to anon, authenticated, service_role;
grant execute on function public.storefront_product(text)     to anon, authenticated, service_role;
grant execute on function public.storefront_brands()          to anon, authenticated, service_role;
grant execute on function public.storefront_brand(text)       to anon, authenticated, service_role;
grant execute on function public.storefront_category(text)    to anon, authenticated, service_role;
grant execute on function public.storefront_home()            to anon, authenticated, service_role;



-- ===================================================== 12. table-grant hardening
-- Mirrors migrations/003_harden_public_table_grants.sql (fresh installs).
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate, references, trigger
  on all tables in schema public from authenticated;
revoke all on all sequences in schema public from anon, authenticated;



notify pgrst, 'reload schema';

-- ===================================================== 13. storefront admin + search
-- Mirrors migrations/004_storefront_admin.sql (fresh installs).
-- ------------------------------------------------ 1. product storefront write
create or replace function public.save_product_storefront(p_product_id uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_slug text;
  v_before jsonb;
  v_search text;
  v_compare bigint;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_data is null then raise exception 'اطلاعات فروشگاه نامعتبر است'; end if;
  if not exists (select 1 from public.products where id = p_product_id) then
    raise exception 'محصول پیدا نشد';
  end if;

  v_slug := nullif(lower(trim(coalesce(p_data->>'slug', ''))), '');
  if v_slug is not null then
    if v_slug !~ '^[a-z0-9](?:[a-z0-9-]{0,90}[a-z0-9])?$' then
      raise exception 'نشانی محصول فقط می‌تواند شامل حروف انگلیسی کوچک، عدد و خط تیره باشد';
    end if;
    if exists (select 1 from public.product_storefront s
                where lower(s.slug) = v_slug and s.product_id <> p_product_id) then
      raise exception 'این نشانی قبلاً برای محصول دیگری استفاده شده است';
    end if;
  end if;

  v_compare := nullif(p_data->>'compare_at_price', '')::bigint;
  if v_compare is not null and v_compare < 0 then
    raise exception 'قیمت قبل از تخفیف نامعتبر است';
  end if;

  select public.brand_name_key(p.name || ' ' || coalesce(b.name, ''))
    into v_search
    from public.products p
    left join public.brands b on b.id = p.brand_id
   where p.id = p_product_id;

  select to_jsonb(s) into v_before
    from public.product_storefront s where s.product_id = p_product_id;

  insert into public.product_storefront (
    product_id, slug, storefront_visible, short_description, description,
    seo_title, seo_description, compare_at_price,
    detail_shade_code, detail_volume, detail_weight, detail_country,
    detail_skin_type, detail_usage, detail_ingredients, detail_how_to_use,
    detail_warnings, detail_authenticity, search_key, updated_at)
  values (
    p_product_id, v_slug,
    coalesce((p_data->>'storefront_visible')::boolean, false),
    coalesce(p_data->>'short_description', ''), coalesce(p_data->>'description', ''),
    coalesce(p_data->>'seo_title', ''), coalesce(p_data->>'seo_description', ''),
    v_compare,
    coalesce(p_data->>'detail_shade_code', ''), coalesce(p_data->>'detail_volume', ''),
    coalesce(p_data->>'detail_weight', ''), coalesce(p_data->>'detail_country', ''),
    coalesce(p_data->>'detail_skin_type', ''), coalesce(p_data->>'detail_usage', ''),
    coalesce(p_data->>'detail_ingredients', ''), coalesce(p_data->>'detail_how_to_use', ''),
    coalesce(p_data->>'detail_warnings', ''), coalesce(p_data->>'detail_authenticity', ''),
    coalesce(v_search, ''), now())
  on conflict (product_id) do update set
    slug = excluded.slug,
    storefront_visible = excluded.storefront_visible,
    short_description = excluded.short_description,
    description = excluded.description,
    seo_title = excluded.seo_title,
    seo_description = excluded.seo_description,
    compare_at_price = excluded.compare_at_price,
    detail_shade_code = excluded.detail_shade_code,
    detail_volume = excluded.detail_volume,
    detail_weight = excluded.detail_weight,
    detail_country = excluded.detail_country,
    detail_skin_type = excluded.detail_skin_type,
    detail_usage = excluded.detail_usage,
    detail_ingredients = excluded.detail_ingredients,
    detail_how_to_use = excluded.detail_how_to_use,
    detail_warnings = excluded.detail_warnings,
    detail_authenticity = excluded.detail_authenticity,
    search_key = excluded.search_key,
    updated_at = now();

  perform public.audit_write('product_storefront', p_product_id::text,
    case when v_before is null then 'create' else 'update' end,
    v_before, (select to_jsonb(s) from public.product_storefront s where s.product_id = p_product_id));
end;
$$;

create or replace function public.set_product_visibility(p_product_id uuid, p_visible boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  insert into public.product_storefront (product_id, storefront_visible, updated_at)
  values (p_product_id, coalesce(p_visible, false), now())
  on conflict (product_id) do update set storefront_visible = excluded.storefront_visible, updated_at = now();
  perform public.audit_write('product_storefront', p_product_id::text, 'visibility',
    null, jsonb_build_object('storefront_visible', coalesce(p_visible, false)));
end;
$$;

-- ------------------------------------------------------ 2. gallery / media
create or replace function public.add_product_media(
  p_product_id uuid, p_path text,
  p_kind text default 'image', p_alt text default '', p_sort integer default 0
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_path text := trim(coalesce(p_path, ''));
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if v_path = '' then raise exception 'مسیر فایل الزامی است'; end if;
  if coalesce(p_kind, 'image') not in ('image', 'video') then raise exception 'نوع رسانه نامعتبر است'; end if;
  if not exists (select 1 from public.products where id = p_product_id) then raise exception 'محصول پیدا نشد'; end if;
  insert into public.product_media (product_id, kind, path, alt, sort_order)
  values (p_product_id, coalesce(p_kind, 'image'), v_path, coalesce(p_alt, ''), coalesce(p_sort, 0))
  returning id into v_id;
  perform public.audit_write('product_media', v_id::text, 'create', null, jsonb_build_object('product_id', p_product_id, 'path', v_path));
  return v_id;
end;
$$;

create or replace function public.remove_product_media(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_row jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select to_jsonb(m) into v_row from public.product_media m where m.id = p_id;
  if v_row is null then raise exception 'رسانه پیدا نشد'; end if;
  delete from public.product_media where id = p_id;
  perform public.audit_write('product_media', p_id::text, 'delete', v_row, null);
end;
$$;

create or replace function public.reorder_product_media(p_product_id uuid, p_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare i int;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_ids is null then return; end if;
  for i in 1..coalesce(array_length(p_ids, 1), 0) loop
    update public.product_media set sort_order = i - 1
     where id = p_ids[i] and product_id = p_product_id;
  end loop;
  perform public.audit_write('product_media', p_product_id::text, 'reorder', null, to_jsonb(p_ids));
end;
$$;

-- ------------------------------------------------------------ 3. categories
create or replace function public.save_category(
  p_id uuid default null,
  p_name text default '',
  p_slug text default '',
  p_image_path text default '',
  p_icon text default '',
  p_sort integer default 0,
  p_active boolean default true,
  p_seo_title text default '',
  p_seo_description text default ''
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_id;
  v_name text := trim(coalesce(p_name, ''));
  v_slug text := nullif(lower(trim(coalesce(p_slug, ''))), '');
  v_before jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if char_length(v_name) = 0 then raise exception 'نام دسته الزامی است'; end if;
  if char_length(v_name) > 80 then raise exception 'نام دسته حداکثر ۸۰ کاراکتر است'; end if;
  if v_slug is null or v_slug !~ '^[a-z0-9](?:[a-z0-9-]{0,60}[a-z0-9])?$' then
    raise exception 'نشانی دسته فقط می‌تواند شامل حروف انگلیسی کوچک، عدد و خط تیره باشد';
  end if;
  if exists (select 1 from public.categories c
              where lower(c.slug) = v_slug and c.id is distinct from v_id) then
    raise exception 'این نشانی قبلاً برای دسته دیگری استفاده شده است';
  end if;

  if v_id is null then
    insert into public.categories (name, slug, image_path, icon, sort_order, active, seo_title, seo_description)
    values (v_name, v_slug, coalesce(p_image_path, ''), coalesce(p_icon, ''),
            coalesce(p_sort, 0), coalesce(p_active, true), coalesce(p_seo_title, ''), coalesce(p_seo_description, ''))
    returning id into v_id;
    perform public.audit_write('category', v_id::text, 'create', null,
      (select to_jsonb(c) from public.categories c where c.id = v_id));
  else
    select to_jsonb(c) into v_before from public.categories c where c.id = v_id for update;
    if not found then raise exception 'دسته پیدا نشد'; end if;
    update public.categories
       set name = v_name, slug = v_slug,
           image_path = coalesce(p_image_path, image_path),
           icon = coalesce(p_icon, icon),
           sort_order = coalesce(p_sort, sort_order),
           active = coalesce(p_active, active),
           seo_title = coalesce(p_seo_title, seo_title),
           seo_description = coalesce(p_seo_description, seo_description),
           updated_at = now()
     where id = v_id;
    perform public.audit_write('category', v_id::text, 'update', v_before,
      (select to_jsonb(c) from public.categories c where c.id = v_id));
  end if;
  return v_id;
end;
$$;

create or replace function public.archive_category(p_id uuid, p_active boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  update public.categories set active = coalesce(p_active, false), updated_at = now() where id = p_id;
  if not found then raise exception 'دسته پیدا نشد'; end if;
  perform public.audit_write('category', p_id::text,
    case when coalesce(p_active, false) then 'activate' else 'archive' end, null, null);
end;
$$;

create or replace function public.delete_category(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_used int; v_before jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select to_jsonb(c) into v_before from public.categories c where c.id = p_id;
  if v_before is null then raise exception 'دسته پیدا نشد'; end if;
  select count(*) into v_used from public.product_categories where category_id = p_id;
  if v_used > 0 then
    raise exception 'این دسته در % محصول استفاده شده است؛ ابتدا محصولات را جابه‌جا کنید یا آن را غیرفعال کنید', v_used;
  end if;
  delete from public.categories where id = p_id;
  perform public.audit_write('category', p_id::text, 'delete', v_before, null);
end;
$$;

create or replace function public.set_product_categories(
  p_product_id uuid, p_category_ids uuid[], p_primary uuid default null
) returns void language plpgsql security definer set search_path = public as $$
declare v_ids uuid[];
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if not exists (select 1 from public.products where id = p_product_id) then raise exception 'محصول پیدا نشد'; end if;
  v_ids := coalesce((select array_agg(distinct x) from unnest(coalesce(p_category_ids, '{}'::uuid[])) as x), '{}'::uuid[]);
  if p_primary is not null and not (p_primary = any(v_ids)) then
    raise exception 'دسته اصلی باید یکی از دسته‌های انتخاب‌شده باشد';
  end if;
  if exists (select 1 from unnest(v_ids) as x
              where not exists (select 1 from public.categories c where c.id = x)) then
    raise exception 'یکی از دسته‌ها پیدا نشد';
  end if;
  delete from public.product_categories where product_id = p_product_id;
  if coalesce(array_length(v_ids, 1), 0) > 0 then
    insert into public.product_categories (product_id, category_id, is_primary)
    select p_product_id, x, coalesce(x = p_primary, false) from unnest(v_ids) as x;
  end if;
  perform public.audit_write('product_categories', p_product_id::text, 'set', null,
    jsonb_build_object('ids', to_jsonb(v_ids), 'primary', p_primary));
end;
$$;

-- ------------------------------------------------------- 4. brand storefront
create or replace function public.save_brand_storefront(p_brand_id uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_slug text; v_before jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_data is null then raise exception 'اطلاعات فروشگاه نامعتبر است'; end if;
  if not exists (select 1 from public.brands where id = p_brand_id) then raise exception 'برند پیدا نشد'; end if;
  v_slug := nullif(lower(trim(coalesce(p_data->>'slug', ''))), '');
  if v_slug is not null then
    if v_slug !~ '^[a-z0-9](?:[a-z0-9-]{0,60}[a-z0-9])?$' then
      raise exception 'نشانی برند فقط می‌تواند شامل حروف انگلیسی کوچک، عدد و خط تیره باشد';
    end if;
    if exists (select 1 from public.brand_storefront s
                where lower(s.slug) = v_slug and s.brand_id <> p_brand_id) then
      raise exception 'این نشانی قبلاً برای برند دیگری استفاده شده است';
    end if;
  end if;
  select to_jsonb(s) into v_before from public.brand_storefront s where s.brand_id = p_brand_id;
  insert into public.brand_storefront (brand_id, slug, logo_path, banner_path, description, seo_title, seo_description, updated_at)
  values (p_brand_id, v_slug, coalesce(p_data->>'logo_path', ''), coalesce(p_data->>'banner_path', ''),
          coalesce(p_data->>'description', ''), coalesce(p_data->>'seo_title', ''),
          coalesce(p_data->>'seo_description', ''), now())
  on conflict (brand_id) do update set
    slug = excluded.slug, logo_path = excluded.logo_path, banner_path = excluded.banner_path,
    description = excluded.description, seo_title = excluded.seo_title,
    seo_description = excluded.seo_description, updated_at = now();
  perform public.audit_write('brand_storefront', p_brand_id::text,
    case when v_before is null then 'create' else 'update' end,
    v_before, (select to_jsonb(s) from public.brand_storefront s where s.brand_id = p_brand_id));
end;
$$;

-- ---------------------------------------------------------------- normalisation
-- One-to-one fold used by the highlight/token layer: Arabic variants become
-- their Persian/ASCII equivalents (ي→ی, ك→ک, ة→ه, أإآ→ا, ؤ→و, ئ→ی, ى→ی) and
-- Persian/Arabic digits become ASCII. Length is preserved on purpose so the
-- browser can map a match back to the original string.
create or replace function public.search_fold(p_text text)
returns text language sql immutable set search_path = public as $$
  select btrim(regexp_replace(
    regexp_replace(
      regexp_replace(
        translate(
          lower(normalize(coalesce(p_text, ''), NFKC)),
          U&'\064A\0649\0643\0629\0623\0625\0622\0624\0626\06C0\0660\0661\0662\0663\0664\0665\0666\0667\0668\0669\06F0\06F1\06F2\06F3\06F4\06F5\06F6\06F7\06F8\06F9',
          U&'\06CC\06CC\06A9\0647\0627\0627\0627\0648\06CC\0647' || '01234567890123456789'),
        '[' || chr(8204) || chr(8205) || chr(1600) ||
          U&'\064B-\0652\0670\06D6-\06ED' || ']', '', 'g'),
      '[^0-9a-z' || U&'\0621-\064A\066E-\06D3\06FA-\06FF' || ']+', ' ', 'g'),
    '\s+', ' ', 'g'), ' ');
$$;

create or replace function public.search_tokens(p_text text)
returns text[] language sql immutable set search_path = public as $$
  select coalesce(array_agg(t), '{}'::text[])
    from unnest(regexp_split_to_array(public.search_fold(p_text), '\s+')) t
   where t <> '';
$$;

-- Bounded Levenshtein (only called for short tokens; the abs-length guard keeps
-- the DP small). Used for «کرن» → «کرم» style typos.
create or replace function public.search_levenshtein(p_a text, p_b text)
returns integer language plpgsql immutable set search_path = public as $$
declare
  a text := coalesce(p_a, '');
  b text := coalesce(p_b, '');
  la integer := length(a);
  lb integer := length(b);
  prev integer[];
  cur integer[];
  i integer;
  j integer;
  cost integer;
begin
  if a = b then return 0; end if;
  if la = 0 then return lb; end if;
  if lb = 0 then return la; end if;
  if abs(la - lb) > 2 then return greatest(la, lb); end if;
  prev := array(select generate_series(0, lb));
  for i in 1..la loop
    cur := array[i];
    for j in 1..lb loop
      cost := case when substr(a, i, 1) = substr(b, j, 1) then 0 else 1 end;
      cur := cur || least(prev[j + 1] + 1, cur[j] + 1, prev[j] + cost);
    end loop;
    prev := cur;
  end loop;
  return prev[lb + 1];
end $$;

-- Every query token must appear (as a substring) or be within one edit
-- (two for tokens of six or more characters) of a haystack token.
create or replace function public.search_tokens_match(p_query text, p_hay text)
returns boolean language plpgsql immutable set search_path = public as $$
declare
  v_terms text[] := public.search_tokens(p_query);
  v_words text[] := public.search_tokens(p_hay);
  v_hay text := public.search_fold(p_hay);
  t text;
  w text;
  ok boolean;
begin
  if coalesce(array_length(v_terms, 1), 0) = 0 then return false; end if;
  if v_hay = '' then return false; end if;
  foreach t in array v_terms loop
    if t = '' then continue; end if;
    if position(t in v_hay) > 0 then continue; end if;
    ok := false;
    if length(t) >= 3 then
      foreach w in array v_words loop
        if w <> '' and left(w, 1) = left(t, 1) and abs(length(w) - length(t)) <= 1
           and public.search_levenshtein(t, w) <= (case when length(t) >= 6 then 2 else 1 end) then
          ok := true;
          exit;
        end if;
      end loop;
    end if;
    if not ok then return false; end if;
  end loop;
  return true;
end $$;

-- --------------------------------------------------------- 5. public search
create or replace function public.storefront_search(
  p_query text default null,
  p_brand text default null,
  p_category text default null,
  p_min_price bigint default null,
  p_max_price bigint default null,
  p_available boolean default null,
  p_discounted boolean default null,
  p_sort text default 'newest',
  p_limit integer default 24,
  p_offset integer default 0
) returns jsonb language sql stable security definer set search_path = public as $$
  with base as (
    select v.*,
           (select coalesce(string_agg(c->>'name', ' '), '')
              from jsonb_array_elements(v.categories) c) as cat_text
      from public.storefront_visible_products v
  ), filtered as (
    select b.*,
           (select coalesce(sum((i->>'qty')::int), 0)
              from public.orders o, jsonb_array_elements(o.items) i
             where o.status <> 'cancelled'
               and (i->>'product_id')::uuid = b.id) as sales_qty
      from base b
     where (p_brand is null or p_brand = '' or exists (
              select 1 from public.brands br
              left join public.brand_storefront bs on bs.brand_id = br.id
               where br.id = b.brand_id
                 and lower(public.brand_effective_slug(br.id, br.name, bs.slug)) = lower(btrim(p_brand))))
       and (p_category is null or p_category = '' or exists (
              select 1 from public.product_categories pc
                join public.categories c on c.id = pc.category_id
               where pc.product_id = b.id and lower(c.slug) = lower(p_category)))
       and (p_min_price is null or b.price >= p_min_price)
       and (p_max_price is null or b.price <= p_max_price)
       and (p_available is null or b.available = p_available)
       and (p_discounted is null or p_discounted = false
            or (b.compare_at_price is not null and b.compare_at_price > b.price))
       and (p_query is null or trim(p_query) = ''
            or public.brand_name_key(p_query) = ''
            or position(public.brand_name_key(p_query)
                        in public.brand_name_key(b.name || ' ' || b.brand || ' ' ||
                             coalesce(b.short_description, '') || ' ' || b.cat_text)) > 0
            or public.search_tokens_match(public.search_fold(p_query),
                 public.search_fold(b.name || ' ' || b.brand || ' ' ||
                   coalesce(b.short_description, '') || ' ' || b.cat_text)))
  ), ordered as (
    select f.*,
           row_number() over (order by
             case when p_sort = 'price_asc' then f.price end asc nulls last,
             case when p_sort = 'price_desc' then f.price end desc nulls last,
             case when p_sort = 'best' then f.sales_qty end desc nulls last,
             case when p_sort is null or p_sort in ('newest', '') then f.created_at end desc nulls last,
             f.sort_order, f.name) as ord
      from filtered f
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', o.id, 'slug', o.slug, 'name', o.name, 'brand', o.brand,
        'price', o.price, 'compare_at', o.compare_at_price,
        'available', o.available, 'image', o.image,
        'short_description', o.short_description, 'categories', o.categories,
        'discount_pct', case when o.compare_at_price is not null and o.compare_at_price > o.price
                             then round((o.compare_at_price - o.price)::numeric * 100 / o.compare_at_price)::int
                             else 0 end)
        order by o.ord), '[]'::jsonb)
      from ordered o
      where o.ord > greatest(0, coalesce(p_offset, 0))
        and o.ord <= greatest(0, coalesce(p_offset, 0)) + greatest(1, least(coalesce(p_limit, 24), 60)))
  );
$$;

-- --------------------------------------------- 6. storage: product media bucket
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('product-media', 'product-media', true, 2097152,
            array['image/webp', 'image/jpeg', 'image/png'])
    on conflict (id) do update set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

    execute 'drop policy if exists dium_media_read on storage.objects';
    execute 'create policy dium_media_read on storage.objects for select to public
             using (bucket_id = ''product-media'')';
    execute 'drop policy if exists dium_media_insert on storage.objects';
    execute 'create policy dium_media_insert on storage.objects for insert to authenticated
             with check (bucket_id = ''product-media'' and public.is_member())';
    execute 'drop policy if exists dium_media_update on storage.objects';
    execute 'create policy dium_media_update on storage.objects for update to authenticated
             using (bucket_id = ''product-media'' and public.is_member())';
    execute 'drop policy if exists dium_media_delete on storage.objects';
    execute 'create policy dium_media_delete on storage.objects for delete to authenticated
             using (bucket_id = ''product-media'' and public.is_member())';
  end if;
exception when others then
  raise warning 'product-media storage setup skipped: %', sqlerrm;
end $$;

-- ---------------------------------------------------------------- 7. grants
revoke all on function public.save_product_storefront(uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.set_product_visibility(uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function public.add_product_media(uuid, text, text, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.remove_product_media(uuid) from public, anon, authenticated, service_role;
revoke all on function public.reorder_product_media(uuid, uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.save_category(uuid, text, text, text, text, integer, boolean, text, text) from public, anon, authenticated, service_role;
revoke all on function public.archive_category(uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function public.delete_category(uuid) from public, anon, authenticated, service_role;
revoke all on function public.set_product_categories(uuid, uuid[], uuid) from public, anon, authenticated, service_role;
revoke all on function public.save_brand_storefront(uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.storefront_search(text, text, text, bigint, bigint, boolean, boolean, text, integer, integer) from public, anon, authenticated, service_role;

grant execute on function public.save_product_storefront(uuid, jsonb) to authenticated;
grant execute on function public.set_product_visibility(uuid, boolean) to authenticated;
grant execute on function public.add_product_media(uuid, text, text, text, integer) to authenticated;
grant execute on function public.remove_product_media(uuid) to authenticated;
grant execute on function public.reorder_product_media(uuid, uuid[]) to authenticated;
grant execute on function public.save_category(uuid, text, text, text, text, integer, boolean, text, text) to authenticated;
grant execute on function public.archive_category(uuid, boolean) to authenticated;
grant execute on function public.delete_category(uuid) to authenticated;
grant execute on function public.set_product_categories(uuid, uuid[], uuid) to authenticated;
grant execute on function public.save_brand_storefront(uuid, jsonb) to authenticated;
grant execute on function public.storefront_search(text, text, text, bigint, bigint, boolean, boolean, text, integer, integer) to anon, authenticated, service_role;



notify pgrst, 'reload schema';


-- ===================================================== 14. storefront public settings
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

notify pgrst, 'reload schema';


-- ===================================================== 15. storefront checkout (phase 4a)
-- Mirrors migrations/007_storefront_checkout.sql (fresh installs).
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
  elsif p_key in ('storefront_hero_desktop', 'storefront_hero_mobile') then
    if char_length(v) > 300 or (v <> '' and (v !~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$' or v like '%..%')) then
      raise exception 'نشانی تصویر نامعتبر است';
    end if;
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
    'max_qty_per_line', least(999, greatest(1, public.setting_int('max_qty_per_line', 10))),
    'bank_name', coalesce((select value from public.settings where key = 'storefront_bank_name'), ''),
    'card_number', coalesce((select value from public.settings where key = 'storefront_card_number'), ''),
    'card_holder', coalesce((select value from public.settings where key = 'storefront_card_holder'), ''),
    'hero_desktop', coalesce((select value from public.settings where key = 'storefront_hero_desktop'), ''),
    'hero_mobile', coalesce((select value from public.settings where key = 'storefront_hero_mobile'), ''),
    'alopeyk_cities', public.alopeyk_cities()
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




-- ===================================================== 16. storefront discounts (phase 4b)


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
-- the 10-argument (phase 4a), 11-argument (phase 4b) and 12-argument
-- (phase 2 shipping method) forms: only the 12-argument form is kept
drop function if exists public.storefront_place_order(
  jsonb, text, text, text, text, text, text, text, text, boolean,
  text, text);

drop function if exists public.storefront_place_order(
  jsonb, text, text, text, text, text, text, text, text, boolean, text);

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
revoke all on function public.storefront_place_order(jsonb, text, text, text, text, text, text, text, text, boolean, text, text) from public, anon, authenticated, service_role;

grant execute on function public.storefront_check_discount(text, text, bigint) to anon, authenticated, service_role;
grant execute on function public.storefront_place_order(jsonb, text, text, text, text, text, text, text, text, boolean, text, text) to anon, authenticated, service_role;
grant execute on function public.admin_discount_codes() to authenticated;
grant execute on function public.save_discount_code(uuid, text, text, bigint, bigint, integer, integer, timestamptz, timestamptz, boolean, text) to authenticated;
grant execute on function public.archive_discount_code(uuid, boolean) to authenticated;


-- ===================================================== 17. storefront receipt bot + realtime (phase 4b)


-- ---------------------------------------------------- 1. audit with an actor
create or replace function public.audit_write_as(
  p_actor uuid, p_entity text, p_entity_id text, p_action text, p_before jsonb, p_after jsonb
) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (actor, entity, entity_id, action, before, after)
  values (p_actor, p_entity, p_entity_id, p_action, p_before, p_after);
end;
$$;

create or replace function public.audit_write(
  p_entity text, p_entity_id text, p_action text, p_before jsonb, p_after jsonb
) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.audit_write_as(auth.uid(), p_entity, p_entity_id, p_action, p_before, p_after);
end;
$$;

-- ------------------------------------------- 2. the review body (service role)
create or replace function public.review_receipt_internal(
  p_order_id uuid, p_approve boolean, p_reason text default '', p_actor uuid default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  o record; p record; r record;
  v_reason text := left(trim(coalesce(p_reason, '')), 300);
begin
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
    update public.order_receipts set status = 'approved', reviewed_by = p_actor, reviewed_at = now() where id = r.id;
    update public.order_payments
       set status = 'confirmed', confirmed_at = now(), review_deadline = null, updated_at = now()
     where order_id = p_order_id;
    update public.orders
       set status = 'paid', last_actor = p_actor,
           status_history = status_history || public.order_history_entry('paid', 'تأیید رسید فروشگاه')
     where id = p_order_id;
    perform public.audit_write_as(p_actor, 'order', p_order_id::text, 'payment_approved', null,
      jsonb_build_object('receipt_id', r.id));
  else
    if v_reason = '' then raise exception 'دلیل رد رسید را وارد کنید'; end if;
    update public.order_receipts set status = 'rejected', reason = v_reason,
      reviewed_by = p_actor, reviewed_at = now() where id = r.id;
    update public.order_payments
       set status = 'rejected', rejected_reason = v_reason, review_deadline = null, updated_at = now()
     where order_id = p_order_id;
    update public.order_storefront set expires_at = now() + interval '30 minutes' where order_id = p_order_id;
    perform public.audit_write_as(p_actor, 'order', p_order_id::text, 'payment_rejected', null,
      jsonb_build_object('receipt_id', r.id, 'reason', v_reason));
  end if;
end;
$$;

-- ------------------------------------------------ 3. the owner RPC delegates
create or replace function public.admin_review_receipt(
  p_order_id uuid, p_approve boolean, p_reason text default ''
) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  perform public.review_receipt_internal(p_order_id, p_approve, p_reason, auth.uid());
end;
$$;

-- ------------------------------------------------- 4. live manager updates
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array[
      'orders', 'order_returns', 'order_payments', 'order_receipts',
      'products', 'product_variants', 'stock_movements', 'expenses', 'settings'
    ] loop
      begin
        execute format('alter publication supabase_realtime add table public.%I', t);
      exception when duplicate_object then null;   -- already a member
      end;
    end loop;
  end if;
end $$;

-- ------------------------------------------------------------ 5. grants
revoke all on function public.audit_write_as(uuid, text, text, text, jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.review_receipt_internal(uuid, boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_review_receipt(uuid, boolean, text) from public, anon, authenticated, service_role;

grant execute on function public.admin_review_receipt(uuid, boolean, text) to authenticated;
grant execute on function public.review_receipt_internal(uuid, boolean, text, uuid) to service_role;


-- ===================================================== 18. storefront order lookup (phase 5)


create or replace function public.storefront_order_lookup(p_name text, p_phone text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_phone text;
  v_name text;
  v_ip text;
  v_n integer;
  v_code text;
begin
  v_phone := right(regexp_replace(public.normalize_digits(coalesce(p_phone, '')), '[^0-9]', '', 'g'), 10);
  v_name := public.normalize_person_name(coalesce(p_name, ''));
  if char_length(v_phone) <> 10 or char_length(v_name) < 2 then
    return jsonb_build_object('ok', false, 'status', 'invalid');
  end if;

  begin
    v_ip := coalesce((current_setting('request.headers', true))::jsonb->>'x-forwarded-for', '');
  exception when others then
    v_ip := '';
  end;
  v_ip := md5(v_ip || '|' || v_phone);

  -- the same bucket as track_orders, so the two public trackers share one limit
  select count(*) into v_n
    from public.track_attempts
   where at > now() - interval '30 minutes'
     and (ip_hash = md5(v_ip) or phone_hash = md5(v_phone));
  if v_n >= 20 then
    return jsonb_build_object('ok', false, 'status', 'rate_limited');
  end if;
  insert into public.track_attempts (ip_hash, phone_hash) values (md5(v_ip), md5(v_phone));

  select s.public_code into v_code
    from public.order_storefront s
    join public.orders o on o.id = s.order_id
   where right(regexp_replace(public.normalize_digits(o.phone), '[^0-9]', '', 'g'), 10) = v_phone
     and public.normalize_person_name(o.customer) like '%' || v_name || '%'
   order by o.created_at desc
   limit 1;

  if v_code is null then return jsonb_build_object('ok', false, 'status', 'not_found'); end if;
  return public.storefront_order_summary(v_code, v_phone);
end;
$$;

revoke all on function public.storefront_order_lookup(text, text) from public, anon, authenticated, service_role;
grant execute on function public.storefront_order_lookup(text, text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';

-- ===================================================== 19. storefront hero slides (phase 11)
-- Mirrors migrations/015_storefront_hero_slides.sql (fresh installs).
create table if not exists public.storefront_hero_slides (
  id           uuid primary key default gen_random_uuid(),
  desktop_path text not null default '',
  mobile_path  text not null default '',
  cta_label    text not null default '',
  cta_href     text not null default '/shop',
  enabled      boolean not null default true,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.storefront_hero_slides enable row level security;

drop policy if exists hero_slides_select on public.storefront_hero_slides;
create policy hero_slides_select on public.storefront_hero_slides
  for select to authenticated using (public.is_member());

revoke all on public.storefront_hero_slides from public, anon, authenticated, service_role;
grant select on public.storefront_hero_slides to authenticated;
grant all on public.storefront_hero_slides to service_role;

insert into public.settings (key, value) values ('storefront_hero_interval', '5')
on conflict (key) do nothing;

insert into public.storefront_hero_slides
  (desktop_path, mobile_path, cta_label, cta_href, enabled, sort_order)
select
  coalesce((select value from public.settings where key = 'storefront_hero_desktop'), ''),
  coalesce((select value from public.settings where key = 'storefront_hero_mobile'), ''),
  'شروع خرید',
  '/shop',
  true,
  0
where (
    coalesce((select value from public.settings where key = 'storefront_hero_desktop'), '') <> ''
    or coalesce((select value from public.settings where key = 'storefront_hero_mobile'), '') <> ''
  )
  and not exists (select 1 from public.storefront_hero_slides);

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

create or replace function public.storefront_home()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'categories', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', c.id, 'name', c.name, 'slug', c.slug,
                        'image', coalesce(nullif(c.image_path, ''), fb.image, ''),
                        'image_kind', case
                          when nullif(c.image_path, '') is not null then 'media'
                          when fb.image is not null then 'product'
                          else ''
                        end,
                        'icon', c.icon)
                        order by c.sort_order, c.name), '[]'::jsonb)
                     from public.categories c
                     left join lateral (
                       select v.image
                         from public.storefront_visible_products v
                         join public.product_categories pc on pc.product_id = v.id
                        where pc.category_id = c.id and coalesce(v.image, '') <> ''
                        order by v.sort_order, v.created_at desc
                        limit 1
                     ) fb on true
                     where c.active),
    'brands', public.storefront_brands(),
    'products', public.storefront_catalog(12, 0),
    'hero_interval', public.setting_int('storefront_hero_interval', 5),
    'hero_slides', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', s.id,
                        'desktop', s.desktop_path,
                        'mobile', s.mobile_path,
                        'cta_label', s.cta_label,
                        'cta_href', s.cta_href)
                        order by s.sort_order, s.created_at), '[]'::jsonb)
                     from public.storefront_hero_slides s
                     where s.enabled
                       and (s.desktop_path <> '' or s.mobile_path <> ''))
  );
$$;
revoke all on function public.storefront_home() from public, anon, authenticated, service_role;
grant execute on function public.storefront_home() to anon, authenticated, service_role;

create or replace function public.admin_hero_slides()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id,
      'desktop', s.desktop_path,
      'mobile', s.mobile_path,
      'cta_label', s.cta_label,
      'cta_href', s.cta_href,
      'enabled', s.enabled,
      'sort_order', s.sort_order,
      'created_at', s.created_at) order by s.sort_order, s.created_at)
    from public.storefront_hero_slides s), '[]'::jsonb);
end;
$$;

create or replace function public.save_hero_slide(
  p_id uuid default null,
  p_desktop text default '',
  p_mobile text default '',
  p_cta_label text default '',
  p_cta_href text default '/shop',
  p_enabled boolean default true
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_id;
  v_desktop text := trim(coalesce(p_desktop, ''));
  v_mobile text := trim(coalesce(p_mobile, ''));
  v_label text := trim(coalesce(p_cta_label, ''));
  v_href text := trim(coalesce(p_cta_href, ''));
  v_enabled boolean := coalesce(p_enabled, true);
  v_before jsonb;
  v_sort integer;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if char_length(v_desktop) > 300 or (v_desktop <> '' and (v_desktop !~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$' or v_desktop like '%..%')) then
    raise exception 'نشانی تصویر نامعتبر است';
  end if;
  if char_length(v_mobile) > 300 or (v_mobile <> '' and (v_mobile !~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$' or v_mobile like '%..%')) then
    raise exception 'نشانی تصویر نامعتبر است';
  end if;
  if v_desktop = '' and v_mobile = '' then raise exception 'حداقل یک تصویر برای اسلاید لازم است'; end if;
  if char_length(v_label) > 40 then raise exception 'متن دکمه حداکثر ۴۰ کاراکتر است'; end if;
  if v_href = '' then v_href := '/shop'; end if;
  if char_length(v_href) > 500 or (v_href !~ '^/' and v_href !~* '^https?://') or v_href like '//%' or v_href ~ '\s' then
    raise exception 'نشانی دکمه نامعتبر است';
  end if;

  if v_id is null then
    select coalesce(max(sort_order) + 1, 0) into v_sort from public.storefront_hero_slides;
    insert into public.storefront_hero_slides
      (desktop_path, mobile_path, cta_label, cta_href, enabled, sort_order)
    values (v_desktop, v_mobile, v_label, v_href, v_enabled, v_sort)
    returning id into v_id;
    perform public.audit_write('storefront_hero_slides', v_id::text, 'create', null,
      jsonb_build_object('desktop', v_desktop, 'mobile', v_mobile,
        'cta_label', v_label, 'cta_href', v_href, 'enabled', v_enabled));
  else
    select to_jsonb(s) into v_before from public.storefront_hero_slides s where s.id = v_id for update;
    if not found then raise exception 'اسلاید پیدا نشد'; end if;
    update public.storefront_hero_slides
       set desktop_path = v_desktop, mobile_path = v_mobile, cta_label = v_label,
           cta_href = v_href, enabled = v_enabled, updated_at = now()
     where id = v_id;
    perform public.audit_write('storefront_hero_slides', v_id::text, 'update', v_before,
      jsonb_build_object('desktop', v_desktop, 'mobile', v_mobile,
        'cta_label', v_label, 'cta_href', v_href, 'enabled', v_enabled));
  end if;
  return v_id;
end;
$$;

create or replace function public.delete_hero_slide(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_before jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select to_jsonb(s) into v_before from public.storefront_hero_slides s where s.id = p_id for update;
  if v_before is null then raise exception 'اسلاید پیدا نشد'; end if;
  delete from public.storefront_hero_slides where id = p_id;
  perform public.audit_write('storefront_hero_slides', p_id::text, 'delete', v_before, null);
end;
$$;

create or replace function public.set_hero_slide_enabled(p_id uuid, p_enabled boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_before boolean;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select enabled into v_before from public.storefront_hero_slides where id = p_id for update;
  if not found then raise exception 'اسلاید پیدا نشد'; end if;
  update public.storefront_hero_slides
     set enabled = coalesce(p_enabled, false), updated_at = now()
   where id = p_id;
  perform public.audit_write('storefront_hero_slides', p_id::text, 'toggle',
    jsonb_build_object('enabled', v_before),
    jsonb_build_object('enabled', coalesce(p_enabled, false)));
end;
$$;

create or replace function public.reorder_hero_slides(p_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[] := coalesce(p_ids, array[]::uuid[]);
  v_i integer;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if exists (
    select 1 from unnest(v_ids) x
     where not exists (select 1 from public.storefront_hero_slides s where s.id = x)
  ) then
    raise exception 'اسلاید پیدا نشد';
  end if;
  for v_i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    update public.storefront_hero_slides
       set sort_order = v_i - 1, updated_at = now()
     where id = v_ids[v_i];
  end loop;
  with rest as (
    select id, row_number() over (order by sort_order, created_at) as rn
      from public.storefront_hero_slides
     where id <> all(v_ids)
  )
  update public.storefront_hero_slides s
     set sort_order = coalesce(array_length(v_ids, 1), 0) + rest.rn - 1,
         updated_at = now()
    from rest
   where rest.id = s.id;
  perform public.audit_write('storefront_hero_slides', 'order', 'reorder', null, to_jsonb(v_ids));
end;
$$;

revoke all on function public.admin_hero_slides() from public, anon, authenticated, service_role;
revoke all on function public.save_hero_slide(uuid, text, text, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.delete_hero_slide(uuid) from public, anon, authenticated, service_role;
revoke all on function public.set_hero_slide_enabled(uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function public.reorder_hero_slides(uuid[]) from public, anon, authenticated, service_role;

grant execute on function public.admin_hero_slides() to authenticated;
grant execute on function public.save_hero_slide(uuid, text, text, text, text, boolean) to authenticated;
grant execute on function public.delete_hero_slide(uuid) to authenticated;
grant execute on function public.set_hero_slide_enabled(uuid, boolean) to authenticated;
grant execute on function public.reorder_hero_slides(uuid[]) to authenticated;

notify pgrst, 'reload schema';

-- ===================================================== 20. storefront search suggestions (phase 12)
-- Mirrors migrations/016_storefront_search_suggest.sql (fresh installs).
-- ---------------------------------------------------------------- suggestions
-- Ranked, typo-tolerant suggestions for the header search. Returns
-- { query, total, items } where total counts every match (including
-- unavailable products, for the «مشاهدهٔ همهٔ نتایج» label) and items is the
-- limited, ranked list. Unavailable products are hidden while any available
-- product matches; they are shown (and marked) only when nothing is in stock.
create or replace function public.storefront_search_suggest(
  p_query text default null,
  p_limit integer default 8
) returns jsonb language sql stable security definer set search_path = public as $$
  with q as (
    select public.search_fold(left(coalesce(p_query, ''), 80)) as key,
           public.brand_name_key(left(coalesce(p_query, ''), 80)) as compact
  ),
  base as (
    select v.id, v.slug, v.name, v.brand, v.price, v.compare_at_price, v.available,
           v.image, v.sort_order, v.created_at,
           public.brand_name_key(v.name) as name_key,
           public.brand_name_key(v.brand) as brand_key,
           public.brand_name_key(v.name || ' ' || v.brand || ' ' ||
             coalesce(v.short_description, '') || ' ' || coalesce(ct.text, '')) as hay_key,
           public.search_fold(v.name || ' ' || v.brand || ' ' ||
             coalesce(v.short_description, '') || ' ' || coalesce(ct.text, '')) as hay_fold
      from public.storefront_visible_products v
      left join lateral (
        select string_agg(c->>'name', ' ') as text
          from jsonb_array_elements(v.categories) c
      ) ct on true
  ),
  matched as (
    select b.*,
           (case
              when q.compact <> '' and position(q.compact in b.name_key) > 0 then 120
              when q.compact <> '' and position(q.compact in b.brand_key) > 0 then 100
              when q.compact <> '' and position(q.compact in b.hay_key) > 0 then 80
              else 0
            end)
           + case when public.search_tokens_match(q.key, b.hay_fold) then 40 else 0 end
           as score
      from base b, q
     where length(q.compact) >= 2
       and (position(left(q.compact, 2) in b.hay_key) > 0
            or public.search_tokens_match(q.key, b.hay_fold))
  ),
  hits as (
    select m.* from matched m where m.score > 0
  ),
  available_hits as (
    select count(*)::int as n from hits where available
  ),
  visible as (
    select h.* from hits h, available_hits a
     where h.available or a.n = 0
  ),
  ranked as (
    select v.*,
           row_number() over (
             order by v.score desc, v.available desc, v.sort_order, v.created_at desc, v.id
           ) as rank
      from visible v
  )
  select jsonb_build_object(
    'query', coalesce(p_query, ''),
    'total', (select count(*) from hits),
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'slug', r.slug, 'name', r.name, 'brand', r.brand,
        'price', r.price, 'compare_at', r.compare_at_price,
        'available', r.available, 'image', r.image,
        'discount_pct', case when r.compare_at_price is not null and r.compare_at_price > r.price
                             then round((r.compare_at_price - r.price)::numeric * 100 / r.compare_at_price)::int
                             else 0 end,
        'matched', case
                     when position((select compact from q) in r.name_key) > 0 then 'name'
                     when position((select compact from q) in r.brand_key) > 0 then 'brand'
                     else 'keyword'
                   end,
        'score', r.score
      ) order by r.rank), '[]'::jsonb)
      from ranked r
      where r.rank <= greatest(1, least(coalesce(p_limit, 8), 12))
    )
  );
$$;

-- ---------------------------------------------------------------- full search
-- Same haystack as the suggestions (name + brand + categories + short
-- description) and the same typo tolerance, so the results page and the
-- dropdown always agree. Filters/sort/pagination are unchanged.
create or replace function public.storefront_search(
  p_query text default null,
  p_brand text default null,
  p_category text default null,
  p_min_price bigint default null,
  p_max_price bigint default null,
  p_available boolean default null,
  p_discounted boolean default null,
  p_sort text default 'newest',
  p_limit integer default 24,
  p_offset integer default 0
) returns jsonb language sql stable security definer set search_path = public as $$
  with base as (
    select v.*,
           (select coalesce(string_agg(c->>'name', ' '), '')
              from jsonb_array_elements(v.categories) c) as cat_text
      from public.storefront_visible_products v
  ), filtered as (
    select b.*,
           (select coalesce(sum((i->>'qty')::int), 0)
              from public.orders o, jsonb_array_elements(o.items) i
             where o.status <> 'cancelled'
               and (i->>'product_id')::uuid = b.id) as sales_qty
      from base b
     where (p_brand is null or p_brand = '' or exists (
              select 1 from public.brands br
              left join public.brand_storefront bs on bs.brand_id = br.id
               where br.id = b.brand_id
                 and lower(public.brand_effective_slug(br.id, br.name, bs.slug)) = lower(btrim(p_brand))))
       and (p_category is null or p_category = '' or exists (
              select 1 from public.product_categories pc
                join public.categories c on c.id = pc.category_id
               where pc.product_id = b.id and lower(c.slug) = lower(p_category)))
       and (p_min_price is null or b.price >= p_min_price)
       and (p_max_price is null or b.price <= p_max_price)
       and (p_available is null or b.available = p_available)
       and (p_discounted is null or p_discounted = false
            or (b.compare_at_price is not null and b.compare_at_price > b.price))
       and (p_query is null or trim(p_query) = ''
            or public.brand_name_key(p_query) = ''
            or position(public.brand_name_key(p_query)
                        in public.brand_name_key(b.name || ' ' || b.brand || ' ' ||
                             coalesce(b.short_description, '') || ' ' || b.cat_text)) > 0
            or public.search_tokens_match(public.search_fold(p_query),
                 public.search_fold(b.name || ' ' || b.brand || ' ' ||
                   coalesce(b.short_description, '') || ' ' || b.cat_text)))
  ), ordered as (
    select f.*,
           row_number() over (order by
             case when p_sort = 'price_asc' then f.price end asc nulls last,
             case when p_sort = 'price_desc' then f.price end desc nulls last,
             case when p_sort = 'best' then f.sales_qty end desc nulls last,
             case when p_sort is null or p_sort in ('newest', '') then f.created_at end desc nulls last,
             f.sort_order, f.name) as ord
      from filtered f
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', o.id, 'slug', o.slug, 'name', o.name, 'brand', o.brand,
        'price', o.price, 'compare_at', o.compare_at_price,
        'available', o.available, 'image', o.image,
        'short_description', o.short_description, 'categories', o.categories,
        'discount_pct', case when o.compare_at_price is not null and o.compare_at_price > o.price
                             then round((o.compare_at_price - o.price)::numeric * 100 / o.compare_at_price)::int
                             else 0 end)
        order by o.ord), '[]'::jsonb)
      from ordered o
      where o.ord > greatest(0, coalesce(p_offset, 0))
        and o.ord <= greatest(0, coalesce(p_offset, 0)) + greatest(1, least(coalesce(p_limit, 24), 60)))
  );
$$;

-- ---------------------------------------------------------------- grants
revoke all on function public.search_fold(text) from public, anon, authenticated, service_role;
revoke all on function public.search_tokens(text) from public, anon, authenticated, service_role;
revoke all on function public.search_levenshtein(text, text) from public, anon, authenticated, service_role;
revoke all on function public.search_tokens_match(text, text) from public, anon, authenticated, service_role;

revoke all on function public.storefront_search_suggest(text, integer) from public, anon, authenticated, service_role;
grant execute on function public.storefront_search_suggest(text, integer) to anon, authenticated, service_role;

notify pgrst, 'reload schema';

-- ===================================================== 21. storefront phantom stock (phase 3)
-- Mirrors migrations/018_storefront_phantom_stock.sql (fresh installs).

-- ---------------------------------------------------------------- columns
alter table public.products
  add column if not exists phantom_stock integer not null default 0;
alter table public.product_variants
  add column if not exists phantom_stock integer not null default 0;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'products_phantom_stock_check') then
    alter table public.products
      add constraint products_phantom_stock_check check (phantom_stock >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'product_variants_phantom_stock_check') then
    alter table public.product_variants
      add constraint product_variants_phantom_stock_check check (phantom_stock >= 0);
  end if;
end $$;

-- ---------------------------------------------------------------- availability
-- available follows the sellable total (stock + phantom_stock). For variant
-- products both product.stock and product.phantom_stock mirror the sums of
-- active variants, exactly as stock already does.
create or replace function public.refresh_product_availability(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
  v_stock integer;
  v_phantom integer;
  v_manual boolean;
  v_any boolean;
begin
  select count(*) into v_count
    from public.product_variants
   where product_id = p_id and not archived;
  select manual_unavailable into v_manual from public.products where id = p_id;
  if v_manual is null then return; end if;

  if v_count > 0 then
    select coalesce(sum(stock), 0), coalesce(sum(phantom_stock), 0),
           coalesce(bool_or(available and (stock + phantom_stock) > 0), false)
      into v_stock, v_phantom, v_any
      from public.product_variants
     where product_id = p_id and not archived;
    update public.products
       set stock = v_stock,
           phantom_stock = v_phantom,
           available = (not v_manual and v_any),
           updated_at = now()
     where id = p_id;
  elsif exists (select 1 from public.product_variants where product_id = p_id) then
    -- every variant is archived: the product is not a simple product again
    update public.products
       set stock = 0, phantom_stock = 0, available = false, updated_at = now()
     where id = p_id;
  else
    update public.products
       set available = (not v_manual and (stock + phantom_stock) > 0),
           updated_at = now()
     where id = p_id;
  end if;
end;
$$;

create or replace function public.trg_products_availability()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_count integer; v_total integer; v_stock integer; v_phantom integer;
begin
  select count(*) filter (where not archived), count(*),
         coalesce(sum(stock) filter (where not archived), 0),
         coalesce(sum(phantom_stock) filter (where not archived), 0)
    into v_count, v_total, v_stock, v_phantom
    from public.product_variants where product_id = NEW.id;
  if v_total > 0 and v_count = 0 then
    NEW.stock := 0;
    NEW.phantom_stock := 0;
    NEW.available := false;
  elsif v_count > 0 then
    NEW.stock := v_stock;
    NEW.phantom_stock := v_phantom;
    NEW.available := (not NEW.manual_unavailable and exists (
      select 1 from public.product_variants
       where product_id = NEW.id and not archived and available
         and (stock + phantom_stock) > 0));
  else
    NEW.available := (not NEW.manual_unavailable and (NEW.stock + NEW.phantom_stock) > 0);
  end if;
  NEW.updated_at := now();
  return NEW;
end;
$$;

create or replace function public.trg_variants_availability()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  NEW.available := (not NEW.archived and (NEW.stock + NEW.phantom_stock) > 0);
  if TG_OP = 'UPDATE' and NEW.product_id <> OLD.product_id then
    perform public.refresh_product_availability(OLD.product_id);
  end if;
  return NEW;
end;
$$;

-- ---------------------------------------------------------------- catalog writes
drop function if exists public.save_product(
  uuid, text, text, bigint, bigint, boolean, boolean, integer, integer, uuid, boolean);

create or replace function public.save_product(
  p_id uuid default null,
  p_name text default '',
  p_photo_path text default '',
  p_sale bigint default 0,
  p_cost bigint default 0,
  p_manual_unavailable boolean default false,
  p_archived boolean default false,
  p_sort integer default 0,
  p_initial_stock integer default 0,
  p_brand_id uuid default null,
  p_clear_brand boolean default false,
  p_phantom_stock integer default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_name text := trim(coalesce(p_name, ''));
  v_before jsonb;
  v_brand uuid;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if char_length(v_name) = 0 then raise exception 'نام محصول الزامی است'; end if;
  if coalesce(p_sale, 0) < 0 or coalesce(p_cost, 0) < 0 then
    raise exception 'قیمت نباید منفی باشد';
  end if;
  if coalesce(p_initial_stock, 0) < 0 then
    raise exception 'موجودی اولیه نباید منفی باشد';
  end if;
  if p_phantom_stock is not null and p_phantom_stock < 0 then
    raise exception 'موجودی کاذب نباید منفی باشد';
  end if;

  if p_brand_id is not null then
    select b.id into v_brand from public.brands b
     where b.id = p_brand_id and not b.archived;
    if not found then raise exception 'برند انتخاب‌شده پیدا نشد یا بایگانی است'; end if;
  end if;

  if p_id is null then
    insert into public.products
      (name, photo_path, sale_price, purchase_price,
       manual_unavailable, archived, sort_order, brand_id, phantom_stock)
    values
      (v_name, coalesce(p_photo_path, ''), coalesce(p_sale, 0), coalesce(p_cost, 0),
       coalesce(p_manual_unavailable, false), coalesce(p_archived, false), coalesce(p_sort, 0),
       case when coalesce(p_clear_brand, false) then null else v_brand end,
       coalesce(p_phantom_stock, 0))
    returning id into v_id;

    if coalesce(p_initial_stock, 0) > 0 then
      perform public.apply_stock_delta(v_id, null, p_initial_stock, 'in', null, null, 'موجودی اولیه');
    end if;
  else
    select to_jsonb(p) into v_before from public.products p where p.id = p_id for update;
    if not found then raise exception 'محصول پیدا نشد'; end if;

    update public.products
       set name = v_name,
           photo_path = coalesce(p_photo_path, photo_path),
           sale_price = coalesce(p_sale, sale_price),
           purchase_price = coalesce(p_cost, purchase_price),
           manual_unavailable = coalesce(p_manual_unavailable, manual_unavailable),
           archived = coalesce(p_archived, archived),
           sort_order = coalesce(p_sort, sort_order),
           brand_id = case
                        when coalesce(p_clear_brand, false) then null
                        when v_brand is not null then v_brand
                        else brand_id
                      end,
           phantom_stock = coalesce(p_phantom_stock, phantom_stock),
           updated_at = now()
     where id = p_id;
    perform public.refresh_product_availability(p_id);
    v_id := p_id;
  end if;

  perform public.audit_write('product', v_id::text,
    case when p_id is null then 'create' else 'update' end,
    v_before, (select to_jsonb(p) from public.products p where p.id = v_id));
  return v_id;
end;
$$;

revoke all on function public.save_product(uuid, text, text, bigint, bigint, boolean, boolean, integer, integer, uuid, boolean, integer) from public, anon, authenticated, service_role;
grant execute on function public.save_product(uuid, text, text, bigint, bigint, boolean, boolean, integer, integer, uuid, boolean, integer) to authenticated;

drop function if exists public.save_variant(
  uuid, uuid, text, bigint, bigint, integer, boolean, integer);

create or replace function public.save_variant(
  p_id uuid default null,
  p_product_id uuid default null,
  p_name text default '',
  p_sale bigint default null,
  p_cost bigint default null,
  p_initial_stock integer default 0,
  p_archived boolean default false,
  p_sort integer default 0,
  p_phantom_stock integer default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_name text := trim(coalesce(p_name, ''));
  v_product uuid := p_product_id;
  v_before jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if char_length(v_name) = 0 then raise exception 'نام نوع الزامی است'; end if;
  if p_sale is not null and p_sale < 0 then raise exception 'قیمت نباید منفی باشد'; end if;
  if p_cost is not null and p_cost < 0 then raise exception 'قیمت نباید منفی باشد'; end if;
  if coalesce(p_initial_stock, 0) < 0 then raise exception 'موجودی اولیه نباید منفی باشد'; end if;
  if p_phantom_stock is not null and p_phantom_stock < 0 then
    raise exception 'موجودی کاذب نباید منفی باشد';
  end if;

  if p_id is null then
    if v_product is null then raise exception 'محصول پیدا نشد'; end if;
    if not exists (select 1 from public.products where id = v_product) then
      raise exception 'محصول پیدا نشد';
    end if;
    begin
      insert into public.product_variants
        (product_id, name, sale_price, purchase_price, archived, sort_order, phantom_stock)
      values
        (v_product, v_name, p_sale, p_cost, coalesce(p_archived, false), coalesce(p_sort, 0),
         coalesce(p_phantom_stock, 0))
      returning id into v_id;
    exception when unique_violation then
      raise exception 'نوعی با این نام برای این محصول وجود دارد';
    end;

    if coalesce(p_initial_stock, 0) > 0 then
      perform public.apply_stock_delta(v_product, v_id, p_initial_stock, 'in', null, null, 'موجودی اولیه');
    end if;
    perform public.refresh_product_availability(v_product);
  else
    select to_jsonb(v) into v_before from public.product_variants v where v.id = p_id for update;
    if not found then raise exception 'نوع محصول پیدا نشد'; end if;
    v_product := v_before->>'product_id';
    begin
      update public.product_variants
         set name = v_name,
             sale_price = p_sale,
             purchase_price = p_cost,
             archived = coalesce(p_archived, archived),
             sort_order = coalesce(p_sort, sort_order),
             phantom_stock = coalesce(p_phantom_stock, phantom_stock)
       where id = p_id;
    exception when unique_violation then
      raise exception 'نوعی با این نام برای این محصول وجود دارد';
    end;
    v_id := p_id;
    perform public.refresh_product_availability(v_product::uuid);
  end if;

  perform public.audit_write('variant', v_id::text,
    case when p_id is null then 'create' else 'update' end,
    v_before, (select to_jsonb(v) from public.product_variants v where v.id = v_id));
  return v_id;
end;
$$;

revoke all on function public.save_variant(uuid, uuid, text, bigint, bigint, integer, boolean, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.save_variant(uuid, uuid, text, bigint, bigint, integer, boolean, integer, integer) to authenticated;

-- ---------------------------------------------------------------- public payload
-- Customers only ever see booleans (available / in_stock); no stock quantity
-- (real, phantom or sellable total) is exposed by any public RPC (migration 021).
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

-- ---------------------------------------------------------------- backorder preview
-- Checkout calls this to learn which lines need sourcing. It returns only a
-- boolean `backorder` flag per line, never any quantity or stock split.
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

-- ---------------------------------------------------------------- place order
-- Same 12-argument signature as 017. Storefront sellable quantity is
-- stock + phantom_stock; real stock and phantom are decremented separately.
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

-- ---------------------------------------------------------------- order summary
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

-- ---------------------------------------------------------------- cancellation
-- Restores real_part to real stock and backorder_qty to phantom_stock.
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
             greatest(0, coalesce((e->>'qty')::integer, 0) - coalesce((e->>'backorder_qty')::integer, 0)) as real_qty,
             greatest(0, coalesce((e->>'backorder_qty')::integer, 0)) as back_qty
        from jsonb_array_elements(o.items) as e
    loop
      if exists (select 1 from public.products where id = it.pid) then
        if it.real_qty > 0 then
          perform public.apply_stock_delta(it.pid, it.vid, it.real_qty, 'cancel_restore', o.id, null, 'لغو سفارش');
        end if;
        if it.back_qty > 0 then
          if it.vid is not null then
            update public.product_variants
               set phantom_stock = phantom_stock + it.back_qty
             where id = it.vid and product_id = it.pid;
            perform public.refresh_product_availability(it.pid);
          else
            update public.products
               set phantom_stock = phantom_stock + it.back_qty
             where id = it.pid;
          end if;
        end if;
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

-- ---------------------------------------------------------------- admin edits
-- Admin edit restores the old real + phantom parts; the newly entered lines
-- are ordinary manager lines (backorder_qty 0).
create or replace function public.admin_update_order(p_order_id uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  o record;
  it record;
  rec record;
  pr record;
  vr record;
  v_lines jsonb;
  v_items jsonb := '[]'::jsonb;
  v_sub bigint := 0;
  v_cogs bigint := 0;
  v_discount bigint;
  v_ship_fee bigint;
  v_total bigint; v_payout bigint; v_net bigint; v_profit bigint;
  v_snapp_part bigint; v_snapp_charge bigint; v_cash_charge bigint;
  v_snapp_deposit bigint; v_snapp_fee bigint;
  v_method text; v_ship text; v_ship_pay text;
  v_postal text;
  v_mult numeric; v_step bigint; v_post_fee bigint;
  v_qty integer; v_sale bigint; v_cost bigint;
  v_brand text;
  v_allow boolean := public.setting_bool('allow_negative_stock', false);
  v_before jsonb;
  v_after jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'سفارش پیدا نشد'; end if;

  v_before := to_jsonb(o);

  -- restore the old quantities first (one transaction: a failure rolls all back)
  if not o.stock_restored then
    for it in
      select (e->>'product_id')::uuid as pid, nullif(e->>'variant_id', '')::uuid as vid,
             greatest(0, coalesce((e->>'qty')::integer, 0) - coalesce((e->>'backorder_qty')::integer, 0)) as real_qty,
             greatest(0, coalesce((e->>'backorder_qty')::integer, 0)) as back_qty
        from jsonb_array_elements(o.items) as e
    loop
      if exists (select 1 from public.products where id = it.pid) then
        if it.real_qty > 0 then
          perform public.apply_stock_delta(it.pid, it.vid, it.real_qty, 'adjust', o.id, null, 'ویرایش سفارش');
        end if;
        if it.back_qty > 0 then
          if it.vid is not null then
            update public.product_variants set phantom_stock = phantom_stock + it.back_qty
             where id = it.vid and product_id = it.pid;
            perform public.refresh_product_availability(it.pid);
          else
            update public.products set phantom_stock = phantom_stock + it.back_qty where id = it.pid;
          end if;
        end if;
      end if;
    end loop;
  end if;

  v_lines := coalesce(p_data->'items', o.items);
  v_method := coalesce(p_data->>'method', o.method);
  v_ship := coalesce(p_data->>'shipping_method', o.shipping_method);
  v_ship_pay := coalesce(p_data->>'shipping_payment_method', o.shipping_payment_method);
  v_discount := coalesce((p_data->>'discount')::bigint, o.discount);
  v_mult := coalesce((p_data->>'snapp_multiplier')::numeric, o.snapp_multiplier);
  v_step := coalesce((p_data->>'rounding_step')::bigint, o.rounding_step);
  v_post_fee := public.setting_int('post_fee', 190000);
  if v_method not in ('cash','snapp','mixed') then raise exception 'روش پرداخت نامعتبر است'; end if;
  if v_ship not in ('post','courier') then raise exception 'روش ارسال نامعتبر است'; end if;
  if v_ship_pay not in ('cash','snapp') then raise exception 'روش پرداخت هزینه ارسال نامعتبر است'; end if;

  if jsonb_typeof(v_lines) <> 'array' or jsonb_array_length(v_lines) = 0 then
    raise exception 'حداقل یک کالا انتخاب کنید';
  end if;

  for rec in
    select (e->>'product_id')::uuid as pid,
           nullif(e->>'variant_id', '')::uuid as vid,
           sum((e->>'qty')::integer) as qty
      from jsonb_array_elements(v_lines) with ordinality as t(e, ord)
     group by 1, 2
     order by min(ord)
  loop
    v_qty := rec.qty;
    if v_qty is null or v_qty < 1 then raise exception 'تعداد کالا نامعتبر است'; end if;
    select * into pr from public.products where id = rec.pid for update;
    if not found then raise exception 'یکی از محصولات انتخاب‌شده وجود ندارد'; end if;
    if pr.archived then raise exception 'محصول «%» بایگانی شده است', pr.name; end if;

    v_brand := null;
    if pr.brand_id is not null then
      select b.name into v_brand from public.brands b where b.id = pr.brand_id;
    end if;

    if rec.vid is not null then
      select * into vr from public.product_variants
       where id = rec.vid and product_id = pr.id for update;
      if not found then raise exception 'نوع محصول پیدا نشد'; end if;
      v_sale := coalesce(vr.sale_price, pr.sale_price);
      v_cost := coalesce(vr.purchase_price, pr.purchase_price);
      if vr.stock < v_qty and not v_allow then raise exception 'موجودی «%» کافی نیست (موجودی: %)', pr.name, vr.stock; end if;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'product_id', pr.id, 'variant_id', vr.id,
        'name', pr.name, 'variant_name', vr.name,
        'brand_id', pr.brand_id, 'brand', v_brand, 'legacy_name', false,
        'qty', v_qty, 'sale', v_sale, 'cost', v_cost, 'backorder_qty', 0));
    else
      v_sale := pr.sale_price;
      v_cost := pr.purchase_price;
      if pr.stock < v_qty and not v_allow then raise exception 'موجودی «%» کافی نیست (موجودی: %)', pr.name, pr.stock; end if;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'product_id', pr.id, 'variant_id', null,
        'name', pr.name, 'variant_name', null,
        'brand_id', pr.brand_id, 'brand', v_brand, 'legacy_name', false,
        'qty', v_qty, 'sale', v_sale, 'cost', v_cost, 'backorder_qty', 0));
    end if;
    v_sub := v_sub + v_qty * v_sale;
    v_cogs := v_cogs + v_qty * v_cost;
  end loop;

  if v_discount < 0 or v_discount > v_sub then
    raise exception 'تخفیف از مبلغ کالاها بیشتر است';
  end if;
  v_ship_fee := case when v_ship = 'post' then v_post_fee else 0 end;

  select a.o_net, a.o_total, a.o_payout, a.o_profit, a.o_snapp_part,
         a.o_snapp_charge, a.o_cash_charge, a.o_snapp_deposit, a.o_snapp_fee
    into v_net, v_total, v_payout, v_profit, v_snapp_part,
         v_snapp_charge, v_cash_charge, v_snapp_deposit, v_snapp_fee
    from public.order_amounts(
      v_sub, v_cogs, v_discount, v_ship_fee, v_method,
      (p_data->>'snapp_part')::bigint, (p_data->>'cash_part')::bigint,
      v_mult, v_step, v_ship_pay) as a;

  v_postal := regexp_replace(public.normalize_digits(coalesce(p_data->>'postal_code', o.postal_code)), '[^0-9]', '', 'g');
  if char_length(v_postal) <> 10 then raise exception 'کد پستی باید دقیقاً ۱۰ رقم باشد'; end if;
  if char_length(trim(coalesce(p_data->>'customer', o.customer))) = 0 then
    raise exception 'نام مشتری اجباری است';
  end if;
  if char_length(trim(coalesce(p_data->>'address', o.address))) = 0 then
    raise exception 'آدرس اجباری است';
  end if;

  update public.orders set
    customer = trim(coalesce(p_data->>'customer', o.customer)),
    phone = trim(public.normalize_digits(coalesce(p_data->>'phone', o.phone))),
    address = trim(coalesce(p_data->>'address', o.address)),
    postal_code = v_postal,
    note = coalesce(p_data->>'note', o.note),
    items = v_items,
    method = v_method,
    shipping_method = v_ship,
    shipping_payment_method = v_ship_pay,
    shipping_fee = v_ship_fee,
    snapp_multiplier = v_mult,
    rounding_step = v_step,
    discount = v_discount,
    sub = v_sub, net = v_net, cogs = v_cogs, profit = v_profit,
    total = v_total, payout = v_payout,
    snapp_part = v_snapp_part, snapp_charge = v_snapp_charge,
    cash_charge = v_cash_charge, snapp_fee = v_snapp_fee,
    snapp_deposit = v_snapp_deposit,
    fee_in_snapp = true,
    tracking = left(trim(coalesce(p_data->>'tracking', o.tracking)), 60),
    stock_restored = false,
    last_actor = auth.uid()
  where id = o.id;

  for rec in
    select (e->>'product_id')::uuid as pid, nullif(e->>'variant_id', '')::uuid as vid,
           (e->>'qty')::integer as qty
      from jsonb_array_elements(v_items) as e
  loop
    perform public.apply_stock_delta(rec.pid, rec.vid, -rec.qty, 'adjust', o.id, null, 'ویرایش سفارش');
  end loop;

  select to_jsonb(x) into v_after from public.orders x where x.id = o.id;
  perform public.audit_write('order', o.id::text, 'update', v_before, v_after);
end;
$$;

create or replace function public.admin_delete_order(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o record; it record;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'سفارش پیدا نشد'; end if;
  if not o.stock_restored then
    for it in
      select (e->>'product_id')::uuid as pid, nullif(e->>'variant_id', '')::uuid as vid,
             greatest(0, coalesce((e->>'qty')::integer, 0) - coalesce((e->>'backorder_qty')::integer, 0)) as real_qty,
             greatest(0, coalesce((e->>'backorder_qty')::integer, 0)) as back_qty
        from jsonb_array_elements(o.items) as e
    loop
      if exists (select 1 from public.products where id = it.pid) then
        if it.real_qty > 0 then
          perform public.apply_stock_delta(it.pid, it.vid, it.real_qty, 'adjust', null, null, 'حذف سفارش');
        end if;
        if it.back_qty > 0 then
          if it.vid is not null then
            update public.product_variants set phantom_stock = phantom_stock + it.back_qty
             where id = it.vid and product_id = it.pid;
            perform public.refresh_product_availability(it.pid);
          else
            update public.products set phantom_stock = phantom_stock + it.back_qty where id = it.pid;
          end if;
        end if;
      end if;
    end loop;
  end if;
  perform public.audit_write('order', o.id::text, 'delete', to_jsonb(o), null);
  delete from public.orders where id = o.id;
end;
$$;

create or replace function public.admin_restore_order(p_audit_id bigint)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  a record; v_before jsonb; v_id uuid; it record;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select * into a from public.audit_log where id = p_audit_id and entity = 'order' and action = 'delete';
  if not found then raise exception 'رکورد حذف پیدا نشد'; end if;
  v_before := a.before;
  v_id := coalesce((v_before->>'id')::uuid, gen_random_uuid());
  if exists (select 1 from public.orders where id = v_id) then
    raise exception 'این سفارش قبلاً بازیابی شده است';
  end if;

  for it in
    select (e->>'product_id')::uuid as pid, nullif(e->>'variant_id', '')::uuid as vid,
           greatest(0, coalesce((e->>'qty')::integer, 0) - coalesce((e->>'backorder_qty')::integer, 0)) as real_qty,
           greatest(0, coalesce((e->>'backorder_qty')::integer, 0)) as back_qty
      from jsonb_array_elements(v_before->'items') as e
  loop
    if it.real_qty > 0 then
      perform public.apply_stock_delta(it.pid, it.vid, -it.real_qty, 'adjust', v_id, null, 'بازیابی سفارش');
    end if;
    if it.back_qty > 0 then
      if it.vid is not null then
        update public.product_variants
           set phantom_stock = phantom_stock - it.back_qty
         where id = it.vid and product_id = it.pid and phantom_stock >= it.back_qty;
        if not found then raise exception 'موجودی کاذب کافی نیست'; end if;
        perform public.refresh_product_availability(it.pid);
      else
        update public.products
           set phantom_stock = phantom_stock - it.back_qty
         where id = it.pid and phantom_stock >= it.back_qty;
        if not found then raise exception 'موجودی کاذب کافی نیست'; end if;
      end if;
    end if;
  end loop;

  insert into public.orders (
    id, created_at, customer, phone, address, postal_code, items, method,
    shipping_method, shipping_payment_method, shipping_fee, snapp_multiplier,
    rounding_step, discount, sub, net, cogs, profit, total, payout, snapp_part,
    snapp_charge, cash_charge, fee_in_snapp, snapp_fee, snapp_deposit, status,
    status_history, tracking, note, pinned, pin_note, pinned_at, stock_restored,
    last_actor
  ) values (
    v_id,
    coalesce((v_before->>'created_at')::timestamptz, now()),
    v_before->>'customer', v_before->>'phone', v_before->>'address', v_before->>'postal_code',
    v_before->'items', v_before->>'method', v_before->>'shipping_method',
    v_before->>'shipping_payment_method', (v_before->>'shipping_fee')::bigint,
    (v_before->>'snapp_multiplier')::numeric, (v_before->>'rounding_step')::bigint,
    (v_before->>'discount')::bigint, (v_before->>'sub')::bigint, (v_before->>'net')::bigint,
    (v_before->>'cogs')::bigint, (v_before->>'profit')::bigint, (v_before->>'total')::bigint,
    (v_before->>'payout')::bigint, (v_before->>'snapp_part')::bigint,
    (v_before->>'snapp_charge')::bigint, (v_before->>'cash_charge')::bigint,
    coalesce((v_before->>'fee_in_snapp')::boolean, true), (v_before->>'snapp_fee')::bigint,
    (v_before->>'snapp_deposit')::bigint, v_before->>'status', v_before->'status_history',
    coalesce(v_before->>'tracking', ''), coalesce(v_before->>'note', ''),
    coalesce((v_before->>'pinned')::boolean, false), coalesce(v_before->>'pin_note', ''),
    (v_before->>'pinned_at')::timestamptz, false, auth.uid()
  );
  perform public.audit_write('order', v_id::text, 'restore', null, v_before);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- grants
revoke all on function public.storefront_check_backorder(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.storefront_check_backorder(jsonb) to anon, authenticated, service_role;

revoke all on function public.storefront_place_order(jsonb, text, text, text, text, text, text, text, text, boolean, text, text) from public, anon, authenticated, service_role;
grant execute on function public.storefront_place_order(jsonb, text, text, text, text, text, text, text, text, boolean, text, text) to anon, authenticated, service_role;

revoke all on function public.storefront_product(text) from public, anon, authenticated, service_role;
grant execute on function public.storefront_product(text) to anon, authenticated, service_role;

revoke all on function public.storefront_order_summary(text, text) from public, anon, authenticated, service_role;
grant execute on function public.storefront_order_summary(text, text) to anon, authenticated, service_role;

revoke all on function public.cancel_order_internal(uuid) from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';

-- ===================================================== 22. storefront home sections (phase 4)
-- Mirrors migrations/019_storefront_home_sections.sql (fresh installs).

create or replace function public.storefront_home()
returns jsonb language sql stable security definer set search_path = public as $$
  with card as (
    select v.*,
           jsonb_build_object(
             'id', v.id, 'slug', v.slug, 'name', v.name, 'brand', v.brand,
             'price', v.price, 'compare_at', v.compare_at_price,
             'available', v.available, 'image', v.image,
             'short_description', v.short_description, 'categories', v.categories) as item
      from public.storefront_visible_products v
  )
  select jsonb_build_object(
    'categories', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', c.id, 'name', c.name, 'slug', c.slug,
                        'image', coalesce(nullif(c.image_path, ''), fb.image, ''),
                        'image_kind', case
                          when nullif(c.image_path, '') is not null then 'media'
                          when fb.image is not null then 'product'
                          else ''
                        end,
                        'icon', c.icon)
                        order by c.sort_order, c.name), '[]'::jsonb)
                     from public.categories c
                     left join lateral (
                       select v.image
                         from public.storefront_visible_products v
                         join public.product_categories pc on pc.product_id = v.id
                        where pc.category_id = c.id and coalesce(v.image, '') <> ''
                        order by v.sort_order, v.created_at desc
                        limit 1
                     ) fb on true
                     where c.active),
    'brands', public.storefront_brands(),
    'products', public.storefront_catalog(16, 0),
    'discounted', (
      select coalesce(jsonb_agg(d.item order by d.sort_order, d.created_at desc), '[]'::jsonb)
        from (
          select item, sort_order, created_at
            from card
           where compare_at_price is not null and compare_at_price > price
           order by sort_order, created_at desc
           limit 12
        ) d
    ),
    'newest', (
      select coalesce(jsonb_agg(n.item order by n.created_at desc, n.sort_order, n.id), '[]'::jsonb)
        from (
          select item, created_at, sort_order, id
            from card
           order by created_at desc, sort_order, id
           limit 12
        ) n
    ),
    'hero_interval', public.setting_int('storefront_hero_interval', 5),
    'hero_slides', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', s.id,
                        'desktop', s.desktop_path,
                        'mobile', s.mobile_path,
                        'cta_label', s.cta_label,
                        'cta_href', s.cta_href)
                        order by s.sort_order, s.created_at), '[]'::jsonb)
                     from public.storefront_hero_slides s
                     where s.enabled
                       and (s.desktop_path <> '' or s.mobile_path <> ''))
  );
$$;

revoke all on function public.storefront_home() from public, anon, authenticated, service_role;
grant execute on function public.storefront_home() to anon, authenticated, service_role;

notify pgrst, 'reload schema';
