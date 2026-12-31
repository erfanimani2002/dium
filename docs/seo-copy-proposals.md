# SEO copy proposals — category & brand intros (owner review only)

**Status:** proposed — **not applied to the database**. These values are for owner review; nothing in this file has been written to Supabase.

- Machine-readable proposals: [`docs/seo-copy-proposals.json`](seo-copy-proposals.json)
- Ready-to-review SQL (do **not** run without owner approval): [`docs/seo-copy-proposals.sql`](seo-copy-proposals.sql)
- Rules behind the texts: `api/_lib/meta.js` (Stage 2.2).

## Ground rules used

- Persian-first, factual only: every sentence is derived from real catalog data captured on 2027-01-01 (category name, brand name, product names currently listed under that category/brand, and the existing storefront behavior that price/availability are shown on each product page). No product performance, origin, authenticity, skin-type or ranking claims were added.
- Category `seo_title` is rendered by the server renderer as `<seo_title> | دیوم`; the proposed values intentionally omit the `| دیوم` suffix.
- Category `seo_description` is used for the visible category intro paragraph and for meta description / OG / Twitter description once the owner saves it.
- Brand copy is saved into `public.brand_storefront.description`, which the existing `storefront_brand()` public RPC already returns and the brand page/meta already render. `brand_storefront.seo_title` / `seo_description` columns exist in the schema but are **not** returned by the current public RPC; they are deliberately left unset here (changing the RPC would require a separate owner-approved DB migration).
- Empty categories (`cat-mxxuq8vr` پودر فیکس, `cat-mxqhyu8q` کانتور) stay `noindex, follow` and are excluded from the sitemap until they contain visible products. Their proposed copy only states that no products are currently displayed; it does not promise future stock.
- No schema change is proposed. Existing empty fields are simply filled when the owner approves.

## Categories

| Slug | Name | Products currently listed (basis) | Proposed `seo_title` (renders with ` \| دیوم`) | Proposed `seo_description` |
|---|---|---|---|---|
| `cat-mxxupu7e` | برنزر | پودر برنز (YSL) | برنزر و پودر برنز YSL | دسته‌بندی برنزر در فروشگاه اینترنتی دیوم؛ شامل پودر برنز YSL. قیمت و موجودی را در صفحهٔ محصول ببینید و سفارش خود را آنلاین ثبت کنید. |
| `cat-mxxuq0n1` | پنکک | پنکک (Kiko) | پنکک Kiko | دسته‌بندی پنکک در فروشگاه اینترنتی دیوم؛ شامل پنکک Kiko. قیمت و موجودی را در صفحهٔ محصول ببینید و سفارش خود را آنلاین ثبت کنید. |
| `cat-mxxuq8vr` | پودر فیکس | — (empty) | پودر فیکس | دسته‌بندی پودر فیکس در فروشگاه اینترنتی دیوم. در حال حاضر محصولی در این دسته برای نمایش ثبت نشده است. |
| `cat-mxqhxc05` | رژ لب | رژلب (Charlotte Tilbury) | رژ لب Charlotte Tilbury | دسته‌بندی رژ لب در فروشگاه اینترنتی دیوم؛ شامل رژلب Charlotte Tilbury. قیمت و موجودی را در صفحهٔ محصول ببینید و سفارش خود را آنلاین ثبت کنید. |
| `cat-mxqhy2ye` | رژگونه | رژگونه (Kiko)، رژگونه قلبی و پالت رژگونه و هایلایتر (Charlotte Tilbury) | رژگونه Kiko و Charlotte Tilbury | دسته‌بندی رژگونه در فروشگاه اینترنتی دیوم؛ شامل رژگونه Kiko، رژگونه قلبی و پالت رژگونه و هایلایتر Charlotte Tilbury. قیمت و موجودی را در صفحهٔ هر محصول ببینید. |
| `cat-mxqhyaq5` | سایه | پالت سایه (YSL) | سایه و پالت سایه YSL | دسته‌بندی سایه در فروشگاه اینترنتی دیوم؛ شامل پالت سایه YSL. قیمت و موجودی را در صفحهٔ محصول ببینید و سفارش خود را آنلاین ثبت کنید. |
| `cat-mxqhyu8q` | کانتور | — (empty) | کانتور | دسته‌بندی کانتور در فروشگاه اینترنتی دیوم. در حال حاضر محصولی در این دسته برای نمایش ثبت نشده است. |
| `cat-mxqhx4nx` | کانسیلر | کانسیلر (Charlotte Tilbury) | کانسیلر Charlotte Tilbury | دسته‌بندی کانسیلر در فروشگاه اینترنتی دیوم؛ شامل کانسیلر Charlotte Tilbury. قیمت و موجودی را در صفحهٔ محصول ببینید و سفارش خود را آنلاین ثبت کنید. |
| `cat-mxqhwv36` | کرم پودر | کوشن (Dior)، کرم پودر (Charlotte Tilbury) | کرم پودر و کوشن Dior و Charlotte Tilbury | دسته‌بندی کرم پودر در فروشگاه اینترنتی دیوم؛ شامل کوشن Dior و کرم پودر Charlotte Tilbury. قیمت و موجودی را در صفحهٔ هر محصول ببینید. |
| `cat-mxxupafy` | لیپ گلاس | لیپ گلاس (Gisou)، لیپ گلاس (Kiko) | لیپ گلاس Gisou و Kiko | دسته‌بندی لیپ گلاس در فروشگاه اینترنتی دیوم؛ شامل لیپ گلاس Gisou و Kiko. قیمت و موجودی را در صفحهٔ هر محصول ببینید. |
| `cat-mxqhwkg7` | هایلایتر | هایلایتر و هایلایتر مایع (Rare beauty)، هایلایتر چرمی (Dior)، پالت رژگونه و هایلایتر (Charlotte Tilbury) | هایلایتر Rare Beauty، Dior و Charlotte Tilbury | دسته‌بندی هایلایتر در فروشگاه اینترنتی دیوم؛ شامل هایلایتر Rare beauty، هایلایتر مایع Rare beauty، هایلایتر چرمی Dior و پالت رژگونه و هایلایتر Charlotte Tilbury. قیمت و موجودی را در صفحهٔ هر محصول ببینید. |

