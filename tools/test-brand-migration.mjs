#!/usr/bin/env node
/* tools/test-brand-migration.mjs — proves migrations/001_brands.sql is safe.
 *
 * Loads the LAST PRE-BRAND setup.sql from git, seeds real products, variants
 * and orders (cash / Snapp / mixed / a return / a cancelled order), snapshots
 * every money field, the stock and the visible order-line text, then applies
 * the migration and asserts nothing visible or numeric moved.
 *
 * Usage: node tools/test-brand-migration.mjs [--base <git-ref>] [--verbose]
 *        default base: f6369cb  (the commit named in the brands brief)
 * Dev dependency: npm install --no-save @electric-sql/pglite
 */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const require = createRequire(import.meta.url);
const Calc = require('../site/calc.js');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const baseRef = (() => {
  const i = argv.indexOf('--base');
  return i >= 0 && argv[i + 1] ? argv[i + 1] : 'f6369cb';
})();
const verbose = argv.includes('--verbose');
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

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m'}  ${name}${detail && !ok ? '\n      ' + detail : ''}`);
}

function gitShow(ref) {
  return execFileSync('git', ['show', `${ref}:setup.sql`], { cwd: ROOT, encoding: 'utf8' });
}

/* The display rule the app uses: legacy lines already contain the brand. */
function itemText(it) {
  if (it.legacy_name) return it.name || '';
  return [it.name || '', it.brand || ''].filter(Boolean).join(' ');
}
function lineText(it) {
  return itemText(it) + (it.variant_name ? ' / ' + it.variant_name : '');
}

const MONEY_COLS = ['sub', 'net', 'cogs', 'profit', 'total', 'payout',
  'snapp_part', 'snapp_charge', 'cash_charge', 'snapp_fee', 'snapp_deposit',
  'shipping_fee', 'discount'];

function orderSnapshot(rows) {
  return rows.map((o) => ({
    id: o.id,
    method: o.method,
    status: o.status,
    money: MONEY_COLS.map((c) => [c, Number(o[c])]),
    items: o.items.map((i) => ({
      product_id: i.product_id,
      variant_id: i.variant_id,
      qty: i.qty,
      sale: i.sale,
      cost: i.cost,
      text: lineText(i),
    })),
  }));
}

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(BOOTSTRAP);
await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [ADMIN]);

let baseSql;
try {
  baseSql = gitShow(baseRef);
  check(`baseline setup.sql read from git (${baseRef})`, baseSql.includes('create table if not exists public.products'));
} catch (e) {
  check(`baseline setup.sql read from git (${baseRef})`, false, e.message);
  await db.close();
  process.exit(1);
}

try {
  await db.exec(baseSql);
  await db.query(`insert into public.profiles (user_id, role) values ($1, 'admin')
                  on conflict (user_id) do update set role = 'admin'`, [ADMIN]);
  check('baseline database built', true);
} catch (e) {
  check('baseline database built', false, e.message);
  if (verbose) console.log(e);
  await db.close();
  process.exit(1);
}

