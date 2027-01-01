# SEO monitoring & owner operations (Stage 2.9)

**Monitoring is owner-managed via Google Search Console (GSC) and Bing Webmaster Tools (BWT) only.** No analytics, tag manager, pixel or tracker code is added to the storefront; `/privacy` remains accurate. Do not add tracking snippets to verify ownership — use DNS TXT verification, or if a provider forces a file, add/remove it as an owner-managed static file only.

## 1. Owner actions before submitting anything to search engines

These are **not** done by Stage 2 code (external/owner approval required):

1. **Old-domain 301 (required before GSC/BWT submission):** in the Vercel dashboard → project domains, add `dium.ir` and `www.dium.ir` and configure **301 permanent redirects** to `https://diumgirl.ir` preserving the path and query string. This has **not** been changed in code or dashboard by Stage 2. Verify from a terminal:
   ```powershell
   curl.exe -sSI https://dium.ir/
   curl.exe -sSI https://dium.ir/shop?q=test
   curl.exe -sSI https://www.dium.ir/
   ```
   Expect `301` (or a 308 hop ending in 301) with `location: https://diumgirl.ir/...`; never a `200` serving the storefront on `dium.ir`.
2. **Merge/deploy the `seo-ssr` branch** after the preview is validated (preview URL reported in the Stage 2.10 final report). The Vercel Preview must be tested before merging to `main`: raw HTML, JSON-LD, 404s, `/shop` query variants, mobile layout, add-to-cart/checkout, and no unexpected console errors. Production Vercel builds must include `api/render.js` with `includeFiles: "site/**"` (already in `vercel.json`).
3. **Sitemap Edge Function deploy (approval-gated):** Stage 2.4 is prepare-only. Only after explicit owner approval run the command in `docs/seo-sitemap-deploy.md`:
   ```powershell
   npx supabase functions deploy storefront-sitemap --project-ref vrcgudrfndkikcczuwec
   ```
   Then verify `https://diumgirl.ir/sitemap.xml` has `content-type: application/xml; charset=utf-8` (or `text/xml; charset=utf-8`), 40 `<url>` entries with the current catalog, no empty categories (`setting-powder`, `contour`), and includes `/product/rhode-barrier-restore-cream`. The repo `vercel.json` also sets the XML content-type header as a fallback; verify on the Preview deployment before/after the function deploy.
4. **Submit sitemap only after (1) and (3) are live**, so GSC/BWT do not crawl the old function output or the legacy domain.

## 2. Google Search Console (owner-managed)

1. Add property `https://diumgirl.ir/` (URL-prefix) or the `diumgirl.ir` Domain property via DNS TXT (recommended; no storefront code needed). Verify ownership.
2. **Sitemaps** → submit `https://diumgirl.ir/sitemap.xml`. Check `Success`, discovered URLs (expected 40 now: 8 static + 9 active categories + 7 brands + 16 products), and no empty categories.
3. **URL Inspection** (run on representative URLs after production deploy):
   - `https://diumgirl.ir/` — indexable, canonical `/`, H1 present, WebSite + LocalBusiness JSON-LD.
   - `https://diumgirl.ir/shop` — indexable, canonical `/shop`, initial product/category/brand links in raw HTML.
   - `https://diumgirl.ir/shop?q=test&sort=price_asc` — `noindex, follow`, canonical `/shop` (inspect raw HTML/HTTP response; not in sitemap).
   - `https://diumgirl.ir/product/<real-slug>` (e.g. `kiko-matte-fusion-pressed-powder`, and orphan `rhode-barrier-restore-cream`) — indexable, unique title/canonical, one H1, Product + Breadcrumb JSON-LD, brand link `/brand/:slug`.
   - `https://diumgirl.ir/category/bronzer` — indexable after copy approval; `https://diumgirl.ir/category/setting-powder` — `noindex, follow` while empty.
   - `https://diumgirl.ir/brand/dior`, `https://diumgirl.ir/brands`, `https://diumgirl.ir/faq`.
   - `https://diumgirl.ir/product/definitely-not-a-real-slug` and `/product` (no slug) — real HTTP 404 + `noindex`, no canonical.
   - Use "View crawled page" / "Test live URL" to compare raw HTML vs rendered DOM; rendered DOM must not duplicate or change JSON-LD/canonical.
4. **Page indexing** report: watch for soft-404 / duplicate-canonical / crawled-currently-not-indexed drift; expect query variants and empty categories excluded via `noindex` (not robots-blocked, so Google can see the noindex tag). Transactional/admin pages are noindex + robots-disallowed as designed.
5. **Enhancements / Rich results** (after production deploy): validate Product snippets (IRR price, availability, images, brand URL), Breadcrumbs, FAQ (only `/faq`), LocalBusiness (`/` + `/contact`). External validators (Google Rich Results Test / Schema Markup Validator) are **UNVERIFIED** until the live production HTML is available; run them on `/product/...`, `/faq`, `/contact`.
6. **Core Web Vitals**: field data will take ~28 days after production traffic and is **UNVERIFIED** in Stage 2. Lab evidence from local SSR preview: CLS ≤ ~0.0015 on home/shop/product/category/brand/brands/FAQ desktop+mobile; home LCP ~2.3 s desktop / ~0.9 s mobile locally; field CrUX remains owner-monitored.
7. **Settings → Crawl stats / robots.txt**: confirm `https://diumgirl.ir/robots.txt` matches `site/robots.txt` (`Disallow: /api/` plus admin/track/transactional; sitemap line). Do not disallow `/shop?` variants or empty categories — they need the `noindex` tag to be crawlable.

