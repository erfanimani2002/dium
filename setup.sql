-- ==========================================================================
--  dium manager — setup.sql
--  The whole backend for a FRESH Supabase project. No legacy migrations are
--  ported (AGENTS.md §3.9); run this once in the SQL Editor.
--
--  Contract: every money formula here must stay byte-for-byte identical to
--  calc.js (AGENTS.md §4). There is exactly ONE SQL implementation of the
--  order math — public.order_amounts — and both create_order and
--  admin_update_order call it.
--
--  Roles: a single-owner app. profiles.role has one value ('admin'), any
--  number of logins. The two-party (mehdi/helia) model is gone.
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 0. helpers
-- --------------------------------------------------------------------------

-- Persian/Arabic digit folding via translate(), so the file runs on any
-- Postgres >= 12 (Supabase and PGlite alike) without newer syntax.
create or replace function public.normalize_digits(t text)
returns text
language sql
immutable
set search_path = public
as $$
  select translate(coalesce(t, ''),
    '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩',
    '01234567890123456789');
$$;

-- round_to_step: half up for positives. The float-safe 1e-9 nudge used by
-- calc.js roundToStep is unnecessary here because the operands are numeric.
create or replace function public.round_to_step(x numeric, step bigint)
returns bigint
language sql
immutable
set search_path = public
as $$
  select (round(coalesce(x, 0) / greatest(coalesce(step, 1), 1)) * greatest(coalesce(step, 1), 1))::bigint;
$$;

-- --------------------------------------------------------------------------
-- 1. profiles — one role, unlimited logins
-- --------------------------------------------------------------------------

create table if not exists public.profiles (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  role         text not null default 'admin' check (role in ('admin')),
  created_at   timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy profiles_select on public.profiles
  for select using (auth.uid() = user_id);

-- every authenticated user is a member of the single-owner team
create or replace function public.is_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles where user_id = auth.uid());
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select role = 'admin' from public.profiles where user_id = auth.uid()), false);
$$;

-- kept as a name-compatible alias for older call sites
create or replace function public.my_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select role from public.profiles where user_id = auth.uid()), 'admin');
$$;

-- --------------------------------------------------------------------------
-- 2. settings — key/value rows created by the seed below
-- --------------------------------------------------------------------------

create table if not exists public.settings (
  key   text primary key,
  value text not null
);

alter table public.settings enable row level security;

create policy settings_select on public.settings
  for select using (true);

create policy settings_update on public.settings
  for update using (public.is_admin())
  with check (public.is_admin());

insert into public.settings (key, value) values
  ('post_fee', '190000'),
  ('snapp_multiplier', '1.15'),
  ('rounding_step', '5000'),
  ('allow_negative_stock', '0'),
  ('low_stock_threshold', '5'),
  ('telegram_paused', '0')
on conflict (key) do nothing;

-- --------------------------------------------------------------------------
-- 3. catalog: products, variation axes, variations, stock, price history
-- --------------------------------------------------------------------------

create table if not exists public.products (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null check (char_length(btrim(name)) between 1 and 200),
  sku                text,
  sale_price         bigint not null default 0 check (sale_price >= 0),
  purchase_price     bigint not null default 0 check (purchase_price >= 0),
  has_variations     boolean not null default false,
  stock              integer not null default 0,      -- simple products: real stock.
                                                       -- variation products: Σ of
                                                       -- variations (maintained by trigger)
  low_stock_threshold integer not null default 0,
  available          boolean not null default true,
  archived           boolean not null default false,
  image_url          text,
  note               text default '',
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists products_name_idx on public.products (name);
create index if not exists products_sku_idx  on public.products (sku) where sku is not null;
create index if not exists products_live_idx on public.products (archived) where archived = false;

alter table public.products enable row level security;

-- named axes per product («رنگ», «سایز», …)
create table if not exists public.product_axes (
  id         uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 60),
  position   integer not null default 0,
  created_at timestamptz not null default now(),
  unique (product_id, name)
);

alter table public.product_axes enable row level security;

-- values of one axis («قرمز», «M», …)
create table if not exists public.product_axis_values (
  id         uuid primary key default gen_random_uuid(),
  axis_id    uuid not null references public.product_axes (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 60),
  position   integer not null default 0,
  created_at timestamptz not null default now(),
  unique (axis_id, name)
);

alter table public.product_axis_values enable row level security;

-- a variation = one value per axis of its product
create table if not exists public.product_variations (
  id              uuid primary key default gen_random_uuid(),
  product_id      uuid not null references public.products (id) on delete cascade,
  sku             text,
  -- null inherits the product's price (AGENTS.md §3.3); 0 is a real price
  sale_price      bigint check (sale_price is null or sale_price >= 0),
  purchase_price  bigint check (purchase_price is null or purchase_price >= 0),
  stock           integer not null default 0,
  available       boolean not null default true,
  position        integer not null default 0,
  combo_key       text not null,          -- sorted value ids, dedupes combinations
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (product_id, combo_key)
);

