// tests/seo-linking.test.js — Stage 2.7 internal linking: server-rendered
// anchors, PDP brand link /brand/:slug, related products, breadcrumbs + JSON-LD.
// Run with: node tests/seo-linking.test.js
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
var { renderFromRequest } = require(path.join(rootDir, 'api', 'render.js'));

var calls = [];
var searchImpl = null;
var productImpl = null;
function card(id, slug, name) {
  return { id: id, slug: slug, name: name, brand: 'Dior', image: 'bucket/' + slug + '.webp', price: 1200000, available: true, compare_at: null, categories: [{ name: 'کرم پودر', slug: 'cat-cream' }] };
}
function baseProduct(over) {
  return Object.assign({
    id: 'p1', name: 'کرم تست', slug: 'product-test', brand: 'Dior',
    image: 'bucket/main.webp', images: [{ path: 'bucket/g1.webp', alt: '', kind: 'image' }],
    price: 2200000, compare_at: null, available: true, in_stock: true,
    description: 'شرح', short_description: '', seo_title: 'خرید کرم تست', seo_description: 'توضیح',
    details: {}, variants: [], categories: [{ name: 'کرم پودر', slug: 'cat-cream' }]
  }, over || {});
}
function baseBrand() {
  return { id: 'b1', name: 'Dior', slug: 'dior-brand', logo: 'bucket/logo.webp', description: '', products: [card('p2', 'product-similar', 'محصول مشابه')] };
}
function baseHome() {
  return {
    brands: [baseBrand()],
    categories: [{ id: 'c1', name: 'کرم پودر', slug: 'cat-cream', image: '', image_kind: '' }],
    products: [card('p2', 'product-similar', 'محصول مشابه')],
    newest: [card('p2', 'product-similar', 'محصول مشابه')],
    discounted: [], hero_slides: [], hero_interval: 3
  };
}
global.fetch = async function (url, opts) {
  var name = String(url).split('/rest/v1/rpc/')[1];
  var params = opts && opts.body ? JSON.parse(opts.body) : {};
  calls.push({ name: name, params: params });
  var out;
  if (name === 'storefront_home') out = baseHome();
  else if (name === 'storefront_search') out = searchImpl ? searchImpl(params) : { total: 0, items: [] };
  else if (name === 'storefront_product') out = productImpl ? productImpl(params) : null;
  else if (name === 'storefront_category') out = params.p_slug === 'cat-cream'
    ? { id: 'c1', name: 'کرم پودر', slug: 'cat-cream', seo_title: '', seo_description: '', products: [card('p2', 'product-similar', 'محصول مشابه')] } : null;
  else if (name === 'storefront_brand') out = params.p_slug === 'dior-brand' ? baseBrand() : null;
  else if (name === 'storefront_brands') out = [baseBrand()];
  else if (name === 'storefront_settings') out = { max_qty_per_line: 5 };
  return { ok: true, status: 200, text: async function () { return JSON.stringify(out === undefined ? null : out); } };
};
async function render(route, slug, query) {
  calls = [];
  var u = new URL('http://localhost/api/render');
  u.searchParams.set('__route', route);
  if (slug != null) u.searchParams.set('__slug', slug);
  if (query) Object.keys(query).forEach(function (k) { u.searchParams.set(k, query[k]); });
  return renderFromRequest(u);
}
function ldScripts(html) {
  var out = {};
  var re = /<script type="application\/ld\+json" id="([^"]+)">([\s\S]*?)<\/script>/g;
  var m;
  while ((m = re.exec(html))) out[m[1]] = JSON.parse(m[2]);
  return out;
}
function section(html, startMarker, endMarker) {
  var i = html.indexOf(startMarker);
  if (i < 0) return '';
  var j = html.indexOf(endMarker, i);
  return j < 0 ? html.slice(i) : html.slice(i, j);
}

