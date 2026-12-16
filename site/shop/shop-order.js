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
      var heading = '<h2>' + esc(state.heading) + '</h2>';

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

    function renderSummary() {
      var s = state.summary;
      var canSubmit = s.payment_status === 'unpaid' || s.payment_status === 'rejected';
      var card = state.settings;
      var items = (s.items || []).map(function (i) {
        return '<li>' + esc(i.name) + (i.brand ? ' ' + esc(i.brand) : '') +
          (i.variant_name ? ' / ' + esc(i.variant_name) : '') + ' × ' + root.ShopUI.fa(i.qty) + '</li>';
      }).join('');
      host.innerHTML =
        '<section class="shop-form card">' +
          '<h2>' + esc(state.heading) + '</h2>' +
          '<p class="shop-success__code">کد سفارش: <b class="ltr">' + esc(s.public_code) + '</b> ' +
            '<button type="button" class="btn btn--quiet btn--sm" id="su-copy">کپی</button></p>' +
          '<p><b>وضعیت:</b> ' + esc(paymentLabel(s.payment_status)) + '</p>' +
          '<ul class="shop-success__items">' + items + '</ul>' +
          '<div class="shop-cart__row"><span>جمع کالاها</span><b>' + esc(root.ShopUI.price(s.sub)) + '</b></div>' +
          (Number(s.discount) > 0 ? '<div class="shop-cart__row shop-cart__row--discount"><span>تخفیف' +
            (s.discount_code ? ' (' + esc(s.discount_code) + ')' : '') + '</span><b>−' +
            esc(root.ShopUI.price(s.discount)) + '</b></div>' : '') +
          '<div class="shop-cart__row"><span>هزینه ارسال</span><b>' + esc(root.ShopUI.price(s.shipping_fee)) + '</b></div>' +
          '<div class="shop-cart__row shop-cart__total"><span>مبلغ قابل پرداخت</span><b>' + esc(root.ShopUI.price(s.total)) + '</b></div>' +
          '<div class="shop-pay-note"><p>مبلغ را به کارت زیر واریز کنید و سپس رسید را ثبت کنید:</p>' +
            (card.bank_name ? '<p><b>' + esc(card.bank_name) + '</b>' + (card.card_holder ? ' — ' + esc(card.card_holder) : '') + '</p>' : '') +
            (card.card_number ? '<p><b>شماره کارت:</b> <span class="ltr">' + esc(card.card_number) + '</span></p>' : '<p class="field__hint">اطلاعات کارت هنوز ثبت نشده است.</p>') +
          '</div>' +
          (canSubmit
            ? '<div class="field"><label class="field__label" for="su-receipt">متن رسید (شماره پیگیری / ۴ رقم آخر کارت)</label>' +
              '<textarea class="field__input" id="su-receipt" rows="2"></textarea></div>' +
              '<div class="field"><label class="field__label" for="su-receipt-file">یا تصویر رسید (JPG / PNG / WEBP، حداکثر ۳ مگابایت)</label>' +
              '<input class="field__input" type="file" id="su-receipt-file" accept="image/jpeg,image/png,image/webp"></div>' +
              (state.error ? '<p class="field__error">' + esc(state.error) + '</p>' : '') +
              '<button type="button" class="btn btn--primary btn--lg" id="su-submit">ثبت رسید</button>'
            : (s.payment_status === 'awaiting_review' ? '<p class="field__hint">پس از بررسی فروشگاه، وضعیت به‌روزرسانی می‌شود.</p>' : '')) +
          '<div class="shop-form__actions">' +
            '<a class="btn btn--quiet btn--sm" href="/shop">بازگشت به فروشگاه</a>' +
            '<a class="btn btn--secondary btn--sm" href="/order">پیگیری سفارش دیگر</a>' +
          '</div>' +
        '</section>';

      var copy = $('#su-copy');
      if (copy) copy.addEventListener('click', function () {
        try { root.navigator.clipboard.writeText(s.public_code); root.ShopUI.toast('کد کپی شد'); }
        catch (e) { root.ShopUI.toast(s.public_code); }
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
