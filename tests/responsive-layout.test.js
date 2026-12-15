// Static check for the phone layout of the «انبار» (inventory) and
// «حسابداری» (accounting) screens.
//
// The inventory list used to be a seven-column <table class="table"> inside
// .table-wrap: 724px of table in a 328px phone viewport, so reading a row meant
// scrolling sideways. The accounting «top sellers» table had the same problem,
// and its two card columns were squeezed side by side on a phone.
//
// The fix renders cards and labelled rows instead and collapses the split grid
// below 900px. This test pins the two halves of that contract:
//   1. the markup no longer builds those tables, and
//   2. every class the new markup relies on is actually styled.
//
// No dependencies, uses assert built-in.
// Run with: node tests/responsive-layout.test.js

var assert = require('assert');
var fs = require('fs');
var path = require('path');

var root = path.resolve(__dirname, '..');
var read = function (f) { return fs.readFileSync(path.join(root, 'site', f), 'utf8'); };
var screens = read('screens.js');
var css = read('style.css');

var fails = [];
function check(ok, msg) { if (!ok) fails.push(msg); }

function between(src, start, end) {
  var a = src.indexOf(start);
  assert.ok(a !== -1, 'could not find `' + start + '`');
  var b = src.indexOf(end, a + start.length);
  assert.ok(b !== -1, 'could not find `' + end + '`');
  return src.slice(a, b);
}

// 1. the inventory list must not render a table any more
var inventory = between(screens, 'function inventoryList', 'function renderInventoryHistory');
check(inventory.indexOf('table-wrap') === -1, 'inventoryList still builds a .table-wrap table');
check(inventory.indexOf('inv-grid') !== -1, 'inventoryList no longer renders the .inv-grid card list');
check(inventory.indexOf("class: 'inv-card'") !== -1, 'inventoryList no longer renders .inv-card');
check(inventory.indexOf("class: 'inv-card__grid'") !== -1, 'inventoryList no longer renders .inv-card__grid');

// 2. dataTable (accounting top sellers + order items) must render labelled rows
var dataTable = between(screens, 'function dataTable', '\n  function ');
check(dataTable.indexOf('table-wrap') === -1, 'dataTable still builds a .table-wrap table');
check(dataTable.indexOf('data-list') !== -1, 'dataTable no longer renders .data-list');
check(dataTable.indexOf('data-item__cells') !== -1, 'dataTable no longer renders .data-item__cells');

// 3. accounting: the two card columns collapse, and the split grid is requested
check(screens.indexOf("class: 'grid grid--split'") !== -1, 'RENDER.accounting no longer uses .grid--split');
check(screens.indexOf("class: 'grid grid--2' }, left, right)") === -1, 'RENDER.accounting still squeezes left/right into .grid--2');

// 4. the accounting charts must be HTML, not a width-scaled SVG viewBox
var chartBars = between(read('ui.js'), 'function chartBars', 'function sparkline');
check(chartBars.indexOf('svgNode') === -1, 'chartBars still renders inside an SVG viewBox');
check(chartBars.indexOf('class: \'bars\'') !== -1, 'chartBars no longer renders the HTML .bars list');
check(css.indexOf('.chart-axis') !== -1, 'chartLine axis labels (.chart-axis) are not styled');

// 5. every class the new markup uses must exist in the stylesheet
var classes = [
  'inv-grid', 'inv-card', 'inv-card__head', 'inv-card__title', 'inv-card__name',
  'inv-card__grid', 'inv-card__field', 'inv-card__meta', 'inv-card__label',
  'inv-card__foot', 'inv-card__stock',
  'data-list', 'data-item', 'data-item__title', 'data-item__cells',
  'data-item__cell', 'data-item__label', 'data-item__value',
  'bars', 'bar-row', 'bar-row__head', 'bar-row__label', 'bar-row__value',
  'bar-row__track', 'bar-row__fill', 'chart-axis', 'grid--split'
];
classes.forEach(function (cls) {
  // require the exact class, so `.inv-card` is not satisfied by `.inv-card__grid`
  var selector = new RegExp('\\.' + cls.replace(/-/g, '\\-') + '(?![\\w-])');
  check(selector.test(css), 'style.css has no rule for .' + cls);
});

// 6. and the phone breakpoints must actually be there
check(
  /@media\s*\(max-width:\s*899px\)[\s\S]{0,500}?\.grid--split\s*\{[^}]*minmax\(0,\s*1fr\)/.test(css),
  'missing the single-column override for .grid--split below 900px'
);
check(
  /@media\s*\(max-width:\s*480px\)[\s\S]{0,500}?\.segmented\s*>\s*button/.test(css),
  'missing the compact .segmented rule for narrow phones'
);

if (fails.length) {
  fails.forEach(function (msg) { console.error('FAIL: ' + msg); });
  process.exit(1);
}

console.log('PASS: inventory/accounting render as phone-friendly cards and every class is styled');
