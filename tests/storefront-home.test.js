// tests/storefront-home.test.js — Phase 4: home page re-layout (mobile + desktop).
// Static section order/markup/CSS, migration 019 parity, and the pure section
// planner / row scroll helpers in shop-home.js.
// Run with: node tests/storefront-home.test.js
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

var root = path.resolve(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(root, rel), 'utf8'); }
function norm(s) { return String(s).replace(/\r\n/g, '\n'); }
function lastDef(src, name) {
  var marker = 'create or replace function public.' + name + '(';
  var at = src.lastIndexOf(marker);
  if (at < 0) return '';
  var end = src.indexOf('$$;', at);
  if (end < 0) return '';
  return norm(src.slice(at, end + 3)).replace(/\s+/g, ' ').trim();
}

var indexHtml = read('site/_shells/index.html');
var homeJs = read('site/shop/shop-home.js');
var shopCss = read('site/shop/shop.css');
var cssFlat = shopCss.replace(/\r?\n/g, ' ');
var setupSql = read('setup.sql');
var mig = read('migrations/019_storefront_home_sections.sql');
var migDown = read('migrations/019_storefront_home_sections_down.sql');
var sqlTest = read('tests/storefront_home.sql');
var shotsJs = read('tools/ui-shots.mjs');

/* ------------------------------------------------------------ static index */
var orderIds = [
  'home-delivery', 'shop-hero', 'home-brands-section', 'home-discounted-section',
  'home-categories-section', 'home-new-section', 'home-all-section', 'home-faq', 'shop-footer'
];
ok('index: home sections appear in the exact mobile order before the footer',
  (function () {
    var pos = orderIds.map(function (id) { return indexHtml.indexOf('id="' + id + '"'); });
    return pos.every(function (p) { return p >= 0; }) &&
      pos.every(function (p, i) { return i === 0 || p > pos[i - 1]; });
  })());
ok('index: delivery strip has the verbatim slim line + truck icon',
  /id="home-delivery"[^>]*>[\s\S]*?data-shop-icon="truck"[\s\S]*?ارسال فوری تهران، پست دیگر شهرها/.test(indexHtml));
ok('index: brand section host, title and «مشاهده برندها» -> /brands',
  /id="home-brands-section"/.test(indexHtml) && /id="home-brands"/.test(indexHtml) &&
  /id="home-brands-title"[^>]*data-i18n="brands"/.test(indexHtml) &&
  /class="shop-home-brands" id="home-brands"/.test(indexHtml) &&
  /<a class="btn btn--secondary shop-home-more__btn" href="\/brands">مشاهده برندها<\/a>/.test(indexHtml));
ok('index: discounted section title «تخفیف‌ها», horizontal row + desktop arrows',
  /id="home-discounted-section"/.test(indexHtml) &&
  /id="home-discounted-title"[^>]*>تخفیف‌ها</.test(indexHtml) &&
  /class="shop-home-row" id="home-discounted"/.test(indexHtml) &&
  /data-home-scroll="prev" data-home-target="home-discounted"/.test(indexHtml) &&
  /data-home-scroll="next" data-home-target="home-discounted"/.test(indexHtml));
ok('index: categories section uses 2x2-capable grid + «مشاهده دسته‌بندی‌ها» -> /shop#shop-categories',
  /id="home-categories-section"/.test(indexHtml) &&
  /class="shop-home-cats" id="home-categories"/.test(indexHtml) &&
  /<a class="btn btn--secondary shop-home-more__btn" href="\/shop#shop-categories">مشاهده دسته‌بندی‌ها<\/a>/.test(indexHtml));
ok('index: newest section «جدیدترین‌ها» + horizontal row + arrows',
  /id="home-new-section"/.test(indexHtml) &&
  /id="home-new-title"[^>]*>جدیدترین‌ها</.test(indexHtml) &&
  /class="shop-home-row" id="home-new"/.test(indexHtml) &&
  /data-home-scroll="prev" data-home-target="home-new"/.test(indexHtml) &&
  /data-home-scroll="next" data-home-target="home-new"/.test(indexHtml));
ok('index: all products grid + «مشاهده همه» -> /shop',
  /id="home-all-section"/.test(indexHtml) &&
  /class="shop-grid shop-home-all" id="home-grid"/.test(indexHtml) &&
  /<a class="btn btn--primary shop-home-more__btn" href="\/shop">مشاهده همه<\/a>/.test(indexHtml));
