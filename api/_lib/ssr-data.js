/* Explicit allow-list builders for the JSON embedded in
   `<script id="dium-ssr-data">`. The SSR payload is public, edge-cached and
   crawlable, so nothing beyond what the client needs to hydrate is embedded.
   In particular storefront_settings() payment fields (bank_name, card_holder,
   card_number, ...) must NEVER be embedded; checkout/order/cart continue to
   fetch settings at runtime from storefront_settings() as before.

   Rules are allow-lists (never deny-lists): unknown/extra source fields are
   dropped by default. */
'use strict';

const SAFE_SETTINGS_KEYS = ['post_fee', 'alopeyk_cities', 'max_qty_per_line', 'hero_mobile', 'hero_desktop'];
const ROUTE_SETTINGS_ALLOW = {
  product: ['max_qty_per_line']
};

const BRAND_CARD_FIELDS = ['id', 'name', 'slug', 'logo', 'description'];
const BRAND_FULL_FIELDS = ['id', 'name', 'slug', 'logo', 'banner', 'description', 'seo_title', 'seo_description'];
const CATEGORY_CARD_FIELDS = ['id', 'name', 'slug', 'image', 'image_kind', 'icon'];
const CATEGORY_FULL_FIELDS = ['id', 'name', 'slug', 'image', 'image_kind', 'icon', 'seo_title', 'seo_description'];
const CARD_FIELDS = ['id', 'name', 'slug', 'brand', 'image', 'price', 'compare_at', 'available', 'short_description'];
const PRODUCT_FIELDS = [
  'id', 'name', 'slug', 'brand', 'image', 'price', 'compare_at', 'available', 'in_stock',
  'description', 'short_description', 'seo_title', 'seo_description'
];
const IMAGE_FIELDS = ['path', 'alt', 'kind', 'primary'];
const VARIANT_FIELDS = ['id', 'name', 'price', 'available', 'in_stock', 'swatch_color', 'swatch_image'];
const DETAIL_FIELDS = ['shade_code', 'volume', 'weight', 'country', 'skin_type', 'usage', 'ingredients', 'how_to_use', 'warnings', 'authenticity'];
const HERO_SLIDE_FIELDS = ['mobile', 'desktop', 'cta_href', 'cta_label'];
const HOME_FIELDS = ['brands', 'newest', 'products', 'categories', 'discounted', 'hero_slides', 'hero_interval'];

function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

function isPrimitive(v) {
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
}

function copyField(src, key, out) {
  if (!Object.prototype.hasOwnProperty.call(src, key)) return;
  var v = src[key];
  if (v === null || isPrimitive(v)) out[key] = v;
}

function pickFields(src, fields) {
  var out = {};
  if (!isObj(src)) return out;
  for (var i = 0; i < fields.length; i++) copyField(src, fields[i], out);
  return out;
}

/* Settings allow-list: only route-approved safe keys, only own properties,
   only primitives / arrays of primitives (no nested objects). */
function pickSettings(route, settings) {
  var out = {};
  if (!isObj(settings)) return out;
  var allowed = ROUTE_SETTINGS_ALLOW[route];
  if (!Array.isArray(allowed)) return out;
  for (var i = 0; i < allowed.length; i++) {
    var key = allowed[i];
    if (SAFE_SETTINGS_KEYS.indexOf(key) < 0) continue;
    if (!Object.prototype.hasOwnProperty.call(settings, key)) continue;
    var v = settings[key];
    if (v === null || isPrimitive(v)) {
      out[key] = v;
    } else if (Array.isArray(v) && v.every(function (x) { return typeof x === 'string' || typeof x === 'number'; })) {
      out[key] = v.slice();
    }
  }
  return out;
}

function sanitizeCategoryRef(c) {
  return pickFields(c, ['name', 'slug']);
}

function sanitizeCategories(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(isObj).map(sanitizeCategoryRef);
}

function sanitizeCard(item) {
  var out = pickFields(item, CARD_FIELDS);
  if (Array.isArray(item && item.categories)) out.categories = sanitizeCategories(item.categories);
  return out;
}

function sanitizeCards(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(isObj).map(sanitizeCard);
}

function sanitizeBrandCard(b) {
  return pickFields(b, BRAND_CARD_FIELDS);
}

function sanitizeBrandCards(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(isObj).map(sanitizeBrandCard);
}

function sanitizeCategoryCard(c) {
  return pickFields(c, CATEGORY_CARD_FIELDS);
}