create index if not exists product_variations_product_idx on public.product_variations (product_id);
create index if not exists product_variations_sku_idx     on public.product_variations (sku) where sku is not null;

alter table public.product_variations enable row level security;

-- exactly one value per axis, chosen from that product's axes
create table if not exists public.product_variation_values (
  variation_id uuid not null references public.product_variations (id) on delete cascade,
  value_id     uuid not null references public.product_axis_values (id) on delete cascade,
  axis_id      uuid not null references public.product_axes (id) on delete cascade,
  primary key (variation_id, value_id)
);

alter table public.product_variation_values enable row level security;

-- every stock change, before → after, including order-driven ones
create table if not exists public.stock_movements (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  product_id   uuid not null references public.products (id) on delete cascade,
  variation_id uuid references public.product_variations (id) on delete cascade,
  kind         text not null check (kind in ('in', 'out', 'adjust', 'order')),
  delta        integer not null,
  qty_before   integer not null,
  qty_after    integer not null,
  reason       text default '',
  order_id     uuid,
  created_by   uuid
);

create index if not exists stock_movements_product_idx on public.stock_movements (product_id, created_at desc);
create index if not exists stock_movements_order_idx   on public.stock_movements (order_id) where order_id is not null;
create index if not exists stock_movements_created_idx on public.stock_movements (created_at desc);

alter table public.stock_movements enable row level security;

-- every price change, old → new
create table if not exists public.price_history (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  product_id   uuid not null references public.products (id) on delete cascade,
  variation_id uuid references public.product_variations (id) on delete cascade,
  field        text not null check (field in ('sale', 'purchase')),
  old_value    bigint not null default 0,
  new_value    bigint not null default 0,
  created_by   uuid
);

create index if not exists price_history_product_idx on public.price_history (product_id, created_at desc);
create index if not exists price_history_field_idx   on public.price_history (field, created_at desc);

alter table public.price_history enable row level security;

-- --------------------------------------------------------------------------
-- 4. orders — one flat table, no partner columns
-- --------------------------------------------------------------------------

create table if not exists public.orders (
  id                      uuid primary key default gen_random_uuid(),
  created_at              timestamptz not null default now(),
  customer                text not null,
  phone                   text not null,
  address                 text not null,
  postal_code             text not null,
  items                   jsonb not null,
  method                  text not null check (method in ('cash', 'snapp', 'mixed')),
  shipping_method         text not null check (shipping_method in ('post', 'courier')),
  shipping_payment_method text not null default 'cash'
                                check (shipping_payment_method in ('cash', 'snapp')),
  shipping_fee            bigint not null default 0 check (shipping_fee >= 0),
  snapp_multiplier        numeric not null default 1.15,
  rounding_step           bigint not null default 5000,

  -- money (all recomputed by the server; see order_amounts)
  sub                     bigint not null default 0,
  discount                bigint not null default 0 check (discount >= 0),
  net                     bigint not null default 0,
  cost_total              bigint not null default 0,
  profit                  bigint not null default 0,
  total                   bigint not null default 0,
  payout                  bigint not null default 0,

  -- Snapp / mixed channels
  snapp_part              bigint not null default 0,
  cash_part               bigint,
  snapp_charge            bigint not null default 0,
  cash_charge             bigint not null default 0,
  snapp_deposit           bigint not null default 0,
  snapp_fee               bigint not null default 0,
  fee_in_snapp            boolean not null default false,

  -- lifecycle
  status                  text not null default 'new'
                                check (status in ('new', 'awaiting_snapp', 'paid',
                                                 'settled', 'shipped', 'delivered',
                                                 'cancelled')),
  status_history          jsonb not null default '[]'::jsonb,
  tracking                text,
  note                    text not null default '',
  pinned                  boolean not null default false,
  pin_note                text,
  pinned_at               timestamptz,
  last_actor              uuid,
  created_by              uuid references auth.users (id) on delete set null,
  updated_at              timestamptz not null default now()
);

create index if not exists orders_created_at_idx on public.orders (created_at desc);
create index if not exists orders_status_idx     on public.orders (status);
create index if not exists orders_tracking_idx   on public.orders (tracking);
create index if not exists orders_pinned_idx     on public.orders (pinned) where pinned = true;
create index if not exists orders_phone_idx      on public.orders (public.normalize_digits(phone));
create index if not exists orders_customer_idx   on public.orders (public.normalize_digits(customer));
create index if not exists orders_items_idx      on public.orders using gin (items jsonb_path_ops);

alter table public.orders enable row level security;

-- --------------------------------------------------------------------------
-- 5. the ONE server-side implementation of the money + profit contract
--     AGENTS.md §4 — must stay identical to calc.js
-- --------------------------------------------------------------------------

