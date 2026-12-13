#!/usr/bin/env node
/* tools/upgrade-test.mjs — proves the soft reset upgrades a *real* (old) database.
 *
 * It loads the pre-dium schema with `git show cd1434d:setup.sql` (with and
 * without the legacy migration 015), runs `soft-reset.sql` UNMODIFIED, then the
 * current `setup.sql`, and checks the result. It also proves the soft reset
 * still refuses to drop business rows.
 *
 * The bootstrap mirrors Supabase: pgcrypto lives in the `extensions` schema and
 * anon/authenticated/service_role get EXECUTE on new functions by default.
 *
 * Run: node tools/upgrade-test.mjs
 * Dev dependency: npm install --no-save @electric-sql/pglite */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8');

const OLD_SETUP = execFileSync('git', ['show', 'cd1434d:setup.sql'], { cwd: ROOT }).toString('utf8');
const MIGRATION_015 = read('migrations/legacy/015_dium_owner_variants_inventory.sql');
const SOFT_RESET = read('soft-reset.sql');
const NEW_SETUP = read('setup.sql');

const ADMIN = '11111111-1111-1111-1111-111111111111';

const BOOTSTRAP = `
create schema if not exists auth;
create schema if not exists extensions;
create table if not exists auth.users (id uuid primary key, email text);
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key, name text, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create extension if not exists pgcrypto with schema extensions;
alter default privileges in schema public
  grant execute on functions to anon, authenticated, service_role;
insert into auth.users (id, email) values ('${ADMIN}', 'owner@example.com')
  on conflict (id) do nothing;
`;

async function freshDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(BOOTSTRAP);
  return db;
}

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? null : detail });
  console.log(`${ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m'}  ${name}${!ok && detail ? '\n      ' + detail : ''}`);
}

async function upgraded(label, withMigration) {
  const db = await freshDb();
  try {
    await db.exec(OLD_SETUP);
    await db.exec(`insert into public.profiles (user_id, role) values ('${ADMIN}', 'mahdi')
                   on conflict (user_id) do update set role = 'mahdi'`);
    if (withMigration) await db.exec(MIGRATION_015);
    await db.exec(SOFT_RESET);   // unmodified: confirm_data_loss stays false
    await db.exec(NEW_SETUP);
    const row = (await db.query(`
      select (select to_regclass('public.products')::text) as products_table,
             (select count(*) from public.settings)::int as settings,
             (select role from public.profiles where user_id = $1) as role,
             has_function_privilege('authenticated',
               'public.apply_stock_delta(uuid,uuid,integer,text,uuid,uuid,text)',
               'execute') as leaked_writer,
             (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname = 'assert_soft_reset_allowed')::int as guard
    `, [ADMIN])).rows[0];
    record(`${label}: soft-reset.sql (unmodified) then setup.sql succeeds`,
      row.products_table === 'products' && row.settings > 0 && row.role === 'admin' &&
        !row.leaked_writer && row.guard === 1,
      JSON.stringify(row));
  } catch (e) {
    record(`${label}: soft-reset.sql (unmodified) then setup.sql succeeds`, false, e.message);
  } finally {
    await db.close();
  }
}

async function refuses(label, withMigration) {
  const db = await freshDb();
  try {
    await db.exec(OLD_SETUP);
    if (withMigration) await db.exec(MIGRATION_015);
    // a single business row is enough to refuse the wipe
    await db.exec(`insert into public.products (name, base_price, hp, available)
                   values ('x', 1000, 100, true)`);
    let refused = false;
    let msg = '';
    try {
      await db.exec(SOFT_RESET);
    } catch (e) {
      refused = /soft reset refused/.test(e.message);
      msg = e.message.split('\n')[0];
    }
    record(`${label}: soft reset refuses while business rows exist`, refused, msg || 'soft reset did not refuse');
  } catch (e) {
    record(`${label}: soft reset refuses while business rows exist`, false, e.message);
  } finally {
    await db.close();
  }
}

await upgraded('old setup', false);
await upgraded('old setup + migration 015', true);
await refuses('old setup', false);
await refuses('old setup + migration 015', true);

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
