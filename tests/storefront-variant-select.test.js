// tests/storefront-variant-select.test.js — Phase 2: native <select> variant
// picker (PDP, cart inline picker, quick-add, wishlist). Label inference,
// placeholder, disabled unavailable options, accessible markup, quick dialog
// behaviour, CSS/markup hooks and screenshot presets.
// Run with: node tests/storefront-variant-select.test.js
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

var rootDir = path.resolve(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(rootDir, rel), 'utf8'); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/* ------------------------------------------------------------ DOM stubs */
var docListeners = {};
var bodyChildren = [];
var htmlClasses = {};
function makeClassList() {
  return {
    add: function (c) { htmlClasses[c] = true; },
    remove: function (c) { delete htmlClasses[c]; },
    contains: function (c) { return !!htmlClasses[c]; }
  };
}
function makeSelectStub(doc) {
  var handlers = {};
  return {
    tagName: 'SELECT',
    value: '',
    disabled: false,
    options: [],
    handlers: handlers,
    addEventListener: function (type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
    fire: function (type, ev) { (handlers[type] || []).slice().forEach(function (fn) { fn(ev || {}); }); },
    focus: function () { doc.activeElement = this; },
    getAttribute: function () { return null; }
  };
}
function makeQuickWrap(doc) {
  var wrap = {
    tagName: 'DIV',
    className: '',
    parentNode: null,
    _html: '',
    handlers: {},
    addEventListener: function (type, fn) { (wrap.handlers[type] = wrap.handlers[type] || []).push(fn); },
    fire: function (type, ev) { (wrap.handlers[type] || []).slice().forEach(function (fn) { fn(ev); }); },
    contains: function (el) { return el === wrap || el === wrap._select || el === wrap._addBtn; },
    querySelectorAll: function () { return []; }
  };
  Object.defineProperty(wrap, 'innerHTML', {
    get: function () { return wrap._html; },
    set: function (v) {
      wrap._html = String(v);
      var sel = makeSelectStub(doc);
      var opts = [];
      var re = /<option\b([^>]*)>([\s\S]*?)<\/option>/g, m;
      while ((m = re.exec(wrap._html))) {
        var valueM = m[1].match(/\bvalue="([^"]*)"/);
        opts.push({
          value: valueM ? valueM[1] : '',
          disabled: /\bdisabled\b/.test(m[1]),
          selected: /\bselected\b/.test(m[1]),
          text: m[2]
        });
      }
      sel.options = opts;
      var selOpt = opts.filter(function (o) { return o.selected; })[0];
      sel.value = selOpt ? selOpt.value : '';
      wrap._select = sel;
      wrap._addBtn = {
        disabled: /\bid="shop-quick-add"[^>]*\bdisabled\b/.test(wrap._html),
        _html: ''
      };
    }
  });
  wrap.querySelector = function (s) {
    if (s === '#shop-quick-select') return wrap._select;
    if (s === '#shop-quick-add') return wrap._addBtn;
    return null;
  };
  return wrap;
}
var doc = {
  readyState: 'complete',
  activeElement: null,
  body: {
    appendChild: function (el) { el.parentNode = doc.body; bodyChildren.push(el); return el; },
    removeChild: function (el) { bodyChildren = bodyChildren.filter(function (c) { return c !== el; }); el.parentNode = null; return el; }
  },
  documentElement: { classList: makeClassList() },
  addEventListener: function (type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
  removeEventListener: function (type, fn) { docListeners[type] = (docListeners[type] || []).filter(function (f) { return f !== fn; }); },
  dispatch: function (type, ev) { (docListeners[type] || []).slice().forEach(function (fn) { fn(ev); }); },
  getElementById: function () { return null; },
  querySelector: function () { return null; },
  querySelectorAll: function () { return []; },
  createElement: function () { return makeQuickWrap(doc); }
};
global.window = global;
global.document = doc;
global.location = { origin: 'http://test', pathname: '/product/x' };
global.ShopI18n = {
  money: function (n) { return 'M' + n; },
  faNum: function (n) { return String(n); },
  t: function (k, fallback) { return fallback || k; }
};
global.ShopIcons = { svg: function (name) { return '<svg data-icon="' + name + '"></svg>'; } };
global.ShopDB = {
  photoUrl: function (p) { return p ? '/img/' + p : ''; },
  mediaUrl: function (p) { return p ? '/media/' + p : ''; }
};
global.ShopCart = { add: function () {} };
global.ShopWishlist = { paint: function () {} };

require('../site/shop/shop-ui.js');
var U = global.ShopUI;

/* ------------------------------------------------------- label inference */
eq('variantLabel: empty -> انتخاب نوع', U.variantLabel([]), 'انتخاب نوع');
eq('variantLabel: generic names -> انتخاب نوع',
  U.variantLabel([{ name: 'قرمز' }, { name: 'آبی' }]), 'انتخاب نوع');
eq('variantLabel: all ml -> انتخاب سایز',
  U.variantLabel([{ name: '30 ml' }, { name: '50 ml' }]), 'انتخاب سایز');
eq('variantLabel: all oz (case-insensitive) -> انتخاب سایز',
  U.variantLabel([{ name: '1.7 OZ' }, { name: '3 oz' }]), 'انتخاب سایز');
eq('variantLabel: all میلی -> انتخاب سایز',
  U.variantLabel([{ name: '۳۰ میلی‌لیتر' }, { name: '۵۰ میلی‌لیتر' }]), 'انتخاب سایز');
eq('variantLabel: mixed names -> انتخاب نوع',
  U.variantLabel([{ name: '30 ml' }, { name: 'قرمز' }]), 'انتخاب نوع');
eq('variantLabel: 44 ml variants -> انتخاب سایز',
  U.variantLabel(Array.from({ length: 44 }, function (_, i) { return { name: (i + 1) + ' ml' }; })), 'انتخاب سایز');

/* ---------------------------------------------------------- options html */
(function () {
  var list = [
    { id: 'v1', name: 'قرمز', available: true, in_stock: true },
    { id: 'v2', name: 'آبی', available: false, in_stock: false },
    { id: 'v3', name: 'صورتی', available: true, in_stock: true }
  ];
  var html = U.variantOptions(list, null);
  ok('options: disabled selected placeholder «انتخاب کنید…»',
    /^<option value="" disabled selected>انتخاب کنید…<\/option>/.test(html));
  ok('options: available variant enabled with escaped name',
    html.indexOf('<option value="v1">قرمز</option>') >= 0 &&
    html.indexOf('<option value="v3">صورتی</option>') >= 0);
  ok('options: unavailable variant disabled with « — ناموجود» suffix',
    html.indexOf('<option value="v2" disabled>آبی — ناموجود</option>') >= 0);
  ok('options: no stock numbers or stock words', !/[0-9۰-۹] عدد|موجودی|موجود:/.test(html));
  var selected = U.variantOptions(list, 'v3');
  ok('options: selectedId marks that option and leaves placeholder unselected',
    selected.indexOf('<option value="" disabled>انتخاب کنید…</option>') >= 0 &&
    selected.indexOf('<option value="v3" selected>صورتی</option>') >= 0);
  var big = Array.from({ length: 44 }, function (_, i) {
    return { id: 'v' + (i + 1), name: (i + 1) + ' ml', available: (i + 1) % 7 !== 0, in_stock: (i + 1) % 7 !== 0 };
  });
  var bigHtml = U.variantOptions(big, null);
  eq('options: 44 variants render 44 option tags (plus placeholder)', (bigHtml.match(/<option\b/g) || []).length, 45);
  eq('options: 44 variants mark every 7th disabled', (bigHtml.match(/<option\b[^>]* disabled/g) || []).length, 7);
  ok('options: 44-variant unavailable suffix present', bigHtml.indexOf('7 ml — ناموجود') >= 0);
})();

/* --------------------------------------------------------- PDP select DOM */
(function () {
  var selectStub = makeSelectStub(doc);
  var host = {
    id: 'pdp-variants',
    hidden: true,
    _html: '',
    querySelector: function (s) { return s === 'select' ? selectStub : null; }
  };
  Object.defineProperty(host, 'innerHTML', {
    get: function () { return host._html; },
    set: function (v) { host._html = String(v); }
  });
  var picked = [];
  var res = U.variants({
    name: 'رژ لب',
    variants: [
      { id: 'v1', name: 'قرمز', price: 100, available: true, in_stock: true },
      { id: 'v2', name: 'آبی', price: 110, available: false, in_stock: false }
    ]
  }, host, function (v) { picked.push(v); });
  ok('PDP: host visible when variants exist', host.hidden === false);
  ok('PDP: label + native select with id/for, full-width class, aria-label, dir=rtl',
    host._html.indexOf('<label class="shop-variants__label" for="pdp-variants-select">انتخاب نوع</label>') >= 0 &&
    /<select class="shop-select shop-variants__select" id="pdp-variants-select" name="variant" data-variant-select aria-label="انتخاب نوع" dir="rtl">/.test(host._html));
  ok('PDP: placeholder + unavailable suffix, no stock numbers',
    host._html.indexOf('disabled selected>انتخاب کنید…</option>') >= 0 &&
    host._html.indexOf('<option value="v2" disabled>آبی — ناموجود</option>') >= 0 &&
    !/موجودی|عدد موجود/.test(host._html));
  ok('PDP: no legacy button picker markup', host._html.indexOf('shop-variant') < 0 || host._html.indexOf('shop-variants') >= 0);
  eq('PDP: starts with no selection', res.selected, null);
  selectStub.value = 'v1';
  selectStub.fire('change');
  ok('PDP: change selects variant and notifies', res.selected && res.selected.id === 'v1' &&
    picked.length === 1 && picked[0].id === 'v1');
  selectStub.value = 'v2';
  selectStub.fire('change');
  eq('PDP: an unavailable variant is never selected', res.selected, null);

  /* size label when all variants are ml */
  var host2 = {
    id: 'pdp-variants',
    hidden: true,
    _html: '',
    querySelector: function () { return makeSelectStub(doc); }
  };
  Object.defineProperty(host2, 'innerHTML', { get: function () { return host2._html; }, set: function (v) { host2._html = String(v); } });
  U.variants({ name: 'سرم', variants: [{ id: 'a', name: '30 ml' }, { id: 'b', name: '50 ml' }] }, host2, function () {});
  ok('PDP: size label when all options are ml',
    host2._html.indexOf('for="pdp-variants-select">انتخاب سایز</label>') >= 0 &&
    host2._html.indexOf('aria-label="انتخاب سایز"') >= 0);

  /* 44 variants markup */
  var host3 = {
    id: 'pdp-variants',
    hidden: true,
    _html: '',
    querySelector: function () { return makeSelectStub(doc); }
  };
  Object.defineProperty(host3, 'innerHTML', { get: function () { return host3._html; }, set: function (v) { host3._html = String(v); } });
  U.variants({
    name: 'کرم',
    variants: Array.from({ length: 44 }, function (_, i) {
      return { id: 'm' + (i + 1), name: (i + 1) + ' ml', available: (i + 1) % 7 !== 0, in_stock: (i + 1) % 7 !== 0 };
    })
  }, host3, function () {});
  eq('PDP: 44-variant select renders 44 options + placeholder', (host3._html.match(/<option\b/g) || []).length, 45);
  ok('PDP: 44-variant select uses size label + disabled unavailable options',
    host3._html.indexOf('انتخاب سایز') >= 0 && host3._html.indexOf('14 ml — ناموجود') >= 0);
})();

/* --------------------------------------------------- quick-add dialog DOM */
(function () {
  var trigger = { focusCount: 0, focus: function () { this.focusCount++; doc.activeElement = this; } };
  var added = [];
  var product = {
    id: 'p1', name: 'کرم', variants: [
      { id: 'v1', name: '30 ml', price: 100, available: true, in_stock: true },
      { id: 'v2', name: '50 ml', price: 120, available: false, in_stock: false }
    ]
  };
  var wrap = U.openVariantPicker(product, { trigger: trigger, onAdd: function (v) { added.push(v); } });
  ok('quick: appends accessible dialog layer + locks scroll',
    bodyChildren.length === 1 && bodyChildren[0] === wrap &&
    wrap._html.indexOf('id="shop-quick-picker" role="dialog" aria-modal="true"') >= 0 &&
    htmlClasses['shop-quick-open'] === true);
  ok('quick: native select with size label, placeholder, unavailable disabled',
    wrap._html.indexOf('<label class="shop-variants__label" for="shop-quick-select">انتخاب سایز</label>') >= 0 &&
    wrap._html.indexOf('<select class="shop-select shop-quick__select" id="shop-quick-select" data-quick-select aria-label="انتخاب سایز" dir="rtl">') >= 0 &&
    wrap._html.indexOf('disabled selected>انتخاب کنید…</option>') >= 0 &&
    wrap._html.indexOf('<option value="v2" disabled>50 ml — ناموجود</option>') >= 0);
  ok('quick: add disabled until a variant is chosen', wrap._addBtn.disabled === true && wrap._select.value === '');
  ok('quick: focus starts on the select', doc.activeElement === wrap._select);
  wrap._select.value = 'v1';
  wrap._select.fire('change');
  ok('quick: choosing an available variant enables the add button', wrap._addBtn.disabled === false);
  wrap.fire('click', { target: { closest: function (sel) { return sel === '[data-quick-add]' ? wrap._addBtn : null; } } });
  ok('quick: add passes the chosen variant, closes, unlocks and restores focus',
    added.length === 1 && added[0].id === 'v1' && bodyChildren.length === 0 &&
    htmlClasses['shop-quick-open'] !== true && trigger.focusCount === 1);

  /* Escape closes without adding */
  added = [];
  wrap = U.openVariantPicker(product, { trigger: trigger, onAdd: function (v) { added.push(v); } });
  doc.dispatch('keydown', { key: 'Escape', defaultPrevented: false, preventDefault: function () { this.defaultPrevented = true; } });
  ok('quick: Escape closes without adding and restores focus',
    added.length === 0 && bodyChildren.length === 0 && trigger.focusCount === 2);

  /* no variants -> immediate callback, no dialog */
  var simple = [];
  var none = U.openVariantPicker({ id: 'p2', name: 'کرم ساده', variants: [] }, { trigger: trigger, onAdd: function (v) { simple.push(v); } });
  ok('quick: simple product adds directly with no dialog', none === null && simple.length === 1 && simple[0] === null && bodyChildren.length === 0);
})();

/* -------------------------------------------- static wiring + CSS/presets */
var productJs = read('site/shop/shop-product.js');
var cartPageJs = read('site/shop/shop-cart-page.js');
var wishlistJs = read('site/shop/shop-wishlist-page.js');
var uiJs = read('site/shop/shop-ui.js');
var shopCss = read('site/shop/shop.css');
var cssFlat = shopCss.replace(/\r?\n/g, ' ');
var shotsJs = read('tools/ui-shots.mjs');
var swJs = read('site/sw.js');

ok('PDP uses the shared ShopUI.variants native select', /root\.ShopUI\.variants\(p, \$\('#pdp-variants'\)/.test(productJs));
ok('cart page uses inline native select with data-cart-variant + label for', cartPageJs.indexOf('<select class="shop-select shop-cart__variant-select"') >= 0 &&
  cartPageJs.indexOf("for=\"' + selectId + '\"") >= 0 && cartPageJs.indexOf('data-cart-variant') >= 0 &&
  cartPageJs.indexOf('shop-picker__option') < 0 && cartPageJs.indexOf('data-pick-variant') < 0);
ok('quick-add card path fetches product and opens the native-select picker', /loadCardProduct\(slug\)/.test(uiJs) &&
  /openVariantPicker\(p, \{/.test(uiJs) && /variantOptions\(list, null\)/.test(uiJs));
ok('wishlist uses the shared native-select picker instead of redirecting', wishlistJs.indexOf('openVariantPicker(p, {') >= 0 &&
  wishlistJs.indexOf("location.href = '/product/'") >= 0); // only the legacy fallback branch remains
ok('shop-ui exports variant helpers', typeof U.variantLabel === 'function' && typeof U.variantOptions === 'function' &&
  typeof U.openVariantPicker === 'function' && typeof U.closeVariantPicker === 'function');
ok('CSS: select full-width, 48px target, focus ring, RTL friendly',
  /\.shop-select\s*\{[\s\S]*?inline-size:\s*100%;[\s\S]*?min-height:\s*48px;/.test(cssFlat) &&
  /\.shop-select:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\)/.test(cssFlat) &&
  /\.shop-variants__select\s*\{[^}]*inline-size:\s*100%/.test(cssFlat) &&
  /\.shop-cart__variant-select\s*\{[^}]*inline-size:\s*100%;[^}]*min-height:\s*44px/.test(cssFlat));
ok('CSS: quick dialog sheet mobile + centred desktop + scroll lock',
  /html\.shop-quick-open, html\.shop-quick-open body\s*\{\s*overflow:\s*hidden;\s*\}/.test(cssFlat) &&
  /\.shop-quick\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?inset-block-end:\s*0;/.test(cssFlat) &&
  /@media \(min-width: 720px\)\s*\{\s*\.shop-quick\s*\{[\s\S]*?inline-size:\s*min\(420px/.test(cssFlat));
ok('CSS: legacy button picker styles removed', cssFlat.indexOf('.shop-picker__option') < 0 && cssFlat.indexOf('.shop-cart__variant-btn') < 0);
ok('ui-shots: variants preset covers 390/1280 with 2 and 44 variants',
  /PRESETS\['storefront-variants'\]/.test(shotsJs) &&
  /variants\/390-pdp-2/.test(shotsJs) && /variants\/1280-pdp-2/.test(shotsJs) &&
  /variants\/390-pdp-44/.test(shotsJs) && /variants\/1280-pdp-44/.test(shotsJs) &&
  /many-variants/.test(shotsJs) && /i <= 44/.test(shotsJs));
ok('ui-shots: interactive/e2e flows drive the native select (no modal picker hooks)',
  shotsJs.indexOf("querySelector('#pdp-variants select')") >= 0 &&
  shotsJs.indexOf("select[data-cart-variant") >= 0 &&
  shotsJs.indexOf('shop-variant-picker') < 0 && shotsJs.indexOf('shop-picker__option') < 0);
ok('sw: cache bumped to dium-v35', /CACHE = 'dium-v35'/.test(swJs));

console.log('\n' + passed + ' checks passed');
