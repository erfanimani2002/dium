// tests/storefront-cart-layout.test.js — Phase 13: mobile cart layout fix.
// Static CSS/markup checks plus the /cart page renderer against a DOM stub
// (line markup with the new .shop-cart__foot wrapper, mobile grid hooks,
// quantity updates, removal, revalidation notes, totals and checkout).
// Run with: node tests/storefront-cart-layout.test.js
var assert = require('assert');
var fs = require('fs');
var path = require('path');

var passed = 0;
function eq(label, actual, expected) {
  assert.deepStrictEqual(actual, expected, label + ' — got ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(expected) + '');
  passed++;
  console.log('  PASS  ' + label);
}
function ok(label, value) { eq(label, !!value, true); }

var rootDir = path.resolve(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(rootDir, rel), 'utf8'); }

var shopCss = read('site/shop/shop.css');
var cartPageJs = read('site/shop/shop-cart-page.js');
var swJs = read('site/sw.js');
var shotsJs = read('tools/ui-shots.mjs');
var shells = [
  'site/_shells/index.html', 'site/_shells/shop.html', 'site/_shells/product.html', 'site/_shells/brand.html', 'site/_shells/brands.html',
  'site/_shells/category.html', 'site/cart.html', 'site/wishlist.html', 'site/checkout.html',
  'site/order.html', 'site/order/success.html',
  'site/contact.html', 'site/terms.html', 'site/privacy.html', 'site/shipping-returns.html'
];

