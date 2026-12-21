// tests/storefront-phantom.test.js — Phase 3 phantom stock / backorder:
// migration/setup/down parity, privileges, pure ShopBackorder notice logic,
// checkout notice (single/multi/Alopeyk softening) and manager UI hooks.
// Run with: node tests/storefront-phantom.test.js
'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');

var passed = 0;
function eq(label, actual, expected) {
  assert.deepStrictEqual(actual, expected, label + ' — got ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(expected));
  passed++;
  console.log('  PASS  ' + label);
}
function ok(label, value) { eq(label, !!value, true); }
function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function flush() { return new Promise(function (resolve) { setImmediate(resolve); }); }
async function settle() { for (var i = 0; i < 10; i++) await flush(); }

var rootDir = path.resolve(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(rootDir, rel), 'utf8'); }
function norm(s) { return String(s).replace(/\r\n/g, '\n'); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function faNum(n) {
  var fa = '۰۱۲۳۴۵۶۷۸۹';
  return String(n).replace(/[0-9]/g, function (d) { return fa[Number(d)]; });
}
function priceText(n) { return faNum(n) + ' تومان'; }

var checkoutJs = read('site/shop/shop-checkout.js');
var orderJs = read('site/shop/shop-order.js');
var backorderJs = read('site/shop/shop-backorder.js');
var dataJs = read('site/shop/shop-data.js');
var screensJs = read('site/screens.js');
var dbJs = read('site/db.js');
var calcJs = read('site/calc.js');
var shopCss = read('site/shop/shop.css');
var cssFlat = shopCss.replace(/\r?\n/g, ' ');
var checkoutHtml = read('site/checkout.html');
var successHtml = read('site/order/success.html');
var orderHtml = read('site/order.html');
var setupSql = read('setup.sql');
var mig = read('migrations/018_storefront_phantom_stock.sql');
var migDown = read('migrations/018_storefront_phantom_stock_down.sql');
var privSql = read('tests/privileges.sql');
var sqlTest = read('tests/storefront_phantom_stock.sql');
var formatTs = read('supabase/functions/_shared/format.ts');

function lastDef(src, name) {
  var marker = 'create or replace function public.' + name + '(';
  var at = src.lastIndexOf(marker);
  if (at < 0) return '';
  var end = src.indexOf('$$;', at);
  if (end < 0) return '';
  return norm(src.slice(at, end + 3)).replace(/\s+/g, ' ').trim();
}

/* ------------------------------------------------------------ static files */
ok('migration 018: one transaction, idempotent columns + checks, old save signatures dropped',
  /^--[\s\S]*?\nbegin;/.test(norm(mig)) && /\ncommit;\s*$/.test(norm(mig)) &&
  /alter table public\.products\s+add column if not exists phantom_stock integer not null default 0/.test(mig) &&
  /alter table public\.product_variants\s+add column if not exists phantom_stock integer not null default 0/.test(mig) &&
  /products_phantom_stock_check check \(phantom_stock >= 0\)/.test(mig) &&
  /product_variants_phantom_stock_check check \(phantom_stock >= 0\)/.test(mig) &&
  /drop function if exists public\.save_product\(\s*uuid, text, text, bigint, bigint, boolean, boolean, integer, integer, uuid, boolean\);/.test(mig) &&
  /drop function if exists public\.save_variant\(\s*uuid, uuid, text, bigint, bigint, integer, boolean, integer\);/.test(mig));
ok('migration 018: storefront place_order is sellable-aware, uses row locks and no allow_negative_stock',
  (function () {
    var body = lastDef(mig, 'storefront_place_order');
    return /v_qty > v_real \+ greatest\(0, coalesce\(vr\.phantom_stock, 0\)\)/.test(body) &&
      /v_qty > v_real \+ greatest\(0, coalesce\(pr\.phantom_stock, 0\)\)/.test(body) &&
      /'backorder_qty', v_back/.test(body) &&
      /for update/.test(body) &&
      /phantom_stock = phantom_stock - rec\.backorder_qty/.test(body) &&
      /phantom_stock >= rec\.backorder_qty/.test(body) &&
      /apply_stock_delta\(/.test(body) &&
      body.indexOf('allow_negative_stock') < 0 && body.indexOf('v_allow') < 0;
  })());
ok('migration 018: check_backorder RPC returns only product/variant/backorder_qty',
  (function () {
    var body = lastDef(mig, 'storefront_check_backorder');
    return /returns jsonb/.test(body) &&
      /'backorder_qty', v_back/.test(body) &&
      body.indexOf('phantom_stock') < 0 && body.indexOf("'stock'") < 0;
  })());
ok('migration 018: cancellation/admin restore split real and phantom symmetrically',
  (function () {
    var c = lastDef(mig, 'cancel_order_internal');
    var u = lastDef(mig, 'admin_update_order');
    var d = lastDef(mig, 'admin_delete_order');
    var r = lastDef(mig, 'admin_restore_order');
    return /backorder_qty/.test(c) && /phantom_stock = phantom_stock \+ it\.back_qty/.test(c) &&
      /apply_stock_delta\(it\.pid, it\.vid, it\.real_qty/.test(c) &&
      /phantom_stock = phantom_stock \+ it\.back_qty/.test(u) &&
      /phantom_stock = phantom_stock \+ it\.back_qty/.test(d) &&
      /phantom_stock = phantom_stock - it\.back_qty/.test(r);
  })());

['refresh_product_availability', 'trg_products_availability', 'trg_variants_availability',
 'save_product', 'save_variant',
 'cancel_order_internal', 'admin_update_order', 'admin_delete_order', 'admin_restore_order']
  .forEach(function (name) {
    var m = lastDef(mig, name);
    var s = lastDef(setupSql, name);
    ok('migration 018: ' + name + ' body mirrored in setup.sql', !!m && m === s);
  });
['storefront_product', 'storefront_check_backorder', 'storefront_place_order', 'storefront_order_summary']
  .forEach(function (name) {
    var m = lastDef(read('migrations/021_storefront_hide_stock.sql'), name);
    var s = lastDef(setupSql, name);
    ok('migration 021: ' + name + ' body (supersedes 018) mirrored in setup.sql', !!m && m === s);
  });

ok('setup.sql: public product payload exposes booleans only; no numeric inventory keys',
  (function () {
    var body = lastDef(setupSql, 'storefront_product');
    return /'available', v\.available/.test(body) && /'in_stock', v\.available/.test(body) &&
      body.indexOf("'stock'") < 0 && body.indexOf('phantom_stock') < 0 &&
      body.indexOf('backorder_qty') < 0;
  })());
ok('setup.sql: old save_product/save_variant grants removed from the early grant block, new grants present',
  !/grant execute on function public\.save_product\(uuid, text, text, bigint, bigint, boolean, boolean, integer, integer, uuid, boolean\) to authenticated/.test(setupSql) &&
  !/grant execute on function public\.save_variant\(uuid, uuid, text, bigint, bigint, integer, boolean, integer\) to authenticated/.test(setupSql) &&
  /grant execute on function public\.save_product\(uuid, text, text, bigint, bigint, boolean, boolean, integer, integer, uuid, boolean, integer\) to authenticated;/.test(setupSql) &&
  /grant execute on function public\.save_variant\(uuid, uuid, text, bigint, bigint, integer, boolean, integer, integer\) to authenticated;/.test(setupSql));

ok('down migration 018: drops new functions/columns, restores old signatures without phantom/backorder',
  /^--[\s\S]*?\nbegin;/.test(norm(migDown)) && /\ncommit;\s*$/.test(norm(migDown)) &&
  /drop function if exists public\.storefront_check_backorder\(jsonb\);/.test(migDown) &&
  /drop function if exists public\.save_product\(uuid, text, text, bigint, bigint, boolean, boolean, integer, integer, uuid, boolean, integer\);/.test(migDown) &&
  /drop function if exists public\.save_variant\(uuid, uuid, text, bigint, bigint, integer, boolean, integer, integer\);/.test(migDown) &&
  /alter table public\.products drop column if exists phantom_stock;/.test(migDown) &&
  /alter table public\.product_variants drop column if exists phantom_stock;/.test(migDown) &&
  (function () {
    var sp = lastDef(migDown, 'save_product');
    var sv = lastDef(migDown, 'save_variant');
    var po = lastDef(migDown, 'storefront_place_order');
    var ca = lastDef(migDown, 'cancel_order_internal');
    return sp.indexOf('p_phantom_stock') < 0 && sv.indexOf('p_phantom_stock') < 0 &&
      po.indexOf('backorder_qty') < 0 && ca.indexOf('backorder_qty') < 0 &&
      /p_shipping_method text default 'post'/.test(po) && sp.indexOf('p_brand_id') >= 0;
  })());

ok('privileges.sql: new save signatures + check_backorder for anon/authenticated/service_role',
  (privSql.match(/'storefront_check_backorder\(jsonb\)'/g) || []).length === 3 &&
  (privSql.match(/'save_product\(uuid,text,text,bigint,bigint,boolean,boolean,integer,integer,uuid,boolean,integer\)'/g) || []).length === 1 &&
  (privSql.match(/'save_variant\(uuid,uuid,text,bigint,bigint,integer,boolean,integer,integer\)'/g) || []).length === 1 &&
  privSql.indexOf("'save_product(uuid,text,text,bigint,bigint,boolean,boolean,integer,integer,uuid,boolean)'") < 0 &&
  privSql.indexOf("'save_variant(uuid,uuid,text,bigint,bigint,integer,boolean,integer)'") < 0);
ok('SQL test: storefront_phantom_stock.sql covers the matrix',
  sqlTest.indexOf('stock 0 + phantom 5') >= 0 && sqlTest.indexOf('allow_negative_stock') >= 0 &&
  sqlTest.indexOf('expire_storefront_orders') >= 0 && sqlTest.indexOf('admin_restore_order') >= 0 &&
  sqlTest.indexOf('alopeyk') >= 0 && sqlTest.indexOf('phantom10') >= 0 &&
  sqlTest.indexOf('storefront_check_backorder') >= 0);

ok('checkout/order shells load shop-backorder.js before their consumer',
  checkoutHtml.indexOf('/shop/shop-backorder.js') >= 0 &&
  checkoutHtml.indexOf('/shop/shop-backorder.js') < checkoutHtml.indexOf('/shop/shop-checkout.js') &&
  successHtml.indexOf('/shop/shop-backorder.js') >= 0 &&
  successHtml.indexOf('/shop/shop-backorder.js') < successHtml.indexOf('/shop/shop-order.js') &&
  orderHtml.indexOf('/shop/shop-backorder.js') >= 0 &&
  orderHtml.indexOf('/shop/shop-backorder.js') < orderHtml.indexOf('/shop/shop-order.js'));
ok('shop-data.js exposes checkBackorder -> storefront_check_backorder',
  /checkBackorder: function \(items\)/.test(dataJs) && dataJs.indexOf("rpc('storefront_check_backorder'") >= 0);
ok('checkout/order js wire the backorder notice and Alopeyk softening',
  checkoutJs.indexOf('loadBackorder') >= 0 && checkoutJs.indexOf('ShopBackorder.html') >= 0 &&
  checkoutJs.indexOf('co-backorder') >= 0 && checkoutJs.indexOf('co-ship-alo-promise') >= 0 &&
  checkoutJs.indexOf('ارسال امروز ممکن است با تأخیر انجام شود.') >= 0 &&
  checkoutJs.indexOf('ارسال امروز · قبل از ارسال با شما تماس می‌گیریم.') >= 0 &&
  orderJs.indexOf('ShopBackorder.forOrderItems') >= 0 && orderJs.indexOf('backorderNotice') >= 0);
ok('shop.css: backorder notice styles inside @layer screens, warning tones, wrapping',
  (function () {
    var at = shopCss.indexOf('@layer screens');
    return at >= 0 && shopCss.indexOf('.shop-backorder {', at) > at &&
      /\.shop-backorder\s*\{[\s\S]*?min-inline-size:\s*0/.test(cssFlat) &&
      /\.shop-backorder__message\s*\{[^}]*overflow-wrap:\s*anywhere/.test(cssFlat) &&
      /\.shop-backorder__items\s*\{[^}]*overflow-wrap:\s*anywhere/.test(cssFlat) &&
      /\.shop-backorder\s*\{[\s\S]*?var\(--warning\)/.test(cssFlat);
  })());

/* ---------------------------------------------------------- manager hooks */
ok('manager: phantom fields on product + variant forms, label + business-rule help',
  screensJs.indexOf('موجودی کاذب (پیش‌فروش)') >= 0 &&
  /productPayload\.phantom_stock/.test(screensJs) &&
  /variantPayload\.phantom_stock/.test(screensJs) &&
  screensJs.indexOf('«موجودی» را افزایش و «موجودی کاذب» را کاهش دهید') >= 0 &&
  /phantomI\s*\?\s*UI\.field\('موجودی کاذب \(پیش‌فروش\)'/.test(screensJs) &&
  /phantom \? UI\.field\('موجودی کاذب \(پیش‌فروش\)'/.test(screensJs));
ok('manager: list/detail show real stock and phantom separately with colon label',
  /productPhantomStock/.test(screensJs) && screensJs.indexOf('پیش‌فروش: ') >= 0 &&
  screensJs.indexOf('موجودی واقعی') >= 0 && screensJs.indexOf('موجودی کاذب') >= 0 &&
  screensJs.indexOf('هرگز به آن اضافه نمی‌شود') >= 0 &&
  !/productStock\([^)]*\)\s*\+\s*Calc\.productPhantomStock/.test(screensJs) &&
  !/stockOf\([^)]*\)\s*\+\s*phantomOf/.test(screensJs));
ok('manager: order list/detail pre-order badge with quantities',
  screensJs.indexOf('شامل کالای پیش‌فروش / موجود نیست در انبار') >= 0 &&
  /function backorderBadge/.test(screensJs) && /backorderBadge\(o\)/.test(screensJs) &&
  /function backorderItemsOf/.test(screensJs) && /backorderLineText/.test(screensJs));
ok('manager: db.js sends p_phantom_stock only when provided + safe pre-migration fallback',
  /p_phantom_stock/.test(dbJs) && /rpcWithOptionalPhantom/.test(dbJs) &&
  /schema cache/i.test(dbJs) && /hasOwnProperty\.call\(obj, 'phantom_stock'\)/.test(dbJs));
ok('calc: productAvailable uses sellable stock + productPhantomStock helper exported',
  /function productPhantomStock/.test(calcJs) &&
  /\(int\(v\.stock\) \+ int\(v\.phantom_stock\)\) > 0/.test(calcJs) &&
  /\(int\(product\.stock\) \+ int\(product\.phantom_stock\)\) > 0/.test(calcJs) &&
  /productPhantomStock: productPhantomStock/.test(calcJs));
ok('telegram: new-order invoice adds one pre-order line with quantities',
  /backorder_qty\?: number/.test(formatTs) && /⚠️ پیش‌فروش:/.test(formatTs) &&
  /backorderItems\.length/.test(formatTs));

/* ----------------------------------------------------- pure notice helpers */
global.window = global;
global.ShopUI = { esc: esc };
global.ShopI18n = { faNum: faNum };
require('../site/shop/shop-backorder.js');
var B = global.ShopBackorder;
var SINGLE = 'این محصول در حال حاضر در انبار موجود نیست و برای تأمین آن تا ۲ روز کاری به زمان ارسال اضافه می‌شود.';
var PLURAL = 'برخی از اقلام سفارش شما در حال حاضر در انبار موجود نیست و برای تأمین آنها تا ۲ روز کاری به زمان ارسال اضافه می‌شود.';

ok('ShopBackorder: exported helpers + verbatim sentences',
  typeof B.build === 'function' && typeof B.html === 'function' &&
  typeof B.forCheck === 'function' && typeof B.forOrderItems === 'function' &&
  B.SINGLE_MESSAGE === SINGLE && B.PLURAL_MESSAGE === PLURAL);
eq('ShopBackorder.build: no affected items -> null', B.build([]), null);
eq('ShopBackorder.build: non-backorder ignored', B.build([{ name: 'x', backorder: false }]), null);
(function () {
  var one = B.build([{ product_id: 'p1', variant_id: null, name: 'کرم', variant_name: '۵۰ میلی‌لیتر', qty: 4, backorder: true }]);
  eq('single product -> singular sentence', one.message, SINGLE);
  eq('single product -> singular flag', one.singular, true);
  eq('single product -> line text uses own ordered qty only', one.lines, ['۴ عدد از «کرم (۵۰ میلی‌لیتر)»']);
  eq('single product -> count/totalQty use own qty', [one.count, one.totalQty], [1, 4]);
  eq('single product -> no numeric backorder field exposed', hasOwn(one.items[0], 'backorder_qty'), false);

  var two = B.build([
    { product_id: 'p1', name: 'کرم', qty: 1, backorder: true },
    { product_id: 'p2', name: 'رژ', variant_name: 'قرمز', qty: 3, backorder: true }
  ]);
  eq('multi product -> plural sentence', two.message, PLURAL);
  eq('multi product -> plural flag', two.singular, false);
  eq('multi product -> lines', two.lines, ['۱ عدد از «کرم»', '۳ عدد از «رژ (قرمز)»']);
  eq('multi product -> totalQty sums own qty', two.totalQty, 4);
  eq('line without own qty shows only the label', B.build([{ name: 'کرم', backorder: true }]).lines, ['«کرم»']);
})();
(function () {
  var lines = [
    { product_id: 'p1', variant_id: null, name: 'کرم', variant_name: '', qty: 4 },
    { product_id: 'p2', variant_id: 'v2', name: 'رژ', variant_name: 'قرمز', qty: 2 }
  ];
  var res = B.forCheck(lines, [
    { product_id: 'p1', variant_id: null, backorder: true },
    { product_id: 'p2', variant_id: 'v2', backorder: true },
    { product_id: 'unknown', variant_id: null, backorder: true }
  ]);
  eq('forCheck maps server boolean flags to cart lines using own qty', res.lines, ['۴ عدد از «کرم»', '۲ عدد از «رژ (قرمز)»']);
  eq('forCheck uses plural for two lines', res.message, PLURAL);
  eq('forCheck empty result -> null', B.forCheck(lines, []), null);
  var one = B.forCheck([lines[1]], [{ product_id: 'p2', variant_id: 'v2', backorder: true }]);
  eq('forCheck variant match -> singular', [one.singular, one.lines[0]], [true, '۲ عدد از «رژ (قرمز)»']);
  var legacy = B.forCheck([lines[0]], [{ product_id: 'p1', variant_id: null, backorder_qty: 1 }]);
  eq('forCheck pre-021 payload still uses own qty (never the old count)', legacy.lines, ['۴ عدد از «کرم»']);

  var ord = B.forOrderItems([
    { name: 'کرم', brand: 'دیوم', variant_name: '۵۰', qty: 4, backorder: true },
    { name: 'رژ', brand: 'دیوم', qty: 1, backorder: false }
  ]);
  eq('forOrderItems reads boolean backorder from summary items (own qty only)', ord.lines, ['۴ عدد از «کرم دیوم (۵۰)»']);
  var legacyOrd = B.forOrderItems([{ name: 'کرم', qty: 4, backorder_qty: 1 }]);
  eq('forOrderItems pre-021 payload still uses own qty', legacyOrd.lines, ['۴ عدد از «کرم»']);
  var html = B.html(ord);
  ok('notice html carries title, line, verbatim message and aria hook',
    html.indexOf('data-backorder-notice') >= 0 && html.indexOf('اطلاعیه پیش‌فروش') >= 0 &&
    html.indexOf(esc(ord.lines[0])) >= 0 && html.indexOf(esc(SINGLE)) >= 0 &&
    html.indexOf('shop-backorder__ship') < 0);
  var withAlo = B.html(ord, { alopeykNote: true });
  ok('notice html adds the Alopeyk delay note only when requested',
    withAlo.indexOf(esc(B.ALOPEYK_NOTE)) >= 0 &&
    B.ALOPEYK_NOTE.indexOf('ارسال امروز') >= 0);
  var escaped = B.html(B.build([{ name: '<b>x</b>', qty: 1, backorder: true }]));
  ok('notice html escapes product names', escaped.indexOf('&lt;b&gt;x&lt;/b&gt;') >= 0 && escaped.indexOf('<b>x</b>') < 0);
})();

/* ----------------------------------------------------- checkout DOM flow */
function decodeEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function parseAttrs(str) {
  var attrs = {}, re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g, m;
  while ((m = re.exec(str))) {
    var val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
    attrs[m[1]] = decodeEntities(val);
  }
  return attrs;
}
function extractSummary(html) {
  var s = String(html || '');
  var start = s.indexOf('<div class="shop-cart__summary">');
  if (start < 0) return '';
  var end = s.indexOf('</b></div></div>', start);
  return end < 0 ? s.slice(start) : s.slice(start, end + '</b></div></div>'.length);
}
function parseTags(html) {
  var out = [], re = /<([a-zA-Z][\w-]*)\b([^>]*)>/g, m;
  while ((m = re.exec(html))) out.push({ tag: m[1].toLowerCase(), attrs: parseAttrs(m[2]) });
  return out;
}

async function bootCheckout(opts) {
  opts = opts || {};
  var settings = opts.settings || { post_fee: 190000, alopeyk_cities: ['تهران'] };
  var lines = (opts.lines || [
    { product_id: 'p1', variant_id: null, slug: 'cream', name: 'کرم', variant_name: '', price: 100000, image: 'x/c.webp', qty: 4 }
  ]).map(function (l) { return Object.assign({}, l); });
  var products = opts.products || {};
  function productFor(slug) {
    if (products[slug]) return products[slug];
    return { slug: slug, name: lines[0].name, price: 100000, available: true, in_stock: true, image: 'x/c.webp', variants: [] };
  }
  var checkCalls = [];
  var placeCalls = [];
  var registry = {};
  var radios = [];
  var termsButtons = [];
  var summaryNodes = [];
  var h = { checkCalls: checkCalls, placeCalls: placeCalls, _cleared: false };

  function makeEl(tag, attrs) {
    var handlers = {};
    var el = {
      tagName: String(tag).toUpperCase(),
      attrs: attrs || {},
      id: (attrs && attrs.id) || '',
      disabled: !!(attrs && hasOwn(attrs, 'disabled')),
      value: attrs && attrs.value !== undefined ? attrs.value : '',
      checked: !!(attrs && hasOwn(attrs, 'checked')),
      textContent: '',
      handlers: handlers,
      addEventListener: function (type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
      fire: function (type, ev) {
        var e = ev || {};
        if (!e.target) e.target = el;
        (handlers[type] || []).slice().forEach(function (fn) { fn(e); });
      },
      click: function () { if (el.disabled) return; el.fire('click', { target: el }); },
      focus: function () { doc.activeElement = el; },
      getAttribute: function (k) { return hasOwn(el.attrs, k) ? String(el.attrs[k]) : null; },
      setAttribute: function (k, v) { el.attrs[k] = String(v); }
    };
    return el;
  }

  var box = {
    _html: '',
    get innerHTML() { return box._html; },
    set innerHTML(v) {
      box._html = String(v);
      if (box._html.indexOf('class="shop-checkout__summary"') >= 0) {
        summaryNodes.push({ innerHTML: extractSummary(box._html) });
      }
      Object.keys(registry).forEach(function (k) { delete registry[k]; });
      radios.length = 0;
      termsButtons.length = 0;
      parseTags(box._html).forEach(function (t) {
        if (!t.attrs.id && !(t.tag === 'input' && t.attrs.name === 'co-shipping')) return;
        var el = makeEl(t.tag, t.attrs);
        if (t.attrs.id) registry[t.attrs.id] = el;
        if (t.tag === 'input' && t.attrs.name === 'co-shipping') radios.push(el);
        if (hasOwn(t.attrs, 'data-terms-open')) termsButtons.push(el);
      });
    }
  };
  var host = {
    _html: '',
    get innerHTML() { return host._html; },
    set innerHTML(v) {
      host._html = String(v);
      summaryNodes.length = 0;
      if (host._html.indexOf('class="shop-checkout-aside"') >= 0) {
        summaryNodes.push({ innerHTML: extractSummary(host._html) });
      }
    },
    querySelectorAll: function (sel) {
      if (sel === '[data-terms-open]') return termsButtons;
      if (sel === 'input[name="co-shipping"]') return radios;
      if (sel === '.shop-checkout__summary, .shop-checkout-aside') return summaryNodes;
      return [];
    }
  };
  var doc = {
    readyState: 'loading',
    activeElement: null,
    _listeners: {},
    addEventListener: function (type, fn) { (doc._listeners[type] = doc._listeners[type] || []).push(fn); },
    getElementById: function (id) { return registry[id] || null; },
    querySelector: function (sel) {
      if (sel === '#checkout-root') return host;
      if (sel === '#co-step') return box;
      if (sel.charAt(0) === '#') return registry[sel.slice(1)] || null;
      return null;
    }
  };

  global.document = doc;
  global.location = { origin: 'http://test', href: 'http://test/checkout' };
  var sessionStore = {};
  global.sessionStorage = {
    getItem: function (k) { return hasOwn(sessionStore, k) ? sessionStore[k] : null; },
    setItem: function (k, v) { sessionStore[k] = String(v); },
    removeItem: function (k) { delete sessionStore[k]; }
  };
  global.ShopCart = {
    read: function () { return lines.map(function (l) { return Object.assign({}, l); }); },
    subtotal: function (list) {
      return (list || lines).reduce(function (sum, l) { return sum + (Number(l.price) || 0) * (Number(l.qty) || 0); }, 0);
    },
    clear: function () { lines = []; h._cleared = true; }
  };
  var ShopDB = {
    product: function (slug) { return Promise.resolve(productFor(slug)); },
    settings: function () { return Promise.resolve(settings); },
    checkDiscount: opts.checkDiscount || function () { return Promise.resolve({ ok: false, message: 'نامعتبر' }); },
    placeOrder: function (payload) {
      placeCalls.push(JSON.parse(JSON.stringify(payload)));
      return opts.placeOrder ? opts.placeOrder(payload, placeCalls.length) : Promise.resolve({ ok: true, public_code: 'DM-TEST' });
    },
    photoUrl: function (p) { return p ? 'https://cdn.test/' + p : ''; }
  };
  if (!opts.omitCheckBackorder) {
    ShopDB.checkBackorder = function (items) {
      checkCalls.push(JSON.parse(JSON.stringify(items)));
      if (opts.checkBackorder) return opts.checkBackorder(items);
      return Promise.resolve([]);
    };
  }
  global.ShopDB = ShopDB;
  global.ShopUI = { esc: esc, price: priceText, fa: faNum, toast: function () {}, error: function () {} };
  global.ShopI18n = {
    faNum: faNum,
    isValidMobile: function (v) { return /^09\d{9}$/.test(String(v)); },
    toEnDigits: function (s) {
      var fa = '۰۱۲۳۴۵۶۷۸۹', en = '0123456789', out = String(s || '');
      for (var i = 0; i < 10; i++) out = out.split(fa[i]).join(en[i]);
      return out;
    },
    phoneDigits: function (s) { return String(s || '').replace(/^0+/, ''); }
  };
  require('../site/shop/shop-locations.js');
  global.ShopLocations = global.ShopLocations;
  global.ShopTerms = { openModal: function () {} };
  try {
    Object.defineProperty(global, 'crypto', { value: { randomUUID: function () { return 'idem-test'; } }, configurable: true, writable: true });
  } catch (e) { /* keep runtime crypto */ }

  var modulePath = require.resolve('../site/shop/shop-checkout.js');
  delete require.cache[modulePath];
  require(modulePath);
  var boot = (doc._listeners.DOMContentLoaded || [])[0];
  boot();
  await settle();
  h.doc = doc; h.host = host; h.box = box; h.registry = registry; h.radios = radios; h.summaryNodes = summaryNodes;
  return h;
}

function fillStep1(h, loc) {
  loc = loc || {};
  h.registry['co-name'].value = 'مریم رضایی';
  h.registry['co-phone'].value = '09121234567';
  h.registry['co-province'].value = loc.province || 'تهران';
  h.registry['co-city'].value = loc.city || 'تهران';
  h.registry['co-address'].value = 'خیابان نمونه، پلاک ۱';
  h.registry['co-postal'].value = '1234567890';
  h.registry['co-next'].click();
}
function radio(h, value) {
  return h.radios.filter(function (r) { return r.value === value; })[0];
}
function summaryText(h) {
  return h.summaryNodes.map(function (n) { return n.innerHTML; }).join('\n');
}

(async function run() {
  /* 1) no backorder: no notice, check called with cart items */
  var h = await bootCheckout();
  fillStep1(h);
  var html = h.box.innerHTML;
  ok('checkout no-backorder: no notice box, no singular/plural sentence',
    html.indexOf('data-backorder-notice') < 0 && html.indexOf(esc(SINGLE)) < 0 && html.indexOf(esc(PLURAL)) < 0 &&
    html.indexOf('co-backorder') >= 0 && summaryText(h).indexOf('data-backorder-notice') < 0);
  eq('checkout calls storefront_check_backorder with the cart payload',
    h.checkCalls[0], [{ product_id: 'p1', variant_id: null, qty: 4 }]);

  /* 2) single product backorder notice in step 2, above confirm, repeated in summary */
  h = await bootCheckout({
    checkBackorder: function () { return Promise.resolve([{ product_id: 'p1', variant_id: null, backorder: true }]); }
  });
  fillStep1(h);
  await settle();
  html = h.box.innerHTML;
  var slot = html.indexOf('id="co-backorder"');
  var confirm = html.indexOf('id="co-place"');
  ok('single backorder: notice box sits above the pay/confirm button',
    slot >= 0 && confirm > slot &&
    html.indexOf('data-backorder-notice') >= 0 &&
    html.indexOf('۴ عدد از «کرم»') >= 0 &&
    html.indexOf(esc(SINGLE)) >= 0 &&
    html.indexOf(esc(PLURAL)) < 0);
  ok('single backorder: order summary repeats the notice',
    summaryText(h).indexOf('data-backorder-notice') >= 0 &&
    summaryText(h).indexOf(esc(SINGLE)) >= 0 &&
    summaryText(h).indexOf('۴ عدد از «کرم»') >= 0);
  /* placing still works and keeps the cart items */
  h.registry['co-terms'].checked = true;
  h.registry['co-place'].click();
  await settle();
  eq('single backorder: place order still sends the cart', h.placeCalls.length, 1);
  eq('single backorder: payload items unchanged', h.placeCalls[0].p_items, [{ product_id: 'p1', variant_id: null, qty: 4 }]);

  /* 3) multi-product backorder -> plural sentence + both names */
  h = await bootCheckout({
    lines: [
      { product_id: 'p1', variant_id: null, slug: 'cream', name: 'کرم', variant_name: '', price: 100000, image: 'x/c.webp', qty: 2 },
      { product_id: 'p2', variant_id: 'v2', slug: 'lip', name: 'رژ لب', variant_name: 'قرمز', price: 50000, image: 'x/l.webp', qty: 3 }
    ],
    products: {
      cream: { slug: 'cream', name: 'کرم', price: 100000, available: true, in_stock: true, image: 'x/c.webp', variants: [] },
      lip: { slug: 'lip', name: 'رژ لب', price: 50000, available: true, in_stock: true, image: 'x/l.webp',
        variants: [{ id: 'v2', name: 'قرمز', price: 50000, available: true, in_stock: true }] }
    },
    checkBackorder: function () {
      return Promise.resolve([
        { product_id: 'p1', variant_id: null, backorder: true },
        { product_id: 'p2', variant_id: 'v2', backorder: true }
      ]);
    }
  });
  fillStep1(h);
  await settle();
  html = h.box.innerHTML;
  ok('multi backorder: plural sentence, both lines (own qty), no singular sentence',
    html.indexOf(esc(PLURAL)) >= 0 && html.indexOf(esc(SINGLE)) < 0 &&
    html.indexOf('۲ عدد از «کرم»') >= 0 && html.indexOf('۳ عدد از «رژ لب (قرمز)»') >= 0);

  /* 4a) no backorder: Alopeyk card promises same-day with a call-ahead line */
  h = await bootCheckout();
  fillStep1(h, { province: 'تهران', city: 'تهران' });
  await settle();
  html = h.box.innerHTML;
  ok('Alopeyk normal card promises same-day with a call-ahead line',
    html.indexOf('ارسال امروز · قبل از ارسال با شما تماس می‌گیریم.') >= 0 &&
    html.indexOf(esc(B.ALOPEYK_NOTE)) < 0);

  /* 4b) Alopeyk + backorder: soften promise + delay note in notice */
  h = await bootCheckout({
    checkBackorder: function () { return Promise.resolve([{ product_id: 'p1', variant_id: null, backorder: true }]); }
  });
  fillStep1(h, { province: 'تهران', city: 'تهران' });
  await settle();
  ok('Alopeyk + backorder: Alopeyk card drops the same-day promise and warns of delay',
    h.box.innerHTML.indexOf('ارسال امروز · قبل از ارسال با شما تماس می‌گیریم.') < 0 &&
    h.box.innerHTML.indexOf('ارسال امروز ممکن است با تأخیر انجام شود.') >= 0);
  var alo = radio(h, 'alopeyk');
  alo.checked = true;
  alo.fire('change');
  ok('Alopeyk + backorder: promise stays softened after selecting Alopeyk',
    h.registry['co-ship-alo-promise'].textContent.indexOf('ارسال امروز ممکن است با تأخیر انجام شود.') >= 0 &&
    h.registry['co-ship-alo-promise'].textContent.indexOf('ارسال امروز ·') < 0);
  ok('Alopeyk + backorder: notice adds the delay sentence and summary repeats it',
    h.registry['co-backorder'].innerHTML.indexOf(esc(B.ALOPEYK_NOTE)) >= 0 &&
    summaryText(h).indexOf(esc(B.ALOPEYK_NOTE)) >= 0 &&
    summaryText(h).indexOf(esc(SINGLE)) >= 0);

  /* 5) no Alopeyk note when post is selected */
  h = await bootCheckout({
    checkBackorder: function () { return Promise.resolve([{ product_id: 'p1', variant_id: null, backorder: true }]); }
  });
  fillStep1(h, { province: 'تهران', city: 'تهران' });
  await settle();
  ok('post + backorder: notice has no Alopeyk delay note',
    h.registry['co-backorder'].innerHTML.indexOf(esc(B.ALOPEYK_NOTE)) < 0 &&
    h.box.innerHTML.indexOf(esc(B.ALOPEYK_NOTE)) < 0);

  /* 6) pre-migration RPC missing: no crash, no notice, checkout still renders */
  h = await bootCheckout({ omitCheckBackorder: true });
  fillStep1(h);
  ok('missing check_backorder RPC degrades safely (no notice, checkout still renders)',
    h.box.innerHTML.indexOf('id="co-place"') >= 0 && h.box.innerHTML.indexOf('data-backorder-notice') < 0);

  /* 7) failed check RPC: notice hidden, no crash */
  h = await bootCheckout({
    checkBackorder: function () { return Promise.reject(new Error('catalog request failed (404)')); }
  });
  fillStep1(h);
  await settle();
  ok('failed check_backorder request degrades safely',
    h.box.innerHTML.indexOf('id="co-place"') >= 0 && h.box.innerHTML.indexOf('data-backorder-notice') < 0);

  /* 8) per-line cap from settings; legacy numeric stock is ignored */
  h = await bootCheckout({
    settings: { post_fee: 190000, alopeyk_cities: ['تهران'], max_qty_per_line: 2 },
    lines: [{ product_id: 'p1', variant_id: null, slug: 'cream', name: 'کرم', variant_name: '', price: 100000, image: 'x/c.webp', qty: 3 }]
  });
  fillStep1(h);
  await settle();
  ok('checkout: qty above max_qty_per_line is invalid with the generic number-free message',
    h.box.innerHTML.indexOf('shop-checkout-line is-bad') >= 0 &&
    h.box.innerHTML.indexOf('این تعداد از «کرم» در حال حاضر قابل سفارش نیست.') >= 0 &&
    h.box.innerHTML.indexOf('موجودی') < 0 && !/[0-9۰-۹] عدد/.test(h.box.innerHTML));

  h = await bootCheckout({
    lines: [{ product_id: 'p1', variant_id: null, slug: 'cream', name: 'کرم', variant_name: '', price: 100000, image: 'x/c.webp', qty: 4 }],
    products: {
      cream: { slug: 'cream', name: 'کرم', price: 100000, available: true, in_stock: true, stock: 1, image: 'x/c.webp', variants: [] }
    }
  });
  fillStep1(h);
  await settle();
  ok('checkout: legacy numeric stock in a payload is ignored when booleans say available',
    h.box.innerHTML.indexOf('shop-checkout-line is-bad') < 0 &&
    h.box.innerHTML.indexOf('قابل سفارش نیست') < 0 &&
    h.box.innerHTML.indexOf('موجودی') < 0);

  console.log('\n' + passed + ' checks passed');
})().catch(function (e) {
  console.error(e);
  process.exit(1);
});
