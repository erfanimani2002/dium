# AUDIT — masterprompt sections 3 and 5

Date: 2026-12-13 (Batch A, B and C applied 2026-12-14)
Repository: `D:\projects\dium\app`  
HEAD audited: `0f08067 fix 2: add real RPC behaviour tests and delete the fake section 8 suite`  
Batch A/B/C base: the audit HEAD; the fix commits are recorded in git, not in this header.
Scope: `masterprompt.md` §3 (six tabs) and §5 (money, stock, profit) only.  
Method: the original audit read the current UI control, followed its `DB.*` call, and
read the RPC/SQL that implements it (no code changes at that time). Batches A, B and C
re-read each touched path after the fix and ran the full test suites plus a browser pass;
evidence is in the rows and in “Verification actually run” at the end.


Status legend:

| Status | Meaning |
|---|---|
| `DONE` | The requirement is implemented and the path from the UI control to the RPC/SQL (or from the report RPC to its test) was traced. |
| `PARTIAL` | Some of the requirement exists, but a named part is absent, bypassed, or only partly wired. |
| `MISSING` | No real implementation was found. |

Summary: **78 audited requirements — 78 `DONE`, 0 `PARTIAL`, 0 `MISSING`.**

Batch A fixed the deep-link handler, PDF.js local sourcing, filtered orders CSV, and
edit-order add/remove plus mixed switching, and corrected the navigation/segment
evidence. Batch B fixed inventory row margin/stock value, movement-history kind/date
filters with real paging instead of the silent 300-row cap, the stocktake difference
column, and customer sort (server-side). Batch C closed the accounting layer:
`report_payment_split` and `report_expenses` RPCs with hand-calculated SQL tests, the
cost-of-goods tile, four inline-SVG charts (time series, top-10 by profit, payment split,
expense categories), server-ranked top-10 by quantity and by profit, and a CSV export for
every accounting table.

Fix 6 addresses an independent review (security and upgrade-path defects); see the
section below.

---

## Independent review fixes (fix 6 — security and upgrade)

An independent review of the pushed branch found four defects. Each was turned into
a failing test first, then fixed. No feature code changed.

| # | Defect | Fix | Test that failed first |
|---|---|---|---|
| 1 | `soft-reset.sql` called `public.assert_soft_reset_allowed`, which only exists in the new `setup.sql`, so it failed on the real (old) database. | The guard is inlined into `soft-reset.sql` (counts orders/products/audit with `undefined_table` guards); the file no longer calls any new function. | `tools/upgrade-test.mjs` case “old setup” |
| 2 | With migration 015 applied, `profiles_role_check check (role = 'owner')` rejected the reset's `role = 'admin'`. | `soft-reset.sql` drops `profiles_role_check` before rewriting the role; `setup.sql` re-adds the `admin` check. | `tools/upgrade-test.mjs` case “old setup + migration 015” (fails with `violates check constraint "profiles_role_check"` when the drop line is removed) |
| 3 | The old `delsana-tracking-reminder` cron job was never unscheduled. | Added to the `cron.unschedule` list in `soft-reset.sql`. | Covered by the upgrade path (the unschedule block is exercised against a database that has the old jobs). |
| 4 | Supabase grants EXECUTE on every new function to anon/authenticated/service_role. `setup.sql` only revoked `public, anon`, so a signed-in non-member could call `apply_stock_delta` (stock), `claim_outbox` and `queue_tracking_missing`; `assert_soft_reset_allowed` was created after the revoke and was also exposed. | `setup.sql` now revokes from `public, anon, authenticated, service_role`, revokes the late-created `assert_soft_reset_allowed` explicitly, and no longer grants the internal `apply_stock_delta`/`refresh_product_availability`. | `tests/privileges.sql` |

New/changed tests and harness:

- `tests/privileges.sql` (new) — compares, per role, every executable public function to
  an explicit allowlist (anon: `track_orders`; authenticated: the RLS helpers plus the
  application RPCs; service_role: the backend jobs), asserts the four internal functions
  are not executable by anon/authenticated, then sets the outsider claim and calls all 36
  member-gated write/report RPCs, asserting each is refused with the Persian
  permission error.
- `tools/run-sql-tests.mjs` (bootstrap) — puts pgcrypto in an `extensions` schema and
  runs `alter default privileges in schema public grant execute on functions to
  anon, authenticated, service_role`, so the harness reproduces the Supabase default
  that hid the privilege bug.
- `tools/upgrade-test.mjs` (new) — loads `git show cd1434d:setup.sql` (with and without
  `migrations/legacy/015_dium_owner_variants_inventory.sql`), runs `soft-reset.sql`
  **unmodified**, then `setup.sql`, and asserts the catalogue/settings come back, the
  owner profile ends as `admin`, the guard exists and the internal writer is not leaked.
  It also seeds a business row and asserts the reset refuses.

---

## Task 4 — Telegram bot after the rebuild (masterprompt §7)

Files changed: `supabase/functions/_shared/format.ts`, `format.test.ts`, `telegram.ts`,
`push.ts`, new `webhook.ts`; `supabase/functions/notify/index.ts`, `send-invoice/index.ts`,
`test-notify/index.ts`, `telegram-webhook/index.ts`; new `tools/telegram-smoke.mjs`,
`tools/telegram-smoke-deno.ts`, `tools/function-contract.mjs`,
`tools/capture-function-fixtures.mjs`, generated `supabase/functions/_shared/captured.ts`.

