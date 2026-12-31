/* shop-config.js — single source of truth for the storefront's public business
   facts (contact, shipping, returns) and the owner-managed trust snippets.

   Every storefront page and the shared footer read from window.ShopConfig.
   Do not copy the contact values into other scripts. After editing this file,
   run `node tools/sync-shop-footer.mjs` to refresh the no-JS static footer
   fallback in the shells, then commit and push.

   Board approval:
   - `enamadHtml`: paste the exact snippet issued by the e-Namad service.
     Only one <a> wrapping one <img> is accepted; scripts and other markup are
     discarded by the footer renderer.
   - `complaintUrl`: paste the complaint (ثبت شکایت) URL; the footer link is
     shown only when this is a non-empty http(s) URL. */
(function (root) {
  'use strict';

  root.ShopConfig = {
    brand: 'دیوم',
    businessName: 'فروشگاه اینترنتی دیوم',
    ownerName: 'عرفان ایمانی',
    address: 'تهران، پرند، سعدی شمالی، مولانا، بلوک ۴۰۵',
    postalCode: '۳۷۶۳۶۴۳۸۲۳',
    postalCodeLatin: '3763643823',
    phones: [
      { key: 'landline', label: 'تلفن ثابت', display: '۰۲۱-۵۶۸۹۹۶۴۸', tel: '+982156899648' },
      { key: 'mobile', label: 'موبایل', display: '۰۹۹۱۲۳۰۱۵۸۰', tel: '+989912301580' }
    ],
    hours: '۹ صبح تا ۷ عصر',
    days: 'شنبه تا پنجشنبه',
    instagram: 'diumgirl',
    instagramUrl: 'https://instagram.com/diumgirl',
    instagramDm: 'https://ig.me/m/diumgirl',
    shippingDays: '۳ تا ۵ روز کاری',
    returnDays: 7,
    refundDays: 3,
    paymentHoldMinutes: 30,
    preorderExtraDays: 2,
    enamadHtml: '',
    complaintUrl: ''
  };
})(window);
