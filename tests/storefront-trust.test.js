// tests/storefront-trust.test.js — trust & legal pages (e-Namad):
// single source of truth (shop-config.js), shared footer, four legal shells,
// sitemap/robots wiring, e-Namad sanitizer and hard-coded contact checks.
// Run with: node tests/storefront-trust.test.js
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var cp = require('child_process');

var passed = 0;
function eq(label, actual, expected) {
  assert.deepStrictEqual(actual, expected, label + ' — got ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(expected));
  passed++;
  console.log('  PASS  ' + label);
}
function ok(label, value) { eq(label, !!value, true); }

var rootDir = path.resolve(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(rootDir, rel), 'utf8'); }
function walk(dir, out) {
  out = out || [];
  fs.readdirSync(dir).forEach(function (name) {
    var p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  });
  return out;
}
function stripFooter(html) {
  return html.replace(/<!-- shop-footer:start -->[\s\S]*?<!-- shop-footer:end -->/g, '');
}
function footerBlock(html) {
  var m = /<!-- shop-footer:start -->([\s\S]*?)<!-- shop-footer:end -->/.exec(html);
  return m ? m[1] : '';
}

/* ------------------------------------------------------- single source */
var sandbox = { window: {} };
sandbox.window = sandbox;
vm.runInNewContext(read('site/shop/shop-config.js'), sandbox, { filename: 'shop-config.js' });
var CFG = sandbox.ShopConfig;

ok('ShopConfig exists', CFG && typeof CFG === 'object');
eq('brand', CFG.brand, 'دیوم');
eq('business name', CFG.businessName, 'فروشگاه اینترنتی دیوم');
eq('owner name', CFG.ownerName, 'عرفان ایمانی');
eq('address', CFG.address, 'تهران، پرند، سعدی شمالی، مولانا، بلوک ۴۰۵');
eq('postal code', CFG.postalCode, '۳۷۶۳۶۴۳۸۲۳');
eq('postal code (Latin)', CFG.postalCodeLatin, '3763643823');
ok('phones array has both numbers', Array.isArray(CFG.phones) && CFG.phones.length === 2);
eq('landline display', CFG.phones[0].display, '۰۲۱-۵۶۸۹۹۶۴۸');
eq('landline tel link', CFG.phones[0].tel, '+982156899648');
eq('mobile display', CFG.phones[1].display, '۰۹۹۱۲۳۰۱۵۸۰');
eq('mobile tel link', CFG.phones[1].tel, '+989912301580');
eq('days', CFG.days, 'شنبه تا پنجشنبه');
eq('hours', CFG.hours, '۹ صبح تا ۷ عصر');
eq('instagram', CFG.instagram, 'diumgirl');
eq('instagram profile', CFG.instagramUrl, 'https://instagram.com/diumgirl');
eq('instagram DM', CFG.instagramDm, 'https://ig.me/m/diumgirl');
eq('shipping days', CFG.shippingDays, '۳ تا ۵ روز کاری');
eq('return days', CFG.returnDays, 7);
eq('refund days', CFG.refundDays, 3);
eq('payment hold minutes', CFG.paymentHoldMinutes, 30);
eq('pre-order extra days', CFG.preorderExtraDays, 2);
eq('enamadHtml starts empty', CFG.enamadHtml, '');
eq('complaintUrl starts empty', CFG.complaintUrl, '');