## 3. Bing Webmaster Tools (owner-managed)

1. Add `https://diumgirl.ir`; import from GSC if offered (or verify via DNS/BingSiteAuth file as owner-managed).
2. Submit `https://diumgirl.ir/sitemap.xml` in **Sitemaps**; verify same 40-URL set. Check **Site Explorer / URL Inspection** for `/`, `/shop`, a product, empty category noindex, and 404 behavior.
3. Review **SEO Reports / Site Scan** periodically; ignore generic recommendations that violate the guardrails (no trackers, no invented claims, no stock numbers).

## 4. Raw vs rendered verification commands (run after production deploy)

```powershell
# Raw HTML status + head checks
curl.exe -sSI https://diumgirl.ir/product/kiko-matte-fusion-pressed-powder
curl.exe -sS https://diumgirl.ir/product/kiko-matte-fusion-pressed-powder | Select-String -Pattern '<title>|canonical|ld\+json|<h1'
curl.exe -sS https://diumgirl.ir/shop?q=test | Select-String -Pattern 'robots|canonical|shop-pagination'
curl.exe -sSI https://diumgirl.ir/product/definitely-not-a-real-slug   # expect HTTP/1.1 404
curl.exe -sSI https://diumgirl.ir/product                              # expect HTTP/1.1 404
curl.exe -sSI https://diumgirl.ir/category/setting-powder                # 200 + noindex meta in HTML
curl.exe -sSI https://diumgirl.ir/manager                              # X-Robots-Tag: noindex, nofollow
curl.exe -sS https://diumgirl.ir/robots.txt
curl.exe -sSI https://diumgirl.ir/sitemap.xml                          # content-type + cache
```

Check rendered DOM in Chrome DevTools: `document.documentElement.dataset.ssr`, one `<h1>`, one canonical, JSON-LD count/ids (`ld-product`, `ld-breadcrumb`, `ld-site`, `ld-org`, `ld-faq`), no `undefined` tokens, add-to-cart opens variant picker/cart normally, checkout works.

## 5. No-tracker / privacy attestation

- Stage 2 added no analytics/tracker/pixel scripts, no external storefront libraries/CDNs, and no new external requests (only the existing Supabase backend/storage and self-hosted assets/fonts).
- `site/privacy.html` and its content are unchanged (localStorage note remains accurate; no tracking cookies added).
- Verify network in DevTools: hosts should be only `diumgirl.ir` (self-hosted CSS/JS/fonts/logos) and the existing Supabase project URL for RPC/storage images.

## 6. Rollback checklist

**Vercel deployment / SSR renderer rollback (owner-managed):**

- Fast path: Vercel dashboard → Deployments → promote a previous known-good production deployment (Instant Rollback).
- Code path: revert the Stage 2 commits on `main` (or revert the specific sub-stage) and push; Vercel rebuilds. Stage 2 commits are one per sub-stage (`git log --oneline` on `seo-ssr`).
- If only the SSR function misbehaves: remove the SSR `rewrites` to `/api/render?...` and restore only the old `rewrites` in `vercel.json` (old: `/product/(.*) → /product`, `/brand/(.*) → /brand`, `/category/(.*) → /category`; static shells exist in `site/`), keep `/sitemap.xml` rewrite. This restores the old static-shell behavior but also restores soft-404/weak-raw-HTML issues — use only temporarily.
- Function failure is already safe-by-default: `api/render.js` returns the static shell with `Cache-Control: no-store` and `noindex, follow` (`X-Robots-Tag`) instead of caching a broken/generic page. Confirm recovery by checking `/` raw HTML again for `data-ssr="home"`.

**Sitemap Edge Function rollback (owner approval required):**

- If the deployed function regresses, redeploy the previous Supabase function version via the Supabase dashboard/CLI, or revert the Stage 2.4 commit and redeploy `storefront-sitemap --project-ref vrcgudrfndkikcczuwec` after owner approval. Re-check `curl.exe -sSI https://diumgirl.ir/sitemap.xml` and remove/re-submit the sitemap in GSC/BWT only if the URL set changed drastically.

**Copy proposals / DB data:**

- `docs/seo-copy-proposals.*` were **not applied**. If the owner later applies copy and wants to roll back, restore previous `categories.seo_title/seo_description` and `brand_storefront.description` values from backup/audit records; do not run SQL without owner review.

**DNS/domain:**

- Old-domain 301s are an owner dashboard action; if unnecessary, revert the domain redirect rule in Vercel (never let `dium.ir` serve 200 duplicates again).

## 7. Approval / status matrix

| Item | Stage 2 status | Owner action needed |
|---|---|---|
| SSR renderer (`api/render.js`, rewrites in `vercel.json`) | Code ready on `seo-ssr`; preview validation required before merge | Review preview URL, merge to `main` after green |
| Old-domain 301 `dium.ir` / `www.dium.ir` → `https://diumgirl.ir` | **Not changed** | Owner adds 301 rules in Vercel dashboard before GSC/BWT submission |
| Sitemap Edge Function (`storefront-sitemap`) | **Prepared, not deployed** (unit tests pass) | Approve + run deploy command in `docs/seo-sitemap-deploy.md`; verify content-type/URL set |
| Category/brand copy proposals | **Proposed, not applied** | Owner review/edit/apply via normal workflow |
| Product missing gallery/category data (`ct-matte-revolution-lipstick`, `rhode-barrier-restore-cream`) | Documented, not fabricated | Owner supplies images/category if desired |
| GSC / BWT properties + sitemap submission | **Not done** (owner-managed) | Owner connects after production + 301 + sitemap deploy |
| Trackers/analytics | None added | Keep it that way |
