// Static parity check: every brand-related function exists in BOTH
// setup.sql (fresh install) and migrations/001_brands.sql (live upgrade),
// with byte-identical bodies. Drift here means a fresh database and an
// upgraded database would behave differently.
//
// Run with: node tests/brand-sql-parity.test.js
// No dependencies, uses assert built-in.

var assert = require('assert');
var fs = require('fs');
var path = require('path');

var root = path.resolve(__dirname, '..');
var setup = fs.readFileSync(path.join(root, 'setup.sql'), 'utf8').replace(/\r\n/g, '\n');
var migration = fs.readFileSync(path.join(root, 'migrations', '001_brands.sql'), 'utf8').replace(/\r\n/g, '\n');

var names = [
  'brand_name_key',
  'strip_brand_from_name',
  'save_brand',
  'archive_brand',
  'merge_brands',
  'delete_brand',
  'set_products_brand',
  'undo_brand_batch',
  'save_product',
  'create_order',
  'admin_update_order',
  'report_brands',
  'report_products',
  'report_inventory',
  'track_orders'
];

function extract(src, name) {
  var start = src.indexOf('create or replace function public.' + name + '(');
  assert.ok(start !== -1, 'missing public.' + name + ' in ' + (src === setup ? 'setup.sql' : 'the migration'));
  var end = src.indexOf('\n$$;', start);
  assert.ok(end !== -1, 'unterminated public.' + name);
  return src.slice(start, end + 4).replace(/[ \t]+$/gm, '');
}

var failures = [];
names.forEach(function (name) {
  var a = extract(setup, name);
  var b = extract(migration, name);
  if (a !== b) failures.push(name);
});

if (failures.length) {
  failures.forEach(function (n) {
    console.error('FAIL: public.' + n + ' differs between setup.sql and migrations/001_brands.sql');
  });
  process.exit(1);
}

console.log('PASS: ' + names.length + ' brand functions are identical in setup.sql and the migration');