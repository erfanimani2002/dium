// tests/seo-indexing.test.js — Stage 2.3 indexing policy (robots, headers,
// noindex/canonical rules for /shop queries, pagination, empty categories,
// 404s and transactional pages).
// Run with: node tests/seo-indexing.test.js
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
var { renderFromRequest } = require(path.join(rootDir, 'api', 'render.js'));

/* ------------------------------------------------------------ static policy */
var robots = read('site/robots.txt');
ok('robots allows storefront', /^User-agent: \*\s*$/m.test(robots) && /^Allow: \/\s*$/m.test(robots));
ok('robots disallows manager, track and transactional pages',
  ['/manager', '/track', '/cart', '/wishlist', '/checkout', '/order'].every(function (p) {
    return new RegExp('^Disallow: ' + p.replace('/', '\\/') + '\\s*$', 'm').test(robots);
  }));
ok('robots does not disallow indexable storefront routes',
  ['/shop', '/products', '/product', '/category', '/brand', '/brands', '/faq', '/contact', '/privacy', '/terms', '/shipping-returns'].every(function (p) {
    return !new RegExp('^Disallow: ' + p.replace('/', '\\/') + '\\s*$', 'm').test(robots);
  }));
ok('robots does not block noindex shop query variants so meta can be read',
  !/^Disallow:.*\?/m.test(robots) && !/^Disallow:.*shop/m.test(robots));
ok('robots disallows the renderer endpoint and points at the sitemap',
  /^Disallow: \/api\/\s*$/m.test(robots) && /^Sitemap: https:\/\/diumgirl\.ir\/sitemap\.xml\s*$/m.test(robots));

var transactional = {
  'site/cart.html': '/cart',
  'site/checkout.html': '/checkout',
  'site/wishlist.html': '/wishlist',
  'site/order.html': '/order',
  'site/order/success.html': '/order/success'
};
Object.keys(transactional).forEach(function (file) {
  ok(file + ': meta robots noindex, nofollow', /<meta name="robots" content="noindex, nofollow">/.test(read(file)));
});
ok('manager + track meta robots noindex, nofollow',
  /<meta name="robots" content="noindex, nofollow">/.test(read('site/manager.html')) &&
  /<meta name="robots" content="noindex, nofollow">/.test(read('site/track.html')));
ok('404 page is noindex, follow with no canonical',
  /<meta name="robots" content="noindex, follow">/.test(read('site/404.html')) &&
  !/rel="canonical"/.test(read('site/404.html')));

var vercel = JSON.parse(read('vercel.json'));
function xRobotsSources(cfg) {
  return (cfg.headers || []).filter(function (rule) {
    return (rule.headers || []).some(function (h) { return h.key.toLowerCase() === 'x-robots-tag' && /noindex/.test(h.value); });
  }).map(function (rule) { return rule.source; });
}
var xr = xRobotsSources(vercel);
['/manager', '/track', '/cart', '/wishlist', '/checkout', '/order'].forEach(function (p) {
  ok('vercel X-Robots-Tag covers ' + p, xr.indexOf(p) >= 0);
});
ok('vercel X-Robots-Tag covers /order/(.*)', xr.indexOf('/order/(.*)') >= 0);
ok('vercel keeps global security headers', (vercel.headers || []).some(function (r) {
  return r.source === '/(.*)' && (r.headers || []).some(function (h) { return h.key === 'X-Content-Type-Options'; });
}));

