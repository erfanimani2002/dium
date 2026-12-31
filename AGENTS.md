# AGENTS.md — **dium manager** (دیوم منیجر)

> **Read this file first, before writing or editing any code.**
> It is the single source of truth for the brand, the design language, the product
> decisions and the coding conventions of this repository.
>
> Design reference: `ref/brand-kit/` (authoritative).
> Functional reference: `ref/delsana-managent/` (the app being rebuilt — features only,
> **not** its visual identity).

---

## 0. What this application is

A rebuild of *Delsana Management* as **dium manager / دیوم منیجر**: a Persian, RTL,
mobile-first PWA for a single-owner retail business — inventory/warehouse, stock,
purchase prices, profit, orders, cash-flow, and a Telegram bot + channel.

Stack (unchanged from the original, deliberately):

| Layer | Choice |
|---|---|
| Frontend | Vanilla HTML / CSS / classic JavaScript (**no** framework, **no** build step, **no** bundler, **no** npm runtime dependency) |
| Backend | Supabase — Postgres + RLS + Realtime + Edge Functions (Deno) |
| Offline | `site/sw.js` service worker (scope `/manager`), `site/manifest.json` PWA |
| Tests | `tests.html` (browser), `tools/*.mjs` (Node), `deno test` (Edge Functions), `tests/*.sql` on PGlite |

Scripts are loaded with `<script src="…">`, **never** `type="module"`. `tests.html` and the
pure helpers still work from `file://`; the admin app does **not** — `/manager` relies on
the service worker and the Vercel clean URLs (see §5.1).

---

## 1. HARD RULES

1. **User-facing text is Persian**, `lang="fa" dir="rtl"`. Code, comments, README,
   CHANGELOG, `AGENTS.md` and commit messages are **English**.
2. Money is **integer toman**. The only non-integer input is the Snapp multiplier, and its
   effect is computed with exact integer arithmetic (`Calc.snappRound`, BigInt) — never a
   bare float multiply.
3. **The server recomputes all money.** `calc.js` (browser) and `public.order_amounts`
   (SQL) must produce identical integers. There is exactly **one** SQL implementation of
   the order math and it is reused by `create_order` and by `admin_update_order`.
4. **Never commit secrets.** Only the Supabase anon key and the VAPID *public* key may
   appear in frontend code. Bot token, webhook secrets, VAPID private key and the service
   role key live only in Supabase secrets / `app_private.config`.
5. **Never claim a test passed unless it was actually executed.** Anything that could not
   be executed is reported explicitly as **UNVERIFIED**.
6. **Do not drop functionality.** Every feature of the original app that was not
   explicitly removed by a decision in §3 stays, adapted to the new model.
7. No new runtime dependencies without asking.

---

## 2. BRAND KIT — the design language

Source of truth: `ref/brand-kit/`. The brand is **dium**, a soft skincare identity.
Its design language is: **deep cocoa ground, cream paper, blush & pink accents, drawn
organic blobs, serif/rounded display type, wide-tracked mono captions.**

### 2.1 Colour palette

Taken verbatim from `ref/brand-kit/palette/dium-palette.svg`.

**Surfaces / ink (dark side)**

| Token | Hex | Role in the kit |
|---|---|---|
| `--cocoa-deep` | `#33251B` | **Page background** (deep cocoa) |
| `--bark` | `#4A3627` | Poster ground, darkest card surface, Cocoa gradient 0 %/100 % |
| `--cocoa` | `#604734` | **Logo colour, primary ink, dark surfaces**, Cocoa gradient 28 %/74 % |
| `--cocoa-mid` | `#8C6F5C` | Cocoa gradient 50 % — mid tone, hairlines, disabled |
| `--rosewood` | `#7B5A49` | Poster sky |
| `--dusty-rose` | `#D9A9B8` | Poster horizon |

**Paper / text (light side)**

| Token | Hex | Role in the kit |
|---|---|---|
| `--cream` | `#FCF7D9` | **Text on dark, paper, glowing dots**, Cream gradient 28 %/74 % |
| `--cream-hi` | `#FFFDF0` | Cream gradient 50 % — highest highlight |
| `--cream-lo` | `#EFE6BD` | Cream gradient 0 % |
| `--cream-deep` | `#EADFB4` | Cream gradient 100 % |

**Card / packaging (blush)**

| Token | Hex | Kit role |
|---|---|---|
| `--blush` | `#F6D8D6` | **Cards and packaging**, Blush gradient 28 %/74 % |
| `--blush-hi` | `#FCECEA` | Blush gradient 50 % |
| `--blush-deep` | `#E9BFBC` | Blush gradient 0 % |
| `--blush-lo` | `#E6B8B5` | Blush gradient 100 % |

**Accent (pink)**

| Token | Hex | Kit role |
|---|---|---|
| `--pink` | `#F0C5D4` | **Profile photo and accents**, Pink gradient 28 %/74 % |
| `--pink-hi` | `#F9E0E8` | Pink gradient 50 % |
| `--pink-mid` | `#E0A5BB` | Pink gradient 0 % |
| `--pink-deep` | `#DC9DB5` | Pink gradient 100 % |

**Gradients** — the kit uses a 5-stop horizontal sheet at 0 % / 28 % / 50 % / 74 % / 100 %
for each family. Use the same stops for hero surfaces, logo plates and buttons:

```css
--grad-cocoa: linear-gradient(90deg,#4A3627 0%,#604734 28%,#8C6F5C 50%,#604734 74%,#4A3627 100%);
--grad-cream: linear-gradient(90deg,#EFE6BD 0%,#FCF7D9 28%,#FFFDF0 50%,#FCF7D9 74%,#EADFB4 100%);
--grad-blush: linear-gradient(90deg,#E9BFBC 0%,#F6D8D6 28%,#FCECEA 50%,#F6D8D6 74%,#E6B8B5 100%);
--grad-pink:  linear-gradient(90deg,#E0A5BB 0%,#F0C5D4 28%,#F9E0E8 50%,#F0C5D4 74%,#DC9DB5 100%);
```

The pattern (`ref/brand-kit/pattern/dium-pattern.svg`) uses four diagonal gradients of the
same families on a `#FCF7D9` ground — use it as a decorative texture, never behind body copy.

**Hairlines:** `1px solid rgba(252,247,217,.14)` on dark, `rgba(96,71,52,.14)` on light.
This `.14` opacity is used for every divider in the kit.

### 2.2 Functional colour extension (the ONE documented exception)

The brand kit contains **no semantic status colours** (no green/red/blue). Rather than
import an off-brand palette, two colours are *derived* so they sit inside the cocoa world.
This is deliberate and is the only colour not present in the kit:

