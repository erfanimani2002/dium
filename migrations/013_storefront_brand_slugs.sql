-- ==========================================================================
--  013_storefront_brand_slugs.sql — show every active brand in the storefront.
--
--  Brands created in the manager only get a `brand_storefront` row (and slug)
--  when the owner opens «صفحه فروشگاه» on that brand. Until then
--  `storefront_brands()` returned nothing, so /brands and the shop brand
--  filters looked empty even though the manager had brands and visible
--  products.
--
--  The storefront now derives a stable slug from the brand name when no
--  `brand_storefront.slug` is set, and lists every non-archived brand that has
--  at least one visible product. The RPCs themselves are unchanged in shape.
--
--  Idempotent, additive, one transaction. Rollback: 013_..._down.sql.
--  Mirrored into setup.sql (section 13). Never recalculates money.
-- ==========================================================================

begin;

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
              select 1 from public.brands b
              left join public.brand_storefront bs on bs.brand_id = b.id
               where b.id = v.brand_id
                 and lower(public.brand_effective_slug(b.id, b.name, bs.slug)) = lower(btrim(p_brand))))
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

revoke all on function public.brand_auto_slug(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.brand_effective_slug(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.storefront_brands() from public, anon, authenticated, service_role;
revoke all on function public.storefront_brand(text) from public, anon, authenticated, service_role;
revoke all on function public.storefront_search(text, text, text, bigint, bigint, boolean, boolean, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.storefront_brands() to anon, authenticated, service_role;
grant execute on function public.storefront_brand(text) to anon, authenticated, service_role;
grant execute on function public.storefront_search(text, text, text, bigint, bigint, boolean, boolean, text, integer, integer) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
