#!/usr/bin/env node
/**
 * dium manager — headless test runner (section 8.1)
 *
 *   node tools/run-tests.mjs
 *
 * Covers the money contract, profit/COGS, exact Snapp rounding (5,000-case
 * sweep), stock resolution, stored-order reading, number parsing, plus the
 * pure helpers parse-customer.js and postimport.js.
 *
 * SQL parity (calc.js vs public.order_amounts) runs inside
 * tools/run-sql-tests.mjs, which has both engines in one process.
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const Calc = require(join(root, 'site', 'calc.js'));
const PostImport = require(join(root, 'site', 'postimport.js')).PostImport;
const { parseCustomerText } = require(join(root, 'site', 'parse-customer.js'));
const Brands = require(join(root, 'site', 'brands.js'));

/* ------------------------------------------------------------------ harness */
let passed = 0;
const failures = [];
let current = '';

function section(name) { current = name; console.log('\n\x1b[1m' + name + '\x1b[0m'); }

function ok(label, cond, detail) {
  if (cond) {
    passed++;
    console.log('  \x1b[32mPASS\x1b[0m  ' + label);
  } else {
    failures.push(current + ' :: ' + label + (detail ? ' — ' + detail : ''));
    console.log('  \x1b[31mFAIL\x1b[0m  ' + label + (detail ? ' — ' + detail : ''));
  }
}

function eq(label, actual, expected) {
  ok(label + ' = ' + expected, actual === expected,
     'got ' + JSON.stringify(actual) + ' expected ' + JSON.stringify(expected));
}

function throws(label, fn, msgPart) {
  try {
    fn();
    ok(label, false, 'no error thrown');
  } catch (e) {
    ok(label + (msgPart ? ' (' + msgPart + ')' : ''), String(e.message).includes(msgPart),
       'threw "' + e.message + '"');
  }
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261213);
const ri = (min, max) => min + Math.floor(rand() * (max - min + 1));

const DEF = { sale: 650000, cost: 500000 };
const S = { post_fee: 190000, snapp_multiplier: 1.15, rounding_step: 5000 };
const line = (qty = 1, over = {}) => ({ qty, sale: DEF.sale, cost: DEF.cost, ...over });

function calc(over = {}) {
  return Calc.calcOrder({
    items: [line()],
    discount: 0,
    shipping_method: 'post',
    payment_method: 'cash',
    ...S,
    ...over,
  });
}

/* ========================================================================== */
section('1) money examples — cash, snapp, discount, shipping channels');

