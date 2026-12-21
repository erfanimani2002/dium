// Edge Function message tests — run with:
//   deno test supabase/functions/_shared/
//
// The fixtures are NOT hand-written: tools/capture-function-fixtures.mjs runs
// setup.sql on PGlite, creates cash / Snapp / mixed orders (with a variant and
// a discount), changes status and tracking, and writes the real orders, outbox,
// profiles and chat rows to captured.ts. Regenerate with:
//   node tools/capture-function-fixtures.mjs

import { CAPTURED } from './captured.ts';
import {
  appUrl,
  buildChannelText,
  buildEventDm,
  buildInvoice,
  buildPush,
  buildReceiptText,
  buildTrackingMissingDm,
  channelAction,
  dmRecipients,
  escapeHtml,
  faNum,
  itemLabel,
  jalaliDate,
  jalaliDateTime,
  mergeEvents,
  money,
  type Order,
  type OutboxRow,
  type Profile,
  parseReceiptCallback,
  pushRecipients,
  receiptKeyboard,
} from './format.ts';
import { MSG_HELP, MSG_LINKED, MSG_NOT_LINKED, MSG_STOPPED } from './webhook.ts';

/* ------------------------------------------------------------- tiny asserts */
function assert(cond: boolean, label: string, detail = '') {
  if (cond) {
    console.log('  PASS  ' + label);
  } else {
    throw new Error(label + (detail ? ' :: ' + detail : ''));
  }
}
function assertEquals<T>(actual: T, expected: T, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  assert(a === e, label, `expected ${e} got ${a}`);
}
function includes(haystack: string, needle: string, label: string) {
  assert(haystack.includes(needle), label, `missing ${JSON.stringify(needle)} in ${JSON.stringify(haystack)}`);
}
function excludes(haystack: string, needle: string, label: string) {
  assert(!haystack.includes(needle), label, `${JSON.stringify(needle)} should not appear`);
}

/* -------------------------------------------------------------- fixtures --- */
const ORDERS = CAPTURED.orders as unknown as Order[];
const OUTBOX = CAPTURED.outbox as unknown as OutboxRow[];
const PROFILES = CAPTURED.members as unknown as Profile[];
const M1 = CAPTURED.ids.m1;
const M2 = CAPTURED.ids.m2;
const CASH = ORDERS.find((o) => o.method === 'cash')!;
const SNAPP = ORDERS.find((o) => o.method === 'snapp')!;
const MIXED = ORDERS.find((o) => o.method === 'mixed')!;
const BASE = 'https://app.example';
const createdBy = (actor: string) => OUTBOX.find((r) => r.kind === 'order_created' && r.actor === actor)!;
const groupOf = (order: Order) => OUTBOX.filter((r) => r.order_id === order.id);
const changesOf = (order: Order) => groupOf(order).filter((r) => r.kind !== 'order_created');

/** Symbols or legacy names that must never reach a message. */
const FORBIDDEN = ['undefined', 'NaN', 'null', 'دلسانا', 'helia', 'mahdi',
  'سهم مغازه', 'سهم پیج', 'بر عهده', 'discount_bearer', 'owe', 'h_share'];
function clean(text: string, label: string) {
  for (const token of FORBIDDEN) excludes(text, token, `${label} must not contain ${JSON.stringify(token)}`);
}

/* ------------------------------------------ 7.2) Jalali date / formatting -- */
Deno.test('formatting: Jalali date, money and escaping', () => {
  assertEquals(jalaliDate('2024-03-20T12:00:00Z'), '۱۴۰۳/۰۱/۰۱', 'Nowruz day is 1 Farvardin 1403');
  assertEquals(jalaliDate('2026-10-09T09:30:00Z'), '۱۴۰۵/۰۷/۱۷', 'October 2026 is Mehr 1405');
  assertEquals(jalaliDateTime('2026-10-09T09:30:00Z'), '۱۴۰۵/۰۷/۱۷ — ۱۳:۰۰', 'date and time');
  assertEquals(money(840000), '۸۴۰٬۰۰۰', 'Persian money format');
  assertEquals(faNum(14), '۱۴', 'Persian digits');
  assertEquals(escapeHtml('<b> & "x"'), '&lt;b&gt; &amp; &quot;x&quot;', 'html escaping');
});

