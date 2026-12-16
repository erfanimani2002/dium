-- 010_storefront_order_lookup_down.sql — drop the name+phone lookup.
begin;
revoke all on function public.storefront_order_lookup(text, text) from anon, authenticated, service_role;
drop function if exists public.storefront_order_lookup(text, text);
notify pgrst, 'reload schema';
commit;
