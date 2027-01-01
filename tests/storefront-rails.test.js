// tests/storefront-rails.test.js — #4: categories/brands stay reachable on
// desktop (wrapping grids) and mobile rails get overflow-only RTL arrows,
// wheel + drag scrolling and focus reveal.
// Run with: node tests/storefront-rails.test.js
'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');

var passed = 0;
function eq(label, actual, expected) {
  assert.deepStrictEqual(actual, expected, label + ' — got ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(expected));
  passed++;
  console.log('  PASS  ' + label);
}
function ok(label, value) { eq(label, !!value, true); }

var root = path.resolve(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(root, rel), 'utf8'); }

var shopHtml = read('site/_shells/shop.html');
var shopCss = read('site/shop/shop.css');
var cssFlat = shopCss.replace(/\r?\n/g, ' ');
var shopJs = read('site/shop/shop.js');

ok('shop.html: categories rail is wrapped and has prev/next arrows',
  /class="shop-rail" data-shop-rail="shop-categories"/.test(shopHtml) &&
  /data-rail-nav="shop-categories"/.test(shopHtml) &&
  /data-rail-scroll="prev" data-rail-target="shop-categories"/.test(shopHtml) &&
  /data-rail-scroll="next" data-rail-target="shop-categories"/.test(shopHtml) &&
  /id="shop-categories"/.test(shopHtml) &&
  /aria-controls="shop-categories"/.test(shopHtml));
ok('shop.html: brands rail is wrapped and has prev/next arrows',
  /class="shop-rail" data-shop-rail="shop-brands"/.test(shopHtml) &&
  /data-rail-nav="shop-brands"/.test(shopHtml) &&
  /data-rail-scroll="prev" data-rail-target="shop-brands"/.test(shopHtml) &&
  /data-rail-scroll="next" data-rail-target="shop-brands"/.test(shopHtml) &&
  /id="shop-brands"/.test(shopHtml) &&
  /aria-controls="shop-brands"/.test(shopHtml));
ok('shop.html: rail navs start hidden and keep the /brands view-all link',
  (shopHtml.match(/class="shop-rail__nav"[^>]*hidden/g) || []).length === 2 &&
  /class="shop-section__link" href="\/brands"/.test(shopHtml));

ok('css: compact rails are horizontal snap rails with hidden scrollbar',
  /\.shop-cats,\s*\.shop-brands\s*\{[\s\S]*?display:\s*flex;[\s\S]*?overflow-x:\s*auto;[\s\S]*?scroll-snap-type:\s*inline proximity;/.test(cssFlat) &&
  /\.shop-cats::-webkit-scrollbar,\s*\.shop-brands::-webkit-scrollbar\s*\{\s*display:\s*none;\s*\}/.test(cssFlat));
ok('css: rail arrows are 44px targets, disabled dimmed, nav hidden when no overflow',
  /\.shop-rail__btn\s*\{[\s\S]*?inline-size:\s*44px;[\s\S]*?block-size:\s*44px;/.test(cssFlat) &&
  /\.shop-rail__btn:disabled\s*\{[^}]*opacity:/.test(cssFlat) &&
  /\.shop-rail__nav\[hidden\]\s*\{\s*display:\s*none;\s*\}/.test(cssFlat) &&
  /\.shop-rail__btn:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\)/.test(cssFlat));
ok('css: edge fade shows only on the scrollable side in RTL',
  /\.shop-rail::before\s*\{[^}]*inset-inline-start:\s*0;[^}]*linear-gradient\(to left,\s*var\(--bg\),\s*transparent\)/.test(cssFlat) &&
  /\.shop-rail::after\s*\{[^}]*inset-inline-end:\s*0;[^}]*linear-gradient\(to right,\s*var\(--bg\),\s*transparent\)/.test(cssFlat) &&
  /\.shop-rail\.is-overflowing:not\(\.at-start\)::before\s*\{\s*opacity:\s*1;\s*\}/.test(cssFlat) &&
  /\.shop-rail\.is-overflowing:not\(\.at-end\)::after\s*\{\s*opacity:\s*1;\s*\}/.test(cssFlat));
ok('css: desktop ≥1024px turns both rails into wrapping grids and hides arrows/fades',
  /@media \(min-width: 1024px\)\s*\{\s*\.shop-rail__nav\s*\{\s*display:\s*none;\s*\}\s*\.shop-rail::before,\s*\.shop-rail::after\s*\{\s*display:\s*none;\s*\}\s*\.shop-cats,\s*\.shop-brands\s*\{[\s\S]*?display:\s*grid;[\s\S]*?grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(150px,\s*1fr\)\);[\s\S]*?overflow:\s*visible;/.test(cssFlat) &&
  /\.shop-cats \.shop-cat,\s*\.shop-brands \.shop-brand-chip\s*\{\s*inline-size:\s*auto;\s*min-inline-size:\s*0;\s*\}/.test(cssFlat));
ok('css: home brands/categories use the wrapping desktop grid (max 2 rows for 8/6 items)',
  /\.shop-home-brands\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(150px,\s*1fr\)\)/.test(cssFlat) &&
  /\.shop-home-cats\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(150px,\s*1fr\)\)/.test(cssFlat));

ok('shop.js: wireRails is wired on boot and reads the rail hooks',
  /wireRails\(\)/.test(shopJs) &&
  /querySelectorAll\('\[data-shop-rail\]'\)/.test(shopJs) &&
  /\[data-rail-scroll\]\[data-rail-target=/.test(shopJs) &&
  /\[data-rail-nav=/.test(shopJs));
ok('shop.js: rails support RTL-aware smooth stepping, disabled ends and overflow toggle',
  /function wireRails\(\)/.test(shopJs) &&
  /classList\.toggle\('is-overflowing', overflow\)/.test(shopJs) &&
  /nav\.hidden = !overflow/.test(shopJs) &&
  /prev\.disabled = atStart/.test(shopJs) &&
  /next\.disabled = atEnd/.test(shopJs) &&
  /el\.scrollTo\(\{ left: left, behavior: smooth \? 'smooth' : 'auto' \}\)/.test(shopJs));
ok('shop.js: rails handle wheel, pointer drag, click suppression and focus reveal',
  /addEventListener\('wheel',[\s\S]*?\{\s*passive:\s*false\s*\}/.test(shopJs) &&
  /e\.pointerType === 'touch'/.test(shopJs) &&
  /setPointerCapture/.test(shopJs) &&
  /classList\.add\('is-dragging'\)/.test(shopJs) &&
  /addEventListener\('dragstart'/.test(shopJs) &&
  /addEventListener\('focusin',[\s\S]*?scrollIntoView\(\{ block: 'nearest', inline: 'nearest'/.test(shopJs));
ok('shop.js: rails stay in sync after async facet renders',
  /MutationObserver\(update\)\.observe\(el, \{ childList: true, subtree: true \}\)/.test(shopJs) &&
  /ResizeObserver\(update\)\.observe\(el\)/.test(shopJs));

console.log('\n' + passed + ' checks passed');
