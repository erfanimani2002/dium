#!/usr/bin/env node
/* tools/run-sql-tests.mjs — runs setup.sql + every tests/*.sql on PGlite.
   Each test file runs inside BEGIN/ROLLBACK so suites never see each other.
   The harness fakes the Supabase auth surface (auth.uid(), roles, storage)
   so the same setup.sql works here and on the real project.

   Usage: node tools/run-sql-tests.mjs [--verbose]
   Dev dependency: npm install --no-save @electric-sql/pglite
*/
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const require = createRequire(import.meta.url);
const Calc = require('../site/calc.js');
const Brands = require('../site/brands.js');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const verbose = process.argv.includes('--verbose');
const ADMIN = '11111111-1111-1111-1111-111111111111';
const OUTSIDER = '22222222-2222-2222-2222-222222222222';

const db = new PGlite({ extensions: { pgcrypto } });

// Mirrors Supabase: pgcrypto lives in the `extensions` schema and the
// anon/authenticated/service_role roles get EXECUTE on new functions by
// default. setup.sql must revoke that again before granting its RPCs.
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
-- Supabase also grants ALL on new tables/sequences by default. Mirror it so
-- setup.sql's REVOKE/GRANT block is actually exercised (tests/rls.sql).
alter default privileges in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public
  grant all on sequences to anon, authenticated, service_role;
insert into auth.users (id, email) values ('${ADMIN}', 'owner@example.com')
  on conflict (id) do nothing;
insert into auth.users (id, email) values ('${OUTSIDER}', 'outsider@example.com')
  on conflict (id) do nothing;
`;

async function login(uid) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
}
async function logout() {
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
}

function read(file) { return readFileSync(join(ROOT, file), 'utf8'); }

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m'}  ${name}${detail && !ok ? '\n      ' + detail : ''}`);
}

await db.exec(BOOTSTRAP);
await logout();

// setup.sql must apply twice
try {
  await db.exec(read('setup.sql'));
  record('setup.sql applies', true);
} catch (e) {
  record('setup.sql applies', false, e.message);
  console.log(e);
  process.exit(1);
}
try {
  await db.exec(read('setup.sql'));
  record('setup.sql applies twice (idempotent)', true);
} catch (e) {
  record('setup.sql applies twice (idempotent)', false, e.message);
}

// the single owner profile (soft-reset keeps profiles; a fresh project adds it)
await db.query(`insert into public.profiles (user_id, role) values ($1, 'admin')
                on conflict (user_id) do update set role = 'admin'`, [ADMIN]);

// seeded settings must be present
const keys = (await db.query(`select key from public.settings order by key`)).rows.map(r => r.key);
record('settings seeded', ['post_fee', 'rounding_step', 'snapp_multiplier'].every(k => keys.includes(k)),
  keys.join(', '));

