// tests/seo-images-performance.test.js — Stage 2.6 image alt text, OG asset,
// LCP preloads, SSR hydration preservation and additive CLS CSS.
// Run with: node tests/seo-images-performance.test.js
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
function walk(dir, out) {
  out = out || [];
  fs.readdirSync(dir).forEach(function (name) {
    var p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.html')) out.push(p);
  });
  return out;
}

/* ------------------------------------------------------------ OG asset */
var ogFile = path.join(rootDir, 'site', 'assets', 'og', 'dium-og.jpg');
ok('optimized 1200x630 OG JPEG exists', fs.existsSync(ogFile));
var ogBuf = fs.readFileSync(ogFile);
ok('OG JPEG is lightweight (<150 KB, was ~1.03 MB PNG)', ogBuf.length > 5000 && ogBuf.length < 150000);
function jpegSize(buf) {
  if (buf[0] !== 0xFF || buf[1] !== 0xD8) return null;
  var i = 2;
  while (i < buf.length - 9) {
    if (buf[i] !== 0xFF) { i++; continue; }
    var marker = buf[i + 1];
    if (marker === 0xFF) { i++; continue; }
    if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { i += 2; continue; }
    if (marker === 0xDA) break;
    var len = (buf[i + 2] << 8) + buf[i + 3];
    if (marker >= 0xC0 && marker <= 0xC3) {
      return { h: (buf[i + 5] << 8) + buf[i + 6], w: (buf[i + 7] << 8) + buf[i + 8] };
    }
    i += 2 + len;
  }
  return null;
}
var ogDims = jpegSize(ogBuf);
ok('OG JPEG dimensions are 1200x630', ogDims && ogDims.w === 1200 && ogDims.h === 630);

var constants = read('api/_lib/constants.js');
ok('default OG constant points to new JPEG', constants.indexOf("'/assets/og/dium-og.jpg'") >= 0 && constants.indexOf('dium-tache-avatar.png') < 0);
ok('client home fallback OG image uses new JPEG', read('site/shop/shop-home.js').indexOf("origin + '/assets/og/dium-og.jpg'") >= 0);
var shells = walk(path.join(rootDir, 'site')).filter(function (p) {
  return /class="[^"]*shop-body/.test(read(path.relative(rootDir, p).replace(/\\/g, '/')));
});
var avatarRefs = shells.filter(function (p) { return read(path.relative(rootDir, p).replace(/\\/g, '/')).indexOf('dium-tache-avatar.png') >= 0; });
eq('no static shell still points og:image at the 1 MB avatar PNG', avatarRefs.length, 0);
var ogRefs = shells.filter(function (p) { return read(path.relative(rootDir, p).replace(/\\/g, '/')).indexOf('https://diumgirl.ir/assets/og/dium-og.jpg') >= 0; });
eq('all 16 static shells reference the optimized OG JPEG', ogRefs.length, 16);
ok('existing avatar/logo assets are kept', fs.existsSync(path.join(rootDir, 'site', 'assets', 'logos', 'dium-tache-avatar.png')));

