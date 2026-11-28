-- ===========================================================================
-- 015 — Dium: single owner role, product variants and inventory
--
--  * one unified role: profiles.role becomes 'owner'
--  * products keep base_price (cost) + hp (default profit); the selling price
--    is base_price + hp
--  * product_variants: per-code price override (null = inherit) and stock
--  * stock_movements: audit trail for every stock change
--  * orders: stock_restored flag, 'owner' discount bearer (discount comes out
--    of profit, never out of cost)
--  * create_order resolves variants and stock atomically; cancel_order
--    restores stock once
--
--  Idempotent: safe to run more than once.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. Roles — one unified owner role
-- ---------------------------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_role_check;
update public.profiles set role = 'owner' where role <> 'owner';
alter table public.profiles
  add constraint profiles_role_check check (role = 'owner');

-- The old predicates are kept only as compatibility shims for the many
-- existing RPCs/policies. They no longer represent roles: every member is
-- equal. The UI never calls them.
create or replace function public.is_mahdi()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_member();
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_member();
$$;

-- ---------------------------------------------------------------------------
-- 2. Products and variants
-- ---------------------------------------------------------------------------
alter table public.products
  add column if not exists stock integer
    check (stock is null or stock >= 0);

create table if not exists public.product_variants (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.products(id) on delete cascade,
  code        text not null check (char_length(trim(code)) > 0),
  price       bigint check (price is null or price >= 0),
  stock       integer check (stock is null or stock >= 0),
  available   boolean not null default true,
  archived    boolean not null default false,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  unique (product_id, code)
);

create index if not exists product_variants_product_idx
  on public.product_variants (product_id, sort_order, code);

alter table public.product_variants enable row level security;
drop policy if exists product_variants_select on public.product_variants;
create policy product_variants_select on public.product_variants
  for select to authenticated
  using (public.is_member());
-- no INSERT/UPDATE/DELETE policy: writes go through security-definer RPCs.

create table if not exists public.stock_movements (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  product_id  uuid references public.products(id) on delete cascade,
  variant_id  uuid references public.product_variants(id) on delete cascade,
  order_id    uuid,
  delta       integer not null,
  stock_after integer,
  reason      text not null,
  note        text,
  actor       uuid
);

create index if not exists stock_movements_product_idx
  on public.stock_movements (product_id, created_at desc);
create index if not exists stock_movements_variant_idx
  on public.stock_movements (variant_id, created_at desc);

alter table public.stock_movements enable row level security;
drop policy if exists stock_movements_select on public.stock_movements;
create policy stock_movements_select on public.stock_movements
  for select to authenticated
  using (public.is_member());
-- no write policy: every change is written by a security-definer RPC.

-- ---------------------------------------------------------------------------
-- 3. Orders — stock flag and the owner discount bearer
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists stock_restored boolean not null default false;

alter table public.orders drop constraint if exists orders_discount_bearer_check;
alter table public.orders
  add constraint orders_discount_bearer_check
  check (discount_bearer in ('owner', 'helia', 'mahdi', 'split'));

alter table public.orders alter column discount_bearer set default 'owner';

-- ---------------------------------------------------------------------------
-- 4. Settings — low-stock threshold
-- ---------------------------------------------------------------------------
insert into public.settings (key, value) values ('low_stock_threshold', '3')
on conflict (key) do nothing;

drop policy if exists settings_update on public.settings;
create policy settings_update on public.settings
  for update to authenticated
  using (public.is_member())
  with check (public.is_member() and (
    (key = 'snapp_multiplier' and value ~ '^[0-9]+(\.[0-9]+)?$') or
    (key in ('post_fee', 'rounding_step', 'low_stock_threshold') and value ~ '^[0-9]+$') or
    (key = 'telegram_paused' and value in ('0', '1') and public.is_admin())));

-- ---------------------------------------------------------------------------
-- 5. order_amounts — accept 'owner' (discount comes out of profit)
-- ---------------------------------------------------------------------------
create or replace function public.order_amounts(
  p_sub bigint, p_base_sum bigint, p_hp_sum bigint,
  p_discount bigint, p_bearer text, p_ship_fee bigint,
  p_method text, p_snapp_part bigint,
  p_cash_part bigint default null,
  p_mult numeric default null, p_step bigint default null,
  p_shipping_payment_method text default 'cash',
  out o_net bigint, out o_mahdi_disc bigint, out o_helia_disc bigint,
  out o_total bigint, out o_payout bigint, out o_owe bigint,
  out o_h_share bigint, out o_snapp_part bigint,
  out o_snapp_charge bigint, out o_cash_charge bigint,
  out o_snapp_deposit bigint, out o_snapp_fee bigint,
  out o_snapp_fee_clamped boolean
)
language plpgsql
immutable
set search_path = public
as $$
declare
  v_bearer text := coalesce(nullif(trim(p_bearer), ''), 'owner');
  v_net    bigint;
  v_total  bigint;
  v_payout bigint;
  v_rounded bigint;
  v_fee    bigint;
  v_clamped boolean := false;
  v_remaining bigint;
  v_expected bigint;
  v_ship_pay text;
  v_ship_snap bigint;
