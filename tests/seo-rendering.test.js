// tests/seo-rendering.test.js — Stage 2.1 server-rendered storefront HTML.
// Mocks the public Supabase RPCs (no network) and asserts raw metadata,
// body content, JSON-LD, 404s/noindex, cache headers and fallback behavior.
// Run with: node tests/seo-rendering.test.js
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
var { renderFromRequest, renderFallback } = require(path.join(rootDir, 'api', '_lib', 'render.js'));
var renderHandler = require(path.join(rootDir, 'api', 'render.js'));

/* ------------------------------------------------------------ RPC mock */
var calls = [];
var rpcImpl = null;
global.fetch = async function (url, opts) {
  var s = String(url);
  var name = s.slice(s.lastIndexOf('/rpc/') + 5);
  var params = {};
  try { params = opts && opts.body ? JSON.parse(opts.body) : {}; } catch (e) { params = {}; }
  calls.push({ name: name, params: params });
  if (!rpcImpl) throw new Error('no rpc mock installed');
  var out = await rpcImpl(name, params);
  if (out && out.__throw) throw new Error('simulated network failure');
  if (out && out.__httpError) {
    return { ok: false, status: 500, text: async function () { return '{}'; } };
  }
  return { ok: true, status: 200, text: async function () { return JSON.stringify(out === undefined ? null : out); } };
};

/* ------------------------------------------------------------ fixtures */
function cardProduct(over) {
  return Object.assign({
    id: 'p2', name: 'محصول مشابه', slug: 'product-similar', brand: 'Dior',
    image: 'bucket/p2.webp', price: 1500000, available: true, compare_at: null,
    categories: [{ name: 'کرم پودر', slug: 'cat-cream' }], short_description: ''
  }, over || {});
}
function baseProduct(over) {
  return Object.assign({
    id: 'p1', name: 'کرم تست', slug: 'product-test', brand: 'Dior',
    image: 'bucket/main.webp',
    images: [
      { path: 'bucket/g1.webp', alt: '', kind: 'image' },
      { path: 'bucket/g2.webp', alt: '', kind: 'image' }
    ],
    price: 2200000, compare_at: null, available: true, in_stock: true,
    description: 'توضیح کامل محصول', short_description: 'کوتاه',
    seo_title: 'خرید کرم تست', seo_description: 'توضیح سئوی محصول',
    details: {},
    variants: [{ id: 'v1', name: 'روشن', price: 2200000, available: true, in_stock: true }],
    categories: [{ name: 'کرم پودر', slug: 'cat-cream' }]
  }, over || {});
}
function baseCategory(over) {
  return Object.assign({
    id: 'c1', name: 'کرم پودر', slug: 'cat-cream', image: 'bucket/cat.webp',
    image_kind: 'product', seo_title: '', seo_description: '',
    products: [cardProduct()]
  }, over || {});
}
function baseEmptyCategory(over) {
  return Object.assign({
    id: 'c2', name: 'کانتور', slug: 'cat-empty', image: '',
    image_kind: '', seo_title: '', seo_description: '', products: []
  }, over || {});
}
function baseBrand(over) {
  return Object.assign({
    id: 'b1', name: 'Dior', slug: 'dior-brand', logo: 'bucket/logo.webp',
    banner: '', description: '', products: [cardProduct()]
  }, over || {});
}
function baseHome(over) {
  return Object.assign({
    brands: [baseBrand()],
    categories: [baseCategory(), baseEmptyCategory()],
    products: [cardProduct()],
    newest: [cardProduct()],
    discounted: [],
    hero_slides: [{ mobile: 'bucket/m.webp', desktop: 'bucket/d.webp', cta_href: '/shop', cta_label: 'شروع خرید' }],
    hero_interval: 3
  }, over || {});
}

function defaultRpc(overrides) {
  overrides = overrides || {};
  return async function (name, params) {
    if (Object.prototype.hasOwnProperty.call(overrides, name)) {
      var o = overrides[name];
      return typeof o === 'function' ? o(params) : o;
    }
    switch (name) {
      case 'storefront_home': return baseHome();
      case 'storefront_product': return params.p_slug === 'product-test' ? baseProduct() : null;
      case 'storefront_category':
        if (params.p_slug === 'cat-cream') return baseCategory();
        if (params.p_slug === 'cat-empty') return baseEmptyCategory();
        return null;
      case 'storefront_brand': return params.p_slug === 'dior-brand' ? baseBrand() : null;
      case 'storefront_brands': return [baseBrand()];
      case 'storefront_search': return { total: 1, items: [cardProduct()] };
      case 'storefront_settings': return { max_qty_per_line: 5 };
      default: return null;
    }
  };
}

async function render(route, slug, query) {
  calls = [];
  var u = new URL('http://localhost/api/render');
  u.searchParams.set('__route', route);
  if (slug != null) u.searchParams.set('__slug', slug);
  if (query) {
    Object.keys(query).forEach(function (k) { u.searchParams.set(k, query[k]); });
  }
  return renderFromRequest(u);
}