/* ------------------------------------------------------------ self-hosted font */
var styleCss = read('site/style.css');
ok('Vazirmatn stays self-hosted with font-display: swap',
  /@font-face\s*\{[\s\S]*?font-family:\s*'Vazirmatn'[\s\S]*?font-display:\s*swap[\s\S]*?assets\/fonts\/Vazirmatn\[wght\]\.woff2/.test(styleCss));
ok('no external font/CDN URLs added to stylesheets',
  !/fonts\.googleapis|fonts\.gstatic|cdn\.jsdelivr|unpkg\.com|cdnjs/.test(styleCss + read('site/shop/shop.css')));

/* ------------------------------------------------------------ shared markup alt + hydration hooks */
var uiJs = read('site/shop/shop-ui.js');
var productJs = read('site/shop/shop-product.js');
var homeJs = read('site/shop/shop-home.js');
var catalogJs = read('site/shop/shop-catalog.js');
var brandJs = read('site/shop/shop-brand.js');
var faqJs = read('site/shop/shop-faq.js');
var css = read('site/shop/shop.css');

ok('product card image emits contextual alt (name + brand)',
  /alt="' \+ esc\(\(item\.name \|\| ''\) \+ \(item\.brand \? ' ' \+ item\.brand : ''\)\) \+ '"/.test(uiJs));
ok('category card image emits category name alt', /alt="' \+ esc\(name\) \+ '"/.test(uiJs));
ok('brand chip image emits brand name alt', /alt="' \+ esc\(\(b && b\.name\) \|\| ''\) \+ '"/.test(uiJs));
ok('brand card image emits brand name alt', /alt="' \+ esc\(b\.name \|\| ''\) \+ '"/.test(brandJs));
ok('gallery main alt falls back to product name + brand', /function galleryAlt\(product, img\)/.test(uiJs) &&
  /return brand \? \(name \+ ' ' \+ brand\) : name;/.test(uiJs));
ok('gallery thumbnails keep empty alt (decorative duplicate of button label)',
  /galleryThumbHtml[\s\S]*?alt="" width="120" height="120"/.test(uiJs));
ok('product placeholder image stays decorative alt=""', /dium-tache-icon\.svg" alt="" width="120"/.test(uiJs));
ok('hero images keep alt="" (no invented banner alt data)', homeJs.indexOf('class="shop-hero__img" src="') >= 0 && homeJs.indexOf('alt="" width="1600"') >= 0);

ok('gallery hydrates existing SSR markup instead of replacing it',
  /host\.querySelector\('#shop-gallery-main'\)/.test(uiJs) && /if \(!preserve\) host\.innerHTML = galleryMarkup\(product\);/.test(uiJs));
ok('gallery initial paint preserves SSR media image', /paint\(0, \{ skipMedia: preserve \}\)/.test(uiJs));
ok('gallery client preload skipped when SSR head already preloaded image',
  /hasPreload = !!\(doc\.head && doc\.head\.querySelector && doc\.head\.querySelector\('link\[rel="preload"\]\[as="image"\]'\)\)/.test(uiJs));
ok('variant select hydrates existing SSR select (data-variant-select)',
  /querySelector\('select\[data-variant-select\]'\)/.test(uiJs) && /getAttribute\('data-variant-select'\) !== null/.test(uiJs));
ok('product SSR boot preserves markup and skips re-creating similar grid',
  /preserveMarkup: true/.test(productJs) && /if \(!preserve\) host\.innerHTML = pdpMarkup\(p, opts\)/.test(productJs) &&
  /if \(!preserve\) root\.ShopUI\.grid\(opts\.similar, similarHost\)/.test(productJs));
ok('home SSR boot skips re-painting sections and preserves hero markup',
  /if \(ssrHome\) \{/.test(homeJs) && /preserveMarkup: true/.test(homeJs) && /if \(!preserve\) host\.innerHTML = slidesMarkup\(slides\)/.test(homeJs));
ok('shop catalog SSR boot keeps SSR grid/facets DOM', /Keep server-rendered facets\/grid\/pager DOM intact/.test(catalogJs) &&
  !/renderFacets\(ssr\.data\.facets/.test(catalogJs));
ok('brand/category/brands SSR boot keeps SSR DOM', /Server-rendered markup is already final/.test(brandJs) &&
  !/if \(page === 'brands'\) \{ renderBrands\(host, ssr\.data\.brands/.test(brandJs));
ok('FAQ hydration skips re-render when SSR content exists', /isSsrPage\(\) && host\.firstElementChild/.test(faqJs));

/* additive CLS CSS */
ok('prose column gets a fixed rem measure while 68ch contract stays', /\.shop-prose\s*\{[\s\S]*?max-inline-size:\s*68ch/.test(css) &&
  /\.shop-prose \{ max-inline-size: 36\.25rem; \}/.test(css));
ok('media boxes keep reserved aspect ratios', /\.shop-card__stage\s*\{[\s\S]*?aspect-ratio:\s*1 \/ 1/.test(css) &&
  /\.shop-gallery__main\s*\{[\s\S]*?aspect-ratio:\s*4 \/ 5/.test(css) &&
  /\.shop-brand-card__media\s*\{[\s\S]*?aspect-ratio:\s*1 \/ 1/.test(css));

/* ------------------------------------------------------------ rendered SSR checks */
var { renderFromRequest } = require(path.join(rootDir, 'api', 'render.js'));
var homeFixture = {
  brands: [{ id: 'b1', name: 'Dior', slug: 'dior-brand', logo: 'bucket/logo.webp' }],
  categories: [{ id: 'c1', name: 'کرم پودر', slug: 'cat-cream', image: 'bucket/cat.webp', image_kind: 'product' }],
  products: [card()], newest: [card()], discounted: [],
  hero_slides: [{ mobile: 'bucket/m.webp', desktop: 'bucket/d.webp', cta_href: '/shop', cta_label: 'شروع خرید' }],
  hero_interval: 3
};
function card() {
  return { id: 'p2', name: 'محصول مشابه', slug: 'product-similar', brand: 'Dior', image: 'bucket/p2.webp', price: 1500000, available: true, compare_at: null, categories: [{ name: 'کرم پودر', slug: 'cat-cream' }] };
}
function product() {
  return {
    id: 'p1', name: 'کرم تست', slug: 'product-test', brand: 'Dior', image: 'bucket/main.webp',
    images: [{ path: 'bucket/g1.webp', alt: '', kind: 'image' }, { path: 'bucket/g2.webp', alt: '', kind: 'image' }],
    price: 2200000, available: true, in_stock: true, description: 'شرح', short_description: '', seo_title: 'خرید کرم تست', seo_description: 'توضیح',
    details: {}, variants: [], categories: [{ name: 'کرم پودر', slug: 'cat-cream' }]
  };
}
global.fetch = async function (url, opts) {
  var name = String(url).split('/rest/v1/rpc/')[1];
  var params = opts && opts.body ? JSON.parse(opts.body) : {};
  var out;
  if (name === 'storefront_home') out = homeFixture;
  else if (name === 'storefront_search') out = { total: 1, items: [card()] };
  else if (name === 'storefront_product') out = params.p_slug === 'product-test' ? product() : null;
  else if (name === 'storefront_category') out = params.p_slug === 'cat-cream' ? { id: 'c1', name: 'کرم پودر', slug: 'cat-cream', image: 'bucket/cat.webp', image_kind: 'product', seo_title: '', seo_description: '', products: [card()] } : null;
  else if (name === 'storefront_brand') out = params.p_slug === 'dior-brand' ? { id: 'b1', name: 'Dior', slug: 'dior-brand', logo: 'bucket/logo.webp', description: '', products: [card()] } : null;
  else if (name === 'storefront_brands') out = [homeFixture.brands[0]];
  else if (name === 'storefront_settings') out = { max_qty_per_line: 5 };
  return { ok: true, status: 200, text: async function () { return JSON.stringify(out === undefined ? null : out); } };
};
async function render(route, slug) {
  var u = new URL('http://localhost/api/render');
  u.searchParams.set('__route', route);
  if (slug != null) u.searchParams.set('__slug', slug);
  return renderFromRequest(u);
}
function headOf(html) { return (html.match(/<head>[\s\S]*?<\/head>/i) || [''])[0]; }

(async function main() {
  var res = await render('home');
  var head = headOf(res.body);
  ok('home uses optimized OG JPEG in og:image', head.indexOf('property="og:image" content="https://diumgirl.ir/assets/og/dium-og.jpg"') >= 0);
  ok('home twitter card upgrades to summary_large_image with 1200x630 asset', head.indexOf('name="twitter:card" content="summary_large_image"') >= 0);
  ok('home preloads desktop + mobile hero LCP images in head',
    /<link rel="preload" as="image" href="[^"]*bucket\/d\.webp" media="\(min-width: 768px\)" fetchpriority="high">/.test(head) &&
    /<link rel="preload" as="image" href="[^"]*bucket\/m\.webp" media="\(max-width: 767px\)" fetchpriority="high">/.test(head));
  ok('home card images have contextual alt in raw HTML', /<img src="[^"]*bucket\/p2\.webp" alt="محصول مشابه Dior"/.test(res.body));
  ok('home brand chip logo has brand alt in raw HTML', /class="shop-brand-chip__logo" src="[^"]*" alt="Dior"/.test(res.body));
  ok('home category card image has category alt in raw HTML', /<img src="[^"]*bucket\/cat\.webp" alt="کرم پودر"/.test(res.body));

  res = await render('product', 'product-test');
  head = headOf(res.body);
  ok('product preloads main gallery image in head', /<link rel="preload" as="image" href="[^"]*bucket\/g1\.webp" fetchpriority="high">/.test(head));
  ok('product main gallery alt includes product name + brand', /alt="کرم تست Dior" width="1200" height="1500" fetchpriority="high" loading="eager"/.test(res.body));
  ok('product thumbnails stay decorative alt=""', /class="shop-gallery__thumb[\s\S]*?alt="" width="120" height="120"/.test(res.body));
  ok('product similar card image has contextual alt', /<img src="[^"]*bucket\/p2\.webp" alt="محصول مشابه Dior"/.test(res.body));

  res = await render('brands');
  ok('brands page logo cards have brand alt', /class="shop-brand-card__logo" src="[^"]*" alt="Dior"/.test(res.body));

  res = await render('category', 'cat-cream');
  ok('category page product cards have contextual alt', /alt="محصول مشابه Dior"/.test(res.body));

  ok('no Supabase image transform endpoint or external CDN added',
    !/render\/image\/public/.test(uiJs + productJs + homeJs + brandJs) && !/srcset=.*supabase/.test(uiJs + productJs));

  console.log('\n' + passed + ' image/performance checks passed');
})().catch(function (err) {
  console.error('FAIL', err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
