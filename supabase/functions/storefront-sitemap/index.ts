// Edge Function `storefront-sitemap` — the public XML sitemap at /sitemap.xml
// (Vercel rewrites /sitemap.xml here). Anonymous, no auth needed.
//
// It reads only the public storefront RPCs: storefront_home (categories +
// brands) and storefront_catalog (visible products, paged 60 at a time).
// Pure URL/XML logic lives in ../_shared/sitemap.ts so it can be unit-tested.

import { createAdminClient } from '../_shared/supabase.ts';
import { buildSitemapXml, sitemapResponse } from '../_shared/sitemap.ts';

Deno.serve(async () => {
  const base = (Deno.env.get('APP_URL') ?? '').replace(/\/+$/, '');
  if (!base) return new Response('APP_URL is not configured', { status: 500 });

  let admin;
  try {
    admin = createAdminClient();
  } catch (e) {
    return new Response(e instanceof Error ? e.message : String(e), { status: 500 });
  }

  let home: { categories?: unknown[]; brands?: unknown[] } | null = null;
  try {
    const { data } = await admin.rpc('storefront_home');
    home = data && typeof data === 'object' ? data : null;
  } catch (e) {
    console.error(`sitemap: categories/brands: ${e instanceof Error ? e.message : String(e)}`);
  }

  let products: unknown[] | null = null;
  try {
    const seen = new Set<string>();
    const list: any[] = [];
    for (let offset = 0; offset <= 6000; offset += 60) {
      const { data } = await admin.rpc('storefront_catalog', { p_limit: 60, p_offset: offset });
      const batch = Array.isArray(data) ? data : [];
      for (const p of batch) {
        if (p?.slug && !seen.has(p.slug)) {
          seen.add(p.slug);
          list.push(p);
        }
      }
      if (batch.length < 60) break;
    }
    products = list;
  } catch (e) {
    console.error(`sitemap: products: ${e instanceof Error ? e.message : String(e)}`);
    products = null;
  }

  return sitemapResponse(buildSitemapXml(base, home, products));
});
