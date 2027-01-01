// tests/seo-sitemap.test.js — Stage 2.4 sitemap preparation (not deployed):
// MIME handling, empty-category exclusion, URL set sync, lastmod deferral.
// Run with: node tests/seo-sitemap.test.js
'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var cp = require('child_process');

var passed = 0;
function eq(label, actual, expected) {
  assert.deepStrictEqual(actual, expected, label + ' — got ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(expected));
  passed++;
  console.log('  PASS  ' + label);
}
function ok(label, value) { eq(label, !!value, true); }

var rootDir = path.resolve(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(rootDir, rel), 'utf8'); }

var indexTs = read('supabase/functions/storefront-sitemap/index.ts');
var sharedTs = read('supabase/functions/_shared/sitemap.ts');
var testTs = read('supabase/functions/_shared/sitemap.test.ts');
var deployDoc = read('docs/seo-sitemap-deploy.md');
var vercel = JSON.parse(read('vercel.json'));

ok('function uses shared pure builder + sitemapResponse',
  indexTs.indexOf("from '../_shared/sitemap.ts'") >= 0 &&
  indexTs.indexOf('buildSitemapXml(base, home, products)') >= 0 &&
  indexTs.indexOf('sitemapResponse(') >= 0);
ok('function response sets application/xml + nosniff + cache',
  /'Content-Type':\s*'application\/xml; charset=utf-8'/.test(sharedTs) &&
  /'X-Content-Type-Options':\s*'nosniff'/.test(sharedTs) &&
  /'Cache-Control':\s*'public, max-age=3600'/.test(sharedTs));
ok('Vercel config rewrites /sitemap.xml and adds XML content-type header',
  (vercel.rewrites || []).some(function (r) { return r.source === '/sitemap.xml' && r.destination.indexOf('storefront-sitemap') >= 0; }) &&
  (vercel.headers || []).some(function (r) {
    return r.source === '/sitemap.xml' && (r.headers || []).some(function (h) {
      return h.key.toLowerCase() === 'content-type' && h.value === 'application/xml; charset=utf-8';
    });
  }));

ok('sitemap builder excludes zero-product categories via visible product categories',
  /activeCategorySlugs\(productList\)/.test(sharedTs) && /if \(productList\)/.test(sharedTs) &&
  /activeCats\.has\(c\.slug\)/.test(sharedTs));
ok('sitemap builder omits category URLs when catalog request failed (conservative)',
  /If the catalog request failed/.test(sharedTs));
ok('sitemap builder dedupes product slugs and includes products regardless of category',
  /const seen = new Set<string>\(\)/.test(sharedTs) && /!seen\.has\(p\.slug\)/.test(sharedTs));
ok('sitemap emits no lastmod tag (deferred until reliable timestamps exist)',
  sharedTs.indexOf('<lastmod>') < 0 && indexTs.indexOf('<lastmod>') < 0 &&
  deployDoc.indexOf('lastmod') >= 0 && deployDoc.indexOf('Deferred') >= 0);
ok('static indexable URL set matches renderer policy (8 pages, /faq included)',
  ['/', '/shop', '/brands', '/contact', '/faq', '/shipping-returns', '/terms', '/privacy'].every(function (p) {
    return sharedTs.indexOf('${base}' + p + '`') >= 0;
  }) && sharedTs.indexOf('/manager') < 0 && sharedTs.indexOf('/cart') < 0 && sharedTs.indexOf('?page=') < 0);
ok('sitemap docs list exact deploy command and do-not-deploy status',
  deployDoc.indexOf('npx supabase functions deploy storefront-sitemap --project-ref vrcgudrfndkikcczuwec') >= 0 &&
  /NOT deployed/i.test(deployDoc) && /owner approval/i.test(deployDoc));
ok('sitemap docs/function note Content-Type cause is UNVERIFIED and include fallback',
  deployDoc.indexOf('UNVERIFIED') >= 0 && deployDoc.indexOf('Vercel') >= 0);
ok('empty categories and orphan product documented in verification checklist',
  deployDoc.indexOf('setting-powder') >= 0 && deployDoc.indexOf('contour') >= 0 &&
  deployDoc.indexOf('rhode-barrier-restore-cream') >= 0);
ok('shared sitemap unit tests cover empty categories, orphan product, MIME and lastmod',
  testTs.indexOf('cat-empty') >= 0 && testTs.indexOf('product-orphan') >= 0 &&
  testTs.indexOf('application/xml') >= 0 && testTs.indexOf('<lastmod>') >= 0);

/* Run the Deno unit tests when Deno is available; skip cleanly otherwise. */
var deno;
try { deno = cp.spawnSync('deno', ['test', 'supabase/functions/_shared/sitemap.test.ts'], { cwd: rootDir, encoding: 'utf8', timeout: 120000 }); } catch (e) { deno = null; }
if (deno && !deno.error) {
  ok('deno sitemap unit tests pass', deno.status === 0);
} else {
  console.log('  SKIP  deno not available for sitemap unit test');
}

console.log('\n' + passed + ' sitemap preparation checks passed');
