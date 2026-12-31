/* Server-side renderer for the public storefront routes. It reuses the
   storefront's own pure helpers (loaded in a Node vm sandbox) so the HTML
   returned to crawlers is the same markup the client would render, and it
   embeds the same payload as `#dium-ssr-data` so hydration does not refetch.

   Route input comes from the Vercel rewrite destination
   (`/api/render?__route=...&__slug=...`); original query params (for /shop)
   are preserved by Vercel and read here. No dependencies beyond Node built-ins
   and the global fetch used by api/_lib/data.js. */
'use strict';

const fs = require('fs');
const path = require('path');

const { esc, injectHead, injectNoindexMeta, injectSsrData, markServerRendered,
  replaceInnerById, replaceSelectInnerById, setAttrById, removeAttrById,
  setHiddenById, setBooleanAttrById, toggleClassById } = require('./html');
const { buildHead, absoluteUrl } = require('./head');
const { getConfig, client } = require('./data');
const { loadLegacy } = require('./legacy');
const {
  SITE_ORIGIN,
  SITE_NAME,
  SITE_BUSINESS_NAME,
  DEFAULT_TITLE,
  DEFAULT_DESCRIPTION,
  DEFAULT_OG_IMAGE,
  DEFAULT_OG_IMAGE_ALT,
  PAGE_SIZE,
  CACHE_INDEXABLE,
  CACHE_NOINDEX,
  CACHE_FALLBACK
} = require('./constants');

const SITE_DIR = path.resolve(__dirname, '../../site');
const SHELLS = {
  home: 'index.html',
  shop: 'shop.html',
  product: 'product.html',
  category: 'category.html',
  brand: 'brand.html',
  brands: 'brands.html',
  faq: 'faq.html'
};

const SHOP_TITLE = 'فروشگاه دیوم | فروشگاه آنلاین لوازم آرایشی';
const FAQ_TITLE = 'سوالات متداول | فروشگاه اینترنتی دیوم';
const FAQ_DESCRIPTION = 'پاسخ پرسش‌های رایج دربارهٔ ارسال، پرداخت کارت‌به‌کارت، مهلت پرداخت، لغو سفارش، بازگشت کالا، بازپرداخت و پیگیری سفارش در فروشگاه اینترنتی دیوم.';
const BRANDS_DESCRIPTION = 'فهرست برندهای موجود در فروشگاه اینترنتی دیوم.';
const DEFAULT_NOT_FOUND = 'صفحه‌ای که دنبالش بودید پیدا نشد یا دیگر در فروشگاه نیست.';
const SHOP_FILTER_KEYS = ['q', 'brand', 'category', 'min', 'max', 'available', 'discounted', 'sort'];
const SORT_OPTIONS = [
  ['newest', 'جدیدترین'],
  ['price_asc', 'ارزان‌ترین'],
  ['price_desc', 'گران‌ترین'],
  ['best', 'پرفروش‌ترین']
];

var shellCache = {};

function readShell(name) {
  if (shellCache[name] != null) return shellCache[name];
  var file = path.join(SITE_DIR, name);
  var html = fs.readFileSync(file, 'utf8');
  shellCache[name] = html;
  return html;
}

function cleanText(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function response(status, cacheControl, html, extraHeaders) {
  var headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  };
  if (extraHeaders) {
    Object.keys(extraHeaders).forEach(function (k) { headers[k] = extraHeaders[k]; });
  }
  return { status: status, headers: headers, body: html };
}

function indexable(html) { return response(200, CACHE_INDEXABLE, html); }
function noindexCacheable(html) { return response(200, CACHE_NOINDEX, html); }

function notFoundResponse(message) {
  var html = readShell('404.html');
  html = replaceInnerById(html, 'notfound-message', esc(message || DEFAULT_NOT_FOUND));
  return response(404, CACHE_FALLBACK, html, { 'X-Robots-Tag': 'noindex, follow' });
}

/* Static shell fallback when Supabase or rendering fails: keep the shell so
   client JS can retry, but never let the generic shell be indexed/cached. */