begin
  if p_sub is null or p_base_sum is null or p_hp_sum is null or p_ship_fee is null then
    raise exception 'خطای محاسباتی: ورودی نامعتبر است';
  end if;
  if p_method not in ('cash', 'snapp', 'mixed') then
    raise exception 'روش پرداخت نامعتبر است';
  end if;
  v_ship_pay := coalesce(nullif(trim(p_shipping_payment_method), ''),
                         case when p_method = 'mixed' then 'cash' else p_method end);
  if v_ship_pay not in ('cash', 'snapp') then
    raise exception 'روش پرداخت هزینه ارسال نامعتبر است';
  end if;
  if v_bearer not in ('owner', 'helia', 'mahdi', 'split') then
    raise exception 'طرف تخفیف نامعتبر است';
  end if;
  if p_discount is null or p_discount < 0 then
    raise exception 'تخفیف نمی‌تواند منفی باشد';
  end if;
  if p_discount > p_sub then
    raise exception 'تخفیف از مبلغ کالاها بیشتر است';
  end if;

  -- 'owner' is the single-role model: the discount is taken from profit.
  -- The legacy bearers keep their historical meaning for old rows.
  if v_bearer in ('owner', 'helia') then
    o_mahdi_disc := 0;             o_helia_disc := p_discount;
  elsif v_bearer = 'mahdi' then
    o_mahdi_disc := p_discount;    o_helia_disc := 0;
  else
    o_mahdi_disc := p_discount / 2;
    o_helia_disc := p_discount - o_mahdi_disc;
  end if;

  v_net := p_sub - p_discount;
  o_net := v_net;
  v_payout := v_net + p_ship_fee;
  o_payout := v_payout;
  v_ship_snap := case when v_ship_pay = 'snapp' then p_ship_fee else 0 end;

  o_snapp_part := 0;
  o_snapp_charge := 0;
  o_cash_charge := 0;
  o_snapp_deposit := 0;
  o_snapp_fee := 0;
  o_snapp_fee_clamped := false;

  if p_method = 'mixed' then
    if p_cash_part is not null then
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
      o_snapp_fee := v_fee;
      o_snapp_fee_clamped := false;
      o_snapp_charge := p_snapp_part + v_ship_snap;
      o_cash_charge := p_cash_part + (p_ship_fee - v_ship_snap);
      o_snapp_deposit := v_remaining + v_ship_snap;
      v_total := o_snapp_charge + o_cash_charge;
    else
      if p_snapp_part is null or p_snapp_part < 1 then
        raise exception 'مبلغ اسنپ‌پی باید عدد صحیح و حداقل ۱ باشد';
      end if;
      if p_snapp_part >= v_net then
        raise exception 'مبلغ اسنپ‌پی باید کمتر از مبلغ کالاها پس از تخفیف باشد؛ برای پرداخت کامل از روش اسنپ‌پی یا نقدی استفاده کنید';
      end if;
      if p_mult is null or p_mult <= 0 or p_mult > 10 then
        raise exception 'ضریب اسنپ‌پی نامعتبر است';
      end if;
      if p_step is null or p_step <= 0 then
        raise exception 'تنظیمات نامعتبر است';
      end if;
      v_rounded := public.round_to_step(p_snapp_part * p_mult, p_step);
      if v_rounded < p_snapp_part then
        v_fee := 0;
        v_clamped := true;
      else
        v_fee := v_rounded - p_snapp_part;
        v_clamped := false;
      end if;
      if not (v_fee < p_snapp_part) then
        raise exception 'کارمزد اسنپ‌پی از مبلغ اسنپ‌پی بیشتر می‌شود؛ ضریب را بررسی کنید';
      end if;
      o_snapp_part := p_snapp_part;
      o_snapp_fee := v_fee;
      o_snapp_fee_clamped := v_clamped;
      o_snapp_charge := p_snapp_part + v_ship_snap;
      o_snapp_deposit := (p_snapp_part - v_fee) + v_ship_snap;
      o_cash_charge := (v_net - p_snapp_part) + v_fee + (p_ship_fee - v_ship_snap);
      v_total := o_snapp_charge + o_cash_charge;
    end if;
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
    v_rounded := public.round_to_step(v_net * p_mult, p_step);
    v_total := v_rounded + p_ship_fee;
    o_snapp_charge := v_rounded + v_ship_snap;
    o_cash_charge := p_ship_fee - v_ship_snap;
    o_snapp_deposit := v_net + v_ship_snap;
    o_snapp_fee := 0;
    o_snapp_fee_clamped := false;
  else
    if p_snapp_part is not null and p_snapp_part <> 0 then
      raise exception 'مبلغ اسنپ‌پی فقط برای پرداخت ترکیبی است';
    end if;
    v_total := v_net + p_ship_fee;
    o_snapp_charge := v_ship_snap;
    o_cash_charge := v_net + (p_ship_fee - v_ship_snap);
    o_snapp_deposit := v_ship_snap;
    o_snapp_fee := 0;
    o_snapp_fee_clamped := false;
  end if;
  o_total := v_total;

  if p_base_sum - o_mahdi_disc < 0 then
    raise exception 'تخفیف از بهای خرید بیشتر است';
  end if;
  o_owe := (p_base_sum - o_mahdi_disc) + p_ship_fee;
  o_h_share := p_hp_sum - o_helia_disc;

  if (o_owe + o_h_share) <> v_payout
     or (o_snapp_charge + o_cash_charge) <> v_total
     or (o_snapp_deposit + o_cash_charge) <> v_payout
     or (p_method = 'mixed' and v_total <> v_payout + o_snapp_fee) then
    raise exception 'خطای محاسباتی: سهم‌ها با پرداختی برابر نیستند';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. add_product — accepts an initial stock (null = untracked)
-- ---------------------------------------------------------------------------
drop function if exists public.add_product(text, bigint, bigint, boolean);

