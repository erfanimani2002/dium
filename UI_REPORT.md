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
