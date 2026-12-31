## production origin + Instagram handle (unreleased) / 2027-01-01 — diumgirl.ir

- **Production origin**: moved canonical URLs, Open Graph/Twitter metadata, JSON-LD,
  `site/robots.txt` sitemap and documentation from `https://dium.ir` to
  `https://diumgirl.ir`. Historical entries below keep the legacy origin.
- **Instagram**: handle changed from `dium.co` to `diumgirl` in `shop-config.js`
  (profile + DM links), `site/contact.html`, `site/track.js`, `site/track.html`,
  regenerated storefront footers and the storefront trust test.
- **Supabase**: `APP_URL` (and legacy lowercase `app_url`) secret set to
  `https://diumgirl.ir`; `notify`, `test-notify` and `storefront-sitemap` redeployed.
- **Storefront fixes**: SW cache `dium-v41`; brand card `contain` logo padding restored
  to the documented 12 % (test suite now expects the current cache version).

## storefront bug-fix batch (unreleased) / 2026-12-22

Frontend-only storefront fixes (`site/shop/`, `site/shop.html`; no schema, RPC or migration changes):

- **Checkout review lines (#1)**: each line now shows thumb | brand/name/variant | unit price × qty |
  line total in a 4-column grid on desktop (mobile keeps the 2-column area grid); brand is
  rendered from the RPC payload and long names wrap without overlap from 768 to 1920.
- **Terms row + inline link (#2, #3)**: the sentence is wrapped in `.shop-terms__text`; the
  «قوانین و مقررات» link is a true inline control (inherit font/line-height, baseline, underline)
  with a 44 px `::after` hit area, while the checkbox is 24×24 in a flex row with proper
  wrapping on 360–412 px; activating the link opens the terms modal without toggling the
  checkbox and the rest of the label still toggles it.
- **Categories + brands reachability (#4)**: desktop (≥1024 px) uses a wrapping
  `repeat(auto-fill, minmax(150px, 1fr))` grid on home (max 2 rows), `/shop` and `/brands`
  instead of clipped horizontal rails; compact rails get overflow-only RTL prev/next arrows
  (disabled at ends, hidden when nothing overflows), wheel + pointer-drag scrolling, edge
  fades and focus scroll-into-view.
- **Brand cards (#5)**: `.shop-brand-card` and `.shop-brand-chip` share the product-card
  language — edge-to-edge square media stage, soft inset ground, transparent logos
  `contain` + 12 % padding, raster photos `cover`, initial-letter fallback filling the
  media area, name (and muted description on `/brands`) below in equal-height cards.
- **Mobile auto-hiding header (#6)**: below 1024 px the sticky `.shop-header` slides out
  (`translateY(-100%)` + opacity 0) on scroll down and returns on scroll up / at the top /
  while a header control, drawer, filter sheet, terms modal, quick picker, lightbox,
  mini-cart or search suggestions are open; pure `ShopHeaderScroll.step` helper, one passive
  rAF scroll listener, transform/opacity only, reduced-motion instant, desktop unchanged,
  and scroll-locked overlays keep the header pinned.
- **QA / assets**: `tools/ui-shots.mjs storefront-bugfixes` fixture preset + probes
  (`cats`/`brands`/`qa` params), before/after screenshots under
  `docs/screens/bugfixes/before|after` (390/768/1024/1280/1440), new Node suites
  `storefront-rails`, `storefront-brand-cards`, `storefront-header-autohide`; SW cache
  `dium-v38`.

## manager fixes, native storefront pickers, gallery and fast inventory (Phases 1–4, unreleased) / 2026-12-21

### Phase 1 — checkout, price-save and stock privacy

- **Terms in-label opener**: «قوانین و شرایط خرید» inside the checkout checkbox label is now a
  `<button type="button">` that opens the `/terms` modal without toggling the checkbox; accepting
  ticks it, closes the modal and returns focus. The secondary «قوانین و مقررات» button remains.
- **Inventory price edits persist** (`migrations/020_inventory_price_save.sql`): the root cause was
  a full catalog reload/repaint after each save, not digit parsing. `update_prices` now patches only
  the keys present on each item (variant explicit null clears the override; absent key leaves it),
  `Calc.pricePatch` sends only changed fields, the inventory row is patched in place, saves are
  serialized, and realtime refresh is deferred while an inventory input is focused.
- **Phantom stock is never added to real stock** in warehouse/accounting/reporting totals; the
  manager shows it separately as «پیش‌فروش: N» everywhere.
- **No stock quantities to customers** (`migrations/021_storefront_hide_stock.sql`): public RPC
  payloads expose booleans (`available`, `in_stock`), `storefront_check_backorder` returns
  `{product_id, variant_id, backorder:true}`, order summaries carry boolean `backorder`, and a new
  `max_qty_per_line` setting (default 10) rejects over-cap lines with one number-free sentence:
  «این تعداد از «نام محصول» در حال حاضر قابل سفارش نیست.» Discount reservation, order insert,
  stock/phantom movements and sidecars run in one subtransaction; race-time stock errors map to the
  same message. The pre-order notice only repeats the customer's own ordered quantity.

### Phase 2 / 2b — native variant selects and the PDP hero gallery

- Every variant picker is a native `<select>` (PDP, inline cart picker, quick-add and wishlist):
  full-width, ≥44 px, RTL, labelled «انتخاب نوع» or «انتخاب سایز» when every option name contains
  ml/oz/میلی, disabled «انتخاب کنید…» placeholder, unavailable options disabled with « — ناموجود».
  Quick-add and wishlist fetch the product and open the same accessible dialog with a native select.
- PDP gallery: mobile 4:5 hero (desktop 1:1) with `object-fit: contain` on a soft ground, eager +
  `fetchpriority="high"` first image and a preload link, one snap-scrolling thumbnail row, RTL-aware
  arrows (hidden with one image), swipe, keyboard ←/→, «۲ از ۵» counter, lightbox and variant
  `swatch_image` sync (active thumbnail scrolls into view).
- Screenshots: `docs/screens/variants/` (2 and 44 variants at 390/1280) and
  `docs/screens/gallery/` (1/3/8 images at 390/1280); refreshed cart/product shots.

### Phase 4 — fast inventory workspace

- `migrations/022_inventory_bulk.sql` (+ `_down`, mirrored in `setup.sql`):
  `adjust_stock_batch(jsonb)` applies many `in/out/adjust` changes atomically with one audit row,
  per-row movements, real-stock-only accounting and phantom isolation; `add_variants_batch(uuid,
  jsonb)` creates many variants atomically with an existing-stock guard for simple products,
  optional initial-stock movements and audit.
- Inventory screen rebuilt for speed: sticky toolbar/search/filters and column header, compact
  scannable rows, 40-row incremental rendering, token search (Persian/Arabic folding, digits, ZWNJ,
  any word order), Arrow Up/Down/Enter navigation, paste-column handling, dirty-row buffering with
  one sticky batch save bar and an unsaved guard (navigation + `beforeunload`). Saving applies stock
  through `adjust_stock_batch` and per-field price patches through chunked `update_prices`, then
  updates the model/derived labels/totals in place without a catalog reload.
- Tools: receive-goods variant matrix, bulk variant creation from pasted lines (existing-stock
  guard surfaced from the RPC), bulk price set/percent/amount with preview + exact undo, and
  stocktake reusing the same dirty model. Grouping/archived/low threshold/margins/phantom remain.
- Added `site/inventory.js` (pure helpers, also covered in `tests.html` §۱۳), a 40-product/300-variant
  fixture (one 44-variant product), 390/1280 screenshots and `tests/inventory-bulk.test.js` +
  `tests/inventory_bulk.sql`.

### Verification

- `node tools/run-tests.mjs` 240; `node tools/run-sql-tests.mjs` 33/33; `tests.html` 203 (headless
  Chrome); Deno shared tests 23; `test-brand-migration.mjs` 16 + no-op; Telegram mock 18.
- Node suites: 25 files all green (including `inventory-bulk` 54, `inventory-price-save` 26,
  `storefront-hide-stock` 233, `storefront-variant-select` 44, `storefront-gallery` 32).
- `shop-hooks-check` 402 hooks/16 shells; `contrast` 167/167; footer sync 16; function contract
  8 tables/32 columns/6 RPCs; inventory screenshots at 390/1280 with no console errors.
- SW cache `dium-v37`.

## storefront improvements Phases 1-5 (unreleased) / 2026-12-21

### Phase 1 - cart/checkout fixes (frontend only)

- **Cart variant guard + in-place picker**: a variant product added without a variant is
  flagged on `/cart` (warning pill/note, disabled plus/checkout), and its line opens an
  accessible bottom-sheet/popover picker (`role="dialog"`, focus trap, Escape/scrim close,
  focus restore) listing variants with name/price/availability; choosing one updates the
  line immediately and merges a duplicate product+variant line while respecting the stock cap.
  Checkout revalidates the same guard before payment. Files: `site/shop/shop-cart-page.js`,
  `shop-cart.js`, `shop-checkout.js`.
- **No premature shipping fee**: `/cart` and the mini-cart show goods subtotal only plus the
  hint «هزینه ارسال در مرحله بعد، بعد از انتخاب روش ارسال نمایش داده می‌شود.».
- **Checkout mobile overflow**: each review line shows one wrapping price block; checkout/cart
  layouts use `min-width: 0`, `overflow-wrap: anywhere` and flexible tracks (no page-level
  overflow hiding) so 360/390/412 px states keep `scrollWidth <= clientWidth`.
- **Terms modal**: the terms opener is an accessible dialog fed from `/terms` (single source
  of truth via `site/shop/shop-terms.js`), scrollable body, sticky footer with «قبول می‌کنم» /
  «بیخیال», Esc/backdrop/focus trap/focus restore/body scroll lock/`90dvh`.
- Tests: `tests/storefront-checkout-fixes.test.js` (107 checks); screenshots under
  `docs/screens/interactions/` and `docs/screens/e2e/`.

### Phase 2 - shipping method selection (Alopeyk pay-on-delivery / Iran Post)

- `migrations/017_shipping_method.sql` (+ `_down`, mirrored in `setup.sql`):
  `storefront_place_order` gains a 12th argument `p_shipping_method text default 'post'`;
  `alopeyk` is accepted only when `alopeyk_available(province, city)` matches Tehran province
  and a city in the `alopeyk_cities` setting (default `["تهران"]`, `[]` disables it
  everywhere; validity/dedupe in `set_setting`). `alopeyk` maps to
  `orders.shipping_method = 'courier'` with `shipping_fee = 0` (pay-on-delivery fee is not
  collected by the shop and never enters total/payout/profit); `post` adds `post_fee`.
  Helper functions are private (explicit revokes) and `storefront_settings()` exposes
  `alopeyk_cities` so the checkout degrades safely before the migration.
- **Decision**: `alopeyk_cities` is the single availability control; the earlier suggested
  `alopeyk_enabled` / `alopeyk_note` keys were not added so there is one source of truth.
- Checkout selector in step 2 (radio cards, post preselected), Tehran-only enable/disable
  with «فقط برای تهران», disabled state, payload + legacy-RPC fallback, order summary row,
  success/track method labels, and a factual Alopeyk line on `/shipping-returns` and
  `/terms`. Helpers live in `site/shop/shop-locations.js`.
- Tests: `tests/storefront_shipping.sql`, `tests/storefront-shipping.test.js` (86 checks).

### Phase 3 - phantom stock / backorder with pre-payment notice

- `migrations/018_storefront_phantom_stock.sql` (+ `_down`, mirrored in `setup.sql`):
  `products.phantom_stock` and `product_variants.phantom_stock` (`int not null default 0`,
  `check (>= 0)`), plus per-order-line `backorder_qty`. **Real stock stays the true physical
  count and never goes negative**; storefront sellable = `stock + phantom_stock`. When a
  product has variants, phantom lives on the variant (the product columns mirror active
  variant sums like stock). `available` follows the sellable total.
- `storefront_place_order` allows `qty <= stock + phantom_stock`, splits
  `real_part = min(qty, stock)` / `backorder_qty = qty - real_part`, decrements real stock
  via `apply_stock_delta(real_part)` and decrements phantom directly with a guard; row locks
  (`for update`) protect the last unit. `allow_negative_stock` remains manager-only and the
  storefront path does not use it. `manual_unavailable`/archived rules are unchanged.
- Cancellation, 30-minute expiry and manual cancel restore `real_part` to `stock` and
  `backorder_qty` to `phantom_stock` symmetrically (idempotent); admin edit/delete/restore
  also restore the old split. Discount reservations still release on cancel/expiry.
- New public RPC `storefront_check_backorder(p_items jsonb)` returns only
  `{product_id, variant_id, backorder_qty}` per affected line. Public payloads
  (`storefront_product`, search/catalog/home, cart caps) expose only the sellable total in
  `stock` and never the phantom split; low-stock labels use the sellable total.
- Manager: «موجودی کاذب (پیش‌فروش)» input on product and variant forms (plus business-rule
  help: raise stock / lower phantom manually when goods arrive), real and phantom shown
  separately on product list/detail and inventory cards, order list/detail badge «شامل کالای
  پیش‌فروش / موجود نیست در انبار» with per-line quantities, and one extra «⚠️ پیش‌فروش: …»
  line in the new-order Telegram/invoice message. `save_product`/`save_variant` take an
  optional final `p_phantom_stock` (default null preserves old callers; manager sends it
  only when the schema supports it with a graceful retry fallback).
- Storefront checkout step 2 shows a notice above the confirm button whenever any line
  exceeds real stock, listing each affected item («N عدد از «…»») with the verbatim singular
  or plural sentence; the order summary repeats it and the success/order pages repeat it
  from `storefront_order_summary` item `backorder_qty`. With Alopeyk + backorder the notice
  adds the delay sentence and the Alopeyk card stops promising same-day delivery.
- Tests: `tests/storefront_phantom_stock.sql` (matrix incl. stock 0 + phantom 5, exact stock,
  stock+1, over-limit rejection, variant level, last-unit sequential race, `allow_negative`
  non-use, manual/archived guards, cancel/expiry/admin restore, discounts, Alopeyk +
  backorder), `tests/storefront-phantom.test.js` (65 checks), plus `format.test.ts` pre-order
  invoice test. Service worker cache `dium-v30`.

### Phase 4 - home page re-layout (mobile + desktop)

- `migrations/019_storefront_home_sections.sql` (+ `_down`, mirrored in `setup.sql`):
  `storefront_home()` returns the first 16 catalog cards as `products`, up to 12
  `discounted` cards (`compare_at_price > price`) and up to 12 `newest` cards ordered by
  `created_at desc`, all in the public card shape (no private fields).
- Home sections in order: delivery strip «ارسال فوری تهران، پست دیگر شهرها», hero slider
  (unchanged), brands 2x2 mobile (up to 8 logos in one row on desktop) + «مشاهده برندها»,
  discounted horizontal scroll-snap row with partial next-card peek + desktop arrows,
  categories 2x2 mobile / one row up to 6 desktop + «مشاهده دسته‌بندی‌ها» (links to the
  existing `/shop#shop-categories` rail — no new `/categories` page), newest horizontal row
  with desktop arrows, all-products grid 2 columns mobile / 4 columns at >= 1024 px (8x2
  mobile, 4x4 desktop) + «مشاهده همه», FAQ slot (filled by Phase 5), footer. Empty sections
  hide; initial skeletons reserve card/brand/category geometry; cards keep lazy images.
  One `storefront_home()` call on first paint; pre-019 payloads fall back safely client-side.
- Tests: `tests/storefront_home.sql`, `tests/storefront-home.test.js` (45 checks), home
  screenshots at 390/768/1280 (`docs/screens/home/`). Service worker cache `dium-v31`.

### Phase 5 - FAQ + redesigned mobile footer

- **FAQ single source**: new `site/shop/shop-faq.js` builds 10 Q&As from
  `site/shop/shop-config.js` (`ShopConfig` gains `paymentHoldMinutes: 30` and
  `preorderExtraDays: 2`; shipping/return/refund days and contact values come from existing
  fields). Answers use only approved published facts: post 3-5 working days, Alopeyk Tehran
  pay-on-delivery, card-to-card + receipt, 30-minute hold/auto-cancel/rejected-receipt retry,
  free pre-ship cancel, 7-working-day withdrawal/hygiene rules, 7-day defect reporting with
  shop-paid return shipping, 3-working-day refund to the same card/account, `/track` +
  `/order` tracking, pre-order up to 2 extra working days, and config-driven contact details.
  Home renders the first 6 + «مشاهده همه سوالات»; new `site/faq.html` (`/faq`, trust-page
  shell) renders all 10 and injects `FAQPage` JSON-LD only when the answers are on-page.
  Header and drawer FAQ links now point to `/faq` across all 16 shells.
- **Footer redesign**: `shop-chrome.js` renders a mobile-first footer from `ShopConfig`:
  brand header card + delivery note, contact cards (both `tel:` phones, Instagram profile,
  address, hours with icons, Instagram DM button), two link groups as 44px rows (including
  `/faq`), centred trust row with `#enamad-slot` + optional complaint link, bottom bar and
  safe-area padding; desktop uses a 4-column grid via grid areas. All existing hooks/ids are
  preserved; `node tools/sync-shop-footer.mjs` refreshed all 16 static footers.
- `/shipping-returns` and `/terms` gained the factual Alopeyk Tehran pay-on-delivery line.
  `storefront-sitemap` source and local `serve-site.mjs` list `/faq` (repo only — not
  redeployed). Tests: `tests/storefront-faq.test.js` (80 checks), trust suite expanded to
  317 checks, contrast 167/167, hooks baseline updated to 16 shells. Service worker cache
  `dium-v32`.

### Verification for this batch

- `node tools/run-tests.mjs`: 232 checks. All `tests/*.test.js` pass (new: checkout-fixes
  107, shipping 86, phantom 65, home 45, faq 80; trust 317; drawer 97; search 98; hero 114;
  cart 42; card 53; plus the existing suites).
- `node tools/run-sql-tests.mjs`: 29/29 checks. `deno test supabase/functions/_shared/`:
  23 passed. `node tools/function-contract.mjs`: 8 tables, 32 columns, 6 RPCs, all passed.
- `node tools/sync-shop-footer.mjs --check`: 16 shells in sync. `node tools/contrast.mjs`:
  167/167. `node tools/shop-hooks-check.mjs`: 16 shells, 212 script references, 402 static
  hooks, all passed. Migration 018 up/up/down/up was also exercised on a pre-018 PGlite
  database; live DB migrations were not applied.
- **Owner steps**: apply `migrations/017_shipping_method.sql`,
  `018_storefront_phantom_stock.sql`, `019_storefront_home_sections.sql` in order (staging
  first, then production after backup; each has a `_down.sql`); no new secret is required.
  `alopeyk_cities` defaults to `["تهران"]` (set it or `[]` via SQL/`set_setting` to change;
  `post_fee` remains in Manager Settings). Set phantom stock on a test product/variant,
  place a test order to see the notice, and test a Tehran + Alopeyk order. Redeploy
  `storefront-sitemap` only when approved so `/sitemap.xml` includes `/faq`.

## storefront Phase 14 (unreleased) / 2026-12-20 - e-Namad trust & legal pages

- **Single source of truth**: new `site/shop/shop-config.js` exposes `window.ShopConfig`
  (`brand`, `businessName`, `ownerName`, `address`, `postalCode`, `postalCodeLatin`,
  `phones[]`, `days`, `hours`, `instagram*`, `shippingDays`, `returnDays: 7`,
  `refundDays: 3`, `enamadHtml: ''`, `complaintUrl: ''`). No phone/address/postal-code
  string is hard-coded in storefront scripts outside it; static HTML copies are checked
  against it.
- **Shared footer**: `site/shop/shop-chrome.js` renders the footer from `ShopConfig` on
  all 15 shells — brand + one-line description; links تماس با ما، قوانین و مقررات، حریم
  خصوصی، ارسال و بازگشت کالا، پیگیری سفارش، برندها، دسته‌ها; contact block (address, both
  `tel:` phones, days/hours, Instagram profile + DM); `<div id="enamad-slot">` that renders
  only a sanitised `<a>` wrapping one `<img>` (scripts/event handlers/non-http(s) URLs are
  dropped, other attributes ignored); «ثبت شکایت» only when `complaintUrl` is a valid
  http(s) URL. Mobile footer is stacked clear of the tab bar; desktop uses columns. Each
  shell keeps a pre-rendered static footer fallback between `<!-- shop-footer:start/end -->`
  for crawlers/no-JS, refreshed with `node tools/sync-shop-footer.mjs`.
- **New pages**: `/contact` (FACTS cards with `tel:` links + Instagram DM, seller block,
  `LocalBusiness` JSON-LD with PostalAddress/telephone/Sat–Thu 09:00–19:00/sameAs), `/terms`
  (only implemented behaviour: ordering flow, toman prices, post fee before payment,
  card-to-card payment with receipt, 30-minute hold/expiry, tracking, contact, seller block),
  `/privacy` (fields actually collected, Supabase storage + private receipt bucket, rate-limit
  hashes, localStorage/sessionStorage keys, no ad/analytics trackers, deletion via contact),
  `/shipping-returns` (post shipping 3–5 working days from payment confirmation, post fee
  shown before payment, 7-working-day withdrawal, hygiene exception, defective/wrong/damaged
  terms, return shipping payer, free pre-ship cancel, 3-working-day refund to the same
  card/account, request by phone/Instagram DM with order number). All four: `.shop-prose`
  card (68ch, line-height 1.9, anchored headings), breadcrumb, canonical `https://dium.ir/…`,
  OG tags, indexable, exactly one `<h1>`, shared header/footer. `ownerName` appears only in
  the seller block on `/contact` and `/terms`.
- **Wiring**: drawer `.shop-nav`/drawer «تماس» now links `/contact` and the drawer lists the
  three legal pages; «دربارهٔ دیوم» and «سوالات متداول» stay `data-soon`. Checkout review
  step adds `/terms` + `/shipping-returns` links next to the pay button (link only; totals
  and pay logic unchanged). `storefront-sitemap` lists the four pages; `tools/serve-site.mjs`
  local sitemap mirrors them; `robots.txt` already allows them and `sw.js` is untouched.
  `/order` gained its missing canonical link.
- **Tests/docs**: new `tests/storefront-trust.test.js` (283 checks); `tools/shop-hooks-check.mjs`
  baseline now covers 15 shells (194 script refs, 374 static hooks); `tools/contrast.mjs`
  extended with prose/contact/footer/checkout pairs (160/160); `tools/ui-shots.mjs` gains
  `storefront-trust` (four pages + footer at 390/1280); README/AGENTS document where to edit
  `ShopConfig`, paste `enamadHtml` and set `complaintUrl`.
- **Verified (executed)**: `run-tests` 232, `run-sql-tests` 26/26, `deno test _shared` 23
  passed, `function-contract` 8 tables/32 columns/6 RPCs, `contrast` 160/160, `shop-hooks-check`
  15 shells/194 refs/374 hooks, every `tests/*.test.js` (incl. trust 283, drawer 92, trust
  sync check), `test-brand-migration` 16/16, `telegram-smoke --mock` 18/18, `ui-shots
  storefront-trust` (10 screenshots, `consoleErrors: []`).

## Production custom domain (unreleased) / 2026-12-20 — dium.ir

- **New production origin**: `https://dium.ir` (Vercel Production domain; `www.dium.ir`
  308-redirects to the apex). The old `https://dium-cosmetic.vercel.app` host stays
  reachable for old Telegram links and installed copies.
- **Static metadata**: every canonical / `og:url` / `og:image` / `twitter:image` URL in
  `site/*.html` and `site/order/success.html` now uses `https://dium.ir`;
  `site/robots.txt` points its Sitemap line at `https://dium.ir/sitemap.xml`.
- **Docs**: README and AGENTS now state the production host, that `APP_URL` must be exactly
  `https://dium.ir` (origin only, no path or trailing slash), and that Supabase Auth's
  Site URL (`https://dium.ir`, Redirect URLs `https://dium.ir/**`) is set in the dashboard.
- **Edge Functions**: `APP_URL` secret set to `https://dium.ir`; `notify`, `test-notify`
  and `storefront-sitemap` redeployed so Telegram links and the sitemap use the new origin.
  `send-invoice` imports `_shared/format.ts` but never reads `APP_URL`.
- **Unchanged on purpose**: `vercel.json` rewrites, `site/manifest.json`, runtime
  `location.origin` metadata (`shop-ui.js`), and the service worker.

## storefront Phase 13 (unreleased) / 2026-12-20 — mobile cart UI fix

- **Root cause**: the header cart icon rule `.shop-cart { inline-size: 44px; block-size: 44px; }`
  was global, so it also matched the cart page wrapper `<div class="shop-cart">` inside
  `#cart-root`. The cart grid was squeezed into a 44×44 px box: the line/summary tracks
  overflowed, the product body column collapsed to `0px`, text wrapped letter by letter and
  cards/summary overlapped on every viewport (most visibly on mobile). The icon rule is now
  scoped to `.shop-actions .shop-cart`, and `#cart-root .shop-cart` explicitly sets
  `inline-size: auto; block-size: auto;`.
- **Compact line layout (≤ 1099 px)**: each `.shop-cart__line` is a two-row area grid —
  thumbnail (`72px`), name/variant/unit price/notes and an in-flow `44px` remove button on the
  top row, then a full-width control row under a hairline with the `44×44` stepper on the
  start side and the line total on the end side. `qty` and `total` are wrapped in
  `.shop-cart__foot` (`display: contents` at ≥ 1100 px so the existing 5-column desktop row
  stays unchanged; a wrapping flex row below that). Long names use `overflow-wrap: anywhere`;
  the foot wraps instead of overlapping; the sticky bottom summary/checkout stays at
  ≤ 600 px and the cart gains `160px` bottom padding so the last line can scroll above it.
  At 900–1099 px the cart keeps its two columns with the compact cards (no more squeezed
  body column at the 900 px breakpoint).
- **Preserved**: quantity +/− (stock cap, disabled plus, toast), remove, clear, price/stock
  revalidation notes, subtotal/post fee, checkout navigation, empty state, desktop layout
  (≥ 1100 px 5-column rows; ≥ 900 px two-column lines + sticky 340 px summary) and the header
  icon.
- **Tests**: new `tests/storefront-cart-layout.test.js` (42 checks: scoped icon rule, wrapper
  sizing reset, desktop/mobile CSS contracts, `.shop-cart__foot` markup, and the `/cart`
  renderer against a DOM stub — lines, Persians digits, quantity ±, max-stock, remove, clear,
  price/stock revalidation, totals, checkout). New `storefront-cart` ui-shots preset
  (320/360/390/430/600/768/900/1024/1280 + tall 390) with overlap/overflow probes and a
  3-item fixture cart. Service worker cache bumped to `dium-v27`.
- Verified (executed): `run-tests` 232, `run-sql-tests` 26/26, every `tests/*.test.js` (incl.
  the new 42-check cart suite), `deno test supabase/functions/_shared/` 23 passed,
  `test-brand-migration` 16/16, `telegram-smoke --mock` 18/18, `contrast` 149/149,
  `shop-hooks-check` (11 shells, 135 script references, 264 static hooks), `ui-shots
  storefront-cart` (10 screenshots, no overflow, no element overlaps, `consoleErrors: []`),
  regenerated cart screenshots.

## storefront Phase 12 (unreleased) / 2026-12-20 — smart search suggestions

- **Live suggestions**: typing in the header search (`#shop-search`) now opens a
  dropdown of matching products directly under the bar, debounced 200 ms, from two
  characters. Each row shows the product thumbnail (or logo placeholder), the name
  with the matched part highlighted (`<mark>`), the brand, the current price, the
  compare-at price struck through and the discount percentage; unavailable products
  carry a «ناموجود» pill and appear only when nothing in stock matches. A
  «مشاهدهٔ همهٔ نتایج» row (with the total count) goes to `/shop?q=…`; an empty state
  («نتیجه‌ای پیدا نشد») and a loading/error row cover the other outcomes.
- **Interaction**: new `site/shop/shop-search.js` (`ShopSearch.attach`, loaded on all
  11 shells before `shop.js`) implements the combobox/listbox pattern with RTL-aware
  arrow navigation, Enter to open the active row, Escape to close (again to clear),
  Tab and outside click to close, hover/active states, touch-friendly 44–56 px rows
  and a visually hidden `aria-live` status. Choosing a product writes its name into
  the input before navigating to `/product/<slug>`. Results are cached per query and
  stale responses are ignored. `site/shop/shop-catalog.js` no longer wires its own
  suggestions; `ShopDB.suggest()` calls the new RPC.
- **Backend** (`migrations/016_storefront_search_suggest.sql` + `_down.sql`, mirrored
  in `setup.sql`): `storefront_search_suggest(p_query, p_limit)` returns
  `{query, total, items}` ranked over a haystack of product name, brand, category
  names and short description. New pure helpers `search_fold` (Persian/Arabic
  folding, digits, punctuation, NFKC), `search_tokens`, `search_levenshtein` and
  `search_tokens_match` add partial matching and typo tolerance (same first letter,
  one edit; two for tokens of 6+ characters). All four helpers are revoked from
  `public/anon/authenticated/service_role`; the RPC is granted to
  `anon/authenticated/service_role`. `storefront_search` is redefined to use the
  same haystack and token matcher (brand filter via `brand_effective_slug` kept), so
  the results page agrees with the dropdown.
- **Tests**: `tests/storefront_search.sql` (folding, name/brand/category/description
  matches, partial and typo queries, hidden/unavailable rules, limits, full-search
  parity, privileges, anon call) and `tests/privileges.sql` (new RPC signature);
  `tests/storefront-search.test.js` (98 checks: shell wiring, CSS gates, SQL/setup
  parity, folding/highlight, markup/escaping, debounce, stale-response guard, cache,
  keyboard, click/hover, empty/error states). `tools/ui-shots.mjs` gained a
  `storefront-search` preset (390/1280/active/empty). Service worker cache bumped to
  `dium-v26`. Fixed a time-of-day timezone flake in `tools/test-brand-migration.mjs`
  (report range now uses the Tehran date, as `report_brands` does).
- Verified (executed): `run-tests` 232, `run-sql-tests` 26/26, every
  `tests/*.test.js` (incl. the new 98-check search suite and 114-check hero suite),
  `deno test supabase/functions/_shared/` 23 passed, `test-brand-migration` 16/16,
  `telegram-smoke --mock` 18/18, `contrast` 149/149, `shop-hooks-check`
  (11 shells, 135 script references, 264 static hooks, ALL PASSED), PGlite migration
  016 apply/re-apply/down/re-apply + function-body parity, `ui-shots
  storefront-search` (4 screenshots, `consoleErrors: []`).

## storefront Phase 11 (unreleased) / 2026-12-19 — hero slider

- **Hero slider**: the home hero (`#shop-hero`) is now a fully functional carousel.
  Each slide carries its own desktop and mobile image (a `<picture>` with a mobile
  `<source>` at ≤ 767 px), its own «شروع خرید» button label and internal/`https` link,
  and an enabled flag. `site/shop/shop-home.js` (`ShopHome.mount`) renders the slides,
  previous/next arrows, pagination dots, keyboard arrows (RTL-aware), touch swipe
  (horizontal intent only, vertical scrolling preserved), wraps around at both ends,
  and autoplays at the configured interval. Autoplay pauses on hover, keyboard focus
  inside the hero, touch, and hidden tabs, and is disabled under
  `prefers-reduced-motion`. A single slide hides arrows/dots and never autoplays;
  with no enabled slides the branded logo fallback remains. Slides use a subtle
  opacity/scale transition, and only the active slide is exposed to screen readers
  and tab order (`inert`/`aria-hidden`/`tabindex="-1"` on the rest).
- **Image loading**: the first slide is eager with `fetchpriority="high"`; later
  slides start as `data-src` / `data-srcset` and are hydrated when shown or after
  the first image finishes loading (or a 2.5 s fallback delay), so they do not
  compete with the hero LCP.
- **Manager** (تنظیمات → «اسلایدهای هیرو فروشگاه»): add, edit, delete, enable/disable
  and reorder («بالا» / «پایین») slides with desktop/mobile thumbnails, button label
  and link, plus the autoplay interval in seconds (0–60, 0 = off). Uploads reuse the
  existing `product-media` bucket and compression helper; the legacy single hero
  editors are removed from the UI.
- **Backend** (`migrations/015_storefront_hero_slides.sql` + `_down.sql`, mirrored in
  `setup.sql` section 19): new `public.storefront_hero_slides` table with RLS and
  no anon access; admin-only RPCs `admin_hero_slides()`, `save_hero_slide(...)`,
  `delete_hero_slide(uuid)`, `set_hero_slide_enabled(uuid, boolean)`,
  `reorder_hero_slides(uuid[])` granted only to `authenticated`; the
  `storefront_hero_interval` setting (validated 0–60, default 5); `storefront_home()`
  now returns `hero_slides` (enabled, ordered, non-empty) and `hero_interval`. An
  existing `storefront_hero_desktop` / `storefront_hero_mobile` pair is carried into
  a first slide when the table is empty; the legacy settings stay stored so the
  down migration restores the old hero.
- **Tests**: `tests/storefront_hero.sql` (anon refusal, defaults, validation, public
  filtering, reorder, delete, interval validation, non-member refusal) and
  `tests/privileges.sql` (five new authenticated signatures); `tests/storefront-hero-slider.test.js`
  (114 checks: markup/CSS/admin wiring, `safeHref`, normalization, escaping, interval
  clamping, arrows, dots, swipe, keyboard, pause rules, reduced motion, single-slide
  and fallback behaviour). `tools/ui-shots.mjs` home fixture serves three slides.
  Service worker cache bumped to `dium-v25`.
- Verified (executed): `run-tests` 232, `run-sql-tests` 25/25, `deno test supabase/functions/_shared/`
  23 passed, `test-brand-migration` 16/16 + fresh-schema no-op, `telegram-smoke --mock` 18/18,
  `contrast` 149/149, every `tests/*.test.js` (incl. the new 114-check hero suite),
  `shop-hooks-check` (11 shells, 124 script references, 254 static hooks, ALL PASSED),
  CDP QA of the slider at 320/360/390/430/600/768/1280 (arrows, dots, swipe, keyboard,
  autoplay, reduced motion, fallback, single slide, legacy fallback) and the manager
  slide manager at 390/1280 with no console errors or page overflow; regenerated
  `docs/screens/storefront-viewport/390-home.png` and `1280-home.png`.

## storefront phases 9–10 (unreleased) / 2026-12-19 — drawer categories + product card redesign

- **Drawer categories (Phase 9)**: all 11 storefront shells now carry a dedicated
  «دسته‌بندی‌ها» section inside the mobile hamburger drawer, between the drawer head and the
  main nav. The section head has the title and «همهٔ محصولات» → `/shop#shop-categories`; the
  rows show each active category's thumbnail (grid icon fallback), name and chevron, link to
  `/category/<slug>`, and mark the current category with `aria-current="page"`. `shop.js`
  loads the list lazily on first drawer open from `ShopDB.home()` (now memoized in
  `shop-data.js`, with cache cleared on failure) and renders loading, empty and error+retry
  states. Rows are 48 px, the drawer scrolls internally at 320 px, focus still moves to the
  close button and returns to the menu button on Escape/scrim close.
- **Product card redesign (Phase 10)**: rebuilt `ShopUI.card()` from scratch — an `<article
  class="shop-card">` with a square editorial `.shop-card__stage` (photo or logo placeholder,
  cocoa `.shop-card__discount` pill, solid 44 px `.shop-card__wish`), a compact body
  (`.shop-card__meta` brand + availability pill, two-line `<h3>` name link, `.shop-card__pricing`
  with tabular price + strikethrough compare), and a full-width 44 px `.shop-card__add` CTA
  with cart icon + label that briefly switches to a check + «اضافه شد» on add (disabled and
  `is-out` for unavailable products). Skeleton cards mirror the new structure. `/wishlist`
  now reuses the same card (`opts.wishlist`) instead of maintaining duplicate markup; the PDP
  compare price keeps the shared `.shop-price__was` style. Reduced-motion, hover, contrast,
  forced-colors and print rules were updated for the new classes.
- **Tests**: `tests/storefront-drawer-categories.test.js` (72 checks, static shells + drawer
  behaviour), `tests/storefront-product-card.test.js` (53 checks, markup, wishlist mode,
  skeleton/grid, delegated add feedback). `ui-kit.html` card examples updated. Service worker
  cache bumped to `dium-v24`.
- Verified (executed): `shop-hooks-check` (11 shells, 124 script references, 247 static hooks,
  ALL PASSED), `run-tests` 232, `run-sql-tests` 24/24, `deno test supabase/functions/_shared/`
  23 passed, every `tests/*.test.js`, contrast checks, CDP QA across 320/360/390/430/600/768
  (drawer + cards) and 1280 (cards) with no console errors or horizontal overflow (drawer
  categories links/thumbnails/active/error/retry/empty/Escape/scrim; card add/wishlist/remove/
  disabled/price-compare/PDP), regenerated storefront screenshots.

## storefront redesign (unreleased) / 2026-12-19 — hero, rails, quick add, header, cosmetics copy

- **Hero**: removed all hero headings/copy; the banner is a single CTA «شروع خرید» over
  an admin-managed image. `storefront_hero_desktop` / `storefront_hero_mobile` settings
  (product-media paths) drive a `<picture>` with a mobile source; when unset the branded
  Dium paper fallback with the logo is shown. Manager → تنظیمات → «تصویر هیرو فروشگاه»
  uploads/clears each image.
- **Quick navigation**: the three service tiles are now direct links — برندها → `/brands`,
  دسته‌بندی‌ها → `/shop#shop-categories`, پیگیری سفارش → `/track`.
- **Categories & brands**: compact product-style cards in one horizontal snap rail
  (`touch-action: pan-x pan-y`, no page overflow); category cards fall back to the first
  visible product photo when the category has no uploaded image. Manager → تنظیمات →
  «دسته‌بندی‌های فروشگاه» uploads/clears a category image; editing a category keeps it.
- **Product cards**: a compact add-to-cart button styled like the wishlist button adds the
  line, shows a check state + toast, updates the cart badge and opens the mini-cart;
  disabled for unavailable products. Wishlist behavior is unchanged.
- **Headers**: desktop (≥ 900 px) puts the logo on the right, a full-width search between
  logo and the left wishlist/cart actions, all vertically centred; mobile gets a compact
  two-row header (48 px menu, centred logo, actions, full-width search) on all 11 shells.
- **Cosmetics-only copy**: meta titles/descriptions, hero/slogans, footer, brand and
  category pages, shop strings and manager invoice copy describe Dium as an online
  cosmetics/makeup retailer («لوازم آرایشی · COSMETICS»); no skincare/personal-care
  language remains in shipped storefront text.
- **Backend**: `migrations/014_storefront_hero_category_media.sql` (+ `_down.sql`,
  mirrored into `setup.sql`) validates the hero settings, exposes `hero_desktop` /
  `hero_mobile` from `storefront_settings()`, and adds the product-photo fallback plus
  `image_kind` (`media` / `product`) to `storefront_home()` / `storefront_category()`.
- `tests/storefront.sql` / `tests/storefront_admin.sql` cover the hero settings, fallback
  and category-image preservation. Service worker cache bumped to `dium-v23`.
- Tests (all executed): `run-tests` 232, SQL 24/24, `deno test supabase/functions/_shared/`
  23 passed, every `tests/*.test.js`, hooks OK (11 shells, 236 static hooks), CDP QA across
  390/1280 viewports (hero fallback + configured desktop/mobile images, rails scroll, no
  horizontal page overflow, card add-to-cart/mini-cart/toast, wishlist, disabled add,
  category/brand/track pages, manager hero/category editors), regenerated storefront
  screenshots.

## storefront checkout stacking fix (unreleased) / 2026-12-17 — bottom bars painted under the footer

- Fixed a stacking-context bug on the storefront: `.shop-main` and `.shop-footer`
  both used `--z-content` (1), so the later footer painted over the whole `main`
  subtree — including its `position: fixed` UI (the phone checkout «مرحله بعد» bar,
  the PDP buy bar, the cart summary). The footer now stacks at `0` (below `main`,
  above the ambient layer by DOM order).
- Removed the `transform` from the `shop-fade` keyframe so `.shop-main` is never a
  containing block for `position: fixed` descendants (iOS/Safari would otherwise
  scroll the fixed bar with the page).
- The checkout form's bottom clearance now includes `env(safe-area-inset-bottom)`,
  matching the fixed action bar's safe-area offset on notched iPhones.
- Added `tests/storefront-stacking.test.js` (static guard for the stacking contract,
  the transform-free fade, the fixed safe-area checkout bar and the hidden tab bar on
  `/checkout`) and bumped the SW cache to `dium-v18`.

## storefront category fix (unreleased) / 2026-12-17 — saving a product with no primary category

- Fixed `public.set_product_categories`: the insert built `is_primary` with
  `(x = p_primary)`, which is `NULL` when no «دسته اصلی» is chosen, so every save of
  a product that had categories but no primary failed with
  `null value in column "is_primary" ... violates not-null constraint`. The comparison
  is now null-safe (`coalesce(x = p_primary, false)`).
- `migrations/011_fix_set_product_categories_primary.sql` (+ `_down`) ships the fix for
  live databases; `setup.sql` (section 13) carries the corrected body for fresh installs,
  and `tests/storefront_admin.sql` now asserts a null-primary save succeeds.

## storefront UI redesign (unreleased) / 2026-12-16 — Liquid Glass storefront

- The public storefront (all 11 shells: `/`, `/shop`, `/product/:slug`, `/brand/:slug`,
  `/category/:slug`, `/brands`, `/cart`, `/wishlist`, `/checkout`, `/order`,
  `/order/success`) now shares the manager's Liquid Glass language: cream/blush ground
  with ambient blobs, a glass header, a mobile glass tab bar with a sliding lens, a glass
  drawer, glass sheets/popovers/toasts, and solid cards/forms. Content stays on solid
  surfaces; glass is reserved for the navigation/control layer.
- `site/shop/shop.css` starts with `--shop-*` aliases built from the existing tokens and
  keeps every rule in `@layer screens`; no shared token or colour changed. New storefront
  components: price block, status pills, chips, stepper, fields, sheets, tab bar, drawer,
  skeletons, branded empty/error states, timeline, copy rows, breadcrumb, lightbox.
- `site/shop/shop-icons.js` is the storefront icon family (manager stroke geometry plus
  menu/heart/home/store/receipt/share); `site/shop/shop-chrome.js` owns the presentational
  shell (icon hydration, tab bar + active lens, cart badges, filter sheet, offline banner,
  current-page nav, ambient pause). Inline one-off SVGs are replaced by icon slots.
- Screens: home hero sheet + service strip + category rail + brand logo cards; catalog
  page-title block with a desktop sticky filter sidebar and a mobile «فیلتر/مرتب‌سازی»
  sheet wrapping the existing `#shop-filters`; product gallery (dots, swipe, lightbox),
  variants, stepper, sticky glass buy bar, accordions; cart with line cards and a mobile
  bottom summary bar; wishlist quick add; checkout with a progress rail, desktop order
  summary beside the form and a fixed mobile CTA; order success with a status timeline,
  countdown, card copy buttons and receipt preview.
- No behavioural change: `shop-data.js`, the RPC names/arguments, money maths, filters,
  search, checkout, discount codes, receipt upload, order look-up, SEO helpers, the
  `dium-shop-cart`/`dium-shop-wishlist` keys and every hook stay as they were. The only JS
  edits are presentational (markup/classes, package DOM, focus traps, copy/preview,
  countdown, tab bar/sheet state) and are listed in `SHOP_UI_PARITY.md`.
- Added `tools/shop-hooks-check.mjs` (+ `tools/fixtures/shop-hooks.json`): it fails if a
  script reads an id/`data-*`/class that is neither in a shell nor created by shop JS, and
  if a baseline static hook disappears. `tools/ui-shots.mjs` gained harness-only Supabase
  fixtures (`storefront-*` presets) and captures 390×844 / 1280×800 baselines.
- Tests (all executed): `run-tests` 232, SQL 24/24, `deno` 23 passed, function-contract
  OK, contrast 149/149 (storefront pairs added), hooks OK (11 shells, 232 static hooks),
  brand migration 16/16, Telegram mock 18/18, upgrade 4/4. Manager screenshots are
  unchanged except the already-nondeterministic settings shot (verified run-to-run).
- Note: the prompt lists a storefront print-to-PDF invoice; the storefront has no print
  code (the invoice lives only in the manager). The manager print CSS is untouched and the
  storefront `@media print` only hides its floating chrome.

## storefront phase 7 / 2026-12-16 — launch + SEO

- `/` is now the real storefront home (`site/index.html`): the brand hero, categories, brands and
  the newest products (a new `shop/shop-home.js` reading `storefront_home` + `storefront_search`).
  The legacy bridges (`/?view=…` → `/manager`, an installed PWA → `/manager`) are kept in the
  head. The «به‌زودی» card is gone.
- The storefront's public pages are **indexable**: the launch `noindex` is removed from `/`,
  `/shop`, `/product`, `/brand`, `/category`, `/brands`; the transactional pages (`/cart`,
  `/wishlist`, `/checkout`, `/order`, `/order/success`) keep `noindex`.
- `site/robots.txt` allows the shop and blocks `/manager`, `/track`, `/cart`, `/wishlist`,
  `/checkout`, `/order`, and points at the sitemap.
- `sitemap.xml` is a new Edge Function `storefront-sitemap` (anonymous) behind a Vercel rewrite;
  it reads only the public storefront RPCs and lists `/`, `/shop`, `/brands` plus every visible
  product/brand/category. Verified live (real category + product URLs).
- `shop-ui.js` gains `setMeta` / `jsonLd`; product pages set title/description/canonical/OG and a
  `Product` JSON‑LD (name, brand, image, price, availability), brand/category pages set
  title/description/canonical, and the home sets a `WebSite` search JSON‑LD. `serve-site.mjs`
  emulates the `/sitemap.xml` rewrite locally.
- Tests: shipped-asset check (all references resolve, including the new `/`), `run-tests` 232,
  every `tests/*.test.js`, `deno` 23, SQL 24/24, contrast 96/96 unchanged.

## storefront phase 6 / 2026-12-16 — print-to-PDF invoice

- The orders screen gains **«چاپ / PDF»** (order card «گزینه‌ها» menu and the order sheet). It
  builds a clean, light, RTL invoice into a hidden `#print-root` and opens the browser print
  dialog via the new `@media print` stylesheet (`site/style.css`), so «Save as PDF» produces a
  PDF on every platform. The invoice shows the logo, order number/date/status, customer and
  address, the item table (qty · unit · line total) and the totals (goods, discount, shipping,
  grand total) plus payment method and the post tracking code. No new dependencies; the
  Telegram invoice (`send-invoice`) is unchanged.
- Added a `printer` icon to `site/icons.js`. SW cache `dium-v17`.
- Tests: `ui-exports` (69 members), `responsive-layout`, `contrast` 96/96 and the shipped-asset
  check all pass; the print dialog itself is a manual step (see README item 26).

## storefront phase 5.1 / 2026-12-16 — track by name + phone

- `/order` now asks for the **name and phone** used at checkout instead of the order code.
  `migrations/010_storefront_order_lookup.sql` (+ `_down`) adds
  `storefront_order_lookup(p_name, p_phone)`: it normalizes the name with
  `normalize_person_name`, applies the same name match and the same `track_attempts`
  rate limit as the public `track_orders`, resolves the newest matching storefront order and
  returns the storefront summary — the public_code is used internally to submit a receipt.
- `shop/shop-order.js` is mode-aware: `/order` (name + phone) and `/order/success` (the code
  from the checkout link + the phone from `sessionStorage`). `ShopDB.orderLookup` added.
- Applied to staging (checkout test PASS, `_down` exercised) and production after a verified
  backup; verified from the anon key (`not_found` / `invalid`).
- Tests: SQL **24/24** (`tests/storefront_checkout.sql` now exercises the look-up: partial and
  full name match, wrong name/phone → `not_found`, one-letter name → `invalid`); the privileges
  allowlist gained the new RPC; `run-tests` 232 and every `tests/*.test.js` unchanged.

## storefront phase 5 / 2026-12-16 — public order look-up

- `/order` (`site/order.html`) — the public storefront tracker (changed to name + phone in 5.1):
  enter the 12-char order code
  **and** the phone used to place the order and see the status, totals, card-to-card details
  and, while unpaid/rejected, the text/image receipt form. Backed by the existing
  `storefront_order_summary` RPC (no new SQL), so the phone is still required — a code alone is
  never enough to read an order.
- `site/shop/shop-order.js` is the shared view for `/order` and `/order/success`
  (replacing `shop-success.js`); it auto-boots on whichever root the page has, keeps the
  existing `su-*` element ids, and prefills the phone from `sessionStorage` after checkout.
- The storefront's «پیگیری سفارش» links (nav, drawer, footer across the shells, and the `/`
  button) now point at `/order`; `/track` remains the manager's name + phone tracker.
- Tests: the shipped-asset check now covers `/order` (all references resolve); `run-tests` 232
  and every `tests/*.test.js` unchanged.

## storefront phase 4b.3 / 2026-12-16 — receipt review from the bot, live manager, no DM spam

- **Bug — orders didn't update after approving a receipt:** the `supabase_realtime`
  publication had no tables, so nothing arrived live, and the review didn't reload the orders.
  `migrations/009_storefront_receipt_bot.sql` adds the manager tables (incl. `order_payments` /
  `order_receipts`) to the publication; the Settings review handlers also `reloadOrders()`
  immediately, so سفارشها shows «پرداخت‌شده» without a manual refresh.
- **Bug — Telegram spam:** `push.ts` sent `TTL` both as an option and in `headers`
  («Duplicated headers defined [TTL]»), which failed the outbox group and **re-sent the DM up
  to 5×** (the production outbox had rows with `attempts:5`). The duplicate header is gone and
  a push failure is now best-effort (logged, never fails the group).
- **Receipt in the bot + approve/reject buttons:** the owner's receipt DM now carries the photo
  (a signed URL rendered with `sendPhoto`) or the receipt text, plus «✅ تأیید پرداخت» /
  «❌ رد رسید». `telegram-webhook` handles `callback_query` → `review_receipt_internal`
  (service-role, records the actor in `reviewed_by` and `audit_log`), then clears the buttons;
  an unlinked chat is refused.
- `format.ts` gains `buildReceiptText` / `receiptKeyboard` / `parseReceiptCallback`;
  `telegram.ts` gains `sendPhoto` / `answerCallbackQuery` / `clearInlineKeyboard` and
  callback-data buttons; `webhook.ts` handles callbacks. `notify` sends the receipt message and
  treats pushes as best-effort.
- Applied: migration 009 on staging (checkout test PASS, `_down` exercised) and production
  (verified backup; 9 realtime tables; `review_receipt_internal` service-role only).
  Redeployed `notify`, `telegram-webhook`, `send-invoice`, `test-notify`. SW cache `dium-v16`.
- Tests: SQL **24/24** (adds a bot-path review assertion), Deno **23**, `telegram-smoke --mock`
  **18** (adds the callback approve/deny cases), `run-tests` 232, every `tests/*.test.js`.

## storefront phase 4b.2 / 2026-12-16 — image receipts

- New Edge Function `storefront-receipt` (`--no-verify-jwt`, CORS answered in-function):
  the page compresses the photo (`site/shop/shop-image.js`), posts base64, and the function
  validates the order through `storefront_order_summary`, type-checks the bytes by magic
  number and the 3 MB cap (`supabase/functions/_shared/receipt-image.ts`), uploads to the
  private `order-receipts` bucket with the service role and records it via
  `storefront_submit_receipt`; a failed submit removes the orphan object.
- `/order/success`: the receipt form now accepts either text **or** an image (JPG/PNG/WEBP).
- Manager → تنظیمات → «پرداخت فروشگاه»: an image receipt shows a thumbnail (a 1‑hour signed
  URL through the new `DB.receiptUrl`; the bucket stays private).
- No SQL change: `storefront_submit_receipt` already supported `kind='image'` and the bucket
  was created by migration 007.
- Tests: Deno **20** (new `receipt-image.test.ts`); the full upload was exercised end to end
  against **staging** (real order → upload → `awaiting_review`, the object present and a
  signed read), then the staging rows/object were removed. Production `storefront-receipt` is
  deployed and answers the CORS preflight, `not_found` and bad-image cases.

## storefront phase 4b.1 / 2026-12-16 — discount codes

- `migrations/008_storefront_discounts.sql` (+ `_down`): `discount_codes` (code, kind
  percent/amount, value, min subtotal, total/per‑customer caps, window, active/archived) and
  `order_discounts` (the per‑order reservation), `storefront_norm_code` /
  `storefront_resolve_discount`, the public `storefront_check_discount` preview, the owner's
  `admin_discount_codes` / `save_discount_code` / `archive_discount_code`, RLS and grants.
  Mirrored in `setup.sql` (section 16). Applied to staging (checkout test PASS, `_down`
  exercised) and production after a verified backup.
- `storefront_place_order` gains `p_discount_code text default ''`; it re-resolves the code in
  the same transaction (a bad code returns its reason and writes nothing), reserves one use
  atomically before the order row, records it in `order_discounts` and stores `orders.discount`.
  `cancel_order_internal` releases the reservation (cancel **and** expiry), exactly once.
- `storefront_order_summary` now returns `discount` + `discount_code`.
- `/checkout` (step 3) has an optional code field with a server-validated «اعمال», shows the
  discount row and the reduced total, and re-applies a changed code before placing. The
  `/order/success` breakdown shows the discount too.
- Manager → تنظیمات → «کدهای تخفیف»: list (kind/uses/status), create/edit and archive/restore.
- Tests: SQL **24/24** (the checkout suite now covers percent/amount/cap, per‑customer,
  max‑uses, min‑subtotal, release on cancel/expiry and save/archive validation), the
  privileges allowlist updated for the 11‑arg `storefront_place_order` and the new RPCs,
  `run-tests` 232, every `tests/*.test.js`.

## storefront phase 4a.1 / 2026-12-16 — fix checkout phone validation

- Fixed a bug that rejected every valid mobile: the checkout required exactly **10**
  digits, but an Iranian mobile is **11** (`09xxxxxxxxx`), so «شماره موبایل معتبر نیست»
  always fired and the step‑1 form re‑rendered empty.
- `shop-i18n.js` gains `phoneDigits()` (accepts `09…`, `9…`, `+98…`, `0098…`, Persian/Arabic
  digits, spaces/dashes; returns the server's canonical 10‑digit national form) and
  `isValidMobile()`. `shop-checkout.js` and `shop-success.js` use them.
- The checkout and the success lookup now keep exactly what was typed across a validation
  error instead of wiping the form.
- Tests: new `node tests/shop-phone.test.js` **22**; every `tests/*.test.js` still passes.

## storefront phase 4a / 2026-12-16 — guest checkout, card-to-card, receipt review

- `/checkout` (`site/checkout.html` + `shop/shop-checkout.js`, `shop/shop-locations.js`):
  a 3-step guest checkout (delivery → payment → confirm) that revalidates every line via
  `storefront_product`, reads the post fee from `storefront_settings`, and posts to the new
  `storefront_place_order` RPC. The server is authoritative: it resolves sale prices, holds
  stock, applies the post fee and computes the `total`; the client only collects inputs and
  renders errors. A per-session idempotency key makes a double submit return the same order.
- `/order/success?code=…` (`site/order/success.html` + `shop/shop-success.js`): shows the
  12-char public code, the item list, the totals, the card-to-card details and the payment
  status; the buyer submits a **text** receipt (tracking number / last 4 digits) which the
  owner reviews. While a receipt is «در انتظار بررسی» the page polls the summary.
- Payment is **card-to-card**; the owner sets the bank/card/holder in Manager → تنظیمات →
  «پرداخت فروشگاه», sees the pending receipts there and approves or rejects each one.
  Approval marks the order «پرداخت‌شده»; rejection lets the buyer submit a new receipt.
- A placed order gets a **30-minute hold**; `expire_storefront_orders` +
  the `dium-storefront-expiry` cron cancel an unpaid order and restore its stock exactly once.
- `migrations/007_storefront_checkout.sql` (+ `_down`): `order_storefront`, `order_payments`,
  `order_receipts`, `storefront_attempts`, the `set_setting`/`storefront_settings` overrides,
  `cancel_order_internal` + `cancel_order`, `storefront_place_order`, `storefront_order_summary`,
  `storefront_submit_receipt`, `admin_pending_payments`, `admin_review_receipt` and the private
  `order-receipts` bucket. Additive only (nothing historical is recalculated) and mirrored in
  `setup.sql`. Applied to staging (checkout test PASS) and production after a verified backup;
  production verified: 7 RPCs, the cron, the private bucket, 0 anon grants on the new tables.
- `format.ts`/`format.test.ts`: the new `receipt_submitted` owner DM + push.
- The cart's «ادامه به پرداخت» now hands off to `/checkout`.
- Tests: SQL **24/24** (new `tests/storefront_checkout.sql`: place order, idempotency,
  hold/expiry, receipt submit + review + resubmit, card settings, the anon surface), Deno
  **14**, `run-tests` 232, every `tests/*.test.js`, contrast 96/96, function-contract,
  brand-migration 16/16, upgrade-test 4/4, `telegram-smoke --mock` 15/15, and the shipped-asset
  check (all `/checkout` and `/order/success` references resolve).

## storefront phase 3 / 2026-12-16 — guest cart, mini-cart and wishlist

- `/cart`: reads the guest cart, revalidates every line against `storefront_product`
  (removed/unpublished product, removed variant, price change, availability), lets the
  user change quantity/remove/clear, and shows the subtotal + post estimate from the new
  `storefront_settings()` RPC. «ادامه به پرداخت» is a notice until Phase 4.
- Mini-cart drawer opens after any add-to-cart (`dium:cart-added`), with quantity/remove
  controls, total and a link to `/cart`.
- `/wishlist`: localStorage wishlist, wishlist buttons on cards and the PDP, remove/move
  to cart (variant products route to the PDP).
- Header cart/wishlist links now point at `/cart` and `/wishlist`.
- `migrations/006_storefront_settings.sql` (+ `_down`) exposes only `post_fee`; applied to
  staging and production after a backup.
- Tests: SQL **23/23**, `tests/shop-cart.test.js` **18**, all other suites unchanged.

## storefront phase 2 / 2026-12-16 — catalog UI, search, PDP, Manager publish fields

- Public storefront: `/shop` catalog (facets, header suggestions, brand/category/price/
  availability/discount filters, newest/price/best-selling sort, pagination),
  `/product/:slug` (gallery, variants, quantity, add-to-cart, share, details, similar),
  `/brands`, `/brand/:slug`, `/category/:slug`. Light-only, shared tokens, no supabase-js.
- `site/config.js` shares the public Supabase URL/anon key between the manager and the
  storefront; `app.js` reads `window.DIUM_CONFIG`; `sw.js` caches `config.js` and the cache
  is bumped to `dium-v12`.
- Manager: product form «فروشگاه» fields, gallery upload to the new public `product-media`
  bucket (client-compressed), category assignment + primary, Settings category manager,
  brand storefront slug/description.
- Migrations: `004_storefront_admin.sql` (admin RPCs, `storefront_search`, media bucket) and
  `005_storefront_product_image.sql` (PDP primary image fix), both with `_down` scripts and
  mirrored in `setup.sql`. Applied to staging and production after a verified backup.
- Tests: SQL **23/23** (new `tests/storefront_admin.sql`), 232 JS checks, Deno 13; the
  storefront was exercised in a real browser against live data (catalog, PDP, brand,
  category, add-to-cart; no console errors). `tests/storefront.sql` now asserts the
  primary image.

## storefront phase 1 / 2026-12-16 — foundation: storefront sidecars, anon read RPCs, `/shop` scaffold

- Added `migrations/002_storefront_foundation.sql` (+ `_down`): sidecar tables for
  categories, product ↔ category, product storefront identity/SEO/details, ordered media,
  brand storefront presentation and variant swatch columns; a non-granted
  `storefront_visible_products` view; and six `SECURITY DEFINER` read RPCs
  (`storefront_catalog/product/brands/brand/category/home`). Publication defaults to
  **false**; archived/unpublished products and archived brands never leak; the projection
  excludes cost, profit, exact stock and customer data.
- Added `migrations/003_harden_public_table_grants.sql` (+ `_down`): the live project had
  Supabase's default ALL grants on public tables for `anon`/`authenticated`. This revokes
  `anon` entirely and keeps only SELECT for `authenticated` (all writes stay in
  security-definer RPCs). The PGlite bootstrap now mirrors Supabase's default table ACL so
  `tests/rls.sql` actually exercises it. `tests/storefront.sql` covers visibility, the safe
  projection, archived/hidden products and the anon surface.
- Added the Phase 1 storefront scaffold at `/shop`: `site/shop.html` + `site/shop/shop.css`,
  `shop.js`, `shop-i18n.js` (light-only, shared tokens, sticky header, mobile drawer, footer,
  i18n/formatters, no-JS fallback, `prefers-reduced-motion`).
- `soft-reset.sql`/`reset.sql` now drop the new storefront tables.
- Tests: SQL suite **22/22**; `run-tests` 232; Deno 13; all `tests/*.test.js` pass.
- Applied 2026-12-16: `dium-staging` (`nsygoapifyliagfzklir`) got the pre-storefront
  schema + 002 + 003; both `_down` rollbacks and `tests/storefront.sql` passed there.
  Production (`vrcgudrfndkikcczuwec`) then got 002 + 003 after a verified logical backup
  (`dium-prod-backup-*.json`, 15 tables); the anon `storefront_catalog` RPC returns 200
  `[]` and an anon table read returns 401. `authenticated` keeps SELECT only; anon has
  zero table grants.

## metadata / 2026-12-15 — Open Graph + Twitter cards for `/` and `/track`

The storefront and the public tracker had only a `<title>`/`<meta name="description">`,
and the tracker had no share metadata at all. Both pages now carry a canonical URL, the
full Open Graph + Twitter card set and the 1080×1080 brand image
(`site/assets/logos/dium-tache-avatar.png`), with brand-accurate titles/descriptions.
`noindex, nofollow` is kept on both (`/` has the launch TODO) and `/manager` is unchanged.

## url-structure / 2026-12-15 — three public routes; every admin URL moved

The single-page deployment is split into a storefront, the manager and the public
tracker, and only `site/` is published.

- URLs: `/` = storefront (a temporary branded «coming soon» page), `/manager` = the admin
  app (was `/`), `/track` = the public tracker (was `/track.html`). `vercel.json` adds
  `outputDirectory: "site"`, `cleanUrls: true` and `trailingSlash: false`, so `.html`
  URLs and `/manager/` 308-redirect. No `.html` is visible to a user.
- Layout: every shipped file moved into `site/` (`index.html` renamed `manager.html`,
  relative layout kept); `tests.html`, `ui-kit.html`, `_preview.html`, SQL, tools and docs
  stay outside `site/` and point at `site/…`. New `tools/serve-site.mjs` previews the
  production routing locally.
- `sw.js`: cache bumped to `dium-v11`; `SHELL` and the navigation fallback use `/manager`;
  the tracker is out of `SHELL`; activate deletes old `dium-*` caches and a legacy root
  registration unregisters itself; fetch ignores navigations outside `/manager`;
  `notificationclick` reuses only a `/manager` window and never posts into a storefront or
  tracker tab.
- `app.js`: registers `/sw.js` with `scope: '/manager'`; on start, when permission is
  already granted and the new registration has no subscription, it subscribes again and
  saves it (`db.js` accepts the explicit registration). `manifest.json`:
  `id`/`start_url`/`scope` = `/manager`, shortcuts moved.
- `screens.js`: the tracking link is `location.origin + '/track'`.
- Edge Functions: `format.ts:appUrl()` builds `${origin}/manager?view=…`, strips trailing
  slashes and an accidental `/manager` (idempotent, never `/manager/manager`); `notify`
  already used the helper and `test-notify` now uses the same one. `format.test.ts` covers
  the new cases without changing the test count.
- Docs: README URL map / local serving / `APP_URL` = origin only / migration notes;
  AGENTS.md §5.1 deployed-layout conventions; `file://` is no longer supported for the
  manager (the SW and clean URLs assume http(s)).
- Migration: old `?view=…` links are bridged by the storefront to `/manager`; old
  `/track.html` links 308; the manifest identity changed, so remove and re-add the
  home-screen icon; re-enable notifications once.

## fix / 2026-12-15 — product form lost the brand on save

Editing (or creating) a product and picking a brand — including the «افزودن برند جدید»
button — saved the product without its brand. The save handler in `screens.js` built the
payload with the RPC's names (`p_brand_id`, `p_clear_brand`) while `DB.saveProduct()` reads
`brand_id` / `clear_brand`, so the brand was always sent as `null` with `clear = false` and
`save_product` kept the old (empty) brand.

- `brands.js` — new pure helper `Brands.brandPlan({ isNew, typed, brand_id, brand_name })`
  that returns the `DB.saveProduct()` payload (`brand_id` / `clear_brand`) or
  `{ resolve: name }` when the typed name must be looked up/created.
- `screens.js` — `openProduct()` now builds the payload through `Brands.brandPlan`; the
  RPC `p_*` names live only inside `db.js`. New, kept, changed and cleared brands all work.
- Tests — `tests/product-brand.test.js` (20 checks: `DB.saveProduct` key mapping, the
  register-then-save flow, the whole form matrix, and a source guard that `screens.js`
  never passes the RPC `p_*` names); `Brands.brandPlan` cases added to
  `tests/brands.test.js` (51), `tools/run-tests.mjs` section 12 and `tests.html` section 12.
- `sw.js` — cache bumped to `dium-v10` so installed PWAs pick up the fixed JS.

## brands / 2026-12 — brand as a first-class entity (برند)

Products used to carry the brand inside their name («کانسیلر شارلوت»), which made
grouping, filtering, searching and reporting by brand impossible. The brand is now its
own record; the product name is the name without it.

1. Schema — `public.brands` (name + `name_key`, unique, archive flag, RLS read-only for
   members, every write through a security-definer RPC) and `products.brand_id`
   (nullable, `on delete restrict`). One normalizer, `public.brand_name_key`, mirrored in
   `brands.js` and compared by a parity test on 22 tricky inputs.
2. RPCs — `save_brand`, `archive_brand`, `merge_brands` (moves products, archives the
   source, never touches order history), `delete_brand` (guarded while a product uses it),
   `set_products_brand` (bulk assign with an optional strip, one audit row) and
   `undo_brand_batch` (one undo read from the audit log). `save_product` gained
   `p_brand_id` (null = keep, so partial updates never wipe a brand) and `p_clear_brand`.
3. Snapshots — `create_order` / `admin_update_order` store `brand_id` + `brand` (text) on
   every line; `report_brands` and the invoice read the snapshot, so renaming or archiving
   a brand never rewrites history. Lines created before this feature get
   `legacy_name = true` and keep exactly the text they had.
4. Migration — `migrations/001_brands.sql`: idempotent, one transaction, no name
   splitting, backfills only the metadata. `tools/test-brand-migration.mjs` proves on
   PGlite that every order total, the stock, the stock movements and the visible line text
   are byte-identical before and after, and that a second run is a no-op.
5. UI — brand captions and a chip rail on محصولات (with a brand sort and a search that
   covers the brand), brand groups with subtotals in انبار, a stocktake brand filter, brand
   chips in the سفارش جدید picker, the combined text in every order/return/invoice/tracking
   line, «گزارش برند» in حسابداری (with chart and CSV) and برند columns in every product
   CSV. New «مدیریت برندها» screen with the guided cleanup and a one-click undo. The
   command palette finds pages, brands and products (by brand too).
6. Tests — `tests/brands.sql` (normalization, CRUD, merge/archive/delete guards, partial
   vs explicit brand clearing, strip start/end/never-empty, order snapshots, hand-calculated
   `report_brands` numbers with a return and the brandless group, rename history, RLS),
   `tests/brands.test.js`, `tests/brand-sql-parity.test.js`, a brands section in
   `tests.html` and `tools/run-tests.mjs`, and the brand invoice case in
   `format.test.ts`.

Owner steps are in README section 8.2 / 12: export a CSV backup, run
`migrations/001_brands.sql`, deploy the frontend, redeploy the functions, then open
«مدیریت برندها» and confirm the suggested brands.

---

## UI redesign / 2026-12 — Liquid Glass front-end (dium manager)

The entire front-end was rebuilt from scratch on a new design system while every product,
data and money contract stayed frozen (`setup.sql`, `soft-reset.sql`, `supabase/functions/**`,
`tests/*.sql`, `db.js`, `calc.js`, `parse-customer.js`, `postimport.js` untouched; the logic
suite stays at 211 checks and the SQL suite at 19/19).

- `style.css` — layered design system (`@layer tokens, base, ambient, glass, components,
  screens, utilities`): light/dark tokens, status fills vs text, concentric radii, spacing
  scale, type scale, motion, z-index, and the glass materials (thin / regular / thick /
  tint) with edge light, sheen, noise and an optional Chromium refraction filter.
- `index.html` / `app.js` / `ui.js` / `screens.js` — new shell (boot, sign-in, glass top bar,
  phone floating tab bar, desktop sidebar, command palette, shortcuts) and all six screens
  rebuilt: products, inventory, new order, orders (customers, returns, post-PDF import,
  edit/delete/restore), accounting, settings.
- `track.html` / `track.css` — the public tracking page rebuilt in the same language; the
  logic (`track.js`) is unchanged.
- Fonts — self-hosted **Vazirmatn** variable (300–800); the brand-kit display faces were
  removed from the app. `assets/fonts/Vazirmatn[wght].woff2` is the single UI font.
- `icons.js` — one inline stroke icon family with RTL mirroring.
- `ui-kit.html` — a living style guide (both themes, reduced transparency, high contrast).
- `manifest.json` / `sw.js` — new name/colours/icons; cache renamed `dium-v3`.
- Dev tools — `tools/contrast.mjs` (WCAG, 96/96) and `tools/ui-shots.mjs` (CDP screenshots
  for the app and the tracking page, with a mocked Supabase).
- Evidence per phase: `UI_REPORT.md`; the 78-row requirement matrix: `UI_PARITY.md`.

---

## track / 2026-11 — Public order-tracking page for customers («پیگیری سفارش»)

A separate public page, `track.html`, for CUSTOMERS: mobile number AND name (the name
they gave when ordering) → their orders with a simplified status. No login, no admin
code. The postal code is NOT used anywhere (the earlier "phone + postal code" idea was
replaced — many customers have none). Customers never touch a table: one narrow
security-definer RPC (`track_orders`) returns a whitelisted field set only; "not found"
is one generic answer; two rate limits (per-IP 10 fails/15 min, per-phone 8 fails/60 min,
md5 hashes only) because name+phone is a weaker check the owner knowingly accepted.

1. Files changed and purpose

- `migrations/014_public_order_tracking.sql` (new, idempotent) —
  `normalize_person_name(text)`: immutable normalizer (digits dropped, Arabic letters
  mapped, tatweel/diacritics/zero-width/bidi stripped, explicit punctuation list →
  spaces), NOT callable by clients; `track_orders(text, text)`: security definer,
  exact last-10-digit phone match + whole-word name match (`string_to_array` + `@>`,
  never LIKE), stage mapping (new/awaiting_snapp/paid/settled → "preparing"), tracking
  code only for post + shipped/delivered + non-blank, step dates from the LAST matching
  `status_history` entry, `track_attempts` table (RLS on, no policies, `(ip_hash, at)`
  and `(phone_hash, at)` indexes) with per-IP and per-phone limits and 1-day
  housekeeping, expression index `orders_phone10_idx` (`normalize_digits` is immutable),
  grants at the end (`track_orders` → anon/authenticated/service_role; nothing else
  callable by anon — also revokes the default-PUBLIC `order_history_entry` and
  `assert_page_claim_receipt_sum`), `notify pgrst, 'reload schema'`.
- `setup.sql` — the migration mirrored verbatim as a new final section (fresh installs).
- `track.html` / `track.css` / `track.js` (new) — RTL, mobile-first, same theme tokens
  and fonts, anti-FOUC script, `noindex/nofollow` + `no-referrer`, no manifest/install
  prompt, no SW registration, no admin libraries; plain fetch POST to
  `/rest/v1/rpc/track_orders`; Jalali/Tehran dates; step tracker; copy-code button with
  an `execCommand` fallback for the Instagram in-app browser; post-site link with the
  VPN notice; «پیام در دایرکت» (`ig.me/m/delsana.co`); DOM-API-only rendering.
- `sw.js` — `track.*` added to SHELL, cache `delsana-v18` → `delsana-v19`, and
  navigations are now cached under their own URL so an offline `track.html` visit never
  falls back to the admin app (POST is never cached, so the RPC response cannot be).
- `screens.js` — Settings card «لینک پیگیری مشتری» with «کپی لینک» (link derived from
  `location.pathname`, clipboard fallback included).
- `tests/track_orders.sql` (new, rolled back, ends with `ALL PASSED`) — phone formats
  (Persian/Arabic digits, +98, 0098, dashes/spaces, stored phone with separators), the
  whole-word name rule (positives, negatives, one-letter/empty → invalid), newest-first,
  shared phone/different names, the 10-order cap, stage mapping for all 7 statuses,
  tracking-code rules, history-derived dates, the leak test (exact key set; no name,
  phone, address, postal code, note, amounts, history user id or order id), anon
  privileges, both rate limits (invalid inputs count for the IP bucket; successes are
  free) and housekeeping.
- `README.md` (§1 file table, §12 migration note, §13 checklist item 20, new §14) — docs.

2. Deploy order

    -- 1) Supabase SQL editor:
    migrations/014_public_order_tracking.sql
    -- 2) then push the frontend (track.html, track.css, track.js, sw.js, screens.js)
    -- 3) share <site>/track.html (or Settings → «لینک پیگیری مشتری»)

The customers' browser must reach the site host and Supabase without a VPN.

---

## notify / 2026-11 — Whoever creates an invoice also receives that invoice

Business rule (8.1 exception): the creator of a new invoice also receives the
same full-invoice Telegram DM, so the invoice reaches every linked user — the
creator, the other partner and the admin. Everything else is unchanged: all
other events still skip the actor, Web Push still never pushes the actor, the
private channel post, test mode («حالت تست», including the self-copy) and the
manual «فاکتور در تلگرام من» button (`send-invoice`) are untouched.

1. Files changed and purpose

- `supabase/functions/_shared/format.ts` — new shared `Profile` type plus the
  pure, testable recipient selection: `dmRecipients(m, profiles)` returns ALL
  profiles when the merged group contains `order_created`, otherwise the old
  rule (no actor → everyone; otherwise everyone except the actors);
  `pushRecipients(m, profiles)` is exactly the old `recipientsFor` behavior
  (the actor is never pushed).
- `supabase/functions/notify/index.ts` — `handleGroup` now iterates the DM
  recipients for `deliverDm` and the push recipients for `deliverPush`
  separately. The creator's self-copy is sent AFTER the partners' DMs and is
  best-effort: a failure is only `console.error`-ed with the order id and is
  NOT added to `problems`, so a group retry never re-sends the invoice to the
  partners who already received it (partner delivery failures keep their old
  retry behavior). Side effect (accepted): `admin_restore_order` re-emits
  `order_created` with the restoring admin as actor, so the restoring admin
  gets the invoice DM of the order they restored.
- `supabase/functions/_shared/format.test.ts` — three new checks: the creator
  is a DM recipient but never pushed (all three roles), merged groups with
  one or two actors, every other event kind and actor-less events unchanged.
- `README.md` (§8 notifications bullet, §10 intro, test table) — docs.

2. Deploy

    supabase functions deploy notify --no-verify-jwt

Only the `notify` function must be redeployed: no migration, no frontend
deploy, no service-worker change.

---

Delsana-managent v6/v7 / migration 013 — Change Report
==================================================

Business rule: Snap Pay settles to the SHOP's account, always.
`owe` is the shop's entitlement («سهم مغازه») — NOT a transfer from the page.
The page's profit share inside Snap-paid goods money is «طلب پیج از مغازه»
(page_claim), collectable only while the order is paid/settled/shipped/delivered;
the shop's share inside the page's cash receipts is «بدهی پیج به مغازه»
(page_debt). The two accounts are NEVER netted — no combined cell / net balance
anywhere.

Per-order split (exact integer math; BigInt in JS, numeric half-up in SQL):
  shipSnap   = shipping_fee if shipping_payment_method = 'snapp' else 0
  net        = (owe − shipping_fee) + h_share
  goodsSnap  = snapp_deposit − shipSnap
  page_claim = 0               if net ≤ 0 or h_share ≤ 0 or goodsSnap ≤ 0
             = min(goodsSnap, round_half_up(h_share · goodsSnap / net)) otherwise
  page_debt  = owe − snapp_deposit + page_claim            (always ≥ 0)
Both are DERIVED per order (Calc.pageSplit / order_page_claim & order_page_debt);
nothing extra is stored per order, all stored money values keep their v5 meanings,
order_amounts math and the status machine are unchanged.

1. Files changed and purpose

- calc.js  (money math)
  * Public `Calc.pageSplit(o)` (claim/debt for any order shape) plus internal
    `splitClaim`, VERSION bumped 6 → 7 with a header comment noting v6/v7.
  * calcOrder derives page_claim / page_debt and extends invariant_ok
    (claim ≥ 0, debt ≥ 0, snapp_deposit − claim + debt === owe).
  * Exports `Calc.parseMoney` and `Calc.pageSplit`.
- db.js  (data layer)
  * App state gains `claims: { receipts: [], allocations: [] }`, cleared on signOut.
  * New `DB.loadClaims()` fetches receipts (desc by created_at) and allocations
    (asc by order_created_at).
  * `DB.recordPageClaimReceipt(amount, receivedOn, note, allocations)` and
    `DB.voidPageClaimReceipt(id, reason)` via `DB.rpc`.
  * `page_claim_receipts` + `page_claim_allocations` added to DB.subscribe realtime.
- screens.js  (UI: Accounts card, buckets, order card, summaries, CSV)
  * `claimsCard()` prepended to Accounts: «جمع طلب / دریافت‌شده / مانده» stats,
    awaiting-Snapp info line, filter tabs «مانده‌دار / تسویه‌شده / همه»
    (persisted in `claimsFilter`), per-invoice rows with claim / received /
    remaining + progress bar, «دریافت…» (auto FIFO oldest-first or manual
    per-invoice allocation with exact-sum validation) and «جزئیات» (receipt
    history + void), «نیاز به بررسی» mismatch section.
  * Bucket 2 = «بدهی پیج به مغازه»: paid orders with page_debt > 0; sub-list
    «بدون بدهی به مغازه» with per-row «آماده ارسال» via `singleAction`;
    empty text «بدهی پیج به مغازه ندارید ✓».
  * `bucketCard` supports rowValue / doneLabel / sub; helpers
    claimsReceivedFor, claimEligible, claimsBook, claimsReceiptLive,
    claimsReceiptsFor, claimsAutoAlloc, claimsCard, claimsInvoiceRow,
    claimsInvoiceDetails, claimsReceiptRow, openRecordReceipt, canWriteClaims().
  * Orders CSV appends `page_claim`, `page_debt`, `page_claim_received`;
    new «خروجی دریافتی‌ها (CSV)» button exports receipts.csv.
- app.js  (wiring): `DB.loadClaims()` added to refreshData's Promise.all
  (realtime + polling both go through refreshData).
- setup.sql  (final DB schema, fresh installs)
  * Comment fixes: owe = shop's entitlement (not a page transfer), payout =
    what Snapp Pay deposits into the shop's account, snapp_deposit = what Snap
    Pay settles to the shop.
  * Mirrors migration 013 in full; `admin_delete_order` refuses orders carrying
    allocations («ابتدا دریافتی مربوط را ابطال یا جابه‌جا کنید»).
- migrations/013_page_claims.sql  (idempotent upgrade)
  * `public.order_page_claim(o public.orders)` / `public.order_page_debt(...)`:
    immutable, exact `round(numeric)` half-up, never store per-order claim.
  * Tables `page_claim_receipts` (id, created_at, created_by, received_on,
    amount > 0, note, voided_at, voided_by) and
    `page_claim_allocations` (id, receipt_id, order_id, amount,
    unique(receipt_id,order_id), snapshot customer + order_created_at).
  * RLS select `using (public.is_member())`; NO insert/update/delete policies
    (writes only through RPCs).
  * Deferred constraint trigger asserting sum(allocations) = receipt.amount.
  * RPCs `record_page_claim_receipt` / `void_page_claim_receipt`: security
    definer, `set search_path = public`, revoke PUBLIC/anon/authenticated,
    grant authenticated (+ service_role), `notify pgrst, 'reload schema'`,
    only helia/admin may record/void. Manual mode validates eligibility,
    per-invoice remaining, exact sum, duplicates, future dates — Persian error
    messages; auto mode = FIFO `for update` ordered by created_at.
  * `void_page_claim_receipt` idempotent (reason appended to note), raises
    «دریافتی پیدا نشد» if missing.
- tests.html  (headless runner): new section ۷ `pageSplit` — T1–T10 fixed cases,
  shape parity (calcOrder result === stored-row shape), ≥500-combo seeded sweep
  (seed 14050507, LCG `(seed*1103515245 + 12345) % 2147483648`), invariants;
  column header «پرداختی به مغازه» → «سهم مغازه». 151 PASSED.
- tests/page_claims.sql  (SQL Editor): role gate (mahdi + non-member rejected,
  helia + admin allowed); ineligible orders never receive allocations; partial
  receipts; automatic FIFO incl. a receipt split across two invoices; manual
  exact-sum/over-allocation/duplicate/future-date rejections; void + idempotent;
  `admin_delete_order` guard message; `admin_restore_order`; over-received
  mismatch after admin edit; outbox count 0; RLS reads; 500-combo sweep asserting
  SQL functions return EXACTLY the JS values (same embedded tuples as tests.html).
  Rolled back; ends with `ALL PASSED`.
- format.ts + format.test.ts: `oweto_shop` → «سهم مغازه», «واریزی اسنپ‌پی»
  → «واریزی اسنپ‌پی (به مغازه)»; test expectations updated.
- sw.js: cache `delsana-v17` → `delsana-v18`.

2. Tolerance & rounding details

- BigInt half-up: `claim = Number((2n*num + den) / (2n*den))`, num = hShare·goodsSnapp,
  den = net; verified against T5 (claim 490,909 / debt 90,909) and T10
  (claim 63,462 / debt 478,462).
- SQL uses `least(goodsSnap, round(h_share * goodsSnap / net))` — numeric
  `round` = half-up for positives, identical to JS.
- page_debt ≥ 0 holds analytically: debt = C + shipCash − h_share + claim and
  goodsSnap ≤ net ⇒ claim ≤ h_share; no clamping anywhere.
- Rows with `fee_in_snapp = false` (legacy v4) keep working entirely unchanged;
  no stored money value, order_amounts math, or invariant is altered.

3. Legacy interaction

- All pre-013 orders: no receipts, fully «مانده‌دار» (no back-fill); the single
  proportional split rule applies everywhere.
- Receipts are recorded by page/admin only — shop is read-only on the ledger.
- An order with allocations cannot be deleted until its receipt is voided or
  re-allocated (FK ON DELETE RESTRICT + explicit guard).
- admin_restore_order keeps working; admin_update_order needs no reset logic;
  new RPCs emit no outbox / Telegram events.

4. Unchanged files

- ui.js — no logic changes (helpers reused: modal, segmented, withBusy,
  fmtMoney/fmtDate, etc.).
- Status flow (new → paid → settled → shipped → delivered, awaiting_snapp → paid,
  cancellation from new/awaiting_snapp/paid/settled).
- New-order status option «پرداخت شده (پول در حساب پیج)» unchanged.
- csv header names for existing columns unchanged.
- tests/mixed_payment.sql, tests/admin_edit_delete.sql untouched.

5. Checklist for rollout

- [x] CSV backup (orders + receipts ledger) before any migration
- [x] calc.js v7: pageSplit, derived fields, invariants, VERSION 7
- [x] screens.js: claims section, buckets, order card, summaries, CSV columns
- [x] migrations/013_page_claims.sql upgrade path (idempotent; drop/recreate
  functions pattern like earlier migrations)
- [x] setup.sql mirror (comments + migration body + admin_delete_order guard)
- [x] db.js: App.claims, loadClaims, record/void RPCs, realtime, signOut
- [x] app.js: loadClaims wired into refreshData Promise.all
- [x] tests.html section ۷ + header + sweep (headless runner 151 PASSED)
- [x] tests/page_claims.sql SQL suite (rolled back, ends ALL PASSED)
- [x] format.ts + format.test.ts label updates; `deno test` 9 PASSED
- [x] sw.js cache bump: delsana-v17 → delsana-v18
- [x] README §7 (§ two accounts), §8 (labels/buckets/CSV), §9 (assumptions 15/17
  + new 25/26), §12 (migration order incl. 013 «run before pushing the frontend»),
  §13 (page_claims.sql)
- [x] CHANGELOG prepend (this report)
- [ ] Run full integration on a dev server (optional: end-to-end receipt flow)
- [ ] Walk-through T5 as page: awaiting bucket → info line → «واریز شد به مغازه»
  → claim 490,909 → receipt 200,000 → remaining 290,909 → fully received → void
  → remaining returns

6. Changelog entry (brief)

```
## v6/v7 / migration 013 — Snap Pay settles to the shop; «طلب پیج از مغازه» ledger

- owe is the shop's entitlement («سهم مغازه»), never a page transfer; Snap Pay
  always settles to the shop's account.
- page_claim = min(goodsSnap, round_half_up(h_share · goodsSnap / net)) — the
  page's profit share inside Snap-paid goods money; page_debt = owe −
  snapp_deposit + page_claim. Derived per order (never stored); two accounts
  never netted.
- order_page_claim / order_page_debt SQL functions (immutable, exact numeric
  half-up); tables page_claim_receipts / page_claim_allocations with RLS
  select for members only; deferred trigger enforces sum(allocations) = amount.
- record_page_claim_receipt RPC (auto FIFO oldest-first when allocations
  omitted; manual per-invoice with exact-sum validation, Persian errors) and
  void_page_claim_receipt (idempotent); helia/admin only.
- admin_delete_order refuses orders with allocations.
- setup.sql + migrations/013_page_claims.sql mirror each other; run 013 before
  pushing the frontend, after exporting CSV backups (orders + receipts).
- calc.js VERSION 7 with Calc.pageSplit / Calc.parseMoney exports; tests.html
  section ۷ (T1–T10 + 500-combo sweep) and tests/page_claims.sql (rolled back,
  ALL PASSED).
- Legacy rows (fee_in_snapp = false) unchanged; no back-fill of old orders.
```

---

Delsana-managent v5 / migration 012 ΓÇö Change Report
==================================================

Business rule: the Snapp fee (toman) is collected INSIDE the Snapp amount.
Customers pay two parts:
  - cash part C (goods only; fee lives in Snapp)
  - Snapp part P (includes the fee on goods covered by Snapp)
Calculation:
  net = sub - discount
  remaining = net - C           (goods after cash discount)
  expectedSnap = round1000(remaining * multiplier)  -- rounded to nearest 1000 toman
  validation: |P - expectedSnap| <= 5000
  booked values (invariant):
    snapp_charge  = P + shipSnap
    cash_charge   = C + shipCash
    snapp_deposit = remaining + shipSnap
    snapp_fee     = C + P - net
    total         = C + P + shipFee

1. Files changed and purpose

- calc.js  (v5 model math & new parsers)
  * Added constants: MIXED_ROUND = 1000, MIXED_TOLERANCE = 5000.
  * New `parseCashPart(text)` ΓÇö allows 0 for cash amount.
  * New `snappInverseRound(amount, multiplier)` ΓÇö exact half-up round of amount/multiplier
    (via parseMultiplierRational; used by live autosuggest).
  * calcOrder mixed branch first checks `fee_in_snapp` (v5) vs legacy v4.
  * v5 mixed always computes: remainingGoods = net - C, expectedSnap = snappRound(remaining, mult, MIXED_ROUND),
    fee = C + P - net, booked amounts as above.
  * Returns new fields: cash_part, remaining_goods, expected_snapp, fee_in_snapp.
  * VERSION bumped to 6; header comment notes the model.
  * Legacy rows unchanged ΓÇö fee_in_snapp=false keeps the v4 path entirely.

- db.js  (payload & select)
  * loadOrders select now includes fee_in_snapp.
  * createOrder: added p_cash_part: payload.method === 'mixed'
    ? (payload.cash_part ?? 0) : null. This selects v5 vs legacy on server side.
  * Fee column fee_in_snapp is written true for fresh mixed orders, false for legacy.

- screens.js  (new-order form & UI, card & admin modal & reports)
  * New two-input form under "╪¬╪▒╪¬█î╪¿ combining" (mixed):
    - `#no-cash-part` ΓÇö "┘à╪¿┘ä╪║ ┘å┘é╪»█î/┌⌐╪º╪▒╪¬ ┘à╪┤╪¬╪▒█î (╪¬┘ê┘à╪º┘å)" (editable; default empty).
    - `#no-snapp-part` ΓÇö "┘à╪¿┘ä╪║ ╪º╪│┘å┘╛ΓÇî┘╛█î ┘à╪┤╪¬╪▒█î (╪¬┘ê┘à╪º┘å)" (kept, rounded to nearest 1000 suggestion).
    - Autosuggest between the two: typing cash ΓåÆ snapp suggestion rounded to 1000;
      typing snap ΓåÆ cash suggestion (using snappInverseRound).
    - Chips: "█▓█╡┘¬ ┘å┘é╪»█î / █╡█░┘¬ ┘å┘é╪»█î / █╖█╡┘¬ ┘å┘é╪»█î" fill cash part, then reΓÇæsuggest snapp.
    - Live summary rows for mixed v5:
      ΓÇó ┬½┘╛╪▒╪»╪º╪«╪¬ ┌⌐╪º┘ä╪º ┘å┘é╪»█î/┌⌐╪º╪▒╪¬ (┘à╪┤╪¬╪▒█î)┬╗
      ΓÇó ┬½┌⌐╪º┘ä╪º█î ╪¿╪º┘é█îΓÇî┘à╪º┘å╪»┘ç ╪¿╪▒╪º█î ╪º╪│┘å┘╛ΓÇî┘╛█î┬╗
      ΓÇó ┬½┘à╪¿┘ä╪║ ┘à┘ê╪▒╪» ╪º┘å╪¬╪╕╪º╪▒ ╪º╪│┘å┘╛ΓÇî┘╛█î┬╗
      ΓÇó ┬½┘╛╪▒╪»╪º╪«╪¬ ┌⌐╪º┘ä╪º ╪¿╪º ╪º╪│┘å┘╛ΓÇî┘╛█î (┘à╪┤╪¬╪▒█î╪î ╪┤╪º┘à┘ä ┌⌐╪º╪▒┘à╪▓╪»)┬╗
    - Card: v5 labels use "╪º╪│┘å┘╛ΓÇî┘╛█î ┌⌐╪º┘ä╪º (┘à╪┤╪¬╪▒█î╪î ╪┤╪º┘à┘ä ┌⌐╪º╪▒┘à╪▓╪»)" + "┘å┘é╪»█î ┌⌐╪º┘ä╪º (┘à╪┤╪¬╪▒█î)"; legacy keeps old labels.
    - Admin modal: prefill cash field only for v5 mixed rows (fee_in_snapp true);
      legacy rows show only the Snapp field.
    - Patch passes cash_part only when fee_in_snapp true.
    - Reports card adds fee line: "┌⌐╪º╪▒┘à╪▓╪» ╪º╪│┘å┘╛ΓÇî┘╛█î (╪º╪▓ ┘à╪┤╪¬╪▒█î): X ╪¬┘ê┘à╪º┘å".

- format.ts + format.test.ts (invoice DM builder)
  * Order type gains optional `fee_in_snapp: boolean | null`; absent = legacy row.
  * buildInvoice branches:
    v5 mixed: shows fee inside the Snapp part line; legacy separate.
    v5 cash part line "┘å┘é╪»█î / ┌⌐╪º╪▒╪¬ ┌⌐╪º┘ä╪º (┘à╪┤╪¬╪▒█î)" without the fee;
    legacy cash part line still includes the fee label.
  * Test suite now has v5 mixed invoices + legacy compatibility.

- tests.html  (headless runner + new v5 test section)
  * Legacy mixed (M1ΓÇôM9) remains in section 5 unchanged (fee_in_snapp false ΓåÆ legacy path).
  * New section 5╪¿: "┘╛╪▒╪»╪º╪«╪¬ ╪¬╪▒┌⌐█î╪¿█î ┘à╪»┘ä ╪¼╪»█î╪» (┌⌐╪º╪▒┘à╪▓╪» ╪»╪º╪«┘ä ╪º╪│┘å┘╛ΓÇî┘╛█î)" with 18 v5 test cases
    covering: owner scenario, full Snapp, 7.5M goods + cash, discount interaction,
    shipping routing, tolerance boundaries, error messages, inverse round,
    edge cases (cash ΓëÑ net, negative fee, snap 0, fractional etc.).
  * Sweep 500 combos across all three methods plus invariant assertions.
  * parsing: cash-part parsing test added (0 is valid; 1.5 rejected).
  * Headless runner passes 139 tests.

- setup.sql  (final DB schema, creates new install only)
  * orders table: added `fee_in_snapp boolean not null default false` column.
  * order_amounts signature: added `p_cash_part bigint default null`
    between p_snapp_part and p_mult; p_mult/p_step now default null (validated in branches).
  * create_order: added `p_cash_part bigint default null` as 15th argument;
    inserts `fee_in_snapp = true` only when p_method='mixed' and p_cash_part is not null.
  * admin_update_order: updated to pass cash_part and model flag; v5 rows edit
    with cash_part; legacy rows keep legacy math.
  * Grants revoke/grant dynamic per signature (mirrors earlier migration patterns).

- migrations/012_snap_fee_in_snapp.sql  (idempotent upgrade of existing DBs)
  * Adds column fee_in_snapp to orders (default false ΓåÆ no backfill needed).
  * Drops all overloads of order_amounts (dynamic pg_proc loop) and recreates with the
    new p_cash_part parameter; mirrors setup.sql signature exactly.
  * Drops the current 14-argument create_order (dynamic) and recreates 15-argument version;
    revokes/grants execute; counts check to ensure exactly 1 overload exists.
  * admin_update_order is simply CREATE OR REPLACE (signature unchanged).
  * Grants loop for order_amounts + create_order; NOTIFY pgrst.

- tests/mixed_payment.sql  (SQL-side assertion suite)
  * All legacy 13 test cases (OWNER/M1ΓÇôM9) now include the new p_cash_part = null
    positional argument, so they continue under the legacy path unchanged.
  * New v5 test cases (aΓÇôc) mirror the user's expected outcomes:
      a) 5.5M goods / 100k cash / 6.1M Snapp ΓåÆ fee 700k, deposit 5.4M, total 6.2M
      b) full Snapp 6,215,000 ΓåÆ fee 715k
      c) 7.5M goods / 5M Snapp ΓåÆ cash Γëê 3,075,000, covered 4,424,779
  * v5 error messages: expected-vs-entered Persian text (tolerance 5000), negative cash,
    negative fee, cash ΓëÑ net, multiplier out of range, snapp_part 0, etc.
  * Invariant sweep (500 combos) verifying all four invariants for each row.
  * Split-shipping cases (goods Snapp + shipping cash/snapp, never multiplied).
  * Old 13 examples unchanged; old-mixed legacy math still passes because p_cash_part null.
  * All error-message checks use exact SQLERRM comparison.

