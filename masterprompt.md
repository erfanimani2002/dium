# مستر پرامپت بازسازی دیوم منیجر (OpenCode)

Dec 13, 2026 · @Erfan

## 1. Role, ground rules and how to work

You are working in the repository `erfanimani2002/dium` (دیوم منیجر): a Persian, RTL, mobile-first PWA in vanilla HTML/CSS/JS (no framework, no build step) on Supabase (Postgres, RLS, Realtime, Edge Functions in Deno) with a Telegram bot. Your task is to rebuild the purchase/sale, inventory and accounting parts from scratch, exactly as specified below, and to keep everything else working.

Before changing any code:

1. Read `AGENTS.md`, `README.md`, `CHANGELOG.md`, `setup.sql`, `calc.js`, `db.js`, `screens.js`, `ui.js`, `postimport.js`, `parse-customer.js`, `track.*` and everything under `supabase/functions/`.
2. Where `AGENTS.md` and this prompt disagree, this prompt wins. The differences are listed in section 2. Update `AGENTS.md` at the end so it matches what you built.
3. Write a short plan to `PLAN.md`, then work phase by phase (section 6). After each phase: run that phase's checks, commit, and report what you actually ran.

Hard rules:

- User-facing text is Persian (`lang="fa" dir="rtl"`). Code, comments, docs and commit messages are English.
- Money is integer toman. The Snapp multiplier is applied only through exact integer maths (`Calc.snappRound`), never a bare float multiply.
- The server recomputes all money. `calc.js` and the SQL order maths must produce identical integers, with exactly one SQL implementation reused by order creation and by admin order edit.
- No secrets in the repo. Only the Supabase anon key and the VAPID public key may appear in frontend code.
- No new runtime dependencies, no framework, no bundler. Scripts load with `<script src>`, never `type="module"`.
- Never claim a test passed unless you ran it and saw it pass. Anything you could not run is reported as UNVERIFIED.
- Do not rename existing element ids or CSS classes casually. New ids are prefixed by screen (`prod-`, `stock-`, `no-`, `ord-`, `acc-`, `set-`).
- Never delete the Supabase project, auth users, secrets, deployed Edge Functions, `app_private.config` or the Telegram link tables.
- Before any destructive statement against the live database, stop and ask. The soft reset in section 4 is approved only as described there, and only after the safety check passes.

## 2. Current repo state: what stays, what is replaced

The repository holds three inconsistent layers. Treat the code as the legacy baseline and this prompt as the target.

- **Code (legacy Delsana, two parties):** `setup.sql`, `screens.js` and `format.ts` still use `products.base_price` + `hp`, `orders.owe`, `h_share`, `discount_bearer`, the `page_claim_*` ledger and the roles `admin`/`mahdi`/`helia`. The app has 6 tabs.
- **`migrations/015`:** a half-way conversion (single `owner` role, `product_variants` keyed by a `code`). Do not extend it.
- **`AGENTS.md`:** a target design that this prompt refines.

The existing Supabase project is already wired: URL and anon key in `app.js` (`CONFIG`) and `track.js` (`TRACK_CONFIG`), the bot `diummanager_bot`, and four deployed Edge Functions (`notify`, `telegram-webhook`, `send-invoice`, `test-notify`). The database holds no business data, only the old schema and the auth users. Keep all of that wiring.

**Replace from scratch**

- Product, variant, stock and purchase-price model, and the Products and Inventory screens.
- The order item snapshot, the order money columns and the profit maths (`calc.js` and the SQL `order_amounts`).
- The Accounts, Reports and page-claims features, replaced by one Accounting screen.
- `setup.sql` becomes one clean, idempotent greenfield schema. Move `migrations/001`–`015` into `migrations/legacy/` for history; never run them.
- Telegram message builders (section 7).

**Keep and adapt**

- Login, Realtime, polling, offline shell, theme switch, deep links.
- Mixed payment with exact Snapp maths and split shipping payment (from migrations 008–012).
- The status state machine, tracking codes (including late-arriving codes), pinning, bulk status.
- Customer-text paste parser (`parse-customer.js`) and post-office PDF barcode import (`postimport.js`, `lib/pdfjs`).
- The public tracking page (`track.html`) and the `track_orders` RPC, adapted to the new orders table.
- Audit log with edit, delete and restore, now covering products, orders, returns and expenses.
- Telegram link flow, DM, channel post, Web Push, test mode, pause switch.
- The dium brand kit and design language from `AGENTS.md` §2.

