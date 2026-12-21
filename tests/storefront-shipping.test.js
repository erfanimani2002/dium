// tests/storefront-shipping.test.js — Phase 2: checkout shipping method
// selection (Iran Post / Alopeyk pay-on-delivery).
// Static migration/setup parity, down rollback, privilege + CSS guards,
// ShopLocations pure helpers (nameKey parity + allowed cities) and the
// checkout selector/summary/payload/fallback flow against a DOM stub.
// Run with: node tests/storefront-shipping.test.js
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
async function settle() { for (var i = 0; i < 8; i++) await flush(); }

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

/* ------------------------------------------------------------ static files */
var checkoutJs = read('site/shop/shop-checkout.js');
var locationsJs = read('site/shop/shop-locations.js');
var checkoutHtml = read('site/checkout.html');
var shopCss = read('site/shop/shop.css');
var cssFlat = shopCss.replace(/\r?\n/g, ' ');
var setupSql = read('setup.sql');
var mig = read('migrations/017_shipping_method.sql');
var migDown = read('migrations/017_shipping_method_down.sql');
var privSql = read('tests/privileges.sql');
var sqlTest = read('tests/storefront_shipping.sql');

function lastDef(src, name) {
  var marker = 'create or replace function public.' + name + '(';
  var at = src.lastIndexOf(marker);
  if (at < 0) return '';
  var end = src.indexOf('$$;', at);
  if (end < 0) return '';
  return norm(src.slice(at, end + 3)).replace(/\s+/g, ' ').trim();
}

ok('migration: single transaction, idempotent create or replace, replaces 11-arg RPC',
  /^--[\s\S]*?\nbegin;/.test(norm(mig)) && /\ncommit;\s*$/.test(norm(mig)) &&
  /drop function if exists public\.storefront_place_order\(\s*jsonb, text, text, text, text, text, text, text, text, boolean, text\);/.test(mig) &&
  !/drop function if exists public\.storefront_place_order\([^)]*boolean, text, text\);/.test(mig));
ok('migration: 12-arg signature with default post, validation + location gate',
  /p_shipping_method text default 'post'/.test(mig) &&
  /v_shipping_method text := coalesce\(nullif\(lower\(trim\(coalesce\(p_shipping_method, ''\)\)\), ''\), 'post'\)/.test(mig) &&
  /if v_shipping_method not in \('post', 'alopeyk'\) then/.test(mig) &&
  /v_shipping_method = 'alopeyk' and not public\.alopeyk_available\(v_province, v_city\)/.test(mig) &&
  /'reason', 'shipping_method'/.test(mig));
ok('migration: alopeyk zero post fee stored as courier; post keeps fee',
  /v_db_shipping := case when v_shipping_method = 'alopeyk' then 'courier' else 'post' end;/.test(mig) &&
  /v_ship_fee := case when v_shipping_method = 'alopeyk' then 0 else v_post_fee end;/.test(mig) &&
  mig.indexOf('shipping_fee') >= 0 && mig.indexOf('v_ship_fee') >= 0);

['alopeyk_cities', 'alopeyk_available']
  .forEach(function (name) {
    var m = lastDef(mig, name);
    var s = lastDef(setupSql, name);
    ok('migration: ' + name + ' body mirrored in setup.sql', !!m && m === s);
  });
['storefront_settings', 'set_setting']
  .forEach(function (name) {
    var m = lastDef(mig, name);
    var latest = lastDef(read('migrations/021_storefront_hide_stock.sql'), name);
    var s = lastDef(setupSql, name);
    ok('migration 017: ' + name + ' added alopeyk_cities (later extended by 021, setup matches 021)',
      !!m && /alopeyk_cities/.test(m) && !!latest && latest === s);
  });
ok('migration: storefront_place_order was later extended by 018 (12-arg signature kept)',
  /p_shipping_method text default 'post'/.test(lastDef(setupSql, 'storefront_place_order')) &&
  /p_shipping_method text default 'post'/.test(lastDef(mig, 'storefront_place_order')));

