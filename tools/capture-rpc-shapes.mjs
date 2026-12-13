#!/usr/bin/env node
/* tools/capture-rpc-shapes.mjs — captures the exact shapes the app receives
   from Postgres. It runs setup.sql on PGlite, seeds a small deterministic
   dataset, calls every read RPC the screens use, and writes the raw results to
   tools/fixtures/rpc-shapes.json.

   The browser smoke test loads that file and builds its mock DB from it, so the
   mock can never drift from the real column names or JSON keys.

   Usage: node tools/capture-rpc-shapes.mjs
   Dev dependency: npm install --no-save @electric-sql/pglite */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ADMIN = '11111111-1111-1111-1111-111111111111';
const P1 = '11111111-0000-0000-0000-000000000001';
const P2 = '11111111-0000-0000-0000-000000000002';
const V2A = '11111111-0000-0000-0000-00000000000a';
const V2B = '11111111-0000-0000-0000-00000000000b';

const BOOTSTRAP = `
create schema if not exists auth;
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
`;

const read = (file) => readFileSync(join(ROOT, file), 'utf8');

/* mirrors db.js loadSettings: the client parses the settings rows itself */
function parseSettings(rows) {
  const s = {
    post_fee: 190000, snapp_multiplier: 1.15, rounding_step: 5000,
    telegram_paused: false, allow_negative_stock: false, low_stock_threshold: 3,
    expense_categories: ['بسته‌بندی', 'پست', 'تبلیغات', 'حقوق', 'سایر']
  };
  rows.forEach((row) => {
    const v = row.value;
    if (row.key === 'post_fee' || row.key === 'rounding_step' || row.key === 'low_stock_threshold') {
      const n = Number(v);
      if (isFinite(n) && n >= 0) s[row.key] = Math.floor(n);
    } else if (row.key === 'snapp_multiplier') {
      const m = Number(v);
      if (isFinite(m) && m > 0) s.snapp_multiplier = m;
    } else if (row.key === 'telegram_paused' || row.key === 'allow_negative_stock') {
      s[row.key] = v === '1' || v === 'true';
    } else if (row.key === 'expense_categories') {
      try { const arr = JSON.parse(v); if (Array.isArray(arr)) s.expense_categories = arr.map(String); }
      catch (e) { /* keep defaults */ }
    }
  });
  return s;
}

function keys(rows) {
  const out = [];
  rows.forEach((r) => Object.keys(r).forEach((k) => { if (!out.includes(k)) out.push(k); }));
  return out;
}

const db = new PGlite();
await db.exec(BOOTSTRAP);
await db.exec(read('setup.sql'));
await db.query(`insert into auth.users (id, email) values ($1, 'owner@dium.test')`, [ADMIN]);
await db.query(`insert into public.profiles (user_id, role) values ($1, 'admin')`, [ADMIN]);
await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [ADMIN]);

/* deterministic catalog: fixed UUIDs so the smoke test can address rows */
await db.exec(`
insert into public.products (id, name, photo_path, sale_price, purchase_price, stock, sort_order) values
  ('${P1}', 'کرم مرطوب‌کننده', '', 650000, 500000, 8, 0),
  ('${P2}', 'سرم ویتامین سی', '', 200000, 150000, 9, 1);
insert into public.product_variants (id, product_id, name, sale_price, purchase_price, stock, sort_order) values
  ('${V2A}', '${P2}', '۳۰ میلی‌لیتر', null, null, 5, 0),
  ('${V2B}', '${P2}', '۵۰ میلی‌لیتر', 260000, 190000, 4, 1);
`);

const one = async (sql, params) => (await db.query(sql, params)).rows[0];

/* three orders, one mixed, one with a later tracking code */
const O1 = (await one(
  `select public.create_order($1::jsonb, 'مشتری یک', '09120000001', 'تهران، خیابان اول',
     '1234567890', 'post', 'cash') as id`,
  [JSON.stringify([{ product_id: P1, qty: 1 }])])).id;
const O2 = (await one(
  `select public.create_order($1::jsonb, 'مشتری دو', '09120000002', 'کرج، خیابان دوم',
     '1234567891', 'courier', 'mixed', 0, null, null, 276000, 'cash', 160000, 1.15) as id`,
  [JSON.stringify([{ product_id: P2, variant_id: V2A, qty: 2 }])])).id;
const O3 = (await one(
  `select public.create_order($1::jsonb, 'مشتری سه', '09120000003', 'اصفهان، خیابان سوم',
     '1234567892', 'courier', 'cash') as id`,
  [JSON.stringify([{ product_id: P2, variant_id: V2A, qty: 1 }])])).id;
await db.query(`select public.set_tracking($1, '1234567890123')`, [O2]);

