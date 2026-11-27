#!/usr/bin/env node
/**
 * dium manager — headless test runner (AGENTS.md §6.1)
 *
 *   node tools/run-tests.mjs
 *
 * Covers: the money contract of AGENTS.md §4 (cash / snapp / mixed with split
 * shipping), profit and COGS, exact Snapp rounding, number parsing, line price
 * inheritance, plus the pure helpers parse-customer.js and postimport.js.
 * The same numbers appear in tests.html for a visual run in the browser.
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const Calc = require(join(root, 'calc.js'));
const PostImport = require(join(root, 'postimport.js')).PostImport;
const { parseCustomerText } = require(join(root, 'parse-customer.js'));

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

/* deterministic PRNG so every run is reproducible */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261128);
const ri = (min, max) => min + Math.floor(rand() * (max - min + 1));

/* The default product of the spec: sale 650,000, cost 500,000, qty 1.
   post_fee 190,000 · multiplier 1.15 · rounding_step 5000 unless stated. */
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
section('1) money examples — cash, snapp, discount (AGENTS.md §4)');

{ /* 1. cash + post */
  const r = calc();
  eq('1 cash+post total', r.customer_total, 840000);
  eq('1 cash+post payout', r.payout, 840000);
  eq('1 cash+post sub', r.sub, 650000);
  eq('1 cash+post net', r.net, 650000);
  ok('1 invariants', r.invariant_ok);
}
{ /* 2. cash + courier */
  const r = calc({ shipping_method: 'courier' });
  eq('2 cash+courier total', r.customer_total, 650000);
  eq('2 cash+courier payout', r.payout, 650000);
  eq('2 shipping fee', r.shipping_fee, 0);
}
{ /* 3. snapp 1.15 + post */
  const r = calc({ payment_method: 'snapp', shipping_payment_method: 'snapp' });
  eq('3 snapp+post total', r.customer_total, 940000);
  eq('3 snapp+post payout', r.payout, 840000);
  eq('3 snapp goods charge', r.goods_snapp_charge, 750000);
  ok('3 invariants', r.invariant_ok);
}
{ /* 4. snapp 1.15 + courier */
  const r = calc({ payment_method: 'snapp', shipping_method: 'courier' });
  eq('4 snapp+courier total', r.customer_total, 750000);
  eq('4 snapp+courier payout', r.payout, 650000);
}
{ /* 5. snapp multiplier 1.2 + post */
  const r = calc({ payment_method: 'snapp', snapp_multiplier: 1.2, shipping_payment_method: 'snapp' });
  eq('5 snapp 1.2+post total', r.customer_total, 970000);
  eq('5 snapp 1.2+post payout', r.payout, 840000);
}
{ /* 6. cash + post, discount 50,000 (flat — no bearer any more) */
  const r = calc({ discount: 50000 });
  eq('6 net after discount', r.net, 600000);
  eq('6 total', r.customer_total, 790000);
  eq('6 profit', r.profit, 100000);
}
{ /* 7. odd discount 50,001 */
  const r = calc({ discount: 50001 });
  eq('7 net', r.net, 599999);
  eq('7 total', r.customer_total, 789999);
  eq('7 profit', r.profit, 99999);
}
{ /* 8. rounding regression A: unit 350,000, snapp 1.15, post */
  const r = calc({
    items: [{ qty: 1, sale: 350000, cost: 200000 }],
    payment_method: 'snapp', shipping_payment_method: 'snapp',
  });
  eq('8 snapp goods', r.goods_snapp_charge, 405000);   /* 402500 → 405000, NOT 400000 */
  eq('8 total', r.customer_total, 595000);
}
{ /* 9. rounding regression B: unit 50,000, snapp 1.15, courier */
  const r = calc({
    items: [{ qty: 1, sale: 50000, cost: 30000 }],
    payment_method: 'snapp', shipping_method: 'courier',
  });
  eq('9 snapp goods', r.goods_snapp_charge, 60000);   /* 57500 → 60000 */
  eq('9 total', r.customer_total, 60000);
}
{ /* 10. multi-quantity */
  const r = calc({ items: [line(3), { qty: 2, sale: 100000, cost: 60000 }] });
  eq('10 sub', r.sub, 3 * 650000 + 2 * 100000);
  eq('10 cost_total', r.cost_total, 3 * 500000 + 2 * 60000);
  eq('10 profit', r.profit, r.net - r.cost_total);
}
{ /* 11. shipping paid via Snapp, goods paid cash */
  const r = calc({ payment_method: 'cash', shipping_payment_method: 'snapp' });
  eq('11 shipping snapp charge', r.shipping_snapp_charge, 190000);
  eq('11 goods cash charge', r.goods_cash_charge, 650000);
  eq('11 snapp charge', r.snapp_charge, 190000);
  eq('11 cash charge', r.cash_charge, 650000);
  eq('11 snapp deposit', r.snapp_deposit, 190000);
  ok('11 invariants', r.invariant_ok);
}

