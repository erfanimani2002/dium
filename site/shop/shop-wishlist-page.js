/* shop-wishlist-page.js — /wishlist: stored items, remove, move to cart. */
(function (root, doc) {
  'use strict';
  var host;
  function $(s, c) { return (c || doc).querySelector(s); }
  function esc(s) { return root.ShopUI.esc(s); }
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
      return '<div class="shop-card">' +
        '<a class="shop-card__link" href="/product/' + encodeURIComponent(it.slug) + '">' +
          '<span class="shop-card__media">' +
            (it.image ? '<img src="' + esc(root.ShopDB.photoUrl(it.image)) + '" alt="" loading="lazy" width="400" height="400">' : '') +
          '</span>' +
          '<span class="shop-card__body">' +
            '<span class="shop-card__name">' + esc(it.name) + '</span>' +
            '<span class="shop-card__price"><b>' + esc(root.ShopUI.price(it.price)) + '</b></span>' +
          '</span>' +
        '</a>' +
        '<div class="shop-card__foot">' +
          '<button type="button" class="btn btn--secondary btn--sm" data-wish-add="' + esc(it.product_id) + '">افزودن به سبد</button>' +
          '<button type="button" class="btn btn--quiet btn--sm" data-wish-remove="' + esc(it.product_id) + '">حذف</button>' +
        '</div>' +
      '</div>';
    }).join('') + '</div>';

    Array.prototype.forEach.call(host.querySelectorAll('[data-wish-remove]'), function (b) {
      b.addEventListener('click', function () {
        root.ShopWishlist.remove(b.getAttribute('data-wish-remove'));
        render();
      });
    });
    Array.prototype.forEach.call(host.querySelectorAll('[data-wish-add]'), function (b) {
      b.addEventListener('click', function () { addToCart(b.getAttribute('data-wish-add')); });
    });
  }

  function addToCart(id) {
    var item = root.ShopWishlist.read().filter(function (x) { return x.product_id === id; })[0];
    if (!item || !item.slug) { root.ShopUI.toast('محصول پیدا نشد'); return; }
    root.ShopDB.product(item.slug).then(function (p) {
      if (!p) { root.ShopUI.toast('محصول دیگر در فروشگاه نیست'); return; }
      if ((p.variants || []).length) {
        root.location.href = '/product/' + encodeURIComponent(p.slug);
        return;
      }
      if (!p.available) { root.ShopUI.toast('این محصول موجود نیست'); return; }
      root.ShopCart.add({
        product_id: p.id, variant_id: null, slug: p.slug, name: p.name,
        variant_name: '', price: p.price, image: p.image, qty: 1, max: p.stock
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