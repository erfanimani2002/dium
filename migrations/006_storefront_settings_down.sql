-- 006_storefront_settings_down.sql
begin;
revoke all on function public.storefront_settings() from anon, authenticated, service_role;
drop function if exists public.storefront_settings();
notify pgrst, 'reload schema';
commit;