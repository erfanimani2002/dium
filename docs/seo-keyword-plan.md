# SEO keyword & content plan — diumgirl.ir (Persian primary)

**Status:** Stage 2.8 plan. Grounded **only** in real catalog/brand/category names, existing storefront facts and approved copy proposals. No keyword-volume tool data was available in this project; volumes, difficulty and SERP rankings are **UNVERIFIED** and must be checked by the owner in Google Search Console / Bing Webmaster Tools (or a keyword tool they choose) before making volume-based decisions.

## Guardrails (do not violate)

- Persian-first, RTL, light-only Vazirmatn storefront; keep existing brand visual identity.
- No invented facts or claims (no authenticity/origin/performance/skin-type/ranking promises unless the owner supplies evidence and it is stored in real product fields).
- No stock numbers exposed publicly; availability is boolean (`موجود` / `ناموجود`, schema `InStock` / `OutOfStock`).
- No analytics/tracker scripts, no external storefront libraries/CDNs, `/privacy` stays accurate.
- Prices are stored in integer toman; schema.org uses `priceCurrency: "IRR"` with `price = toman × 10` (documented in `site/shop/shop-product.js` and `api/_lib/render.js`).
- Titles/descriptions/metadata are centralized in `api/_lib/meta.js`; do not hardcode competing templates in shells/scripts.

## Page → intent map (real pages)

| Page / template | Primary Persian intent | Real content basis | Title / meta guidance (already implemented in `api/_lib/meta.js`) | Internal links (server-rendered) |
|---|---|---|---|---|
| `/` | «دیوم»، «فروشگاه آنلاین لوازم آرایشی»، «خرید لوازم آرایشی» | Storefront name, 11 real category names, 7 brand names, newest 12/all 16 products, FAQ (first 6), delivery/trust strip | `دیوم \| فروشگاه آنلاین لوازم آرایشی`; default description «فروشگاه آنلاین دیوم؛ خرید لوازم آرایشی با ارسال پستی و پرداخت کارت‌به‌کارت.» | H1 (sr-only), hero CTA to `/shop`, category cards → `/category/:slug`, brand chips → `/brand/:slug`, product cards → `/product/:slug`, `/brands`, `/faq` |
| `/shop` (+ `?page=N`) | «فروشگاه»، «خرید لوازم آرایشی»، browsing/filtering | Initial server-rendered grid + facets (real categories/brands/products); filters/sort/pagination | `فروشگاه دیوم \| فروشگاه آنلاین لوازم آرایشی`; page N>1: `صفحه N \| فروشگاه دیوم \| ...` (Persian digits); clean canonical `/shop`, page≥2 self-canonical; `q/brand/category/min/max/available/discounted/sort` variants `noindex, follow` + canonical `/shop` | Category cards, brand chips, product cards; crawlable `<a href>` prev/next pagination (`rel=prev/next`) |
| `/category/:slug` (9 active, 2 empty) | «خرید <نام دسته>» + intended brand/product names | Category real name + its visible products/brands; category `seo_title`/`seo_description` when owner saves copy | Fallback title `<name> \| دیوم`; owner `seo_title` gets ` \| دیوم`; description only from owner `seo_description` (no generic site blurb); empty categories `noindex, follow` until products exist | Breadcrumb خانه → فروشگاه → دسته, product cards, `/brands` via breadcrumb shop; empty categories excluded from sitemap |
| `/brand/:slug` (7 brands) | «محصولات برند <brand>»، brand + product names | Brand real name, logo, visible products; `brand_storefront.description` when owner saves copy | Fallback title `<name> \| دیوم`; description only from owner `brand_storefront.description` (no generic blurb); OG image = brand logo | Breadcrumb خانه → برندها → برند, product cards, `/brands` |
| `/brands` | «برندها»، brand names present in catalog | 7 real brand names/logos | `برندها \| دیوم`; description «فهرست برندهای موجود در فروشگاه اینترنتی دیوم.» | Breadcrumb خانه → برندها, brand cards → `/brand/:slug` |
| `/product/:slug` (16 visible) | «خرید <نام محصول> <برند>» | Real product name, brand, category, gallery, price tombstone, short/long description, details; owner `seo_title`/`seo_description` | Title = `seo_title` else `<name> \| دیوم`; description = `seo_description` → `short_description` → `description` → short factual fallback (`<name> از برند <brand> در فروشگاه اینترنتی دیوم.`); H1 = real product name (brand is a separate link + JSON-LD Brand node); Product+Offer JSON-LD (IRR ×10, boolean availability, all real images) + BreadcrumbList | Brand chip → `/brand/:slug`, category breadcrumb, related products (category → brand → newest fallback), similar grid, `/shop` breadcrumbs |
| `/faq` | «سوالات متداول» shipping/payment/returns/tracking | 10 FAQ Q&As from `shop-config.js` facts | `سوالات متداول \| فروشگاه اینترنتی دیوم` + existing factual description; `FAQPage` JSON-LD only here | Breadcrumb خانه → سوالات متداول, links to `/contact`, `/shipping-returns`, `/track`, `/order` |
| `/contact`, `/shipping-returns`, `/terms`, `/privacy` | trust/transactional informational queries | Existing published facts and policies | Existing static metadata kept; LocalBusiness JSON-LD on `/contact` derived from real `ShopConfig` facts (`@id` shared with home) | Footer/drawer/trust links |
| `/order`, `/track`, `/cart`, `/wishlist`, `/checkout`, `/order/success`, `/manager` | transactional / app (not for search) | — | `noindex, nofollow` meta + `X-Robots-Tag`, robots.txt disallow | not linked for SEO |