| Requirement (§7) | Status | Evidence |
|---|---|---|
| New `Order` type (`{name, variant_name, qty, sale}`, no `owe`/`h_share`/`discount_bearer`); helia/mahdi/bearer labels removed; title «دلسانا» → «دیوم» | `DONE` | `format.ts` has no `BEARER_LABEL`, `bearerLabel`, `owe`, `h_share` or `discount_bearer`; `BRAND = 'دیوم منیجر'`. |
| Invoice lists items with variant names, subtotal, discount, shipping, total, method (Snapp/cash split for mixed) and a profit line | `DONE` | `buildInvoice` prints `• name / variant × qty — sale`, `جمع کالاها`, `تخفیف`, `ارسال`, `مبلغ کل مشتری`, `پرداخت کالا`, the mixed split lines, `دریافتی اسنپپی`/`نقدی`, `کارمزد اسنپپی`, `واریزی اسنپپی`, `📈 سود`. |
| Channel post omits the profit line (owner confirmed in Task 4) | `DONE` | `buildChannelText` shows customer/date/tracking/status only; `format.test.ts` asserts the channel text excludes `📈 سود` and every amount. |
| Kept events only (`order_created`, `status_changed`, `tracking_changed`, `pin_changed`, `tracking_missing`); product events removed | `DONE` | `setup.sql:2270-2301` emits exactly those four kinds; `mergeEvents`/`notify` handle only them; the product/edit/delete builders are gone. |
| `telegram-webhook` link flow kept, texts rebranded | `DONE` | `_shared/webhook.ts` holds `/start`, `/stop`, `/help`, ignore; `telegram-webhook/index.ts` is a thin `Deno.serve`; messages name «دیوم منیجر». |
| Fixtures from real payloads (setup.sql on PGlite; cash/Snapp/mixed with variant+discount; status/tracking) | `DONE` | `tools/capture-function-fixtures.mjs` writes `captured.ts` (3 orders, 9 outbox rows, members, settings, chats, links, push subs). |
| Assert no message contains undefined/NaN/دلسانا/helia/mahdi and text totals equal stored values incl. the pure Snapp surcharge | `DONE` | `format.test.ts` builds every message from `captured.ts` and asserts the money invariants and the surcharge line. |
| `tools/telegram-smoke.mjs --mock` (send/edit/delete/webhook link) | `DONE` | 15/15 checks against a local Bot API mock driving the real `telegram.ts` and `webhook.ts`. |
| Every table/column/RPC under `supabase/functions/` exists and the RPC is executable by the role used | `DONE` | `tools/function-contract.mjs`: 7 tables, 27 columns, 1 RPC (`claim_outbox` → `service_role`). |
| Do not deploy | `DONE` | nothing deployed; commands printed below. |

Deploy commands (owner runs these; nothing was deployed here):

```text
supabase functions deploy notify --no-verify-jwt
supabase functions deploy telegram-webhook --no-verify-jwt
supabase functions deploy send-invoice
supabase functions deploy test-notify
```

The Telegram webhook still points at `telegram-webhook` with the same secret header; do
not re-register it unless it is broken.

Owner assumptions (§5.3): (a) shipping fees and the Snapp surcharge stay excluded from
net sales and profit — kept; (b) the private channel post shows profit — **overridden by
Task 4**: the channel post omits the profit line, the invoice DM keeps it.

---

## Task 5 — verification and handover (masterprompt §8)

Full ordered run (real output):

```text
1) node tools/run-tests.mjs
   ALL PASSED — 211 checks

2) deno test supabase/functions/_shared/
   ok | 12 passed | 0 failed

3) node tools/run-sql-tests.mjs
   19/19 checks passed

4) tests.html in a browser (Chrome CDP, 390×844)
   164/164 rows PASS — «همه ۱۶۴ بررسی موفق»

5) node tools/telegram-smoke.mjs --mock
   15/15 checks passed

6) six tabs × dark/light at phone width (browser pass)
   12/12 tabs render, no undefined/NaN, no console errors

   node tools/batch-a-browser.mjs   (runs steps 4 and 6 plus the regression set)
   49/49 checks passed; consoleErrors=[] exceptions=[] logErrors=[]
```

Extra guards re-run in the same session: `node tools/upgrade-test.mjs` → `4/4`, and
`node tools/function-contract.mjs` → `ALL PASSED` (7 tables, 27 columns, 1 RPC).

SQL scenarios (§8) and where they live:

| Scenario | Test |
|---|---|
| Two orders for the last unit: exactly one succeeds | `tests/stock.sql` (sequential: first wins, second rejected) |
| Cancel twice restores once; admin edit applies only the difference; admin delete/restore keep stock | `tests/stock.sql`, `tests/behaviour.sql`, `tests/orders.sql` |
| Over-return rejected; restocked/non-restocked returns give the right profit and stock | `tests/orders.sql` |
| Variant price inheritance and snapshot immutability | `tests/orders.sql`, `tests/products.sql` |
| Four invariants over ≥5,000 combos + rounding parity | `tests/invariants.sql` + PGlite parity (8,000 + 18,000 points) in `tools/run-sql-tests.mjs` |
| Report RPCs, hand-calculated, incl. expenses/returns/Snapp receivables | `tests/reports.sql`, `tests/report_split.sql` |
| RLS: anon reads nothing; `track_orders` whitelist + rate limit | `tests/rls.sql` |
| Soft-reset refuses while business rows exist | `tests/reset_guard.sql` + `tools/upgrade-test.mjs` |

Fix made for step 4: `tests.html` had two stale rows in section «ترکیبی» — the
«ترکیبی + پیک» case called the default (post) shipping but asserted the courier
numbers. The `mixed()` helper now takes `shipping` and the case is genuinely courier
(`tests.html`), so all rows pass. Also added `<link rel="icon" href="icon.svg">` to
`tests.html` so the browser does not 404 on `/favicon.ico`. `tools/batch-a-browser.mjs`
now runs `tests.html` and the six-tab × two-theme pass and screenshots them
(`12-<theme>-<tab>.png`, `13-tests-html.png`).

### Owner run order

```text
-- 1) reset the business data and rebuild the schema (Supabase SQL editor)
soft-reset.sql          -- set confirm_data_loss = true only after CSV export
setup.sql

-- 2) deploy the Edge Functions
supabase functions deploy notify --no-verify-jwt
supabase functions deploy telegram-webhook --no-verify-jwt
supabase functions deploy send-invoice
supabase functions deploy test-notify

-- 3) deploy the frontend (index.html, *.js, style.css, assets/, sw.js, manifest.json)
```

### Owner assumptions (§5.3) — to confirm

1. Shipping fees and the Snapp surcharge (`total − payout`) stay excluded from net sales
   and profit (pass-through only). Kept as-is.
2. The private Telegram channel post shows profit → **Task 4 overrides this**: the channel
   post omits the profit line; the invoice DM keeps it.

### Not possible as written (§8)

- «Two orders racing for the last unit» is proven **sequentially** only; PGlite has a
  single connection, so a true two-connection race is UNVERIFIED.
- `tests.html` step: run headlessly through Chrome DevTools Protocol (no interactive
  browser here); the screenshots are the recorded evidence.

---

## 3. Target product: six tabs

