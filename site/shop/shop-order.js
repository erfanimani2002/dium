/* shop-order.js — the shared storefront order view for /order and
   /order/success: look up an order by its code (+ the phone used to place it),
   show the status, totals and card-to-card details, and submit a text or an
   image receipt. The server is authoritative; this only renders and submits.
   It auto-boots on whichever root the page has (#success-root or #order-root). */
(function (root, doc) {
  'use strict';
  function esc(s) { return root.ShopUI.esc(s); }
  function $(s, c) { return (c || doc).querySelector(s); }

  var PAY = {
    unpaid: 'پرداخت‌نشده — در انتظار واریز و ثبت رسید',
    awaiting_review: 'رسید ثبت شد — در انتظار بررسی فروشگاه',
    confirmed: 'پرداخت تأیید شد',
    rejected: 'رسید رد شد — می‌توانید رسید جدید ثبت کنید',
    expired: 'مهلت پرداخت تمام شد و سفارش لغو شد'
  };
  function paymentLabel(status) { return PAY[status] || status; }

  var CARD_IMAGE = '/assets/payment/bank-card.webp';
  var CARD_IMAGE_FALLBACK_NUMBER = '6219 8619 3403 6558';

  function normalizeCode(v) {
    return String(v || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }
  function sessionPhone() {
    try { return root.sessionStorage.getItem('dium-order-phone') || ''; } catch (e) { return ''; }
  }

  function mount(host, opts) {
    opts = opts || {};
    var state = {
      mode: opts.mode === 'name' ? 'name' : 'code',
      code: normalizeCode(opts.code),
      name: opts.name || '',
      phone: opts.phone || '',
      codeDraft: opts.code || '',
      nameDraft: opts.name || '',
      phoneDraft: opts.phone || '',
      heading: opts.heading || 'پیگیری سفارش',
      summary: null, settings: {}, error: '', timer: null
    };

    function renderLookup() {
      var heading = '<h1 class="shop-page-title">' + esc(state.heading) + '</h1>';

      if (state.mode === 'name') {
        host.innerHTML = '<section class="shop-form card">' + heading +
          '<p>برای دیدن وضعیت سفارش، نام و شماره موبایلی که سفارش با آن ثبت شده را وارد کنید.</p>' +
          '<div class="field"><label class="field__label" for="or-name">نام و نام خانوادگی</label>' +
            '<input class="field__input" id="or-name" maxlength="160" value="' + esc(state.nameDraft || '') + '"></div>' +
          '<div class="field"><label class="field__label" for="or-phone">شماره موبایل</label>' +
            '<input class="field__input ltr" id="or-phone" inputmode="numeric" dir="ltr" ' +
              'value="' + esc(state.phoneDraft || '') + '" placeholder="۰۹۱۲۱۲۳۴۵۶۷"></div>' +
          (state.error ? '<p class="field__error">' + esc(state.error) + '</p>' : '') +
          '<button type="button" class="btn btn--primary btn--lg" id="or-lookup">نمایش سفارش</button>' +
        '</section>';
        $('#or-lookup').addEventListener('click', function () {
          var name = $('#or-name').value.trim();
          var phone = root.ShopI18n.phoneDigits($('#or-phone').value);
          state.nameDraft = $('#or-name').value;
          state.phoneDraft = $('#or-phone').value;
          state.error = '';
          if (name.length < 3) { state.error = 'نام و نام خانوادگی را کامل وارد کنید.'; render(); return; }
          if (!root.ShopI18n.isValidMobile(phone)) { state.error = 'شماره موبایل معتبر نیست.'; render(); return; }
          state.name = name;
          state.phone = phone;
          state.summary = null;
          load();
        });
        return;
      }

      // code mode: the code comes from the link, only the phone is missing
      if (!state.code) {
        host.innerHTML = '<div class="shop-empty shop-empty--error">کد سفارش در نشانی نیست. ' +
          '<a class="btn btn--primary btn--sm" href="/order">پیگیری با نام و شماره</a></div>';
        return;
      }
      host.innerHTML = '<section class="shop-form card">' + heading +
        '<p>برای دیدن وضعیت سفارش، شماره موبایلی که سفارش با آن ثبت شده را وارد کنید.</p>' +
        '<div class="field"><label class="field__label" for="su-phone">شماره موبایل</label>' +
          '<input class="field__input ltr" id="su-phone" inputmode="numeric" dir="ltr" value="' + esc(state.phoneDraft || '') + '"></div>' +
        (state.error ? '<p class="field__error">' + esc(state.error) + '</p>' : '') +
        '<button type="button" class="btn btn--primary" id="su-verify">نمایش سفارش</button></section>';
      $('#su-verify').addEventListener('click', function () {
        var raw = $('#su-phone').value;
        state.phoneDraft = raw;
        var p = root.ShopI18n.phoneDigits(raw);
        if (!root.ShopI18n.isValidMobile(p)) { state.error = 'شماره موبایل معتبر نیست.'; render(); return; }
        state.phone = p;
        state.summary = null;
        load();
      });
    }

    function copyText(value, message, feedbackEl) {
      var text = String(value == null ? '' : value);
      function done(ok) {
        if (!ok) {
          root.ShopUI.toast('کپی خودکار ممکن نشد؛ شماره موردنظر را دستی بردارید.');
          return;
        }
        root.ShopUI.toast(message);
        if (!feedbackEl) return;
        var label = feedbackEl.querySelector('.shop-bank-card__label');
        var original = label ? (label.getAttribute('data-copy-label') || label.textContent) : '';
        if (label) {
          label.setAttribute('data-copy-label', original);
          label.textContent = 'شماره کارت کپی شد';
        }
        feedbackEl.classList.add('is-copied');
        clearTimeout(feedbackEl._copyTimer);
        feedbackEl._copyTimer = setTimeout(function () {
          feedbackEl.classList.remove('is-copied');
          if (label) label.textContent = original;
        }, 2000);
      }
      function fallback() {
        try {
          var ta = doc.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.top = '-1000px';
          ta.style.opacity = '0';
          doc.body.appendChild(ta);
          ta.focus();
          ta.select();
          try { ta.setSelectionRange(0, text.length); } catch (e2) {}
          var ok = doc.execCommand && doc.execCommand('copy');
          doc.body.removeChild(ta);
          done(!!ok);
        } catch (e) { done(false); }
      }
      if (root.navigator.clipboard && root.navigator.clipboard.writeText) {
        root.navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
      } else {
        fallback();
      }
    }

    function timelineHtml(s) {
      var pay = s.payment_status, ord = s.order_status;
      var paid = pay === 'confirmed';
      var shipped = ord === 'shipped' || ord === 'delivered';
      var hint = pay === 'awaiting_review' ? 'رسید شما در حال بررسی است'
        : (pay === 'rejected' ? 'رسید رد شد؛ می‌توانید رسید جدید ثبت کنید'
        : (pay === 'expired' ? 'مهلت پرداخت به پایان رسید' : ''));
      var steps = [
        { label: 'ثبت شد', hint: '' },
        { label: paid ? 'پرداخت تأیید شد' : 'در انتظار پرداخت و رسید', hint: hint },
        { label: 'تأیید فروشگاه', hint: '' },
        { label: 'ارسال', hint: shipped ? 'سفارش ارسال شد' : '' }
      ];
      var current = paid ? (shipped ? 3 : 2) : 1;
      return '<ol class="shop-timeline">' + steps.map(function (st, i) {
        var cls = i < current ? ' is-done' : (i === current ? ' is-current' : '');
        return '<li class="shop-timeline__step' + cls + '"' + (i === current ? ' aria-current="step"' : '') + '>' +
          '<span class="shop-timeline__dot" aria-hidden="true">' + (i < current ? '✓' : root.ShopI18n.faNum(i + 1)) + '</span>' +
          '<span><span class="shop-timeline__label">' + esc(st.label) + '</span>' +
          (st.hint ? '<span class="shop-timeline__hint">' + esc(st.hint) + '</span>' : '') + '</span></li>';
      }).join('') + '</ol>';
    }

    function startCountdown(s) {
      var el = $('#su-countdown');
      if (!el) return;
      if (state.countdownTimer) { clearTimeout(state.countdownTimer); state.countdownTimer = null; }
      var end = Date.parse(s.expires_at || '');
      if (!isFinite(end)) { el.hidden = true; return; }
      function tick() {
        var left = end - Date.now();
        if (left <= 0) { el.textContent = 'مهلت پرداخت به پایان رسید.'; return; }
        var m = Math.floor(left / 60000);
        var sec = Math.floor((left % 60000) / 1000);
        el.textContent = 'فرصت باقی‌مانده: ' + root.ShopI18n.faNum(m) + ':' + (sec < 10 ? '۰' : '') + root.ShopI18n.faNum(sec);
        state.countdownTimer = setTimeout(tick, 1000);
      }
      el.hidden = false;
      tick();
    }

    function renderSummary() {
      var s = state.summary;
      var canSubmit = s.payment_status === 'unpaid' || s.payment_status === 'rejected';
      var card = state.settings;
      var cardNumber = String(card.card_number || CARD_IMAGE_FALLBACK_NUMBER || '').trim();
      var tone = s.payment_status === 'confirmed' ? 'shop-pill--ok'
        : (s.payment_status === 'awaiting_review' ? 'shop-pill--warn'
        : (s.payment_status === 'rejected' || s.payment_status === 'expired' ? 'shop-pill--out' : 'shop-pill--info'));
      var items = (s.items || []).map(function (i) {
        return '<li>' + esc(i.name) + (i.brand ? ' ' + esc(i.brand) : '') +
          (i.variant_name ? ' / ' + esc(i.variant_name) : '') + ' × ' + root.ShopUI.fa(i.qty) + '</li>';
      }).join('');
      var backorder = root.ShopBackorder ? root.ShopBackorder.forOrderItems(s.items) : null;
      var backorderNotice = backorder ? root.ShopBackorder.html(backorder) : '';
      var shipLabel = s.shipping_method === 'courier'
        ? 'هزینه ارسال (پس‌کرایه — پرداخت هنگام تحویل)'
        : 'هزینه ارسال (پست)';
      host.innerHTML =
        '<section class="shop-form card">' +
          '<div class="shop-success__head">' +
            '<h1 class="shop-page-title">' + esc(state.heading) + '</h1>' +
            '<span class="shop-pill ' + tone + '">' + esc(paymentLabel(s.payment_status)) + '</span>' +
          '</div>' +
          timelineHtml(s) +
          '<p class="shop-success__code">کد سفارش: <b class="ltr">' + esc(s.public_code) + '</b> ' +
            '<button type="button" class="btn btn--quiet btn--sm" id="su-copy">کپی</button></p>' +
          (s.expires_at && canSubmit ? '<p class="shop-countdown" id="su-countdown" aria-live="polite"></p>' : '') +
          '<ul class="shop-success__items">' + items + '</ul>' +
          backorderNotice +
          '<div class="shop-cart__row"><span>جمع کالاها</span><b>' + esc(root.ShopUI.price(s.sub)) + '</b></div>' +
          (Number(s.discount) > 0 ? '<div class="shop-cart__row shop-cart__row--discount"><span>تخفیف' +
            (s.discount_code ? ' (' + esc(s.discount_code) + ')' : '') + '</span><b>−' +
            esc(root.ShopUI.price(s.discount)) + '</b></div>' : '') +
          '<div class="shop-cart__row"><span>' + esc(shipLabel) + '</span><b>' + esc(root.ShopUI.price(s.shipping_fee)) + '</b></div>' +
          '<div class="shop-cart__row shop-cart__total"><span>مبلغ قابل پرداخت</span><b>' + esc(root.ShopUI.price(s.total)) + '</b></div>' +
          '<div class="shop-pay-note"><p>مبلغ را به کارت زیر واریز کنید و سپس رسید را ثبت کنید:</p>' +
            (card.bank_name ? '<p><b>' + esc(card.bank_name) + '</b></p>' : '') +
            '<button type="button" class="shop-bank-card" id="su-copy-card" ' +
              'aria-label="کپی شماره کارت ' + esc(cardNumber) + '">' +
              '<img class="shop-bank-card__img" src="' + CARD_IMAGE + '" ' +
                'alt="تصویر کارت بانکی' + (card.card_holder ? ' به نام ' + esc(card.card_holder) : '') +
                ' — شماره کارت ' + esc(cardNumber) + '" width="1586" height="992" loading="lazy" decoding="async" draggable="false">' +
              '<span class="shop-bank-card__hint">' + root.ShopIcons.svg('copy') +
                ' <span class="shop-bank-card__label">برای کپی شماره کارت، روی تصویر بزنید</span></span>' +
            '</button>' +
          '</div>' +
          (canSubmit
            ? '<div class="field"><label class="field__label" for="su-receipt">متن رسید (شماره پیگیری / ۴ رقم آخر کارت)</label>' +
              '<textarea class="field__input" id="su-receipt" rows="2"></textarea></div>' +
              '<div class="field"><label class="field__label" for="su-receipt-file">یا تصویر رسید (JPG / PNG / WEBP، حداکثر ۳ مگابایت)</label>' +
              '<input class="field__input" type="file" id="su-receipt-file" accept="image/jpeg,image/png,image/webp">' +
              '<img id="su-receipt-preview" class="shop-receipt-preview" alt="پیش‌نمایش رسید" hidden></div>' +
              (state.error ? '<p class="field__error">' + esc(state.error) + '</p>' : '') +
              '<button type="button" class="btn btn--primary btn--lg" id="su-submit">ثبت رسید</button>'
            : (s.payment_status === 'awaiting_review' ? '<p class="field__hint">پس از بررسی فروشگاه، وضعیت به‌روزرسانی می‌شود.</p>' : '')) +
          '<div class="shop-form__actions">' +
            '<a class="btn btn--quiet btn--sm" href="/shop">بازگشت به فروشگاه</a>' +
            '<a class="btn btn--secondary btn--sm" href="/order">پیگیری سفارش دیگر</a>' +
          '</div>' +
        '</section>';

      if (canSubmit) startCountdown(s);

      var copy = $('#su-copy');
      if (copy) copy.addEventListener('click', function () { copyText(s.public_code, 'کد کپی شد'); });
      var copyCard = $('#su-copy-card');
      if (copyCard) {
        copyCard.addEventListener('click', function (ev) {
          if (ev && ev.preventDefault) ev.preventDefault();
          copyText(cardNumber, 'شماره کارت کپی شد', copyCard);
        });
        var cardImg = copyCard.querySelector('.shop-bank-card__img');
        if (cardImg) cardImg.addEventListener('dragstart', function (ev) { ev.preventDefault(); });
      }
      var fileInput = $('#su-receipt-file');
      if (fileInput) fileInput.addEventListener('change', function () {
        var f = fileInput.files && fileInput.files[0];
        var prev = $('#su-receipt-preview');
        if (!f || !prev) { if (prev) prev.hidden = true; return; }
        try { prev.src = root.URL.createObjectURL(f); prev.hidden = false; } catch (e) { prev.hidden = true; }
      });
      var submit = $('#su-submit');
      if (submit) submit.addEventListener('click', function () {
        var fileEl = $('#su-receipt-file');
        var file = fileEl && fileEl.files && fileEl.files[0];
        var text = $('#su-receipt').value.trim();
        if (!file && !text) { state.error = 'متن رسید یا تصویر رسید را وارد کنید.'; render(); return; }
        submit.disabled = true; submit.textContent = 'در حال ثبت…';
        var p = file
          ? root.ShopDB.submitReceiptImage(state.code, state.phone, file)
          : root.ShopDB.submitReceipt(state.code, state.phone, 'text', text, '');
        p.then(function (res) {
          if (!res || !res.ok) {
            state.error = (res && res.status === 'pending') ? 'رسید قبلی در انتظار بررسی است.'
              : (res && res.message) ? res.message : 'ثبت رسید ناموفق بود.';
            render(); return;
          }
          state.error = ''; load();
        }).catch(function () { state.error = 'ثبت رسید ناموفق بود.'; render(); });
      });
    }

    function render() {
      if (state.summary && state.summary.ok) renderSummary(); else renderLookup();
    }

    function load() {
      var request;
      if (state.mode === 'name') {
        if (!state.name || !state.phone) { render(); return; }
        request = root.ShopDB.orderLookup(state.name, state.phone).then(function (s) {
          if (s && s.ok) { state.summary = s; state.code = s.public_code; state.error = ''; }
          else if (s && s.status === 'rate_limited') {
            state.summary = null; state.error = 'تعداد تلاش‌ها زیاد است؛ چند دقیقه بعد دوباره امتحان کنید.';
          } else { state.summary = null; state.error = 'سفارشی با این نام و شماره پیدا نشد.'; }
        });
      } else {
        if (!state.code || !state.phone) { render(); return; }
        request = root.ShopDB.orderSummary(state.code, state.phone).then(function (s) {
          if (s && s.ok) { state.summary = s; state.code = s.public_code; state.error = ''; }
          else { state.summary = null; state.error = 'سفارشی با این کد و شماره پیدا نشد.'; }
        });
      }
      request.then(function () {
        render();
        if (state.summary && state.summary.payment_status === 'awaiting_review') {
          clearTimeout(state.timer);
          state.timer = setTimeout(load, 15000);
        }
      }).catch(function () { state.error = 'خطا در دریافت وضعیت سفارش.'; render(); });
    }

    root.ShopDB.settings().then(function (s) { state.settings = s || {}; }).catch(function () {}).then(function () {
      if (state.code && state.phone) load(); else render();
    });
  }

  root.ShopOrder = { mount: mount, paymentLabel: paymentLabel, normalizeCode: normalizeCode };

  function autoBoot() {
    var fromUrl = function () {
      try { return new URL(root.location.href).searchParams.get('code') || ''; } catch (e) { return ''; }
    };
    var successHost = $('#success-root');
    if (successHost) {
      mount(successHost, { mode: 'code', code: fromUrl(), phone: sessionPhone(), heading: 'سفارش شما ثبت شد' });
      return;
    }
    var orderHost = $('#order-root');
    if (orderHost) {
      mount(orderHost, { mode: 'name', phone: sessionPhone(), heading: 'پیگیری سفارش' });
    }
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', autoBoot);
  else autoBoot();
})(window, document);
