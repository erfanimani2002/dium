// Shared pure sitemap builder for the `storefront-sitemap` Edge Function.
// Kept separate so it can be unit-tested without starting Deno.serve.
//
// Indexable URL set (Stage 2.3/2.4 policy):
//   - static indexable pages (home, shop clean listing, brands, trust pages)
//   - categories that currently have at least one visible product
//     (empty categories stay noindex and are excluded)
//   - all public brands
//   - all visible products (including products without a category)
// /shop query/filter/sort variants are noindex and never listed.
// lastmod is intentionally omitted: the public RPCs expose no reliable
// updated_at value (adding one would require an owner-approved DB migration).

export function xmlEscape(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export type SitemapEntry = { loc: string; priority: string };

export function activeCategorySlugs(products: unknown[] | null | undefined): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(products)) return out;
  for (const p of products as any[]) {
    const cats = Array.isArray(p?.categories) ? p.categories : [];
    for (const c of cats) {
      if (c && typeof c.slug === 'string' && c.slug) out.add(c.slug);
    }
  }
  return out;
}

export function buildSitemapEntries(
  base: string,
  home: { categories?: unknown[]; brands?: unknown[] } | null | undefined,
  products: unknown[] | null | undefined
): SitemapEntry[] {
  const entries: SitemapEntry[] = [
    { loc: `${base}/`, priority: '1.0' },
    { loc: `${base}/shop`, priority: '0.9' },
    { loc: `${base}/brands`, priority: '0.6' },
    { loc: `${base}/contact`, priority: '0.5' },
    { loc: `${base}/faq`, priority: '0.5' },
    { loc: `${base}/shipping-returns`, priority: '0.5' },
    { loc: `${base}/terms`, priority: '0.4' },
    { loc: `${base}/privacy`, priority: '0.3' }
  ];

  const categories = Array.isArray(home?.categories) ? home.categories as any[] : [];
  const brands = Array.isArray(home?.brands) ? home.brands as any[] : [];
  const productList = Array.isArray(products) ? products as any[] : null;
  const activeCats = activeCategorySlugs(productList);

  // Exclude empty categories. If the catalog request failed (products === null),
  // skip category URLs rather than risk listing zero-product pages.
  if (productList) {
    for (const c of categories) {
      if (c?.slug && activeCats.has(c.slug)) {
        entries.push({ loc: `${base}/category/${encodeURIComponent(c.slug)}`, priority: '0.7' });
      }
    }
  }

  for (const b of brands) {
    if (b?.slug) entries.push({ loc: `${base}/brand/${encodeURIComponent(b.slug)}`, priority: '0.6' });
  }

  if (productList) {
    const seen = new Set<string>();
    for (const p of productList) {
      if (p?.slug && !seen.has(p.slug)) {
        seen.add(p.slug);
        entries.push({ loc: `${base}/product/${encodeURIComponent(p.slug)}`, priority: '0.8' });
      }
    }
  }

  return entries;
}

export function buildSitemapXml(
  base: string,
  home: { categories?: unknown[]; brands?: unknown[] } | null | undefined,
  products: unknown[] | null | undefined
): string {
  const entries = buildSitemapEntries(base, home, products);
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    entries.map((u) => `  <url><loc>${xmlEscape(u.loc)}</loc><priority>${u.priority}</priority></url>`).join('\n') +
    '\n</urlset>\n';
}

export function sitemapResponse(xml: string): Response {
  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}