/* ------------------------------------------------------------ static CSS */
var screensAt = shopCss.indexOf('@layer screens');
var cartCss = shopCss.slice(screensAt);
ok('css: header cart icon rule is scoped, not global .shop-cart', /\.shop-actions \.shop-cart\s*\{[^}]*inline-size:\s*44px/.test(cartCss) &&
  !/^\s*\.shop-cart\s*\{/m.test(cartCss));
ok('css: cart page wrapper never inherits the 44px icon box', /#cart-root \.shop-cart\s*\{[^}]*inline-size:\s*auto;[^}]*block-size:\s*auto;/.test(cartCss.replace(/\r?\n/g, ' ')));
ok('css: every storefront shell keeps the header cart icon class', shells.every(function (f) {
  return read(f).indexOf('class="shop-icon-btn shop-cart"') >= 0;
}));
ok('css: desktop line grid unchanged (5 columns)', /\.shop-cart__line\s*\{[\s\S]*?grid-template-columns:\s*88px minmax\(0, 1fr\) auto auto auto;/.test(cartCss));
ok('css: desktop foot is display: contents so qty/total stay grid items', /\.shop-cart__foot\s*\{\s*display:\s*contents;\s*\}/.test(cartCss));
ok('css: desktop two-column layout preserved', /@media \(min-width: 900px\)\s*\{\s*#cart-root \.shop-cart\s*\{\s*grid-template-columns:\s*minmax\(0, 1fr\) 340px;/.test(cartCss));
ok('css: line + lines + body allow shrinking (min-inline-size: 0)', /\.shop-cart__lines\s*\{[^}]*min-inline-size:\s*0/.test(cartCss) &&
  /\.shop-cart__line\s*\{[\s\S]*?min-inline-size:\s*0/.test(cartCss) &&
  /\.shop-cart__body\s*\{[\s\S]*?min-inline-size:\s*0/.test(cartCss));
ok('css: long product names wrap instead of overflowing', /\.shop-cart__body a\s*\{[^}]*overflow-wrap:\s*anywhere/.test(cartCss));

ok('css: compact line layout uses area grid (thumb/body/remove + foot row)', /@media \(max-width: 1099px\)\s*\{[\s\S]*?\.shop-cart__line\s*\{[\s\S]*?grid-template-columns:\s*72px minmax\(0, 1fr\) 44px;[\s\S]*?grid-template-areas:\s*"thumb body remove"\s*"foot foot foot";/.test(cartCss));
ok('css: compact remove is in-flow (no absolute positioning)', /@media \(max-width: 1099px\)\s*\{[\s\S]*?\.shop-cart__line \.shop-cart__remove\s*\{[\s\S]*?position:\s*static;[\s\S]*?inline-size:\s*44px;[\s\S]*?block-size:\s*44px;/.test(cartCss) &&
  !/\.shop-cart__remove\s*\{[^}]*position:\s*absolute/.test(cartCss));
ok('css: compact foot is a wrapping flex row with a divider', /@media \(max-width: 1099px\)\s*\{[\s\S]*?\.shop-cart__foot\s*\{[\s\S]*?display:\s*flex;[\s\S]*?justify-content:\s*space-between;[\s\S]*?flex-wrap:\s*wrap;[\s\S]*?border-block-start:\s*1px solid var\(--line\);/.test(cartCss));
ok('css: compact layout stops before the 5-column desktop row (≥1100px)', (function () {
  var base = cartCss.indexOf('.shop-cart__line {');
  var compact = cartCss.indexOf('@media (max-width: 1099px)');
  return base >= 0 && compact > base && compact < cartCss.indexOf('@media (min-width: 900px)', compact);
})());
ok('css: mobile sticky summary + checkout untouched', /#cart-root \.shop-cart__summary\s*\{[\s\S]*?position:\s*sticky;[\s\S]*?inset-block-end:\s*calc\(var\(--shop-tabbar-space\)/.test(cartCss) &&
  /#cart-root \.shop-cart__summary \.shop-cart__row:not\(\.shop-cart__total\)\s*\{\s*display:\s*none;\s*\}/.test(cartCss));
ok('css: 44px quantity buttons preserved', /\.shop-cart__qty button\s*\{\s*inline-size:\s*44px;\s*block-size:\s*44px;/.test(cartCss));
ok('css: cart bottom padding clears the sticky summary', /@media \(max-width: 600px\)\s*\{[\s\S]*?#cart-root \.shop-cart\s*\{\s*padding-block-end:\s*160px;\s*\}/.test(cartCss));

ok('js: line markup wraps qty + total in .shop-cart__foot', /'<div class="shop-cart__foot">'/.test(cartPageJs) &&
  cartPageJs.indexOf('data-cart-minus') > cartPageJs.indexOf('shop-cart__foot') &&
  cartPageJs.indexOf('data-cart-plus') > cartPageJs.indexOf('shop-cart__foot') &&
  cartPageJs.indexOf('shop-cart__line-total') > cartPageJs.indexOf('shop-cart__foot') &&
  cartPageJs.indexOf('shop-cart__remove') > cartPageJs.indexOf('shop-cart__line-total'));
ok('js: cart actions preserved (qty/remove/clear/checkout)', ['data-cart-minus', 'data-cart-plus', 'data-cart-remove', 'cart-clear', 'cart-checkout', 'setQty', 'remove(', 'clear(', "'/checkout'"]
  .every(function (s) { return cartPageJs.indexOf(s) >= 0; }));

ok('sw: cache bumped to dium-v39', /CACHE = 'dium-v41'/.test(swJs));
ok('ui-shots: cart preset covers 320-1280 + tall 390', /PRESETS\['storefront-cart'\]/.test(shotsJs) &&
  /\[320, 360, 390, 430, 600, 768, 900, 1024, 1280\]/.test(shotsJs) && /390-cart-full/.test(shotsJs));

/* ------------------------------------------------------------ DOM stub */
function decode(s) {
  return String(s == null ? '' : s)
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function faNum(n) {
  var fa = '۰۱۲۳۴۵۶۷۸۹';
  return String(n).replace(/[0-9]/g, function (d) { return fa[Number(d)]; });
}
function makeItem(attrs) {
  var handlers = {};
  var classes = {};
  if (attrs.class) attrs.class.split(/\s+/).forEach(function (c) { if (c) classes[c] = true; });
  var el = {
    id: attrs.id || '',
    attrs: attrs,
    handlers: handlers,
    disabled: 'disabled' in attrs,
    classList: { contains: function (c) { return !!classes[c]; }, add: function (c) { classes[c] = true; }, remove: function (c) { delete classes[c]; } },
    getAttribute: function (k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? decode(attrs[k]) : null; },
    setAttribute: function (k, v) { attrs[k] = String(v); },
    addEventListener: function (type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
    fire: function (type, ev) { (handlers[type] || []).slice().forEach(function (fn) { fn(ev || {}); }); },
    click: function () { if (!el.disabled) el.fire('click', {}); }
  };
  return el;
}

var docListeners = {};
var els = {};
var lastHostHtml = '';
var lastSummaryHtml = '';

var host = {
  _lines: { minus: [], plus: [], remove: [] },
  get innerHTML() { return lastHostHtml; },
  set innerHTML(v) {
    lastHostHtml = String(v);
    host._lines = { minus: [], plus: [], remove: [] };
    host._lines.minus = parseButtons(lastHostHtml, 'data-cart-minus');
    host._lines.plus = parseButtons(lastHostHtml, 'data-cart-plus');
    host._lines.remove = parseButtons(lastHostHtml, 'data-cart-remove');
  },
  querySelectorAll: function (sel) {
    if (sel === '[data-cart-minus]') return host._lines.minus;
    if (sel === '[data-cart-plus]') return host._lines.plus;
    if (sel === '[data-cart-remove]') return host._lines.remove;
    return [];
  }
};
function parseButtons(html, attr) {
  var out = [];
  var re = new RegExp('<button([^>]*' + attr + '="(\\d+)"[^>]*)>', 'g');
  var m;
  while ((m = re.exec(html))) {
    var attrs = {};
    var are = /([^\s"'=<>\/]+)(?:="([^"]*)")?/g, am;
    while ((am = are.exec(m[1]))) { if (am[1] !== '/') attrs[am[1]] = am[2] === undefined ? '' : am[2]; }
    var el = makeItem(attrs);
    el._attrValue = m[2];
    out.push(el);
  }
  return out;
}

var summary = {
  _html: '',
  _part: {},
  get innerHTML() { return summary._html; },
  set innerHTML(v) {
    summary._html = String(v);
    summary._part = {};
    ['cart-checkout', 'cart-clear'].forEach(function (id) {
      var re = new RegExp('<[^>]*id="' + id + '"[^>]*>');
      var m = summary._html.match(re);
      if (m) {
        var attrs = { id: id };
        var are = /([^\s"'=<>\/]+)(?:="([^"]*)")?/g, am;
        while ((am = are.exec(m[0]))) { if (am[1] !== '/') attrs[am[1]] = am[2] === undefined ? '' : am[2]; }
        summary._part[id] = makeItem(attrs);
      }
    });
  },
  querySelector: function (sel) { return summary._part[sel.replace('#', '')] || null; }
};

var documentStub = {
  readyState: 'loading',
  addEventListener: function (type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
  querySelector: function (sel) {
    if (sel === '#cart-root') return host;
    if (sel === '#cart-summary') return summary;
    var id = sel.charAt(0) === '#' ? sel.slice(1) : '';
    if (id && els[id]) return els[id];
    if (id && summary._part[id]) return summary._part[id];
    return null;
  }
};

var cartState = {
  lines: [],
  calls: [],
  reset: function (lines) { cartState.lines = lines || []; cartState.calls = []; },
  read: function () { return cartState.lines.map(function (l) { return Object.assign({}, l); }); },
  subtotal: function (list) {
    return (list || cartState.lines).reduce(function (sum, l) { return sum + (Number(l.price) || 0) * (Number(l.qty) || 0); }, 0);
  },
  setQty: function (p, v, q, max) {
    cartState.calls.push(['setQty', p, v, q, max]);
    var n = Math.max(1, Math.floor(Number(q) || 1));
    if (max !== undefined && max !== null) n = Math.min(n, Math.max(1, Math.floor(Number(max) || 1)));
    cartState.lines.forEach(function (l) {
      if (l.product_id === p && (l.variant_id || null) === (v || null)) l.qty = n;
    });
  },
  remove: function (p, v) {
    cartState.calls.push(['remove', p, v]);
    cartState.lines = cartState.lines.filter(function (l) { return !(l.product_id === p && (l.variant_id || null) === (v || null)); });
  },
  clear: function () { cartState.calls.push(['clear']); cartState.lines = []; },
  replace: function (list) { cartState.calls.push(['replace', list]); cartState.lines = list.map(function (l) { return Object.assign({}, l); }); }
};

var products = {};
var toasts = [];
var settingsFee = 190000;
var settingsCalls = 0;

global.window = global;
global.document = documentStub;
global.location = { origin: 'http://test', href: 'http://test/cart' };
global.ShopCart = cartState;
global.ShopUI = {
  esc: function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  },
  price: function (n) { return faNum(n) + ' تومان'; },
  fa: faNum,
  toast: function (msg) { toasts.push(String(msg)); }
};
global.ShopDB = {
  photoUrl: function (p) { return p ? 'https://cdn.test/' + p : ''; },
  product: function (slug) {
    var p = products[slug];
    return p ? Promise.resolve(p) : Promise.resolve(null);
  },
  settings: function () { settingsCalls++; return Promise.resolve({ post_fee: settingsFee, max_qty_per_line: 2 }); }
};

require('../site/shop/shop-cart-page.js');
var boot = (docListeners.DOMContentLoaded || [])[0];
ok('cart page boots on DOMContentLoaded', typeof boot === 'function');

function flush() { return new Promise(function (resolve) { setImmediate(resolve); }); }
function lineChunks() {
  return lastHostHtml.split(/<div class="shop-cart__line(?=[" ])/).slice(1)
    .map(function (c) {
      var cut = c.indexOf('</div><aside class="shop-cart__summary"');
      if (cut >= 0) c = c.slice(0, cut);
      return '<div class="shop-cart__line' + c;
    });
}
function priceText(n) { return faNum(n) + ' تومان'; }

(async function run() {
  /* -------- two lines, one variant, one at the per-line max (2) */
  products = {
    'lipstick-matte': { slug: 'lipstick-matte', name: 'رژ لب مات', price: 890000, compare_at: 1100000, available: true, in_stock: true, image: 'x/lip.webp', variants: [] },
    'foundation-light': {
      slug: 'foundation-light', name: 'کرم پودر سبک', price: 640000, compare_at: null, available: true, in_stock: true, image: 'x/face.webp',
      variants: [{ id: 'w1', name: '۳۰ میلی‌لیتر', price: 640000, available: true, in_stock: true }]
    }
  };
  cartState.reset([
    { product_id: 'p1', variant_id: null, slug: 'lipstick-matte', name: 'رژ لب مات', variant_name: '۳٫۵ گرم', price: 890000, image: 'x/lip.webp', qty: 1 },
    { product_id: 'p2', variant_id: 'w1', slug: 'foundation-light', name: 'کرم پودر سبک', variant_name: '۳۰ میلی‌لیتر', price: 640000, image: 'x/face.webp', qty: 2 }
  ]);
  toasts = [];
  global.location.href = 'http://test/cart';
  boot();
  await flush(); await flush();
  var chunks = lineChunks();
  eq('two cart lines rendered', chunks.length, 2);
  var first = chunks[0];
  ok('line: image + link + variant + unit price', /<img src="https:\/\/cdn\.test\/x\/lip\.webp" alt="" width="88" height="88">/.test(first) &&
    /<a href="\/product\/lipstick-matte"><b>رژ لب مات<\/b><\/a>/.test(first) &&
    first.indexOf('۳٫۵ گرم') >= 0 && first.indexOf(priceText(890000)) >= 0);
  ok('line: qty + line total grouped inside .shop-cart__foot', /<div class="shop-cart__foot"><div class="shop-cart__qty"><button type="button" data-cart-minus="0" aria-label="کمتر">−<\/button><span>۱<\/span><button type="button" data-cart-plus="0" aria-label="بیشتر">\+<\/button><\/div><div class="shop-cart__line-total">[\s\S]*?<\/div><\/div><button type="button" class="shop-cart__remove" data-cart-remove="0" aria-label="حذف">×<\/button><\/div>$/.test(first));
  ok('line: quantity digits use Persian numerals', first.indexOf('<span>۱</span>') >= 0 && chunks[1].indexOf('<span>۲</span>') >= 0);
  ok('line: per-line max disables the plus button + shows the number-free note', /data-cart-plus="1" aria-label="بیشتر" disabled>\+<\/button>/.test(chunks[1]) &&
    chunks[1].indexOf('حداکثر تعداد مجاز هر قلم') >= 0 && !/[0-9۰-۹] عدد/.test(chunks[1]));
  ok('line: no revalidation notes on fresh data', lastHostHtml.indexOf('قیمت به‌روزرسانی شد') < 0 && lastHostHtml.indexOf('تعداد به حداکثر مجاز هر قلم محدود شد') < 0);

  /* summary + checkout (no premature shipping fee) */
  ok('summary: title, goods subtotal and checkout button', summary._html.indexOf('<h2>خلاصه سفارش</h2>') >= 0 &&
    summary._html.indexOf('جمع کالاها') >= 0 &&
    summary._html.indexOf(priceText(890000 + 2 * 640000)) >= 0 &&
    /id="cart-checkout"/.test(summary._html) && summary._part['cart-checkout']);
  ok('summary: shipping hint shown, no shipping/total rows; settings only feed the per-line cap',
    summary._html.indexOf('هزینه ارسال در مرحله بعد، بعد از انتخاب روش ارسال نمایش داده می‌شود.') >= 0 &&
    summary._html.indexOf('هزینه ارسال (پست)') < 0 && summary._html.indexOf('cart-shipping') < 0 &&
    summary._html.indexOf('cart-total') < 0 && summary._html.indexOf('مبلغ قابل پرداخت') < 0 &&
    settingsCalls > 0);
  summary._part['cart-checkout'].click();
  eq('summary: checkout navigates to /checkout', global.location.href, '/checkout');

  /* quantity controls */
  cartState.calls = [];
  host._lines.minus[0].click();
  await flush(); await flush();
  ok('minus calls setQty(product, variant, qty-1)', cartState.calls.some(function (c) {
    return c[0] === 'setQty' && c[1] === 'p1' && c[2] === null && c[3] === 0;
  }));
  cartState.calls = [];
  host._lines.plus[0].click();
  await flush(); await flush();
  ok('plus calls setQty(product, variant, qty+1, max)', cartState.calls.some(function (c) {
    return c[0] === 'setQty' && c[1] === 'p1' && c[2] === null && c[3] === 2 && c[4] === 2;
  }));
  cartState.calls = [];
  var disabledPlus = host._lines.plus[1];
  ok('second line plus button is disabled at the per-line max', disabledPlus.disabled === true);
  disabledPlus.click();
  eq('disabled plus does not call setQty', cartState.calls.length, 0);

  /* remove */
  cartState.calls = [];
  host._lines.remove[0].click();
  await flush(); await flush();
  ok('remove calls remove(product, variant)', cartState.calls.some(function (c) {
    return c[0] === 'remove' && c[1] === 'p1' && c[2] === null;
  }));
  eq('after removing the first line one line remains', lineChunks().length, 1);

  /* clear */
  cartState.calls = [];
  summary._part['cart-clear'].click();
  await flush(); await flush();
  ok('clear button calls clear and re-renders the empty state', cartState.calls.some(function (c) { return c[0] === 'clear'; }) &&
    lastHostHtml.indexOf('shop-empty') >= 0 && lastHostHtml.indexOf('سبد خرید خالی است.') >= 0 &&
    lastHostHtml.indexOf('data-cart-remove') < 0);

  /* empty cart on boot */
  cartState.reset([]);
  boot();
  await flush();
  ok('empty cart shows the empty state + browse CTA', lastHostHtml.indexOf('سبد خرید خالی است.') >= 0 &&
    /class="btn btn--primary btn--sm" href="\/shop"/.test(lastHostHtml) && lineChunks().length === 0);

  /* price + per-line cap revalidation (no numeric stock in the payload) */
  products['foundation-light'].variants[0].price = 700000;
  products['foundation-light'].variants[0].stock = 1;
  cartState.reset([
    { product_id: 'p2', variant_id: 'w1', slug: 'foundation-light', name: 'کرم پودر سبک', variant_name: '۳۰ میلی‌لیتر', price: 640000, image: 'x/face.webp', qty: 3 }
  ]);
  boot();
  await flush(); await flush();
  var changed = lineChunks()[0];
  ok('revalidation: updated price is stored and noted', changed.indexOf(priceText(700000)) >= 0 &&
    changed.indexOf('قیمت به‌روزرسانی شد.') >= 0);
  ok('revalidation: qty clamped to the per-line max and noted (numeric stock ignored)',
    changed.indexOf('تعداد به حداکثر مجاز هر قلم محدود شد.') >= 0 &&
    changed.indexOf('<span>۲</span>') >= 0 && changed.indexOf('حداکثر تعداد مجاز هر قلم') >= 0 &&
    !/موجودی|عدد موجود/.test(changed));
  ok('revalidation: replace() persists the refreshed lines', cartState.calls.some(function (c) {
    return c[0] === 'replace' && c[1] && c[1][0] && c[1][0].price === 700000 && c[1][0].qty === 2;
  }));

  /* missing product + invalid variant */
  products = {};
  cartState.reset([
    { product_id: 'gone', variant_id: null, slug: 'gone-product', name: 'محصول حذف‌شده', variant_name: '', price: 100000, image: '', qty: 1 }
  ]);
  boot();
  await flush(); await flush();
  var badLine = lineChunks()[0];
  ok('invalid line: marked is-bad with the missing-product note', /class="shop-cart__line is-bad"/.test(badLine) &&
    badLine.indexOf('محصول دیگر در فروشگاه نیست') >= 0 && badLine.indexOf('<img') < 0);
  ok('invalid line: still keeps the foot + remove controls', badLine.indexOf('shop-cart__foot') >= 0 &&
    badLine.indexOf('data-cart-remove="0"') >= 0);

  console.log('\n' + passed + ' checks passed');
})().catch(function (e) {
  console.error(e);
  process.exit(1);
});