ok('index: FAQ section placeholder comes after all products and is hidden until Phase 5',
  /<section[^>]*id="home-faq"[^>]*hidden/.test(indexHtml) &&
  indexHtml.indexOf('id="home-faq-title"') > indexHtml.indexOf('id="home-all-section"') &&
  /id="home-faq-title"[^>]*>سوالات متداول</.test(indexHtml));
ok('index: each section starts with skeleton placeholders (no empty initial hosts)',
  (indexHtml.match(/shop-home-skel--brand/g) || []).length === 4 &&
  (indexHtml.match(/shop-home-skel--cat/g) || []).length === 4 &&
  (indexHtml.match(/shop-card--skeleton/g) || []).length >= 10);
ok('index: old services strip removed from the home target order',
  indexHtml.indexOf('class="shop-services"') < 0 && indexHtml.indexOf('class="shop-service"') < 0);
ok('index: hero markup/ids kept (slider behaviour unchanged)',
  /id="shop-hero"/.test(indexHtml) && /id="shop-hero-slides"/.test(indexHtml) &&
  /id="shop-hero-prev"/.test(indexHtml) && /id="shop-hero-next"/.test(indexHtml) &&
  indexHtml.indexOf('id="home-delivery"') < indexHtml.indexOf('id="shop-hero"') &&
  indexHtml.indexOf('id="shop-hero"') < indexHtml.indexOf('id="home-brands-section"'));

