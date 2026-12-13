#!/usr/bin/env node
/* tools/capture-function-fixtures.mjs — captures REAL rows for the Edge
 * Function tests. It runs setup.sql on PGlite, creates cash / Snapp / mixed
 * orders (with a variant and a discount), changes status and tracking, then
 * writes the orders, outbox, profiles, telegram_chats and push_subscriptions
 * rows the functions read into supabase/functions/_shared/captured.ts.
 *
 * The Deno tests load that file, so they can never drift from the real payload
 * shape again.
 *
 * Run: node tools/capture-function-fixtures.mjs
 * Dev dependency: npm install --no-save @electric-sql/pglite */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8');

const M1 = '11111111-1111-1111-1111-111111111111';
const M2 = '22222222-2222-2222-2222-222222222222';
const P1 = 'aaaaaaaa-0000-0000-0000-000000000001';
const P2 = 'aaaaaaaa-0000-0000-0000-000000000002';
const V30 = 'bbbbbbbb-0000-0000-0000-000000000030';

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
insert into auth.users (id, email) values
  ('${M1}', 'owner@dium.test'), ('${M2}', 'second@dium.test');
`;

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(BOOTSTRAP);
await db.exec(read('setup.sql'));

const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const as = async (uid) => {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
};

// two logins (single owner model: any number of admins)
await db.query(`insert into public.profiles (user_id, role) values ($1, 'admin'), ($2, 'admin')`, [M1, M2]);

// catalog: one simple product and one with variants
await db.exec(`
insert into public.products (id, name, sale_price, purchase_price, stock) values
  ('${P1}', 'کرم مرطوب‌کننده', 650000, 500000, 10),
  ('${P2}', 'سرم ویتامین سی', 200000, 150000, 10);
insert into public.product_variants (id, product_id, name, sale_price, purchase_price, stock) values
  ('${V30}', '${P2}', '۳۰ میلی‌لیتر', 260000, 190000, 5);
`);

// chat + push rows the notify / test-notify / send-invoice functions read
await db.exec(`
insert into public.telegram_chats (user_id, chat_id, active) values
  ('${M1}', 111000111, true), ('${M2}', 222000222, true);
insert into public.push_subscriptions (id, user_id, endpoint, p256dh, auth) values
  ('dddddddd-0000-0000-0000-000000000001', '${M1}',
   'https://push.example/one', 'p256dh-key', 'auth-key');
insert into public.telegram_links (token, user_id, expires_at, used) values
  ('LINK-TOKEN-1', '${M1}', now() + interval '1 day', false);
`);

/* ---------------------------------------------------------------- orders --- */
await as(M1);
// cash: variant + discount + post shipping
const O_CASH = (await one(
  `select public.create_order($1::jsonb, 'مشتری نقدی', '09121110001',
     'تهران، خیابان اول', '1234567890', 'post', 'cash', 50000) as id`,
  [JSON.stringify([{ product_id: P2, variant_id: V30, qty: 2 }])])).id;

await as(M2);
// pure Snapp: the surcharge is collected inside the Snapp amount
const O_SNAPP = (await one(
  `select public.create_order($1::jsonb, 'مشتری اسنپ', '09121110002',
     'کرج، خیابان دوم', '1234567891', 'courier', 'snapp') as id`,
  [JSON.stringify([{ product_id: P1, qty: 1 }])])).id;

await as(M1);
// mixed: cash part + Snapp part, discount
const O_MIXED = (await one(
  `select public.create_order($1::jsonb, 'مشتری ترکیبی', '09121110003',
     'اصفهان، خیابان سوم', '1234567892', 'courier', 'mixed', 100000,
     null, null, 805000, 'cash', 500000, 1.15) as id`,
  [JSON.stringify([{ product_id: P1, qty: 2 }])])).id;

/* ------------------------------------------------- status + tracking ------- */
// cash: new -> paid (m2) -> settled (m1) -> shipped (m1) -> tracking (m1)
await as(M2);
await db.query(`select public.set_order_status($1, 'paid')`, [O_CASH]);
await as(M1);
await db.query(`select public.set_order_status($1, 'settled')`, [O_CASH]);
await db.query(`select public.set_order_status($1, 'shipped')`, [O_CASH]);
await db.query(`select public.set_tracking($1, 'POST-123')`, [O_CASH]);
// snapp: awaiting_snapp -> paid (m1) -> settled (m2)
await db.query(`select public.set_order_status($1, 'paid')`, [O_SNAPP]);
await as(M2);
await db.query(`select public.set_order_status($1, 'settled')`, [O_SNAPP]);
// mixed stays awaiting_snapp

/* ------------------------------- freeze timestamps for a stable fixture ---- */
await db.exec(`
update public.orders set created_at = '2026-11-01T06:30:00Z',
  status_history = jsonb_build_array(
    jsonb_build_object('status','new','at','2026-11-01T06:30:00Z','by','${M1}'),
    jsonb_build_object('status','paid','at','2026-11-01T07:00:00Z','by','${M2}'),
    jsonb_build_object('status','settled','at','2026-11-01T07:30:00Z','by','${M1}'),
    jsonb_build_object('status','shipped','at','2026-11-01T08:00:00Z','by','${M1}'))
  where id = '${O_CASH}';
