// Pure helpers for every message the notify / send-invoice functions send
// (masterprompt section 7). Nothing here touches the network or Deno globals,
// so the tests can run the whole message pipeline from captured rows without a
// database or a Telegram token.

export type OrderItem = {
  product_id?: string;
  variant_id?: string | null;
  name: string;
  variant_name?: string | null;
  /** brand snapshot text (new orders). Absent on rows captured before brands. */
  brand?: string | null;
  /** true for snapshots taken before brands: `name` already contains the brand */
  legacy_name?: boolean;
  qty: number;
  /** the resolved sale price per unit (variant override or product price) */
  sale: number;
  /** the resolved purchase price per unit, snapshot in the order line */
  cost?: number;
  /** units of this line that were not in real stock (phantom / pre-order) */
  backorder_qty?: number;
};

/**
 * The one-line product name of an order line. New snapshots join «{name} {brand}»
 * (brand last, the shop's own convention); snapshots taken before brands existed
 * keep exactly the text they were stored with, so an old invoice never changes.
 */
export function itemLabel(it: OrderItem): string {
  const name = String(it.name ?? '');
  if (it.legacy_name) return name;
  const brand = String(it.brand ?? '').trim();
  return brand ? `${name} ${brand}`.trim() : name;
}

export type Order = {
  id: string;
  created_at: string;
  customer: string;
  phone: string;
  address: string;
  postal_code: string;
  items: OrderItem[];
  method: string;
  shipping_method: string;
  shipping_payment_method?: string | null;
  shipping_fee: number;
  discount: number;
  /** Σ qty·sale */
  sub: number;
  /** sub − discount */
  net: number;
  /** Σ qty·cost */
  cogs: number;
  /** net − cogs */
  profit: number;
  /** snapp_charge + cash_charge */
  total: number;
  /** net + shipping_fee — what the business keeps */
  payout: number;
  snapp_part: number;
  snapp_charge: number;
  cash_charge: number;
  fee_in_snapp?: boolean | null;
  snapp_fee: number;
  snapp_deposit: number;
  status: string;
  tracking: string;
  note: string;
};

export type OutboxRow = {
  id: number;
  kind: string;
  order_id: string | null;
  actor: string | null;
  payload: Record<string, unknown>;
};

/* ------------------------------------------------------------------ labels */
export const STATUS_LABEL: Record<string, string> = {
  new: 'جدید',
  awaiting_snapp: 'در انتظار اسنپ‌پی',
  paid: 'پرداخت شده',
  settled: 'تسویه شده',
  shipped: 'ارسال شده',
  delivered: 'تحویل شده',
  cancelled: 'لغو شده',
};

export function statusLabel(s: string): string {
  return STATUS_LABEL[s] ?? s;
}
export function shippingLabel(s: string): string {
  return s === 'post' ? 'پست' : 'پیک';
}
export function methodLabel(m: string): string {
  if (m === 'snapp') return 'اسنپ‌پی';
  if (m === 'mixed') return 'ترکیبی (نقدی + اسنپ‌پی)';
  return 'نقدی / کارت';
}
/** The shipping fee has only two channels (cash includes card). */
export function shippingPaymentLabel(m: string | null | undefined): string {
  return m === 'snapp' ? 'اسنپ‌پی' : 'نقدی / کارت';
}
/** Old rows had shipping paid through the same channel as the goods. */
export function shippingPaymentMethod(order: Pick<Order, 'method' | 'shipping_payment_method'>): string {
  const v = order.shipping_payment_method;
  if (v === 'cash' || v === 'snapp') return v;
  return order.method === 'mixed' ? 'cash' : order.method;
}

/* --------------------------------------------------------------- formatting */
const moneyFmt = new Intl.NumberFormat('fa-IR');

/** Persian digits with the Persian thousands separator: ۸۴۰٬۰۰۰ */
export function money(value: number | null | undefined): string {
  return moneyFmt.format(Number(value ?? 0));
}

/** Persian digits for small numbers (counts, days). */
export function faNum(value: number | null | undefined): string {
  return moneyFmt.format(Number(value ?? 0));
}