function fallbackFor(route) {
  var name = SHELLS[route];
  var html;
  try {
    html = readShell(name || '404.html');
  } catch (e) {
    html = '<!DOCTYPE html><html lang="fa" dir="rtl"><head><meta charset="utf-8">' +
      '<meta name="robots" content="noindex, follow"><title>' + esc(SITE_NAME) + '</title></head>' +
      '<body><p>' + esc(DEFAULT_NOT_FOUND) + '</p></body></html>';
    return response(500, CACHE_FALLBACK, html, { 'X-Robots-Tag': 'noindex, follow' });
  }
  html = injectNoindexMeta(html);
  return response(200, CACHE_FALLBACK, html, { 'X-Robots-Tag': 'noindex, follow' });
}

function makeClient() {
  var config = getConfig();
  return {
    config: config,
    api: client(config),
    legacy: loadLegacy(config)
  };
}

function decodeSlug(raw) {
  if (raw == null) return '';
  var s = String(raw);
  try { s = decodeURIComponent(s); } catch (e) { return ''; }
  if (!s || s.length > 200 || s.indexOf('/') >= 0 || s.indexOf('\\') >= 0) return '';
  return s;
}

function websiteJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_NAME,
    url: SITE_ORIGIN + '/',
    publisher: { '@id': SITE_ORIGIN + '/#localbusiness' },
    potentialAction: {
      '@type': 'SearchAction',
      target: SITE_ORIGIN + '/shop?q={search_term_string}',
      'query-input': 'required name=search_term_string'
    }
  };
}

/* LocalBusiness built only from ShopConfig facts (same facts as the static
   JSON-LD on /contact and the visible footer/contact page). */
function businessJsonLd(cfg) {
  cfg = cfg || {};
  var phones = Array.isArray(cfg.phones) ? cfg.phones : [];
  var phone = phones.filter(function (p) { return p && p.key === 'landline'; })[0] || phones[0] || {};
  var data = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    '@id': SITE_ORIGIN + '/#localbusiness',
    name: cfg.businessName || SITE_BUSINESS_NAME,
    url: SITE_ORIGIN + '/'
  };
  if (phone.tel) data.telephone = phone.tel;
  data.address = {
    '@type': 'PostalAddress',
    streetAddress: cfg.address || '',
    postalCode: cfg.postalCodeLatin || cfg.postalCode || '',
    addressCountry: 'IR'
  };
  data.openingHoursSpecification = [{
    '@type': 'OpeningHoursSpecification',
    dayOfWeek: ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'],
    opens: '09:00',
    closes: '19:00'
  }];
  if (cfg.instagramUrl) data.sameAs = [cfg.instagramUrl];
  return data;
}

function findBrandSlug(brandName, brands) {
  var target = cleanText(brandName).toLowerCase();
  if (!target || !Array.isArray(brands)) return '';
  for (var i = 0; i < brands.length; i++) {
    var b = brands[i];
    if (b && cleanText(b.name).toLowerCase() === target && b.slug) return String(b.slug);
  }
  return '';
}

function breadcrumbJsonLd(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: (items || []).map(function (it, i) {
      return {
        '@type': 'ListItem',
        position: i + 1,
        name: it.name,
        item: absoluteUrl(it.path)
      };
    })
  };
}

/* Product + Offer JSON-LD is built by the shared ShopProduct.productSchema
   helper (site/shop/shop-product.js) so the server output and the client
   fallback render cannot drift. Rules implemented there:
   - Prices are stored in integer toman; schema.org IRR is rial, so price is
     toman × 10 (approved owner rule; see docs/seo-audit.md).
   - Availability is boolean-only from the same public rule the buy box uses
     (`available !== false && in_stock !== false`); never stock numbers.
   - No ratings/reviews and no priceValidUntil (none exist on the storefront).
   - Variants share this single product page and the initial visible price is
     the product-level price. A single Offer stays truthful to the visible
     default and avoids inventing per-variant URLs/SKUs or exposing stock.
   - Images include every real gallery image; missing images are omitted
     rather than fabricated.
   - The brand URL is added only when the real brand slug matches the public
     storefront_brands list. */