ok('migration: helpers private, settings/place-order grants explicit',
  /revoke all on function public\.alopeyk_cities\(\) from public, anon, authenticated, service_role;/.test(mig) &&
  /revoke all on function public\.alopeyk_available\(text, text\) from public, anon, authenticated, service_role;/.test(mig) &&
  /revoke all on function public\.storefront_settings\(\) from public, anon, authenticated, service_role;/.test(mig) &&
  /grant execute on function public\.storefront_settings\(\) to anon, authenticated, service_role;/.test(mig) &&
  /\nrevoke all on function public\.storefront_place_order\(jsonb, text, text, text, text, text, text, text, text, boolean, text, text\) from public, anon, authenticated, service_role;\n/.test(norm(mig)) &&
  /\ngrant execute on function public\.storefront_place_order\(jsonb, text, text, text, text, text, text, text, text, boolean, text, text\) to anon, authenticated, service_role;\n/.test(norm(mig)));
ok('migration: alopeyk_cities exposed by storefront_settings + validated set_setting',
  /'alopeyk_cities', public\.alopeyk_cities\(\)/.test(mig) &&
  /elsif p_key = 'alopeyk_cities' then/.test(mig) &&
  /jsonb_typeof\(v_json\) <> 'array'/.test(mig) &&
  /jsonb_array_length\(v_json\) > 200/.test(mig));
ok('setup.sql: helpers, settings key, validated set_setting and 12-arg grants',
  /create or replace function public\.alopeyk_cities\(\)/.test(setupSql) &&
  /create or replace function public\.alopeyk_available\(p_province text, p_city text\)/.test(setupSql) &&
  /revoke all on function public\.alopeyk_cities\(\) from public, anon, authenticated, service_role;/.test(setupSql) &&
  /revoke all on function public\.alopeyk_available\(text, text\) from public, anon, authenticated, service_role;/.test(setupSql) &&
  /'alopeyk_cities', public\.alopeyk_cities\(\)/.test(setupSql) &&
  /grant execute on function public\.storefront_place_order\(jsonb, text, text, text, text, text, text, text, text, boolean, text, text\) to anon, authenticated, service_role;/.test(setupSql) &&
  setupSql.replace(/\s+/g, ' ').indexOf('drop function if exists public.storefront_place_order( jsonb, text, text, text, text, text, text, text, text, boolean, text, text)') >= 0 &&
  setupSql.replace(/\s+/g, ' ').indexOf('drop function if exists public.storefront_place_order( jsonb, text, text, text, text, text, text, text, text, boolean, text)') >= 0);

ok('down migration: drops 12-arg + helpers, removes setting, restores 11-arg RPC/settings/set_setting',
  /^--[\s\S]*?\nbegin;/.test(norm(migDown)) && /\ncommit;\s*$/.test(norm(migDown)) &&
  /drop function if exists public\.storefront_place_order\(\s*jsonb, text, text, text, text, text, text, text, text, boolean, text, text\);/.test(migDown) &&
  /delete from public\.settings where key = 'alopeyk_cities';/.test(migDown) &&
  /drop function if exists public\.alopeyk_available\(text, text\);/.test(migDown) &&
  /drop function if exists public\.alopeyk_cities\(\);/.test(migDown) &&
  (function () {
    var rpc = lastDef(migDown, 'storefront_place_order');
    var settings = lastDef(migDown, 'storefront_settings');
    var setting = lastDef(migDown, 'set_setting');
    return rpc.indexOf('p_shipping_method') < 0 && rpc.indexOf('alopeyk') < 0 &&
      settings.indexOf('alopeyk_cities') < 0 && setting.indexOf('alopeyk_cities') < 0 &&
      rpc.indexOf('v_ship_fee') >= 0 && settings.indexOf('post_fee') >= 0;
  })());

ok('privileges: 12-arg storefront_place_order listed for anon/authenticated/service_role; helpers absent',
  (privSql.match(/'storefront_place_order\(jsonb,text,text,text,text,text,text,text,text,boolean,text,text\)'/g) || []).length === 3 &&
  privSql.indexOf('alopeyk_cities(') < 0 && privSql.indexOf('alopeyk_available(') < 0);
ok('sql test: storefront_shipping.sql covers helpers, validation, alopeyk/post totals + privileges',
  sqlTest.indexOf('alopeyk_available') >= 0 && sqlTest.indexOf('shipping_method') >= 0 &&
  sqlTest.indexOf('alopeyk_cities') >= 0 && sqlTest.indexOf('storefront_place_order(jsonb,text,text,text,text,text,text,text,text,boolean,text,text)') >= 0);