{
  const r = calc();
  eq('1 cash+post total', r.total, 840000);
  eq('1 cash+post payout', r.payout, 840000);
  eq('1 cash+post sub', r.sub, 650000);
  eq('1 cash+post net', r.net, 650000);
  eq('1 cash+post profit', r.profit, 150000);
  eq('1 cash cash_charge', r.cash_charge, 840000);
  eq('1 cash snapp_charge', r.snapp_charge, 0);
  ok('1 invariants', r.invariant_ok);
}
{
  const r = calc({ shipping_method: 'courier' });
  eq('2 cash+courier total', r.total, 650000);
  eq('2 cash+courier payout', r.payout, 650000);
  eq('2 shipping fee', r.shipping_fee, 0);
}
{
  const r = calc({ payment_method: 'snapp', shipping_payment_method: 'snapp' });
  eq('3 snapp+post total', r.total, 940000);
  eq('3 snapp+post payout', r.payout, 840000);
  eq('3 snapp goods charge', r.goods_snapp_charge, 750000);
  eq('3 snapp deposit', r.snapp_deposit, 840000);
  eq('3 snapp fee', r.snapp_fee, 100000);
  eq('3 total = payout + fee', r.total, r.payout + r.snapp_fee);
  ok('3 invariants', r.invariant_ok);
}
{
  const r = calc({ payment_method: 'snapp', shipping_method: 'courier' });
  eq('4 snapp+courier total', r.total, 750000);
  eq('4 snapp+courier payout', r.payout, 650000);
  eq('4 snapp deposit', r.snapp_deposit, 650000);
}
{
  const r = calc({ payment_method: 'snapp', snapp_multiplier: 1.2, shipping_payment_method: 'snapp' });
  eq('5 snapp 1.2+post total', r.total, 970000);
  eq('5 snapp 1.2+post payout', r.payout, 840000);
}
{
  const r = calc({ discount: 50000 });
  eq('6 net after discount', r.net, 600000);
  eq('6 total', r.total, 790000);
  eq('6 profit', r.profit, 100000);
  eq('6 margin', r.margin, 16.7);
}
{
  const r = calc({ discount: 50001 });
  eq('7 net', r.net, 599999);
  eq('7 total', r.total, 789999);
  eq('7 profit', r.profit, 99999);
}
{
  const r = calc({
    items: [{ qty: 1, sale: 350000, cost: 200000 }],
    payment_method: 'snapp', shipping_payment_method: 'snapp',
  });
  eq('8 snapp goods (402500 -> 405000, never 400000)', r.goods_snapp_charge, 405000);
  eq('8 total', r.total, 595000);
}
{
  const r = calc({
    items: [{ qty: 1, sale: 50000, cost: 30000 }],
    payment_method: 'snapp', shipping_method: 'courier',
  });
  eq('9 snapp goods (57500 -> 60000)', r.goods_snapp_charge, 60000);
  eq('9 total', r.total, 60000);
  eq('9 snapp fee', r.snapp_fee, 10000);
}
{
  /* regression: a 1,976 toman goods value under Snapp must not charge the
     customer 190,000 while paying the shop 191,976 */
  const r = calc({
    items: [{ qty: 1, sale: 1976, cost: 1000 }],
    payment_method: 'snapp', shipping_method: 'post',
    shipping_payment_method: 'cash',
  });
  eq('tiny snapp goods = 5000', r.goods_snapp_charge, 5000);
  eq('tiny snapp total = 195000', r.total, 195000);
  eq('tiny snapp payout = 191976', r.payout, 191976);
  eq('tiny snapp fee = 3024', r.snapp_fee, 3024);
  eq('tiny snapp profit = 976', r.profit, 976);
  ok('tiny snapp total >= payout', r.total >= r.payout);
  eq('tiny snapp total = payout + fee', r.total, r.payout + r.snapp_fee);
  ok('tiny snapp invariants', r.invariant_ok);
}
{
  const r = calc({
    items: [{ qty: 1, sale: 1976, cost: 1000 }],
    payment_method: 'snapp', shipping_method: 'post',
    shipping_payment_method: 'snapp',
  });
  eq('tiny snapp+snapp-shipping total = 195000', r.total, 195000);
  eq('tiny snapp+snapp-shipping deposit = 191976', r.snapp_deposit, 191976);
  eq('tiny snapp+snapp-shipping fee = 3024', r.snapp_fee, 3024);
  ok('tiny snapp+snapp-shipping invariants', r.invariant_ok);
}
{
  const r = calc({ items: [line(3), { qty: 2, sale: 100000, cost: 60000 }] });
  eq('10 sub', r.sub, 3 * 650000 + 2 * 100000);
  eq('10 cost_total', r.cost_total, 3 * 500000 + 2 * 60000);
  eq('10 profit', r.profit, r.net - r.cost_total);
  eq('10 item_qty', r.item_qty, 5);
}
{
  const r = calc({ payment_method: 'cash', shipping_payment_method: 'snapp' });
  eq('11 shipping snapp charge', r.shipping_snapp_charge, 190000);
  eq('11 goods cash charge', r.goods_cash_charge, 650000);
  eq('11 snapp charge', r.snapp_charge, 190000);
  eq('11 cash charge', r.cash_charge, 650000);
  eq('11 snapp deposit', r.snapp_deposit, 190000);
  eq('11 total', r.total, 840000);
  ok('11 invariants', r.invariant_ok);
}
{
  const r = calc({ payment_method: 'snapp', shipping_payment_method: 'cash' });
  eq('12 snapp charge', r.snapp_charge, 750000);
  eq('12 cash charge', r.cash_charge, 190000);
  eq('12 deposit', r.snapp_deposit, 650000);
  eq('12 total', r.total, 940000);
  ok('12 invariants', r.invariant_ok);
}

/* ---------------------------------------------------------------- errors */
section('2) validation errors');

throws('discount > sub', () => calc({ discount: 650001 }), 'تخفیف از مبلغ کالاها بیشتر است');
throws('negative discount', () => calc({ discount: -1 }), 'تخفیف نباید منفی باشد');
throws('qty 0', () => calc({ items: [{ qty: 0, sale: 1000, cost: 500 }] }), 'تعداد باید حداقل ۱ باشد');
throws('negative sale', () => calc({ items: [{ qty: 1, sale: -5, cost: 0 }] }), 'قیمت نباید منفی باشد');
throws('negative purchase', () => calc({ items: [{ qty: 1, sale: 100, cost: -5 }] }), 'قیمت نباید منفی باشد');
throws('snapp_part on cash', () => calc({ snapp_part: 100 }), 'فقط برای پرداخت ترکیبی');
throws('bad shipping', () => calc({ shipping_method: 'boat' }), 'روش ارسال نامعتبر است');
throws('bad method', () => calc({ payment_method: 'cheque' }), 'روش پرداخت نامعتبر است');
throws('empty items', () => Calc.calcOrder({ items: [], ...S }), 'لیست کالاها الزامی است');
throws('bad multiplier', () => calc({ payment_method: 'snapp', snapp_multiplier: 0 }), 'ضریب اسنپ‌پی نامعتبر است');

