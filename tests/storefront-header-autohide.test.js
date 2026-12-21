// tests/storefront-header-autohide.test.js — #6: mobile scroll-driven header
// auto-hide. Pure direction/threshold helper, passive rAF scroll wiring and
// CSS transform/opacity states (desktop ≥1024px untouched).
// Run with: node tests/storefront-header-autohide.test.js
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

var shopJs = read('site/shop/shop.js');
var shopCss = read('site/shop/shop.css');
var cssFlat = shopCss.replace(/\r?\n/g, ' ');

// ---------- pure helper ----------
var start = shopJs.indexOf('function headerScrollStep');
var end = shopJs.indexOf('root.ShopHeaderScroll =', start);
ok('pure: headerScrollStep is exported on window as ShopHeaderScroll', start >= 0 && end > start);
var helperSrc = shopJs.slice(start, shopJs.indexOf(';', end) + 1);
var sandbox = { root: {} };
(new Function('root', 'isFinite', helperSrc))(sandbox.root, isFinite);
var step = sandbox.root.ShopHeaderScroll && sandbox.root.ShopHeaderScroll.step;
ok('pure: ShopHeaderScroll.step exists', typeof step === 'function');

var r;
r = step(0, 0, {});
eq('pure: top of page stays visible', r.hidden, false);
r = step(0, 5, {});
eq('pure: tiny scroll near top stays visible', r.hidden, false);
r = step(100, 111, {});
eq('pure: scrolling down past the 10px threshold hides', r.hidden, true);
eq('pure: hide advances the anchor', r.anchor, 111);
r = step(100, 106, { hidden: false });
eq('pure: scrolling down under the threshold keeps visible', r.hidden, false);
eq('pure: sub-threshold keeps the anchor (accumulates)', r.anchor, 100);
r = step(100, 200, { hidden: false, threshold: 10 });
eq('pure: large jump down hides', r.hidden, true);
r = step(300, 280, { hidden: true });
eq('pure: scrolling up past the threshold shows the header', r.hidden, false);
eq('pure: show advances the anchor', r.anchor, 280);
r = step(300, 295, { hidden: true });
eq('pure: sub-threshold upward nudge keeps it hidden', r.hidden, true);
eq('pure: upward nudge keeps the anchor', r.anchor, 300);
r = step(500, 8, { hidden: true });
eq('pure: top band (<=8) always shows even when hidden', r.hidden, false);
r = step(500, 0, { hidden: true });
eq('pure: returning to scrollY 0 resets to visible', r.hidden, false);
r = step(400, -25, { hidden: true });
eq('pure: negative scrollY is clamped and shows the header', r.hidden, false);
eq('pure: negative scrollY anchor clamps to 0', r.anchor, 0);
r = step(800, 900, { hidden: true, suppressed: true });
eq('pure: suppressed (overlay/focus) forces visible', r.hidden, false);
eq('pure: suppressed resets the anchor to current scroll', r.anchor, 900);
r = step(100, 112, { hidden: false, threshold: 20 });
eq('pure: custom threshold respected', r.hidden, false);
r = step(100, 125, { hidden: false, threshold: 20 });
eq('pure: custom threshold hides when crossed', r.hidden, true);
r = step(0, 10, { hidden: false, top: 16 });
eq('pure: custom top band respected', r.hidden, false);
r = step(100, 50, { hidden: false });
eq('pure: NaN-safe inputs default gracefully', step(undefined, undefined, {}).hidden, false);
eq('pure: string scroll positions are coerced', step('100', '150', {}).hidden, true);

// ---------- CSS ----------
ok('css: mobile (<1024px) header transitions transform/opacity with will-change',
  /@media \(max-width: 1023px\)\s*\{\s*\.shop-header\s*\{[^}]*will-change:\s*transform;[^}]*transition:\s*transform var\(--dur\) var\(--ease\), opacity var\(--dur\) var\(--ease\)/.test(cssFlat));
ok('css: hidden state translates fully up and fades out',
  /\.shop-header\.is-hidden\s*\{\s*transform:\s*translateY\(-100%\);\s*opacity:\s*0;\s*\}/.test(cssFlat));
