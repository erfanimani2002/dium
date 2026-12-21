/* shop-wishlist-page.js — /wishlist: stored items, remove, move to cart. */
(function (root, doc) {
  'use strict';
  var host;
  function $(s, c) { return (c || doc).querySelector(s); }
  function pageHead() {
    return '<header class="shop-page-head shop-page-head--catalog"><div><h1>علاقه‌مندی‌ها</h1></div></header>';
  }

  function render() {
    var list = root.ShopWishlist.read();
    if (!list.length) {
      host.innerHTML = pageHead() + '<div class="shop-empty">لیست علاقه‌مندی‌ها خالی است.' +
        '<a class="btn btn--primary btn--sm" href="/shop">دیدن محصولات</a></div>';
      return;
    }
    host.innerHTML = pageHead() + '<div class="shop-grid">' + list.map(function (it) {
      return root.ShopUI.card(it, { wishlist: true });
    }).join('') + '</div>';

    Array.prototype.forEach.call(host.querySelectorAll('[data-wish-remove]'), function (b) {
      b.addEventListener('click', function () {
        root.ShopWishlist.remove(b.getAttribute('data-wish-remove'));
        render();
      });
    });
    Array.prototype.forEach.call(host.querySelectorAll('[data-wish-add]'), function (b) {
      b.addEventListener('click', function () { addToCart(b.getAttribute('data-wish-add'), b); });
    });
  }

  function addToCart(id, trigger) {
    var item = root.ShopWishlist.read().filter(function (x) { return x.product_id === id; })[0];
    if (!item || !item.slug) { root.ShopUI.toast('محصول پیدا نشد'); return; }
    root.ShopDB.product(item.slug).then(function (p) {
      if (!p) { root.ShopUI.toast('محصول دیگر در فروشگاه نیست'); return; }
      if ((p.variants || []).length) {
        if (root.ShopUI && typeof root.ShopUI.openVariantPicker === 'function') {
          root.ShopUI.openVariantPicker(p, {
            trigger: trigger,
            onAdd: function (v) {
              root.ShopCart.add({
                product_id: p.id, variant_id: v.id, slug: p.slug, name: p.name,
                variant_name: v.name || '', price: Number(v.price) || 0, image: p.image, qty: 1
              });
              root.ShopWishlist.remove(id);
              root.ShopUI.toast('به سبد خرید اضافه شد');
              render();
            }
          });
          return;
        }
        root.location.href = '/product/' + encodeURIComponent(p.slug);
        return;
      }
      if (!p.available) { root.ShopUI.toast('این محصول موجود نیست'); return; }
      root.ShopCart.add({
        product_id: p.id, variant_id: null, slug: p.slug, name: p.name,
        variant_name: '', price: p.price, image: p.image, qty: 1
      });
      root.ShopWishlist.remove(id);
      render();
    }).catch(function () { root.ShopUI.toast('خطا در دریافت محصول'); });
  }

  function boot() {
    host = $('#wishlist-root');
    if (!host) return;
    render();
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);