### 3.0 Cross-cutting structure

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| 3.0.1 | One owner, any number of logins, single role `admin`, no page/shop split | `DONE` | `setup.sql:62-64` constrains `profiles.role` to `admin`; `setup.sql:66-80` defines the member gate used by every write RPC. No page-owner role is left in the schema. |
| 3.0.2 | No `hp`, `base_price`, `owe`, `h_share`, discount bearer, or page-claims ledger | `DONE` | The current `products` table is `setup.sql:143-156`, `orders` is `setup.sql:355-399`, and both use only `sale_price`/`purchase_price`, `items` jsonb, `discount`, and buyer money columns. The old columns/tables are absent from `setup.sql`. |
| 3.0.3 | Navigation is six tabs: محصولات · انبار · سفارش جدید · سفارش‌ها · حسابداری · تنظیمات | `DONE` | `index.html:88-126` now renders the six-tab bar: محصولات, انبار, سفارش جدید, سفارش‌ها, حسابداری, تنظیمات. There is no `مشتری‌ها` tab; `screens.js:266-268` routes old `customers` links to the orders tab and `screens.js:1233-1236` renders «مشتری‌ها» as a segment *inside* سفارش‌ها. `app.js:80-108` wires every tab via `Screens.show`, which scrolls to top (`screens.js:263-288`). |

### 3.1 محصولات (catalog)

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| 3.1.1 | Card list with photo, name, sale price, موجود/ناموجود pill, variant chips; search; filters all/available/unavailable/archived | `DONE` | `screens.js:288-338` builds the search and the four-option filter; `screens.js:340-388` renders the card with photo, name, sale price, availability pill (`productStatus`), stock, and active-variant chips. |
| 3.1.2 | Add/edit product with name, photo, sale price, optional variants, manual «ناموجود» switch, archive | `DONE` | `screens.js:397-547`: the sheet has name, sale/cost, photo picker, manual-unavailable and archive checkboxes, an add-variant editor, and calls `DB.saveProduct` then `DB.saveVariant` (`screens.js:518-538`). |
| 3.1.3 | Phone photo pick, browser compression (longest side 800 px, WebP/JPEG, target <150 KB), upload to public-read `product-photos`, store `photo_path` | `DONE` | `db.js:517-550` scales to 800 px, tries WebP then JPEG at decreasing quality until ≤150 KB; `db.js:552-562` uploads to the bucket and returns the path; `save_product` stores it at `setup.sql:1555-1562`; storage policies are created at `setup.sql:2411-2433`. |
| 3.1.4 | Variant = name + optional sale override + optional purchase override + own stock + available flag; blank inherits; variant product must order by variant; product stock = sum of variants (trigger) | `DONE` | `setup.sql:159-171` defines the variant columns; `setup.sql:212-304` recomputes `product.stock`/`available` and `variant.available`; `setup.sql:753-774` resolves `coalesce(variant price, product price)` and rejects a variant product ordered without a variant; the editor is `screens.js:397-484`. |
| 3.1.5 | Automatic status: available when stock > 0, or at least one active variant with stock > 0, unless manual-unavailable | `DONE` | `setup.sql:250-291` recomputes availability on product and variant writes; `setup.sql:212-247` recomputes it after stock changes. |

### 3.2 انبار (inventory)

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| 3.2.1 | Rows: photo, name, purchase price, sale price, margin %, exact stock (variants expand to one row each), stock value at cost | `DONE` | `screens.js:680-690` resolves each row's price and computes `stock × cost` and the margin with `Calc.unitPrices` (same formula as `report_inventory`), and `screens.js:709-721` renders both in an `.inv-meta` line under the name. Variant products still expand one row per variant (`screens.js:563-577`). `report_inventory` keeps its own server-side copy for the accounting screen. Browser evidence: the row shows «حاشیه ۲۳.۱٪ · ارزش ۳۱٬۵۰۰٬۰۰۰ تومان» for 63 × 500000. |
| 3.2.2 | Summary strip: total units, inventory value at cost, inventory value at sale price | `DONE` | `screens.js:593-620` sums units/cost/retail and renders the four stat boxes at `screens.js:615-619`. |
| 3.2.3 | Inline purchase/sale price editing, including variant overrides; a price edit never changes existing orders | `DONE` | `screens.js:634-661` builds inline inputs and calls `DB.updatePrices`; `db.js:197-199` calls `update_prices`; `setup.sql:1660-1696` updates product or variant prices only. Order lines are snapshots written at `setup.sql:766-786`, so later price edits cannot change them. |
| 3.2.4 | Stock actions in/out/adjust with a note; every change writes a `stock_movements` row with before/after | `DONE` | `screens.js:698-723` opens the action sheet with a note field and calls `DB.adjustStock`; `db.js:201-209` calls `adjust_stock`; `setup.sql:1699-1731` computes the delta and `setup.sql:307-351` writes `stock_before`/`stock_after` for every non-zero movement. |
| 3.2.5 | Movement history per item and global, filterable by kind and date | `DONE` | Per-item and global buttons still open `openHistory` (`screens.js:850-905`). It now renders kind/from/to controls (`screens.js:858-873`), requests one window at a time with `{ limit: 50, offset }` (`screens.js:900-905`), and appends a «نمایش موارد بیشتر» button while more rows exist — no silent 300-row cap. Rapid filter changes are sequenced so a stale response cannot overwrite the newest filter (`screens.js:891-909`). `DB.movements` (`db.js:215-235`) supports `kind`/`from`/`to` and explicit `limit`/`offset` paging. The kind labels were corrected to the real movement kinds `return_restock`/`cancel_restore` (`screens.js:845-848`). Browser evidence: first page 50 rows, load more reaches all 65 captured rows, kind `in` returns 50 all labelled «ورود», `cancel_restore` shows «لغو سفارش», and a future `from` date produces the empty state. |
| 3.2.6 | Stocktake mode: type counted quantity for many items, see a difference column, apply all as `stocktake` movements in one transaction | `DONE` | The mode exists (`screens.js:776-829`), collects counted quantities, highlights changed rows, and now renders an explicit difference per row (`counted − current`) that updates as the user types (`screens.js:792-812`). It still applies changed rows through one `stocktake_items` RPC (`screens.js:820`). `setup.sql:1734-1777` writes each difference as `stocktake` inside the single RPC transaction. Browser evidence: entering current + 7 shows «+۷» with the positive tone. |
| 3.2.7 | Low-stock list uses one global `low_stock_threshold` (default 3), editable in settings | `DONE` | Default seeded at `setup.sql:93-100`; the inventory filter uses it at `screens.js:584` and `screens.js:633`; the settings input saves it at `screens.js:2137` and `screens.js:2152`; `set_setting` validates it at `setup.sql:1789-1790`. |