function finishPage(shellHtml, route, head, ssrData) {
  var html = injectHead(shellHtml, buildHead(head));
  html = markServerRendered(html, route);
  if (ssrData) html = injectSsrData(html, ssrData);
  return html;
}

async function renderHome(ctx) {
  var home = await ctx.api.home();
  if (!home || typeof home !== 'object') home = {};
  var ui = ctx.legacy;
  var html = readShell('index.html');
  var sections = ui.ShopHome.buildSections(home);

  var slides = ui.ShopHome.normalizeSlides(home.hero_slides);
  if (slides.length) {
    var single = slides.length < 2;
    html = replaceInnerById(html, 'shop-hero-slides', ui.ShopHome.slidesMarkup(slides));
    html = toggleClassById(html, 'shop-hero', 'is-fallback', false);
    html = toggleClassById(html, 'shop-hero', 'is-single', single);
    html = replaceInnerById(html, 'shop-hero-dots', ui.ShopHome.dotsMarkup(slides));
    html = setBooleanAttrById(html, 'shop-hero-prev', 'hidden', single);
    html = setBooleanAttrById(html, 'shop-hero-next', 'hidden', single);
    html = setBooleanAttrById(html, 'shop-hero-dots', 'hidden', single);
  }

  function cards(items) {
    return items.map(function (it) { return ui.ShopUI.card(it); }).join('');
  }

  html = replaceInnerById(html, 'home-brands', sections.brandsVisible
    ? sections.brands.map(function (b) { return ui.ShopUI.brandChip(b); }).join('') : '');
  html = setHiddenById(html, 'home-brands-section', !sections.brandsVisible);

  html = replaceInnerById(html, 'home-discounted', sections.discountedVisible
    ? cards(sections.discounted) : '');
  html = setHiddenById(html, 'home-discounted-section', !sections.discountedVisible);

  html = replaceInnerById(html, 'home-categories', sections.categoriesVisible
    ? sections.categories.map(function (c) { return ui.ShopUI.categoryCard(c); }).join('') : '');
  html = setHiddenById(html, 'home-categories-section', !sections.categoriesVisible);

  html = replaceInnerById(html, 'home-new', sections.newestVisible
    ? cards(sections.newest) : '');
  html = setHiddenById(html, 'home-new-section', !sections.newestVisible);

  html = replaceInnerById(html, 'home-grid', sections.allVisible
    ? ui.ShopUI.gridHtml(sections.all) : '');
  html = setHiddenById(html, 'home-all-section', !sections.allVisible);

  var faqItems = ui.ShopFaq.items();
  if (faqItems && faqItems.length) {
    html = replaceInnerById(html, 'home-faq-list',
      ui.ShopFaq.accordionHtml(faqItems.slice(0, 6)) +
      '<div class="shop-home-more"><a class="btn btn--secondary shop-home-more__btn" href="/faq">مشاهده همه سوالات</a></div>');
    html = setHiddenById(html, 'home-faq', false);
  } else {
    html = replaceInnerById(html, 'home-faq-list', '');
    html = setHiddenById(html, 'home-faq', true);
  }

  var preloads = [];
  if (slides.length) {
    var slide0 = slides[0];
    var mobilePath = slide0.mobile || slide0.desktop;
    var desktopPath = slide0.desktop || slide0.mobile;
    var mobileUrl = mobilePath ? ui.ShopDB.mediaUrl(mobilePath) : '';
    var desktopUrl = desktopPath ? ui.ShopDB.mediaUrl(desktopPath) : '';
    if (desktopUrl && mobileUrl && desktopUrl !== mobileUrl) {
      preloads.push({ href: desktopUrl, media: '(min-width: 768px)', priority: 'high' });
      preloads.push({ href: mobileUrl, media: '(max-width: 767px)', priority: 'high' });
    } else if (desktopUrl || mobileUrl) {
      preloads.push({ href: desktopUrl || mobileUrl, priority: 'high' });
    }
  }
  var head = {
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    canonical: '/',
    ogType: 'website',
    image: DEFAULT_OG_IMAGE,
    imageAlt: DEFAULT_OG_IMAGE_ALT,
    preloads: preloads,
    jsonLd: [
      { id: 'ld-site', data: websiteJsonLd() },
      { id: 'ld-org', data: businessJsonLd(ui.ShopConfig) }
    ]
  };
  html = finishPage(html, 'home', head, { route: 'home', data: { home: home } });
  return indexable(html);
}

