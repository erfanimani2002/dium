// tests/seo-final.test.js — Stage 2.10 housekeeping + final report contracts.
// Run with: node tests/seo-final.test.js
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
function walk(dir, out) {
  out = out || [];
  fs.readdirSync(dir).forEach(function (name) {
    var p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  });
  return out;
}

/* ---------------------------------------------------- meta keywords cleanup */
var htmlFiles = walk(path.join(rootDir, 'site')).filter(function (p) { return p.endsWith('.html'); });
var withKeywords = htmlFiles.filter(function (p) { return /<meta\s+name="keywords"/i.test(read(path.relative(rootDir, p).replace(/\\/g, '/'))); });
eq('meta keywords removed from all static HTML shells', withKeywords.length, 0);
var injectSrc = read('api/_lib/html.js');
ok('injectHead still strips meta keywords from rendered head', /name=\["'\]\(\?:description\|keywords\|robots/.test(injectSrc));

/* ---------------------------------------------------- SEO test + doc files */
var requiredTests = [
  'tests/seo-rendering.test.js', 'tests/seo-indexing.test.js', 'tests/seo-structured-data.test.js',
  'tests/seo-images-performance.test.js', 'tests/seo-linking.test.js', 'tests/seo-metadata.test.js',
  'tests/seo-sitemap.test.js', 'tests/seo-final.test.js'
];
ok('all SEO test suites present', requiredTests.every(function (f) { return fs.existsSync(path.join(rootDir, f)); }));
var requiredDocs = [
  'docs/seo-audit.md', 'docs/seo-copy-proposals.md', 'docs/seo-copy-proposals.json', 'docs/seo-copy-proposals.sql',
  'docs/seo-keyword-plan.md', 'docs/seo-monitoring.md', 'docs/seo-sitemap-deploy.md'
];
ok('all SEO deliverable docs present', requiredDocs.every(function (f) { return fs.existsSync(path.join(rootDir, f)); }));

/* ---------------------------------------------------- no trackers / external libs */
var siteFiles = walk(path.join(rootDir, 'site')).filter(function (p) { return /\.(html|js|css)$/.test(p); });
var trackerRe = /google-analytics|googletagmanager|gtag\(|GTM-[A-Z0-9]{4,}|UA-\d{4,}|AW-\d{4,}|plausible\.io|umami\.is|matomo|piwik|clarity\.ms|hotjar|fbevents|facebook\.net\/.*pixel|connect\.facebook|tiktok\.com\/.*pixel|yandex\.metrika|mixpanel|segment\.io|posthog/i;
var trackerHits = siteFiles.filter(function (p) { return trackerRe.test(fs.readFileSync(p, 'utf8')); });
eq('no analytics/tracker/pixel code in site files', trackerHits.length, 0);
var externals = [];
htmlFiles.forEach(function (file) {
  var rel = path.relative(rootDir, file).replace(/\\/g, '/');
  var t = read(rel);
  if (!/class="[^"]*shop-body/.test(t)) return; // admin app (manager.html) keeps its existing admin dependency
  var re = /<(?:script|link)\b[^>]*>/gi;
  var tag;
  while ((tag = re.exec(t))) {
    var s = tag[0];
    var src = (s.match(/\bsrc="(https?:\/\/[^"]+)"/i) || [])[1];
    if (src) externals.push(rel + ' script: ' + src);
    var href = (s.match(/\bhref="(https?:\/\/[^"]+)"/i) || [])[1];
    if (href && !/rel="(?:canonical|preload|alternate)"/i.test(s) && s.indexOf('<link') === 0) {
      externals.push(rel + ' link: ' + href);
    }
  }
});
eq('no external script/stylesheet dependencies in storefront HTML shells', externals, []);
var fontCss = read('site/style.css') + read('site/shop/shop.css');
ok('no external font/CDN URLs in CSS', !/https?:\/\/(?:fonts\.|cdn\.|unpkg|cdnjs|jsdelivr)/i.test(fontCss));
ok('privacy page content unchanged since Stage 1 audit (only approved head og:image/keywords cleanup)', (function () {
  var r = cp.spawnSync('git', ['diff', '--unified=0', '1dfdcd4', '--', 'site/privacy.html'], { cwd: rootDir, encoding: 'utf8' });
  if (r.status !== 0) return false;
  var changed = (r.stdout || '').split(/\r?\n/).filter(function (l) {
    return /^[+-]/.test(l) && !/^\+\+\+|^---/.test(l);
  });
  return changed.length <= 2 && changed.every(function (l) {
    return /og:image|meta name="keywords"/.test(l);
  });
})());
ok('no DB migrations changed since Stage 1 audit commit', (function () {
  var r = cp.spawnSync('git', ['diff', '--name-only', '1dfdcd4', '--', 'migrations'], { cwd: rootDir, encoding: 'utf8' });
  return r.status === 0 && !(r.stdout || '').trim();
})());

/* ---------------------------------------------------- docs contracts */
var plan = read('docs/seo-keyword-plan.md');
ok('keyword plan is Persian-first, grounded in real names, marks volume data UNVERIFIED',
  plan.indexOf('UNVERIFIED') >= 0 && plan.indexOf('پنکک Kiko') >= 0 && plan.indexOf('Charlotte Tilbury') >= 0 &&
  plan.indexOf('no invented') >= 0 || plan.toLowerCase().indexOf('no invented') >= 0);
ok('keyword plan covers page→intent mapping + owner copy brief + guardrails',
  plan.indexOf('Page → intent map') >= 0 && plan.indexOf('Owner copy brief') >= 0 &&
  plan.toLowerCase().indexOf('no stock numbers') >= 0 && plan.indexOf('No analytics/tracker') >= 0);
var monitor = read('docs/seo-monitoring.md');
ok('monitoring doc covers GSC + Bing, old-domain 301, sitemap deploy approval, rollback',
  monitor.indexOf('Google Search Console') >= 0 && monitor.indexOf('Bing Webmaster Tools') >= 0 &&
  monitor.indexOf('Old-domain 301') >= 0 && monitor.indexOf('approval-gated') >= 0 &&
  monitor.indexOf('Rollback checklist') >= 0 && monitor.indexOf('No analytics') >= 0);
var deploy = read('docs/seo-sitemap-deploy.md');
ok('sitemap deploy doc states not deployed + deploy command + verification',
  /NOT deployed/i.test(deploy) && deploy.indexOf('npx supabase functions deploy storefront-sitemap --project-ref vrcgudrfndkikcczuwec') >= 0 &&
  deploy.indexOf('lastmod') >= 0);
var audit = read('docs/seo-audit.md');
ok('seo-audit.md contains Stage 2 final report section with before/after + UNVERIFIED + owner actions',
  audit.indexOf('Stage 2 final report') >= 0 && audit.indexOf('UNVERIFIED') >= 0 &&
  audit.indexOf('Owner actions') >= 0 && audit.indexOf('Before') >= 0 && audit.indexOf('After') >= 0);

console.log('\n' + passed + ' final housekeeping checks passed');
