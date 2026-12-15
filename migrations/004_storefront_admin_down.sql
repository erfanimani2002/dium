-- 004_storefront_admin_down.sql — rollback for 004 (drops the admin RPCs,
-- the public search and the product-media bucket). Destructive for media.
begin;

revoke all on function public.storefront_search(text, text, text, bigint, bigint, boolean, boolean, text, integer, integer) from anon, authenticated, service_role;
revoke all on function public.save_brand_storefront(uuid, jsonb) from authenticated;
revoke all on function public.set_product_categories(uuid, uuid[], uuid) from authenticated;
revoke all on function public.delete_category(uuid) from authenticated;
revoke all on function public.archive_category(uuid, boolean) from authenticated;
revoke all on function public.save_category(uuid, text, text, text, text, integer, boolean, text, text) from authenticated;
revoke all on function public.reorder_product_media(uuid, uuid[]) from authenticated;
revoke all on function public.remove_product_media(uuid) from authenticated;
revoke all on function public.add_product_media(uuid, text, text, text, integer) from authenticated;
revoke all on function public.set_product_visibility(uuid, boolean) from authenticated;
revoke all on function public.save_product_storefront(uuid, jsonb) from authenticated;

drop function if exists public.storefront_search(text, text, text, bigint, bigint, boolean, boolean, text, integer, integer);
drop function if exists public.save_brand_storefront(uuid, jsonb);
drop function if exists public.set_product_categories(uuid, uuid[], uuid);
drop function if exists public.delete_category(uuid);
drop function if exists public.archive_category(uuid, boolean);
drop function if exists public.save_category(uuid, text, text, text, text, integer, boolean, text, text);
drop function if exists public.reorder_product_media(uuid, uuid[]);
drop function if exists public.remove_product_media(uuid);
drop function if exists public.add_product_media(uuid, text, text, text, integer);
drop function if exists public.set_product_visibility(uuid, boolean);
drop function if exists public.save_product_storefront(uuid, jsonb);

do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    execute 'drop policy if exists dium_media_read on storage.objects';
    execute 'drop policy if exists dium_media_insert on storage.objects';
    execute 'drop policy if exists dium_media_update on storage.objects';
    execute 'drop policy if exists dium_media_delete on storage.objects';
    delete from storage.objects where bucket_id = 'product-media';
    delete from storage.buckets where id = 'product-media';
  end if;
exception when others then
  raise warning 'product-media storage rollback skipped: %', sqlerrm;
end $$;

notify pgrst, 'reload schema';
commit;