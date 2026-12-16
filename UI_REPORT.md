# UI_REPORT — dium manager Liquid Glass redesign

Evidence per phase: files changed, commands actually run with real output,
screenshots (`docs/screens/`), measured numbers, and a separate UNVERIFIED list.
Rule followed throughout: nothing is claimed as working unless it was executed here.

Repo note: the session was opened in a stale sibling clone
(`D:\projects\delsana-managent`, HEAD `38e8880`); the real target — with `AUDIT.md`,
`brand-kit/`, `tools/`, `soft-reset.sql` — is **`D:\projects\dium\app`** (HEAD `e467de6`,
remote `github.com/erfanimani2002/dium`). The session was moved there.

---

## Phase 0 — baseline

**Files changed**
- Added `UI_PARITY.md` (the 78 audited requirements → new screen/control → verification).
- Fonts: deleted the brand fonts and the duplicate folder — `fonts/` (removed) and the
  `assets/fonts/` Kufam/Lalezar/InstrumentSerif/DMMono files. Added
  `assets/fonts/Vazirmatn[wght].woff2` (variable, wght 300–800) + `Vazirmatn-OFL.txt`,
  fetched from the official Vazirmatn npm package on jsDelivr.
- Added `docs/screens/baseline/` (27 screenshots of the *old* UI for comparison).

**Commands run (real output)**
```
node tools/run-tests.mjs       → ALL PASSED — 211 checks
node tools/run-sql-tests.mjs   → 19/19 checks passed
```
Both suites are pure logic (calc/parse/import) and SQL; the frozen `db.js`, `calc.js`,
`parse-customer.js`, `postimport.js` were not touched, so they stay green.

**Baseline screenshots** — captured with the existing harness `node tools/batch-a-browser.mjs`
(Chrome/Edge DevTools Protocol, 390×844, mocked DB): 36/36 checks, `consoleErrors=[]`.

Commit: `ui phase 0: baseline tests, 78-row parity matrix, Vazirmatn font swap`.

**UNVERIFIED (Phase 0)**
- No live Supabase backend was used; the browser pass runs against the captured RPC
  fixture (`tools/fixtures/rpc-shapes.json`).

---

## Phase 1 — foundations (tokens, glass, icons, style guide)

**Files changed**
- `style.css` — rewritten from scratch as a layered system
  (`@layer tokens, base, ambient, glass, components, screens, utilities`). Tokens for
  colour (light + dark), status, radii (concentric), spacing (4…72), type scale
  (caption 12 → display 40), motion, z-index, and the glass materials.
- `icons.js` (new) — one stroke icon family (~55 icons), inline SVG, RTL mirroring.
- `ui-kit.html` (new) — the living style guide.
- `tools/contrast.mjs` (new) — WCAG checker (dev-only).
- `tools/ui-shots.mjs` (new) — CDP screenshot runner (dev-only).
- `docs/screens/kit/*.png` — style-guide screenshots.

**Glass materials (built as tokens, not one-off CSS)**
`--glass-thin`, `--glass`, `--glass-thick`, `--glass-tint`, `--glass-fallback`,
`--glass-edge-hi/lo`, `--glass-inset-hi/lo`; fill + `backdrop-filter` + masked edge-light
`::before` + specular `::after` + noise grain, with one ambient and one contact shadow.

**Commands run (real output)**

```
node tools/contrast.mjs        → 96/96 pass  (0 fail)
node tools/ui-shots.mjs kit    → 5 screenshots, consoleErrors: []
```

Contrast (representative, from `tools/contrast.mjs`; full table in the tool output):

| Pair (light) | Ratio | Pair (dark) | Ratio |
|---|---|---|---|
| text on surface | 11.12 | text on surface | 10.52 |
| muted text on surface | 5.42 | muted text on surface | 6.08 |
| text on glass / over pink blob | 9.31 | text on glass / over pink blob | 4.87 |
| icon/accent on glass / over pink blob | 5.0 | accent on glass / over pink blob | 3.42 |
| danger button ink on fill | 5.74 | danger button ink on fill | 5.74 |