/* ---------------------------------------------------------------- errors */
section('2) validation errors');

throws('discount > sub', () => calc({ discount: 650001 }), 'تخفیف از مبلغ کالاها بیشتر است');
throws('negative discount', () => calc({ discount: -1 }), 'تخفیف نباید منفی باشد');
throws('qty 0', () => calc({ items: [{ qty: 0, sale: 1000, cost: 500 }] }), 'تعداد باید حداقل ۱ باشد');
throws('negative sale', () => calc({ items: [{ qty: 1, sale: -5, cost: 0 }] }), 'قیمت فروش نباید منفی باشد');
throws('negative purchase', () => calc({ items: [{ qty: 1, sale: 100, cost: -5 }] }), 'قیمت خرید نباید منفی باشد');
throws('snapp_part on cash', () => calc({ snapp_part: 100 }), 'فقط برای پرداخت ترکیبی');
throws('bad shipping', () => calc({ shipping_method: 'boat' }), 'روش ارسال نامعتبر است');
throws('bad method', () => calc({ payment_method: 'cheque' }), 'روش پرداخت نامعتبر است');
throws('empty items', () => Calc.calcOrder({ items: [] , ...S }), 'لیست کالاها الزامی است');

/* ========================================================================== */
section('3) mixed payment — v5 (fee inside the Snapp amount)');

function mixed(C, opts = {}) {
  const r = calc({
    payment_method: 'mixed',
    shipping_payment_method: opts.shipPay || 'cash',
    cash_part: C,
    snapp_part: opts.P,
    fee_in_snapp: true,
    ...opts.over,
  });
  return r;
}

{ /* M1: courier, C 325,000 on net 650,000 → remaining 325,000,
        P = round1000(373750) = 374000, fee = 49000 */
  const P = Calc.snappRound(650000 - 325000, 1.15, 1000);
  eq('M1 expected P', P, 374000);
  const r = mixed(325000, { P, over: { shipping_method: 'courier' } });
  eq('M1 snapp_charge', r.snapp_charge, 374000);
  eq('M1 cash_charge', r.cash_charge, 325000);
  eq('M1 total', r.customer_total, 699000);        /* 374000 + 325000 */
  eq('M1 snapp_fee', r.snapp_fee, 49000);
  eq('M1 snapp_deposit', r.snapp_deposit, 325000);
  eq('M1 payout', r.payout, 650000);
  eq('M1 profit', r.profit, 150000);
  ok('M1 invariants', r.invariant_ok);
}

{ /* M2: post, C 325,000 → cash part carries the 190,000 shipping */
  const P = Calc.snappRound(325000, 1.15, 1000);
  const r = mixed(325000, { P });
  eq('M2 snapp_charge', r.snapp_charge, 374000);
  eq('M2 cash_charge', r.cash_charge, 325000 + 190000);
  eq('M2 total', r.customer_total, 889000);
  eq('M2 snapp_deposit', r.snapp_deposit, 325000);
  eq('M2 payout', r.payout, 840000);
  eq('M2 total == payout + fee', r.customer_total, r.payout + r.snapp_fee);
  ok('M2 invariants', r.invariant_ok);
}

{ /* M3: post, discount 50,000 → net 600,000, C 300,000 */
  const net = 600000;
  const C = 300000;
  const P = Calc.snappRound(net - C, 1.15, 1000);
  const r = mixed(C, { P, over: { discount: 50000 } });
  eq('M3 expected P', P, 345000);            /* 345000 exactly */
  eq('M3 net', r.net, 600000);
  eq('M3 snapp_fee', r.snapp_fee, 45000);    /* 300000 + 345000 - 600000 */
  eq('M3 total', r.customer_total, 345000 + 300000 + 190000);
  eq('M3 profit', r.profit, 100000);
  ok('M3 invariants', r.invariant_ok);
}