// ---------------------------------------------------------------- parity ---
// calc.js and public.order_amounts must return identical integers for the
// same inputs (5,000 combinations, deterministic).
{
  const mults = [1.05, 1.1, 1.125, 1.15, 1.2, 1.25];
  let mismatches = 0, checked = 0, first = '';
  for (let i = 0; i < 8000; i++) {
    const sub = 1000 + ((i * 7919) % 3000000);
    const cogs = (i * 3571) % 2000000;
    const discount = (i * 13) % Math.min(200000, sub);
    const method = ['cash', 'snapp', 'mixed'][i % 3];
    const shipFee = (i % 2) ? 190000 : 0;
    const shipPay = ((i >> 1) % 2) ? 'snapp' : 'cash';
    const mult = mults[i % mults.length];
    const step = (i % 4 === 0) ? 1000 : 5000;
    const net = sub - discount;
    let snappPart = null, cashPart = null;

    if (method === 'mixed') {
      if (net < 2) continue;
      cashPart = 1 + ((i * 1237) % (net - 1));
      if (cashPart >= net) continue;
      snappPart = Calc.expectedSnappPart(net, cashPart, mult);
    }

    // the discount is folded into net; SQL order_amounts receives net only
    let expected;
    try {
      expected = Calc.calcOrder({
        items: [{ qty: 1, sale: net, cost: cogs }],
        discount: 0,
        shipping_method: shipFee ? 'post' : 'courier',
        payment_method: method,
        shipping_payment_method: shipPay,
        post_fee: 190000, snapp_multiplier: mult, rounding_step: step,
        snapp_part: snappPart, cash_part: cashPart, fee_in_snapp: true,
      });
    } catch (e) { continue; }

    const r = await db.query(
      `select * from public.order_amounts($1::bigint,$2::bigint,$3::bigint,$4::bigint,
        $5::text,$6::bigint,$7::bigint,$8::numeric,$9::bigint,$10::text)`,
      [net, cogs, 0, shipFee, method, snappPart, cashPart, mult, step, shipPay]);
    const row = r.rows[0];
    checked++;
    const same = Number(row.o_net) === expected.net
      && Number(row.o_total) === expected.total
      && Number(row.o_payout) === expected.payout
      && Number(row.o_profit) === expected.profit
      && Number(row.o_snapp_charge) === expected.snapp_charge
      && Number(row.o_cash_charge) === expected.cash_charge
      && Number(row.o_snapp_deposit) === expected.snapp_deposit
      && Number(row.o_snapp_fee) === expected.snapp_fee
      && Number(row.o_snapp_part) === expected.snapp_part;
    if (!same) {
      mismatches++;
      if (!first) {
        first = `case ${i}: JS ${JSON.stringify({ net: expected.net, total: expected.total,
          payout: expected.payout, deposit: expected.snapp_deposit, fee: expected.snapp_fee })}
          SQL ${JSON.stringify(row)}`;
      }
    }
    const inv = Number(row.o_snapp_charge) + Number(row.o_cash_charge) === Number(row.o_total)
      && Number(row.o_snapp_deposit) + Number(row.o_cash_charge) === Number(row.o_payout)
      && Number(row.o_profit) + cogs === Number(row.o_net)
      && Number(row.o_total) >= Number(row.o_payout)
      && Number(row.o_snapp_fee) >= 0
      && Number(row.o_total) === Number(row.o_payout) + Number(row.o_snapp_fee)
      && Number(row.o_snapp_charge) === Number(row.o_snapp_deposit) + Number(row.o_snapp_fee);
    if (!inv) mismatches++;
  }
  record(`calc.js ↔ order_amounts parity (${checked} cases)`, mismatches === 0,
    `${mismatches} mismatches${first ? ' — ' + first : ''}`);
}

// explicit tiny-order parity, including the reported net=1976 case
{
  const cases = [
    { net: 1976, cogs: 1000, ship: 190000, method: 'snapp', shipPay: 'cash', mult: 1.15, step: 5000 },
    { net: 1976, cogs: 1000, ship: 190000, method: 'snapp', shipPay: 'snapp', mult: 1.15, step: 5000 },
    { net: 650000, cogs: 500000, ship: 190000, method: 'snapp', shipPay: 'cash', mult: 1.15, step: 5000 },
    { net: 400, cogs: 100, ship: 0, method: 'mixed', shipPay: 'cash', mult: 1.15, step: 5000,
      cashPart: 0, snappPart: 1000 },
  ];
  let bad = 0, first = '';
  for (const c of cases) {
    const expected = Calc.calcOrder({
      items: [{ qty: 1, sale: c.net, cost: c.cogs }], discount: 0,
      shipping_method: c.ship ? 'post' : 'courier', payment_method: c.method,
      shipping_payment_method: c.shipPay, post_fee: 190000,
      snapp_multiplier: c.mult, rounding_step: c.step,
      snapp_part: c.snappPart ?? null, cash_part: c.cashPart ?? null, fee_in_snapp: true,
    });
    const r = await db.query(
      `select * from public.order_amounts($1::bigint,$2::bigint,$3::bigint,$4::bigint,
        $5::text,$6::bigint,$7::bigint,$8::numeric,$9::bigint,$10::text)`,
      [c.net, c.cogs, 0, c.ship, c.method, c.snappPart ?? null, c.cashPart ?? null, c.mult, c.step, c.shipPay]);
    const row = r.rows[0];
    const same = Number(row.o_total) === expected.total
      && Number(row.o_payout) === expected.payout
      && Number(row.o_snapp_fee) === expected.snapp_fee
      && Number(row.o_snapp_charge) === expected.snapp_charge
      && Number(row.o_cash_charge) === expected.cash_charge
      && Number(row.o_snapp_deposit) === expected.snapp_deposit
      && Number(row.o_profit) === expected.profit;
    if (!same) { bad++; first = JSON.stringify({ c, js: expected, sql: row }); }
  }
  record('tiny-case parity (4 hand-picked cases)', bad === 0,
    `${bad} mismatches${first ? ' — ' + first : ''}`);
}

