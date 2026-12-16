-- 007_storefront_checkout_down.sql — emergency rollback (drops the checkout
-- sidecars and restores the pre-007 cancel_order / set_setting / settings RPC).
begin;

revoke all on function public.expire_storefront_orders() from service_role;
revoke all on function public.admin_review_receipt(uuid, boolean, text) from authenticated;
revoke all on function public.admin_pending_payments() from authenticated;
revoke all on function public.storefront_submit_receipt(text, text, text, text, text) from anon, authenticated, service_role;
revoke all on function public.storefront_order_summary(text, text) from anon, authenticated, service_role;
revoke all on function public.storefront_place_order(jsonb, text, text, text, text, text, text, text, text, boolean) from anon, authenticated, service_role;

drop function if exists public.expire_storefront_orders();
drop function if exists public.admin_review_receipt(uuid, boolean, text);
drop function if exists public.admin_pending_payments();
drop function if exists public.storefront_submit_receipt(text, text, text, text, text);
drop function if exists public.storefront_order_summary(text, text);
drop function if exists public.storefront_place_order(jsonb, text, text, text, text, text, text, text, text, boolean);
drop function if exists public.cancel_order_internal(uuid);

-- restore the original cancel_order (pre-007)
create or replace function public.cancel_order(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o record; it record;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'سفارش پیدا نشد'; end if;
  if o.status = 'cancelled' then return; end if;
  if o.status in ('shipped', 'delivered') then
    raise exception 'این سفارش ارسال شده و قابل لغو نیست؛ برای پیگیری سنجاق کنید';
  end if;
  if not o.stock_restored then
    for it in
      select (e->>'product_id')::uuid as pid,
             nullif(e->>'variant_id', '')::uuid as vid,
             (e->>'qty')::integer as qty
        from jsonb_array_elements(o.items) as e
    loop
      if exists (select 1 from public.products where id = it.pid) then
        perform public.apply_stock_delta(it.pid, it.vid, it.qty, 'cancel_restore', o.id, null, 'لغو سفارش');
      end if;
    end loop;
  end if;
  update public.orders
     set status = 'cancelled', stock_restored = true, last_actor = auth.uid(),
         status_history = status_history || public.order_history_entry('cancelled', null)
   where id = p_order_id;
end;
$$;

-- restore the pre-007 settings RPCs
create or replace function public.storefront_settings()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('post_fee', public.setting_int('post_fee', 190000));
$$;

do $$ declare r record; begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    for r in select jobid from cron.job where jobname = 'dium-storefront-expiry' loop
      perform cron.unschedule(r.jobid);
    end loop;
  end if;
exception when others then null; end $$;

do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    execute 'drop policy if exists dium_receipts_read on storage.objects';
    delete from storage.objects where bucket_id = 'order-receipts';
    delete from storage.buckets where id = 'order-receipts';
  end if;
exception when others then null; end $$;

drop table if exists public.order_receipts;
drop table if exists public.order_payments;
drop table if exists public.order_storefront;
drop table if exists public.storefront_attempts;

delete from public.settings where key in ('storefront_bank_name', 'storefront_card_number', 'storefront_card_holder');

notify pgrst, 'reload schema';
commit;