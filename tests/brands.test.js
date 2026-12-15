// tests/brands.test.js — pure brand helpers (brands.js)
//
// The name_key cases mirror public.brand_name_key: tools/run-sql-tests.mjs
// compares the two implementations on the same table, so a change here that
// SQL does not agree with fails there too.
//
// Run with: node tests/brands.test.js
// No dependencies, uses assert built-in.

var assert = require('assert');
var Brands = require('../site/brands.js');

var passed = 0;
function eq(label, actual, expected) {
  assert.deepStrictEqual(actual, expected, label + ' — got ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(expected));
  passed++;
  console.log('  PASS  ' + label);
}

/* ------------------------------------------------------------- name key --- */
eq('name_key plain', Brands.nameKey('شارلوت'), 'شارلوت');
eq('name_key trims spaces', Brands.nameKey('  شارلوت '), 'شارلوت');
eq('name_key drops ZWNJ', Brands.nameKey('شار\u200Cلوت'), Brands.nameKey('شارلوت'));
eq('name_key drops tatweel', Brands.nameKey('شـارلوت'), Brands.nameKey('شارلوت'));
eq('name_key drops harakat', Brands.nameKey('شَارلوت'), Brands.nameKey('شارلوت'));
eq('name_key folds Arabic kaf', Brands.nameKey('كرم'), Brands.nameKey('کرم'));
eq('name_key folds Arabic yeh', Brands.nameKey('علي'), Brands.nameKey('علی'));
eq('name_key folds Persian digits', Brands.nameKey('۱۲۳'), '123');
eq('name_key folds Arabic digits', Brands.nameKey('١٢٣'), '123');
eq('name_key folds Latin case', Brands.nameKey('CHARLOTTE'), 'charlotte');
eq('name_key drops every space', Brands.nameKey('لورآل پاریس'), 'لورآلپاریس');
eq('name_key blank', Brands.nameKey('   '), '');
eq('name_key null', Brands.nameKey(null), '');
eq('name_key NBSP', Brands.nameKey('a\u00A0b'), 'ab');

/* --------------------------------------------------------- display names -- */
eq('displayName name + brand', Brands.displayName('کانسیلر', 'شارلوت'), 'کانسیلر شارلوت');
eq('displayName brand last', Brands.displayName('کانسیلر', 'لورآل پاریس'), 'کانسیلر لورآل پاریس');
eq('displayName without brand', Brands.displayName('کانسیلر', ''), 'کانسیلر');
eq('displayName brand only', Brands.displayName('', 'شارلوت'), 'شارلوت');
eq('displayName null brand', Brands.displayName('کرم', null), 'کرم');

eq('itemText legacy keeps its stored name',
  Brands.itemText({ name: 'کانسیلر شارلوت', brand: 'شارلوت', legacy_name: true }), 'کانسیلر شارلوت');
eq('itemText new line joins name and brand',
  Brands.itemText({ name: 'کانسیلر', brand: 'شارلوت' }), 'کانسیلر شارلوت');
eq('itemText brandless', Brands.itemText({ name: 'کرم', brand: null }), 'کرم');
eq('itemLabel adds the variant',
  Brands.itemLabel({ name: 'سرم', brand: 'شارلوت', variant_name: '۳۰ میلی‌لیتر' }), 'سرم شارلوت / ۳۰ میلی‌لیتر');
eq('itemLabel legacy variant',
  Brands.itemLabel({ name: 'سرم شارلوت', variant_name: '۳۰', legacy_name: true }), 'سرم شارلوت / ۳۰');

/* ------------------------------------------------------------- stripping -- */
eq('strip trailing brand', Brands.stripBrand('کانسیلر شارلوت', 'شارلوت'), 'کانسیلر');
eq('strip leading brand', Brands.stripBrand('شارلوت کرم شب', 'شارلوت'), 'کرم شب');
eq('strip multi-word brand', Brands.stripBrand('سرم لورآل پاریس', 'لورآل پاریس'), 'سرم');
eq('strip never empties the name', Brands.stripBrand('شارلوت', 'شارلوت'), 'شارلوت');
eq('strip through ZWNJ', Brands.stripBrand('کانسیلر شار\u200Cلوت', 'شارلوت'), 'کانسیلر');
eq('strip leaves separators out', Brands.stripBrand('کانسیلر - شارلوت', 'شارلوت'), 'کانسیلر');
eq('strip does nothing when absent', Brands.stripBrand('کرم مرطوب', 'شارلوت'), 'کرم مرطوب');
eq('strip without a brand', Brands.stripBrand('کرم مرطوب', ''), 'کرم مرطوب');

/* ------------------------------------------------------------ suggestions -- */
var catalog = [
  { id: '1', name: 'کانسیلر شارلوت' },
  { id: '2', name: 'رژ لب شارلوت' },
  { id: '3', name: 'کرم مرطوب' },
  { id: '4', name: 'کانسیلر لورآل' },
  { id: '5', name: 'شارلوت', brand_id: 'b1' },
  { id: '6', name: 'شارلوت آرشیو', archived: true }
];
var suggestions = Brands.suggestSplit(catalog);
var charlotte = suggestions.filter(function (s) { return s.label === 'شارلوت'; })[0];
eq('suggest finds the trailing brand', !!charlotte, true);
eq('suggest position is end', charlotte.position, 'end');
eq('suggest counts the two unnamed products', charlotte.count, 2);
eq('suggest pre-selects the matching products', charlotte.productIds.slice().sort(), ['1', '2']);
eq('suggest ignores branded and archived products',
  charlotte.productIds.indexOf('5') === -1 && charlotte.productIds.indexOf('6') === -1, true);
eq('suggest drops a one-off word',
  suggestions.some(function (s) { return s.label === 'مرطوب'; }), false);
eq('suggest keeps a repeated product-type word as a start candidate',
  (suggestions.filter(function (s) { return s.label === 'کانسیلر'; })[0] || {}).position, 'start');
eq('suggest sorts the strongest first', suggestions[0].count >= suggestions[suggestions.length - 1].count, true);
eq('suggest is deterministic for an empty catalog', Brands.suggestSplit([]), []);

/* ------------------------------------------------------------ sorting ----- */
var products = [
  { name: 'ب', brand: 'ی' },
  { name: 'الف', brand: 'ی' },
  { name: 'ج', brand: '' },
  { name: 'آ', brand: 'ا' }
];
var sorted = Brands.sortByBrandThenName(products,
  function (p) { return p.brand; }, function (p) { return p.name; });
eq('sort by brand then name', sorted.map(function (p) { return p.brand + ':' + p.name; }),
  ['ا:آ', 'ی:الف', 'ی:ب', ':' + 'ج']);
eq('sort is stable for the caller (copy)', products.map(function (p) { return p.name; }).join(','), 'ب,الف,ج,آ');

/* ------------------------------------------------- product form plan ------ */
// The product form's brand field must hand DB.saveProduct() the payload keys
// brand_id / clear_brand (not the RPC's p_* names — that mismatch left
// "register a brand then save" products brandless).
eq('plan new product without a brand', Brands.brandPlan({ isNew: true, typed: '' }),
  { brand_id: null, clear_brand: true });
eq('plan new product with a brand resolves it', Brands.brandPlan({ isNew: true, typed: ' شارلوت ' }),
  { resolve: 'شارلوت' });
eq('plan brandless product, empty field stays brandless',
  Brands.brandPlan({ isNew: false, typed: '', brand_id: null, brand_name: '' }),
  { brand_id: null, clear_brand: false });
eq('plan branded product, empty field clears the brand',
  Brands.brandPlan({ isNew: false, typed: '', brand_id: 'b1', brand_name: 'شارلوت' }),
  { brand_id: null, clear_brand: true });
eq('plan untouched existing brand is kept',
  Brands.brandPlan({ isNew: false, typed: 'شارلوت', brand_id: 'b1', brand_name: 'شارلوت' }),
  { brand_id: 'b1', clear_brand: false });
eq('plan unchanged brand through ZWNJ is kept',
  Brands.brandPlan({ isNew: false, typed: 'شار\u200Cلوت', brand_id: 'b1', brand_name: 'شارلوت' }),
  { brand_id: 'b1', clear_brand: false });
eq('plan brandless product with a new brand resolves it',
  Brands.brandPlan({ isNew: false, typed: 'دیور', brand_id: null, brand_name: '' }),
  { resolve: 'دیور' });
eq('plan changing the brand resolves the new name',
  Brands.brandPlan({ isNew: false, typed: 'دیور', brand_id: 'b1', brand_name: 'شارلوت' }),
  { resolve: 'دیور' });

console.log('\n' + passed + ' brand helper checks passed');