/* ------------------------------------------------------------ rendered policy */
var calls = [];
global.fetch = async function (url, opts) {
  var name = String(url).split('/rest/v1/rpc/')[1];
  var params = opts && opts.body ? JSON.parse(opts.body) : {};
  calls.push({ name: name, params: params });
  var out;
  if (name === 'storefront_home') {
    out = {
      brands: [{ id: 'b1', name: 'Dior', slug: 'dior-brand', logo: 'bucket/logo.webp' }],
      categories: [
        { id: 'c1', name: 'کرم پودر', slug: 'cat-cream', image: '', image_kind: '' },
        { id: 'c2', name: 'کانتور', slug: 'cat-empty', image: '', image_kind: '' }
      ],
      products: [card()], newest: [card()], discounted: [], hero_slides: [], hero_interval: 3
    };
  } else if (name === 'storefront_search') {
    out = { total: 72, items: [card()] };
  } else if (name === 'storefront_product') {
    out = params.p_slug === 'product-test' ? product() : null;
  } else if (name === 'storefront_category') {
    out = params.p_slug === 'cat-cream' ? { id: 'c1', name: 'کرم پودر', slug: 'cat-cream', seo_title: '', seo_description: '', products: [card()] }
      : params.p_slug === 'cat-empty' ? { id: 'c2', name: 'کانتور', slug: 'cat-empty', seo_title: '', seo_description: '', products: [] }
      : null;
  } else if (name === 'storefront_brand') {
    out = params.p_slug === 'dior-brand' ? { id: 'b1', name: 'Dior', slug: 'dior-brand', logo: 'bucket/logo.webp', description: '', products: [card()] } : null;
  } else if (name === 'storefront_brands') {
    out = [{ id: 'b1', name: 'Dior', slug: 'dior-brand', logo: 'bucket/logo.webp', description: '', products: [card()] }];
  } else if (name === 'storefront_settings') {
    out = { max_qty_per_line: 5 };
  }
  return { ok: true, status: 200, text: async function () { return JSON.stringify(out === undefined ? null : out); } };
};
function card() {
  return { id: 'p2', name: 'محصول', slug: 'product-similar', brand: 'Dior', image: 'bucket/p.webp', price: 100000, available: true, compare_at: null, categories: [{ name: 'کرم پودر', slug: 'cat-cream' }] };
}
function product() {
  return { id: 'p1', name: 'کرم تست', slug: 'product-test', brand: 'Dior', image: 'bucket/main.webp', images: [], price: 100000, available: true, in_stock: true, description: '', short_description: '', seo_title: '', seo_description: '', details: {}, variants: [], categories: [{ name: 'کرم پودر', slug: 'cat-cream' }] };
}
async function render(route, slug, query) {
  calls = [];
  var u = new URL('http://localhost/api/render');
  u.searchParams.set('__route', route);
  if (slug != null) u.searchParams.set('__slug', slug);
  if (query) Object.keys(query).forEach(function (k) { u.searchParams.set(k, query[k]); });
  return renderFromRequest(u);
}
function metaRobots(html) { var m = html.match(/<meta name="robots" content="([^"]*)"/); return m ? m[1] : null; }
function canonical(html) { var m = html.match(/<link rel="canonical" href="([^"]*)"/); return m ? m[1] : null; }
function attr(html, id, name) {
  var m = html.match(new RegExp('id="' + id + '"[^>]*'));
  if (!m) return null;
  var a = m[0].match(new RegExp(name + '="([^"]*)"'));
  return a ? a[1] : null;
}
function hasAttr(html, id, name) {
  var m = html.match(new RegExp('id="' + id + '"[^>]*'));
  return m ? new RegExp('\\s' + name + '(?=[\\s>])').test(m[0]) : false;
}

