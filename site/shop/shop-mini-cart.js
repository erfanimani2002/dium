/* shop-mini-cart.js — the drawer opened after an add-to-cart. It reads the
   same localStorage cart as the full /cart page (Phase 3). */
(function (root) {
  'use strict';
  var doc = root.document;

  function keyOf(value) {
    var p = String(value || '').split('|');
    return { productId: p[0], variantId: p[1] || null };
  }
  function findLine(productId, variantId) {
    return root.ShopCart.read().filter(function (l) {
      return l.product_id === productId && (l.variant_id || null) === (variantId || null);
    })[0] || null;
  }

  function build() {
    if (doc.getElementById('shop-mini')) return;
    var wrap = doc.createElement('div');
    wrap.id = 'shop-mini';
    wrap.hidden = true;
    wrap.innerHTML =
      '<div class="shop-mini__scrim" data-mini-close></div>' +
      '<aside class="shop-mini" role="dialog" aria-modal="true" aria-label="سبد خرید">' +
        '<header class="shop-mini__head"><strong>سبد خرید</strong>' +
          '<button type="button" class="shop-icon-btn" data-mini-close aria-label="بستن">×</button></header>' +
        '<div class="shop-mini__lines" id="shop-mini-lines"></div>' +
        '<footer class="shop-mini__foot"><div class="shop-mini__sum"><span id="shop-mini-total"></span>' +
          '<small class="shop-mini__ship-hint">هزینه ارسال در مرحله بعد، بعد از انتخاب روش ارسال نمایش داده می‌شود.</small></div>' +
          '<a class="btn btn--primary" href="/cart">مشاهده سبد</a></footer>' +
      '</aside>';
    doc.body.appendChild(wrap);
    wrap.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('[data-mini-close]')) close();
    });
    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !wrap.hidden) close();
    });
  }

  function lineHtml(l) {
    var key = l.product_id + '|' + (l.variant_id || '');
    var img = l.image ? '<img src="' + root.ShopUI.esc(root.ShopDB.photoUrl(l.image)) + '" alt="" width="56" height="56">' : '';
    return '<div class="shop-mini__line">' + img +
      '<div class="shop-mini__body"><b>' + root.ShopUI.esc(l.name) + '</b>' +
        (l.variant_name ? '<span>' + root.ShopUI.esc(l.variant_name) + '</span>' : '') +
        '<span>' + root.ShopUI.esc(root.ShopUI.price(l.price)) + '</span></div>' +
      '<div class="shop-mini__qty">' +
        '<button type="button" data-mini-minus="' + root.ShopUI.esc(key) + '" aria-label="کمتر">−</button>' +
        '<span>' + root.ShopUI.fa(l.qty) + '</span>' +
        '<button type="button" data-mini-plus="' + root.ShopUI.esc(key) + '" aria-label="بیشتر">+</button>' +
      '</div>' +
      '<button type="button" class="shop-mini__remove" data-mini-remove="' + root.ShopUI.esc(key) + '" aria-label="حذف">×</button>' +
    '</div>';
  }

  function render() {
    var lines = root.ShopCart.read();
    var box = doc.getElementById('shop-mini-lines');
    if (!box) return;
    box.innerHTML = lines.length ? lines.map(lineHtml).join('') : '<p class="shop-empty">سبد خالی است.</p>';
    var total = doc.getElementById('shop-mini-total');
    if (total) total.textContent = 'جمع کالاها: ' + root.ShopUI.price(root.ShopCart.subtotal(lines));
  }

  var lastFocus = null;
  function focusables(wrap) {
    return Array.prototype.slice.call(
      wrap.querySelectorAll('a[href], button:not([disabled]), input, [tabindex]:not([tabindex="-1"])')
    ).filter(function (el) { return el.offsetParent !== null; });
  }

  function open() {
    build();
    render();
    lastFocus = doc.activeElement;
    var w = doc.getElementById('shop-mini');
    if (!w) return;
    w.hidden = false;
    var items = focusables(w);
    if (items[0]) items[0].focus();
  }
  function close() {
    var w = doc.getElementById('shop-mini');
    if (!w || w.hidden) return;
    w.hidden = true;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function wire() {
    build();
    var wrap = doc.getElementById('shop-mini');
    wrap.addEventListener('click', function (e) {
      var t = e.target;
      var minus = t.getAttribute && t.getAttribute('data-mini-minus');
      var plus = t.getAttribute && t.getAttribute('data-mini-plus');
      var rem = t.getAttribute && t.getAttribute('data-mini-remove');
      if (minus) {
        var km = keyOf(minus); var lm = findLine(km.productId, km.variantId);
        if (lm) root.ShopCart.setQty(km.productId, km.variantId, lm.qty - 1);
        render();
      } else if (plus) {
        var kp = keyOf(plus); var lp = findLine(kp.productId, kp.variantId);
        if (lp) root.ShopCart.setQty(kp.productId, kp.variantId, lp.qty + 1);
        render();
      } else if (rem) {
        var kr = keyOf(rem);
        root.ShopCart.remove(kr.productId, kr.variantId);
        render();
      }
    });
    root.addEventListener('dium:cart-added', open);
    doc.addEventListener('keydown', function (e) {
      var w = doc.getElementById('shop-mini');
      if (!w || w.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab') return;
      var items = focusables(w);
      if (!items.length) return;
      var first = items[0], last = items[items.length - 1];
      if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
    });
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', wire);
  else wire();
})(window);