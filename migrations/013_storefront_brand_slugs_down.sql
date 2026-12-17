-- 013_storefront_brand_slugs_down.sql — restores the previous RPC bodies
-- (brands without a `brand_storefront` row / slug are hidden again).
-- Emergency rollback only; it is not a normal state.
begin;

create or replace function public.storefront_brands()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', b.id, 'name', b.name, 'slug', bs.slug,
           'logo', bs.logo_path, 'description', bs.description)
           order by b.name), '[]'::jsonb)
    from public.brands b
    join public.brand_storefront bs on bs.brand_id = b.id
   where not b.archived
     and bs.slug is not null
     and exists (select 1 from public.storefront_visible_products v where v.brand_id = b.id);
$$;

create or replace function public.storefront_brand(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', b.id, 'name', b.name, 'slug', bs.slug,
    'logo', bs.logo_path, 'banner', bs.banner_path, 'description', bs.description,
    'products', (select coalesce(jsonb_agg(jsonb_build_object(
                    'id', v.id, 'slug', v.slug, 'name', v.name, 'brand', v.brand,
                    'price', v.price, 'compare_at', v.compare_at_price,
                    'available', v.available, 'image', v.image,
                    'short_description', v.short_description, 'categories', v.categories)
                    order by v.sort_order, v.created_at desc), '[]'::jsonb)
                   from public.storefront_visible_products v where v.brand_id = b.id))
    from public.brands b
    join public.brand_storefront bs on bs.brand_id = b.id
   where lower(bs.slug) = lower(trim(coalesce(p_slug, '')))
     and not b.archived
   limit 1;
$$;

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

drop function if exists public.brand_effective_slug(uuid, text, text);
drop function if exists public.brand_auto_slug(uuid, text);

revoke all on function public.storefront_brands() from public, anon, authenticated, service_role;
revoke all on function public.storefront_brand(text) from public, anon, authenticated, service_role;
revoke all on function public.storefront_search(text, text, text, bigint, bigint, boolean, boolean, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.storefront_brands() to anon, authenticated, service_role;
grant execute on function public.storefront_brand(text) to anon, authenticated, service_role;
grant execute on function public.storefront_search(text, text, text, bigint, bigint, boolean, boolean, text, integer, integer) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