| Token | Value | Use |
|---|---|---|
| `--ok` | `#8FA98A` | success / in-stock / delivered — muted sage next to cocoa |
| `--danger` | `#C4705F` | errors, destruction, out-of-stock — terracotta |
| `--warn` | `#D9A9B8` | warnings — **this one is from the kit** (dusty rose) |
| `--info` | `#8C6F5C` | neutral notices — **from the kit** (cocoa-mid) |

Never use pure `#000`, `#fff`, `#f00` or any default browser blue.

### 2.3 Typography

Source: the app uses a single self-hosted variable typeface, **Vazirmatn** (weights
300–800), declared once with `@font-face` (`font-display: swap`) and shipped as
`assets/fonts/Vazirmatn[wght].woff2`. The brand-kit display faces (`Lalezar`,
`Instrument Serif`, `Kufam`, `DM Mono`) are **not** used in the app; they stay in
`ref/brand-kit/` as reference only.

| Role | Typeface | Notes |
|---|---|---|
| **Headlines / display** | Vazirmatn 800 | `line-height: 1.4`, no letter-spacing |
| **Body** | Vazirmatn 400–600 | `line-height: 1.75` for Persian paragraphs |
| **Captions, labels** | Vazirmatn 600 | 11–12 px, `letter-spacing: 0`, opacity `.62` |
| **Money** | Vazirmatn, `fa-IR` digits | `font-variant-numeric: tabular-nums` |
| **Codes, phones, SKUs, tracking** | `ui-monospace, "Cascadia Mono", Consolas, monospace` | `dir="ltr"`, unicode-bidi isolated |

```css
--font-body: 'Vazirmatn', ui-sans-serif, system-ui, sans-serif;   /* everything */
--font-mono: ui-monospace, 'Cascadia Mono', Consolas, monospace;  /* LTR codes only */
```

**Captions:** 11–12 px, weight 600, `letter-spacing: 0` (Latin tracking destroys Persian
letter joining), opacity `.62`. **Never** add letter-spacing to Persian text.


**Type scale** (mobile-first; the app is used on a phone):

| Token | Size | Use |
|---|---|---|
| `--fs-display` | 34 / 44 px | login + empty-state heroes |
| `--fs-h1` | 26 px | screen titles (Vazirmatn 800) |
| `--fs-h2` | 20 px | card titles (Vazirmatn 800) |
| `--fs-h3` | 17 px | sub-card titles (Vazirmatn 600) |
| `--fs-body` | 15 px | default |
| `--fs-sm` | 13 px | secondary rows, hints |
| `--fs-caption` | 11 px | uppercase mono captions |
| `--fs-num` | 15–19 px | money (`DM Mono` / `font-variant-numeric: tabular-nums`) |

**Numbers:** Persian digits (`fa-IR`) for prose and money in the UI, via
`Intl.NumberFormat('fa-IR')`. `DM Mono` for Latin digits in captions, SKUs and codes.
Money always uses `font-variant-numeric: tabular-nums`.

### 2.4 Assets

All assets are **local** — never a CDN, never a Google Fonts request.

| Path | Contents |
|---|---|
| `ref/brand-kit/fonts/` | `Lalezar-Regular`, `Kufam-Variable`, `InstrumentSerif-Regular`, `InstrumentSerif-Italic`, `DMMono-Light/Regular/Medium` (+ OFL licences) |
| `ref/brand-kit/logos/` | `dium-tache-horizontal`, `-stacked`, `-flat`, `-dark`, `-icon`, `-avatar` (SVG) + `dium-tache-avatar.png` |
| `ref/brand-kit/pattern/` | `dium-pattern.svg` — seamless 400×400 spot blob |
| `ref/brand-kit/posters/` | portrait / square / story |
| `ref/brand-kit/mockups/` | card, box, bottle, bag |

Copied into the app at `assets/fonts/`, `assets/logos/`, `assets/pattern/`.

**Logo rules**
- The wordmark is **drawn paths, not a font** — the kit says so explicitly. Never
  substitute a font for it, never retype it as text.
- `-dark.svg` is for the dark cocoa ground, the plain (`-flat`, `-horizontal`, `-stacked`)
  marks are cocoa `#604734` and belong on cream/blush grounds. `-icon`/`-avatar` are the
  app icon sources.
- Keep clear space ≥ the cap height of the mark on all sides; never stretch, recolour
  outside the palette, add strokes to, or rotate the logo.

**Imagery**: organic hand-drawn blobs with soft two-tone gradients, generous negative
space, no hard rectangles, no drop shadows heavier than `0 1px 2px rgba(51,37,27,.12)`.

### 2.5 Theme: dark cocoa (default) + light cream

Both themes use the *same* kit colours, swapped by role.

| Role | Dark (default) | Light |
|---|---|---|
| `--bg` | `#33251B` deep cocoa | `#FCF7D9` cream paper |
| `--surface` | `#4A3627` bark card | `#FFFDF0` cream-hi card |
| `--surface-2` | `#604734` cocoa inset | `#F6D8D6` blush inset |
| `--ink` | `#FCF7D9` cream text | `#604734` cocoa text |
| `--ink-2` | `rgba(252,247,217,.72)` | `rgba(96,71,52,.72)` |
| `--ink-3` | `rgba(252,247,217,.52)` | `rgba(96,71,52,.55)` |
| `--accent` | `#F0C5D4` pink | `#DC9DB5` pink-deep |
| `--accent-ink` | `#33251B` | `#FFFDF0` |
| `--line` | `rgba(252,247,217,.14)` | `rgba(96,71,52,.14)` |
| `--btn-primary` | `--grad-cream` bg, cocoa ink | `--grad-cocoa` bg, cream ink |

Dark is the default (`data-theme="dark"`); the user may switch to light in
Settings → ظاهر. `theme-color` meta must match: `#33251B` dark / `#FCF7D9` light.

### 2.6 Shape, spacing, motion

- **Radii:** `--r-sm 10px` (inputs, pills), `--r-md 16px` (buttons, list rows),
  `--r-lg 22px` (cards), `--r-full 999px` (chips, badges). No sharp corners anywhere.
- **Spacing scale:** `4 8 12 16 20 24 32 40 56`. Card padding `16–20px`; screen gutter `16px`
  (mobile) / `24px` (≥ 720px).
- **Elevation:** at most a 1-level soft shadow `0 6px 18px rgba(51,37,27,.18)` on modals;
  cards are separated by the `.14` hairline or a tint change, not by shadow.
