-- 016_storefront_search_suggest_down.sql — rollback for migration 016.
-- Restores the pre-Phase-12 storefront_search (name + brand only), drops the
-- suggestion RPC and the search helpers. Safe to run twice.

begin;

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

revoke all on function public.storefront_search(text, text, text, bigint, bigint, boolean, boolean, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.storefront_search(text, text, text, bigint, bigint, boolean, boolean, text, integer, integer) to anon, authenticated, service_role;

drop function if exists public.storefront_search_suggest(text, integer);
drop function if exists public.search_tokens_match(text, text);
drop function if exists public.search_levenshtein(text, text);
drop function if exists public.search_tokens(text);
drop function if exists public.search_fold(text);

notify pgrst, 'reload schema';

commit;