create or replace function public.order_amounts(
  p_sub bigint, p_cost_total bigint,
  p_discount bigint, p_ship_fee bigint,
  p_method text, p_snapp_part bigint,
  p_cash_part bigint default null,
  p_mult numeric default null, p_step bigint default null,
  p_shipping_payment_method text default 'cash',
  out o_net bigint, out o_cost_total bigint, out o_profit bigint,
  out o_total bigint, out o_payout bigint,
  out o_snapp_part bigint, out o_cash_part bigint,
  out o_snapp_charge bigint, out o_cash_charge bigint,
  out o_snapp_deposit bigint, out o_snapp_fee bigint,
  out o_snapp_fee_clamped boolean
)
language plpgsql
immutable
set search_path = public
as $$
declare
  v_net     bigint;
  v_total   bigint;
  v_payout  bigint;
  v_rounded bigint;
  v_fee     bigint;
  v_clamped boolean := false;
  v_remaining bigint;
  v_expected bigint;
  v_ship_pay text;
  v_ship_snap bigint;
  v_cost    bigint := coalesce(p_cost_total, 0);
begin
  if p_sub is null or p_ship_fee is null then
    raise exception 'خطای محاسباتی: ورودی نامعتبر است';
  end if;
  if p_method not in ('cash', 'snapp', 'mixed') then
    raise exception 'روش پرداخت نامعتبر است';
  end if;
  -- old callers / old rows: shipping follows the goods method, mixed -> cash
  v_ship_pay := coalesce(nullif(trim(p_shipping_payment_method), ''),
                         case when p_method = 'mixed' then 'cash' else p_method end);
  if v_ship_pay not in ('cash', 'snapp') then
    raise exception 'روش پرداخت هزینه ارسال نامعتبر است';
  end if;
  if p_discount is null or p_discount < 0 then
    raise exception 'تخفیف نمی‌تواند منفی باشد';
  end if;
  if p_discount > p_sub then
    raise exception 'تخفیف از مبلغ کالاها بیشتر است';
  end if;

  v_net := p_sub - p_discount;
  o_net := v_net;
  v_payout := v_net + p_ship_fee;
  o_payout := v_payout;
  -- the shipping fee is never multiplied; it is routed as-is
  v_ship_snap := case when v_ship_pay = 'snapp' then p_ship_fee else 0 end;

  o_cost_total := v_cost;
  o_profit     := v_net - v_cost;

  o_snapp_part := 0;
  o_cash_part  := 0;
  o_snapp_charge := 0;
  o_cash_charge  := 0;
  o_snapp_deposit := 0;
  o_snapp_fee := 0;
  o_snapp_fee_clamped := false;

  if p_method = 'mixed' then
    -- v5: the fee is collected INSIDE the Snapp amount; the cash part covers
    -- goods only. The seller enters the cash part C.
    if p_cash_part is null then
      raise exception 'مبلغ نقدی برای پرداخت ترکیبی الزامی است';
    end if;
    if p_cash_part < 0 then
      raise exception 'مبلغ نقدی باید عدد صحیح و ۰ یا بیشتر باشد';
    end if;
    if p_snapp_part is null or p_snapp_part < 1 then
      raise exception 'مبلغ اسنپ‌پی باید عدد صحیح و حداقل ۱ باشد';
    end if;
    if p_mult is null or p_mult <= 0 or p_mult > 10 then
      raise exception 'ضریب اسنپ‌پی نامعتبر است';
    end if;
    v_remaining := v_net - p_cash_part;
    if v_remaining <= 0 then
      raise exception 'مبلغ نقدی نباید از مبلغ کالاها پس از تخفیف بیشتر یا برابر باشد؛ برای پرداخت کامل از روش نقدی استفاده کنید';
    end if;
    -- suggestion grain is 1000 toman, independent of rounding_step
    v_expected := public.round_to_step(v_remaining::numeric * p_mult, 1000);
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
    o_cash_part  := p_cash_part;
    o_snapp_fee := v_fee;
    o_snapp_charge := p_snapp_part + v_ship_snap;
    o_cash_charge  := p_cash_part + (p_ship_fee - v_ship_snap);
    o_snapp_deposit := v_remaining + v_ship_snap;
    v_total := o_snapp_charge + o_cash_charge;
  elsif p_method = 'snapp' then
    if p_snapp_part is not null and p_snapp_part <> 0 then
      raise exception 'مبلغ اسنپ‌پی فقط برای پرداخت ترکیبی است';
    end if;
    if p_mult is null or p_mult <= 0 then
      raise exception 'ضریب اسنپ‌پی نامعتبر است';
    end if;
    if p_step is null or p_step <= 0 then
      raise exception 'تنظیمات نامعتبر است';
    end if;
    v_rounded := public.round_to_step(v_net::numeric * p_mult, p_step);
    v_total := v_rounded + p_ship_fee;
    o_snapp_charge := v_rounded + v_ship_snap;
    o_cash_charge  := p_ship_fee - v_ship_snap;
    o_snapp_deposit := v_net + v_ship_snap;
    o_snapp_fee := 0;
  else
    if p_snapp_part is not null and p_snapp_part <> 0 then
      raise exception 'مبلغ اسنپ‌پی فقط برای پرداخت ترکیبی است';
    end if;
    v_total := v_net + p_ship_fee;
    o_snapp_charge := v_ship_snap;
    o_cash_charge  := v_net + (p_ship_fee - v_ship_snap);
    o_snapp_deposit := v_ship_snap;
    o_snapp_fee := 0;
  end if;
  o_total := v_total;

  -- the four invariants (AGENTS.md §4), asserted for every order
  if (o_snapp_charge + o_cash_charge) <> v_total
     or (o_snapp_deposit + o_cash_charge) <> v_payout
     or (v_total - p_ship_fee) + p_ship_fee <> v_total
     or (o_profit + v_cost) <> v_net
     or (p_method = 'mixed' and v_total <> v_payout + o_snapp_fee) then
    raise exception 'خطای محاسباتی داخلی: مبالغ با هم نمی‌خوانند';
  end if;