## Brands

| Slug | Name | Products currently listed (basis) | Proposed `brand_storefront.description` |
|---|---|---|---|
| `charlottetilbury-brand` | Charlotte Tilbury | رژلب، کرم پودر، کانسیلر، رژگونه قلبی، پالت رژگونه و هایلایتر | محصولات برند Charlotte Tilbury در فروشگاه اینترنتی دیوم؛ شامل رژلب، کرم پودر، کانسیلر، رژگونه قلبی و پالت رژگونه و هایلایتر. قیمت و موجودی هر محصول در صفحهٔ آن نمایش داده می‌شود. |
| `dior-brand` | Dior | کوشن، هایلایتر چرمی | محصولات برند Dior در فروشگاه اینترنتی دیوم؛ شامل کوشن و هایلایتر چرمی. قیمت و موجودی هر محصول در صفحهٔ آن نمایش داده می‌شود. |
| `gisou-brand` | Gisou | لیپ گلاس | محصولات برند Gisou در فروشگاه اینترنتی دیوم؛ شامل لیپ گلاس. قیمت و موجودی محصول در صفحهٔ آن نمایش داده می‌شود. |
| `kiko-brand` | Kiko | پنکک، رژگونه، لیپ گلاس | محصولات برند Kiko در فروشگاه اینترنتی دیوم؛ شامل پنکک، رژگونه و لیپ گلاس. قیمت و موجودی هر محصول در صفحهٔ آن نمایش داده می‌شود. |
| `rarebeauty-brand` | Rare beauty | هایلایتر، هایلایتر مایع | محصولات برند Rare beauty در فروشگاه اینترنتی دیوم؛ شامل هایلایتر و هایلایتر مایع. قیمت و موجودی هر محصول در صفحهٔ آن نمایش داده می‌شود. |
| `rhode-brand` | Rhode | آبرسان | محصولات برند Rhode در فروشگاه اینترنتی دیوم؛ شامل آبرسان. قیمت و موجودی محصول در صفحهٔ آن نمایش داده می‌شود. |
| `ysl-brand` | YSL | پالت سایه، پودر برنز | محصولات برند YSL در فروشگاه اینترنتی دیوم؛ شامل پالت سایه و پودر برنز. قیمت و موجودی هر محصول در صفحهٔ آن نمایش داده می‌شود. |

## Owner checklist before applying

1. Review/edit wording and approve each row in `docs/seo-copy-proposals.json`.
2. If approved, apply through the owner's normal Supabase migration/manager workflow; do not run `docs/seo-copy-proposals.sql` automatically.
3. After applying category copy, re-check `/category/:slug` raw HTML and the empty-category noindex rule (empty categories still have no products, so they stay noindex even with copy).
4. Brand `seo_title`/`seo_description` stay unused until a separately approved migration updates `storefront_brand()`; the proposed `description` copy is picked up immediately by the current storefront.
5. Data gaps still needing owner input (not fabricable): products `product-mxq9vf4v` and `product-mxq9tr9r` have no gallery `images` array entries (each still has one legacy main image); `product-mxq9tr9r` has no category assignment. It is reachable from its brand page (`/brand/rhode-brand`), home grid, search and related-products fallback.
