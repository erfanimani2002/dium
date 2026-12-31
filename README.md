# dium manager / دیوم منیجر

A small, production-ready PWA for a single-owner retail business — inventory, stock,
purchase prices, profit, orders, cash-flow, and a Telegram bot + channel.
Plain HTML/CSS/vanilla JavaScript, no framework, no build step, no `npm`. Backend is
**Supabase** (Postgres + RLS + Realtime + Edge Functions).

- Persian UI, RTL, dark cocoa / light cream themes, mobile-first with a real desktop layout
  (glass sidebar, master-detail, data tables).
- Single owner role (`admin`); any number of logins. The old Helia/Mahdi two-party model is
  removed — see `AGENTS.md` §3.
- All money math lives in **one** pure file, `calc.js`, reused by the UI, by `tests.html`, and
  mirrored by the server-side `create_order` RPC.

> **UI redesign (2026-12).** The whole front-end was rebuilt on a "Liquid Glass" design system
> with a self-hosted Vazirmatn variable font, a layered `style.css`, and a living style guide
> (`ui-kit.html`). Every product/data/money contract is unchanged. See `AGENTS.md` for the
> design + product source of truth, `UI_REPORT.md` for per-phase evidence, and `UI_PARITY.md`
> for the 78-requirement matrix.

---

## 1. Files

Only `site/` is deployed (see section 4). Everything else is development-only.

| Path | Purpose |
|------|---------|
| `site/index.html` | Public storefront home at `/` (delivery strip, hero slider, brands, discounted row, categories, newest row, all products, FAQ, footer) |
| `site/shop.html`, `site/shop/` | Public storefront at `/shop` (Phase 2: catalog, search/filter/sort, PDP shell, brands) |
| `site/product.html`, `site/brand.html`, `site/category.html`, `site/brands.html` | Storefront shells (rewrites: `/product/:slug`, `/brand/:slug`, `/category/:slug`; `/brands`) |
| `site/cart.html`, `site/wishlist.html` | Guest cart (revalidated against the server) and wishlist pages |
| `site/checkout.html`, `site/order/success.html`, `site/order.html` | Guest checkout (3 steps → `storefront_place_order`), the post-order page at `/order/success?code=…` and the public look-up at `/order` (code + phone); both order pages share `shop/shop-order.js` |
| `site/contact.html`, `site/terms.html`, `site/privacy.html`, `site/shipping-returns.html`, `site/faq.html` | Trust/legal/FAQ shells at `/contact`, `/terms`, `/privacy`, `/shipping-returns`, `/faq` (e-Namad): `.shop-prose` pages with breadcrumb, canonical/OG; `/contact` carries LocalBusiness JSON-LD, `/faq` injects FAQPage JSON-LD once its answers render |
| `site/shop/shop-config.js` | Storefront business facts (`window.ShopConfig`: brand, seller, address, postal code, phones, hours, Instagram, shipping/returns/refund days, payment hold, pre-order extra days, e-Namad snippet, complaint URL) - the single source of truth |
| `site/shop/shop-faq.js` | Single-source FAQ builder used by the home accordion (first 6) and `/faq` (all 10, FAQPage JSON-LD) |
| `site/shop/shop-backorder.js` | Pure pre-order notice helpers (verbatim single/plural sentences + Alopeyk delay note) shared by checkout and order success/lookup |
| `site/shop/shop-locations.js`, `site/shop/shop-terms.js` | Checkout province/city + Alopeyk-city helpers; `/terms` modal source/loader |
| `site/config.js` | Public runtime config shared by the manager and the storefront (URL + anon key only; distinct from `shop-config.js`) |
| `site/manager.html` | The admin app shell at `/manager` (boot, login, tab bar, view hosts) |
| `site/style.css` | Design system, RTL, light/dark themes |
| `site/app.js` | **Config object**, auth, navigation, realtime, service worker registration |
| `site/db.js` | Supabase data layer (queries + RPC calls) |
| `site/calc.js` | Pure money calculations (single source of truth) |
| `site/brands.js` | Pure brand helpers (name-key normalization, display labels, strip, cleanup suggestions, Persian collation) |
| `site/inventory.js` | Pure fast-inventory helpers (token search, pasted columns, bulk price preview/undo, dirty-row batches, receive matrix, variant-line parser, stocktake) |
| `site/ui.js` | DOM helpers, formatting, toasts, dialogs, validation, CSV |
| `site/screens.js` | The eight screens (products, inventory, new order, orders, accounting, brands, settings, post-list import) |
| `site/track.html`, `site/track.css`, `site/track.js` | The PUBLIC order-tracking page at `/track` («پیگیری سفارش», section 14) — no admin code, no login |
| `site/postimport.js` | Pure PDF-text parsing + order matching for the post-list import (section 8.1) |
| `site/lib/pdfjs/` | Vendored pdf.js 3.11.174 (`pdf.min.js`, `pdf.worker.min.js`, `LICENSE`) |
| `site/assets/` | Fonts, logos, pattern and PWA icons (only the assets a shipped page references) |
| `site/manifest.json`, `site/sw.js` | PWA manifest + service worker, scoped to `/manager` |
| `vercel.json` | Vercel config: `outputDirectory: "site"`, `cleanUrls`, `trailingSlash: false`, headers |
| `setup.sql` | Schema, RLS policies, indexes, triggers and all RPCs |
| `tests.html` | Browser checks; loads the pure scripts from `site/` (still works from `file://`) |
| `tools/serve-site.mjs` | Local preview of `site/` with the production clean URLs (section 4.1) |
| `migrations/`, `tests/`, `supabase/`, `tools/` | Development only; never served from the public domain |
| `README.md` | This file |

---

## 2. Create the backend (≈10 minutes)

### 2.1 Create the Supabase project
1. Go to <https://supabase.com> → **New project** → pick a name and a strong database password.
2. Wait for the project to finish provisioning.

### 2.2 Run `setup.sql`
1. Supabase dashboard → **SQL Editor** → **New query**.
2. Paste the whole content of `setup.sql` → **Run**.
   You should see `Success. No rows returned`.
3. This creates: `profiles`, `products`, `orders`, `settings` — plus, for notifications,
   `outbox`, `telegram_links`, `telegram_chats`, `push_subscriptions` and `app_private.config`
   — together with all RLS policies, the indexes, the `orders`/`products` triggers, and every
   RPC: `create_order`, `order_amounts`, `set_order_status`, `cancel_order`, `bulk_set_status`, `set_tracking`,
   `set_pin`, `update_order_info`, `add_product`, `update_product`, `set_hp`, `set_base_price`,
   `set_availability`, `bulk_price_update`, `is_member`/`is_mahdi`/`my_role` and the
   notification RPCs described in section 10.

### 2.3 Create the users (admin + page; store slot stays empty)

1. Dashboard → **Authentication → Users → Add user**.
   - e.g. `admin@example.com` + a strong password → **Create user** (no need to confirm the email).
   - e.g. `helia@example.com` + a strong password → **Create user**.
   - Do **not** create the store user yet — the `mahdi` slot stays empty until the store needs its own login.
2. **There is no sign-up screen on purpose.** The app has exactly these users.

### 2.4 Give each user a role (required!)
The app reads the role from `profiles`. Run this in the SQL Editor with the real `user_id`
values from **Authentication → Users** (the UUID column):

```sql
insert into public.profiles (user_id, role) values
  ('<admin-user-uuid>', 'admin'),
  ('<helia-user-uuid>', 'helia')
on conflict (user_id) do update set role = excluded.role;
```

Existing database? Run `migrations/007_admin_role.sql` first, then promote the current
store login (email + password stay the same):

```sql
update public.profiles set role = 'admin'
 where user_id = (select id from auth.users where email = '<store email>');
```

Later, when the store needs its own login: create its Dashboard user, then:

```sql
insert into public.profiles (user_id, role) values ('<new-store-uuid>', 'mahdi');
```

Without this row the user can log in but will see: *"your profile is not registered"*.

### 2.5 Realtime
`setup.sql` already adds `orders`, `products` and `settings` to the `supabase_realtime` publication.
If your project disabled Realtime, enable it under **Database → Replication**.

---

## 3. Configure the frontend

Open `app.js` and fill the values at the very top:

```js
const CONFIG = {
  supabaseUrl: 'https://abcdefgh.supabase.co',      // Dashboard -> Project Settings -> API
  supabaseAnonKey: 'eyJ...'                          // the "anon public" key only
  telegramBotUsername: 'DelsanaBot',                 // the bot name without @ (notifications)
  vapidPublicKey: 'B...'                             // npx web-push generate-vapid-keys
};
```

Rules:
- **Never** put the `service_role` key in the frontend. Only the anon key.
- The app refuses to start (and shows a Persian message) while these still read `YOUR_…`.
- `telegramBotUsername` and `vapidPublicKey` are optional: without them the matching button in
  تنظیمات explains what is missing, everything else keeps working.

---

## 4. Deploy (Vercel)

Production host: `https://diumgirl.ir`. `www.diumgirl.ir` 308-redirects to `https://diumgirl.ir`;
the legacy `https://dium-cosmetic.vercel.app` host stays reachable for old Telegram links
and installed copies of the app.

| URL | What it serves | Source file |
|---|---|---|
| `/` | public storefront home | `site/index.html` |
| `/shop` | public storefront catalog | `site/shop.html` |
| `/product/:slug` | product detail shell | `site/product.html` (rewrite) |
| `/brand/:slug` | brand page shell | `site/brand.html` (rewrite) |
| `/category/:slug` | category page shell | `site/category.html` (rewrite) |
| `/brands` | all brands | `site/brands.html` |
| `/cart` | guest cart | `site/cart.html` |
| `/wishlist` | wishlist | `site/wishlist.html` |
| `/checkout` | guest checkout (card-to-card, text receipt) | `site/checkout.html` |
| `/order` | public order look-up (name + phone) and status/receipt | `site/order.html` |
| `/order/success` | order + payment status and receipt form (`?code=…`) | `site/order/success.html` |
| `/contact` | contact details, seller block, LocalBusiness JSON‑LD | `site/contact.html` |
| `/terms` | terms and conditions (ordering, prices, payment, tracking) | `site/terms.html` |
| `/privacy` | privacy notice (derived from the storefront code) | `site/privacy.html` |
| `/shipping-returns` | shipping and returns/withdrawal policy (incl. Alopeyk Tehran pay-on-delivery) | `site/shipping-returns.html` |
| `/faq` | storefront FAQ (10 Q&As single-sourced from `ShopConfig`, FAQPage JSON‑LD) | `site/faq.html` + `site/shop/shop-faq.js` |
| `/robots.txt` | crawler rules (storefront allowed; `/manager`, `/track` and the transactional pages blocked) | `site/robots.txt` |
| `/sitemap.xml` | XML sitemap of `/`, `/shop`, `/brands`, `/contact`, `/faq`, `/terms`, `/privacy`, `/shipping-returns` and every visible product/brand/category | Vercel rewrite → `storefront-sitemap` Edge Function |
| `/manager` | the admin app | `site/manager.html` |
| `/track` | the public order tracker | `site/track.html` |

No `.html` ever appears in a URL a user sees. `vercel.json` sets
`"outputDirectory": "site"`, `"cleanUrls": true` and `"trailingSlash": false`, so
`/manager.html` and `/track.html` 308-redirect to the clean URLs, `/index.html`
redirects to `/`, and `/manager/` redirects to `/manager`. Only `site/` is published:
`setup.sql`, `supabase/`, `tests/`, `tools/`, the Markdown files and the reference
folders stay in the repo but are **404 on the public domain**.

There is no build step: Vercel serves `site/` as static files. Push the branch, test
the preview URL, then merge to `main`.

### 4.1 Local preview

```bash
node tools/serve-site.mjs                    # http://127.0.0.1:3000
PORT=4173 node tools/serve-site.mjs          # bash
$env:PORT=4173; node tools/serve-site.mjs    # PowerShell
```

`tools/serve-site.mjs` has no dependencies. It serves only `site/`, emulates the same
`cleanUrls`/`trailingSlash` redirects (including the 308s) and sends the same headers,
so `curl -I http://127.0.0.1:3000/manager` matches what production will send.

### 4.2 URL migration notes (single page → three routes)

- The admin app moved from `/` to `/manager`; the tracker moved from `/track.html` to
  `/track`. Old `/track.html` links 308-redirect. Old Telegram/push links of the shape
  `/?view=orders&order=…` are bridged client-side by `site/index.html` to
  `/manager?view=…` for a transition period (remove the bridge once old links have aged out).
- The service worker is scoped to `/manager`. A legacy registration at the site root
  unregisters itself on activate and the old `dium-*` caches are deleted; `/` and `/track`
  are never controlled by it.
- The manifest identity changed (`id`, `start_url`, `scope` = `/manager`). Remove the old
  home-screen icon and install again from `/manager`.
