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

do $$
declare
  -- change this to true only when you have exported the data you need
  confirm_data_loss boolean := false;
begin
  perform public.assert_soft_reset_allowed(confirm_data_loss);
end $$;

-- the old cron job is replaced by setup.sql
do $$
declare r record;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    for r in select jobid from cron.job
              where jobname in ('delsana-notify', 'dium-notify', 'dium-reminder') loop
      perform cron.unschedule(r.jobid);
    end loop;
  end if;
exception when others then
  raise warning 'cron unschedule skipped: %', sqlerrm;
end $$;

-- business tables only (the notification tables and profiles stay)
drop table if exists public.order_returns cascade;
drop table if exists public.orders cascade;
drop table if exists public.stock_movements cascade;
drop table if exists public.product_variants cascade;
drop table if exists public.products cascade;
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

-- the single owner keeps the only role, and stays logged in
update public.profiles set role = 'admin' where role is distinct from 'admin';

commit;

notify pgrst, 'reload schema';