function sortOptionsHtml(selected) {
  return SORT_OPTIONS.map(function (pair) {
    return '<option value="' + esc(pair[0]) + '"' + (pair[0] === selected ? ' selected' : '') + '>' +
      esc(pair[1]) + '</option>';
  }).join('');
}

function setPagerAnchor(html, id, href) {
  if (href) {
    html = setAttrById(html, id, 'href', href);
    html = removeAttrById(html, id, 'aria-disabled');
    html = removeAttrById(html, id, 'tabindex');
  } else {
    html = removeAttrById(html, id, 'href');
    html = setAttrById(html, id, 'aria-disabled', 'true');
    html = setAttrById(html, id, 'tabindex', '-1');
  }
  return html;
}

function shopParams(query, page) {
  function num(value) {
    if (value == null || value === '') return null;
    var n = Number(value);
    return isFinite(n) ? n : null;
  }
  return {
    p_query: query.q || null,
    p_brand: query.brand || null,
    p_category: query.category || null,
    p_min_price: num(query.min),
    p_max_price: num(query.max),
    p_available: query.available === '1' ? true : null,
    p_discounted: query.discounted === '1' ? true : null,
    p_sort: query.sort || 'newest',
    p_limit: PAGE_SIZE,
    p_offset: (page - 1) * PAGE_SIZE
  };
}

async function renderShop(ctx, searchParams) {
  var query = {};
  SHOP_FILTER_KEYS.forEach(function (k) {
    if (searchParams && typeof searchParams.get === 'function') {
      var v = searchParams.get(k);
      if (v != null && v !== '') query[k] = v;
    }
  });

  var pageRaw = searchParams && typeof searchParams.get === 'function' ? searchParams.get('page') : null;
  var page = 1;
  var validPagination = false;
  if (pageRaw != null && pageRaw !== '') {
    if (/^[1-9]\d*$/.test(pageRaw)) {
      page = Number(pageRaw);
      validPagination = page >= 2;
    }
  }
  var hasFilters = Object.keys(query).length > 0;
  var isVariant = hasFilters || (pageRaw != null && pageRaw !== '' && !validPagination);

  var results = await Promise.all([
    ctx.api.home(),
    ctx.api.search(shopParams(query, page))
  ]);
  var home = results[0] && typeof results[0] === 'object' ? results[0] : {};
  var result = results[1] && typeof results[1] === 'object' ? results[1] : { total: 0, items: [] };
  var facets = {
    categories: Array.isArray(home.categories) ? home.categories : [],
    brands: Array.isArray(home.brands) ? home.brands : []
  };

  var ui = ctx.legacy;
  var html = readShell('shop.html');
  html = replaceInnerById(html, 'shop-categories', facets.categories.length
    ? facets.categories.map(function (c) { return ui.ShopUI.categoryCard(c); }).join('')
    : '<div class="shop-empty">دسته‌بندی‌ای ثبت نشده است.</div>');
  html = replaceInnerById(html, 'shop-brands', facets.brands.length
    ? facets.brands.map(function (b) { return ui.ShopUI.brandChip(b); }).join('')
    : '<div class="shop-empty">برندی ثبت نشده است.</div>');

  html = replaceSelectInnerById(html, 'filter-brand',
    ui.ShopCatalog.selectOptionsHtml(facets.brands, 'همهٔ برندها', 'slug', query.brand));
  html = replaceSelectInnerById(html, 'filter-category',
    ui.ShopCatalog.selectOptionsHtml(facets.categories, 'همهٔ دسته‌ها', 'slug', query.category));
  html = replaceSelectInnerById(html, 'filter-sort', sortOptionsHtml(query.sort || 'newest'));
  html = setAttrById(html, 'filter-q', 'value', query.q || '');
  html = setAttrById(html, 'filter-min', 'value', query.min || '');
  html = setAttrById(html, 'filter-max', 'value', query.max || '');
  html = setBooleanAttrById(html, 'filter-available', 'checked', query.available === '1');
  html = setBooleanAttrById(html, 'filter-discounted', 'checked', query.discounted === '1');

  html = replaceInnerById(html, 'shop-grid',
    ui.ShopUI.gridHtml(Array.isArray(result.items) ? result.items : [], 'محصولی برای نمایش نیست.'));
  html = replaceInnerById(html, 'shop-count', esc(ui.ShopCatalog.countText(result.total)));

  var links = ui.ShopCatalog.pagerLinks(query, page, result.total);
  html = replaceInnerById(html, 'shop-page-info', esc(links.info));
  html = setHiddenById(html, 'shop-pagination', !links.show);
  html = setPagerAnchor(html, 'shop-prev', links.prev);
  html = setPagerAnchor(html, 'shop-next', links.next);

  var canonical = SITE_ORIGIN + '/shop';
  if (!isVariant && validPagination) canonical += '?page=' + page;
  var title = (!isVariant && validPagination)
    ? 'صفحه ' + ui.ShopI18n.faNum(page) + ' | ' + SHOP_TITLE
    : SHOP_TITLE;
  var head = {
    title: title,
    description: DEFAULT_DESCRIPTION,
    canonical: canonical,
    robots: isVariant ? 'noindex, follow' : '',
    ogType: 'website',
    image: DEFAULT_OG_IMAGE,
    imageAlt: DEFAULT_OG_IMAGE_ALT,
    jsonLd: [{
      id: 'ld-breadcrumb',
      data: breadcrumbJsonLd([{ name: 'خانه', path: '/' }, { name: 'فروشگاه', path: '/shop' }])
    }]
  };
  html = finishPage(html, 'shop', head, {
    route: 'shop',
    data: { facets: facets, page: page, result: result }
  });
  return isVariant ? noindexCacheable(html) : indexable(html);
}