**Differences from `AGENTS.md`**

| Topic | AGENTS.md | This prompt |
| --- | --- | --- |
| Variants | named axes (color × size) | simple named list per product |
| Purchase price | per product, no records | manual field only, no purchase records |
| Tabs | 8 | 6: محصولات · انبار · سفارش جدید · سفارش‌ها · حسابداری · تنظیمات |
| Database | fresh Supabase project | soft reset of the existing project |
| Added | none | stock history and stocktake, returns, CSV exports, customer list, expenses |

## 3. Target product: six tabs

The app serves one owner with any number of logins (single role `admin`). There is no page/shop split anywhere: no `hp`, `base_price`, `owe`, `h_share`, discount bearer or page-claims ledger.

### 3.1 محصولات (catalog)

- Card list: photo, name, sale price, status pill موجود / ناموجود, variant chips. Search, filter (all, available, unavailable, archived).
- Add and edit a product: name, photo, sale price, optional variants, manual «ناموجود» switch, archive. Photos are picked on the phone, compressed in the browser (longest side 800 px, WebP or JPEG, target under 150 KB) and uploaded to the Supabase Storage bucket `product-photos` (public read, writes only for logged-in users). The product row stores `photo_path`.
- A **variant** is a name (for example «رنگ ۰۳» or «۵۰ میلی‌لیتر»), an optional sale-price override, an optional purchase-price override, its own stock and an available flag. A blank override inherits the product's price. A product with at least one active variant must be ordered by variant, and its stock is the sum of its variants (kept by trigger).
- Status is automatic: a product is موجود when its stock is above zero (for variant products: at least one active variant with stock above zero) and the manual switch is off.

### 3.2 انبار (inventory)

- List rows: photo, name, purchase price, sale price, margin %, exact stock (variant products expand to one row per variant), stock value at cost.
- Summary strip: total units, inventory value at cost, inventory value at sale price.
- Inline editing of purchase price and sale price (variant overrides included). A price edit never changes existing orders.
- Stock actions per product or variant: ورودی (in), خروجی (out), اصلاح (adjust to an exact number), each with a note. Every change writes a `stock_movements` row with before and after.
- **History:** movement log per item and global, filterable by kind and date.
- **Stocktake (انبارگردانی):** a mode where the owner types the counted quantity for many items, sees the difference column, and applies everything as `stocktake` movements in one transaction.
- Low-stock list uses one global setting `low_stock_threshold` (default 3), editable in settings.

### 3.3 سفارش جدید

Same flow as today, on the new model: paste customer text to auto-fill name, phone, address and postal code; add products with a variant picker; live stock check; flat discount; shipping method post or courier with the `post_fee` setting; payment cash, Snapp or mixed with the existing exact Snapp maths and split shipping payment; note. The screen shows a profit preview. The server recomputes everything and rejects any mismatch with a clear Persian error.

### 3.4 سفارش‌ها

- As today: filters, status state machine, tracking codes, pinning, bulk status, post-office PDF import, edit, delete and restore with audit log, deep links.
- **Returns (مرجوعی):** an action on an order for a full or partial return. Per line: quantity and whether to restock. The refund defaults to the line's share of the sale price minus its share of the discount and can be edited. Returns cannot exceed what was sold minus earlier returns, and a return can be voided.
- **CSV export** of the filtered list (UTF-8 with BOM so Excel shows Persian correctly).
- A segment switch at the top: «سفارش‌ها» | «مشتری‌ها».

### 3.5 مشتری‌ها (customer list, segment of the orders tab)

- Derived, read-only: customers grouped by the last 10 digits of the normalized phone. Columns: name, phone, order count, total spent net of returns, average order, last order date. Search, sort, CSV export. Tapping a customer filters the orders list to that phone.

### 3.6 حسابداری (accounting)

