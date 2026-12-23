// tests/inventory-bulk.test.js — Phase 4: fast inventory screen.
// Migration 022/setup/down parity, DB fallbacks, pure Inventory helpers
// (token search, pasted columns, bulk price preview/undo, dirty model,
// receive matrix, variant lines, stocktake) and the redesigned screen's
// sticky/incremental/dirty/guard wiring. Fixture: 40 products / 300 variants.
// Run with: node tests/inventory-bulk.test.js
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
function norm(s) { return String(s).replace(/\r\n/g, '\n'); }
function fnBody(sql, name) {
  var marker = 'create or replace function public.' + name + '(';
  var at = norm(sql).lastIndexOf(marker);
  if (at < 0) return '';
  var end = norm(sql).indexOf('\n$$;', at);
  return end < 0 ? norm(sql).slice(at) : norm(sql).slice(at, end + 4);
}

var setup = norm(read('setup.sql'));
var mig = norm(read('migrations/022_inventory_bulk.sql'));
var down = norm(read('migrations/022_inventory_bulk_down.sql'));
var db = norm(read('site/db.js'));
var screens = norm(read('site/screens.js'));
var css = norm(read('site/style.css'));
var manager = norm(read('site/manager.html'));
var sw = norm(read('site/sw.js'));
var shots = norm(read('tools/ui-shots.mjs'));
var fixture = JSON.parse(read('tools/fixtures/inventory-40.json'));

/* ------------------------------------------------- SQL migration + parity */
ok('migration 022: one transaction, both functions, summary + notify',
  /^--[\s\S]*?\nbegin;/.test(mig) && /\ncommit;\s*$/.test(mig) &&
  /create or replace function public\.adjust_stock_batch\(p_items jsonb\)/.test(mig) &&
  /create or replace function public\.add_variants_batch\(p_product_id uuid, p_items jsonb\)/.test(mig) &&
  /notify pgrst, 'reload schema';/.test(mig) &&
  /select '022_inventory_bulk applied' as migration;/.test(mig));
['adjust_stock_batch', 'add_variants_batch'].forEach(function (name) {
  var m = fnBody(mig, name);
  var s = fnBody(setup, name);
  ok('migration 022: ' + name + ' mirrored byte-for-byte in setup.sql', !!m && m === s);
});
ok('migration 022: authenticated-only grants + explicit revokes',
  /revoke all on function public\.adjust_stock_batch\(jsonb\) from public, anon, authenticated, service_role;/.test(mig) &&
  /grant execute on function public\.adjust_stock_batch\(jsonb\) to authenticated;/.test(mig) &&
  /revoke all on function public\.add_variants_batch\(uuid, jsonb\) from public, anon, authenticated, service_role;/.test(mig) &&
  /grant execute on function public\.add_variants_batch\(uuid, jsonb\) to authenticated;/.test(mig));
ok('setup.sql grants both batch RPCs to authenticated only',
  /grant execute on function public\.adjust_stock_batch\(jsonb\) to authenticated/.test(setup) &&
  /grant execute on function public\.add_variants_batch\(uuid, jsonb\) to authenticated/.test(setup));
ok('privileges allowlist includes both batch RPCs',
  read('tests/privileges.sql').indexOf("'adjust_stock_batch(jsonb)'") >= 0 &&
  read('tests/privileges.sql').indexOf("'add_variants_batch(uuid,jsonb)'") >= 0);
ok('down migration 022 drops both functions in one transaction',
  /^--[\s\S]*?\nbegin;/.test(down) && /\ncommit;\s*$/.test(down) &&
  /drop function if exists public\.adjust_stock_batch\(jsonb\);/.test(down) &&
  /drop function if exists public\.add_variants_batch\(uuid, jsonb\);/.test(down));
ok('SQL test covers atomicity, movements, audit, phantom and existing-stock guard',
  read('tests/inventory_bulk.sql').indexOf('failed batch left movements/audit') >= 0 &&
  read('tests/inventory_bulk.sql').indexOf('phantom_stock') >= 0 &&
  read('tests/inventory_bulk.sql').indexOf('guarded bulk variant') >= 0);