/* ------------------------------------------------------------- static UI */
ok('checkout.html loads shop-locations.js before shop-checkout.js',
  (function () {
    var a = checkoutHtml.indexOf('/shop/shop-locations.js');
    var b = checkoutHtml.indexOf('/shop/shop-checkout.js');
    return a >= 0 && b > a;
  })());
ok('checkout js: selector markup, default post, Alopeyk labels, migration gating',
  checkoutJs.indexOf("shipping: 'post'") >= 0 &&
  checkoutJs.indexOf('name="co-shipping"') >= 0 &&
  checkoutJs.indexOf('id="co-ship-post" value="post"') >= 0 &&
  checkoutJs.indexOf('id="co-ship-alopeyk" value="alopeyk"') >= 0 &&
  checkoutJs.indexOf('پرداخت در محل') >= 0 &&
  checkoutJs.indexOf('فقط برای تهران') >= 0 &&
  checkoutJs.indexOf('disabled aria-disabled="true"') >= 0 &&
  /hasOwn\(state\.settings, 'alopeyk_cities'\)/.test(checkoutJs) &&
  /loc\.alopeykAvailable\(state\.data\.province, state\.data\.city, state\.settings\)/.test(checkoutJs) &&
  /payload\.p_shipping_method = method/.test(checkoutJs) &&
  /delete legacy\.p_shipping_method|if \(k !== 'p_shipping_method'\)/.test(checkoutJs) &&
  /state\.shipping = 'post'; state\.step = Math\.max\(1, state\.step - 1\)/.test(checkoutJs));
ok('locations js: local nameKey mirrors brand_name_key + allowed cities helpers',
  /AR_TO_FA = \{ '\\u064A': '\\u06CC', '\\u0643': '\\u06A9' \}/.test(locationsJs) &&
  /function alopeykCities\(settings\)/.test(locationsJs) &&
  /function hasShippingSetting\(settings\)/.test(locationsJs) &&
  /function alopeykAvailable\(province, city, settings\)/.test(locationsJs));