/* ---------------------------------- captured rows respect the money rules -- */
Deno.test('captured rows use the current schema (single admin role, no legacy labels)', () => {
  assertEquals(ORDERS.length, 3, 'cash + snapp + mixed are captured');
  assert(PROFILES.length >= 2 && PROFILES.every((p) => p.role === 'admin'), 'every login is an admin');
  const settings = CAPTURED.settings as unknown as { key: string; value: string }[];
  assert(settings.some((s) => s.key === 'telegram_paused'), 'settings carries telegram_paused');
  const links = CAPTURED.telegramLinks as unknown as { token: string; used: boolean }[];
  assert(links.length === 1 && links[0].used === false, 'one unused telegram link is captured');
  assertEquals((CAPTURED.pushSubscriptions as unknown as unknown[]).length, 1, 'one push subscription is captured');
});

Deno.test('captured orders satisfy the money invariants', () => {
  assertEquals(ORDERS.length, 3, 'cash + snapp + mixed are captured');
  for (const o of ORDERS) {
    const sub = o.items.reduce((n, it) => n + it.qty * it.sale, 0);
    assertEquals(sub, o.sub, `${o.method}: sub = Σ qty·sale`);
    assertEquals(o.sub - o.discount, o.net, `${o.method}: net = sub − discount`);
    assertEquals(o.net - o.cogs, o.profit, `${o.method}: profit = net − cogs`);
    assertEquals(o.snapp_charge + o.cash_charge, o.total, `${o.method}: total = snapp + cash`);
    assertEquals(o.net + o.shipping_fee, o.payout, `${o.method}: payout = net + shipping`);
    assertEquals(o.total, o.payout + o.snapp_fee, `${o.method}: total = payout + fee`);
    assertEquals(o.snapp_charge, o.snapp_deposit + o.snapp_fee, `${o.method}: snapp = deposit + fee`);
  }
});

/* --------------------------------------------------- 7.2) invoice DM ------ */
Deno.test('invoice DM shows real stored totals for every captured order', () => {
  for (const o of ORDERS) {
    const text = buildInvoice(o);
    clean(text, `${o.method} invoice`);
    includes(text, '🧾 فاکتور سفارش', `${o.method}: invoice header`);
    includes(text, `👤 مشتری: ${o.customer}`, `${o.method}: customer`);
    includes(text, `📞 تلفن: ${o.phone}`, `${o.method}: phone`);
    includes(text, `📍 آدرس: ${o.address}`, `${o.method}: address`);
    for (const it of o.items) {
      const variant = it.variant_name ? ` / ${it.variant_name}` : '';
      includes(text, `• ${it.name}${variant} × ${faNum(it.qty)} — ${money(it.sale)} تومان`, `${o.method}: item ${it.name}`);
    }
    includes(text, `🧮 جمع کالاها: ${money(o.sub)} تومان`, `${o.method}: subtotal = stored sub`);
    includes(text, `💰 مبلغ کل مشتری: ${money(o.total)} تومان`, `${o.method}: customer total`);
    includes(text, `📈 سود: ${money(o.profit)} تومان`, `${o.method}: profit line = stored profit`);
    includes(text, `📌 وضعیت: ${o.status === 'shipped' ? 'ارسال شده' : o.status === 'settled' ? 'تسویه شده' : 'در انتظار اسنپ‌پی'}`, `${o.method}: status label`);
    if (o.discount > 0) includes(text, `🏷 تخفیف: ${money(o.discount)} تومان`, `${o.method}: discount`);
    if (o.tracking) includes(text, `🚚 کد رهگیری: ${o.tracking}`, `${o.method}: tracking`);
    if (o.snapp_charge > 0) includes(text, `دریافتی اسنپ‌پی: ${money(o.snapp_charge)} تومان`, `${o.method}: snapp received`);
    if (o.cash_charge > 0) includes(text, `دریافتی نقدی / کارت: ${money(o.cash_charge)} تومان`, `${o.method}: cash received`);
    if (o.snapp_fee > 0) includes(text, `کارمزد اسنپ‌پی: ${money(o.snapp_fee)} تومان`, `${o.method}: snapp fee`);
    if (o.snapp_deposit > 0) includes(text, `واریزی اسنپ‌پی (به مغازه): ${money(o.snapp_deposit)} تومان`, `${o.method}: snapp settlement`);
  }

  // the variant name is part of the line, the product name alone is not enough
  const variantInvoice = buildInvoice(CASH);
  includes(variantInvoice, 'سرم ویتامین سی / ۳۰ میلی‌لیتر', 'variant name appears on the item line');
});