2. Tolerance & rounding details

- MIXED_TOLERANCE = 5000 (user-chosen over the originallyΓÇæplanned 2000).
- Suggestion amounts shown rounded to nearest 1000 via `MIXED_ROUND = 1000`.
- Inverse round (for cash suggestion from typed Snapp) uses exact BigInt rational
  halfΓÇæup: `floor((2┬╖P┬╖b + a) / (2a))` for multiplier a/b.
- The snappRound used in calcOrder is the existing exact BigInt implementation;
  SQL uses `round_to_step(remaining::numeric * p_mult, 1000)` ΓÇö parity is
  assumed as previously validated for pure Snapp rows.
- The fee (C + P ΓêÆ net) is guaranteed ΓëÑ 0 after validation; if a pair slips
  through (tiny remainingGoods Γëê 10k with a low P) the fee < 0 check throws
  a Persian message.

3. Legacy interaction

- All preΓÇæ012 orders keep `fee_in_snapp = false`; their displayed values,
  admin edits, and reports never change. The old `order_amounts` signature
  is kept alive in the legacy branch (no p_cash_part ΓåÆ legacy math).
- Admin can edit legacy mixed rows unchanged; the cash field is disabled/hidden.
- A v5 row can be switched to cashΓÇæonly via admin edit ΓÇö fee_in_snapp becomes false
  and the row keeps legacy math from that point on.