ok('css: shipping selector inside @layer screens, 44px targets, focus/disabled/checked styling',
  (function () {
    var at = shopCss.indexOf('@layer screens');
    return at >= 0 && shopCss.indexOf('.shop-ship {', at) > at &&
      /\.shop-ship__options\s*\{[^}]*display:\s*grid/.test(cssFlat) &&
      /\.shop-ship__option\s*\{[\s\S]*?min-block-size:\s*44px/.test(cssFlat) &&
      /\.shop-ship__body\s*\{[\s\S]*?min-block-size:\s*52px/.test(cssFlat) &&
      /\.shop-ship__radio:checked\s*\+\s*\.shop-ship__body\s*\{[^}]*border-color:\s*var\(--accent\)/.test(cssFlat) &&
      /\.shop-ship__radio:focus-visible\s*\+\s*\.shop-ship__body\s*\{[^}]*outline:\s*2px solid var\(--accent\)/.test(cssFlat) &&
      /\.shop-ship__option\.is-disabled\s+\.shop-ship__body\s*\{[^}]*opacity:\s*\.58/.test(cssFlat) &&
      /\.shop-ship__hint\s*\{[\s\S]*?overflow-wrap:\s*anywhere/.test(cssFlat);
  })());

/* ----------------------------------------------------- pure locations helpers */
global.window = global;
require('../site/shop/shop-locations.js');
require('../site/shop/shop-locations.js'); // idempotent
var L = global.ShopLocations;
var Brands = require('../site/brands.js');

ok('locations: helper exports present', typeof L.nameKey === 'function' && typeof L.hasShippingSetting === 'function' &&
  typeof L.alopeykCities === 'function' && typeof L.alopeykAvailable === 'function');
['رباط‌كريم', 'رباط کریم', ' استان تهران ', 'تهران', 'شهريار', 'إسلام‌شهر', 'تهران ۱۲', '۱۲۳'].forEach(function (s) {
  eq('locations: nameKey matches Brands.nameKey for ' + JSON.stringify(s), L.nameKey(s), Brands.nameKey(s));
});
eq('locations: nameKey folds Arabic yeh/kaf + ZWNJ/space', L.nameKey('رباط‌كريم'), L.nameKey('رباط كريم'));
eq('locations: hasShippingSetting detects own property even when []', L.hasShippingSetting({ alopeyk_cities: [] }), true);
eq('locations: hasShippingSetting false when absent', L.hasShippingSetting({ post_fee: 190000 }), false);
eq('locations: alopeykCities falls back to Tehran when absent', L.alopeykCities({}), ['تهران']);
eq('locations: alopeykCities keeps explicit []', L.alopeykCities({ alopeyk_cities: [] }), []);
eq('locations: alopeykCities trims/filters/drops non-strings', L.alopeykCities({ alopeyk_cities: [' تهران ', '', 5, 'شهریار'] }), ['تهران', 'شهریار']);
eq('locations: alopeykCities parses JSON string array', L.alopeykCities({ alopeyk_cities: '["تهران","شهریار"]' }), ['تهران', 'شهریار']);
eq('locations: alopeykCities falls back on invalid JSON string', L.alopeykCities({ alopeyk_cities: '{bad' }), ['تهران']);
eq('locations: alopeykCities falls back on non-array', L.alopeykCities({ alopeyk_cities: { a: 1 } }), ['تهران']);

eq('locations: Tehran/Tehran available with default settings', L.alopeykAvailable('تهران', 'تهران', {}), true);
eq('locations: whitespace normalised', L.alopeykAvailable(' تهران ', ' تهران ', { alopeyk_cities: ['تهران'] }), true);
eq('locations: Arabic yeh/kaf + ZWNJ city matches allowed list', L.alopeykAvailable('تهران', 'رباط‌كريم', { alopeyk_cities: ['رباط کریم'] }), true);
eq('locations: unlisted Tehran-province city disabled', L.alopeykAvailable('تهران', 'شهریار', { alopeyk_cities: ['تهران'] }), false);
eq('locations: custom allowed city enabled', L.alopeykAvailable('تهران', 'شهریار', { alopeyk_cities: ['تهران', 'شهریار'] }), true);
eq('locations: non-Tehran province disabled', L.alopeykAvailable('البرز', 'کرج', { alopeyk_cities: ['کرج'] }), false);
eq('locations: province must match Tehran exactly', L.alopeykAvailable('استان تهران', 'تهران', { alopeyk_cities: ['تهران'] }), false);
eq('locations: empty city disabled', L.alopeykAvailable('تهران', '', { alopeyk_cities: ['تهران'] }), false);
eq('locations: empty province disabled', L.alopeykAvailable('', 'تهران', { alopeyk_cities: ['تهران'] }), false);
eq('locations: null city disabled', L.alopeykAvailable('تهران', null, { alopeyk_cities: ['تهران'] }), false);
eq('locations: empty allowed array disables everywhere', L.alopeykAvailable('تهران', 'تهران', { alopeyk_cities: [] }), false);

/* ------------------------------------------------------- checkout DOM flow */
function decodeEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function parseAttrs(str) {
  var attrs = {};
  var re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  var m;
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
    { product_id: 'p1', variant_id: null, slug: 'cream', name: 'کرم', variant_name: '', price: 100000, image: 'x/c.webp', qty: 1 }
  ]).map(function (l) { return Object.assign({}, l); });
  var product = opts.product || { slug: 'cream', name: 'کرم', price: 100000, available: true, stock: 10, image: 'x/c.webp', variants: [] };
  var order = [];
  var placeCalls = [];
  var registry = {};
  var radios = [];
  var termsButtons = [];
  var summaryNodes = [];
  var h = { order: order, placeCalls: placeCalls, _cleared: false, _productCalls: 0 };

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
  global.ShopDB = {
    product: function () { h._productCalls++; return Promise.resolve(product); },
    settings: function () { return Promise.resolve(settings); },
    checkDiscount: opts.checkDiscount || function () { return Promise.resolve({ ok: false, message: 'نامعتبر' }); },
    placeOrder: function (payload) {
      placeCalls.push(JSON.parse(JSON.stringify(payload)));
      return opts.placeOrder
        ? opts.placeOrder(payload, placeCalls.length)
        : Promise.resolve({ ok: true, public_code: 'DM-TEST' });
    },
    photoUrl: function (p) { return p ? 'https://cdn.test/' + p : ''; }
  };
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
  global.ShopLocations = L;
  global.ShopTerms = { openModal: function () {} };
  try {
    Object.defineProperty(global, 'crypto', { value: { randomUUID: function () { return 'idem-test'; } }, configurable: true, writable: true });
  } catch (e) { /* keep runtime crypto */ }

  var modulePath = require.resolve('../site/shop/shop-checkout.js');
  delete require.cache[modulePath];
  require(modulePath);
  var boot = (doc._listeners.DOMContentLoaded || [])[0];
  ok('shipping flow: checkout boots on DOMContentLoaded', typeof boot === 'function');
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
  /* 1) Tehran defaults: post selected with fee, Alopeyk enabled */
  var h = await bootCheckout();
  fillStep1(h, { province: 'تهران', city: 'تهران' });
  var html = h.box.innerHTML;
  ok('selector: post radio is the default checked option with its fee',
    html.indexOf('<fieldset class="shop-ship">') >= 0 &&
    /id="co-ship-post" value="post" checked/.test(html) &&
    html.indexOf('هزینه ارسال: ' + priceText(190000)) >= 0);
  ok('selector: Tehran Alopeyk enabled with pay-on-delivery tag and fee-on-delivery hint',
    /id="co-ship-alopeyk" value="alopeyk">/.test(html) &&
    html.indexOf('shop-ship__option is-disabled') < 0 &&
    html.indexOf('id="co-ship-alopeyk" value="alopeyk" disabled') < 0 &&
    html.indexOf('پرداخت در محل') >= 0 &&
    html.indexOf('هزینه ارسال هنگام تحویل به پیک پرداخت می‌شود.') >= 0 &&
    html.indexOf('فقط برای تهران') < 0);
  ok('summary: default post fee row and total',
    html.indexOf('هزینه ارسال (پست)') >= 0 && html.indexOf(priceText(190000)) >= 0 && html.indexOf(priceText(290000)) >= 0);

  var alo = radio(h, 'alopeyk');
  alo.checked = true;
  alo.fire('change');
  ok('selecting Alopeyk updates both summaries to zero shipping + goods-only total',
    h.summaryNodes.length === 2 && h.summaryNodes.every(function (n) {
      return n.innerHTML.indexOf('هزینه ارسال (الوپیک، پرداخت در محل)') >= 0 &&
        n.innerHTML.indexOf(priceText(0)) >= 0 && n.innerHTML.indexOf(priceText(100000)) >= 0 &&
        n.innerHTML.indexOf(priceText(290000)) < 0;
    }));

  h.registry['co-terms'].checked = true;
  h.registry['co-place'].click();
  await settle();
  eq('placing with Alopeyk sends p_shipping_method=alopeyk', h.placeCalls.length, 1);
  eq('payload shipping method Alopeyk', h.placeCalls[0].p_shipping_method, 'alopeyk');
  ok('Alopeyk order clears cart and navigates to success',
    h._cleared && global.location.href === '/order/success?code=DM-TEST');

  /* 2) non-Tehran location disables Alopeyk and keeps post */
  h = await bootCheckout();
  fillStep1(h, { province: 'البرز', city: 'کرج' });
  html = h.box.innerHTML;
  ok('selector: outside Tehran Alopeyk disabled + «فقط برای تهران» tag',
    /class="shop-ship__option is-disabled"/.test(html) &&
    /id="co-ship-alopeyk" value="alopeyk" disabled aria-disabled="true"/.test(html) &&
    html.indexOf('فقط برای تهران') >= 0 && html.indexOf('پرداخت در محل') < 0 &&
    html.indexOf('ارسال با الوپیک برای این استان و شهر فعال نیست.') >= 0);
  ok('summary: non-Tehran keeps post fee and total', html.indexOf('هزینه ارسال (پست)') >= 0 && html.indexOf(priceText(290000)) >= 0);
  alo = radio(h, 'alopeyk');
  alo.fire('change');
  ok('disabled Alopeyk change is ignored', summaryText(h).indexOf('هزینه ارسال (پست)') >= 0 &&
    summaryText(h).indexOf('الوپیک') < 0);
  h.registry['co-terms'].checked = true;
  h.registry['co-place'].click();
  await settle();
  eq('placement outside Tehran falls back to p_shipping_method=post', h.placeCalls[0].p_shipping_method, 'post');

  /* 3) custom allowed city + Arabic yeh/kaf/ZWNJ normalisation; unlisted city disabled */
  h = await bootCheckout({ settings: { post_fee: 190000, alopeyk_cities: ['رباط کریم'] } });
  fillStep1(h, { province: 'تهران', city: 'رباط‌كريم' });
  ok('selector: custom allowed city enabled (normalised city name)',
    h.box.innerHTML.indexOf('id="co-ship-alopeyk" value="alopeyk"') >= 0 &&
    h.box.innerHTML.indexOf('id="co-ship-alopeyk" value="alopeyk" disabled') < 0 &&
    h.box.innerHTML.indexOf('پرداخت در محل') >= 0);
  h = await bootCheckout({ settings: { post_fee: 190000, alopeyk_cities: ['تهران'] } });
  fillStep1(h, { province: 'تهران', city: 'شهریار' });
  ok('selector: unlisted Tehran-province city disabled',
    /id="co-ship-alopeyk" value="alopeyk" disabled aria-disabled="true"/.test(h.box.innerHTML) &&
    h.box.innerHTML.indexOf('فقط برای تهران') >= 0);

  /* 4) back to step 1 resets shipping to post */
  h = await bootCheckout();
  fillStep1(h, { province: 'تهران', city: 'تهران' });
  alo = radio(h, 'alopeyk');
  alo.checked = true;
  alo.fire('change');
  h.registry['co-back'].click();
  h.registry['co-province'].value = 'تهران';
  h.registry['co-city'].value = 'تهران';
  h.registry['co-address'].value = 'خیابان نمونه، پلاک ۱';
  h.registry['co-next'].click();
  ok('back to step 1 resets the method to post',
    /id="co-ship-post" value="post" checked/.test(h.box.innerHTML) &&
    /id="co-ship-alopeyk" value="alopeyk">/.test(h.box.innerHTML) &&
    h.box.innerHTML.indexOf('هزینه ارسال (پست)') >= 0 && h.box.innerHTML.indexOf(priceText(290000)) >= 0);
  alo = radio(h, 'alopeyk');
  alo.checked = true;
  alo.fire('change');
  h.registry['co-back'].click();
  h.registry['co-province'].value = 'البرز';
  h.registry['co-city'].value = 'کرج';
  h.registry['co-address'].value = 'خیابان نمونه، پلاک ۱';
  h.registry['co-next'].click();
  ok('changing to an unavailable location resets Alopeyk to post',
    /id="co-ship-post" value="post" checked/.test(h.box.innerHTML) &&
    /id="co-ship-alopeyk" value="alopeyk" disabled aria-disabled="true"/.test(h.box.innerHTML) &&
    h.box.innerHTML.indexOf(priceText(290000)) >= 0);

  /* 5) pre-migration settings: no Alopeyk option, payload omits p_shipping_method */
  h = await bootCheckout({ settings: { post_fee: 190000 } });
  fillStep1(h, { province: 'تهران', city: 'تهران' });
  html = h.box.innerHTML;
  ok('degraded: absent alopeyk_cities hides Alopeyk and shows only post',
    html.indexOf('<fieldset class="shop-ship">') >= 0 &&
    /id="co-ship-post" value="post" checked/.test(html) &&
    html.indexOf('co-ship-alopeyk') < 0 && html.indexOf('الوپیک') < 0 &&
    html.indexOf(priceText(190000)) >= 0 && html.indexOf(priceText(290000)) >= 0);
  h.registry['co-terms'].checked = true;
  h.registry['co-place'].click();
  await settle();
  eq('degraded: payload has no p_shipping_method key', hasOwn(h.placeCalls[0], 'p_shipping_method'), false);
  ok('degraded: post order still succeeds', h._cleared && global.location.href === '/order/success?code=DM-TEST');

  /* 6) old RPC without p_shipping_method: post retries once without the argument */
  h = await bootCheckout({
    placeOrder: function (payload, n) {
      if (n === 1) return Promise.reject(new Error('catalog request failed (404)'));
      return Promise.resolve({ ok: true, public_code: 'DM-LEGACY' });
    }
  });
  fillStep1(h, { province: 'تهران', city: 'تهران' });
  h.registry['co-terms'].checked = true;
  h.registry['co-place'].click();
  await settle();
  eq('old RPC fallback: post retries once', h.placeCalls.length, 2);
  eq('old RPC fallback: first call carries p_shipping_method=post', h.placeCalls[0].p_shipping_method, 'post');
  eq('old RPC fallback: retry omits p_shipping_method', hasOwn(h.placeCalls[1], 'p_shipping_method'), false);
  eq('old RPC fallback: retry keeps idempotency key + items', h.placeCalls[1].p_idempotency_key, h.placeCalls[0].p_idempotency_key);
  ok('old RPC fallback: order succeeds', global.location.href === '/order/success?code=DM-LEGACY');

  /* 7) Alopeyk old-RPC rejection: does not silently place as post; resets + explains */
  h = await bootCheckout({
    placeOrder: function () { return Promise.reject(new Error('catalog request failed (404)')); }
  });
  fillStep1(h, { province: 'تهران', city: 'تهران' });
  alo = radio(h, 'alopeyk');
  alo.checked = true;
  alo.fire('change');
  h.registry['co-terms'].checked = true;
  h.registry['co-place'].click();
  await settle();
  eq('Alopeyk RPC failure: only the Alopeyk call was attempted', h.placeCalls.length, 1);
  eq('Alopeyk RPC failure: no silent post order', h.placeCalls[0].p_shipping_method, 'alopeyk');
  ok('Alopeyk RPC failure: resets to post and shows an explanation',
    /id="co-ship-post" value="post" checked/.test(h.box.innerHTML) &&
    h.box.innerHTML.indexOf('ارسال با الوپیک در حال حاضر در دسترس نیست؛ لطفاً دوباره با روش پست ثبت کنید.') >= 0 &&
    h.box.innerHTML.indexOf('هزینه ارسال (پست)') >= 0 && h.box.innerHTML.indexOf(priceText(290000)) >= 0);

  /* 8) server rejects shipping_method (location/settings drifted): resets to post + message */
  h = await bootCheckout({
    placeOrder: function () {
      return Promise.resolve({ ok: false, reason: 'shipping_method', message: 'ارسال با الوپیک فقط برای تهران امکان‌پذیر است' });
    }
  });
  fillStep1(h, { province: 'تهران', city: 'تهران' });
  alo = radio(h, 'alopeyk');
  alo.checked = true;
  alo.fire('change');
  h.registry['co-terms'].checked = true;
  h.registry['co-place'].click();
  await settle();
  ok('server shipping rejection: message shown, method reset to post, no cart clear',
    h.box.innerHTML.indexOf('ارسال با الوپیک فقط برای تهران امکان‌پذیر است') >= 0 &&
    /id="co-ship-post" value="post" checked/.test(h.box.innerHTML) &&
    !h._cleared && global.location.href === 'http://test/checkout');

  /* 9) Alopeyk summary with discount + survives the discount re-render */
  h = await bootCheckout({
    checkDiscount: function () { return Promise.resolve({ ok: true, code: 'OFF', amount: 30000 }); }
  });
  fillStep1(h, { province: 'تهران', city: 'تهران' });
  alo = radio(h, 'alopeyk');
  alo.checked = true;
  alo.fire('change');
  h.registry['co-discount'].value = 'OFF';
  h.registry['co-discount-apply'].click();
  await settle();
  var sum9 = extractSummary(h.box.innerHTML);
  ok('discount + Alopeyk: shipping is zero, discount applied to goods, total correct',
    /id="co-ship-alopeyk" value="alopeyk" checked/.test(h.box.innerHTML) &&
    sum9.indexOf('هزینه ارسال (الوپیک، پرداخت در محل)') >= 0 &&
    sum9.indexOf('تخفیف (OFF)') >= 0 &&
    sum9.indexOf(priceText(0)) >= 0 &&
    sum9.indexOf(priceText(70000)) >= 0 &&
    sum9.indexOf(priceText(190000)) < 0);
  h.registry['co-terms'].checked = true;
  h.registry['co-place'].click();
  await settle();
  eq('discount + Alopeyk payload carries both discount code and shipping method',
    { shipping: h.placeCalls[0].p_shipping_method, discount: h.placeCalls[0].p_discount_code },
    { shipping: 'alopeyk', discount: 'OFF' });

  console.log('\n' + passed + ' checks passed');
})().catch(function (e) {
  console.error(e);
  process.exit(1);
});