/* ------------------------------------------------------- footer renderer */
function loadFooter(extraConfig) {
  var sb = {
    window: {}, Intl: Intl, Date: Date,
    document: {
      readyState: 'loading',
      addEventListener: function () {},
      getElementById: function () { return null; },
      querySelector: function () { return null; },
      querySelectorAll: function () { return []; },
      documentElement: { classList: { toggle: function () {}, add: function () {}, remove: function () {} } },
      body: { classList: { contains: function () { return false; }, add: function () {} }, appendChild: function () {} },
      hidden: false
    },
    localStorage: { getItem: function () { return null; }, setItem: function () {} },
    location: { pathname: '/' }
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(read('site/shop/shop-i18n.js'), sb, { filename: 'shop-i18n.js' });
  vm.runInContext(read('site/shop/shop-config.js'), sb, { filename: 'shop-config.js' });
  if (extraConfig) {
    Object.keys(extraConfig).forEach(function (k) { sb.ShopConfig[k] = extraConfig[k]; });
  }
  vm.runInContext(read('site/shop/shop-chrome.js'), sb, { filename: 'shop-chrome.js' });
  return sb.ShopFooter;
}
var Footer = loadFooter();
var baseFooter = Footer.html(CFG);
ok('footer renders address from config', baseFooter.indexOf(CFG.address) >= 0);
ok('footer renders both phones from config', CFG.phones.every(function (p) {
  return baseFooter.indexOf(p.display) >= 0 && baseFooter.indexOf('href="tel:' + p.tel + '"') >= 0;
}));
ok('footer renders days + hours', baseFooter.indexOf(CFG.days) >= 0 && baseFooter.indexOf(CFG.hours) >= 0);
ok('footer renders Instagram', baseFooter.indexOf(CFG.instagramUrl) >= 0 && baseFooter.indexOf(CFG.instagramDm) >= 0);
ok('footer links: contact, terms, privacy, shipping-returns', ['/contact', '/terms', '/privacy', '/shipping-returns'].every(function (h) {
  return baseFooter.indexOf('href="' + h + '"') >= 0;
}));
ok('footer links: order, brands, categories', baseFooter.indexOf('href="/order"') >= 0 &&
  baseFooter.indexOf('href="/brands"') >= 0 && baseFooter.indexOf('href="/shop#shop-categories"') >= 0);
ok('footer has #enamad-slot, empty when config is empty', /<div id="enamad-slot"[^>]*><\/div>/.test(baseFooter));
ok('footer omits complaint link when complaintUrl is empty', baseFooter.indexOf('shop-footer__complaint') < 0 && baseFooter.indexOf('ثبت شکایت') < 0);
ok('footer never prints the owner name', baseFooter.indexOf(CFG.ownerName) < 0);

var complaintFooter = loadFooter({ complaintUrl: 'https://example.org/complaint' }).html(
  Object.assign({}, CFG, { complaintUrl: 'https://example.org/complaint' })
);
ok('complaint link appears when complaintUrl is set', complaintFooter.indexOf('shop-footer__complaint') >= 0 &&
  complaintFooter.indexOf('href="https://example.org/complaint"') >= 0 && complaintFooter.indexOf('ثبت شکایت') >= 0);
ok('unsafe complaint URL is dropped', loadFooter().html(Object.assign({}, CFG, { complaintUrl: 'javascript:alert(1)' })).indexOf('shop-footer__complaint') < 0);

/* e-Namad sanitizer */
var GOOD_SEAL = '<a referrerpolicy="origin" target="_blank" href="https://trustseal.enamad.ir/?id=1&amp;Code=abc">' +
  '<img referrerpolicy="origin" src="https://trustseal.enamad.ir/logo.aspx?id=1&amp;Code=abc" alt="اینماد" style="cursor:pointer" code="abc"></a>';
var clean = Footer.sanitizeEnamad(GOOD_SEAL);
ok('sanitizer accepts an <a> wrapping an <img>', /^<a /.test(clean) && /<img /.test(clean) && /<\/a>$/.test(clean));
ok('sanitizer keeps href + src and decodes/re-escapes entities', clean.indexOf('href="https://trustseal.enamad.ir/?id=1&amp;Code=abc"') >= 0 &&
  clean.indexOf('src="https://trustseal.enamad.ir/logo.aspx?id=1&amp;Code=abc"') >= 0);
ok('sanitizer adds rel=noopener on target=_blank', clean.indexOf('rel="noopener noreferrer"') >= 0);
ok('sanitizer strips style/code and scripts', clean.indexOf('style=') < 0 && clean.indexOf('code=') < 0 && clean.indexOf('<script') < 0);
eq('sanitizer rejects script wrapper', Footer.sanitizeEnamad('<script>alert(1)</script>'), '');
eq('sanitizer rejects nested extra markup', Footer.sanitizeEnamad('<a href="https://x.test"><img src="https://x.test/a.png"><span>x</span></a>'), '');
eq('sanitizer rejects javascript href', Footer.sanitizeEnamad('<a href="javascript:alert(1)"><img src="https://x.test/a.png" alt=""></a>'), '');
eq('sanitizer rejects data: image', Footer.sanitizeEnamad('<a href="https://x.test"><img src="data:image/svg+xml;base64,AAAA" alt=""></a>'), '');
eq('sanitizer rejects on* handler', Footer.sanitizeEnamad('<a href="https://x.test" onclick="alert(1)"><img src="https://x.test/a.png" alt=""></a>'), '');
var sealFooter = Footer.html(Object.assign({}, CFG, { enamadHtml: GOOD_SEAL }));
ok('footer renders sanitized enamadHtml inside #enamad-slot', /<div id="enamad-slot"[^>]*><a /.test(sealFooter) && sealFooter.indexOf('<script') < 0);

/* ------------------------------------------------------- shells */
var htmlFiles = walk(path.join(rootDir, 'site')).filter(function (p) { return p.endsWith('.html'); });
var shells = htmlFiles.filter(function (p) { return /class="[^"]*shop-body/.test(fs.readFileSync(p, 'utf8')); });
eq('16 storefront shells (11 + 4 trust pages + FAQ)', shells.length, 16);

