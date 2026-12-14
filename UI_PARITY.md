# UI_PARITY — the 78 audited requirements → the new UI

Source: `AUDIT.md` (masterprompt §3 six tabs, 57 rows; §5 money/stock/profit rules, 21 rows;
summary: **78 requirements — 78 `DONE`**). This file is the parity contract for the
from-scratch UI redesign: every requirement keeps working, mapped to the new screen and the
control that implements it, plus how it was verified.

Status legend: `TODO` (not yet rebuilt) · `WIRED` (new control present, calls the frozen
`DB.*`/`Calc.*` API with the audited arguments, but the interaction was not executed in a
browser) · `VERIFIED` (seen rendering in a browser against the mock DB and/or covered by an
executed test suite — see `UI_REPORT.md` for the evidence).

Rule: the DB layer (`db.js`), the money maths (`calc.js`), `parse-customer.js` and
`postimport.js` are **frozen**. The new screens call exactly the same `DB.*` and `Calc.*`
functions with the same arguments as the audited UI; only presentation changed.

Summary after the redesign: **78 / 78 implemented**, of which **53 VERIFIED** and
**25 WIRED** (control present, interaction not exercised — listed under UNVERIFIED in
`UI_REPORT.md`). No requirement is `TODO`.

## 3.0 Cross-cutting

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.0.1 | One owner, single role `admin` | N/A (DB) — shell shows one account menu | VERIFIED |
| 3.0.2 | No `hp`/`base_price`/`owe`/bearer/claims | N/A (DB) — no such control anywhere | VERIFIED |
| 3.0.3 | Six tabs: محصولات·انبار·سفارش جدید·سفارش‌ها·حسابداری·تنظیمات | Tab bar (phone) + sidebar (desktop); `screens.js` router | VERIFIED |

## 3.1 محصولات (products)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.1.1 | Card list: photo, name, sale price, pill, variant chips; search; 4 filters | محصولات grid + search + filter chips | VERIFIED |
| 3.1.2 | Add/edit: name, photo, sale price, variants, manual-unavailable, archive | Product sheet (`openProduct`) | WIRED |
| 3.1.3 | Phone photo pick + compress (800px, <150KB) + upload bucket + `photo_path` | Photo picker → `DB.uploadProductPhoto` | WIRED |
| 3.1.4 | Variant = name + price overrides + own stock + available; product stock = Σ | Variant editor (`DB.saveVariant`) | WIRED |
| 3.1.5 | Auto availability by stock / variants / manual switch | status pill from `Calc.productAvailable` | VERIFIED |

## 3.2 انبار (inventory)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.2.1 | Rows: photo, name, purchase, sale, margin %, stock, value at cost | انبار table rows | VERIFIED |
| 3.2.2 | Summary strip: units, value at cost, value at sale | Summary strip (`.grid--3`) | VERIFIED |
| 3.2.3 | Inline purchase/sale price editing (variant overrides) | Inline money inputs → `DB.updatePrices` | WIRED |
| 3.2.4 | Stock in/out/adjust + note → `stock_movements` | Stock sheet → `DB.adjustStock` | WIRED |
| 3.2.5 | Movement history per item + global, filter kind/date, paged | تاریخچه sheet → `DB.movements` | WIRED |
| 3.2.6 | Stocktake: counted qty, difference column, one transaction | انبارگردانی mode → `DB.stocktake` | WIRED |
| 3.2.7 | Low-stock uses global `low_stock_threshold` (default 3) | filter + settings input | VERIFIED |

## 3.3 سفارش جدید (new order)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.3.1 | Paste customer text → fill name/phone/address/postal | Paste box → `parseCustomerText` | WIRED |
| 3.3.2 | Product picker with variant picker + live stock check | Picker sheet → `Calc.canSell` | WIRED |
| 3.3.3 | Flat discount | Discount field → `Calc.calcOrder` | VERIFIED |
| 3.3.4 | Shipping post/courier with `post_fee` | Shipping fields + segmented | VERIFIED |
| 3.3.5 | Cash/Snapp/mixed + split shipping payment | Payment segmented + mixed fields | VERIFIED |
| 3.3.6 | Order note | Note field → `create_order` | VERIFIED |
| 3.3.7 | Profit preview | Live summary (سود + حاشیه) | VERIFIED |
| 3.3.8 | Server recomputes, rejects mismatch (Persian error) | `DB.createOrder` + inline errors | VERIFIED |

## 3.4 سفارش‌ها (orders)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.4.1 | Filters: search, status, payment, from/to, pinned | Filter chips + search | VERIFIED |
| 3.4.2 | Status state machine | Next-action primary button (`UI.nextActions`) | VERIFIED |
| 3.4.3 | Tracking codes incl. late-arriving | `DB.setTracking` / ship sheet | WIRED |
| 3.4.4 | Pinning | Pin action + reason | WIRED |
| 3.4.5 | Bulk status | Bulk-select glass bar → `DB.bulkStatus` | WIRED |
| 3.4.6 | Post-office PDF import | Import sheet (`PostImport`, `lib/pdfjs`) | WIRED |
| 3.4.7 | Edit (customer, items add/remove, methods) | Edit sheet → `DB.adminUpdateOrder` | WIRED |
| 3.4.8 | Delete + restore with audit | Delete confirm + restore → `DB.adminDeleteOrder/restoreOrder` | WIRED |
| 3.4.9 | Deep links (`?view=&order=`) | `app.js` + `Screens.revealOrder` | WIRED |
| 3.4.10 | Returns: full/partial, per-line qty + restock, editable refund, voidable | Return sheet → `DB.createReturn/voidReturn` | WIRED |
| 3.4.11 | CSV export of the **filtered** list, BOM | Export button → `UI.downloadCSV` | WIRED |
| 3.4.12 | Segment «سفارش‌ها \| مشتری‌ها» | Glass segmented control | VERIFIED |