Deno.test('pure Snapp surcharge is the stored fee, inside the Snapp amount', () => {
  assert(SNAPP.snapp_fee > 0, 'the pure Snapp order has a surcharge');
  assertEquals(SNAPP.snapp_charge, SNAPP.snapp_deposit + SNAPP.snapp_fee, 'snapp_charge = deposit + fee');
  assertEquals(SNAPP.total, SNAPP.payout + SNAPP.snapp_fee, 'total = payout + fee');
  const text = buildInvoice(SNAPP);
  includes(text, `کارمزد اسنپ‌پی: ${money(SNAPP.snapp_fee)} تومان`, 'the surcharge is printed');
  includes(text, `دریافتی اسنپ‌پی: ${money(SNAPP.snapp_charge)} تومان`, 'the gross Snapp charge is printed');
  includes(text, `واریزی اسنپ‌پی (به مغازه): ${money(SNAPP.snapp_deposit)} تومان`, 'the net settlement is printed');
});

/* ------------------------------------------- channel post omits the profit -- */
Deno.test('channel post carries no money and no profit line', () => {
  const text = buildChannelText(CASH);
  includes(text, `👤 مشتری: <b>${CASH.customer}</b>`, 'customer line');
  includes(text, `📅 تاریخ ثبت: ${jalaliDate(CASH.created_at)}`, 'Jalali date');
  includes(text, `🚚 کد رهگیری: <code>${CASH.tracking}</code>`, 'tracking code');
  includes(text, `وضعیت: ارسال شده`, 'status');
  clean(text, 'channel text');
  excludes(text, '📈 سود', 'the channel post never shows the profit line');
  excludes(text, money(CASH.profit), 'the channel post never shows the profit');
  excludes(text, money(CASH.total), 'the channel post never shows the total');
  excludes(text, CASH.phone, 'the channel post never shows the phone');
  excludes(text, 'تهران', 'the channel post never shows the address');

  const cancelled = buildChannelText({ ...CASH, status: 'cancelled' });
  includes(cancelled, '❌ این سفارش لغو شد', 'a cancelled order gets the cancelled line');
  const noCode = buildChannelText({ ...CASH, tracking: '' });
  includes(noCode, '🚚 کد رهگیری: ⏳ هنوز ثبت نشده', 'an empty code falls back to the hourglass');
  const evil = buildChannelText({ ...CASH, customer: 'آقا <b>علی</b>' });
  includes(evil, '👤 مشتری: <b>آقا &lt;b&gt;علی&lt;/b&gt;</b>', 'customer names are html escaped');
});

/* --------------------------------------- merge + event text from real rows -- */
Deno.test('real outbox rows merge into one message per order', () => {
  const cashGroup = groupOf(CASH);
  assert(cashGroup.length >= 4, 'the cash order changed status and tracking');
  const m = mergeEvents(cashGroup);
  assert(m.has('order_created') && m.has('status_changed') && m.has('tracking_changed'), 'all three kinds are seen');
  assert(m.touchesChannel, 'the channel post has to be refreshed');
  assertEquals([...m.actors].sort(), [M1, M2].sort(), 'both actors appear in the group');

  const invoice = buildEventDm(CASH, m);
  assertEquals(invoice.kind, 'invoice', 'order_created makes the full invoice');
  clean(invoice.text, 'merged invoice');

  const snappGroup = mergeEvents(changesOf(SNAPP));
  assertEquals(snappGroup.statusTo, 'paid', 'the Snapp status group merges to its first change');
  const settled = buildEventDm(SNAPP, snappGroup);
  assertEquals(settled.kind, 'event', 'a status-only group is an event DM');
  includes(settled.text, '💵 پول سفارش', 'the paid text');
  clean(settled.text, 'settled event');

  // a shipped + tracking group shows the code
  const shipped = buildEventDm(CASH, mergeEvents([createdBy(M1), OUTBOX.find((r) => r.kind === 'tracking_changed')!]));
  includes(shipped.text, '🧾 فاکتور سفارش', 'order_created still wins over tracking');
});

