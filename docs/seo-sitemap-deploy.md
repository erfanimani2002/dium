# Sitemap (storefront-sitemap) — Stage 2.4 preparation (not deployed)

**Status:** code prepared and unit-tested; **Edge Function NOT deployed** (owner approval required). The live `/sitemap.xml` still serves the previous deployment until the owner runs the deploy step below.

## What changed in the repo

- New pure builder `supabase/functions/_shared/sitemap.ts` with unit tests `supabase/functions/_shared/sitemap.test.ts` (`deno test supabase/functions/_shared/sitemap.test.ts`, 6 tests / 37 assertions).
- `supabase/functions/storefront-sitemap/index.ts` now uses the shared builder and returns `sitemapResponse(xml)` (`Content-Type: application/xml; charset=utf-8`, `X-Content-Type-Options: nosniff`, `Cache-Control: public, max-age=3600`).
- Final indexable URL set: 8 static pages (`/`, `/shop`, `/brands`, `/contact`, `/faq`, `/shipping-returns`, `/terms`, `/privacy`) + categories that currently have at least one visible product + all public brands + all visible products (including products without a category, e.g. `rhode-barrier-restore-cream`). With the current catalog this is expected to be **40 URLs** (previous live sitemap had 42: it included the two empty categories `setting-powder` and `contour`).
- Zero-product categories are excluded whenever the catalog RPC succeeds; if the catalog request fails, category URLs are omitted conservatively rather than listing empty pages. `/shop` query/filter/sort variants are noindex and never listed.
- `vercel.json` additionally sets `Content-Type: application/xml; charset=utf-8` + `X-Content-Type-Options: nosniff` for `/sitemap.xml` as a response-header guard.

## Content-Type investigation

Live `https://diumgirl.ir/sitemap.xml` and the direct Supabase function URL both returned `content-type: text/plain` even though the deployed source already set `application/xml; charset=utf-8` (headers observed 2027-01-01: `content-type: text/plain`, `cache-control: public, max-age=3600`). The exact stripping layer (Supabase/Cloudflare gateway vs old runtime behavior) is **UNVERIFIED** until the function is redeployed. Preparation:

1. The function explicitly returns `Content-Type: application/xml; charset=utf-8` via `sitemapResponse`.
2. `vercel.json` adds a `/sitemap.xml` response header rule (`Content-Type: application/xml; charset=utf-8`, `nosniff`).
3. Verify on the Vercel Preview deployment and again after the function deploy; if Supabase still strips the header, the Vercel header rule is the fallback.

## `lastmod` decision

**Deferred** — no reliable `lastmod` source exists in the public storefront RPCs (`storefront_home`, `storefront_catalog`, `storefront_product`, `storefront_category`, `storefront_brand` expose no `updated_at`/modified timestamp). Shipping a build-time or request-time timestamp would be dishonest. Adding real timestamps would require an owner-approved DB/RPC change; until then the sitemap intentionally emits no `<lastmod>`.

## Exact deploy step (owner approval required — DO NOT run yet)

Prerequisites: authenticated Supabase CLI for project `vrcgudrfndkikcczuwec` and `APP_URL` secret/env already configured (`https://diumgirl.ir`).

```powershell
cd C:\Users\EXO\Desktop\dium-repo
npx supabase functions deploy storefront-sitemap --project-ref vrcgudrfndkikcczuwec
```

(If using the local Supabase CLI binary instead: `supabase functions deploy storefront-sitemap --project-ref vrcgudrfndkikcczuwec`.)

The repo contains `supabase/functions/_shared/sitemap.ts`, so the CLI bundles it automatically when deploying `storefront-sitemap`.

## Post-deploy verification (run only after owner approves deploy)

```powershell
curl.exe -sSI https://diumgirl.ir/sitemap.xml
curl.exe -sS https://diumgirl.ir/sitemap.xml
```

Checklist:
- HTTP 200, `content-type: application/xml; charset=utf-8` (or `text/xml; charset=utf-8`), `x-content-type-options: nosniff`.
- XML parses; 40 `<url>` entries with current catalog (or B+active categories+products+8).
- No `/category/setting-powder` or `/category/contour` while they have zero products.
- Contains `/faq`, `/contact`, `/privacy`, `/terms`, `/shipping-returns`, `/shop`, `/brands`, `/`, all active category URLs, all brand URLs, and all 16 product URLs including `/product/rhode-barrier-restore-cream`.
- No `<lastmod>` (deferred), no `/shop?...` query variants.
- Submit `https://diumgirl.ir/sitemap.xml` in Google Search Console + Bing Webmaster Tools after the old-domain 301 is in place (see monitoring doc).
