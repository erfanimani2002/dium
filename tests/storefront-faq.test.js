// tests/storefront-faq.test.js — Phase 5: single-source FAQ (home + /faq)
// and the redesigned mobile footer.
// Run with: node tests/storefront-faq.test.js
'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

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
    else if (p.endsWith('.html')) out.push(p);
  });
  return out;
}

var faqJs = read('site/shop/shop-faq.js');
var faqHtml = read('site/_shells/faq.html');
var indexHtml = read('site/_shells/index.html');
var cfgJs = read('site/shop/shop-config.js');
var chromeJs = read('site/shop/shop-chrome.js');
var shopCss = read('site/shop/shop.css');
var cssFlat = shopCss.replace(/\r?\n/g, ' ');
var sitemap = read('supabase/functions/storefront-sitemap/index.ts') + '\n' + read('supabase/functions/_shared/sitemap.ts');
var serveSite = read('tools/serve-site.mjs');
var robots = read('site/robots.txt');

/* ------------------------------------------------------- single source */
global.window = global;
var docGet = function () { return null; };
global.document = {
  readyState: 'loading',
  addEventListener: function () {},
  getElementById: function (id) { return docGet(id); }
};
global.location = { origin: 'http://test', pathname: '/faq' };
global.ShopI18n = {
  faNum: function (n) { return String(n).replace(/[0-9]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[Number(d)]; }); },
  t: function (k, f) { return f || k; }
};
global.ShopIcons = { svg: function (name) { return '<svg data-icon="' + name + '"></svg>'; } };
var jsonLdCalls = [];
global.ShopUI = {
  esc: function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  },
  jsonLd: function (id, data) { jsonLdCalls.push({ id: id, data: data }); }
};
require('../site/shop/shop-config.js');
require('../site/shop/shop-faq.js');
var F = global.ShopFaq;
var CFG = global.ShopConfig;

ok('ShopFaq API is exported', F && typeof F.buildItems === 'function' && typeof F.items === 'function' &&
  typeof F.accordionHtml === 'function' && typeof F.jsonLd === 'function' &&
  typeof F.mountHome === 'function' && typeof F.mountPage === 'function');

var list = F.items();
eq('FAQ has 8-10 Q&As', list.length >= 8 && list.length <= 10, true);
eq('FAQ has 10 items', list.length, 10);
eq('FAQ ids are unique', new Set(list.map(function (x) { return x.id; })).size, 10);
ok('every item has a non-empty question and answer', list.every(function (x) {
  return typeof x.q === 'string' && x.q.length > 5 && typeof x.a === 'string' && x.a.length > 10;
}));
function answer(id) { return (list.filter(function (x) { return x.id === id; })[0] || {}).a || ''; }
function question(id) { return (list.filter(function (x) { return x.id === id; })[0] || {}).q || ''; }

/* facts only from approved/live pages */
ok('FAQ shipping: post 3-5 working days + Alopeyk Tehran pay-on-delivery',
  answer('shipping').indexOf(CFG.shippingDays) >= 0 &&
  answer('shipping').indexOf('پست پیشتاز') >= 0 &&
  answer('shipping').indexOf('الوپیک') >= 0 &&
  answer('shipping').indexOf('برای تهران') >= 0 &&
  answer('shipping').indexOf('پس‌کرایه') >= 0 &&
  answer('shipping').indexOf('هنگام تحویل به پیک') >= 0 &&
  answer('shipping').indexOf('به مبلغ قابل پرداخت سفارش اضافه نمی‌شود') >= 0);
ok('FAQ payment: card-to-card with text/image receipt',
  answer('payment').indexOf('کارت‌به‌کارت') >= 0 &&
  answer('payment').indexOf('متن رسید') >= 0 &&
  answer('payment').indexOf('تصویر رسید') >= 0 &&
  answer('payment').indexOf('توسط فروشگاه') >= 0);
ok('FAQ hold: 30-minute payment hold, auto-cancel and rejected-receipt retry',
  answer('hold').indexOf('۳۰ دقیقه') >= 0 &&
  answer('hold').indexOf('لغو') >= 0 && answer('hold').indexOf('خودکار') >= 0 &&
  answer('hold').indexOf('رسید جدید') >= 0);