## Real keyword clusters (from actual catalog only)

No keyword tool is available; these are content topics grounded in real names, not volume estimates.

- **Brand/store head terms:** دیوم، فروشگاه اینترنتی دیوم، فروشگاه آنلاین لوازم آرایشی، خرید لوازم آرایشی، خرید آنلاین لوازم آرایشی.
- **Category terms (11 real categories):** برنزر، پنکک، پودر فیکس (empty), رژ لب، رژگونه، سایه، کانتور (empty), کانسیلر، کرم پودر، لیپ گلاس، هایلایتر.
- **Brand terms (7 real brands):** Charlotte Tilbury، Dior، Gisou، Kiko، Rare beauty، Rhode، YSL.
- **Product terms (real names + brands):**
  - پنکک Kiko
  - رژگونه Kiko
  - کانسیلر Charlotte Tilbury
  - رژلب Charlotte Tilbury Matte Revolution
  - لیپ گلاس Kiko / لیپ گلاس Gisou
  - رژگونه قلبی Charlotte Tilbury
  - پودر برنز YSL
  - هایلایتر چرمی Dior Forever Couture Luminizer Highlighter
  - کرم پودر Charlotte Tilbury Airbrush Flawless Foundation
  - هایلایتر Rare Beauty Positive Light Silky Touch Highlighter
  - پالت رژگونه و هایلایتر Charlotte Tilbury Pillow Talk Beautifying Face Palette
  - پالت سایه YSL Couture Mini Clutch
  - آبرسان Rhode Barrier Restore Cream (no category assigned — orphan)
  - هایلایتر مایع Rare Beauty Positive Light Liquid Luminizer
  - کوشن Dior Forever Couture Perfect Cushion
- **Trust/FAQ topics:** ارسال با پست پیشتاز، ارسال تهران با الوپیک (پس‌کرایه)، پرداخت کارت‌به‌کارت، مهلت پرداخت ۳۰ دقیقه‌ای، لغو سفارش، بازگشت کالا تا ۷ روز کاری، بازپرداخت، پیگیری سفارش، شرایط پیش‌فروش — all already stated in FAQ/trust pages/config.

## Title / meta writing rules (aligned with Stage 2.2)

