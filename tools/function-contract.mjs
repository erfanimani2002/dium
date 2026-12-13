#!/usr/bin/env node
/* tools/function-contract.mjs — checks every database name the Edge Functions
 * use against setup.sql:
 *
 *   * every `.from('table')` exists and every referenced column exists;
 *   * every `.rpc('name', { p_… })` exists, its argument names are real
 *     parameters, and service_role (the client every function uses) may
 *     execute it.
 *
 * It runs setup.sql on PGlite, so the answer comes from the real schema.
 *
 * Run: node tools/function-contract.mjs
 * Dev dependency: npm install --no-save @electric-sql/pglite */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8');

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
`;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) out.push(full);
  }
  return out;
}

/** (table, lines before it) name references found in one TS file. */
function extract(text) {
  const froms = [];
  const re = /\.from\(\s*['"]([a-z_]+)['"]\s*\)/g;
  let m;
  while ((m = re.exec(text))) froms.push({ table: m[1], index: m.index });
  const tableAt = (i) => {
    let t = null;
    for (const f of froms) { if (f.index < i) t = f.table; else break; }
    return t;
  };

  const tables = new Set(froms.map((f) => f.table));
  const cols = [];
  const rpcs = [];

  const push = (index, col) => {
    const t = tableAt(index);
    if (t && col && col !== '*') cols.push({ table: t, col });
  };

  let sel;
  const selRe = /\.select\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((sel = selRe.exec(text))) {
    for (const c of sel[1].split(',')) {
      const name = c.trim().replace(/::.*$/, '');
      if (name) push(sel.index, name);
    }
  }

  const filterRe = /\.(?:eq|neq|in)\(\s*['"]([a-z_]+)['"]/g;
  while ((sel = filterRe.exec(text))) push(sel.index, sel[1]);

  const writeRe = /\.(?:update|upsert|insert)\(\s*\{([^}]*)\}/g;
  while ((sel = writeRe.exec(text))) {
    const keyRe = /([a-z_][a-z0-9_]*)\s*:/g;
    let k;
    while ((k = keyRe.exec(sel[1]))) push(sel.index, k[1]);
  }

  const rpcRe = /\.rpc\(\s*['"]([a-z_]+)['"]\s*(?:,\s*\{([^}]*)\})?/g;
  while ((sel = rpcRe.exec(text))) {
    const args = [];
    if (sel[2]) {
      const keyRe = /([a-z_][a-z0-9_]*)\s*:/g;
      let k;
      while ((k = keyRe.exec(sel[2]))) args.push(k[1]);
    }
    rpcs.push({ name: sel[1], args });
  }

  return { tables, cols, rpcs };
}

const files = walk(join(ROOT, 'supabase', 'functions'));
const tables = new Set();
const cols = [];
const rpcs = [];
for (const file of files) {
  const { tables: t, cols: c, rpcs: r } = extract(readFileSync(file, 'utf8'));
  for (const x of t) tables.add(x);
  for (const x of c) cols.push({ ...x, file });
  for (const x of r) rpcs.push({ ...x, file });
}

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(BOOTSTRAP);
await db.exec(read('setup.sql'));

const dbTables = new Set((await db.query(
  `select table_name from information_schema.tables where table_schema = 'public'`)).rows.map((r) => r.table_name));
const dbCols = new Set((await db.query(
  `select table_name, column_name from information_schema.columns where table_schema = 'public'`))
  .rows.map((r) => `${r.table_name}.${r.column_name}`));
const dbFns = (await db.query(`
  select p.oid, p.proname, p.oid::regprocedure::text as sig,
         coalesce(array_agg(a.proname order by a.proname) filter (where a.proname is not null), '{}') as params
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    left join unnest(p.proargnames) as a(proname) on true
   where n.nspname = 'public'
   group by p.oid, p.proname`)).rows;

const results = [];
const seenCols = new Set();
for (const { table, col, file } of cols) {
  const key = `${table}.${col}`;
  if (seenCols.has(key)) continue;
  seenCols.add(key);
  const ok = dbCols.has(key);
  if (!ok) results.push({ name: `column ${key}`, ok: false, detail: `used in ${file}` });
}
for (const table of tables) {
  const ok = dbTables.has(table);
  if (!ok) results.push({ name: `table ${table}`, ok: false, detail: 'missing from setup.sql' });
}
for (const { name, args, file } of rpcs) {
  const fn = dbFns.find((f) => f.proname === name);
  if (!fn) {
    results.push({ name: `rpc ${name}`, ok: false, detail: `missing from setup.sql (used in ${file})` });
    continue;
  }
  const params = new Set(fn.params);
  for (const arg of args) {
    if (!params.has(arg)) {
      results.push({ name: `rpc ${name} arg ${arg}`, ok: false, detail: `not a parameter (used in ${file})` });
    }
  }
  const canExec = (await db.query(
    `select has_function_privilege('service_role', $1::oid, 'EXECUTE') as ok`, [fn.oid])).rows[0].ok;
  if (!canExec) {
    results.push({ name: `rpc ${name} execute (service_role)`, ok: false, detail: `${fn.sig} (used in ${file})` });
  }
}

const checked = tables.size + seenCols.size + rpcs.length;
const failed = results.filter((r) => !r.ok);
console.log(`function contract: ${tables.size} tables, ${seenCols.size} columns, ${rpcs.length} RPCs checked`);
for (const r of failed) console.log(`\x1b[31mFAIL\x1b[0m  ${r.name} — ${r.detail}`);
if (!failed.length) console.log('\x1b[32mALL PASSED\x1b[0m — every table, column and RPC exists and is executable by service_role');
await db.close();
process.exit(failed.length ? 1 : 0);
