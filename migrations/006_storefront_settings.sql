-- 006_storefront_settings.sql — the small public settings the cart/checkout
-- needs, without exposing the Manager's settings table.
begin;

create or replace function public.storefront_settings()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'post_fee', public.setting_int('post_fee', 190000)
  );
$$;

revoke all on function public.storefront_settings() from public, anon, authenticated, service_role;
grant execute on function public.storefront_settings() to anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;