/* ------------------------------------------------------------ helpers */
function ldScripts(html) {
  var out = {};
  var re = /<script type="application\/ld\+json" id="([^"]+)">([\s\S]*?)<\/script>/g;
  var m;
  while ((m = re.exec(html))) {
    if (Object.prototype.hasOwnProperty.call(out, m[1])) out[m[1] + '__DUPLICATE'] = true;
    out[m[1]] = JSON.parse(m[2]);
  }
  return out;
}
function count(html, needle) {
  return html.split(needle).length - 1;
}
function ssrData(html) {
  var m = html.match(/<script type="application\/json" id="dium-ssr-data">([\s\S]*?)<\/script>/);
  return m ? JSON.parse(m[1]) : null;
}
function meta(html, attr, key) {
  var re = new RegExp('<meta ' + attr + '="' + key + '" content="([^"]*)"');
  var m = html.match(re);
  return m ? m[1] : null;
}
function canonical(html) {
  var m = html.match(/<link rel="canonical" href="([^"]*)"/);
  return m ? m[1] : null;
}
function title(html) {
  var m = html.match(/<title>([\s\S]*?)<\/title>/);
  return m ? m[1] : null;
}
function openTag(html, id) {
  var re = new RegExp('<[a-z0-9]+\\b[^>]*\\bid="' + id + '"[^>]*>', 'i');
  var m = html.match(re);
  return m ? m[0] : '';
}
function headOf(html) {
  var m = html.match(/<head>[\s\S]*?<\/head>/i);
  return m ? m[0] : '';
}