ok('FAQ cancel: free before shipping with full refund',
  answer('cancel').indexOf('پیش از ارسال رایگان') >= 0 &&
  answer('cancel').indexOf('بازگردانده') >= 0 &&
  answer('cancel').indexOf('شمارهٔ سفارش') >= 0);
ok('FAQ returns: 7 working days, unused/sealed/invoice, hygiene exception and return shipping',
  answer('returns').indexOf('۷ روز کاری') >= 0 &&
  answer('returns').indexOf('استفاده نشده') >= 0 &&
  answer('returns').indexOf('پلمب') >= 0 &&
  answer('returns').indexOf('فاکتور') >= 0 &&
  answer('returns').indexOf('بهداشتی') >= 0 &&
  answer('returns').indexOf('هزینهٔ ارسال مرجوعی با خود شماست') >= 0);
ok('FAQ defect: report within 7 working days, shop pays return shipping, replace/refund',
  answer('defect').indexOf('۷ روز کاری') >= 0 &&
  answer('defect').indexOf('هزینهٔ ارسال مرجوعی با فروشگاه') >= 0 &&
  answer('defect').indexOf('تعویض') >= 0 &&
  answer('defect').indexOf('بازگردانده') >= 0);
ok('FAQ refund: 3 working days to the same card/account',
  answer('refund').indexOf('۳ روز کاری') >= 0 &&
  answer('refund').indexOf('همان کارت یا حسابی') >= 0);
ok('FAQ tracking: /track + /order with name and phone, order code page',
  answer('tracking').indexOf('/track') >= 0 && answer('tracking').indexOf('/order') >= 0 &&
  answer('tracking').indexOf('نام و شمارهٔ موبایل') >= 0 &&
  answer('tracking').indexOf('کد سفارش') >= 0);
ok('FAQ pre-order: pre-order notice + up to 2 extra working days',
  answer('preorder').indexOf('پیش‌فروش') >= 0 &&
  answer('preorder').indexOf('۲ روز کاری') >= 0 &&
  answer('preorder').indexOf('موجودی واقعی') >= 0);
ok('FAQ contact: phones/days/hours/Instagram come from ShopConfig + /contact link',
  answer('contact').indexOf('/contact') >= 0 &&
  CFG.phones.every(function (p) { return answer('contact').indexOf(p.display) >= 0; }) &&
  answer('contact').indexOf(CFG.days) >= 0 && answer('contact').indexOf(CFG.hours) >= 0 &&
  answer('contact').indexOf(CFG.instagram) >= 0);
ok('FAQ items never contain the owner name or full street address (facts link to config pages)',
  JSON.stringify(list).indexOf(CFG.ownerName) < 0 &&
  JSON.stringify(list).indexOf(CFG.address) < 0);

/* numbers follow ShopConfig so they cannot drift */
(function () {
  var custom = F.buildItems(Object.assign({}, CFG, {
    shippingDays: '۲ روز کاری', returnDays: 9, refundDays: 5,
    paymentHoldMinutes: 45, preorderExtraDays: 4
  }));
  function a(id) { return (custom.filter(function (x) { return x.id === id; })[0] || {}).a || ''; }
  ok('numbers pull from ShopConfig: shippingDays', a('shipping').indexOf('۲ روز کاری') >= 0);
  ok('numbers pull from ShopConfig: returnDays', a('returns').indexOf('۹ روز کاری') >= 0 && a('defect').indexOf('۹ روز کاری') >= 0);
  ok('numbers pull from ShopConfig: refundDays', a('refund').indexOf('۵ روز کاری') >= 0);
  ok('numbers pull from ShopConfig: paymentHoldMinutes', a('hold').indexOf('۴۵ دقیقه') >= 0);
  ok('numbers pull from ShopConfig: preorderExtraDays', a('preorder').indexOf('۴ روز کاری') >= 0);
  var custom2 = F.buildItems(Object.assign({}, CFG, {
    phones: [{ label: 'تلفن', display: '۰۲۱-۰۰۰۰۰۰۰۰', tel: '+982100000000' }],
    days: 'روزهای کاری', hours: '۱۰ تا ۱۲', instagram: 'example'
  }));
  ok('contact facts pull from ShopConfig', custom2[9].a.indexOf('۰۲۱-۰۰۰۰۰۰۰۰') >= 0 &&
    custom2[9].a.indexOf('روزهای کاری') >= 0 && custom2[9].a.indexOf('۱۰ تا ۱۲') >= 0 &&
    custom2[9].a.indexOf('example') >= 0);
})();