/* ---------------------------------------------------------------- CSS */
ok('css: delivery strip is a slim full-width bar inside @layer screens',
  (function () {
    var at = shopCss.indexOf('@layer screens');
    return at >= 0 && shopCss.indexOf('.shop-delivery-strip {', at) > at &&
      /\.shop-delivery-strip\s*\{[\s\S]*?display:\s*flex/.test(cssFlat) &&
      /\.shop-delivery-strip\s*\{[\s\S]*?min-block-size:\s*36px/.test(cssFlat) &&
      /\.shop-delivery-strip__text\s*\{[^}]*overflow-wrap:\s*anywhere/.test(cssFlat);
  })());
ok('css: brands are 2 columns x 2 rows on mobile (extra hidden), wrapping grid on desktop',
  /\.shop-home-brands\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/.test(cssFlat) &&
  /\.shop-home-brands \.shop-brand-chip:nth-child\(n\+5\)\s*\{\s*display:\s*none;\s*\}/.test(cssFlat) &&
  /@media \(min-width: 1024px\)\s*\{\s*\.shop-home-brands\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(150px,\s*1fr\)\)/.test(cssFlat) &&
  /\.shop-home-brands \.shop-brand-chip\s*\{[^}]*display:\s*flex/.test(cssFlat));
ok('css: categories are 2x2 on mobile (extra hidden), wrapping grid on desktop',
  /\.shop-home-cats\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/.test(cssFlat) &&
  /\.shop-home-cats \.shop-cat:nth-child\(n\+5\)\s*\{\s*display:\s*none;\s*\}/.test(cssFlat) &&
  /\.shop-home-cats\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(150px,\s*1fr\)\)/.test(cssFlat) &&
  /\.shop-home-cats \.shop-cat\s*\{[^}]*display:\s*flex/.test(cssFlat));
ok('css: product rows are horizontal snap rails, hidden scrollbar, peeking fixed-width cards',
  /\.shop-home-row\s*\{[\s\S]*?--shop-home-row-card:\s*clamp\(/.test(cssFlat) &&
  /\.shop-home-row\s*\{[\s\S]*?overflow-x:\s*auto/.test(cssFlat) &&
  /\.shop-home-row\s*\{[\s\S]*?scroll-snap-type:\s*inline mandatory/.test(cssFlat) &&
  /\.shop-home-row\s*\{[\s\S]*?scrollbar-width:\s*none/.test(cssFlat) &&
  /\.shop-home-row::-webkit-scrollbar\s*\{\s*display:\s*none;\s*\}/.test(cssFlat) &&
  /\.shop-home-row > \.shop-card\s*\{[\s\S]*?flex:\s*0 0 var\(--shop-home-row-card\)/.test(cssFlat) &&
  /\.shop-home-row > \.shop-card\s*\{[\s\S]*?scroll-snap-align:\s*start/.test(cssFlat));
ok('css: desktop arrow buttons hidden on mobile, shown ≥1024px, 44px targets',
  /\.shop-home-row__nav\s*\{\s*display:\s*none;/.test(cssFlat) &&
  /\.shop-home-row__btn\s*\{[\s\S]*?inline-size:\s*44px;[\s\S]*?block-size:\s*44px/.test(cssFlat) &&
  /@media \(min-width: 1024px\)\s*\{\s*\.shop-home-row__nav\s*\{\s*display:\s*flex;\s*\}/.test(cssFlat));
ok('css: all-products grid 2 columns on mobile and 4 columns ≥1024px',
  /\.shop-grid\.shop-home-all\s*\{\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);\s*\}/.test(cssFlat) &&
  /@media \(min-width: 1024px\)\s*\{\s*\.shop-grid\.shop-home-all\s*\{\s*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/.test(cssFlat));
ok('css: section skeletons reserve card/brand/category geometry',
  /\.shop-home-skel--brand > \.skeleton:first-child[\s\S]*?aspect-ratio:\s*1 \/ 1/.test(cssFlat) &&
  /\.shop-home-skel--cat > \.skeleton:first-child[\s\S]*?aspect-ratio:\s*1 \/ 1/.test(cssFlat));

/* ------------------------------------------------------- migration + SQL */
ok('migration 019: one transaction, catalog(16), discounted/newest with limits',
  /^--[\s\S]*?\nbegin;/.test(norm(mig)) && /\ncommit;\s*$/.test(norm(mig)) &&
  /'products', public\.storefront_catalog\(16, 0\)/.test(mig) &&
  /compare_at_price is not null and compare_at_price > price/.test(mig) &&
  /limit 12/.test(mig) &&
  /order by created_at desc, sort_order, id/.test(mig) &&
  /'discounted'/.test(mig) && /'newest'/.test(mig));
ok('migration 019: mirrored in setup.sql + least-privilege grants kept',
  lastDef(mig, 'storefront_home') === lastDef(setupSql, 'storefront_home') &&
  /revoke all on function public\.storefront_home\(\) from public, anon, authenticated, service_role;/.test(mig) &&
  /grant execute on function public\.storefront_home\(\) to anon, authenticated, service_role;/.test(mig));
ok('down migration 019: restores pre-019 home payload without discounted/newest',
  /^--[\s\S]*?\nbegin;/.test(norm(migDown)) && /\ncommit;\s*$/.test(norm(migDown)) &&
  (function () {
    var d = lastDef(migDown, 'storefront_home');
    return d.indexOf("'discounted'") < 0 && d.indexOf("'newest'") < 0 &&
      /storefront_catalog\(12, 0\)/.test(d) && d.indexOf('hero_slides') >= 0;
  })());
ok('SQL test: storefront_home.sql covers caps, discount rule, newest order, visibility and empty arrays',
  sqlTest.indexOf("jsonb_array_length(o->'products') <> 16") >= 0 &&
  sqlTest.indexOf("'discounted'") >= 0 && sqlTest.indexOf('home-18') >= 0 &&
  sqlTest.indexOf('home-hidden') >= 0 && sqlTest.indexOf("'[]'::jsonb") >= 0);
ok('ui-shots fixture: home mock carries discounted + newest + 16-product cap',
  /discounted:\s*disc\.slice\(0,\s*12\)/.test(shotsJs) &&
  /newest:\s*all\.slice\(0,\s*12\)/.test(shotsJs) &&
  /products:\s*all\.slice\(0,\s*16\)/.test(shotsJs) &&
  /hero_slides:\s*HERO_SLIDES/.test(shotsJs));
ok('shop-home.js: one home call on first paint, no extra search/catalog round trips',
  /ShopDB\.home\(\)/.test(homeJs) &&
  homeJs.indexOf('ShopDB.search') < 0 && homeJs.indexOf('ShopDB.catalog') < 0 &&
  homeJs.indexOf('ShopDB.category') < 0);

/* ------------------------------------------------------- pure JS helpers */
global.window = global;
global.document = {
  readyState: 'loading',
  addEventListener: function () {},
  querySelector: function () { return null; }
};
global.location = { origin: 'http://test', pathname: '/' };
require('../site/shop/shop-home.js');
var H = global.ShopHome;

ok('ShopHome exports section planner + scroll helpers',
  typeof H.buildSections === 'function' && typeof H.scrollDelta === 'function' &&
  Array.isArray(H.SECTION_ORDER) && !!H.SECTION_LIMITS);
eq('SECTION_ORDER matches the mobile target order', H.SECTION_ORDER, orderIds.slice(0, 8));
eq('SECTION_LIMITS', H.SECTION_LIMITS, { brands: 8, categories: 6, discounted: 12, newest: 12, all: 16 });

(function () {
  var manyProducts = [];
  for (var i = 0; i < 20; i++) manyProducts.push({ id: 'p' + i, price: 100, compare_at: i % 2 ? 120 : null });
  var brands = [], cats = [], disc = [], newest = [];
  for (var b = 0; b < 10; b++) brands.push({ id: 'b' + b, slug: 'b' + b, name: 'B' + b });
  for (var c = 0; c < 8; c++) cats.push({ id: 'c' + c, slug: 'c' + c, name: 'C' + c });
  for (var d = 0; d < 15; d++) disc.push({ id: 'd' + d, price: 100, compare_at: 200 });
  for (var n = 0; n < 15; n++) newest.push({ id: 'n' + n, price: 100 });
  var sec = H.buildSections({ brands: brands, categories: cats, products: manyProducts, discounted: disc, newest: newest });
  eq('planner caps brands at 8', sec.brands.length, 8);
  eq('planner caps categories at 6', sec.categories.length, 6);
  eq('planner caps discounted at 12', sec.discounted.length, 12);
  eq('planner caps newest at 12', sec.newest.length, 12);
  eq('planner caps all products at 16', sec.all.length, 16);
  eq('planner marks non-empty sections visible', [sec.brandsVisible, sec.categoriesVisible, sec.discountedVisible, sec.newestVisible, sec.allVisible], [true, true, true, true, true]);

  var empty = H.buildSections({});
  eq('empty payload hides every section', [empty.brandsVisible, empty.categoriesVisible, empty.discountedVisible, empty.newestVisible, empty.allVisible], [false, false, false, false, false]);
  eq('empty payload returns empty arrays', [empty.brands.length, empty.categories.length, empty.discounted.length, empty.newest.length, empty.all.length], [0, 0, 0, 0, 0]);
  eq('null payload is safe', H.buildSections(null).allVisible, false);

  var fallback = H.buildSections({
    products: [
      { id: 'x1', price: 100, compare_at: 150 },
      { id: 'x2', price: 100, compare_at: null },
      { id: 'x3', price: 100, compare_at: 100 }
    ]
  });
  eq('pre-019 fallback: discounted filtered by compare_at > price', fallback.discounted.map(function (p) { return p.id; }), ['x1']);
  eq('pre-019 fallback: newest falls back to products', fallback.newest.map(function (p) { return p.id; }), ['x1', 'x2', 'x3']);

  var explicitEmpty = H.buildSections({
    products: [{ id: 'x1', price: 100, compare_at: 150 }],
    discounted: []
  });
  eq('explicit empty discounted array hides the section even if products have compare_at', explicitEmpty.discountedVisible, false);
  eq('explicit empty array prevents fallback', explicitEmpty.discounted.length, 0);

  var fewer = H.buildSections({
    brands: [brands[0]], categories: [cats[0]],
    discounted: [disc[0]], newest: [newest[0]], products: [manyProducts[0]]
  });
  eq('fewer items than slots render exactly what exists', [fewer.brands.length, fewer.categories.length, fewer.discounted.length, fewer.newest.length, fewer.all.length], [1, 1, 1, 1, 1]);

  var dirty = H.buildSections({ brands: [null, brands[0], 'x'], products: [null, manyProducts[0]] });
  eq('planner ignores null/non-object rows', [dirty.brands.length, dirty.all.length], [1, 1]);
})();

eq('scrollDelta RTL: prev moves positive, next negative', [H.scrollDelta('prev', 248, true), H.scrollDelta('next', 248, true)], [248, -248]);
eq('scrollDelta LTR: prev moves negative, next positive', [H.scrollDelta('prev', 248, false), H.scrollDelta('next', 248, false)], [-248, 248]);
eq('scrollDelta rounds/clamps step', [H.scrollDelta('next', 0, true), H.scrollDelta('next', '12.6', true)], [-1, -13]);

console.log('\n' + passed + ' checks passed');