### 3.3 سفارش جدید

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| 3.3.1 | Paste customer text to auto-fill name, phone, address, postal code | `DONE` | `screens.js:841-859` creates the paste box, calls `parseCustomerText`, and writes the four draft fields; `parse-customer.js` implements the parser and is covered by `tools/run-tests.mjs`. |
| 3.3.2 | Add products with a variant picker and live stock check | `DONE` | `screens.js:871-926` builds the picker with an active-variant selector; `addToCart` at `screens.js:879-891` calls `Calc.canSell` before adding; cart quantity changes re-check stock at `screens.js:1053-1060`. |
| 3.3.3 | Flat discount | `DONE` | `screens.js:935` and `screens.js:1028-1041` feed one flat amount to `Calc.calcOrder`; the server validates `discount > sub` at `setup.sql:796-798` and `setup.sql:491-496`. |
| 3.3.4 | Shipping method post or courier with the `post_fee` setting | `DONE` | `screens.js:936` selects post/courier; the preview uses `S.settings.post_fee` at `screens.js:1034`; `create_order` reads the setting at `setup.sql:691` and sets `shipping_fee` only for post at `setup.sql:800`. |
| 3.3.5 | Cash, Snapp, mixed payment with exact Snapp maths and split shipping payment | `DONE` | UI controls: `screens.js:936-1009`; submit passes method, shipping-payment method, cash/Snapp parts and multiplier at `screens.js:1124-1135`; the single SQL implementation is `order_amounts` at `setup.sql:450-590`, including the split at `setup.sql:504`, `548-550`, `568-578`. |
| 3.3.6 | Order note | `DONE` | `screens.js:946-947` and `screens.js:1131` send the note; `create_order` stores it at `setup.sql:829-833`. |
| 3.3.7 | Profit preview | `DONE` | `screens.js:1090-1102` renders `r.profit` and margin from `Calc.calcOrder` in the summary grid. |
| 3.3.8 | Server recomputes everything and rejects a mismatch with a clear Persian error | `DONE` | The client sends only items, method, discount, split inputs and multiplier (`screens.js:1121-1135`); `create_order` resolves prices/stock and calls `order_amounts` itself (`setup.sql:736-808`). Persian validation includes discount (`setup.sql:796-798`) and mixed-part mismatch (`setup.sql:512-545`). |

### 3.4 سفارش‌ها

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| 3.4.1 | Filters | `DONE` | `screens.js:1195-1204` builds search, status, payment, from/to and pinned filters; `filtered()` applies them at `screens.js:1210-1224`. |
| 3.4.2 | Status state machine | `DONE` | `setup.sql:850-896` validates each transition and routes cancellation through `cancel_order`; UI actions come from `UI.nextActions` at `screens.js:1320-1324`. |
| 3.4.3 | Tracking codes, including later-arriving codes | `DONE` | Status-change prompt and save: `screens.js:1353-1355`, `screens.js:1454-1462`; RPC `set_tracking` at `setup.sql:965-979`; bulk later-arriving codes at `setup.sql:1027-1065` and UI at `screens.js:1800-1812`. |
| 3.4.4 | Pinning | `DONE` | `screens.js:1326-1329` calls `DB.setPin`; `setup.sql:1013-1025` stores pin state/note/time; the pinned filter is `screens.js:1205`/`1278`. |
| 3.4.5 | Bulk status | `DONE` | `screens.js:1242-1267` selects orders and calls `DB.bulkStatus`; `setup.sql:935-963` applies only legal source statuses. |
| 3.4.6 | Post-office PDF import | `DONE` | `screens.js:1896-1906` loads `lib/pdfjs/pdf.min.js` and sets the worker to `lib/pdfjs/pdf.worker.min.js` (the vendored copy, no CDN); `screens.js` then reads the PDF, calls `PostImport.parseItems`/`matchRows`, and applies `DB.bulkSetTracking`; matching/parsing are covered by `tools/run-tests.mjs`. `tools/batch-a-browser.mjs` asserts the local file returns HTTP 200. |
| 3.4.7 | Edit | `DONE` | `screens.js:1514-1733` edits customer, address, note, discount, method, shipping and item quantities; `screens.js:1611-1669` adds a product/variant line and removes a line with a delete button; switching method to `mixed` auto-fills the cash/Snapp split (`screens.js:1594-1609`). It calls `DB.adminUpdateOrder`; `setup.sql:1283-1438` restores old stock and applies the new lines/money. Submitted line order is now preserved (`setup.sql:719-742`, `setup.sql:1343-1350`) instead of being re-sorted by random UUID. `tests/behaviour.sql` section J proves add/remove, line order and cash↔mixed edits with hand-calculated stock and money; `tools/batch-a-browser.mjs` drives the same flow in a real browser. |
| 3.4.8 | Delete and restore with audit log | `DONE` | `screens.js:1362-1372` calls `DB.adminDeleteOrder`; `setup.sql:1441-1462` restores stock and writes a delete audit row; the settings viewer at `screens.js:2296-2322` calls `DB.restoreOrder`; `setup.sql:1464-1513` re-applies stock and fails if it is insufficient. |
| 3.4.9 | Deep links | `DONE` | `app.js:51-81` reads `?view=`/`?order=` before `Screens.init`, clears it after applying, keeps `hashchange` routing at `app.js:236-240`, and `sw.js:135-158` sends `{type:'dium:deep-link', url}` from notification click so an already-open app reroutes without a reload. `Screens.show` uses `keepScroll` and `screens.js:293-315` scrolls the order into view and flashes it for 3 s. Browser evidence: cold start opens orders and flashes `o2`; notification message re-routes settings→orders and flashes `o1`; all checks passed. |
| 3.4.10 | Returns: full/partial, per-line quantity and restock, editable default refund, cannot exceed sold minus earlier returns, voidable | `DONE` | UI: `screens.js:1586-1660`; default refund is computed in SQL as `qty·sale − discount share` at `setup.sql:1140-1144`; over-return is rejected at `setup.sql:1130-1138`; restock movements are written at `setup.sql:1158-1167`; voiding reverses restock at `setup.sql:1173-1200`. |
| 3.4.11 | CSV export of the **filtered** list, UTF-8 with BOM | `DONE` | `screens.js:1226` calls `exportOrdersCSV(filtered())`, so status/date/search/payment filters are respected; `UI.downloadCSV` writes BOM at `ui.js:388-390`; `screens.js:1997-2008` exports only the rows it is given. Browser evidence: CSV contains the header + only `مشتری یک`. |
| 3.4.12 | Segment switch: «سفارش‌ها» \| «مشتری‌ها» at the top | `DONE` | `screens.js:1230-1234` renders the segmented control (as `<button>`, now styled with `.active` in `style.css`) and delegates to `renderCustomersInside` for the customers segment at `screens.js:1236-1239`. Browser evidence: the active segment has a non-transparent background and three customer rows render. |