/* ========================================================================== */
section('3) mixed payment (the fee lives inside the Snapp amount)');

function mixed(C, opts = {}) {
  return calc({
    payment_method: 'mixed',
    shipping_payment_method: opts.shipPay || 'cash',
    cash_part: C,
    snapp_part: opts.P,
    fee_in_snapp: true,
    ...(opts.over || {}),
  });
}

{
  const P = Calc.snappRound(650000 - 325000, 1.15, 1000);
  eq('M1 expected P', P, 374000);
  const r = mixed(325000, { P, over: { shipping_method: 'courier' } });
  eq('M1 snapp_charge', r.snapp_charge, 374000);
  eq('M1 cash_charge', r.cash_charge, 325000);
  eq('M1 total', r.total, 699000);
  eq('M1 snapp_fee', r.snapp_fee, 49000);
  eq('M1 snapp_deposit', r.snapp_deposit, 325000);
  eq('M1 payout', r.payout, 650000);
  ok('M1 invariants', r.invariant_ok);
}
{
  const P = Calc.snappRound(325000, 1.15, 1000);
  const r = mixed(325000, { P });
  eq('M2 snapp_charge', r.snapp_charge, 374000);
  eq('M2 cash_charge', r.cash_charge, 325000 + 190000);
  eq('M2 total', r.total, 889000);
  eq('M2 snapp_deposit', r.snapp_deposit, 325000);
  eq('M2 payout', r.payout, 840000);
  eq('M2 total == payout + fee', r.total, r.payout + r.snapp_fee);
  ok('M2 invariants', r.invariant_ok);
}
{
  const net = 600000;
  const C = 300000;
  const P = Calc.snappRound(net - C, 1.15, 1000);
  const r = mixed(C, { P, over: { discount: 50000 } });
  eq('M3 expected P', P, 345000);
  eq('M3 net', r.net, 600000);
  eq('M3 snapp_fee', r.snapp_fee, 45000);
  eq('M3 total', r.total, 345000 + 300000 + 190000);
  eq('M3 profit', r.profit, 100000);
  ok('M3 invariants', r.invariant_ok);
}
{
  const C = 325000;
  const P = Calc.snappRound(650000 - C, 1.15, 1000);
  const r = mixed(C, { P, shipPay: 'snapp' });
  eq('M4 shipping snapp', r.shipping_snapp_charge, 190000);
  eq('M4 snapp_charge', r.snapp_charge, P + 190000);
  eq('M4 cash_charge', r.cash_charge, C);
  eq('M4 snapp_deposit', r.snapp_deposit, (650000 - C) + 190000);
  eq('M4 payout', r.payout, 840000);
  ok('M4 invariants', r.invariant_ok);
}

/* tiny mixed: S = 400, normal round1000(460) = 0 < S, expected = 1000 */
{
  const tinyMixed = {
    items: [{ qty: 1, sale: 400, cost: 100 }],
    payment_method: 'mixed', shipping_method: 'courier',
    cash_part: 0, snapp_part: 1000, fee_in_snapp: true,
  };
  eq('mixed tiny expected part', Calc.expectedSnappPart(400, 0, 1.15), 1000);
  const r = calc(tinyMixed);
  eq('mixed tiny total = 1000', r.total, 1000);
  eq('mixed tiny payout = 400', r.payout, 400);
  eq('mixed tiny fee = 600', r.snapp_fee, 600);
  eq('mixed tiny deposit = 400', r.snapp_deposit, 400);
  eq('mixed tiny total = payout + fee', r.total, r.payout + r.snapp_fee);
  ok('mixed tiny invariants', r.invariant_ok);
  throws('mixed entered part below S', () => calc({ ...tinyMixed, snapp_part: 300 }), 'کمتر است');
}

throws('mixed cash_part >= net', () => mixed(650000, { P: 374000 }), 'بیشتر یا برابر باشد');
throws('mixed P mismatch', () => mixed(325000, { P: 500000 }), 'هم‌خوانی ندارد');
throws('mixed negative fee (P too small)', () => mixed(640000, { P: 7000 }), 'کمتر است');
throws('mixed cash_part not integer', () => mixed(1.5, { P: 374000 }), 'عدد صحیح و ۰ یا بیشتر');
throws('mixed snapp part 0', () => mixed(325000, { P: 0 }), 'حداقل ۱');

/* ========================================================================== */
section('4) invariants — 5,000+ combination sweep (all methods)');