ok('css: base header stays position:sticky at the top',
  /\.shop-header\s*\{\s*position:\s*sticky;\s*inset-block-start:\s*0;/.test(cssFlat));
ok('css: desktop is never hidden by the scroll rule (rule scoped to max-width 1023px)',
  (cssFlat.match(/\.shop-header\.is-hidden/g) || []).length === 1 &&
  cssFlat.indexOf('.shop-header.is-hidden') > cssFlat.indexOf('@media (max-width: 1023px)'));
ok('css: reduced motion disables the header transition (instant hide/show)',
  /prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\.shop-hero__dot-mark,\s*\.shop-header\s*\{\s*animation:\s*none !important;\s*transition:\s*none !important;/.test(cssFlat));
ok('css: scroll-locked overlays keep the header pinned even when sticky breaks',
  /html\.shop-drawer-open \.shop-header,\s*html\.shop-quick-open \.shop-header,\s*html\.shop-terms-open \.shop-header\s*\{\s*position:\s*fixed;\s*inset-inline:\s*0;\s*inset-block-start:\s*0;\s*\}/.test(cssFlat));
ok('css: tab bar rules are untouched by the header hide', !/shop-tabbar[^}]*is-hidden/.test(cssFlat));

// ---------- JS wiring ----------
ok('js: single passive scroll listener throttled through requestAnimationFrame',
  (shopJs.match(/addEventListener\('scroll', onScroll, \{ passive: true \}\)/g) || []).length === 1 &&
  /if \(ticking\) return;/.test(shopJs) &&
  /root\.requestAnimationFrame\(evaluate\)/.test(shopJs));
ok('js: header keeps is-scrolled and toggles is-hidden via classList',
  /header\.classList\.toggle\('is-scrolled', y > 8\)/.test(shopJs) &&
  /header\.classList\.toggle\('is-hidden', hidden\)/.test(shopJs));
ok('js: desktop >=1024 resets the header visible', /matchMedia\('\(min-width: 1024px\)'\)/.test(shopJs) && /function isDesktop\(\)/.test(shopJs));
ok('js: overlays (drawer/sheet/terms/quick/lightbox/mini-cart/suggest) suppress hiding',
  /shop-drawer-open/.test(shopJs) && /shop-terms-open/.test(shopJs) && /shop-quick-open/.test(shopJs) &&
  /shop-lightbox-open/.test(shopJs) &&
  /getElementById\('shop-mini'\)/.test(shopJs) && /getElementById\('shop-suggest'\)/.test(shopJs) &&
  /shop-lightbox-open/.test(read('site/shop/shop-ui.js')));
ok('js: header focus shows immediately and focusin is bound',
  /header\.contains\(a\)/.test(shopJs) &&
  /addEventListener\('focusin', function \(e\) \{[\s\S]*?show\(true\)/.test(shopJs));
ok('js: route loads, bfcache, anchors and resize force the header visible',
  /addEventListener\('load', forceShow\)/.test(shopJs) &&
  /addEventListener\('pageshow', forceShow\)/.test(shopJs) &&
  /addEventListener\('hashchange', forceShow\)/.test(shopJs) &&
  /addEventListener\('popstate', forceShow\)/.test(shopJs) &&
  /addEventListener\('resize', forceShow\)/.test(shopJs) &&
  /closest\('a\[href\^="#"\]'\)/.test(shopJs));
ok('js: overlay class / open events also reveal the header',
  /new root\.MutationObserver\(function \(\) \{[\s\S]*?overlayOpen\(\) \|\| focusInHeader\(\)/.test(shopJs) &&
  /addEventListener\('dium:cart-added', forceShow\)/.test(shopJs) &&
  /requestAnimationFrame\(function \(\) \{ if \(overlayOpen\(\)\) show\(true\); \}\)/.test(shopJs));
ok('js: boot still wires header before rails/drawer', /wireHeaderShrink\(\);\s*wireRails\(\);/.test(shopJs));

console.log('\n' + passed + ' checks passed');