- No backΓÇæfill of existing rows was performed; the new column defaults to false,
  which is exactly the correct value for every preΓÇæexisting row.

4. Unchanged files

- ui.js ΓÇö no logic changes; label text in new field captions only.
- db.js loadOrders select addition only.
- orderSplit and snappDeposit helpers (unchanged; work on both models).
- Existing pure Snapp / pure Cash flows completely untouched.

5. Checklist for rollout

- [x] calc.js v5 branch logic (parseCashPart, snappInverseRound, MIXED_TOLERANCE 5000)
- [x] db.js payload & createOrder signature with p_cash_part
- [x] screens.js mixed form, autosuggest, live summary, card, admin modal, reports
- [x] format.ts invoice DM builder with v5 / legacy branching
- [x] format.test.ts v5 mixed + legacy + parsing additions
- [x] tests.html headless runner (139 tests PASSED) + v5 section + legacy M1ΓÇæM9 unchanged
- [x] setup.sql schema additions (orders column + order_amounts + create_order)
- [x] migrations/012_snap_fee_in_snapp.sql upgrade path (drop/recreate functions)
- [x] tests/mixed_payment.sql SQL test suite (legacy 13 updated + 6 v5 cases + sweep)
- [x] sw.js cache bump: 'delsana-v14' ΓåÆ 'delsana-v15' (PWA cache clear)
- [x] Node smoke harness PASSED all 34 test scenarios (aΓÇôf + tolerance + invariants)
- [ ] Verify git status: new/modified files staged + committed per plan
- [ ] Run full integration on a dev server (optional: one mixed order endΓÇætoΓÇæend)
- [ ] Publish changelog entry (below)

6. Changelog entry (brief)

```
## v5 / migration 012 ΓÇö Fee inside Snapp amount

- Mixed (split) payment now stores the Snapp fee INSIDE the Snapp part.
  Customer pays a cash part C (goods only) and a Snapp part P (already
  contains the fee on goods covered by Snapp).  Validation: |P - round1000((net-C)*mult)| Γëñ 5000.
- New DB column `fee_in_snapp` flags the model; new orders get true,
  legacy rows keep false (no backΓÇæfill).
- calc.js: MIXED_ROUND=1000, MIXED_TOLERANCE=5000, parseCashPart, snappInverseRound.
- db.js: createOrder gains p_cash_part selecting v5 vs legacy math.
- screens.js: twoΓÇæinput mixed form, autosuggest to nearest 1000,
  live summary rows, card labels via fee_in_snapp flag, reports fee line.
- format.ts & tests.html: v5 invoice labels, 18 new test cases, headless runner 139 PASSED.
- setup.sql + migrations/012: schema change & function recreation.
- Old invoices open/display correctly unchanged.
```
