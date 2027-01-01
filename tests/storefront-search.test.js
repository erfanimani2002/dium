// tests/storefront-search.test.js — Phase 12: live search suggestions.
// Static markup / CSS / SQL mirror checks plus behaviour of shop-search.js
// (folding, highlighting, markup, debounce, stale responses, cache, keyboard
// navigation, click/outside click, empty and error states) against a minimal
// DOM stub. Run with: node tests/storefront-search.test.js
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

/* ------------------------------------------------------------ static files */
var shells = [
  'site/_shells/index.html', 'site/_shells/shop.html', 'site/_shells/product.html', 'site/_shells/brand.html', 'site/_shells/brands.html',
  'site/_shells/category.html', 'site/cart.html', 'site/wishlist.html', 'site/checkout.html',
  'site/order.html', 'site/order/success.html',
  'site/contact.html', 'site/terms.html', 'site/privacy.html', 'site/shipping-returns.html',
  'site/_shells/faq.html'
];
var shellSrc = shells.map(function (f) { return { file: f, html: read(f) }; });
ok('all 16 shells load shop-search.js before shop.js', shellSrc.every(function (s) {
  var a = s.html.indexOf('/shop/shop-search.js');
  var b = s.html.indexOf('/shop/shop.js');
  return a >= 0 && b > a;
}));
ok('all 16 shells keep the #shop-suggest host', shellSrc.every(function (s) {
  return /id="shop-suggest"[^>]*hidden/.test(s.html);
}));

var shopJs = read('site/shop/shop.js');
var dataJs = read('site/shop/shop-data.js');
var i18nJs = read('site/shop/shop-i18n.js');
var catalogJs = read('site/shop/shop-catalog.js');
var shopCss = read('site/shop/shop.css');
var swJs = read('site/sw.js');
var mig = read('migrations/016_storefront_search_suggest.sql');
var migDown = read('migrations/016_storefront_search_suggest_down.sql');
var setupSql = read('setup.sql');
var privSql = read('tests/privileges.sql');

ok('shop.js attaches ShopSearch on boot', /if \(root\.ShopSearch\) root\.ShopSearch\.attach\(\)/.test(shopJs));
ok('shop-data exposes suggest RPC', /storefront_search_suggest/.test(dataJs) && /suggest:\s*function/.test(dataJs));
ok('i18n has suggestion strings', ['searchSuggestLabel', 'searchEmpty', 'searchEmptyHint', 'searchAll', 'searchLoading', 'searchError', 'searchResults']
  .every(function (k) { return i18nJs.indexOf(k + ':') >= 0; }));
ok('catalog no longer wires its own suggestions', catalogJs.indexOf('wireSuggestions') < 0 &&
  catalogJs.indexOf('shop-suggest__item') < 0 && catalogJs.indexOf('storefront_search_suggest') < 0);

