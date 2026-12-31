// tests/seo-metadata.test.js — Stage 2.2 centralized metadata rules:
// title/description/canonical/robots/OG/Twitter per template, fallback rules
// without invented facts, owner copy handling and H1 consistency.
// Run with: node tests/seo-metadata.test.js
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
var M = require(path.join(rootDir, 'api', '_lib', 'meta.js'));
var { renderFromRequest } = require(path.join(rootDir, 'api', '_lib', 'render.js'));

var OG = 'https://diumgirl.ir/assets/og/dium-og.jpg';
var DESC = 'فروشگاه آنلاین دیوم؛ خرید لوازم آرایشی با ارسال پستی و پرداخت کارت‌به‌کارت.';

/* ------------------------------------------------------------ unit rules */
var hm = M.homeMeta();
eq('home meta', [hm.title, hm.description, hm.canonical, hm.robots, hm.ogType, hm.image, hm.imageAlt],
  ['دیوم | فروشگاه آنلاین لوازم آرایشی', DESC, '/', '', 'website', OG, 'دیوم']);

var sm = M.shopMeta({ page: 1, pagination: false, variant: false });
eq('shop clean meta', [sm.title, sm.canonical, sm.robots], ['فروشگاه دیوم | فروشگاه آنلاین لوازم آرایشی', 'https://diumgirl.ir/shop', '']);
var sm2 = M.shopMeta({ page: 2, pagination: true, variant: false });
eq('shop page 2 meta', [sm2.title, sm2.canonical, sm2.robots], ['صفحه ۲ | فروشگاه دیوم | فروشگاه آنلاین لوازم آرایشی', 'https://diumgirl.ir/shop?page=2', '']);
eq('shop page 12 uses Persian digits', M.shopMeta({ page: 12, pagination: true, variant: false }).title.indexOf('صفحه ۱۲ |'), 0);
var smv = M.shopMeta({ page: 2, pagination: true, variant: true });
eq('shop variant meta canonical clean + noindex', [smv.title, smv.canonical, smv.robots],
  ['فروشگاه دیوم | فروشگاه آنلاین لوازم آرایشی', 'https://diumgirl.ir/shop', 'noindex, follow']);

eq('product title uses owner seo_title', M.productTitle({ name: 'کرم', seo_title: 'خرید کرم تست' }), 'خرید کرم تست');
eq('product title fallback name + brand suffix', M.productTitle({ name: 'کرم', seo_title: '' }), 'کرم | دیوم');
eq('product title fallback missing name', M.productTitle({}), 'محصول | دیوم');
eq('product description prefers seo_description', M.productDescription({ seo_description: 'سئو', short_description: 'کوتاه', description: 'کامل' }), 'سئو');
eq('product description falls to short_description', M.productDescription({ seo_description: '', short_description: 'کوتاه', description: 'کامل' }), 'کوتاه');
eq('product description falls to description', M.productDescription({ seo_description: '', short_description: '', description: 'کامل' }), 'کامل');
var pfallback = M.productDescription({ name: 'رژلب', brand: 'Dior' });
ok('product factual fallback uses real name/brand/store only', pfallback === 'رژلب از برند Dior در فروشگاه اینترنتی دیوم.');
ok('product factual fallback is not the generic site blurb', pfallback !== DESC);
eq('product whitespace collapsed', M.productDescription({ seo_description: '  خرید   کرم\n تست  ' }), 'خرید کرم تست');

var catEmptyCopy = M.categoryMeta({ name: 'پودر فیکس', seo_title: '', seo_description: '' }, 'https://diumgirl.ir/category/cat-x', { empty: true });
eq('category fallback title + noindex when empty + no generic description',
  [catEmptyCopy.title, catEmptyCopy.description, catEmptyCopy.robots],
  ['پودر فیکس | دیوم', '', 'noindex, follow']);
