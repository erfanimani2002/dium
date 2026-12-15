-- 003_harden_public_table_grants_down.sql — emergency rollback.
-- Restores the Supabase platform-default broad ACL (ALL to anon/authenticated/
-- service_role) that existed before 003. RLS remains enabled throughout.
begin;

grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;