- `APP_URL` must be exactly `https://diumgirl.ir` — the site **origin only**, no path,
  no trailing slash. The functions append `/manager?view=…` themselves. Supabase Auth's
  Site URL is set in the dashboard (**Authentication → URL Configuration**):
  Site URL `https://diumgirl.ir`, Redirect URLs `https://diumgirl.ir/**`.
- `file://` is no longer a supported way to open the admin app: the service worker and the
  clean URLs assume http(s). `tests.html` still works from `file://` (it loads `site/*.js`).
- The storefront scaffold lives at `/shop` (`site/shop.html` + `site/shop/`): light-only,
  outside the `/manager` service worker, and using the shared tokens from `/style.css`.
  Public catalog reads go only through the `storefront_*` RPCs; anon has **no table
  grants**. Products are private until `product_storefront.storefront_visible` is true.
- Phase 1: `migrations/002_storefront_foundation.sql` (categories, slug/SEO/media, brand
  presentation, swatches, safe read RPCs) + `003_harden_public_table_grants.sql` (revokes
  Supabase's default anon/authenticated table grants, keeps SELECT for `authenticated`).
- Phase 2: `migrations/004_storefront_admin.sql` (Manager write RPCs for product
  storefront/media/categories/brand presentation + filtered `storefront_search` +
  `product-media` bucket) + `005_storefront_product_image.sql` (PDP primary image fix).
- Phase 3: `migrations/006_storefront_settings.sql` (public `storefront_settings()` with
  `post_fee` only). Cart/wishlist are guest localStorage; `/cart` revalidates lines via
  `storefront_product` and shows the post estimate.
- Phase 4a: `migrations/007_storefront_checkout.sql` — guest checkout with **card-to-card**
  payment and a **text** receipt. `storefront_place_order` is server-authoritative (prices,
  stock hold, shipping, `total`), 30-minute hold with a `dium-storefront-expiry` cron; the
  buyer submits a receipt on `/order/success`, the owner approves or rejects it in Manager →
  تنظیمات → «پرداخت فروشگاه»; a rejected order lets the buyer resubmit.
- Phase 4b: `migrations/008_storefront_discounts.sql` — **discount codes**. A code applies to
  the goods subtotal (`storefront_check_discount` previews it, `storefront_place_order` takes
  `p_discount_code` and re-resolves it server-side, reserving one use atomically). Cancel and
  expiry release the reservation. The owner manages codes in Manager → تنظیمات →
  «کدهای تخفیف». **Image receipts** use the `storefront-receipt` Edge Function
  (`--no-verify-jwt`): the page compresses the photo (`shop-image.js`), posts base64, and the
  function type-checks the bytes, uploads to the private `order-receipts` bucket with the
  service role and records it; the Manager shows a signed URL. The public-code tracker
  remains a later phase.
- Phase 4b (fixes): `migrations/009_storefront_receipt_bot.sql` —
  - `review_receipt_internal(...)` lets the **Telegram bot** approve/reject a receipt; the
    owner's receipt DM now carries the photo (a signed URL) or the text plus «تأیید پرداخت»
    / «رد رسید» buttons, and `telegram-webhook` answers the callback (a linked member only).
  - the manager's tables join `supabase_realtime`, so سفارشها / the receipt list update
    live (and a review also reloads the orders list immediately).
  - `push.ts` no longer sends a duplicate `TTL` header; a push failure is best-effort and no
    longer fails the outbox group (which used to re-send the Telegram DM up to 5×).
- Phase 5: the public order look-up at `/order` — the customer enters the **name and phone**
  used at checkout (no code needed); a new `storefront_order_lookup` RPC resolves the newest
  matching storefront order with the same name rule and rate limit as the public `track_orders`
  and returns the storefront summary (including the code, used internally to submit a receipt).
  `/order` and `/order/success` share `site/shop/shop-order.js`. The storefront's «پیگیری سفارش»
  links now point at `/order`; `/track` stays the manager's name+phone tracker.
- Phase 6: the orders screen has **«چاپ / PDF»** (row menu + order sheet) — a light, RTL invoice
  rendered into a hidden `#print-root` and shown by a `@media print` stylesheet, so the browser's
  print dialog / «Save as PDF» produces the invoice (logo, customer, items, totals, payment,
  tracking).
- Phase 7 (launch): `/` is now the real storefront home (hero, categories, brands, newest
  products) and the storefront's public pages are indexable — the `noindex` is removed from
  `/`, `/shop`, `/product`, `/brand`, `/category`, `/brands` (kept on the transactional pages and
  `/manager`, `/track`). `robots.txt` allows the shop and blocks the app/tracker/checkout. A
  dynamic `sitemap.xml` (`storefront-sitemap` Edge Function, via a Vercel rewrite) lists the
  visible products, brands and categories. Product/brand/category pages set their title,
  description, canonical, Open Graph tags and JSON‑LD (`shop-ui.js` `setMeta` / `jsonLd`).
- Apply migrations on **staging first**, then production after a backup. Rollbacks are the
  matching `_down.sql` files.
- Phase 8 (redesign): the home hero is a single «شروع خرید» CTA over an admin-managed
  desktop/mobile image (`storefront_hero_desktop` / `storefront_hero_mobile` in Manager →
  تنظیمات → «تصویر هیرو فروشگاه»; unset shows the branded logo fallback). The three quick
  links open `/brands`, `/shop#shop-categories` and `/track`. Categories and brands are
  compact horizontal rails on the home and catalog pages; a category with no uploaded
  image falls back to the first visible product photo (`image_kind` = `product` vs
  `media`). Product cards carry a compact add-to-cart button beside the wishlist button
  (check state, toast, mini-cart). Desktop header: logo right, full-width search centre,
  wishlist/cart left; mobile header: compact two-row layout with a larger menu button.
  All storefront copy positions Dium as an online cosmetics/makeup retailer. Backed by
  `migrations/014_storefront_hero_category_media.sql` (+ `_down.sql`, mirrored in
  `setup.sql`).
- Phase 9 (drawer categories): the mobile hamburger drawer has a dedicated «دسته‌بندی‌ها»
  section above the main nav — a row per active category with its thumbnail (or grid
  fallback) linking to `/category/<slug>`, the current category highlighted, and «همهٔ
  محصولات» → `/shop#shop-categories`. It loads lazily on first open through the memoized
  `storefront_home` call, with loading, empty and error+retry states. All storefront shells
  share the same markup; the footer, Escape and scrim close paths still return focus to the menu
  button.
- Phase 10 (product card redesign): `ShopUI.card()` was rebuilt from scratch — a square
  editorial media stage with a cocoa discount badge and a solid 44 px wishlist button, a
  tight info block (brand + availability, two-line title, prominent price with compare
  price), and a full-width 44 px add-to-cart CTA that flashes a check + «اضافه شد» and
  opens the mini-cart. Unavailable products dim the image and show a disabled «ناموجود»
  button. `/wishlist` reuses the same card with its remove/add actions, and skeletons match
  the new structure.
- Phase 11 (hero slider): the home hero is a multi-slide carousel (`site/shop/shop-home.js`
  `ShopHome.mount`). Each slide has a desktop and mobile image, its own «شروع خرید» button
  label and destination link, and an enabled flag; the manager adds, edits, deletes,
  toggles and reorders slides in Settings → «اسلایدهای هیرو فروشگاه», along with the
  autoplay interval (0–60 s, 0 = off, default 5). The storefront shows previous/next
  arrows, pagination dots, RTL keyboard arrows and touch swipe; autoplay pauses on hover,
  focus, touch and hidden tabs and is disabled under `prefers-reduced-motion`. The first
  slide loads eager/high priority and later slides hydrate lazily. One slide hides the
  controls; no enabled slides falls back to the branded logo. Backed by
  `migrations/015_storefront_hero_slides.sql` (+ `_down.sql`, mirrored in `setup.sql`).
- Phase 12 (smart search suggestions): the header search shows a live dropdown of
  matching products from two characters, debounced 200 ms, from
  `storefront_search_suggest` — matching product name, brand, category names and short
  description with Persian/Arabic folding and typo tolerance. Each row has the
  thumbnail, highlighted name, brand, current price, compare-at price and discount,
  plus «ناموجود» when needed (unavailable products are hidden while anything in stock
  matches). A «مشاهدهٔ همهٔ نتایج» row opens `/shop?q=…`; there is a clear empty state.
  Keyboard navigation (arrows, Enter, Escape/Tab), touch and click selection, and a
  combobox/listbox ARIA pattern are implemented in `site/shop/shop-search.js`. The
  results page uses the same haystack/token matcher. Backed by
  `migrations/016_storefront_search_suggest.sql` (+ `_down.sql`, mirrored in
  `setup.sql`).
- Phase 13 (mobile cart UI fix): the header cart icon rule was a global `.shop-cart` class
  that also matched the `/cart` wrapper and collapsed the whole cart grid into a 44×44 px box
  (zero-width product column, overlapping cards/summary). The icon rule is now scoped to
  `.shop-actions .shop-cart` and `#cart-root .shop-cart` resets its own sizing. At ≤ 1099 px
  each line is a two-row area grid: thumbnail, name/variant/unit price wrapping freely, an
  in-flow 44 px remove button, and below a hairline a wrapping control row (`44×44` stepper +
  line total, wrapped in `.shop-cart__foot`). The order summary/checkout is sticky above the
  tab bar at ≤ 600 px and a sticky side column at ≥ 900 px. Desktop ≥ 1100 px is unchanged
  (`.shop-cart__foot { display: contents }` keeps the 5-column row + 340 px summary).
- Publish from Manager: product form → «فروشگاه» (visibility, ASCII slug, descriptions,
  compare-at price, gallery, categories); Settings → «اسلایدهای هیرو فروشگاه» (slides +
  autoplay interval), «دسته‌بندی‌های فروشگاه» (name, slug, thumbnail — falls back to a
  product photo) and «پرداخت فروشگاه»; the brand screen → «صفحه فروشگاه» (slug/description).
  `storefront_visible` defaults to **false**.
- Phase 14 (trust & legal pages, e-Namad): `/contact`, `/terms`, `/privacy` and
  `/shipping-returns` are indexable storefront shells with `.shop-prose` prose cards,
  breadcrumbs and one `<h1>`. **All business facts live in `site/shop/shop-config.js`**
  (`window.ShopConfig`); `shop-chrome.js` renders the shared footer from it (links, contact
  block, `#enamad-slot`, optional «ثبت شکایت»). Each shell also keeps a pre-rendered static
  footer fallback between `<!-- shop-footer:start -->` / `<!-- shop-footer:end -->` for
  crawlers/no-JS; regenerate it with `node tools/sync-shop-footer.mjs` after editing
  `shop-config.js`. `tests/storefront-trust.test.js` checks the four pages, footer links,
  JSON‑LD values and that the static copies match `ShopConfig`.
  - **To edit contact data:** edit `site/shop/shop-config.js` only, run
    `node tools/sync-shop-footer.mjs`, and fix any static facts in `site/contact.html`
    (and the seller block in `site/terms.html` + the JSON‑LD on `/contact`) that
    `node tests/storefront-trust.test.js` reports as out of sync; commit and push to `main`.
  - **To paste the e-Namad seal:** put the snippet issued by the e-Namad service in
    `ShopConfig.enamadHtml` (only one `<a>` wrapping one `<img>` is accepted; scripts,
    event handlers and non-http(s) URLs are dropped, other attributes are ignored). The
    footer renders it inside `#enamad-slot`. **To show the complaint link**, paste its URL
    into `ShopConfig.complaintUrl` (a non-empty http(s) URL; «ثبت شکایت» appears only then).
    Run `node tools/sync-shop-footer.mjs`, commit and push to `main` (Vercel deploys the
    static site; the footer also renders the new snippet at runtime).
  - `storefront-sitemap` lists the four pages; `robots.txt` allows them and `sw.js` is
    unchanged. The checkout review step links `/terms` and `/shipping-returns` next to the
    pay button.
- **Checkout/cart fixes (Phase 1)**: `/cart` flags a variant product with no variant and opens
  an accessible in-place variant picker; checkout applies the same guard. `/cart` and the
  mini-cart show goods subtotal only with the deferred-shipping hint. Checkout review lines
  show one wrapping price block with mobile overflow guards. `/terms` is readable in an
  accessible modal backed by `site/shop/shop-terms.js`.
- **Shipping methods (Phase 2, `migrations/017_shipping_method.sql` + down)**: checkout
  offers post (adds `post_fee`) and Alopeyk pay-on-delivery for Tehran (`alopeyk_cities`
  setting, default `["تهران"]`, `[]` disables it; the single availability switch — no
  separate `alopeyk_enabled`/`alopeyk_note` keys). `storefront_place_order` takes
  `p_shipping_method` (12th arg, default `'post'`), maps `alopeyk` to
  `orders.shipping_method = 'courier'` and `shipping_fee = 0` (courier collects its fee, so
  it never enters total/payout/profit). The checkout selector degrades safely to post-only
  when `storefront_settings()` lacks `alopeyk_cities`.
- **Phantom stock / backorder (Phase 3, `migrations/018_storefront_phantom_stock.sql` +
  down)**: `products.phantom_stock` and `product_variants.phantom_stock` (int >= 0) are the
  extra units the storefront may pre-sell; real `stock` stays physical and never negative.
  Storefront sellable = `stock + phantom_stock`. Order lines snapshot `backorder_qty`:
  `real_part = min(qty, stock)` is decremented through `apply_stock_delta`, the remainder
  from `phantom_stock` under `for update` row locks. `allow_negative_stock` remains
  manager-only. Cancel/30-min expiry/manual cancel (and admin edit/delete/restore) restore
  both parts symmetrically. `storefront_check_backorder(p_items)` returns only per-line
  `{product_id, variant_id, backorder_qty}`; public payloads expose only the sellable total
  in `stock` and never the split. Manager product/variant forms edit «موجودی کاذب
  (پیش‌فروش)» with the receive-stock help rule, list/detail and inventory show real +
  phantom separately, backorder orders show the badge «شامل کالای پیش‌فروش / موجود نیست در
  انبار» with quantities, and the new-order Telegram/invoice adds a pre-order line.
  Checkout step 2 shows the required notice (verbatim single/plural sentences + affected
  items) above the confirm button; order summary, success and order pages repeat it; with
  Alopeyk it adds the delay notice and softens the Alopeyk same-day copy.
- **Home layout (Phase 4, `migrations/019_storefront_home_sections.sql` + down)**:
  `storefront_home()` returns 16 `products` plus up to 12 `discounted` (compare_at > price)
  and 12 `newest` (created_at desc). One call feeds the ordered sections: delivery strip
  «ارسال فوری تهران، پست دیگر شهرها», hero, brands (2x2 mobile / one logo row desktop),
  discounted snap row (desktop arrows), categories (2x2 mobile / one row desktop; the
  button opens the existing `/shop#shop-categories` rail), newest snap row, all products
  (2 columns mobile / 4 desktop, 16 cards), FAQ, footer. Empty sections hide; section
  skeletons reserve geometry; pre-019 payloads fall back client-side.
- **FAQ + footer (Phase 5)**: `site/shop/shop-faq.js` builds 10 answers from
  `ShopConfig` (`shippingDays`, `returnDays`, `refundDays`, `paymentHoldMinutes: 30`,
  `preorderExtraDays: 2`, contact fields) using only approved published facts; the home
  shows the first 6 + «مشاهده همه سوالات» and `/faq` shows all 10 (with FAQPage JSON-LD).
  The shared footer (`shop-chrome.js`) is a mobile-first redesign: brand card, contact
  cards (both `tel:` phones, Instagram, address, hours, DM button), 2-column 44px link
  groups including `/faq`, centred trust row (`#enamad-slot` + optional complaint link),
  bottom bar and safe-area padding; desktop uses 4 columns. All 16 shells have the static
  fallback synced with `node tools/sync-shop-footer.mjs`; header/drawer FAQ links point to
  `/faq`. `/shipping-returns` and `/terms` include the factual Alopeyk line. Service worker
  cache is `dium-v32`.

---

## 5. Install as an app (PWA)

- **Android / Chrome:** open the site → menu → *Add to Home screen* / *Install app*.
- **Windows / Edge or Chrome:** address-bar *Install* icon → *Install*.
- The service worker caches the static shell: after the first visit the app opens **offline**
  (data needs a connection; Supabase API calls are never cached).

---

## 6. Verify the money rules

Open `tests.html` in a browser. It runs every worked example from the specification (the money
cases of section 2, the rounding regressions, the error case and the number-parsing cases of
5.14, plus the mixed-payment cases OWNER/M1–M9, error cases, a 5,000-combo invariant sweep, the
rounding-parity loop, the input-parsing cases and the admin client checks of section ۶) and shows
`PASS` / `FAIL` for each one.

Run it again after changing anything in `calc.js`.

---

## 7. How the money works (short version)

Per product: `base` (the price the shop sells it to the page) and `hp` (the page's profit per
unit), so `unit_sum = base + hp`. Version 2 has no cost and no shop profit any more — both
partners see exactly the same numbers.

| Field | Formula |
|-------|---------|
| `shipping_fee` | `post_fee` if shipping is `post`, else `0` |
| `shipping_payment_method` | how the shipping fee is paid: `cash` (نقدی/کارت) or `snapp`. New orders choose it separately from the goods method; omitted/old rows follow the goods method (`mixed` → cash) |
| `sub` | `Σ q · unit_sum`, `net = sub − discount` |
| `goods_charge` | `total − shipping_fee` — the goods part of the customer total |
| `shipping_charge` | `shipping_fee` — the shipping part of the customer total |
| Cash goods | `net` charged to the cash/card channel |
| Snapp goods | `roundToStep(net · snapp_multiplier, rounding_step)` charged to Snapp Pay |
| Mixed: Snapp part `S` | entered by the seller, `0 < S < net`, integer ≥ 1 — **the exact amount the customer pays through Snapp Pay for the goods** (never multiplied) |
| Mixed: Snapp fee | `snapp_fee = max(0, snappRound(S) − S)` (exact integer math, §3 of the mixed-payment prompt); **the customer pays it in cash**. Tiny `S` with `snappRound(S) < S` clamps the fee to 0 with a non-blocking warning |
| Shipping via Snapp | `shipping_snapp_charge = shipping_fee`; otherwise `0`. The shipping fee is **never multiplied** |
| Customer total | `goods_charge + shipping_charge` |
| `snapp_charge` | goods Snapp + shipping Snapp |
| `cash_charge` | goods cash + Snapp fee + shipping cash |
| Mixed customer total | `snapp_charge + cash_charge = net + shipping_fee + snapp_fee` |
| `payout` (entitlements) | `net + shipping_fee` (same as a cash sale) |
| Snapp deposit to the SHOP | goods Snapp deposit + shipping Snapp: `0` (all cash), `net + shipping_fee` (all Snapp), `S − snapp_fee` + shipping Snapp (mixed) |
| `owe` (shop's entitlement) | `Σ q · base − shop_discount + shipping_fee` — displayed «سهم مغازه»; NOT a transfer from the page |
| `h_share` | `Σ q · hp − page_discount` |

Discount bearer: `helia` (پیج) → the page pays all of it, `mahdi` (مغازه) → the shop pays all of
it, `split` → half each. Invariants, for **every** method: `owe + h_share == payout`,
`snapp_charge + cash_charge == total`, `snapp_deposit + cash_charge == payout`,
`goods_charge + shipping_charge == total`; for mixed additionally
`snapp_charge == snapp_part + shipping_snapp_charge`,
`snapp_deposit == snapp_part − snapp_fee + shipping_snapp_charge`,
`total == payout + snapp_fee`.

The split labels are shown everywhere: new-order summary, order card, admin edit, invoice,
Telegram, CSV and reports. Cash sums count only `cash_charge` (goods cash + fee + cash
shipping); Snapp sums count only `snapp_charge` (goods Snapp + Snapp shipping), so nothing is
double-counted.

Everything is recomputed **on the server** inside `create_order`; the client numbers are never trusted.

### The two accounts (v6/v7): Snap Pay settles to the SHOP

Snap Pay **always** settles the customer's Snapp payment into the **shop's** account; the
cash/card part is received by the page. The money therefore lives in two accounts that are
never netted (no combined cell, no net balance anywhere):

- **طلب پیج از مغازه** — `page_claim`, the page's profit share inside the Snap-paid goods
  money: `shipSnap = shipping_fee` if the shipping is paid via Snapp else `0`;
  `net = (owe − shipping_fee) + h_share`; `goodsSnap = snapp_deposit − shipSnap`;
  `page_claim = min(goodsSnap, round_half_up(h_share · goodsSnap / net))` (and `0` when
  `net ≤ 0`, `h_share ≤ 0` or `goodsSnap ≤ 0`). It is collectable only while the order is
  `paid / settled / shipped / delivered`.
- **بدهی پیج به مغازه** — `page_debt = owe − snapp_deposit + page_claim`: the shop's share
  sitting in the page's cash/card receipts (always `≥ 0`).

Both are **derived per order** (`Calc.pageSplit` in `calc.js`, mirrored by the SQL functions
`order_page_claim` / `order_page_debt` from migration 013) — nothing extra is stored per
order, and all stored money values keep their v5 meanings. The Accounts tab has a
«طلب پیج از مغازه» card where the page records the receipts when the shop pays the claim
back — full or partial, FIFO or manual per-invoice allocation, with history and void.

### Status flow

```
new ───────────────► paid ──► settled ──► shipped ──► delivered
awaiting_snapp ─────► paid       │
        └──────────► cancelled ◄─┘ (from new / awaiting_snapp / paid / settled)
```

- Cash-only orders start at `new` or `paid` (chosen when creating); any order with a Snapp
  portion — Snapp/mixed goods, or cash goods with the shipping paid via Snapp — starts at
  `awaiting_snapp`.
- A **post** order can be marked `shipped` **without** a tracking code; the code may arrive days
  later and is then saved from the order card, from Accounts («ثبت کد») or from the ship dialog.
  Orders waiting for their code are marked «منتظر کد رهگیری».
- Cancelling removes the order from reports (shipped/delivered orders cannot be cancelled).

---

## 8. Screens

| Tab | What it does |
|-----|--------------|
| **محصولات** | Live prices (cash + Snapp), availability pill, search, «عدم موجودی» / «موجود شد» (shop only, existing orders untouched), products are archived, never deleted, CSV export. Shop edits name, «قیمت از مغازه» and «سود پیج», adds products and runs a bulk price update (% or fixed) on the shop price. Page edits only «سود پیج». **Admin** additionally sees «ویرایش کامل» (name, base price, hp, available, archived in one form) and «حذف کامل محصول» (typed-«حذف» confirm showing how many orders reference it; old orders keep their snapshots). |
| **سفارش جدید** | Product picker + quantities (an unavailable product blocks the save until it is removed), customer/phone/address/10-digit postal code, shipping, **goods payment** (cash / Snapp / mixed «ترکیبی» with a Snapp-part amount + ۲۵٪/۵۰٪/۷۵٪ helper chips) and **shipping payment** (نقدی/کارت or Snapp; follows the goods method until changed), Snapp multiplier override, discount + bearer, live summary with `پرداخت هزینه کالا` and `پرداخت هزینه ارسال` plus channel receipts. For mixed the label reads «مبلغ اسنپ‌پی مشتری (تومان)»: what the customer pays via Snapp for the goods; the fee is shown inside the cash row («شامل کارمزد اسنپ‌پی») and «واریزی اسنپ‌پی به مغازه» shows what Snapp settles. |
| **سفارش‌ها** | Pinned first then newest; search (name/phone/postal/product/tracking), filters (status, payment incl. «ترکیبی», shipping, pinned, «بدون کد رهگیری»), editable tracking code, status buttons (shipping works without a code), «ویرایش اطلاعات» for customer data only, «فاکتور در تلگرام من», pin + reason, CSV export (with `shipping_payment`, `snapp_part`, `snapp_charge`, `cash_charge`, `snapp_fee`, `snapp_deposit`, `goods_charge`, `shipping_charge`, the per-channel goods/shipping parts and the new `page_claim` / `page_debt` / `page_claim_received` columns), a second «خروجی دریافتی‌ها (CSV)» button exporting the page-claim receipts ledger, and «ایمپورت لیست پست» (section 8.1). **Admin** additionally sees «ویرایش کامل» (full-screen modal: customer fields, all 7 statuses, tracking, shipping/payment with live summary, discount + bearer, the order's own settings snapshot, editable line list) and «حذف سفارش» (typed-«حذف» confirm; the card disappears, realtime removes it elsewhere). |
| **حساب‌ها** | At the top the «طلب پیج از مغازه» card (page/admin): «جمع طلب / دریافت‌شده / مانده» stats, an info line for awaiting-Snapp claims that are not collectable yet, filter tabs «مانده‌دار / تسویه‌شده / همه», one row per invoice with claim / received / remaining + progress bar, «دریافت…» (automatic FIFO oldest-first, or manual per-invoice allocation with exact-sum validation) and «جزئیات» (receipt history with void); a «نیاز به بررسی» section flags mismatches (over-received after an admin edit, allocations on a no-longer-eligible order). The buckets below: «پول هنوز نرسیده» (`new`), «در انتظار تسویه اسنپ‌پی» (`awaiting_snapp`, sums and rows by Snapp deposit — goods Snapp deposit + Snapp shipping; rows with a cash part show the full breakdown), «بدهی پیج به مغازه» (paid orders with `page_debt > 0`, plus a sub-list of clean rows with an «آماده ارسال» shortcut), (shop only) «آماده ارسال» (`settled`) and «منتظر کد رهگیری»; per-row and bulk "mark as …" buttons, checkbox selection survives a live refresh, stale-money warning pills with a pin shortcut. |
| **گزارش‌ها** | Today / 7d / 30d / all / custom range: counts, sales, «سهم پیج», «سهم مغازه», top-5 products, cash vs Snapp vs split counts with money split strictly by channel (`cashSum = Σ cash_charge`, `snappSum = Σ snapp_charge`, counts include any order with that channel), post vs courier, shipping-paid-via-Snapp count, discounts by bearer — the same for both partners. |
| **تنظیمات** | `post_fee`, `snapp_multiplier`, `rounding_step` (new orders only, each order snapshots the values it used), the «اعلان‌ها» card (Telegram link + phone notifications, plus the admin-only shared «حالت تست (بی‌صدا)» which drops the automatic partner/channel/push notifications while you try features — your own «اعلان آزمایشی» and invoice still work), **the admin-only «تاریخچه تغییرات ادمین» card** (latest 100 audit rows with a «بازگردانی» button on deletions), and the backup reminder. |

**Roles.** Version 2 has no secret numbers any more: both partners see `base`, `hp`, totals,
`owe` and `h_share`. What the database still enforces through **RLS** (not only the UI): only the
shop changes product names, `base_price`, availability and archives; only the page changes `hp`;
every money/status write goes through a `security definer` RPC; and a user without a `profiles`
row cannot read anything or call any RPC.

### 8.0 Admin powers («ادمین» only, enforced in the database)

Only the `admin` role (`public.is_admin()`) can edit or delete. Page and store users never see
the buttons, and calling the RPCs as them fails with «دسترسی غیرمجاز».

- **Orders:** «ویرایش کامل» edits customer data, shipping/payment/`S`, discount + bearer,
  tracking, any of the 7 statuses (bypassing the normal flow, logged as «تغییر توسط ادمین»),
  the three settings snapshots and the full line list (price snapshots per line, archived or
  unavailable products allowed). All money is recomputed server-side through `order_amounts`;
  the other partners get an `order_edited` notification. «حذف سفارش» is a **hard delete**
  (typed-«حذف» confirm): the only remaining copy is the audit row, which powers «بازگردانی».
- **Products:** «ویرایش کامل» changes name, base price, hp, available and archived in one call;
  «حذف کامل محصول» hard-deletes (typed-«حذف» confirm, shows how many orders reference it).
  Old orders keep their snapshots and stay readable.
- **Audit log:** every admin RPC writes one `audit_log` row in the same transaction (`before` /
  `after` snapshots). Settings → «تاریخچه تغییرات ادمین» lists the latest 100 with a short
  field diff; deletions offer «بازگردانی», which re-inserts the row with its original id
  (a second restore fails). Deletion is otherwise **permanent**.
- **Notifications:** `order_edited` («✏️ فاکتور … توسط ادمین ویرایش شد» + changed fields, max 6),
  `order_deleted` («🗑 سفارش … توسط ادمین حذف شد», channel post edited from the payload) and
  `product_deleted` («🗑 محصول … حذف شد»). Recipients: all linked partners except the actor —
  with one exception (8.1): **a new invoice (`order_created`) is also sent to its creator**,
  so it reaches every linked user (creator, other partner and admin; an admin «بازگردانی» of a
  deleted order re-emits `order_created`, so the restoring admin gets the invoice DM too).
  All other events still skip the actor, and Web Push always skips the actor.
  Test mode («حالت تست») is respected for all of them, including the creator's self-copy.
  Push texts stay lock-screen safe (names only, no amounts).

### 8.1 Importing a post-office list («ایمپورت لیست پست»)

On the **سفارش‌ها** tab (both partners) the «ایمپورت لیست پست» button opens the import dialog.

1. Choose one or more post-office PDFs (the text layer is required — a photo/scanned PDF
   yields nothing). pdf.js is served from `lib/pdfjs/`, already in the repo.
2. Every row with a 24-digit barcode is read (recipient, city, weight) and matched to the
   post orders: green = clear winner (auto-selected), yellow = ambiguous (pick one of the
   top-5 candidates), red = no candidate (assign manually from the full list). Reversed
   visual order and the `لا/ال` letter swap are handled automatically.
3. Review the table: a row whose order already has a tracking code only overwrites it when
   its «جایگزین شود» toggle is on (default off); a barcode that already belongs to another
   order blocks that row. Optionally tick «همزمان وضعیت سفارش‌های "آماده ارسال" را
   "ارسال‌شده" کن».
4. «ثبت» writes the codes through `bulk_set_tracking` in 200-row chunks and shows how many
   were updated / skipped and why. Nothing is written before you press it.

Requires migration `004_bulk_set_tracking.sql` (section 12). No data ever leaves the browser.

---

### 8.2 Brands (برند)

A product name is the name **without** the brand; the brand is its own record
(`public.brands`) and every product may point at one (`products.brand_id`, optional —
a product without a brand shows as «بدون برند»). Wherever one line is needed the app
prints «{نام} {برند}», brand last, the shop's own convention («کانسیلر شارلوت»); inside
cards and lists the brand is a small muted caption instead.

* **محصولات** — brand caption on every tile, a horizontally scrollable brand filter
  (همه برندها / each brand / بدون برند) with counts, search across name **and** brand,
  a «برند» sort (Persian collation, brand then name) and a brand field in the product
  form with autocomplete, «افزودن برند جدید» inline and an explicit «بدون برند» state.
* **انبار** — rows grouped under collapsible brand headers with subtotals (units, value
  at cost, value at sale); «گروه‌بندی بر اساس برند» turns that off. Stocktake can be
  filtered by brand so one shelf is counted at a time.
* **سفارش جدید** — the picker has brand chips and searches brand and name; cart lines
  read «{نام} {برند} / {نوع}».
* **سفارش‌ها / مرجوعی‌ها / فاکتور تلگرام / صفحه پیگیری** — the same combined text.
* **حسابداری** — a «گزارش برند» card (sales, cost of goods, gross profit, margin %,
  units, share of profit, stock value at cost, low-stock count) with a profit-by-brand
  chart and CSV, plus a «برند» column in the product reports and in every product CSV.
* **مدیریت برندها** (from تنظیمات and محصولات; ⌘K/Ctrl+K finds brands too) — the brand
  list with product counts, rename, merge, archive and a guarded delete, and a guided
  cleanup: it suggests candidate brands from the most frequent leading/trailing word
  groups of the unbranded names (e.g. «شارلوت» in several products), pre-selects the
  matching products, previews the new names, and with «حذف نام برند از نام محصول» on
  strips the brand out of each name. Nothing changes before you confirm, and one
  «بازگردانی آخرین تغییر» undoes the whole batch from the audit log.

Order lines are **snapshots**: a new order stores `brand_id` + `brand` (text) next to the
name, and reports/invoices read the snapshot, so renaming or archiving a brand never
rewrites history. Lines captured before this feature carry `legacy_name = true` and keep
exactly the text they were stored with — an old invoice or report never changes, and the
migration asserts that (section 13).

RPCs (member-only, all audited): `save_brand`, `archive_brand`, `merge_brands`,
`delete_brand`, `set_products_brand`, `undo_brand_batch`, `report_brands`.
`save_product` gained `p_brand_id` (null means *keep*, so the availability/archive
toggles can never wipe a brand) and `p_clear_brand` for an explicit removal.

The normalization behind every brand comparison (`public.brand_name_key`, mirrored in
`brands.js`) is: NFKC, lower case, Arabic yeh/kaf → Persian, ZWNJ/ZWJ, tatweel, harakat
and all whitespace removed, Persian/Arabic digits folded to ASCII — so «شارلوت», «شارلوت »
and «شار‌لوت» collide.

### 8.3 Fast inventory (انبار, Phase 4)

The inventory tab is a compact row table instead of one card per product: sticky toolbar (search,
filter chips, grouping toggle, «دریافت کالا», «افزودن انواع», «ابزار قیمت»), sticky column header,
and rows that render in 40-row frames so the first row appears before the full list (the Phase 4
fixture is 40 products / 300 variants, including one 44-variant product). Token search folds
Persian/Arabic letters, digits and ZWNJ and matches words in any order. Arrow Up/Down/Enter move
between rows, and pasting a column of numbers into the first cell fills the rows below it.

Edits are buffered, not saved per keystroke: stock +/- and the cost/sale fields mark rows dirty and
show one sticky save bar («N ردیف تغییر ذخیره‌نشده») with «ذخیره تغییرات» / «لغو تغییرات». Saving
sends only real changes, in one batch: `adjust_stock_batch(jsonb)` for stock and chunked
`update_prices(jsonb)` items for price fields; the response is applied in place (no catalog reload,
no full repaint) and the derived margin/value, totals and brand summaries update. Navigation and
closing the tab are guarded while changes are unsaved.

Other tools on the same screen:

* **دریافت کالا** — pick a product, enter quantities in the variant matrix (or one simple row), and
  receive them through `adjust_stock_batch` with kind `in` and note «ورود کالا»; phantom stock is
  untouched.
* **افزودن انواع** — paste/create many variants (`نام | قیمت فروش | قیمت خرید | موجودی اولیه |
  موجودی کاذب`) through `add_variants_batch`; the RPC refuses to convert a simple product that still
  has real/phantom stock (the existing-stock guard) and keeps the whole batch atomic.
* **ابزار قیمت** — bulk set/percent/amount changes with a preview and an undo item; applying writes
  `update_prices` in 300-item chunks and the toast offers «واگرد» restoring the exact previous values
  (including a variant's inherited `null`).
* **انبارگردانی** — reuses the same dirty model: only counted rows that differ become
  `stocktake_items` rows, with the usual movement kind `stocktake`.

Real stock only feeds warehouse/accounting/report numbers; phantom stock is always shown separately
as «پیش‌فروش: N» and never added. Grouping by brand, archived rows, low-stock threshold, margin and
inventory value are preserved. Migration `022_inventory_bulk.sql` adds the two batch RPCs
(`adjust_stock_batch`, `add_variants_batch`); the frontend falls back to the single-row RPCs if the
migration is not applied yet.

### 8.4 Storefront fixes and variant/gallery UX (Phases 1–2b)

* **Terms link**: the in-label «قوانین و شرایط خرید» is a real button that opens the `/terms` modal;
  it never toggles the checkbox, and accepting ticks it and returns focus to it.
* **No stock numbers to customers**: public RPC payloads expose booleans (`available`, `in_stock`)
  only; `storefront_check_backorder` is `{product_id, variant_id, backorder:true}`; order summaries
  carry boolean `backorder`. The per-line cap comes from `max_qty_per_line` (default 10) and any
  over-cap/race-time shortage returns one number-free sentence:
  «این تعداد از «نام محصول» در حال حاضر قابل سفارش نیست.» The pre-order notice shows only the
  customer's own ordered quantity.
* **Variant pickers** are native `<select>`s everywhere (PDP, inline cart picker, quick-add, wishlist):
  full-width, ≥44 px, RTL, labelled «انتخاب نوع» or «انتخاب سایز» when every option name contains
  ml/oz/میلی, disabled placeholder «انتخاب کنید…», unavailable options disabled with « — ناموجود».
* **PDP gallery**: mobile 4:5 hero (desktop 1:1), `object-fit: contain` on a soft ground, eager/high
  priority first image + preload, one scroll-snap thumbnail row, RTL-aware arrows (hidden with one
  image), swipe, keyboard ←/→, counter «۲ از ۵», lightbox and variant `swatch_image` sync.

Migrations: `020_inventory_price_save.sql` (partial per-field price saves),
`021_storefront_hide_stock.sql` (boolean public payloads + `max_qty_per_line` + race-safe generic
errors), `022_inventory_bulk.sql` (batch inventory).

## 9. Assumptions (decisions taken where the spec was open)

1. **Order lines are stored once** in `orders.items` as `{product_id, name, qty, base, hp}` — there is
   no separate private table any more, so both partners read exactly the same numbers.
2. **No `UPDATE`/`DELETE` policies on `orders`, `products`, `profiles`.**
   Every write goes through a `security definer` RPC, so validation and history stay atomic.
3. **Cancellation** is allowed only from `new`, `awaiting_snapp`, `paid`, `settled`.
   Shipped/delivered orders are terminal — pin the order to follow up instead (the error message says so).
4. **Classic scripts, not ES modules** (`<script src>` instead of `type="module"`) so `tests.html`
   also works when opened directly from disk (`file://`), where module imports are blocked by CORS.
5. **Accounts buckets**: «پول هنوز نرسیده» (`new`), «در انتظار تسویه اسنپ‌پی», «بدهی پیج به مغازه»,
   «آماده ارسال» (shop only, `settled`) and «منتظر کد رهگیری`; they are plain filters over `status`.
6. **Bulk price update** applies to `base_price`: percent → `round(base · (1 + v/100))`,
   fixed → `round(base + v)`; negative results clamp to `0`. The SQL RPC applies the same rounding.
7. **Report ranges are computed in the viewer's local timezone** (Today/7/30/custom are local dates).
8. **CSV export** contains *all* orders (cancelled included), UTF-8 with BOM for Excel, and is
   identical for both partners (no private columns).
9. **Accounts buttons**: «پول رسید» sets `paid` (from `new` or `awaiting_snapp`), «تسویه شد» sets
   `settled` (from `paid`), «ارسال» opens the ship dialog, «ثبت کد» saves a tracking code. Orders can
   be selected individually before a bulk action, and the selection survives a live refresh.
10. **Availability** is a blocker, not a warning: an unavailable product cannot be picked in a new
    order, and a line that goes unavailable while it is in the cart disables the save button until
    it is removed.
11. **Realtime + polling**: `orders`, `products` and `settings` are subscribed over Supabase Realtime
    (600 ms debounce) with a 45-second polling fallback; the service worker never caches API calls,
    so data is always network-first.
12. **Products are archived, never deleted**, so old orders keep valid product names.
13. **Pinning, status changes and tracking edits are allowed for both partners** (the spec restricts
    nothing here).
14. **Users are created manually** in the Supabase dashboard (admin + page; the store slot
    stays empty until needed) and their `profiles` row is inserted by
    hand — the app never signs people up.
15. **Mixed payment**: the Snapp part `S` is defined on the cash-equivalent goods value
    after discount and equals exactly what Snapp Pay deposits to the shop's account.
16. **Mixed payment**: shipping is always paid in the cash part and is never multiplied
    (consistent with pure Snapp orders).
17. **Mixed payment**: the cash part is treated as received at creation; mixed orders start
    as `awaiting_snapp` and only the Snapp part is outstanding (no per-part status tracking).
18. **Mixed payment**: `0 < S < net` is enforced, never clamped — if the cart or discount
    changes so that `S ≥ net`, the form blocks saving until `S` is fixed.
19. **Mixed payment**: `p_status` is ignored for mixed (forced `awaiting_snapp`), exactly
    like `snapp` today — which also ignores it rather than requiring null.
20. **Mixed payment**: a null discount bearer computes as `helia`, matching what the
    validator already accepts; the frontend never sends null.
21. **Mixed payment (follow-up)**: the Snapp part is the customer's exact Snapp charge;
    the fee is clamped to 0 (with a warning) when `snappRound(S) < S` for tiny parts.
22. **Admin edits** keep the order's own settings snapshot unless overridden; the one
    exception is switching a courier order to post with no `shipping_fee` override, which
    falls back to the current global `post_fee` (the courier row stores no post snapshot).
23. **Admin status override** bypasses the normal flow and is logged in `status_history`
    with the note «تغییر توسط ادمین»; payment-method changes keep the current status
    unless the admin passes one explicitly.
24. **Deleted channel posts** show the customer line plus «🗑 این سفارش حذف شد» (the full
    original text is unavailable — the row is gone — so only the customer line is kept).
25. **Snap Pay settles to the shop** (v6/v7): `owe` is the shop's entitlement («سهم مغازه»),
    never a transfer from the page; the page's claim («طلب پیج از مغازه») and the shop's
    share inside the page's cash receipts («بدهی پیج به مغازه») are **derived per order**
    (never stored) and the two accounts are never netted. The claim is collectable only in
    `paid/settled/shipped/delivered`.
26. **Page-claim receipts** (migration 013) are recorded by the page or the admin only —
    the shop is read-only. Old orders get no receipts and start fully «مانده‌دار» (no
    backfill); a receipt's allocations always sum exactly to the receipt amount (deferred
    trigger); the split is proportional (section 7) as the single rule everywhere; and an
    order with allocations cannot be deleted until its receipt is voided.

## 9.1 Display names

Internal identifiers never change, but every string a user can read uses the new display names:

| Internal (never changes) | Displayed |
|---|---|
| role `helia` | **پیج** (page) |
| role `mahdi` | **مغازه** (shop) |
| role `admin` | **ادمین** (admin) |

They come from `UI.PARTY_LABEL` / `UI.partyLabel(role)` in `ui.js` (re-exported as `ROLE_LABEL` in
`app.js`), and `UI.BEARER_LABEL` for the discount bearer (`helia` → پیج, `mahdi` → مغازه,
`split` → نصف‌نصف). CSV headers use `owe_to_shop`, `page_share`, `shop_discount`, `page_discount`.
The words «مهدی» and «هلیا» never appear in UI text, toasts, confirmations, CSV headers or the
manifest.

---

## 10. Notifications (outbox + `notify`)

Every change to an order or a product is written to the `outbox` table **by the database**
(triggers created in `migrations/003_notifications.sql`), and the `notify` Edge Function wakes up,
claims a batch atomically (`claim_outbox`), and sends: a Telegram DM to the *other* partner (8.1:
a new invoice `order_created` also goes to its creator — every other event still skips the actor,
and Web Push always skips the actor), one
message per order in the private channel (created once, **edited** when the tracking code changes
or the order is cancelled), plus Web Push (see §9.5, phase 7).

### 10.0 Create the bot and the channel (once)

1. In Telegram talk to **@BotFather** → send `/newbot` → pick a name and a username → copy the
   token (`123456:ABC-…`). Treat it like a password.
2. Create a **private** channel for the two partners and add the bot as an **administrator**
   with the permission to post messages.
3. Get the channel id: post any message in the channel, then open
   `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser and read `chat.id`
   (it looks like `-1001234567890`). Reading Telegram from Iran needs a VPN; the Edge Functions
   run outside Iran and call Telegram without one.
4. Continue with 10.1 (migration) → 10.2 (secrets) → 10.3 (deploy).

### 10.1 Apply migration 003

Dashboard → **SQL Editor** → paste and run `migrations/003_notifications.sql`.
It is idempotent (safe to re-run). A fresh install already has all of this from `setup.sql`.

### 10.2 Secrets

Dashboard → **Edge Functions → Secrets** (or `supabase secrets set NAME=value`):

| Secret | Value |
|---|---|
| `TELEGRAM_BOT_TOKEN` | from @BotFather |
| `TELEGRAM_BOT_USERNAME` | the bot name without `@` |
| `TELEGRAM_CHANNEL_ID` | `-100…` (private channel) |
| `TELEGRAM_WEBHOOK_SECRET` | a random string you invent |
| `WEBHOOK_SECRET` | another random string you invent |
| `APP_URL` | the site **origin only** — `https://diumgirl.ir`, no path, no trailing slash (the functions add `/manager?view=…`) |

### 10.3 Deploy `notify`

```bash
supabase functions deploy notify --no-verify-jwt
```

`--no-verify-jwt` is required: the database calls this function with a secret header
(`x-webhook-secret`) instead of a user token, and the function answers 401 to any other caller.
Dashboard alternative: **Edge Functions → notify → Deploy**.

### 10.4 Point the database at it

SQL Editor:

```sql
insert into app_private.config(key, value) values
  ('notify_url',     'https://<ref>.supabase.co/functions/v1/notify'),
  ('webhook_secret', '<the WEBHOOK_SECRET from 10.2>')
on conflict (key) do update set value = excluded.value;
```

Without this the database skips the wake-up call (you still see a notice in the SQL output) and
only the built-in cron wake-up (every 2 minutes) delivers.

### 10.5 Verify the tracking-added-later flow

1. As **پیج** create an order → the shop gets the invoice DM, the channel shows
   customer, Jalali date, `⏳ هنوز ثبت نشده` and `وضعیت: …` (no button on channel posts).
2. As **مغازه** mark it shipped **without** a code (confirm dialog) → the page is notified
   and the channel message edits its `وضعیت:` line (still no code).
3. Save the tracking code → within seconds the channel message shows `کد رهگیری` in `<code>`
   and the page gets «🚚 کد رهگیری سفارش …». This is an **edit** of the same message, never a
   second one.
4. Change the code → the message updates. Clear it → the `⏳` line returns.
5. Cancel the order → the channel message gains «❌ این سفارش لغو شد».

Telegram is filtered in Iran: reading the bot and the channel needs a VPN, but Edge Functions run
outside Iran and call Telegram normally. If Telegram is unreachable, orders still save — the
`outbox` rows keep `last_error` and are retried on the next wake-up.

### 10.6 Deploy the other functions and connect the accounts

```bash
supabase functions deploy telegram-webhook --no-verify-jwt   # Telegram calls this one
supabase functions deploy send-invoice                        # JWT verification stays ON
supabase functions deploy storefront-receipt --no-verify-jwt  # the public storefront calls this one
```

Then register the webhook once (browser or curl), so Telegram forwards `/start`, `/stop` and
`/help` to your function:

```
https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<ref>.supabase.co/functions/v1/telegram-webhook&secret_token=<TELEGRAM_WEBHOOK_SECRET>
```

**Connect an account:** open تنظیمات → «اعلان‌ها» → «اتصال تلگرام», a Telegram tab opens with a
link, press **Start** there, and the app shows «متصل است». «قطع اتصال» stops the DMs again
(inside Telegram `/stop` does the same). Fill `telegramBotUsername` in `app.js` first.

The invoice button on every order card («فاکتور در تلگرام من») sends the full invoice to your own
Telegram chat; without a link it asks you to connect first.

### 10.7 Web Push (notifications on the phone)

1. Generate the keys once (needs Node.js): `npx web-push generate-vapid-keys`.
2. The **public** key goes into `app.js` (`vapidPublicKey`). The **private** key, the subject
   (`VAPID_SUBJECT=mailto:you@example.com`), `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`,
   `TELEGRAM_CHANNEL_ID`, `TELEGRAM_WEBHOOK_SECRET`, `WEBHOOK_SECRET` and `APP_URL` go into
   **Edge Functions → Secrets** (`supabase secrets set NAME=value` works too).
3. Deploy the test function (JWT verification stays **ON**):
   `supabase functions deploy test-notify`.
4. Open تنظیمات → «اعلان‌ها» → «فعال‌سازی اعلان», then «ارسال اعلان آزمایشی».

Notes:
- **iOS:** pushes only reach the Home Screen app (Share → Add to Home Screen, then open it from
  there); the Settings screen says exactly that when the app is not installed yet.
- Without the VAPID keys `notify` simply skips the push and still sends the Telegram DMs, so the
  app works before you set this up.
- Every notification tap opens the app on the right screen and highlights the order (deep link
  `/manager?view=orders&order=<id>`).

---

## 11. Troubleshooting

| Symptom | Fix |
|---------|-----|
| "ابتدا مقادیر Supabase را در ابتدای فایل app.js تنظیم کنید" | Fill `CONFIG` at the top of `app.js`. |
| "پروفایل شما در سیستم ثبت نشده است" | Insert the row into `profiles` (step 2.4). |
| "ایمیل یا رمز عبور اشتباه است" | Check the user exists under **Authentication → Users**. |
| Changes by the other partner do not appear | Wait ~1 s (debounce) or tap the refresh button; check Realtime is enabled. |
| Old orders changed after editing settings | They should not — each order stores its own `shipping_fee`, `snapp_multiplier`, `rounding_step`. Verify the RPC ran (`setup.sql` re-run). |
| Icons/manifest 404 in production | Everything a page needs must be under `site/`; check `vercel.json` still points `outputDirectory` at `site`. |
| `/setup.sql` or `/AGENTS.md` is downloadable | Only `site/` may be deployed; check `outputDirectory` and that the file is not inside `site/`. |
| Installed app still opens the old `/` | The manifest identity changed: remove the old home-screen icon and «Add to Home Screen» again from `/manager`. |
| No Telegram message after a new order | `notify` deployed with `--no-verify-jwt`? Secrets set? `select * from app_private.config;` must contain `notify_url` and `webhook_secret`. |
| A notification never arrives | `select id, kind, attempts, last_error, created_at from outbox order by id desc limit 10;` — after 5 attempts a row stops being retried, so fix the cause (`last_error`) and run `update outbox set attempts = 0 where id = <id>;`. |
| No phone notification | iOS needs the Home Screen install and permission (10.7); `select user_id, endpoint from push_subscriptions;` must contain your row, and the VAPID secrets must be set. |

---

## 12. Upgrading an existing database

1. **Back up first**: export the orders as CSV from the app («خروجی CSV» in سفارش‌ها). Once
   migration 013 is live, also export the receipts ledger («خروجی دریافتی‌ها (CSV)») — the
   receipts are not part of the orders CSV. For a
   version-1 database also run `select * from product_costs;` and `select * from order_private;`
   in the SQL Editor and save the results — migration 002 drops both tables.
2. In the SQL Editor run, **in this order**, the idempotent migrations:
   `migrations/001_security.sql` →
   `migrations/002_simplify_products.sql` →
   `migrations/003_notifications.sql` →
   `migrations/004_bulk_set_tracking.sql` →
   `migrations/005_fix_bulk_set_tracking.sql` →
   `migrations/006_telegram_pause.sql` →
   `migrations/007_admin_role.sql` → `migrations/008_mixed_payment.sql` →
   `migrations/009_mixed_snapp_charge.sql` → `migrations/010_admin_edit_delete.sql` →
   `migrations/011_split_shipping_payment.sql` → `migrations/012_snap_fee_in_snapp.sql` →
   `migrations/013_page_claims.sql` →
   `migrations/001_brands.sql` (brands as a first-class entity, section 8.2) →
   `migrations/002_storefront_foundation.sql` (storefront sidecars + safe read RPCs) →
   `migrations/003_harden_public_table_grants.sql` (table-grant hardening) →
   `migrations/004_storefront_admin.sql` (Manager storefront writes + search + media bucket) →
   `migrations/005_storefront_product_image.sql` (PDP image fix) →
   `migrations/006_storefront_settings.sql` (public post_fee only) →
   `migrations/007_storefront_checkout.sql` (guest checkout, card-to-card payments, the
   receipt review, the 30-minute hold + expiry cron and the private `order-receipts` bucket) →
   `migrations/008_storefront_discounts.sql` (discount codes: `discount_codes` /
   `order_discounts`, `storefront_check_discount`, the `p_discount_code` argument of
   `storefront_place_order`, atomic use reservation, release on cancel/expiry, and the
   owner's `save_discount_code` / `archive_discount_code` RPCs) →
   `migrations/009_storefront_receipt_bot.sql` (`review_receipt_internal` for the Telegram
   buttons, `audit_write_as`, and the manager's tables joining the `supabase_realtime`
   publication for live updates) →
   `migrations/010_storefront_order_lookup.sql` (`storefront_order_lookup`: track a storefront
   order by name + phone for `/order`) →
   `migrations/011_fix_set_product_categories_primary.sql` →
   `migrations/012_storefront_product_stock.sql` →
   `migrations/013_storefront_brand_slugs.sql` →
   `migrations/014_storefront_hero_category_media.sql` (hero desktop/mobile settings,
   category product-photo fallback + `image_kind`) →
   `migrations/015_storefront_hero_slides.sql` (hero slides table + admin RPCs +
   `storefront_hero_interval` setting + `storefront_home()` `hero_slides`/`hero_interval`,
   carrying the legacy hero settings into a first slide) →
   `migrations/016_storefront_search_suggest.sql` (search folding/typo helpers (revoked
   from clients), `storefront_search_suggest`, and `storefront_search` on the shared
   haystack) ->
   `migrations/017_shipping_method.sql` (Alopeyk/post selector, `alopeyk_cities`, 12-arg
   `storefront_place_order` with `p_shipping_method`, `alopeyk` -> courier with fee 0) ->
   `migrations/018_storefront_phantom_stock.sql` (phantom columns, `backorder_qty`,
   `storefront_check_backorder`, sellable-aware storefront order/cancel/restore and
   sellable-only public payloads) ->
   `migrations/019_storefront_home_sections.sql` (`storefront_home()` discounted/newest and
   16-product list) ->
   `migrations/020_inventory_price_save.sql` (partial per-field `update_prices`: only keys present
   on an item are written, explicit variant null clears the override) ->
   `migrations/021_storefront_hide_stock.sql` (public payloads expose booleans only, boolean
   backorder, `max_qty_per_line` default 10, per-line cap + generic number-free errors, one
   subtransaction for discount/order/stock sidecars) ->
   `migrations/022_inventory_bulk.sql` (`adjust_stock_batch`, `add_variants_batch`, audit +
   movements + existing-stock guard).
   Running one twice changes nothing.
   A fresh database needs none of them: `setup.sql` already contains everything.
   Migration 004 adds the `bulk_set_tracking` RPC (section 8.1); until it is applied the
   «ایمپورت لیست پست» button reports a missing-RPC error and changes nothing.
   Migration 006 adds the shared `telegram_paused` setting («حالت تست»); until it is
   applied the toggle reports an error and notifications behave as before (live).
   Migration 008 adds mixed payment; until it is applied, creating a mixed order fails
   server-side and the new `loadOrders` columns break the orders list — run it before
   pushing the frontend.
   Migration 009 fixes the mixed money model (Snapp part = real charge, new
   `snapp_fee`/`snapp_deposit` columns, backfills legacy mixed rows without touching
   totals) — run it before pushing the frontend, after exporting a CSV backup.
   Migration 010 adds the `audit_log` table and the `admin_*` RPCs; until it is applied
   the admin edit/delete buttons report a missing-RPC error and change nothing.
   Migration 011 adds the separate shipping-payment method (`shipping_payment_method`);
   until it is applied the shipping-payment picker falls back to the goods method.
   Migration 012 moves the mixed Snapp fee inside the Snapp part (v5 model).
   Migration 013 adds the page-claims ledger («طلب پیج از مغازه»: the derived split
   functions, the receipts/allocations tables and the record/void RPCs); until it is
   applied the Accounts tab's «طلب پیج از مغازه» card reports a missing-RPC error and
   shows no receipts — run it before pushing the frontend, after exporting a CSV backup.
   Migration 014 adds the public order-tracking page backend (`track_orders`,
   `normalize_person_name`, `track_attempts`); until it is applied
   `/track` reports a server error — run it before deploying the frontend.
   Migration 015 adds the hero slider (`storefront_hero_slides`, admin hero RPCs,
   `storefront_hero_interval`, and `hero_slides`/`hero_interval` in
   `storefront_home()`); until it is applied the storefront keeps the legacy single
   hero and the manager slide section reports a missing-RPC error — run it before
   deploying the frontend.
   Migration 016 adds smart search suggestions (`storefront_search_suggest`, the
   folding/typo helpers and the shared-haystack `storefront_search`); until it is
   applied the dropdown shows its error row and `/shop?q=` keeps the old name+brand
   matching - run it before deploying the frontend.
   Migration 017 adds shipping method selection (post / Alopeyk Tehran pay-on-delivery,
   `alopeyk_cities` default `["تهران"]`; empty array disables Alopeyk everywhere). Until it
   is applied the checkout hides Alopeyk and falls back to post-only.
   Migration 018 adds phantom stock/backorder (`products.phantom_stock`,
   `product_variants.phantom_stock`, order line `backorder_qty`,
   `storefront_check_backorder`, sellable-aware `storefront_place_order` and symmetric
   cancel/expiry/admin restore). Until it is applied the checkout catches the missing
   `storefront_check_backorder` RPC and simply shows no pre-order notice; manager phantom
   fields are hidden and `save_product`/`save_variant` retry without `p_phantom_stock`.
   Migration 019 extends `storefront_home()` with `discounted`/`newest` and 16 products;
   until it is applied the home falls back to filtering/using the old product list.
   Migration 020 makes `update_prices` patch only the keys present on each item; until it is
   applied, editing one price field of a variant can overwrite the other field — apply it
   before relying on the fast inventory price editor.
   Migration 021 removes stock quantities from all public storefront payloads (booleans +
   boolean backorder), adds `max_qty_per_line` (default 10) and the number-free per-line cap
   error, and wraps discount/order/stock writes in one subtransaction. Until it is applied the
   old numeric-stock payloads remain; the new frontend still works (it ignores numeric stock)
   but customers may see legacy limits and the per-line cap is not enforced server-side.
   Migration 022 adds `adjust_stock_batch` and `add_variants_batch`. Until it is applied the
   inventory screen falls back to sequential `adjust_stock`/`save_variant` calls (safe, but
   not one transaction) and the existing-stock guard only runs in the database after the
   migration; apply it before using bulk receiving/variant creation in production.
   `migrations/001_brands.sql` adds brands as a first-class entity (section 8.2):
   `public.brands`, `products.brand_id`, the brand RPCs and `report_brands`, plus a
   metadata-only backfill of old order lines (`legacy_name = true`, name untouched).
   It never splits a product name and never recalculates money; the owner does the
   name splitting in «مدیریت برندها» after confirming the suggestions.
   `migrations/002–007_storefront_*.sql` add the public storefront (sidecar tables + safe
   read RPCs, table-grant hardening, Manager storefront writes, the public settings RPC and
   guest checkout). Until 007 is applied `/checkout` reports a missing-RPC error and places
   no order; run it before deploying the checkout frontend (after a verified backup).
3. Supabase Dashboard → **Authentication → Providers → Email** → turn **OFF** «Allow new users to
   sign up» (the app has only its hand-created users, section 5.4 of the spec).
4. Set the secrets (10.2), deploy the four functions (10.3, 10.6, 10.7), register the Telegram
   webhook (10.6) and fill `app_private.config` (10.4).
5. Push the new frontend files — Vercel redeploys `site/` on every push to `main`.
   Deploy the site **before** the functions that build links (section 10.2).

**Brands upgrade (section 8.2) — exact owner steps**

1. Export a CSV backup from the app (سفارش‌ها → «خروجی CSV»).
2. In the Supabase SQL Editor run `migrations/001_brands.sql`. It is idempotent and
   ends with a summary query (brands, products with a brand, backfilled lines). It does
   **not** touch any total, stock number or old order line.
3. Deploy the frontend (push; the service worker cache name is bumped, so close and
   reopen the PWA twice to activate the new shell).
4. `supabase functions deploy notify --no-verify-jwt`, then `send-invoice` and
   `test-notify` the same way (run them from a terminal; do not call the test endpoints
   from the app).
5. Open «مدیریت برندها» (تنظیمات or محصولات) and confirm the suggested brands; then
   run the guided cleanup with «حذف نام برند از نام محصول» on. One «بازگردانی آخرین
   تغییر» undoes the whole batch.

**Phases 1–4 upgrade — exact owner steps**

1. Back up: export سفارش‌ها → «خروجی CSV» and keep a database backup/snapshot.
2. In the Supabase SQL Editor run these idempotent files **in order**:
   `migrations/020_inventory_price_save.sql` → `migrations/021_storefront_hide_stock.sql` →
   `migrations/022_inventory_bulk.sql`. Each runs in one transaction and ends with a summary
   query (`020… applied`, `021… applied`, `022… applied`). A fresh `setup.sql` already
   contains all three.
3. Deploy/push `site/` to Vercel (`main` is auto-deployed). The service-worker cache is
   bumped (`dium-v38`); close/reopen the installed PWA twice so the new shell takes over.
   No Edge Function redeploy and no new secret is required for these phases.
4. Verify in Manager:
   * عکس‌ها/سلکت‌ها: on a product with variants the PDP select shows «انتخاب کنید…»/«انتخاب سایز»,
     unavailable options end with « — ناموجود»; the cart line has an inline select; the PDP
     gallery shows thumbnails, arrows, swipe and the counter.
   * No stock numbers: add a product to the cart and open `/checkout`; only availability
     language appears. Set `max_qty_per_line` to 2 in the SQL Editor
     (`select public.set_setting('max_qty_per_line','2');`), try quantity 3 — the server returns
     «این تعداد از «…» در حال حاضر قابل سفارش نیست.» and no order/stock change; restore 10.
   * انبار: edit a price and a stock cell, see the sticky save bar, press «ذخیره تغییرات» —
     one batch write, the row updates in place and the totals/margins refresh; reload and the
     values persist. Test «دریافت کالا» on a variant product, «افزودن انواع» (a product with
     stock must be refused), «ابزار قیمت» + «واگرد», and انبارگردانی on one brand.
5. Roll back individual phases only if needed with
   `migrations/022_inventory_bulk_down.sql`, `021_storefront_hide_stock_down.sql`,
   `020_inventory_price_save_down.sql` (reverse order).

---

## 13. Testing

**Automated**

| Where | What |
|-------|------|
| `tests.html` in a browser | 203 checks: money examples, rounding regressions, number parsing, post-list import fixtures, mixed payment (OWNER/M1–M9, error cases, 5,000-combo sweep, parity loop, `snappDeposit`, input parsing, reports identity), the admin client section ۶ (line-list totals, typed-«حذف» rule, snapshot override), the `pageSplit` section ۷ (T1–T10, shape parity, a seeded 500-combo sweep) and the new inventory section ۱۳ (token search, pasted column, bulk price preview/undo, dirty model, receive matrix, variant lines). |
| `deno test supabase/functions/_shared/` | 23 checks: Jalali date, channel text, invoice (mixed lines with fee, «سهم مغازه», «واریزی اسنپ‌پی (به مغازه)»), merge rule, push payload, the three admin events (`order_edited`, `order_deleted` + deleted channel text, `product_deleted`), the storefront `receipt_submitted` DM/push and the 8.1 recipient selection (`dmRecipients` / `pushRecipients`) and the receipt image decoder (`sniffImageType` / `decodeBase64Image`, magic bytes + the 3 MB cap) and the receipt message/keyboard/`parseReceiptCallback`. |
| `node tools/telegram-smoke.mjs --mock` | 18 checks: the Bot API client (send/edit/delete + missing/unchanged) and `webhook.ts` — `/start`, `/stop`, `/help`, ignore, the receipt **approve/reject buttons** (a linked member reviews, an unlinked chat is denied) and `answerCallbackQuery`. |
| `tests/mixed_payment.sql` in the SQL Editor | OWNER/M1–M9, all error cases, all 13 old examples and a 500-combo invariant sweep against `public.order_amounts` (no login needed; ends with `ALL PASSED`). |
| `tests/admin_edit_delete.sql` in the SQL Editor | Admin RPCs on throw-away rows (rolled back): non-admin block on all 7 RPCs, delivered-order edit (2 cases + invariants), cash → mixed OWNER numbers, unknown-key rejection, delete (audit + `order_deleted` + pending processed), restore (same id, double-restore fails), product delete count + snapshots. Ends with `ALL PASSED`. |
| `tests/page_claims.sql` in the SQL Editor | The «طلب پیج از مغازه» ledger (rolled back): role gate, ineligible orders, partial receipts, FIFO split over two invoices, manual validation (exact sum / over-allocation / duplicates), future date, void + idempotency, `admin_delete_order` guard + restore, over-received mismatch, no outbox events, RLS reads, and a 500-combo sweep asserting the SQL functions return exactly the JS values. Ends with `ALL PASSED`. |
| `tests/track_orders.sql` in the SQL Editor | The public tracking function (rolled back; run AFTER migration 014): phone formats (Persian/Arabic digits, `+98`, `0098`, dashes/spaces), the whole-word name rule (positives incl. ZWNJ/Arabic letters, negatives, one-letter/empty → `invalid`), newest-first, shared phone/different names, the 10-order cap, stage mapping for all 7 statuses, tracking-code rules, history-derived dates, the leak test (exact key set, no forbidden fields), anon privileges, both rate limits and housekeeping. Ends with `ALL PASSED`. |
| SQL harness (`run.js`) | 329 checks: both installation paths, all grants and RLS, the money invariants and the notification RPCs (development only, not shipped). |
| `node tools/run-sql-tests.mjs` | `setup.sql` (twice) + every `tests/*.sql` on **PGlite** (33 checks): the existing money/brand/storefront suites plus Phase 1–4 — `tests/inventory_prices.sql` (partial per-field saves), `tests/inventory_bulk.sql` (batch atomicity, movements, audit, phantom isolation, existing-stock guard), `tests/storefront_hide_stock.sql` (booleans-only payloads, `max_qty_per_line`, generic stock errors + rollback), plus the SQL ↔ JS `brand_name_key` parity table. |
| `node tests/inventory-bulk.test.js` | 54 checks: migration 022/setup/down parity, DB fallbacks, token search, pasted columns, bulk price preview/undo, dirty-row model, receive matrix, variant-line parser, stocktake reuse, screen wiring/CSS, and the 40-product/300-variant fixture (one product has 44 variants). |
| `node tests/inventory-price-save.test.js` | 26 checks: partial `update_prices` parity, `Calc.pricePatch`, the in-place dirty/batch save handler, one sticky save bar and the realtime focus guard. |
| `node tests/storefront-hide-stock.test.js` | 233 checks: public RPC payloads never expose numeric stock/phantom/backorder, all storefront JS avoids stock quantities, `max_qty_per_line` handling and the generic per-line message. |
| `node tests/storefront-variant-select.test.js` | 44 checks: native-select labels/placeholder/disabled unavailable options, 2/44-variant rendering, PDP/cart/quick-add/wishlist wiring, quick dialog focus/Escape and the 390/1280 variant screenshots preset. |
| `node tests/storefront-gallery.test.js` | 32 checks: 1/3/8-image markup, mobile 4:5/desktop 1:1 contain gallery, preload/eager first image, lazy thumbs, arrows/counter/keyboard/swipe, variant image sync and the gallery screenshot preset. |
| `node tools/test-brand-migration.mjs` | The brands migration on a real pre-brand database: loads `f6369cb:setup.sql`, seeds cash/Snapp/mixed orders, a return and a cancelled order, applies `migrations/001_brands.sql`, then asserts every total, the stock, the stock movements and the visible order-line text are byte-identical, and that a second run changes nothing. 17 checks. |
| `node tests/brands.test.js` | 51 pure brand-helper checks (name key, display labels, strip, suggestions, Persian sort, product-form brand plan). |
| `node tests/product-brand.test.js` | 20 checks: the product form's brand payload (`brand_id` / `clear_brand`) reaches `save_product` (register-then-save, new/kept/cleared/changed brand) and `screens.js` never passes the RPC `p_*` names. |
| `node tests/shop-cart.test.js` | 18 checks: guest cart merge/quantity/subtotal/remove/replace + wishlist toggle/remove (localStorage stubs). |
| `node tests/shop-phone.test.js` | 22 checks: the checkout's mobile normalizer (`phoneDigits`/`isValidMobile`) — local `09…`, national `9…`, `+98`, `0098`, Persian/Arabic digits, spaces/dashes; rejects landlines, short and non‑mobile input. |
| `node tests/storefront-stacking.test.js` | Static guard for the storefront stacking contract: `.shop-footer` stacks below `.shop-main` (so fixed/sticky bars are never painted under it), the main fade uses no `transform`, and the phone checkout bar is fixed with safe-area padding (tab bar hidden on `/checkout`). |
| `node tests/storefront-drawer-categories.test.js` | 97 checks: every storefront shell (16) carries the drawer categories section/header/all link/loading note; `shop.js` renders `/category/<slug>` rows with thumbnails or grid fallback, escapes names, marks only the current category, fetches once on first open, and keeps cached content on re-open. |
| `node tests/storefront-product-card.test.js` | 53 checks: the rebuilt card markup (stage/photo/placeholder, discount badge, wishlist hooks, stock pill, price/compare, enabled/disabled add CTA), escaping, wishlist mode (`data-wish-remove` / `data-wish-add`), grid/skeleton output and delegated add feedback (check icon, «اضافه شد», toast, restore timer, disabled ignore). |
| `node tests/storefront-hero-slider.test.js` | 114 checks: hero slider static markup/CSS/admin wiring, `safeHref` sanitisation, slide normalization/escaping, interval clamping, arrow/dot/keyboard/swipe navigation, autoplay pause rules (hover, focus, touch, hidden tab, reduced motion), first-slide eager/lazy-later attributes, single-slide and fallback behaviour. |
| `node tests/storefront-search.test.js` | 98 checks: shell wiring for the dropdown + script order, CSS gates (44–56 px rows, scroll containment, reduced motion, forced colors, print), SQL/setup mirror + privileges, Persian/Arabic folding and highlight ranges, suggestion markup/escaping (thumb, brand, price/compare/discount, unavailable, view-all, empty), debounce/cache/stale-response guard, ARIA combobox state, arrow/Enter/Escape/Tab keys, click/hover/outside-click and live-region announcements. |
| `node tests/storefront-cart-layout.test.js` | 42 checks: scoped header cart icon + `#cart-root` reset, desktop 5-column/two-column rules, compact (≤ 1099 px) area grid + in-flow 44 px remove + wrapping foot, `.shop-cart__foot` markup, native select picker, and the `/cart` renderer (cap from `max_qty_per_line`, Persian digits, qty ±, remove, clear, empty, price/cap revalidation, subtotal/checkout). |
| `node tests/storefront-trust.test.js` | 317 checks: `ShopConfig` fields, footer rendering/sanitizer (one `<a>` + one `<img>`, optional complaint link), the four legal shells + `/faq` (canonical/OG, one `<h1>`, `.shop-prose`, JSON‑LD, facts, Alopeyk line), all 16 shells' static footer + links, hard-coded contact/owner string scans, sync-tool parity, sitemap/robots wiring and checkout links. |
| `node tests/storefront-faq.test.js` | 80 checks: 10 single-source Q&As built from `ShopConfig` (facts, number drift, no owner/address), accordion escaping, FAQPage JSON‑LD only on `/faq` mount, home 6-item accordion + all-FAQ link, `/faq` shell + drawer/header/footer links in all 16 shells, footer redesign markup/features/hooks and contrast-safe CSS. |
| `node tests/storefront-home.test.js` | 45 checks: target section order, exact titles/buttons/hrefs, mobile 2×2 brands/categories, horizontal snap rows with hidden scrollbar + desktop arrows, 2/4-column product grid, skeleton geometry, migration 019 parity, one-call home boot and pure section planner (caps, hiding, fallbacks). |
| `node tests/storefront-phantom.test.js` | 71 checks: migration 018/setup/down parity, grant pattern, SQL matrix existence, boolean public payloads, manager form/list/order hooks, Telegram pre-order line, boolean notice helper (own ordered qty only), single/multi mapping, checkout notice position/summary, Alopeyk softening, cap/legacy-stock guards and safe degradation when an RPC is missing. |
| `node tests/storefront-shipping.test.js` | 86 checks: migration 017 parity, Alopeyk city normalisation, 12-arg RPC/gating, checkout selector/summary/Alopeyk fallback, totals and payload checks. |
| `node tests/storefront-checkout-fixes.test.js` | 104 checks: cart variant state + inline native select, no premature shipping fee, mobile overflow CSS, review-line brand column and desktop grid, inline terms link with `::after` hit area, terms modal open/accept/cancel and `/terms` extraction/sanitisation. |
| `node tests/storefront-rails.test.js` | 12 checks: `/shop` rail wrappers/arrows/view-all link, mobile snap rail + 44 px arrow controls + edge fades, desktop ≥1024 px wrapping grids for `/shop` and home, RTL stepping, wheel/drag/focus wiring and observer sync. |
| `node tests/storefront-brand-cards.test.js` | 11 checks: shared brand chip/card markup, photo vs transparent logo classification, media stage geometry, 12 % contain / 0 % cover logos, initial-letter fallback, equal-height body/name/description rules and reduced-motion hover guards. |
| `node tests/storefront-header-autohide.test.js` | 39 checks: pure scroll-direction/threshold helper (top band, negative clamp, suppression, custom threshold), passive rAF listener wiring, overlay/focus/route/anchor reveal rules, CSS hide/show/reduced-motion/desktop guards and scroll-lock pinning. |
| `node tools/shop-hooks-check.mjs` | The storefront hook contract: 16 shells, 212 script references, 405 static hooks. It fails if a script reads an id / `data-*` / class that is neither in a shell that loads it nor created by shop JS, and if a committed baseline static hook disappears. |
| `node tools/contrast.mjs` | WCAG pairs for both themes plus the storefront light pairs (prices, captions, discount badges, tabs, FAQ/footer contact surfaces and glass over the ambient blobs): 167 checks, 0 fail. |
| `node tools/ui-shots.mjs storefront-viewport` | CDP screenshots of all 11 storefront pages at 390×844 and 1280×800 against harness-only Supabase RPC fixtures (no mock code in `site/`). `storefront` is the full-page variant; `storefront-interactions` covers the drawer, filter sheet, mini-cart, lightbox, checkout review, empty states and order look-up; `storefront-home` captures 390/768/1280 home; `storefront-faq` captures `/faq` and the redesigned footer at 360/390/1280; `storefront-phantom` captures the backorder notice/success at 390/1280; `storefront-e2e` exercises cart missing variant → picker → fixed, post/Alopeyk/non-Tehran checkout totals, backorder-free checkout and terms modal open/accept/cancel; `storefront-cart` renders a 3-item cart at 320/360/390/430/600/768/900/1024/1280; `storefront-trust` captures trust pages + footer; `storefront-search` the live dropdown; `storefront-bugfixes` captures the checkout/terms/rails/brand/header before/after states (390–1440) with layout probes. |
| `node tools/ui-shots.mjs inventory` | Manager inventory screenshots at 390/1280 with the 40-product/300-variant fixture (one 44-variant product), plus the dirty-state save bar; `storefront-variants` and `storefront-gallery` cover the 2/44-variant selects and 1/3/8-image gallery at 390/1280. |

**Manual checklist — run once after every deploy**

1. Log in as the shop: chip says «مغازه»; as the page: «پیج»; no old names anywhere.
2. Add a product (shop price 500,000, page profit 150,000): cash + post total 840,000, owed to
   the shop 690,000, page share 150,000; Snapp + post 940,000; a 350,000 unit with Snapp + post
   is 595,000 in the form and in the stored order.
3. Discount 50,000 with each bearer gives owe 690,000 / 640,000 / 665,000 and page share
   100,000 / 150,000 / 125,000.
4. Shop taps «عدم موجودی» on a product: it dims, cannot be added to a new order, the server
   rejects it too, and the page gets a push/DM. Tap «موجود شد»: back to normal. The page account
   sees no toggle. Existing orders are unaffected.
5. Settings: set post fee to 0, save, reload: it stays 0; set Snapp multiplier 1.2: new Snapp
   orders use it, old ones unchanged.
6. Page creates an order: the shop gets the full invoice DM; the channel gets
   customer, Jalali date, «⏳ هنوز ثبت نشده» and the status line (no «باز کردن در اپ» button there).
7. Shop marks it shipped without a code (confirm dialog): the page is notified; the order shows
   «منتظر کد رهگیری» with day count and appears in the Accounts bucket.
8. Force the daily reminder (`select public.queue_tracking_missing();` in the SQL Editor): both
   partners get one reminder.
9. Shop saves the code: within seconds the channel message shows the code and the page gets
   «کد رهگیری سفارش …». Change the code: the message updates; clear it: the «⏳» line returns.
10. Cancel an order: the channel message shows the cancelled line; the other partner is notified;
    reports exclude it.
11. iPhone: install to the Home Screen, enable notifications in Settings, use the test button,
    then create an order from the other phone: a push arrives and tapping it opens that order and
    highlights it.
12. Break the Telegram token temporarily: orders still save; failed outbox rows keep `last_error`;
    after fixing, the next wake-up delivers them.
13. An outsider cannot sign up, and a user without a profile cannot read data or call RPCs.
14. Old orders created before the migration still display correctly.
15. Test mode: in Settings → «اعلان‌ها» tap «شروع تست (بی‌صدا)», create an order from the
    other phone — the partner gets no DM, push or channel message; your own «ارسال اعلان
    آزمایشی» and «فاکتور در تلگرام من» still work. Tap «پایان تست» afterwards.
16. Mixed payment: new order → «ترکیبی», Snapp part 325,000 on a 650,000 courier order:
    summary shows «پرداخت با اسنپ‌پی (مشتری)» 325,000 + «پرداخت نقدی (مشتری)» 375,000
    («شامل کارمزد اسنپ‌پی: 50,000») = total 700,000; «واریزی اسنپ‌پی به پیج» 275,000;
    the confirm dialog names both parts; the stored card shows the part cells; Accounts
    «در انتظار تسویه اسنپ‌پی» counts 275,000; the invoice DM (فاکتور در تلگرام من) lists
    both parts with the fee and the settlement.
17. Admin edit: log in as ادمین — order cards show «ویرایش کامل» and «حذف سفارش»,
    product cards show «ویرایش کامل» and «حذف کامل محصول»; log in as پیج/مغازه — none
    of them are visible. As admin open «ویرایش کامل» on a delivered order: the banner shows,
    change items/prices and switch cash → mixed (OWNER numbers appear in the live summary),
    save — totals recompute, the other partner gets «✏️ فاکتور … ویرایش شد», the channel
    post edits when customer/status/tracking changed.
18. Admin delete/restore: as admin delete an order (type «حذف» to enable): toast
    «سفارش حذف شد», the card disappears, the partner gets «🗑 سفارش … حذف شد» and the
    channel post gains «🗑 این سفارش حذف شد». Settings → «تاریخچه تغییرات ادمین» →
    «نمایش تاریخچه» lists the delete; «بازگردانی» brings it back with the same id.
    Open a deleted order's deep link (`/manager?view=orders&order=<id>`): no crash, no highlight.
19. Admin product delete: the confirm shows how many orders reference the product; after
    deletion those orders still render with their old snapshots.
20. Open `/track` in a phone-width viewport (light and dark): colors/fonts match the
    app. Search with Persian digits, with `+98…`, with first name only and with full name:
    the order appears. Wrong name → the generic not-found text (identical to a wrong phone).
    Courier shipped / post shipped with code (copy button + VPN notice next to the post
    link) / post shipped without a code / preparing / cancelled: all texts exact. Network
    tab: exactly one request to `/rest/v1/rpc/track_orders`, no forbidden fields in the
    payload/response, nothing stored in localStorage/cookies.
21. Storefront checkout (Phase 4): publish a stocked product, add it to the cart, open
    `/checkout`, fill the delivery form (délivery → post), see the card details from
    Manager → تنظیمات → «پرداخت فروشگاه», place the order — the stock drops and the order
    appears in سفارش‌ها with a 12-char public code. On `/order/success?code=…` submit a text
    receipt; the owner sees it under «پرداخت فروشگاه» with تأیید/رد. Approve → the order
    becomes «پرداخت‌شده»; reject → the buyer may submit again; leave an order past 30 minutes
    and the expiry cron cancels it and restores the stock exactly once.
22. Storefront discount (Phase 4b): in Manager → تنظیمات → «کدهای تخفیف» create a 10% code
    (max uses 2, per customer 1). At `/checkout` apply it on the confirm step — the summary
    shows the discount and the reduced total; place the order and see the same totals in
    سفارش‌ها with the code. A second use by the same phone is refused (per‑customer), a third
    by another phone hits the max‑uses limit; cancel an order that used the code and the code
    becomes usable again (used count drops).
23. Storefront image receipt (Phase 4b): on `/order/success?code=…` choose a photo of the
    transfer receipt (JPG/PNG/WEBP) and submit — it compresses in the browser, uploads through
    `storefront-receipt`, and the owner sees a thumbnail under «پرداخت فروشگاه» (a signed URL;
    the bucket is private). Approve/reject as with a text receipt.
24. Bot receipt + live status (Phase 4b fix): the owner's Telegram gets one receipt message
    (the photo or the text) with «✅ تأیید پرداخت» / «❌ رد رسید» buttons — pressing one pays or
    rejects the order and the buttons disappear; an unlinked chat cannot act. After a review,
    سفارشها shows «پرداخت‌شده» without a manual refresh (realtime + an immediate reload). Each
    shop order produces exactly one DM per event (no repeats).
25. Public order look-up (Phase 5): open `/order`, enter the **name and phone** used at checkout
    — the status, totals and card details appear and, if it is unpaid/rejected, the receipt form.
    A wrong name/phone shows «سفارشی ... پیدا نشد». The storefront's «پیگیری سفارش» (nav/footer,
    and the `/` button) opens `/order`; `/track` still works with name + phone.
26. Print invoice (Phase 6): on an order card open «گزینه‌ها» (or the order sheet) → «چاپ / PDF».
    The browser's print dialog opens with a clean RTL invoice (logo, number, date, status,
    customer, address, item table, totals and payment/tracking). «Save as PDF» produces the PDF.
27. Launch (Phase 7): open `/` — the real storefront home (hero, دسته‌بندی‌ها, برندها, جدیدترین
    محصولات), not the «به‌زودی» card. `/robots.txt` allows the shop and blocks `/manager` and
    `/cart`; `/sitemap.xml` lists the product/brand/category URLs. On a product page the DevTools
    Elements panel shows a single `<link rel="canonical">` and an `application/ld+json` Product block.
28. Storefront UI (Liquid Glass): at 390 px open `/`, `/shop`, a product, `/cart`, `/checkout` and
    `/order/success` — the glass header, tab bar, drawer, filter sheet, mini-cart, lightbox,
    sticky buy bar and branded empty states render; the manager pages are pixel-identical.
    Keyboard: Tab reaches every control (44 px), Esc closes the drawer/sheets/lightbox and focus
    returns to the trigger. Print one order page (Ctrl+P): no glass, blobs or tab bar in the output.
29. Drawer categories (Phase 9): on a phone width open the menu — the «دسته‌بندی‌ها» section lists
    every active category with its thumbnail and navigates to `/category/<slug>`; on a category
    page that row is highlighted. «همهٔ محصولات» opens `/shop#shop-categories`. Turn off the
    network once to see the retry state, then reconnect and retry.
30. Product cards (Phase 10): on `/shop`, `/`, a category/brand page and `/wishlist` — the square
    media stage, discount badge, wishlist heart, name, price/compare and full-width add button
    render on 320–1440 px; adding flashes a check + «اضافه شد» and opens the mini-cart; an
    unavailable product shows «ناموجود» with a disabled button; hearts toggle wishlist state.
31. Hero slider (Phase 11): in Manager → تنظیمات → «اسلایدهای هیرو فروشگاه» add two slides
    (desktop + mobile image, button label/link), reorder one with «بالا»/«پایین», disable a
    slide and set the interval to 5 s. On `/` the slides rotate every 5 s, the arrows, dots,
    keyboard ←/→ and touch swipe switch slides, hovering/focusing pauses the rotation, and
    `prefers-reduced-motion` turns autoplay off. With one enabled slide the arrows/dots are
    hidden; with none the logo fallback shows; setting 0 disables autoplay.
32. Smart search suggestions (Phase 12): on any storefront page type «کرم» in the header
    search — after a short pause the dropdown lists matching products with a highlighted
    match, thumbnail, brand, price and discount, plus «مشاهدهٔ همهٔ نتایج» (`/shop?q=کرم`).
    Arrow keys move the active row, Enter opens it (the product name is written into the
    input), Escape closes then clears, clicking outside closes; «کرن» still finds «کرم»
    (typo tolerance), «لورآل» finds that brand's products, and a nonsense query shows the
    empty state. A product that is out of stock is hidden when an in-stock match exists.
33. Mobile cart (Phase 13): add 2–3 products to the cart on a phone-width viewport and open
    `/cart` at 320, 360, 390 and 430 px — the cart fills the width, every line shows its
    thumbnail, wrapping name, variant, unit price, `− qty +` stepper, total and a 44 px ×
    remove button with no overlap; the total + «ادامه به پرداخت» summary stays sticky above
    the tab bar. Changing quantity, removing a line, «پاک کردن سبد» and checkout still work;
    at 1280 px the desktop rows and the 340 px sticky summary look unchanged.

---

## 14. Public order tracking («پیگیری سفارش»)

A separate public page for CUSTOMERS at `/track` (`site/track.html`). Its link goes in the
Instagram bio or is sent in DM: `<your site>/track` (the exact link with a copy button is in
the app: Settings → «لینک پیگیری مشتری»). No login, no admin code on that page, and it is
not controlled by the service worker.

**What the customer does:** types their MOBILE NUMBER and the NAME they gave when
ordering. The page shows their orders (newest first, at most 10): registration date
(Jalali, Tehran time), the ordered items and a simplified status — «در حال آماده‌سازی»,
«ارسال شد» (with the tracking code for post orders, plus the post-site link and a
"turn off your VPN" notice), «تحویل شد», or «لغو شده». Internal payment states
(`new`/`awaiting_snapp`/`paid`/`settled`) are never shown to the customer.

**Privacy model:**
- The lookup requires BOTH values to match the SAME order: the full mobile number AND
  the name. Never name-only, never phone-only, never prefix matching. «Not found» is one
  generic answer that never reveals which half was wrong.
- Customers never touch a table. They call ONE narrow database function,
  `track_orders(text, text)` (`security definer`), which returns a whitelisted set of
  fields only: registration time, item names + quantities, the simplified stage, the
  shipping method, the tracking code (only post + shipped/delivered with a non-blank
  code) and the shipped/delivered/cancelled dates. It NEVER returns: customer name,
  phone, address, postal code, prices/totals/discounts, payment method, notes, pin data,
  money fields, raw `status_history` rows (they contain the user id and private notes),
  `last_actor`, order ids or any other id.
- The page stores nothing: no localStorage, no URL parameters, no cookies, no analytics,
  no third-party scripts; `noindex/nofollow` and `no-referrer` are set.
- Abuse protection, two limits (only md5 hashes are stored, never the IP or the phone):
  per-IP 10 failed attempts / 15 minutes; per-phone 8 failed attempts / 60 minutes —
  the per-phone limit is what stops name-guessing against one phone across any number
  of IPs. Accepted trade-off: an attacker who deliberately fails 8 times for someone
  else's phone can lock that customer out for up to an hour (they can DM instead).
- The owner knowingly accepted that name + phone is a weaker check than phone + postal
  code (many customers have no postal code); that is exactly why the response is
  strictly limited and the limits are stricter.

**Name matching rule:** the typed name is normalized (Persian/Arabic digits, Arabic
letters, ZWNJ/bidi marks, punctuation) and split into words; every typed word must EQUAL
a whole word of the stored name (order-insensitive, never a prefix). So «مریم»,
«احمدی», «احمدی مریم» and «مریم احمدی» all match a stored «مریم احمدی»; «مری», «احمد»,
«مریم رضایی» or «مریم احمدی‌نژاد» do not. Nicknames do not work: staff must save the
customer's real name (first name alone or full name, both work) when registering orders.

**Deploy order:** run the tracking migration in the Supabase SQL editor FIRST (it is
idempotent and safe on a fresh `setup.sql` too), then deploy `site/`, then share
`<site>/track`. The worker cache is `dium-v11`; it no longer contains the tracker, and
`/track` is outside the worker's `/manager` scope by design.

**Operational notes:**
- The customer's browser must reach BOTH the site host and Supabase without a VPN
  (the post-site link itself is `tracking.post.ir`, which is why the VPN notice exists).
- `site/track.html` does not register the service worker and never offers to install the
  admin app. It is not cached by the manager worker, so an offline tracker visit never
  falls back to the admin app.
- Tests: `tests/track_orders.sql` in the SQL Editor (rolled back, ends with
  `ALL PASSED`) — phone/name matching, the leak test, privileges, both rate limits.
