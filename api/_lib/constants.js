/* Shared SEO constants for the server-rendered storefront. */
'use strict';

const SITE_ORIGIN = 'https://diumgirl.ir';
const SITE_NAME = 'دیوم';
const SITE_BUSINESS_NAME = 'فروشگاه اینترنتی دیوم';
const DEFAULT_TITLE = 'دیوم | فروشگاه آنلاین لوازم آرایشی';
const DEFAULT_DESCRIPTION = 'فروشگاه آنلاین دیوم؛ خرید لوازم آرایشی با ارسال پستی و پرداخت کارت‌به‌کارت.';
const DEFAULT_OG_IMAGE = SITE_ORIGIN + '/assets/logos/dium-tache-avatar.png';
const DEFAULT_OG_IMAGE_ALT = 'دیوم';
const PAGE_SIZE = 24;

/* Cache policy for server-rendered HTML at the Vercel edge. */
const CACHE_INDEXABLE = 'public, s-maxage=300, stale-while-revalidate=600';
const CACHE_NOINDEX = 'public, s-maxage=60, stale-while-revalidate=300';
const CACHE_FALLBACK = 'no-store';

module.exports = {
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
};
