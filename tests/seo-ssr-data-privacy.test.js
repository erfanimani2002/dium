// tests/seo-ssr-data-privacy.test.js — privacy/security guard for the HTML
// hydration payload (`#dium-ssr-data`): settings must be allow-listed per
// route and payment fields (bank_name/card_holder/card_number/...) must never
// appear in any server-rendered public HTML.
// Run with: node tests/seo-ssr-data-privacy.test.js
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
var { renderFromRequest } = require(path.join(rootDir, 'api', '_lib', 'render.js'));
var ssrData = require(path.join(rootDir, 'api', '_lib', 'ssr-data.js'));

/* Fake settings fixture with payment secrets + sensitive sentinels. */
var SENSITIVE_SETTINGS = {
  post_fee: 45000,
  alopeyk_cities: ['تهران'],
  max_qty_per_line: 5,
  hero_mobile: 'bucket/hero-m.jpg',
  hero_desktop: 'bucket/hero-d.jpg',
  bank_name: 'BANK_SENTINEL_NAME',
  card_holder: 'CARD_HOLDER_SENTINEL',
  card_number: '6037991234567890',
  card_account: '9800000000000000001',
  sheba: 'IR120170000000123456789012',
  email: 'owner-secret@example.com',
  secret_token: 'SUPER_SECRET_SENTINEL_VALUE',
  stock_quantity: 77,
  phantom_stock: 13,
  backorder: 9
};
var PAYMENT_FIELD_NAMES = ['bank_name', 'card_holder', 'card_number', 'card_account', 'sheba', 'email', 'secret_token'];
var PAYMENT_VALUES = [SENSITIVE_SETTINGS.bank_name, SENSITIVE_SETTINGS.card_holder, SENSITIVE_SETTINGS.card_number,
  SENSITIVE_SETTINGS.card_account, SENSITIVE_SETTINGS.sheba, SENSITIVE_SETTINGS.email, SENSITIVE_SETTINGS.secret_token];

function withSentinels(obj, extra) {
  var out = Object.assign({}, obj, {
    bank_name: SENSITIVE_SETTINGS.bank_name,
    card_holder: SENSITIVE_SETTINGS.card_holder,
    card_number: SENSITIVE_SETTINGS.card_number,
    sheba: SENSITIVE_SETTINGS.sheba,
    email: SENSITIVE_SETTINGS.email,
    secret_token: SENSITIVE_SETTINGS.secret_token,
    stock_quantity: SENSITIVE_SETTINGS.stock_quantity,
    phantom_stock: SENSITIVE_SETTINGS.phantom_stock,
    backorder: SENSITIVE_SETTINGS.backorder
  }, extra || {});
  return out;
}

function card() {
  return withSentinels({
    id: 'p2', name: 'محصول مشابه', slug: 'product-similar', brand: 'Dior',
    image: 'bucket/p2.webp', price: 1500000, available: true, compare_at: null,
    categories: [{ name: 'کرم پودر', slug: 'cat-cream', card_number: SENSITIVE_SETTINGS.card_number }],
    short_description: 'کوتاه'
  });
}
function product() {
  return withSentinels({
    id: 'p1', name: 'کرم تست', slug: 'product-test', brand: 'Dior',
    image: 'bucket/main.webp',
    images: [{ path: 'bucket/g1.webp', alt: '', kind: 'image', secret_token: SENSITIVE_SETTINGS.secret_token }],
    price: 2200000, compare_at: null, available: true, in_stock: true,
    description: 'شرح', short_description: '', seo_title: 'خرید کرم تست', seo_description: 'توضیح',
    details: { usage: 'استفاده', internal_note: 'hidden detail' },
    variants: [{ id: 'v1', name: 'روشن', price: 2200000, available: true, in_stock: true, stock_quantity: 77, phantom_stock: 13, backorder: 9 }],
    categories: [{ name: 'کرم پودر', slug: 'cat-cream', card_number: SENSITIVE_SETTINGS.card_number }]
  });
}
function brand() {
  return withSentinels({
    id: 'b1', name: 'Dior', slug: 'dior-brand', logo: 'bucket/logo.webp',
    banner: 'bucket/banner.webp', description: '', seo_title: '', seo_description: '',
    products: [card()]
  });
}
function category() {
  return withSentinels({
    id: 'c1', name: 'کرم پودر', slug: 'cat-cream', image: 'bucket/cat.webp', image_kind: 'product',
    seo_title: '', seo_description: '', products: [card()]
  });
}
function home() {
  return withSentinels({
    brands: [brand()],
    categories: [category()],
    products: [card()],
    newest: [card()],
    discounted: [],
    hero_slides: [{ id: 's1', mobile: 'bucket/m.webp', desktop: 'bucket/d.webp', cta_href: '/shop', cta_label: 'شروع خرید', secret_token: SENSITIVE_SETTINGS.secret_token }],
    hero_interval: 3,
    settings: SENSITIVE_SETTINGS
  }, { settings: SENSITIVE_SETTINGS });
}

