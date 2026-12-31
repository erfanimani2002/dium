/* Central metadata rules for every server-rendered storefront template.
   Titles/descriptions/canonical/robots/OG/Twitter image fallbacks live here so
   routes cannot drift. Rules never invent product claims:
   - product title: owner seo_title, else "<name> | دیوم"
   - product H1: the real product name (matches cards/breadcrumb; brand is a
     separate link and JSON-LD Brand node — no composite H1).
   - product meta description: seo_description -> short_description ->
     description -> a short factual fallback using real name/brand/store name.
   - category/brand meta description: owner seo_description/description only;
     when empty the description meta is omitted (never the generic site blurb).
   - shop query variants: canonical clean /shop + noindex,follow; pure
     pagination (page >= 2) is self-canonical and indexable.
   - every template shares the fixed production origin and the lightweight
     1200x630 default OG image. */
'use strict';

const {
  SITE_ORIGIN,
  SITE_NAME,
  DEFAULT_TITLE,
  DEFAULT_DESCRIPTION,
  DEFAULT_OG_IMAGE,
  DEFAULT_OG_IMAGE_ALT
} = require('./constants');

const SHOP_TITLE = 'فروشگاه دیوم | فروشگاه آنلاین لوازم آرایشی';
const SHOP_DESCRIPTION = DEFAULT_DESCRIPTION;
const BRANDS_TITLE = 'برندها | دیوم';
const BRANDS_DESCRIPTION = 'فهرست برندهای موجود در فروشگاه اینترنتی دیوم.';
const FAQ_TITLE = 'سوالات متداول | فروشگاه اینترنتی دیوم';
const FAQ_DESCRIPTION = 'پاسخ پرسش‌های رایج دربارهٔ ارسال، پرداخت کارت‌به‌کارت، مهلت پرداخت، لغو سفارش، بازگشت کالا، بازپرداخت و پیگیری سفارش در فروشگاه اینترنتی دیوم.';

function clean(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function faDigits(value) {
  var fa = '۰۱۲۳۴۵۶۷۸۹';
  return String(value).replace(/[0-9]/g, function (d) { return fa[Number(d)]; });
}

function base(canonical) {
  return {
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    canonical: canonical,
    robots: '',
    ogType: 'website',
    image: DEFAULT_OG_IMAGE,
    imageAlt: DEFAULT_OG_IMAGE_ALT
  };
}

function homeMeta() {
  return base('/');
}

function shopMeta(opts) {
  opts = opts || {};
  var isVariant = !!opts.variant;
  var page = Math.max(1, Number(opts.page) || 1);
  var validPagination = !!opts.pagination && page >= 2;
  var canonical = SITE_ORIGIN + '/shop';
  if (!isVariant && validPagination) canonical += '?page=' + page;
  var meta = base(canonical);
  meta.title = (!isVariant && validPagination) ? 'صفحه ' + faDigits(page) + ' | ' + SHOP_TITLE : SHOP_TITLE;
  meta.description = SHOP_DESCRIPTION;
  meta.robots = isVariant ? 'noindex, follow' : '';
  return meta;
}

function productTitle(p) {
  var name = clean(p && p.name) || 'محصول';
  return clean(p && p.seo_title) || (name + ' | ' + SITE_NAME);
}

function productDescription(p) {
  p = p || {};
  var seo = clean(p.seo_description);
  if (seo) return seo;
  var short = clean(p.short_description);
  if (short) return short;
  var full = clean(p.description);
  if (full) return full;
  var name = clean(p.name) || 'محصول';
  var brand = clean(p.brand);
  return name + (brand ? ' از برند ' + brand : '') + ' در فروشگاه اینترنتی ' + SITE_NAME + '.';
}

function productMeta(p, canonical, opts) {
  opts = opts || {};
  p = p || {};
  var meta = base(canonical);
  meta.title = productTitle(p);
  meta.description = productDescription(p);
  meta.ogType = 'product';
  meta.image = opts.image || '';
  meta.imageAlt = clean(p.name) || DEFAULT_OG_IMAGE_ALT;
  return meta;
}

function categoryMeta(c, canonical, opts) {
  opts = opts || {};
  c = c || {};
  var name = clean(c.name) || 'دسته‌بندی';
  var meta = base(canonical);
  meta.title = (clean(c.seo_title) || name) + ' | ' + SITE_NAME;
  meta.description = clean(c.seo_description);
  meta.robots = opts.empty ? 'noindex, follow' : '';
  meta.image = opts.image || '';
  meta.imageAlt = name;
  return meta;
}

function brandMeta(b, canonical, opts) {
  opts = opts || {};
  b = b || {};
  var name = clean(b.name) || 'برند';
  var meta = base(canonical);
  meta.title = (clean(b.seo_title) || name) + ' | ' + SITE_NAME;
  meta.description = clean(b.description || b.seo_description || '');
  meta.image = opts.image || '';
  meta.imageAlt = name;
  return meta;
}

function brandsMeta() {
  var meta = base('/brands');
  meta.title = BRANDS_TITLE;
  meta.description = BRANDS_DESCRIPTION;
  return meta;
}

function faqMeta() {
  var meta = base('/faq');
  meta.title = FAQ_TITLE;
  meta.description = FAQ_DESCRIPTION;
  return meta;
}

module.exports = {
  clean,
  faDigits,
  homeMeta,
  shopMeta,
  productMeta,
  productTitle,
  productDescription,
  categoryMeta,
  brandMeta,
  brandsMeta,
  faqMeta,
  SHOP_TITLE,
  BRANDS_TITLE,
  BRANDS_DESCRIPTION,
  FAQ_TITLE,
  FAQ_DESCRIPTION
};
