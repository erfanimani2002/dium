# SHOP_UI_PARITY — storefront redesign: feature & hook contract

The storefront is a classic multi-page app rendered by `site/shop/*.js`. This
redesign changes markup, CSS and **presentational** JS. Cart, wishlist, filters,
search, checkout, discount codes, receipts, order look-up, SEO helpers,
`localStorage` keys, RPC names/arguments and every money value stay exactly as
they were.

Status legend: **VERIFIED** = rendered in the CDP harness against fixtures and/or
covered by an executed suite · **WIRED** = hook/control present and unchanged but
its interaction was not exercised · **N/A** = not a storefront feature.

Evidence: `docs/screens/storefront-baseline/` (before), `docs/screens/storefront/`
(after), `tools/shop-hooks-check.mjs`, `node tools/run-tests.mjs`,
`node tools/run-sql-tests.mjs`, `deno test`, `node tools/contrast.mjs`.

## Hook contract

`node tools/shop-hooks-check.mjs` reads every `site/*.html` shell that has
`body.shop-body`, resolves the scripts each shell loads, extracts every id /
`data-*` / class hook those scripts **read**, and fails when a read hook is
neither present in a shell that loads the script nor created by shop JS. A
committed baseline (`tools/fixtures/shop-hooks.json`, 11 shells / 167 static
hooks) additionally fails if a static hook is removed from a shell.

## Features

| Feature | Owner / hook | Where after the redesign | Verified |
|---|---|---|---|
| Global search + suggestions | `#shop-search`, `#shop-suggest`, `input[name="q"]` | Glass header search field; suggestion popover restyled | VERIFIED (rendered) |
| Wishlist heart on cards | `data-wish`, `data-wish-*`, `.shop-card__wish`, `is-active`, `aria-pressed` | Glass circle over the photo, 44×44 hit area | VERIFIED (rendered) |
| Cart badge | `#shop-cart-count`, `dium-shop-cart` | Header icon badge + tab-bar count | VERIFIED (rendered) |
| Mobile drawer | `#shop-drawer`, `#shop-scrim`, `#shop-menu-btn`, `#shop-drawer-close`, `shop-drawer-open` | Glass sheet from the inline-start edge, focus trap kept | VERIFIED (rendered) |
| Mini-cart after add | `#shop-mini`, `#shop-mini-lines`, `#shop-mini-total`, `data-mini-*`, `dium:cart-added` | Glass side panel | VERIFIED (rendered) |
| Catalog filters | `#shop-filters` + `#filter-q/brand/category/sort/min/max/available/discounted/clear` | Desktop sticky sidebar / mobile glass sheet wrapping the same form | VERIFIED (rendered) |
| Search/filter/sort params | URL `q,brand,category,min,max,available,discounted,sort,page` | Unchanged (`shop-catalog.js`) | VERIFIED (suite) |
| Pagination | `#shop-pagination`, `#shop-prev`, `#shop-next`, `#shop-page-info` | Restyled prev/next + page text | VERIFIED (rendered) |
| Product gallery (image/video) | `#pdp-gallery`, `.shop-gallery__main`, `.shop-gallery__thumb`, `data-index` | Swipe gallery, dots, thumbnail rail, lightbox (presentational) | VERIFIED (rendered) |
| Variant picker | `.shop-variant`, `data-variant`, `is-active`, `is-disabled` | Swatches + chips | VERIFIED (rendered) |
| Quantity stepper | `#pdp-minus`, `#pdp-plus`, `#pdp-qty` | 44 px stepper, `aria-live` count | VERIFIED (rendered) |
| Add to cart (PDP) | `#pdp-add`, `#pdp-sticky-add`, `ShopCart.add` | Sticky glass buy bar on mobile, buy box on desktop | VERIFIED (rendered) |
| Similar products | `#pdp-similar` | Card grid | VERIFIED (rendered) |
| Details accordion | `.shop-details`, `.shop-detail` | Accordion styling | VERIFIED (rendered) |
| Share | `#pdp-share`, `ShopUI.share` | Quiet action | WIRED |
| Cart revalidation | `#cart-root`, `data-cart-*`, `#cart-summary`, `#cart-shipping`, `#cart-total`, `#cart-checkout`, `#cart-clear` | Line cards + sticky summary | VERIFIED (rendered) |
| Wishlist page | `#wishlist-root`, `data-wish-add`, `data-wish-remove` | Same grid + quick add | VERIFIED (rendered) |
| Checkout (3-step) | `#checkout-root`, `#co-*`, `stepsHtml`/`step1..3`, `dium-checkout`, `dium-checkout-idem` | Sectioned flow + progress rail | VERIFIED (rendered) |
| Discount code | `#co-discount`, `#co-discount-apply`, `storefront_check_discount` | Same field, applied/invalid states | VERIFIED (rendered) |
| Place order | `storefront_place_order` (11 args) | Unchanged | VERIFIED (suite) |
| Order look-up | `#order-root`, `#or-name`, `#or-phone`, `#or-lookup`, `storefront_order_lookup` | Calm form + result card | VERIFIED (rendered) |
| Order success | `#success-root`, `#su-phone`, `#su-verify`, `#su-copy`, `#su-receipt`, `#su-receipt-file`, `#su-submit`, `storefront_order_summary` | Status timeline (from `order_status`/`payment_status`) + receipt form | VERIFIED (rendered) |
| Receipt upload (image) | `storefront_submit_receipt`, `shop-image.js`, `storefront-receipt` function | Unchanged; preview added (presentational) | WIRED |
| Copy order code | `#su-copy` | Copy button + toast | VERIFIED (rendered) |
| SEO helpers | `ShopUI.setMeta`, `ShopUI.jsonLd` | Unchanged | VERIFIED (suite) |
| Money/totals | server values via `ShopI18n.money` | Unchanged (UI never computes money) | VERIFIED (suite) |
| `localStorage` keys | `dium-shop-cart`, `dium-shop-wishlist` | Unchanged | VERIFIED (suite) |
| RPC names/args | see `shop-data.js` | Unchanged | VERIFIED (suite) |
| Print-to-PDF invoice | manager `#print-root` / `.invoice` | **Not a storefront feature** — see note | N/A |

## Prompt ↔ code contradiction (reported, not silently resolved)

The task lists a "print-to-PDF invoice" among the storefront's frozen features.
The storefront has no print code: `grep -n "print" site/shop/*.js site/*.html
site/order/*.html` is empty; the invoice lives only in the manager
(`site/style.css` `#print-root`/`.invoice`, driven by `screens.js`). Resolution
taken: the manager print CSS is left byte-identical, and the storefront gets no
print UI. `@media print` in the new storefront CSS only hides the floating chrome
so a browser print of an order page stays clean.