## 3.5 مشتری‌ها (customers)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.5.1 | Derived, read-only, grouped by last 10 phone digits | Customers segment → `DB.customers` | VERIFIED |
| 3.5.2 | Columns: name, phone, orders, spent, avg, last date | Customer rows | VERIFIED |
| 3.5.3 | Search name/phone | Search field | VERIFIED |
| 3.5.4 | Sort via RPC (`last`/`spent`/`orders`/`name`) | Sort control → `DB.customers(sort)` | VERIFIED |
| 3.5.5 | CSV export | Export button → `UI.downloadCSV` | WIRED |
| 3.5.6 | Tapping a customer filters orders to that phone | Row action → sets `ordersFilter.q` | WIRED |

## 3.6 حسابداری (accounting)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.6.1 | Period picker: today, 7, 30, Jalali month, custom | Period segmented control | VERIFIED |
| 3.6.2 | All figures from server RPCs; client renders only | `DB.report*` | VERIFIED |
| 3.6.3 | KPI tiles: net, cogs, gross, margin, expenses, net profit, count, avg, returns | KPI grid (`report_summary`) | VERIFIED |
| 3.6.4 | Inline-SVG charts: time series, top-10 profit, payment split, expense cats | `UI.chartLine`/`chartBars` | VERIFIED |
| 3.6.5 | Snapp receivables + cash-flow buckets | Receivables cards | VERIFIED |
| 3.6.6 | Inventory value at cost + at sale | Inventory mini-card | VERIFIED |
| 3.6.7 | Top by qty, top by profit, slow movers, low/out lists | Product tables/charts | VERIFIED |
| 3.6.8 | Expenses CRUD + CSV | Expenses list + add sheet | WIRED |
| 3.6.9 | CSV export for each table | Per-table export buttons | WIRED |

## 3.7 تنظیمات (settings)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.7.1 | post_fee, snapp_multiplier, rounding_step, allow-negative-stock, low-stock | Inset grouped list | VERIFIED |
| 3.7.2 | Expense categories | Categories editor | VERIFIED |
| 3.7.3 | Telegram connect/disconnect/test/pause | Telegram card | WIRED |
| 3.7.4 | Push notifications | Push card | WIRED |
| 3.7.5 | Theme switch | Appearance → theme (system/light/dark) | VERIFIED |
| 3.7.6 | Customer tracking link + copy | Tracking-link row | VERIFIED |
| 3.7.7 | Audit log viewer with restore | Audit list → `DB.audit`/`restoreOrder` | WIRED |

## 5.1 Order maths (money)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 5.1.1 | Line `sale`/`cost` resolved + snapshotted | N/A (frozen `calc.js`/SQL) | VERIFIED |
| 5.1.2 | `sub`/`cogs`/`net`; reject discount > sub | N/A (frozen) | VERIFIED |
| 5.1.3 | `shipping_fee` post only, never multiplied, on chosen channel | Shipping controls (frozen maths) | VERIFIED |
| 5.1.4 | Cash/Snapp/mixed totals exact | New-order + edit money preview (frozen) | VERIFIED |
| 5.1.5 | `profit = net − cogs` | Profit preview (frozen) | VERIFIED |
| 5.1.6 | Four invariants asserted | N/A (frozen) | VERIFIED |

## 5.2 Stock rules

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 5.2.1 | Create order decrements stock + `sale` movements | New-order submit (frozen) | VERIFIED |
| 5.2.2 | Insufficient stock fails (Persian) unless negative-allowed | Inline stock warning + server error | VERIFIED |
| 5.2.3 | Cancel restores once | Cancel action (frozen) | VERIFIED |
| 5.2.4 | Admin edit restores old + applies new in one txn | Edit sheet (frozen) | VERIFIED |
| 5.2.5 | Admin delete restores; restore re-applies | Delete/restore (frozen) | VERIFIED |
| 5.2.6 | Restocked return adds back; non-restock does not | Return sheet (frozen) | VERIFIED |
| 5.2.7 | Product stock = Σ active variants; availability by trigger | N/A (frozen) | VERIFIED |

## 5.3 Accounting definitions

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 5.3.1 | Period = order date Asia/Tehran; expenses `spent_on`; Jalali display | Period picker + `UI.fmtDate` | VERIFIED |
| 5.3.2 | Net sales = Σ net non-cancelled − refunds in period | KPI (frozen RPC) | VERIFIED |
| 5.3.3 | COGS = Σ cogs − restocked return cost | KPI (frozen RPC) | VERIFIED |
| 5.3.4 | Gross = net − cogs; net profit = gross − expenses; margin | KPI (frozen RPC) | VERIFIED |
| 5.3.5 | Shipping/Snapp surcharge pass-through | Cash-flow buckets | VERIFIED |
| 5.3.6 | Snapp receivable = unsettled `snapp_deposit` | Receivables card | VERIFIED |
| 5.3.7 | Inventory value = Σ stock × purchase / × sale | Inventory card | VERIFIED |
| 5.3.8 | Every report from a server RPC covered by a SQL test | N/A (frozen RPC + tests) | VERIFIED |
