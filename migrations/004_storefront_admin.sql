-- ==========================================================================
--  004_storefront_admin.sql — Phase 2: Manager write RPCs + catalog search
--
--  Adds the owner-side writes for the storefront sidecars from 002 (product
--  storefront fields, gallery media, categories, brand presentation) and the
--  public filtered/sorted search RPC. Every write is SECURITY DEFINER and
--  requires public.is_member(); the public search is anon-safe and returns the
--  same explicit card projection as 002 (no cost/profit/stock).
--
--  Idempotent, additive, one transaction. Rollback: 004_..._down.sql.
--  Mirror into setup.sql (section 13).
-- ==========================================================================

begin;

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
    select p_product_id, x, (x = p_primary) from unnest(v_ids) as x;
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
  with filtered as (
    select v.*,
           (select coalesce(sum((i->>'qty')::int), 0)
              from public.orders o, jsonb_array_elements(o.items) i
             where o.status <> 'cancelled'
               and (i->>'product_id')::uuid = v.id) as sales_qty
      from public.storefront_visible_products v
     where (p_brand is null or p_brand = '' or exists (
              select 1 from public.brand_storefront bs
               where bs.brand_id = v.brand_id and lower(bs.slug) = lower(p_brand)))
       and (p_category is null or p_category = '' or exists (
              select 1 from public.product_categories pc
                join public.categories c on c.id = pc.category_id
               where pc.product_id = v.id and lower(c.slug) = lower(p_category)))
       and (p_min_price is null or v.price >= p_min_price)
       and (p_max_price is null or v.price <= p_max_price)
       and (p_available is null or v.available = p_available)
       and (p_discounted is null or p_discounted = false
            or (v.compare_at_price is not null and v.compare_at_price > v.price))
       and (p_query is null or trim(p_query) = ''
            or position(public.brand_name_key(p_query)
                        in public.brand_name_key(v.name || ' ' || v.brand)) > 0)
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

commit;