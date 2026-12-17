-- ==========================================================================
--  012_storefront_product_stock.sql — expose stock in `storefront_product`.
--
--  The cart/product pages capped quantities at 99 because the RPC only
--  returned `available` (a boolean), so a product with stock = 1 could be
--  added in unlimited quantity client-side. The order RPC already rejected
--  over-stock lines; this lets the UI prevent them up front.
--
--  Only the product detail RPC is widened (product + variants). Catalog and
--  search payloads stay unchanged. Idempotent, additive, one transaction.
--  Rollback: 012_storefront_product_stock_down.sql.
--  Mirrored into setup.sql (section 13). Never recalculates money.
-- ==========================================================================

begin;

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

revoke all on function public.storefront_product(text) from public, anon, authenticated, service_role;
grant execute on function public.storefront_product(text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
