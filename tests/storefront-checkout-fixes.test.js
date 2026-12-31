// tests/storefront-checkout-fixes.test.js — Phase 1 checkout/cart fixes:
// cart variant picker (missing variant warning + changeVariant merge/clamp),
// no premature shipping fee on /cart or the mini cart, checkout mobile
// overflow guards, and the accessible terms modal backed by /terms.
// Run with: node tests/storefront-checkout-fixes.test.js
'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var passed = 0;
function eq(label, actual, expected) {
  assert.deepStrictEqual(actual, expected, label + ' — got ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(expected));
  passed++;
  console.log('  PASS  ' + label);
}
function ok(label, value) { eq(label, !!value, true); }
function flush() { return new Promise(function (resolve) { setImmediate(resolve); }); }
function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

var rootDir = path.resolve(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(rootDir, rel), 'utf8'); }

var shopCss = read('site/shop/shop.css');
var cartPageJs = read('site/shop/shop-cart-page.js');
var checkoutJs = read('site/shop/shop-checkout.js');
var termsJs = read('site/shop/shop-terms.js');
var cartJs = read('site/shop/shop-cart.js');
var miniCartJs = read('site/shop/shop-mini-cart.js');
var checkoutHtml = read('site/checkout.html');
var swJs = read('site/sw.js');
var cssFlat = shopCss.replace(/\r?\n/g, ' ');

/* --------------------------------------------------------- static checks */
ok('sw: cache bumped to dium-v39', /CACHE = 'dium-v41'/.test(swJs));
ok('checkout.html: terms helper loads before checkout', /<script src="\/shop\/shop-terms\.js"><\/script>\s*<script src="\/shop\/shop-checkout\.js">/.test(checkoutHtml));

ok('checkout js: dedicated checkout line markup, not cart lines', /class="shop-checkout-lines"/.test(checkoutJs) &&
  /class="shop-checkout-line/.test(checkoutJs) && checkoutJs.indexOf('class="shop-cart__lines"') < 0 &&
  /'<div class="shop-cart__line'/.test(checkoutJs) === false);
ok('checkout js: inline summary wrapped, shipping selector, p_shipping_method gating', /<div class="shop-checkout__summary">' \+ summaryHtml\(\) \+ '<\/div>/.test(checkoutJs) &&
  /<fieldset class="shop-ship">/.test(checkoutJs) &&
  /name="co-shipping"/.test(checkoutJs) &&
  /payload\.p_shipping_method = method/.test(checkoutJs) &&
  checkoutJs.indexOf('روش ارسال: <b>پست</b>') < 0);
ok('checkout js: terms opener is a button, returns link stays an anchor', /<button type="button" class="shop-pay-links__btn" id="co-terms-open" data-terms-open>/.test(checkoutJs) &&
  /href="\/shipping-returns" target="_blank" rel="noopener noreferrer"/.test(checkoutJs) &&
  checkoutJs.indexOf('href="/terms"') < 0 && checkoutJs.indexOf('openModal({ trigger: btn, checkbox') >= 0);

