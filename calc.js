/* calc.js — the single source of truth for all money and profit calculations.
   Pure functions, integers only (toman). The only float allowed is the
   Snapp multiplier, which is applied and then rounded to rounding_step.
   The same formulas are implemented server-side in setup.sql (create_order
   via order_amounts) and mirrored by tests.html and tools/run-tests.mjs.

   dium manager model (AGENTS.md §4):
     per line    : sale (قیمت فروش), purchase (قیمت خرید), qty
     sub         = Σ qty · sale
     cogs        = Σ qty · purchase          (cost of goods sold)
     net         = sub - discount            (flat discount, no bearer)
     profit      = net - cogs                (gross profit of the goods)

   Payment channels (identical to the original Delsana v5 model, because only
   the partner split was removed):
     cash   : total = net + shipping_fee
     snapp  : total = roundToStep(net · mult, step) + shipping_fee
     mixed  : the seller enters the CASH part C (goods only); the Snapp part is
              P = snappRound(net - C) with tolerance ±MIXED_TOLERANCE, and the
              fee lives INSIDE the Snapp amount (fee_in_snapp = true):
                remaining  = net - C
                expected   = snappRound(remaining, mult, MIXED_ROUND)
                |P - expected| <= MIXED_TOLERANCE
                fee = C + P - net  (>= 0)
     shipping_fee is never multiplied; it is routed to the channel chosen by
     shipping_payment_method (default: follows the goods method, mixed -> cash).

   Invariants asserted for EVERY order:
     1. snapp_charge + cash_charge      === total
     2. snapp_deposit + cash_charge     === payout
     3. goods_charge + shipping_charge  === total
     4. profit + cost_total             === net */