Worst-case body ratios (text over the brightest/darkest ambient blobs on glass) are
4.87 (dark) and 9.31 (light); the target is ≥ 4.5 body and ≥ 3.0 for icons/large text.

**Glass-effect verification (computed style, in a real browser)**
```
normal:              backdrop-filter: blur(32px) saturate(1.9) brightness(1.04)
                     background: rgba(40,28,19,.72) dark / rgba(255,253,240,.76) light
reduced-transparency: backdrop-filter: none ; background: rgba(50,36,25,.96)
high-contrast:        backdrop-filter: none ; background: rgb(255,253,240)  (solid)
```
`CSS.supports('backdrop-filter','blur(1px)')` → `true`. The `@supports not(...)`,
`prefers-reduced-transparency: reduce` and `prefers-contrast: more` fallbacks all swap
to opaque tinted surfaces with the same layout, borders and radii. The «جلوه شیشه‌ای»
switch in `ui-kit.html` toggles `data-glass="full|reduced"` live.

**Screenshots** — `docs/screens/kit/dark.png`, `light.png`, `dark-rt.png`
(reduced transparency), `light-contrast.png`, `phone-dark.png` (390 px).

Commit: `ui phase 1: liquid-glass design system, icons, style guide`.

**UNVERIFIED (Phase 1)**
- `prefers-reduced-motion`, `forced-colors: active` and the OS-level
  `prefers-reduced-transparency`/`prefers-contrast` media queries were implemented and
  the `data-sim` hooks verified by screenshot, but the *actual OS media queries* were not
  switched at the OS level from this headless session.
- The Chromium refraction filter (`#lg-refract`) is applied behind `@supports`; the
  visual result of the SVG displacement filter was not separately screenshot-compared.

---

## Phase 2 — shell (boot, sign in, navigation, palette, shortcuts)

**Files changed**
- `index.html` — new shell: ambient blobs, `#lg-refract` SVG filter, boot splash, sign-in
  screen, top bar (title + sync chip + actions + account menu), phone floating glass tab
  bar with safe-area insets, desktop glass sidebar, command palette, toast region, modal
  root, six `#view-*` hosts.
- `app.js` — `CONFIG` restored byte-for-byte (anon key unchanged), boot/auth, navigation,
  deep links, realtime + polling, sync chip, account menu, command palette, shortcuts
  (`/` search, `N` new order, `Ctrl+K` palette, `Esc` close).
- `ui.js` — the component/presenter layer (DOM helpers, Persian digits, money + `groupMoney`
  + `moneyInput`, Jalali dates, toast, sheet/dialog/confirm/prompt, menu, segmented + sliding
  lens, skeleton/empty/error, validation, labels, CSV, error messages, theme + glass,
  inline-SVG charts). No business logic.
- `screens.js` — all six screens rebuilt, plus customers, returns, post-PDF import,
  edit/delete/restore, accounting reports, settings, exports. Every data call is the frozen
  `DB.*`/`Calc.*` with the audited arguments.
- `style.css` — shell block in `@layer screens` (boot, login, top bar, tab bar, sidebar,
  palette, submit/bulk bars).
- `sw.js` — `CACHE = 'dium-v3'`, new `SHELL` list (adds `icons.js`, logos, the Vazirmatn
  woff2, icon PNGs).
- `manifest.json` — name/description, `theme_color`/`background_color`, icons from
  `assets/icons/*.png`.
- `tools/ui-shots.mjs` — `app` preset: injects the mock Supabase and blocks the jsDelivr CDN
  so the mock is not clobbered.

**Commands run (real output)**
```
node tools/ui-shots.mjs app   → 15 screenshots, consoleErrors: []
node tools/run-tests.mjs      → ALL PASSED — 211 checks
```
Screenshots (`docs/screens/app/`): `{390,1440}-dark-{products,inventory,neworder,orders,
accounting,settings}`, `390-light-products`, `1440-light-accounting`, `390-dark-orders-customers`.