- Period picker: today, 7 days, 30 days, this Jalali month, custom range. Everything is computed by server RPCs; the client only renders.
- KPI tiles: net sales, cost of goods, gross profit, margin %, expenses, net profit, order count, average order value, returns total.
- Charts drawn as plain inline SVG (no library): sales and profit over time; profit by product (top 10); payment-method split; expenses by category.
- **Snapp receivables:** money still owed by Snapp Pay (amount, order count, oldest age), plus the existing cash-flow buckets: پول هنوز نرسیده · در انتظار تسویه اسنپ‌پی · آماده ارسال · منتظر کد رهگیری. Reuse the bucket logic of the current accounts screen; read it before replacing it.
- **Inventory value:** at cost and at sale price.
- **Products:** top sellers by quantity and by profit, slow movers (stock above zero, no sale in 30 days), low-stock list, out-of-stock list.
- **Expenses:** manual list with add, edit, delete: date, amount, category (بسته‌بندی، پست، تبلیغات، حقوق، سایر, plus custom), note.
- CSV export for each table.

### 3.7 تنظیمات

Post fee, Snapp multiplier, rounding step, allow negative stock (default off), low-stock threshold (default 3), expense categories, Telegram connect and disconnect, test mode, Telegram pause, push notifications, theme, customer tracking link, audit log viewer with restore.

## 4. Data model and soft reset

### 4.1 Schema (one idempotent `setup.sql`)

Use `create table if not exists` and `create or replace function` throughout, so the same file works on the soft-reset database and on a brand-new one. All tables have RLS on; members can select, and every write goes through `security definer` RPCs (no insert/update/delete policies).

| Table | Key columns |
| --- | --- |
| `profiles` | `user_id`, `role` (single value `admin`). Existing rows are kept and updated to `admin`. |
| `settings` | `post_fee`, `snapp_multiplier`, `rounding_step`, `telegram_paused`, `allow_negative_stock` (`0`), `low_stock_threshold` (`3`), `expense_categories`. |
| `products` | `id`, `name`, `photo_path`, `sale_price`, `purchase_price`, `stock` (simple products), `manual_unavailable`, `available` (trigger-maintained), `archived`, `sort_order`, timestamps. |
| `product_variants` | `id`, `product_id`, `name`, `sale_price` null, `purchase_price` null, `stock`, `available`, `archived`, `sort_order`; unique `(product_id, name)`. |
| `stock_movements` | `id`, `created_at`, `product_id`, `variant_id`, `kind` (`in`, `out`, `adjust`, `sale`, `cancel_restore`, `return_restock`, `stocktake`), `delta`, `stock_before`, `stock_after`, `order_id`, `return_id`, `note`, `actor`. |
| `orders` | customer fields; `items` jsonb snapshot `[{product_id, variant_id, name, variant_name, qty, sale, cost}]`; the Snapp and mixed money columns from migrations 008–012 (`method`, `shipping_method`, `shipping_payment_method`, `shipping_fee`, `snapp_multiplier`, `rounding_step`, `discount`, `total`, `payout`, `snapp_part`, `snapp_charge`, `cash_charge`, `fee_in_snapp`, `snapp_fee`, `snapp_deposit`); new `cogs` and `profit`; status, `status_history`, `tracking`, note, pin columns, `stock_restored`, `last_actor`. Removed: `owe`, `h_share`, `discount_bearer`, the per-party discount columns. |
| `order_returns` | `id`, `order_id`, `created_at`, `lines` jsonb `[{item_index, qty, restock}]`, `refund_amount`, `refund_method`, `note`, `voided`, `actor`. |
| `expenses` | `id`, `spent_on` date, `amount` > 0, `category`, `note`, `voided`, `created_by`. |
| `audit_log` | kept; extended to products, orders, returns, expenses with restore. |
| Kept untouched | `outbox`, `telegram_links`, `telegram_chats`, `push_subscriptions`, `track_attempts`, `app_private.config`. |

Put the stock-and-price resolution, the money maths, the stock movement writer and the availability trigger in single SQL functions that every RPC calls. Order creation locks the product or variant rows (`for update`) before checking stock, so two simultaneous orders cannot both take the last unit.

Storage: create the bucket `product-photos` with public read, and `storage.objects` policies that allow insert, update and delete only to authenticated members. Photo path format: `products/<product_id>/<uuid>.webp`.

