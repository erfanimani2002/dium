// tests/shop-cart.test.js — the storefront's guest cart + wishlist storage.
// No dependencies; a tiny localStorage/document stub lets the browser modules
// run in Node. Run with: node tests/shop-cart.test.js
var assert = require('assert');
var passed = 0;
function eq(label, actual, expected) {
  assert.deepStrictEqual(actual, expected, label + ' — got ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(expected));
  passed++;
  console.log('  PASS  ' + label);
}

var store = {};
global.window = global;
global.localStorage = {
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
  setItem: function (k, v) { store[k] = String(v); },
  removeItem: function (k) { delete store[k]; }
};
global.document = {
  getElementById: function () { return null; },
  querySelectorAll: function () { return []; },
  addEventListener: function () {},
  dispatchEvent: function () {},
  readyState: 'complete'
};
if (typeof global.CustomEvent === 'undefined') {
  global.CustomEvent = function (type, opts) { this.type = type; this.detail = opts && opts.detail; };
}

require('../site/shop/shop-cart.js');
require('../site/shop/shop-wishlist.js');
var ShopCart = global.ShopCart;
var ShopWishlist = global.ShopWishlist;

/* ------------------------------------------------------------------- cart */
eq('empty cart count', ShopCart.count(), 0);
ShopCart.add({ product_id: 'p1', variant_id: null, slug: 'a', name: 'A', price: 1000, qty: 2 });
eq('add line -> count', ShopCart.count(), 2);
eq('subtotal', ShopCart.subtotal(), 2000);
ShopCart.add({ product_id: 'p1', variant_id: null, slug: 'a', name: 'A', price: 1000, qty: 1 });
eq('same product merges', ShopCart.read().length, 1);
eq('merged count', ShopCart.count(), 3);
ShopCart.add({ product_id: 'p1', variant_id: 'v1', slug: 'a', name: 'A', price: 1200, qty: 1 });
eq('variant is a separate line', ShopCart.read().length, 2);
eq('two-line subtotal', ShopCart.subtotal(), 4200);
ShopCart.setQty('p1', null, 1);
eq('setQty', ShopCart.read().filter(function (l) { return l.variant_id === null; })[0].qty, 1);
ShopCart.remove('p1', 'v1');
eq('remove variant line', ShopCart.read().length, 1);
ShopCart.replace([{ product_id: 'p2', variant_id: null, name: 'B', price: 500, qty: 4 }]);
eq('replace -> subtotal', ShopCart.subtotal(), 2000);
ShopCart.clear();
eq('clear', ShopCart.count(), 0);

/* --------------------------------------------------------------- wishlist */
eq('empty wishlist', ShopWishlist.read().length, 0);
eq('toggle on', ShopWishlist.toggle({ product_id: 'p1', slug: 'a', name: 'A', price: 1000 }), true);
eq('wishlist has', ShopWishlist.has('p1'), true);
eq('wishlist count', ShopWishlist.read().length, 1);
eq('toggle off', ShopWishlist.toggle({ product_id: 'p1', slug: 'a', name: 'A', price: 1000 }), false);
eq('wishlist empty again', ShopWishlist.has('p1'), false);
ShopWishlist.toggle({ product_id: 'p2', slug: 'b', name: 'B', price: 2000 });
ShopWishlist.remove('p2');
eq('wishlist remove', ShopWishlist.read().length, 0);

console.log('\n' + passed + ' shop-cart/wishlist checks passed');