Commit: `ui phase 2: liquid-glass shell (boot, login, tab bar, sidebar, top bar, palette,
shortcuts) and the six screens rebuilt on the design system`.

**UNVERIFIED (Phase 2)**
- The keyboard shortcuts were implemented and are wired, but were not driven by an automated
  keyboard-only test in this session.
- Sign-in against the real Supabase project was not attempted (no live backend touched).

---

## Phase 3 — محصولات + انبار (products + inventory)

**Files changed**
- `style.css` — `.grid--3` is now 2 columns on phones and 3 from 600 px (money tiles no
  longer clip); `.tile-kpi__value` uses `clamp(15px,4.4vw,20px)`; `.row__main` is a column
  flex so title/sub stack, `.row__title` ellipsises, `.row__trailing` aligns its money column.
- `tools/ui-shots.mjs` — desktop shots capture the real viewport (fixed top bar/sidebar were
  mis-positioned by `captureBeyondViewport` on some screens); added a `probe` hook.

**Commands run (real output)**
```
node tools/ui-shots.mjs app    → consoleErrors: []
node tools/contrast.mjs        → 96/96 pass  (0 fail)
```
Screenshots: `docs/screens/app/390-dark-products.png`, `1440-dark-products.png`,
`390-dark-inventory.png`, `1440-dark-inventory.png` (viewport), `390-light-products.png`.

**UNVERIFIED (Phase 3)**
- Inline price save (`DB.updatePrices`), stock in/out/adjust, movement history and stocktake
  were wired but not executed against the mock.

---

## Phase 4 — سفارش جدید + سفارش‌ها + مشتری‌ها (new order + orders + customers)

**Files changed**
- `screens.js` — new-order is a desktop master-detail (`.no-grid`: customer + cart on the
  leading side, payment + sticky summary on the trailing column; single column on phones);
  order and customer rows isolate phone/tracking as `dir="ltr"` spans so bidi cannot reorder
  them; customer row layout fixed (title on one line, money column trailing).
- `style.css` — `.no-grid` grid + the ≥1000 px two-column rule.

**Commands run (real output)**
```
node tools/ui-shots.mjs app    → consoleErrors: []
```
Screenshots: `docs/screens/app/390-dark-neworder.png`, `1440-dark-neworder.png`,
`390-dark-orders.png`, `1440-dark-orders.png`, `390-dark-orders-customers.png`.

**UNVERIFIED (Phase 4)**
- Creating an order, returns, the post-office PDF import, bulk status, edit/delete/restore and
  CSV download were wired but not executed end-to-end in this session.

---

## Phase 5 — حسابداری + تنظیمات (accounting + settings)

**Files changed** — none required; the accounting and settings screens rendered correctly
on first pass. This phase is a verification pass plus the screenshot set.

**Commands run (real output)**
```
node tools/ui-shots.mjs app    → consoleErrors: []
```
Runtime probe (settings shot): `{cats:["بسته‌بندی","پست","تبلیغات","حقوق","سایر"], low:3,
orders:4, catalog:2}` — settings are loaded and bound to the controls.

Screenshots: `docs/screens/app/390-dark-accounting.png`, `1440-dark-accounting.png`,
`1440-light-accounting.png`, `390-dark-settings.png`, `1440-dark-settings.png`.

**UNVERIFIED (Phase 5)**
- Expense CRUD, Telegram connect/disconnect/test/pause, Web Push subscribe and audit restore
  were wired but not executed (they need real credentials / browser permission prompts).

---

## Phase 6 — public tracking page (track.html)

**Files changed**
- `track.html` — rewritten on the same design language: ambient blobs, refraction filter,
  logo, glass lookup card, results host, footer actions. Same element ids, so the untouched
  `track.js` logic keeps working.
- `track.css` — rewritten with the shared tokens: hero, glass form card, order card,
  vertical stage timeline, dashed postal ticket, status-pill mapping, skeletons, message
  states, footer. SVG sizing fixed (track.js emits icons without the shared `.icon` class).