var calls = [];
global.fetch = async function (url, opts) {
  var name = String(url).split('/rest/v1/rpc/')[1];
  var params = opts && opts.body ? JSON.parse(opts.body) : {};
  calls.push({ name: name, params: params });
  var out;
  if (name === 'storefront_home') out = home();
  else if (name === 'storefront_search') out = { total: 1, items: [card()], secret_token: SENSITIVE_SETTINGS.secret_token };
  else if (name === 'storefront_product') out = params.p_slug === 'product-test' ? product() : null;
  else if (name === 'storefront_category') out = params.p_slug === 'cat-cream' ? category() : (params.p_slug === 'cat-empty' ? withSentinels({ id: 'c2', name: 'کانتور', slug: 'cat-empty', image: '', image_kind: '', seo_title: '', seo_description: '', products: [] }) : null);
  else if (name === 'storefront_brand') out = params.p_slug === 'dior-brand' ? brand() : null;
  else if (name === 'storefront_brands') out = [brand()];
  else if (name === 'storefront_settings') out = SENSITIVE_SETTINGS;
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
function ssrPayload(html) {
  var m = html.match(/<script type="application\/json" id="dium-ssr-data">([\s\S]*?)<\/script>/);
  return m ? JSON.parse(m[1]) : null;
}

(async function main() {
  /* ------------------------------------------------ allow-list unit checks */
  eq('product settings allow-list keeps only max_qty_per_line',
    ssrData.pickSettings('product', SENSITIVE_SETTINGS), { max_qty_per_line: 5 });
  eq('routes without settings needs get an empty allow-list', ssrData.pickSettings('home', SENSITIVE_SETTINGS), {});
  eq('shop/category/brand/brands/faq settings allow-lists are empty',
    ['shop', 'category', 'brand', 'brands', 'faq'].map(function (r) { return ssrData.pickSettings(r, SENSITIVE_SETTINGS); }),
    [{}, {}, {}, {}, {}]);
  ok('settings allow-list contains no payment/secret field names',
    ssrData.SAFE_SETTINGS_KEYS.every(function (k) {
      return !/bank|card|holder|sheba|account|payment|secret|email|token/i.test(k);
    }));
  ok('route settings allow-lists only reference safe settings keys',
    Object.keys(ssrData.ROUTE_SETTINGS_ALLOW).every(function (route) {
      return ssrData.ROUTE_SETTINGS_ALLOW[route].every(function (k) { return ssrData.SAFE_SETTINGS_KEYS.indexOf(k) >= 0; });
    }));
  var sanitizedProduct = ssrData.sanitizeProduct(product());
  ok('product sanitizer drops unknown/payment/stock sentinel fields',
    !('card_number' in sanitizedProduct) && !('bank_name' in sanitizedProduct) &&
    !('stock_quantity' in sanitizedProduct) && !('phantom_stock' in sanitizedProduct) &&
    !('backorder' in sanitizedProduct) && !('secret_token' in sanitizedProduct) &&
    !('card_number' in sanitizedProduct.variants[0]) && !('internal_note' in sanitizedProduct.details));
  ok('home sanitizer drops unknown top-level/settings/sentinel fields',
    Object.keys(ssrData.sanitizeHome(home())).sort().join(',') === 'brands,categories,discounted,hero_interval,hero_slides,newest,products' &&
    !('card_number' in ssrData.sanitizeHome(home()).products[0]) &&
    !('secret_token' in ssrData.sanitizeHome(home()).hero_slides[0]));
  ok('product SSR data builder allows only max_qty_per_line in settings',
    JSON.stringify(ssrData.sanitizeProductSsrData(product(), SENSITIVE_SETTINGS, [card()], 'dior-brand').settings) === '{"max_qty_per_line":5}');

  /* ------------------------------------------------ renderer source wiring */
  var renderSrc = fs.readFileSync(path.join(rootDir, 'api', '_lib', 'render.js'), 'utf8');
  ok('renderer uses allow-list sanitizers for every SSR data payload',
    renderSrc.indexOf("require('./ssr-data')") >= 0 &&
    renderSrc.indexOf('ssrData.sanitizeHome(home)') >= 0 &&
    renderSrc.indexOf('ssrData.sanitizeShopFacets(facets)') >= 0 &&
    renderSrc.indexOf('ssrData.sanitizeSearchResult(result)') >= 0 &&
    renderSrc.indexOf('ssrData.sanitizeProductSsrData(p, settings, similar, brandSlug)') >= 0 &&
    renderSrc.indexOf('ssrData.sanitizeCategoryFull(c)') >= 0 &&
    renderSrc.indexOf('ssrData.sanitizeBrandFull(b)') >= 0 &&
    renderSrc.indexOf('ssrData.sanitizeBrandCards(list)') >= 0 &&
    renderSrc.indexOf('settings: settings') < 0);

  /* ------------------------------------------------ checkout/order runtime fetch unchanged */
  var orderJs = fs.readFileSync(path.join(rootDir, 'site', 'shop', 'shop-order.js'), 'utf8');
  var checkoutJs = fs.readFileSync(path.join(rootDir, 'site', 'shop', 'shop-checkout.js'), 'utf8');
  var dataJs = fs.readFileSync(path.join(rootDir, 'site', 'shop', 'shop-data.js'), 'utf8');
  ok('checkout/payment continues fetching storefront_settings at runtime (no SSR dependency)',
    /settings:\s*function \(\) \{ return rpc\('storefront_settings', \{\}\); \}/.test(dataJs) &&
    orderJs.indexOf('root.ShopDB.settings()') >= 0 &&
    /card\.card_number/.test(orderJs) && /card\.bank_name/.test(orderJs) && /card\.card_holder/.test(orderJs) &&
    checkoutJs.indexOf('root.ShopDB.settings()') >= 0 &&
    checkoutJs.indexOf('alopeyk_cities') >= 0 && checkoutJs.indexOf('post_fee') >= 0);

  /* ------------------------------------------------ all rendered routes raw HTML */
  var routes = [
    ['home', null, null],
    ['shop', null, null],
    ['shop', null, { q: 'کرم', sort: 'price_asc' }],
    ['product', 'product-test', null],
    ['category', 'cat-cream', null],
    ['category', 'cat-empty', null],
    ['brand', 'dior-brand', null],
    ['brands', null, null],
    ['faq', null, null]
  ];
  var outputs = [];
  for (var i = 0; i < routes.length; i++) {
    var r = await render(routes[i][0], routes[i][1], routes[i][2]);
    eq('route ' + routes[i][0] + (routes[i][2] ? '?query' : '') + ' renders 200', r.status, 200);
    outputs.push({ label: routes[i][0] + (routes[i][2] ? '?query' : '') + (routes[i][1] ? ':' + routes[i][1] : ''), html: r.body });
  }

  outputs.forEach(function (o) {
    var html = o.html;
    PAYMENT_FIELD_NAMES.forEach(function (field) {
      ok(o.label + ': no payment field name ' + field + ' in raw HTML', html.indexOf(field) < 0);
    });
    PAYMENT_VALUES.forEach(function (val) {
      ok(o.label + ': no sensitive fixture value leaked in raw HTML', html.indexOf(val) < 0);
    });
    var card16 = html.match(/(?<!\d)\d{16}(?!\d)/g) || [];
    eq(o.label + ': no 16-digit card-like sequence in raw HTML', card16, []);
    var stockFields = html.match(/\b(?:stock_quantity|stock_qty|stock_count|inventory_quantity|inventory_level|phantom_stock|backorder|back_order|backordered)\b/gi) || [];
    eq(o.label + ': no stock-number/phantom/backorder field names in raw HTML', stockFields, []);
    var emails = html.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
    eq(o.label + ': no email address in raw HTML', emails, []);
    var secrets = html.match(/service_role|SUPABASE_SERVICE|private_key|BEGIN [A-Z ]*PRIVATE KEY|eyJ[A-Za-z0-9_-]{20,}|Bearer\s+[A-Za-z0-9._-]{10,}|SUPER_SECRET_SENTINEL_VALUE/gi) || [];
    eq(o.label + ': no secret/token patterns in raw HTML', secrets, []);
  });

  /* SSR data payload shape: only product has settings and only max_qty_per_line */
  outputs.forEach(function (o) {
    var payload = ssrPayload(o.html);
    if (!payload) return;
    if (payload.route === 'product') {
      eq(o.label + ': product SSR settings whitelist exact keys', Object.keys(payload.data.settings), ['max_qty_per_line']);
      eq(o.label + ': product SSR settings value preserved', payload.data.settings.max_qty_per_line, 5);
      ok(o.label + ': product SSR payload drops sentinel fields',
        !('card_number' in payload.data.product) && !('stock_quantity' in payload.data.product) &&
        !('phantom_stock' in payload.data.product) && !('backorder' in payload.data.product) &&
        !('secret_token' in payload.data.product));
    } else {
      ok(o.label + ': non-product SSR payload has no settings key', !Object.prototype.hasOwnProperty.call(payload.data, 'settings') ||
        Object.keys(payload.data.settings || {}).length === 0);
    }
  });

  /* live settings fixture was actually fetched for product so test isn't vacuous */
  var res = await render('product', 'product-test');
  ok('product render fetched storefront_settings (fixture with secrets)',
    calls.some(function (c) { return c.name === 'storefront_settings'; }));
  ok('product raw HTML still contains no card_number fixture value after fetch',
    res.body.indexOf(SENSITIVE_SETTINGS.card_number) < 0 && res.body.indexOf('card_number') < 0);

  console.log('\n' + passed + ' SSR payload privacy checks passed');
})().catch(function (err) {
  console.error('FAIL', err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
