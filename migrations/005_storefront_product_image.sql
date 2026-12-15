-- 005_storefront_product_image.sql — bug fix: storefront_product must return
-- the primary product image so the PDP gallery can fall back to it when a
-- product has no gallery rows. `storefront_catalog`, `storefront_brand` and
-- `storefront_category` already returned `image`; only this RPC missed it.
begin;

create or replace function public.storefront_product(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', v.id, 'slug', v.slug, 'name', v.name, 'brand', v.brand,
    'price', v.price, 'compare_at', v.compare_at_price, 'available', v.available,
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
                        'swatch_color', pv.swatch_color,
                        'swatch_image', pv.swatch_image_path)
                        order by pv.sort_order, pv.name), '[]'::jsonb)
                  from public.product_variants pv
                 where pv.product_id = v.id and not pv.archived))
  from public.storefront_visible_products v
  join public.product_storefront s on s.product_id = v.id
  where lower(v.slug) = lower(trim(coalesce(p_slug, '')))
  limit 1;
$$;

revoke all on function public.storefront_product(text) from public, anon, authenticated, service_role;
grant execute on function public.storefront_product(text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;