var catCopy = M.categoryMeta({ name: 'پودر فیکس', seo_title: 'پودر فیکس', seo_description: 'توضیح دسته' }, 'https://diumgirl.ir/category/cat-x', { empty: false });
eq('category owner copy used', [catCopy.title, catCopy.description, catCopy.robots],
  ['پودر فیکس | دیوم', 'توضیح دسته', '']);
var brandNoCopy = M.brandMeta({ name: 'Dior', description: '' }, 'https://diumgirl.ir/brand/dior-brand', {});
eq('brand fallback title + omitted description', [brandNoCopy.title, brandNoCopy.description, brandNoCopy.ogType, brandNoCopy.robots],
  ['Dior | دیوم', '', 'website', '']);
var brandCopy = M.brandMeta({ name: 'Dior', description: 'معرفی کوتاه برند' }, 'https://diumgirl.ir/brand/dior-brand', {});
eq('brand owner description used', [brandCopy.title, brandCopy.description], ['Dior | دیوم', 'معرفی کوتاه برند']);
var br = M.brandsMeta();
eq('brands meta', [br.title, br.description, br.canonical, br.image], ['برندها | دیوم', 'فهرست برندهای موجود در فروشگاه اینترنتی دیوم.', '/brands', OG]);
var fq = M.faqMeta();
eq('faq meta', [fq.title, fq.canonical, fq.image], ['سوالات متداول | فروشگاه اینترنتی دیوم', '/faq', OG]);

/* ------------------------------------------------------------ rendered head rules */
function card() {
  return { id: 'p2', name: 'محصول مشابه', slug: 'product-similar', brand: 'Dior', image: 'bucket/p2.webp', price: 1500000, available: true, compare_at: null, categories: [{ name: 'کرم پودر', slug: 'cat-cream' }] };
}
var productState = {};
var categoryState = {};
var brandState = {};
global.fetch = async function (url, opts) {
  var name = String(url).split('/rest/v1/rpc/')[1];
  var params = opts && opts.body ? JSON.parse(opts.body) : {};
  var out;
  if (name === 'storefront_home') out = {
    brands: [{ id: 'b1', name: 'Dior', slug: 'dior-brand', logo: 'bucket/logo.webp', description: brandState.description || '' }],
    categories: [{ id: 'c1', name: 'کرم پودر', slug: 'cat-cream', image: 'bucket/cat.webp', image_kind: 'product' }],
    products: [card()], newest: [card()], discounted: [], hero_slides: [], hero_interval: 3
  };
  else if (name === 'storefront_search') out = { total: 1, items: [card()] };
  else if (name === 'storefront_product') out = params.p_slug === 'product-test' ? Object.assign({
    id: 'p1', name: 'کرم تست', slug: 'product-test', brand: 'Dior', image: 'bucket/main.webp',
    images: [{ path: 'bucket/g1.webp', alt: '', kind: 'image' }], price: 2200000, available: true, in_stock: true,
    description: '', short_description: '', seo_title: '', seo_description: '', details: {}, variants: [],
    categories: [{ name: 'کرم پودر', slug: 'cat-cream' }]
  }, productState) : null;
  else if (name === 'storefront_category') out = params.p_slug === 'cat-cream' ? Object.assign({
    id: 'c1', name: 'کرم پودر', slug: 'cat-cream', image: 'bucket/cat.webp', image_kind: 'product',
    seo_title: '', seo_description: '', products: [card()]
  }, categoryState) : null;
  else if (name === 'storefront_brand') out = params.p_slug === 'dior-brand' ? Object.assign({
    id: 'b1', name: 'Dior', slug: 'dior-brand', logo: 'bucket/logo.webp', description: '', products: [card()]
  }, brandState) : null;
  else if (name === 'storefront_brands') out = [{ id: 'b1', name: 'Dior', slug: 'dior-brand', logo: 'bucket/logo.webp', description: '', products: [card()] }];
  else if (name === 'storefront_settings') out = { max_qty_per_line: 5 };
  return { ok: true, status: 200, text: async function () { return JSON.stringify(out === undefined ? null : out); } };
};
async function render(route, slug, query) {
  var u = new URL('http://localhost/api/render');
  u.searchParams.set('__route', route);
  if (slug != null) u.searchParams.set('__slug', slug);
  if (query) Object.keys(query).forEach(function (k) { u.searchParams.set(k, query[k]); });
  return renderFromRequest(u);
}
function headOf(html) { return (html.match(/<head>[\s\S]*?<\/head>/i) || [''])[0]; }
function metaContent(html, attr, key) {
  var m = html.match(new RegExp('<meta ' + attr + '="' + key + '" content="([^"]*)"'));
  return m ? m[1] : null;
}
function titleOf(html) { var m = html.match(/<title>([\s\S]*?)<\/title>/); return m ? m[1] : null; }
function canonicalOf(html) { var m = html.match(/<link rel="canonical" href="([^"]*)"/); return m ? m[1] : null; }
function h1Of(html) { var m = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/); return m ? m[1] : null; }
function assertOgConsistency(label, html, expected) {
  eq(label + ': og:title matches title', metaContent(html, 'property', 'og:title'), expected.title);
  eq(label + ': twitter:title matches title', metaContent(html, 'name', 'twitter:title'), expected.title);
  eq(label + ': og:url matches canonical', metaContent(html, 'property', 'og:url'), expected.canonical);
  eq(label + ': og:image', metaContent(html, 'property', 'og:image'), expected.image);
  eq(label + ': twitter:image matches og:image', metaContent(html, 'name', 'twitter:image'), expected.image);
  eq(label + ': og:type', metaContent(html, 'property', 'og:type'), expected.ogType || 'website');
  eq(label + ': twitter:card', metaContent(html, 'name', 'twitter:card'), 'summary_large_image');
  if (expected.description) {
    eq(label + ': meta description', metaContent(html, 'name', 'description'), expected.description);
    eq(label + ': og:description', metaContent(html, 'property', 'og:description'), expected.description);
    eq(label + ': twitter:description', metaContent(html, 'name', 'twitter:description'), expected.description);
  } else {
    eq(label + ': description omitted (not generic)', metaContent(html, 'name', 'description'), null);
    eq(label + ': og:description omitted', metaContent(html, 'property', 'og:description'), null);
  }
  ok(label + ': head has no literal undefined', headOf(html).indexOf('undefined') < 0);
}