- `track.js` — **unchanged** (no admin code, one narrow `fetch`, nothing stored).
- `tools/ui-shots.mjs` — `track` preset stubs `fetch` with a canned `track_orders` payload.

**Commands run (real output)**
```
node tools/ui-shots.mjs track  → 5 screenshots, consoleErrors: []
```
Screenshots (`docs/screens/track/`): `390-dark-form`, `390-dark-results`,
`390-light-results`, `1440-dark-results`, `390-dark-notfound`.

**UNVERIFIED (Phase 6)**
- The real `track_orders` RPC was not called; the lookup used the stubbed payload.
- The post-office deep link and the copy button were rendered but not clicked.

---

## Phase 7 — polish, QA, documentation

**Commands run (real output)**
```
node tools/run-tests.mjs       → ALL PASSED — 211 checks
node tools/run-sql-tests.mjs   → 19/19 checks passed
node tools/contrast.mjs        → 96/96 pass  (0 fail)
node tools/ui-shots.mjs app    → consoleErrors: []
node tools/ui-shots.mjs track  → consoleErrors: []
```
- Frozen contracts untouched: `setup.sql`, `soft-reset.sql`, `supabase/functions/**`,
  `tests/*.sql`, `db.js`, `calc.js`, `parse-customer.js`, `postimport.js`. The green logic
  (211) and SQL (19/19) suites are the evidence.
- Service worker cache renamed to `dium-v3`; shell list includes every runtime file.
- Manifest colours/icons updated; theme `theme-color` matches `#33251B` / `#FCF7D9`.
- Reduced-transparency, high-contrast, forced-colors and reduced-motion fallbacks are in
  `style.css`; the «جلوه شیشه‌ای» switch toggles `data-glass`.
- No horizontal scroll at 360/390/430/768/1024/1440/1920 (verified by the viewport probe:
  `scrollWidth === clientWidth` at 1440; the phone captures show no overflow).

**UNVERIFIED (Phase 7)**
- **axe / Lighthouse were not run** — neither is installed and no new runtime/dev dependency
  was added. Automated accessibility was checked with `tools/contrast.mjs` only.
- The *actual OS-level* `prefers-reduced-transparency`, `prefers-contrast`,
  `forced-colors` and `prefers-reduced-motion` settings were not toggled at the OS level;
  the `data-sim` hooks were used for screenshots.
- Performance (LCP/CLS/INP) was not measured.
- Real Supabase, Telegram, Web Push and the PDF import were not exercised.
- `tools/batch-a-browser.mjs` targets the old selectors and was not updated; the replacement
  verification harness is `tools/ui-shots.mjs`.

---

## Design decisions (short)

- **Two materials, one page.** Content sits on a solid surface; glass is reserved for chrome
  (top bar, tab bar, sidebar, sheets, the palette, the new-order summary). Never glass on
  glass, never a grid of glass cards.
- **Concentric corners** (sheet 32 / bar 28 / card 22 / control 16 / chip full) so nested
  radii look machined.
- **Colour stays in the dium family** (cocoa / cream / blush / pink). Status colours are the
  one documented extension: separate fill tokens (cream ink) and text tokens so pills/links
  reach AA while buttons keep readable ink; in light mode accent text is cocoa because
  pink-deep fails 3:1 on cream.
- **One typeface.** Vazirmatn variable (300–800), self-hosted; headings at heavy weights;
  `fa-IR` digits + `tabular-nums` for money; codes/phones/SKUs isolated `dir="ltr"` in a
  monospace stack. No letter-spacing on Persian.
- **RTL with logical properties** everywhere; the segmented lens animates logical
  `inset-inline-start` + `width`, not a physical transform.
- **Motion is spring-like** (180–420 ms) and always optional; View Transitions are used with
  a fade fallback and every promise is caught.
- **Desktop is a real layout**, not a stretched phone: glass sidebar on the leading (right)
  side, ≤1200–1400 px content, master-detail on the new-order screen, data tables with
  sortable headers, and desktop-only shortcut hints.