/* ------------------------------------------------------------ DB fallbacks */
ok('db.js exposes adjustStockBatch with a pre-022 sequential fallback',
  /DB\.adjustStockBatch = function \(items\)/.test(db) &&
  /DB\.rpc\('adjust_stock_batch'/.test(db) &&
  /adjust_stock_batch\|schema cache\|does not exist/.test(db) &&
  /items\.reduce\(function \(p, it\)/.test(db));
ok('db.js exposes addVariantsBatch with a sequential saveVariant fallback',
  /DB\.addVariantsBatch = function \(productId, items\)/.test(db) &&
  /DB\.rpc\('add_variants_batch'/.test(db) &&
  /DB\.saveVariant\(\{/.test(db) &&
  /add_variants_batch\|schema cache\|does not exist/.test(db));

/* --------------------------------------------------------- pure inventory */
global.window = global;
global.Calc = require(path.join(root, 'site', 'calc.js'));
require(path.join(root, 'site', 'inventory.js'));
var I = global.Inventory;
ok('Inventory helper exported', !!I && typeof I.matches === 'function' && typeof I.priceBulkPreview === 'function');

eq('token search folds Arabic kaf/yeh + ZWNJ', I.matches('كرم‌پودر شارلوت', 'كرم شارلوت'), true);
eq('token search normalises Persian digits', I.matches('کرم ۵۰ میلی‌لیتر', '50 میلی'), true);
eq('token search token order is free', I.matches('کرم پودر سبک دیوم', 'دیوم سبک'), true);
eq('token search rejects a missing token', I.matches('کرم پودر', 'کرم رژ'), false);
eq('token search empty query matches everything', I.matches('anything', ''), true);

eq('parseColumn newlines + Persian digits + separators',
  I.parseColumn('۱٬۲۰۰\n۴۵۰,۰۰۰\n\n۹'), [1200, 450000, null, 9]);
eq('parseColumn tabs keep the first spreadsheet cell', I.parseColumn('12\tزیاد\n7\tکم'), [12, 7]);
eq('parseColumn trims trailing blank lines', I.parseColumn('1\n2\n'), [1, 2]);
eq('parseNumber rejects garbage', [I.parseNumber('abc'), I.parseNumber(''), I.parseNumber('-3.5')], [null, null, null]);

var priceRows = [
  { product_id: 'p1', variant_id: null, name: 'کرم', sale_price: 100000, purchase_price: 60000, effective_sale: 100000, effective_cost: 60000 },
  { product_id: 'p2', variant_id: 'v1', name: 'سرم', variant_name: '۳۰', sale_price: null, purchase_price: 50000, effective_sale: 200000, effective_cost: 50000 }
];
var bulk = I.priceBulkPreview(priceRows, { field: 'sale', op: 'increase_pct', value: 10 });
ok('bulk price preview computes integer increases for all rows', bulk.ok && bulk.count === 2 &&
  bulk.items[0].sale_price === 110000 && bulk.items[1].sale_price === 220000);
eq('bulk preview undo restores a variant inherited null', bulk.undoItems[1], { product_id: 'p2', variant_id: 'v1', sale_price: null });
ok('bulk preview skips unchanged rows', I.priceBulkPreview([priceRows[0]], { field: 'sale', op: 'increase_amount', value: 0 }).count === 0);
ok('bulk preview validates bad input', !I.priceBulkPreview(priceRows, { field: 'sale', op: 'set', value: 'abc' }).ok);
var both = I.priceBulkPreview([priceRows[0]], { field: 'both', op: 'decrease_amount', value: 10000 });
eq('bulk both-field preview updates sale + cost', both.items[0], { product_id: 'p1', variant_id: null, sale_price: 90000, purchase_price: 50000 });

var dirtyRows = [
  { key: 'p1::', product_id: 'p1', variant_id: null, stock: 5, sale_price: 100000, purchase_price: 60000 },
  { key: 'p2::v1', product_id: 'p2', variant_id: 'v1', stock: 2, sale_price: null, purchase_price: 50000 }
];
var dirty = {
  'p1::': { stock: '۹', sale: '۱۲۰٬۰۰۰', cost: '۶۰٬۰۰۰' },
  'p2::v1': { stock: '2', sale: '', cost: '۵۵٬۰۰۰' }
};
var built = I.buildDirty(dirtyRows, dirty);
eq('dirty model: one stock + one sale + one cost change = 3 items', built.count, 3);
eq('dirty model: stock item', built.stocks[0], { product_id: 'p1', variant_id: null, mode: 'adjust', value: 9 });
eq('dirty model: simple sale only keeps cost untouched', built.prices[0], { product_id: 'p1', variant_id: null, sale_price: 120000 });
eq('dirty model: variant cost only keeps sale inherit-null', built.prices[1], { product_id: 'p2', variant_id: 'v1', purchase_price: 55000 });
var badDirty = I.buildDirty([dirtyRows[0]], { 'p1::': { sale: '', cost: '۶۰٬۰۰۰' } });
ok('dirty model: simple blank price yields an error, no write', badDirty.prices.length === 0 && badDirty.errors.length === 1);
eq('dirty model: unchanged values produce no items', I.buildDirty(dirtyRows, { 'p1::': { stock: '۵', sale: '۱۰۰٬۰۰۰', cost: '۶۰٬۰۰۰' } }).count, 0);

eq('stocktake reuse: only changed counted rows',
  I.stocktakeItems(dirtyRows, { 'p1::': '۷', 'p2::v1': '۲' }),
  [{ product_id: 'p1', variant_id: null, counted: 7 }]);
eq('stocktake reuse: invalid/negative counts ignored',
  I.stocktakeItems(dirtyRows, { 'p1::': 'abc', 'p2::v1': '-1' }).length, 0);

var receiveProduct = { id: 'p1', variants: [{ id: 'v1', name: 'کوچک' }, { id: 'v2', name: 'بزرگ' }] };
var rec = I.receiveItems(receiveProduct, { v1: '۳', v2: '۰' });
eq('receive matrix: positive variant counts only', rec.items, [{ product_id: 'p1', variant_id: 'v1', mode: 'in', value: 3, note: 'ورود کالا' }]);
eq('receive matrix: simple product uses a null variant',
  I.receiveItems({ id: 'p2', variants: [] }, { simple: '۴' }).items,
  [{ product_id: 'p2', variant_id: null, mode: 'in', value: 4, note: 'ورود کالا' }]);

var lines = I.parseVariantLines('قرمز | ۹۵۰۰۰۰ | ۵۵۰۰۰۰ | ۲\nآبی | 900000 | 500000 | 0 | 4\n\nبدون قیمت');
eq('bulk variant parser: valid lines + defaults', lines.length, 3);
eq('bulk variant parser: first line fields', { name: lines[0].name, sale: lines[0].sale_price, cost: lines[0].purchase_price, stock: lines[0].initial_stock, error: lines[0].error },
  { name: 'قرمز', sale: 950000, cost: 550000, stock: 2, error: '' });
eq('bulk variant parser: blank price inherits', [lines[1].sale_price, lines[1].phantom_stock], [900000, 4]);
ok('bulk variant parser: missing name reports an error', !!I.parseVariantLines('| 1')[0].error);

/* --------------------------------------------------------- screen wiring */
ok('manager loads inventory.js before screens.js',
  manager.indexOf('src="inventory.js"') >= 0 && manager.indexOf('src="inventory.js"') < manager.indexOf('src="screens.js"'));
ok('service worker shell includes inventory.js', sw.indexOf("./inventory.js") >= 0 &&
  /CACHE = 'dium-v39'/.test(sw));
ok('inventoryList: sticky toolbar/header + row table + save bar',
  screens.indexOf("class: 'inv-toolbar'") >= 0 && screens.indexOf("class: 'inv-thead'") >= 0 &&
  screens.indexOf("class: 'inv-table'") >= 0 && screens.indexOf("class: 'inv-row'") >= 0 &&
  screens.indexOf("class: 'inv-savebar'") >= 0);
ok('inventoryList: token search + incremental render (40 rows/frame)',
  /Inventory\.matches\(/.test(screens) && /at \+ 40/.test(screens) &&
  /requestAnimationFrame\(addChunk\)/.test(screens));
ok('inventoryList: keyboard navigation between rows and paste-column handler',
  /focusRowInput\(state, field, 1\)/.test(screens) && /applyPaste\(ctx, state, field, text\)/.test(screens) &&
  /e\.clipboardData/.test(screens));
ok('inventoryModelRows: every row carries product_id/variant_id for dirty writes',
  /product_id: p\.id, variant_id: v\.id/.test(screens) &&
  /product_id: p\.id, variant_id: null/.test(screens));
ok('product editor: existing simple/variant stock is editable and saved via adjustStock',
  /_stock0: Number\(v\.stock\) \|\| 0/.test(screens) &&
  /DB\.adjustStock\(id, null, 'adjust', simpleStock/.test(screens) &&
  /DB\.adjustStock\(id, r\.id, 'adjust'/.test(screens) &&
  /UI\.field\('موجودی', stockI\)/.test(screens) &&
  !/isNew \? UI\.field\('موجودی', stockI\)/.test(screens));
ok('inventoryList: dirty tracking + one batch save + unsaved guard',
  /Inventory\.buildDirty\(ctx\.allRows, ctx\.dirty\)/.test(screens) &&
  /DB\.adjustStockBatch\(res\.stocks\)/.test(screens) &&
  /beforeunload/.test(screens) && /hasUnsavedInventory/.test(screens) &&
  /تغییرات ذخیره‌نشده/.test(screens));
ok('receive sheet, bulk variants and bulk price tools present',
  /function openReceiveSheet/.test(screens) && /function openBulkVariants/.test(screens) &&
  /function openBulkPrices/.test(screens) &&
  /Inventory\.receiveItems/.test(screens) && /Inventory\.parseVariantLines/.test(screens) &&
  /Inventory\.priceBulkPreview/.test(screens));
ok('bulk price undo uses DB.updatePrices with the previous values',
  /undoLabel: 'واگرد'/.test(screens) && /result\.undoItems/.test(screens));
ok('stocktake reuses the shared dirty model',
  /Inventory\.stocktakeItems\(visible, dirty\)/.test(screens));
ok('CSS: sticky toolbar/header, mobile row areas, 44px stepper, save bar',
  /\.inv-toolbar\s*\{[\s\S]*?position:\s*sticky/.test(css) &&
  /\.inv-thead\s*\{[\s\S]*?position:\s*sticky/.test(css) &&
  /grid-template-areas:\s*"item item item actions"\s*"stock cost sale actions"/.test(css) &&
  /\.inv-step\s*\{[^}]*inline-size:\s*44px;[^}]*block-size:\s*44px/.test(css) &&
  /\.inv-savebar\s*\{[\s\S]*?position:\s*fixed/.test(css));

/* ------------------------------------------------------------- fixture */
eq('fixture: exactly 40 products', fixture.counts.products, 40);
eq('fixture: exactly 300 variants', fixture.counts.variants, 300);
eq('fixture: one product with 44 variants', fixture.counts.max_variants_per_product, 44);
eq('fixture: product with 44 variants really has 44 rows',
  fixture.variants.filter(function (v) { return v.product_id === fixture.products[0].id; }).length, 44);
ok('ui-shots: inventory preset uses the 40/300 fixture at 390/1280 + dirty',
  /inventory:\s*\(function/.test(shots) && /inventory-40\.json/.test(shots) &&
  /inventory\/390-stress/.test(shots) && /inventory\/1280-stress/.test(shots) &&
  /inventory\/390-dirty/.test(shots) && /inventory\/1280-dirty/.test(shots) &&
  /stress=1/.test(shots));

console.log('\n' + passed + ' checks passed');