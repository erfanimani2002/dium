-- ==========================================================================
--  dium manager — soft-reset.sql
--
--  Deletes all business data and rebuilds nothing. Run `setup.sql` right
--  after it to get a clean, working database.
--
--  KEPT on purpose:
--    * auth.users and public.profiles (you stay logged in)
--    * app_private.config (Telegram/webhook secrets and URLs)
--    * outbox, telegram_links, telegram_chats, push_subscriptions,
--      track_attempts (only pending outbox rows are deleted)
--    * the extensions (pg_net, pg_cron, pgcrypto) and the Edge Functions
--
--  REFUSES to wipe rows unless the explicit flag below is true.
-- ==========================================================================

begin;

-- self-contained safety gate: only wipe rows when confirm_data_loss is true
-- (this file is run on databases that predate public.assert_soft_reset_allowed)
do $$
declare
  -- change this to true only when you have exported the data you need
  confirm_data_loss boolean := false;
  v_orders bigint := 0;
  v_products bigint := 0;
  v_brands bigint := 0;
  v_audit bigint := 0;
begin
  begin
    select count(*) into v_orders from public.orders;
  exception when undefined_table then v_orders := 0; end;
  begin
    select count(*) into v_products from public.products;
  exception when undefined_table then v_products := 0; end;
  begin
    select count(*) into v_brands from public.brands;
  exception when undefined_table then v_brands := 0; end;
  begin
    select count(*) into v_audit from public.audit_log;
  exception when undefined_table then v_audit := 0; end;
  if not confirm_data_loss and (v_orders + v_products + v_brands + v_audit) > 0 then
    raise exception 'soft reset refused: business rows exist (orders=%, products=%, brands=%, audit=%). Export CSV first, then set confirm_data_loss = true.',
      v_orders, v_products, v_brands, v_audit;
  end if;
end $$;

-- the old cron jobs are replaced by setup.sql
do $$
declare r record;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    for r in select jobid from cron.job
              where jobname in ('delsana-notify', 'delsana-tracking-reminder',
                                'dium-notify', 'dium-reminder') loop
      perform cron.unschedule(r.jobid);
    end loop;
  end if;
exception when others then
  raise warning 'cron unschedule skipped: %', sqlerrm;
end $$;

-- business tables only (the notification tables and profiles stay)
drop table if exists public.product_media cascade;
drop table if exists public.product_categories cascade;
drop table if exists public.product_storefront cascade;
drop table if exists public.brand_storefront cascade;
drop table if exists public.categories cascade;
drop table if exists public.order_returns cascade;
drop table if exists public.orders cascade;
drop table if exists public.stock_movements cascade;
drop table if exists public.product_variants cascade;
drop table if exists public.products cascade;
drop table if exists public.brands cascade;
drop table if exists public.expenses cascade;
drop table if exists public.audit_log cascade;
drop table if exists public.settings cascade;
-- legacy objects, if this database still has them
drop table if exists public.page_claim_allocations cascade;
drop table if exists public.page_claim_receipts cascade;

-- nothing is left in the queue; an unfinished notification must not fire
delete from public.outbox where processed_at is null;

-- drop the application functions and their triggers/policies
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
  loop
    execute 'drop function if exists ' || r.sig || ' cascade';
  end loop;
end $$;

-- product photos belonged to the deleted catalog
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    delete from storage.objects where bucket_id = 'product-photos';
  end if;
exception when others then
  raise warning 'photo cleanup skipped: %', sqlerrm;
end $$;

-- the single owner keeps the only role, and stays logged in.
-- migration 015 may have left a profiles_role_check that only allows 'owner',
-- so drop it before rewriting the role; setup.sql re-adds the 'admin' check.
alter table public.profiles drop constraint if exists profiles_role_check;
update public.profiles set role = 'admin' where role is distinct from 'admin';

commit;

notify pgrst, 'reload schema';
