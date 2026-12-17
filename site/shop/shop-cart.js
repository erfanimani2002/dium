/* shop-cart.js — guest cart in localStorage. Phase 2 stores lines and keeps
   the header badge in sync; the cart page and server revalidation arrive in
   Phase 3. Every storage access is guarded. */
(function (root) {
  'use strict';
  var KEY = 'dium-shop-cart';

  function read() {
    try {
      var raw = root.localStorage.getItem(KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }

  function write(list) {
    try { root.localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* ignore */ }
    paint();
  }

  function same(line, productId, variantId) {
    return line && line.product_id === productId && (line.variant_id || null) === (variantId || null);
  }

  function count() {
    return read().reduce(function (sum, l) {
      var q = Number(l && l.qty);
      return sum + (isFinite(q) && q > 0 ? q : 0);
    }, 0);
  }

  function paint() {
    if (typeof document === 'undefined') return;
    var badge = document.getElementById('shop-cart-count');
    if (!badge) return;
    var n = count();
    badge.textContent = root.ShopI18n ? root.ShopI18n.faNum(n) : String(n);
    badge.hidden = n === 0;
  }

  root.ShopCart = {
    read: read,
    count: count,
    subtotal: function (list) {
      return (list || read()).reduce(function (sum, l) {
        return sum + (Number(l.price) || 0) * (Number(l.qty) || 0);
      }, 0);
    },
    replace: function (list) { write(list || []); },
    paint: paint,
    add: function (line) {
      var list = read();
      var existing = list.filter(function (l) { return same(l, line.product_id, line.variant_id); })[0];
      var qty = Math.max(1, Math.floor(Number(line.qty) || 1));
      var cap = 99;
      if (line.max !== undefined && line.max !== null) {
        var m = Number(line.max);
        if (isFinite(m) && m >= 0) cap = Math.max(1, Math.min(99, Math.floor(m)));
      }
      if (existing) existing.qty = Math.min(cap, (Number(existing.qty) || 0) + qty);
      else list.push({
        product_id: line.product_id,
        variant_id: line.variant_id || null,
        slug: line.slug || '',
        name: line.name || '',
        variant_name: line.variant_name || '',
        price: Number(line.price) || 0,
        image: line.image || '',
        qty: Math.min(cap, qty)
      });
      write(list);
      try {
        root.dispatchEvent(new root.CustomEvent('dium:cart-added', {
          detail: { product_id: line.product_id, variant_id: line.variant_id || null }
        }));
      } catch (e) { /* CustomEvent unavailable */ }
      return read();
    },
    setQty: function (productId, variantId, qty, max) {
      var list = read();
      var cap = 99;
      if (max !== undefined && max !== null) {
        var m = Number(max);
        if (isFinite(m) && m >= 0) cap = Math.max(1, Math.min(99, Math.floor(m)));
      }
      var n = Math.max(1, Math.min(cap, Math.floor(Number(qty) || 1)));
      list.forEach(function (l) { if (same(l, productId, variantId)) l.qty = n; });
      write(list);
    },
    remove: function (productId, variantId) {
      write(read().filter(function (l) { return !same(l, productId, variantId); }));
    },
    clear: function () { write([]); }
  };
})(window);