var NEW_PAGES = [
  {
    path: '/contact', file: 'site/contact.html',
    title: 'تماس با ما | فروشگاه اینترنتی دیوم',
    description: 'راه‌های ارتباط با فروشگاه اینترنتی دیوم: تلفن ثابت، موبایل، اینستاگرام، نشانی، کد پستی و ساعات پاسخ‌دهی.'
  },
  {
    path: '/terms', file: 'site/terms.html',
    title: 'قوانین و مقررات | فروشگاه اینترنتی دیوم',
    description: 'قوانین و مقررات خرید از فروشگاه اینترنتی دیوم: ثبت سفارش، قیمت‌ها، هزینه‌ها، پرداخت کارت‌به‌کارت، مهلت پرداخت و پیگیری سفارش.'
  },
  {
    path: '/privacy', file: 'site/privacy.html',
    title: 'حریم خصوصی | فروشگاه اینترنتی دیوم',
    description: 'حریم خصوصی فروشگاه اینترنتی دیوم: اطلاعاتی که در خرید و پیگیری سفارش دریافت می‌شود، محل ذخیره‌سازی، اطلاعات مرورگر و درخواست حذف.'
  },
  {
    path: '/shipping-returns', file: 'site/shipping-returns.html',
    title: 'ارسال و بازگشت کالا | فروشگاه اینترنتی دیوم',
    description: 'شرایط ارسال با پست، زمان تحویل، هزینهٔ ارسال و شرایط انصراف و بازگشت کالا در فروشگاه اینترنتی دیوم.'
  },
  {
    path: '/faq', file: 'site/_shells/faq.html',
    title: 'سوالات متداول | فروشگاه اینترنتی دیوم',
    description: 'پاسخ پرسش‌های رایج دربارهٔ ارسال، پرداخت کارت‌به‌کارت، مهلت پرداخت، لغو سفارش، بازگشت کالا، بازپرداخت و پیگیری سفارش در فروشگاه اینترنتی دیوم.'
  }
];