- Keep every title unique and Persian-first; include real product/category/brand names exactly as stored. Latin brand names stay as stored (e.g. `Rare beauty`, `Charlotte Tilbury`).
- Titles: no keyword stuffing, no repeated `| دیوم`; `api/_lib/meta.js` appends `| دیوم` where the rule says so (category/brand/product fallback), owner `seo_title` values for products are used verbatim.
- Descriptions: factual, ~120–165 characters preferred, mention only real visible products/brands and existing storefront facts (price/availability shown on product page, post/card-to-card payment). Do not copy the generic site description onto category/brand pages; leave it out until owner copy exists.
- H1 rule: one H1 per page; product H1 = real product name; category/brand H1 = real category/brand name; shop H1 = `فروشگاه`; home has the existing sr-only H1 `دیوم؛ فروشگاه آنلاین لوازم آرایشی`; FAQ/trust pages keep existing H1s.
- OG/Twitter: one shared default 1200×630 JPEG (`/assets/og/dium-og.jpg`, 38 KB), per-page image when real (product first gallery image, category image, brand logo); Twitter card `summary_large_image` when an image exists; `og:url` always equals the fixed-origin canonical.
- Canonical/robots: always fixed origin `https://diumgirl.ir`; `/shop` query variants noindex + canonical clean `/shop`; pure page≥2 pagination self-canonical and indexable; empty categories noindex + excluded from sitemap; unknown/bare dynamic routes real 404 + noindex; transactional/admin noindex meta + header + robots.

## Owner copy brief (what to write; nothing here is applied automatically)

Ready proposals for categories/brands: `docs/seo-copy-proposals.md` + `.json` + `.sql` (review only; do not apply without owner approval). Product copy gaps below are owner input; do not invent claims.

1. **Categories (11):** approve/edit `seo_title` + `seo_description` proposals in `docs/seo-copy-proposals.json`. For the two empty categories (`setting-powder` پودر فیکس, `contour` کانتور) either add visible products (then copy + indexing activate) or keep the neutral "no products currently displayed" copy; they stay noindex/sitemap-excluded until products exist.
2. **Brands (7):** approve/edit `brand_storefront.description` proposals. If the owner later wants separate brand SEO titles/descriptions, the `brand_storefront.seo_title/seo_description` columns exist but `storefront_brand()` does not return them yet — that needs a separate owner-approved DB migration.
3. **Products (16):** existing `seo_title`/`seo_description` are already used; long `description` is empty for most products and `details` (volume, weight, country, how_to_use, ingredients, warnings, shades) is empty except one authenticity note. Owner can supply factual Persian descriptions/details (no claims without evidence) through the manager; `meta.js`/JSON-LD already prefer `description` when present (JSON-LD) and `seo_description` for meta. If `seo_description` is missing, the factual fallback is used.
4. **Missing/weak product data:** `ct-matte-revolution-lipstick` and `rhode-barrier-restore-cream` have an empty gallery `images` array (each keeps one legacy main image; the page shows that main image and JSON-LD uses it — no images are fabricated). `rhode-barrier-restore-cream` (آبرسان Rhode) has no category assigned; it is reachable via `/brand/rhode`, home grid, search, related fallback and sitemap. Owner can add gallery images and a category (e.g. a suitable real category only if accurate; do not create misleading taxonomy).
5. **Copy guardrails for owner:** avoid unverifiable claims (original/authentic, dermatologist-tested, whitening, results, bestseller), avoid repeating stock numbers, keep Persian tone consistent with existing storefront, mention only real products/brands.

## Monitoring & next measurement

- Use Google Search Console + Bing Webmaster Tools only (see `docs/seo-monitoring.md`); no analytics/tracker code added.
- Query-level keyword research/volume data is **UNVERIFIED** until the owner shares GSC/WMT or a keyword tool export; use Search Analytics queries after indexing to refine titles/copy.
- Track indexed counts, `noindex` coverage (shop query variants, empty categories), rich-result validity (Product/Offer, BreadcrumbList, FAQPage, LocalBusiness/WebSite), Core Web Vitals field data after deployment, and old-domain 301 status.
