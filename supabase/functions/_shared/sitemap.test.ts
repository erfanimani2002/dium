// Sitemap builder tests — run with:
//   deno test supabase/functions/_shared/sitemap.test.ts
// (prepare-only Stage 2.4; does not touch or deploy the Edge Function).

import {
  activeCategorySlugs,
  buildSitemapEntries,
  buildSitemapXml,
  sitemapResponse,
  xmlEscape
} from './sitemap.ts';

let passed = 0;
function assertEquals<T>(actual: T, expected: T, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
  passed++;
  console.log(`  PASS  ${label}`);
}
function ok(value: boolean, label: string) {
  if (!value) throw new Error(label);
  passed++;
  console.log(`  PASS  ${label}`);
}

const BASE = 'https://diumgirl.ir';
const HOME = {
  categories: [
    { slug: 'cat-active', name: 'برنزر' },
    { slug: 'cat-empty', name: 'پودر فیکس' },
    { slug: 'cat-other', name: 'کانتور' }
  ],
  brands: [
    { slug: 'dior-brand', name: 'Dior' }
  ]
};
const PRODUCTS = [
  { slug: 'product-1', categories: [{ slug: 'cat-active' }] },
  { slug: 'product-orphan', categories: [] },
  { slug: 'product-1', categories: [{ slug: 'cat-active' }] }
];

Deno.test('xmlEscape escapes XML special characters', () => {
  assertEquals(xmlEscape(`a&b<c>"d'`), 'a&amp;b&lt;c&gt;&quot;d&apos;', 'escapes & < > " \'');
});

Deno.test('activeCategorySlugs collects categories from visible products only', () => {
  assertEquals([...activeCategorySlugs(PRODUCTS)].sort(), ['cat-active'], 'only cat-active is present on a product');
  assertEquals([...activeCategorySlugs(null)].length, 0, 'null products -> no active categories');
});

Deno.test('buildSitemapEntries includes static pages, active categories, brands and all products', () => {
  const entries = buildSitemapEntries(BASE, HOME, PRODUCTS);
  const locs = entries.map((e) => e.loc);
  for (const path of ['/', '/shop', '/brands', '/contact', '/faq', '/shipping-returns', '/terms', '/privacy']) {
    ok(locs.includes(`${BASE}${path}`), `lists static page ${path}`);
  }
  ok(locs.includes(`${BASE}/category/cat-active`), 'lists category with visible product');
  ok(!locs.includes(`${BASE}/category/cat-empty`), 'excludes zero-product category cat-empty');
  ok(!locs.includes(`${BASE}/category/cat-other`), 'excludes other zero-product category');
  ok(locs.includes(`${BASE}/brand/dior-brand`), 'lists brand page');
  ok(locs.includes(`${BASE}/product/product-1`), 'lists visible product');
  ok(locs.includes(`${BASE}/product/product-orphan`), 'lists orphan product without category');
  assertEquals(locs.filter((l) => l === `${BASE}/product/product-1`).length, 1, 'dedupes repeated product slug');
  assertEquals(entries.length, 8 + 1 + 1 + 2, 'total entry count');
  ok(entries.every((e) => e.loc.indexOf('?') < 0), 'no query-string / noindex variants listed');
});

Deno.test('buildSitemapEntries is conservative when the catalog request fails', () => {
  const entries = buildSitemapEntries(BASE, HOME, null);
  const locs = entries.map((e) => e.loc);
  ok(!locs.some((l) => l.indexOf('/category/') >= 0), 'no category URLs when products are unavailable');
  ok(locs.includes(`${BASE}/brand/dior-brand`), 'brands still listed');
  ok(!locs.some((l) => l.indexOf('/product/') >= 0), 'no product URLs when catalog failed');
  const noHome = buildSitemapEntries(BASE, null, PRODUCTS).map((e) => e.loc);
  assertEquals(noHome.filter((l) => l.indexOf('/product/') >= 0).length, 2, 'products still listed without home payload');
  ok(noHome.includes(`${BASE}/shop`), 'static pages still listed without home payload');
});

Deno.test('buildSitemapXml emits valid sitemap without fabricated lastmod', () => {
  const xml = buildSitemapXml(BASE, HOME, PRODUCTS);
  ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'), 'XML declaration + urlset');
  ok(xml.endsWith('</urlset>\n'), 'closing urlset');
  ok(xml.indexOf('https://diumgirl.ir/category/cat-active') >= 0, 'active category in XML');
  ok(xml.indexOf('cat-empty') < 0, 'empty category absent from XML');
  ok(xml.indexOf('product-orphan') >= 0, 'orphan product in XML');
  ok(xml.indexOf('<lastmod>') < 0, 'no fabricated lastmod (deferred: no reliable updated_at in public RPCs)');
  assertEquals((xml.match(/<url>/g) || []).length, 12, '12 <url> entries');
});

Deno.test('sitemapResponse sends application/xml with nosniff', () => {
  const res = sitemapResponse(buildSitemapXml(BASE, HOME, PRODUCTS));
  assertEquals(res.status, 200, 'status 200');
  assertEquals(res.headers.get('content-type'), 'application/xml; charset=utf-8', 'content-type application/xml');
  assertEquals(res.headers.get('x-content-type-options'), 'nosniff', 'nosniff header');
  assertEquals(res.headers.get('cache-control'), 'public, max-age=3600', 'cache-control kept');
});

console.log(`\n${passed} sitemap checks passed`);