update public.orders set created_at = '2026-11-02T07:15:00Z',
  status_history = jsonb_build_array(
    jsonb_build_object('status','awaiting_snapp','at','2026-11-02T07:15:00Z','by','${M2}'),
    jsonb_build_object('status','paid','at','2026-11-02T09:00:00Z','by','${M1}'),
    jsonb_build_object('status','settled','at','2026-11-03T09:00:00Z','by','${M2}'))
  where id = '${O_SNAPP}';
update public.orders set created_at = '2026-11-03T08:45:00Z',
  status_history = jsonb_build_array(
    jsonb_build_object('status','awaiting_snapp','at','2026-11-03T08:45:00Z','by','${M1}'))
  where id = '${O_MIXED}';
`);

/* ------------------------------------------------------------- capture ----- */
const orders = (await db.query(
  `select to_jsonb(o) as row from public.orders o order by o.created_at`)).rows.map((r) => r.row);
const outbox = (await db.query(
  `select id, kind, order_id, actor, payload from public.outbox order by id`)).rows;
const members = (await db.query(`select user_id, role from public.profiles order by user_id`)).rows;
const settings = (await db.query(`select key, value from public.settings order by key`)).rows;
const telegramChats = (await db.query(
  `select user_id, chat_id, active from public.telegram_chats order by chat_id`)).rows;
const telegramLinks = (await db.query(
  `select token, user_id, used from public.telegram_links order by token`)).rows;
const pushSubscriptions = (await db.query(
  `select id, user_id, endpoint, p256dh, auth from public.push_subscriptions order by endpoint`)).rows;

const fixture = {
  generated_at: new Date().toISOString(),
  ids: { m1: M1, m2: M2, p1: P1, p2: P2, v30: V30, o_cash: O_CASH, o_snapp: O_SNAPP, o_mixed: O_MIXED },
  members,
  settings,
  orders,
  outbox,
  telegramChats,
  telegramLinks,
  pushSubscriptions,
};

const header = `// GENERATED by tools/capture-function-fixtures.mjs — do not edit by hand.
// Real rows captured after running setup.sql on PGlite: cash, Snapp and mixed
// orders (with a variant and a discount), their status/tracking outbox rows,
// and the chat/subscription rows the Edge Functions read.

`;
const out = join(ROOT, 'supabase', 'functions', '_shared', 'captured.ts');
writeFileSync(out, header + 'export const CAPTURED = ' + JSON.stringify(fixture, null, 2) + ' as const;\n', 'utf8');

console.log(`captured ${orders.length} orders, ${outbox.length} outbox rows, ` +
  `${members.length} members, ${telegramChats.length} chats, ${pushSubscriptions.length} push subs`);
for (const o of orders) {
  console.log(`  order ${o.method}: sub=${o.sub} net=${o.net} cogs=${o.cogs} profit=${o.profit} ` +
    `total=${o.total} payout=${o.payout} snapp_charge=${o.snapp_charge} cash_charge=${o.cash_charge} ` +
    `snapp_fee=${o.snapp_fee} snapp_deposit=${o.snapp_deposit} discount=${o.discount} status=${o.status}`);
}
for (const r of outbox) console.log(`  outbox ${r.id} ${r.kind} actor=${r.actor ? r.actor.slice(0, 8) : 'null'}`);
console.log('wrote ' + out);
await db.close();
