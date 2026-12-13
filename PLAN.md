# PLAN — dium manager rebuild

Target: the single-owner, six-tab rebuild described in `masterprompt.md`.
This file lists what is created, replaced and kept, phase by phase.

## Repo state at audit (phase 0)

- The frontend is still the two-party Delsana app: `products.base_price` + `hp`,
  `orders.owe` / `h_share`, `discount_bearer`, `page_claim_*`, roles
  `admin` / `mahdi` / `helia`, six tabs (products, new order, orders, accounts,
  reports, settings).
- `setup.sql` is the accumulated 001–014 schema (123 KB).
- `calc.js` is v7 (two-party split, page claims) and its Node test harness
  (`tools/run-tests.mjs`) still sends the old `{qty, base, hp}` shape, so
  `node tools/run-tests.mjs` currently fails (sub = 0, then a discount error).
- `migrations/015_dium_owner_variants_inventory.sql` is a half-way conversion
  and is not used.
- `AGENTS.md` describes an 8-tab target with named variant axes; the prompt
  overrides it (6 tabs, flat named variant list).
- Missing as reported by AGENTS: `tools/run-sql-tests.mjs`,
  `tools/telegram-smoke.mjs`. Both are created here.
- `supabase/.temp` shows the project is linked; the Edge Functions, bot and
  secrets exist and are kept.

## Files

### Created

| File | Purpose |
| --- | --- |
| `PLAN.md` | this plan |
| `soft-reset.sql` | guarded soft reset, keeps auth users, profiles, secrets, bot |
| `migrations/legacy/` | 001–015 moved here, never run |
| `supabase/migrations/…` | not used; one `setup.sql` is the schema |
| `tests/stock.sql` | stock race, in/out/adjust, stocktake, cancel restore |
| `tests/orders.sql` | money, variant inheritance, snapshots, mixed, returns |
| `tests/reports.sql` | seeded dataset vs hand-calculated reports |
| `tests/rls.sql` | anonymous reads nothing, track_orders whitelist + rate limit |
| `tests/reset_guard.sql` | soft-reset safety check refuses with rows |
| `tests/telegram.sql` | outbox events, merge inputs, channel id fields |
| `tools/run-sql-tests.mjs` | PGlite runner for `setup.sql` + `tests/*.sql` |
| `tools/telegram-smoke.mjs` | local Bot API mock: send/edit/delete/webhook |
| `supabase/functions/_shared/mock_bot.ts`? | no — the mock lives in tools |

### Replaced from scratch

`setup.sql`, `calc.js`, `db.js`, `screens.js`, `index.html`, `app.js`,
`track.js`, `track.html` (copy only), `sw.js`, `manifest.json`,
`supabase/functions/_shared/format.ts`, `format.test.ts`, `notify`,
`send-invoice`, `test-notify`, `telegram-webhook` (texts only),
`tools/run-tests.mjs`, `tests.html`, `README.md`, `CHANGELOG.md`,
`AGENTS.md` (section 3/5/6), `style.css` (append new components, keep tokens).

### Kept

`ui.js` (helpers and labels, adapted), `parse-customer.js`, `postimport.js`
(legacy references to Delsana removed from fallback text only),
`lib/pdfjs/`, `fonts/`, `assets/`, `ref/`, `tests/parse-customer.test.js`,
`icon-*.png`, the four deployed Edge Functions' wiring/secrets, `app_private.config`,
`outbox`, `telegram_links`, `telegram_chats`, `push_subscriptions`,
`track_attempts`.

## Phases

1. **Database** — `setup.sql` greenfield (profiles admin, products, variants,
   stock movements, orders with `cogs`/`profit`, returns, expenses, audit,
   reports, storage bucket, outbox/telegram/push, `track_orders`),
   `soft-reset.sql`, `migrations/legacy/`, SQL tests + PGlite runner.
2. **Money and stock maths** — `calc.js` v8, `tools/run-tests.mjs`,
   `tests.html`, 5,000-case invariant sweep, SQL/JS rounding parity.
3. **Products and inventory** — catalog, photo compress/upload, variants,
   availability, inventory list, inline prices, stock actions, history,
   stocktake, summary, low-stock.
4. **Orders** — new order with variant picker and live stock, orders list,
   returns, customers segment, CSV, edit/delete/restore, tracking page.
5. **Accounting** — report RPCs, KPI tiles, SVG charts, receivables/cash-flow
   buckets, inventory value, product reports, expenses, CSV.
6. **Telegram** — `format.ts`, `notify`, `send-invoice`, `test-notify`,
   webhook rebrand, `format.test.ts`, mock smoke test.
7. **Polish and handover** — six tabs, brand kit in both themes, `dium-v1`
   service worker, manifest, Persian copy review, README, CHANGELOG,
   AGENTS.md, final verification.

## Assumptions (owner to confirm)

- Shipping fees and the Snapp surcharge (`total − payout`) are pass-through
  and excluded from net sales and profit (they stay in cash-flow buckets).
- The private Telegram channel post does **not** show profit; the DM invoice
  does.
- `snapp_deposit` on a not-yet-settled Snapp/mixed order is the Snapp
  receivable. `settled` means the money reached the bank.