(async function main() {
  /* ------------------------------------------------------------ config */
  var vercel = JSON.parse(fs.readFileSync(path.join(rootDir, 'vercel.json'), 'utf8'));
  ok('vercel functions include site/** for api/render.js',
    vercel.functions && vercel.functions['api/render.js'] && vercel.functions['api/render.js'].includeFiles === 'site/**');
  ok('vercel config does not combine legacy routes with rewrites/headers/cleanUrls/trailingSlash',
    !Object.prototype.hasOwnProperty.call(vercel, 'routes') &&
    Array.isArray(vercel.rewrites) && Array.isArray(vercel.headers) &&
    vercel.cleanUrls === true && vercel.trailingSlash === false);
  var rewrites = vercel.rewrites || [];
  function hasRewrite(source, destPart) {
    return rewrites.some(function (r) { return r.source === source && String(r.destination || '').indexOf(destPart) >= 0; });
  }
  ok('vercel rewrites send / and static routes to the renderer',
    hasRewrite('/', '/api/render?__route=home') &&
    hasRewrite('/shop', '/api/render?__route=shop') &&
    hasRewrite('/brands', '/api/render?__route=brands') &&
    hasRewrite('/faq', '/api/render?__route=faq'));
  ok('vercel rewrites cover bare + parameterized product/category/brand',
    hasRewrite('/product', '/api/render?__route=product') &&
    hasRewrite('/product/:slug', '/api/render?__route=product&__slug=:slug') &&
    hasRewrite('/category', '/api/render?__route=category') &&
    hasRewrite('/category/:slug', '/api/render?__route=category&__slug=:slug') &&
    hasRewrite('/brand', '/api/render?__route=brand') &&
    hasRewrite('/brand/:slug', '/api/render?__route=brand&__slug=:slug'));
  ok('vercel keeps the sitemap rewrite and drops old wildcard shell rewrites',
    rewrites.some(function (r) { return r.source === '/sitemap.xml' && String(r.destination || '').indexOf('storefront-sitemap') >= 0; }) &&
    JSON.stringify(rewrites).indexOf('/product/(.*)') < 0);
  ok('vercel has no duplicate rewrite sources', new Set(rewrites.map(function (r) { return r.source; })).size === rewrites.length);
  /* Shells must not sit at public static paths, otherwise Vercel serves the
     static file before applying the rewrite and SSR never runs. */
  var shellFiles = ['index.html', 'shop.html', 'product.html', 'category.html', 'brand.html', 'brands.html', 'faq.html'];
  ok('Vercel output root has no static shell files that would preempt SSR rewrites',
    shellFiles.every(function (f) { return !fs.existsSync(path.join(rootDir, 'site', f)); }));
  ok('SSR shells live under site/_shells/ and are bundled via includeFiles',
    shellFiles.every(function (f) { return fs.existsSync(path.join(rootDir, 'site', '_shells', f)); }) &&
    vercel.functions['api/render.js'].includeFiles === 'site/**');
  var renderLibSrc = fs.readFileSync(path.join(rootDir, 'api', '_lib', 'render.js'), 'utf8');
  ok('renderer maps every route to its _shells shell',
    shellFiles.every(function (f) { return renderLibSrc.indexOf("'_shells/" + f + "'") >= 0; }));
  var robotsTxt = fs.readFileSync(path.join(rootDir, 'site', 'robots.txt'), 'utf8');
  ok('robots + Vercel headers keep /_shells templates out of search',
    /^Disallow: \/_shells\s*$/m.test(robotsTxt) &&
    (vercel.headers || []).some(function (h) { return h.source === '/_shells/(.*)' && (h.headers || []).some(function (x) { return x.key === 'X-Robots-Tag' && /noindex/.test(x.value); }); }));
  var uiSrc = fs.readFileSync(path.join(rootDir, 'site', 'shop', 'shop-ui.js'), 'utf8');
  ok('client setMeta/jsonLd are no-ops under SSR', /function setMeta\(opts\) \{\s*if \(isSsr\(\)\) return;/.test(uiSrc) &&
    /function jsonLd\(id, data\) \{\s*if \(isSsr\(\)\) return;/.test(uiSrc));

  /* ------------------------------------------------------------ home */
  rpcImpl = defaultRpc();
  var res = await render('home');
  var html = res.body;
  eq('home status 200', res.status, 200);
  eq('home cache indexable', res.headers['Cache-Control'], 'public, s-maxage=300, stale-while-revalidate=600');
  eq('home content-type', res.headers['Content-Type'], 'text/html; charset=utf-8');
  eq('home nosniff', res.headers['X-Content-Type-Options'], 'nosniff');
  ok('home html marked server-rendered', /<html[^>]*data-ssr="home"/.test(html));
  eq('home title', title(html), 'دیوم | فروشگاه آنلاین لوازم آرایشی');
  eq('home canonical', canonical(html), 'https://diumgirl.ir/');
  eq('home description', meta(html, 'name', 'description'), 'فروشگاه آنلاین دیوم؛ خرید لوازم آرایشی با ارسال پستی و پرداخت کارت‌به‌کارت.');
  eq('home one h1', count(html, '<h1'), 1);
  ok('home h1 present in raw HTML', html.indexOf('دیوم؛ فروشگاه آنلاین لوازم آرایشی') >= 0);
  var homeLd = ldScripts(html);
  eq('home JSON-LD set', Object.keys(homeLd).sort(), ['ld-org', 'ld-site']);
  eq('home WebSite JSON-LD', homeLd['ld-site']['@type'], 'WebSite');
  eq('home LocalBusiness JSON-LD', homeLd['ld-org']['@type'], 'LocalBusiness');
  eq('home LocalBusiness @id matches WebSite publisher', homeLd['ld-site'].publisher['@id'], homeLd['ld-org']['@id']);
  eq('home SearchAction target', homeLd['ld-site'].potentialAction.target, 'https://diumgirl.ir/shop?q={search_term_string}');
  eq('home ld-site url uses fixed origin', homeLd['ld-site'].url, 'https://diumgirl.ir/');
  ok('home hero slides server-rendered', html.indexOf('shop-hero__slide') >= 0 && !/id="shop-hero"[^>]*is-fallback/.test(html));
  ok('home brand links server-rendered', html.indexOf('href="/brand/dior-brand"') >= 0);
  ok('home category links server-rendered', html.indexOf('href="/category/cat-cream"') >= 0);
  ok('home product links server-rendered', html.indexOf('href="/product/product-similar"') >= 0);
  ok('home skeleton cards replaced', html.indexOf('shop-card--skeleton') < 0);
  ok('home FAQ rendered and visible', !/<section[^>]*id="home-faq"[^>]*hidden/.test(html) &&
    html.indexOf('data-faq-item="shipping"') >= 0 && html.indexOf('href="/faq"') >= 0);
  var homeSsr = ssrData(html);
  eq('home ssr data route', homeSsr && homeSsr.route, 'home');
  ok('home ssr data embeds home payload', homeSsr && homeSsr.data && homeSsr.data.home && Array.isArray(homeSsr.data.home.categories));
  eq('home single title/canonical/description', [count(headOf(html), '<title>'), count(html, 'rel="canonical"'), count(headOf(html), 'name="description"')], [1, 1, 1]);
  ok('home removes static meta keywords', html.indexOf('name="keywords"') < 0);

  /* ------------------------------------------------------------ shop */
  rpcImpl = defaultRpc();
  res = await render('shop');
  html = res.body;
  eq('shop status 200', res.status, 200);
  eq('shop cache indexable', res.headers['Cache-Control'], 'public, s-maxage=300, stale-while-revalidate=600');
  eq('shop canonical', canonical(html), 'https://diumgirl.ir/shop');
  eq('shop no noindex', meta(html, 'name', 'robots'), null);
  ok('shop html marked data-ssr=shop', /<html[^>]*data-ssr="shop"/.test(html));
  ok('shop grid has product links', html.indexOf('href="/product/product-similar"') >= 0);
  ok('shop facets have category and brand links', html.indexOf('href="/category/cat-cream"') >= 0 && html.indexOf('href="/brand/dior-brand"') >= 0);
  ok('shop filter selects server-rendered', html.indexOf('<option value="cat-cream">کرم پودر</option>') >= 0 &&
    html.indexOf('<option value="dior-brand">Dior</option>') >= 0 &&
    html.indexOf('<option value="price_asc"') >= 0);
  ok('shop pagination hidden on single page', /id="shop-pagination"[^>]*hidden/.test(html));
  ok('shop disabled pager anchors have no href', !/href=/.test(openTag(html, 'shop-prev')) && /aria-disabled="true"/.test(openTag(html, 'shop-prev')));
  var shopSsr = ssrData(html);
  eq('shop ssr data route', shopSsr && shopSsr.route, 'shop');
  eq('shop ssr page', shopSsr && shopSsr.data.page, 1);
  ok('shop ssr result embedded', shopSsr && shopSsr.data && shopSsr.data.result && shopSsr.data.result.total === 1);
  eq('shop grid count text', (html.match(/id="shop-count"[^>]*>([^<]*)</) || [])[1], '۱ محصول');

  /* shop query variant */
  rpcImpl = defaultRpc();
  res = await render('shop', null, { q: 'کرم', sort: 'price_asc' });
  html = res.body;
  eq('shop variant status 200', res.status, 200);
  eq('shop variant robots', meta(html, 'name', 'robots'), 'noindex, follow');
  eq('shop variant canonical clean', canonical(html), 'https://diumgirl.ir/shop');
  eq('shop variant cache', res.headers['Cache-Control'], 'public, s-maxage=60, stale-while-revalidate=300');
  var searchCall = calls.filter(function (c) { return c.name === 'storefront_search'; })[0];
  ok('shop variant passes query/sort to RPC', searchCall && searchCall.params.p_query === 'کرم' && searchCall.params.p_sort === 'price_asc');
  ok('shop variant SSR renders filtered result', html.indexOf('href="/product/product-similar"') >= 0);
  ok('shop variant reflects filter input value', /id="filter-q"[^>]*value="کرم"/.test(html));

  /* shop pagination (indexable self-canonical + crawlable anchors) */
  rpcImpl = defaultRpc({
    storefront_search: function () { return { total: 60, items: [cardProduct()] }; }
  });
  res = await render('shop', null, { page: '2' });
  html = res.body;
  eq('shop page 2 status 200', res.status, 200);
  eq('shop page 2 canonical self', canonical(html), 'https://diumgirl.ir/shop?page=2');
  eq('shop page 2 no noindex', meta(html, 'name', 'robots'), null);
  ok('shop page 2 title has page number', title(html).indexOf('صفحه ۲') === 0);
  ok('shop page 2 pagination visible', !/id="shop-pagination"[^>]*hidden/.test(html));
  ok('shop page 2 prev/next are real anchors', /id="shop-prev"[^>]*href="\/shop"/.test(html) &&
    /id="shop-next"[^>]*href="\/shop\?page=3"/.test(html));
  var page2Call = calls.filter(function (c) { return c.name === 'storefront_search'; })[0];
  eq('shop page 2 offset', [page2Call.params.p_offset, page2Call.params.p_limit], [24, 24]);

  /* shop invalid / page=1 variants are noindex canonical /shop */
  res = await render('shop', null, { page: '1' });
  eq('shop page=1 noindex', meta(res.body, 'name', 'robots'), 'noindex, follow');
  eq('shop page=1 canonical', canonical(res.body), 'https://diumgirl.ir/shop');
  res = await render('shop', null, { page: 'abc' });
  eq('shop invalid page noindex', meta(res.body, 'name', 'robots'), 'noindex, follow');
  eq('shop invalid page canonical', canonical(res.body), 'https://diumgirl.ir/shop');

  /* ------------------------------------------------------------ product */
  rpcImpl = defaultRpc();
  res = await render('product', 'product-test');
  html = res.body;
  eq('product status 200', res.status, 200);
  eq('product cache indexable', res.headers['Cache-Control'], 'public, s-maxage=300, stale-while-revalidate=600');
  ok('product html marked data-ssr=product', /<html[^>]*data-ssr="product"/.test(html));
  eq('product title from seo_title', title(html), 'خرید کرم تست');
  eq('product description from seo_description', meta(html, 'name', 'description'), 'توضیح سئوی محصول');
  eq('product canonical', canonical(html), 'https://diumgirl.ir/product/product-test');
  eq('product og:type', meta(html, 'property', 'og:type'), 'product');
  eq('product og:url matches canonical', meta(html, 'property', 'og:url'), 'https://diumgirl.ir/product/product-test');
  ok('product og:image is first gallery image', /\/storage\/v1\/object\/public\/product-media\/bucket\/g1\.webp$/.test(meta(html, 'property', 'og:image') || ''));
  eq('product one h1', count(html, '<h1'), 1);
  ok('product h1 is product name', /<h1 class="shop-pdp__title">کرم تست<\/h1>/.test(html));
  ok('product body rendered (not loading placeholder)',
    html.indexOf('shop-pdp') >= 0 &&
    !/<div id="product-root"><div class="shop-empty">در حال بارگذاری…<\/div><\/div>/.test(html));
  ok('product visible breadcrumb has category link', /<nav class="shop-breadcrumb"[\s\S]*?href="\/category\/cat-cream"[\s\S]*?<\/nav>/.test(html));
  ok('product similar products server-rendered', html.indexOf('id="pdp-similar"') >= 0 && html.indexOf('href="/product/product-similar"') >= 0);
  ok('product add-to-cart controls present', html.indexOf('id="pdp-add"') >= 0 && html.indexOf('id="pdp-qty"') >= 0);
  var pLd = ldScripts(html);
  eq('product JSON-LD ids', Object.keys(pLd).sort(), ['ld-breadcrumb', 'ld-product']);
  var ld = pLd['ld-product'];
  eq('product JSON-LD type', ld['@type'], 'Product');
  eq('product JSON-LD name', ld.name, 'کرم تست');
  eq('product JSON-LD brand with URL', ld.brand, { '@type': 'Brand', name: 'Dior', url: 'https://diumgirl.ir/brand/dior-brand' });
  eq('product JSON-LD currency IRR', ld.offers.priceCurrency, 'IRR');
  eq('product JSON-LD price = toman x 10', ld.offers.price, 22000000);
  eq('product JSON-LD availability InStock', ld.offers.availability, 'https://schema.org/InStock');
  eq('product JSON-LD url', ld.offers.url, 'https://diumgirl.ir/product/product-test');
  eq('product JSON-LD all images', ld.image.length, 2);
  ok('product JSON-LD image urls point at gallery files',
    /\/product-media\/bucket\/g1\.webp$/.test(ld.image[0]) && /\/product-media\/bucket\/g2\.webp$/.test(ld.image[1]));
  eq('product JSON-LD description prefers description', ld.description, 'توضیح کامل محصول');
  var ldRaw = JSON.stringify(ld);
  ok('product JSON-LD has no IRT/ratings/reviews/priceValidUntil/stock numbers',
    ldRaw.indexOf('IRT') < 0 && ldRaw.indexOf('aggregateRating') < 0 && ldRaw.indexOf('review') < 0 &&
    ldRaw.indexOf('priceValidUntil') < 0 && !/in_stock|stock_quantity|inventoryLevel/i.test(ldRaw));
  var crumb = pLd['ld-breadcrumb'];
  eq('product breadcrumb type', crumb['@type'], 'BreadcrumbList');
  eq('product breadcrumb names', crumb.itemListElement.map(function (x) { return x.name; }), ['خانه', 'فروشگاه', 'کرم پودر', 'کرم تست']);
  eq('product breadcrumb items', crumb.itemListElement.map(function (x) { return x.item; }), [
    'https://diumgirl.ir/', 'https://diumgirl.ir/shop', 'https://diumgirl.ir/category/cat-cream', 'https://diumgirl.ir/product/product-test'
  ]);
  var pSsr = ssrData(html);
  eq('product ssr route', pSsr && pSsr.route, 'product');
  eq('product ssr payload slug', pSsr && pSsr.data.product.slug, 'product-test');
  ok('product ssr payload has settings + similar', pSsr.data.settings.max_qty_per_line === 5 && pSsr.data.similar.length === 1);
  eq('product single title/canonical/description/og:title', [count(headOf(html), '<title>'), count(html, 'rel="canonical"'), count(headOf(html), 'name="description"'), count(headOf(html), 'property="og:title"')], [1, 1, 1, 1]);
  ok('product drops static generic description', html.indexOf('خرید لوازم آرایشی با ارسال پستی و پرداخت کارت‌به‌کارت.') < 0);
  ok('product page keeps storefront scripts', html.indexOf('/shop/shop-product.js') >= 0 && html.indexOf('/shop/shop-ui.js') >= 0);

  /* product description fallback: description -> seo_description */
  rpcImpl = defaultRpc({
    storefront_product: function (params) {
      if (params.p_slug !== 'product-test') return null;
      return baseProduct({ description: '', seo_description: 'فقط توضیح سئو' });
    }
  });
  res = await render('product', 'product-test');
  eq('product JSON-LD falls back to seo_description', ldScripts(res.body)['ld-product'].description, 'فقط توضیح سئو');

  /* out of stock availability (boolean only) */
  rpcImpl = defaultRpc({
    storefront_product: function (params) {
      return params.p_slug === 'product-test' ? baseProduct({ available: false }) : null;
    }
  });
  res = await render('product', 'product-test');
  eq('unavailable product JSON-LD OutOfStock', ldScripts(res.body)['ld-product'].offers.availability, 'https://schema.org/OutOfStock');
  ok('unavailable product buy button disabled', /id="pdp-add"[^>]*disabled/.test(res.body));

  /* product with image only in legacy `image` field */
  rpcImpl = defaultRpc({
    storefront_product: function (params) {
      return params.p_slug === 'product-test' ? baseProduct({ images: [], image: 'bucket/main.webp' }) : null;
    }
  });
  res = await render('product', 'product-test');
  eq('product JSON-LD image falls back to product.image', ldScripts(res.body)['ld-product'].image.length, 1);
  ok('product JSON-LD fallback image uses product-photos bucket', /\/product-photos\/bucket\/main\.webp$/.test(ldScripts(res.body)['ld-product'].image[0]));

  /* product with no images at all: omit image (do not fabricate) */
  rpcImpl = defaultRpc({
    storefront_product: function (params) {
      return params.p_slug === 'product-test' ? baseProduct({ images: [], image: '' }) : null;
    }
  });
  res = await render('product', 'product-test');
  ok('product with no images omits JSON-LD image', !Object.prototype.hasOwnProperty.call(ldScripts(res.body)['ld-product'], 'image'));
  ok('product with no images renders empty gallery state', res.body.indexOf('shop-gallery__main--empty') >= 0);

  /* product without category: no category crumb, no similar fetch */
  rpcImpl = defaultRpc({
    storefront_product: function (params) {
      return params.p_slug === 'product-test' ? baseProduct({ categories: [] }) : null;
    }
  });
  res = await render('product', 'product-test');
  eq('no-category product breadcrumb has 3 items', ldScripts(res.body)['ld-breadcrumb'].itemListElement.length, 3);
  var brandSearch = calls.filter(function (c) { return c.name === 'storefront_search' && c.params.p_brand === 'dior-brand'; });
  ok('no-category product falls back to brand search for related products', brandSearch.length === 1);
  ok('no-category product still renders server-side related product links', res.body.indexOf('href="/product/product-similar"') >= 0);
  ok('product PDP brand link points to brand page', res.body.indexOf('class="shop-pdp__brand" href="/brand/dior-brand"') >= 0);

  /* product unknown + bare product */
  rpcImpl = defaultRpc();
  res = await render('product', 'missing-slug');
  eq('unknown product status 404', res.status, 404);
  eq('unknown product no-store', res.headers['Cache-Control'], 'no-store');
  eq('unknown product X-Robots-Tag', res.headers['X-Robots-Tag'], 'noindex, follow');
  ok('unknown product HTML has noindex meta', /<meta name="robots" content="noindex, follow">/.test(res.body));
  eq('unknown product has no canonical', canonical(res.body), null);
  eq('unknown product has no JSON-LD', Object.keys(ldScripts(res.body)).length, 0);
  eq('unknown product 404 h1', (res.body.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1], 'صفحه پیدا نشد');
  ok('unknown product 404 links back to shop', res.body.indexOf('href="/shop"') >= 0);

  res = await render('product', null);
  eq('bare /product status 404', res.status, 404);
  res = await render('category', null);
  eq('bare /category status 404', res.status, 404);
  res = await render('brand', null);
  eq('bare /brand status 404', res.status, 404);
  res = await render('nonsense', null);
  eq('unknown route status 404', res.status, 404);

  /* RPC failure -> static shell fallback, no-store + noindex, no data-ssr */
  rpcImpl = defaultRpc({ storefront_product: { __throw: true } });
  res = await render('product', 'product-test');
  eq('fallback status 200', res.status, 200);
  eq('fallback cache no-store', res.headers['Cache-Control'], 'no-store');
  eq('fallback X-Robots-Tag noindex', res.headers['X-Robots-Tag'], 'noindex, follow');
  ok('fallback adds noindex meta', /<meta name="robots" content="noindex, follow">/.test(res.body));
  ok('fallback leaves shell unmarked for client hydration', !/<html[^>]*data-ssr/.test(res.body));
  ok('fallback keeps client scripts', res.body.indexOf('/shop/shop-product.js') >= 0);
  ok('fallback does not embed ssr data', res.body.indexOf('dium-ssr-data') < 0);

  rpcImpl = defaultRpc({ storefront_home: { __httpError: true } });
  res = await render('home');
  eq('home RPC http failure fallback no-store', res.headers['Cache-Control'], 'no-store');
  ok('home fallback noindex', /<meta name="robots" content="noindex, follow">/.test(res.body));

  /* api/render.js handler error path: static shell, status 200, no-store */
  function makeRes() {
    return {
      statusCode: 0,
      headers: {},
      body: null,
      setHeader: function (k, v) { this.headers[String(k).toLowerCase()] = String(v); },
      end: function (body) { this.body = body == null ? '' : String(body); }
    };
  }
  rpcImpl = defaultRpc({
    storefront_home: { __throw: true },
    storefront_search: { __throw: true },
    storefront_product: { __throw: true },
    storefront_category: { __throw: true },
    storefront_brand: { __throw: true },
    storefront_brands: { __throw: true },
    storefront_settings: { __throw: true }
  });
  var handlerCases = [
    ['/api/render?__route=home', 'home'],
    ['/api/render?__route=shop', 'catalog'],
    ['/api/render?__route=product&__slug=product-test', 'product'],
    ['/api/render?__route=category&__slug=cat-cream', 'category'],
    ['/api/render?__route=brand&__slug=dior-brand', 'brand'],
    ['/api/render?__route=brands', 'brands']
  ];
  for (var hc = 0; hc < handlerCases.length; hc++) {
    var hUrl = handlerCases[hc][0];
    var hPage = handlerCases[hc][1];
    var hRes = makeRes();
    await renderHandler({ method: 'GET', url: hUrl }, hRes);
    eq('handler RPC failure ' + hPage + ': status 200', hRes.statusCode, 200);
    eq('handler RPC failure ' + hPage + ': Cache-Control no-store', hRes.headers['cache-control'], 'no-store');
    eq('handler RPC failure ' + hPage + ': X-Robots-Tag noindex', hRes.headers['x-robots-tag'], 'noindex, follow');
    ok('handler RPC failure ' + hPage + ': returns existing static shell with body markup',
      hRes.body.length > 1000 &&
      hRes.body.indexOf('<body class="shop-body" data-shop-page="' + hPage + '">') >= 0 &&
      /<meta name="robots" content="noindex, follow">/.test(hRes.body) &&
      !/<html[^>]*data-ssr/.test(hRes.body) &&
      hRes.body.indexOf('dium-ssr-data') < 0);
    eq('handler RPC failure ' + hPage + ': Content-Type html', hRes.headers['content-type'], 'text/html; charset=utf-8');
    eq('handler RPC failure ' + hPage + ': Content-Length matches body', hRes.headers['content-length'], String(Buffer.byteLength(hRes.body, 'utf8')));
  }
  ok('handler product fallback keeps the existing client script', (function () {
    var r = renderFallback('product');
    return r.status === 200 && r.headers['Cache-Control'] === 'no-store' && r.body.indexOf('/shop/shop-product.js') >= 0;
  })());
  (function () {
    var routes = [['home', 'home'], ['shop', 'catalog'], ['product', 'product'], ['category', 'category'], ['brand', 'brand'], ['brands', 'brands'], ['faq', 'faq']];
    routes.forEach(function (pair) {
      var r = renderFallback(pair[0]);
      eq('renderFallback ' + pair[0] + ' serves static shell 200 no-store', [r.status, r.headers['Cache-Control'], r.body.indexOf('data-shop-page="' + pair[1] + '"') >= 0], [200, 'no-store', true]);
    });
  })();
  var badRes = makeRes();
  await renderHandler({ method: 'GET', url: 'http://[' }, badRes);
  eq('handler unexpected exception falls back to static shell (not empty 500)', [badRes.statusCode, badRes.headers['cache-control']], [200, 'no-store']);
  ok('handler unexpected exception body is a real static shell', badRes.body.length > 1000 && badRes.body.indexOf('data-shop-page="home"') >= 0 && /<meta name="robots" content="noindex, follow">/.test(badRes.body));

  /* ------------------------------------------------------------ category */
  rpcImpl = defaultRpc();
  res = await render('category', 'cat-cream');
  html = res.body;
  eq('category status 200', res.status, 200);
  eq('category cache indexable', res.headers['Cache-Control'], 'public, s-maxage=300, stale-while-revalidate=600');
  ok('category html marked data-ssr=category', /<html[^>]*data-ssr="category"/.test(html));
  eq('category title', title(html), 'کرم پودر | دیوم');
  eq('category canonical', canonical(html), 'https://diumgirl.ir/category/cat-cream');
  eq('category empty seo_description omits meta description', meta(html, 'name', 'description'), null);
  eq('category one h1', count(html, '<h1'), 1);
  ok('category h1', /<h1>کرم پودر<\/h1>/.test(html));
  ok('category product links rendered', html.indexOf('href="/product/product-similar"') >= 0);
  eq('category no noindex when products exist', meta(html, 'name', 'robots'), null);
  var cSsr = ssrData(html);
  eq('category ssr route', cSsr && cSsr.route, 'category');
  eq('category ssr payload slug', cSsr && cSsr.data.category.slug, 'cat-cream');

  /* category with seo_title/seo_description uses them */
  rpcImpl = defaultRpc({
    storefront_category: function (params) {
      return params.p_slug === 'cat-cream'
        ? baseCategory({ seo_title: 'خرید کرم پودر', seo_description: 'توضیح دسته' })
        : null;
    }
  });
  res = await render('category', 'cat-cream');
  eq('category seo_title wins', title(res.body), 'خرید کرم پودر | دیوم');
  eq('category seo_description used', meta(res.body, 'name', 'description'), 'توضیح دسته');

  /* empty category: noindex until it has products */
  rpcImpl = defaultRpc();
  res = await render('category', 'cat-empty');
  html = res.body;
  eq('empty category status 200', res.status, 200);
  eq('empty category robots noindex follow', meta(html, 'name', 'robots'), 'noindex, follow');
  eq('empty category cache noindex', res.headers['Cache-Control'], 'public, s-maxage=60, stale-while-revalidate=300');
  eq('empty category canonical self', canonical(html), 'https://diumgirl.ir/category/cat-empty');
  ok('empty category renders empty grid message', html.indexOf('محصولی برای نمایش نیست') >= 0);
  res = await render('category', 'missing-cat');
  eq('unknown category status 404', res.status, 404);
  ok('unknown category noindex meta', /<meta name="robots" content="noindex, follow">/.test(res.body));

  /* ------------------------------------------------------------ brand */
  rpcImpl = defaultRpc();
  res = await render('brand', 'dior-brand');
  html = res.body;
  eq('brand status 200', res.status, 200);
  ok('brand html marked data-ssr=brand', /<html[^>]*data-ssr="brand"/.test(html));
  eq('brand title', title(html), 'Dior | دیوم');
  eq('brand canonical', canonical(html), 'https://diumgirl.ir/brand/dior-brand');
  eq('brand empty description omits meta description', meta(html, 'name', 'description'), null);
  eq('brand one h1', count(html, '<h1'), 1);
  ok('brand h1', /<h1>Dior<\/h1>/.test(html));
  ok('brand product links rendered', html.indexOf('href="/product/product-similar"') >= 0);
  ok('brand logo rendered', /class="shop-page-head__logo"/.test(html));
  var bSsr = ssrData(html);
  eq('brand ssr route', bSsr && bSsr.route, 'brand');
  eq('brand ssr payload slug', bSsr && bSsr.data.brand.slug, 'dior-brand');
  res = await render('brand', 'missing-brand');
  eq('unknown brand status 404', res.status, 404);
  ok('unknown brand noindex meta', /<meta name="robots" content="noindex, follow">/.test(res.body));

  /* brand with description */
  rpcImpl = defaultRpc({
    storefront_brand: function (params) {
      return params.p_slug === 'dior-brand' ? baseBrand({ description: 'توضیح برند' }) : null;
    }
  });
  res = await render('brand', 'dior-brand');
  eq('brand description used when present', meta(res.body, 'name', 'description'), 'توضیح برند');

  /* brands listing */
  rpcImpl = defaultRpc();
  res = await render('brands');
  html = res.body;
  eq('brands status 200', res.status, 200);
  ok('brands html marked data-ssr=brands', /<html[^>]*data-ssr="brands"/.test(html));
  eq('brands title', title(html), 'برندها | دیوم');
  eq('brands canonical', canonical(html), 'https://diumgirl.ir/brands');
  ok('brands h1', /<h1>برندها<\/h1>/.test(html));
  ok('brands card links rendered', html.indexOf('href="/brand/dior-brand"') >= 0);
  var brandsSsr = ssrData(html);
  eq('brands ssr route', brandsSsr && brandsSsr.route, 'brands');
  ok('brands ssr payload list', brandsSsr && brandsSsr.data.brands.length === 1);

  /* ------------------------------------------------------------ FAQ */
  rpcImpl = defaultRpc();
  res = await render('faq');
  html = res.body;
  eq('faq status 200', res.status, 200);
  eq('faq cache indexable', res.headers['Cache-Control'], 'public, s-maxage=300, stale-while-revalidate=600');
  ok('faq html marked data-ssr=faq', /<html[^>]*data-ssr="faq"/.test(html));
  eq('faq title', title(html), 'سوالات متداول | فروشگاه اینترنتی دیوم');
  eq('faq canonical', canonical(html), 'https://diumgirl.ir/faq');
  ok('faq accordion server-rendered', html.indexOf('id="faq-list"') >= 0 &&
    html.indexOf('<details class="shop-faq__item" data-faq-item="shipping">') >= 0 &&
    html.indexOf('href="/shop"') >= 0);
  var faqLd = ldScripts(html);
  eq('faq JSON-LD ids', Object.keys(faqLd).sort(), ['ld-breadcrumb', 'ld-faq']);
  eq('faq FAQPage type', faqLd['ld-faq']['@type'], 'FAQPage');
  ok('faq FAQPage has questions/answers', Array.isArray(faqLd['ld-faq'].mainEntity) && faqLd['ld-faq'].mainEntity.length >= 5 &&
    faqLd['ld-faq'].mainEntity[0]['@type'] === 'Question' &&
    faqLd['ld-faq'].mainEntity[0].acceptedAnswer['@type'] === 'Answer');
  eq('faq breadcrumb names', faqLd['ld-breadcrumb'].itemListElement.map(function (x) { return x.name; }), ['خانه', 'سوالات متداول']);
  eq('faq single title/canonical/description', [count(headOf(html), '<title>'), count(html, 'rel="canonical"'), count(headOf(html), 'name="description"')], [1, 1, 1]);

  /* ------------------------------------------------------------ escaping */
  var nasty = '<script>alert("x")</script> & \'q\'';
  rpcImpl = defaultRpc({
    storefront_product: function (params) {
      return params.p_slug === 'product-test'
        ? baseProduct({
          name: nasty,
          seo_title: 'عنوان <b>تست</b>',
          seo_description: 'توضیح "نقل" <img src=x onerror=1>',
          description: 'شرح <script>bad()</script>'
        })
        : null;
    }
  });
  res = await render('product', 'product-test');
  html = res.body;
  ok('nasty product name is HTML-escaped in body', html.indexOf('<script>alert("x")</script>') < 0 &&
    html.indexOf('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;') >= 0);
  eq('nasty title is HTML-escaped', title(html), 'عنوان &lt;b&gt;تست&lt;/b&gt;');
  var nastyLdRaw = (html.match(/<script type="application\/ld\+json" id="ld-product">([\s\S]*?)<\/script>/) || [])[1] || '';
  ok('nasty JSON-LD escapes < > & (no raw closing script)', nastyLdRaw.indexOf('</script>') < 0 &&
    nastyLdRaw.indexOf('<script>') < 0 && nastyLdRaw.indexOf('\\u003c') >= 0);
  eq('nasty JSON-LD parses back to original name', JSON.parse(nastyLdRaw).name, nasty);
  eq('nasty JSON-LD description escaped but parseable', JSON.parse(nastyLdRaw).description, 'شرح <script>bad()</script>');

  /* ------------------------------------------------------------ summary */
  console.log('\n' + passed + ' SSR SEO checks passed');
})().catch(function (err) {
  console.error('FAIL', err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
