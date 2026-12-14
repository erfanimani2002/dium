# UI_PARITY — the 78 audited requirements → the new UI

Source: `AUDIT.md` (masterprompt §3 six tabs, 57 rows; §5 money/stock/profit rules, 21 rows;
summary: **78 requirements — 78 `DONE`**). This file is the parity contract for the
from-scratch UI redesign: every requirement keeps working, mapped to the new screen and the
control that implements it, plus how it was verified.

Status legend: `TODO` (not yet rebuilt) · `WIRED` (new control present, logic untouched) ·
`VERIFIED` (checked in a browser against the mock DB, screenshot recorded).

Rule: the DB layer (`db.js`), the money maths (`calc.js`), `parse-customer.js` and
`postimport.js` are **frozen**. The new screens call exactly the same `DB.*` and `Calc.*`
functions with the same arguments as the audited UI; only presentation changed.

## 3.0 Cross-cutting

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.0.1 | One owner, single role `admin` | N/A (DB) — shell shows one account | TODO |
| 3.0.2 | No `hp`/`base_price`/`owe`/bearer/claims | N/A (DB) — no such control anywhere | TODO |
| 3.0.3 | Six tabs: محصولات·انبار·سفارش جدید·سفارش‌ها·حسابداری·تنظیمات | Tab bar (phone) + sidebar (desktop); `screens.js` router | TODO |

## 3.1 محصولات (products)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.1.1 | Card list: photo, name, sale price, pill, variant chips; search; 4 filters | محصولات grid + search + filter chips | TODO |
| 3.1.2 | Add/edit: name, photo, sale price, variants, manual-unavailable, archive | Product sheet (`openProduct`) | TODO |
| 3.1.3 | Phone photo pick + compress (800px, <150KB) + upload bucket + `photo_path` | Photo picker → `DB.uploadProductPhoto` | TODO |
| 3.1.4 | Variant = name + price overrides + own stock + available; product stock = Σ | Variant editor (`DB.saveVariant`) | TODO |
| 3.1.5 | Auto availability by stock / variants / manual switch | status pill from `Calc.productAvailable` | TODO |

## 3.2 انبار (inventory)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.2.1 | Rows: photo, name, purchase, sale, margin %, stock, value at cost | انبار list/table rows | TODO |
| 3.2.2 | Summary strip: units, value at cost, value at sale | Summary strip | TODO |
| 3.2.3 | Inline purchase/sale price editing (variant overrides) | Inline money inputs → `DB.updatePrices` | TODO |
| 3.2.4 | Stock in/out/adjust + note → `stock_movements` | Stock sheet → `DB.adjustStock` | TODO |
| 3.2.5 | Movement history per item + global, filter kind/date, paged | تاریخچه sheet → `DB.movements` | TODO |
| 3.2.6 | Stocktake: counted qty, difference column, one transaction | انبارگردانی mode → `DB.stocktake` | TODO |
| 3.2.7 | Low-stock uses global `low_stock_threshold` (default 3) | filter + settings input | TODO |

## 3.3 سفارش جدید (new order)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.3.1 | Paste customer text → fill name/phone/address/postal | Paste box → `parseCustomerText` | TODO |
| 3.3.2 | Product picker with variant picker + live stock check | Picker sheet → `Calc.canSell` | TODO |
| 3.3.3 | Flat discount | Discount field → `Calc.calcOrder` | TODO |
| 3.3.4 | Shipping post/courier with `post_fee` | Shipping segmented control | TODO |
| 3.3.5 | Cash/Snapp/mixed + split shipping payment | Payment segmented + mixed fields | TODO |
| 3.3.6 | Order note | Note field → `create_order` | TODO |
| 3.3.7 | Profit preview | Live summary (profit + margin) | TODO |
| 3.3.8 | Server recomputes, rejects mismatch (Persian error) | `DB.createOrder` + inline errors | TODO |

## 3.4 سفارش‌ها (orders)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.4.1 | Filters: search, status, payment, from/to, pinned | Filter chips + search | TODO |
| 3.4.2 | Status state machine | Next-action primary button (`UI.nextActions`) | TODO |
| 3.4.3 | Tracking codes incl. late-arriving | `DB.setTracking` / ship sheet | TODO |
| 3.4.4 | Pinning | Pin action + reason | TODO |
| 3.4.5 | Bulk status | Bulk-select glass bar → `DB.bulkStatus` | TODO |
| 3.4.6 | Post-office PDF import | Import sheet (`PostImport`, `lib/pdfjs`) | TODO |
| 3.4.7 | Edit (customer, items add/remove, methods) | Edit sheet → `DB.adminUpdateOrder` | TODO |
| 3.4.8 | Delete + restore with audit | Delete confirm + restore → `DB.adminDeleteOrder/restoreOrder` | TODO |
| 3.4.9 | Deep links (`?view=&order=`) | `app.js` + `Screens.revealOrder` | TODO |
| 3.4.10 | Returns: full/partial, per-line qty + restock, editable refund, voidable | Return sheet → `DB.createReturn/voidReturn` | TODO |
| 3.4.11 | CSV export of the **filtered** list, BOM | Export button → `UI.downloadCSV` | TODO |
| 3.4.12 | Segment «سفارش‌ها \| مشتری‌ها» | Glass segmented control | TODO |