end;
$$;

-- --------------------------------------------------------------------------
-- 6. create_order — validates, locks stock, snapshots, decrements
-- --------------------------------------------------------------------------

create or replace function public.create_order(
  p_items            jsonb,             -- [{product_id, variation_id?, qty}]
  p_customer         text,
  p_phone            text,
  p_address          text,
  p_postal_code      text,
  p_shipping_method  text,
  p_method           text,
  p_discount         bigint   default 0,
  p_snapp_multiplier numeric  default null,
  p_note             text     default null,
  p_status           text     default null,
  p_snapp_part       bigint   default null,
  p_cash_part        bigint   default null,
  p_shipping_payment_method text default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid          uuid := auth.uid();
  v_postal       text;
  v_items        jsonb;
  v_sub          bigint := 0;
  v_cost         bigint := 0;
  v_discount     bigint := coalesce(p_discount, 0);
  v_ship_fee     bigint;
  v_net          bigint;
  v_profit       bigint;
  v_total        bigint;
  v_payout       bigint;
  v_snapp_part   bigint;
  v_cash_part    bigint;
  v_snapp_charge bigint;
  v_cash_charge  bigint;
  v_snapp_deposit bigint;
  v_snapp_fee    bigint;
  v_ship_pay     text;
  v_post_fee     bigint;
  v_mult         numeric;
  v_step         bigint;
  v_allow_neg    boolean := false;
  v_raw          text;
  v_status       text;
  v_order_id     uuid;
  v_out_items    jsonb := '[]'::jsonb;
  v_expected     integer := 0;
  v_seen         integer := 0;
  v_hist         jsonb;
  rec            record;
  v_qty          integer;
  v_sale         bigint;
  v_cost_line    bigint;
  v_stock_before integer;
  v_stock_after  integer;
  v_variant      text;
begin
  if v_uid is null then raise exception 'ابتدا وارد شوید'; end if;
  if not public.is_member() then
    raise exception 'پروفایل شما یافت نشد';
  end if;

  -- ---------- validate enums -------------------------------------------
  if p_shipping_method not in ('post', 'courier') then
    raise exception 'روش ارسال نامعتبر است';
  end if;
  if p_method not in ('cash', 'snapp', 'mixed') then
    raise exception 'روش پرداخت نامعتبر است';
  end if;
  -- old clients send null: shipping follows the goods method (mixed -> cash)
  v_ship_pay := coalesce(nullif(trim(p_shipping_payment_method), ''),
                         case when p_method = 'mixed' then 'cash' else p_method end);
  if v_ship_pay not in ('cash', 'snapp') then
    raise exception 'روش پرداخت هزینه ارسال نامعتبر است';
  end if;
  if v_discount < 0 then
    raise exception 'تخفیف نمی‌تواند منفی باشد';
  end if;

  -- ---------- validate customer data ------------------------------------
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

  -- ---------- settings snapshot (defensive) -----------------------------
  v_raw := null;
  select value into v_raw from public.settings where key = 'post_fee';
  if v_raw is null then
    v_post_fee := 190000;
  elsif v_raw !~ '^[0-9]{1,15}$' then
    raise exception 'تنظیمات نامعتبر است';
  else
    v_post_fee := v_raw::bigint;
  end if;

  v_raw := null;
  select value into v_raw from public.settings where key = 'snapp_multiplier';
  if v_raw is null then
    v_mult := 1.15;
  elsif v_raw !~ '^[0-9]+(\.[0-9]+)?$' then
    raise exception 'تنظیمات نامعتبر است';
  else
    v_mult := v_raw::numeric;
    if v_mult <= 0 then raise exception 'تنظیمات نامعتبر است'; end if;
  end if;

  v_raw := null;
  select value into v_raw from public.settings where key = 'rounding_step';
  if v_raw is null then
    v_step := 5000;
  elsif v_raw !~ '^[0-9]{1,15}$' then
    raise exception 'تنظیمات نامعتبر است';
  else
    v_step := v_raw::bigint;
    if v_step <= 0 then raise exception 'تنظیمات نامعتبر است'; end if;
  end if;

  select coalesce(value, '0') = '1' into v_allow_neg
    from public.settings where key = 'allow_negative_stock';

  -- a multiplier passed by the client only applies to Snapp-paid orders
  if p_method in ('snapp', 'mixed') and p_snapp_multiplier is not null then
    if p_snapp_multiplier <= 0 or p_snapp_multiplier > 10 then
      raise exception 'ضریب اسنپ‌پی نامعتبر است';
    end if;
    v_mult := p_snapp_multiplier;
  end if;

  -- any Snapp-paid part (goods or shipping) waits for Snapp settlement
  if p_method = 'snapp' or p_method = 'mixed' or v_ship_pay = 'snapp' then
    v_status := 'awaiting_snapp';
  else
    v_status := coalesce(p_status, 'new');
    if v_status not in ('new', 'paid') then
      raise exception 'وضعیت اولیه برای سفارش نقدی باید new یا paid باشد';
    end if;
  end if;

  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'حداقل یک کالا انتخاب کنید';
  end if;

  -- ---------- validate item payload -------------------------------------
  if exists (
    select 1 from jsonb_array_elements(p_items) as e
     where coalesce(e->>'product_id', '')
             !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or coalesce(public.normalize_digits(e->>'qty'), '') !~ '^[1-9][0-9]{0,5}$'
        or (e->>'variation_id') is not null
           and coalesce(e->>'variation_id', '')
               !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    raise exception 'اطلاعات کالاهای سفارش نامعتبر است';
  end if;

  -- merge duplicate lines of the same product+variation (stable lock order)
  select coalesce(jsonb_agg(jsonb_build_object('product_id', pid, 'variation_id', vid, 'qty', qty)
                            order by pid, vid), '[]'::jsonb)
    into v_items
  from (
    select e->>'product_id' as pid,
           nullif(e->>'variation_id', '') as vid,
           sum(public.normalize_digits(e->>'qty')::integer) as qty
      from jsonb_array_elements(p_items) as e
     group by 1, 2
  ) t;

  v_expected := jsonb_array_length(v_items);
  v_seen     := 0;

  -- ---------- lock rows (products first, then variations — never FOR UPDATE
  --            on the nullable side of the outer join) -------------------
  for rec in
    select p.id
      from public.products p
      join jsonb_array_elements(v_items) as e
        on p.id = (e->>'product_id')::uuid
     order by p.id
     for update of p
  loop
    null;   -- lock acquired
  end loop;

  for rec in
    select v.id
      from public.product_variations v
      join jsonb_array_elements(v_items) as e
        on v.id = nullif(e->>'variation_id', '')::uuid
     order by v.id
     for update of v
  loop
    null;   -- lock acquired
  end loop;

  -- ---------- resolve prices, availability and stock for every line ------
  for rec in
    select p.id, p.name, p.sale_price, p.purchase_price, p.has_variations,
           p.archived, p.available as p_available, p.stock as p_stock,
           v.id as var_id, v.sku as var_sku,
           v.sale_price as var_sale, v.purchase_price as var_cost,
           v.stock as var_stock, v.available as var_available,
           (e->>'qty')::integer as qty,
           coalesce(e->>'variation_id', '') as vid
      from jsonb_array_elements(v_items) as e
      join public.products p on p.id = (e->>'product_id')::uuid
      left join public.product_variations v
             on v.id = nullif(e->>'variation_id', '')::uuid
            and v.product_id = p.id
     order by p.id, v.id nulls first
  loop
    v_seen := v_seen + 1;
    v_qty  := rec.qty;
    if v_qty is null or v_qty < 1 then
      raise exception 'تعداد کالا نامعتبر است';
    end if;
    if rec.archived then
      raise exception 'محصول «%» بایگانی شده است', rec.name;
    end if;
    if not rec.p_available then
      raise exception 'محصول «%» ناموجود است', rec.name;
    end if;

    if rec.has_variations then
      if nullif(rec.vid, '') is null or rec.var_id is null then
        raise exception 'محصول «%» تنوع دارد؛ یک تنوع مشخص انتخاب کنید', rec.name;
      end if;
      if not rec.var_available then
        raise exception 'تنوع «%» ناموجود است', rec.name;
      end if;
      v_sale      := coalesce(rec.var_sale, rec.sale_price);
      v_cost_line := coalesce(rec.var_cost, rec.purchase_price);
      v_stock_before := rec.var_stock;
      v_stock_after  := rec.var_stock - v_qty;
      if v_stock_after < 0 and not v_allow_neg then
        raise exception 'موجودی «%» کافی نیست (% باقی مانده، % سفارش داده شده)',
          rec.name, greatest(rec.var_stock, 0), v_qty;
      end if;
    else
      if nullif(rec.vid, '') is not null and rec.var_id is null then
        raise exception 'تنوع انتخاب‌شده برای این محصول وجود ندارد';
      end if;
      if rec.var_id is not null then
        raise exception 'محصول «%» تنوع ندارد', rec.name;
      end if;
      v_sale      := rec.sale_price;
      v_cost_line := rec.purchase_price;
      v_stock_before := rec.p_stock;
      v_stock_after  := rec.p_stock - v_qty;
      if v_stock_after < 0 and not v_allow_neg then
        raise exception 'موجودی «%» کافی نیست (% باقی مانده، % سفارش داده شده)',
          rec.name, greatest(rec.p_stock, 0), v_qty;
      end if;
    end if;

    v_sub  := v_sub + v_qty * v_sale;
    v_cost := v_cost + v_qty * v_cost_line;

    select string_agg(av.name, ' / ' order by ax.position, av.position)
      into v_variant
      from public.product_variation_values pvv
      join public.product_axis_values av on av.id = pvv.value_id
      join public.product_axes ax        on ax.id = pvv.axis_id
     where pvv.variation_id = rec.var_id;

    -- line snapshot stored on the order (money is snapshotted, never re-read)
    v_out_items := v_out_items || jsonb_build_array(jsonb_build_object(
      'product_id', rec.id,
      'variation_id', rec.var_id,
      'name', rec.name,
      'variant', coalesce(v_variant, ''),
      'sku', coalesce(rec.var_sku, ''),
      'qty', v_qty,
      'sale', v_sale,
      'cost', v_cost_line));
  end loop;

  if v_seen <> v_expected then
    raise exception 'یکی از محصولات انتخاب‌شده وجود ندارد';
  end if;

  if v_discount > v_sub then
    raise exception 'تخفیف از مبلغ کالاها بیشتر است';
  end if;

  v_ship_fee := case when p_shipping_method = 'post' then v_post_fee else 0 end;

  -- ---------- amounts: the single server-side implementation ------------
  select a.o_net, a.o_total, a.o_payout, a.o_snapp_part, a.o_cash_part,
         a.o_snapp_charge, a.o_cash_charge, a.o_snapp_deposit, a.o_snapp_fee
    into v_net, v_total, v_payout, v_snapp_part, v_cash_part,
         v_snapp_charge, v_cash_charge, v_snapp_deposit, v_snapp_fee
    from public.order_amounts(
           v_sub, v_cost, v_discount, v_ship_fee, p_method,
           case when p_method = 'mixed' then p_snapp_part else null end,
           case when p_method = 'mixed' then p_cash_part else null end,
           v_mult, v_step, v_ship_pay) as a;

  v_profit := v_net - v_cost;

  v_hist := jsonb_build_array(jsonb_build_object(
    'status', v_status, 'at', now(), 'by', v_uid));

  -- ---------- insert the order (atomic: one statement, one transaction) --
  insert into public.orders (
    customer, phone, address, postal_code, items, method, shipping_method,
    shipping_payment_method, shipping_fee, snapp_multiplier, rounding_step,
    sub, discount, net, cost_total, profit, total, payout,
    status, status_history, note, last_actor, created_by,
    snapp_part, cash_part, snapp_charge, cash_charge, snapp_fee, snapp_deposit,
    fee_in_snapp
  ) values (
    trim(p_customer), trim(public.normalize_digits(p_phone)), trim(p_address), v_postal,
    v_out_items, p_method, p_shipping_method, v_ship_pay, v_ship_fee, v_mult, v_step,
    v_sub, v_discount, v_net, v_cost, v_profit, v_total, v_payout,
    v_status, v_hist, coalesce(p_note, ''), v_uid, v_uid,
    coalesce(v_snapp_part, 0), v_cash_part, v_snapp_charge, v_cash_charge,
    v_snapp_fee, v_snapp_deposit,
    p_method = 'mixed'
  ) returning id into v_order_id;

  -- ---------- decrement stock + record the movement ---------------------
  declare
    m record;
  begin
    for m in
      select (it->>'product_id')::uuid as pid,
             nullif(it->>'variation_id', '')::uuid as vid,
             (it->>'qty')::integer as qty,
             (it->>'name')::text as name
        from jsonb_array_elements(v_out_items) as it
    loop
      if m.vid is not null then
        update public.product_variations
           set stock = stock - m.qty, updated_at = now()
         where id = m.vid;
      else
        update public.products
           set stock = stock - m.qty, updated_at = now()
         where id = m.pid;
      end if;
      insert into public.stock_movements
        (product_id, variation_id, kind, delta, qty_before, qty_after, reason, order_id, created_by)
      values (
        m.pid, m.vid, 'order', -m.qty,
        case when m.vid is not null
             then (select stock + m.qty from public.product_variations where id = m.vid)
             else (select stock + m.qty from public.products where id = m.pid) end,
        case when m.vid is not null
             then (select stock from public.product_variations where id = m.vid)
             else (select stock from public.products where id = m.pid) end,
        'سفارش جدید', v_order_id, v_uid);
    end loop;
  end;

  return v_order_id;
end;
$$;

-- --------------------------------------------------------------------------
-- 7. status flow, cancel (restores stock), tracking, pinning
-- --------------------------------------------------------------------------

create or replace function public.order_history_entry(p_status text, p_note text)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select jsonb_build_object(
    'status', p_status,
    'at', now(),
    'by', auth.uid(),
    'note', coalesce(nullif(btrim(coalesce(p_note, '')), ''), null));
$$;

create or replace function public.set_order_status(
  p_order_id uuid,
  p_status text,
  p_tracking text default null,
  p_note text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cur text;
  v_hist jsonb;
  v_order record;
begin
  if v_uid is null then raise exception 'ابتدا وارد شوید'; end if;
  if not public.is_member() then raise exception 'پروفایل شما یافت نشد'; end if;
  if p_status not in ('new', 'awaiting_snapp', 'paid', 'settled',
                      'shipped', 'delivered', 'cancelled') then
    raise exception 'وضعیت نامعتبر است';
  end if;

  select id, status, tracking, shipping_method, shipping_payment_method, method
    into v_order
    from public.orders where id = p_order_id;
  if not found then raise exception 'سفارش پیدا نشد'; end if;

  v_cur := v_order.status;
  if v_cur = 'cancelled' then
    raise exception 'سفارش لغوشده را نمی‌توان تغییر داد';
  end if;
  if p_status = 'cancelled' then
    raise exception 'برای لغو از cancel_order استفاده کنید';
  end if;
  if not exists (
    select 1 from jsonb_to_recordset(
      jsonb_build_object(
        'new',           '["paid","cancelled"]'::jsonb,
        'awaiting_snapp','["paid","cancelled"]'::jsonb,
        'paid',          '["settled","cancelled"]'::jsonb,
        'settled',       '["shipped","cancelled"]'::jsonb,
        'shipped',       '["delivered"]'::jsonb,
        'delivered',     '[]'::jsonb,
        'cancelled',     '[]'::jsonb)) as x(status text, allowed jsonb)
   where x.status = v_cur
     and p_status in (select jsonb_array_elements_text(x.allowed))
  ) then
    raise exception 'از وضعیت % به % مجاز نیست', v_cur, p_status;
  end if;

  v_hist := coalesce(
    (select status_history from public.orders where id = p_order_id),
    '[]'::jsonb)
    || jsonb_build_array(public.order_history_entry(p_status, p_note));

  update public.orders
     set status = p_status,
         status_history = v_hist,
         tracking = coalesce(nullif(trim(p_tracking), ''), tracking),
         note = case when p_note is null or btrim(p_note) = ''
                     then note else btrim(p_note) end,
         last_actor = v_uid,
         updated_at = now()
   where id = p_order_id;
end;
$$;

create or replace function public.cancel_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_order record;
  v_hist jsonb;
  m record;
  v_before integer;
  v_after integer;
begin
  if v_uid is null then raise exception 'ابتدا وارد شوید'; end if;
  if not public.is_member() then raise exception 'پروفایل شما یافت نشد'; end if;

  select id, status, items into v_order from public.orders where id = p_order_id;
  if not found then raise exception 'سفارش پیدا نشد'; end if;
  if v_order.status = 'cancelled' then raise exception 'سفارش قبلاً لغو شده است'; end if;
  if v_order.status = 'delivered' then raise exception 'سفارش تحویل‌شده را نمی‌توان لغو کرد'; end if;

  -- restore stock first, then flip the status — one transaction
  for m in
    select (it->>'product_id')::uuid as pid,
           nullif(it->>'variation_id', '')::uuid as vid,
           (it->>'qty')::integer as qty,
           (it->>'name')::text as name
      from jsonb_array_elements(v_order.items) as it
  loop
    if m.vid is not null then
      update public.product_variations
         set stock = stock + m.qty, updated_at = now()
       where id = m.vid;
      select stock - m.qty into v_before from public.product_variations where id = m.vid;
      select stock into v_after from public.product_variations where id = m.vid;
    else
      update public.products
         set stock = stock + m.qty, updated_at = now()
       where id = m.pid;
      select stock - m.qty into v_before from public.products where id = m.pid;
      select stock into v_after from public.products where id = m.pid;
    end if;
    insert into public.stock_movements
      (product_id, variation_id, kind, delta, qty_before, qty_after, reason, order_id, created_by)
    values (m.pid, m.vid, 'order', m.qty, v_before, v_after,
            'بازگشت از سفارش لغوشده', p_order_id, v_uid);
  end loop;

  v_hist := coalesce(
    (select status_history from public.orders where id = p_order_id),
    '[]'::jsonb)
    || jsonb_build_array(public.order_history_entry('cancelled', null));

  update public.orders
     set status = 'cancelled',
         status_history = v_hist,
         last_actor = v_uid,
         updated_at = now()
   where id = p_order_id;
end;
$$;

create or replace function public.bulk_set_status(p_order_ids uuid[], p_target text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_n integer := 0;
begin
  if p_target not in ('paid', 'settled', 'shipped', 'delivered') then
    raise exception 'وضعیت نامعتبر است';
  end if;
  foreach v_id in array p_order_ids loop
    begin
      perform public.set_order_status(v_id, p_target, null, null);
      v_n := v_n + 1;
    exception when others then
      raise notice 'سفارش % تغییر نکرد: %', v_id, sqlerrm;
    end;
  end loop;
  return v_n;
end;
$$;

create or replace function public.set_tracking(p_order_id uuid, p_tracking text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'ابتدا وارد شوید'; end if;
  if not public.is_member() then raise exception 'پروفایل شما یافت نشد'; end if;
  update public.orders
     set tracking = nullif(regexp_replace(coalesce(p_tracking, ''), '[^0-9۰-۹]', '', 'g'), ''),
         last_actor = v_uid,
         updated_at = now()
   where id = p_order_id;
end;
$$;

-- post-office PDF import: many codes in one call.
-- p_items: [{"order_id": "...", "tracking": "..."}]
-- returns {updated, skipped:[{order_id, reason}]}
create or replace function public.bulk_set_tracking(
  p_items jsonb,
  p_overwrite boolean default false,
  p_mark_shipped boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_updated integer := 0;
  v_skipped jsonb := '[]'::jsonb;
  r record;
  v_code text;
  v_existing text;
  v_status text;
begin
  if v_uid is null then raise exception 'ابتدا وارد شوید'; end if;
  if not public.is_member() then raise exception 'پروفایل شما یافت نشد'; end if;
  if jsonb_typeof(p_items) <> 'array' then
    raise exception 'اطلاعات ارسال‌شده نامعتبر است';
  end if;

  for r in
    select nullif(x->>'order_id', '')::uuid as oid,
           regexp_replace(coalesce(x->>'tracking', ''), '[^0-9۰-۹]', '', 'g') as code
      from jsonb_array_elements(p_items) as x
  loop
    if r.oid is null then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object(
        'order_id', null, 'reason', 'شناسه سفارش نامعتبر است'));
      continue;
    end if;
    if r.code is null or char_length(r.code) < 10 then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object(
        'order_id', r.oid, 'reason', 'کد رهگیری نامعتبر است'));
      continue;
    end if;

    select tracking, status into v_existing, v_status
      from public.orders where id = r.oid;
    if not found then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object(
        'order_id', r.oid, 'reason', 'سفارش پیدا نشد'));
      continue;
    end if;
    if v_existing is not null and v_existing <> '' and coalesce(p_overwrite, false) = false then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object(
        'order_id', r.oid, 'reason', 'کد رهگیری قبلاً ثبت شده است'));
      continue;
    end if;

    update public.orders
       set tracking = r.code,
           status = case when p_mark_shipped and status in ('paid', 'settled')
                         then 'shipped' else status end,
           status_history = case when p_mark_shipped and status in ('paid', 'settled')
             then status_history || jsonb_build_array(public.order_history_entry('shipped', 'ثبت گروهی کد رهگیری'))
             else status_history end,
           last_actor = v_uid,
           updated_at = now()
     where id = r.oid;
    v_updated := v_updated + 1;
  end loop;

  return jsonb_build_object('updated', v_updated, 'skipped', v_skipped);
end;
$$;

-- customer data only; money is never editable here
create or replace function public.update_order_info(
  p_order_id uuid,
  p_customer text, p_phone text, p_address text,
  p_postal_code text, p_note text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_postal text;
begin
  if v_uid is null then raise exception 'ابتدا وارد شوید'; end if;
  if not public.is_member() then raise exception 'پروفایل شما یافت نشد'; end if;
  if char_length(trim(coalesce(p_customer, ''))) = 0 then
    raise exception 'نام مشتری اجباری است';
  end if;
  v_postal := regexp_replace(public.normalize_digits(coalesce(p_postal_code, '')), '[^0-9]', '', 'g');
  if char_length(v_postal) <> 10 then
    raise exception 'کد پستی باید دقیقاً ۱۰ رقم باشد';
  end if;
  if char_length(trim(public.normalize_digits(coalesce(p_phone, '')))) < 10 then
    raise exception 'شماره تماس معتبر نیست';
  end if;
  update public.orders
     set customer = trim(p_customer),
         phone = trim(public.normalize_digits(p_phone)),
         address = trim(coalesce(p_address, '')),
         postal_code = v_postal,
         note = coalesce(btrim(p_note), note),
         last_actor = v_uid,
         updated_at = now()
   where id = p_order_id;
end;
$$;

create or replace function public.set_pin(
  p_order_id uuid, p_pinned boolean, p_pin_note text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'ابتدا وارد شوید'; end if;
  if not public.is_member() then raise exception 'پروفایل شما یافت نشد'; end if;
  update public.orders
     set pinned = coalesce(p_pinned, false),
         pin_note = case when coalesce(p_pinned, false)
                         then nullif(btrim(coalesce(p_pin_note, '')), '')
                         else null end,
         pinned_at = case when coalesce(p_pinned, false) then now() else null end,
         last_actor = v_uid,
         updated_at = now()
   where id = p_order_id;
end;
$$;

-- @@PART4@@