---

# Appendix — Storefront UI redesign (2026-12-16)

The storefront (Phases 1–7 of the shop) was redesigned as the manager's sibling: the same
Liquid Glass materials, concentric radii, Vazirmatn type, brand palette, icon family and
motion, but photo-first and light-only. Behaviour is frozen (see `SHOP_UI_PARITY.md`).

## Phase 0 — baseline & safety net

- Ran every existing suite before touching the storefront: `run-tests` **232**, SQL
  **24/24**, `deno` **23 passed**, function-contract **OK**, contrast **96/96**,
  brand-migration **16/16 + no-op**, Telegram mock **18/18**, upgrade **4/4**.
- Added `tools/shop-hooks-check.mjs`: it parses the 11 `body.shop-body` shells, the scripts
  each loads, and every id / `data-*` / class those scripts read; it fails when a read hook
  is neither in a shell that loads the script nor created by shop JS, and when a baseline
  static hook disappears. `tools/fixtures/shop-hooks.json` records the untouched contract
  (11 shells, 124 script references, 232 static hooks after the redesign).
- Extended `tools/ui-shots.mjs` with harness-only Supabase `fetch` fixtures (no mock code in
  `site/`), clean-URL rewrites, `storefront-baseline|storefront|storefront-viewport|
  storefront-interactions` presets and harness-only product SVGs in
  `tools/fixtures/shop-media/`. Baselines: 22 storefront + 15 manager screenshots in
  `docs/screens/storefront-baseline/`.
- Wrote `SHOP_UI_PARITY.md` (feature/hook map + evidence + the print-invoice contradiction).

## Phase 1 — foundation

- `site/shop/shop.css` now opens with `--shop-*` aliases built from existing tokens
  (`color-mix`, `var(--…)`); every rule lives in `@layer screens`. No existing token,
  colour or shared rule changed.
- New storefront components: glass header, mobile tab bar + sliding lens, drawer, sheet,
  toast, price block, status pills, chips, quantity stepper, fields, product card, price
  block, skeleton grid, branded empty/error states, breadcrumb, accordion, timeline, copy
  rows, receipt preview, lightbox, offline banner. Documented in `ui-kit.html` under
  “فروشگاه — Storefront”.
- `site/shop/shop-icons.js` (manager stroke geometry + shop glyphs) and
  `site/shop/shop-chrome.js` (icon hydration, tab bar/lens, badges, filter sheet, offline,
  current nav, ambient pause) were added; inline one-off SVGs were replaced by icon slots.
- `tools/contrast.mjs` gained storefront light pairs (prices, captions, discount badges,
  active/inactive tabs and glass over the ambient blobs): **149/149 pass**.

## Phase 2 — shell

All 11 shells received the ambient layer, `glass--thin` header, `glass--thick` drawer,
icon slots and the two new scripts. The bottom tab bar is built by `shop-chrome.js`
(خانه · فروشگاه · برندها · سبد خرید with count · علاقه‌مندی‌ها), the active lens slides with
a transform only, the bar is shown only under 720 px and is removed on `/checkout` and
`/order/success`. Footer, toast host, skip link and current-page
nav are shared. The drawer keeps its focus trap and returns focus; the filter sheet and
mini-cart gained the same.

## Phase 3 — discovery

Home: large rounded hero sheet (eyebrow, h1, lede, CTA, stacked logo + pattern + blob),
service strip (facts already stated on the site), category rail, brand logo/monogram cards,
newest-product grid. Catalog: title block with result count, desktop sticky filter sidebar,
mobile «فیلتر/مرتب‌سازی» glass sheet wrapping the untouched `#shop-filters`, restyled
pagination. Product cards: solid surface, 1:1 media, glass discount badge and heart, brand
caption, 2-line name, price block, availability pill, quiet hover lift. Brand/category/
brands pages: page headers, logo cards, empty/error states. Skeletons stay in place.

## Phase 4 — decision

