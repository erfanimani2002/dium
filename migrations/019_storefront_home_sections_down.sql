-- ==========================================================================
--  019_storefront_home_sections_down.sql — rollback of Phase 4 home payload
--
--  Restores the pre-019 storefront_home() (12 catalog products, no discounted
--  or newest arrays). The storefront falls back safely when those fields are
--  absent.
-- ==========================================================================

begin;

create or replace function public.storefront_home()
returns jsonb language sql stable security definer set search_path = public as $$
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
    'products', public.storefront_catalog(12, 0),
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