(async function main() {
  var res = await render('shop');
  eq('clean /shop is indexable', metaRobots(res.body), null);
  eq('clean /shop canonical is /shop', canonical(res.body), 'https://diumgirl.ir/shop');
  eq('clean /shop cache is indexable', res.headers['Cache-Control'], 'public, s-maxage=300, stale-while-revalidate=600');
  ok('clean /shop renders product anchors in initial HTML', res.body.indexOf('href="/product/product-similar"') >= 0);
  ok('clean /shop renders category/brand anchors', res.body.indexOf('href="/category/cat-cream"') >= 0 && res.body.indexOf('href="/brand/dior-brand"') >= 0);
  ok('clean /shop shows pagination nav when total exceeds page size', hasAttr(res.body, 'shop-pagination', 'hidden') === false);
  eq('clean /shop page 1 next link is crawlable', attr(res.body, 'shop-next', 'href'), '/shop?page=2');

  var variants = [
    { q: 'کرم' }, { brand: 'dior-brand' }, { category: 'cat-cream' },
    { min: '1000' }, { max: '9000' }, { available: '1' }, { discounted: '1' },
    { sort: 'price_asc' }, { page: '1' }, { q: 'کرم', page: '2' }
  ];
  for (var i = 0; i < variants.length; i++) {
    res = await render('shop', null, variants[i]);
    eq('variant ' + JSON.stringify(variants[i]) + ' noindex,follow', metaRobots(res.body), 'noindex, follow');
    eq('variant ' + JSON.stringify(variants[i]) + ' canonical clean', canonical(res.body), 'https://diumgirl.ir/shop');
    eq('variant ' + JSON.stringify(variants[i]) + ' noindex cache', res.headers['Cache-Control'], 'public, s-maxage=60, stale-while-revalidate=300');
  }

  res = await render('shop', null, { page: '2' });
  eq('pagination page 2 is indexable', metaRobots(res.body), null);
  eq('pagination page 2 self-canonical', canonical(res.body), 'https://diumgirl.ir/shop?page=2');
  eq('pagination page 2 prev href', attr(res.body, 'shop-prev', 'href'), '/shop');
  eq('pagination page 2 next href', attr(res.body, 'shop-next', 'href'), '/shop?page=3');
  ok('pagination page 2 nav is visible', !hasAttr(res.body, 'shop-pagination', 'hidden'));
  ok('pagination next keeps rel=next', /id="shop-next"[^>]*rel="next"/.test(res.body));
  var searchCall = calls.filter(function (c) { return c.name === 'storefront_search'; })[0];
  ok('pagination page 2 asks RPC for offset 24', searchCall.params.p_offset === 24 && searchCall.params.p_limit === 24);

  res = await render('category', 'cat-cream');
  eq('non-empty category indexable', metaRobots(res.body), null);
  eq('non-empty category canonical self', canonical(res.body), 'https://diumgirl.ir/category/cat-cream');
  res = await render('category', 'cat-empty');
  eq('empty category noindex,follow', metaRobots(res.body), 'noindex, follow');
  eq('empty category canonical self', canonical(res.body), 'https://diumgirl.ir/category/cat-empty');
  eq('empty category cache noindex', res.headers['Cache-Control'], 'public, s-maxage=60, stale-while-revalidate=300');

  for (const [route, slug] of [['product', 'missing'], ['category', 'missing'], ['brand', 'missing']]) {
    res = await render(route, slug);
    eq('unknown ' + route + ' is 404', res.status, 404);
    eq('unknown ' + route + ' has noindex meta', metaRobots(res.body), 'noindex, follow');
    eq('unknown ' + route + ' has X-Robots-Tag', res.headers['X-Robots-Tag'], 'noindex, follow');
    eq('unknown ' + route + ' has no canonical', canonical(res.body), null);
    eq('unknown ' + route + ' no-store', res.headers['Cache-Control'], 'no-store');
  }
  for (const [route] of [['product'], ['category'], ['brand']]) {
    res = await render(route, null);
    eq('bare ' + route + ' is 404', res.status, 404);
    ok('bare ' + route + ' noindex meta', /noindex/.test(metaRobots(res.body) || ''));
  }

  res = await render('product', 'product-test');
  eq('known product indexable canonical fixed origin', canonical(res.body), 'https://diumgirl.ir/product/product-test');
  eq('known product no noindex', metaRobots(res.body), null);
  res = await render('brand', 'dior-brand');
  eq('known brand indexable', metaRobots(res.body), null);
  res = await render('brands');
  eq('brands indexable', metaRobots(res.body), null);
  res = await render('faq');
  eq('faq indexable', metaRobots(res.body), null);

  console.log('\n' + passed + ' indexing policy checks passed');
})().catch(function (err) {
  console.error('FAIL', err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