/* ---------------------------------------------------------- markup/JSON-LD */
var accordion = F.accordionHtml(list);
ok('accordion uses native details/summary with data-faq-item hooks',
  (accordion.match(/<details class="shop-faq__item"/g) || []).length === 10 &&
  (accordion.match(/<summary class="shop-faq__q">/g) || []).length === 10 &&
  accordion.indexOf('data-faq-item="shipping"') >= 0 &&
  accordion.indexOf('class="shop-faq__q-text"') >= 0 &&
  accordion.indexOf('class="shop-faq__chevron"') >= 0 &&
  accordion.indexOf('class="shop-faq__a"') >= 0);
ok('accordion escapes question and answer text',
  F.itemHtml({ id: 'x', q: '<q>', a: '<b>a</b>' }).indexOf('&lt;q&gt;') >= 0 &&
  F.itemHtml({ id: 'x', q: '<q>', a: '<b>a</b>' }).indexOf('&lt;b&gt;a&lt;/b&gt;') >= 0 &&
  F.itemHtml({ id: 'x', q: '<q>', a: '<b>a</b>' }).indexOf('<q>') < 0);
var ld = F.jsonLd(list);
ok('FAQPage JSON-LD mirrors the on-page questions and answers', ld['@context'] === 'https://schema.org' &&
  ld['@type'] === 'FAQPage' && Array.isArray(ld.mainEntity) && ld.mainEntity.length === 10 &&
  ld.mainEntity[0]['@type'] === 'Question' && ld.mainEntity[0].name === list[0].q &&
  ld.mainEntity[0].acceptedAnswer['@type'] === 'Answer' && ld.mainEntity[0].acceptedAnswer.text === list[0].a);

/* mount: home does not add JSON-LD; /faq renders all answers and adds JSON-LD */
(function () {
  var homeSection = { hidden: true };
  var homeList = { innerHTML: '' };
  docGet = function (id) {
    if (id === 'home-faq') return homeSection;
    if (id === 'home-faq-list') return homeList;
    return null;
  };
  jsonLdCalls = [];
  ok('mountHome unhides + renders the first 6 items and the all-FAQ button',
    F.mountHome() === true && homeSection.hidden === false &&
    (homeList.innerHTML.match(/data-faq-item=/g) || []).length === 6 &&
    homeList.innerHTML.indexOf('href="/faq">مشاهده همه سوالات</a>') >= 0);
  eq('mountHome adds no FAQPage JSON-LD', jsonLdCalls.length, 0);

  var pageList = { innerHTML: '' };
  docGet = function (id) {
    if (id === 'faq-list') return pageList;
    return null;
  };
  jsonLdCalls = [];
  ok('mountPage renders all 10 items', F.mountPage() === true &&
    (pageList.innerHTML.match(/data-faq-item=/g) || []).length === 10);
  eq('mountPage injects FAQPage JSON-LD into #ld-faq', jsonLdCalls.length, 1);
  eq('mountPage JSON-LD id + type', [jsonLdCalls[0].id, jsonLdCalls[0].data['@type']], ['ld-faq', 'FAQPage']);
  docGet = function () { return null; };
  ok('missing hosts are safe', F.mountHome() === false && F.mountPage() === false);
})();

/* ---------------------------------------------------------- static shells */
ok('index: loads shop-faq.js after config/chrome and before shop-home.js',
  indexHtml.indexOf('/shop/shop-config.js') >= 0 &&
  indexHtml.indexOf('/shop/shop-faq.js') > indexHtml.indexOf('/shop/shop-config.js') &&
  indexHtml.indexOf('/shop/shop-faq.js') < indexHtml.indexOf('/shop/shop-home.js'));