{
  const multipliers = [1.05, 1.1, 1.125, 1.15, 1.2, 1.25];
  const methods = ['cash', 'snapp', 'mixed'];
  const ships = ['post', 'courier'];
  const shipPays = ['cash', 'snapp'];
  let n = 0, bad = 0, mixedCount = 0, statusBad = 0;

  for (let i = 0; i < 7200; i++) {
    const lines = [];
    const nl = ri(1, 3);
    for (let k = 0; k < nl; k++) {
      lines.push({ qty: ri(1, 9), sale: ri(1000, 3000000), cost: ri(0, 2500000) });
    }
    const method = methods[i % 3];
    const ship = ships[(i >> 1) % 2];
    const shipPay = shipPays[(i >> 2) % 2];
    const mult = multipliers[i % multipliers.length];
    const discount = ri(0, 200000);
    const sub = lines.reduce((a, l) => a + l.qty * l.sale, 0);
    if (discount > sub) continue;

    const inp = {
      items: lines, discount,
      shipping_method: ship,
      payment_method: method,
      shipping_payment_method: shipPay,
      post_fee: 190000,
      snapp_multiplier: mult,
      rounding_step: 5000,
      fee_in_snapp: true,
    };

    if (method === 'mixed') {
      const net = sub - discount;
      if (net < 2) continue;
      const C = ri(1, net - 1);
      if (C >= net) continue;
      const P = Calc.expectedSnappPart(net, C, mult);
      inp.cash_part = C;
      inp.snapp_part = P;
      mixedCount++;
    }

    let r;
    try { r = Calc.calcOrder(inp); } catch (e) { bad++; continue; }
    n++;
    const costTotal = lines.reduce((a, l) => a + l.qty * l.cost, 0);
    const net = sub - discount;
    const shipFee = ship === 'post' ? 190000 : 0;
    const checks = [
      r.snapp_charge + r.cash_charge === r.total,
      r.snapp_deposit + r.cash_charge === r.payout,
      r.goods_charge + r.shipping_fee === r.total,
      r.profit + r.cost_total === net,
      r.cost_total === costTotal,
      r.payout === net + shipFee,
      r.invariant_ok === true,
      Number.isInteger(r.total) && Number.isInteger(r.profit),
      r.total >= r.payout,
      r.snapp_fee >= 0,
      r.total === r.payout + r.snapp_fee,
      r.snapp_charge === r.snapp_deposit + r.snapp_fee,
    ];
    if (checks.some((c) => !c)) bad++;
    if (Calc.initialStatus(method, shipPay) !==
        ((method === 'snapp' || method === 'mixed' || shipPay === 'snapp') ? 'awaiting_snapp' : 'new')) {
      statusBad++;
    }
  }

  ok('sweep: ' + n + ' valid orders computed (' + mixedCount + ' mixed)', n > 5000, 'n=' + n);
  ok('sweep: 0 invariant violations', bad === 0, bad + ' violations');
  ok('sweep: initial status matches SQL', statusBad === 0, statusBad + ' mismatches');
}

/* ========================================================================== */
section('5) exact Snapp rounding');

{
  const reference = (amount, mult, step) => {
    const s = String(mult);
    const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
    const a = BigInt(m[1] + (m[2] || ''));
    const b = 10n ** BigInt((m[2] || '').length);
    const st = BigInt(step);
    return Number(((2n * BigInt(amount) * a + b * st) / (2n * b * st)) * st);
  };
  const mults = [1.05, 1.1, 1.125, 1.15, 1.2, 1.25];
  let n = 0, bad = 0;
  for (const mult of mults) {
    for (let s = 1000; s <= 1000000; s += 997) {
      const a = Calc.snappRound(s, mult, 5000);
      const b = reference(s, mult, 5000);
      n++;
      if (a !== b) { bad++; if (bad < 4) console.log('    mismatch', s, mult, a, b); }
    }
  }
  ok('snappRound == independent BigInt reference over ' + n + ' points', bad === 0, bad + ' mismatches');
  eq('snappRound boundary 402500×1.15', Calc.snappRound(402500, 1.15, 5000), 465000);
  eq('snappRound 5000×1.15', Calc.snappRound(5000, 1.15, 5000), 5000);
  eq('snappRound 1000×1.15 rounds down to 0', Calc.snappRound(1000, 1.15, 5000), 0);
  eq('snappInverseRound 575000/1.15', Calc.snappInverseRound(575000, 1.15), 500000);
}

/* ========================================================================== */
section('6) profit, cost and stored orders');

