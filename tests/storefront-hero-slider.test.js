// tests/storefront-hero-slider.test.js — Phase 11: the storefront hero slider.
// Static markup / CSS / admin-wiring checks plus behaviour of shop-home.js
// (normalization, markup, escaping, autoplay, arrows, dots, swipe, keyboard,
// pause rules, reduced motion, single-slide and fallback cases) against a
// minimal DOM stub. Run with: node tests/storefront-hero-slider.test.js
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
var siteDir = path.join(rootDir, 'site');
function read(rel) { return fs.readFileSync(path.join(rootDir, rel), 'utf8'); }

/* ------------------------------------------------------------ static files */
var indexHtml = read('site/_shells/index.html');
var shopCss = read('site/shop/shop.css');
var screensJs = read('site/screens.js');
var dbJs = read('site/db.js');
var swJs = read('site/sw.js');
var migration = read('migrations/015_storefront_hero_slides.sql');
var migrationDown = read('migrations/015_storefront_hero_slides_down.sql');
var setupSql = read('setup.sql');

ok('index: hero slider container', /<section[^>]*id="shop-hero"[^>]*aria-roledescription="carousel"/.test(indexHtml));
ok('index: slides host', /id="shop-hero-slides"/.test(indexHtml));
ok('index: prev/next arrow buttons', /id="shop-hero-prev"[^>]*aria-label="اسلاید قبلی"[^>]*hidden/.test(indexHtml) &&
  /id="shop-hero-next"[^>]*aria-label="اسلاید بعدی"[^>]*hidden/.test(indexHtml));
ok('index: arrow icons use shop icon hook', /data-shop-icon="chevron-start"/.test(indexHtml) &&
  /data-shop-icon="chevron-end"/.test(indexHtml));
ok('index: dots host hidden by default', /id="shop-hero-dots"[^>]*hidden/.test(indexHtml));
ok('index: logo fallback keeps legacy hooks', /id="shop-hero-img"[^>]*dium-tache-stacked\.svg/.test(indexHtml) &&
  /id="shop-hero-mobile-src"[^>]*dium-tache-stacked\.svg/.test(indexHtml));
ok('index: fallback CTA kept', /shop-hero__cta[^>]*href="\/shop"[^>]*data-i18n="heroCta"/.test(indexHtml));
ok('index: shop-home.js is loaded', /<script src="\/shop\/shop-home\.js"><\/script>/.test(indexHtml));

