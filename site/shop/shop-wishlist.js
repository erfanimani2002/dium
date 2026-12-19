/* shop-wishlist.js — guest wishlist in localStorage + card/PDP buttons. */
(function (root, doc) {
  'use strict';
  var KEY = 'dium-shop-wishlist';

  function read() {
    try {
      var raw = root.localStorage.getItem(KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }
  function write(list) {
    try { root.localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* ignore */ }
  }
  function has(productId) {
    return read().some(function (x) { return x.product_id === productId; });
  }
  function toggle(item) {
    var list = read();
    var idx = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i].product_id === item.product_id) { idx = i; break; }
    }
    if (idx >= 0) list.splice(idx, 1);
    else list.push({
      product_id: item.product_id,
      slug: item.slug || '',
      name: item.name || '',
      price: Number(item.price) || 0,
      image: item.image || ''
    });
    write(list);
    paint();
    if (doc) doc.dispatchEvent(new root.CustomEvent('dium:wishlist-changed', { detail: { product_id: item.product_id } }));
    return idx < 0;
  }
  function remove(productId) {
    write(read().filter(function (x) { return x.product_id !== productId; }));
    paint();
    if (doc) doc.dispatchEvent(new root.CustomEvent('dium:wishlist-changed', { detail: { product_id: productId } }));
  }
  function paint() {
    if (!doc) return;
    Array.prototype.forEach.call(doc.querySelectorAll('[data-wish]'), function (btn) {
      var active = has(btn.getAttribute('data-wish'));
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.setAttribute('aria-label', active ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها');
    });
  }
  function wire() {
    if (!doc) return;
    doc.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-wish]') : null;
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      var id = btn.getAttribute('data-wish');
      var added = toggle({
        product_id: id,
        slug: btn.getAttribute('data-wish-slug') || '',
        name: btn.getAttribute('data-wish-name') || '',
        price: Number(btn.getAttribute('data-wish-price')) || 0,
        image: btn.getAttribute('data-wish-image') || ''
      });
      if (root.ShopUI) root.ShopUI.toast(added ? 'به علاقه‌مندی‌ها اضافه شد' : 'از علاقه‌مندی‌ها حذف شد');
    });
    doc.addEventListener('dium:wishlist-changed', paint);
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', paint);
    else paint();
  }

  root.ShopWishlist = {
    read: read, has: has, toggle: toggle, remove: remove, paint: paint, wire: wire
  };
  wire();
})(window, typeof document !== 'undefined' ? document : null);