(function (root) {
  'use strict';

  var SHIPPING = ['post', 'courier'];
  var METHODS = ['cash', 'snapp', 'mixed'];
  /* how the shipping fee itself is paid: cash (or card, same channel) / Snapp */
  var SHIPPING_PAYMENTS = ['cash', 'snapp'];
  var MAX_SAFE = 9007199254740991;

  /* Float-safe rounding to a step.
     Without the 1e-9 nudge a value that should land exactly on a .5
     boundary (e.g. 402500 / 5000 = 80.5) can arrive as 80.49999999999999
     because of float noise and round down, giving a different result than
     the exact `numeric` math used by Postgres. */
  function roundToStep(x, step) {
    if (!isFinite(x)) throw new Error('roundToStep: مقدار عدد نیست');
    var s = Math.floor(Math.abs(step)) > 0 ? Math.floor(Math.abs(step)) : 1;
    return Math.round(x / s + 1e-9) * s;
  }

  /* Exact snapp rounding: round(amount × multiplier / step) × step, half up
     for positives — identical to Postgres round(amount × mult / step) × step.
     The multiplier is converted to an exact rational from its DECIMAL STRING
     (String(mult)), never from float arithmetic, so 1.15 is exactly 115/100. */
  var multCache = {};
  function parseMultiplierRational(mult) {
    var key = String(mult);
    if (multCache[key]) return multCache[key];
    var n = Number(mult);
    if (!isFinite(n) || n <= 0 || n > 10) throw new Error('ضریب اسنپ‌پی نامعتبر است');
    var m = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(String(mult).trim());
    if (!m) throw new Error('ضریب اسنپ‌پی نامعتبر است');
    var digits = m[1] + (m[2] || '');
    var a = BigInt(digits);
    var b = 10n ** BigInt((m[2] || '').length);
    var exp = m[3] ? parseInt(m[3], 10) : 0;
    if (exp > 0) a = a * (10n ** BigInt(exp));
    else if (exp < 0) b = b * (10n ** BigInt(-exp));
    if (a <= 0n) throw new Error('ضریب اسنپ‌پی نامعتبر است');
    var r = { a: a, b: b };
    multCache[key] = r;
    return r;
  }

  function snappRound(amount, multiplier, step) {
    var n = Number(amount);
    if (!isFinite(n) || Math.floor(n) !== n || n < 0 || n > MAX_SAFE) {
      throw new Error('snappRound: مقدار باید عدد صحیح نامنفی باشد');
    }
    var s = Math.floor(Number(step));
    if (!isFinite(s) || s <= 0) throw new Error('گرد کردن باید عدد مثبت باشد');
    var r = parseMultiplierRational(multiplier);
    /* floor((2·n·a + b·s) / (2·b·s)) · s: exact round-half-up for positives. */
    var q = (2n * BigInt(n) * r.a + r.b * BigInt(s)) / (2n * r.b * BigInt(s));
    return Number(q * BigInt(s));
  }

  /* Persian/Arabic digits -> ASCII (calc.js stays dependency-free). */
  var FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
  var AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
  function toEnDigits(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/[۰-۹]/g, function (d) { return String(FA_DIGITS.indexOf(d)); })
      .replace(/[٠-٩]/g, function (d) { return String(AR_DIGITS.indexOf(d)); });
  }

  var SNAPP_PART_MSG = 'مبلغ اسنپ‌پی باید عدد صحیح و حداقل ۱ باشد';
  var CASH_PART_MSG = 'مبلغ نقدی باید عدد صحیح و ۰ یا بیشتر باشد';
  /* Parse a toman amount (single source of truth for the number rule in the
     new-order form AND the tests): Persian/Arabic digits, thousand separators
     and a trailing-dash minus are accepted; a fractional value (1.5, ۵٫۵) is
     an error, never silently truncated. Throws msg. */
  function parseMoney(text, msg) {
    if (text === null || text === undefined) throw new Error(msg);
    var t = toEnDigits(text).replace(/[−–—]/g, '-').replace(/[\s,٬]/g, '');
    var m = /^(-?)(\d+)(?:[.٫](\d+))?$/.exec(t);
    if (!m) throw new Error(msg);
    if (m[3] && !/^0+$/.test(m[3])) throw new Error(msg);
    var v = Number((m[1] || '') + m[2]);
    if (!isFinite(v) || v < 0 || v > MAX_SAFE) throw new Error(msg);
    return v;
  }
  function parseSnappPart(text) {
    var v = parseMoney(text, SNAPP_PART_MSG);
    if (v < 1) throw new Error(SNAPP_PART_MSG);
    return v;
  }
  function parseCashPart(text) {
    return parseMoney(text, CASH_PART_MSG);
  }

  /* v5 mixed constants. Suggestion amounts are shown rounded to the nearest
     1000; the entered Snapp amount may drift by at most MIXED_TOLERANCE. */
  var MIXED_ROUND = 1000;
  var MIXED_TOLERANCE = 5000;

  /* Exact half-up round of amount / multiplier (BigInt). */
  function snappInverseRound(amount, multiplier) {
    var n = Number(amount);
    if (!isFinite(n) || Math.floor(n) !== n || n < 0 || n > MAX_SAFE) {
      throw new Error('snappInverseRound: مقدار باید عدد صحیح نامنفی باشد');
    }
    var r = parseMultiplierRational(multiplier);
    var q = (2n * BigInt(n) * r.b + r.a) / (2n * r.a);
    return Number(q);
  }

  /* A blank variation price inherits the product's (AGENTS.md §3.3).
     `undefined`, `null` and `''` mean "inherit"; 0 is a real price. */
  function inheritPrice(value, fallback) {
    if (value === undefined || value === null || value === '') return fallback;
    return value;
  }

  /* Resolve the effective sale/purchase price of one cart line.
     line: { qty, sale, cost }  — sale/cost may be null to inherit. */
  function resolveLine(line) {
    var sale = Math.floor(Number(inheritPrice(line.sale, line.product_sale) || 0));
    var cost = Math.floor(Number(inheritPrice(line.cost, line.product_cost) || 0));
    if (!isFinite(sale) || sale < 0) throw new Error('قیمت فروش نباید منفی باشد');
    if (!isFinite(cost) || cost < 0) throw new Error('قیمت خرید نباید منفی باشد');
    return { sale: sale, cost: cost };
  }

  /* inputs:
       items: [{ qty, sale, cost }]   (resolved order snapshots)
       discount                        (flat, no bearer)
       shipping_method:  'post'|'courier'
       payment_method:   'cash'|'snapp'|'mixed'   (how the goods are paid)
       shipping_payment_method: 'cash'|'snapp'    (how the shipping fee is paid;
         omitted -> follows the goods method, mixed -> cash, matching old rows)
       post_fee, snapp_multiplier, rounding_step  (settings/snapshot values)
       snapp_part: the Snapp charge P (mixed only)
       cash_part:  the cash part C (mixed only)
       fee_in_snapp: true for rows created by the current model
     returns every derived amount as integers. */
  function calcOrder(inp) {
    if (!inp || !Array.isArray(inp.items) || inp.items.length === 0) {
      throw new Error('لیست کالاها الزامی است');
    }

    var postFee = Math.floor(Number(inp.post_fee) || 0);
    var step = Math.floor(Number(inp.rounding_step) || 1);
    var mult = Number(inp.snapp_multiplier);
    if (!isFinite(mult)) mult = 1;
    var ship = inp.shipping_method || 'courier';
    var method = inp.payment_method || inp.goods_payment_method || 'cash';
    var shipPay = inp.shipping_payment_method;
    if (shipPay === undefined || shipPay === null || shipPay === '') {
      shipPay = method === 'mixed' ? 'cash' : method;
    }

    if (SHIPPING.indexOf(ship) === -1) throw new Error('روش ارسال نامعتبر است');
    if (METHODS.indexOf(method) === -1) throw new Error('روش پرداخت نامعتبر است');
    if (SHIPPING_PAYMENTS.indexOf(shipPay) === -1) throw new Error('روش پرداخت هزینه ارسال نامعتبر است');

    var sub = 0, costTotal = 0;
    for (var i = 0; i < inp.items.length; i++) {
      var it = inp.items[i];
      var q = Math.floor(Number(it.qty) || 0);
      var price = resolveLine(it);
      if (q <= 0) throw new Error('تعداد باید حداقل ۱ باشد');
      sub += q * price.sale;
      costTotal += q * price.cost;
    }

    var discount = Math.floor(Number(inp.discount) || 0);
    if (discount < 0) throw new Error('تخفیف نباید منفی باشد');
    if (discount > sub) throw new Error('تخفیف از مبلغ کالاها بیشتر است');

    var shipping_fee = ship === 'post' ? postFee : 0;
    var net = sub - discount;

    /* A Snapp part on a cash/snapp order is rejected, never ignored. */
    var sRaw = inp.snapp_part;
    var sProvided = !(sRaw === undefined || sRaw === null || sRaw === '' || Number(sRaw) === 0);
    if (method !== 'mixed' && sProvided) {
      throw new Error('مبلغ اسنپ‌پی فقط برای پرداخت ترکیبی است');
    }

    /* Snapp Pay settles the same amount a cash sale would produce. */
    var payout = net + shipping_fee;

    /* the shipping fee is never multiplied; it is routed to the channel the
       seller picked for it */
    var shipping_snapp = shipPay === 'snapp' ? shipping_fee : 0;
    var shipping_cash = shipping_fee - shipping_snapp;

    var customer_total;
    var snapp_part = 0, snapp_charge = 0, cash_charge = 0;
    var snapp_deposit = 0, snapp_fee = 0, snapp_fee_clamped = false;
    var goods_snapp_charge = 0, goods_cash_charge = 0;
    var cash_part = 0, remaining_goods = 0, expected_snapp = 0;
    var feeInSnapp = !!inp.fee_in_snapp;

    if (method === 'mixed' && feeInSnapp) {
      var C = parseCashPart(inp.cash_part);
      var P = parseSnappPart(sRaw);
      var remaining = net - C;
      if (remaining <= 0) {
        throw new Error('مبلغ نقدی نباید از مبلغ کالاها پس از تخفیف بیشتر یا برابر باشد؛ برای پرداخت کامل از روش نقدی استفاده کنید');
      }
      var expectedSnap = snappRound(remaining, mult, MIXED_ROUND);
      if (Math.abs(P - expectedSnap) > MIXED_TOLERANCE) {
        throw new Error('مبلغ اسنپ‌پی واردشده ' + P + ' تومان با نقدی ' + C + ' تومان هم‌خوانی ندارد؛ مبلغ مورد انتظار اسنپ‌پی ' + expectedSnap + ' تومان است');
      }
      snapp_fee = C + P - net;
      if (snapp_fee < 0) {
        throw new Error('مبلغ اسنپ‌پی واردشده ' + P + ' تومان از باقی‌مانده کالاها ('
          + remaining + ' تومان) بعد از نقدی کمتر است؛ نقدی و مبلغ اسنپ‌پی را با هم بررسی کنید');
      }
      snapp_part = P;
      cash_part = C;
      remaining_goods = remaining;
      expected_snapp = expectedSnap;
      goods_snapp_charge = P;
      goods_cash_charge = C;
      snapp_charge = P + shipping_snapp;
      cash_charge = C + shipping_cash;
      snapp_deposit = remaining + shipping_snapp;
      customer_total = snapp_charge + cash_charge;
      snapp_fee_clamped = false;
    } else if (method === 'mixed') {
      /* legacy path (fee paid in cash) kept so any pre-existing row still works */
      var S = parseSnappPart(sRaw);
      if (S >= net) {
        throw new Error('مبلغ اسنپ‌پی باید کمتر از مبلغ کالاها پس از تخفیف باشد؛ برای پرداخت کامل از روش اسنپ‌پی یا نقدی استفاده کنید');
      }
      var rounded = snappRound(S, mult, step);
      if (rounded < S) {
        snapp_fee = 0;
        snapp_fee_clamped = true;
      } else {
        snapp_fee = rounded - S;
      }
      if (!(snapp_fee < S)) {
        throw new Error('کارمزد اسنپ‌پی از مبلغ اسنپ‌پی بیشتر می‌شود؛ ضریب را بررسی کنید');
      }
      snapp_part = S;
      goods_snapp_charge = S;
      goods_cash_charge = (net - S) + snapp_fee;
      snapp_charge = goods_snapp_charge + shipping_snapp;
      cash_charge = goods_cash_charge + shipping_cash;
      snapp_deposit = (S - snapp_fee) + shipping_snapp;
      customer_total = snapp_charge + cash_charge;
    } else if (method === 'snapp') {
      var goods_snapp = roundToStep(net * mult, step);
      goods_snapp_charge = goods_snapp;
      goods_cash_charge = 0;
      snapp_charge = goods_snapp + shipping_snapp;
      cash_charge = shipping_cash;
      snapp_deposit = net + shipping_snapp;
      customer_total = goods_snapp + shipping_fee;
      snapp_fee = 0;
    } else {
      goods_snapp_charge = 0;
      goods_cash_charge = net;
      snapp_charge = shipping_snapp;
      cash_charge = net + shipping_cash;
      snapp_deposit = shipping_snapp;
      customer_total = net + shipping_fee;
      snapp_fee = 0;
    }

    var cost_total = costTotal;
    var profit = net - cost_total;

    /* invariants, asserted here, in SQL and in tests.html */
    var goods_charge = customer_total - shipping_fee;
    var invariant_ok = (snapp_charge + cash_charge) === customer_total &&
                       (snapp_deposit + cash_charge) === payout &&
                       (goods_charge + shipping_fee) === customer_total &&
                       (method !== 'mixed' || !feeInSnapp || customer_total === payout + snapp_fee) &&
                       (profit + cost_total) === net;
    if (!invariant_ok) {
      throw new Error('خطای محاسباتی داخلی: مبالغ با هم نمی‌خوانند');
    }

    return {
      sub: sub,
      net: net,
      discount: discount,
      shipping_method: ship,
      shipping_fee: shipping_fee,
      shipping_payment_method: shipPay,
      shipping_charge: shipping_fee,
      shipping_snapp_charge: shipping_snapp,
      shipping_cash_charge: shipping_cash,
      goods_charge: goods_charge,
      goods_snapp_charge: goods_snapp_charge,
      goods_cash_charge: goods_cash_charge,
      payment_method: method,
      goods_payment_method: method,
      snapp_multiplier: mult,
      rounding_step: step,
      customer_total: customer_total,
      payout: payout,
      cost_total: cost_total,
      profit: profit,
      margin_pct: net > 0 ? Math.round((profit / net) * 1000) / 10 : 0,
      snapp_part: snapp_part,
      cash_part: cash_part,
      remaining_goods: remaining_goods,
      expected_snapp: expected_snapp,
      fee_in_snapp: feeInSnapp,
      snapp_charge: snapp_charge,
      cash_charge: cash_charge,
      snapp_deposit: snapp_deposit,
      snapp_fee: snapp_fee,
      invariant_ok: invariant_ok,
      /* warnings only — never block the user */
      negative_profit: profit < 0,
      snapp_fee_clamped: snapp_fee_clamped
    };
  }

  /* Old rows have no shipping_payment_method; they behaved exactly like
     "shipping follows the goods method, mixed -> cash". */
  function shippingPaymentMethod(order) {
    if (!order) return 'cash';
    var v = order.shipping_payment_method;
    if (v === 'cash' || v === 'snapp') return v;
    var m = order.payment_method || order.method || 'cash';
    return m === 'mixed' ? 'cash' : m;
  }

  /* One definition of the Snapp settlement for a stored order row
     (Accounts / Profit / Invoice all use this): cash goods -> 0,
     snapp goods -> net, mixed -> snapp_part - snapp_fee; plus the shipping
     fee when the shipping itself is paid through Snapp. Prefers the stored
     snapp_deposit column when present. */
  function snappDeposit(order) {
    if (!order) return 0;
    if (order.snapp_deposit !== undefined && order.snapp_deposit !== null && order.snapp_deposit !== '') {
      var v = Math.floor(Number(order.snapp_deposit));
      if (isFinite(v)) return v;
    }
    var m = order.payment_method || order.method || 'cash';
    var shipFee = Math.floor(Number(order.shipping_fee) || 0);
    var shipSnap = shippingPaymentMethod(order) === 'snapp' ? shipFee : 0;
    if (m === 'mixed') {
      return Math.floor(Number(order.snapp_part) || 0) - Math.floor(Number(order.snapp_fee) || 0) + shipSnap;
    }
    if (m === 'snapp') {
      return Math.floor(Number(order.payout) || 0) - shipFee + shipSnap;
    }
    return shipSnap;
  }

  /* Goods/shipping charge breakdown for a stored order row (card, invoice,
     CSV and reports use this). Derived from the stored channel totals, so old
     rows work without any migration. */
  function orderSplit(order) {
    if (!order) {
      return {
        shipping_payment_method: 'cash', shipping_charge: 0,
        shipping_snapp_charge: 0, shipping_cash_charge: 0,
        goods_charge: 0, goods_snapp_charge: 0, goods_cash_charge: 0,
        snapp_charge: 0, cash_charge: 0
      };
    }
    var shipFee = Math.max(0, Math.floor(Number(order.shipping_fee) || 0));
    var total = Math.max(0, Math.floor(Number(order.total) || 0));
    var snap = Math.max(0, Math.floor(Number(order.snapp_charge) || 0));
    var cash = Math.max(0, Math.floor(Number(order.cash_charge) || 0));
    var shipPay = shippingPaymentMethod(order);
    var shipSnap = shipPay === 'snapp' ? shipFee : 0;
    var shipCash = shipFee - shipSnap;
    return {
      shipping_payment_method: shipPay,
      shipping_charge: shipFee,
      shipping_snapp_charge: shipSnap,
      shipping_cash_charge: shipCash,
      goods_charge: total - shipFee,
      goods_snapp_charge: Math.max(0, snap - shipSnap),
      goods_cash_charge: Math.max(0, cash - shipCash),
      snapp_charge: snap,
      cash_charge: cash
    };
  }

  /* Profit of a stored order row. Prefers the snapshotted columns (written by
     create_order / admin_update_order); otherwise derives them from items. */
  function orderProfit(order) {
    if (!order) return { cost_total: 0, profit: 0, margin_pct: 0 };
    var cost = order.cost_total, profit = order.profit;
    if (cost === undefined || cost === null || profit === undefined || profit === null) {
      var items = Array.isArray(order.items) ? order.items : [];
      cost = 0;
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var q = Math.floor(Number(it.qty) || 0);
        var c = Math.floor(Number(inheritPrice(it.cost, it.purchase_price)) || 0);
        cost += q * c;
      }
      profit = Math.floor(Number(order.net) || 0) - cost;
      if (!isFinite(profit) && Number.isFinite(Number(order.total))) {
        profit = Math.floor(Number(order.total) || 0) - Math.floor(Number(order.shipping_fee) || 0) - cost;
      }
    }
    cost = Math.floor(Number(cost) || 0);
    profit = Math.floor(Number(profit) || 0);
    var net = (Number(order.net) || 0) !== 0
      ? Math.floor(Number(order.net))
      : Math.floor(Number(order.sub) || 0) - Math.floor(Number(order.discount) || 0);
    return {
      cost_total: cost,
      profit: profit,
      margin_pct: net > 0 ? Math.round((profit / net) * 1000) / 10 : 0
    };
  }

  /* Price a single unit for the inventory cards (no shipping, no discount). */
  function unitPrices(sale, cost, settings) {
    var s = Math.floor(Number(sale) || 0);
    var c = Math.floor(Number(cost) || 0);
    var step = Math.floor(Number((settings || {}).rounding_step) || 1);
    var mult = Number((settings || {}).snapp_multiplier);
    if (!isFinite(mult)) mult = 1;
    return {
      sale: s,
      cost: c,
      cash_price: s,
      snapp_price: roundToStep(s * mult, step),
      margin: s - c,
      margin_pct: s > 0 ? Math.round(((s - c) / s) * 1000) / 10 : 0
    };
  }

  var Calc = {
    VERSION: 8,
    SHIPPING: SHIPPING,
    METHODS: METHODS,
    SHIPPING_PAYMENTS: SHIPPING_PAYMENTS,
    MIXED_ROUND: MIXED_ROUND,
    MIXED_TOLERANCE: MIXED_TOLERANCE,
    roundToStep: roundToStep,
    snappRound: snappRound,
    snappInverseRound: snappInverseRound,
    parseMoney: parseMoney,
    parseSnappPart: parseSnappPart,
    parseCashPart: parseCashPart,
    toEnDigits: toEnDigits,
    inheritPrice: inheritPrice,
    resolveLine: resolveLine,
    calcOrder: calcOrder,
    shippingPaymentMethod: shippingPaymentMethod,
    snappDeposit: snappDeposit,
    orderSplit: orderSplit,
    orderProfit: orderProfit,
    unitPrices: unitPrices
  };

  root.Calc = Calc;
  if (typeof module !== 'undefined' && module.exports) module.exports = Calc;
})(typeof window !== 'undefined' ? window : globalThis);