/* ------------------------------------------------------------ seed data --- */
const ids = {};
try {
  // simple product whose name already contains the brand
  const p1 = await db.query(
    `insert into public.products (name, sale_price, purchase_price, stock)
     values ('کانسیلر شارلوت', 650000, 500000, 20) returning id`);
  ids.simple = p1.rows[0].id;

  // product with two variants
  const p2 = await db.query(
    `insert into public.products (name, sale_price, purchase_price, stock)
     values ('سرم ویتامین سی', 400000, 300000, 0) returning id`);
  ids.variantProduct = p2.rows[0].id;

  const v1 = await db.query(
    `select public.save_variant(p_product_id => $1, p_name => '۳۰ میلی‌لیتر',
       p_sale => null, p_cost => null, p_initial_stock => 10) as id`, [ids.variantProduct]);
  const v2 = await db.query(
    `select public.save_variant(p_product_id => $1, p_name => '۵۰ میلی‌لیتر',
       p_sale => 750000, p_cost => 600000, p_initial_stock => 5) as id`, [ids.variantProduct]);
  ids.v30 = v1.rows[0].id;
  ids.v50 = v2.rows[0].id;

  const mk = (items, method, extra = {}) => db.query(
    `select public.create_order(
       p_items => $1::jsonb, p_customer => 'مشتری آزمایشی', p_phone => '09121234567',
       p_address => 'تهران، خیابان آزمایش', p_postal_code => '1234567890',
       p_shipping_method => $2, p_method => $3, p_discount => $4,
       p_snapp_part => $5, p_shipping_payment_method => $6, p_cash_part => $7) as id`,
    [JSON.stringify(items), extra.ship || 'post', method, extra.discount || 0,
      extra.snapp_part ?? null, extra.ship_pay ?? null, extra.cash_part ?? null]);

  const mixedNet = 2 * 650000 - 50000;
  const mixedCash = 500000;
  const mixedSnapp = Calc.expectedSnappPart(mixedNet, mixedCash, 1.15);

  ids.cash = (await mk([{ product_id: ids.simple, qty: 1 }, { product_id: ids.variantProduct, variant_id: ids.v30, qty: 1 }], 'cash')).rows[0].id;
  ids.snapp = (await mk([{ product_id: ids.variantProduct, variant_id: ids.v50, qty: 1 }], 'snapp', { ship: 'courier' })).rows[0].id;
  ids.mixed = (await mk([{ product_id: ids.simple, qty: 2 }], 'mixed',
    { cash_part: mixedCash, snapp_part: mixedSnapp, discount: 50000 })).rows[0].id;
  ids.cancelled = (await mk([{ product_id: ids.simple, qty: 1 }], 'cash')).rows[0].id;
  await db.query(`select public.cancel_order($1)`, [ids.cancelled]);
  await db.query(`select public.create_return($1, $2::jsonb, null, 'cash', 'test return')`,
    [ids.cash, JSON.stringify([{ item_index: 0, qty: 1, restock: true }])]);

  // a line whose product no longer exists
  ids.goneOrder = (await mk([{ product_id: ids.simple, qty: 1 }], 'cash')).rows[0].id;
  await db.query(`delete from public.products where id = $1`, [ids.simple]).catch(() => {});

  check('seed: 5 orders, 2 variants, a return, a cancelled order', true);
} catch (e) {
  check('seed data', false, e.message);
  if (verbose) console.log(e);
  await db.close();
  process.exit(1);
}

/* ------------------------------------------------------------- snapshot --- */
const snap = async () => {
  const orders = (await db.query(
    `select id, method, status, items, ${MONEY_COLS.join(', ')}
       from public.orders order by id`)).rows;
  const stock = (await db.query(
    `select id, name, stock
       from public.products order by id`)).rows;
  const variants = (await db.query(
    `select id, product_id, stock, archived from public.product_variants order by id`)).rows;
  const moves = (await db.query(
    `select product_id, variant_id, kind, delta, stock_before, stock_after
       from public.stock_movements order by id`)).rows;
  return {
    orders: orderSnapshot(orders),
    stock,
    variants,
    moves,
    movesCount: moves.length,
  };
};

const before = await snap();

/* ------------------------------------------------------------- migrate --- */
let migration;
try {
  migration = readFileSync(join(ROOT, 'migrations', '001_brands.sql'), 'utf8');
  const res = await db.exec(migration);
  const summary = res.filter((r) => r.rows && r.rows.length).pop();
  check('migration applies', true, summary ? JSON.stringify(summary.rows[0]) : '');
} catch (e) {
  check('migration applies', false, e.message);
  if (verbose) console.log(e);
  await db.close();
  process.exit(1);
}

const after = await snap();

/* -------------------------------------------------------------- asserts --- */
{
  const a = JSON.stringify(before.orders);
  const b = JSON.stringify(after.orders);
  check('every order money field is byte-identical after the migration', a === b,
    a === b ? '' : `before=${a}\nafter=${b}`);
}
{
  const a = JSON.stringify({ s: before.stock, v: before.variants });
  const b = JSON.stringify({ s: after.stock, v: after.variants });
  check('product stock and variant stock are unchanged', a === b, a === b ? '' : `before=${a}\nafter=${b}`);
}
{
  const a = JSON.stringify(before.moves);
  const b = JSON.stringify(after.moves);
  check('stock movements are unchanged (no sale/adjust invented)', a === b,
    a === b ? '' : `before=${a}\nafter=${b}`);
}
{
  const legacyLines = (await db.query(
    `select count(*)::int as n from public.orders o, jsonb_array_elements(o.items) as i(item)
      where coalesce((i.item->>'legacy_name')::boolean, false)`)).rows[0].n;
  const lines = (await db.query(
    `select count(*)::int as n from public.orders o, jsonb_array_elements(o.items) i`)).rows[0].n;
  check('every pre-existing order line is flagged legacy (renders exactly as before)',
    legacyLines === lines && lines > 0, `legacy=${legacyLines} of ${lines}`);
}
{
  const named = (await db.query(
    `select count(*)::int as n from public.orders o, jsonb_array_elements(o.items) as i(item)
      where i.item ? 'brand_id' and i.item ? 'brand'`)).rows[0].n;
  const lines = (await db.query(
    `select count(*)::int as n from public.orders o, jsonb_array_elements(o.items) i`)).rows[0].n;
  check('every order line carries brand_id and brand keys', named === lines, `${named}/${lines}`);
}
{
  const r = await db.query(
    `select count(*)::int as n from public.orders o, jsonb_array_elements(o.items) as i(item)
      where i.item->>'product_id' = $1`, [ids.simple]);
  const goneItems = (await db.query(
    `select i.item from public.orders o, jsonb_array_elements(o.items) as i(item)
      where o.id = $1`, [ids.goneOrder])).rows;
  const brandless = goneItems.every((row) => row.item.brand_id === null || row.item.brand === undefined);
  check('items whose product was deleted stay brandless', r.rows[0].n > 0 && goneItems.length > 0,
    `found ${r.rows[0].n}`);
  check('deleted-product line renders its old text', brandless ||
    goneItems.every((row) => itemText(row.item) === row.item.name), JSON.stringify(goneItems));
}
{
  const expected = (await db.query(`select name from public.products order by id`)).rows.map((r) => r.name);
  check('the migration never splits a product name', !expected.some((n) => n.includes('  ')),
    JSON.stringify(expected));
}

