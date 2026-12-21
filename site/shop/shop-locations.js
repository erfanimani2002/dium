/* shop-locations.js — static Iranian provinces + major cities for the
   checkout. The city field is a text input with a datalist, so a city that is
   not listed can still be typed. Versioned static data (no build step). */
(function (root) {
  'use strict';

  /* Mirrors public.brand_name_key(text) in setup.sql: NFKC, lower case,
     Arabic yeh/kaf -> Persian, Persian/Arabic digits -> ASCII, and ZWNJ/ZWJ,
     tatweel, harakat and every kind of whitespace removed. */
  var AR_TO_FA = { '\u064A': '\u06CC', '\u0643': '\u06A9' };
  var DROP = /[\u200C\u200D\u0640\u064B-\u0652\u0670\u06D6-\u06ED\s\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;
  function nameKey(value) {
    var s = String(value == null ? '' : value).normalize('NFKC').toLowerCase();
    s = s.replace(/[\u064A\u0643]/g, function (ch) { return AR_TO_FA[ch]; });
    s = s.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, function (ch) {
      var c = ch.charCodeAt(0);
      return String(c <= 0x0669 ? c - 0x0660 : c - 0x06F0);
    });
    return s.replace(DROP, '');
  }
  function own(obj, key) { return !!obj && Object.prototype.hasOwnProperty.call(obj, key); }

  /* Allowed Alopeyk cities (Tehran province only). Mirrors
     public.alopeyk_cities(): absent/bad value falls back to ["تهران"], an
     explicit [] disables Alopeyk everywhere. */
  function alopeykCities(settings) {
    if (!own(settings, 'alopeyk_cities') || settings.alopeyk_cities == null) return ['تهران'];
    var raw = settings.alopeyk_cities;
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw); } catch (e) { return ['تهران']; }
    }
    if (!Array.isArray(raw)) return ['تهران'];
    return raw.filter(function (x) { return typeof x === 'string' && x.trim(); })
      .map(function (x) { return x.trim(); });
  }
  function hasShippingSetting(settings) { return own(settings, 'alopeyk_cities'); }
  function alopeykAvailable(province, city, settings) {
    var pk = nameKey(province);
    var ck = nameKey(city);
    if (pk !== nameKey('تهران') || !ck) return false;
    return alopeykCities(settings).some(function (c) { return nameKey(c) === ck; });
  }

  root.ShopLocations = {
    provinces: [
      { name: 'تهران', cities: ['تهران', 'اسلامشهر', 'شهریار', 'قدس', 'ملارد', 'پاکدشت', 'ورامین', 'رباط‌کریم', 'پردیس', 'دماوند', 'فیروزکوه', 'شمیرانات'] },
      { name: 'البرز', cities: ['کرج', 'فردیس', 'نظرآباد', 'هشتگرد', 'اشتهارد', 'طالقان', 'چهارباغ'] },
      { name: 'اصفهان', cities: ['اصفهان', 'کاشان', 'خمینی‌شهر', 'نجف‌آباد', 'شهرضا', 'شاهین‌شهر', 'فولادشهر'] },
      { name: 'فارس', cities: ['شیراز', 'مرودشت', 'کازرون', 'جهرم', 'فسا', 'داراب', 'لار'] },
      { name: 'خراسان رضوی', cities: ['مشهد', 'نیشابور', 'سبزوار', 'تربت حیدریه', 'قوچان', 'کاشمر', 'تربت جام'] },
      { name: 'آذربایجان شرقی', cities: ['تبریز', 'مراغه', 'مرند', 'اهر', 'میانه', 'بناب'] },
      { name: 'آذربایجان غربی', cities: ['ارومیه', 'خوی', 'میاندوآب', 'بوکان', 'مهاباد', 'سلماس'] },
      { name: 'خوزستان', cities: ['اهواز', 'دزفول', 'آبادان', 'خرمشهر', 'بهبهان', 'ماهشهر', 'شوش'] },
      { name: 'گیلان', cities: ['رشت', 'انزلی', 'لاهیجان', 'آستارا', 'تالش', 'رودسر'] },
      { name: 'مازندران', cities: ['ساری', 'بابل', 'آمل', 'قائم‌شهر', 'نوشهر', 'چالوس', 'تنکابن'] },
      { name: 'کرمان', cities: ['کرمان', 'رفسنجان', 'سیرجان', 'بم', 'جیرفت', 'زرند'] },
      { name: 'آذربایجان شرقی (جنوب)', cities: ['مراغه'] },
      { name: 'قم', cities: ['قم'] },
      { name: 'قزوین', cities: ['قزوین', 'الوند', 'تاکستان', 'آبیک'] },
      { name: 'مرکزی', cities: ['اراک', 'ساوه', 'خمین', 'محلات'] },
      { name: 'همدان', cities: ['همدان', 'ملایر', 'نهاوند', 'تویسرکان'] },
      { name: 'کرمانشاه', cities: ['کرمانشاه', 'اسلام‌آباد غرب', 'هرسین', 'سنقر'] },
      { name: 'گلستان', cities: ['گرگان', 'گنبد کاووس', 'علی‌آباد', 'بندر ترکمن'] },
      { name: 'یزد', cities: ['یزد', 'میبد', 'اردکان', 'بافق'] },
      { name: 'اردبیل', cities: ['اردبیل', 'پارس‌آباد', 'خلخال', 'مشگین‌شهر'] },
      { name: 'بوشهر', cities: ['بوشهر', 'برازجان', 'گناوه', 'کنگان'] },
      { name: 'هرمزگان', cities: ['بندرعباس', 'میناب', 'قشم', 'بندر لنگه', 'کیش'] },
      { name: 'سیستان و بلوچستان', cities: ['زاهدان', 'زابل', 'چابهار', 'ایرانشهر'] },
      { name: 'کردستان', cities: ['سنندج', 'سقز', 'مریوان', 'بانه'] },
      { name: 'لرستان', cities: ['خرم‌آباد', 'بروجرد', 'دورود', 'الیگودرز'] },
      { name: 'زنجان', cities: ['زنجان', 'ابهر', 'خدابنده'] },
      { name: 'چهارمحال و بختیاری', cities: ['شهرکرد', 'بروجرد', 'فارسان'] },
      { name: 'سمنان', cities: ['سمنان', 'شاهرود', 'گرمسار'] },
      { name: 'خراسان شمالی', cities: ['بجنورد', 'شیروان', 'اسفراین'] },
      { name: 'خراسان جنوبی', cities: ['بیرجند', 'قائن', 'فردوس'] },
      { name: 'کهگیلویه و بویراحمد', cities: ['یاسوج', 'دوگنبدان'] },
      { name: 'ایلام', cities: ['ایلام', 'دهلران', 'آبدانان'] }
    ],
    nameKey: nameKey,
    hasShippingSetting: hasShippingSetting,
    alopeykCities: alopeykCities,
    alopeykAvailable: alopeykAvailable
  };
})(window);