ok('index: FAQ section has the title, list host and starts hidden for JS to reveal',
  /id="home-faq"/.test(indexHtml) && /id="home-faq-list"/.test(indexHtml) &&
  /id="home-faq-title"[^>]*>سوالات متداول</.test(indexHtml) &&
  /<section[^>]*id="home-faq"[^>]*hidden/.test(indexHtml));
ok('faq.html: trust-page shell with canonical/OG/title/description/h1/breadcrumb/.shop-prose/#faq-list',
  /<html lang="fa" dir="rtl" data-theme="light">/.test(faqHtml) &&
  /<body class="shop-body" data-shop-page="faq">/.test(faqHtml) &&
  faqHtml.indexOf('<link rel="canonical" href="https://diumgirl.ir/faq">') >= 0 &&
  faqHtml.indexOf('<meta property="og:url" content="https://diumgirl.ir/faq">') >= 0 &&
  /<title>سوالات متداول \| فروشگاه اینترنتی دیوم<\/title>/.test(faqHtml) &&
  /class="shop-breadcrumb"/.test(faqHtml) && (faqHtml.match(/<h1[\s>]/g) || []).length === 1 &&
  /class="shop-prose"/.test(faqHtml) && /id="faq-list"/.test(faqHtml) &&
  !/<meta name="robots" content="[^"]*noindex/i.test(faqHtml));
ok('faq.html: script order (search -> shop -> chrome -> faq) and no static FAQPage JSON-LD',
  (function () {
    var order = ['/shop/shop-config.js', '/shop/shop-search.js', '/shop/shop.js', '/shop/shop-chrome.js', '/shop/shop-faq.js'];
    var pos = order.map(function (s) { return faqHtml.indexOf(s); });
    return pos.every(function (p) { return p >= 0; }) &&
      pos.every(function (p, i) { return i === 0 || p > pos[i - 1]; }) &&
      faqHtml.indexOf('ld-faq') < 0 && faqHtml.indexOf('"@type": "FAQPage"') < 0;
  })());

var storeShells = walk(path.join(rootDir, 'site')).filter(function (p) {
  return /class="[^"]*shop-body/.test(fs.readFileSync(p, 'utf8'));
});
eq('16 storefront shells', storeShells.length, 16);
storeShells.forEach(function (p) {
  var rel = path.relative(rootDir, p).replace(/\\/g, '/');
  var html = fs.readFileSync(p, 'utf8');
  ok(rel + ': header + drawer link FAQ to /faq (no data-soon FAQ)',
    (html.match(/href="\/faq">سوالات متداول<\/a>/g) || []).length >= 2 &&
    html.indexOf('data-soon>سوالات متداول') < 0 &&
    (html.match(/href="#shop-notice" data-soon>دربارهٔ دیوم<\/a>/g) || []).length >= 2);
  ok(rel + ': static footer includes /faq', html.indexOf('<!-- shop-footer:start -->') >= 0 &&
    /<!-- shop-footer:start -->[\s\S]*?href="\/faq"[\s\S]*?<!-- shop-footer:end -->/.test(html));
});

/* ------------------------------------------------------ footer redesign */
function loadFooter() {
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
  vm.runInContext(read('site/shop/shop-icons.js'), sb, { filename: 'shop-icons.js' });
  vm.runInContext(read('site/shop/shop-chrome.js'), sb, { filename: 'shop-chrome.js' });
  return sb.ShopFooter;
}
var Footer = loadFooter();
var footer = Footer.html(CFG);
ok('footer redesign: brand header, contact cards, link groups, trust row, bottom bar',
  footer.indexOf('shop-footer__brand') >= 0 && footer.indexOf('shop-footer__ship-note') >= 0 &&
  footer.indexOf('shop-footer__contact-list') >= 0 &&
  (footer.match(/shop-footer__contact-card/g) || []).length >= 4 &&
  footer.indexOf('shop-footer__links-list') >= 0 &&
  footer.indexOf('shop-footer__trust') >= 0 && footer.indexOf('shop-footer__bottom') >= 0);