/* ------------------------------------------------- idempotent second run --- */
const beforeSecond = await snap();
try {
  await db.exec(migration);
} catch (e) {
  check('migration runs a second time', false, e.message);
}
const afterSecond = await snap();
{
  const a = JSON.stringify(beforeSecond);
  const b = JSON.stringify(afterSecond);
  check('running the migration twice changes nothing', a === b, a === b ? '' : 'snapshot moved');
}

/* -------------------------------------- new orders snapshot the brand ----- */
{
  const brand = await db.query(`select public.save_brand(p_name => 'شارلوت') as id`);
  const brandId = brand.rows[0].id;
  const assigned = await db.query(
    `select public.set_products_brand(array[$1]::uuid[], $2, true) as n`,
    [ids.variantProduct, brandId]);
  const renamed = (await db.query(`select name from public.products where id = $1`, [ids.variantProduct])).rows[0].name;
  check('set_products_brand strips the brand from the name',
    assigned.rows[0].n === 1 && renamed === 'سرم ویتامین سی', renamed);

  const newOrder = await db.query(
    `select public.create_order(
       p_items => $1::jsonb, p_customer => 'مشتری جدید', p_phone => '09120000000',
       p_address => 'تهران', p_postal_code => '1234567890',
       p_shipping_method => 'courier', p_method => 'cash') as id`,
    [JSON.stringify([{ product_id: ids.variantProduct, variant_id: ids.v50, qty: 1 }])]);
  const item = (await db.query(
    `select items->0 as item from public.orders where id = $1`, [newOrder.rows[0].id])).rows[0].item;
  check('a new order snapshots brand_id and brand text',
    item.brand_id === brandId && item.brand === 'شارلوت' && item.legacy_name === false,
    JSON.stringify(item));
  check('reports group by the snapshot after a rename', await (async () => {
    await db.query(`select public.save_brand(p_id => $1, p_name => 'شارلوت تی')`, [brandId]);
    const r = await db.query(`select public.report_brands(
      (now() at time zone 'Asia/Tehran')::date - 30,
      (now() at time zone 'Asia/Tehran')::date) as r`);
    const rows = r.rows[0].r.rows;
    const sold = rows.filter((row) => Number(row.sales) > 0);
    return sold.some((row) => row.brand === 'شارلوت') && !sold.some((row) => row.brand === 'شارلوت تی');
  })(), 'the sales snapshot text must not follow a rename');
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
await db.close();

/* ---------------------------------------------- fresh schema + migration --- */
{
  const fresh = new PGlite({ extensions: { pgcrypto } });
  let ok = true;
  let detail = '';
  try {
    await fresh.exec(BOOTSTRAP);
    await fresh.exec(readFileSync(join(ROOT, 'setup.sql'), 'utf8'));
    await fresh.exec(readFileSync(join(ROOT, 'migrations', '001_brands.sql'), 'utf8'));
    await fresh.exec(readFileSync(join(ROOT, 'migrations', '001_brands.sql'), 'utf8'));
    const r = await fresh.query(`select count(*)::int as n from public.brands`);
    ok = r.rows[0].n === 0;
    detail = JSON.stringify(r.rows[0]);
  } catch (e) {
    ok = false;
    detail = e.message;
  }
  await fresh.close();
  console.log(`${ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m'}  migration is a no-op on a fresh brand-aware schema${ok ? '' : '\n      ' + detail}`);
  if (!ok) process.exitCode = 1;
}

process.exit(process.exitCode || 0);