{ /* M4: shipping paid via Snapp for a mixed order */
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

/* errors */
throws('mixed cash_part >= net',
  () => mixed(650000, { P: 374000 }), 'بیشتر یا برابر باشد');
throws('mixed P mismatch',
  () => mixed(325000, { P: 500000 }), 'هم‌خوانی ندارد');
/* net 650,000 → C 640,000 leaves 10,000 goods for Snapp; expected is 12,000
   and 7,000 is still inside the ±5000 tolerance but makes the fee negative. */
throws('mixed negative fee (P too small)',
  () => mixed(640000, { P: 7000 }), 'کمتر است');
throws('mixed cash_part not integer',
  () => mixed(1.5, { P: 374000 }), 'عدد صحیح و ۰ یا بیشتر');
throws('mixed snapp part 0',
  () => mixed(325000, { P: 0 }), 'حداقل ۱');
throws('cash with cash_part is fine but snapp_part must be 0',
  () => calc({ snapp_part: 100, cash_part: 100 }), 'فقط برای پرداخت ترکیبی');

/* ========================================================================== */
section('4) invariants — deterministic sweep (all methods)');

{
  const multipliers = [1.05, 1.1, 1.125, 1.15, 1.2, 1.25];
  const methods = ['cash', 'snapp', 'mixed'];
  const bearersShip = ['post', 'courier'];
  const shipPays = ['cash', 'snapp'];
  let n = 0, bad = 0, mixedCount = 0;

  for (let i = 0; i < 6000; i++) {
    const lines = [];
    const nl = ri(1, 3);
    for (let k = 0; k < nl; k++) {
      lines.push({
        qty: ri(1, 9),
        sale: ri(1000, 3000000),
        cost: ri(0, 2500000),
      });
    }
    const method = methods[i % 3];
    const ship = bearersShip[i % 2];
    const shipPay = shipPays[i % 2];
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
      const C = ri(1, Math.max(1, net - 1));
      if (C >= net) continue;
      const P = Calc.snappRound(net - C, mult, 1000);
      if (P < 1) continue;
      if (C + P - net < 0) continue;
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
      r.snapp_charge + r.cash_charge === r.customer_total,
      r.snapp_deposit + r.cash_charge === r.payout,
      r.goods_charge + r.shipping_fee === r.customer_total,
      r.profit + r.cost_total === net,
      r.cost_total === costTotal,
      r.payout === net + shipFee,
      r.invariant_ok === true,
    ];
    if (checks.some((c) => !c)) bad++;
  }

  ok('sweep: ' + n + ' valid orders computed (' + mixedCount + ' mixed)', n > 5000, 'n=' + n);
  ok('sweep: 0 invariant violations', bad === 0, bad + ' violations');
}

/* ========================================================================== */
section('5) exact Snapp rounding parity');

{
  const reference = (amount, mult, step) => {
    /* exact rational round-half-up via BigInt, written independently */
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
    for (let s = 1000; s <= 3000000; s += 997) {
      const a = Calc.snappRound(s, mult, 5000);
      const b = reference(s, mult, 5000);
      const c = Calc.roundToStep(s * mult, 5000);
      n++;
      if (a !== b || a !== c) { bad++; if (bad < 4) console.log('    mismatch', s, mult, a, b, c); }
    }
  }
  ok('snappRound == BigInt reference == roundToStep over ' + n + ' points', bad === 0, bad + ' mismatches');
}

/* ========================================================================== */
section('6) profit and cost');

{
  const r = calc({ discount: 50000 });
  eq('profit = net - cost', r.profit, 600000 - 500000);
  eq('invariant profit + cost == net', r.profit + r.cost_total, r.net);
  eq('margin_pct', r.margin_pct, Math.round((100000 / 600000) * 1000) / 10);

  const r2 = calc({ items: [{ qty: 4, sale: 250000, cost: 180000 }] });
  eq('cost_total 4×180k', r2.cost_total, 720000);
  eq('net 4×250k', r2.net, 1000000);
  eq('profit', r2.profit, 280000);

  /* loss-making order */
  const r3 = calc({ items: [{ qty: 1, sale: 100000, cost: 120000 }] });
  eq('negative profit', r3.profit, -20000);
  ok('negative_profit warning', r.negative_profit === false && r3.negative_profit === true);

  /* orderProfit on a stored row */
  const stored = { items: [{ qty: 2, sale: 100, cost: 40, purchase_price: 40 }], net: 150 };
  eq('orderProfit derives cost', Calc.orderProfit(stored).cost_total, 80);
  eq('orderProfit derives profit', Calc.orderProfit(stored).profit, 70);
  const snapshotted = { cost_total: 900, profit: 300, net: 1200, items: [] };
  eq('orderProfit prefers snapshot cost', Calc.orderProfit(snapshotted).cost_total, 900);
  eq('orderProfit prefers snapshot profit', Calc.orderProfit(snapshotted).profit, 300);
}