async function renderProduct(ctx, slug) {
  if (!slug) return notFoundResponse('محصول پیدا نشد یا دیگر در فروشگاه نیست.');
  var fetched = await Promise.all([
    ctx.api.product(slug),
    ctx.api.settings().catch(function () { return {}; }),
    ctx.api.brands().catch(function () { return []; })
  ]);
  var p = fetched[0];
  var settings = fetched[1] && typeof fetched[1] === 'object' ? fetched[1] : {};
  var brands = Array.isArray(fetched[2]) ? fetched[2] : [];
  if (!p) return notFoundResponse('محصول پیدا نشد یا دیگر در فروشگاه نیست.');

  var ui = ctx.legacy;
  var cat0 = (p.categories || [])[0];
  var brandSlug = findBrandSlug(p.brand, brands);
  var similar = await loadRelated(ctx, p, cat0 && cat0.slug, brandSlug);

  var canonical = SITE_ORIGIN + '/product/' + encodeURIComponent(p.slug || slug);
  var images = ui.ShopProduct.productImages(p);
  var brandUrl = brandSlug ? SITE_ORIGIN + '/brand/' + encodeURIComponent(brandSlug) : '';
  var description = cleanText(p.seo_description || p.short_description || p.description || '');
  var crumbs = [{ name: 'خانه', path: '/' }, { name: 'فروشگاه', path: '/shop' }];
  if (cat0) crumbs.push({ name: cat0.name, path: '/category/' + encodeURIComponent(cat0.slug) });
  crumbs.push({ name: p.name, path: '/product/' + encodeURIComponent(p.slug || slug) });

  var html = readShell('product.html');
  html = replaceInnerById(html, 'product-root', ui.ShopProduct.markup(p, { similar: similar, brandSlug: brandSlug }));
  var head = {
    title: cleanText(p.seo_title) || (cleanText(p.name) + ' | ' + SITE_NAME),
    description: description,
    canonical: canonical,
    ogType: 'product',
    image: images[0] || '',
    imageAlt: cleanText(p.name),
    preloads: images[0] ? [{ href: images[0], priority: 'high' }] : [],
    jsonLd: [
      { id: 'ld-product', data: ui.ShopProduct.productSchema(p, { url: canonical, brandUrl: brandUrl }) },
      { id: 'ld-breadcrumb', data: breadcrumbJsonLd(crumbs) }
    ]
  };
  html = finishPage(html, 'product', head, {
    route: 'product',
    data: { product: p, settings: settings, similar: similar, brandSlug: brandSlug }
  });
  return indexable(html);
}