### 3.5 مشتری‌ها

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| 3.5.1 | Derived, read-only, grouped by the last 10 digits of the normalized phone | `DONE` | `list_customers` groups on `right(regexp_replace(normalize_digits(phone),'[^0-9]','','g'),10)` at `setup.sql:2064`; `DB.customers` calls that RPC at `db.js:346-348`; the UI has no write controls. |
| 3.5.2 | Columns: name, phone, order count, total spent net of returns, average order, last order date | `DONE` | SQL returns exactly those fields at `setup.sql:2056-2062`, with `spent = sum(net − refunds)` at `setup.sql:2067-2068`; UI renders name, phone, order count, spent, average and last date at `screens.js:1696-1703`. |
| 3.5.3 | Search | `DONE` | `screens.js:1682-1685` creates the search input; `screens.js:1690-1693` filters name/phone. |
| 3.5.4 | Sort | `DONE` | `list_customers(p_sort text default 'last')` accepts `last`, `spent`, `orders`, `name` (and rejects anything else) at `setup.sql:2050-2085`; the old zero-arg overload is dropped first so re-applying `setup.sql` stays idempotent. `DB.customers(sort)` passes the parameter (`db.js:346-349`), and `renderCustomersInside` shows a sort `<select>` that refetches through the RPC (`screens.js:1915-1964`). `tests/products.sql` now asserts spend, order-count, name and invalid-sort behaviour. Browser evidence: choosing «بیشترین خرید» reorders through `list_customers('spent')`. |
| 3.5.5 | CSV export | `DONE` | `screens.js:1668-1674` exports all customer rows through `UI.downloadCSV`; BOM at `ui.js:388-390`. |
| 3.5.6 | Tapping a customer filters the orders list to that phone | `DONE` | `screens.js:1704-1708` switches to the orders segment and sets `S.ordersFilter.q` to the last 10 phone digits. |

### 3.6 حسابداری

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| 3.6.1 | Period picker: today, 7 days, 30 days, this Jalali month, custom | `DONE` | `screens.js:1856-1867` computes the ranges, including the Jalali month start at `screens.js:1840-1854`; chips and custom date inputs are at `screens.js:1880-1907`. |
| 3.6.2 | Everything is computed by server RPCs; the client only renders | `DONE` | All period figures come from report RPCs (`screens.js:2168-2185`, `db.js:386-411`, `setup.sql:1810-2081`). The expense total and category split are now produced by `report_expenses` (`setup.sql:1914-1933`), and the payment-method split by `report_payment_split` (`setup.sql:1877-1912`). The client only formats what those RPCs return (`screens.js:2208-2293`, `screens.js:2318-2335`). |
| 3.6.3 | KPI tiles: net sales, cost of goods, gross profit, margin %, expenses, net profit, order count, average order value, returns total | `DONE` | `screens.js:2205-2215` renders net sales, **cost of goods** (`sm.cogs`), gross profit+margin, expenses, net profit, order count+average, returns, receivables and inventory value. `report_summary` returns `cogs` at `setup.sql:1860`. |
| 3.6.4 | Charts drawn as plain inline SVG (no library): sales/profit over time, profit by product top 10, payment-method split, expenses by category | `DONE` | The four charts are built with `document.createElementNS` in `ui.js` (`UI.chartLine`, `UI.chartBars`) and placed by `screens.js:2222` (time series), `screens.js:2239` (top-10 by profit), `screens.js:2253` (payment split) and `screens.js:2326` (expense categories). No chart library is loaded. Browser evidence: 4 SVG charts, 2 line paths, 6 bars, no `NaN`/`undefined`; the builders also survive an empty period, a single point and an all-negative series. |
| 3.6.5 | Snapp receivables: amount, order count, oldest age; cash-flow buckets پول هنوز نرسیده · در انتظار تسویه اسنپ‌پی · آماده ارسال · منتظر کد رهگیری | `DONE` | Summary tile at `screens.js:2212-2213`; bucket cards at `screens.js:2261-2269`; SQL buckets at `setup.sql:2059-2081` and receivable aggregate at `setup.sql:1832-1837`. |
| 3.6.6 | Inventory value at cost and at sale price | `DONE` | KPI at `screens.js:2214`; mini-card at `screens.js:2271-2277`; values computed with variant overrides at `setup.sql:2083-2118` and `setup.sql:1838-1854`. |
| 3.6.7 | Products: top sellers by quantity and by profit, slow movers (>0 stock, no sale in 30 days), low-stock list, out-of-stock list | `DONE` | `report_products` aggregates every product with positive net quantity and then ranks it three ways server-side: `top` (legacy, 20), `top_qty` (10) and `top_profit` (10, ordered by profit over the full set) at `setup.sql:2006-2028`. The UI shows top-by-quantity as a table (`screens.js:2224-2230`) and top-by-profit as a chart (`screens.js:2234-2241`). Slow/low/out are computed at `setup.sql:2030-2051` and rendered at `screens.js:2278-2290`. `tests/report_split.sql` proves the two leaders differ over 12 products; the browser pass confirms the profit leader comes from `top_profit`, not the capped quantity list. |
| 3.6.8 | Expenses CRUD: date, amount, category (presets plus custom), note | `DONE` | List/add/edit/delete UI at `screens.js:2162-2163` and `screens.js:2318-2352`; `DB.expenses/addExpense/updateExpense/deleteExpense` at `db.js:352-382`; SQL CRUD at `setup.sql:1220-1258`; presets seeded at `db.js:19-27` and editable at `screens.js:2160-2175`. |
| 3.6.9 | CSV export for each table | `DONE` | `screens.js:2392-2449` exports the series, top-by-quantity, top-by-profit, expenses list, expense categories, payment split, receivables, inventory rows and the stock watchlists, each with a header row; orders and customers keep their exports. Browser evidence: 8 accounting CSV buttons each produced rows > 1 with the expected file names. |