(async function main() {
  /* 1. Product with category + brand: both related sources render server-side */
  productImpl = function (params) { return params.p_slug === 'product-test' ? baseProduct() : null; };
  searchImpl = function (params) {
    if (params.p_category === 'cat-cream') return { total: 1, items: [card('p3', 'product-cat', 'محصول دسته')] };
    if (params.p_brand === 'dior-brand') return { total: 1, items: [card('p4', 'product-brand', 'محصول برند')] };
    return { total: 0, items: [] };
  };
  var res = await render('product', 'product-test');
  var html = res.body;
  ok('product PDP brand chip links to /brand/:slug (not /brands)',
    html.indexOf('<a class="shop-pdp__brand" href="/brand/dior-brand">Dior</a>') >= 0 &&
    html.indexOf('<a class="shop-pdp__brand" href="/brands"') < 0);
  ok('product PDP category crumb links to category page', /class="shop-breadcrumb"[\s\S]*?href="\/category\/cat-cream"/.test(html));
  ok('product PDP breadcrumb links home + shop', /class="shop-breadcrumb"[\s\S]*?href="\/"[\s\S]*?href="\/shop"/.test(html));
  var pLd = ldScripts(html);
  eq('product breadcrumb JSON-LD mirrors visible crumbs',
    pLd['ld-breadcrumb'].itemListElement.map(function (x) { return [x.name, x.item]; }),
    [
      ['خانه', 'https://diumgirl.ir/'],
      ['فروشگاه', 'https://diumgirl.ir/shop'],
      ['کرم پودر', 'https://diumgirl.ir/category/cat-cream'],
      ['کرم تست', 'https://diumgirl.ir/product/product-test']
    ]);
  var pSsr = JSON.parse((html.match(/<script type="application\/json" id="dium-ssr-data">([\s\S]*?)<\/script>/) || [])[1]);
  eq('product SSR payload carries brandSlug for hydration', pSsr.data.brandSlug, 'dior-brand');
  eq('product JSON-LD brand URL matches visible brand link', pLd['ld-product'].brand.url, 'https://diumgirl.ir/brand/dior-brand');
  var similar = section(html, 'id="pdp-similar"', '</section>');
  ok('server-rendered related products include category + brand items',
    similar.indexOf('href="/product/product-cat"') >= 0 && similar.indexOf('href="/product/product-brand"') >= 0);
  ok('category + brand related searches requested in parallel inputs',
    calls.some(function (c) { return c.name === 'storefront_search' && c.params.p_category === 'cat-cream'; }) &&
    calls.some(function (c) { return c.name === 'storefront_search' && c.params.p_brand === 'dior-brand'; }));

  /* 2. No-category product with matched brand: brand link + related fallback */
  productImpl = function (params) { return params.p_slug === 'product-test' ? baseProduct({ categories: [] }) : null; };
  searchImpl = function (params) {
    if (params.p_brand === 'dior-brand') return { total: 1, items: [baseProduct()] };
    if (!params.p_category && !params.p_brand && params.p_limit) return { total: 1, items: [card('p9', 'product-newest', 'جدیدترین محصول')] };
    return { total: 0, items: [] };
  };
  res = await render('product', 'product-test');
  html = res.body;
  pLd = ldScripts(html);
  eq('no-category product breadcrumb has home/shop/product only',
    pLd['ld-breadcrumb'].itemListElement.map(function (x) { return x.name; }),
    ['خانه', 'فروشگاه', 'کرم تست']);
  ok('no-category product brand link still points to brand page', html.indexOf('class="shop-pdp__brand" href="/brand/dior-brand"') >= 0);
  ok('orphan-like product gets server-rendered related product fallback', html.indexOf('href="/product/product-newest"') >= 0);
  ok('fallback newest search used when brand has no other items',
    calls.some(function (c) { return c.name === 'storefront_search' && c.params.p_brand === 'dior-brand'; }) &&
    calls.some(function (c) { return c.name === 'storefront_search' && c.params.p_limit === 8 && !c.params.p_category && !c.params.p_brand; }));

  /* 3. Unmatched brand: safe fallback link, no fabricated JSON-LD URL */
  productImpl = function (params) { return params.p_slug === 'product-test' ? baseProduct({ brand: 'Unlisted', categories: [] }) : null; };
  searchImpl = function () { return { total: 0, items: [] }; };
  res = await render('product', 'product-test');
  html = res.body;
  ok('unmatched brand chip falls back to /brands', html.indexOf('class="shop-pdp__brand" href="/brands"') >= 0);
  ok('unmatched brand JSON-LD has no fabricated url', !ldScripts(html)['ld-product'].brand.url);
  ok('unmatched brand still renders related fallback or empty state', html.indexOf('id="pdp-similar"') >= 0);

  /* 4. Category breadcrumbs + JSON-LD + product links */
  res = await render('category', 'cat-cream');
  html = res.body;
  ok('category raw HTML breadcrumb links home + shop + current',
    /class="shop-breadcrumb"[\s\S]*?href="\/"[\s\S]*?href="\/shop"[\s\S]*?aria-current="page">کرم پودر</.test(html));
  ok('category raw HTML has product links', html.indexOf('href="/product/product-similar"') >= 0);
  eq('category breadcrumb JSON-LD matches visible breadcrumbs',
    ldScripts(html)['ld-breadcrumb'].itemListElement.map(function (x) { return [x.name, x.item]; }),
    [
      ['خانه', 'https://diumgirl.ir/'],
      ['فروشگاه', 'https://diumgirl.ir/shop'],
      ['کرم پودر', 'https://diumgirl.ir/category/cat-cream']
    ]);

  /* 5. Brand breadcrumbs + JSON-LD + product links */
  res = await render('brand', 'dior-brand');
  html = res.body;
  ok('brand raw HTML breadcrumb links home + brands + current',
    /class="shop-breadcrumb"[\s\S]*?href="\/"[\s\S]*?href="\/brands"[\s\S]*?aria-current="page">Dior</.test(html));
  ok('brand raw HTML has product links', html.indexOf('href="/product/product-similar"') >= 0);
  eq('brand breadcrumb JSON-LD matches visible breadcrumbs',
    ldScripts(html)['ld-breadcrumb'].itemListElement.map(function (x) { return [x.name, x.item]; }),
    [
      ['خانه', 'https://diumgirl.ir/'],
      ['برندها', 'https://diumgirl.ir/brands'],
      ['Dior', 'https://diumgirl.ir/brand/dior-brand']
    ]);

  /* 6. Brands listing breadcrumbs + brand anchors */
  res = await render('brands');
  html = res.body;
  ok('brands raw HTML breadcrumb links home + current brands',
    /class="shop-breadcrumb"[\s\S]*?href="\/"[\s\S]*?aria-current="page">برندها</.test(html));
  ok('brands raw HTML has brand page links', html.indexOf('href="/brand/dior-brand"') >= 0);
  eq('brands breadcrumb JSON-LD', ldScripts(html)['ld-breadcrumb'].itemListElement.map(function (x) { return [x.name, x.item]; }),
    [['خانه', 'https://diumgirl.ir/'], ['برندها', 'https://diumgirl.ir/brands']]);

  /* 7. Shop breadcrumbs + initial grid/facet anchors */
  searchImpl = function () { return { total: 1, items: [card('p2', 'product-similar', 'محصول مشابه')] }; };
  res = await render('shop');
  html = res.body;
  ok('shop raw HTML breadcrumb links home + current shop',
    /class="shop-breadcrumb"[\s\S]*?href="\/"[\s\S]*?aria-current="page">فروشگاه</.test(html));
  eq('shop breadcrumb JSON-LD', ldScripts(html)['ld-breadcrumb'].itemListElement.map(function (x) { return [x.name, x.item]; }),
    [['خانه', 'https://diumgirl.ir/'], ['فروشگاه', 'https://diumgirl.ir/shop']]);
  ok('shop initial HTML has product/category/brand anchors',
    html.indexOf('href="/product/product-similar"') >= 0 &&
    html.indexOf('href="/category/cat-cream"') >= 0 &&
    html.indexOf('href="/brand/dior-brand"') >= 0);

  /* 8. Home anchors */
  res = await render('home');
  html = res.body;
  ok('home initial HTML has product/category/brand anchors',
    html.indexOf('href="/product/product-similar"') >= 0 &&
    html.indexOf('href="/category/cat-cream"') >= 0 &&
    html.indexOf('href="/brand/dior-brand"') >= 0);

  /* 9. Visible breadcrumb + JSON-LD helper consistency in shared UI */
  var uiJs = fs.readFileSync(path.join(rootDir, 'site', 'shop', 'shop-ui.js'), 'utf8');
  ok('shared breadcrumb helper exported', /breadcrumb: breadcrumb/.test(uiJs));
  ok('breadcrumb helper marks only the last crumb aria-current',
    /i === list\.length - 1/.test(uiJs) && /aria-current="page"/.test(uiJs));
  var productJs = fs.readFileSync(path.join(rootDir, 'site', 'shop', 'shop-product.js'), 'utf8');
  ok('client product render resolves brand slug for non-SSR fallback',
    /findBrandSlug\(p\.brand, list\)/.test(productJs) && /shop-pdp__brand/.test(productJs));

  console.log('\n' + passed + ' internal-linking checks passed');
})().catch(function (err) {
  console.error('FAIL', err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
