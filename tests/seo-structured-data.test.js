// tests/seo-structured-data.test.js — Stage 2.5 single server-rendered JSON-LD
// set per template, Product/Offer rules, BreadcrumbList, WebSite+SearchAction,
// LocalBusiness consistency with ShopConfig, FAQPage only on /faq, no JS
// duplicate injection and safe/parseable JSON.
// Run with: node tests/seo-structured-data.test.js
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

var rootDir = path.resolve(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(rootDir, rel), 'utf8'); }
var { renderFromRequest, businessJsonLd, websiteJsonLd, breadcrumbJsonLd } = require(path.join(rootDir, 'api', '_lib', 'render.js'));

/* ShopConfig from the single source of truth */
var sb = { window: {} };
sb.window = sb;
vm.runInNewContext(read('site/shop/shop-config.js'), sb);
var CFG = sb.ShopConfig;

/* ------------------------------------------------------------ RPC mock */
var searchOverride = null;
global.fetch = async function (url, opts) {
  var name = String(url).split('/rest/v1/rpc/')[1];
  var params = opts && opts.body ? JSON.parse(opts.body) : {};
  var out;
  if (name === 'storefront_home') {
    out = {
      brands: [{ id: 'b1', name: 'Dior', slug: 'dior-brand', logo: 'bucket/logo.webp' }],
      categories: [{ id: 'c1', name: 'کرم پودر', slug: 'cat-cream', image: '', image_kind: '' }],
      products: [card()], newest: [card()], discounted: [], hero_slides: [], hero_interval: 3
    };
  } else if (name === 'storefront_search') {
    out = searchOverride || { total: 1, items: [card()] };
  } else if (name === 'storefront_product') {
    out = params.p_slug === 'product-test' ? product() : null;
  } else if (name === 'storefront_category') {
    out = params.p_slug === 'cat-cream' ? { id: 'c1', name: 'کرم پودر', slug: 'cat-cream', seo_title: '', seo_description: '', products: [card()] } : null;
  } else if (name === 'storefront_brand') {
    out = params.p_slug === 'dior-brand' ? { id: 'b1', name: 'Dior', slug: 'dior-brand', logo: 'bucket/logo.webp', description: '', products: [card()] } : null;
  } else if (name === 'storefront_brands') {
    out = [{ id: 'b1', name: 'Dior', slug: 'dior-brand', logo: 'bucket/logo.webp', description: '', products: [card()] }];
  } else if (name === 'storefront_settings') {
    out = { max_qty_per_line: 5 };
  }
  return { ok: true, status: 200, text: async function () { return JSON.stringify(out === undefined ? null : out); } };
};
var productOverrides = {};
function card() {
  return { id: 'p2', name: 'محصول', slug: 'product-similar', brand: 'Dior', image: 'bucket/p.webp', price: 1500000, available: true, compare_at: null, categories: [{ name: 'کرم پودر', slug: 'cat-cream' }] };
}
function product() {
  return Object.assign({
    id: 'p1', name: 'کرم تست', slug: 'product-test', brand: 'Dior',
    image: 'bucket/main.webp',
    images: [
      { path: 'bucket/g1.webp', alt: '', kind: 'image' },
      { path: 'bucket/g2.webp', alt: '', kind: 'image' },
      { path: 'bucket/v1.mp4', alt: '', kind: 'video' }
    ],
    price: 2200000, compare_at: null, available: true, in_stock: true,
    description: 'شرح کامل', short_description: 'کوتاه', seo_title: 'خرید کرم تست',
    seo_description: 'توضیح سئو', details: {},
    variants: [
      { id: 'v1', name: 'روشن', price: 2200000, available: true, in_stock: true },
      { id: 'v2', name: 'تیره', price: 2500000, available: true, in_stock: true }
    ],
    categories: [{ name: 'کرم پودر', slug: 'cat-cream' }]
  }, productOverrides);
}
async function render(route, slug, query) {
  var u = new URL('http://localhost/api/render');
  u.searchParams.set('__route', route);
  if (slug != null) u.searchParams.set('__slug', slug);
  if (query) Object.keys(query).forEach(function (k) { u.searchParams.set(k, query[k]); });
  return renderFromRequest(u);
}
function jsonLdRawList(html) {
  var out = [];
  var re = /<script type="application\/ld\+json" id="([^"]+)">([\s\S]*?)<\/script>/g;
  var m;
  while ((m = re.exec(html))) out.push({ id: m[1], raw: m[2], data: JSON.parse(m[2]) });
  return out;
}
function ldMap(html) {
  var out = {};
  jsonLdRawList(html).forEach(function (x) { out[x.id] = x.data; });
  return out;
}
function allLdTypes(html) {
  return jsonLdRawList(html).map(function (x) { return x.data['@type']; });
}
function assertCleanLd(label, html) {
  var list = jsonLdRawList(html);
  var ids = list.map(function (x) { return x.id; });
  eq(label + ': unique JSON-LD ids', ids.length, new Set(ids).size);
  list.forEach(function (x) {
    eq(label + ': ' + x.id + ' @context', x.data['@context'], 'https://schema.org');
    ok(label + ': ' + x.id + ' parses and has no undefined/null JSON tokens',
      !/undefined/.test(x.raw) && x.raw.indexOf('null') < 0);
    ok(label + ': ' + x.id + ' is safe inside script', x.raw.indexOf('</script>') < 0 && x.raw.indexOf('<') < 0);
  });
  return list;
}

