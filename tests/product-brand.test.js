// tests/product-brand.test.js — the product form's brand field reaches save_product
//
// Regression for the bug where "edit a product, type a brand, register it, save"
// left the product brandless: openProduct() built its payload with the RPC's
// p_brand_id / p_clear_brand names while DB.saveProduct() reads brand_id /
// clear_brand, so the keys were ignored and save_product always received
// p_brand_id = null, p_clear_brand = false.
//
// Run with: node tests/product-brand.test.js
// No dependencies, uses assert and fs built-in.

var assert = require('assert');
var fs = require('fs');
var path = require('path');

var root = path.resolve(__dirname, '..');
var Brands = require(path.join(root, 'site', 'brands.js'));

// db.js is a browser script: it ends with `})(window)`. Load it for real in
// node by providing the globals it touches, then stub App.supabase.rpc.
global.window = global;
if (!global.navigator) global.navigator = { onLine: true, userAgent: 'node-test' };
require(path.join(root, 'site', 'db.js'));
var DB = global.DB;
var App = global.App;

var NEW_BRAND_ID = '11111111-1111-4111-8111-111111111111';
var calls = [];
App.supabase = {
  rpc: function (name, params) {
    calls.push({ name: name, params: params });
    return Promise.resolve({ data: NEW_BRAND_ID, error: null });
  }
};

var passed = 0;
function eq(label, actual, expected) {
  assert.deepStrictEqual(actual, expected, label + ' — got ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(expected));
  passed++;
  console.log('  PASS  ' + label);
}
function lastRpc(name) {
  for (var i = calls.length - 1; i >= 0; i--) if (calls[i].name === name) return calls[i].params;
  return null;
}

// Mirrors the save handler in screens.js openProduct(): plan → resolve → save.
async function saveFromForm(p, typed, brands) {
  var plan = Brands.brandPlan({
    isNew: !p,
    typed: typed,
    brand_id: p ? p.brand_id : null,
    brand_name: p && p.brand ? p.brand.name : ''
  });
  var payload;
  if (plan.resolve === undefined) {
    payload = plan;
  } else {
    var key = Brands.nameKey(plan.resolve);
    var found = (brands || []).filter(function (b) { return Brands.nameKey(b.name) === key; })[0];
    payload = { brand_id: found ? found.id : await DB.saveBrand(null, plan.resolve), clear_brand: false };
  }
  await DB.saveProduct(Object.assign({
    id: p ? p.id : null, name: 'محصول تست', photo_path: '', sale_price: 1000, purchase_price: 500,
    manual_unavailable: false, archived: false, sort_order: 0, initial_stock: 0
  }, payload));
  return lastRpc('save_product');
}

(async function () {
  /* ------------------------------------------ DB.saveProduct key contract -- */
  var r = await DB.saveProduct({ name: 'محصول تست', brand_id: 'b1', clear_brand: false });
  eq('saveProduct maps brand_id to p_brand_id', lastRpc('save_product').p_brand_id, 'b1');
  eq('saveProduct maps clear_brand to p_clear_brand', lastRpc('save_product').p_clear_brand, false);

  await DB.saveProduct({ id: 'p1', name: 'محصول تست', clear_brand: true });
  eq('saveProduct sends p_clear_brand when asked to clear', lastRpc('save_product').p_clear_brand, true);
  eq('saveProduct sends a null p_brand_id when clearing', lastRpc('save_product').p_brand_id, null);

  await DB.saveProduct({ id: 'p1', name: 'محصول تست', archived: true });
  eq('partial update (no brand keys) keeps the brand (p_brand_id null)',
    lastRpc('save_product').p_brand_id, null);
  eq('partial update (no brand keys) does not clear the brand',
    lastRpc('save_product').p_clear_brand, false);

  /* ---------------------------- the reported flow: register brand → save -- */
  var brandless = { id: 'p1', brand_id: null, brand: null };
  // 1) «افزودن برند جدید» creates the brand and refreshes S.brands.
  var brandId = await DB.saveBrand(null, 'شارلوت');
  eq('register brand calls save_brand', lastRpc('save_brand'), { p_id: null, p_name: 'شارلوت' });
  eq('save_brand returns the new id', brandId, NEW_BRAND_ID);
  // 2) «ذخیره» finds the now-registered brand and saves the product with it.
  r = await saveFromForm(brandless, 'شارلوت', [{ id: brandId, name: 'شارلوت', archived: false }]);
  eq('editing a brandless product: save sends the brand id', r.p_brand_id, NEW_BRAND_ID);
  eq('editing a brandless product: save does not clear the brand', r.p_clear_brand, false);
  eq('editing a brandless product: the brand is linked', r.p_id, 'p1');

  /* ------------------------------------------- the rest of the form matrix -- */
  r = await saveFromForm(null, 'شارلوت', []);
  eq('new product with a typed brand: save sends the new brand id', r.p_brand_id, NEW_BRAND_ID);
  eq('new product with a typed brand: clear stays false', r.p_clear_brand, false);

  var branded = { id: 'p2', brand_id: 'b1', brand: { id: 'b1', name: 'شارلوت' } };
  r = await saveFromForm(branded, 'شارلوت', [{ id: 'b1', name: 'شارلوت' }]);
  eq('unchanged brand is kept by id', r.p_brand_id, 'b1');
  eq('unchanged brand is not cleared', r.p_clear_brand, false);

  r = await saveFromForm(branded, '', [{ id: 'b1', name: 'شارلوت' }]);
  eq('empty brand field clears the brand', r.p_clear_brand, true);
  eq('empty brand field sends a null brand id', r.p_brand_id, null);

  r = await saveFromForm(branded, 'دیور', [{ id: 'b1', name: 'شارلوت' }]);
  eq('a different brand name resolves a brand and sends its id', r.p_brand_id, NEW_BRAND_ID);
  eq('a different brand name does not clear the brand', r.p_clear_brand, false);

  /* ---------------------------------------------------- source-level guard -- */
  var screens = fs.readFileSync(path.join(root, 'site', 'screens.js'), 'utf8');
  assert.ok(screens.indexOf('Brands.brandPlan(') !== -1,
    'screens.js product form must build the brand payload through Brands.brandPlan');
  assert.ok(screens.indexOf('p_brand_id') === -1 && screens.indexOf('p_clear_brand') === -1,
    'screens.js must not build the payload with the RPC p_* names');
  var dbjs = fs.readFileSync(path.join(root, 'site', 'db.js'), 'utf8');
  assert.ok(/p_brand_id:\s*p\.brand_id\s*\|\|\s*null/.test(dbjs) &&
            /p_clear_brand:\s*!!p\.clear_brand/.test(dbjs),
    'DB.saveProduct must map brand_id / clear_brand to the RPC parameters');
  passed++;
  console.log('  PASS  screens.js uses Brands.brandPlan and never the RPC p_* keys');

  console.log('\n' + passed + ' product-brand checks passed');
})().catch(function (err) {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