ok('css: slider rules inside @layer screens', (function () {
  var at = shopCss.indexOf('@layer screens');
  var hero = shopCss.indexOf('.shop-hero__slide', at);
  return at >= 0 && hero > at;
})());
ok('css: subtle transition + active slide', /\.shop-hero__slide\s*\{[\s\S]*?opacity:\s*0[\s\S]*?transition:\s*opacity/.test(shopCss) &&
  /\.shop-hero__slide\.is-active\s*\{[\s\S]*?opacity:\s*1/.test(shopCss));
ok('css: 44px arrow + dot targets', /\.shop-hero__nav\s*\{[\s\S]*?inline-size:\s*44px;[\s\S]*?block-size:\s*44px/.test(shopCss) &&
  /\.shop-hero__dot\s*\{[\s\S]*?inline-size:\s*44px;[\s\S]*?block-size:\s*44px/.test(shopCss));
ok('css: touch-action pan-y for swipe', /\.shop-hero\s*\{[\s\S]*?touch-action:\s*pan-y/.test(shopCss));
ok('css: reduced motion disables hero transitions', /\.shop-hero__slide,\s*\.shop-hero__nav,\s*\.shop-hero__dot-mark\s*\{[\s\S]*?transition:\s*none\s*!important/.test(shopCss));
ok('css: print hides slider controls', /\.shop-hero__nav,\s*\.shop-hero__dots\s*\{\s*display:\s*none\s*!important/.test(shopCss));

ok('db: interval default 5', /storefront_hero_interval:\s*5/.test(dbJs));
ok('db: admin RPC wrappers', ['admin_hero_slides', 'save_hero_slide', 'delete_hero_slide', 'set_hero_slide_enabled', 'reorder_hero_slides']
  .every(function (rpc) { return dbJs.indexOf("'" + rpc + "'") >= 0; }));
ok('admin: slide manager heading + form', screensJs.indexOf('اسلایدهای هیرو فروشگاه') >= 0 &&
  screensJs.indexOf('openHeroForm') >= 0 && screensJs.indexOf('paintHeroList') >= 0);
ok('admin: uses the slide RPC wrappers', ['DB.heroSlides', 'DB.saveHeroSlide', 'DB.deleteHeroSlide',
  'DB.setHeroSlideEnabled', 'DB.reorderHeroSlides'].every(function (fn) { return screensJs.indexOf(fn) >= 0; }));
ok('admin: interval field saves storefront_hero_interval', screensJs.indexOf("DB.setSetting('storefront_hero_interval'") >= 0);
ok('admin: legacy hero settings save removed from settings screen', screensJs.indexOf("DB.setSetting('storefront_hero_desktop'") < 0 &&
  screensJs.indexOf("DB.setSetting('storefront_hero_mobile'") < 0);

ok('sw: cache bumped to dium-v39', /CACHE = 'dium-v41'/.test(swJs));

ok('migration: table, policy, grants, seed', /create table if not exists public\.storefront_hero_slides/.test(migration) &&
  /enable row level security/.test(migration) && /grant select on public\.storefront_hero_slides to authenticated/.test(migration) &&
  /storefront_hero_interval/.test(migration));
ok('migration: admin RPCs granted only to authenticated', ['admin_hero_slides', 'save_hero_slide', 'delete_hero_slide',
  'set_hero_slide_enabled', 'reorder_hero_slides'].every(function (fn) {
    return migration.indexOf('grant execute on function public.' + fn) >= 0;
  }) && !/grant execute on function public\.admin_hero_slides\(\) to (anon|public)/.test(migration));
ok('migration: legacy hero carry-over guarded by empty table', /not exists \(select 1 from public\.storefront_hero_slides\)/.test(migration));
ok('migration: down drops RPCs/table and restores legacy settings', /drop table if exists public\.storefront_hero_slides/.test(migrationDown) &&
  /delete from public\.settings where key = 'storefront_hero_interval'/.test(migrationDown) &&
  migrationDown.indexOf("elsif p_key = 'storefront_hero_interval'") < 0 &&
  migrationDown.indexOf("'hero_slides'") < 0 &&
  migrationDown.indexOf("'hero_interval'") < 0);
ok('setup.sql mirrors the migration functions', ['storefront_home()', 'admin_hero_slides()', 'save_hero_slide(',
  'delete_hero_slide(', 'set_hero_slide_enabled(', 'reorder_hero_slides('].every(function (sig) {
    return setupSql.indexOf('create or replace function public.' + sig) >= 0;
  }));
ok('setup.sql mirrors table + interval setting', /create table if not exists public\.storefront_hero_slides/.test(setupSql) &&
  /values \('storefront_hero_interval', '5'\)/.test(setupSql));

var shotsJs = read('tools/ui-shots.mjs');
ok('ui-shots fixtures provide hero slides + interval', /hero_slides:\s*HERO_SLIDES/.test(shotsJs) &&
  /hero_interval:\s*5/.test(shotsJs));

/* ------------------------------------------------------------ shop-home.js */
var esc = function (s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
};

function parseAttrs(source) {
  var out = {};
  var re = /([^\s"'=<>\/]+)(?:="([^"]*)")?/g;
  var m;
  while ((m = re.exec(source))) {
    var name = m[1];
    if (name === '/') continue;
    out[name] = m[2] === undefined ? '' : m[2];
  }
  return out;
}
function decode(s) {
  return String(s == null ? '' : s)
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function makeNode(attrs) {
  attrs = attrs || {};
  var classes = {};
  if (attrs.class) attrs.class.split(/\s+/).forEach(function (c) { if (c) classes[c] = true; });
  var handlers = {};
  var node = {
    attrs: attrs,
    handlers: handlers,
    classList: {
      add: function (c) { classes[c] = true; },
      remove: function (c) { delete classes[c]; },
      toggle: function (c, on) { if (on === undefined) on = !classes[c]; if (on) classes[c] = true; else delete classes[c]; },
      contains: function (c) { return !!classes[c]; }
    },
    getAttribute: function (k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? decode(attrs[k]) : null; },
    setAttribute: function (k, v) { attrs[k] = String(v); },
    removeAttribute: function (k) { delete attrs[k]; },
    addEventListener: function (type, fn, opts) { (handlers[type] = handlers[type] || []).push({ fn: fn, once: !!(opts && opts.once) }); },
    fire: function (type, ev) {
      var list = (handlers[type] || []).slice();
      list.forEach(function (h) {
        if (h.once) {
          var idx = handlers[type].indexOf(h);
          if (idx >= 0) handlers[type].splice(idx, 1);
        }
        h.fn(ev || {});
      });
    }
  };
  return node;
}
function parseSlideChunk(chunk) {
  var gt = chunk.indexOf('>');
  var open = 'div class="shop-hero__slide' + chunk.slice(0, gt);
  var attrs = parseAttrs(open.replace(/^div\s*/, ''));
  var slide = makeNode(attrs);
  slide.attrs['data-hero-slide'] = '';
  var ctaM = chunk.match(/<a class="[^"]*shop-hero__cta"([^>]*)>/);
  slide._cta = ctaM ? makeNode(parseAttrs(ctaM[1])) : null;
  var srcM = chunk.match(/<source([^>]*)>/);
  slide._source = srcM ? makeNode(parseAttrs(srcM[1])) : null;
  var imgM = chunk.match(/<img([^>]*)>/);
  slide._img = imgM ? makeNode(parseAttrs(imgM[1])) : null;
  if (slide._img) slide._img.complete = false;
  slide.querySelector = function (sel) {
    if (sel === 'source') return slide._source;
    if (sel === 'img') return slide._img;
    if (sel === '.shop-hero__cta') return slide._cta;
    return null;
  };
  return slide;
}
function makeHost(kind) {
  var items = [];
  var host = makeNode({});
  Object.defineProperty(host, 'innerHTML', {
    get: function () { return host._html || ''; },
    set: function (v) {
      host._html = String(v);
      items = [];
      if (kind === 'slides') {
        host._html.split('<div class="shop-hero__slide').slice(1).forEach(function (chunk) {
          items.push(parseSlideChunk(chunk));
        });
      } else if (kind === 'dots') {
        var re = /<button([^>]*)>/g, m;
        while ((m = re.exec(host._html))) {
          var a = parseAttrs(m[1]);
          if (a.class && a.class.indexOf('shop-hero__dot') >= 0) items.push(makeNode(a));
        }
      }
    }
  });
  host.querySelectorAll = function (sel) {
    if (kind === 'slides' && sel === '.shop-hero__slide') return items;
    if (kind === 'dots' && sel === '.shop-hero__dot') return items;
    return [];
  };
  host.children = items;
  host._items = function () { return items; };
  return host;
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
function activeTimers(ms) {
  return timers.filter(function (t) { return !t.cleared && (ms === undefined || t.ms === ms); });
}
function fireTimer(t) { t.cleared = true; t.fn(); }

var docListeners = {};
var currentDom = null;
var documentStub = {
  readyState: 'loading',
  hidden: false,
  addEventListener: function (type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
  querySelector: function (sel) {
    if (!currentDom || sel.charAt(0) !== '#') return null;
    return currentDom.els[sel.slice(1)] || null;
  }
};
var mediaQuery = { matches: false, listeners: [], addEventListener: function (type, fn) { this.listeners.push(fn); } };

global.window = global;
global.document = documentStub;
global.location = { origin: 'http://test', pathname: '/' };
global.matchMedia = function () { return mediaQuery; };
global.ShopI18n = {
  faNum: function (n) {
    var fa = '۰۱۲۳۴۵۶۷۸۹';
    return String(n).replace(/[0-9]/g, function (d) { return fa[Number(d)]; });
  }
};
global.ShopUI = {
  esc: esc,
  setMeta: function () {},
  jsonLd: function () {},
  skeleton: function () {},
  grid: function () {},
  categoryCard: function () { return ''; },
  brandChip: function () { return ''; },
  error: function () {}
};
global.ShopDB = {
  mediaUrl: function (p) { return p ? 'https://cdn.test/' + p : ''; },
  home: function () { return Promise.resolve({}); },
  settings: function () { return Promise.resolve({}); },
  search: function () { return Promise.resolve({ items: [] }); }
};

require('../site/shop/shop-home.js');
var H = global.ShopHome;

ok('exports slider helpers', typeof H.mount === 'function' && typeof H.normalizeSlides === 'function' &&
  typeof H.slidesMarkup === 'function' && typeof H.dotsMarkup === 'function');

/* ------------------------------------------------------------ normalization */
eq('safeHref keeps internal paths', H.safeHref('/product/x'), '/product/x');
eq('safeHref keeps https', H.safeHref('https://example.com/a?b=1'), 'https://example.com/a?b=1');
eq('safeHref keeps http', H.safeHref('http://example.com/'), 'http://example.com/');
eq('safeHref rejects javascript:', H.safeHref('javascript:alert(1)'), '/shop');
eq('safeHref rejects data:', H.safeHref('data:text/html,x'), '/shop');
eq('safeHref rejects protocol-relative', H.safeHref('//evil.test/x'), '/shop');
eq('safeHref rejects whitespace', H.safeHref('/shop x'), '/shop');
eq('safeHref empty -> default', H.safeHref('  '), '/shop');

var normalized = H.normalizeSlides([
  null, 'x',
  { desktop: ' u/d.webp ', mobile: 'u/m.webp', cta_label: ' بخرید ', cta_href: '/shop' },
  { desktop: '', mobile: 'u/m2.webp' },
  { desktop: 'u/d3.webp', mobile: '', cta_label: '   ', cta_href: 'javascript:alert(1)' },
  { desktop: '  ', mobile: '' }
]);
eq('normalizeSlides filters empties and trims', normalized.length, 3);
eq('normalizeSlides first slide', normalized[0], { desktop: 'u/d.webp', mobile: 'u/m.webp', cta_label: 'بخرید', cta_href: '/shop' });
eq('normalizeSlides defaults label/href', [normalized[1].cta_label, normalized[1].cta_href], ['شروع خرید', '/shop']);
eq('normalizeSlides sanitizes bad href', normalized[2].cta_href, '/shop');
eq('normalizeSlides non-array -> empty', H.normalizeSlides(null), []);
eq('clampInterval default', H.clampInterval(undefined), 5);
eq('clampInterval empty -> 5', H.clampInterval(''), 5);
eq('clampInterval NaN -> 5', H.clampInterval('abc'), 5);
eq('clampInterval 0 stays 0', H.clampInterval(0), 0);
eq('clampInterval 12.9 -> 12', H.clampInterval(12.9), 12);
eq('clampInterval clamps 99 -> 60', H.clampInterval(99), 60);
eq('clampInterval negative -> 0', H.clampInterval(-3), 0);
eq('stepIndex wraps forward', H.stepIndex(2, 1, 3), 0);
eq('stepIndex wraps back', H.stepIndex(0, -1, 3), 2);
eq('stepIndex empty list', H.stepIndex(0, 1, 0), 0);
eq('swipeStep left -> next', H.swipeStep(-80, 5), 1);
eq('swipeStep right -> prev', H.swipeStep(80, 5), -1);
eq('swipeStep below threshold ignored', H.swipeStep(-20, 0), 0);
eq('swipeStep vertical ignored', H.swipeStep(-80, 90), 0);
eq('shouldAutoplay needs 2+ slides, interval and motion', [
  H.shouldAutoplay(1, 5, false), H.shouldAutoplay(2, 0, false),
  H.shouldAutoplay(2, 5, true), H.shouldAutoplay(2, 5, false)
], [false, false, false, true]);

/* ------------------------------------------------------------ markup */
var twoSlides = H.normalizeSlides([
  { desktop: 'u/d1.webp', mobile: 'u/m1.webp', cta_label: 'شروع <خرید>', cta_href: '/shop?a=1&b=2' },
  { desktop: 'u/d2.webp', mobile: '', cta_label: 'برندها', cta_href: 'https://example.com/x' }
]);
var slidesHtml = H.slidesMarkup(twoSlides);
ok('slides markup: two slides', (slidesHtml.match(/data-hero-slide/g) || []).length === 2);
ok('slides markup: first active/eager/high priority', /class="shop-hero__slide is-active"/.test(slidesHtml) &&
  /<img class="shop-hero__img" src="https:\/\/cdn\.test\/u\/d1\.webp"[^>]*loading="eager" fetchpriority="high"/.test(slidesHtml));
ok('slides markup: first source uses mobile srcset', /<source media="\(max-width: 767px\)" srcset="https:\/\/cdn\.test\/u\/m1\.webp">/.test(slidesHtml));
ok('slides markup: first has no aria-hidden/inert/tabindex', !/is-active" data-hero-slide[^>]*aria-hidden/.test(slidesHtml) &&
  !/shop-hero__cta" href="\/shop\?a=1&amp;b=2"[^>]*tabindex/.test(slidesHtml));
ok('slides markup: escapes label + href', slidesHtml.indexOf('شروع &lt;خرید&gt;') >= 0 &&
  slidesHtml.indexOf('href="/shop?a=1&amp;b=2"') >= 0);
ok('slides markup: second is lazy/deferred + inert', /data-src="https:\/\/cdn\.test\/u\/d2\.webp"[^>]*loading="lazy"[^>]*fetchpriority="low"/.test(slidesHtml) &&
  /data-srcset="https:\/\/cdn\.test\/u\/d2\.webp"/.test(slidesHtml) &&
  /aria-hidden="true" inert/.test(slidesHtml) && /tabindex="-1"/.test(slidesHtml));
ok('slides markup: accessible slide labels use fa digits', slidesHtml.indexOf('aria-label="اسلاید ۱ از ۲"') >= 0 &&
  slidesHtml.indexOf('aria-label="اسلاید ۲ از ۲"') >= 0);
var dotsHtml = H.dotsMarkup(twoSlides);
ok('dots: one button per slide, first current', (dotsHtml.match(/data-hero-dot=/g) || []).length === 2 &&
  /class="shop-hero__dot is-active" data-hero-dot="0" aria-label="نمایش اسلاید ۱" aria-current="true"/.test(dotsHtml) &&
  /data-hero-dot="1" aria-label="نمایش اسلاید ۲"/.test(dotsHtml));

var onlyMobile = H.slidesMarkup(H.normalizeSlides([{ mobile: 'u/only-m.webp', cta_href: '/shop' }]));
ok('slide with only a mobile image uses it for both sources', /src="https:\/\/cdn\.test\/u\/only-m\.webp"/.test(onlyMobile) &&
  /srcset="https:\/\/cdn\.test\/u\/only-m\.webp"/.test(onlyMobile));

/* ------------------------------------------------------------ DOM stub for mount */
function makeHeroDom(slideCount, reduced) {
  timers = [];
  docListeners = {};
  documentStub.hidden = false;
  mediaQuery.matches = !!reduced;
  mediaQuery.listeners = [];
  var els = {};
  var hero = makeNode({ id: 'shop-hero', class: 'shop-hero is-fallback' });
  var slidesHost = makeHost('slides');
  var dotsHost = makeHost('dots');
  dotsHost.hidden = true;
  var prev = makeNode({ id: 'shop-hero-prev', class: 'shop-hero__nav shop-hero__nav--prev', type: 'button' });
  var next = makeNode({ id: 'shop-hero-next', class: 'shop-hero__nav shop-hero__nav--next', type: 'button' });
  prev.hidden = true; next.hidden = true;
  hero.contains = function (node) { return node === hero || node === prev || node === next || node === slidesHost || node === dotsHost; };
  els['shop-hero'] = hero; els['shop-hero-slides'] = slidesHost;
  els['shop-hero-prev'] = prev; els['shop-hero-next'] = next; els['shop-hero-dots'] = dotsHost;
  currentDom = { els: els, hero: hero, slidesHost: slidesHost, dotsHost: dotsHost, prev: prev, next: next };
  return currentDom;
}
function baseSlides(n) {
  var arr = [];
  for (var i = 0; i < n; i++) {
    arr.push({ desktop: 'u/d' + (i + 1) + '.webp', mobile: 'u/m' + (i + 1) + '.webp', cta_label: 'CTA ' + (i + 1), cta_href: '/shop' });
  }
  return arr;
}
function activeSlideIndex(dom) {
  return dom.slidesHost._items().findIndex(function (s) { return s.classList.contains('is-active'); });
}

/* ------------------------------------------------------------ mount: no slides / single */
var emptyDom = makeHeroDom(0);
eq('mount with no slides returns false', H.mount([], 5), false);
eq('fallback hero keeps is-fallback', emptyDom.hero.classList.contains('is-fallback'), true);
eq('fallback controls stay hidden', [emptyDom.prev.hidden, emptyDom.next.hidden, emptyDom.dotsHost.hidden], [true, true, true]);

var oneDom = makeHeroDom(1);
eq('mount with one slide renders', H.mount(baseSlides(1), 5), true);
eq('single slide removes fallback + sets is-single', [oneDom.hero.classList.contains('is-fallback'), oneDom.hero.classList.contains('is-single')], [false, true]);
eq('single slide keeps arrows/dots hidden', [oneDom.prev.hidden, oneDom.next.hidden, oneDom.dotsHost.hidden], [true, true, true]);
eq('single slide never autoplays', activeTimers(5000).length, 0);

/* ------------------------------------------------------------ mount: multi slides */
var dom = makeHeroDom(3);
eq('mount with three slides renders', H.mount(baseSlides(3), 5), true);
eq('multi slide removes fallback, clears is-single', [dom.hero.classList.contains('is-fallback'), dom.hero.classList.contains('is-single')], [false, false]);
eq('multi slide shows arrows + dots', [dom.prev.hidden, dom.next.hidden, dom.dotsHost.hidden], [false, false, false]);
eq('initial active slide is first', activeSlideIndex(dom), 0);
var slides = dom.slidesHost._items();
eq('first slide hydrated, others deferred', [
  slides[0]._img.getAttribute('src'), slides[0]._img.getAttribute('data-src') || null,
  slides[1]._img.getAttribute('src') || null, !!slides[1]._img.getAttribute('data-src')
], ['https://cdn.test/u/d1.webp', null, null, true]);
eq('only the active slide is exposed', [
  slides[0].getAttribute('aria-hidden'), slides[1].getAttribute('aria-hidden'), slides[1].getAttribute('inert') !== null,
  slides[1]._cta.getAttribute('tabindex')
], [null, 'true', true, '-1']);

var autoTimers = activeTimers(5000);
eq('autoplay timer scheduled at interval', autoTimers.length, 1);
fireTimer(autoTimers[0]);
eq('autoplay advances to slide 2', activeSlideIndex(dom), 1);
eq('autoplay reschedules next timer', activeTimers(5000).length, 1);
eq('slide 2 hydrated when shown', slides[1]._source.attrs.srcset, 'https://cdn.test/u/m2.webp');

/* dots reflect active slide */
var dots = dom.dotsHost._items();
eq('dots mark current slide', dots.map(function (d) { return d.getAttribute('aria-current'); }), [null, 'true', null]);

/* next / prev arrow buttons */
dom.next.fire('click');
eq('next arrow advances', activeSlideIndex(dom), 2);
dom.next.fire('click');
eq('next wraps to first', activeSlideIndex(dom), 0);
dom.prev.fire('click');
eq('prev wraps to last', activeSlideIndex(dom), 2);

/* dot click */
dots[1].fire('click');
eq('dot click selects slide', activeSlideIndex(dom), 1);
eq('dot aria-current updated', dots.map(function (d) { return d.getAttribute('aria-current'); }), [null, 'true', null]);

/* keyboard (RTL: ArrowLeft -> next, ArrowRight -> prev) */
var prevented = 0;
dom.hero.fire('keydown', { key: 'ArrowLeft', preventDefault: function () { prevented++; } });
eq('ArrowLeft goes to next slide', [activeSlideIndex(dom), prevented], [2, 1]);
dom.hero.fire('keydown', { key: 'ArrowRight', preventDefault: function () {} });
eq('ArrowRight goes to previous slide', activeSlideIndex(dom), 1);
dom.hero.fire('keydown', { key: 'Tab' });
eq('other keys are ignored', activeSlideIndex(dom), 1);

/* hover / focus pause */
dom.hero.fire('pointerenter', { pointerType: 'mouse' });
eq('mouse hover pauses autoplay', activeTimers(5000).length, 0);
dom.hero.fire('pointerleave', { pointerType: 'mouse' });
eq('mouse leave resumes autoplay', activeTimers(5000).length, 1);
dom.hero.fire('pointerenter', { pointerType: 'touch' });
eq('touch pointerenter does not pause like hover', activeTimers(5000).length, 1);
dom.hero.fire('focusin', {});
eq('focus inside pauses autoplay', activeTimers(5000).length, 0);
dom.hero.fire('focusout', { relatedTarget: dom.next });
eq('focus moving inside stays paused', activeTimers(5000).length, 0);
dom.hero.fire('focusout', { relatedTarget: null });
eq('focus leaving resumes autoplay', activeTimers(5000).length, 1);
documentStub.hidden = true;
docListeners.visibilitychange.forEach(function (fn) { fn(); });
eq('hidden tab pauses autoplay', activeTimers(5000).length, 0);
documentStub.hidden = false;
docListeners.visibilitychange.forEach(function (fn) { fn(); });
eq('visible tab resumes autoplay', activeTimers(5000).length, 1);

/* touch swipe */
dom.hero.fire('touchstart', { touches: [{ clientX: 300, clientY: 200 }] });
eq('touch start pauses autoplay', activeTimers(5000).length, 0);
dom.hero.fire('touchend', { changedTouches: [{ clientX: 180, clientY: 205 }] });
eq('swipe left advances', activeSlideIndex(dom), 2);
eq('touch end resumes autoplay', activeTimers(5000).length, 1);
dom.hero.fire('touchstart', { touches: [{ clientX: 100, clientY: 200 }] });
dom.hero.fire('touchend', { changedTouches: [{ clientX: 230, clientY: 205 }] });
eq('swipe right goes back', activeSlideIndex(dom), 1);
dom.hero.fire('touchstart', { touches: [{ clientX: 100, clientY: 200 }] });
dom.hero.fire('touchend', { changedTouches: [{ clientX: 100, clientY: 320 }] });
eq('vertical swipe ignored', activeSlideIndex(dom), 1);
dom.hero.fire('touchcancel', {});
eq('touch cancel resumes autoplay', activeTimers(5000).length, 1);

/* deferred warm-up after first image load */
var warmTimer = activeTimers(2500)[0];
ok('warm-up timer scheduled for remaining slides', !!warmTimer);
fireTimer(warmTimer);
eq('remaining slides hydrated after warm-up', !!slides[2]._img.getAttribute('src') && !!slides[2]._source.getAttribute('srcset'), true);

/* interval 0 = no autoplay */
var noAuto = makeHeroDom(2);
H.mount(baseSlides(2), 0);
eq('interval 0 disables autoplay', activeTimers(5000).length, 0);
noAuto.next.fire('click');
eq('manual navigation still works with interval 0', activeSlideIndex(noAuto), 1);

/* reduced motion = no autoplay, reacts to media query change */
var reducedDom = makeHeroDom(2, true);
H.mount(baseSlides(2), 5);
eq('reduced motion disables autoplay', activeTimers(5000).length, 0);
mediaQuery.matches = false;
mediaQuery.listeners.forEach(function (fn) { fn(); });
eq('turning reduced motion off starts autoplay', activeTimers(5000).length, 1);
mediaQuery.matches = true;
mediaQuery.listeners.forEach(function (fn) { fn(); });
eq('turning reduced motion on pauses autoplay', activeTimers(5000).length, 0);

/* no mobile image: source falls back to desktop */
var desktopOnlyDom = makeHeroDom(1);
H.mount([{ desktop: 'u/d.webp', cta_label: 'x', cta_href: '/shop' }], 5);
var dOnly = desktopOnlyDom.slidesHost._items()[0];
eq('desktop-only slide source falls back to desktop', dOnly._source.attrs.srcset, 'https://cdn.test/u/d.webp');

console.log('\n' + passed + ' checks passed');