create or replace function public.add_product(
  p_name       text,
  p_base_price bigint,
  p_hp         bigint,
  p_available  boolean default true,
  p_stock      integer default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.is_member() then
    raise exception 'دسترسی غیرمجاز';
  end if;
  if char_length(trim(coalesce(p_name, ''))) = 0 then
    raise exception 'نام محصول اجباری است';
  end if;
  if coalesce(p_base_price, 0) < 0 or coalesce(p_hp, 0) < 0 then
    raise exception 'قیمت نمی‌تواند منفی باشد';
  end if;
  if p_stock is not null and p_stock < 0 then
    raise exception 'موجودی نمی‌تواند منفی باشد';
  end if;

  insert into public.products (name, base_price, hp, available, stock)
  values (trim(p_name), p_base_price, p_hp, coalesce(p_available, true), p_stock)
  returning id into v_id;

  if p_stock is not null then
    insert into public.stock_movements (product_id, delta, stock_after, reason, actor)
    values (v_id, p_stock, p_stock, 'initial', auth.uid());
  end if;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Variant CRUD and stock management
-- ---------------------------------------------------------------------------
create or replace function public.add_variant(
  p_product_id uuid,
  p_code       text,
  p_price      bigint default null,
  p_stock      integer default null,
  p_available  boolean default true
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_product public.products;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if char_length(trim(coalesce(p_code, ''))) = 0 then
    raise exception 'کد واریانت اجباری است';
  end if;
  if p_price is not null and p_price < 0 then
    raise exception 'قیمت واریانت نمی‌تواند منفی باشد';
  end if;
  if p_stock is not null and p_stock < 0 then
    raise exception 'موجودی نمی‌تواند منفی باشد';
  end if;

  select * into v_product from public.products where id = p_product_id for update;
  if not found then raise exception 'محصول پیدا نشد'; end if;
  if p_price is not null and p_price < v_product.base_price then
    raise exception 'قیمت واریانت از بهای خرید محصول کمتر است';
  end if;

  begin
    insert into public.product_variants (product_id, code, price, stock, available)
    values (p_product_id, trim(p_code), p_price, p_stock, coalesce(p_available, true))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'این کد برای این محصول قبلاً ثبت شده است';
  end;

  if p_stock is not null then
    insert into public.stock_movements (product_id, variant_id, delta, stock_after, reason, actor)
    values (p_product_id, v_id, p_stock, p_stock, 'initial', auth.uid());
  end if;

  return v_id;
end;
$$;

create or replace function public.update_variant(
  p_id         uuid,
  p_code       text,
  p_price      bigint default null,
  p_stock      integer default null,
  p_available  boolean default true,
  p_archived   boolean default false
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_variant public.product_variants;
  v_product public.products;
  v_old_stock integer;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if char_length(trim(coalesce(p_code, ''))) = 0 then
    raise exception 'کد واریانت اجباری است';
  end if;
  if p_price is not null and p_price < 0 then
    raise exception 'قیمت واریانت نمی‌تواند منفی باشد';
  end if;
  if p_stock is not null and p_stock < 0 then
    raise exception 'موجودی نمی‌تواند منفی باشد';
  end if;

  select * into v_variant from public.product_variants where id = p_id for update;
  if not found then raise exception 'واریانت پیدا نشد'; end if;
  select * into v_product from public.products where id = v_variant.product_id;
  if p_price is not null and p_price < v_product.base_price then
    raise exception 'قیمت واریانت از بهای خرید محصول کمتر است';
  end if;

  v_old_stock := v_variant.stock;

  begin
    update public.product_variants
       set code = trim(p_code),
           price = p_price,
           stock = p_stock,
           available = coalesce(p_available, true),
           archived = coalesce(p_archived, false)
     where id = p_id;
  exception when unique_violation then
    raise exception 'این کد برای این محصول قبلاً ثبت شده است';
  end;

  if p_stock is not null and p_stock is distinct from v_old_stock then
    insert into public.stock_movements
      (product_id, variant_id, delta, stock_after, reason, actor)
    values (v_variant.product_id, p_id, p_stock - coalesce(v_old_stock, 0),
            p_stock, 'adjustment', auth.uid());
  end if;
end;
$$;

create or replace function public.delete_variant(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  delete from public.product_variants where id = p_id;
  if not found then raise exception 'واریانت پیدا نشد'; end if;
end;
$$;

create or replace function public.set_stock(
  p_product_id uuid,
  p_variant_id uuid,
  p_stock      integer,
  p_note       text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old integer;
  v_pid uuid;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_stock is null or p_stock < 0 then
    raise exception 'موجودی باید عدد صحیح غیرمنفی باشد';
  end if;

  if p_variant_id is not null then
    select stock, product_id into v_old, v_pid
      from public.product_variants where id = p_variant_id for update;
    if not found then raise exception 'واریانت پیدا نشد'; end if;
    if p_product_id is not null and p_product_id <> v_pid then
      raise exception 'واریانت به این محصول تعلق ندارد';
    end if;
    update public.product_variants set stock = p_stock where id = p_variant_id;
    insert into public.stock_movements
      (product_id, variant_id, delta, stock_after, reason, note, actor)
    values (v_pid, p_variant_id, p_stock - coalesce(v_old, 0), p_stock,
            'adjustment', nullif(trim(coalesce(p_note, '')), ''), auth.uid());
  else
    if p_product_id is null then raise exception 'محصول یا واریانت اجباری است'; end if;
    if exists (select 1 from public.product_variants
                where product_id = p_product_id and not archived) then
      raise exception 'این محصول واریانت دارد؛ موجودی را روی واریانت ثبت کنید';
    end if;
    select stock into v_old from public.products where id = p_product_id for update;
    if not found then raise exception 'محصول پیدا نشد'; end if;
    update public.products set stock = p_stock where id = p_product_id;
    insert into public.stock_movements
      (product_id, delta, stock_after, reason, note, actor)
    values (p_product_id, p_stock - coalesce(v_old, 0), p_stock,
            'adjustment', nullif(trim(coalesce(p_note, '')), ''), auth.uid());
  end if;
end;
$$;

create or replace function public.adjust_stock(
  p_product_id uuid,
  p_variant_id uuid,
  p_delta      integer,
  p_note       text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old integer;
  v_new integer;
  v_pid uuid;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_delta is null or p_delta = 0 then
    raise exception 'مقدار تغییر موجودی نامعتبر است';
  end if;

  if p_variant_id is not null then
    select stock, product_id into v_old, v_pid
      from public.product_variants where id = p_variant_id for update;
    if not found then raise exception 'واریانت پیدا نشد'; end if;
    if p_product_id is not null and p_product_id <> v_pid then
      raise exception 'واریانت به این محصول تعلق ندارد';
    end if;
    v_new := coalesce(v_old, 0) + p_delta;
    if v_new < 0 then raise exception 'موجودی نمی‌تواند منفی شود'; end if;
    update public.product_variants set stock = v_new where id = p_variant_id;
    insert into public.stock_movements
      (product_id, variant_id, delta, stock_after, reason, note, actor)
    values (v_pid, p_variant_id, p_delta, v_new, 'adjustment',
            nullif(trim(coalesce(p_note, '')), ''), auth.uid());
  else
    if p_product_id is null then raise exception 'محصول یا واریانت اجباری است'; end if;
    if exists (select 1 from public.product_variants
                where product_id = p_product_id and not archived) then
      raise exception 'این محصول واریانت دارد؛ موجودی را روی واریانت ثبت کنید';
    end if;
    select stock into v_old from public.products where id = p_product_id for update;
    if not found then raise exception 'محصول پیدا نشد'; end if;
    v_new := coalesce(v_old, 0) + p_delta;
    if v_new < 0 then raise exception 'موجودی نمی‌تواند منفی شود'; end if;
    update public.products set stock = v_new where id = p_product_id;
    insert into public.stock_movements
      (product_id, delta, stock_after, reason, note, actor)
    values (p_product_id, p_delta, v_new, 'adjustment',
            nullif(trim(coalesce(p_note, '')), ''), auth.uid());
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. create_order — variant-aware, stock-aware, atomic
-- ---------------------------------------------------------------------------
create or replace function public.create_order(
  p_items            jsonb,
  p_customer         text,
  p_phone            text,
  p_address          text,
  p_postal_code      text,
  p_shipping_method  text,
  p_method           text,
  p_discount         bigint   default 0,
  p_discount_bearer  text     default 'owner',
  p_snapp_multiplier numeric  default null,
  p_note             text     default null,
  p_status           text     default null,
  p_snapp_part       bigint   default null,
  p_shipping_payment_method text default null,
  p_cash_part        bigint   default null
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
  v_base_sum     bigint := 0;
  v_hp_sum       bigint := 0;
  v_discount     bigint := coalesce(p_discount, 0);
  v_bearer       text := coalesce(nullif(trim(p_discount_bearer), ''), 'owner');
  v_ship_fee     bigint;
  v_mahdi_disc   bigint;
  v_helia_disc   bigint;
  v_total        bigint;
  v_payout       bigint;
  v_owe          bigint;
  v_h_share      bigint;
  v_snapp_part   bigint;
  v_snapp_charge bigint;
  v_cash_charge  bigint;
  v_snapp_deposit bigint;
  v_snapp_fee    bigint;
  v_ship_pay     text;
  v_post_fee     bigint;
  v_mult         numeric;
  v_step         bigint;
  v_raw          text;
  v_status       text;
  v_order_id     uuid := gen_random_uuid();
  v_out_items    jsonb := '[]'::jsonb;
  v_expected     integer := 0;
  v_seen         integer := 0;
  v_hist         jsonb;
  rec            record;
  v_qty          integer;
  v_pid          uuid;
  v_variant_id   uuid;
  v_name         text;
  v_base         bigint;
  v_hp           bigint;
  v_archived     boolean;
  v_available    boolean;
  v_product_stock integer;
  v_variant_code text;
  v_variant_price bigint;
  v_variant_stock integer;
  v_variant_available boolean;
  v_variant_archived boolean;
  v_has_variants boolean;
  v_unit_price   bigint;
  v_line_hp      bigint;
  v_stock_tracked boolean;
  v_stock_after  integer;
begin
  if v_uid is null then raise exception 'ابتدا وارد شوید'; end if;
  if not public.is_member() then
    raise exception 'پروفایل شما یافت نشد';
  end if;

  if p_shipping_method not in ('post', 'courier') then
    raise exception 'روش ارسال نامعتبر است';
  end if;
  if p_method not in ('cash', 'snapp', 'mixed') then
    raise exception 'روش پرداخت نامعتبر است';
  end if;
  if p_method = 'mixed' and p_cash_part is not null and p_cash_part < 0 then
    raise exception 'مبلغ نقدی باید عدد صحیح و ۰ یا بیشتر باشد';
  end if;
  v_ship_pay := coalesce(nullif(trim(p_shipping_payment_method), ''),
                         case when p_method = 'mixed' then 'cash' else p_method end);
  if v_ship_pay not in ('cash', 'snapp') then
    raise exception 'روش پرداخت هزینه ارسال نامعتبر است';
  end if;
  if v_bearer not in ('owner', 'helia', 'mahdi', 'split') then
    raise exception 'طرف تخفیف نامعتبر است';
  end if;
  if v_discount is null or v_discount < 0 then
    raise exception 'تخفیف نمی‌تواند منفی باشد';
  end if;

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

  if p_method = 'snapp' or p_method = 'mixed' then
    if p_snapp_multiplier is not null then
      if p_snapp_multiplier <= 0 or p_snapp_multiplier > 10 then
        raise exception 'ضریب اسنپ‌پی نامعتبر است';
      end if;
      v_mult := p_snapp_multiplier;
    end if;
  end if;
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

  if exists (
    select 1 from jsonb_array_elements(p_items) as e
     where coalesce(e->>'product_id', '')
             !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or coalesce(public.normalize_digits(e->>'qty'), '') !~ '^[1-9][0-9]{0,5}$'
        or (nullif(trim(coalesce(e->>'variant_id', '')), '') is not null
            and (e->>'variant_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  ) then
    raise exception 'اطلاعات کالاهای سفارش نامعتبر است';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'product_id', pid, 'variant_id', vid, 'qty', qty)
           order by pid, vid), '[]'::jsonb)
    into v_items
    from (
      select e->>'product_id' as pid,
             nullif(trim(coalesce(e->>'variant_id', '')), '') as vid,
             sum(public.normalize_digits(e->>'qty')::integer) as qty
        from jsonb_array_elements(p_items) as e
       group by 1, 2
    ) t;

  v_expected := jsonb_array_length(v_items);
  v_seen := 0;

  -- lock every product first, in a stable order, then each variant
  perform 1 from public.products p
   where p.id in (select (e->>'product_id')::uuid from jsonb_array_elements(v_items) e)
   order by p.id
   for update;

  for rec in
    select e->>'product_id' as pid,
           nullif(trim(coalesce(e->>'variant_id', '')), '') as vid,
           (e->>'qty')::integer as qty
      from jsonb_array_elements(v_items) as e
     order by 1, 2
  loop
    v_seen := v_seen + 1;
    v_qty  := rec.qty;
    v_pid  := rec.pid::uuid;
    v_variant_id := case when rec.vid is null then null else rec.vid::uuid end;

    if v_qty is null or v_qty < 1 then
      raise exception 'تعداد کالا نامعتبر است';
    end if;

    select p.name, p.base_price, p.hp, p.archived, p.available, p.stock
      into v_name, v_base, v_hp, v_archived, v_available, v_product_stock
      from public.products p where p.id = v_pid;
    if not found then
      raise exception 'یکی از محصولات انتخاب‌شده وجود ندارد';
    end if;
    if v_archived then
      raise exception 'محصول «%» بایگانی شده است', v_name;
    end if;
    if not v_available then
      raise exception 'محصول «%» ناموجود است', v_name;
    end if;

    if v_variant_id is null then
      select exists(select 1 from public.product_variants
                     where product_id = v_pid and not archived)
        into v_has_variants;
      if v_has_variants then
        raise exception 'برای محصول «%» یک کد/رنگ انتخاب کنید', v_name;
      end if;
      v_unit_price := v_base + v_hp;
      v_variant_code := null;
      v_variant_price := null;
      v_variant_stock := null;
    else
      select v.code, v.price, v.stock, v.available, v.archived
        into v_variant_code, v_variant_price, v_variant_stock,
             v_variant_available, v_variant_archived
        from public.product_variants v
       where v.id = v_variant_id and v.product_id = v_pid
       for update;
      if not found then
        raise exception 'کد/رنگ انتخاب‌شده برای محصول «%» معتبر نیست', v_name;
      end if;
      if v_variant_archived then
        raise exception 'کد «%» از محصول «%» بایگانی شده است', v_variant_code, v_name;
      end if;
      if not v_variant_available then
        raise exception 'کد «%» از محصول «%» ناموجود است', v_variant_code, v_name;
      end if;
      v_unit_price := coalesce(v_variant_price, v_base + v_hp);
    end if;

    if v_unit_price < v_base then
      raise exception 'قیمت کد «%» از بهای خرید محصول «%» کمتر است',
        coalesce(v_variant_code, ''), v_name;
    end if;
    v_line_hp := v_unit_price - v_base;

    if v_variant_id is not null then
      if v_variant_stock is not null then
        if v_variant_stock < v_qty then
          raise exception 'موجودی کد «%» از محصول «%» کافی نیست (موجود: %)',
            v_variant_code, v_name, v_variant_stock;
        end if;
        update public.product_variants
           set stock = stock - v_qty
         where id = v_variant_id;
        v_stock_tracked := true;
        v_stock_after := v_variant_stock - v_qty;
      else
        v_stock_tracked := false;
        v_stock_after := null;
      end if;
    else
      if v_product_stock is not null then
        if v_product_stock < v_qty then
          raise exception 'موجودی محصول «%» کافی نیست (موجود: %)',
            v_name, v_product_stock;
        end if;
        update public.products
           set stock = stock - v_qty
         where id = v_pid;
        v_stock_tracked := true;
        v_stock_after := v_product_stock - v_qty;
      else
        v_stock_tracked := false;
        v_stock_after := null;
      end if;
    end if;

    if v_stock_tracked then
      insert into public.stock_movements
        (product_id, variant_id, order_id, delta, stock_after, reason, actor)
      values (v_pid, v_variant_id, v_order_id, -v_qty, v_stock_after, 'order', v_uid);
    end if;

    v_sub      := v_sub + v_qty * v_unit_price;
    v_base_sum := v_base_sum + v_qty * v_base;
    v_hp_sum   := v_hp_sum + v_qty * v_line_hp;

    v_out_items := v_out_items || jsonb_build_array(jsonb_build_object(
      'product_id', v_pid, 'variant_id', v_variant_id,
      'variant_code', v_variant_code, 'name', v_name,
      'qty', v_qty, 'unit_price', v_unit_price,
      'base', v_base, 'hp', v_line_hp,
      'stock_tracked', v_stock_tracked));
  end loop;

  if v_seen <> v_expected then
    raise exception 'یکی از محصولات انتخاب‌شده وجود ندارد';
  end if;

  if v_discount > v_sub then
    raise exception 'تخفیف از مبلغ کالاها بیشتر است';
  end if;

  v_ship_fee := case when p_shipping_method = 'post' then v_post_fee else 0 end;

  select a.o_mahdi_disc, a.o_helia_disc, a.o_total, a.o_payout, a.o_owe,
         a.o_h_share, a.o_snapp_part, a.o_snapp_charge, a.o_cash_charge,
         a.o_snapp_deposit, a.o_snapp_fee
    into v_mahdi_disc, v_helia_disc, v_total, v_payout, v_owe,
         v_h_share, v_snapp_part, v_snapp_charge, v_cash_charge,
         v_snapp_deposit, v_snapp_fee
    from public.order_amounts(
           v_sub, v_base_sum, v_hp_sum, v_discount, v_bearer,
           v_ship_fee, p_method, p_snapp_part, p_cash_part, v_mult, v_step, v_ship_pay) as a;

  if v_h_share < 0 then
    raise notice 'هشدار: سود منفی می‌شود؛ تخفیف را کم کنید';
  end if;

  v_hist := jsonb_build_array(jsonb_build_object(
    'status', v_status, 'at', now(), 'by', v_uid));

  insert into public.orders (
    id, customer, phone, address, postal_code, items, method, shipping_method,
    shipping_payment_method, shipping_fee, snapp_multiplier, rounding_step,
    discount, discount_bearer, mahdi_discount, helia_discount, total, owe,
    h_share, payout, status, status_history, note, last_actor,
    snapp_part, snapp_charge, cash_charge, snapp_fee, snapp_deposit, fee_in_snapp,
    stock_restored
  ) values (
    v_order_id, trim(p_customer), trim(public.normalize_digits(p_phone)),
    trim(p_address), v_postal, v_out_items, p_method, p_shipping_method,
    v_ship_pay, v_ship_fee, v_mult, v_step,
    v_discount, v_bearer, v_mahdi_disc, v_helia_disc,
    v_total, v_owe, v_h_share, v_payout, v_status, v_hist, coalesce(p_note, ''),
    v_uid, v_snapp_part, v_snapp_charge, v_cash_charge, v_snapp_fee, v_snapp_deposit,
    p_method = 'mixed' and p_cash_part is not null,
    false
  );

  return v_order_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. restore_order_stock + cancel_order
-- ---------------------------------------------------------------------------
create or replace function public.restore_order_stock(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o record;
  it jsonb;
  v_qty integer;
  v_tracked boolean;
  v_variant_id uuid;
  v_pid uuid;
  v_after integer;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found or o.stock_restored then return; end if;

  for it in select value from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) loop
    v_qty := coalesce((it->>'qty')::integer, 0);
    v_tracked := coalesce((it->>'stock_tracked')::boolean, false);
    if v_qty <= 0 or not v_tracked then continue; end if;

    v_variant_id := nullif(it->>'variant_id', '')::uuid;
    v_pid := nullif(it->>'product_id', '')::uuid;

    if v_variant_id is not null then
      update public.product_variants
         set stock = coalesce(stock, 0) + v_qty
       where id = v_variant_id
       returning stock into v_after;
      if found then
        insert into public.stock_movements
          (product_id, variant_id, order_id, delta, stock_after, reason, actor)
        values (v_pid, v_variant_id, p_order_id, v_qty, v_after, 'cancel', auth.uid());
      end if;
    elsif v_pid is not null then
      update public.products
         set stock = coalesce(stock, 0) + v_qty
       where id = v_pid
       returning stock into v_after;
      if found then
        insert into public.stock_movements
          (product_id, order_id, delta, stock_after, reason, actor)
        values (v_pid, p_order_id, v_qty, v_after, 'cancel', auth.uid());
      end if;
    end if;
  end loop;

  update public.orders set stock_restored = true where id = p_order_id;
end;
$$;

revoke all on function public.restore_order_stock(uuid)
  from PUBLIC, anon, authenticated;

create or replace function public.cancel_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o record;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;

  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'سفارش پیدا نشد'; end if;
  if o.status = 'cancelled' then return; end if;
  if o.status in ('shipped', 'delivered') then
    raise exception 'این سفارش ارسال شده و قابل لغو نیست؛ برای پیگیری سنجاق کنید';
  end if;

  perform public.restore_order_stock(p_order_id);

  update public.orders
     set status = 'cancelled',
         last_actor = auth.uid(),
         status_history = status_history || public.order_history_entry('cancelled', null)
   where id = p_order_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. admin_update_order — accept the owner bearer (stock is not reconciled
--     here; cancel + recreate when quantities must change)
-- ---------------------------------------------------------------------------
create or replace function public.admin_update_order(p_order_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  o record;
  v_customer text; v_phone text; v_address text; v_postal text; v_note text;
  v_ship text; v_method text; v_ship_pay text; v_snapp_part bigint; v_discount bigint;
  v_bearer text; v_tracking text; v_status text;
  v_post_fee bigint; v_mult numeric; v_step bigint;
  v_set text;
  v_ship_fee bigint;
  v_cash_part bigint;
  v_is_v5 boolean;
  v_sub bigint := 0; v_base_sum bigint := 0; v_hp_sum bigint := 0;
  v_out_items jsonb := '[]'::jsonb;
  v_mahdi_disc bigint; v_helia_disc bigint; v_total bigint; v_payout bigint;
  v_owe bigint; v_h_share bigint; v_sp bigint; v_sc bigint; v_cc bigint;
  v_dep bigint; v_fee bigint;
  v_hist jsonb;
  v_after jsonb;
  v_changed text[] := '{}';
  v_key text;
  v_allowed text[] := array['customer','phone','address','postal_code','note',
    'shipping_method','shipping_payment_method','method','snapp_part','cash_part','discount','discount_bearer',
    'tracking','status','shipping_fee','snapp_multiplier','rounding_step','items'];
  e jsonb; v_name text; v_qty bigint; v_base bigint; v_hp bigint; v_pid text;
  it jsonb;
begin
  if not public.is_admin() then
    raise exception 'دسترسی غیرمجاز';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'فیلد نامعتبر';
  end if;
  for v_key in select jsonb_object_keys(p_data) loop
    if not (v_key = any(v_allowed)) then
      raise exception 'فیلد نامعتبر';
    end if;
  end loop;

  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'سفارش پیدا نشد'; end if;

  v_customer := case when p_data ? 'customer' then trim(p_data->>'customer') else o.customer end;
  v_phone    := case when p_data ? 'phone' then trim(public.normalize_digits(p_data->>'phone')) else o.phone end;
  v_address  := case when p_data ? 'address' then trim(p_data->>'address') else o.address end;
  v_postal   := case when p_data ? 'postal_code'
                     then regexp_replace(public.normalize_digits(p_data->>'postal_code'), '[^0-9]', '', 'g')
                     else o.postal_code end;
  v_note     := case when p_data ? 'note' then coalesce(p_data->>'note', '') else o.note end;
  v_ship     := case when p_data ? 'shipping_method' then p_data->>'shipping_method' else o.shipping_method end;
  v_method   := case when p_data ? 'method' then p_data->>'method' else o.method end;
  v_ship_pay := case when p_data ? 'shipping_payment_method'
                     then nullif(trim(coalesce(p_data->>'shipping_payment_method', '')), '')
                     else coalesce(o.shipping_payment_method,
                                   case when o.method = 'mixed' then 'cash' else o.method end)
                end;
  v_snapp_part := case when p_data ? 'snapp_part'
                       then (case when p_data->>'snapp_part' is null then null else (p_data->>'snapp_part')::bigint end)
                       else o.snapp_part end;
  v_is_v5 := coalesce(o.fee_in_snapp, false) and v_method = 'mixed';
  if v_is_v5 then
    if p_data ? 'cash_part' and p_data->>'cash_part' is not null then
      v_cash_part := (p_data->>'cash_part')::bigint;
    else
      v_cash_part := o.cash_charge
        - (o.shipping_fee - case when coalesce(o.shipping_payment_method, 'cash') = 'snapp'
                                  then o.shipping_fee else 0 end);
    end if;
  else
    v_cash_part := null;
  end if;
  if v_is_v5 and v_cash_part is null then v_cash_part := 0; end if;
  v_discount := case when p_data ? 'discount' then (p_data->>'discount')::bigint else o.discount end;
  v_bearer   := case when p_data ? 'discount_bearer' then coalesce(p_data->>'discount_bearer', 'owner') else o.discount_bearer end;
  v_tracking := case when p_data ? 'tracking'
                     then left(trim(coalesce(p_data->>'tracking', '')), 60)
                     else o.tracking end;
  v_status   := case when p_data ? 'status' then p_data->>'status' else o.status end;

  if p_data ? 'shipping_fee' then
    v_post_fee := (p_data->>'shipping_fee')::bigint;
    if v_post_fee is null or v_post_fee < 0 then raise exception 'تنظیمات نامعتبر است'; end if;
  elsif o.shipping_method = 'post' then
    v_post_fee := o.shipping_fee;
  else
    select value into v_set from public.settings where key = 'post_fee';
    if v_set is null or v_set !~ '^[0-9]{1,15}$' then v_set := '190000'; end if;
    v_post_fee := v_set::bigint;
  end if;
  if p_data ? 'snapp_multiplier' then
    v_mult := (p_data->>'snapp_multiplier')::numeric;
  else
    v_mult := o.snapp_multiplier;
  end if;
  if p_data ? 'rounding_step' then
    v_step := (p_data->>'rounding_step')::bigint;
  else
    v_step := o.rounding_step;
  end if;
  if v_mult is null or v_mult <= 0 or v_mult > 10 then raise exception 'ضریب اسنپ‌پی نامعتبر است'; end if;
  if v_step is null or v_step <= 0 then raise exception 'تنظیمات نامعتبر است'; end if;

  if char_length(trim(coalesce(v_customer, ''))) = 0 then
    raise exception 'نام مشتری اجباری است';
  end if;
  if char_length(v_postal) <> 10 then
    raise exception 'کد پستی باید دقیقاً ۱۰ رقم باشد';
  end if;
  if char_length(trim(coalesce(v_address, ''))) = 0 then
    raise exception 'آدرس اجباری است';
  end if;
  if char_length(trim(v_phone)) < 10 then
    raise exception 'شماره تماس معتبر نیست';
  end if;
  if v_note <> '' and char_length(v_note) > 1000 then
    raise exception 'یادداشت خیلی بلند است';
  end if;
  if v_ship not in ('post', 'courier') then
    raise exception 'روش ارسال نامعتبر است';
  end if;
  if v_method not in ('cash', 'snapp', 'mixed') then
    raise exception 'روش پرداخت نامعتبر است';
  end if;
  if v_ship_pay is null then
    v_ship_pay := case when v_method = 'mixed' then 'cash' else v_method end;
  end if;
  if v_ship_pay not in ('cash', 'snapp') then
    raise exception 'روش پرداخت هزینه ارسال نامعتبر است';
  end if;
  if v_bearer not in ('owner', 'helia', 'mahdi', 'split') then
    raise exception 'طرف تخفیف نامعتبر است';
  end if;
  if v_discount is null or v_discount < 0 then
    raise exception 'تخفیف نمی‌تواند منفی باشد';
  end if;
  if v_status not in ('new','awaiting_snapp','paid','settled','shipped','delivered','cancelled') then
    raise exception 'وضعیت نامعتبر است';
  end if;

  if p_data ? 'items' then
    it := p_data->'items';
    if jsonb_typeof(it) <> 'array' or jsonb_array_length(it) = 0 then
      raise exception 'حداقل یک کالا انتخاب کنید';
    end if;
    for e in select value from jsonb_array_elements(it) loop
      v_name := trim(coalesce(e->>'name', ''));
      if char_length(v_name) = 0 then raise exception 'نام محصول اجباری است'; end if;
      begin
        v_qty := floor(coalesce(e->>'qty', '0')::numeric);
      exception when others then
        raise exception 'تعداد کالا نامعتبر است';
      end;
      begin
        v_base := floor(coalesce(e->>'base', '0')::numeric);
        v_hp   := floor(coalesce(e->>'hp', '0')::numeric);
      exception when others then
        raise exception 'قیمت نمی‌تواند منفی باشد';
      end;
      if v_qty is null or v_qty < 1 then raise exception 'تعداد کالا نامعتبر است'; end if;
      if v_base is null or v_base < 0 or v_hp is null or v_hp < 0 then
        raise exception 'قیمت نمی‌تواند منفی باشد';
      end if;
      v_pid := nullif(trim(coalesce(e->>'product_id', '')), '');
      if v_pid is not null and v_pid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'اطلاعات کالاهای سفارش نامعتبر است';
      end if;
      v_sub      := v_sub + v_qty * (v_base + v_hp);
      v_base_sum := v_base_sum + v_qty * v_base;
      v_hp_sum   := v_hp_sum + v_qty * v_hp;
      v_out_items := v_out_items || jsonb_build_array(jsonb_build_object(
        'product_id', v_pid, 'name', v_name, 'qty', v_qty,
        'base', v_base, 'hp', v_hp,
        'variant_id', nullif(trim(coalesce(e->>'variant_id', '')), ''),
        'variant_code', nullif(trim(coalesce(e->>'variant_code', '')), ''),
        'unit_price', v_base + v_hp,
        'stock_tracked', false));
    end loop;
  else
    for e in select value from jsonb_array_elements(o.items) loop
      v_qty  := coalesce((e->>'qty')::bigint, 0);
      v_base := coalesce((e->>'base')::bigint, 0);
      v_hp   := coalesce((e->>'hp')::bigint, 0);
      v_sub      := v_sub + v_qty * (v_base + v_hp);
      v_base_sum := v_base_sum + v_qty * v_base;
      v_hp_sum   := v_hp_sum + v_qty * v_hp;
    end loop;
    v_out_items := o.items;
  end if;

  if v_discount > v_sub then
    raise exception 'تخفیف از مبلغ کالاها بیشتر است';
  end if;

  v_ship_fee := case when v_ship = 'post' then v_post_fee else 0 end;

  select a.o_mahdi_disc, a.o_helia_disc, a.o_total, a.o_payout, a.o_owe,
         a.o_h_share, a.o_snapp_part, a.o_snapp_charge, a.o_cash_charge,
         a.o_snapp_deposit, a.o_snapp_fee
    into v_mahdi_disc, v_helia_disc, v_total, v_payout, v_owe,
         v_h_share, v_sp, v_sc, v_cc, v_dep, v_fee
    from public.order_amounts(
           v_sub, v_base_sum, v_hp_sum, v_discount, v_bearer,
           v_ship_fee, v_method, v_snapp_part, v_cash_part, v_mult, v_step, v_ship_pay) as a;

  v_hist := o.status_history;
  if v_status is distinct from o.status then
    v_hist := v_hist || jsonb_build_array(jsonb_build_object(
      'status', v_status, 'at', now(), 'by', auth.uid(), 'note', 'تغییر توسط مدیر'));
  end if;

  update public.orders set
    customer = v_customer, phone = v_phone, address = v_address,
    postal_code = v_postal, note = v_note,
    items = v_out_items, method = v_method, shipping_method = v_ship,
    shipping_payment_method = v_ship_pay,
    shipping_fee = v_ship_fee, snapp_multiplier = v_mult, rounding_step = v_step,
    discount = v_discount, discount_bearer = v_bearer,
    mahdi_discount = v_mahdi_disc, helia_discount = v_helia_disc,
    total = v_total, owe = v_owe, h_share = v_h_share, payout = v_payout,
    snapp_part = v_sp, snapp_fee = v_fee, snapp_charge = v_sc,
    cash_charge = v_cc, snapp_deposit = v_dep,
    fee_in_snapp = v_is_v5,
    status = v_status, status_history = v_hist, tracking = v_tracking,
    last_actor = auth.uid()
   where id = p_order_id;
  select to_jsonb(x) into v_after from public.orders x where x.id = p_order_id;

  for v_key in select jsonb_object_keys(p_data) loop
    v_changed := array_append(v_changed, v_key);
  end loop;
  if (v_after->>'total')::bigint is distinct from o.total then v_changed := array_append(v_changed, 'total'::text); end if;
  if (v_after->>'payout')::bigint is distinct from o.payout then v_changed := array_append(v_changed, 'payout'::text); end if;
  if (v_after->>'owe')::bigint is distinct from o.owe then v_changed := array_append(v_changed, 'owe'::text); end if;
  if (v_after->>'h_share')::bigint is distinct from o.h_share then v_changed := array_append(v_changed, 'h_share'::text); end if;

  insert into public.audit_log (actor, entity, entity_id, action, before, after)
  values (auth.uid(), 'order', p_order_id, 'edit', to_jsonb(o), v_after);

  insert into public.outbox (kind, order_id, actor, payload)
  values ('order_edited', p_order_id, auth.uid(),
          jsonb_build_object('changed', to_jsonb(v_changed)));

  return p_order_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 11. Grants
-- ---------------------------------------------------------------------------
revoke all on function public.add_product(text, bigint, bigint, boolean, integer)
  from PUBLIC, anon;
grant execute on function public.add_product(text, bigint, bigint, boolean, integer)
  to authenticated, service_role;

revoke all on function public.add_variant(uuid, text, bigint, integer, boolean)
  from PUBLIC, anon;
grant execute on function public.add_variant(uuid, text, bigint, integer, boolean)
  to authenticated, service_role;

revoke all on function public.update_variant(uuid, text, bigint, integer, boolean, boolean)
  from PUBLIC, anon;
grant execute on function public.update_variant(uuid, text, bigint, integer, boolean, boolean)
  to authenticated, service_role;

revoke all on function public.delete_variant(uuid)
  from PUBLIC, anon;
grant execute on function public.delete_variant(uuid)
  to authenticated, service_role;

revoke all on function public.set_stock(uuid, uuid, integer, text)
  from PUBLIC, anon;
grant execute on function public.set_stock(uuid, uuid, integer, text)
  to authenticated, service_role;

revoke all on function public.adjust_stock(uuid, uuid, integer, text)
  from PUBLIC, anon;
grant execute on function public.adjust_stock(uuid, uuid, integer, text)
  to authenticated, service_role;

notify pgrst, 'reload schema';
