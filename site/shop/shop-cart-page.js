/* shop-cart-page.js — /cart: revalidate against the server, edit quantities,
   remove lines, show the subtotal + post estimate. Checkout is Phase 4. */
(function (root, doc) {
  'use strict';
  var host;
  var current = [];
  function $(s, c) { return (c || doc).querySelector(s); }
  function esc(s) { return root.ShopUI.esc(s); }
  function pageHead() {
    return '<header class="shop-page-head shop-page-head--catalog"><div><h1>سبد خرید</h1></div></header>';
  }

  function stockLimit(l) {
    var s = l && l._stock;
    if (s === null || s === undefined || s === '') return null;
    var n = Number(s);
    return isFinite(n) ? Math.max(0, Math.floor(n)) : null;
  }

  function lineHtml(l, i) {
    var bad = !!l._invalid || l._available === false;
    var max = stockLimit(l);
    var atMax = max !== null && max > 0 && (Number(l.qty) || 0) >= max;
    var img = l.image ? '<img src="' + esc(root.ShopDB.photoUrl(l.image)) + '" alt="" width="88" height="88">' : '';
    var notes = '';
    if (l._invalid) notes += '<span class="shop-cart__note shop-cart__note--bad">' + esc(l._invalid) + '</span>';
    else if (l._available === false) notes += '<span class="shop-cart__note shop-cart__note--bad">این محصول موجود نیست</span>';
    if (l._clamped) notes += '<span class="shop-cart__note">تعداد به موجودی محدود شد.</span>';
    if (atMax) notes += '<span class="shop-cart__note">حداکثر موجودی: ' + esc(root.ShopUI.fa(max)) + ' عدد</span>';
    if (l._changed) notes += '<span class="shop-cart__note">قیمت به‌روزرسانی شد.</span>';
    return '<div class="shop-cart__line' + (bad ? ' is-bad' : '') + '" data-line="' + i + '">' + img +
      '<div class="shop-cart__body">' +
        '<a href="/product/' + encodeURIComponent(l.slug || '') + '"><b>' + esc(l.name) + '</b></a>' +
        (l.variant_name ? '<span>' + esc(l.variant_name) + '</span>' : '') +
        '<span class="shop-cart__unit">' + esc(root.ShopUI.price(l.price)) + '</span>' + notes +
      '</div>' +
      '<div class="shop-cart__foot">' +
        '<div class="shop-cart__qty">' +
          '<button type="button" data-cart-minus="' + i + '" aria-label="کمتر">−</button>' +
          '<span>' + root.ShopUI.fa(l.qty) + '</span>' +
          '<button type="button" data-cart-plus="' + i + '" aria-label="بیشتر"' + (atMax ? ' disabled' : '') + '>+</button>' +
        '</div>' +
        '<div class="shop-cart__line-total">' + esc(root.ShopUI.price((Number(l.price) || 0) * (Number(l.qty) || 0))) + '</div>' +
      '</div>' +
      '<button type="button" class="shop-cart__remove" data-cart-remove="' + i + '" aria-label="حذف">×</button>' +
    '</div>';
  }

  function renderSummary(lines) {
    var valid = lines.filter(function (l) { return !l._invalid && l._available !== false; });
    var subtotal = root.ShopCart.subtotal(valid);
    var summary = $('#cart-summary');
    if (!summary) return;
    summary.innerHTML = '<h2>خلاصه سفارش</h2>' +
      '<div class="shop-cart__row"><span>جمع کالاها</span><b>' + esc(root.ShopUI.price(subtotal)) + '</b></div>' +
      '<div class="shop-cart__row"><span>هزینه ارسال (پست)</span><span id="cart-shipping">—</span></div>' +
      '<div class="shop-cart__row shop-cart__total"><span>مبلغ قابل پرداخت</span><b id="cart-total">—</b></div>' +
      '<p class="field__hint">تخفیف و روش ارسال در مرحله پرداخت اعمال می‌شود.</p>' +
      '<button type="button" class="btn btn--primary btn--lg btn--block" id="cart-checkout">ادامه به پرداخت</button>' +
      '<a class="btn btn--quiet btn--block" href="/shop">ادامه خرید</a>' +
      '<button type="button" class="btn btn--danger-quiet btn--sm" id="cart-clear">پاک کردن سبد</button>';

    var shipEl = $('#cart-shipping'), totalEl = $('#cart-total');
    root.ShopDB.settings().then(function (s) {
      var fee = Number(s && s.post_fee) || 0;
      if (shipEl) shipEl.textContent = root.ShopUI.price(fee);
      if (totalEl) totalEl.textContent = root.ShopUI.price(subtotal + fee);
    }).catch(function () {
      if (shipEl) shipEl.textContent = '—';
      if (totalEl) totalEl.textContent = root.ShopUI.price(subtotal);
    });
    var checkout = $('#cart-checkout');
    if (checkout) {
      checkout.disabled = valid.length === 0;
      checkout.addEventListener('click', function () {
        if (valid.length === 0) return;
        root.location.href = '/checkout';
      });
    }
    var clear = $('#cart-clear');
    if (clear) clear.addEventListener('click', function () { root.ShopCart.clear(); load(); });
  }

  function render(lines) {
    current = lines;
    if (!lines.length) {
      host.innerHTML = pageHead() + '<div class="shop-empty">سبد خرید خالی است.' +
        '<a class="btn btn--primary btn--sm" href="/shop">دیدن محصولات</a></div>';
      return;
    }
    host.innerHTML = pageHead() + '<div class="shop-cart"><div class="shop-cart__lines">' +
      lines.map(lineHtml).join('') + '</div><aside class="shop-cart__summary" id="cart-summary"></aside></div>';
    renderSummary(lines);
    Array.prototype.forEach.call(host.querySelectorAll('[data-cart-minus]'), function (b) {
      b.addEventListener('click', function () {
        var l = current[Number(b.getAttribute('data-cart-minus'))];
        if (l) root.ShopCart.setQty(l.product_id, l.variant_id, l.qty - 1);
        load();
      });
    });
    Array.prototype.forEach.call(host.querySelectorAll('[data-cart-plus]'), function (b) {
      b.addEventListener('click', function () {
        var l = current[Number(b.getAttribute('data-cart-plus'))];
        if (l) {
          var max = stockLimit(l);
          if (max !== null && (Number(l.qty) || 0) >= max) {
            root.ShopUI.toast('بیشتر از موجودی قابل انتخاب نیست.');
            return;
          }
          root.ShopCart.setQty(l.product_id, l.variant_id, l.qty + 1, max);
        }
        load();
      });
    });
    Array.prototype.forEach.call(host.querySelectorAll('[data-cart-remove]'), function (b) {
      b.addEventListener('click', function () {
        var l = current[Number(b.getAttribute('data-cart-remove'))];
        if (l) root.ShopCart.remove(l.product_id, l.variant_id);
        load();
      });
    });
  }

  function load() {
    var lines = root.ShopCart.read();
    if (!lines.length) { render([]); return; }
    Promise.all(lines.map(function (l) {
      if (!l.slug) return Promise.resolve({ l: l, p: null });
      return root.ShopDB.product(l.slug)
        .then(function (p) { return { l: l, p: p }; })
        .catch(function () { return { l: l, p: null }; });
    })).then(function (results) {
      var out = [], changed = false;
      results.forEach(function (r) {
        var l = r.l, p = r.p;
        l._invalid = null;
        l._changed = false;
        l._clamped = false;
        if (!p) { l._invalid = 'محصول دیگر در فروشگاه نیست'; l._stock = null; out.push(l); return; }
        var v = null;
        if (l.variant_id) {
          v = (p.variants || []).filter(function (x) { return x.id === l.variant_id; })[0];
        }
        if (l.variant_id && !v) { l._invalid = 'نوع انتخاب‌شده حذف شده است'; l._stock = null; out.push(l); return; }
        var price = v ? v.price : p.price;
        if (Number(price) !== Number(l.price)) { l.price = price; l._changed = true; changed = true; }
        l.name = p.name;
        l.image = p.image;
        l.slug = p.slug;
        l._available = v ? v.available : p.available;
        var stockRaw = v ? v.stock : p.stock;
        if (stockRaw === null || stockRaw === undefined || stockRaw === '') {
          l._stock = null;
        } else {
          var stockNum = Number(stockRaw);
          l._stock = isFinite(stockNum) ? Math.max(0, Math.floor(stockNum)) : null;
        }
        if (l._stock !== null && l._stock > 0 && (Number(l.qty) || 0) > l._stock) {
          l.qty = l._stock;
          l._clamped = true;
          changed = true;
        }
        out.push(l);
      });
      if (changed) {
        root.ShopCart.replace(out.map(function (l) {
          return {
            product_id: l.product_id, variant_id: l.variant_id, slug: l.slug,
            name: l.name, variant_name: l.variant_name, price: l.price,
            image: l.image, qty: l.qty
          };
        }));
      }
      render(out);
    });
  }

  function boot() {
    host = $('#cart-root');
    if (!host) return;
    load();
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);