Deno.test('invoice lines carry the brand; pre-brand snapshots keep their text', () => {
  // itemLabel: new snapshots join name + brand, old snapshots pass through
  assertEquals(itemLabel({ name: 'کانسیلر', brand: 'شارلوت', qty: 1, sale: 1 }), 'کانسیلر شارلوت', 'new line joins the brand');
  assertEquals(itemLabel({ name: 'کانسیلر', brand: 'لورآل پاریس', qty: 1, sale: 1 }), 'کانسیلر لورآل پاریس', 'a multi-word brand');
  assertEquals(itemLabel({ name: 'کانسیلر شارلوت', brand: 'شارلوت', legacy_name: true, qty: 1, sale: 1 }), 'کانسیلر شارلوت', 'a legacy line is never doubled');
  assertEquals(itemLabel({ name: 'کرم', brand: null, qty: 1, sale: 1 }), 'کرم', 'no brand, no trailing space');
  assertEquals(itemLabel({ name: 'کانسیلر', brand: '', qty: 1, sale: 1 }), 'کانسیلر', 'empty brand, no trailing space');

  const withItems = (items: Order['items']): Order => ({ ...CASH, items });
  const branded = buildInvoice(withItems([
    { product_id: 'p1', variant_id: null, name: 'کانسیلر', brand: 'شارلوت', legacy_name: false, qty: 1, sale: 500000, cost: 300000 },
  ]));
  includes(branded, '• کانسیلر شارلوت × ۱ — ۵۰۰٬۰۰۰ تومان', 'the invoice line shows name + brand');
  excludes(branded, 'شارلوت شارلوت', 'the brand is not doubled');

  const variantBranded = buildInvoice(withItems([
    { product_id: 'p2', variant_id: 'v1', name: 'سرم', brand: 'لورآل پاریس', legacy_name: false, variant_name: '۳۰ میلی‌لیتر', qty: 2, sale: 400000, cost: 300000 },
  ]));
  includes(variantBranded, '• سرم لورآل پاریس / ۳۰ میلی‌لیتر × ۲ — ۴۰۰٬۰۰۰ تومان', 'brand before the variant');

  const legacy = buildInvoice(withItems([
    { product_id: 'p3', variant_id: null, name: 'کانسیلر شارلوت', brand: 'شارلوت', legacy_name: true, qty: 1, sale: 650000, cost: 500000 },
  ]));
  includes(legacy, '• کانسیلر شارلوت × ۱ — ۶۵۰٬۰۰۰ تومان', 'an old snapshot prints exactly its stored name');
  excludes(legacy, 'کانسیلر شارلوت شارلوت', 'no doubling on a legacy line');

  const evil = buildInvoice(withItems([
    { product_id: 'p4', variant_id: null, name: 'کرم', brand: '<b>خطر</b>', legacy_name: false, qty: 1, sale: 1, cost: 1 },
  ]));
  includes(evil, '• کرم &lt;b&gt;خطر&lt;/b&gt; ×', 'the brand is html escaped');
  clean(evil, 'branded invoice');

  const normal = buildInvoice(withItems([
    { product_id: 'p5', variant_id: null, name: 'کرم', brand: 'دیوم', legacy_name: false, qty: 1, sale: 500000, cost: 300000, backorder_qty: 0 },
  ]));
  excludes(normal, 'پیش‌فروش', 'an in-stock line has no pre-order line');
  const backordered = buildInvoice(withItems([
    { product_id: 'p6', variant_id: null, name: 'کرم', brand: 'دیوم', legacy_name: false, qty: 4, sale: 500000, cost: 300000, backorder_qty: 2 },
  ]));
  includes(backordered, '⚠️ پیش‌فروش: کرم دیوم × ۲', 'the invoice adds one pre-order line with the backorder qty');
  clean(backordered, 'pre-order invoice');
});