ok('cart page js: missing-variant pill, note and inline native select picker', cartPageJs.indexOf('shop-pill--warn shop-cart__badge') >= 0 &&
  cartPageJs.indexOf('نوع انتخاب نشده') >= 0 && cartPageJs.indexOf('نوع محصول را انتخاب کنید.') >= 0 &&
  /<select class="shop-select shop-cart__variant-select"/.test(cartPageJs) &&
  /data-cart-variant="' \+ i \+/.test(cartPageJs));
ok('cart page js: native select has accessible label, placeholder, unavailable suffix and no modal',
  /aria-label="' \+ esc\(label\) \+ '"/.test(cartPageJs) &&
  cartPageJs.indexOf('انتخاب کنید…') >= 0 && cartPageJs.indexOf(' — ناموجود') >= 0 &&
  cartPageJs.indexOf('shop-picker__option') < 0 && cartPageJs.indexOf('data-pick-variant') < 0 &&
  cartPageJs.indexOf('shop-variant-picker') < 0);
ok('cart page js: picking calls ShopCart.changeVariant(product, oldVariant, variant, max)', /root\.ShopCart\.changeVariant\(line\.product_id, line\.variant_id \|\| null,/.test(cartPageJs) &&
  /variantMax\(variant\)/.test(cartPageJs));
ok('cart page js: settings only feed the per-line cap; summary never shows shipping/total', cartPageJs.indexOf('ShopDB.settings') >= 0 &&
  /max_qty_per_line/.test(cartPageJs) &&
  cartPageJs.indexOf('هزینه ارسال در مرحله بعد، بعد از انتخاب روش ارسال نمایش داده می‌شود.') >= 0 &&
  cartPageJs.indexOf('cart-shipping') < 0 && cartPageJs.indexOf('cart-total') < 0);
ok('mini cart js: footer hint + goods subtotal label', miniCartJs.indexOf('هزینه ارسال در مرحله بعد، بعد از انتخاب روش ارسال نمایش داده می‌شود.') >= 0 &&
  miniCartJs.indexOf('جمع کالاها: ') >= 0 && /class="shop-mini__sum"/.test(miniCartJs));

/* ---------------------------------------------------------- CSS checks */
ok('css: cart variant select is full-width, 44px+ with focus ring and hint stays visible', /\.shop-cart__variant-btn\s*\{/.test(cssFlat) === false &&
  /\.shop-select\s*\{[\s\S]*?inline-size:\s*100%;[\s\S]*?min-height:\s*48px;/.test(cssFlat) &&
  /\.shop-cart__variant-select\s*\{[^}]*inline-size:\s*100%;[^}]*min-height:\s*44px;/.test(cssFlat) &&
  /\.shop-select:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\)/.test(cssFlat) &&
  /\.shop-cart__hint\s*\{/.test(cssFlat) && !/\.shop-cart__hint\s*\{[^}]*display:\s*none/.test(cssFlat) &&
  /#cart-root \.shop-cart__summary \.field__hint\s*\{\s*display:\s*none;\s*\}/.test(cssFlat));
ok('css: mini cart sum/hint styles', /\.shop-mini__sum\s*\{\s*display:\s*grid;[\s\S]*?min-inline-size:\s*0;\s*\}/.test(cssFlat) &&
  /\.shop-mini__ship-hint\s*\{/.test(cssFlat));
ok('css: checkout lines allow shrinking + wrap long names', /\.shop-checkout-lines\s*\{[^}]*min-inline-size:\s*0/.test(cssFlat) &&
  /\.shop-checkout-line\s*\{[\s\S]*?grid-template-columns:\s*72px minmax\(0, 1fr\) auto auto;[\s\S]*?grid-template-areas:\s*"thumb body unit total";[\s\S]*?min-inline-size:\s*0;/.test(cssFlat) &&
  /\.shop-checkout-line__body\s*\{[^}]*min-inline-size:\s*0/.test(cssFlat) &&
  /\.shop-checkout-line__body b\s*\{[^}]*overflow-wrap:\s*anywhere/.test(cssFlat) &&
  /\.shop-checkout-line__brand\s*\{[^}]*overflow-wrap:\s*anywhere/.test(cssFlat) &&
  /\.shop-checkout-line__unit\s*\{[^}]*font-variant-numeric:\s*tabular-nums/.test(cssFlat));
ok('checkout js: review line renders brand, variant, unit×qty and line total', /shop-checkout-line__brand/.test(checkoutJs) &&
  /shop-checkout-line__variant/.test(checkoutJs) &&
  /shop-checkout-line__unit/.test(checkoutJs) &&
  /shop-checkout-line__total/.test(checkoutJs) &&
  /item\.brand = p\.brand/.test(checkoutJs));
ok('css: checkout compact line layout ≤600px', /@media \(max-width: 600px\)\s*\{\s*\.shop-checkout-line\s*\{[\s\S]*?grid-template-columns:\s*56px minmax\(0, 1fr\);[\s\S]*?grid-template-areas:\s*"thumb body"\s*"thumb unit"\s*"thumb total";/.test(cssFlat));
ok('css: inline checkout summary hidden when sticky aside shows (≥1000px)', /\.shop-checkout__summary\s*\{\s*display:\s*grid;\s*min-inline-size:\s*0;\s*\}/.test(cssFlat) &&
  /@media \(min-width: 1000px\)\s*\{\s*\.shop-checkout__summary\s*\{\s*display:\s*none;\s*\}\s*\}/.test(cssFlat));
ok('css: terms modal sheet <720px, centered dialog ≥720px + scroll lock', /html\.shop-terms-open, html\.shop-terms-open body\s*\{\s*overflow:\s*hidden;\s*\}/.test(cssFlat) &&
  /\.shop-terms-modal\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?align-items:\s*end;/.test(cssFlat) &&
  /\.shop-prose\.shop-terms-modal__body\s*\{[\s\S]*?overflow:\s*auto;/.test(cssFlat) &&
  /@media \(min-width: 720px\)\s*\{\s*\.shop-terms-modal\s*\{\s*align-items:\s*center;/.test(cssFlat) &&
  /\.shop-pay-links__btn\s*\{[\s\S]*?min-height:\s*44px;/.test(cssFlat) &&
  /\.shop-terms\s*\{[\s\S]*?display:\s*flex;[\s\S]*?align-items:\s*flex-start;[\s\S]*?padding-block:\s*10px;/.test(cssFlat) &&
  /\.shop-terms input\[type="checkbox"\]\s*\{[\s\S]*?inline-size:\s*24px;[\s\S]*?block-size:\s*24px;/.test(cssFlat) &&
  /\.shop-terms__text\s*\{[\s\S]*?min-inline-size:\s*0;[\s\S]*?overflow-wrap:\s*anywhere;[\s\S]*?line-height:\s*1\.7;/.test(cssFlat) &&
  /\.shop-terms__link\s*\{[\s\S]*?display:\s*inline;[\s\S]*?vertical-align:\s*baseline;[\s\S]*?text-decoration:\s*underline;/.test(cssFlat) &&
  /\.shop-terms__link\s*\{[^}]*min-height:\s*44px/.test(cssFlat) === false &&
  /\.shop-terms__link::after\s*\{[^}]*position:\s*absolute;[\s\S]*?inset:\s*-11px -6px;/.test(cssFlat) &&
  /\.shop-terms__link:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\)/.test(cssFlat));

/* ------------------------------------------- ShopCart.changeVariant pure */
function cartSandbox(initial) {
  var data = {};
  data['dium-shop-cart'] = JSON.stringify(initial || []);
  var events = [];
  function CustomEvent(name, opts) { this.type = name; this.detail = opts && opts.detail; }
  var sb = {
    localStorage: {
      getItem: function (k) { return hasOwn(data, k) ? data[k] : null; },
      setItem: function (k, v) { data[k] = String(v); },
      removeItem: function (k) { delete data[k]; }
    },
    CustomEvent: CustomEvent,
    dispatchEvent: function (ev) { events.push(ev); return true; },
    console: console
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(cartJs, sb, { filename: 'shop-cart.js' });
  sb._stored = function () { return JSON.parse(data['dium-shop-cart'] || '[]'); };
  sb._events = events;
  return sb;
}

function plain(v) { return JSON.parse(JSON.stringify(v)); }
(function pureCartTests() {
  var base = [
    { product_id: 'p1', variant_id: null, slug: 'lip', name: 'رژ لب', variant_name: '', price: 100000, image: '', qty: 2 },
    { product_id: 'p2', variant_id: null, slug: 'other', name: 'دیگر', variant_name: '', price: 50000, image: '', qty: 1 }
  ];
  var sb = cartSandbox(base);
  var res = sb.ShopCart.changeVariant('p1', null, { id: 'v1', name: 'قرمز', price: 120000, slug: 'lip-red' }, 5);
  eq('changeVariant: variant-less line gets the chosen variant', plain(res), { ok: true, merged: false, qty: 2 });
  var line = sb._stored().filter(function (l) { return l.product_id === 'p1'; })[0];
  eq('changeVariant: writes id, name, price, slug', { variant_id: line.variant_id, variant_name: line.variant_name, price: line.price, slug: line.slug, qty: line.qty },
    { variant_id: 'v1', variant_name: 'قرمز', price: 120000, slug: 'lip-red', qty: 2 });
  eq('changeVariant: other lines untouched', sb._stored().filter(function (l) { return l.product_id === 'p2'; }).length, 1);

  var sb2 = cartSandbox([
    { product_id: 'p1', variant_id: null, slug: 'lip', name: 'رژ لب', variant_name: '', price: 100000, image: '', qty: 8 }
  ]);
  var res2 = sb2.ShopCart.changeVariant('p1', null, { id: 'v1', name: 'قرمز', price: 120000 }, 5);
  eq('changeVariant: clamps source qty to max', plain(res2), { ok: true, merged: false, qty: 5 });
  eq('changeVariant: stored qty clamped', sb2._stored()[0].qty, 5);

  var sb3 = cartSandbox([
    { product_id: 'p1', variant_id: 'v1', slug: 'lip', name: 'رژ لب', variant_name: 'قرمز', price: 110000, image: '', qty: 2 },
    { product_id: 'p1', variant_id: null, slug: 'lip', name: 'رژ لب', variant_name: '', price: 100000, image: '', qty: 5 },
    { product_id: 'p2', variant_id: null, slug: 'other', name: 'دیگر', variant_name: '', price: 50000, image: '', qty: 1 }
  ]);
  var res3 = sb3.ShopCart.changeVariant('p1', null, { id: 'v1', name: 'قرمز', price: 120000, slug: 'lip-red' }, 6);
  eq('changeVariant: merges into existing same product+variant line, capped at max', plain(res3), { ok: true, merged: true, qty: 6 });
  var merged = sb3._stored();
  eq('changeVariant: merge removes the source line', merged.length, 2);
  var target = merged.filter(function (l) { return l.product_id === 'p1'; })[0];
  eq('changeVariant: merge stores summed qty capped at 6 + refreshed variant data', { variant_id: target.variant_id, variant_name: target.variant_name, price: target.price, slug: target.slug, qty: target.qty },
    { variant_id: 'v1', variant_name: 'قرمز', price: 120000, slug: 'lip-red', qty: 6 });
  ok('changeVariant: merge keeps other product line', merged.some(function (l) { return l.product_id === 'p2'; }));

  var sb4 = cartSandbox([
    { product_id: 'p1', variant_id: 'v1', slug: 'lip', name: 'رژ لب', variant_name: 'قرمز', price: 110000, image: '', qty: 60 },
    { product_id: 'p1', variant_id: null, slug: 'lip', name: 'رژ لب', variant_name: '', price: 100000, image: '', qty: 60 }
  ]);
  var res4 = sb4.ShopCart.changeVariant('p1', null, { id: 'v1', name: 'قرمز', price: 120000 }, null);
  eq('changeVariant: merge without max keeps summed qty (cap 999)', plain(res4), { ok: true, merged: true, qty: 120 });

  var sb5 = cartSandbox(base);
  eq('changeVariant: rejects a missing variant', plain(sb5.ShopCart.changeVariant('p1', null, null, 5)), { ok: false, merged: false, qty: 0 });
  eq('changeVariant: rejects a variant without id', plain(sb5.ShopCart.changeVariant('p1', null, { name: 'x', price: 1 }, 5)), { ok: false, merged: false, qty: 0 });
  eq('changeVariant: rejects a missing cart line', plain(sb5.ShopCart.changeVariant('nope', null, { id: 'v1', name: 'x', price: 1 }, 5)), { ok: false, merged: false, qty: 0 });
  eq('changeVariant: invalid picks leave storage untouched', sb5._stored(), base);
})();

/* ----------------------------------------------------------- DOM helpers */
function decodeEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function faNum(n) {
  var fa = '۰۱۲۳۴۵۶۷۸۹';
  return String(n).replace(/[0-9]/g, function (d) { return fa[Number(d)]; });
}
function priceText(n) { return faNum(n) + ' تومان'; }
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
function parseButtons(html) {
  var out = [], re = /<button\b([^>]*)>([\s\S]*?)<\/button>/g, m;
  while ((m = re.exec(html))) out.push({ attrs: parseAttrs(m[1]), text: m[2], raw: m[0] });
  return out;
}
function parseSelects(html) {
  var out = [], re = /<select\b([^>]*)>([\s\S]*?)<\/select>/g, m;
  while ((m = re.exec(html))) {
    var opts = [], ore = /<option\b([^>]*)>([\s\S]*?)<\/option>/g, om;
    while ((om = ore.exec(m[2]))) {
      opts.push({
        attrs: parseAttrs(om[1]),
        text: decodeEntities(om[2]),
        value: parseAttrs(om[1]).value || '',
        disabled: hasOwn(parseAttrs(om[1]), 'disabled'),
        selected: hasOwn(parseAttrs(om[1]), 'selected')
      });
    }
    out.push({ attrs: parseAttrs(m[1]), options: opts, raw: m[0] });
  }
  return out;
}
function parseTags(html) {
  var out = [], re = /<([a-zA-Z][\w-]*)\b([^>]*)>/g, m;
  while ((m = re.exec(html))) out.push({ tag: m[1].toLowerCase(), attrs: parseAttrs(m[2]), raw: m[0] });
  return out;
}
function makeClassList() {
  var set = {};
  return {
    _set: set,
    add: function (c) { set[c] = true; },
    remove: function (c) { delete set[c]; },
    contains: function (c) { return !!set[c]; },
    toggle: function (c, on) { if (on === undefined) { if (set[c]) delete set[c]; else set[c] = true; } else if (on) set[c] = true; else delete set[c]; }
  };
}
function makeButtonEl(attrs, doc, text) {
  var handlers = {};
  var el = {
    attrs: attrs || {},
    id: (attrs && attrs.id) || '',
    disabled: !!(attrs && hasOwn(attrs, 'disabled')),
    focusCount: 0,
    offsetParent: {},
    handlers: handlers,
    _text: text || '',
    addEventListener: function (type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
    removeEventListener: function (type, fn) { handlers[type] = (handlers[type] || []).filter(function (f) { return f !== fn; }); },
    fire: function (type, ev) {
      var e = ev || {};
      if (!e.target) e.target = el;
      if (!e.preventDefault) e.preventDefault = function () { this.defaultPrevented = true; };
      (handlers[type] || []).slice().forEach(function (fn) { fn(e); });
    },
    click: function () { if (el.disabled) return; el.fire('click', { target: el }); },
    focus: function () { el.focusCount++; if (doc) doc.activeElement = el; },
    getAttribute: function (k) { return hasOwn(el.attrs, k) ? String(el.attrs[k]) : null; },
    setAttribute: function (k, v) { el.attrs[k] = String(v); }
  };
  return el;
}

/* --------------------------------------- cart page: variant picker + summary */
var cartProducts = {};
var cartLS = {};
var cartDoc;
var cartHost;
var cartSummary;
var cartToasts = [];
var cartLocation = { origin: 'http://test', href: 'http://test/cart' };

(function setupCartPageDom() {
  var body = {
    children: [],
    appendChild: function (el) { el.parentNode = body; body.children.push(el); return el; },
    removeChild: function (el) { body.children = body.children.filter(function (c) { return c !== el; }); el.parentNode = null; return el; }
  };
  cartDoc = {
    readyState: 'loading',
    activeElement: null,
    _handlers: {},
    body: body,
    documentElement: { classList: makeClassList() },
    addEventListener: function (type, fn) { (cartDoc._handlers[type] = cartDoc._handlers[type] || []).push(fn); },
    removeEventListener: function (type, fn) { cartDoc._handlers[type] = (cartDoc._handlers[type] || []).filter(function (f) { return f !== fn; }); },
    dispatch: function (type, ev) { (cartDoc._handlers[type] || []).slice().forEach(function (fn) { fn(ev); }); },
    getElementById: function () { return null; },
    createElement: function () { return makePickerWrap(cartDoc); }
  };

  cartSummary = {
    _html: '',
    _part: {},
    get innerHTML() { return cartSummary._html; },
    set innerHTML(v) {
      cartSummary._html = String(v);
      cartSummary._part = {};
      parseButtons(cartSummary._html).forEach(function (b) {
        if (b.attrs.id) cartSummary._part[b.attrs.id] = makeButtonEl(b.attrs, cartDoc, b.text);
      });
    },
    querySelector: function (sel) { return sel.charAt(0) === '#' ? (cartSummary._part[sel.slice(1)] || null) : null; }
  };

  cartHost = {
    _html: '',
    _buttons: [],
    _selects: [],
    get innerHTML() { return cartHost._html; },
    set innerHTML(v) {
      cartHost._html = String(v);
      cartHost._buttons = parseButtons(cartHost._html).map(function (b) { return makeButtonEl(b.attrs, cartDoc, b.text); });
      cartHost._selects = parseSelects(cartHost._html).map(function (s) {
        var el = makeButtonEl(s.attrs, cartDoc, '');
        el.tagName = 'SELECT';
        el.options = s.options;
        var sel = s.options.filter(function (o) { return o.selected; })[0];
        el.value = sel ? sel.value : '';
        return el;
      });
    },
    querySelectorAll: function (sel) {
      if (sel === '[data-cart-minus]') return cartHost._buttons.filter(function (b) { return b.getAttribute('data-cart-minus') !== null; });
      if (sel === '[data-cart-plus]') return cartHost._buttons.filter(function (b) { return b.getAttribute('data-cart-plus') !== null; });
      if (sel === '[data-cart-variant]') return cartHost._selects.filter(function (s) { return s.getAttribute('data-cart-variant') !== null; });
      if (sel === '[data-cart-remove]') return cartHost._buttons.filter(function (b) { return b.getAttribute('data-cart-remove') !== null; });
      return [];
    }
  };

  cartDoc.querySelector = function (sel) {
    if (sel === '#cart-root') return cartHost;
    if (sel === '#cart-summary') return cartSummary;
    if (sel.charAt(0) === '#') return cartSummary._part[sel.slice(1)] || null;
    return null;
  };
})();

function makePickerWrap(doc) {
  var options = [];
  var buttons = [];
  var closeBtn = null;
  var picker = {
    style: { props: {}, setProperty: function (k, v) { this.props[k] = v; } }
  };
  var wrap = {
    tagName: 'DIV',
    id: '',
    className: '',
    parentNode: null,
    _html: '',
    handlers: {},
    contains: function (el) { return el === wrap || el === picker || buttons.indexOf(el) >= 0; },
    addEventListener: function (type, fn) { (wrap.handlers[type] = wrap.handlers[type] || []).push(fn); },
    fire: function (type, ev) { (wrap.handlers[type] || []).slice().forEach(function (fn) { fn(ev); }); },
    querySelector: function (sel) {
      if (sel === '#shop-variant-picker') return picker;
      if (sel === '.shop-picker__option.is-active:not([disabled])') return options.filter(function (o) { return o.isActive && !o.disabled; })[0] || null;
      if (sel === '.shop-picker__option:not([disabled])') return options.filter(function (o) { return !o.disabled; })[0] || null;
      if (sel === '[data-picker-close]') return closeBtn;
      return null;
    },
    querySelectorAll: function () {
      return [closeBtn].concat(options.filter(function (o) { return !o.disabled; })).filter(Boolean);
    }
  };
  Object.defineProperty(wrap, 'innerHTML', {
    get: function () { return wrap._html; },
    set: function (v) {
      wrap._html = String(v);
      options = [];
      buttons = [];
      closeBtn = null;
      parseButtons(wrap._html).forEach(function (b) {
        var el = makeButtonEl(b.attrs, doc, b.text);
        if (hasOwn(b.attrs, 'data-pick-variant')) {
          el.isActive = /(^|\s)is-active(\s|$)/.test(b.attrs.class || '');
          el.closest = function (sel) { return sel === '[data-pick-variant]' ? el : null; };
          options.push(el);
          buttons.push(el);
        } else if (hasOwn(b.attrs, 'data-picker-close')) {
          el.closest = function (sel) { return sel === '[data-picker-close]' ? el : null; };
          closeBtn = el;
          buttons.push(el);
        }
      });
      wrap._options = options;
      wrap._close = closeBtn;
      wrap._picker = picker;
    }
  });
  return wrap;
}

function keydown(doc, key, extra) {
  var ev = Object.assign({ key: key, defaultPrevented: false, preventDefault: function () { this.defaultPrevented = true; } }, extra || {});
  doc.dispatch('keydown', ev);
  return ev;
}

/* ----------------------------------------------- checkout DOM harness */
function makeCheckoutDom() {
  var doc = {
    readyState: 'loading',
    activeElement: null,
    _handlers: {},
    _listeners: {},
    addEventListener: function (type, fn) { (doc._listeners[type] = doc._listeners[type] || []).push(fn); },
    _registry: {},
    _termsButtons: []
  };
  var registry = doc._registry;
  var termsButtons = doc._termsButtons;
  var box = {
    _html: '',
    get innerHTML() { return box._html; },
    set innerHTML(v) {
      box._html = String(v);
      Object.keys(registry).forEach(function (k) { delete registry[k]; });
      termsButtons.length = 0;
      parseTags(box._html).forEach(function (t) {
        var id = t.attrs.id;
        if (!id) return;
        var el = makeButtonEl(t.attrs, doc, '');
        el.tagName = t.tag;
        if (t.tag === 'input') {
          el.value = t.attrs.value !== undefined ? t.attrs.value : '';
          el.checked = hasOwn(t.attrs, 'checked');
        } else if (t.tag === 'select' || t.tag === 'textarea') {
          el.value = '';
        }
        registry[id] = el;
        if (hasOwn(t.attrs, 'data-terms-open')) termsButtons.push(el);
      });
    }
  };
  var host = {
    _html: '',
    get innerHTML() { return host._html; },
    set innerHTML(v) { host._html = String(v); },
    querySelectorAll: function (sel) {
      if (sel === '[data-terms-open]') return termsButtons;
      return [];
    }
  };
  doc._host = host;
  doc._box = box;
  doc.getElementById = function (id) { return registry[id] || null; };
  doc.querySelector = function (sel) {
    if (sel === '#checkout-root') return host;
    if (sel === '#co-step') return box;
    if (sel.charAt(0) === '#') return registry[sel.slice(1)] || null;
    return null;
  };
  return doc;
}

/* ------------------------------------------- terms fake DOM for the modal */
function makeTermsDoc() {
  var doc = {
    activeElement: null,
    _listeners: {},
    _ids: {},
    documentElement: { _classes: {}, classList: null },
    body: {
      children: [],
      appendChild: function (el) { el.parentNode = this; this.children.push(el); return el; },
      removeChild: function (el) { this.children = this.children.filter(function (c) { return c !== el; }); el.parentNode = null; return el; }
    },
    addEventListener: function (type, fn) { (doc._listeners[type] = doc._listeners[type] || []).push(fn); },
    removeEventListener: function (type, fn) { doc._listeners[type] = (doc._listeners[type] || []).filter(function (f) { return f !== fn; }); },
    dispatch: function (type, ev) { (doc._listeners[type] || []).slice().forEach(function (fn) { fn(ev); }); },
    getElementById: function (id) { return doc._ids[id] || null; },
    createElement: function () { return makeWrap(); }
  };
  doc.documentElement.classList = {
    add: function (c) { doc.documentElement._classes[c] = true; },
    remove: function (c) { delete doc.documentElement._classes[c]; },
    contains: function (c) { return !!doc.documentElement._classes[c]; }
  };

  function makeFocusEl(tag, attrs) {
    var el = {
      tagName: tag,
      attrs: attrs || {},
      handlers: {},
      focusCount: 0,
      disabled: false,
      offsetParent: {},
      addEventListener: function (type, fn) { (el.handlers[type] = el.handlers[type] || []).push(fn); },
      fire: function (type, ev) {
        var e = ev || {};
        if (!e.target) e.target = el;
        if (!e.preventDefault) e.preventDefault = function () { this.defaultPrevented = true; };
        (el.handlers[type] || []).slice().forEach(function (fn) { fn(e); });
      },
      focus: function () { el.focusCount++; doc.activeElement = el; },
      setAttribute: function (k, v) { el.attrs[k] = String(v); },
      removeAttribute: function (k) { delete el.attrs[k]; },
      getAttribute: function (k) { return hasOwn(el.attrs, k) ? String(el.attrs[k]) : null; }
    };
    return el;
  }
  function makeBtn(attrs) {
    var el = makeFocusEl('button', attrs);
    el.click = function () { if (el.disabled) return; el.fire('click', { target: el }); };
    return el;
  }

  function makeWrap() {
    var wrap = {
      tagName: 'DIV',
      id: '',
      className: '',
      parentNode: null,
      handlers: {},
      _html: '',
      _children: {},
      _members: [],
      addEventListener: function (type, fn) { (wrap.handlers[type] = wrap.handlers[type] || []).push(fn); },
      fire: function (type, ev) { (wrap.handlers[type] || []).slice().forEach(function (fn) { fn(ev); }); },
      contains: function (el) { return el === wrap || wrap._members.indexOf(el) >= 0; },
      querySelector: function (sel) { return wrap._children[sel] || null; },
      querySelectorAll: function () { return []; }
    };
    Object.defineProperty(wrap, 'innerHTML', {
      get: function () { return wrap._html; },
      set: function (v) {
        wrap._html = String(v);
        var closeBtn = makeBtn({ 'data-terms-close': '', 'aria-label': 'بستن' });
        var accept = makeBtn({ id: 'shop-terms-accept' });
        accept.disabled = true;
        var decline = makeBtn({ id: 'shop-terms-decline' });
        var body = makeFocusEl('div', { id: 'shop-terms-modal-body' });
        body._html = '';
        body._retry = null;
        Object.defineProperty(body, 'innerHTML', {
          get: function () { return body._html; },
          set: function (hv) {
            body._html = String(hv);
            body._retry = body._html.indexOf('data-terms-retry') >= 0 ? makeBtn({ 'data-terms-retry': '' }) : null;
          }
        });
        body.querySelector = function (sel) { return sel === '[data-terms-retry]' ? body._retry : null; };
        var items = [closeBtn, accept, decline, body];
        var panel = {
          tagName: 'SECTION',
          offsetParent: {},
          _items: items,
          addEventListener: function () {},
          contains: function (el) { return el === panel || items.indexOf(el) >= 0; },
          focus: function () { doc.activeElement = panel; },
          querySelectorAll: function () {
            return [closeBtn].concat(accept.disabled ? [] : [accept]).concat([decline]);
          }
        };
        wrap._children = {
          '.shop-terms-modal__panel': panel,
          '#shop-terms-accept': accept,
          '#shop-terms-decline': decline,
          '#shop-terms-modal-body': body
        };
        wrap._panel = panel;
        wrap._close = closeBtn;
        wrap._accept = accept;
        wrap._decline = decline;
        wrap._body = body;
        wrap._members = items;
      }
    });
    return wrap;
  }
  return doc;
}

function loadTermsModule(fetchImpl, doc) {
  var sb = { console: console, fetch: fetchImpl, document: doc || {} };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(termsJs, sb, { filename: 'shop-terms.js' });
  return sb;
}

/* ================================================================= TESTS */
(async function run() {
  /* ---------------------- cart page: missing variant + picker in place */
  global.window = global;
  global.document = cartDoc;
  global.location = cartLocation;
  global.localStorage = {
    getItem: function (k) { return hasOwn(cartLS, k) ? cartLS[k] : null; },
    setItem: function (k, v) { cartLS[k] = String(v); },
    removeItem: function (k) { delete cartLS[k]; }
  };
  global.ShopUI = {
    esc: function (s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    },
    price: priceText,
    fa: faNum,
    toast: function (msg) { cartToasts.push(String(msg)); }
  };
  global.ShopDB = {
    photoUrl: function (p) { return p ? 'https://cdn.test/' + p : ''; },
    product: function (slug) { return Promise.resolve(cartProducts[slug] || null); },
    settings: function () { return Promise.resolve({ post_fee: 190000, max_qty_per_line: 5 }); }
  };
  require('../site/shop/shop-cart.js');
  require('../site/shop/shop-cart-page.js');
  var cartBoot = (cartDoc._handlers.DOMContentLoaded || [])[0];
  ok('cart page: boots on DOMContentLoaded', typeof cartBoot === 'function');

  cartProducts = {
    lip: {
      slug: 'lip', name: 'رژ لب مات', price: 100000, available: true, in_stock: true, image: 'x/lip.webp',
      variants: [
        { id: 'v1', name: 'قرمز', price: 120000, available: true, in_stock: true },
        { id: 'v2', name: 'آبی', price: 130000, available: false, in_stock: false },
        { id: 'v3', name: 'صورتی', price: 125000, available: false, in_stock: false }
      ]
    }
  };
  global.ShopCart.replace([
    { product_id: 'p1', variant_id: null, slug: 'lip', name: 'رژ لب مات', variant_name: '', price: 100000, image: 'x/lip.webp', qty: 1 }
  ]);
  cartBoot();
  await flush(); await flush();

  ok('missing variant: line flagged is-bad with warning pill + note + native select',
    /class="shop-cart__line is-bad"/.test(cartHost._html) &&
    cartHost._html.indexOf('<span class="shop-pill shop-pill--warn shop-cart__badge">نوع انتخاب نشده</span>') >= 0 &&
    cartHost._html.indexOf('نوع محصول را انتخاب کنید.') >= 0 &&
    cartHost._html.indexOf('<label class="shop-variants__label shop-cart__variant-label" for="cart-variant-0">انتخاب نوع</label>') >= 0 &&
    /<select class="shop-select shop-cart__variant-select" id="cart-variant-0" data-cart-variant="0" aria-label="انتخاب نوع" dir="rtl">/.test(cartHost._html));
  ok('missing variant: plus is disabled, line keeps foot/remove', /<button type="button" data-cart-plus="0" aria-label="بیشتر" disabled>\+<\/button>/.test(cartHost._html) &&
    cartHost._html.indexOf('shop-cart__foot') >= 0 && cartHost._html.indexOf('data-cart-remove="0"') >= 0);
  ok('missing variant: summary warns + disables checkout, hint stays, no shipping rows',
    cartSummary._html.indexOf('برای ادامه، نوع قلم‌های مشخص‌شده را انتخاب کنید.') >= 0 &&
    cartSummary._part['cart-checkout'].disabled === true &&
    cartSummary._html.indexOf('هزینه ارسال در مرحله بعد، بعد از انتخاب روش ارسال نمایش داده می‌شود.') >= 0 &&
    cartSummary._html.indexOf('ارسال') >= 0 && cartSummary._html.indexOf('cart-shipping') < 0 &&
    cartSummary._html.indexOf('cart-total') < 0 && cartSummary._html.indexOf('مبلغ قابل پرداخت') < 0 &&
    cartSummary._html.indexOf('جمع کالاها') >= 0 && cartSummary._html.indexOf(priceText(0)) >= 0);
  global.location.href = 'http://test/cart';
  cartSummary._part['cart-checkout'].click();
  eq('missing variant: disabled checkout does not navigate', global.location.href, 'http://test/cart');

  var variantSelect = cartHost.querySelectorAll('[data-cart-variant]')[0];
  ok('select picker: placeholder disabled + selected, accessible label, unavailable options disabled with suffix',
    variantSelect.tagName === 'SELECT' && variantSelect.getAttribute('aria-label') === 'انتخاب نوع' &&
    variantSelect.value === '' && variantSelect.options.length === 4 &&
    variantSelect.options[0].text === 'انتخاب کنید…' && variantSelect.options[0].disabled && variantSelect.options[0].selected &&
    variantSelect.options[1].value === 'v1' && !variantSelect.options[1].disabled &&
    variantSelect.options[2].value === 'v2' && variantSelect.options[2].disabled && variantSelect.options[2].text === 'آبی — ناموجود' &&
    variantSelect.options[3].value === 'v3' && variantSelect.options[3].disabled && variantSelect.options[3].text === 'صورتی — ناموجود' &&
    cartHost._html.indexOf('۵ عدد موجود') < 0 && !/موجودی|عدد موجود/.test(cartHost._html));
  ok('select picker: stays inline (no dialog layer, no scroll lock)',
    cartDoc.body.children.length === 0 && !cartDoc.documentElement.classList.contains('shop-picker-open'));

  var beforePick = global.ShopCart.read();
  variantSelect.value = 'v2';
  variantSelect.fire('change');
  ok('select picker: unavailable option does not change the cart',
    global.ShopCart.read()[0].variant_id === null && beforePick[0].variant_id === null);

  cartToasts = [];
  variantSelect.value = 'v1';
  variantSelect.fire('change');
  var picked = global.ShopCart.read()[0];
  eq('select picker: choosing a variant writes it into the cart', { variant_id: picked.variant_id, variant_name: picked.variant_name, price: picked.price, qty: picked.qty },
    { variant_id: 'v1', variant_name: 'قرمز', price: 120000, qty: 1 });
  ok('select picker: success toast shown', cartToasts.indexOf('نوع محصول انتخاب شد.') >= 0);
  await flush(); await flush();

  ok('after pick: line shows chosen variant and no warning',
    cartHost._html.indexOf('قرمز') >= 0 &&
    cartHost._html.indexOf('shop-pill--warn') < 0 && cartHost._html.indexOf('نوع محصول را انتخاب کنید.') < 0 &&
    cartHost._html.indexOf(priceText(120000)) >= 0);
  var afterSelect = cartHost.querySelectorAll('[data-cart-variant]')[0];
  ok('after pick: native select reflects the chosen variant (placeholder not selected)',
    afterSelect.value === 'v1' && afterSelect.options[1].selected &&
    afterSelect.options[0].disabled && !afterSelect.options[0].selected &&
    afterSelect.options[2].disabled && afterSelect.options[3].disabled);
  ok('after pick: summary enabled with goods subtotal + no alert',
    cartSummary._part['cart-checkout'].disabled === false &&
    cartSummary._html.indexOf('برای ادامه') < 0 &&
    cartSummary._html.indexOf('جمع کالاها') >= 0 &&
    cartSummary._html.indexOf(priceText(120000)) >= 0 &&
    cartSummary._html.indexOf('هزینه ارسال در مرحله بعد، بعد از انتخاب روش ارسال نمایش داده می‌شود.') >= 0);
  global.location.href = 'http://test/cart';
  cartSummary._part['cart-checkout'].click();
  eq('after pick: checkout navigates to /checkout', global.location.href, '/checkout');

  /* merge pick: add a second variant-less line and pick the same variant */
  global.ShopCart.replace([
    { product_id: 'p1', variant_id: 'v1', slug: 'lip', name: 'رژ لب مات', variant_name: 'قرمز', price: 120000, image: 'x/lip.webp', qty: 2 },
    { product_id: 'p1', variant_id: null, slug: 'lip', name: 'رژ لب مات', variant_name: '', price: 100000, image: 'x/lip.webp', qty: 4 }
  ]);
  cartBoot();
  await flush(); await flush();
  var mergeSelect = cartHost.querySelectorAll('[data-cart-variant]')[1];
  cartToasts = [];
  mergeSelect.value = 'v1';
  mergeSelect.fire('change');
  await flush(); await flush();
  var mergedLines = global.ShopCart.read();
  eq('cart merge: picking an existing variant combines the lines capped at the per-line max', mergedLines.length, 1);
  eq('cart merge: quantity summed and capped to max_qty_per_line (5)', { variant_id: mergedLines[0].variant_id, qty: mergedLines[0].qty }, { variant_id: 'v1', qty: 5 });
  ok('cart merge: merge toast shown', cartToasts.indexOf('با نوع مشابه در سبد جمع شد.') >= 0);

  /* empty/invalid lines still block checkout */
  global.ShopCart.replace([
    { product_id: 'gone', variant_id: null, slug: 'gone', name: 'محصول حذف‌شده', variant_name: '', price: 100000, image: '', qty: 1 }
  ]);
  cartBoot();
  await flush(); await flush();
  ok('removed product: summary blocks checkout with generic alert',
    cartSummary._part['cart-checkout'].disabled === true &&
    cartSummary._html.indexOf('برخی اقلام سبد دیگر قابل سفارش نیستند؛ آن‌ها را حذف یا اصلاح کنید.') >= 0);

  /* -------------------------------------------------- checkout DOM flow */
  var cdoc = makeCheckoutDom();
  var checkoutCart = [
    { product_id: 'p1', variant_id: null, slug: 'lip', name: 'رژ لب مات', variant_name: '', price: 100000, image: 'x/lip.webp', qty: 1 }
  ];
  var placeCalls = [];
  var sessionStore = {};
  var capturedTerms = [];
  global.document = cdoc;
  global.location = { origin: 'http://test', href: 'http://test/checkout' };
  global.ShopCart = {
    read: function () { return checkoutCart.map(function (l) { return Object.assign({}, l); }); },
    subtotal: function (list) {
      return (list || checkoutCart).reduce(function (sum, l) { return sum + (Number(l.price) || 0) * (Number(l.qty) || 0); }, 0);
    },
    clear: function () { checkoutCart = []; }
  };
  global.ShopDB = {
    product: function (slug) {
      return Promise.resolve(slug === 'lip' ? {
        slug: 'lip', name: 'رژ لب مات', price: 100000, available: true, in_stock: true, image: 'x/lip.webp',
        variants: [{ id: 'v1', name: 'قرمز', price: 120000, available: true, in_stock: true }]
      } : null);
    },
    settings: function () { return Promise.resolve({ post_fee: 190000, max_qty_per_line: 10 }); },
    checkDiscount: function () { return Promise.resolve({ ok: false, message: 'نامعتبر' }); },
    placeOrder: function (payload) { placeCalls.push(payload); return Promise.resolve({ ok: true, public_code: 'DM-TEST' }); },
    photoUrl: function (p) { return p ? 'https://cdn.test/' + p : ''; }
  };
  global.ShopUI = {
    esc: function (s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    },
    price: priceText,
    fa: faNum,
    toast: function () {},
    error: function () {}
  };
  global.ShopLocations = { provinces: [{ name: 'تهران', cities: ['تهران'] }] };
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
  global.ShopTerms = { openModal: function (opts) { capturedTerms.push(opts); } };
  global.sessionStorage = {
    _data: sessionStore,
    getItem: function (k) { return hasOwn(sessionStore, k) ? sessionStore[k] : null; },
    setItem: function (k, v) { sessionStore[k] = String(v); },
    removeItem: function (k) { delete sessionStore[k]; }
  };
  Object.defineProperty(global, 'crypto', { value: { randomUUID: function () { return 'idem-test'; } }, configurable: true, writable: true });
  require('../site/shop/shop-checkout.js');
  var checkoutBoot = (cdoc._listeners.DOMContentLoaded || [])[0];
  ok('checkout: boots on DOMContentLoaded', typeof checkoutBoot === 'function');
  checkoutBoot();
  await flush(); await flush(); await flush();

  ok('checkout step 1: renders delivery fields', cdoc._box.innerHTML.indexOf('id="co-next"') >= 0 &&
    cdoc._box.innerHTML.indexOf('id="co-name"') >= 0 && cdoc._registry['co-next']);
  cdoc._registry['co-name'].value = 'مریم رضایی';
  cdoc._registry['co-phone'].value = '09121234567';
  cdoc._registry['co-province'].value = 'تهران';
  cdoc._registry['co-city'].value = 'تهران';
  cdoc._registry['co-address'].value = 'خیابان نمونه، پلاک ۱';
  cdoc._registry['co-postal'].value = '1234567890';
  cdoc._registry['co-next'].click();
  var step2Html = cdoc._box.innerHTML;
  ok('checkout step 2: inline summary wrapped; extra sticky aside also has summary',
    /<div class="shop-checkout__summary"><div class="shop-cart__summary">/.test(step2Html) &&
    /<aside class="shop-checkout-aside" aria-label="خلاصه سفارش"><div class="shop-cart__summary">/.test(cdoc._host.innerHTML));
  ok('checkout step 2: missing-variant line is invalid in dedicated checkout markup',
    /<div class="shop-checkout-lines"><div class="shop-checkout-line is-bad">/.test(step2Html) &&
    step2Html.indexOf('shop-cart__line') < 0 &&
    step2Html.indexOf('نوع محصول را انتخاب کنید') >= 0 &&
    step2Html.indexOf('رژ لب مات') >= 0);
  ok('checkout: pre-existing banner lists blocked lines', cdoc._host.innerHTML.indexOf('برخی اقلام سبد دیگر موجود یا قابل سفارش نیستند.') >= 0);
  ok('checkout step 2: shipping selector defaults to post with its fee (no old paragraph)',
    step2Html.indexOf('<fieldset class="shop-ship">') >= 0 &&
    /id="co-ship-post" value="post" checked/.test(step2Html) &&
    step2Html.indexOf('هزینه ارسال: ' + priceText(190000)) >= 0 &&
    step2Html.indexOf('<p>روش ارسال:') < 0 &&
    step2Html.indexOf('هزینه ارسال (پست)') >= 0 && step2Html.indexOf(priceText(190000)) >= 0);
  ok('checkout step 2: settings without alopeyk_cities hides Alopeyk and degrades to post',
    step2Html.indexOf('co-ship-alopeyk') < 0 && step2Html.indexOf('الوپیک') < 0);
  ok('checkout step 2: terms is an interactive button inside the checkbox label (no /terms anchor)',
    /<label class="checkbox shop-terms"><input type="checkbox" id="co-terms">\s*<span class="shop-terms__text"><button type="button" class="shop-terms__link" id="co-terms-link" data-terms-open>قوانین و شرایط خرید<\/button>\s*را می‌پذیرم[\s\S]*?<\/span><\/label>/.test(step2Html) &&
    /<div class="shop-pay-links"><button type="button" class="shop-pay-links__btn" id="co-terms-open" data-terms-open>قوانین و مقررات<\/button>[\s\S]*?<a href="\/shipping-returns" target="_blank" rel="noopener noreferrer">/.test(step2Html) &&
    step2Html.indexOf('href="/terms"') < 0 &&
    step2Html.indexOf('id="co-terms"') >= 0 && step2Html.indexOf('id="co-place"') >= 0 && step2Html.indexOf('id="co-back"') >= 0);

  cdoc._registry['co-terms-open'].click();
  eq('checkout: secondary terms opener triggers the accessible modal with the checkbox', capturedTerms.length, 1);
  ok('checkout: modal gets trigger + #co-terms checkbox',
    capturedTerms[0].trigger === cdoc._registry['co-terms-open'] && capturedTerms[0].checkbox === cdoc._registry['co-terms']);

  /* In-label opener: must prevent the label default and stop bubbling so the checkbox never toggles. */
  var labelEv = { target: cdoc._registry['co-terms-link'], prevented: false, stopped: false };
  labelEv.preventDefault = function () { this.prevented = true; };
  labelEv.stopPropagation = function () { this.stopped = true; };
  cdoc._registry['co-terms-link'].fire('click', labelEv);
  eq('checkout: in-label terms button opens the modal', capturedTerms.length, 2);
  ok('checkout: in-label terms button never toggles the checkbox (preventDefault + stopPropagation)',
    labelEv.prevented === true && labelEv.stopped === true &&
    capturedTerms[1].trigger === cdoc._registry['co-terms-link'] &&
    capturedTerms[1].checkbox === cdoc._registry['co-terms'] &&
    cdoc._registry['co-terms'].checked === false);

  placeCalls = [];
  cdoc._registry['co-place'].click();
  ok('checkout: invalid (missing variant) cart blocks placing the order', placeCalls.length === 0);
  ok('checkout: blocked place shows the error in step 2',
    cdoc._box.innerHTML.indexOf('برخی اقلام سبد قابل سفارش نیستند؛ به سبد خرید برگردید.') >= 0);

  /* ------------------------------------------- ShopTerms pure helpers */
  var T = loadTermsModule(null, {}).ShopTerms;
  ok('ShopTerms exported', T && typeof T.extract === 'function' && typeof T.load === 'function' && typeof T.openModal === 'function');
  eq('terms extract: article .shop-prose inner HTML',
    T.extract('<html><body><article class="shop-prose"><h2>قوانین</h2><p>متن</p></article></body></html>'),
    '<h2>قوانین</h2><p>متن</p>');
  eq('terms extract: any element carrying .shop-prose (section + extra classes)',
    T.extract('<section id="seller" class="x shop-prose"><p>ok</p></section>'), '<p>ok</p>');
  eq('terms extract: single-quoted class attribute', T.extract("<div class='shop-prose'>hi</div>"), 'hi');
  eq('terms extract: missing prose returns empty string', T.extract('<html><body><p>بدون قوانین</p></body></html>'), '');

  var dirty = '<p onclick="evil()">سلام</p><script>alert(1)</script>' +
    '<a href="javascript:alert(2)">بد</a><img src="x" onerror="alert(3)">' +
    '<iframe src="https://evil.test"></iframe><a href="https://diumgirl.ir/contact">خوب</a>';
  var clean = T.sanitize(dirty);
  ok('terms sanitize: removes scripts/iframes/event handlers/javascript URLs',
    clean.indexOf('<script') < 0 && clean.indexOf('alert(1)') < 0 && clean.indexOf('<iframe') < 0 &&
    clean.indexOf('onclick') < 0 && clean.indexOf('onerror') < 0 && clean.indexOf('javascript:') < 0);
  ok('terms sanitize: keeps safe markup and https links',
    clean.indexOf('<p>سلام</p>') >= 0 && clean.indexOf('href="https://diumgirl.ir/contact"') >= 0);
  var linked = T.linksNewTab('<p><a href="/contact">تماس</a> <a href="/x" target="_self">x</a></p>');
  ok('terms linksNewTab: adds target/rel to links without target',
    /<a href="\/contact" target="_blank" rel="noopener noreferrer">تماس<\/a>/.test(linked));
  ok('terms linksNewTab: leaves existing target untouched',
    /<a href="\/x" target="_self">x<\/a>/.test(linked) && linked.indexOf('target="_self" target=') < 0);

  var realPrepared = T.prepare(read('site/terms.html'));
  ok('terms prepare: extracts the real /terms prose', realPrepared.indexOf('این صفحه روند خرید') >= 0 &&
    realPrepared.indexOf('<article') < 0 && realPrepared.indexOf('</article>') < 0 &&
    realPrepared.indexOf('<h2') >= 0);
  var preparedAnchors = realPrepared.match(/<a\b[^>]*>/g) || [];
  ok('terms prepare: every prose link opens in a new tab', preparedAnchors.length >= 3 &&
    preparedAnchors.every(function (a) { return /target="_blank"/.test(a) && /rel="noopener noreferrer"/.test(a); }));

  /* --------------------------- ShopTerms.load: /terms single source + cache */
  var loadCalls = [];
  var ldoc = makeTermsDoc();
  var lsb = loadTermsModule(function (url, opts) {
    loadCalls.push([url, opts]);
    return Promise.resolve({
      ok: true,
      text: function () {
        return Promise.resolve('<article class="shop-prose"><p>متن قوانین فروشگاه</p><a href="/contact">تماس</a></article>');
      }
    });
  }, ldoc);
  var p1 = lsb.ShopTerms.load();
  var p2 = lsb.ShopTerms.load();
  ok('terms load: caches the in-flight/resolved promise', p1 === p2);
  var loaded = await p1;
  eq('terms load: fetches same-origin /terms once', loadCalls.length, 1);
  eq('terms load: request URL + credentials', { url: loadCalls[0][0], credentials: loadCalls[0][1].credentials }, { url: '/terms', credentials: 'same-origin' });
  ok('terms load: returns sanitized prose with new-tab links', loaded.indexOf('متن قوانین فروشگاه') >= 0 &&
    loaded.indexOf('<article') < 0 && /href="\/contact"[^>]*target="_blank"/.test(loaded));

  var flakyCalls = 0;
  var fsb = loadTermsModule(function () {
    flakyCalls++;
    if (flakyCalls === 1) return Promise.reject(new Error('offline'));
    return Promise.resolve({ ok: true, text: function () { return Promise.resolve('<article class="shop-prose"><p>بازیابی شد</p></article>'); } });
  }, makeTermsDoc());
  var failed = false;
  try { await fsb.ShopTerms.load(); } catch (e) { failed = true; }
  ok('terms load: failure rejects', failed);
  var recovered = await fsb.ShopTerms.load();
  eq('terms load: failure clears cache so a later call retries', flakyCalls, 2);
  ok('terms load: retry returns content', recovered.indexOf('بازیابی شد') >= 0);

  var noFetchSb = loadTermsModule(null, {});
  var noFetchFailed = false;
  try { await noFetchSb.ShopTerms.load(); } catch (e) { noFetchFailed = true; }
  ok('terms load: rejects when fetch is unavailable', noFetchFailed);

  /* -------------------------------------- terms modal DOM interaction */
  var modalFetch = [];
  var mdoc = makeTermsDoc();
  var msb = loadTermsModule(function (url, opts) {
    modalFetch.push([url, opts]);
    return Promise.resolve({
      ok: true,
      text: function () {
        return Promise.resolve('<article class="shop-prose"><h2>عنوان قوانین</h2><p>متن آزمایشی <a href="/contact">تماس</a></p>' +
          '<img src="x" onerror="alert(1)"></article>');
      }
    });
  }, mdoc);
  var MT = msb.ShopTerms;
  var checkbox = { checked: false };
  var trigger = { focusCount: 0, focus: function () { this.focusCount++; mdoc.activeElement = this; } };
  var ctx = MT.openModal({ trigger: trigger, checkbox: checkbox });
  ok('modal: appends the dialog layer to body', mdoc.body.children.length === 1 && ctx && ctx.wrap === mdoc.body.children[0]);
  var wrap = mdoc.body.children[0];
  ok('modal: accessible dialog + scrim + accept/decline buttons',
    /role="dialog" aria-modal="true" aria-labelledby="shop-terms-modal-title"/.test(wrap._html) &&
    /class="shop-terms-modal__scrim" data-terms-close/.test(wrap._html) &&
    wrap._html.indexOf('aria-label="بستن"') >= 0 &&
    wrap._html.indexOf('>قبول می‌کنم</button>') >= 0 && wrap._html.indexOf('>بیخیال</button>') >= 0);
  ok('modal: loading status + accept disabled while loading',
    wrap._body.innerHTML.indexOf('در حال بارگذاری') >= 0 && wrap._accept.disabled === true);
  ok('modal: locks page scroll + focuses first control', mdoc.documentElement.classList.contains('shop-terms-open') &&
    mdoc.activeElement === wrap._close);
  eq('modal: fetches /terms same-origin', modalFetch.length, 1);
  eq('modal: fetch options', modalFetch[0][0] + '|' + modalFetch[0][1].credentials, '/terms|same-origin');
  await flush(); await flush(); await flush();
  ok('modal: renders .shop-prose content without the outer article',
    wrap._body.innerHTML.indexOf('<h2>عنوان قوانین</h2>') >= 0 && wrap._body.innerHTML.indexOf('<article') < 0);
  ok('modal: sanitized content + links open in a new tab', wrap._body.innerHTML.indexOf('onerror') < 0 &&
    wrap._body.innerHTML.indexOf('javascript:') < 0 && /href="\/contact"[^>]*target="_blank"/.test(wrap._body.innerHTML));
  ok('modal: accept enabled + busy cleared after load', wrap._accept.disabled === false &&
    !hasOwn(wrap._body.attrs, 'aria-busy'));

  var trapEv = { key: 'Tab', shiftKey: true, preventDefault: function () { this.defaultPrevented = true; } };
  mdoc.dispatch('keydown', trapEv);
  ok('modal: Shift+Tab from first wraps to last', trapEv.defaultPrevented && mdoc.activeElement === wrap._decline);
  var trapEv2 = { key: 'Tab', shiftKey: false, preventDefault: function () { this.defaultPrevented = true; } };
  mdoc.dispatch('keydown', trapEv2);
  ok('modal: Tab from last wraps to first', trapEv2.defaultPrevented && mdoc.activeElement === wrap._close);

  wrap._accept.fire('click');
  ok('modal: accept checks the terms checkbox, closes and returns focus',
    checkbox.checked === true && mdoc.body.children.length === 0 &&
    !mdoc.documentElement.classList.contains('shop-terms-open') && trigger.focusCount === 1);
  eq('modal: keydown listener removed on close', (mdoc._listeners.keydown || []).length, 0);
  eq('modal: closing again is a no-op', (MT.closeModal(), mdoc.body.children.length), 0);

  checkbox.checked = true;
  MT.openModal({ trigger: trigger, checkbox: checkbox });
  await flush(); await flush();
  mdoc.body.children[0]._decline.fire('click');
  ok('modal: decline unchecks the checkbox and closes', checkbox.checked === false &&
    mdoc.body.children.length === 0 && trigger.focusCount === 2);

  checkbox.checked = false;
  MT.openModal({ trigger: trigger, checkbox: checkbox });
  await flush(); await flush();
  var esc = { key: 'Escape', defaultPrevented: false, preventDefault: function () { this.defaultPrevented = true; } };
  mdoc.dispatch('keydown', esc);
  ok('modal: Escape closes without changing the checkbox', esc.defaultPrevented && checkbox.checked === false &&
    mdoc.body.children.length === 0 && trigger.focusCount === 3);

  MT.openModal({ trigger: trigger, checkbox: checkbox });
  await flush(); await flush();
  var wrap3 = mdoc.body.children[0];
  var closeFake = { closest: function (sel) { return sel === '[data-terms-close]' ? closeFake : null; } };
  wrap3.fire('click', { target: closeFake });
  ok('modal: scrim/close button click closes without changing the checkbox',
    mdoc.body.children.length === 0 && checkbox.checked === false);

  var defaultCb = { checked: false };
  mdoc._ids['co-terms'] = defaultCb;
  MT.openModal({ trigger: trigger });
  await flush(); await flush();
  mdoc.body.children[0]._accept.fire('click');
  ok('modal: default checkbox lookup uses #co-terms', defaultCb.checked === true && mdoc.body.children.length === 0);

  /* Accept from the in-label opener: focus moves back to the checkbox itself. */
  var cbFocus = { checked: false, focusCount: 0, focus: function () { this.focusCount++; } };
  var openerBtn = { focusCount: 0, focus: function () { this.focusCount++; } };
  MT.openModal({ trigger: openerBtn, checkbox: cbFocus });
  await flush(); await flush();
  mdoc.body.children[0]._accept.fire('click');
  ok('modal: accept ticks the checkbox, closes and moves focus back to the checkbox',
    cbFocus.checked === true && cbFocus.focusCount === 1 && openerBtn.focusCount === 0 && mdoc.body.children.length === 0);
  cbFocus.checked = true;
  MT.openModal({ trigger: openerBtn, checkbox: cbFocus });
  await flush(); await flush();
  mdoc.body.children[0]._decline.fire('click');
  ok('modal: decline unchecks, closes and returns focus to the opener button',
    cbFocus.checked === false && openerBtn.focusCount === 1 && mdoc.body.children.length === 0);

  /* retry after a failed load */
  var retryCalls = 0;
  var rdoc = makeTermsDoc();
  var rsb = loadTermsModule(function () {
    retryCalls++;
    if (retryCalls === 1) return Promise.reject(new Error('offline'));
    return Promise.resolve({ ok: true, text: function () { return Promise.resolve('<article class="shop-prose"><p>متن بعدی</p></article>'); } });
  }, rdoc);
  rsb.ShopTerms.openModal({ trigger: { focus: function () {} }, checkbox: { checked: false } });
  await flush(); await flush(); await flush();
  var rwrap = rdoc.body.children[0];
  ok('modal error: shows message + retry, accept stays disabled',
    rwrap._body.innerHTML.indexOf('بارگذاری قوانین ناموفق بود.') >= 0 &&
    rwrap._body.innerHTML.indexOf('data-terms-retry') >= 0 && rwrap._accept.disabled === true);
  rwrap._body._retry.fire('click');
  await flush(); await flush(); await flush();
  ok('modal error: retry refetches and renders the prose', retryCalls === 2 &&
    rwrap._body.innerHTML.indexOf('متن بعدی') >= 0 && rwrap._accept.disabled === false);

  console.log('\n' + passed + ' checks passed');
})().catch(function (e) {
  console.error(e);
  process.exit(1);
});