/* Related products: category first, then brand, then newest as a fallback so
   a PDP with no category (e.g. product-mxq9tr9r) still exposes real internal
   product links from server-rendered HTML. */
async function loadRelated(ctx, p, catSlug, brandSlug) {
  var items = [];
  function add(list) {
    if (!Array.isArray(list)) return;
    list.forEach(function (x) {
      if (!x || !x.id || x.id === p.id) return;
      if (items.some(function (y) { return y.id === x.id; })) return;
      items.push(x);
    });
  }
  var requests = [];
  if (catSlug) requests.push(ctx.api.search({ p_category: catSlug, p_limit: 8 }).catch(function () { return null; }));
  if (brandSlug) requests.push(ctx.api.search({ p_brand: brandSlug, p_limit: 8 }).catch(function () { return null; }));
  if (requests.length) {
    var results = await Promise.all(requests);
    results.forEach(function (r) { add(r && r.items); });
  }
  if (!items.length) {
    try { add(((await ctx.api.search({ p_limit: 8 })) || {}).items); } catch (e) { /* keep empty */ }
  }
  return items.slice(0, 4);
}

async function renderCategory(ctx, slug) {
  if (!slug) return notFoundResponse('دسته پیدا نشد.');
  var c = await ctx.api.category(slug);
  if (!c) return notFoundResponse('دسته پیدا نشد.');
  var ui = ctx.legacy;
  var products = Array.isArray(c.products) ? c.products : [];
  var canonical = SITE_ORIGIN + '/category/' + encodeURIComponent(c.slug || slug);
  var image = ui.ShopUI.categoryImage(c);
  var html = readShell('category.html');
  html = replaceInnerById(html, 'brand-root', ui.ShopBrand.categoryMarkup(c));
  var emptyCategory = products.length === 0;
  var head = {
    title: (cleanText(c.seo_title) || cleanText(c.name) || 'دسته‌بندی') + ' | ' + SITE_NAME,
    description: cleanText(c.seo_description || ''),
    canonical: canonical,
    robots: emptyCategory ? 'noindex, follow' : '',
    ogType: 'website',
    image: image || '',
    imageAlt: cleanText(c.name),
    jsonLd: [{
      id: 'ld-breadcrumb',
      data: breadcrumbJsonLd([
        { name: 'خانه', path: '/' },
        { name: 'فروشگاه', path: '/shop' },
        { name: c.name, path: '/category/' + encodeURIComponent(c.slug || slug) }
      ])
    }]
  };
  html = finishPage(html, 'category', head, { route: 'category', data: { category: c } });
  return emptyCategory ? noindexCacheable(html) : indexable(html);
}

async function renderBrand(ctx, slug) {
  if (!slug) return notFoundResponse('برند پیدا نشد.');
  var b = await ctx.api.brand(slug);
  if (!b) return notFoundResponse('برند پیدا نشد.');
  var ui = ctx.legacy;
  var canonical = SITE_ORIGIN + '/brand/' + encodeURIComponent(b.slug || slug);
  var image = b.logo ? ui.ShopDB.mediaUrl(b.logo) : '';
  var html = readShell('brand.html');
  html = replaceInnerById(html, 'brand-root', ui.ShopBrand.brandMarkup(b));
  var head = {
    title: (cleanText(b.name) || 'برند') + ' | ' + SITE_NAME,
    description: cleanText(b.description || ''),
    canonical: canonical,
    ogType: 'website',
    image: image || '',
    imageAlt: cleanText(b.name),
    jsonLd: [{
      id: 'ld-breadcrumb',
      data: breadcrumbJsonLd([
        { name: 'خانه', path: '/' },
        { name: 'برندها', path: '/brands' },
        { name: b.name, path: '/brand/' + encodeURIComponent(b.slug || slug) }
      ])
    }]
  };
  html = finishPage(html, 'brand', head, { route: 'brand', data: { brand: b } });
  return indexable(html);
}