- **Motion:** `--ease: cubic-bezier(.22,.61,.36,1)`, durations `140ms` (press),
  `220ms` (state), `300ms` (sheet). Honour `prefers-reduced-motion`.
- **Focus ring:** `2px solid var(--accent)` + `2px` offset, always visible for keyboard nav.

### 2.7 Components (the vocabulary to build once and reuse)

Buttons (`primary`, `ghost`, `quiet`, `danger`), chips / filter pills (`.chip-filter`),
status pills (`.pill` + tone), cards (`.card`), list rows, segmented controls, form fields
(label above, helper below, error in `--danger`), toasts (bottom, `aria-live="polite"`),
modals (sheet on mobile), KPI tiles, money grids, progress bars, empty states (blob
illustration + heavy Vazirmatn title), skeletons, avatar circle, badges.

**Accessibility (non-negotiable):** every icon-only button has `aria-label`; focus returns
to the trigger when a modal closes; all interactive targets ≥ 44×44 px; contrast ≥ 4.5:1
for body text; `aria-live` on toasts and async results.

---

## 3. PRODUCT DECISIONS (locked with the owner)

These override the original Delsana spec wherever they conflict.

1. **Single owner, single role.** `profiles.role` has one value (`'admin'`); any number of
   logins. The Helia/Mehdi two-party model is **removed**: no `hp`, no `base_price`,
   no `owe`/`h_share`, no discount bearer, no «طلب پیج از مغازه» ledger, no
   `page_claim_*` tables, no «بدهی پیج به مغازه».
2. **Discount** is a flat amount that reduces revenue and profit.
3. **Prices:** each product has `sale_price` (قیمت فروش) and `purchase_price`
   (قیمت خرید). A variation may override either; a blank value **inherits** the product's.
4. **Profit** = `sale − purchase_price`, snapshotted per order line:
   `cost_total = Σ qty·purchase_price`, `profit = net − cost_total`.
5. **Variations:** named **axes** («رنگ», «سایز»…) each with **values**; a variation is a
   combination of one value per axis and carries its own `sku`, price overrides, `stock`
   and `available`. Variations are selectable per order line.
6. **Stock:** `products.stock` for simple products, `product_variations.stock` for
   variation products (product stock = Σ of its variations, maintained by trigger).
   Orders **auto-decrement** and cancelling **restores**; plus manual
   `in / out / adjust` movements recorded in `stock_movements` with before→after.
   Insufficient stock blocks the order unless the `allow_negative_stock` setting is on.
7. **Navigation — 8 tabs:**
   `انبار` · `سفارش جدید` · `سفارش‌ها` · `حساب‌ها` · `مدیریت موجودی` · `قیمت خرید` · `سود` · `تنظیمات`
   - `انبار` replaces the old `محصولات`.
   - `سود` replaces the old `گزارش‌ها` and **keeps every original report card**, adding
     profit KPIs (سود ناخالص، سود خالص، بهای تمام‌شده فروش، حاشیه سود، سود به تفکیک
     محصول/سفارش/بازه).
   - `حساب‌ها` keeps only cash-flow buckets: پول هنوز نرسیده · در انتظار تسویه اسنپ‌پی ·
     آماده ارسال · منتظر کد رهگیری.
8. **Preserved from the original:** public tracking page (`site/track.html` at `/track`), post-office PDF
   barcode import, customer-text paste parser, pinning, status state machine, tracking
   with later-arriving codes, CSV exports, order edit/delete/restore + audit log (now
   available to every login), realtime + polling, offline shell, Web Push, Telegram
   DM/channel/webhook, mixed payment (cash + Snapp with split shipping payment),
   rounding-exact Snapp math, admin order editor.
9. **Backend is greenfield**: a fresh Supabase project, one `setup.sql`, no legacy
   migrations ported. Secrets are pasted in later by the owner.
10. **App name:** `dium manager` / «دیوم منیجر» in the manifest, login, invoices and
    Telegram texts (replacing «مدیریت دلسانا» / «دلسانا»).
11. **Brands are first-class.** `public.brands` + optional `products.brand_id`; the
    product name never contains the brand. One line reads «{name} {brand}» (brand last),
    cards show the brand as a caption. Order lines snapshot `brand_id` + `brand` text, so
    renaming or archiving a brand never rewrites history; pre-brand lines carry
    `legacy_name = true` and keep their stored text forever. Every comparison goes through
    `public.brand_name_key`. See README 8.2.

---

## 4. Money contract (must match `calc.js` and `order_amounts` byte for byte)

Per line: `sale` = resolved sale price, `cost` = resolved purchase price, `qty`.
`sub = Σ qty·sale` · `cogs = Σ qty·cost` · `net = sub − discount` (reject `discount > sub`).

Shipping: `shipping_fee = (shipping_method === 'post') ? post_fee : 0`, never multiplied,
paid on the cash or Snapp channel chosen by `shipping_payment_method`.

| method | `total` (customer) | `payout` (what the business keeps) |
|---|---|---|
| `cash` | `net + shipping_fee` | `net + shipping_fee` |
| `snapp` | `roundToStep(net·mult, step) + shipping_fee` | `net + shipping_fee` |
| `mixed` | `snapp_charge + cash_charge` | `net + shipping_fee` |

`mixed`: the seller enters the **cash part** `C` (goods only); the Snapp part is
`P = round1000((net − C)·mult)` with tolerance ±5000, the fee lives inside `P`
(`fee_in_snapp`), `fee = C + P − net ≥ 0`.

**Invariants** (asserted in `calc.js`, in SQL, in tests — for every order):
1. `snapp_charge + cash_charge === total`
2. `snapp_deposit + cash_charge === payout`
3. `goods_charge + shipping_charge === total`
4. `profit + cost_total === net`

`roundToStep(x, step)`: `Math.round(x / s + 1e-9) * s` with `s = max(1, floor(abs(step)))`
— the float-safe form. `snappRound` uses exact rational BigInt arithmetic and must equal
the SQL `round(x / step) * step`.

---

## 5. Repository conventions

