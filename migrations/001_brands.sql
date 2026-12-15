-- ==========================================================================
--  001_brands.sql — brand as a first-class entity
--
--  Run ONCE on a live database that already has products and orders:
--    Supabase dashboard -> SQL Editor -> paste this file -> Run.
--
--  Safe to run twice (every object is `if not exists` / `create or replace`,
--  and the order backfill is keyed on items that have no `legacy_name` yet).
--  Runs in a single transaction: a failure leaves the database untouched.
--
--  It does NOT split existing product names. The owner does that in
--  «مدیریت برندها» after confirming each suggestion.
--
--  Money is never recalculated here: order totals, cogs, profit and stock
--  stay exactly as they were. Only snapshot metadata is added to old items.
-- ==========================================================================

begin;

-- ------------------------------------------------------------ 1. name key
-- One normalization for every brand comparison: NFKC, lower case, Arabic
-- yeh/kaf -> Persian, drop ZWNJ/ZWJ, tatweel, harakat, all whitespace, and
-- fold Persian + Arabic digits to ASCII so «۱۲۳» and «123» collide.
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

-- ------------------------------------------------------------- 2. brands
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

-- ------------------------------------------- 3. products.brand_id (optional)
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

-- ------------------------------------------------------ 4. name stripping
-- Removes the brand from the start or the end of a product name, comparing
-- through brand_name_key. Never returns an empty string: if stripping would
-- consume the whole name, the original name is kept.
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

-- ---------------------------------------------------------- 5. brand RPCs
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

-- Bulk assign. Returns how many products changed and writes ONE audit row so
-- the cleanup wizard can offer a single undo (undo_brand_batch).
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

-- One undo of a bulk brand assignment, read from the audit log. With no id the
-- most recent batch is used. Restores each product's name and brand.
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

-- ------------------------------------- 6. save_product learns the brand
-- p_brand_id NULL means "leave the brand alone" (partial updates from the
-- availability/archive toggles must never wipe it). Removing a brand is an
-- explicit p_clear_brand = true, never a null-coalesce accident.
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

-- ------------------------------------------ 7. order line brand snapshots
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

-- ------------------------------------------------- 8. historical backfill
-- Old lines keep their stored `name` (which already contains the brand) and
-- gain brand_id/brand + legacy_name = true, so they render exactly as before.
-- Items whose product is gone stay brandless. Money fields are not touched.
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

-- --------------------------------------------------- 9. report by brand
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

-- ------------------------------------- 10. brand columns in the old reports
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

-- ------------------------------------------ 11. tracking page item names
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

-- ------------------------------------------------------------ 12. grants
-- New functions get EXECUTE for anon/authenticated/service_role by default on
-- Supabase, so revoke first and grant back only what the app needs.
revoke all on function public.brand_name_key(text) from public, anon, authenticated, service_role;
revoke all on function public.strip_brand_from_name(text, text) from public, anon, authenticated, service_role;

revoke all on function public.save_brand(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.archive_brand(uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function public.merge_brands(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.delete_brand(uuid) from public, anon, authenticated, service_role;
revoke all on function public.set_products_brand(uuid[], uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function public.undo_brand_batch(bigint) from public, anon, authenticated, service_role;
revoke all on function public.report_brands(date, date) from public, anon, authenticated, service_role;
revoke all on function public.save_product(uuid, text, text, bigint, bigint, boolean, boolean, integer, integer, uuid, boolean) from public, anon, authenticated, service_role;

grant execute on function public.save_brand(uuid, text) to authenticated;
grant execute on function public.archive_brand(uuid, boolean) to authenticated;
grant execute on function public.merge_brands(uuid, uuid) to authenticated;
grant execute on function public.delete_brand(uuid) to authenticated;
grant execute on function public.set_products_brand(uuid[], uuid, boolean) to authenticated;
grant execute on function public.undo_brand_batch(bigint) to authenticated;
grant execute on function public.report_brands(date, date) to authenticated;
grant execute on function public.save_product(uuid, text, text, bigint, bigint, boolean, boolean, integer, integer, uuid, boolean) to authenticated;

grant select on public.brands to authenticated;

commit;

notify pgrst, 'reload schema';

-- ------------------------------------------------------------- summary
select
  (select count(*) from public.brands) as brands_total,
  (select count(*) from public.products where brand_id is not null) as products_with_brand,
  (select count(*) from public.products) as products_total,
  (select coalesce(sum((select count(*) from jsonb_array_elements(o.items) as i(item)
                        where coalesce((i.item->>'legacy_name')::boolean, false))), 0)
     from public.orders o) as order_lines_legacy,
  (select coalesce(sum((select count(*) from jsonb_array_elements(o.items) as i(item)
                        where not coalesce((i.item->>'legacy_name')::boolean, false))), 0)
     from public.orders o) as order_lines_with_brand;