### 4.2 Soft reset (keep the project, users, secrets and bot)

The owner wants the database reset without recreating users, secrets or the bot. Deliver `soft-reset.sql` (and review the existing `reset.sql` against the real object list in `setup.sql`; do not guess names):

1. **Safety check first.** The script counts rows in `orders`, `products` and `audit_log`. If any is above zero it raises an exception and stops, unless the first line sets an explicit `confirm_data_loss = true` flag that the owner edits by hand.
2. In one transaction, drop the application objects with `cascade`: the old tables (`orders`, `products`, `settings`, `audit_log`, `page_claim_receipts`, `page_claim_allocations`, and any `product_variants` or `stock_movements` from migration 015), their triggers, policies and functions.
3. **Do not drop:** anything in `auth`, `public.profiles` (its rows stay), `app_private.config`, `telegram_links`, `telegram_chats`, `push_subscriptions`, the extensions (`pg_net`, `pg_cron`, `pgcrypto`), or the Edge Functions. Delete only pending rows in `outbox`.
4. Unschedule the old cron job (`delsana-notify`) and let `setup.sql` schedule `dium-notify` (every 2 minutes) against the same `wake_notifier()` and `app_private.config` values.
5. The owner then runs `setup.sql`, then `tests/*.sql` against a scratch copy, in that order. Print this run order at the end of your report.

If you do not have database access, produce the two files and the run order for the owner to paste into the Supabase SQL editor; never pretend you ran them.

## 5. Money, stock and profit rules

### 5.1 Order maths

- Per line: `sale` = variant sale price if set, else the product's. `cost` = variant purchase price if set, else the product's. Both are copied into the order item at creation, so later price edits never touch old orders.
- `sub = Σ qty·sale`, `cogs = Σ qty·cost`, `net = sub − discount`. A discount above `sub` is rejected. The discount is one flat amount that reduces revenue and profit.
- `shipping_fee = post_fee` when shipping is post, otherwise 0; it is never multiplied. It is paid on the channel chosen by `shipping_payment_method`.
- Totals for cash, Snapp and mixed payment keep the exact formulas of `AGENTS.md` §4 and migrations 009–012: cash `total = payout = net + shipping_fee`; Snapp `total = roundToStep(net·mult, step) + shipping_fee`, `payout = net + shipping_fee`; mixed: the seller enters the cash part, the Snapp part is `round1000((net − cash)·mult)` within ±5000, with the fee inside the Snapp amount. Port these from the existing `calc.js` and `order_amounts` rather than rewriting them.
- `profit = net − cogs`.
- These four invariants are asserted in `calc.js`, in SQL (a check constraint) and in tests, for every order: (1) `snapp_charge + cash_charge = total`; (2) `snapp_deposit + cash_charge = payout`; (3) `goods_charge + shipping_charge = total`; (4) `profit + cogs = net`.

### 5.2 Stock rules

- Creating an order decrements stock per variant (or per simple product) in the same transaction, and writes a `sale` movement per line.
- If stock is insufficient, the RPC fails with a Persian message naming the item and the available quantity, unless `allow_negative_stock = '1'`.
- Cancelling restores stock once (guarded by `stock_restored`) with `cancel_restore` movements. Cancelling twice restores once.
- Admin edit of an order restores the old quantities and applies the new ones in one transaction. Admin delete restores stock if it was not already restored. Restoring a deleted order from the audit log re-applies the stock and fails clearly if stock is no longer enough.
- A return with restock adds the returned quantity back (`return_restock`); a return without restock does not.
- Product stock equals the sum of its active variants, and `available` is recomputed by trigger on every change.

### 5.3 Accounting definitions

