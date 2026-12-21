/* shop-checkout.js — 3-step guest checkout -> storefront_place_order (anon).
   The server is authoritative; this page only collects inputs and shows errors. */
(function (root, doc) {
  'use strict';
  var host;
  var state = { step: 1, data: {}, lines: [], settings: {}, error: '',
    shipping: 'post',
    discount: { input: '', code: '', amount: 0 }, discountMsg: '',
    backorder: null, backorderKey: null, backorderPending: false };
  function $(s, c) { return (c || doc).querySelector(s); }
  function esc(s) { return root.ShopUI.esc(s); }
  function pageHead() {
    return '<header class="shop-page-head shop-page-head--catalog"><div><h1>پرداخت</h1></div></header>';
  }
  function readData() { try { return JSON.parse(root.sessionStorage.getItem('dium-checkout') || '{}'); } catch (e) { return {}; } }
  function saveData() { try { root.sessionStorage.setItem('dium-checkout', JSON.stringify(state.data)); } catch (e) {} }
  function idem() {
    var k = null;
    try { k = root.sessionStorage.getItem('dium-checkout-idem'); } catch (e) {}
    if (!k) {
      k = (root.crypto && root.crypto.randomUUID) ? root.crypto.randomUUID()
        : 'idem-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      try { root.sessionStorage.setItem('dium-checkout-idem', k); } catch (e) {}
    }
    return k;
  }
  function val(id) { var el = document.getElementById(id); return el ? el.value.trim() : ''; }
  function maxQtyFrom(settings) {
    if (root.ShopDB && typeof root.ShopDB.maxQtyPerLine === 'function') return root.ShopDB.maxQtyPerLine(settings);
    var n = Number(settings && settings.max_qty_per_line);
    if (!isFinite(n) || n < 1) n = 10;
    return Math.max(1, Math.min(999, Math.floor(n)));
  }
  function isAvailable(item) {
    return !!item && item.available !== false && item.in_stock !== false;
  }

  function revalidate() {
    var lines = root.ShopCart.read();
    if (!lines.length) { state.lines = []; return Promise.resolve([]); }
    var maxPerLine = maxQtyFrom(state.settings || {});
    return Promise.all(lines.map(function (l) {
      if (!l.slug) return Promise.resolve({ l: l, p: null });
      return root.ShopDB.product(l.slug).then(function (p) { return { l: l, p: p }; }).catch(function () { return { l: l, p: null }; });
    })).then(function (results) {
      state.lines = results.map(function (r) {
        var l = r.l, p = r.p, v = null;
        var item = {
          product_id: l.product_id, variant_id: l.variant_id, slug: l.slug,
          name: l.name, brand: l.brand || '', variant_name: l.variant_name, qty: l.qty, price: l.price, image: l.image
        };
        if (!p) { item._invalid = 'محصول دیگر در فروشگاه نیست'; return item; }
        var variants = p.variants || [];
        if (l.variant_id) v = variants.filter(function (x) { return x.id === l.variant_id; })[0];
        if (l.variant_id && !v) { item._invalid = 'نوع انتخاب‌شده حذف شده است'; return item; }
        if (!l.variant_id && variants.length) {
          item.name = p.name; item.brand = p.brand || ''; item.image = p.image; item.price = p.price;
          item._invalid = 'نوع محصول را انتخاب کنید';
          return item;
        }
        item.name = p.name; item.brand = p.brand || ''; item.image = p.image; item.price = v ? v.price : p.price;
        item._available = isAvailable(v || p);
        if (!item._available) item._invalid = 'موجود نیست';
        else if ((Number(item.qty) || 0) > maxPerLine) {
          item._invalid = 'این تعداد از «' + item.name + '» در حال حاضر قابل سفارش نیست.';
        }
        return item;
      });
      return state.lines;
    });
  }
  function valid() { return state.lines.filter(function (l) { return !l._invalid; }); }
  function subtotal() { return root.ShopCart.subtotal(valid()); }
  function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function shippingReady() { return !!(state.settings && hasOwn(state.settings, 'alopeyk_cities')); }
  function alopeykAllowed() {
    var loc = root.ShopLocations;
    if (!shippingReady() || !loc || typeof loc.alopeykAvailable !== 'function') return false;
    return !!loc.alopeykAvailable(state.data.province, state.data.city, state.settings);
  }
  function syncShipping() {
    if (state.shipping !== 'alopeyk' || !alopeykAllowed()) state.shipping = 'post';
  }
  function postFee() { return Number(state.settings.post_fee) || 0; }
  function shippingFee() { return state.shipping === 'alopeyk' ? 0 : postFee(); }
  function shippingLabel() {
    return state.shipping === 'alopeyk' ? 'هزینه ارسال (الوپیک، پرداخت در محل)' : 'هزینه ارسال (پست)';
  }
  function hasBackorder() { return !!(state.backorder && state.backorder.count > 0); }
  function alopeykSelected() { return state.shipping === 'alopeyk' && alopeykAllowed(); }
  function backorderItemsPayload() {
    return valid().map(function (l) {
      return { product_id: l.product_id, variant_id: l.variant_id || null, qty: l.qty };
    });
  }
  function backorderHtml() {
    if (!root.ShopBackorder) return '';
    return root.ShopBackorder.html(state.backorder, {
      alopeykNote: hasBackorder() && alopeykSelected()
    });
  }
  function loadBackorder() {
    if (!root.ShopDB || typeof root.ShopDB.checkBackorder !== 'function') {
      state.backorder = null;
      state.backorderKey = null;
      return Promise.resolve(null);
    }
    var items = backorderItemsPayload();
    var key = JSON.stringify(items);
    if (state.backorderKey === key) {
      return state._backorderPromise || Promise.resolve(state.backorder);
    }
    state.backorderKey = key;
    state.backorderPending = true;
    var p = root.ShopDB.checkBackorder(items).then(function (res) {
      if (state.backorderKey === key) {
        state.backorder = root.ShopBackorder ? root.ShopBackorder.forCheck(state.lines, res) : null;
      }
      state.backorderPending = false;
      return state.backorder;
    }).catch(function () {
      if (state.backorderKey === key) state.backorder = null;
      state.backorderPending = false;
      return null;
    });
    state._backorderPromise = p;
    return p;
  }
  function paintBackorder() {
    var box = $('#co-backorder');
    if (box) box.innerHTML = backorderHtml();
    var promise = $('#co-ship-alo-promise');
    if (promise) {
      promise.textContent = hasBackorder()
        ? 'ارسال امروز ممکن است با تأخیر انجام شود.'
        : 'ارسال امروز · قبل از ارسال با شما تماس می‌گیریم.';
    }
    refreshSummaries();
  }
  function shipHtml() {
    var post = '<label class="shop-ship__option">' +
      '<input class="shop-ship__radio" type="radio" name="co-shipping" id="co-ship-post" value="post"' +
        (state.shipping === 'post' ? ' checked' : '') + '>' +
      '<span class="shop-ship__body"><span class="shop-ship__title">پست</span>' +
        '<span class="shop-ship__hint">هزینه ارسال: ' + esc(root.ShopUI.price(postFee())) + '</span>' +
      '</span></label>';
    if (!shippingReady()) {
      return '<fieldset class="shop-ship"><legend class="shop-ship__legend">روش ارسال</legend>' +
        '<div class="shop-ship__options">' + post + '</div></fieldset>';
    }
    var ok = alopeykAllowed();
    var alo = '<label class="shop-ship__option' + (ok ? '' : ' is-disabled') + '">' +
      '<input class="shop-ship__radio" type="radio" name="co-shipping" id="co-ship-alopeyk" value="alopeyk"' +
        (state.shipping === 'alopeyk' && ok ? ' checked' : '') +
        (ok ? '' : ' disabled aria-disabled="true"') + '>' +
      '<span class="shop-ship__body"><span class="shop-ship__title">الوپیک ' +
        '<span class="shop-ship__tag">' + (ok ? 'پرداخت در محل' : 'فقط برای تهران') + '</span></span>' +
        '<span class="shop-ship__hint">' +
          (ok ? 'هزینه ارسال هنگام تحویل به پیک پرداخت می‌شود.' : 'ارسال با الوپیک برای این استان و شهر فعال نیست.') +
        '</span>' +
        (ok ? '<span class="shop-ship__hint shop-ship__promise" id="co-ship-alo-promise">' +
          (hasBackorder() ? 'ارسال امروز ممکن است با تأخیر انجام شود.' : 'ارسال امروز · قبل از ارسال با شما تماس می‌گیریم.') +
        '</span>' : '') +
        '</span></label>';
    return '<fieldset class="shop-ship"><legend class="shop-ship__legend">روش ارسال</legend>' +
      '<div class="shop-ship__options">' + post + alo + '</div></fieldset>';
  }

  function stepsHtml() {
    return '<ol class="shop-steps">' + ['اطلاعات', 'بررسی و تأیید'].map(function (s, i) {
      var n = i + 1;
      return '<li class="shop-step' + (state.step === n ? ' is-active' : '') + (state.step > n ? ' is-done' : '') + '">' + esc(s) + '</li>';
    }).join('') + '</ol>';
  }
  function itemsHtml() {
    return '<div class="shop-checkout-lines">' + state.lines.map(function (l) {
      return '<div class="shop-checkout-line' + (l._invalid ? ' is-bad' : '') + '">' +
        '<div class="shop-checkout-line__thumb">' +
          (l.image ? '<img src="' + esc(root.ShopDB.photoUrl(l.image)) + '" alt="" width="72" height="72">' : '') +
        '</div>' +
        '<div class="shop-checkout-line__body">' +
          (l.brand ? '<span class="shop-checkout-line__brand">' + esc(l.brand) + '</span>' : '') +
          '<b>' + esc(l.name) + '</b>' +
          (l.variant_name ? '<span class="shop-checkout-line__variant">' + esc(l.variant_name) + '</span>' : '') +
          (l._invalid ? '<span class="shop-checkout-line__note shop-checkout-line__note--bad">' + esc(l._invalid) + '</span>' : '') +
        '</div>' +
        '<span class="shop-checkout-line__unit">' + esc(root.ShopUI.price(l.price)) + ' × ' + root.ShopUI.fa(l.qty) + '</span>' +
        '<div class="shop-checkout-line__total">' + esc(root.ShopUI.price((Number(l.price) || 0) * (Number(l.qty) || 0))) + '</div>' +
      '</div>';
    }).join('') + '</div>';
  }
  function discountAmount() { return Number(state.discount.amount) || 0; }
  function grandTotal() { return subtotal() + shippingFee() - discountAmount(); }

  function summaryHtml() {
    var disc = discountAmount();
    return '<div class="shop-cart__summary"><h2>خلاصه سفارش</h2>' +
      '<div class="shop-cart__row"><span>جمع کالاها</span><b>' + esc(root.ShopUI.price(subtotal())) + '</b></div>' +
      (disc > 0 ? '<div class="shop-cart__row shop-cart__row--discount"><span>تخفیف' +
        (state.discount.code ? ' (' + esc(state.discount.code) + ')' : '') + '</span><b>−' +
        esc(root.ShopUI.price(disc)) + '</b></div>' : '') +
      '<div class="shop-cart__row"><span>' + shippingLabel() + '</span><b>' + esc(root.ShopUI.price(shippingFee())) + '</b></div>' +
      backorderHtml() +
      '<div class="shop-cart__row shop-cart__total"><span>مبلغ قابل پرداخت</span><b>' + esc(root.ShopUI.price(grandTotal())) + '</b></div></div>';
  }
  function refreshSummaries() {
    var html = summaryHtml();
    Array.prototype.forEach.call(host.querySelectorAll('.shop-checkout__summary, .shop-checkout-aside'), function (el) {
      el.innerHTML = html;
    });
  }

  function discountHtml() {
    return '<div class="shop-discount">' +
      '<label class="field__label" for="co-discount">کد تخفیف (اختیاری)</label>' +
      '<div class="shop-discount__row">' +
        '<input class="field__input ltr" id="co-discount" dir="ltr" autocapitalize="characters" ' +
          'value="' + esc(state.discount.input || '') + '" placeholder="مثلاً OFF10">' +
        '<button type="button" class="btn btn--secondary" id="co-discount-apply">اعمال</button>' +
      '</div>' +
      (state.discountMsg ? '<p class="field__hint">' + esc(state.discountMsg) + '</p>' : '') +
    '</div>';
  }

  /* Ask the server whether the code applies to this cart and phone. */
  function applyDiscount(input) {
    var code = String(input || '').trim();
    state.discountMsg = '';
    if (!code) { state.discount = { input: '', code: '', amount: 0 }; return Promise.resolve(true); }
    return root.ShopDB.checkDiscount(code, state.data.phone || '', subtotal()).then(function (res) {
      if (res && res.ok) {
        state.discount = { input: code, code: res.code, amount: Number(res.amount) || 0 };
        state.discountMsg = 'کد تخفیف اعمال شد.';
        return true;
      }
      state.discount = { input: code, code: '', amount: 0 };
      state.discountMsg = (res && res.message) || 'کد تخفیف نامعتبر است.';
      return false;
    }).catch(function () {
      state.discount = { input: code, code: '', amount: 0 };
      state.discountMsg = 'بررسی کد تخفیف ناموفق بود.';
      return false;
    });
  }

  function errorHtml() {
    return state.error ? '<p class="shop-form__error field__error" role="alert">' + esc(state.error) + '</p>' : '';
  }

  function step1Html() {
    var d = state.data;
    var provinces = (root.ShopLocations && root.ShopLocations.provinces) || [];
    return '<section class="shop-form card"><h2>۱. اطلاعات تحویل</h2>' +
      '<div class="grid grid--2">' +
        '<div class="field"><label class="field__label" for="co-name">نام و نام خانوادگی</label><input class="field__input" id="co-name" value="' + esc(d.name || '') + '" maxlength="160"></div>' +
        '<div class="field"><label class="field__label" for="co-phone">شماره موبایل</label><input class="field__input ltr" id="co-phone" inputmode="numeric" dir="ltr" value="' + esc(d.phone || '') + '" placeholder="۰۹۱۲۱۲۳۴۵۶۷"></div>' +
      '</div>' +
      '<div class="grid grid--2">' +
        '<div class="field"><label class="field__label" for="co-province">استان</label><select class="field__input" id="co-province">' +
          '<option value="">انتخاب کنید</option>' + provinces.map(function (p) { return '<option value="' + esc(p.name) + '"' + (d.province === p.name ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label class="field__label" for="co-city">شهر</label><input class="field__input" id="co-city" list="co-cities" value="' + esc(d.city || '') + '"><datalist id="co-cities"></datalist></div>' +
      '</div>' +
      '<div class="field"><label class="field__label" for="co-address">آدرس</label><textarea class="field__input" id="co-address" rows="3">' + esc(d.address || '') + '</textarea></div>' +
      '<div class="grid grid--2">' +
        '<div class="field"><label class="field__label" for="co-postal">کد پستی</label><input class="field__input ltr" id="co-postal" inputmode="numeric" dir="ltr" maxlength="10" value="' + esc(d.postal || '') + '"></div>' +
        '<div class="field"><label class="field__label" for="co-note">یادداشت (اختیاری)</label><input class="field__input" id="co-note" maxlength="1000" value="' + esc(d.note || '') + '"></div>' +
      '</div>' +
      '<div class="shop-form__actions">' + errorHtml() +
        '<button type="button" class="btn btn--primary btn--lg" id="co-next">مرحله بعد</button></div>' +
    '</section>';
  }

  function step2Html() {
    return '<section class="shop-form card"><h2>۲. بررسی و تأیید سفارش</h2>' +
      shipHtml() + itemsHtml() + '<div class="shop-checkout__summary">' + summaryHtml() + '</div>' + discountHtml() +
      '<label class="checkbox shop-terms"><input type="checkbox" id="co-terms"> ' +
        '<span class="shop-terms__text"><button type="button" class="shop-terms__link" id="co-terms-link" data-terms-open>قوانین و شرایط خرید</button>' +
        ' را می‌پذیرم (مبلغ نهایی در همین صفحه نمایش داده شده است).</span></label>' +
      '<p class="field__hint">پس از ثبت سفارش، اطلاعات کارت برای واریز و امکان ثبت رسید نمایش داده می‌شود. ۳۰ دقیقه برای واریز و ثبت رسید فرصت دارید.</p>' +
      '<div class="shop-backorder-slot" id="co-backorder" aria-live="polite">' + backorderHtml() + '</div>' +
      '<div class="shop-form__actions">' + errorHtml() +
        '<div class="shop-pay-links"><button type="button" class="shop-pay-links__btn" id="co-terms-open" data-terms-open>قوانین و مقررات</button>' +
          '<span aria-hidden="true">·</span>' +
          '<a href="/shipping-returns" target="_blank" rel="noopener noreferrer">ارسال و بازگشت کالا</a></div>' +
        '<button type="button" class="btn btn--quiet" id="co-back">بازگشت</button>' +
        '<button type="button" class="btn btn--primary btn--lg" id="co-place">ثبت سفارش</button></div>' +
    '</section>';
  }

  function render() {
    syncShipping();
    if (!state.lines.length) {
      host.innerHTML = pageHead() + '<div class="shop-empty">سبد خرید خالی است.<a class="btn btn--primary btn--sm" href="/shop">دیدن محصولات</a></div>';
      return;
    }
    var invalid = state.lines.filter(function (l) { return l._invalid; });
    host.innerHTML = pageHead() + stepsHtml() +
      (invalid.length ? '<div class="shop-empty shop-empty--error">برخی اقلام سبد دیگر موجود یا قابل سفارش نیستند. <a class="btn btn--secondary btn--sm" href="/cart">بازگشت به سبد</a></div>' : '') +
      '<div class="shop-checkout-layout"><div id="co-step"></div>' +
        '<aside class="shop-checkout-aside" aria-label="خلاصه سفارش">' + summaryHtml() + '</aside></div>';
    var box = $('#co-step');
    box.innerHTML = state.step === 1 ? step1Html() : step2Html();
    wire();
  }

  function wire() {
    var province = $('#co-province');
    function fillCities() {
      var cities = $('#co-cities');
      if (!cities || !province) return;
      var p = (root.ShopLocations.provinces || []).filter(function (x) { return x.name === province.value; })[0];
      cities.innerHTML = (p ? p.cities : []).map(function (c) { return '<option value="' + esc(c) + '"></option>'; }).join('');
    }
    if (province) { province.addEventListener('change', fillCities); fillCities(); }
    Array.prototype.forEach.call(host.querySelectorAll('input[name="co-shipping"]'), function (radio) {
      radio.addEventListener('change', function () {
        if (radio.disabled) return;
        var next = radio.value === 'alopeyk' && alopeykAllowed() ? 'alopeyk' : 'post';
        if (next === state.shipping) return;
        state.shipping = next;
        state.error = '';
        paintBackorder();
      });
    });
    var back = $('#co-back');
    if (back) back.addEventListener('click', function () { state.error = ''; state.shipping = 'post'; state.step = Math.max(1, state.step - 1); render(); });
    var next = $('#co-next');
    if (next) next.addEventListener('click', function () {
      state.error = '';
      if (state.step === 1) {
        var d = {
          name: val('co-name'), phone: val('co-phone'), province: val('co-province'),
          city: val('co-city'), address: val('co-address'), postal: val('co-postal'), note: val('co-note')
        };
        /* Keep exactly what was typed so a validation error does not wipe the
           form (the fields are rendered from state.data). */
        state.data = d;
        saveData();
        if (!d.name) { state.error = 'نام و نام خانوادگی الزامی است.'; render(); return; }
        if (!root.ShopI18n.isValidMobile(d.phone)) { state.error = 'شماره موبایل معتبر نیست.'; render(); return; }
        if (!d.province || !d.city) { state.error = 'استان و شهر الزامی است.'; render(); return; }
        if (!d.address) { state.error = 'آدرس الزامی است.'; render(); return; }
        var postal = root.ShopI18n.toEnDigits(d.postal).replace(/[^0-9]/g, '');
        if (postal.length !== 10) { state.error = 'کد پستی باید ۱۰ رقم باشد.'; render(); return; }
        d.phone = '0' + root.ShopI18n.phoneDigits(d.phone);
        d.postal = postal;
        state.data = d;
        saveData();
      }
      state.step = Math.min(2, state.step + 1); render();
      if (state.step === 2) loadBackorder().then(function () { if (state.step === 2) paintBackorder(); });
    });
    Array.prototype.forEach.call(host.querySelectorAll('[data-terms-open]'), function (btn) {
      btn.addEventListener('click', function (e) {
        /* Keep the in-label opener from toggling the checkbox (or submitting). */
        if (e && e.preventDefault) e.preventDefault();
        if (e && e.stopPropagation) e.stopPropagation();
        if (root.ShopTerms && root.ShopTerms.openModal) {
          root.ShopTerms.openModal({ trigger: btn, checkbox: doc.getElementById('co-terms') });
        }
      });
    });
    var apply = $('#co-discount-apply');
    if (apply) apply.addEventListener('click', function () {
      apply.disabled = true;
      applyDiscount(val('co-discount')).then(function () { render(); });
    });
    var place = $('#co-place');
    if (place) place.addEventListener('click', function () {
      if (state.lines.some(function (l) { return !!l._invalid; })) {
        state.error = 'برخی اقلام سبد قابل سفارش نیستند؛ به سبد خرید برگردید.'; render(); return;
      }
      if (!$('#co-terms') || !$('#co-terms').checked) { state.error = 'پذیرش قوانین الزامی است.'; render(); return; }
      state.error = '';
      var typed = $('#co-discount') ? val('co-discount') : '';
      place.disabled = true;
      place.textContent = 'در حال ثبت…';
      function resetPlace() { place.disabled = false; place.textContent = 'ثبت سفارش'; }
      var ready = (typed === (state.discount.input || ''))
        ? Promise.resolve(state.discount.amount > 0)
        : applyDiscount(typed);
      Promise.resolve(loadBackorder()).then(function () {
        if (state.step === 2) paintBackorder();
        return ready;
      }).then(function (appliedOK) {
        if (typed && !appliedOK) {
          resetPlace();
          state.error = state.discountMsg || 'کد تخفیف نامعتبر است.'; render(); return null;
        }
        var d = state.data;
        var method = alopeykAllowed() && state.shipping === 'alopeyk' ? 'alopeyk' : 'post';
        state.shipping = method;
        var payload = {
          p_items: valid().map(function (l) { return { product_id: l.product_id, variant_id: l.variant_id, qty: l.qty }; }),
          p_customer: d.name, p_phone: d.phone, p_address: d.address, p_postal_code: d.postal,
          p_province: d.province, p_city: d.city, p_note: d.note || '',
          p_idempotency_key: idem(), p_terms: true,
          p_discount_code: state.discount.amount > 0 ? state.discount.code : ''
        };
        var sentShipping = shippingReady();
        if (sentShipping) payload.p_shipping_method = method;
        return root.ShopDB.placeOrder(payload).catch(function (err) {
          if (sentShipping && method === 'post') {
            /* Older RPC without p_shipping_method: retry once as post. */
            var legacy = {};
            Object.keys(payload).forEach(function (k) { if (k !== 'p_shipping_method') legacy[k] = payload[k]; });
            return root.ShopDB.placeOrder(legacy);
          }
          if (sentShipping && method === 'alopeyk') {
            state.shipping = 'post';
            state.error = 'ارسال با الوپیک در حال حاضر در دسترس نیست؛ لطفاً دوباره با روش پست ثبت کنید.';
            return { _rejected: true };
          }
          throw err;
        });
      }).then(function (res) {
        if (!res) return;
        resetPlace();
        if (res._rejected) { render(); return; }
        if (!res.ok) {
          if (res.reason === 'shipping_method' && state.shipping !== 'post') state.shipping = 'post';
          state.error = res.message || 'ثبت سفارش ناموفق بود.'; render(); return;
        }
        var d = state.data;
        try { root.sessionStorage.setItem('dium-order-phone', d.phone); root.sessionStorage.removeItem('dium-checkout-idem'); } catch (e2) {}
        root.ShopCart.clear();
        root.location.href = '/order/success?code=' + encodeURIComponent(res.public_code);
      }).catch(function () {
        resetPlace();
        state.error = 'ثبت سفارش ناموفق بود؛ اتصال را بررسی کنید.'; render();
      });
    });
  }

  function boot() {
    host = $('#checkout-root');
    if (!host) return;
    state.data = readData();
    var settingsP = root.ShopDB && typeof root.ShopDB.settings === 'function'
      ? root.ShopDB.settings().catch(function () { return {}; })
      : Promise.resolve({});
    settingsP.then(function (s) {
      state.settings = s || {};
      return revalidate();
    }).then(function () {
      render();
      if (state.lines.length) loadBackorder().then(function () { if (state.step === 2) paintBackorder(); });
    }).catch(function (e) { root.ShopUI.error(host, 'خطا در آماده‌سازی پرداخت.'); console.error(e); });
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);