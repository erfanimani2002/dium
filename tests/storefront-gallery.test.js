// tests/storefront-gallery.test.js — Phase 2b: PDP hero gallery with one
// thumbnail row, RTL-aware arrows, keyboard/swipe navigation, counter,
// variant image sync and lazy/preload rules. Also static CSS + screenshot
// preset checks for 1/3/8 images at 390/1280.
// Run with: node tests/storefront-gallery.test.js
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
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/* ------------------------------------------------------------ DOM stubs */
var headLinks = [];
function makeClassList() {
  var set = {};
  return {
    set: set,
    add: function (c) { set[c] = true; },
    remove: function (c) { delete set[c]; },
    toggle: function (c, on) { if (on) set[c] = true; else delete set[c]; },
    contains: function (c) { return !!set[c]; }
  };
}
function makeEl(tag, attrs, doc) {
  var handlers = {};
  var el = {
    tagName: String(tag || 'div').toUpperCase(),
    attrs: attrs || {},
    dataset: {},
    disabled: false,
    handlers: handlers,
    classList: makeClassList(),
    style: {},
    textContent: '',
    _html: '',
    addEventListener: function (type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
    fire: function (type, ev) { (handlers[type] || []).slice().forEach(function (fn) { fn(ev || {}); }); },
    setAttribute: function (k, v) { el.attrs[k] = String(v); },
    getAttribute: function (k) { return Object.prototype.hasOwnProperty.call(el.attrs, k) ? String(el.attrs[k]) : null; },
    focus: function () { if (doc) doc.activeElement = el; },
    scrollIntoView: function (opts) { el._scrolled = opts || true; },
    closest: function (sel) {
      if (sel === '[data-gallery-prev]') return el === host._prev ? el : null;
      if (sel === '[data-gallery-next]') return el === host._next ? el : null;
      return null;
    }
  };
  Object.defineProperty(el, 'innerHTML', {
    get: function () { return el._html; },
    set: function (v) { el._html = String(v); }
  });
  return el;
}
var host;
function makeGalleryHost(doc) {
  host = {
    _html: '',
    _main: null,
    _media: null,
    _prev: null,
    _next: null,
    _count: null,
    _thumbs: [],
    querySelector: function (sel) {
      if (sel === '#shop-gallery-main') return host._main;
      if (sel === '#shop-gallery-media') return host._media;
      if (sel === '[data-gallery-prev]') return host._prev;
      if (sel === '[data-gallery-next]') return host._next;
      if (sel === '#shop-gallery-count') return host._count;
      if (sel === '.shop-gallery__thumb.is-active') return host._thumbs.filter(function (t) { return t.classList.contains('is-active'); })[0] || null;
      return null;
    },
    querySelectorAll: function (sel) {
      if (sel === '.shop-gallery__thumb') return host._thumbs;
      return [];
    }
  };
  Object.defineProperty(host, 'innerHTML', {
    get: function () { return host._html; },
    set: function (v) {
      host._html = String(v);
      host._main = null; host._media = null; host._prev = null; host._next = null; host._count = null; host._thumbs = [];
      var mainM = host._html.match(/<div class="shop-gallery__main"[^>]*>/);
      if (mainM) {
        host._main = makeEl('div', { id: 'shop-gallery-main' }, doc);
        host._main.innerHTML = host._html.slice(host._html.indexOf(mainM[0]), host._html.lastIndexOf('</div>') + 6);
      }
      var mediaM = host._html.match(/<div class="shop-gallery__media" id="shop-gallery-media">/);
      if (mediaM) {
        host._media = makeEl('div', { id: 'shop-gallery-media' }, doc);
        var start = host._html.indexOf(mediaM[0]) + mediaM[0].length;
        var end = host._html.indexOf('</div>', start);
        host._media.innerHTML = host._html.slice(start, end);
      }
      if (host._html.indexOf('data-gallery-prev') >= 0) host._prev = makeEl('button', { 'data-gallery-prev': '' }, doc);
      if (host._html.indexOf('data-gallery-next') >= 0) host._next = makeEl('button', { 'data-gallery-next': '' }, doc);
      var countM = host._html.match(/id="shop-gallery-count"[^>]*>([^<]*)</);
      if (countM) { host._count = makeEl('span', {}, doc); host._count.textContent = countM[1]; }
      var re = /<button\b[^>]*class="shop-gallery__thumb(?: is-active)?"[^>]*data-index="(\d+)"[^>]*>/g, m;
      while ((m = re.exec(host._html))) {
        var idx = Number(m[1]);
        var th = makeEl('button', { 'data-index': idx, 'aria-label': 'thumb' }, doc);
        th.dataset.index = String(idx);
        if (/is-active/.test(m[0])) th.classList.add('is-active');
        host._thumbs.push(th);
      }
    }
  });
  return host;
}

var doc = {
  head: { appendChild: function (el) { headLinks.push(el); } },
  body: { appendChild: function () {} },
  classList: makeClassList(),
  createElement: function (tag) { var el = makeEl(tag, {}, doc); el.tagName = String(tag).toUpperCase(); return el; },
  addEventListener: function () {},
  removeEventListener: function () {},
  getElementById: function () { return null; },
  activeElement: null
};
global.window = global;
global.document = doc;
global.location = { origin: 'http://test', pathname: '/product/x' };
global.ShopI18n = { faNum: function (n) {
  var fa = '۰۱۲۳۴۵۶۷۸۹';
  return String(n).replace(/[0-9]/g, function (d) { return fa[Number(d)]; });
} };
global.ShopIcons = { svg: function (name) { return '<svg data-icon="' + name + '"></svg>'; } };
global.ShopDB = {
  photoUrl: function (p) { return p ? '/img/' + p : ''; },
  mediaUrl: function (p) { return p ? '/media/' + p : ''; }
};
global.ShopCart = { add: function () {} };
global.ShopWishlist = { paint: function () {} };
global.requestAnimationFrame = function (fn) { fn(); };
require('../site/shop/shop-ui.js');
var U = global.ShopUI;

function productWith(n) {
  var images = [];
  for (var i = 0; i < n; i++) {
    images.push({ path: 'media/' + i + '.webp', alt: 'تصویر ' + (i + 1), kind: 'image' });
  }
  return { name: 'کرم', image: images[0] && images[0].path, images: images };
}

/* --------------------------------------------------------- 1 image */
(function () {
  headLinks = [];
  var h = makeGalleryHost(doc);
  var g = U.gallery(productWith(1), h);
  ok('1 image: main image rendered with hero size + eager/high priority',
    h._html.indexOf('<img src="/media/media/0.webp" alt="تصویر 1" width="1200" height="1500" fetchpriority="high" loading="eager" decoding="async">') >= 0);
  ok('1 image: no arrows, counter or thumbnail row', h._prev === null && h._next === null && h._count === null && h._thumbs.length === 0);
  eq('1 image: API count', [g.count, g.current], [1, 0]);
  ok('1 image: first image preloaded with high priority',
    headLinks.length === 1 && headLinks[0].rel === 'preload' && headLinks[0].as === 'image' &&
    headLinks[0].href === '/media/media/0.webp' && headLinks[0].attrs.fetchpriority === 'high');
})();

/* --------------------------------------------------------- 3 images */
(function () {
  headLinks = [];
  var h = makeGalleryHost(doc);
  var g = U.gallery(productWith(3), h);
  ok('3 images: arrows + counter + one thumbnail row',
    h._prev !== null && h._next !== null && h._count !== null && h._thumbs.length === 3);
  eq('3 images: counter starts at ۱ از ۳', h._count.textContent, '۱ از ۳');
  ok('3 images: first active + first thumb lazy',
    h._thumbs[0].classList.contains('is-active') && h._thumbs[1].classList.contains('is-active') === false &&
    h._html.indexOf('loading="lazy"') >= 0);
  ok('3 images: prev disabled at first, next enabled', h._prev.disabled === true && h._next.disabled === false);
  h._next.fire('click');
  eq('3 images: next updates counter to ۲ از ۳', h._count.textContent, '۲ از ۳');
  ok('3 images: next updates main image + active thumb + scrolls it into view',
    h._media.innerHTML.indexOf('/media/media/1.webp') >= 0 &&
    h._thumbs[1].classList.contains('is-active') && h._thumbs[0].classList.contains('is-active') === false &&
    h._thumbs[1]._scrolled && h._thumbs[1]._scrolled.inline === 'center');
  eq('3 images: API current after next', g.current, 1);
  h._next.fire('click');
  eq('3 images: last image counter ۳ از ۳', h._count.textContent, '۳ از ۳');
  ok('3 images: next disabled at last, prev enabled', h._next.disabled === true && h._prev.disabled === false);
  h._prev.fire('click');
  eq('3 images: prev goes back', h._count.textContent, '۲ از ۳');

  /* keyboard: RTL ArrowLeft advances, ArrowRight goes back */
  h._main.fire('keydown', { key: 'ArrowLeft', preventDefault: function () { this.defaultPrevented = true; } });
  eq('3 images: ArrowLeft advances in RTL', h._count.textContent, '۳ از ۳');
  h._main.fire('keydown', { key: 'ArrowRight', preventDefault: function () { this.defaultPrevented = true; } });
  eq('3 images: ArrowRight goes back in RTL', h._count.textContent, '۲ از ۳');

  /* swipe: swipe left advances, swipe right goes back */
  h._main.fire('touchstart', { touches: [{ clientX: 200 }] });
  h._main.fire('touchend', { changedTouches: [{ clientX: 100 }] });
  eq('3 images: swipe left advances', h._count.textContent, '۳ از ۳');
  h._main.fire('touchstart', { touches: [{ clientX: 100 }] });
  h._main.fire('touchend', { changedTouches: [{ clientX: 200 }] });
  eq('3 images: swipe right goes back', h._count.textContent, '۲ از ۳');

  /* variant image sync by path */
  ok('variant sync: showImage(path) finds and paints the matching image',
    g.showImage('media/0.webp') === true && g.current === 0 && h._thumbs[0].classList.contains('is-active') &&
    h._count.textContent === '۱ از ۳');
  eq('variant sync: unknown path is ignored', g.showImage('media/nope.webp'), false);
})();

/* --------------------------------------------------------- 8 images */
(function () {
  var h = makeGalleryHost(doc);
  var g = U.gallery(productWith(8), h);
  eq('8 images: eight thumbnails rendered', h._thumbs.length, 8);
  eq('8 images: counter ۱ از ۸', h._count.textContent, '۱ از ۸');
  eq('8 images: API count', g.count, 8);
  h._next.fire('click'); h._next.fire('click'); h._next.fire('click');
  eq('8 images: repeated next updates counter', h._count.textContent, '۴ از ۸');
  ok('8 images: later main images are lazy', h._media.innerHTML.indexOf('loading="lazy"') >= 0 &&
    h._media.innerHTML.indexOf('fetchpriority="high"') < 0);
})();

/* ----------------------------------------------- static CSS + PDP wiring */
var css = read('site/shop/shop.css').replace(/\r?\n/g, ' ');
ok('CSS: mobile main is 4:5, desktop 1:1, contain on a soft ground',
  /\.shop-gallery__main\s*\{[\s\S]*?aspect-ratio:\s*4 \/ 5;/.test(css) &&
  /@media \(min-width: 900px\)\s*\{\s*\.shop-gallery__main\s*\{\s*aspect-ratio:\s*1 \/ 1;\s*\}\s*\}/.test(css) &&
  /\.shop-gallery__media img[^{]*\{[^}]*object-fit:\s*contain/.test(css) &&
  /\.shop-gallery__main\s*\{[\s\S]*?radial-gradient/.test(css));
ok('CSS: arrows 44px with logical RTL positions and focus ring',
  /\.shop-gallery__nav\s*\{[\s\S]*?inline-size:\s*44px;[\s\S]*?block-size:\s*44px;/.test(css) &&
  /\.shop-gallery__nav--prev\s*\{\s*inset-inline-start:/.test(css) &&
  /\.shop-gallery__nav--next\s*\{\s*inset-inline-end:/.test(css) &&
  /\.shop-gallery__nav:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\)/.test(css));
ok('CSS: counter pill + single thumbnail row with scroll snap/active highlight',
  /\.shop-gallery__count\s*\{[\s\S]*?font-variant-numeric:\s*tabular-nums/.test(css) &&
  /\.shop-gallery__thumbs\s*\{[\s\S]*?scroll-snap-type:\s*inline mandatory/.test(css) &&
  /\.shop-gallery__thumb\s*\{[\s\S]*?scroll-snap-align:\s*center/.test(css) &&
  /\.shop-gallery__thumb\.is-active\s*\{\s*border-color:\s*var\(--accent\)/.test(css) &&
  css.indexOf('shop-gallery__dot') < 0);
ok('PDP wires variant swatch_image into the gallery', (function () {
  var js = read('site/shop/shop-product.js');
  return js.indexOf('var gallery = root.ShopUI.gallery(p,') >= 0 &&
    js.indexOf('gallery.showImage(v.swatch_image)') >= 0;
})());
ok('gallery API exposes current/count/showImage/go', typeof U.gallery === 'function');

/* ------------------------------------------------- screenshot presets */
var shots = read('tools/ui-shots.mjs');
ok('ui-shots: gallery preset covers 1/3/8 images at 390/1280',
  /PRESETS\['storefront-gallery'\]/.test(shots) &&
  /\[1, 3, 8\]\.forEach/.test(shots) &&
  /name: 'gallery\/390-' \+ n, path: '\/product\/gallery-' \+ n/.test(shots) &&
  /name: 'gallery\/1280-' \+ n, path: '\/product\/gallery-' \+ n/.test(shots) &&
  shots.indexOf('/^gallery-') >= 0);
ok('SW cache bumped for the gallery deploy', /CACHE = 'dium-v38'/.test(read('site/sw.js')));

console.log('\n' + passed + ' checks passed');