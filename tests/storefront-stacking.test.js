// Static guard for the storefront stacking contract that fixes the iPhone
// "button slides under the footer" bug on /checkout.
//
// Root cause: .shop-main and .shop-footer both sat at --z-content. Because the
// footer comes later in the DOM it painted over the whole .shop-main subtree —
// including .shop-main's position:fixed UI (the checkout «مرحله بعد» bar, the
// PDP buy bar, the cart summary). The footer now stacks below .shop-main.
//
// Also pins the iOS fix: the .shop-main entry animation must not use transform,
// otherwise it becomes a containing block for position:fixed descendants and
// Safari scrolls the bar with the page instead of pinning it to the viewport.
//
// Run with: node tests/storefront-stacking.test.js

var assert = require('assert');
var fs = require('fs');
var path = require('path');

var root = path.resolve(__dirname, '..');
var read = function (f) { return fs.readFileSync(path.join(root, 'site', f), 'utf8'); };
var style = read('style.css');
var shop = read('shop/shop.css');

var fails = [];
function check(ok, msg) { if (!ok) fails.push(msg); }

function ruleBody(src, selector) {
  var i = src.indexOf(selector + ' {');
  assert.ok(i !== -1, 'missing rule `' + selector + '`');
  var start = src.indexOf('{', i) + 1;
  var end = src.indexOf('}', start);
  return src.slice(start, end);
}
function token(name) {
  var m = new RegExp('--' + name + ':\\s*([^;]+);').exec(style);
  assert.ok(m, 'missing token --' + name);
  return m[1].trim();
}
function zIndex(body) {
  var m = /z-index:\s*([^;]+);/.exec(body);
  assert.ok(m, 'rule has no z-index');
  var v = m[1].trim();
  var t = /var\(--([a-z-]+)\)/.exec(v);
  return Number(t ? token(t[1]) : v);
}

// 1. fixed/sticky UI inside .shop-main must stack above the footer
var mainZ = zIndex(ruleBody(shop, '.shop-main'));
var footerZ = zIndex(ruleBody(shop, '.shop-footer'));
check(mainZ > footerZ,
  '.shop-footer (z=' + footerZ + ') must stack below .shop-main (z=' + mainZ + '); ' +
  'otherwise the checkout bar / PDP buy bar are painted under the footer');

// 2. the main fade must not create a containing block for fixed children
var kf = shop.slice(shop.indexOf('@keyframes shop-fade'));
kf = kf.slice(0, kf.indexOf('}') + 1);
check(kf.indexOf('transform') === -1,
  '@keyframes shop-fade must not use transform (it would trap position:fixed bars on iOS)');

// 3. the checkout action bar is a fixed, safe-area-aware bar on phones
check(/body\[data-shop-page="checkout"\]\s*\.shop-form__actions\s*\{[^}]*position:\s*fixed/.test(shop),
  'the checkout .shop-form__actions is no longer a fixed action bar');
check(/body\[data-shop-page="checkout"\]\s*\.shop-form__actions\s*\{[^}]*env\(safe-area-inset-bottom\)/.test(shop),
  'the checkout action bar must respect env(safe-area-inset-bottom) (home indicator)');
check(/body\[data-shop-page="checkout"\]\s*\.shop-form\s*\{[^}]*env\(safe-area-inset-bottom\)/.test(shop),
  'the checkout form bottom clearance must include env(safe-area-inset-bottom)');

// 4. no second bottom bar collides with the checkout actions
check(/body\[data-shop-page="checkout"\]\s*\.shop-tabbar[^{]*\{[^}]*display:\s*none/.test(shop),
  'the storefront tab bar must stay hidden on /checkout');

if (fails.length) {
  fails.forEach(function (msg) { console.error('FAIL: ' + msg); });
  process.exit(1);
}
console.log('PASS: storefront footer stacks below content; fixed bottom bars stay above it');