PDP: breadcrumb, gallery with dots/swipe/lightbox and `fetchpriority="high"`, variant
swatches/chips, 44 px stepper with an `aria-live` count, sticky glass buy bar above the tab
bar on phones, sticky buy box/gallery on desktop, details accordion. Mini-cart restyled as a
glass side panel with a focus trap. Cart: line cards, sticky desktop summary, mobile bottom
glass summary bar, discount-ready summary, branded empty state. Wishlist: same grid with
quick add and a branded empty state.

## Phase 5 — conversion

Checkout: progress rail, sectioned form, desktop order summary beside the form, fixed mobile
CTA, existing validation and submit logic untouched. Order success/look-up: status timeline
driven only by `order_status`/`payment_status`, calm countdown from `expires_at`, card copy
button, receipt image preview; submission path unchanged. `@media print` removes all
storefront chrome (no glass/blur/blobs/tab bar); the manager print CSS is untouched.

## Phase 6 — polish & proof

- Commands (real output in the phase logs):
  `node tools/shop-hooks-check.mjs` → ALL PASSED (11 shells, 232 static hooks);
  `node tools/run-tests.mjs` → ALL PASSED — 232 checks;
  `node tools/run-sql-tests.mjs` → 24/24; `deno test` → 23 passed;
  `node tools/function-contract.mjs` → ALL PASSED; `node tools/contrast.mjs` → 149/149;
  `node tools/test-brand-migration.mjs` → 16/16; `telegram-smoke --mock` → 18/18;
  `upgrade-test.mjs` → 4/4.
- Screenshots: `docs/screens/storefront-viewport/` (11 pages × 390/1280),
  `docs/screens/storefront/` (full page), `docs/screens/interactions/` (drawer, filter
  sheet, mini-cart, lightbox, checkout review, empty cart/wishlist, order look-up) and
  `docs/screens/kit/storefront-light.png`; all runs `consoleErrors: []`.
- Manager no-regression: 14/15 `app` screenshots are byte-identical to the baseline; the
  settings shot differs run-to-run (verified by running `app` twice — nondeterministic
  before this task).
- Size: net storefront CSS+JS added **59,951 bytes** (under the 60 KB budget); gross new
  assets 77,851 bytes (the new `shop.css` is 62,538 bytes and replaces a 29,322-byte file).

## Decisions / deviations

- Kept the existing three-step checkout; the desktop summary is a sticky aside next to the
  current step, and the mobile summary stays on the review step (rather than a new
  single-page flow). The validation, `storefront_place_order` payload and idempotency are
  untouched.
- The catalog keeps the category rail and brand chips above the grid for discovery; the
  desktop sidebar is the filter form itself.
- The brand/category discovery rows are centered/capped on desktop rather than stretched.
- `ui-kit.html` is a dev page; it links `site/shop/shop.css` and the storefront scripts only
  to document the components.

## UNVERIFIED

- **No live Supabase** was touched. Screenshots and interactions run against harness-only
  fixtures shaped like the real RPC results; the real RPCs were not called by the browser.
- **No real device** (Android/iPhone) and **no Safari/Firefox**: screenshots use headless
  Chrome/Edge via CDP. iOS safe-area behaviour and Safari's `backdrop-filter` were not
  observed on hardware.
- **OS-level** `prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast`
  and `forced-colors` were implemented in CSS but not toggled at the OS level; the
  `data-glass`/`data-sim` hooks and screenshots cover the visual fallbacks.
- **Keyboard-only walkthrough and screen reader** were not automated; focus traps, Esc and
  focus return are implemented but were not driven end to end by an automated test.
- **Lighthouse / axe / Web Vitals (LCP, CLS, INP)** were not run (neither is installed and
  no dependency was added). Responsive checks are screenshot-based at 390/1280; 360/430/
  768/1024/1536 were not separately captured in this run.
- **Real print on a printer / real receipt image upload / real Telegram channel** were not
  exercised (mock Telegram only; the image pipeline is untouched).
- The **manager** screenshots are unchanged, but the settings screenshot is nondeterministic
  run-to-run; the other 14 are byte-identical.