### 3.7 تنظیمات

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| 3.7.1 | Post fee, Snapp multiplier, rounding step, allow-negative-stock, low-stock threshold | `DONE` | Inputs and save handlers at `screens.js:2133-2158`; `DB.setSetting` at `db.js:147-149`; validation/storage at `setup.sql:1780-1807`; defaults seeded at `setup.sql:93-100`. |
| 3.7.2 | Expense categories | `DONE` | Textarea/save at `screens.js:2160-2175`; stored as JSON through `set_setting` and reloaded by `DB.loadSettings` at `db.js:136-140`. |
| 3.7.3 | Telegram connect, disconnect, test notification, pause | `DONE` | Connect/status/disconnect/test/pause controls at `screens.js:2177-2224`; RPCs at `setup.sql:2136-2166`; edge function call at `db.js:423-425`; pause is the `telegram_paused` setting (`setup.sql:1795-1797`). The UI label is «توقف اعلان‌های تلگرام»، which is the test-mode switch. |
| 3.7.4 | Push notifications | `DONE` | Enable/disable UI at `screens.js:2240-2259`; subscription/unsubscription at `db.js:454-497`; status shown from `my_notification_status`. |
| 3.7.5 | Theme | `DONE` | Three theme buttons at `screens.js:2261-2294`; storage/application at `ui.js:445-530`; shell boot applies the saved theme at `index.html:19-30`. |
| 3.7.6 | Customer tracking link | `DONE` | `trackingLinkBox` at `screens.js:2358-2365` builds and copies `track.html`; shown in settings at `screens.js:2289-2294`. |
| 3.7.7 | Audit log viewer with restore | `DONE` | `screens.js:2296-2322` loads `DB.audit(100)` and shows a restore button for order-delete rows; `admin_list_audit` at `setup.sql:1515-1525`; `admin_restore_order` at `setup.sql:1464-1513`. Restore is intentionally limited to deleted orders. |

---

## 5. Money, stock and profit rules

The UI path for the order rows is `screens.js:1121-1135` → `DB.createOrder`
(`db.js:251-268`) → `create_order` (`setup.sql:606-848`). The accounting rows use
`screens.js:1919-1929` → `DB.report*` (`db.js:386-400`) → the report RPCs
(`setup.sql:1810-2081`).

### 5.1 Order maths

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| 5.1.1 | Line `sale` = variant override else product; `cost` = variant override else product; both copied into the order item at creation so later edits do not touch old orders | `DONE` | `setup.sql:753-786` resolves with `coalesce` and writes `sale`/`cost` into `v_items`; the item snapshot is stored in `orders.items` (`setup.sql:362-363`); price edits only change product/variant rows (`setup.sql:1660-1696`). |
| 5.1.2 | `sub = Σ qty·sale`, `cogs = Σ qty·cost`, `net = sub − discount`; reject discount > sub; flat discount reduces revenue and profit | `DONE` | `setup.sql:789-798` accumulates and rejects; `setup.sql:499-503` sets `net` and `profit`; the same rule is in `calc.js:338-339`. |
| 5.1.3 | `shipping_fee = post_fee` for post, 0 otherwise, never multiplied, paid on the chosen shipping-payment channel | `DONE` | `setup.sql:800` sets the fee once; `setup.sql:504` splits the shipping channel; `setup.sql:548-550`, `568-578` add the shipping fee to the chosen channel exactly once. |
| 5.1.4 | Cash `total = payout = net + shipping`; Snapp `total = roundToStep(net·mult, step) + shipping`, `payout = net + shipping`; mixed `P = round1000((net − C)·mult)` within ±5000 with fee inside P | `DONE` | Cash at `setup.sql:575-578`; Snapp at `setup.sql:552-570`; mixed at `setup.sql:512-550`, including the ±5000 check at `setup.sql:537-540`. Browser parity is in `calc.js:301-446`. |
| 5.1.5 | `profit = net − cogs` | `DONE` | `setup.sql:503`; mirrored in `calc.js` and asserted before return. |
| 5.1.6 | Four invariants asserted in `calc.js`, in SQL (check constraint), and in tests for every order | `DONE` | `calc.js:433-446`; SQL function checks at `setup.sql:582-589`; table constraint at `setup.sql:413-435`; SQL sweep over 6000 cases at `tests/invariants.sql:22-74`; JS 7177-case sweep in `tools/run-tests.mjs` (§4 output). |

### 5.2 Stock rules

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| 5.2.1 | Creating an order decrements stock per variant/simple product in the same transaction and writes a `sale` movement per line | `DONE` | `setup.sql:836-844` loops the resolved items and calls `apply_stock_delta(...,'sale',...)`; the movement writer is `setup.sql:307-351`. |
| 5.2.2 | Insufficient stock fails with a Persian message naming the item and available quantity, unless `allow_negative_stock = '1'` | `DONE` | Order-level checks at `setup.sql:760-762` and `777-779`; the shared writer repeats the guard at `setup.sql:329-340`; the setting gate is `setup.sql:321`/`656`. |
| 5.2.3 | Cancelling restores once, guarded by `stock_restored`; cancelling twice restores once | `DONE` | `setup.sql:913-928` restores only when `not o.stock_restored`, then sets it true; a second call returns at `setup.sql:908`. |
| 5.2.4 | Admin edit restores old quantities and applies new quantities in one transaction | `DONE` | `setup.sql:1314-1325` restores the old lines, `setup.sql:1428-1434` applies the new lines, and both run inside `admin_update_order` (`setup.sql:1283-1438`). |
| 5.2.5 | Admin delete restores stock if not already restored; restore from audit re-applies stock and fails clearly if stock is insufficient | `DONE` | Delete at `setup.sql:1448-1459`; restore at `setup.sql:1478-1484` calls the guarded `apply_stock_delta`, whose Persian insufficient-stock error is `setup.sql:329-340`. |
| 5.2.6 | A restocked return adds the quantity back; a non-restocked return does not | `DONE` | `setup.sql:1145-1148` records restock COGS only for restock lines; `setup.sql:1158-1167` writes `return_restock` movements only for restock lines. |
| 5.2.7 | Product stock equals the sum of its active variants; `available` is recomputed by trigger on every change | `DONE` | `setup.sql:212-247` sums non-archived variant stock and recomputes product availability; `setup.sql:277-304` sets variant availability and triggers the product refresh on insert/update/delete. |