- The period filter uses the order creation date in the Asia/Tehran time zone; expenses use `spent_on`. Dates display in Jalali through the existing helpers.
- **Net sales** = Σ `net` of orders that are not cancelled, minus the refund value of returns dated in the period.
- **Cost of goods** = Σ `cogs` of those orders, minus the cost of returned lines that were restocked. A return without restock keeps its cost (a loss).
- **Gross profit** = net sales − cost of goods. **Net profit** = gross profit − expenses in the period. **Margin** = gross profit ÷ net sales.
- Shipping fees and the Snapp surcharge (`total − payout` on Snapp orders) are pass-through money: they are excluded from net sales and profit, but included in cash-flow buckets and receivables.
- **Snapp receivable** = the money Snapp Pay still owes (`snapp_deposit`) on Snapp and mixed orders not yet settled. Reuse the status semantics of the existing accounts screen and migration 013; derive them from the code, do not invent new ones.
- **Inventory value** = Σ `stock × purchase_price` (cost) and Σ `stock × sale_price` (retail), using variant overrides.
- Every report figure is produced by a server RPC (`report_summary`, `report_series`, `report_products`, `report_receivables`, `report_inventory`) and covered by a SQL test against hand-calculated numbers.

**Owner assumptions to confirm in your final report:** (a) shipping fees and the Snapp surcharge are excluded from revenue and profit; (b) the private Telegram channel post shows profit.

## 6. Phases and acceptance criteria

Work in this order. Finish and verify a phase before starting the next. Commit once per phase with a message `phase N: <summary>`, then post a short report: files changed, commands run with their real output, UNVERIFIED items.

**Phase 0: audit and plan (no code changes).** Confirm the repo state described in section 2. Run `node tools/run-tests.mjs` and report the real result. `AGENTS.md` and `status_summary.txt` mention `tools/run-sql-tests.mjs` and `tools/telegram-smoke.mjs`, which are not in the repo: list what is missing. Write `PLAN.md`.

- Done when: `PLAN.md` exists and lists every file you will create, replace or keep.

**Phase 1: database.** New `setup.sql`, `soft-reset.sql`, `migrations/legacy/`, the `product-photos` bucket and policies, and SQL tests in `tests/` (stock, returns, expenses, reports, RLS, `track_orders`).

- Create `tools/run-sql-tests.mjs` that loads `setup.sql` and every `tests/*.sql` on PGlite, each test transactional with rollback. PGlite may be a dev-only tool; if it cannot be installed here, say so and mark SQL tests UNVERIFIED instead of faking a run.
- Done when: `setup.sql` applies twice in a row without error, and the SQL tests pass.

**Phase 2: money and stock maths.** Rewrite `calc.js` (money, profit, rounding, stock resolution), keep `parse-customer.js` and `postimport.js` working, and keep `tests.html` and `tools/run-tests.mjs` in sync.

- Include the 5,000-combination invariant sweep and the rounding-parity loop between `calc.js` and SQL.
- Done when: JS and SQL give identical integers on every sweep case.

**Phase 3: Products and Inventory screens.** Catalog, variants, photo compress and upload, status logic, inventory list, inline price edits, in/out/adjust, movement history, stocktake, summary strip, low-stock threshold.

- Done when: on a phone-width viewport you can create a product with two variants and a photo, change stock three ways, run a stocktake, and see every change in the history.

**Phase 4: orders.** New order screen with variant picker and live stock check, orders list on the new model, returns, customers segment, CSV exports, edit/delete/restore with stock effects, public tracking page adapted.

- Done when: an order moves stock down, cancelling restores it once, a partial return restocks, a restore from the audit log re-applies stock, and `track.html` shows the right stage with no new data leaks.

**Phase 5: accounting.** Report RPCs, KPI tiles, SVG charts, receivables and cash-flow buckets, inventory value, product reports, expenses CRUD, CSV exports.

- Done when: every number on screen matches a hand calculation from a seeded test dataset, and the report RPC tests prove it.

**Phase 6: Telegram.** Section 7.

**Phase 7: polish and handover.** Six-tab navigation with the dium brand kit in both themes, `sw.js` cache renamed `dium-v1` (and bumped on every shell change), `manifest.json`, Persian copy review, `README.md`, `CHANGELOG.md`, `AGENTS.md` updated, final verification (section 8).

## 7. Telegram bot after the rebuild

The bot and its secrets stay as they are. Only the message content and the database triggers change.

**Unchanged**