var titles = {};
var descriptions = {};
NEW_PAGES.forEach(function (pg) {
  var html = read(pg.file);
  ok(pg.path + ': file exists and is a storefront shell', /<body class="shop-body"/.test(html));
  ok(pg.path + ': lang=fa dir=rtl light theme', /<html lang="fa" dir="rtl" data-theme="light">/.test(html));
  ok(pg.path + ': unique title', new RegExp('<title>' + pg.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '</title>').test(html));
  titles[pg.title] = (titles[pg.title] || 0) + 1;
  ok(pg.path + ': description matches', html.indexOf('<meta name="description" content="' + pg.description + '">') >= 0);
  descriptions[pg.description] = (descriptions[pg.description] || 0) + 1;
  ok(pg.path + ': canonical https://diumgirl.ir' + pg.path, html.indexOf('<link rel="canonical" href="https://diumgirl.ir' + pg.path + '">') >= 0);
  ok(pg.path + ': OG tags present', ['og:type', 'og:site_name', 'og:locale', 'og:title', 'og:description', 'og:image'].every(function (p) {
    return new RegExp('<meta property="' + p + '" content="[^"]+"').test(html);
  }));
  ok(pg.path + ': og:url matches canonical', html.indexOf('<meta property="og:url" content="https://diumgirl.ir' + pg.path + '">') >= 0);
  ok(pg.path + ': indexable (no noindex)', !/<meta name="robots" content="[^"]*noindex/i.test(html));
  eq(pg.path + ': exactly one h1', (html.match(/<h1[\s>]/g) || []).length, 1);
  ok(pg.path + ': has breadcrumb', /class="shop-breadcrumb"/.test(html) && html.indexOf('aria-current="page"') >= 0);
  ok(pg.path + ': has .shop-prose card', /class="shop-prose"/.test(html));
  ok(pg.path + ': shared header/footer shells', html.indexOf('id="shop-header"') >= 0 && html.indexOf('id="shop-footer"') >= 0);
  ok(pg.path + ': loads shop-config.js before shop-chrome.js', (function () {
    var a = html.indexOf('/shop/shop-config.js'), b = html.indexOf('/shop/shop-chrome.js');
    return a >= 0 && b > a;
  })());
  ok(pg.path + ': nav/drawer keep about as data-soon and link FAQ to /faq',
    (html.match(/href="#shop-notice" data-soon>دربارهٔ دیوم<\/a>/g) || []).length >= 2 &&
    (html.match(/href="\/faq">سوالات متداول<\/a>/g) || []).length >= 2 &&
    html.indexOf('data-soon>سوالات متداول') < 0);
  ok(pg.path + ': drawer has the four legal links', ['/contact', '/terms', '/privacy', '/shipping-returns'].every(function (h) {
    return new RegExp('href="' + h + '"').test(html);
  }));
});
eq('five unique titles', Object.keys(titles).length, 5);
eq('five unique descriptions', Object.keys(descriptions).length, 5);