{
  const r = calc({ discount: 50000 });
  eq('profit = net - cost', r.profit, 100000);
  eq('invariant profit + cost == net', r.profit + r.cost_total, r.net);

  const r2 = calc({ items: [{ qty: 4, sale: 250000, cost: 180000 }] });
  eq('cost_total 4×180k', r2.cost_total, 720000);
  eq('net 4×250k', r2.net, 1000000);
  eq('profit', r2.profit, 280000);

  const r3 = calc({ items: [{ qty: 1, sale: 100000, cost: 120000 }] });
  eq('negative profit', r3.profit, -20000);
  eq('negative margin', r3.margin, -20);

  const stored = {
    items: [{ qty: 2, sale: 100, cost: 40 }],
    sub: 200, net: 150, discount: 50, cogs: 80, profit: 70,
  };
  eq('orderTotals snapshotted cogs', Calc.orderTotals(stored).cogs, 80);
  eq('orderTotals snapshotted profit', Calc.orderTotals(stored).profit, 70);
  const old = { items: [{ qty: 2, sale: 100, cost: 40 }], discount: 50 };
  eq('orderTotals derives sub', Calc.orderTotals(old).sub, 200);
  eq('orderTotals derives net', Calc.orderTotals(old).net, 150);
  eq('orderTotals derives profit', Calc.orderTotals(old).profit, 70);

  const snappOrder = { method: 'snapp', status: 'awaiting_snapp', shipping_fee: 190000,
    snapp_deposit: 840000, items: [] };
  eq('snapp deposit stored', Calc.snappDeposit(snappOrder), 840000);
  eq('snapp receivable while awaiting', Calc.snappReceivable(snappOrder), 840000);
  eq('snapp receivable after paid', Calc.snappReceivable({ ...snappOrder, status: 'paid' }), 0);
}

/* ========================================================================== */
section('7) stock and price resolution');

{
  const simple = { id: 'p1', name: 'کرم', sale_price: 650000, purchase_price: 500000, stock: 5, available: true };
  eq('simple stock', Calc.productStock(simple, []), 5);
  ok('simple available', Calc.productAvailable(simple, []));
  eq('simple resolve sale', Calc.resolvePrice(simple, null).sale, 650000);

  const variants = [
    { id: 'v1', product_id: 'p1', name: '۳۰', sale_price: null, purchase_price: null, stock: 2, available: true },
    { id: 'v2', product_id: 'p1', name: '۵۰', sale_price: 750000, purchase_price: 600000, stock: 0, available: false },
    { id: 'v3', product_id: 'p1', name: 'قدیمی', sale_price: 1, purchase_price: 1, stock: 9, archived: true },
  ];
  eq('variant product stock (active only)', Calc.productStock(simple, variants), 2);
  ok('variant product available', Calc.productAvailable(simple, variants));
  eq('inherit blank sale', Calc.resolvePrice(simple, variants[0]).sale, 650000);
  eq('inherit blank cost', Calc.resolvePrice(simple, variants[0]).cost, 500000);
  eq('override sale', Calc.resolvePrice(simple, variants[1]).sale, 750000);
  eq('override cost', Calc.resolvePrice(simple, variants[1]).cost, 600000);
  eq('zero override is a real price', Calc.resolvePrice(
    { sale_price: 650000, purchase_price: 500000 },
    { sale_price: 0, purchase_price: 0 }).sale, 0);

  throws('variant required', () => Calc.resolveLine(simple, variants, null, 1), 'ابتدا نوع محصول را انتخاب کنید');
  const lineV1 = Calc.resolveLine(simple, variants, 'v1', 2);
  eq('resolved line sale', lineV1.sale, 650000);
  eq('resolved line cost', lineV1.cost, 500000);
  eq('resolved line stock', lineV1.stock, 2);
  ok('can sell 2 of v1', Calc.canSell(simple, variants, 'v1', 2).ok);
  const no = Calc.canSell(simple, variants, 'v1', 3);
  ok('cannot sell 3 of v1', !no.ok);
  ok('stock error names the item and quantity',
     no.message.includes('۳۰') && no.message.includes('2'), no.message);
  const unavailable = Calc.canSell(simple, variants, 'v2', 1);
  ok('0-stock variant unavailable', !unavailable.ok && unavailable.message.includes('ناموجود'));
  ok('negative stock allowed when the setting is on',
     Calc.canSell(simple, variants, 'v1', 3, true).ok);

  const diffs = Calc.stocktakeDiffs([
    { product_id: 'p1', variant_id: 'v1', current: 2, counted: 5 },
    { product_id: 'p1', variant_id: 'v2', current: 0, counted: 0 },
  ]);
  eq('stocktake keeps only changed rows', diffs.length, 1);
  eq('stocktake delta', diffs[0].delta, 3);
  throws('negative counted rejected', () => Calc.stocktakeDiffs([{ current: 1, counted: -1 }]), 'نباید منفی باشد');
}