(async function main() {
  var res = await render('home');
  assertOgConsistency('home', res.body, {
    title: 'دیوم | فروشگاه آنلاین لوازم آرایشی',
    canonical: 'https://diumgirl.ir/',
    image: OG,
    description: DESC
  });
  eq('home H1', h1Of(res.body), 'دیوم؛ فروشگاه آنلاین لوازم آرایشی');

  res = await render('shop');
  assertOgConsistency('shop clean', res.body, {
    title: 'فروشگاه دیوم | فروشگاه آنلاین لوازم آرایشی',
    canonical: 'https://diumgirl.ir/shop',
    image: OG,
    description: DESC
  });
  ok('shop H1', h1Of(res.body) === 'فروشگاه');

  /* product: owner copy vs fallback, H1 stays real product name */
  productState = { seo_title: '', seo_description: '' };
  res = await render('product', 'product-test');
  eq('product title fallback name | دیوم', titleOf(res.body), 'کرم تست | دیوم');
  eq('product meta description factual fallback', metaContent(res.body, 'name', 'description'), 'کرم تست از برند Dior در فروشگاه اینترنتی دیوم.');
  ok('product factual fallback is not generic site blurb', metaContent(res.body, 'name', 'description') !== DESC);
  eq('product H1 stays real product name', h1Of(res.body), 'کرم تست');
  assertOgConsistency('product fallback', res.body, {
    title: 'کرم تست | دیوم',
    canonical: 'https://diumgirl.ir/product/product-test',
    image: metaContent(res.body, 'property', 'og:image'),
    ogType: 'product',
    description: 'کرم تست از برند Dior در فروشگاه اینترنتی دیوم.'
  });

  productState = { seo_title: 'خرید کرم تست', seo_description: 'توضیح «سئو» محصول', name: 'کرم تست', brand: 'Dior' };
  res = await render('product', 'product-test');
  eq('product owner seo_title used', titleOf(res.body), 'خرید کرم تست');
  eq('product owner seo_description used', metaContent(res.body, 'name', 'description'), 'توضیح «سئو» محصول');
  eq('product H1 equals real name (not seo_title/composite)', h1Of(res.body), 'کرم تست');
  ok('product og:image is first gallery image', /bucket\/g1\.webp$/.test(metaContent(res.body, 'property', 'og:image')));
  eq('product twitter:card large for product image', metaContent(res.body, 'name', 'twitter:card'), 'summary_large_image');

  /* category without owner copy: no generic description; with copy: used */
  categoryState = {};
  res = await render('category', 'cat-cream');
  eq('category fallback title', titleOf(res.body), 'کرم پودر | دیوم');
  eq('category without copy omits description (not generic)', metaContent(res.body, 'name', 'description'), null);
  eq('category og:image is category image', /bucket\/cat\.webp$/.test(metaContent(res.body, 'property', 'og:image')), true);
  eq('category twitter card has large default OG asset when no image? image should be custom', metaContent(res.body, 'name', 'twitter:card'), 'summary_large_image');
  categoryState = { seo_title: 'پنکک و کرم پودر', seo_description: 'دستهٔ کرم پودر در فروشگاه دیوم.' };
  res = await render('category', 'cat-cream');
  eq('category owner title gets brand suffix', titleOf(res.body), 'پنکک و کرم پودر | دیوم');
  assertOgConsistency('category copy', res.body, {
    title: 'پنکک و کرم پودر | دیوم',
    canonical: 'https://diumgirl.ir/category/cat-cream',
    image: metaContent(res.body, 'property', 'og:image'),
    description: 'دستهٔ کرم پودر در فروشگاه دیوم.'
  });

  /* brand without copy: no generic description; with description: used */
  brandState = {};
  res = await render('brand', 'dior-brand');
  eq('brand fallback title', titleOf(res.body), 'Dior | دیوم');
  eq('brand without copy omits description (not generic)', metaContent(res.body, 'name', 'description'), null);
  ok('brand og:image is brand logo', /bucket\/logo\.webp$/.test(metaContent(res.body, 'property', 'og:image')));
  brandState = { description: 'محصولات برند Dior در فروشگاه اینترنتی دیوم.' };
  res = await render('brand', 'dior-brand');
  assertOgConsistency('brand copy', res.body, {
    title: 'Dior | دیوم',
    canonical: 'https://diumgirl.ir/brand/dior-brand',
    image: metaContent(res.body, 'property', 'og:image'),
    description: 'محصولات برند Dior در فروشگاه اینترنتی دیوم.'
  });

  res = await render('brands');
  assertOgConsistency('brands', res.body, {
    title: 'برندها | دیوم',
    canonical: 'https://diumgirl.ir/brands',
    image: OG,
    description: 'فهرست برندهای موجود در فروشگاه اینترنتی دیوم.'
  });
  eq('brands H1', h1Of(res.body), 'برندها');

  res = await render('faq');
  assertOgConsistency('faq', res.body, {
    title: 'سوالات متداول | فروشگاه اینترنتی دیوم',
    canonical: 'https://diumgirl.ir/faq',
    image: OG,
    description: 'پاسخ پرسش‌های رایج دربارهٔ ارسال، پرداخت کارت‌به‌کارت، مهلت پرداخت، لغو سفارش، بازگشت کالا، بازپرداخت و پیگیری سفارش در فروشگاه اینترنتی دیوم.'
  });

  /* Persian text with quotes / angle brackets is escaped safely in head */
  productState = { seo_title: 'خرید "کرم" <تست>', seo_description: 'توضیح «نقل» <b>تست</b>', name: 'کرم تست', brand: 'Dior' };
  res = await render('product', 'product-test');
  eq('Persian title with quotes is escaped', titleOf(res.body), 'خرید &quot;کرم&quot; &lt;تست&gt;');
  eq('Persian description with quotes is escaped', metaContent(res.body, 'name', 'description'), 'توضیح «نقل» &lt;b&gt;تست&lt;/b&gt;');
  ok('raw head has no unescaped <b> from metadata', headOf(res.body).indexOf('<b>تست</b>') < 0);

  /* canonical never derives from request host */
  var u = new URL('http://preview-123.vercel.app/api/render?__route=product&__slug=product-test');
  var r2 = await renderFromRequest(u);
  eq('canonical uses fixed production origin on any host', canonicalOf(r2.body), 'https://diumgirl.ir/product/product-test');

  /* ---------------------------------------------------- copy proposals (review only) */
  var propMd = fs.readFileSync(path.join(rootDir, 'docs', 'seo-copy-proposals.md'), 'utf8');
  var propJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'docs', 'seo-copy-proposals.json'), 'utf8'));
  var propSql = fs.readFileSync(path.join(rootDir, 'docs', 'seo-copy-proposals.sql'), 'utf8');
  eq('copy proposals mark status proposed-not-applied', propJson.status, 'proposed-not-applied');
  eq('copy proposals cover all 11 categories + 7 brands', [propJson.categories.length, propJson.brands.length], [11, 7]);
  eq('empty categories flagged in proposals', propJson.categories.filter(function (c) { return c.empty; }).map(function (c) { return c.slug; }).sort(),
    ['cat-mxqhyu8q', 'cat-mxxuq8vr']);
  ok('category proposed seo_title omits the | دیوم suffix (meta appends it)',
    propJson.categories.every(function (c) { return c.fields.seo_title && c.fields.seo_title.indexOf('| دیوم') < 0; }));
  ok('category proposed copy describes real products only when products exist',
    propJson.categories.every(function (c) {
      if (c.empty) return c.basis.length === 0 && c.fields.seo_description.indexOf('محصولی در این دسته برای نمایش ثبت نشده') >= 0;
      return c.basis.length > 0 && c.basis.every(function (p) { return c.fields.seo_description.indexOf(p.split(' (')[0]) >= 0; });
    }));
  ok('brand proposed copy mentions the brand name + real products',
    propJson.brands.every(function (b) {
      return b.fields.description.indexOf(b.name) >= 0 && b.basis.every(function (p) { return b.fields.description.indexOf(p) >= 0; });
    }));
  ok('SQL proposals contain guarded updates for every category and brand',
    propSql.indexOf('DO NOT APPLY') >= 0 &&
    propJson.categories.every(function (c) { return propSql.indexOf("lower(slug) = lower('" + c.slug + "')") >= 0; }) &&
    propJson.brands.every(function (b) { return propSql.indexOf("lower(slug) = lower('" + b.slug + "')") >= 0; }));
  ok('proposed copy is not applied in any migration file',
    fs.readdirSync(path.join(rootDir, 'migrations')).filter(function (f) { return /\.sql$/i.test(f); }).every(function (f) {
      return fs.readFileSync(path.join(rootDir, 'migrations', f), 'utf8').indexOf(propJson.categories[0].fields.seo_description) < 0;
    }));
  ok('copy proposals markdown links JSON + SQL and documents no-DB-apply rule',
    propMd.indexOf('docs/seo-copy-proposals.json') >= 0 && propMd.indexOf('docs/seo-copy-proposals.sql') >= 0 &&
    propMd.indexOf('not applied to the database') >= 0);

  console.log('\n' + passed + ' metadata rule checks passed');
})().catch(function (err) {
  console.error('FAIL', err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