## 3.5 مشتری‌ها (customers)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.5.1 | Derived, read-only, grouped by last 10 phone digits | Customers segment → `DB.customers` | TODO |
| 3.5.2 | Columns: name, phone, orders, spent, avg, last date | Customer rows | TODO |
| 3.5.3 | Search name/phone | Search field | TODO |
| 3.5.4 | Sort via RPC (`last`/`spent`/`orders`/`name`) | Sort control → `DB.customers(sort)` | TODO |
| 3.5.5 | CSV export | Export button | TODO |
| 3.5.6 | Tapping a customer filters orders to that phone | Row action → sets `ordersFilter.q` | TODO |

## 3.6 حسابداری (accounting)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.6.1 | Period picker: today, 7, 30, Jalali month, custom | Period segmented control | TODO |
| 3.6.2 | All figures from server RPCs; client renders only | `DB.report*` | TODO |
| 3.6.3 | KPI tiles: net, cogs, gross, margin, expenses, net profit, count, avg, returns | KPI grid (`report_summary`) | TODO |
| 3.6.4 | Inline-SVG charts: time series, top-10 profit, payment split, expense cats | `UI.chartLine`/`chartBars` | TODO |
| 3.6.5 | Snapp receivables + cash-flow buckets | Receivables cards | TODO |
| 3.6.6 | Inventory value at cost + at sale | Inventory mini-card | TODO |
| 3.6.7 | Top by qty, top by profit, slow movers, low/out lists | Product tables/charts | TODO |
| 3.6.8 | Expenses CRUD + CSV | Expenses list + add sheet | TODO |
| 3.6.9 | CSV export for each table | Per-table export buttons | TODO |

## 3.7 تنظیمات (settings)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 3.7.1 | post_fee, snapp_multiplier, rounding_step, allow-negative-stock, low-stock | Inset grouped list | TODO |
| 3.7.2 | Expense categories | Categories editor | TODO |
| 3.7.3 | Telegram connect/disconnect/test/pause | Telegram card | TODO |
| 3.7.4 | Push notifications | Push card | TODO |
| 3.7.5 | Theme switch | Appearance → theme (system/light/dark) | TODO |
| 3.7.6 | Customer tracking link + copy | Tracking-link row | TODO |
| 3.7.7 | Audit log viewer with restore | Audit list → `DB.audit`/`restoreOrder` | TODO |

## 5.1 Order maths (money)

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 5.1.1 | Line `sale`/`cost` resolved + snapshotted | N/A (frozen `calc.js`/SQL) | TODO |
| 5.1.2 | `sub`/`cogs`/`net`; reject discount > sub | N/A (frozen) | TODO |
| 5.1.3 | `shipping_fee` post only, never multiplied, on chosen channel | Shipping controls (frozen maths) | TODO |
| 5.1.4 | Cash/Snapp/mixed totals exact | New-order + edit money preview (frozen) | TODO |
| 5.1.5 | `profit = net − cogs` | Profit preview (frozen) | TODO |
| 5.1.6 | Four invariants asserted | N/A (frozen) | TODO |

## 5.2 Stock rules

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 5.2.1 | Create order decrements stock + `sale` movements | New-order submit (frozen) | TODO |
| 5.2.2 | Insufficient stock fails (Persian) unless negative-allowed | Inline stock warning + server error | TODO |
| 5.2.3 | Cancel restores once | Cancel action (frozen) | TODO |
| 5.2.4 | Admin edit restores old + applies new in one txn | Edit sheet (frozen) | TODO |
| 5.2.5 | Admin delete restores; restore re-applies | Delete/restore (frozen) | TODO |
| 5.2.6 | Restocked return adds back; non-restock does not | Return sheet (frozen) | TODO |
| 5.2.7 | Product stock = Σ active variants; availability by trigger | N/A (frozen) | TODO |

## 5.3 Accounting definitions

| ID | Requirement (short) | New screen + control | Verified |
|---|---|---|---|
| 5.3.1 | Period = order date Asia/Tehran; expenses `spent_on`; Jalali display | Period picker + `UI.fmtDate` | TODO |
| 5.3.2 | Net sales = Σ net non-cancelled − refunds in period | KPI (frozen RPC) | TODO |
| 5.3.3 | COGS = Σ cogs − restocked return cost | KPI (frozen RPC) | TODO |
| 5.3.4 | Gross = net − cogs; net profit = gross − expenses; margin | KPI (frozen RPC) | TODO |
| 5.3.5 | Shipping/Snapp surcharge pass-through | Cash-flow buckets | TODO |
| 5.3.6 | Snapp receivable = unsettled `snapp_deposit` | Receivables card | TODO |
| 5.3.7 | Inventory value = Σ stock × purchase / × sale | Inventory card | TODO |
| 5.3.8 | Every report from a server RPC covered by a SQL test | N/A (frozen RPC + tests) | TODO |