/* .shop-prose CSS contract */
var shopCss = read('site/shop/shop.css');
var screensAt = shopCss.indexOf('@layer screens');
var proseCss = shopCss.slice(shopCss.indexOf('.shop-prose {', screensAt));
ok('.shop-prose rule lives in @layer screens', screensAt >= 0 && shopCss.indexOf('.shop-prose {', screensAt) > screensAt);
ok('.shop-prose max width ~68ch', /\.shop-prose\s*\{[\s\S]*?max-inline-size:\s*68ch/.test(shopCss));
ok('.shop-prose line-height >= 1.9', /\.shop-prose\s*\{[\s\S]*?line-height:\s*(1\.9|[2-9](\.\d+)?)/.test(shopCss));
ok('.shop-prose uses solid surface card + brand tokens only', /\.shop-prose\s*\{[\s\S]*?background:\s*var\(--surface\)[\s\S]*?border:\s*1px solid var\(--line\)/.test(shopCss) &&
  !/#[0-9a-fA-F]{3,8}\b/.test(proseCss.split('/*')[0] || ''));
ok('.shop-prose headings are anchored (scroll-margin)', /\.shop-prose h2,\s*\.shop-prose h3\s*\{[\s\S]*?scroll-margin-top:/.test(shopCss));
ok('mobile footer is stacked, desktop is columns', /\.shop-footer__grid\s*\{[\s\S]*?grid-template-columns:\s*1fr;/.test(shopCss) &&
  /@media \(min-width: 900px\)\s*\{[\s\S]*?\.shop-footer__grid\s*\{[^}]*grid-template-columns:/.test(shopCss) &&
  /grid-template-areas:\s*"brand shop help contact"/.test(shopCss));
ok('mobile footer redesign: contact cards, 44px link rows, trust row and safe-area padding', /\.shop-footer__contact-card\s*\{[\s\S]*?min-block-size:\s*52px/.test(shopCss) &&
  /\.shop-footer__links-list\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/.test(shopCss) &&
  /\.shop-footer \.shop-footer__links-list a\s*\{[\s\S]*?min-height:\s*44px/.test(shopCss) &&
  /padding-block-end:\s*env\(safe-area-inset-bottom\)/.test(shopCss) &&
  /\.shop-footer__dm\s*\{[\s\S]*?min-block-size:\s*44px/.test(shopCss));
ok('footer trust row + enamad slot styles exist', /\.shop-footer__trust\s*\{/.test(shopCss) && /\.shop-footer__enamad:empty\s*\{\s*display:\s*none;\s*\}/.test(shopCss) &&
  /\.shop-footer \.shop-footer__trust\s*\{[\s\S]*?flex-direction:\s*column/.test(shopCss));

/* ------------------------------------------------------- page content */
var contact = read('site/contact.html');
ok('contact: both phones as tel: links', CFG.phones.every(function (p) {
  return contact.indexOf('href="tel:' + p.tel + '"') >= 0 && contact.indexOf(p.display) >= 0;
}));
ok('contact: address + postal code', contact.indexOf(CFG.address) >= 0 && contact.indexOf(CFG.postalCode) >= 0);
ok('contact: days + hours', contact.indexOf(CFG.days) >= 0 && contact.indexOf(CFG.hours) >= 0);
ok('contact: Instagram profile + DM button', contact.indexOf(CFG.instagramUrl) >= 0 && contact.indexOf(CFG.instagramDm) >= 0);
ok('contact: no map embed and no contact form', contact.indexOf('<iframe') < 0 && contact.indexOf('<map') < 0 &&
  !/<form/.test((/<main[\s\S]*?<\/main>/.exec(contact) || [''])[0]));
ok('contact: no e-mail address shown', !/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(contact));
var contactLd = (function () {
  var m = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(contact);
  return m ? JSON.parse(m[1]) : null;
})();
ok('contact: JSON-LD LocalBusiness', !!contactLd && contactLd['@type'] === 'LocalBusiness' && contactLd.name === CFG.businessName);
ok('contact: JSON-LD telephone is the landline', contactLd && contactLd.telephone === CFG.phones[0].tel);
ok('contact: JSON-LD PostalAddress matches config', contactLd && contactLd.address && contactLd.address['@type'] === 'PostalAddress' &&
  contactLd.address.streetAddress === CFG.address && contactLd.address.postalCode === CFG.postalCodeLatin);
ok('contact: JSON-LD opening hours Sat–Thu 09:00–19:00', contactLd && Array.isArray(contactLd.openingHoursSpecification) &&
  contactLd.openingHoursSpecification.some(function (h) {
    return h.opens === '09:00' && h.closes === '19:00' &&
      ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'].every(function (d) { return (h.dayOfWeek || []).indexOf(d) >= 0; });
  }));
ok('contact: JSON-LD sameAs Instagram', contactLd && Array.isArray(contactLd.sameAs) && contactLd.sameAs.indexOf(CFG.instagramUrl) >= 0);
ok('contact: seller block (business + owner + address + postal)', /مشخصات فروشنده/.test(contact) &&
  contact.indexOf(CFG.businessName) >= 0 && contact.indexOf(CFG.ownerName) >= 0);
ok('contact: seller block is a .shop-prose section', /<section class="shop-prose" id="seller"/.test(contact));

var terms = read('site/terms.html');
ok('terms: ordering flow + prices in toman', /مراحل ثبت سفارش/.test(terms) && /به تومان/.test(terms) && /کارت‌به‌کارت/.test(terms));
ok('terms: post fee shown before payment', /هزینهٔ ارسال پستی پیش از پرداخت/.test(terms));
ok('terms: 30-minute payment hold + expiry behaviour', /۳۰ دقیقه/.test(terms) && /لغو/.test(terms));
ok('terms: links to shipping-returns and contact', terms.indexOf('href="/shipping-returns"') >= 0 && terms.indexOf('href="/contact"') >= 0);
ok('terms: seller block', /مشخصات فروشنده/.test(terms) && terms.indexOf(CFG.ownerName) >= 0 &&
  terms.indexOf(CFG.address) >= 0 && terms.indexOf(CFG.postalCode) >= 0);

var privacy = read('site/privacy.html');
ok('privacy: checkout fields listed', /نام و نام خانوادگی/.test(privacy) && /کد پستی/.test(privacy) && /استان/.test(privacy));
ok('privacy: localStorage keys named', privacy.indexOf('dium-shop-cart') >= 0 && privacy.indexOf('dium-shop-wishlist') >= 0 &&
  /localStorage/.test(privacy));
ok('privacy: sessionStorage keys named', privacy.indexOf('dium-checkout') >= 0 && privacy.indexOf('dium-order-phone') >= 0 &&
  /sessionStorage/.test(privacy));
ok('privacy: database storage named', /Supabase/.test(privacy) && /پایگاه‌داده/.test(privacy));
ok('privacy: no ad/analytics trackers statement', /هیچ ابزار ردیابی تبلیغاتی یا آمارگیری/.test(privacy));
ok('privacy: deletion via contact page', /حذف/.test(privacy) && privacy.indexOf('href="/contact"') >= 0);

var returns = read('site/shipping-returns.html');
ok('returns: post shipping + 3-5 working days from payment confirmation', /با پست/.test(returns) &&
  returns.indexOf(CFG.shippingDays) >= 0 && /از لحظهٔ تأیید پرداخت/.test(returns));
ok('returns: factual Alopeyk Tehran pay-on-delivery line', /الوپیک/.test(returns) &&
  /برای تهران/.test(returns) && /پس‌کرایه/.test(returns) && /هنگام تحویل به پیک/.test(returns));
ok('returns: 7 working days withdrawal + 3 working days refund', /۷ روز کاری/.test(returns) && /۳ روز کاری/.test(returns));
ok('returns: unused + packaging/seal + invoice condition', /استفاده نشده/.test(returns) && /پلمب/.test(returns) && /فاکتور/.test(returns));
ok('returns: hygiene exception + defective/wrong/damaged transit', /بهداشتی/.test(returns) && /معیوب/.test(returns) &&
  /اشتباه/.test(returns) && /آسیب‌دیده/.test(returns));
ok('returns: who pays return shipping + free pre-ship cancel', /هزینهٔ ارسال مرجوعی با فروشگاه/.test(returns) &&
  /هزینهٔ ارسال مرجوعی با خود مشتری/.test(returns) && /پیش از ارسال رایگان/.test(returns));
ok('returns: refund to same card/account + request by phone/Instagram DM with order number', /همان کارت یا حساب/.test(returns) &&
  /تلفن یا دایرکت اینستاگرام/.test(returns) && /شمارهٔ سفارش/.test(returns));

/* ------------------------------------------------------- footer + links */
var REQUIRED_LINKS = ['/contact', '/faq', '/terms', '/privacy', '/shipping-returns', '/order', '/brands', '/shop#shop-categories'];
shells.forEach(function (file) {
  var rel = path.relative(rootDir, file).replace(/\\/g, '/');
  var html = fs.readFileSync(file, 'utf8');
  ok(rel + ': has footer markers', /<!-- shop-footer:start -->/.test(html) && /<!-- shop-footer:end -->/.test(html));
  var fb = footerBlock(html);
  ok(rel + ': static footer links', REQUIRED_LINKS.every(function (h) { return fb.indexOf('href="' + h + '"') >= 0; }));
  ok(rel + ': static footer contact block', fb.indexOf(CFG.address) >= 0 && CFG.phones.every(function (p) {
    return fb.indexOf(p.display) >= 0 && fb.indexOf('href="tel:' + p.tel + '"') >= 0;
  }) && fb.indexOf(CFG.days) >= 0 && fb.indexOf(CFG.hours) >= 0 && fb.indexOf(CFG.instagramUrl) >= 0);
  ok(rel + ': static footer has #enamad-slot', /<div id="enamad-slot"/.test(fb));
  ok(rel + ': loads shop-config.js', html.indexOf('/shop/shop-config.js') >= 0);
});
var footerTargets = {
  '/contact': 'site/contact.html',
  '/faq': 'site/_shells/faq.html',
  '/terms': 'site/terms.html',
  '/privacy': 'site/privacy.html',
  '/shipping-returns': 'site/shipping-returns.html',
  '/order': 'site/order.html',
  '/brands': 'site/_shells/brands.html',
  '/shop#shop-categories': 'site/_shells/shop.html'
};
Object.keys(footerTargets).forEach(function (href) {
  var file = footerTargets[href];
  ok('footer link target exists: ' + href, fs.existsSync(path.join(rootDir, file)));
  var html = read(file);
  var pathOnly = href.split('#')[0];
  ok('footer link target canonical: ' + href, html.indexOf('<link rel="canonical" href="https://diumgirl.ir' + pathOnly + '">') >= 0);
});
NEW_PAGES.forEach(function (pg) {
  var html = read(pg.file);
  eq('footer legal target exactly one h1: ' + pg.path, (html.match(/<h1[\s>]/g) || []).length, 1);
});

/* ------------------------------------- no hard-coded contact strings */
var contactStrings = [CFG.address, CFG.postalCode, CFG.postalCodeLatin, CFG.ownerName];
CFG.phones.forEach(function (p) {
  contactStrings.push(p.display, p.tel, p.tel.replace(/^\+/, ''));
});
var jsFiles = walk(path.join(rootDir, 'site', 'shop')).filter(function (p) { return p.endsWith('.js'); });
jsFiles.forEach(function (file) {
  if (path.basename(file) === 'shop-config.js') return;
  var src = fs.readFileSync(file, 'utf8');
  var rel = path.relative(rootDir, file).replace(/\\/g, '/');
  var hits = contactStrings.filter(function (s) { return s && src.indexOf(s) >= 0; });
  eq(rel + ': no hard-coded contact/owner strings', hits, []);
});
var legalBodies = { 'contact.html': true, 'terms.html': true };
htmlFiles.forEach(function (file) {
  var rel = path.relative(rootDir, file).replace(/\\/g, '/');
  var html = stripFooter(fs.readFileSync(file, 'utf8'));
  if (legalBodies[path.basename(file)]) return;
  var hits = contactStrings.filter(function (s) { return s && html.indexOf(s) >= 0; });
  eq(rel + ': no hard-coded contact/owner strings outside config/footer', hits, []);
});
var ownerFiles = [];
walk(path.join(rootDir, 'site')).filter(function (p) { return /\.(html|js)$/.test(p); }).forEach(function (file) {
  if (fs.readFileSync(file, 'utf8').indexOf(CFG.ownerName) >= 0) {
    ownerFiles.push(path.relative(rootDir, file).replace(/\\/g, '/'));
  }
});
eq('owner name appears only in shop-config.js + /contact + /terms', ownerFiles.sort(), ['site/contact.html', 'site/shop/shop-config.js', 'site/terms.html']);

/* ------------------------------------- sync tool + sitemap + robots */
var check = cp.spawnSync(process.execPath, [path.join(rootDir, 'tools', 'sync-shop-footer.mjs'), '--check'], { encoding: 'utf8' });
eq('static footer fallback in sync with shop-config.js', check.status, 0);
ok('sync check reports 16 shells', /16 shells/.test(check.stdout || ''));

var sitemap = read('supabase/functions/storefront-sitemap/index.ts') + '\n' + read('supabase/functions/_shared/sitemap.ts');
['/contact', '/faq', '/terms', '/privacy', '/shipping-returns'].forEach(function (p) {
  ok('sitemap source lists ' + p, sitemap.indexOf('${base}' + p + '`') >= 0);
});
ok('serve-site fallback sitemap lists /faq', read('tools/serve-site.mjs').indexOf("'/faq'") >= 0);
var robots = read('site/robots.txt');
ok('robots.txt allows the legal pages', /Allow: \//.test(robots) &&
  !/^Disallow:\s*\/(contact|terms|privacy|shipping-returns)/m.test(robots));
ok('robots.txt still blocks manager/track/transactional pages', ['/manager', '/track', '/cart', '/wishlist', '/checkout', '/order'].every(function (p) {
  return new RegExp('^Disallow: ' + p + '\\s*$', 'm').test(robots);
}));

/* ------------------------------------- checkout point-of-sale links */
var checkoutJs = read('site/shop/shop-checkout.js');
ok('checkout: summary shows goods + post fee + total', checkoutJs.indexOf('جمع کالاها') >= 0 &&
  checkoutJs.indexOf('هزینه ارسال (پست)') >= 0 && checkoutJs.indexOf('مبلغ قابل پرداخت') >= 0);
ok('checkout: terms modal opener + returns link next to the pay button', /class="shop-pay-links"[\s\S]*?data-terms-open[\s\S]*?href="\/shipping-returns"[\s\S]*?id="co-place"/.test(checkoutJs) &&
  checkoutJs.indexOf('href="/terms"') < 0);
ok('checkout: terms modal script loads before checkout', /<script src="\/shop\/shop-terms\.js"><\/script>\s*<script src="\/shop\/shop-checkout\.js">/.test(read('site/checkout.html')));
ok('checkout: existing hooks preserved', ['id="co-place"', 'id="co-terms"', 'id="co-back"'].every(function (id) { return checkoutJs.indexOf(id) >= 0; }));

console.log('\n' + passed + ' storefront trust checks passed');