/* ------------------------------------------------------- recipient rules --- */
function roles(profiles: Profile[]) {
  return profiles.map((p) => p.user_id).sort();
}
Deno.test('7.5 recipient selection from the real outbox actors', () => {
  // created by M1: DM reaches both (creator self-copy), push skips the creator
  const byM1 = mergeEvents([createdBy(M1)]);
  assertEquals(roles(dmRecipients(byM1, PROFILES)), [M1, M2].sort(), 'the creator also gets the invoice DM');
  assertEquals(roles(pushRecipients(byM1, PROFILES)), [M2], 'the creator is never pushed');
  assertEquals(roles(dmRecipients(mergeEvents([createdBy(M2)]), PROFILES)), [M1, M2].sort(), 'same for the other creator');

  // a status-only group with two actors reaches neither of them
  const settled = mergeEvents(changesOf(SNAPP));
  assertEquals(roles(dmRecipients(settled, PROFILES)), [], 'both actors are skipped for a status change');
  assertEquals(roles(pushRecipients(settled, PROFILES)), [], 'the same for push');

  // an actor-less event (the reminder) reaches everyone
  const reminder = mergeEvents([{ id: 99, kind: 'tracking_missing', order_id: null, actor: null, payload: { order_ids: [] } }]);
  assertEquals(roles(dmRecipients(reminder, PROFILES)), [M1, M2].sort(), 'an actor-less event reaches everyone');
  assertEquals(roles(pushRecipients(reminder, PROFILES)), [M1, M2].sort(), 'an actor-less push reaches everyone');
});

/* -------------------------------------------------------- tracking reminder */
Deno.test('tracking reminder lists at most ten customers', () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ customer: `مشتری ${i}`, days: 4 }));
  const reminder = buildTrackingMissingDm(many);
  assertEquals(reminder.split('•').length - 1, 10, 'at most ten customers are listed');
  includes(reminder, 'این سفارش‌ها هنوز کد رهگیری ندارند', 'the reminder headline');
  clean(reminder, 'reminder');
});

/* -------------------------------------------------------------- push text -- */
Deno.test('push payload is lock-screen safe and brand-correct', () => {
  const created = mergeEvents([createdBy(M1)]);
  const push = buildPush(CASH, created, BASE);
  assertEquals(push.title, 'سفارش جدید', 'new-order title');
  assertEquals(push.body, CASH.customer, 'body is only the customer name');
  assertEquals(push.tag, `${CASH.id}:order_created`, 'tag = order_id:kind');
  assertEquals(push.url, `${BASE}/manager?view=orders&order=${CASH.id}`, 'deep link');
  clean(push.title, 'push title');
  clean(push.body, 'push body');
  excludes(push.body, CASH.phone, 'no phone in a push');
  excludes(push.body, money(CASH.total), 'no amount in a push');

  const shipped = buildPush(CASH, mergeEvents([OUTBOX.find((r) => r.kind === 'tracking_changed')!]), BASE);
  assertEquals(shipped.title, 'کد رهگیری ثبت شد', 'tracking push title');

  /* the same helper builds Telegram buttons and push links: /manager, never "/" */
  assertEquals(
    appUrl('https://app.example', 'orders', 'o1'),
    'https://app.example/manager?view=orders&order=o1',
    'appUrl: origin, no trailing slash, with an order id',
  );
  assertEquals(
    appUrl('https://app.example/', 'orders'),
    'https://app.example/manager?view=orders',
    'appUrl: trailing slash, no order id',
  );
  assertEquals(
    appUrl('https://app.example/manager', 'products', 'o1'),
    'https://app.example/manager?view=products&order=o1',
    'appUrl: an APP_URL that already ends in /manager',
  );
  assertEquals(
    appUrl('https://app.example/manager/', 'settings'),
    'https://app.example/manager?view=settings',
    'appUrl: /manager plus a trailing slash is idempotent',
  );
  assertEquals(
    appUrl('', 'orders', 'o1'),
    '/manager?view=orders&order=o1',
    'appUrl: an empty APP_URL keeps a relative link',
  );
});

/* ------------------------------------------------ storefront receipt ------ */
Deno.test('a submitted receipt notifies the owner', () => {
  const receiptRow: OutboxRow = {
    id: 901, kind: 'receipt_submitted', order_id: CASH.id, actor: null,
    payload: { receipt_id: 'r1', kind: 'text' },
  };
  const m = mergeEvents([receiptRow]);
  const dm = buildEventDm(CASH, m);
  includes(dm.text, 'رسید', 'the receipt DM mentions the receipt');
  const push = buildPush(CASH, m, BASE);
  assertEquals(push.title, 'رسید جدید', 'the receipt push title');
  clean(dm.text, 'receipt dm');
});

