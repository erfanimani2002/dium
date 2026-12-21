/* inventory.js — pure helpers for the fast inventory screen (Phase 4):
   token search, pasted columns, bulk price preview/undo, dirty-row batches,
   receive-goods matrices, bulk variant lines and stocktake reuse. No DOM and
   no network: screens.js owns the rendering, DB owns the writes. */
(function (root) {
  'use strict';

  function toEnDigits(value) {
    var fa = '۰۱۲۳۴۵۶۷۸۹', ar = '٠١٢٣٤٥٦٧٨٩';
    return String(value == null ? '' : value).replace(/[۰-۹٠-٩]/g, function (ch) {
      var f = fa.indexOf(ch), a = ar.indexOf(ch);
      return String(f >= 0 ? f : a);
    });
  }

  function fold(value) {
    return toEnDigits(value)
      .toLowerCase()
      .replace(/\u064A/g, '\u06CC')
      .replace(/\u0643/g, '\u06A9')
      .replace(/\u0629/g, '\u0647')
      .replace(/[\u064B-\u0652\u200C\u200D\u0640]/g, '')
      .replace(/[،,٬]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function tokens(value) {
    var f = fold(value);
    return f ? f.split(' ') : [];
  }

  function matches(haystack, query) {
    var q = tokens(query);
    if (!q.length) return true;
    var h = fold(haystack);
    return q.every(function (t) { return h.indexOf(t) >= 0; });
  }

  function parseNumber(value) {
    var s = toEnDigits(value).replace(/[٬,\s]/g, '');
    if (s === '' || s === '-' || s === '+') return null;
    if (!/^[-+]?\d+$/.test(s)) return null;
    var n = Number(s);
    return isFinite(n) ? n : null;
  }

  /* Paste one column: newlines separate rows; an accidental tab keeps the
     first cell (spreadsheet column paste). Blank lines become null. */
  function parseColumn(text) {
    var raw = String(text == null ? '' : text).replace(/\r/g, '');
    var out = raw.split('\n').map(function (line) {
      var first = line.split('\t')[0].trim();
      return first === '' ? null : parseNumber(first);
    });
    while (out.length && out[out.length - 1] === null) out.pop();
    return out;
  }

  function chunk(list, size) {
    var out = [], n = Math.max(1, Math.floor(Number(size) || 1));
    (list || []).forEach(function (item, i) {
      if (i % n === 0) out.push([]);
      out[out.length - 1].push(item);
    });
    return out;
  }

  function rowKey(productId, variantId) {
    return String(productId || '') + '::' + String(variantId || '');
  }

  function targetValue(base, op, value) {
    var v = typeof value === 'number' ? value : parseNumber(value);
    if (v === null || !isFinite(v) || v < 0) return null;
    var next;
    if (op === 'set') next = v;
    else if (op === 'increase_pct') next = base * (100 + v) / 100;
    else if (op === 'decrease_pct') next = base * (100 - v) / 100;
    else if (op === 'increase_amount') next = base + v;
    else if (op === 'decrease_amount') next = base - v;
    else return null;
    return Math.max(0, Math.round(next));
  }

  /* Bulk price preview: rows need product_id/variant_id and raw prices;
     effective_sale/effective_cost are optional (inherited variant prices).
     Returns only rows whose effective price really changes, the update_prices
     items and the exact undo items (a variant's inherited null is preserved). */
  function priceBulkPreview(rows, opts) {
    opts = opts || {};
    var field = opts.field || 'sale';
    var op = opts.op || 'set';
    if (field !== 'sale' && field !== 'cost' && field !== 'both') return { ok: false, message: 'ستون قیمت نامعتبر است' };
    if (['set', 'increase_pct', 'decrease_pct', 'increase_amount', 'decrease_amount'].indexOf(op) === -1) {
      return { ok: false, message: 'نوع تغییر قیمت نامعتبر است' };
    }
    if (targetValue(100, op, opts.value) === null) return { ok: false, message: 'مقدار تغییر قیمت نامعتبر است' };

    var preview = [], items = [], undoItems = [];
    (rows || []).forEach(function (row) {
      if (!row || !row.product_id) return;
      var effSale = row.effective_sale == null ? Number(row.sale_price || 0) : Number(row.effective_sale);
      var effCost = row.effective_cost == null ? Number(row.purchase_price || 0) : Number(row.effective_cost);
      var targets = field === 'both' ? ['sale', 'cost'] : [field];
      var patch = {}, undo = {}, changes = [];
      targets.forEach(function (f) {
        var base = f === 'sale' ? effSale : effCost;
        var next = targetValue(base, op, opts.value);
        if (next === null) return;
        if (next === base) return;
        if (f === 'sale') {
          patch.sale_price = next;
          undo.sale_price = row.sale_price === undefined ? null : row.sale_price;
        } else {
          patch.purchase_price = next;
          undo.purchase_price = row.purchase_price === undefined ? null : row.purchase_price;
        }
        changes.push({ field: f, before: base, after: next });
      });
      if (!changes.length) return;
      var item = { product_id: row.product_id, variant_id: row.variant_id || null };
      var undoItem = { product_id: row.product_id, variant_id: row.variant_id || null };
      Object.keys(patch).forEach(function (k) { item[k] = patch[k]; undoItem[k] = undo[k]; });
      items.push(item);
      undoItems.push(undoItem);
      preview.push({
        product_id: row.product_id, variant_id: row.variant_id || null,
        name: row.name || '', variant_name: row.variant_name || '',
        changes: changes, patch: patch
      });
    });
    return { ok: true, count: preview.length, preview: preview, items: items, undoItems: undoItems };
  }

  function calcPatch(current, next, opts) {
    if (root.Calc && typeof root.Calc.pricePatch === 'function') {
      return root.Calc.pricePatch(current, next, opts);
    }
    var out = {};
    function same(a, b) { return String(a == null ? '' : a) === String(b == null ? '' : b); }
    if (!same(current.sale_price, next.sale)) out.sale_price = next.sale === '' ? (opts && opts.variant ? null : current.sale_price) : next.sale;
    if (!same(current.purchase_price, next.cost)) out.purchase_price = next.cost === '' ? (opts && opts.variant ? null : current.purchase_price) : next.cost;
    return out;
  }

  /* Dirty-row model shared by the list and stocktake. `dirty` maps a row key
     to {stock, sale, cost} raw input values. Only real changes are returned. */
  function buildDirty(rows, dirty) {
    var stocks = [], prices = [], errors = [], count = 0;
    var byKey = {};
    (rows || []).forEach(function (row) { byKey[row.key] = row; });
    Object.keys(dirty || {}).forEach(function (key) {
      var row = byKey[key], e = dirty[key];
      if (!row || !e) return;
      if (e.stock !== undefined && e.stock !== null && String(e.stock).trim() !== '') {
        var n = parseNumber(e.stock);
        if (n === null || n < 0) errors.push({ key: key, message: 'موجودی نامعتبر است' });
        else if (n !== Number(row.stock)) {
          stocks.push({ product_id: row.product_id, variant_id: row.variant_id || null, mode: 'adjust', value: n });
          count++;
        }
      }
      var hasPrice = e.sale !== undefined || e.cost !== undefined;
      if (!hasPrice) return;
      var current = { sale_price: row.sale_price, purchase_price: row.purchase_price };
      var next = {
        sale: e.sale !== undefined ? e.sale : (row.sale_price == null ? '' : row.sale_price),
        cost: e.cost !== undefined ? e.cost : (row.purchase_price == null ? '' : row.purchase_price)
      };
      var patch;
      try {
        patch = calcPatch(current, next, { variant: !!row.variant_id });
      } catch (err) {
        errors.push({ key: key, message: err && err.message ? err.message : 'قیمت نامعتبر است' });
        return;
      }
      if (!patch || !Object.keys(patch).length) return;
      var item = { product_id: row.product_id, variant_id: row.variant_id || null };
      Object.keys(patch).forEach(function (k) { item[k] = patch[k]; });
      prices.push(item);
      count++;
    });
    return { stocks: stocks, prices: prices, errors: errors, count: count };
  }

  function stocktakeItems(rows, dirty) {
    var out = [];
    var byKey = {};
    (rows || []).forEach(function (row) { byKey[row.key] = row; });
    Object.keys(dirty || {}).forEach(function (key) {
      var row = byKey[key];
      if (!row) return;
      var n = parseNumber(dirty[key]);
      if (n === null || n < 0) return;
      if (n === Number(row.stock)) return;
      out.push({ product_id: row.product_id, variant_id: row.variant_id || null, counted: n });
    });
    return out;
  }

  /* Receive-goods matrix: counts is {[variantId or 'simple']: raw input}. */
  function receiveItems(product, counts) {
    var items = [];
    if (!product || !product.id) return { items: items, count: 0 };
    var variants = product.variants || [];
    var list = variants.length
      ? variants.map(function (v) { return { key: v.id, variant_id: v.id }; })
      : [{ key: 'simple', variant_id: null }];
    list.forEach(function (t) {
      var n = parseNumber(counts && counts[t.key]);
      if (n === null || n <= 0) return;
      items.push({
        product_id: product.id,
        variant_id: t.variant_id,
        mode: 'in',
        value: n,
        note: 'ورود کالا'
      });
    });
    return { items: items, count: items.length };
  }

  /* One variant per line: name | sale | cost | initial stock | phantom.
     Tabs or pipes are accepted; prices/stock are optional. */
  function parseVariantLines(text) {
    var out = [];
    String(text == null ? '' : text).replace(/\r/g, '').split('\n').forEach(function (line) {
      var t = line.trim();
      if (!t) return;
      var parts = t.split(/\t|\|/).map(function (x) { return x.trim(); });
      var item = {
        name: parts[0] || '',
        sale_price: parts[1] ? parseNumber(parts[1]) : null,
        purchase_price: parts[2] ? parseNumber(parts[2]) : null,
        initial_stock: parts[3] ? parseNumber(parts[3]) : 0,
        phantom_stock: parts[4] ? parseNumber(parts[4]) : 0,
        error: ''
      };
      if (!item.name) item.error = 'نام نوع الزامی است';
      else if (parts[1] && item.sale_price === null) item.error = 'قیمت فروش نامعتبر است';
      else if (parts[2] && item.purchase_price === null) item.error = 'قیمت خرید نامعتبر است';
      else if (item.initial_stock === null || item.initial_stock < 0) item.error = 'موجودی اولیه نامعتبر است';
      else if (item.phantom_stock === null || item.phantom_stock < 0) item.error = 'موجودی کاذب نامعتبر است';
      out.push(item);
    });
    return out;
  }

  root.Inventory = {
    toEnDigits: toEnDigits,
    fold: fold,
    tokens: tokens,
    matches: matches,
    parseNumber: parseNumber,
    parseColumn: parseColumn,
    chunk: chunk,
    rowKey: rowKey,
    priceBulkPreview: priceBulkPreview,
    buildDirty: buildDirty,
    stocktakeItems: stocktakeItems,
    receiveItems: receiveItems,
    parseVariantLines: parseVariantLines
  };
})(window);