// exact rounding parity (Snapp): SQL round_to_step vs Calc.snappRound
{
  let bad = 0, n = 0;
  for (const mult of [1.05, 1.1, 1.125, 1.15, 1.2, 1.25]) {
    for (const step of [1000, 5000]) {
      const r = await db.query(
        `select x, public.round_to_step(x * $1::numeric, $2::bigint) as y
           from generate_series(1, 1500) x`, [mult, step]);
      for (const row of r.rows) {
        n++;
        const js = Calc.snappRound(Number(row.x), mult, step);
        if (Number(row.y) !== js) {
          bad++;
          if (bad < 4) console.log(`      rounding mismatch x=${row.x} mult=${mult} step=${step}: SQL ${row.y} JS ${js}`);
        }
      }
    }
  }
  record(`rounding parity (${n} points)`, bad === 0, bad + ' mismatches');
}

// brand_name_key: the SQL normalizer and brands.js must agree exactly
{
  const inputs = [
    'شارلوت', '  شارلوت ', 'شار\u200Cلوت', 'شـارلوت', 'شَارلوت',
    'كرم مرطوب', 'کرم مرطوب', 'CHARLOTTE', 'Charlotte', '۱۲۳', '١٢٣', '123',
    'لورآل پاریس', 'a\u00A0b', '', '   ', 'اِی\u200Cبی', '١٢٣٤٥٦٧٨٩٠',
    'میک\u200Dآپ', 'N°5', 'شارلوت ۲', 'شارلوت\t۲',
  ];
  let bad = 0, first = '';
  for (const input of inputs) {
    const r = await db.query('select public.brand_name_key($1) as k', [input]);
    const sqlKey = r.rows[0].k;
    const jsKey = Brands.nameKey(input);
    if (sqlKey !== jsKey) {
      bad++;
      if (!first) first = `${JSON.stringify(input)}: SQL ${JSON.stringify(sqlKey)} JS ${JSON.stringify(jsKey)}`;
    }
  }
  record(`brand_name_key SQL ↔ JS parity (${inputs.length} inputs)`, bad === 0,
    `${bad} mismatches${first ? ' — ' + first : ''}`);
}

const files = readdirSync(join(ROOT, 'tests'))
  .filter((f) => f.endsWith('.sql'))
  .sort();

for (const file of files) {
  await logout();
  await db.exec('begin');
  try {
    await db.exec(read(`tests/${file}`));
    await db.exec('rollback');
    record(`tests/${file}`, true);
  } catch (e) {
    try { await db.exec('rollback'); } catch { /* already aborted */ }
    record(`tests/${file}`, false, e.message);
    if (verbose) console.log(e);
  }
}

// soft reset wipes business objects, keeps the owner and the notification
// tables, and setup.sql can immediately rebuild everything.
try {
  const reset = read('soft-reset.sql')
    .replace('confirm_data_loss boolean := false', 'confirm_data_loss boolean := true');
  await db.exec(reset);
  const gone = await db.query(`select to_regclass('public.orders') as o`);
  await db.exec(read('setup.sql'));
  const built = await db.query(`
    select (select count(*) from public.settings)::int as settings,
           (select count(*) from public.profiles where role = 'admin')::int as admins,
           (select count(*) from public.orders)::int as orders`);
  const b = built.rows[0];
  record('soft-reset.sql + setup.sql rebuild',
    gone.rows[0].o === null && b.settings > 0 && b.admins > 0 && b.orders === 0,
    JSON.stringify({ gone: gone.rows[0].o, ...b }));
} catch (e) {
  record('soft-reset.sql + setup.sql rebuild', false, e.message);
  if (verbose) console.log(e);
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
await db.close();
process.exit(failed ? 1 : 0);
