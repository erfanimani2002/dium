/* shop-success.js — /order/success?code=…: card-to-card details, the payment
   status and the text receipt form. Polls the summary while awaiting review. */
(function (root, doc) {
  'use strict';
  var host, state = { code: '', phone: '', phoneDraft: '', summary: null, settings: {}, error: '', timer: null };
  function $(s, c) { return (c || doc).querySelector(s); }
  function esc(s) { return root.ShopUI.esc(s); }

  function paymentLabel(status) {
    return {
      unpaid: 'پرداخت‌نشده — در انتظار واریز و ثبت رسید',
      awaiting_review: 'رسید ثبت شد — در انتظار بررسی فروشگاه',
      confirmed: 'پرداخت تأیید شد',
      rejected: 'رسید رد شد — می‌توانید رسید جدید ثبت کنید',
      expired: 'مهلت پرداخت تمام شد و سفارش لغو شد'
    }[status] || status;
  }

  function render() {
    if (!state.code) { host.innerHTML = '<div class="shop-empty shop-empty--error">کد سفارش پیدا نشد. <a class="btn btn--primary btn--sm" href="/shop">بازگشت به فروشگاه</a></div>'; return; }
    if (!state.phone) {
      host.innerHTML = '<section class="shop-form card"><h2>پیگیری سفارش</h2>' +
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
        state.phone = p; load();
      });
      return;
    }
    var s = state.summary;
    if (!s || !s.ok) { host.innerHTML = '<div class="shop-empty shop-empty--error">سفارشی با این کد و شماره پیدا نشد. <a class="btn btn--secondary btn--sm" href="/shop">بازگشت به فروشگاه</a></div>'; return; }
    var canSubmit = s.payment_status === 'unpaid' || s.payment_status === 'rejected';
    var card = state.settings;
    var items = (s.items || []).map(function (i) {
      return '<li>' + esc(i.name) + (i.brand ? ' ' + esc(i.brand) : '') + (i.variant_name ? ' / ' + esc(i.variant_name) : '') + ' × ' + root.ShopUI.fa(i.qty) + '</li>';
    }).join('');
    host.innerHTML =
      '<section class="shop-form card">' +
        '<h2>سفارش شما ثبت شد</h2>' +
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
      '</section>';
    var copy = $('#su-copy');
    if (copy) copy.addEventListener('click', function () { try { root.navigator.clipboard.writeText(s.public_code); root.ShopUI.toast('کد کپی شد'); } catch (e) { root.ShopUI.toast(s.public_code); } });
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

  function load() {
    root.ShopDB.orderSummary(state.code, state.phone).then(function (s) {
      state.summary = s;
      render();
      if (s && s.ok && s.payment_status === 'awaiting_review') {
        clearTimeout(state.timer);
        state.timer = setTimeout(load, 15000);
      }
    }).catch(function () { state.error = 'خطا در دریافت وضعیت سفارش.'; render(); });
  }

  function boot() {
    host = $('#success-root');
    if (!host) return;
    var u = new URL(root.location.href);
    state.code = (u.searchParams.get('code') || '').toUpperCase();
    try { state.phone = root.sessionStorage.getItem('dium-order-phone') || ''; } catch (e) { state.phone = ''; }
    root.ShopDB.settings().then(function (s) { state.settings = s || {}; }).catch(function () {}).then(function () {
      if (!state.phone) render(); else load();
    });
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);