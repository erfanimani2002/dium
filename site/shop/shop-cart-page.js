/* shop-cart-page.js — /cart: revalidate against the server, edit quantities,
   pick a missing variant in place, remove lines and show the goods subtotal.
   Shipping and discounts are only computed at checkout, so this page never
   shows a shipping fee. */
(function (root, doc) {
  'use strict';
  var host;
  var current = [];
  var pickerWrap = null;
  var pickerLastFocus = null;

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
  function rawStock(raw) {
    if (raw === null || raw === undefined || raw === '') return null;
    var n = Number(raw);
    return isFinite(n) ? Math.max(0, Math.floor(n)) : null;
  }
  function variantMax(v) {
    var s = v && v.stock;
    if (s === null || s === undefined) return null;
    return Math.max(1, Math.min(99, Math.max(0, Math.floor(Number(s)) || 0)));
  }
  function variantsFor(line, p) {
    return (p.variants || []).map(function (v) {
      return {
        id: v.id, name: v.name || '', price: Number(v.price) || 0,
        available: v.available !== false, stock: rawStock(v.stock)
      };
    });
  }
  function variantSoldOut(v) {
    return !v.available || (v.stock !== null && v.stock <= 0);
  }

  function lineHtml(l, i) {
    var bad = !!l._invalid || l._available === false || !!l._needs_variant;
    var max = stockLimit(l);
    var atMax = max !== null && max > 0 && (Number(l.qty) || 0) >= max;
    var hasVariants = !!(l._variants && l._variants.length);
    var img = l.image ? '<img src="' + esc(root.ShopDB.photoUrl(l.image)) + '" alt="" width="88" height="88">' : '';
    var notes = '';
    if (l._needs_variant) notes += '<span class="shop-cart__note shop-cart__note--bad">نوع محصول را انتخاب کنید.</span>';
    else if (l._invalid) notes += '<span class="shop-cart__note shop-cart__note--bad">' + esc(l._invalid) + '</span>';
    else if (l._available === false) notes += '<span class="shop-cart__note shop-cart__note--bad">این محصول موجود نیست</span>';
    if (l._clamped) notes += '<span class="shop-cart__note">تعداد به موجودی محدود شد.</span>';
    if (atMax) notes += '<span class="shop-cart__note">حداکثر موجودی: ' + esc(root.ShopUI.fa(max)) + ' عدد</span>';
    if (l._changed) notes += '<span class="shop-cart__note">قیمت به‌روزرسانی شد.</span>';
    var badge = l._needs_variant
      ? '<span class="shop-pill shop-pill--warn shop-cart__badge">نوع انتخاب نشده</span>'
      : '';
    var pickerBtn = hasVariants
      ? '<button type="button" class="shop-cart__variant-btn" data-cart-variant="' + i + '" aria-haspopup="dialog">' +
        (l._needs_variant ? 'انتخاب نوع' : 'تغییر نوع') + '</button>'
      : '';
    return '<div class="shop-cart__line' + (bad ? ' is-bad' : '') + '" data-line="' + i + '">' + img +
      '<div class="shop-cart__body">' +
        '<a href="/product/' + encodeURIComponent(l.slug || '') + '"><b>' + esc(l.name) + '</b></a>' +
        badge +
        (l.variant_name ? '<span class="shop-cart__variant-name">' + esc(l.variant_name) + '</span>' : '') +
        '<span class="shop-cart__unit">' + esc(root.ShopUI.price(l.price)) + '</span>' + notes + pickerBtn +
      '</div>' +
      '<div class="shop-cart__foot">' +
        '<div class="shop-cart__qty">' +
          '<button type="button" data-cart-minus="' + i + '" aria-label="کمتر">−</button>' +
          '<span>' + root.ShopUI.fa(l.qty) + '</span>' +
          '<button type="button" data-cart-plus="' + i + '" aria-label="بیشتر"' + (bad || (max !== null && (Number(l.qty) || 0) >= max) ? ' disabled' : '') + '>+</button>' +
        '</div>' +
        '<div class="shop-cart__line-total">' + esc(root.ShopUI.price((Number(l.price) || 0) * (Number(l.qty) || 0))) + '</div>' +
      '</div>' +
      '<button type="button" class="shop-cart__remove" data-cart-remove="' + i + '" aria-label="حذف">×</button>' +
    '</div>';
  }

  function blockedOf(lines) {
    return lines.filter(function (l) {
      return !!l._invalid || l._available === false || !!l._needs_variant;
    });
  }
  function validOf(lines) {
    return lines.filter(function (l) {
      return !l._invalid && l._available !== false && !l._needs_variant;
    });
  }

  function renderSummary(lines) {
    var valid = validOf(lines);
    var blocked = blockedOf(lines);
    var subtotal = root.ShopCart.subtotal(valid);
    var summary = $('#cart-summary');
    if (!summary) return;
    summary.innerHTML = '<h2>خلاصه سفارش</h2>' +
      '<div class="shop-cart__row shop-cart__row--subtotal shop-cart__total"><span>جمع کالاها</span><b>' + esc(root.ShopUI.price(subtotal)) + '</b></div>' +
      (blocked.length
        ? '<p class="shop-cart__alert" role="alert">' +
          (lines.some(function (l) { return l._needs_variant; })
            ? 'برای ادامه، نوع قلم‌های مشخص‌شده را انتخاب کنید.'
            : 'برخی اقلام سبد دیگر قابل سفارش نیستند؛ آن‌ها را حذف یا اصلاح کنید.') + '</p>'
        : '') +
      '<p class="shop-cart__hint">هزینه ارسال در مرحله بعد، بعد از انتخاب روش ارسال نمایش داده می‌شود.</p>' +
      '<button type="button" class="btn btn--primary btn--lg btn--block" id="cart-checkout"' +
        (valid.length === 0 || blocked.length ? ' disabled' : '') + '>ادامه به پرداخت</button>' +
      '<a class="btn btn--quiet btn--block" href="/shop">ادامه خرید</a>' +
      '<button type="button" class="btn btn--danger-quiet btn--sm" id="cart-clear">پاک کردن سبد</button>';

    var checkout = $('#cart-checkout');
    if (checkout) {
      checkout.addEventListener('click', function () {
        if (valid.length === 0 || blocked.length) return;
        root.location.href = '/checkout';
      });
    }
    var clear = $('#cart-clear');
    if (clear) clear.addEventListener('click', function () { root.ShopCart.clear(); load(); });
  }

  /* --------------------------------------------------- variant picker */
  function pickerOptionsHtml(line) {
    var list = line._variants || [];
    return list.map(function (v) {
      var active = !!line.variant_id && v.id === line.variant_id;
      var out = variantSoldOut(v);
      return '<button type="button" class="shop-picker__option' + (active ? ' is-active' : '') +
        '" data-pick-variant="' + esc(v.id) + '"' + (out ? ' disabled aria-disabled="true"' : '') + '>' +
        '<span class="shop-picker__name">' + esc(v.name) + '</span>' +
        '<span class="shop-picker__meta">' + esc(root.ShopUI.price(v.price)) +
          (out ? ' · ناموجود' : (v.stock !== null ? ' · ' + root.ShopUI.fa(v.stock) + ' عدد موجود' : '')) +
        '</span>' +
      '</button>';
    }).join('');
  }

  function pickerHtml(line, index) {
    var options = pickerOptionsHtml(line);
    return '<div class="shop-picker__scrim" data-picker-close></div>' +
      '<section class="shop-picker" id="shop-variant-picker" role="dialog" aria-modal="true" aria-labelledby="shop-picker-title">' +
        '<div class="shop-picker__head">' +
          '<h2 class="shop-picker__title" id="shop-picker-title">انتخاب نوع «' + esc(line.name) + '»</h2>' +
          '<button type="button" class="shop-icon-btn" data-picker-close aria-label="بستن">×</button>' +
        '</div>' +
        '<div class="shop-picker__body">' +
          (options || '<p class="shop-empty">نوعی برای این محصول ثبت نشده است.</p>') +
        '</div>' +
      '</section>';
  }

  function pickerFocusables(wrap) {
    return Array.prototype.slice.call(
      wrap.querySelectorAll('a[href], button:not([disabled]), input, [tabindex]:not([tabindex="-1"])')
    ).filter(function (el) { return el.offsetParent !== null; });
  }

  function onPickerKey(e) {
    if (!pickerWrap) return;
    if (e.key === 'Escape') { e.preventDefault(); closePicker(); return; }
    if (e.key !== 'Tab') return;
    var items = pickerFocusables(pickerWrap);
    if (!items.length) return;
    var first = items[0], last = items[items.length - 1];
    var active = doc.activeElement;
    var inside = pickerWrap.contains ? pickerWrap.contains(active) : false;
    if (e.shiftKey) {
      if (!inside || active === first) { e.preventDefault(); last.focus(); }
    } else if (!inside || active === last) {
      e.preventDefault(); first.focus();
    }
  }

  function closePicker() {
    if (!pickerWrap) return;
    var wrap = pickerWrap;
    pickerWrap = null;
    doc.removeEventListener('keydown', onPickerKey);
    doc.documentElement.classList.remove('shop-picker-open');
    if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
    var focus = pickerLastFocus;
    pickerLastFocus = null;
    if (focus && focus.focus) focus.focus();
  }

  function positionPicker(picker, trigger) {
    if (!root.matchMedia || !root.matchMedia('(min-width: 720px)').matches) return;
    if (!trigger || !trigger.getBoundingClientRect) return;
    var r = trigger.getBoundingClientRect();
    var vw = doc.documentElement.clientWidth || root.innerWidth || 1024;
    var vh = doc.documentElement.clientHeight || root.innerHeight || 768;
    var w = 340;
    var left = Math.max(8, Math.min(vw - w - 8, r.right - w));
    var top = r.bottom + 8;
    if (top + 360 > vh) top = Math.max(8, r.top - 368);
    picker.style.setProperty('--picker-left', Math.round(left) + 'px');
    picker.style.setProperty('--picker-top', Math.round(top) + 'px');
  }

  function pickVariant(index, variantId) {
    var line = current[index];
    if (!line) return null;
    var variant = (line._variants || []).filter(function (v) { return v.id === variantId; })[0];
    if (!variant || variantSoldOut(variant)) return null;
    var result = root.ShopCart.changeVariant(line.product_id, line.variant_id || null, {
      id: variant.id, name: variant.name, price: variant.price, slug: line.slug
    }, variantMax(variant));
    closePicker();
    if (result && result.ok) {
      root.ShopUI.toast(result.merged ? 'با نوع مشابه در سبد جمع شد.' : 'نوع محصول انتخاب شد.');
      load();
    }
    return result;
  }

  function openPicker(index, trigger) {
    var line = current[index];
    if (!line || !(line._variants && line._variants.length)) return;
    closePicker();
    pickerLastFocus = trigger || doc.activeElement;
    var wrap = doc.createElement('div');
    wrap.id = 'shop-variant-picker-wrap';
    wrap.className = 'shop-picker-layer';
    wrap.innerHTML = pickerHtml(line, index);
    doc.body.appendChild(wrap);
    pickerWrap = wrap;
    var picker = wrap.querySelector('#shop-variant-picker');
    positionPicker(picker, trigger);
    doc.documentElement.classList.add('shop-picker-open');
    doc.addEventListener('keydown', onPickerKey);
    wrap.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('[data-picker-close]')) { closePicker(); return; }
      var option = t.closest('[data-pick-variant]');
      if (option && !option.disabled) pickVariant(index, option.getAttribute('data-pick-variant'));
    });
    var target = wrap.querySelector('.shop-picker__option.is-active:not([disabled])') ||
      wrap.querySelector('.shop-picker__option:not([disabled])') ||
      wrap.querySelector('[data-picker-close]');
    if (target && target.focus) target.focus();
  }

  /* ------------------------------------------------------------ page */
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
    Array.prototype.forEach.call(host.querySelectorAll('[data-cart-variant]'), function (b) {
      b.addEventListener('click', function () {
        openPicker(Number(b.getAttribute('data-cart-variant')), b);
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
        l._needs_variant = false;
        l._variants = null;
        if (!p) { l._invalid = 'محصول دیگر در فروشگاه نیست'; l._stock = null; out.push(l); return; }
        var variants = variantsFor(l, p);
        if (variants.length) l._variants = variants;
        var v = null;
        if (l.variant_id) {
          v = variants.filter(function (x) { return x.id === l.variant_id; })[0] || null;
          if (!v) { l._invalid = 'نوع انتخاب‌شده حذف شده است'; l._stock = null; out.push(l); return; }
        } else if (variants.length) {
          l._needs_variant = true;
        }
        var price = v ? v.price : (Number(p.price) || 0);
        if (Number(price) !== Number(l.price)) { l.price = price; l._changed = true; changed = true; }
        l.name = p.name;
        l.image = p.image;
        l.slug = p.slug;
        if (v) l.variant_name = v.name;
        l._available = v ? v.available : p.available !== false;
        var stock = l._needs_variant ? null : (v ? v.stock : rawStock(p.stock));
        l._stock = stock;
        if (!l._needs_variant && l._available !== false && stock !== null && stock > 0 &&
            (Number(l.qty) || 0) > stock) {
          l.qty = stock;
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

  root.ShopCartPage = {
    pickerHtml: pickerHtml,
    pickerOptionsHtml: pickerOptionsHtml,
    variantMax: variantMax
  };
})(window, document);
