-- ==========================================================================
--  019_storefront_home_sections.sql — Phase 4: home section payload
--
--  storefront_home() now returns everything the redesigned landing needs in
--  one call:
--    * products   — the first 16 catalog cards for the "all products" grid
--    * discounted — up to 12 cards with compare_at_price > price
--    * newest     — up to 12 cards ordered by created_at desc
--  All three use the same public card shape as storefront_catalog (no cost,
--  no phantom split, safe visibility rules). Empty arrays mean "hide the
--  section" on the client.
--
--  Additive, idempotent, one transaction. Rollback: 019_..._down.sql.
-- ==========================================================================

begin;

create or replace function public.storefront_home()
returns jsonb language sql stable security definer set search_path = public as $$
  with card as (
    select v.*,
           jsonb_build_object(
             'id', v.id, 'slug', v.slug, 'name', v.name, 'brand', v.brand,
             'price', v.price, 'compare_at', v.compare_at_price,
             'available', v.available, 'image', v.image,
             'short_description', v.short_description, 'categories', v.categories) as item
      from public.storefront_visible_products v
  )
  select jsonb_build_object(
    'categories', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', c.id, 'name', c.name, 'slug', c.slug,
                        'image', coalesce(nullif(c.image_path, ''), fb.image, ''),
                        'image_kind', case
                          when nullif(c.image_path, '') is not null then 'media'
                          when fb.image is not null then 'product'
                          else ''
                        end,
                        'icon', c.icon)
                        order by c.sort_order, c.name), '[]'::jsonb)
                     from public.categories c
                     left join lateral (
                       select v.image
                         from public.storefront_visible_products v
                         join public.product_categories pc on pc.product_id = v.id
                        where pc.category_id = c.id and coalesce(v.image, '') <> ''
                        order by v.sort_order, v.created_at desc
                        limit 1
                     ) fb on true
                     where c.active),
    'brands', public.storefront_brands(),
    'products', public.storefront_catalog(16, 0),
    'discounted', (
      select coalesce(jsonb_agg(d.item order by d.sort_order, d.created_at desc), '[]'::jsonb)
        from (
          select item, sort_order, created_at
            from card
           where compare_at_price is not null and compare_at_price > price
           order by sort_order, created_at desc
           limit 12
        ) d
    ),
    'newest', (
      select coalesce(jsonb_agg(n.item order by n.created_at desc, n.sort_order, n.id), '[]'::jsonb)
        from (
          select item, created_at, sort_order, id
            from card
           order by created_at desc, sort_order, id
           limit 12
        ) n
    ),
    'hero_interval', public.setting_int('storefront_hero_interval', 5),
    'hero_slides', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', s.id,
                        'desktop', s.desktop_path,
                        'mobile', s.mobile_path,
                        'cta_label', s.cta_label,
                        'cta_href', s.cta_href)
                        order by s.sort_order, s.created_at), '[]'::jsonb)
                     from public.storefront_hero_slides s
                     where s.enabled
                       and (s.desktop_path <> '' or s.mobile_path <> ''))
  );
$$;

revoke all on function public.storefront_home() from public, anon, authenticated, service_role;
grant execute on function public.storefront_home() to anon, authenticated, service_role;

notify pgrst, 'reload schema';

commit;
