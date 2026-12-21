// tests/storefront-hide-stock.test.js — Phase 1.4: customers never receive
// stock quantities. Static migration/setup parity, public RPC payload key
// scans, storefront JS/HTML fixture scans, and the max_qty_per_line helper.
// Run with: node tests/storefront-hide-stock.test.js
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

var rootDir = path.resolve(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(rootDir, rel), 'utf8'); }
function norm(s) { return String(s).replace(/\r\n/g, '\n'); }
function lastDef(src, name) {
  var marker = 'create or replace function public.' + name + '(';
  var at = src.lastIndexOf(marker);
  if (at < 0) return '';
  var end = src.indexOf('$$;', at);
  if (end < 0) return '';
  return norm(src.slice(at, end + 3)).replace(/\s+/g, ' ').trim();
}

var setup = norm(read('setup.sql'));
var mig = norm(read('migrations/021_storefront_hide_stock.sql'));
var migDown = norm(read('migrations/021_storefront_hide_stock_down.sql'));

/* ----------------------------------------------------- migration + parity */
ok('migration 021: one transaction, idempotent function bodies, setting seed, summary + notify',
  /^--[\s\S]*?\nbegin;/.test(mig) && /\ncommit;\s*$/.test(mig) &&
  /insert into public\.settings \(key, value\) values \('max_qty_per_line', '10'\)\s+on conflict \(key\) do nothing;/.test(mig) &&
  /notify pgrst, 'reload schema';/.test(mig) &&
  /select '021_storefront_hide_stock applied' as migration;/.test(mig));
['storefront_settings', 'set_setting', 'storefront_product', 'storefront_check_backorder',
 'storefront_place_order', 'storefront_order_summary'].forEach(function (name) {
  var m = lastDef(mig, name);
  var s = lastDef(setup, name);
  ok('migration 021: ' + name + ' mirrored in setup.sql', !!m && m === s);
});
ok('setup.sql seeds max_qty_per_line default 10',
  /  \('max_qty_per_line', '10'\),/.test(setup));
ok('down migration 021: one transaction, restores pre-021 payloads, removes setting',
  /^--[\s\S]*?\nbegin;/.test(migDown) && /\ncommit;\s*$/.test(migDown) &&
  /delete from public\.settings where key = 'max_qty_per_line';/.test(migDown) &&
  /'stock',/.test(lastDef(migDown, 'storefront_product')) &&
  /'backorder_qty', v_back/.test(lastDef(migDown, 'storefront_check_backorder')) &&
  /'backorder_qty'/.test(lastDef(migDown, 'storefront_order_summary')));

ok('setup.sql storefront_settings exposes max_qty_per_line; set_setting validates 1..999',
  /'max_qty_per_line', least\(999, greatest\(1, public\.setting_int\('max_qty_per_line', 10\)\)\)/.test(setup) &&
  /elsif p_key = 'max_qty_per_line' then/.test(lastDef(setup, 'set_setting')) &&
  /v::int < 1 or v::int > 999/.test(lastDef(setup, 'set_setting')));