/* ========================================================================== */
section('7) line price inheritance (variation overrides)');

{
  eq('undefined inherits', Calc.inheritPrice(undefined, 700), 700);
  eq('null inherits', Calc.inheritPrice(null, 700), 700);
  eq('empty string inherits', Calc.inheritPrice('', 700), 700);
  eq('0 is a real price', Calc.inheritPrice(0, 700), 0);

  const l = Calc.resolveLine({ sale: null, cost: null, product_sale: 650000, product_cost: 500000 });
  eq('resolve inherits sale', l.sale, 650000);
  eq('resolve inherits cost', l.cost, 500000);

  const v = Calc.resolveLine({ sale: 750000, cost: 610000, product_sale: 650000, product_cost: 500000 });
  eq('resolve override sale', v.sale, 750000);
  eq('resolve override cost', v.cost, 610000);

  /* a cart line with a blank variation price uses the product price */
  const r = calc({ items: [{ qty: 2, sale: null, cost: null, product_sale: 650000, product_cost: 500000 }] });
  eq('cart with inherited prices', r.sub, 1300000);
  eq('cart with inherited cost', r.cost_total, 1000000);

  const up = Calc.unitPrices(650000, 500000, S);
  eq('unitPrices cash', up.cash_price, 650000);
  eq('unitPrices snapp', up.snapp_price, Calc.roundToStep(650000 * 1.15, 5000));
  eq('unitPrices margin', up.margin, 150000);
}

/* ========================================================================== */
section('8) number parsing');

{
  const cases = [
    ['۵۰۰۰۰', 50000],
    ['500,000', 500000],
    ['1.5', null],          /* fractional is an error, never truncated */
    ['۵۰۰۰۰−', null],      /* trailing minus is rejected (values must be >= 0) */
    ['', null],
    ['abc', null],
    ['1٬500', 1500],
    ['  42  ', 42],
    ['۱۲۳۴', 1234],
    ['٩٨٧', 987],
  ];
  for (const [input, expected] of cases) {
    let got;
    try { got = Calc.parseMoney(input, 'bad'); } catch { got = null; }
    eq('parseMoney(' + JSON.stringify(input) + ')', got, expected);
  }
  eq('parseSnappPart 0 rejected', (() => { try { Calc.parseSnappPart('0'); return 'ok'; } catch { return 'throws'; } })(), 'throws');
  eq('parseCashPart 0 allowed', Calc.parseCashPart('0'), 0);
  eq('toEnDigits', Calc.toEnDigits('۱۲۳۴۵۶۷۸۹'), '123456789');
}

/* ========================================================================== */
section('9) postimport.js — barcode parsing and matching');

{
  /* pdf.js cells carry a transform matrix; x is the 5th element */
  const cell = (str, x, y) => ({ str, transform: [1, 0, 0, 1, x, y] });
  const BC1 = '111122223333444455556666';   /* invented, 24 digits */
  const BC2 = '999988887777666655554444';

  const table = [
    /* header */
    cell('ردیف', 10, 100), cell('عنوان مرسوله', 40, 100), cell('بارکد', 90, 100),
    cell('تاریخ ثبت', 150, 100), cell('مقصد', 200, 100), cell('نام ف', 240, 100),
    cell('نام گ', 270, 100), cell('وزن', 300, 100),
    /* row 1 */
    cell('1', 12, 90), cell('بسته', 45, 90), cell(BC1, 92, 90),
    cell('1405/01/01', 152, 90), cell('تهران', 202, 90), cell('دیوم', 242, 90),
    cell('رضایی', 272, 90), cell('250', 302, 90),
    /* row 2 — a barcode broken across two cells (26 digits) is not a valid
       24-digit code, but it must be reported instead of vanishing */
    cell('2', 12, 80), cell('بسته', 45, 80),
    cell('1234512345123', 92, 80), cell('4512345123456', 100, 80),
    cell('1405/01/02', 152, 80), cell('اصفهان', 202, 80), cell('دیوم', 242, 80),
    cell('مرادی', 272, 80), cell('300', 302, 80),
    /* totals — must be ignored */
    cell('0', 12, 70), cell('جمع کل', 92, 70), cell('550', 302, 70),
  ];

  const parsed = PostImport.parseItems(table);
  eq('parseItems returns rows + skipped', typeof parsed.rows, 'object');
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
  ok('row 1 produced candidates', matched[0].candidates.length > 0,
     JSON.stringify(matched[0]));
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
section('10) parse-customer.js — pasted customer text');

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