ok('css: suggestion rules inside @layer screens', (function () {
  var at = shopCss.indexOf('@layer screens');
  return at >= 0 && shopCss.indexOf('.shop-suggest {', at) > at &&
    shopCss.indexOf('.shop-suggest__all {', at) > at && shopCss.indexOf('.shop-suggest__empty {', at) > at;
})());
ok('css: highlight mark styling', /\.shop-suggest mark\s*\{[\s\S]*?background:/.test(shopCss));
ok('css: 44px touch targets + scroll containment', /\.shop-suggest__item\s*\{[\s\S]*?min-block-size:\s*56px/.test(shopCss) &&
  /\.shop-suggest__all\s*\{[\s\S]*?min-block-size:\s*44px/.test(shopCss) &&
  /\.shop-suggest\s*\{[\s\S]*?overscroll-behavior:\s*contain/.test(shopCss));
ok('css: reduced motion disables suggestion animation', /\.shop-suggest,\s*\.shop-suggest__spinner/.test(shopCss));
ok('css: forced colors + print gate', /\.shop-suggest\s*\{\s*border:\s*1px solid CanvasText/.test(shopCss) &&
  /\.shop-suggest\s*\{\s*display:\s*none\s*!important/.test(shopCss));

ok('sw: cache bumped to dium-v39', /CACHE = 'dium-v41'/.test(swJs));

ok('migration: helpers + suggest RPC + full search redefinition', ['search_fold(', 'search_tokens(',
  'search_levenshtein(', 'search_tokens_match(', 'storefront_search_suggest(',
  'storefront_search('].every(function (sig) {
    return mig.indexOf('create or replace function public.' + sig) >= 0;
  }));
ok('migration: helpers revoked, suggest granted to public roles', ['search_fold(text)', 'search_tokens(text)',
  'search_levenshtein(text, text)', 'search_tokens_match(text, text)'].every(function (sig) {
    return mig.indexOf('revoke all on function public.' + sig + ' from public, anon, authenticated, service_role;') >= 0;
  }) && /grant execute on function public\.storefront_search_suggest\(text, integer\) to anon, authenticated, service_role;/.test(mig));
ok('migration: full search uses the shared haystack + token matcher', /public\.search_tokens_match\(public\.search_fold\(p_query\)/.test(mig) &&
  /cat_text/.test(mig) && /brand_effective_slug/.test(mig));
ok('migration: down drops suggest/helpers and restores brand_name_key search', (function () {
  var at = migDown.indexOf('create or replace function public.storefront_search(');
  var body = migDown.slice(at, migDown.indexOf('revoke all on function public.storefront_search', at));
  return /drop function if exists public\.storefront_search_suggest\(text, integer\)/.test(migDown) &&
    /drop function if exists public\.search_fold\(text\)/.test(migDown) &&
    at >= 0 && body.indexOf('brand_name_key(p_query)') >= 0 &&
    body.indexOf('brand_name_key(v.name') >= 0 && body.indexOf('search_tokens_match') < 0 &&
    body.indexOf('search_fold') < 0 && body.indexOf('cat_text') < 0 &&
    /brand_effective_slug/.test(body);
})());
ok('setup.sql mirrors helpers + suggest + new full search', ['search_fold(', 'search_tokens(',
  'search_levenshtein(', 'search_tokens_match(', 'storefront_search_suggest(',
  'storefront_search('].every(function (sig) {
    return setupSql.indexOf('create or replace function public.' + sig) >= 0;
  }) && setupSql.indexOf('20. storefront search suggestions') >= 0);
ok('setup.sql: storefront_search matches migration body', (function () {
  function body(src, marker, endMarker) {
    var a = src.indexOf('create or replace function public.' + marker);
    var b = src.indexOf(endMarker, a);
    return a >= 0 && b > a ? norm(src.slice(a, b)).replace(/\s+/g, ' ').trim() : null;
  }
  var left = body(mig, 'storefront_search(', '-- ---------------------------------------------------------------- grants');
  var right = body(setupSql, 'storefront_search(', '-- --------------------------------------------- 6. storage');
  return !!left && left === right;
})());
ok('privileges: suggest listed for anon/authenticated/service_role', (privSql.match(/'storefront_search_suggest\(text,integer\)'/g) || []).length === 3);
ok('privileges: helpers are not in the allowlist', privSql.indexOf('search_fold(') < 0 && privSql.indexOf('search_levenshtein(') < 0);

/* ------------------------------------------------------------ shop-search.js */
var esc = function (s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
};
function decode(s) {
  return String(s == null ? '' : s)
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function stripTags(s) {
  return decode(String(s).replace(/<[^>]*>/g, ''));
}

var timers = [];
var timerSeq = 0;
global.setTimeout = function (fn, ms) {
  var t = { id: ++timerSeq, fn: fn, ms: ms, cleared: false };
  timers.push(t);
  return t.id;
};
global.clearTimeout = function (id) {
  timers.forEach(function (t) { if (t.id === id) t.cleared = true; });
};
function liveTimers() { return timers.filter(function (t) { return !t.cleared; }); }
function fireTimer(t) { t.cleared = true; t.fn(); }

var docListeners = {};
var currentDom = null;
var documentStub = {
  addEventListener: function (type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
  querySelector: function (sel) {
    if (!currentDom || sel.charAt(0) !== '#') return null;
    return currentDom.els[sel.slice(1)] || null;
  },
  createElement: function (tag) {
    var node = { tagName: String(tag).toUpperCase(), attrs: {}, className: '', textContent: '' };
    node.setAttribute = function (k, v) { node.attrs[k] = String(v); };
    node.getAttribute = function (k) { return Object.prototype.hasOwnProperty.call(node.attrs, k) ? node.attrs[k] : null; };
    return node;
  }
};
global.window = global;
global.document = documentStub;
global.location = { origin: 'http://test', pathname: '/', href: 'http://test/' };

var suggestCalls = [];
var suggestHandler = function () { return Promise.resolve({ query: '', total: 0, items: [] }); };
global.ShopI18n = {
  t: function (key, fallback) { return fallback || key; },
  faNum: function (n) {
    var fa = '۰۱۲۳۴۵۶۷۸۹';
    return String(n).replace(/[0-9]/g, function (d) { return fa[Number(d)]; });
  }
};
global.ShopUI = {
  esc: esc,
  price: function (n) { return String(n) + ' تومان'; },
  fa: function (n) { var fa = '۰۱۲۳۴۵۶۷۸۹'; return String(n).replace(/[0-9]/g, function (d) { return fa[Number(d)]; }); },
  discountPct: function (item) {
    if (item.discount_pct != null) return Number(item.discount_pct) || 0;
    return item.compare_at > item.price ? Math.round((item.compare_at - item.price) * 100 / item.compare_at) : 0;
  }
};
global.ShopIcons = { svg: function (name) { return '<svg data-icon="' + name + '"></svg>'; } };
global.ShopDB = {
  photoUrl: function (p) { return p ? 'https://cdn.test/' + p : ''; },
  suggest: function (q, limit) {
    suggestCalls.push({ q: q, limit: limit });
    return suggestHandler(q, limit);
  }
};

require('../site/shop/shop-search.js');
var S = global.ShopSearch;

ok('exports helpers', typeof S.attach === 'function' && typeof S.markup === 'function' &&
  typeof S.highlight === 'function' && typeof S.fold === 'function' && typeof S.highlightRanges === 'function');

/* ------------------------------------------------------------ folding + highlight */
eq('fold maps Arabic kaf', S.fold('كرم'), 'کرم');
eq('fold maps Arabic yeh / alef maksura', S.fold('علي') + S.fold('مصطفى'), 'علیمصطفی');
eq('fold maps alef hamza forms', S.fold('أإآ'), 'ااا');
eq('fold maps ta marbuta + heh with hamza', S.fold('ةۀ'), 'هه');
eq('fold maps Persian + Arabic digits', S.fold('۱۲۳ ٤٥'), '123 45');
eq('fold lowers Latin', S.fold('DIOR'), 'dior');
ok('fold preserves length', S.fold('كرِيم ۱۲').length === 'كرِيم ۱۲'.length);
eq('normalizeQuery collapses whitespace', S.normalizeQuery('  كرم   پودر '), 'کرم پودر');
eq('tokensOf splits', S.tokensOf('کرم  پودر'), ['کرم', 'پودر']);
eq('highlightRanges exact token', S.highlightRanges('کرم پودر سبک', 'کرم'), [[0, 3]]);
eq('highlightRanges multiple tokens', S.highlightRanges('کرم پودر کرم', 'کرم پودر'), [[0, 3], [4, 8]]);
eq('highlightRanges merges overlapping tokens', S.highlightRanges('کرم پودر', 'کرم رم'), [[0, 3]]);
eq('highlightRanges typo prefix fallback', S.highlightRanges('کرم پودر', 'کرن'), [[0, 2]]);
eq('highlightRanges none when unrelated', S.highlightRanges('رژ لب', 'کرم'), []);
eq('highlight escapes + marks', S.highlight('<کرم> پودر', 'کرم'), '&lt;<mark>کرم</mark>&gt; پودر');
eq('highlight escapes query-independent text', S.highlight('<img src=x>', 'zz'), '&lt;img src=x&gt;');
eq('highlight no query leaves text escaped', S.highlight('a & b', ''), 'a &amp; b');

/* ------------------------------------------------------------ markup */
var prod = {
  id: 'p1', slug: 'cream-base', name: 'کرم پودر سبک', brand: 'دیور',
  price: 500000, compare_at: 600000, available: true, image: 'x/1.webp', discount_pct: 17
};
var body = S.markup({ query: 'کرم', total: 1, items: [prod] }, 'کرم');
ok('markup: item link + option attrs', /<a class="shop-suggest__item" role="option" id="shop-suggest-opt-0" data-suggest-item data-index="0" href="\/product\/cream-base">/.test(body));
ok('markup: thumbnail image uses ShopDB.photoUrl', /<span class="shop-suggest__thumb" aria-hidden="true"><img src="https:\/\/cdn\.test\/x\/1\.webp" alt="" width="44" height="44" loading="lazy" decoding="async"><\/span>/.test(body));
ok('markup: highlighted name', body.indexOf('<span class="shop-suggest__name"><mark>کرم</mark> پودر سبک</span>') >= 0);
ok('markup: brand line', body.indexOf('<span class="shop-suggest__brand">دیور</span>') >= 0);
ok('markup: current + compare price + discount', body.indexOf('<span class="shop-suggest__price">500000 تومان</span>') >= 0 &&
  body.indexOf('<s class="shop-suggest__was">600000 تومان</s>') >= 0 &&
  body.indexOf('<span class="shop-suggest__off">٪۱۷</span>') >= 0);
ok('markup: view-all link encodes query', body.indexOf('class="shop-suggest__all" role="option" id="shop-suggest-opt-1" data-suggest-all href="/shop?q=' + encodeURIComponent('کرم') + '"') >= 0 &&
  body.indexOf('مشاهدهٔ همهٔ نتایج') >= 0);
ok('markup: no count when total equals shown', body.indexOf('shop-suggest__all-count') < 0);

var mult = S.markup({ query: 'کرم', total: 12, items: [prod, prod] }, 'کرم');
ok('markup: count shown when total exceeds items', /shop-suggest__all-count">۱۲</.test(mult));
var escHtml = S.markup({ query: 'x', total: 1, items: [{ slug: 'a"b', name: '<b>x</b>', brand: '<i>y</i>', price: 1, available: true }] }, 'x');
ok('markup: escaping in names/brands', escHtml.indexOf('href="/product/a%22b"') >= 0 &&
  escHtml.indexOf('&lt;b&gt;<mark>x</mark>&lt;/b&gt;') >= 0 &&
  escHtml.indexOf('&lt;i&gt;y&lt;/i&gt;') >= 0 && escHtml.indexOf('<b>') < 0 && escHtml.indexOf('<i>') < 0);

var unavailable = S.markup({ query: 'سرم', total: 1, items: [{ slug: 's', name: 'سرم شب', brand: '', price: 100, compare_at: null, available: false, image: '' }] }, 'سرم');
ok('markup: unavailable row marked + placeholder icon', unavailable.indexOf('<span class="shop-suggest__stock">ناموجود</span>') >= 0 &&
  unavailable.indexOf('data-icon="grid"') >= 0 && unavailable.indexOf('shop-suggest__was') < 0);

var emptyHtml = S.markup({ query: 'zzzz', total: 0, items: [] }, 'zzzz');
ok('markup: empty state text + no view-all', emptyHtml.indexOf('shop-suggest__empty') >= 0 &&
  emptyHtml.indexOf('نتیجه‌ای پیدا نشد') >= 0 && emptyHtml.indexOf('عبارت دیگری را امتحان کنید.') >= 0 &&
  emptyHtml.indexOf('data-suggest-all') < 0);
ok('markup: null result -> empty state', S.markup(null, 'x').indexOf('shop-suggest__empty') >= 0);
ok('markup: caps at 8 items', (function () {
  var nine = [];
  for (var i = 0; i < 12; i++) nine.push({ slug: 'p' + i, name: 'محصول ' + i, brand: '', price: 1, available: true });
  var html = S.markup({ total: 12, items: nine }, 'محصول');
  return (html.match(/data-suggest-item/g) || []).length === 8;
})());
ok('statusMarkup loading/error', S.statusMarkup('loading').indexOf('shop-suggest__spinner') >= 0 &&
  S.statusMarkup('loading').indexOf('در حال جست‌وجو…') >= 0 &&
  S.statusMarkup('error').indexOf('جست‌وجو ناموفق بود') >= 0);

/* ------------------------------------------------------------ DOM stub */
function parseAttrs(source) {
  var out = {};
  var re = /([^\s"'=<>\/]+)(?:="([^"]*)")?/g;
  var m;
  while ((m = re.exec(source))) {
    if (m[1] === '/') continue;
    out[m[1]] = m[2] === undefined ? '' : m[2];
  }
  return out;
}
function makeOption(attrs, nameText) {
  var classes = {};
  var option = {
    id: attrs.id || '',
    attrs: attrs,
    _nameText: nameText,
    classList: {
      toggle: function (c, on) { if (on) classes[c] = true; else delete classes[c]; },
      contains: function (c) { return !!classes[c]; }
    },
    getAttribute: function (k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? decode(attrs[k]) : null; },
    setAttribute: function (k, v) { attrs[k] = String(v); },
    removeAttribute: function (k) { delete attrs[k]; },
    hasAttribute: function (k) { return Object.prototype.hasOwnProperty.call(attrs, k); },
    querySelector: function (sel) {
      if (sel === '.shop-suggest__name') return { textContent: nameText };
      return null;
    },
    closest: function (sel) {
      if (sel.indexOf('[data-suggest-item]') >= 0 && option.hasAttribute('data-suggest-item')) return option;
      if (sel.indexOf('[data-suggest-all]') >= 0 && option.hasAttribute('data-suggest-all')) return option;
      return null;
    },
    scrollIntoView: function () { option._scrolled = true; }
  };
  return option;
}
function makeBox() {
  var box = {
    id: 'shop-suggest',
    hidden: true,
    attrs: {},
    handlers: {},
    _html: '',
    _options: [],
    get innerHTML() { return box._html; },
    set innerHTML(v) {
      box._html = String(v);
      box._options = [];
      var re = /<a\b([^>]*)>([\s\S]*?)<\/a>/g, m;
      while ((m = re.exec(box._html))) {
        var attrs = parseAttrs(m[1]);
        if (!('data-suggest-item' in attrs) && !('data-suggest-all' in attrs)) continue;
        var nameM = m[2].match(/<span class="shop-suggest__name">([\s\S]*?)<\/span>/);
        box._options.push(makeOption(attrs, nameM ? stripTags(nameM[1]) : ''));
      }
    },
    setAttribute: function (k, v) { box.attrs[k] = String(v); },
    getAttribute: function (k) { return Object.prototype.hasOwnProperty.call(box.attrs, k) ? box.attrs[k] : null; },
    querySelectorAll: function (sel) {
      if (sel === '[data-suggest-item],[data-suggest-all]') return box._options.slice();
      return [];
    },
    querySelector: function (sel) {
      return box._options.filter(function (o) { return o.classList.contains(sel.replace('.', '')); })[0] || null;
    },
    addEventListener: function (type, fn) { (box.handlers[type] = box.handlers[type] || []).push(fn); },
    fire: function (type, ev) { (box.handlers[type] || []).slice().forEach(function (fn) { fn(ev || {}); }); }
  };
  return box;
}
function makeForm(input, box) {
  var attrs = {};
  var handlers = {};
  var form = {
    attrs: attrs,
    handlers: handlers,
    appended: [],
    setAttribute: function (k, v) { attrs[k] = String(v); },
    getAttribute: function (k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
    addEventListener: function (type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
    fire: function (type, ev) { (handlers[type] || []).slice().forEach(function (fn) { fn(ev || {}); }); },
    querySelector: function (sel) { return sel === 'input[name="q"]' ? input : null; },
    contains: function (node) { return node === form || node === input || node === box; },
    appendChild: function (node) { form.appended.push(node); }
  };
  return form;
}
function makeDom() {
  timers = [];
  docListeners = {};
  suggestCalls = [];
  global.location.href = 'http://test/';
  var input = {
    attrs: {},
    value: '',
    handlers: {},
    setAttribute: function (k, v) { input.attrs[k] = String(v); },
    getAttribute: function (k) { return Object.prototype.hasOwnProperty.call(input.attrs, k) ? input.attrs[k] : null; },
    removeAttribute: function (k) { delete input.attrs[k]; },
    addEventListener: function (type, fn) { (input.handlers[type] = input.handlers[type] || []).push(fn); },
    fire: function (type, ev) {
      (input.handlers[type] || []).slice().forEach(function (fn) { fn(ev || {}); });
    }
  };
  var box = makeBox();
  var form = makeForm(input, box);
  currentDom = { els: { 'shop-search': form, 'shop-suggest': box }, form: form, input: input, box: box };
  return currentDom;
}
function typeQuery(dom, value) {
  dom.input.value = value;
  dom.input.fire('input', {});
}
function key(dom, name, extra) {
  var ev = { key: name, prevented: false, stopped: false };
  ev.preventDefault = function () { ev.prevented = true; };
  ev.stopPropagation = function () { ev.stopped = true; };
  Object.keys(extra || {}).forEach(function (k) { ev[k] = extra[k]; });
  dom.input.fire('keydown', ev);
  return ev;
}
function flush() {
  return new Promise(function (resolve) { setImmediate(resolve); });
}
function sampleResult(query) {
  return {
    query: query,
    total: 5,
    items: [
      { id: 'p1', slug: 'cream-base', name: 'کرم پودر سبک', brand: 'دیور', price: 500000, compare_at: 600000, available: true, image: 'x/1.webp', discount_pct: 17 },
      { id: 'p2', slug: 'cream-oil', name: 'کرم شب', brand: 'گلو', price: 300000, compare_at: null, available: true, image: '', discount_pct: 0 }
    ]
  };
}

(async function run() {
  documentStub.createElement = null; // skip live region for the base DOM stub

  /* -------- attach + ARIA + debounce */
  var dom = makeDom();
  var ctl = S.attach();
  ok('attach returns controller', ctl && typeof ctl.close === 'function');
  ok('attach sets combobox ARIA on input', dom.input.getAttribute('role') === 'combobox' &&
    dom.input.getAttribute('aria-autocomplete') === 'list' && dom.input.getAttribute('aria-expanded') === 'false' &&
    dom.input.getAttribute('aria-controls') === 'shop-suggest' && dom.input.getAttribute('aria-haspopup') === 'listbox');
  ok('attach marks form + listbox', dom.form.getAttribute('data-suggest-ready') === '1' &&
    dom.box.getAttribute('role') === 'listbox' && !!dom.box.getAttribute('aria-label'));
  eq('attach twice is a no-op', S.attach(), null);

  suggestHandler = function (q) { return Promise.resolve(sampleResult(q)); };
  typeQuery(dom, 'ک');
  eq('one character does not schedule a fetch', liveTimers().length, 0);
  ok('short query keeps dropdown closed', dom.box.hidden === true && dom.input.getAttribute('aria-expanded') === 'false');

  typeQuery(dom, 'کر');
  eq('two characters schedule one debounce timer', liveTimers().length, 1);
  eq('debounce delay is 200ms', liveTimers()[0].ms, 200);
  eq('no fetch before the debounce fires', suggestCalls.length, 0);
  typeQuery(dom, 'کرم');
  eq('typing again resets the debounce timer', liveTimers().length, 1);
  fireTimer(liveTimers()[0]);
  eq('debounced fetch uses trimmed query + limit', suggestCalls, [{ q: 'کرم', limit: 8 }]);
  ok('loading status shown while pending', dom.box.innerHTML.indexOf('shop-suggest__status') >= 0 &&
    dom.box.innerHTML.indexOf('در حال جست‌وجو…') >= 0 && dom.box.hidden === false);
  await flush();
  ok('suggestions rendered with options + view-all', dom.box.hidden === false &&
    dom.box._options.length === 3 && dom.box._options[2].hasAttribute('data-suggest-all') &&
    dom.box._options[0].hasAttribute('data-suggest-item'));
  ok('expanded state set after result', dom.input.getAttribute('aria-expanded') === 'true');
  ok('suggestions markup contains highlighted name + brand', dom.box.innerHTML.indexOf('<mark>کرم</mark>') >= 0 &&
    dom.box.innerHTML.indexOf('دیور') >= 0);
  eq('result total used for all-results count', dom.box.innerHTML.indexOf('shop-suggest__all-count">۵</') >= 0, true);

  /* -------- keyboard navigation */
  var ev = key(dom, 'ArrowDown');
  ok('ArrowDown prevents default + activates first option', ev.prevented === true && ctl.activeIndex() === 0 &&
    dom.box._options[0].classList.contains('is-active') && dom.box._options[0].getAttribute('aria-selected') === 'true' &&
    dom.input.getAttribute('aria-activedescendant') === 'shop-suggest-opt-0');
  key(dom, 'ArrowDown');
  ok('ArrowDown moves to second option', ctl.activeIndex() === 1 && dom.box._options[1].classList.contains('is-active') &&
    !dom.box._options[0].classList.contains('is-active'));
  key(dom, 'ArrowDown');
  ok('ArrowDown reaches view-all row', ctl.activeIndex() === 2 && dom.box._options[2].classList.contains('is-active'));
  key(dom, 'ArrowDown');
  ok('ArrowDown wraps to first option', ctl.activeIndex() === 0);
  key(dom, 'ArrowUp');
  ok('ArrowUp wraps to view-all row', ctl.activeIndex() === 2);
  key(dom, 'ArrowDown');
  key(dom, 'ArrowDown');
  var enterEv = key(dom, 'Enter');
  ok('Enter chooses active product: updates input + navigates', enterEv.prevented === true &&
    dom.input.value === 'کرم شب' && global.location.href === '/product/cream-oil' &&
    dom.box.hidden === true && dom.input.getAttribute('aria-expanded') === 'false');
  ok('closing clears active descendant', dom.input.getAttribute('aria-activedescendant') === null);

  /* -------- cache + reopen */
  var callsBefore = suggestCalls.length;
  typeQuery(dom, 'کرم');
  ok('cached query opens immediately without a new fetch', suggestCalls.length === callsBefore &&
    dom.box.hidden === false && liveTimers().length === 0);

  /* -------- view-all selection */
  key(dom, 'ArrowUp');
  var allEv = key(dom, 'Enter');
  ok('Enter on view-all navigates to /shop?q=', allEv.prevented === true &&
    global.location.href === '/shop?q=' + encodeURIComponent('کرم') && dom.input.value === 'کرم');

  /* -------- click selection */
  typeQuery(dom, 'کرم');
  var target0 = dom.box._options[0];
  var downEv = { target: target0, preventDefault: false };
  downEv.preventDefault = function () { downEv.preventDefault = true; };
  dom.box.fire('mousedown', downEv);
  ok('mousedown on an option keeps focus in input', downEv.preventDefault === true);
  var clickEv = { target: target0, preventDefault: false };
  clickEv.preventDefault = function () { clickEv.preventDefault = true; };
  dom.box.fire('click', clickEv);
  ok('click on an option selects it + updates input', clickEv.preventDefault === true &&
    dom.input.value === 'کرم پودر سبک' && global.location.href === '/product/cream-base');

  /* -------- hover */
  typeQuery(dom, 'کرم');
  dom.box.fire('mouseover', { target: dom.box._options[1] });
  ok('mouseover highlights the hovered option', ctl.activeIndex() === 1 &&
    dom.box._options[1].classList.contains('is-active'));

  /* -------- escape / tab / outside click */
  var escEv = key(dom, 'Escape');
  ok('Escape closes the open dropdown', escEv.prevented === true && escEv.stopped === true &&
    dom.box.hidden === true && dom.input.value === 'کرم');
  key(dom, 'Escape');
  eq('second Escape clears the input', dom.input.value, '');

  typeQuery(dom, 'کرم');
  ok('reopened from cache', dom.box.hidden === false);
  key(dom, 'Tab');
  ok('Tab closes the dropdown', dom.box.hidden === true);

  typeQuery(dom, 'کرم');
  (docListeners.click || []).forEach(function (fn) { fn({ target: dom.input }); });
  ok('click inside the form keeps the dropdown open', dom.box.hidden === false);
  (docListeners.click || []).forEach(function (fn) { fn({ target: { outside: true } }); });
  ok('click outside closes the dropdown', dom.box.hidden === true);

  /* -------- empty + error states */
  suggestHandler = function (q) { return Promise.resolve({ query: q, total: 0, items: [] }); };
  typeQuery(dom, 'zzzz');
  fireTimer(liveTimers()[0]);
  await flush();
  ok('empty result shows the empty state', dom.box.hidden === false &&
    dom.box.innerHTML.indexOf('shop-suggest__empty') >= 0 && dom.box.innerHTML.indexOf('نتیجه‌ای پیدا نشد') >= 0 &&
    dom.box.innerHTML.indexOf('data-suggest-all') < 0 && dom.box._options.length === 0);

  suggestHandler = function () { return Promise.reject(new Error('network')); };
  typeQuery(dom, 'xyzz');
  fireTimer(liveTimers()[0]);
  await flush();
  ok('failed request shows an error row', dom.box.innerHTML.indexOf('جست‌وجو ناموفق بود') >= 0);

  /* -------- stale response guard */
  var resolvers = [];
  suggestHandler = function (q) {
    return new Promise(function (resolve) { resolvers.push({ q: q, resolve: resolve }); });
  };
  typeQuery(dom, 'aa');
  fireTimer(liveTimers()[0]);
  typeQuery(dom, 'bb');
  fireTimer(liveTimers()[0]);
  eq('two in-flight requests tracked', resolvers.length, 2);
  resolvers[1].resolve({ query: 'bb', total: 1, items: [{ slug: 'second', name: 'محصول دوم', brand: '', price: 1, available: true }] });
  await flush();
  ok('latest response rendered', dom.box.innerHTML.indexOf('محصول دوم') >= 0);
  resolvers[0].resolve({ query: 'aa', total: 1, items: [{ slug: 'first', name: 'محصول اول', brand: '', price: 1, available: true }] });
  await flush();
  ok('stale earlier response ignored', dom.box.innerHTML.indexOf('محصول اول') < 0 &&
    dom.box.innerHTML.indexOf('محصول دوم') >= 0);

  /* -------- live region + focus reopen */
  var dom2 = makeDom();
  documentStub.createElement = function (tag) {
    var n = { tagName: String(tag).toUpperCase(), attrs: {}, className: '', textContent: '' };
    n.setAttribute = function (k, v) { n.attrs[k] = String(v); };
    n.getAttribute = function (k) { return Object.prototype.hasOwnProperty.call(n.attrs, k) ? n.attrs[k] : null; };
    return n;
  };
  suggestHandler = function (q) { return Promise.resolve(sampleResult(q)); };
  var ctl2 = S.attach();
  ok('attach appends a visually hidden live region', dom2.form.appended.length === 1 &&
    dom2.form.appended[0].className === 'shop-suggest__sr' &&
    dom2.form.appended[0].getAttribute('aria-live') === 'polite');
  typeQuery(dom2, 'کرم');
  fireTimer(liveTimers()[0]);
  await flush();
  ok('live region announces result count', dom2.form.appended[0].textContent.indexOf('۵') === 0 &&
    dom2.form.appended[0].textContent.indexOf('نتیجه') >= 0);
  ctl2.close();
  ok('close empties the box', dom2.box.hidden === true && dom2.box.innerHTML === '');
  dom2.input.fire('focus', {});
  ok('focus on a cached query reopens the dropdown', dom2.box.hidden === false &&
    dom2.box.innerHTML.indexOf('پودر سبک') >= 0);

  /* -------- missing DOM / double attach / key guard */
  documentStub.createElement = null;
  currentDom = { els: {} };
  eq('attach without the form returns null', S.attach(), null);
  var dom3 = makeDom();
  suggestHandler = function (q) { return Promise.resolve({ query: q, total: 0, items: [] }); };
  S.attach();
  typeQuery(dom3, 'کرم');
  eq('pending timer scheduled before clearing', liveTimers().length, 1);
  typeQuery(dom3, '');
  eq('clearing the input cancels pending timers', liveTimers().length, 0);

  console.log('\n' + passed + ' checks passed');
})().catch(function (e) {
  console.error(e);
  process.exit(1);
});