/* ========================================================================== */
section('8) number parsing');

{
  const cases = [
    ['۵۰۰۰۰', 50000],
    ['500,000', 500000],
    ['1.5', null],
    ['۵۰۰۰۰−', null],
    ['', null],
    ['abc', null],
    ['1٬500', 1500],
    ['  42  ', 42],
    ['۱۲۳۴', 1234],
    ['٩٨٧', 987],
    ['0', 0],
  ];
  for (const [input, expected] of cases) {
    let got;
    try { got = Calc.parseMoney(input, 'bad'); } catch { got = null; }
    eq('parseMoney(' + JSON.stringify(input) + ')', got, expected);
  }
  eq('parseSnappPart 0 rejected', (() => { try { Calc.parseSnappPart('0'); return 'ok'; } catch { return 'throws'; } })(), 'throws');
  eq('parseCashPart 0 allowed', Calc.parseCashPart('0'), 0);
  eq('parseQty 3', Calc.parseQty('۳'), 3);
  throws('parseQty 0', () => Calc.parseQty('0'), 'حداقل ۱');
  eq('toEnDigits', Calc.toEnDigits('۱۲۳۴۵۶۷۸۹'), '123456789');
}

/* ========================================================================== */
section('9) channel split and status machine (stored rows)');

{
  const order = {
    items: [{ qty: 1, sale: 650000, cost: 500000 }],
    method: 'mixed', shipping_method: 'post', shipping_payment_method: 'cash',
    shipping_fee: 190000, total: 889000, payout: 840000,
    snapp_charge: 374000, cash_charge: 515000, snapp_deposit: 325000,
    snapp_part: 374000, snapp_fee: 49000, discount: 0, sub: 650000, net: 650000,
    cogs: 500000, profit: 150000,
  };
  const split = Calc.orderSplit(order);
  eq('split goods charge', split.goods_charge, 699000);
  eq('split shipping charge', split.shipping_charge, 190000);
  eq('goods + shipping = total', split.goods_charge + split.shipping_charge, order.total);
  eq('split goods snapp', split.goods_snapp_charge, 374000);
  eq('split goods cash', split.goods_cash_charge, 325000);
  eq('split cash keeps shipping', split.cash_charge, 515000);
  eq('shipping payment method default', Calc.shippingPaymentMethod(order), 'cash');

  ok('new -> paid', Calc.canTransition('new', 'paid'));
  ok('paid -> settled', Calc.canTransition('paid', 'settled'));
  ok('settled -> shipped', Calc.canTransition('settled', 'shipped'));
  ok('shipped -> delivered', Calc.canTransition('shipped', 'delivered'));
  ok('new -> shipped is blocked', !Calc.canTransition('new', 'shipped'));
  ok('delivered is terminal', Calc.nextStatuses('delivered').length === 0);
  ok('cancelled is terminal', Calc.nextStatuses('cancelled').length === 0);
}

/* ========================================================================== */
section('10) postimport.js — barcode parsing and matching');

{
  const cell = (str, x, y) => ({ str, transform: [1, 0, 0, 1, x, y] });
  const BC1 = '111122223333444455556666';
  const table = [
    cell('ردیف', 10, 100), cell('عنوان مرسوله', 40, 100), cell('بارکد', 90, 100),
    cell('تاریخ ثبت', 150, 100), cell('مقصد', 200, 100), cell('نام ف', 240, 100),
    cell('نام گ', 270, 100), cell('وزن', 300, 100),
    cell('1', 12, 90), cell('بسته', 45, 90), cell(BC1, 92, 90),
    cell('1405/01/01', 152, 90), cell('تهران', 202, 90), cell('دیوم', 242, 90),
    cell('رضایی', 272, 90), cell('250', 302, 90),
    cell('2', 12, 80), cell('بسته', 45, 80),
    cell('1234512345123', 92, 80), cell('4512345123456', 100, 80),
    cell('1405/01/02', 152, 80), cell('اصفهان', 202, 80), cell('دیوم', 242, 80),
    cell('مرادی', 272, 80), cell('300', 302, 80),
    cell('0', 12, 70), cell('جمع کل', 92, 70), cell('550', 302, 70),
  ];

  const parsed = PostImport.parseItems(table);
  eq('parseItems returns rows', typeof parsed.rows, 'object');
  ok('skipped is an array', Array.isArray(parsed.skipped), JSON.stringify(parsed.skipped));
  eq('one readable row (totals row ignored)', parsed.rows.length, 1);
  eq('row 1 barcode', parsed.rows[0].barcode, BC1);
  eq('row 1 weight', parsed.rows[0].weight, '250');
  ok('a near-miss digit run is reported, never dropped silently',
     parsed.skipped.length === 1 && /بارکد خوانده نشد/.test(parsed.skipped[0].reason || ''),
     JSON.stringify(parsed.skipped));

  const orders = [
    { id: 'a', customer: 'رضایی', address: 'تهران', items: [], status: 'settled', shipping_method: 'post' },
    { id: 'b', customer: 'مرادی', address: 'اصفهان', items: [], status: 'shipped', shipping_method: 'post' },
    { id: 'c', customer: 'رضایی', address: 'تبریز', items: [], status: 'cancelled', shipping_method: 'post' },
    { id: 'd', customer: 'رضایی', address: 'تهران', items: [], status: 'settled', shipping_method: 'courier' },
  ];
  const matched = PostImport.matchRows(parsed.rows, orders);
  eq('matchRows returns one entry per row', matched.length, parsed.rows.length);
  ok('every entry has a verdict', matched.every((m) => typeof m.verdict === 'string'));
  ok('row 1 produced candidates', matched[0].candidates.length > 0, JSON.stringify(matched[0]));
  ok('cancelled orders are never candidates',
     matched.every((m) => (m.candidates || []).every((c) => c.order_id !== 'c')));
  ok('non-post orders are never candidates',
     matched.every((m) => (m.candidates || []).every((c) => c.order_id !== 'd')));

  eq('canon strips diacritics', PostImport.canon('فروشگاهِ دیوم'), PostImport.canon('فروشگاه دیوم'));
  eq('rev reverses Persian digits', PostImport.rev('۱۲۳۴۵'), '۵۴۳۲۱');
  ok('editDistance("abc","abd") = 1', PostImport.editDistance('abc', 'abd') === 1,
     'got ' + PostImport.editDistance('abc', 'abd'));
}

