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
    menu: 'منو',
    close: 'بستن',
    skip: 'رفتن به محتوا',
    available: 'موجود',
    unavailable: 'ناموجود',
    addToCart: 'افزودن به سبد',
    comingSoon: 'به‌زودی',
    emptyProducts: 'محصولات به‌زودی اینجا نمایش داده می‌شوند.',
    emptyCategories: 'دسته‌بندی‌ها به‌زودی اضافه می‌شوند.',
    heroTitle: 'مراقبت از پوست، با ظرافت',
    heroLede: 'محصولات مراقبتی دیوم؛ انتخابی نرم و ساده برای هر روز.',
    heroCta: 'دیدن محصولات',
    footerNote: 'دیوم — مراقبت از پوست',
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
    faNum: faNum,
    money: money
  };
})(window);