function sanitizeCategoryCards(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(isObj).map(sanitizeCategoryCard);
}

function sanitizeHeroSlide(s) {
  return pickFields(s, HERO_SLIDE_FIELDS);
}

function sanitizeHeroSlides(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(isObj).map(sanitizeHeroSlide);
}

function sanitizeHome(home) {
  var out = {};
  if (!isObj(home)) return out;
  if (Object.prototype.hasOwnProperty.call(home, 'brands')) out.brands = sanitizeBrandCards(home.brands);
  if (Object.prototype.hasOwnProperty.call(home, 'categories')) out.categories = sanitizeCategoryCards(home.categories);
  if (Object.prototype.hasOwnProperty.call(home, 'products')) out.products = sanitizeCards(home.products);
  if (Object.prototype.hasOwnProperty.call(home, 'newest')) out.newest = sanitizeCards(home.newest);
  if (Object.prototype.hasOwnProperty.call(home, 'discounted')) out.discounted = sanitizeCards(home.discounted);
  if (Object.prototype.hasOwnProperty.call(home, 'hero_slides')) out.hero_slides = sanitizeHeroSlides(home.hero_slides);
  if (Object.prototype.hasOwnProperty.call(home, 'hero_interval')) {
    var hi = home.hero_interval;
    if (hi === null || isPrimitive(hi)) out.hero_interval = hi;
  }
  // Explicitly never copy any other key (e.g. accidental settings/payment data).
  return out;
}

function sanitizeShopFacets(facets) {
  facets = isObj(facets) ? facets : {};
  return {
    categories: sanitizeCategoryCards(facets.categories),
    brands: sanitizeBrandCards(facets.brands)
  };
}

function sanitizeSearchResult(result) {
  result = isObj(result) ? result : {};
  return {
    total: Number(result.total) || 0,
    items: sanitizeCards(result.items)
  };
}

function sanitizeImages(images) {
  if (!Array.isArray(images)) return [];
  return images.filter(isObj).map(function (img) { return pickFields(img, IMAGE_FIELDS); });
}

function sanitizeVariants(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(isObj).map(function (v) { return pickFields(v, VARIANT_FIELDS); });
}

function sanitizeDetails(details) {
  if (!isObj(details)) return {};
  var out = {};
  for (var i = 0; i < DETAIL_FIELDS.length; i++) {
    var k = DETAIL_FIELDS[i];
    if (Object.prototype.hasOwnProperty.call(details, k) && isPrimitive(details[k])) out[k] = details[k];
  }
  return out;
}

function sanitizeProduct(p) {
  var out = pickFields(p, PRODUCT_FIELDS);
  if (!isObj(p)) return out;
  if (Object.prototype.hasOwnProperty.call(p, 'images')) out.images = sanitizeImages(p.images);
  if (Object.prototype.hasOwnProperty.call(p, 'variants')) out.variants = sanitizeVariants(p.variants);
  if (Object.prototype.hasOwnProperty.call(p, 'details')) out.details = sanitizeDetails(p.details);
  if (Object.prototype.hasOwnProperty.call(p, 'categories')) out.categories = sanitizeCategories(p.categories);
  return out;
}

function sanitizeCategoryFull(c) {
  var out = pickFields(c, CATEGORY_FULL_FIELDS);
  if (isObj(c) && Object.prototype.hasOwnProperty.call(c, 'products')) out.products = sanitizeCards(c.products);
  return out;
}

function sanitizeBrandFull(b) {
  var out = pickFields(b, BRAND_FULL_FIELDS);
  if (isObj(b) && Object.prototype.hasOwnProperty.call(b, 'products')) out.products = sanitizeCards(b.products);
  return out;
}

function sanitizeProductSsrData(p, settings, similar, brandSlug) {
  return {
    product: sanitizeProduct(p),
    settings: pickSettings('product', settings),
    similar: sanitizeCards(similar),
    brandSlug: isPrimitive(brandSlug) ? String(brandSlug) : ''
  };
}

module.exports = {
  SAFE_SETTINGS_KEYS,
  ROUTE_SETTINGS_ALLOW,
  pickSettings,
  sanitizeCard,
  sanitizeCards,
  sanitizeBrandCard,
  sanitizeBrandCards,
  sanitizeCategoryCard,
  sanitizeCategoryCards,
  sanitizeHome,
  sanitizeShopFacets,
  sanitizeSearchResult,
  sanitizeProduct,
  sanitizeCategoryFull,
  sanitizeBrandFull,
  sanitizeProductSsrData
};