/* ========================================================================== */
section('11) parse-customer.js — pasted customer text');

{
  const r = parseCustomerText(
    'مریم احمدی\n09121234567\nتهران، ولیعصر، خیابان ۱۲\nکد پستی: 4812345678'
  );
  eq('name', r.name, 'مریم احمدی');
  eq('phone', r.phone, '09121234567');
  eq('postalCode', r.postalCode, '4812345678');
  eq('province', r.province, 'تهران');
  eq('no warnings', r.warnings.length, 0);

  const only = parseCustomerText('09121234567');
  ok('missing name warns', only.warnings.includes('نام پیدا نشد'), JSON.stringify(only.warnings));
  ok('missing postal warns', only.warnings.includes('کد پستی پیدا نشد'), JSON.stringify(only.warnings));

  const persian = parseCustomerText('علی رضایی\n۰۹۱۲۱۲۳۴۵۶۷');
  eq('persian digits phone', persian.phone, '09121234567');

  const empty = parseCustomerText('');
  ok('empty input warns', empty.warnings.length > 0);
}

/* ========================================================================== */
section('12) brands.js — name key, display names, suggestions, sorting');

{
  eq('brand key ignores ZWNJ', Brands.nameKey('شار\u200Cلوت'), Brands.nameKey('شارلوت'));
  eq('brand key ignores spaces', Brands.nameKey('  شارلوت '), 'شارلوت');
  eq('brand key folds Arabic kaf', Brands.nameKey('كرم'), Brands.nameKey('کرم'));
  eq('brand key folds Persian digits', Brands.nameKey('۱۲۳'), '123');
  eq('brand key folds Latin case', Brands.nameKey('Charlotte'), 'charlotte');
  eq('display name puts the brand last', Brands.displayName('کانسیلر', 'شارلوت'), 'کانسیلر شارلوت');
  eq('legacy line keeps its stored name',
     Brands.itemText({ name: 'کانسیلر شارلوت', brand: 'شارلوت', legacy_name: true }), 'کانسیلر شارلوت');
  eq('new line joins name and brand',
     Brands.itemText({ name: 'کانسیلر', brand: 'شارلوت', legacy_name: false }), 'کانسیلر شارلوت');
  eq('strip trailing brand', Brands.stripBrand('کانسیلر شارلوت', 'شارلوت'), 'کانسیلر');
  eq('strip leading brand', Brands.stripBrand('شارلوت کرم', 'شارلوت'), 'کرم');
  eq('strip never leaves an empty name', Brands.stripBrand('شارلوت', 'شارلوت'), 'شارلوت');

  const suggestions = Brands.suggestSplit([
    { id: '1', name: 'کانسیلر شارلوت' }, { id: '2', name: 'رژ لب شارلوت' },
    { id: '3', name: 'کرم مرطوب' }, { id: '4', name: 'شارلوت', brand_id: 'b' },
  ]);
  const s = suggestions.filter((x) => x.label === 'شارلوت')[0];
  ok('suggestSplit finds «شارلوت» at the end', !!s && s.position === 'end' && s.count === 2,
     JSON.stringify(suggestions));
  ok('suggestSplit pre-selects the products', s.productIds.slice().sort().join(',') === '1,2',
     JSON.stringify(s.productIds));
  eq('suggestSplit ignores branded products', s.productIds.indexOf('4'), -1);

  const sorted = Brands.sortByBrandThenName(
    [{ name: 'ب', brand: 'ی' }, { name: 'الف', brand: 'ی' }, { name: 'ج', brand: '' }, { name: 'آ', brand: 'ا' }],
    (p) => p.brand, (p) => p.name);
  eq('brand then name with Persian collation', sorted.map((p) => p.name).join(','), 'آ,الف,ب,ج');

  // the product form's brand payload keys (brand_id / clear_brand) — see tests/product-brand.test.js
  const plan = (o) => JSON.stringify(Brands.brandPlan(o));
  eq('brand form plan (new, no brand)', plan({ isNew: true, typed: '' }),
     JSON.stringify({ brand_id: null, clear_brand: true }));
  eq('brand form plan (new, typed brand)', plan({ isNew: true, typed: ' شارلوت ' }),
     JSON.stringify({ resolve: 'شارلوت' }));
  eq('brand form plan (brandless, empty)', plan({ isNew: false, typed: '', brand_id: null, brand_name: '' }),
     JSON.stringify({ brand_id: null, clear_brand: false }));
  eq('brand form plan (branded, empty clears)', plan({ isNew: false, typed: '', brand_id: 'b1', brand_name: 'شارلوت' }),
     JSON.stringify({ brand_id: null, clear_brand: true }));
  eq('brand form plan (untouched keeps brand)', plan({ isNew: false, typed: 'شارلوت', brand_id: 'b1', brand_name: 'شارلوت' }),
     JSON.stringify({ brand_id: 'b1', clear_brand: false }));
  eq('brand form plan (new name resolves)', plan({ isNew: false, typed: 'دیور', brand_id: null, brand_name: '' }),
     JSON.stringify({ resolve: 'دیور' }));
}

