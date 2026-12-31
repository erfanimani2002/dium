// tests/storefront-product-card.test.js — Phase 10: the rebuilt product card
// component (shop-ui.js `card`, `grid`, `skeleton`, `wireCardAdd`). Pure
// markup + delegated-click behaviour against a minimal DOM stub.
// Run with: node tests/storefront-product-card.test.js
var assert = require('assert');

var passed = 0;
function eq(label, actual, expected) {
  assert.deepStrictEqual(actual, expected, label + ' — got ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(expected));
  passed++;
  console.log('  PASS  ' + label);
}
function ok(label, value) { eq(label, !!value, true); }

/* ------------------------------------------------------------ DOM stubs */
var docListeners = {};
var notice = { textContent: '', hidden: true };
var documentStub = {
  readyState: 'complete',
  addEventListener: function (type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
  getElementById: function (id) { return id === 'shop-notice' ? notice : null; },
  querySelector: function () { return null; },
  querySelectorAll: function () { return []; }
};
global.window = global;
global.document = documentStub;
global.location = { origin: 'http://test', pathname: '/shop' };
global.ShopI18n = {
  money: function (n) { return 'M' + n; },
  faNum: function (n) { return String(n); },
  t: function (k, fallback) { return fallback || k; }
};
global.ShopIcons = {
  svg: function (name) { return '<svg data-icon="' + name + '"></svg>'; }
};
global.ShopDB = {
  photoUrl: function (p) { return p ? '/img/' + p : ''; },
  mediaUrl: function (p) { return p ? '/media/' + p : ''; }
};
var paintCount = 0;
global.ShopWishlist = { paint: function () { paintCount++; } };
var addedLines = [];
global.ShopCart = { add: function (line) { addedLines.push(line); } };

require('../site/shop/shop-ui.js');
var U = global.ShopUI;

ok('exports card/grid/skeleton', typeof U.card === 'function' && typeof U.grid === 'function' && typeof U.skeleton === 'function');

/* ------------------------------------------------------------ card markup */
var item = {
  id: 'p1', slug: 'lip gloss', name: 'رژ <لب>', brand: 'دیوم & کو',
  price: 890000, compare_at: 1100000, available: true, image: 'one.webp', discount_pct: 19
};
var html = U.card(item);

ok('article root', /^<article class="shop-card">/.test(html));
ok('stage present', html.indexOf('<div class="shop-card__stage">') >= 0);
ok('square photo link is aria-hidden + untabbable', /<a class="shop-card__photo" href="\/product\/lip%20gloss" tabindex="-1" aria-hidden="true">/.test(html));
ok('main image uses photoUrl with contextual product+brand alt',
  html.indexOf('<img src="/img/one.webp" alt="رژ &lt;لب&gt; دیوم &amp; کو"') >= 0);
ok('lazy image attributes', /loading="lazy" width="400" height="400" decoding="async"/.test(html));
ok('discount marker', html.indexOf('<span class="shop-card__discount">٪19</span>') >= 0);
ok('wishlist hook attrs', html.indexOf('class="shop-card__wish" data-wish="p1"') >= 0 &&
  html.indexOf('data-wish-slug="lip gloss"') >= 0 &&
  html.indexOf('data-wish-name="رژ &lt;لب&gt;"') >= 0 &&
  html.indexOf('data-wish-price="890000"') >= 0 &&
  html.indexOf('data-wish-image="one.webp"') >= 0);
ok('wishlist aria', html.indexOf('aria-label="افزودن به علاقه‌مندی‌ها" aria-pressed="false"') >= 0);
ok('wishlist heart icon', html.indexOf('<svg data-icon="heart"></svg>') >= 0);
ok('accessible name link', html.indexOf('<h3 class="shop-card__name"><a class="shop-card__name-link" href="/product/lip%20gloss">رژ &lt;لب&gt;</a></h3>') >= 0);
ok('brand escaped', html.indexOf('<span class="shop-card__brand">دیوم &amp; کو</span>') >= 0);
ok('in-stock pill', html.indexOf('<span class="shop-card__stock shop-pill shop-pill--in">موجود</span>') >= 0);
ok('price now', html.indexOf('<b class="shop-price__now">M890000</b>') >= 0);
ok('compare price', html.indexOf('<span class="shop-price__was">M1100000</span>') >= 0);
ok('add-to-cart hooks', html.indexOf('class="shop-card__add" data-add-cart="p1"') >= 0 &&
  html.indexOf('data-add-slug="lip gloss"') >= 0 &&
  html.indexOf('data-add-name="رژ &lt;لب&gt;"') >= 0 &&
  html.indexOf('data-add-price="890000"') >= 0 &&
  html.indexOf('data-add-image="one.webp"') >= 0);
ok('add button enabled with label + icon', html.indexOf(' aria-label="افزودن به سبد خرید"><span class="shop-card__add-icon" aria-hidden="true"><svg data-icon="cart"></svg></span><span class="shop-card__add-label">افزودن به سبد</span>') >= 0);
ok('no disabled attrs when available', html.indexOf('disabled') < 0);
ok('no placeholder when image exists', html.indexOf('shop-card__placeholder') < 0);

var plain = U.card({ id: 'p2', slug: 'plain', name: 'کرم', brand: 'گلو', price: 640000, available: true, image: 'two.webp', discount_pct: 0 });
ok('no discount badge when no discount', plain.indexOf('shop-card__discount') < 0);
ok('no compare price when compare_at empty', plain.indexOf('shop-price__was') < 0);

var out = U.card({ id: 'p4', slug: 'out', name: 'پالت', brand: 'دیوم', price: 380000, available: false, image: '' });
ok('out card modifier', /^<article class="shop-card shop-card--out">/.test(out));
ok('out placeholder mark', out.indexOf('<span class="shop-card__placeholder" aria-hidden="true"><img src="/assets/logos/dium-tache-icon.svg"') >= 0);
ok('out stock pill', out.indexOf('shop-card__stock shop-pill shop-pill--out">ناموجود</span>') >= 0);
ok('out add disabled', out.indexOf('class="shop-card__add is-out" data-add-cart="p4"') >= 0 && out.indexOf(' disabled aria-disabled="true"') >= 0);
ok('out add label', out.indexOf('aria-label="ناموجود"><span class="shop-card__add-icon" aria-hidden="true"><svg data-icon="cart"></svg></span><span class="shop-card__add-label">ناموجود</span>') >= 0);

var noAvail = U.card({ id: 'p9', slug: 'x', name: 'x', price: 1000, image: '' });
ok('unknown availability shows no stock pill', noAvail.indexOf('shop-card__stock') < 0);
ok('unknown availability keeps add enabled', noAvail.indexOf('data-add-cart="p9"') >= 0 && noAvail.indexOf(' disabled') < 0);

/* ------------------------------------------------------------ wishlist mode */
var wl = U.card({ product_id: 'p5', slug: 'perf', name: 'عطر', price: 760000, image: 'oil.svg' }, { wishlist: true });
ok('wishlist card root', /^<article class="shop-card">/.test(wl));
ok('wishlist remove button active', wl.indexOf('class="shop-card__wish is-active" data-wish-remove="p5" aria-label="حذف از علاقه‌مندی‌ها" aria-pressed="true"') >= 0);
ok('wishlist add uses data-wish-add', wl.indexOf('class="shop-card__add" data-wish-add="p5"') >= 0 && wl.indexOf('data-add-cart') < 0);
ok('wishlist add enabled + label', wl.indexOf('aria-label="افزودن به سبد خرید"') >= 0 && wl.indexOf('افزودن به سبد</span>') >= 0);
ok('wishlist omits brand/stock meta', wl.indexOf('shop-card__meta') < 0 && wl.indexOf('shop-card__stock') < 0 && wl.indexOf('shop-card__brand') < 0);
ok('wishlist photo', wl.indexOf('<img src="/img/oil.svg"') >= 0);

/* ------------------------------------------------------------ grid + skeleton */
var host = { innerHTML: '' };
paintCount = 0;
U.grid([item, plain], host);
ok('grid renders one article per item', (host.innerHTML.match(/<article class="shop-card/g) || []).length === 2);
eq('grid repaints wishlist hearts', paintCount, 1);
U.grid([], host);
ok('empty grid shows empty state', host.innerHTML.indexOf('shop-empty') >= 0 && host.innerHTML.indexOf('محصولی برای نمایش نیست') >= 0);

U.skeleton(host, 4);
ok('skeleton count', (host.innerHTML.match(/shop-card--skeleton/g) || []).length === 4);
ok('skeleton stage + action bars', host.innerHTML.indexOf('<span class="shop-card__stage skeleton"></span>') >= 0 && host.innerHTML.indexOf('<span class="shop-card__actions"><span class="skeleton skeleton--line"></span></span>') >= 0);
ok('skeleton is aria-hidden', host.innerHTML.indexOf('aria-hidden="true"') >= 0);

/* ------------------------------------------------------------ add-to-cart feedback */
function makeBtn() {
  var iconEl = { innerHTML: '<svg data-icon="cart"></svg>' };
  var labelEl = { textContent: 'افزودن به سبد' };
  var classSet = {};
  var btn = {
    disabled: false,
    attrs: {
      'data-add-cart': 'p9', 'data-add-slug': 's', 'data-add-name': 'N',
      'data-add-price': '1200', 'data-add-image': 'i'
    },
    classList: {
      add: function (c) { classSet[c] = true; },
      remove: function (c) { delete classSet[c]; },
      contains: function (c) { return !!classSet[c]; }
    },
    getAttribute: function (k) { return btn.attrs[k]; },
    querySelector: function (sel) {
      if (sel === '.shop-card__add-icon') return iconEl;
      if (sel === '.shop-card__add-label') return labelEl;
      return null;
    },
    _icon: iconEl,
    _label: labelEl
  };
  return btn;
}

var timers = [];
var realSetTimeout = global.setTimeout;
global.setTimeout = function (fn, ms) { timers.push({ fn: fn, ms: ms }); return timers.length; };
try {
  var btn = makeBtn();
  var prevented = 0, stopped = 0;
  var clickEvent = {
    target: { closest: function (sel) { return sel === '[data-add-cart]' ? btn : null; } },
    preventDefault: function () { prevented++; },
    stopPropagation: function () { stopped++; }
  };
  (docListeners.click || []).forEach(function (fn) { fn(clickEvent); });
  eq('click prevented + stopped', [prevented, stopped], [1, 1]);
  eq('cart line added', addedLines.length, 1);
  eq('cart line fields', {
    product_id: addedLines[0].product_id, variant_id: addedLines[0].variant_id,
    slug: addedLines[0].slug, name: addedLines[0].name, price: addedLines[0].price,
    image: addedLines[0].image, qty: addedLines[0].qty
  }, { product_id: 'p9', variant_id: null, slug: 's', name: 'N', price: 1200, image: 'i', qty: 1 });
  ok('button enters added state', btn.classList.contains('is-added'));
  eq('icon switches to check', btn._icon.innerHTML, '<svg data-icon="check"></svg>');
  eq('label switches to added', btn._label.textContent, 'اضافه شد');
  eq('toast text', notice.textContent, 'به سبد خرید اضافه شد');
  eq('toast shown', notice.hidden, false);
  var restore = timers.filter(function (t) { return t.ms === 1300; }).pop();
  ok('restore timer scheduled', !!restore);
  restore.fn();
  ok('added state cleared', !btn.classList.contains('is-added'));
  eq('icon restored', btn._icon.innerHTML, '<svg data-icon="cart"></svg>');
  eq('label restored', btn._label.textContent, 'افزودن به سبد');

  var before = addedLines.length;
  var disabledBtn = makeBtn();
  disabledBtn.disabled = true;
  (docListeners.click || []).forEach(function (fn) {
    fn({ target: { closest: function (sel) { return sel === '[data-add-cart]' ? disabledBtn : null; } }, preventDefault: function () {}, stopPropagation: function () {} });
  });
  eq('disabled add button ignored', addedLines.length, before);
} finally {
  global.setTimeout = realSetTimeout;
}

console.log('\n' + passed + ' product card checks passed');