- `telegram-webhook` (the `/start <token>`, `/stop`, `/help` link flow). Only rebrand its texts to «دیوم منیجر».
- The secrets (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHANNEL_ID`, `TELEGRAM_WEBHOOK_SECRET`, `WEBHOOK_SECRET`, `APP_URL`, `VAPID_*`), `app_private.config`, `wake_notifier()` and its `pg_net` call, the `outbox` queue with `claim_outbox`, the channel-post edit-in-place logic (sha256 hash against `tg_channel_hash`, new post when the old one was deleted), and the rule that the invoice creator also receives their own invoice DM.
- Existing order events that the owner did not ask to remove stay as they are: `pin_changed` and the daily «tracking missing» reminder.

**Changes**

1. `supabase/functions/_shared/format.ts`: new `Order` type with items `{name, variant_name, qty, sale}`; remove `owe`, `h_share`, `discount_bearer`, `BEARER_LABEL` and the helia/mahdi role labels; change the title «دلسانا» to «دیوم».
2. The invoice text lists items with variant names, subtotal, discount, shipping, total, payment method (including the Snapp and cash split for mixed) and a profit line. The channel post omits the profit line unless the owner confirms otherwise (section 5.3).
3. Kept events: `order_created` (full invoice), `status_changed`, `tracking_changed`. No new events: no low-stock alert, no daily summary, no return notice.
4. Remove `tg_product_events` and the `products_outbox` trigger (the `availability_changed` event). Re-create `orders_outbox` on the new `orders` table, keep `outbox_wake`, and schedule the cron job `dium-notify`.
5. Update `notify`, `send-invoice` and `test-notify` for the new shape. Update `format.test.ts` and keep the recipient-selection tests (creator self-copy, actor skipped for other events, Web Push never pushes the actor).
6. Settings keeps «اتصال تلگرام»، «حالت تست»، the pause switch and push notifications.

**Deploy**

- `supabase functions deploy notify --no-verify-jwt`, `supabase functions deploy telegram-webhook --no-verify-jwt`, `supabase functions deploy send-invoice`, `supabase functions deploy test-notify` (the last two keep JWT verification on). If the CLI is not logged in here, print these commands for the owner.
- Confirm the Telegram webhook still points at `telegram-webhook` with the same secret header; do not re-register unless it is broken.

**Verify**

- `deno test supabase/functions/_shared/` must pass. If Deno is missing, mark it UNVERIFIED.
- Create `tools/telegram-smoke.mjs --mock` (a local mock of the Bot API) covering send, edit, delete and webhook link, since `AGENTS.md` mentions it and it does not exist.
- Manual: create an order, change its status, add a tracking code, and confirm one DM per change plus one edited channel post.

## 8. Testing, verification and final report

**Run in this order and paste the real output**

1. `node tools/run-tests.mjs`: money, profit, rounding, stock resolution, parsing, post import.
2. `deno test supabase/functions/_shared/`: invoice, channel, push and recipient builders.
3. `node tools/run-sql-tests.mjs`: `setup.sql` plus every `tests/*.sql` on PGlite.
4. `tests.html` in a browser: every row PASS.
5. `node tools/telegram-smoke.mjs --mock`: send, edit, delete and webhook flow against the local mock.
6. A manual pass at phone width, in both themes, on all six tabs.

**SQL scenarios that must exist**

- Two orders racing for the last unit: exactly one succeeds.
- Cancel twice restores stock once; admin edit applies only the quantity difference; admin delete and restore from audit keep stock correct.
- A return larger than the sold quantity is rejected; a restocked return and a non-restocked return both give the right profit and stock.
- Variant price inheritance (blank override uses the product price) and snapshot immutability (changing a price later leaves old orders alone).
- The four money invariants over a random sweep of at least 5,000 combinations, plus the rounding parity between `calc.js` and SQL.
- Report RPCs against a seeded dataset with hand-calculated expected values, including expenses, returns and Snapp receivables.
- Row-level security: an anonymous caller reads nothing; `track_orders` still returns only its whitelisted fields and still rate-limits.
- The soft-reset safety check refuses to run when any business row exists.

**Final report format**

- Per phase: files changed, commands run with real output, and a separate UNVERIFIED list.
- The exact run order for the owner: `soft-reset.sql`, then `setup.sql`, then function deploy commands, then the frontend deploy.
- The two owner assumptions from section 5.3, asked as questions.
- Anything in this prompt you could not do as written, and what you did instead.
