/* shop-i18n.js — the storefront's single place for strings and number/date
   formatting. The storefront is Persian/RTL in v1; keeping every string and
   every formatter here is what makes adding a language later a data change,
   not a rewrite. No dependencies. */
(function (root) {
  'use strict';

  var STR = {
    brand: 'دیوم',
    shop: 'فروشگاه',
    home: 'خانه',
    brands: 'برندها',
    categories: 'دسته‌بندی‌ها',
    products: 'محصولات',
    newArrivals: 'جدیدترین‌ها',
    about: 'دربارهٔ دیوم',
    contact: 'تماس',
    faq: 'سوالات متداول',
    shipping: 'ارسال',
    returns: 'مرجوعی',
    cart: 'سبد خرید',
    wishlist: 'علاقه‌مندی‌ها',
    search: 'جست‌وجو',
    searchPlaceholder: 'جست‌وجوی محصول یا برند…',
    searchSuggestLabel: 'پیشنهادهای جست‌وجو',
    searchEmpty: 'نتیجه‌ای پیدا نشد',
    searchEmptyHint: 'عبارت دیگری را امتحان کنید.',
    searchAll: 'مشاهدهٔ همهٔ نتایج',
    searchLoading: 'در حال جست‌وجو…',
    searchError: 'جست‌وجو ناموفق بود. دوباره تلاش کنید.',
    searchResults: 'نتیجه',
    menu: 'منو',
    close: 'بستن',
    skip: 'رفتن به محتوا',
    available: 'موجود',
    unavailable: 'ناموجود',
    addToCart: 'افزودن به سبد',
    added: 'اضافه شد',
    comingSoon: 'به‌زودی',
    emptyProducts: 'محصولات به‌زودی اینجا نمایش داده می‌شوند.',
    emptyCategories: 'دسته‌بندی‌ها به‌زودی اضافه می‌شوند.',
    heroTitle: 'لوازم آرایشی، با ظرافت',
    heroLede: 'لوازم آرایشی دیوم؛ انتخابی ساده برای هر روز.',
    heroCta: 'شروع خرید',
    footerNote: 'دیوم — لوازم آرایشی',
    rights: 'همهٔ حقوق محفوظ است.'
  };

  var FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
  var AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

  /** Persian/Arabic digits -> ASCII (inputs are normalized before sending). */
  function toEnDigits(value) {
    return String(value == null ? '' : value)
      .replace(/[۰-۹]/g, function (d) { return String(FA_DIGITS.indexOf(d)); })
      .replace(/[٠-٩]/g, function (d) { return String(AR_DIGITS.indexOf(d)); });
  }

  /* National mobile digits: accepts «۰۹۱۲…», «912…», «+98 912…», «00989…»,
     with spaces/dashes, and returns the 10 digits without the country/leading
     zero (e.g. «9121234567»). This is exactly what the server keeps —
     storefront_place_order takes right(digits, 10). */
  function phoneDigits(value) {
    var d = toEnDigits(value).replace(/[^0-9]/g, '');
    if (d.indexOf('0098') === 0) d = d.slice(4);
    else if (d.indexOf('98') === 0 && d.length >= 12) d = d.slice(2);
    while (d.charAt(0) === '0') d = d.slice(1);
    return d;
  }

  function isValidMobile(value) {
    return /^9\d{9}$/.test(phoneDigits(value));
  }

  function faNum(value) {
    return new Intl.NumberFormat('fa-IR').format(Number(value) || 0);
  }

  function money(value) {
    return faNum(value) + ' تومان';
  }

  function t(key, fallback) {
    return STR[key] || fallback || key;
  }

  root.ShopI18n = {
    STR: STR,
    t: t,
    toEnDigits: toEnDigits,
    phoneDigits: phoneDigits,
    isValidMobile: isValidMobile,
    faNum: faNum,
    money: money
  };
})(window);