/* one cancelled order so the history has a cancel_restore movement */
const O4 = (await one(
  `select public.create_order($1::jsonb, 'مشتری سه', '09120000003', 'اصفهان، خیابان سوم',
     '1234567892', 'courier', 'cash') as id`,
  [JSON.stringify([{ product_id: P1, qty: 1 }])])).id;
await db.query(`select public.cancel_order($1)`, [O4]);

/* a restocked return */
await db.query(
  `select public.create_return($1, $2::jsonb, null, 'cash', 'مرجوعی آزمایشی')`,
  [O3, JSON.stringify([{ item_index: 0, qty: 1, restock: true }])]);

/* stocktake + a batch of manual movements so the history needs paging */
const p1Stock = Number((await one(`select stock from public.products where id = $1`, [P1])).stock);
await db.query(`select public.stocktake_items($1::jsonb)`,
  [JSON.stringify([{ product_id: P1, counted: p1Stock + 2 }])]);
for (let i = 1; i <= 55; i++) {
  await db.query(`select public.adjust_stock($1, null, 'in', 1, $2)`, [P1, 'ورود آزمایشی ' + i]);
}
await db.query(`select public.adjust_stock($1, null, 'out', 1, 'خروج آزمایشی')`, [P1]);

/* an expense */
await db.query(`select public.add_expense($1, $2, 'تبلیغات', 'کمپین آزمایشی')`, ['2026-12-01', 50000]);

/* an admin edit writes an audit row */
await db.query(`select public.admin_update_order($1, $2::jsonb)`,
  [O1, JSON.stringify({ note: 'ویرایش آزمایشی' })]);

/* ------------------------------------------------------------- capture --- */
const rpc = {};
async function captureRpc(key, fn) {
  rpc[key] = await fn();
}
await captureRpc('list_customers', async () => (await one(`select public.list_customers() as d`)).d);
await captureRpc('list_customers.spent', async () => (await one(`select public.list_customers('spent') as d`)).d);
await captureRpc('list_customers.orders', async () => (await one(`select public.list_customers('orders') as d`)).d);
await captureRpc('list_customers.name', async () => (await one(`select public.list_customers('name') as d`)).d);
await captureRpc('report_summary', async () =>
  (await one(`select public.report_summary('2026-12-01', '2026-12-31') as d`)).d);
await captureRpc('report_series', async () =>
  (await one(`select public.report_series('2026-12-01', '2026-12-31', 'day') as d`)).d);
await captureRpc('report_products', async () =>
  (await one(`select public.report_products('2026-12-01', '2026-12-31') as d`)).d);
await captureRpc('report_payment_split', async () =>
  (await one(`select public.report_payment_split('2026-12-01', '2026-12-31') as d`)).d);
await captureRpc('report_expenses', async () =>
  (await one(`select public.report_expenses('2026-12-01', '2026-12-31') as d`)).d);
await captureRpc('report_receivables', async () => (await one(`select public.report_receivables() as d`)).d);
await captureRpc('report_inventory', async () => (await one(`select public.report_inventory() as d`)).d);
await captureRpc('my_notification_status', async () => (await one(`select public.my_notification_status() as d`)).d);
await captureRpc('admin_list_audit', async () => (await one(`select public.admin_list_audit(50) as d`)).d);

const TABLES = ['products', 'product_variants', 'orders', 'order_returns',
  'stock_movements', 'expenses', 'settings', 'profiles', 'audit_log'];
const tables = {};
for (const table of TABLES) {
  const r = await db.query(`select to_jsonb(x) as row from (select * from public.${table} order by 1) x`);
  tables[table] = r.rows.map((row) => row.row);
}

const fixture = {
  generated_at: new Date().toISOString(),
  ids: { p1: P1, p2: P2, v2a: V2A, v2b: V2B, o1: O1, o2: O2, o3: O3 },
  rpc,
  tables,
  derived: { settings: parseSettings(tables.settings) }
};

mkdirSync(join(ROOT, 'tools', 'fixtures'), { recursive: true });
const out = join(ROOT, 'tools', 'fixtures', 'rpc-shapes.json');
writeFileSync(out, JSON.stringify(fixture, null, 2) + '\n', 'utf8');

console.log('captured ' + Object.keys(rpc).length + ' RPC results and ' + TABLES.length + ' table shapes');
for (const table of TABLES) {
  console.log('  table ' + table + ' (' + tables[table].length + ' rows): ' + keys(tables[table]).join(', '));
}
for (const key of Object.keys(rpc)) {
  const v = rpc[key];
  const sample = Array.isArray(v) ? (v[0] ? keys(v) : []) : Object.keys(v || {});
  console.log('  rpc ' + key + ': ' + sample.join(', '));
}
console.log('wrote ' + out);

await db.close();
