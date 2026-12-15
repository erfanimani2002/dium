-- 002_storefront_foundation_down.sql — rollback for 002 (destructive: drops the
-- storefront sidecar data). Run only to undo the foundation migration.
begin;

revoke all on function public.storefront_home()              from anon, authenticated, service_role;
revoke all on function public.storefront_category(text)      from anon, authenticated, service_role;
revoke all on function public.storefront_brand(text)         from anon, authenticated, service_role;
revoke all on function public.storefront_brands()            from anon, authenticated, service_role;
revoke all on function public.storefront_product(text)       from anon, authenticated, service_role;
revoke all on function public.storefront_catalog(int, int)   from anon, authenticated, service_role;

drop function if exists public.storefront_home();
drop function if exists public.storefront_category(text);
drop function if exists public.storefront_brand(text);
drop function if exists public.storefront_brands();
drop function if exists public.storefront_product(text);
drop function if exists public.storefront_catalog(int, int);

drop view if exists public.storefront_visible_products;
drop table if exists public.product_media;
drop table if exists public.product_categories;
drop table if exists public.product_storefront;
drop table if exists public.brand_storefront;
drop table if exists public.categories;

alter table public.product_variants drop column if exists swatch_color;
alter table public.product_variants drop column if exists swatch_image_path;

notify pgrst, 'reload schema';
commit;