/* ------------------------------------------------- channel idempotency ---- */
Deno.test('the channel is only touched when the text changed', () => {
  assertEquals(channelAction(null, null, 'h1'), 'create', 'first time posts a message');
  assertEquals(channelAction(77, 'h1', 'h1'), 'skip', 'an unchanged text is never re-sent');
  assertEquals(channelAction(77, 'h1', 'h2'), 'edit', 'a changed text is an edit');
  const before = buildChannelText({ ...CASH, tracking: '' });
  const after = buildChannelText(CASH);
  assert(before !== after, 'adding the code changes the channel text');
  assertEquals(channelAction(77, before, after), 'edit', 'so the message is edited, not reposted');
});

/* ------------------------------------------------ storefront receipt (4b) -- */
Deno.test('a receipt message carries the content, amount and status', () => {
  const text = buildReceiptText(CASH, { kind: 'text', text: 'پیگیری ۱۲۳۴' });
  includes(text, '🧾', 'the receipt header');
  includes(text, CASH.customer, 'the customer');
  includes(text, 'پیگیری ۱۲۳۴', 'the receipt text');
  includes(text, money(CASH.total), 'the amount');
  clean(text, 'receipt text');

  const img = buildReceiptText(CASH, { kind: 'image', text: '', path: 'X/y.png' });
  includes(img, '📷', 'an image receipt is announced');
  excludes(img, 'X/y.png', 'the storage path is never leaked');

  const bare = buildReceiptText(CASH, null);
  includes(bare, '🧾', 'a missing receipt row still renders');
  clean(bare, 'receipt without a row');
});

Deno.test('the receipt keyboard approves or rejects by callback data', () => {
  const kb = receiptKeyboard(CASH.id);
  assertEquals(kb.inline_keyboard.length, 1, 'one row of buttons');
  assertEquals(kb.inline_keyboard[0].length, 2, 'approve + reject');
  assertEquals(kb.inline_keyboard[0][0].callback_data, `rcpt:ok:${CASH.id}`, 'approve data');
  assertEquals(kb.inline_keyboard[0][1].callback_data, `rcpt:no:${CASH.id}`, 'reject data');
});

Deno.test('parseReceiptCallback accepts only the exact shape', () => {
  const ok = parseReceiptCallback(`rcpt:ok:${CASH.id}`);
  assertEquals(ok?.approve, true, 'approve parses');
  assertEquals(ok?.orderId, CASH.id, 'the order id round-trips');
  assertEquals(parseReceiptCallback(`rcpt:no:${CASH.id}`)?.approve, false, 'reject parses');
  assertEquals(parseReceiptCallback('rcpt:ok:not-a-uuid'), null, 'a non-uuid is rejected');
  assertEquals(parseReceiptCallback('rcpt:maybe:' + CASH.id), null, 'an unknown verb is rejected');
  assertEquals(parseReceiptCallback(''), null, 'empty data is rejected');
  assertEquals(parseReceiptCallback(undefined), null, 'undefined data is rejected');
});

/* ---------------------------------------- no message leaks a banned token -- */
Deno.test('no message contains undefined, NaN, دلسانا or a legacy label', () => {
  const messages: [string, string][] = [];
  for (const o of ORDERS) {
    messages.push([`invoice ${o.method}`, buildInvoice(o)]);
    messages.push([`channel ${o.method}`, buildChannelText(o)]);
    messages.push([`push ${o.method}`, buildPush(o, mergeEvents(groupOf(o)), BASE).title + '\n' +
      buildPush(o, mergeEvents(groupOf(o)), BASE).body]);
    for (const row of groupOf(o)) {
      messages.push([`event ${o.method}/${row.kind}`, buildEventDm(o, mergeEvents([row])).text]);
    }
  }
  messages.push(['help', MSG_HELP]);
  messages.push(['linked', MSG_LINKED]);
  messages.push(['not linked', MSG_NOT_LINKED]);
  messages.push(['stopped', MSG_STOPPED]);
  for (const [label, text] of messages) clean(text, label);
  includes(MSG_HELP, 'دیوم منیجر', 'the webhook help names the new brand');
});