/* ========================================================================== */
section('12) Calc.pricePatch — partial inventory price edits');

{
  const prod = { sale_price: 600000, purchase_price: 400000 };
  const variant = { sale_price: 800000, purchase_price: null };

  const js = (o) => JSON.stringify(o);
  eq('pricePatch: sale-only edit sends one key',
     js(Calc.pricePatch(prod, { sale: '۷۱۰٬۰۰۰', cost: '۴۰۰٬۰۰۰' }, { variant: false })),
     js({ sale_price: 710000 }));
  eq('pricePatch: cost-only edit sends one key',
     js(Calc.pricePatch(prod, { sale: '۶۰۰٬۰۰۰', cost: '450,000' }, { variant: false })),
     js({ purchase_price: 450000 }));
  eq('pricePatch: unchanged inputs produce an empty patch',
     js(Calc.pricePatch(prod, { sale: '۶۰۰٬۰۰۰', cost: '۴۰۰٬۰۰۰' }, { variant: false })), '{}');
  eq('pricePatch: variant sale change keeps inherited cost null',
     js(Calc.pricePatch(variant, { sale: '۸۱۰٬۰۰۰', cost: '' }, { variant: true })),
     js({ sale_price: 810000 }));
  eq('pricePatch: clearing a variant override sends explicit null',
     js(Calc.pricePatch(variant, { sale: '', cost: '' }, { variant: true })),
     js({ sale_price: null }));
  eq('pricePatch: variant cost override added alone',
     js(Calc.pricePatch(variant, { sale: '۸۰۰٬۰۰۰', cost: '۵۲۰٬۰۰۰' }, { variant: true })),
     js({ purchase_price: 520000 }));
  eq('pricePatch: both fields changed sends both',
     js(Calc.pricePatch(prod, { sale: '۷۲۰٬۰۰۰', cost: '۴۸۰٬۰۰۰' }, { variant: false })),
     js({ sale_price: 720000, purchase_price: 480000 }));
  ok('pricePatch: blank simple-product price throws',
     (() => { try { Calc.pricePatch(prod, { sale: '', cost: '۴۰۰٬۰۰۰' }, { variant: false }); return false; } catch (e) { return true; } })());
}

/* ------------------------------------------------------------------ result */
console.log('\n' + '─'.repeat(60));
if (failures.length === 0) {
  console.log(`\x1b[32mALL PASSED\x1b[0m — ${passed} checks`);
  process.exit(0);
} else {
  console.log(`\x1b[31m${failures.length} FAILED\x1b[0m of ${passed + failures.length} checks:`);
  for (const f of failures) console.log('  · ' + f);
  process.exit(1);
}