```
AGENTS.md            this file — read first
README.md            setup, upgrade, testing (English)
CHANGELOG.md         released + unreleased entries (English)
site/index.html      public storefront at "/" (temporary coming-soon + legacy bridges)
site/manager.html    admin app shell at "/manager"
site/style.css       design system built from the tokens in §2
site/calc.js         pure money + profit maths (single source of truth, browser)
site/inventory.js    pure inventory helpers (token search, paste column, bulk price preview/undo,
                     dirty batches, receive matrix, variant lines, stocktake)
site/brands.js       pure brand helpers (name key, labels, strip, suggestions, collation)
site/ui.js           DOM, formatting, toasts, dialogs, dictionaries, CSV, theme
site/db.js           Supabase data layer (queries, RPCs, realtime, push)
site/parse-customer.js pure pasted-text → customer fields
site/postimport.js   pure post-PDF barcode parsing + matching
site/screens.js      the 8 screens
site/app.js          CONFIG, auth, navigation, realtime, deep links, SW, boot
site/track.html/.css/.js public customer tracking page at "/track"
site/shop/shop-backorder.js pre-order notice helpers (checkout + order views)
site/shop/shop-faq.js single-source FAQ builder (home + /faq)
site/faq.html        FAQ page shell at "/faq"
site/sw.js, site/manifest.json PWA, service-worker scope "/manager"
site/assets/         fonts, logos, pattern, icons (copied from ref/brand-kit)
site/lib/pdfjs/      vendored pdf.js
vercel.json          outputDirectory "site", cleanUrls, trailingSlash false, headers
setup.sql            full schema for a fresh database
tests/*.sql          SQL suites (run on PGlite, transactional + rollback)
tests.html           browser test page (loads site/*.js; still works from file://)
tools/               Node runners (app files under site/), Telegram mock, icon generator,
                     serve-site.mjs (local clean-URL preview)
supabase/functions/  notify, telegram-webhook, send-invoice, test-notify, storefront-receipt, storefront-sitemap, _shared
```

- Indentation: **2 spaces**. No semicolon-free style — use semicolons, `var`/`function`
  is acceptable in legacy files; new code may use `const`/`let` but stay consistent inside
  a file.
- **Element ids and CSS class names are API** — never rename an existing one casually;
  new ids are prefixed by screen (`prod-`, `stock-`, `price-`, `no-`, `ord-`, `acc-`,
  `rep-`, `set-`).
- Every screen module exposes `{ render(), refresh() }` and lives under `window.Screens`.
- Persian strings live in `ui.js` dictionaries (`STATUS_LABEL`, `STOCK_KIND_LABEL`, …),
  not scattered through markup where avoidable.
- New behaviour gets a test: `calc.js`/pure helpers → `tests.html` + `tools/`, SQL →
  `tests/*.sql`, Edge Functions → `deno test`.
- **Live upgrades ship as `migrations/NNN_*.sql`**: idempotent, `create ... if not exists`
  / `create or replace`, one transaction, ending in a summary query; the same function
  bodies must exist in `setup.sql` (`tests/brand-sql-parity.test.js` guards that). Never
  recalculate money or rewrite a historical order line in a migration.
- The service worker **cache name must be bumped** (`sw.js`) on every deploy that
  changes a static file.

### 5.1 Deployed layout (Vercel)

Only `site/` is deployed (`vercel.json`: `outputDirectory: "site"`, `cleanUrls: true`,
`trailingSlash: false`). **Production host is `https://diumgirl.ir`** (Vercel Production
domain; `www.diumgirl.ir` 308-redirects to the apex). The legacy
`https://dium-cosmetic.vercel.app` host stays reachable for old Telegram links and
installed copies. The public URL map is:

| URL | Source | Notes |
|---|---|---|
| `/` | `site/index.html` | public storefront home; bridges old `/?view=…` links to `/manager` |
| `/shop` | `site/shop.html` + `site/shop/` | public storefront catalog (Phase 2, light-only) |
| `/product/:slug`, `/brand/:slug`, `/category/:slug`, `/brands` | `site/product.html`, `site/brand.html`, `site/category.html`, `site/brands.html` | storefront shells (Vercel rewrites) |
| `/manager` | `site/manager.html` | the admin PWA; service-worker scope `"/manager"` |
| `/track` | `site/track.html` | public tracker; never controlled by the service worker |
| `/checkout` | `site/checkout.html` | guest checkout (Phase 4a), outside the service worker |
| `/order` | `site/order.html` | public order look-up (name + phone), Phase 5 |
| `/order/success` | `site/order/success.html` | order/payment status + receipt form (`?code=…`) |
| `/contact`, `/terms`, `/privacy`, `/shipping-returns` | `site/contact.html`, `site/terms.html`, `site/privacy.html`, `site/shipping-returns.html` | trust/legal shells (e-Namad): `.shop-prose`, breadcrumb, canonical/OG, indexable; `/contact` has LocalBusiness JSON‑LD |
| `/faq` | `site/faq.html` + `site/shop/shop-faq.js` | single-source FAQ (10 Q&As from `ShopConfig`), trust-page shell, renders all answers and injects FAQPage JSON‑LD |
| `/robots.txt` | `site/robots.txt` | crawler rules: storefront allowed; `/manager`, `/track`, `/cart`, `/wishlist`, `/checkout`, `/order` blocked |
| `/sitemap.xml` | Vercel rewrite → `storefront-sitemap` | XML sitemap of `/`, `/shop`, `/brands`, `/contact`, `/faq`, `/terms`, `/privacy`, `/shipping-returns` + visible products/brands/categories |

Conventions:

- **Never ship a `.html` URL.** Link to `/manager` and `/track`; `/manager.html`,
  `/track.html` and `/index.html` are 308 redirects. The service worker must cache and
  fall back to `"/manager"`, never `"/manager.html"` (a redirected response cannot answer
  a navigation).
- The worker is registered as `register('/sw.js', { scope: '/manager' })`. It must not
  answer navigations outside `/manager`, and `notificationclick` may reuse only a window
  whose pathname starts with `/manager`.
- Keep page asset paths **relative** (`style.css`, `assets/…`, `lib/…`): the clean URL has
  no directory part, so they resolve from the site root.