### 5.3 Accounting definitions

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| 5.3.1 | Period filter uses order creation date in Asia/Tehran; expenses use `spent_on`; dates display in Jalali | `DONE` | Orders use `(created_at at time zone 'Asia/Tehran')::date` at `setup.sql:1823`, `1828`, `1897`, `1905`; expenses use `spent_on between p_from and p_to` at `setup.sql:1831`; Jalali formatting is `ui.js:118-143`. |
| 5.3.2 | Net sales = Σ net of non-cancelled orders minus refund value of returns dated in the period | `DONE` | `setup.sql:1819-1828` sums order `net` excluding `cancelled` and subtracts non-voided `refund_amount` in the period; subtraction at `setup.sql:1856`. |
| 5.3.3 | Cost of goods = Σ cogs of those orders minus cost of restocked returned lines; a non-restocked return keeps its cost | `DONE` | `setup.sql:1824-1825` sums `restock_cogs` only; `setup.sql:1857` subtracts it. Non-restock returns therefore contribute 0 to the COGS reduction, keeping the original cost as a loss. |
| 5.3.4 | Gross profit = net sales − cost of goods; net profit = gross profit − expenses; margin = gross profit ÷ net sales | `DONE` | `setup.sql:1861-1864`; margin is rounded to one decimal and returns 0 when net sales are 0. |
| 5.3.5 | Shipping fees and the Snapp surcharge are pass-through: excluded from net sales/profit, included in cash-flow buckets and receivables | `DONE` | Revenue/profit use only `net`/`cogs` (`setup.sql:1856-1864`); buckets and receivables use `total`/`snapp_deposit` at `setup.sql:1832-1837` and `setup.sql:1988-2008`. |
| 5.3.6 | Snapp receivable = money Snapp still owes (`snapp_deposit`) on Snapp/mixed orders not yet settled, reusing existing status semantics | `DONE` | `setup.sql:1832-1837` sums `snapp_deposit` for `status = 'awaiting_snapp'`; the same filter is used by the receivables bucket at `setup.sql:1996-2000`. |
| 5.3.7 | Inventory value = Σ stock × purchase price (cost) and Σ stock × sale price (retail), using variant overrides | `DONE` | Summary at `setup.sql:1838-1854`; row-level report at `setup.sql:2017-2043` uses `coalesce(variant price, product price)`. |
| 5.3.8 | Every report figure is produced by a server RPC (`report_summary`, `report_series`, `report_products`, `report_receivables`, `report_inventory`) and covered by a SQL test against hand-calculated numbers | `DONE` | RPCs at `setup.sql:1810-2118`, now including `report_payment_split` and `report_expenses`; the UI calls them at `screens.js:2168-2185`. Hand-calculated assertions in `tests/reports.sql:17-159` cover orders, a restocked return, an expense, receivables, inventory overrides, cancellation, series and product reports. `tests/report_split.sql` adds hand-calculated assertions for the payment split (a return in the period for an order created before it, cash vs Snapp attribution, a cancelled order) and the expense categories, and proves the split total equals `report_summary.net_sales` and the categories equal the expenses tile. |

---

## Findings to fix in the next task

Fixed during Batch A (see the corrected rows above): filtered orders CSV now exports
`filtered()` (3.4.11), PDF.js is loaded from the vendored `lib/pdfjs/` (3.4.6),
edit-order can add/remove lines and switch cash↔mixed (3.4.7), deep links route
`?view=`/`?order=` on cold start, hash change and notification click (3.4.9), and the
six-tab navigation/customers segment evidence was corrected (3.0.3, 3.4.12).

Fixed during Batch B: inventory row margin/stock value (3.2.1), movement-history
kind/date filters and real paging (3.2.5), stocktake difference column (3.2.6), and
customer sort through the server RPC (3.5.4).

Fixed during Batch C (no findings remain open):

1. **Accounting RPCs** — `report_payment_split` and `report_expenses` now compute the
   payment-method split and the expense categories on the server; the split adds up
   exactly to `report_summary.net_sales` and the categories to the expenses tile, with
   the same return-date and cancelled-order rules as the summary (`setup.sql:1877-1933`).
2. **Accounting KPI** — cost-of-goods tile added from `sm.cogs` (`screens.js:2208`).
3. **Accounting charts** — the four requested charts are plain inline SVG, including the
   payment-method split, a top-10-by-profit bar chart and a server-aggregated expense
   category chart (`ui.js`, `screens.js:2222-2340`).
4. **Product top lists** — `report_products` returns `top_qty` (10) and `top_profit`
   (10, ranked over all products) alongside the legacy `top` cap; the UI shows both
   (`setup.sql:2006-2028`, `screens.js:2224-2241`).
5. **Per-table CSV** — a CSV export for every accounting table (series, top-by-quantity,
   top-by-profit, expenses, expense categories, payment split, receivables, inventory and
   the stock watchlists) (`screens.js:2392-2449`).

## Verification actually run

Original audit baseline: `node tools/run-tests.mjs` → `ALL PASSED — 211 checks` and
`node tools/run-sql-tests.mjs` → `17/17 checks passed` (no code was changed at that time).

Batch A verification (code changed; re-run in full):

```text
node tools/run-tests.mjs
ALL PASSED — 211 checks

node tools/run-sql-tests.mjs
17/17 checks passed            (run 4× in total; all green)

deno test supabase/functions/_shared/
ok | 12 passed | 0 failed

node tools/batch-a-browser.mjs      (Chrome CDP, 390×844, mocked DB)
16/16 checks passed; consoleErrors=[] consoleWarnings=[] exceptions=[] logErrors=[]
```

A first SQL run exposed a flaky `tests/behaviour.sql` section J: line order was being
asserted by array index while `create_order`/`admin_update_order` merged duplicates with
`order by pid, vid`, i.e. by random UUID. Both were fixed: the RPCs now keep the order in
which each line first appears (`setup.sql:719-742`, `setup.sql:1343-1350`), and the test
looks each product up by id and additionally asserts order preservation. The SQL suite was
then run repeatedly (4/4 green) to prove the flake is gone.

Screenshots: `C:\Users\EXO\AppData\Local\Temp\dium-batch-a\01-orders-deeplink.png`
… `06-message-deeplink.png`, plus `03b-settings-light.png`. The browser run proves the
cold-start deep link (`?view=orders&order=o2`), the already-open notification re-route,
the six exact tab labels, the active customers segment, light theme, edit add/remove,
cash→mixed and mixed→cash switching, filtered orders CSV, and the local `lib/pdfjs/`
file returning HTTP 200.

Batch B verification:

