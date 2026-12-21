-- ==========================================================================
--  018_storefront_phantom_stock.sql — Phase 3: phantom stock / backorder
--
--  * products.phantom_stock and product_variants.phantom_stock (int >= 0):
--    the extra units the storefront may sell before the owner receives them
--    (sellable quantity = real stock + phantom_stock). When a product has
--    variants the phantom lives on the variant, like stock.
--  * Real stock stays the true physical count and never goes negative.
--  * Order lines carry backorder_qty (the part of the line not in real stock).
--  * storefront_place_order allows qty <= stock + phantom_stock, decrements
--    real stock by real_part = min(qty, stock) via apply_stock_delta and
--    decrements phantom_stock by backorder_qty. allow_negative_stock keeps
--    its manager-only meaning and is not used by the storefront path.
--  * cancel_order_internal restores real_part to stock and backorder_qty to
--    phantom_stock; admin edit/delete/restore do the same for old lines.
--  * storefront_check_backorder(p_items) returns only {product_id, variant_id,
--    backorder_qty} so checkout can show the pre-payment notice without
--    exposing the phantom split.
--  * Public payloads expose only the sellable total in the `stock` field.
--
--  Additive, idempotent, one transaction. Rollback: 018_..._down.sql.
--  Apply on staging first, then production after a backup.
-- ==========================================================================

begin;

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
-- Customers only ever see the sellable total (stock + phantom_stock) in the
-- `stock` field; the split is never exposed here.
create or replace function public.storefront_product(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', v.id, 'slug', v.slug, 'name', v.name, 'brand', v.brand,
    'price', v.price, 'compare_at', v.compare_at_price,
    'available', v.available,
    'stock', case
      when exists (select 1 from public.product_variants pvx
                    where pvx.product_id = v.id and not pvx.archived)
      then (select coalesce(sum(pvx.stock + pvx.phantom_stock), 0)::int
              from public.product_variants pvx
             where pvx.product_id = v.id and not pvx.archived)
      else (p.stock + p.phantom_stock)::int
    end,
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
                        'stock', (pv.stock + pv.phantom_stock)::int,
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
-- Checkout calls this to learn which lines need sourcing. It returns only the
-- per-line extra quantity, never the phantom count or real stock split.
create or replace function public.storefront_check_backorder(p_items jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_lines jsonb;
  v_out jsonb := '[]'::jsonb;
  rec record;
  pr record;
  vr record;
  v_real integer;
  v_back integer;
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
      v_back := rec.qty - v_real;
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'product_id', pr.id, 'variant_id', rec.vid, 'backorder_qty', v_back));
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
  v_order_id uuid;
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
      v_real := greatest(0, coalesce(vr.stock, 0));
      if v_qty > v_real + greatest(0, coalesce(vr.phantom_stock, 0)) then
        return jsonb_build_object('ok', false, 'reason', 'stock', 'message', 'موجودی «' || pr.name || ' / ' || vr.name || '» کافی نیست');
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
        return jsonb_build_object('ok', false, 'reason', 'stock', 'message', 'موجودی «' || pr.name || '» کافی نیست');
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
           (e->>'qty')::integer as qty,
           coalesce((e->>'backorder_qty')::integer, 0) as backorder_qty
      from jsonb_array_elements(v_items) as e
  loop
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
                 'backorder_qty', coalesce((i->>'backorder_qty')::int, 0))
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

commit;
