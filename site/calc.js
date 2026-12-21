/* calc.js — the single source of truth for all money, profit and stock
   resolutions. Pure functions, integer toman. The only non-integer is the
   Snapp multiplier, which is applied through exact BigInt rational maths.

   Model (dium manager):
     product   { sale_price, purchase_price, stock, available, archived,
                 manual_unavailable }
     variant   { id, product_id, name, sale_price|null, purchase_price|null,
                 stock, available, archived }
     line      { qty, sale, cost }   (the order snapshot)
     order     the stored row (items snapshot + money columns)

   A variant with a null/undefined override inherits the product price.
   Shipping fee is never multiplied. Cash, Snapp and mixed payment keep the
   exact formulas of the SQL `order_amounts` function; every result is
   checked against four invariants before it is returned. */

(function (root) {
  'use strict';

  var SHIPPING = ['post', 'courier'];
  var METHODS = ['cash', 'snapp', 'mixed'];
  var SHIPPING_PAYMENTS = ['cash', 'snapp'];
  var STATUSES = ['new', 'awaiting_snapp', 'paid', 'settled', 'shipped', 'delivered', 'cancelled'];
  var MAX_SAFE = 9007199254740991;
  var MIXED_ROUND = 1000;
  var MIXED_TOLERANCE = 5000;

  function int(v) {
    var n = Number(v);
    if (!isFinite(n)) return 0;
    return Math.floor(n);
  }

  function requireInt(v, msg) {
    var n = Number(v);
    if (!isFinite(n) || Math.floor(n) !== n) throw new Error(msg);
    return n;
  }

  /* Float-safe rounding to a step (display helper and legacy values). */
  function roundToStep(x, step) {
    if (!isFinite(x)) throw new Error('roundToStep: مقدار عدد نیست');
    var s = Math.floor(Math.abs(step)) > 0 ? Math.floor(Math.abs(step)) : 1;
    return Math.round(x / s + 1e-9) * s;
  }

  /* Smallest multiple of step that is >= x (integer, never below x). */
  function ceilToStep(x, step) {
    var n = requireInt(x, 'ceilToStep: مقدار باید عدد صحیح باشد');
    var s = Math.floor(Number(step));
    if (!isFinite(s) || s <= 0) throw new Error('گرد کردن باید عدد مثبت باشد');
    if (n < 0 || n > MAX_SAFE) throw new Error('ceilToStep: مقدار باید عدد صحیح نامنفی باشد');
    return Math.ceil(n / s) * s;
  }

  /* Exact rational from the decimal string of the multiplier (1.15 is
     115/100, never 1.149999...). Cached. */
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

  /* round(amount × multiplier / step) × step, half away from zero,
     BigInt-exact. Matches SQL round(x / step) * step. */
  function snappRound(amount, multiplier, step) {
    var n = requireInt(amount, 'snappRound: مقدار باید عدد صحیح باشد');
    if (n < 0 || n > MAX_SAFE) throw new Error('snappRound: مقدار باید عدد صحیح نامنفی باشد');
    var s = Math.floor(Number(step));
    if (!isFinite(s) || s <= 0) throw new Error('گرد کردن باید عدد مثبت باشد');
    var r = parseMultiplierRational(multiplier);
    var q = (2n * BigInt(n) * r.a + r.b * BigInt(s)) / (2n * r.b * BigInt(s));
    return Number(q * BigInt(s));
  }

  /* Goods amount charged through Snapp for a pure-Snapp order. The normal
     rounded value is used unless it would leave the customer paying less
     than the goods are worth; then the smallest rounding step >= net is
     used. Shipping is added by the caller and never enters this formula. */
  function snappGoodsCharge(net, multiplier, step) {
    var rounded = snappRound(net, multiplier, step);
    return rounded < net ? ceilToStep(net, step) : rounded;
  }

  /* Expected Snapp part for a mixed order: S = net - cash. If the normal
     rounded charge is below S, the smallest multiple of 1000 >= S is used.
     The entered part may never be below S (the fee would be negative). */
  function expectedSnappPart(net, cashPart, multiplier) {
    var remaining = requireInt(net, 'expectedSnappPart: مبلغ باید عدد صحیح باشد') -
      requireInt(cashPart, 'expectedSnappPart: مبلغ نقدی باید عدد صحیح باشد');
    if (remaining <= 0) {
      throw new Error('مبلغ نقدی نباید از مبلغ کالاها پس از تخفیف بیشتر یا برابر باشد؛ برای پرداخت کامل از روش نقدی استفاده کنید');
    }
    var rounded = snappRound(remaining, multiplier, MIXED_ROUND);
    return rounded < remaining ? ceilToStep(remaining, MIXED_ROUND) : rounded;
  }

  /* round(amount × b / a), half up: the goods value inside a Snapp charge. */
  function snappInverseRound(amount, multiplier) {
    var n = requireInt(amount, 'snappInverseRound: مقدار باید عدد صحیح باشد');
    if (n < 0 || n > MAX_SAFE) throw new Error('snappInverseRound: مقدار باید عدد صحیح نامنفی باشد');
    var r = parseMultiplierRational(multiplier);
    var q = (2n * BigInt(n) * r.b + r.a) / (2n * r.a);
    return Number(q);
  }

  /* Persian/Arabic digits -> ASCII. */
  var FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
  var AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
  function toEnDigits(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/[۰-۹]/g, function (d) { return String(FA_DIGITS.indexOf(d)); })
      .replace(/[٠-٩]/g, function (d) { return String(AR_DIGITS.indexOf(d)); });
  }

  var SNAPP_PART_MSG = 'مبلغ اسنپ‌پی باید عدد صحیح و حداقل ۱ باشد';
  var CASH_PART_MSG = 'مبلغ نقدی باید عدد صحیح و ۰ یا بیشتر باشد';

  function parseMoney(text, msg) {
    if (text === null || text === undefined) throw new Error(msg);
    var t = toEnDigits(text).replace(/[\u2212\u2013\u2014]/g, '-').replace(/[\s,٬]/g, '');
    var m = /^(-?)(\d+)(?:[\.\u066B](\d+))?$/.exec(t);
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

  function parseQty(text) {
    var v = parseMoney(text, 'تعداد باید عدد صحیح و حداقل ۱ باشد');
    if (v < 1) throw new Error('تعداد باید عدد صحیح و حداقل ۱ باشد');
    return v;
  }

  /* --------------------------------------------------------- stock rules */

  function activeVariants(variants) {
    return (variants || []).filter(function (v) { return v && !v.archived; });
  }

  function variantMode(variants) {
    return activeVariants(variants).length > 0;
  }

  /* Product stock: the sum of its active variants. A product that has
     variant rows but all of them archived has no sellable stock (it is not
     a simple product again). Only a product without any variant rows uses
     its own stock column. */
  function productStock(product, variants) {
    if (!product) return 0;
    var all = variants || [];
    var active = activeVariants(all);
    if (all.length > 0) {
      return active.reduce(function (sum, v) { return sum + int(v.stock); }, 0);
    }
    return int(product.stock);
  }

  /* Phantom (pre-order) stock: the extra units the storefront may sell.
     Variant products keep it on the variants, like stock. */
  function productPhantomStock(product, variants) {
    if (!product) return 0;
    var all = variants || [];
    var active = activeVariants(all);
    if (all.length > 0) {
      return active.reduce(function (sum, v) { return sum + int(v.phantom_stock); }, 0);
    }
    return int(product.phantom_stock);
  }

  /* Available mirrors the SQL trigger: a manual switch wins; a variant
     product needs at least one active sellable variant; a simple product
     needs its own sellable (real + phantom) stock. */
  function productAvailable(product, variants) {
    if (!product || product.archived || product.manual_unavailable) return false;
    var active = activeVariants(variants);
    if (active.length > 0) {
      return active.some(function (v) {
        return v.available !== false && (int(v.stock) + int(v.phantom_stock)) > 0;
      });
    }
    return (int(product.stock) + int(product.phantom_stock)) > 0;
  }

  function isNullPrice(v) {
    return v === null || v === undefined || v === '';
  }

  function resolvePrice(product, variant) {
    if (!product) throw new Error('محصول پیدا نشد');
    if (variant && variant.product_id && product.id && variant.product_id !== product.id) {
      throw new Error('نوع محصول به این محصول تعلق ندارد');
    }
    var sale = isNullPrice(variant && variant.sale_price)
      ? int(product.sale_price) : int(variant.sale_price);
    var cost = isNullPrice(variant && variant.purchase_price)
      ? int(product.purchase_price) : int(variant.purchase_price);
    if (sale < 0 || cost < 0) throw new Error('قیمت نباید منفی باشد');
    return { sale: sale, cost: cost };
  }

  /* Resolve one cart line against the catalog. Throws with Persian text
     when the variant is required or missing. */
  function resolveLine(product, variants, variantId, qty) {
    if (!product) throw new Error('محصول پیدا نشد');
    if (product.archived) throw new Error('محصول «' + product.name + '» بایگانی شده است');
    if (product.manual_unavailable) {
      throw new Error('محصول «' + product.name + '» ناموجود است');
    }
    var q = requireInt(qty, 'تعداد باید عدد صحیح و حداقل ۱ باشد');
    if (q < 1) throw new Error('تعداد باید حداقل ۱ باشد');

    var active = activeVariants(variants);
    var variant = null;
    if (variantId) {
      variant = active.filter(function (v) { return v.id === variantId; })[0] || null;
      if (!variant) throw new Error('نوع انتخاب‌شده برای «' + product.name + '» پیدا نشد');
    } else if (active.length > 0) {
      throw new Error('برای «' + product.name + '» ابتدا نوع محصول را انتخاب کنید');
    }

    var prices = resolvePrice(product, variant);
    var stock = variant ? int(variant.stock) : int(product.stock);
    var available = variant
      ? (variant.available !== false && stock > 0)
      : (product.available !== false && stock > 0);
    return {
      product_id: product.id || null,
      variant_id: variant ? variant.id : null,
      name: product.name || '',
      variant_name: variant ? variant.name : null,
      qty: q,
      sale: prices.sale,
      cost: prices.cost,
      stock: stock,
      available: available,
      line_total: q * prices.sale,
      line_cost: q * prices.cost
    };
  }

  /* Can this cart line be sold? Returns { ok, stock, message }. */
  function canSell(product, variants, variantId, qty, allowNegative) {
    var line;
    try {
      line = resolveLine(product, variants, variantId, qty);
    } catch (e) {
      return { ok: false, stock: 0, message: e.message };
    }
    if (allowNegative) return { ok: true, stock: line.stock, message: '' };
    var label = line.variant_name ? line.name + ' / ' + line.variant_name : line.name;
    if (!line.available) {
      return { ok: false, stock: line.stock, message: 'محصول «' + label + '» ناموجود است' };
    }
    if (line.stock < qty) {
      return {
        ok: false, stock: line.stock,
        message: 'موجودی «' + label + '» کافی نیست (موجودی: ' + line.stock + ')'
      };
    }
    return { ok: true, stock: line.stock, message: '' };
  }

  /* Pure stocktake: [{ current, counted }] -> deltas, only changed rows. */
  function stocktakeDiffs(rows) {
    return (rows || []).map(function (r) {
      var current = int(r.current);
      var counted = int(r.counted);
      if (counted < 0) throw new Error('موجودی شمارش‌شده نباید منفی باشد');
      return {
        product_id: r.product_id, variant_id: r.variant_id || null,
        current: current, counted: counted, delta: counted - current
      };
    }).filter(function (r) { return r.delta !== 0; });
  }

  /* ------------------------------------------------------------- money */

  /* inputs:
       items: [{ qty, sale, cost }]
       discount
       shipping_method: 'post'|'courier'
       payment_method:  'cash'|'snapp'|'mixed'   (alias: method)
       shipping_payment_method: 'cash'|'snapp'   (default: mixed -> cash,
          otherwise the goods method — same as SQL)
       post_fee, snapp_multiplier, rounding_step
       snapp_part, cash_part  (mixed only)
       fee_in_snapp: legacy flag; new rows are always true */
  function calcOrder(inp) {
    if (!inp || !Array.isArray(inp.items) || inp.items.length === 0) {
      throw new Error('لیست کالاها الزامی است');
    }

    var postFee = Math.max(0, int(inp.post_fee));
    var step = Math.floor(Number(inp.rounding_step) || 1);
    if (!isFinite(step) || step <= 0) throw new Error('تنظیمات نامعتبر است');
    var mult = Number(inp.snapp_multiplier);
    if (!isFinite(mult) || mult <= 0 || mult > 10) throw new Error('ضریب اسنپ‌پی نامعتبر است');

    var ship = inp.shipping_method || 'courier';
    var method = inp.payment_method || inp.method || 'cash';
    var shipPay = inp.shipping_payment_method;
    if (shipPay === undefined || shipPay === null || shipPay === '') {
      shipPay = method === 'mixed' ? 'cash' : method;
    }
    if (SHIPPING.indexOf(ship) === -1) throw new Error('روش ارسال نامعتبر است');
    if (METHODS.indexOf(method) === -1) throw new Error('روش پرداخت نامعتبر است');
    if (SHIPPING_PAYMENTS.indexOf(shipPay) === -1) {
      throw new Error('روش پرداخت هزینه ارسال نامعتبر است');
    }

    var sub = 0, cogs = 0, qtySum = 0;
    for (var i = 0; i < inp.items.length; i++) {
      var it = inp.items[i] || {};
      var q = Math.floor(Number(it.qty) || 0);
      var sale = Math.floor(Number(it.sale) || 0);
      var cost = Math.floor(Number(it.cost) || 0);
      if (q <= 0) throw new Error('تعداد باید حداقل ۱ باشد');
      if (sale < 0 || cost < 0) throw new Error('قیمت نباید منفی باشد');
      sub += q * sale;
      cogs += q * cost;
      qtySum += q;
    }

    var discount = Math.floor(Number(inp.discount) || 0);
    if (discount < 0) throw new Error('تخفیف نباید منفی باشد');
    if (discount > sub) throw new Error('تخفیف از مبلغ کالاها بیشتر است');

    var shipping_fee = ship === 'post' ? postFee : 0;
    var net = sub - discount;
    var payout = net + shipping_fee;
    var profit = net - cogs;
    var shipping_snapp = shipPay === 'snapp' ? shipping_fee : 0;
    var shipping_cash = shipping_fee - shipping_snapp;

    var sRaw = inp.snapp_part;
    var sProvided = !(sRaw === undefined || sRaw === null || sRaw === '' || Number(sRaw) === 0);
    if (method !== 'mixed' && sProvided) {
      throw new Error('مبلغ اسنپ‌پی فقط برای پرداخت ترکیبی است');
    }

    var feeInSnapp = inp.fee_in_snapp === undefined ? true : !!inp.fee_in_snapp;
    var snapp_part = 0, cash_part = 0;
    var remaining_goods = 0, expected_snapp = 0;
    var snapp_charge = 0, cash_charge = 0, snapp_deposit = 0, snapp_fee = 0;
    var snapp_fee_clamped = false;
    var goods_snapp_charge = 0, goods_cash_charge = 0;
    var total = 0;

    if (method === 'mixed' && feeInSnapp) {
      var C = parseCashPart(inp.cash_part);
      var P = parseSnappPart(sRaw);
      var remaining = net - C;
      if (remaining <= 0) {
        throw new Error('مبلغ نقدی نباید از مبلغ کالاها پس از تخفیف بیشتر یا برابر باشد؛ برای پرداخت کامل از روش نقدی استفاده کنید');
      }
      var expected = expectedSnappPart(net, C, mult);
      if (P < remaining) {
        throw new Error('مبلغ اسنپ‌پی واردشده ' + P + ' تومان از باقی‌مانده کالاها (' +
          remaining + ' تومان) بعد از نقدی کمتر است؛ نقدی و مبلغ اسنپ‌پی را با هم بررسی کنید');
      }
      if (Math.abs(P - expected) > MIXED_TOLERANCE) {
        throw new Error('مبلغ اسنپ‌پی واردشده ' + P + ' تومان با نقدی ' + C +
          ' تومان هم‌خوانی ندارد؛ مبلغ مورد انتظار اسنپ‌پی ' + expected + ' تومان است');
      }
      snapp_fee = C + P - net;
      snapp_part = P;
      cash_part = C;
      remaining_goods = remaining;
      expected_snapp = expected;
      goods_snapp_charge = P;
      goods_cash_charge = C;
      snapp_charge = P + shipping_snapp;
      cash_charge = C + shipping_cash;
      snapp_deposit = remaining + shipping_snapp;
      total = snapp_charge + cash_charge;
    } else if (method === 'mixed') {
      /* legacy v4 rows: the seller enters the Snapp charge S on top of
         the goods; the fee is cash. Kept so old rows can be re-derived. */
      var S = parseSnappPart(sRaw);
      if (S >= net) {
        throw new Error('مبلغ اسنپ‌پی باید کمتر از مبلغ کالاها پس از تخفیف باشد');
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
      total = snapp_charge + cash_charge;
    } else if (method === 'snapp') {
      var goods_snapp = snappGoodsCharge(net, mult, step);
      goods_snapp_charge = goods_snapp;
      goods_cash_charge = 0;
      snapp_charge = goods_snapp + shipping_snapp;
      cash_charge = shipping_cash;
      snapp_deposit = net + shipping_snapp;
      total = goods_snapp + shipping_fee;
      snapp_fee = goods_snapp - net;
    } else {
      goods_snapp_charge = 0;
      goods_cash_charge = net;
      snapp_charge = shipping_snapp;
      cash_charge = net + shipping_cash;
      snapp_deposit = shipping_snapp;
      total = net + shipping_fee;
      snapp_fee = 0;
    }

    var goods_charge = total - shipping_fee;
    var invariant_ok =
      snapp_charge + cash_charge === total &&
      snapp_deposit + cash_charge === payout &&
      goods_charge + shipping_fee === total &&
      profit + cogs === net &&
      total === payout + snapp_fee &&
      snapp_charge === snapp_deposit + snapp_fee &&
      total >= payout &&
      (method !== 'cash' || snapp_charge === shipping_snapp) &&
      (method !== 'cash' || snapp_fee === 0) &&
      (method !== 'snapp' || cash_charge === shipping_cash) &&
      (method !== 'snapp' || snapp_fee === goods_snapp_charge - net) &&
      snapp_fee >= 0;
    if (!invariant_ok) throw new Error('خطای محاسباتی داخلی: پرداختی برابر با سهم‌ها نیست');

    return {
      sub: sub,
      cogs: cogs,
      cost_total: cogs,
      profit: profit,
      margin: net > 0 ? Math.round((profit / net) * 1000) / 10 : 0,
      discount: discount,
      net: net,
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
      method: method,
      snapp_multiplier: mult,
      rounding_step: step,
      total: total,
      customer_total: total,
      payout: payout,
      snapp_part: snapp_part,
      cash_part: cash_part,
      remaining_goods: remaining_goods,
      expected_snapp: expected_snapp,
      fee_in_snapp: feeInSnapp,
      snapp_charge: snapp_charge,
      cash_charge: cash_charge,
      snapp_deposit: snapp_deposit,
      snapp_fee: snapp_fee,
      item_qty: qtySum,
      invariant_ok: invariant_ok,
      snapp_fee_clamped: snapp_fee_clamped,
      warnings: snapp_fee_clamped ? ['کارمزد اسنپ‌پی صفر شد'] : []
    };
  }

  /* Status a newly created order starts in (same rule as the SQL RPC). */
  function initialStatus(method, shippingPayment) {
    var m = method || 'cash';
    var sp = shippingPayment || (m === 'mixed' ? 'cash' : m);
    if (m === 'snapp' || m === 'mixed' || sp === 'snapp') return 'awaiting_snapp';
    return 'new';
  }

  /* The next statuses allowed from a status (kept in sync with SQL). */
  function nextStatuses(status) {
    var map = {
      new: ['paid', 'cancelled'],
      awaiting_snapp: ['paid', 'cancelled'],
      paid: ['settled', 'cancelled'],
      settled: ['shipped', 'cancelled'],
      shipped: ['delivered'],
      delivered: [],
      cancelled: []
    };
    return map[status] || [];
  }

  function canTransition(from, to) {
    return nextStatuses(from).indexOf(to) !== -1;
  }

  /* ------------------------------------------------- reading stored rows */

  function shippingPaymentMethod(order) {
    if (!order) return 'cash';
    var v = order.shipping_payment_method;
    if (v === 'cash' || v === 'snapp') return v;
    var m = order.payment_method || order.method || 'cash';
    return m === 'mixed' ? 'cash' : m;
  }

  function itemsOf(order) {
    return (order && Array.isArray(order.items)) ? order.items : [];
  }

  /* Snapshot totals from a stored order; falls back to deriving them from
     the items for rows created before the columns existed. */
  function orderTotals(order) {
    var items = itemsOf(order);
    var sub = 0, cogs = 0, qty = 0;
    for (var i = 0; i < items.length; i++) {
      var q = int(items[i].qty);
      sub += q * int(items[i].sale);
      cogs += q * int(items[i].cost);
      qty += q;
    }
    if (order && order.sub !== undefined && order.sub !== null && order.sub !== '') sub = int(order.sub);
    if (order && order.cogs !== undefined && order.cogs !== null && order.cogs !== '') cogs = int(order.cogs);
    var discount = Math.max(0, int(order && order.discount));
    var net = (order && order.net !== undefined && order.net !== null && order.net !== '')
      ? int(order.net) : Math.max(0, sub - discount);
    var profit = (order && order.profit !== undefined && order.profit !== null && order.profit !== '')
      ? int(order.profit) : net - cogs;
    var shipping = Math.max(0, int(order && order.shipping_fee));
    return {
      sub: sub, cogs: cogs, cost_total: cogs, discount: discount, net: net,
      profit: profit, shipping_fee: shipping, qty: qty,
      profit_margin: net > 0 ? Math.round((profit / net) * 1000) / 10 : 0
    };
  }

  /* The money Snapp Pay still owes the business for a stored order. */
  function snappDeposit(order) {
    if (!order) return 0;
    if (order.snapp_deposit !== undefined && order.snapp_deposit !== null && order.snapp_deposit !== '') {
      var v = int(order.snapp_deposit);
      if (isFinite(v)) return Math.max(0, v);
    }
    var m = order.payment_method || order.method || 'cash';
    var shipFee = Math.max(0, int(order.shipping_fee));
    var shipSnap = shippingPaymentMethod(order) === 'snapp' ? shipFee : 0;
    var t = orderTotals(order);
    if (m === 'mixed') {
      return Math.max(0, int(order.snapp_part) - int(order.snapp_fee) + shipSnap);
    }
    if (m === 'snapp') return t.net + shipSnap;
    return shipSnap;
  }

  /* Snapp receivable only while the order has not been settled. */
  function snappReceivable(order) {
    if (!order) return 0;
    if (order.status !== 'awaiting_snapp') return 0;
    return snappDeposit(order);
  }

  /* Customer-channel split for a stored row (cards, invoice, CSV). Derived
     from the stored channel totals, so old rows stay correct. */
  function orderSplit(order) {
    if (!order) {
      return {
        shipping_payment_method: 'cash', shipping_charge: 0,
        shipping_snapp_charge: 0, shipping_cash_charge: 0,
        goods_charge: 0, goods_snapp_charge: 0, goods_cash_charge: 0,
        snapp_charge: 0, cash_charge: 0
      };
    }
    var shipFee = Math.max(0, int(order.shipping_fee));
    var total = Math.max(0, int(order.total));
    var snap = Math.max(0, int(order.snapp_charge));
    var cash = Math.max(0, int(order.cash_charge));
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

  /* Single-unit prices for a card (no shipping, no discount). */
  function unitPrices(salePrice, purchasePrice, settings) {
    var s = Math.max(0, int(salePrice));
    var c = Math.max(0, int(purchasePrice));
    var cfg = settings || {};
    var step = Math.floor(Number(cfg.rounding_step) || 1) || 1;
    var mult = Number(cfg.snapp_multiplier);
    if (!isFinite(mult) || mult <= 0) mult = 1;
    return {
      sale: s,
      cost: c,
      cash_price: s,
      snapp_price: snappRound(s, mult, step),
      profit: s - c,
      margin: s > 0 ? Math.round(((s - c) / s) * 1000) / 10 : 0
    };
  }

  /* Per-field price patch for the inventory list.
     current: { sale_price, purchase_price } (a variant override may be null =
              inherit the product price; simple product prices are numbers).
     texts:   { sale, cost } raw input strings (Persian digits / grouping ok).
     opts:    { variant: true } for a product_variants row.
     Returns only the changed keys ({} when the user did not change anything):
     absent keys must not touch the other column. A blank variant field is an
     explicit null (clear the override); a blank simple-product price throws. */
  function pricePatch(current, texts, opts) {
    opts = opts || {};
    var variant = !!opts.variant;
    var cur = current || {};
    texts = texts || {};
    var rawSale = String(texts.sale == null ? '' : texts.sale).trim();
    var rawCost = String(texts.cost == null ? '' : texts.cost).trim();
    if (!variant && (rawSale === '' || rawCost === '')) {
      throw new Error('قیمت محصول ساده نمی‌تواند خالی باشد');
    }
    var saleN = rawSale === '' ? null : parseMoney(rawSale, 'قیمت فروش');
    var costN = rawCost === '' ? null : parseMoney(rawCost, 'قیمت خرید');
    var curSale = cur.sale_price == null ? null : Number(cur.sale_price);
    var curCost = cur.purchase_price == null ? null : Number(cur.purchase_price);
    var patch = {};
    if (saleN !== curSale) patch.sale_price = saleN;
    if (costN !== curCost) patch.purchase_price = costN;
    return patch;
  }

  var Calc = {
    VERSION: 9,
    SHIPPING: SHIPPING,
    METHODS: METHODS,
    SHIPPING_PAYMENTS: SHIPPING_PAYMENTS,
    STATUSES: STATUSES,
    MIXED_ROUND: MIXED_ROUND,
    MIXED_TOLERANCE: MIXED_TOLERANCE,
    roundToStep: roundToStep,
    ceilToStep: ceilToStep,
    snappRound: snappRound,
    snappGoodsCharge: snappGoodsCharge,
    expectedSnappPart: expectedSnappPart,
    snappInverseRound: snappInverseRound,
    parseMoney: parseMoney,
    pricePatch: pricePatch,
    parseSnappPart: parseSnappPart,
    parseCashPart: parseCashPart,
    parseQty: parseQty,
    toEnDigits: toEnDigits,
    activeVariants: activeVariants,
    variantMode: variantMode,
    productStock: productStock,
    productPhantomStock: productPhantomStock,
    productAvailable: productAvailable,
    resolvePrice: resolvePrice,
    resolveLine: resolveLine,
    canSell: canSell,
    stocktakeDiffs: stocktakeDiffs,
    calcOrder: calcOrder,
    initialStatus: initialStatus,
    nextStatuses: nextStatuses,
    canTransition: canTransition,
    shippingPaymentMethod: shippingPaymentMethod,
    orderTotals: orderTotals,
    snappDeposit: snappDeposit,
    snappReceivable: snappReceivable,
    orderSplit: orderSplit,
    unitPrices: unitPrices
  };

  root.Calc = Calc;
  if (typeof module !== 'undefined' && module.exports) module.exports = Calc;
})(typeof window !== 'undefined' ? window : globalThis);