```text
node tools/capture-rpc-shapes.mjs
captured 11 RPC results and 9 table shapes

node tools/run-tests.mjs
ALL PASSED — 211 checks

node tools/run-sql-tests.mjs
17/17 checks passed

deno test supabase/functions/_shared/
ok | 12 passed | 0 failed

node tools/batch-a-browser.mjs      (Chrome CDP, 390×844, mocked DB)
28/28 checks passed; consoleErrors=[] consoleWarnings=[] exceptions=[] logErrors=[]
```

The browser mock is no longer hand-written. `tools/capture-rpc-shapes.mjs` applies
`setup.sql` on PGlite, seeds a deterministic catalog/orders/returns/movements/expenses
set, and captures every read RPC plus the row shape of every table the screens touch
into `tools/fixtures/rpc-shapes.json`. The smoke test loads that file and builds its
mock DB from it. Two checks compare the mock payload keys with the captured keys:
Batch A screens (orders, returns, catalog, settings, profiles, customers, notification
status) — 8 payloads, 0 mismatches; Batch B screens (stock movements, expenses, the five
report payloads, audit) — 8 payloads, 0 mismatches. The test also rejects any rendered
`undefined`/`NaN` text on the Batch A screens.

Batch B screenshots: `07-inventory-margin.png` (margin/value), `08-history-filters.png`
(kind/date controls and the corrected `cancel_restore` label), `09-stocktake-diff.png`
(`+۷` difference), `10-customer-sort.png` (server-side «بیشترین خرید»).

Batch C verification:

```text
node tools/capture-rpc-shapes.mjs
captured 13 RPC results and 9 table shapes

node tools/run-tests.mjs
ALL PASSED — 211 checks

node tools/run-sql-tests.mjs
18/18 checks passed            (tests/report_split.sql is the new file)

deno test supabase/functions/_shared/
ok | 12 passed | 0 failed        (exit 0)

node tools/batch-a-browser.mjs      (Chrome CDP, 390×844, mocked DB)
36/36 checks passed; consoleErrors=[] consoleWarnings=[] exceptions=[] logErrors=[]
```

`tests/report_split.sql` seeds a period with a cash order and a Snapp order created
*before* it, then records one restocked return on each inside the period, a cancelled
mixed order, an in-period quantity leader (20 units, low margin), an in-period profit
leader (1 unit, high margin), and ten filler products. Hand-calculated and asserted:
order net 9,000,000 − returns 900,000 = **8,100,000** net sales; split cash 7,500,000 +
Snapp 600,000 + mixed 0 = 8,100,000 = net sales; expenses تبلیغات 150,000 + بسته‌بندی
25,000 = 175,000 = the expenses tile; `top_qty` and `top_profit` have 10 rows each over
12 products with different leaders, and the cancelled/fully-returned products are absent.

The browser mock now also captures `report_payment_split`, `report_expenses` and the
`top_qty`/`top_profit` sub-arrays. Shape checks: Batch A 8 payloads / 0 mismatches,
Batch B 8 / 0, Batch C 5 / 0. The captured fixture itself is asserted to satisfy the
money contract (split parts = net sales, category sum = expenses tile). The pass adds:
the cost-of-goods tile, 4 inline-SVG charts with 2 line paths and 6 bars and no
`NaN`/`undefined`, the top-profit leader taken from `top_profit` (not the capped
quantity list), 8 per-table CSV exports each with a header plus rows, and direct
`UI.chartLine`/`UI.chartBars` calls for an empty period, a single point and an
all-negative series (no `NaN`, valid `viewBox`, empty state where expected).

Batch C screenshots: `11-accounting-charts.png` (tiles including «بهای تمام‌شده»),
`11b-accounting-series.png` (the SVG time series), `11c-accounting-grid.png` (top-by-
quantity table, top-by-profit bars, expense category bars, payment split bars).

fix 6 verification:

```text
node tools/run-tests.mjs
ALL PASSED — 211 checks

node tools/run-sql-tests.mjs
19/19 checks passed            (tests/privileges.sql is the new file)

node tools/upgrade-test.mjs
4/4 checks passed              (git cd1434d:setup.sql, with/without migration 015)

deno test supabase/functions/_shared/
ok | 12 passed | 0 failed        (exit 0)

node tools/batch-a-browser.mjs      (Chrome CDP, 390×844, mocked DB)
36/36 checks passed; consoleErrors=[] consoleWarnings=[] exceptions=[] logErrors=[]
```

Before the fix, `node tools/run-sql-tests.mjs` failed `tests/privileges.sql` with
`extra: authenticated -> apply_stock_delta / assert_soft_reset_allowed / …`, and
`node tools/upgrade-test.mjs` failed 0/4 with
`function public.assert_soft_reset_allowed(boolean) does not exist`. Removing only the
`profiles_role_check` drop line makes the migration-015 upgrade case fail with
`violates check constraint "profiles_role_check"`, proving that assertion is live.

Task 4 verification (masterprompt §7; re-run in full):

```text
node tools/capture-function-fixtures.mjs
captured 3 orders, 9 outbox rows, 2 members, 2 chats, 1 push subs

node tools/run-tests.mjs
ALL PASSED — 211 checks

deno test supabase/functions/_shared/
ok | 12 passed | 0 failed        (exit 0; fixtures from captured.ts)

node tools/run-sql-tests.mjs
19/19 checks passed

node tools/upgrade-test.mjs
4/4 checks passed

node tools/function-contract.mjs
ALL PASSED — every table, column and RPC exists and is executable by service_role
              (7 tables, 27 columns, 1 RPC)

node tools/telegram-smoke.mjs --mock
15/15 checks passed              (send, edit, delete, webhook /start, /stop, /help)

node tools/batch-a-browser.mjs      (Chrome CDP, 390×844, mocked DB)
36/36 checks passed; consoleErrors=[] consoleWarnings=[] exceptions=[] logErrors=[]
```

`deno check --node-modules-dir=auto` passes for all four Edge Function entry points
(`notify`, `send-invoice`, `test-notify`, `telegram-webhook`).

Not executed (therefore **UNVERIFIED** here):

- Real PDF import against a post-office PDF file.
- A real Supabase backend, real push delivery, or a real notification click on a phone.
- A true concurrent two-connection race for the last unit; the SQL suite proves the
  sequential case only.
- PostgREST wire serialization of `bigint`/`numeric` columns: the captured shapes come
  from PGlite, not a hosted PostgREST.
- A real Telegram Bot API / real `supabase functions deploy`: the smoke test uses a local
  Bot API mock and the entry points were only type-checked, not deployed.