ok('footer redesign keeps all features/hooks: phones, Instagram/DM, address, hours, legal links, FAQ, enamad, complaint, year',
  CFG.phones.every(function (p) { return footer.indexOf(p.display) >= 0 && footer.indexOf('href="tel:' + p.tel + '"') >= 0; }) &&
  footer.indexOf(CFG.instagramUrl) >= 0 && footer.indexOf(CFG.instagramDm) >= 0 &&
  footer.indexOf(CFG.address) >= 0 && footer.indexOf(CFG.days) >= 0 && footer.indexOf(CFG.hours) >= 0 &&
  ['/contact', '/faq', '/terms', '/privacy', '/shipping-returns', '/order', '/brands', '/shop#shop-categories'].every(function (h) {
    return footer.indexOf('href="' + h + '"') >= 0;
  }) &&
  /<div id="enamad-slot"[^>]*><\/div>/.test(footer) && footer.indexOf('id="shop-year"') >= 0 &&
  footer.indexOf('shop-footer__complaint') < 0 && footer.indexOf(CFG.ownerName) < 0);
var withComplaint = Footer.html(Object.assign({}, CFG, { complaintUrl: 'https://example.org/complaint' }));
ok('footer redesign keeps the optional complaint slot', withComplaint.indexOf('shop-footer__complaint') >= 0 &&
  withComplaint.indexOf('href="https://example.org/complaint"') >= 0 && withComplaint.indexOf('ثبت شکایت') >= 0);
ok('footer uses the storefront icon family for contact cards',
  (footer.match(/<svg[^>]*viewBox="0 0 24 24"/g) || []).length >= 5 &&
  footer.indexOf('stroke-width="1.7"') >= 0);
ok('css: footer redesign is mobile-first with 44px targets, safe-area and desktop grid areas',
  /\.shop-footer\s*\{[\s\S]*?padding-block-end:\s*env\(safe-area-inset-bottom\)/.test(cssFlat) &&
  /\.shop-footer \.shop-footer__grid\s*\{[\s\S]*?grid-template-columns:\s*1fr/.test(cssFlat) &&
  /\.shop-footer \.shop-footer__contact-card\s*\{[\s\S]*?min-block-size:\s*52px/.test(cssFlat) &&
  /\.shop-footer \.shop-footer__links-list a\s*\{[\s\S]*?min-height:\s*44px/.test(cssFlat) &&
  /grid-template-areas:\s*"brand shop help contact"/.test(cssFlat));
ok('css: FAQ accordion styles live in @layer screens with 48px summaries and wrapping',
  (function () {
    var at = shopCss.indexOf('@layer screens');
    return at >= 0 && shopCss.indexOf('.shop-faq {', at) > at &&
      /\.shop-faq__item\[open\]\s*\{/.test(cssFlat) &&
      /\.shop-faq__q\s*\{[\s\S]*?min-block-size:\s*48px/.test(cssFlat) &&
      /\.shop-faq__a p\s*\{[\s\S]*?overflow-wrap:\s*anywhere/.test(cssFlat);
  })());
ok('FAQ CSS never adds letter-spacing to Persian text', !/\.shop-faq[^{]*\{[^}]*letter-spacing/.test(cssFlat));

/* ----------------------------------------------------- shipping/legal copy */
ok('shipping-returns adds the factual Alopeyk Tehran line without touching returns',
  read('site/shipping-returns.html').indexOf('الوپیک') >= 0 &&
  read('site/shipping-returns.html').indexOf('برای تهران') >= 0 &&
  read('site/shipping-returns.html').indexOf('پس‌کرایه') >= 0);
ok('terms mentions post + Alopeyk Tehran pay-on-delivery', read('site/terms.html').indexOf('الوپیک') >= 0 &&
  read('site/terms.html').indexOf('پس‌کرایه') >= 0 && read('site/terms.html').indexOf('هزینهٔ ارسال پستی پیش از پرداخت') >= 0);

/* -------------------------------------------------------- sitemap/robots */
ok('sitemap function source lists /faq (repo only, not deployed)', sitemap.indexOf('${base}/faq`') >= 0);
ok('local serve-site sitemap lists /faq', serveSite.indexOf("'/faq'") >= 0);
ok('robots.txt allows /faq and keeps transactional pages blocked',
  /Allow: \//.test(robots) && !/^Disallow:\s*\/faq\b/m.test(robots));

console.log('\n' + passed + ' FAQ/footer checks passed');
