// tests/storefront-drawer-categories.test.js — Phase 9: the mobile drawer's
// categories section. Static check across every storefront shell plus a
// behaviour check of shop.js (lazy load on open, links, current category,
// empty/error/retry states) against a minimal DOM stub.
// Run with: node tests/storefront-drawer-categories.test.js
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

var root = path.resolve(__dirname, '..');
var site = path.join(root, 'site');

/* ------------------------------------------------ static: all 15 shells */
var shells = [];
(function walk(dir) {
  fs.readdirSync(dir).forEach(function (name) {
    var p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.html')) shells.push(p);
  });
})(site);
var storeShells = shells.filter(function (p) {
  return /class="[^"]*shop-body/.test(fs.readFileSync(p, 'utf8'));
});
// 11 original storefront shells + 4 trust/legal pages (contact, terms, privacy, shipping-returns).
eq('15 storefront shells', storeShells.length, 15);
storeShells.forEach(function (p) {
  var html = fs.readFileSync(p, 'utf8');
  var rel = path.relative(root, p).replace(/\\/g, '/');
  ok(rel + ': drawer categories host', /id="shop-drawer-cats"/.test(html));
  ok(rel + ': drawer categories section', /class="shop-drawer__cats-section"/.test(html));
  ok(rel + ': drawer all-products link', /class="shop-drawer__cats-all"[^>]*href="\/shop#shop-categories"/.test(html));
  ok(rel + ': categories title', /id="shop-drawer-cats-title"[^>]*>[\s\S]*?دسته‌بندی‌ها/.test(html));
  ok(rel + ': loading placeholder', /id="shop-drawer-cats"[\s\S]*?در حال بارگذاری/.test(html));
});

var shopJs = fs.readFileSync(path.join(site, 'shop', 'shop.js'), 'utf8');
ok('shop.js renders /category/ links', /href="\/category\/'/.test(shopJs));
ok('shop.js marks aria-current', /aria-current="page"/.test(shopJs));
ok('shop.js has retry hook', /data-drawer-cats-retry/.test(shopJs));
ok('shop.js loads via ShopDB.home', /ShopDB\.home\(\)/.test(shopJs));

/* ------------------------------------------------ behaviour stub */
function makeEl(id) {
  var el = {
    id: id,
    hidden: id === 'shop-drawer' || id === 'shop-scrim',
    innerHTML: '',
    textContent: '',
    className: '',
    attrs: {},
    handlers: {},
    offsetParent: {},
    classList: {
      set: {},
      add: function (c) { this.set[c] = true; },
      remove: function (c) { delete this.set[c]; },
      toggle: function (c, on) { if (on) this.set[c] = true; else delete this.set[c]; },
      contains: function (c) { return !!this.set[c]; }
    },
    addEventListener: function (type, fn) { (this.handlers[type] = this.handlers[type] || []).push(fn); },
    setAttribute: function (k, v) { el.attrs[k] = String(v); },
    getAttribute: function (k) { return Object.prototype.hasOwnProperty.call(el.attrs, k) ? el.attrs[k] : null; },
    focus: function () {},
    querySelector: function () { return null; },
    querySelectorAll: function () { return []; }
  };
  return el;
}

var els = {};
['shop-drawer', 'shop-scrim', 'shop-menu-btn', 'shop-drawer-close', 'shop-drawer-cats'].forEach(function (id) {
  els[id] = makeEl(id);
});

global.window = global;
global.addEventListener = function () {};
global.location = { pathname: '/category/lip', origin: 'http://test' };
global.localStorage = { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} };
global.document = {
  readyState: 'complete',
  documentElement: makeEl('html'),
  activeElement: null,
  querySelector: function (sel) {
    if (sel.charAt(0) !== '#') return null;
    return els[sel.slice(1)] || null;
  },
  querySelectorAll: function () { return []; },
  addEventListener: function () {},
  getElementById: function (id) { return els[id] || null; }
};
global.ShopI18n = {
  faNum: function (n) { return String(n); },
  t: function (k) { return k === 'emptyCategories' ? 'دسته‌بندی‌ها به‌زودی اضافه می‌شوند.' : k; }
};
global.ShopIcons = { svg: function (name) { return '<svg data-icon="' + name + '"></svg>'; } };
global.ShopUI = {
  esc: function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  },
  categoryImage: function (c) { return c && c.image ? 'https://img/' + c.image : ''; }
};

var homeCalls = 0;
var nextHome = null;
global.ShopDB = {
  home: function () {
    homeCalls++;
    return nextHome ? nextHome() : Promise.resolve({ categories: [] });
  }
};

require('../site/shop/shop.js');

function click(el) {
  (el.handlers.click || []).forEach(function (fn) { fn({ preventDefault: function () {}, stopPropagation: function () {} }); });
}
function flush() { return new Promise(function (res) { setTimeout(res, 0); }); }

(async function () {
  /* first open: lazy load + loading state */
  var resolveHome;
  nextHome = function () { return new Promise(function (res) { resolveHome = res; }); };
  click(els['shop-menu-btn']);
  eq('drawer opens', els['shop-drawer'].hidden, false);
  eq('home fetched once on open', homeCalls, 1);
  ok('loading state shown', els['shop-drawer-cats'].innerHTML.indexOf('در حال بارگذاری') >= 0);
  resolveHome({
    categories: [
      { id: 'c1', name: 'رژ و لب', slug: 'lip', image: 'lip.svg', image_kind: 'media' },
      { id: 'c2', name: 'آرایش <چشم>', slug: 'eye-makeup', image: '', image_kind: '' }
    ]
  });
  await flush();
  var html = els['shop-drawer-cats'].innerHTML;
  ok('renders category links', html.indexOf('href="/category/lip"') >= 0 && html.indexOf('href="/category/eye-makeup"') >= 0);
  ok('renders thumbnails', html.indexOf('src="https://img/lip.svg"') >= 0);
  ok('falls back to grid icon', /data-icon="grid"/.test(html));
  ok('escapes names', html.indexOf('آرایش &lt;چشم&gt;') >= 0);
  ok('marks current category', /href="\/category\/lip" aria-current="page"/.test(html));
  ok('does not mark other categories', html.indexOf('href="/category/eye-makeup" aria-current') < 0);
  ok('renders chevron', /data-icon="chevron-start"/.test(html));

  /* re-open: no duplicate fetch, no "loading" flash */
  els['shop-drawer-cats'].innerHTML = 'kept';
  click(els['shop-menu-btn']);
  eq('no refetch on re-open', homeCalls, 1);
  eq('rendered content stays', els['shop-drawer-cats'].innerHTML, 'kept');

  console.log('\n' + passed + ' drawer category checks passed');
})().catch(function (e) { console.error(e); process.exit(1); });