async function renderBrands(ctx) {
  var list = await ctx.api.brands();
  if (!Array.isArray(list)) list = [];
  var ui = ctx.legacy;
  var html = readShell('brands.html');
  html = replaceInnerById(html, 'brand-root', ui.ShopBrand.brandsMarkup(list));
  var head = {
    title: 'برندها | ' + SITE_NAME,
    description: BRANDS_DESCRIPTION,
    canonical: '/brands',
    ogType: 'website',
    image: DEFAULT_OG_IMAGE,
    imageAlt: DEFAULT_OG_IMAGE_ALT,
    jsonLd: [{
      id: 'ld-breadcrumb',
      data: breadcrumbJsonLd([{ name: 'خانه', path: '/' }, { name: 'برندها', path: '/brands' }])
    }]
  };
  html = finishPage(html, 'brands', head, { route: 'brands', data: { brands: list } });
  return indexable(html);
}

async function renderFaq(ctx) {
  var ui = ctx.legacy;
  var items = ui.ShopFaq.items();
  var html = readShell('faq.html');
  html = replaceInnerById(html, 'faq-list', ui.ShopFaq.accordionHtml(items));
  var head = {
    title: FAQ_TITLE,
    description: FAQ_DESCRIPTION,
    canonical: '/faq',
    ogType: 'website',
    image: DEFAULT_OG_IMAGE,
    imageAlt: DEFAULT_OG_IMAGE_ALT,
    jsonLd: [
      { id: 'ld-faq', data: ui.ShopFaq.jsonLd(items) },
      {
        id: 'ld-breadcrumb',
        data: breadcrumbJsonLd([{ name: 'خانه', path: '/' }, { name: 'سوالات متداول', path: '/faq' }])
      }
    ]
  };
  html = finishPage(html, 'faq', head, null);
  return indexable(html);
}

async function renderRoute(input) {
  input = input || {};
  var route = String(input.route || '');
  var slug = decodeSlug(input.slug);
  var searchParams = input.searchParams || new URLSearchParams();
  var ctx;
  try {
    if (route !== 'home' && route !== 'shop' && route !== 'product' && route !== 'category' &&
        route !== 'brand' && route !== 'brands' && route !== 'faq') {
      return notFoundResponse(DEFAULT_NOT_FOUND);
    }
    ctx = makeClient();
    switch (route) {
      case 'home': return await renderHome(ctx);
      case 'shop': return await renderShop(ctx, searchParams);
      case 'product': return await renderProduct(ctx, slug);
      case 'category': return await renderCategory(ctx, slug);
      case 'brand': return await renderBrand(ctx, slug);
      case 'brands': return await renderBrands(ctx);
      case 'faq': return await renderFaq(ctx);
      default: return notFoundResponse(DEFAULT_NOT_FOUND);
    }
  } catch (err) {
    console.error('[seo-render] ' + route + ' failed: ' + (err && err.message ? err.message : String(err)));
    return fallbackFor(route);
  }
}

async function renderFromRequest(url) {
  var sp = url && url.searchParams ? url.searchParams : new URLSearchParams();
  var route = sp.get('__route') || sp.get('route') || '';
  var slug = sp.get('__slug');
  if (slug == null) slug = sp.get('slug') || '';
  return renderRoute({ route: route, slug: slug, searchParams: sp });
}

module.exports = {
  renderRoute,
  renderFromRequest,
  // exported for tests / diagnostics
  breadcrumbJsonLd,
  websiteJsonLd,
  businessJsonLd,
  decodeSlug
};