- Move a file into `site/` only if a shipped page references it (derive the list from the
  pages' `<script>`/`<link>`/`url()` references and the SW `SHELL`). Dev pages
  (`tests.html`, `ui-kit.html`, `_preview.html`), SQL, tools and docs stay outside `site/`
  and point at `site/…` paths.
- `file://` is not a supported way to open `manager.html`: the service worker, the
  manifest scope and the clean URLs assume http(s). Use `node tools/serve-site.mjs`.
- `APP_URL` (Edge Functions secret) must be exactly `https://diumgirl.ir` — the site
  **origin only**, no path, no trailing slash. `format.ts:appUrl()` appends
  `/manager?view=…` and strips an accidental `/manager`, so it is idempotent and can
  never produce `/manager/manager`. Supabase Auth's Site URL is set in the Supabase
  dashboard (**Authentication → URL Configuration**: Site URL `https://diumgirl.ir`,
  Redirect URLs `https://diumgirl.ir/**`), not in this repo.

### 5.2 Storefront (Phase 1–2)

- Layout: `site/shop.html` (catalog) + `site/shop/shop.css`, `shop.js`, `shop-i18n.js`,
  `shop-icons.js`, `shop-chrome.js`, `shop-data.js`, `shop-cart.js`, `shop-ui.js`,
  `shop-catalog.js`, `shop-product.js`, `shop-brand.js`; the `/product/:slug`,
  `/brand/:slug`, `/category/:slug` and `/brands` shells (`site/product.html`,
  `brand.html`, `category.html`, `brands.html`) use the Vercel `rewrites` in
  `vercel.json` (mirrored in `tools/serve-site.mjs`). It links the shared `/style.css`;
  it may **add** `--shop-*` tokens that are built from existing tokens (`var(--…)` /
  `color-mix`), but it may **not** change the value of an existing token or colour.
  `shop.css` keeps its component rules in `@layer screens`, so the shared layers keep
  their precedence. The storefront is **light-only** (`data-theme="light"`), outside the
  `/manager` service worker.
- Config: `site/config.js` holds the public Supabase URL/anon key; `app.js` reads
  `window.DIUM_CONFIG`, and `shop-data.js` calls the RPCs with `fetch` (no supabase-js).
- Data: anon reads **only** the `storefront_catalog/product/brands/brand/category/home`
  and `storefront_search` RPCs. Anon has **no table grants** (migration 003);
  `authenticated` keeps SELECT only. `storefront_search` filters by query/brand/category/
  price/availability/discount and sorts newest/price/best-selling (real order data).
- Manager: the product form has a «فروشگاه» section (visibility, ASCII slug, descriptions,
  compare-at price, gallery media, categories, details, SEO); Settings has
  «دسته‌بندی‌های فروشگاه»; the brand screen has «صفحه فروشگاه» (slug/description). Writes go
  through the `save_product_storefront` / media / category / brand RPCs (migration 004).
- Cart/wishlist (Phase 3): `shop-cart.js` (`localStorage` `dium-shop-cart`),
  `shop-wishlist.js` (`dium-shop-wishlist`), `shop-mini-cart.js` (drawer after an add),
  `/cart` (`shop-cart-page.js`, revalidates lines via `storefront_product` and reads the
  post fee from `storefront_settings`) and `/wishlist` (`shop-wishlist-page.js`).
- Checkout (Phase 4a): `/checkout` (`shop-checkout.js` + `shop-locations.js`) posts to
  `storefront_place_order` — the server resolves prices, holds stock, applies the post fee
  and computes `total`; the 30-minute hold is released by the `dium-storefront-expiry` cron
  (`expire_storefront_orders`). Payment is **card-to-card with a text receipt**
  (`storefront_submit_receipt` on `/order/success`, `shop-success.js`); the owner approves or
  rejects it in Manager → تنظیمات → «پرداخت فروشگاه» (`admin_pending_payments` /
  `admin_review_receipt`). **Discount codes** (Phase 4b, `008_storefront_discounts.sql`):
  the goods subtotal only; `storefront_check_discount` previews, `storefront_place_order`
  takes `p_discount_code` and re-resolves it, reserving one use atomically; cancel/expiry
  release it; the owner manages codes in Manager → تنظیمات → «کدهای تخفیف»
  (`save_discount_code` / `archive_discount_code`). **Image receipts** (Phase 4b): the page
  compresses the photo (`shop-image.js`) and posts base64 to the `storefront-receipt` Edge
  Function (`--no-verify-jwt`, CORS handled in-function), which validates the order through
  `storefront_order_summary`, type-checks the bytes (`_shared/receipt-image.ts`), uploads to
  the private `order-receipts` bucket with the service role and records it via
  `storefront_submit_receipt`; the Manager reads it with a signed URL (`DB.receiptUrl`).
  The owner can also **approve or reject a receipt from Telegram**: the receipt DM carries the
  photo/text plus «تأیید پرداخت» / «رد رسید» buttons → `telegram-webhook` → `review_receipt_internal`
  (migration 009); the manager tables join the `supabase_realtime` publication for live updates.
- Public order look-up (Phase 5): `/order` (name + phone) and `/order/success` (the code from
  the checkout link) share `site/shop/shop-order.js`. `/order` calls the new
  `storefront_order_lookup(name, phone)` RPC (migration 010; the same name rule + rate limit as
  `track_orders`), which returns the storefront summary — including the code, used internally to
  submit a receipt. The storefront's «پیگیری سفارش» links point at `/order`; `/track` remains the
  manager's name+phone tracker.
- Redesign (Phase 8, migration 014): home hero is a single CTA over admin-managed
  `storefront_hero_desktop` / `storefront_hero_mobile` media paths (`storefront_settings()`
  `hero_desktop`/`hero_mobile`; logo fallback when unset); quick nav links `/brands`,
  `/shop#shop-categories`, `/track`; category/brand horizontal rails with category image
  fallback to the first visible product photo (`image_kind` `media`/`product`); desktop
  header logo-right/search-centre/actions-left, compact two-row mobile header; all
  storefront copy is cosmetics/makeup only.
- Drawer categories (Phase 9): every storefront shell's `#shop-drawer` has a dedicated
  «دسته‌بندی‌ها» section (header with «همهٔ محصولات» → `/shop#shop-categories` and
  `nav#shop-drawer-cats`) between the drawer head and `#shop-drawer__nav`. `shop.js`
  populates it lazily on first open from `ShopDB.home()` (memoized in `shop-data.js`,
  cleared on failure) with loading / empty / error+retry states, 48 px rows with a rounded
  category thumbnail (or `grid` fallback), and `aria-current="page"` on the current
  `/category/<slug>`. `tests/storefront-drawer-categories.test.js` guards all 15 shells and
  the generated markup.
- Product card (Phase 10, rebuilt from scratch): `ShopUI.card()` renders an `<article
  class="shop-card">` with a square `.shop-card__stage` (`.shop-card__photo` image or
  placeholder, `.shop-card__discount` badge, solid 44 px `.shop-card__wish`), an info block
  (`.shop-card__meta` brand + availability pill, `<h3 class="shop-card__name">` with a
  `.shop-card__name-link`, `.shop-card__pricing` with `.shop-price__now` / `.shop-price__was`),
  and a full-width 44 px `.shop-card__add` CTA with `.shop-card__add-icon` /
  `.shop-card__add-label` (turns into a check + «اضافه شد» briefly; disabled + `is-out`
  when unavailable). The same card serves `/wishlist` via `opts.wishlist` (`data-wish-remove`
  active heart, `data-wish-add` CTA). Skeletons use `.shop-card--skeleton` with a square
  stage and action bar. The hook contract (`.shop-card__add` generated in `shop-ui.js`) is
  checked by `tools/shop-hooks-check.mjs`; `tests/storefront-product-card.test.js` covers
  markup, escaping, wishlist mode, grid/skeleton and delegated add feedback.
- Hero slider (Phase 11, migration 015): `public.storefront_hero_slides` holds ordered
  slides (`desktop_path`, `mobile_path`, `cta_label`, `cta_href`, `enabled`,
  `sort_order`); only `authenticated` members read it and all writes go through the
  admin RPCs (`admin_hero_slides`, `save_hero_slide`, `delete_hero_slide`,
  `set_hero_slide_enabled`, `reorder_hero_slides`). `storefront_home()` returns
  `hero_slides` (enabled, non-empty, ordered) + `hero_interval` (setting
  `storefront_hero_interval`, 0–60 s, default 5, 0 = no autoplay); legacy
  `storefront_hero_desktop` / `hero_mobile` settings remain stored and feed the
  pre-slider fallback. `#shop-hero` keeps the logo fallback markup and is enhanced by
  `site/shop/shop-home.js` (`ShopHome.mount`): arrows, dots, RTL keyboard arrows, touch
  swipe, hover/focus/touch/hidden pause, reduced-motion off, single-slide no controls,
  active-slide-only tab/AT exposure, first slide eager/high priority and deferred
  later slides. Manager → تنظیمات → «اسلایدهای هیرو فروشگاه» manages slides + interval.
  `tests/storefront-hero-slider.test.js` and `tests/storefront_hero.sql` guard it.
- Smart search suggestions (Phase 12, migration 016): pure helpers `search_fold`,
  `search_tokens`, `search_levenshtein`, `search_tokens_match` (revoked from every
  client role) and `storefront_search_suggest(p_query, p_limit)` (anon +
  authenticated + service_role) return `{query, total, items}` ranked over product
  name, brand, category names and short description, with Persian/Arabic folding and
  typo tolerance (same first letter, ≤1 edit, ≤2 for 6+ chars). Unavailable products
  are hidden while any available match exists and shown marked otherwise; `total`
  counts every hit. `storefront_search` uses the same haystack/token matcher (brand
  filter via `brand_effective_slug` unchanged). Frontend: `site/shop/shop-search.js`
  (`ShopSearch.attach`, loaded on all 15 shells before `shop.js`, wired from
  `shop.js`): combobox/listbox, 200 ms debounce, ≥2 chars, per-query cache,
  stale-response guard, `<mark>` highlighting, thumb/brand/price/compare/discount,
  «مشاهدهٔ همهٔ نتایج» → `/shop?q=`, empty/loading/error rows, arrow/Enter/Escape/Tab
  keys, hover/click/outside-click, `aria-live` status. `ShopDB.suggest` is the only
  data call; `shop-catalog.js` keeps the results page only. Tests:
  `tests/storefront-search.test.js`, `tests/storefront_search.sql`; SW cache
  `dium-v26`.
- Cart layout (Phase 13): the header icon rule is scoped `.shop-actions .shop-cart` (never
  a global `.shop-cart`, which previously also matched the `/cart` wrapper and shrank the
  cart grid to 44 px); `#cart-root .shop-cart` resets `inline-size`/`block-size` to `auto`.
  `shop-cart-page.js` wraps qty + line total in `.shop-cart__foot` (`display: contents` at
  ≥ 1100 px to keep the 5-column grid; below that a wrapping flex row with a hairline).
  Lines at ≤ 1099 px use a `72px minmax(0,1fr) 44px` area grid (`"thumb body remove" /
  "foot foot foot"`), an in-flow 44 px remove button, `overflow-wrap: anywhere` names and
  44 px stepper buttons. Summary states: sticky bottom above the tab bar at ≤ 600 px (with
  160 px cart bottom padding), static at 601–899 px, sticky side column at ≥ 900 px. Desktop
  ≥ 1100 px keeps the 5-column row + 340 px summary. Guarded by
  `tests/storefront-cart-layout.test.js` and the `storefront-cart` ui-shots preset; SW cache
  `dium-v27`.
- Trust & legal pages (e-Namad, Phase 14): `/contact`, `/terms`, `/privacy`,
  `/shipping-returns`, `/faq` are indexable shells with breadcrumb, canonical/OG, one `<h1>`
  and a `.shop-prose` solid card (max 68ch, line-height ≥ 1.9, anchored headings). **All
  business facts live only in `site/shop/shop-config.js`** (`window.ShopConfig`: brand,
  businessName, ownerName, address, postalCode, phones[], hours, days, instagram,
  shippingDays, returnDays = 7, refundDays = 3, paymentHoldMinutes = 30,
  preorderExtraDays = 2, enamadHtml = '', complaintUrl = ''). `shop-chrome.js` renders the
  shared mobile-first footer from it (brand card + delivery note; contact cards with both
  `tel:` phones, Instagram profile, address, hours, Instagram DM; 2-column 44 px link
  groups; centred trust row with `<div id="enamad-slot">` that renders only a sanitised
  `<a>` wrapping an `<img>` and «ثبت شکایت» only when `complaintUrl` is a valid http(s)
  URL; bottom bar + safe-area padding; desktop 4-column grid). The shells keep a static
  footer fallback between `<!-- shop-footer:start -->` / `<!-- shop-footer:end -->`;
  regenerate with `node tools/sync-shop-footer.mjs` after editing `shop-config.js`. The
  owner name appears only in the «مشخصات فروشنده» block on `/contact` and `/terms`. To paste
  the seal snippet edit `ShopConfig.enamadHtml`; for the complaint link edit
  `ShopConfig.complaintUrl`; run the sync tool, commit and push to `main`.
  `storefront-sitemap` source lists `/faq` too (repo only until redeployed); `robots.txt`
  allows the pages. Guarded by `tests/storefront-trust.test.js` (317 checks) and
  `tests/storefront-faq.test.js` (80 checks), `tools/shop-hooks-check.mjs` (16 shells) and
  `tools/contrast.mjs` (167/167).
- Storefront improvements batch (Phases 1–5, 2026-12-21):
  - **Phase 1 (checkout/cart fixes)**: `shop-cart-page.js` flags variantless lines and renders
    an inline native `<select>` picker; checkout revalidates the same guard;
    `/cart`/mini-cart show goods subtotal only + deferred-shipping hint; checkout lines use
    one wrapping price block with overflow guards; `shop-terms.js` renders `/terms` in an
    accessible modal. Guarded by `tests/storefront-checkout-fixes.test.js` (103 checks).
  - **Phase 2 (shipping methods, `migrations/017_shipping_method.sql` + down)**:
    `p_shipping_method text default 'post'` (12th arg of `storefront_place_order`);
    `alopeyk` is allowed only for Tehran-province cities in the `alopeyk_cities` setting
    (default `["تهران"]`, `[]` disables; single switch — no `alopeyk_enabled`/`alopeyk_note`
    keys), maps to `orders.shipping_method = 'courier'`, `shipping_fee = 0`, and never
    enters total/payout/profit; `post` adds `post_fee`. `shop-locations.js` mirrors
    `brand_name_key`; checkout degrades to post-only when the settings key is absent.
    Guarded by `tests/storefront_shipping.sql` and `tests/storefront-shipping.test.js`
    (86 checks).
  - **Phase 3 (phantom stock/backorder, `migrations/018_storefront_phantom_stock.sql` +
    down)**: `products.phantom_stock` / `product_variants.phantom_stock` (int ≥ 0; variant
    products aggregate them like `stock`), order-line `backorder_qty`; real stock is never
    falsified/negative; sellable = `stock + phantom_stock`; `storefront_place_order` splits
    `real_part = min(qty, stock)` (via `apply_stock_delta`) and `backorder_qty` (direct
    guarded phantom decrement under `for update` locks); `allow_negative_stock` remains
    manager-only. Cancel, 30-min expiry, manual cancel and admin edit/delete/restore restore
    both parts symmetrically. `storefront_check_backorder(p_items)` returns only
    `{product_id, variant_id, backorder_qty}`; public payloads expose only sellable total in
    `stock` (no split). Manager: «موجودی کاذب (پیش‌فروش)» on product/variant forms + receive
    help text, real/phantom shown separately, order badge «شامل کالای پیش‌فروش / موجود نیست
    در انبار» with quantities, Telegram invoice pre-order line, and `save_product`/
    `save_variant` optional final `p_phantom_stock` (null preserves; safe fallback when the
    migration is not applied). checkout shows the notice above confirm with the verbatim
    singular/plural sentences and affected product lines; summary/success/order repeat it;
    Alopeyk + backorder adds the delay note and softens the same-day copy. Guarded by
    `tests/storefront_phantom_stock.sql` and `tests/storefront-phantom.test.js` (65 checks).
  - **Phase 4 (home layout, `migrations/019_storefront_home_sections.sql` + down)**:
    `storefront_home()` returns 16 `products`, 12 `discounted` (`compare_at > price`) and 12
    `newest` (`created_at desc`) in the public card shape. Section order on mobile/desktop:
    delivery strip «ارسال فوری تهران، پست دیگر شهرها», hero, brands (2×2 mobile / one row
    ≤ 8 desktop), «تخفیف‌ها» snap row with peek + desktop arrows, categories (2×2 mobile /
    one row ≤ 6 desktop; button opens existing `/shop#shop-categories`), «جدیدترین‌ها» snap
    row + desktop arrows, all products (2 cols mobile / 4 cols ≥ 1024 px, 16 cards),
    «سوالات متداول», footer. Empty sections hide; skeletons reserve geometry; one home RPC
    on first paint with pre-019 client fallback. Guarded by `tests/storefront_home.sql`,
    `tests/storefront-home.test.js` (45 checks) and `storefront-home` shots.
  - **Phase 5 (FAQ + footer redesign)**: `site/shop/shop-faq.js` is the FAQ single source
    (10 Q&As built from `ShopConfig` values; approved facts only; home first 6 + «مشاهده همه
    سوالات», `/faq` all 10 + FAQPage JSON‑LD once rendered). Header/drawer FAQ links point
    to `/faq` in all 16 shells; footer includes `/faq`. Guarded by
    `tests/storefront-faq.test.js` (80 checks), updated trust tests and `storefront-faq`
    screenshots (FAQ + footer at 360/390/1280). Global SW cache `dium-v32`; `shop-backorder.js`
    (Phase 3) provides the pure notice helpers.
- **Manager/storefront Phase 1–2b**: checkout terms in-label opener; inventory price saves are
    per-field (`020`); phantom is displayed separately but never added; public storefront payloads
    expose booleans only with `max_qty_per_line` and generic race-safe stock errors (`021`). Variant
    pickers are native `<select>`s on PDP/cart/quick-add/wishlist (size-label inference, disabled
    placeholder/unavailable options), and the PDP gallery uses a 4:5 mobile / 1:1 desktop contain
    hero, one snap thumbnail row, RTL arrows, swipe, keyboard, counter and variant image sync.
    Guarded by `storefront-hide-stock` 233, `storefront-variant-select` 44 and
    `storefront-gallery` 32; screenshots `storefront-variants`/`storefront-gallery` (390/1280).
- Publication: `product_storefront.storefront_visible` defaults **false**; archived or
  unpublished products, and products of archived brands, never appear. The internal
  `storefront_visible_products` view is not granted to any client role.
- Launch (Phase 7): `/` is the storefront home; the public catalog pages (`/`, `/shop`,
  `/product`, `/brand`, `/category`, `/brands`) are indexable (no `noindex`), while the
  transactional pages and `/manager`, `/track` stay `noindex` **and** are blocked in
  `robots.txt`. `sitemap.xml` is the `storefront-sitemap` Edge Function behind a Vercel rewrite
  (it reads only the public storefront RPCs). `shop-ui.js` (`setMeta` / `jsonLd`) sets
  title/description/canonical/OG and JSON‑LD on product/brand/category pages.
- UI (Liquid Glass redesign): light cream/blush ground with ambient blobs; glass only on the
  navigation/control layer (header, mobile tab bar, drawer, filter sheet, toast, sticky buy
  bar), while product cards, forms and summaries stay on solid surfaces. `shop-icons.js` is
  the storefront icon family (manager stroke geometry + shop glyphs) and `shop-chrome.js`
  owns the presentational shell (icon hydration, tab bar/lens, cart badges, filter sheet,
  offline banner). `shop.css` starts with `--shop-*` aliases and keeps every rule in
  `@layer screens`. `tools/shop-hooks-check.mjs` enforces the hook contract and
  `tools/ui-shots.mjs storefront-viewport|storefront|storefront-interactions` captures the
  screenshots against harness-only RPC fixtures.
- Safety: migrations are additive with `_down.sql`; apply them on staging first, then
  production after a backup. Never grant `SELECT` on `products`/`orders` to `anon`.

---

## 6. Verification (what "done" means)

Run, in order, and paste the real output — never a claim:

1. `node tools/run-tests.mjs` — money, profit, rounding, parsing, post-import (240 checks).
2. `deno test supabase/functions/_shared/` — invoice/channel/push/recipient builders (23 tests).
3. `node tools/run-sql-tests.mjs` — `setup.sql` + every `tests/*.sql` on **PGlite** (33/33;
   includes inventory_prices, inventory_bulk, storefront_hide_stock and every storefront suite).
4. Open `tests.html` in a browser — all rows `PASS` (203 checks, including inventory §۱۳).
5. `node tools/test-brand-migration.mjs` — the brands migration against a real pre-brand
   database (every total, stock and visible line text must be byte-identical).
6. `node tools/telegram-smoke.mjs --mock` — bot send/edit/delete/webhook flow against the
   local mock API (no real credentials needed).
7. All Node suites: `for %f in (tests\*.test.js) do node %f` (25 files; includes
   `inventory-bulk`, `inventory-price-save`, `storefront-hide-stock`,
   `storefront-variant-select`, `storefront-gallery`).
8. `node tools/shop-hooks-check.mjs`, `node tools/contrast.mjs`,
   `node tools/sync-shop-footer.mjs --check`, `node tools/function-contract.mjs`.
9. `node tools/ui-shots.mjs inventory` (390/1280, 40 products/300 variants + dirty save bar),
   `storefront`, `storefront-variants`, `storefront-gallery`, `storefront-e2e`; all with no
   console errors.
10. Manual pass on a phone-width viewport: both themes, all 8 tabs, create an order with a
    variation, watch the stock move, see the profit, receive the Telegram mock message, and
    edit/save a batch from انبار.

Anything that cannot be executed is listed under **UNVERIFIED** in the final report.

---

## 7. Setup checklist (owner, one time)

Documented in full in `README.md`: create the Supabase project → run `setup.sql` →
create users + `profiles` rows → turn **off** public sign-up → fill `app.js` `CONFIG` →
paste secrets (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_CHANNEL_ID`,
`TELEGRAM_WEBHOOK_SECRET`, `WEBHOOK_SECRET`, `APP_URL`, `VAPID_*`) → deploy the four
Edge Functions → register the Telegram webhook → insert `app_private.config` rows →
generate VAPID keys → deploy the frontend.

---

## 8. Change log of this document

| Date | Change |
|---|---|
| 2026-11-27 | Initial: brand kit documented, product decisions locked, conventions set. |
| 2026-12-15 | Brands are first-class: `public.brands`, `products.brand_id`, snapshot rules, the live migration + parity test, and the SW cache-bump rule. |
| 2026-12-16 | Storefront Liquid Glass redesign: `--shop-*` tokens in `@layer screens`, `shop-icons.js` / `shop-chrome.js`, the hook contract checker, storefront screenshot presets and the light-only UI rules. |
| 2026-12-19 | Storefront Phases 9–10: drawer categories section (lazy, memoized `home()`, current-category state, retry), product card rebuilt from scratch (square stage, solid wishlist, full-width add CTA, wishlist reuse), new tests and SW cache `dium-v24`. |
| 2026-12-19 | Storefront Phase 11: hero slider (`storefront_hero_slides`, admin RPCs + settings manager, autoplay interval, `ShopHome.mount` arrows/dots/swipe/keyboard/autoplay/reduced-motion, lazy later slides, legacy hero carry-over), new SQL/Node tests, SW cache `dium-v25`. |
| 2026-12-20 | Storefront Phase 12: smart search suggestions (`storefront_search_suggest` + folding/typo helpers, shared haystack in `storefront_search`, `shop-search.js` combobox dropdown with highlight, keyboard, debounce, cache, empty state and view-all), new SQL/Node tests, SW cache `dium-v26`. |
| 2026-12-20 | Storefront Phase 13: fixed the mobile cart layout (scoped the header `.shop-cart` icon rule so the `/cart` wrapper no longer collapses to 44 px; new mobile line area grid with in-flow remove button, `.shop-cart__foot` control row, wrapping long names, sticky summary/checkout kept; desktop unchanged), new cart layout test + `storefront-cart` screenshots, SW cache `dium-v27`. |
| 2026-12-20 | Storefront Phase 14 (e-Namad): `site/shop/shop-config.js` single source of truth; shared footer rendered by `shop-chrome.js` with `#enamad-slot` + optional complaint link; `/contact`, `/terms`, `/privacy`, `/shipping-returns` trust pages; checkout links to terms/returns; sitemap updated; `tests/storefront-trust.test.js` + contrast/hooks/docs. |
| 2026-12-21 | Storefront improvements Phases 1–5: cart variant picker/deferred shipping/checkout overflow/terms modal; shipping methods (`017`, `alopeyk_cities`, Alopeyk courier fee 0); phantom stock/backorder (`018`, `backorder_qty`, `storefront_check_backorder`, manager fields/badges, Telegram line, pre-payment notice + Alopeyk delay softening); new home layout (`019`, 16 products + discounted/newest, delivery strip, 2×2 brands/categories, snap rows, desktop grid); single-source FAQ + `/faq` + mobile footer redesign (`shop-faq.js`, `/faq` shell, 16 shells synced, JSON‑LD when answers on page); SW `dium-v32`. |
| 2026-12-21 | Phase 1: in-label terms button/modal; inventory partial price saves (`020_inventory_price_save.sql`, `Calc.pricePatch`, no repaint/reload); phantom never added to real stock; public storefront payloads booleans only, `max_qty_per_line` + atomic generic stock errors (`021_storefront_hide_stock.sql`). |
| 2026-12-21 | Phase 2/2b: native `<select>` variant pickers (PDP, cart, quick-add, wishlist) with size-label inference, disabled placeholder/unavailable options; PDP hero gallery (4:5 mobile / 1:1 desktop, contain, thumbnails, RTL arrows, swipe/keyboard, counter, variant image sync); `storefront-variants` / `storefront-gallery` screenshots; SW cache bumped through `dium-v37`. |
| 2026-12-21 | Phase 3: refreshed manager/storefront/cart/gallery/variant screenshots; all suites green (`run-tests` 240, SQL 33/33, `tests.html` 203, Deno 23). |
| 2026-12-21 | Phase 4: fast inventory workspace (`site/inventory.js`, compact sticky row table, 40-row incremental render, token search, keyboard/paste column, dirty batch save + unsaved guard, receive goods matrix, bulk variant creation with existing-stock guard, bulk price preview/undo, stocktake dirty model); `022_inventory_bulk.sql` (`adjust_stock_batch`, `add_variants_batch`) + DB fallbacks; 40-product/300-variant fixture and 390/1280 screenshots; `inventory-bulk`/`inventory-price-save` tests (54/26) and SQL inventory tests. |
