// tests/storefront-brand-cards.test.js — #5: brand cards/chips share the
// product-card language (edge-to-edge media stage, logo contain + 12% pad,
// photo cover variant, initial-letter fallback filling the media area).
// Run with: node tests/storefront-brand-cards.test.js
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

var shopCss = read('site/shop/shop.css');
var cssFlat = shopCss.replace(/\r?\n/g, ' ');
var uiJs = read('site/shop/shop-ui.js');
var brandJs = read('site/shop/shop-brand.js');

// Evaluate brandChip + logoIsPhoto from shop-ui.js in a bare sandbox.
var chipSrc = uiJs.slice(uiJs.indexOf('function logoIsPhoto'), uiJs.indexOf('function gallery'));
var escSrc = uiJs.slice(uiJs.indexOf('function esc'), uiJs.indexOf('function price'));
var sandbox = {};
(new Function('root', 'doc', 'var window=root; var ShopI18n=null; var media=function(p){return p;};' +
  escSrc + '\n' + chipSrc +
  '; root.__brandChip = brandChip; root.__logoIsPhoto = logoIsPhoto;'
))(sandbox, {});
var brandChip = sandbox.__brandChip;
var logoIsPhoto = sandbox.__logoIsPhoto;

ok('ui: logoIsPhoto only classifies raster photo suffixes as cover',
  logoIsPhoto('a/b/logo.JPG') === true &&
  logoIsPhoto('a/b/photo.jpeg') === true &&
  logoIsPhoto('a/b/logo.png') === false &&
  logoIsPhoto('a/b/logo.svg') === false &&
  logoIsPhoto('') === false);

var chipLogo = brandChip({ name: 'دیوم', slug: 'dium', logo: 'brands/dium.png' });
var chipPhoto = brandChip({ name: 'گلو', slug: 'gelo', logo: 'brands/gelo.jpg' });
var chipMark = brandChip({ name: 'آرتا', slug: 'arta', logo: '' });

ok('ui: brandChip renders media stage + body + name, no "مشاهده" row',
  /<a class="shop-brand-chip" href="\/brand\/dium">/.test(chipLogo) &&
  /<span class="shop-brand-chip__media"><img class="shop-brand-chip__logo" src="brands\/dium\.png"/.test(chipLogo) &&
  /<span class="shop-brand-chip__body"><span class="shop-brand-chip__name">دیوم<\/span><\/span>/.test(chipLogo) &&
  chipLogo.indexOf('shop-brand-chip__more') < 0);
ok('ui: transparent logos use contain, photo logos get the --cover modifier',
  /shop-brand-chip__logo"/.test(chipLogo) &&
  /class="shop-brand-chip__logo shop-brand-chip__logo--cover"/.test(chipPhoto) &&
  chipPhoto.indexOf('shop-brand-chip__logo--cover') > 0);
ok('ui: missing logo renders an initial-letter mark filling the media area',
  /<span class="shop-brand-chip__mark" aria-hidden="true">آ<\/span>/.test(chipMark) &&
  chipMark.indexOf('<img') < 0);

ok('brands page: cards use media/body/name/desc structure (no loose 88px img)',
  /<span class="shop-brand-card__media">/.test(brandJs) &&
  /<span class="shop-brand-card__body">/.test(brandJs) &&
  /<b class="shop-brand-card__name">/.test(brandJs) &&
  /<span class="shop-brand-card__desc">/.test(brandJs) &&
  /class="shop-brand-card__logo/.test(brandJs) &&
  /shop-brand-card__logo--cover/.test(brandJs) &&
  /logoIsPhoto\(b\.logo\)/.test(brandJs) &&
  /class="shop-brand-card__mark"/.test(brandJs) &&
  !/width="88" height="88"/.test(brandJs));

ok('css: brand media is an edge-to-edge square with the soft stage gradient',
  /\.shop-brand-chip__media,\s*\.shop-brand-card__media\s*\{[^}]*display:\s*grid;[^}]*inline-size:\s*100%;[^}]*aspect-ratio:\s*1 \/ 1;[^}]*linear-gradient\(155deg,\s*var\(--shop-surface-inset\),\s*var\(--surface\)\)/.test(cssFlat));
ok('css: logos are contain with 12% padding; cover modifier drops padding',
  /\.shop-brand-chip__logo,\s*\.shop-brand-card__logo\s*\{[^}]*inline-size:\s*100%;[^}]*block-size:\s*100%;[^}]*padding:\s*12%;[^}]*object-fit:\s*contain/.test(cssFlat) &&
  /\.shop-brand-chip__logo--cover,\s*\.shop-brand-card__logo--cover\s*\{[^}]*padding:\s*0;[^}]*object-fit:\s*cover/.test(cssFlat));
ok('css: initial-letter mark fills the media area (100% x 100%, not a 64px circle)',
  /\.shop-brand-chip__mark,\s*\.shop-brand-card__mark\s*\{[^}]*inline-size:\s*100%;[^}]*block-size:\s*100%;[^}]*font-weight:\s*800;[^}]*font-size:\s*40px/.test(cssFlat) &&
  !/shop-brand-(?:chip|card)__mark\s*\{[^}]*border-radius:\s*50%/.test(cssFlat));
ok('css: brand card is a borderless-padding flex card (no outer padding), index uses a wrapping grid',
  /\.shop-brand-grid\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(150px,\s*1fr\)\);/.test(cssFlat) &&
  /\.shop-brand-card\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*min-inline-size:\s*0;/.test(cssFlat) &&
  !/\.shop-brand-card\s*\{[^}]*padding:\s*var\(--s-5\)/.test(cssFlat) &&
  /\.shop-brand-card\s*\{[^}]*overflow:\s*hidden;/.test(cssFlat));
ok('css: shared body/name rules give cards consistent heights and 2-line clamp',
  /\.shop-cat__body,\s*\.shop-brand-chip__body,\s*\.shop-brand-card__body\s*\{[^}]*flex:\s*1 1 auto;/.test(cssFlat) &&
  /\.shop-brand-chip__name,\s*\.shop-brand-card__name\s*\{[^}]*line-height:\s*1\.55;[^}]*display:\s*-webkit-box;[^}]*min-block-size:\s*3\.1em;/.test(cssFlat) &&
  /\.shop-brand-card__desc\s*\{[^}]*color:\s*var\(--text-muted\);[^}]*min-block-size:\s*3\.2em;/.test(cssFlat));
ok('css: hover/focus/reduced-motion keep the shared transition contract',
  /\.shop-brand-card:hover,\s*\.shop-brand-card:focus-visible\s*\{\s*border-color:\s*var\(--accent\)/.test(cssFlat) &&
  /\.shop-brand-chip:hover \.shop-brand-chip__logo,\s*\.shop-brand-card:hover \.shop-brand-card__logo\s*\{\s*transform:\s*scale\(1\.04\)/.test(cssFlat) &&
  /prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\.shop-brand-card:hover \.shop-brand-card__logo\s*\{\s*transform:\s*none;\s*\}/.test(cssFlat));

console.log('\n' + passed + ' checks passed');
