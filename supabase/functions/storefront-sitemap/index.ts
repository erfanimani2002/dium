// Edge Function `storefront-sitemap` — the public XML sitemap at /sitemap.xml
// (Vercel rewrites /sitemap.xml here). Anonymous, no auth needed.
//
// It reads only the public storefront RPCs: storefront_home (categories +
// brands) and storefront_catalog (visible products, paged 60 at a time).

import { createAdminClient } from '../_shared/supabase.ts';

function xmlEscape(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

type Entry = { loc: string; priority: string };

Deno.serve(async () => {
  const base = (Deno.env.get('APP_URL') ?? '').replace(/\/+$/, '');
  if (!base) return new Response('APP_URL is not configured', { status: 500 });

  let admin;
  try {
    admin = createAdminClient();
  } catch (e) {
    return new Response(e instanceof Error ? e.message : String(e), { status: 500 });
  }

  const entries: Entry[] = [
    { loc: `${base}/`, priority: '1.0' },
    { loc: `${base}/shop`, priority: '0.9' },
    { loc: `${base}/brands`, priority: '0.6' },
    { loc: `${base}/contact`, priority: '0.5' },
    { loc: `${base}/faq`, priority: '0.5' },
    { loc: `${base}/shipping-returns`, priority: '0.5' },
    { loc: `${base}/terms`, priority: '0.4' },
    { loc: `${base}/privacy`, priority: '0.3' },
  ];

  try {
    const { data: home } = await admin.rpc('storefront_home');
    const categories = Array.isArray(home?.categories) ? home.categories : [];
    const brands = Array.isArray(home?.brands) ? home.brands : [];
    for (const c of categories) {
      if (c?.slug) entries.push({ loc: `${base}/category/${encodeURIComponent(c.slug)}`, priority: '0.7' });
    }
    for (const b of brands) {
      if (b?.slug) entries.push({ loc: `${base}/brand/${encodeURIComponent(b.slug)}`, priority: '0.6' });
    }
  } catch (e) {
    console.error(`sitemap: categories/brands: ${e instanceof Error ? e.message : String(e)}`);
  }

  try {
    const seen = new Set<string>();
    for (let offset = 0; offset <= 6000; offset += 60) {
      const { data } = await admin.rpc('storefront_catalog', { p_limit: 60, p_offset: offset });
      const batch = Array.isArray(data) ? data : [];
      for (const p of batch) {
        if (p?.slug && !seen.has(p.slug)) {
          seen.add(p.slug);
          entries.push({ loc: `${base}/product/${encodeURIComponent(p.slug)}`, priority: '0.8' });
        }
      }
      if (batch.length < 60) break;
    }
  } catch (e) {
    console.error(`sitemap: products: ${e instanceof Error ? e.message : String(e)}`);
  }

  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    entries.map((u) => `  <url><loc>${xmlEscape(u.loc)}</loc><priority>${u.priority}</priority></url>`).join('\n') +
    '\n</urlset>\n';

  return new Response(xml, {
    status: 200,
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  });
});