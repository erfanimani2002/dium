-- ==========================================================================
--  003_harden_public_table_grants.sql — restore the intended table ACL
--
--  Supabase grants ALL on new public tables/sequences to anon, authenticated
--  and service_role by default. setup.sql only ADDS `select` to authenticated;
--  it never removed the platform's broad grants, so the live project has:
--    anon          -> ALL on the core tables (RLS blocks rows, but the grant
--                     also includes TRUNCATE, which is not RLS-gated)
--    authenticated -> ALL (writes are RLS-denied, but the grant is broader
--                     than the security-definer-RPC design)
--
--  This migration keeps the design's real surface:
--    anon          -> no table or sequence privileges (RPCs only)
--    authenticated -> SELECT only (all writes go through security-definer RPCs)
--    service_role  -> unchanged (the backend)
--
--  RLS stays enabled on every table. Rollback: 003_..._down.sql.
-- ==========================================================================

begin;

revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate, references, trigger
  on all tables in schema public from authenticated;
revoke all on all sequences in schema public from anon, authenticated;

notify pgrst, 'reload schema';

commit;