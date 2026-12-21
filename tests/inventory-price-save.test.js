// tests/inventory-price-save.test.js — regression suite for inventory price edits:
// partial-field update_prices (setup/migration parity), Calc.pricePatch, the
// in-place inventory save handler (no full repaint), realtime focus guard.
// Run with: node tests/inventory-price-save.test.js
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

var rootDir = path.resolve(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(rootDir, rel), 'utf8'); }
function norm(s) { return String(s).replace(/\r\n/g, '\n'); }
function fnBody(sql, name) {
  var re = new RegExp('create or replace function public\\.' + name + '\\([\\s\\S]*?\\n\\$\\$;');
  var m = norm(sql).match(re);
  return m ? m[0] : '';
}

var setup = norm(read('setup.sql'));
var migration = norm(read('migrations/020_inventory_price_save.sql'));
var down = norm(read('migrations/020_inventory_price_save_down.sql'));
var screens = norm(read('site/screens.js'));
var app = norm(read('site/app.js'));
var Calc = require(path.join(rootDir, 'site', 'calc.js'));

/* ------------------------------------------------------------ SQL parity */
var setupFn = fnBody(setup, 'update_prices');
var migFn = fnBody(migration, 'update_prices');
var downFn = fnBody(down, 'update_prices');
ok('setup.sql has update_prices', setupFn.length > 100);
ok('migration 020 has update_prices', migFn.length > 100);
eq('migration 020 update_prices is byte-identical to setup.sql', migFn, setupFn);
ok('migration is one transaction and idempotent', /^begin;/m.test(migration) && /^commit;/m.test(migration) &&
  /create or replace function public\.update_prices/.test(migration));
ok('migration keeps authenticated-only grant', /revoke all on function public\.update_prices\(jsonb\)/.test(migration) &&
  /grant execute on function public\.update_prices\(jsonb\) to authenticated;/.test(migration) &&
  !/grant execute on function public\.update_prices\(jsonb\) to (anon|authenticated, anon)/.test(migration));
ok('migration ends with summary select', /select '020_inventory_price_save applied' as migration;/.test(migration));
ok('down migration restores pre-020 both-field variant update', downFn.length > 100 &&
  /set sale_price = \(e\.v->>'sale_price'\)::bigint/.test(downFn));
ok('update_prices only writes present keys (case when e.v ? sale_price)',
  /\/\*[\s\S]*?\*\//.test(setupFn) &&
  /case when \(e\.v \? 'sale_price'\) then v_sale else pv\.sale_price end/.test(setupFn) &&
  /case when \(e\.v \? 'purchase_price'\) then v_cost else pv\.purchase_price end/.test(setupFn));
ok('update_prices validates non-negative integers and rejects empty items',
  /v_sale < 0/.test(setupFn) && /v_cost < 0/.test(setupFn) &&
  /not \(e\.v \? 'sale_price'\) and not \(e\.v \? 'purchase_price'\)/.test(setupFn));

/* ------------------------------------------------------------ pricePatch */
var prod = { sale_price: 600000, purchase_price: 400000 };
var variant = { sale_price: 800000, purchase_price: null };
eq('pricePatch sale-only (Persian digits)', Calc.pricePatch(prod, { sale: '۷۱۰٬۰۰۰', cost: '۴۰۰٬۰۰۰' }, { variant: false }), { sale_price: 710000 });
eq('pricePatch cost-only', Calc.pricePatch(prod, { sale: '۶۰۰٬۰۰۰', cost: '450,000' }, { variant: false }), { purchase_price: 450000 });
eq('pricePatch unchanged -> empty object', Calc.pricePatch(prod, { sale: '۶۰۰٬۰۰۰', cost: '۴۰۰٬۰۰۰' }, { variant: false }), {});
eq('pricePatch variant clear sale -> explicit null', Calc.pricePatch(variant, { sale: '', cost: '' }, { variant: true }), { sale_price: null });
eq('pricePatch variant add cost override', Calc.pricePatch(variant, { sale: '۸۰۰٬۰۰۰', cost: '۵۲۰٬۰۰۰' }, { variant: true }), { purchase_price: 520000 });
ok('pricePatch simple blank throws', (function () {
  try { Calc.pricePatch(prod, { sale: '', cost: '۴۰۰٬۰۰۰' }, { variant: false }); return false; } catch (e) { return true; }
})());

/* ------------------------------------------------------- save handler */
var invStart = screens.indexOf('function inventoryList');
var invEnd = screens.indexOf('function inventoryForm', invStart);
var inv = invStart >= 0 ? screens.slice(invStart, invEnd > invStart ? invEnd : invStart + 20000) : '';
ok('inventory list exists', inv.length > 1000);
ok('savePrices computes a per-field patch with Calc.pricePatch',
  /function savePrices\(\)[\s\S]*?Calc\.pricePatch\(currentPrices\(\), \{ sale: saleI\.value, cost: costI\.value \}, \{ variant: !!r\.v \}\)/.test(inv));
ok('savePrices sends only keys present on the patch',
  /Object\.keys\(patch\)\.forEach\(function \(k\) \{ item\[k\] = patch\[k\]; \}\);/.test(inv));
ok('savePrices serializes overlapping saves instead of racing',
  /if \(saving\) \{ pendingSave = true; return; \}/.test(inv) &&
  /if \(pendingSave\) \{ pendingSave = false; savePrices\(\); \}/.test(inv));
ok('savePrices no longer repaints the whole list after saving',
  !/DB\.updatePrices\(\[[^\]]*\]\)[\s\S]{0,400}?reloadCatalog\(\)\.then\(paint\)/.test(inv));
ok('savePrices patches the cached row and derived labels in place',
  /function applyPricePatch\(patch\)[\s\S]*?target\.sale_price = patch\.sale_price;[\s\S]*?target\.purchase_price = patch\.purchase_price;/.test(inv) &&
  /function refreshDerived\(\)[\s\S]*?marginEl\.textContent = pct\(unit\.margin\);[\s\S]*?valueEl\.textContent = money\(stockOf\(r\.p, r\.v\) \* \(Number\(res\.cost\) \|\| 0\)\);/.test(inv) &&
  /cardRefreshers\.push\(\{ p: r\.p, run: refreshDerived \}\);/.test(inv));
ok('variant override clears update the inherited placeholder',
  /saleI\.placeholder = plain\(res\.sale\);/.test(inv) && /costI\.placeholder = plain\(res\.cost\);/.test(inv));
ok('inventory exposes isEditingPrice for the realtime guard',
  /function isEditingPrice\(\)[\s\S]*?S\.view !== 'inventory'[\s\S]*?closest\('\.inv-card'\)/.test(screens) &&
  /isEditingPrice: isEditingPrice/.test(screens));
ok('realtime refresh is deferred while a price input is focused',
  /function runRealtime\(table\)[\s\S]*?Screens\.isEditingPrice && Screens\.isEditingPrice\(\)[\s\S]*?setTimeout\(function \(\) \{ runRealtime\(table\); \}, 900\);/.test(app));
ok('migration down mentions rollback', /020_inventory_price_save rolled back/.test(down));

console.log('\n' + passed + ' checks passed');