const dateFmt = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Asia/Tehran',
});

const timeFmt = new Intl.DateTimeFormat('fa-IR', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Asia/Tehran',
});

/** Jalali date in Asia/Tehran — ۱۴۰۵/۰۷/۱۷ */
export function jalaliDate(iso: string | Date): string {
  return dateFmt.format(toDate(iso));
}

/** Jalali date and time — ۱۴۰۵/۰۷/۱۷ — ۱۳:۰۰ */
export function jalaliDateTime(iso: string | Date): string {
  const d = toDate(iso);
  return `${jalaliDate(d)} — ${timeFmt.format(d)}`;
}

function toDate(v: string | Date): Date {
  return v instanceof Date ? v : new Date(v);
}

/** Escape the characters Telegram parses as markup. */
export function escapeHtml(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** `${origin}/manager?view=orders&order=…` — APP_URL is the site ORIGIN only.
 *  Trailing slashes and an accidental trailing `/manager` are stripped, so the
 *  helper is idempotent and can never produce `/manager/manager`. */
export function appUrl(baseUrl: string, view: string, orderId?: string | null): string {
  const origin = (baseUrl ?? '')
    .replace(/\/+$/, '')
    .replace(/\/manager$/, '')
    .replace(/\/+$/, '');
  return orderId
    ? `${origin}/manager?view=${view}&order=${orderId}`
    : `${origin}/manager?view=${view}`;
}

export const NO_TRACKING = '⏳ هنوز ثبت نشده';
export const BRAND = 'دیوم منیجر';

/* ------------------------------------------------------- outbox group merge */
export type Merged = {
  rows: OutboxRow[];
  kinds: string[];
  has: (kind: string) => boolean;
  actors: string[];
  /** status_changed payload */
  statusFrom: string | null;
  statusTo: string | null;
  /** tracking_changed payload */
  trackingFrom: string | null;
  trackingTo: string | null;
  pinned: boolean | null;
  pinNote: string | null;
  reminderOrderIds: string[];
  /** the channel message has to be created or edited */
  touchesChannel: boolean;
};

/**
 * One order, several outbox rows -> ONE message. The new trigger emits
 * `order_created`, `status_changed`, `tracking_changed` and `pin_changed`
 * (masterprompt 7.4); `tracking_missing` rows belong to no order.
 */
export function mergeEvents(rows: OutboxRow[]): Merged {
  const kinds: string[] = [];
  for (const r of rows) if (!kinds.includes(r.kind)) kinds.push(r.kind);
  const has = (k: string) => kinds.includes(k);
  const find = (k: string) => rows.find((r) => r.kind === k);

  const st = find('status_changed')?.payload ?? {};
  const tr = find('tracking_changed')?.payload ?? {};
  const pin = find('pin_changed')?.payload ?? {};
  const tm = find('tracking_missing')?.payload ?? {};

  const statusTo = typeof st.to === 'string' ? (st.to as string) : null;

  return {
    rows,
    kinds,
    has,
    actors: [...new Set(rows.map((r) => r.actor).filter((a): a is string => !!a))],
    statusFrom: typeof st.from === 'string' ? (st.from as string) : null,
    statusTo,
    trackingFrom: typeof tr.from === 'string' ? (tr.from as string) : null,
    trackingTo: typeof tr.to === 'string' ? (tr.to as string) : null,
    pinned: typeof pin.pinned === 'boolean' ? (pin.pinned as boolean) : null,
    pinNote: typeof pin.note === 'string' ? (pin.note as string) : null,
    reminderOrderIds: Array.isArray(tm.order_ids) ? (tm.order_ids as string[]) : [],
    // The channel post shows the customer, the status and the tracking code.
    touchesChannel: has('order_created') || has('status_changed') || has('tracking_changed'),
  };
}

/* ------------------------------------------------- recipients (7.5) ------ */
export type Profile = { user_id: string; role: string };

/**
 * The actor is never notified — with ONE exception: whoever CREATES an invoice
 * also receives that same invoice in their own Telegram, so a new invoice
 * reaches every linked user. Everything else skips the actor; an actor-less
 * event (the tracking reminder) reaches everyone.
 *
 * Web Push keeps its rule: an actor never gets a push for their own action.
 */
export function dmRecipients(m: Merged, profiles: Profile[]): Profile[] {
  if (m.has('order_created')) return profiles;
  return pushRecipients(m, profiles);
}

/** The actor is never pushed. */
export function pushRecipients(m: Merged, profiles: Profile[]): Profile[] {
  if (m.actors.length === 0) return profiles;
  return profiles.filter((p) => !m.actors.includes(p.user_id));
}

/* ------------------------------------------------- channel message (9.3) */
export type ChannelAction = 'create' | 'edit' | 'skip';

/**
 * Idempotency: the final text is hashed, and Telegram is only called when
 * something actually changed.
 *   no message yet           -> create
 *   message, same hash       -> skip
 *   message, different hash  -> edit (the caller falls back to create when
 *                               Telegram reports the message is gone)
 */
export function channelAction(
  currentMessageId: number | null,
  currentHash: string | null,
  nextHash: string,
): ChannelAction {
  if (!currentMessageId) return 'create';
  return currentHash === nextHash ? 'skip' : 'edit';
}

/**
 * The public channel post is customer-facing and never carries money. The
 * profit line exists only in the invoice DM (masterprompt 7.2).
 */
export function buildChannelText(order: Order, cancelledLine = false): string {
  const lines = [
    `👤 مشتری: <b>${escapeHtml(order.customer)}</b>`,
    `📅 تاریخ ثبت: ${jalaliDate(order.created_at)}`,
    `🚚 کد رهگیری: ${order.tracking ? `<code>${escapeHtml(order.tracking)}</code>` : NO_TRACKING}`,
    `وضعیت: ${statusLabel(order.status)}`,
  ];
  if (cancelledLine || order.status === 'cancelled') lines.push('❌ این سفارش لغو شد');
  return lines.join('\n');
}

/* ------------------------------------------------------- invoice DM (7.2) */
/** items with variant names, subtotal, discount, shipping, total, method
 *  (Snapp/cash split for mixed) and a profit line. */
export function buildInvoice(order: Order): string {
  const total = money(order.total);
  const shipFee = Math.max(0, Number(order.shipping_fee ?? 0));
  const shipPay = shippingPaymentMethod(order);
  const shipSnap = shipPay === 'snapp' ? shipFee : 0;
  const snap = Math.max(0, Number(order.snapp_charge ?? 0));
  const cash = Math.max(0, Number(order.cash_charge ?? 0));
  const goodsSnap = Math.max(0, snap - shipSnap);
  const goodsCash = Math.max(0, cash - (shipFee - shipSnap));

  const lines: string[] = [];
  lines.push(`🧾 فاکتور سفارش — ${jalaliDateTime(order.created_at)}`);
  lines.push(`👤 مشتری: ${escapeHtml(order.customer)}`);
  lines.push(`📞 تلفن: ${escapeHtml(order.phone)}`);
  lines.push(`📍 آدرس: ${escapeHtml(order.address)}`);
  lines.push(`📮 کد پستی: ${escapeHtml(order.postal_code)}`);
  lines.push('');
  lines.push('🛍 کالاها:');
  for (const it of order.items) {
    const variant = it.variant_name ? ` / ${escapeHtml(it.variant_name)}` : '';
    lines.push(`• ${escapeHtml(itemLabel(it))}${variant} × ${faNum(it.qty)} — ${money(it.sale)} تومان`);
  }
  const backorderItems = order.items.filter((it) => Number(it.backorder_qty ?? 0) > 0);
  if (backorderItems.length) {
    lines.push(`⚠️ پیش‌فروش: ${backorderItems.map((it) => {
      const variant = it.variant_name ? ` / ${escapeHtml(it.variant_name)}` : '';
      return `${escapeHtml(itemLabel(it))}${variant} × ${faNum(Number(it.backorder_qty ?? 0))}`;
    }).join('، ')}`);
  }
  lines.push(`🧮 جمع کالاها: ${money(order.sub)} تومان`);
  if (Number(order.discount ?? 0) > 0) {
    lines.push(`🏷 تخفیف: ${money(order.discount)} تومان`);
  }
  lines.push(`🚚 ارسال: ${shippingLabel(order.shipping_method)} — ${money(shipFee)} تومان`);
  lines.push(`💰 مبلغ کل مشتری: ${total} تومان`);
  lines.push('');
  lines.push(`💳 پرداخت کالا — ${methodLabel(order.method)}: ${money(order.net)} تومان`);
  lines.push(`🚚 پرداخت ارسال — ${shippingPaymentLabel(shipPay)}: ${money(shipFee)} تومان`);
  if (order.method === 'mixed') {
    if (order.fee_in_snapp) {
      lines.push(`اسنپ‌پی کالا (مشتری، شامل کارمزد اسنپ‌پی ${money(order.snapp_fee)}): ${money(goodsSnap)} تومان`);
      lines.push(`نقدی / کارت کالا (مشتری): ${money(goodsCash)} تومان`);
    } else {
      lines.push(`اسنپ‌پی کالا (مشتری): ${money(goodsSnap)} تومان`);
      lines.push(`نقدی / کارت کالا (مشتری، شامل کارمزد اسنپ‌پی ${money(order.snapp_fee)}): ${money(goodsCash)} تومان`);
    }
  }
  if (snap > 0) lines.push(`دریافتی اسنپ‌پی: ${money(snap)} تومان`);
  if (cash > 0) lines.push(`دریافتی نقدی / کارت: ${money(cash)} تومان`);
  if (Number(order.snapp_fee ?? 0) > 0) {
    lines.push(`کارمزد اسنپ‌پی: ${money(order.snapp_fee)} تومان`);
  }
  if (Number(order.snapp_deposit ?? 0) > 0) {
    lines.push(`واریزی اسنپ‌پی (به مغازه): ${money(order.snapp_deposit)} تومان`);
  }
  lines.push('');
  lines.push(`📈 سود: ${money(order.profit)} تومان`);
  lines.push(`📌 وضعیت: ${statusLabel(order.status)}`);
  lines.push(`🚚 کد رهگیری: ${order.tracking ? escapeHtml(order.tracking) : NO_TRACKING}`);
  if (order.note) lines.push(`📝 یادداشت: ${escapeHtml(order.note)}`);
  return lines.join('\n');
}

/* ------------------------------------------------------- event DM (7.3) */
export type DmMessage =
  | { kind: 'invoice'; text: string }
  | { kind: 'event'; text: string };

/** One merged group produces exactly one message. */
export function buildEventDm(order: Order | null, m: Merged): DmMessage {
  if (m.has('order_created')) {
    if (!order) throw new Error('an order event without an order');
    return { kind: 'invoice', text: buildInvoice(order) };
  }
  if (!order) throw new Error('an order event without an order');

  const customer = order.customer;
  const lines: string[] = [];

  if (m.statusTo === 'cancelled') {
    lines.push(`❌ سفارش ${customer} لغو شد`);
  } else if (m.statusTo === 'shipped') {
    lines.push(`📦 سفارش ${customer} ارسال شد`);
    lines.push(order.tracking ? `🚚 کد رهگیری: <code>${escapeHtml(order.tracking)}</code>` : '⏳ کد رهگیری هنوز ثبت نشده');
  } else if (m.statusTo === 'delivered') {
    lines.push(`✅ سفارش ${customer} تحویل شد`);
  } else if (m.statusTo === 'settled') {
    lines.push(`✅ تسویه شد. سفارش ${customer} آماده ارسال است`);
  } else if (m.statusTo === 'paid') {
    lines.push(`💵 پول سفارش ${customer} رسید`);
  } else if (m.has('receipt_submitted')) {
    lines.push(`🧾 رسید سفارش ${customer} ثبت شد و در انتظار بررسی است`);
  } else if (m.has('tracking_changed')) {
    lines.push(
      m.trackingTo
        ? `🚚 کد رهگیری سفارش ${customer}: <code>${escapeHtml(m.trackingTo)}</code>`
        : `🚚 کد رهگیری سفارش ${customer} پاک شد`,
    );
  } else if (m.pinned !== null) {
    lines.push(
      m.pinned
        ? `📌 سفارش ${customer} سنجاق شد${m.pinNote ? `: ${escapeHtml(m.pinNote)}` : ''}`
        : `سنجاق سفارش ${customer} برداشته شد`,
    );
  } else {
    lines.push(`به‌روزرسانی سفارش ${customer}`);
  }

  return { kind: 'event', text: lines.join('\n') };
}

/* ----------------------------------------------- storefront receipt (4b) */

export type ReceiptInfo = { kind: string; text: string; path?: string };

/** The owner's receipt DM: the content, the amount and the order status. */
export function buildReceiptText(order: Order, receipt: ReceiptInfo | null): string {
  const lines = [`🧾 رسید سفارش ${order.customer}`];
  if (receipt && receipt.kind === 'text' && receipt.text) {
    lines.push(`📝 ${escapeHtml(receipt.text)}`);
  } else if (receipt && receipt.kind === 'image') {
    lines.push('📷 تصویر رسید');
  }
  lines.push(`💰 مبلغ: ${money(order.total)} تومان`);
  lines.push(`📌 وضعیت: ${statusLabel(order.status)}`);
  return lines.join('\n');
}

/** Inline keyboard under a receipt: approve / reject. */
export function receiptKeyboard(orderId: string): {
  inline_keyboard: { text: string; callback_data: string }[][];
} {
  return {
    inline_keyboard: [[
      { text: '✅ تأیید پرداخت', callback_data: `rcpt:ok:${orderId}` },
      { text: '❌ رد رسید', callback_data: `rcpt:no:${orderId}` },
    ]],
  };
}

/** Parse a receipt callback button's data (`rcpt:ok:<uuid>` / `rcpt:no:<uuid>`). */
export function parseReceiptCallback(
  data: string | undefined | null,
): { approve: boolean; orderId: string } | null {
  const m = /^rcpt:(ok|no):([0-9a-fA-F-]{36})$/.exec(String(data ?? ''));
  if (!m) return null;
  return { approve: m[1] === 'ok', orderId: m[2] };
}

/** Daily reminder: up to 10 customers with the days since shipping. */
export function buildTrackingMissingDm(entries: { customer: string; days: number }[]): string {
  const shown = entries.slice(0, 10);
  const list = shown.map((e) => `• ${e.customer} (${faNum(e.days)} روز)`).join('\n');
  const more = entries.length > shown.length ? `\n+ ${faNum(entries.length - shown.length)} مورد دیگر` : '';
  return `⏳ این سفارش‌ها هنوز کد رهگیری ندارند:\n${list}${more}`;
}

/* ------------------------------------------------------------- push (8.4) */
export type PushMessage = {
  title: string;
  body: string;
  tag: string;
  url: string;
  orderIds: string[];
};

export function buildPush(order: Order | null, m: Merged, baseUrl: string): PushMessage {
  const customer = order?.customer ?? '';
  const orderId = order?.id ?? null;
  let title = BRAND;
  let body = '';

  if (m.has('order_created')) {
    title = 'سفارش جدید';
    body = customer;
  } else if (m.statusTo === 'cancelled') {
    title = 'سفارش لغو شد';
    body = customer;
  } else if (m.statusTo === 'settled') {
    title = 'آماده ارسال';
    body = customer;
  } else if (m.statusTo === 'shipped' || m.has('tracking_changed')) {
    title = 'کد رهگیری ثبت شد';
    body = customer;
  } else if (m.statusTo === 'paid') {
    title = 'پول سفارش رسید';
    body = customer;
  } else if (m.has('receipt_submitted')) {
    title = 'رسید جدید';
    body = customer;
  } else if (m.pinned !== null) {
    title = m.pinned ? 'سفارش سنجاق شد' : 'سنجاق سفارش برداشته شد';
    body = customer;
  } else {
    title = 'به‌روزرسانی';
    body = customer;
  }

  return {
    title,
    body,
    tag: `${orderId ?? 'order'}:${m.kinds[0] ?? 'event'}`,
    url: appUrl(baseUrl, 'orders', orderId),
    orderIds: orderId ? [orderId] : [],
  };
}