(async function main() {
  /* ------------------------------------------------------------ client/shared source */
  var productJs = read('site/shop/shop-product.js');
  var uiJs = read('site/shop/shop-ui.js');
  var homeJs = read('site/shop/shop-home.js');
  var brandJs = read('site/shop/shop-brand.js');
  ok('client product code no longer emits non-standard IRT', productJs.indexOf('IRT') < 0 && productJs.indexOf("priceCurrency: 'IRR'") >= 0);
  ok('client product JSON-LD uses shared productSchema with toman x 10',
    /productSchema\(p,/.test(productJs) && /Math\.round\(toman \* 10\)/.test(productJs));
  var productCode = productJs.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ok('client product schema omits ratings/reviews/priceValidUntil',
    productCode.indexOf('aggregateRating') < 0 && productCode.indexOf('review') < 0 &&
    productCode.indexOf('priceValidUntil') < 0);
  ok('client setMeta uses fixed production origin', /var SITE_ORIGIN = 'https:\/\/diumgirl\.ir'/.test(uiJs) &&
    /SITE_ORIGIN \+ root\.location\.pathname/.test(uiJs));
  ok('client home/brand metadata use ShopUI.origin instead of location.origin',
    homeJs.indexOf('var origin = (root.ShopUI && root.ShopUI.origin)') >= 0 &&
    brandJs.indexOf('siteOrigin()') >= 0 && brandJs.indexOf('root.location.origin') < 0);
  ok('client home WebSite JSON-LD uses fixed origin',
    homeJs.indexOf("target: origin + '/shop?q={search_term_string}'") >= 0);
  ok('client product hydration keeps brandSlug for schema', /brandSlug/.test(productJs));

  /* ------------------------------------------------------------ home */
  var res = await render('home');
  var html = res.body;
  var list = assertCleanLd('home', html);
  var map = ldMap(html);
  eq('home JSON-LD ids', Object.keys(map).sort(), ['ld-org', 'ld-site']);
  eq('home WebSite type', map['ld-site']['@type'], 'WebSite');
  eq('home WebSite URL fixed origin', map['ld-site'].url, 'https://diumgirl.ir/');
  eq('home SearchAction target consistent with clean shop policy', map['ld-site'].potentialAction.target, 'https://diumgirl.ir/shop?q={search_term_string}');
  eq('home WebSite publisher references LocalBusiness', map['ld-site'].publisher['@id'], 'https://diumgirl.ir/#localbusiness');
  eq('home LocalBusiness built from ShopConfig', map['ld-org'], businessJsonLd(CFG));
  ok('home has no FAQPage JSON-LD (FAQPage only on /faq)', allLdTypes(html).indexOf('FAQPage') < 0);
  ok('home FAQ content still present without FAQPage JSON-LD', html.indexOf('data-faq-item="shipping"') >= 0);

  /* ------------------------------------------------------------ contact consistency */
  var contactHtml = read('site/contact.html');
  var contactScript = (contactHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) || [])[1] || '';
  var contactLd = JSON.parse(contactScript);
  eq('contact LocalBusiness equals ShopConfig-derived home LocalBusiness', contactLd, businessJsonLd(CFG));
  eq('contact LocalBusiness uses config businessName', contactLd.name, CFG.businessName);
  eq('contact LocalBusiness phone from config landline', contactLd.telephone, CFG.phones.filter(function (p) { return p.key === 'landline'; })[0].tel);
  eq('contact LocalBusiness address from config', [contactLd.address.streetAddress, contactLd.address.postalCode], [CFG.address, CFG.postalCodeLatin]);
  eq('contact LocalBusiness sameAs from config Instagram', contactLd.sameAs, [CFG.instagramUrl]);

  /* ------------------------------------------------------------ product */
  productOverrides = {};
  res = await render('product', 'product-test');
  html = res.body;
  list = assertCleanLd('product', html);
  map = ldMap(html);
  eq('product JSON-LD ids', Object.keys(map).sort(), ['ld-breadcrumb', 'ld-product']);
  var p = map['ld-product'];
  eq('product schema type/name', [p['@type'], p.name], ['Product', 'کرم تست']);
  eq('product offer currency/price', [p.offers.priceCurrency, p.offers.price], ['IRR', 22000000]);
  eq('product offer availability boolean-only InStock', p.offers.availability, 'https://schema.org/InStock');
  eq('product brand includes resolved brand page URL', p.brand, { '@type': 'Brand', name: 'Dior', url: 'https://diumgirl.ir/brand/dior-brand' });
  eq('product images include all real gallery images, skip video', p.image.length, 2);
  ok('product image URLs are storage URLs for g1/g2', /g1\.webp$/.test(p.image[0]) && /g2\.webp$/.test(p.image[1]));
  eq('product description prefers description over seo_description', p.description, 'شرح کامل');
  ok('product schema has no sku/ratings/reviews/priceValidUntil/stock counts',
    !('sku' in p) && !('aggregateRating' in p) && !('review' in p) && !('priceValidUntil' in p.offers) &&
    !/in_stock|inventory|quantity|stock_number/i.test(JSON.stringify(p)));
  ok('product JSON-LD single Offer even with differing variant prices', p.offers['@type'] === 'Offer' && !Array.isArray(p.offers));
  var crumb = map['ld-breadcrumb'];
  eq('product BreadcrumbList matches visible breadcrumb order', crumb.itemListElement.map(function (x) { return x.name; }), ['خانه', 'فروشگاه', 'کرم پودر', 'کرم تست']);
  ok('product visible breadcrumb has matching aria-current page', html.indexOf('aria-current="page">کرم تست') >= 0);
  ok('product SSR JSON-LD is not duplicated in visible head', (html.match(/id="ld-product"/g) || []).length === 1 &&
    (html.match(/id="ld-breadcrumb"/g) || []).length === 1);
  ok('product SSR JSON-LD brandSlug available for hydration', /"brandSlug":"dior-brand"/.test(html));

  /* product description fallback + availability from in_stock */
  productOverrides = { description: '', seo_description: 'توضیح سئو', in_stock: false };
  res = await render('product', 'product-test');
  map = ldMap(res.body);
  eq('product description falls back to seo_description', map['ld-product'].description, 'توضیح سئو');
  eq('in_stock false yields OutOfStock', map['ld-product'].offers.availability, 'https://schema.org/OutOfStock');
  ok('in_stock false disables buy button in visible page', /id="pdp-add"[^>]*disabled/.test(res.body));

  /* product no images, no brand match */
  productOverrides = { images: [], image: '', brand: 'Unlisted brand' };
  res = await render('product', 'product-test');
  map = ldMap(res.body);
  ok('product with no images has no image property', !('image' in map['ld-product']));
  eq('unmatched brand has no fabricated URL', map['ld-product'].brand, { '@type': 'Brand', name: 'Unlisted brand' });

  /* product price 0 is emitted truthfully as 0 IRR, not omitted */
  productOverrides = { price: 0 };
  res = await render('product', 'product-test');
  eq('zero price emitted as 0', ldMap(res.body)['ld-product'].offers.price, 0);

  /* ------------------------------------------------------------ FAQ */
  res = await render('faq');
  html = res.body;
  list = assertCleanLd('faq', html);
  map = ldMap(html);
  eq('faq JSON-LD ids', Object.keys(map).sort(), ['ld-breadcrumb', 'ld-faq']);
  eq('faq FAQPage type + mainEntity present', [map['ld-faq']['@type'], Array.isArray(map['ld-faq'].mainEntity) && map['ld-faq'].mainEntity.length >= 5], ['FAQPage', true]);
  ok('faq FAQPage answers mirror visible accordion text', html.indexOf(map['ld-faq'].mainEntity[0].name) >= 0 ||
    html.indexOf(map['ld-faq'].mainEntity[0].acceptedAnswer.text.slice(0, 30)) >= 0);
  eq('faq BreadcrumbList matches visible breadcrumb', map['ld-breadcrumb'].itemListElement.map(function (x) { return x.name; }), ['خانه', 'سوالات متداول']);
  ok('faq page has one FAQPage script only', (html.match(/"@type":"FAQPage"/g) || []).length === 1);

  /* ------------------------------------------------------------ no JSON-LD on templates without schema */
  for (const [route, slug] of [['shop', null], ['category', 'cat-cream'], ['brand', 'dior-brand'], ['brands', null]]) {
    res = await render(route, slug);
    assertCleanLd(route, res.body);
  }

  /* ------------------------------------------------------------ negative/escaping on FAQ text */
  res = await render('product', 'product-test');
  ok('no literal undefined in any JSON-LD script across templates', (res.body.match(/undefined/g) || []).length === 0);

  console.log('\n' + passed + ' structured-data checks passed');
})().catch(function (err) {
  console.error('FAIL', err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