/* ------------------------------------------- public RPC payload key scans */
var PUBLIC_READ_RPCS = [
  'track_orders', 'storefront_catalog', 'storefront_search', 'storefront_settings',
  'storefront_submit_receipt', 'storefront_check_discount',
  'storefront_order_lookup', 'storefront_home', 'storefront_search_suggest',
  'storefront_check_backorder', 'storefront_product', 'storefront_brands',
  'storefront_brand', 'storefront_category'
];
var FORBIDDEN_KEYS = /['"](stock|phantom_stock|backorder_qty)['"]/;
PUBLIC_READ_RPCS.forEach(function (name) {
  var body = lastDef(setup, name);
  ok('public RPC ' + name + ': no numeric inventory keys in payload',
    !!body && !FORBIDDEN_KEYS.test(body));
});
(function () {
  var place = lastDef(setup, 'storefront_place_order');
  ok('public RPC storefront_place_order: no phantom key; return payloads never include stock/backorder_qty',
    !!place && !/'phantom_stock'/.test(place) &&
    !/'stock'\s*,\s*(case|coalesce|v_|[0-9])/.test(place) &&
    !/return[^;]*backorder_qty/.test(place));
})();
ok('storefront_product returns available/in_stock booleans for product and variants',
  (function () {
    var body = lastDef(setup, 'storefront_product');
    return /'available', v\.available/.test(body) && /'in_stock', v\.available/.test(body) &&
      /'available', pv\.available/.test(body) && /'in_stock', pv\.available/.test(body);
  })());
ok('storefront_check_backorder returns boolean backorder only',
  (function () {
    var body = lastDef(setup, 'storefront_check_backorder');
    return /'backorder', true/.test(body) && !/backorder_qty/.test(body) &&
      !/['"]stock['"]/.test(body) && !/phantom_stock/.test(body);
  })());
ok('storefront_order_summary maps internal backorder_qty to boolean backorder',
  (function () {
    var body = lastDef(setup, 'storefront_order_summary');
    return /'backorder', \(coalesce\(\(i->>'backorder_qty'\)::int, 0\) > 0\)/.test(body) &&
      !/return[^;]*backorder_qty/.test(body);
  })());
ok('storefront_place_order enforces max_qty_per_line with one generic number-free message',
  (function () {
    var body = lastDef(setup, 'storefront_place_order');
    return /v_max_qty := least\(999, greatest\(1, public\.setting_int\('max_qty_per_line', 10\)\)\)/.test(body) &&
      body.indexOf("'reason', 'quantity'") >= 0 &&
      body.indexOf('این تعداد از «') >= 0 &&
      body.indexOf('در حال حاضر قابل سفارش نیست.') >= 0 &&
      /if sqlerrm like '%کافی نیست%'/.test(body) &&
      /v_fail_name/.test(body);
  })());

/* ----------------------------------------- storefront JS + fixture scans */
var shopDir = path.join(rootDir, 'site', 'shop');
var shopFiles = fs.readdirSync(shopDir).filter(function (f) { return /\.js$/.test(f); });
var FORBIDDEN_JS = [
  ['dot stock access', /\.stock\b/],
  ['quoted stock key', /['"]stock['"]/],
  ['phantom_stock key', /phantom_stock/],
  ['backorder_qty key', /backorder_qty/],
  ['numeric stock label', /موجودی:\s/],
  ['numeric available label', /عدد موجود/],
  ['max stock label', /حداکثر موجودی/],
  ['stock clamp toast', /تعداد به موجودی محدود شد/]
];
shopFiles.forEach(function (file) {
  var src = read('site/shop/' + file);
  FORBIDDEN_JS.forEach(function (pair) {
    ok('site/shop/' + file + ': no ' + pair[0], !pair[1].test(src));
  });
});

ok('storefront JS reads max_qty_per_line with a 10 fallback in PDP/cart/checkout',
  /max_qty_per_line/.test(read('site/shop/shop-data.js')) &&
  /max_qty_per_line/.test(read('site/shop/shop-product.js')) &&
  /max_qty_per_line/.test(read('site/shop/shop-cart-page.js')) &&
  /max_qty_per_line/.test(read('site/shop/shop-checkout.js')) &&
  /maxQtyPerLine/.test(read('site/shop/shop-data.js')));

ok('storefront UI uses booleans (available / in_stock), never numeric inventory',
  /in_stock !== false/.test(read('site/shop/shop-product.js')) &&
  /in_stock !== false/.test(read('site/shop/shop-cart-page.js')) &&
  /in_stock !== false/.test(read('site/shop/shop-checkout.js')) &&
  /in_stock !== false/.test(read('site/shop/shop-ui.js')));

ok('storefront check_backorder / order summary consumers only read boolean backorder',
  /r\.backorder === false/.test(read('site/shop/shop-backorder.js')) &&
  /item\.backorder === true/.test(read('site/shop/shop-backorder.js')) &&
  read('site/shop/shop-backorder.js').indexOf('backorder_qty') < 0 &&
  read('site/shop/shop-order.js').indexOf('backorder_qty') < 0);

(function () {
  var shots = read('tools/ui-shots.mjs');
  var start = shots.indexOf('function storefrontFixtures()');
  var end = shots.indexOf('const STOREFRONT_PAGES');
  var region = start >= 0 && end > start ? shots.slice(start, end) : '';
  ok('ui-shots storefront fixtures: no stock quantities or numeric backorder keys',
    region.length > 0 &&
    !/phantom_stock/.test(region) &&
    !/backorder_qty/.test(region) &&
    !/\bstock\s*:/.test(region) &&
    /backorder:\s*true/.test(region) &&
    /max_qty_per_line/.test(region));
})();

/* ---------------------------------------------- ShopDB.maxQtyPerLine helper */
(function () {
  global.window = global;
  global.DIUM_CONFIG = {};
  require('../site/shop/shop-data.js');
  var H = global.ShopDB && global.ShopDB.maxQtyPerLine;
  ok('ShopDB.maxQtyPerLine exported', typeof H === 'function');
  eq('maxQtyPerLine: missing settings -> 10', H({}), 10);
  eq('maxQtyPerLine: missing settings object -> 10', H(null), 10);
  eq('maxQtyPerLine: valid setting', H({ max_qty_per_line: 4 }), 4);
  eq('maxQtyPerLine: numeric string', H({ max_qty_per_line: '7' }), 7);
  eq('maxQtyPerLine: zero falls back to 10', H({ max_qty_per_line: 0 }), 10);
  eq('maxQtyPerLine: garbage falls back to 10', H({ max_qty_per_line: 'abc' }), 10);
  eq('maxQtyPerLine: clamps to 999', H({ max_qty_per_line: 5000 }), 999);
})();

console.log('\n' + passed + ' checks passed');
