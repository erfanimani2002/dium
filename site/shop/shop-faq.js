/* shop-faq.js — single source of truth for the storefront FAQ.
   Both the home accordion (first 6 items) and /faq read the same list, built
   from window.ShopConfig so shipping/return/refund numbers stay in sync.
   Answers use only facts already published on the storefront trust pages. */
(function (root, doc) {
  'use strict';

  function cfg() { return root.ShopConfig || {}; }
  function isSsrPage() {
    return !!(doc.documentElement && doc.documentElement.getAttribute &&
      doc.documentElement.getAttribute('data-ssr'));
  }
  function faNum(v) {
    if (root.ShopI18n && typeof root.ShopI18n.faNum === 'function') return root.ShopI18n.faNum(v);
    var fa = '۰۱۲۳۴۵۶۷۸۹';
    return String(v == null ? '' : v).replace(/[0-9]/g, function (d) { return fa[Number(d)]; });
  }
  function esc(s) {
    if (root.ShopUI && typeof root.ShopUI.esc === 'function') return root.ShopUI.esc(s);
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function svg(name) {
    return root.ShopIcons && typeof root.ShopIcons.svg === 'function' ? root.ShopIcons.svg(name) : '';
  }
  function phoneText(c) {
    return (c.phones || []).map(function (p) {
      return (p.label ? p.label + ' ' : '') + (p.display || '');
    }).filter(Boolean).join('، ');
  }

  function buildItems(c) {
    c = c || {};
    var shippingDays = c.shippingDays || '۳ تا ۵ روز کاری';
    var returnDays = faNum(c.returnDays == null ? 7 : c.returnDays);
    var refundDays = faNum(c.refundDays == null ? 3 : c.refundDays);
    var hold = faNum(c.paymentHoldMinutes == null ? 30 : c.paymentHoldMinutes);
    var preorder = faNum(c.preorderExtraDays == null ? 2 : c.preorderExtraDays);
    var phones = phoneText(c);
    var days = c.days || '';
    var hours = c.hours || '';
    var instagram = c.instagram || '';
    return [
      {
        id: 'shipping',
        q: 'ارسال سفارش چطور انجام می‌شود و چقدر طول می‌کشد؟',
        a: 'سفارش‌ها با پست پیشتاز ارسال می‌شوند و زمان تحویل حدود ' + shippingDays +
          ' از لحظهٔ تأیید پرداخت است. هزینهٔ ارسال پستی پیش از پرداخت در صفحهٔ سبد خرید و مرحلهٔ پرداخت نمایش داده می‌شود و به مبلغ سفارش افزوده می‌شود. ' +
          'برای تهران امکان ارسال با الوپیک نیز وجود دارد؛ هزینهٔ ارسال الوپیک را هنگام تحویل به پیک پرداخت می‌کنید (پس‌کرایه) و این هزینه به مبلغ قابل پرداخت سفارش اضافه نمی‌شود.'
      },
      {
        id: 'payment',
        q: 'روش پرداخت چیست و چطور رسید را ثبت کنم؟',
        a: 'پرداخت فقط به صورت کارت‌به‌کارت انجام می‌شود. پس از ثبت سفارش، اطلاعات کارت بانکی و بخش ثبت رسید نمایش داده می‌شود؛ ' +
          'مبلغ سفارش را واریز کنید و سپس متن رسید (شمارهٔ پیگیری یا چهار رقم آخر کارت) یا تصویر رسید را ثبت کنید. ' +
          'پرداخت پس از بررسی و تأیید رسید توسط فروشگاه تأیید می‌شود.'
      },
      {
        id: 'hold',
        q: 'چقدر برای پرداخت و ثبت رسید فرصت دارم؟',
        a: 'مهلت واریز مبلغ و ثبت رسید ' + hold + ' دقیقه پس از ثبت سفارش است. اگر در این مدت پرداخت و رسید ثبت نشود، ' +
          'سفارش به‌طور خودکار لغو می‌شود و موجودی کالاها آزاد می‌شود. ' +
          'در صورت رد رسید توسط فروشگاه، امکان ثبت رسید جدید وجود دارد و پرداخت پس از بررسی و تأیید رسید جدید تأیید می‌شود.'
      },
      {
        id: 'cancel',
        q: 'می‌توانم سفارش را لغو کنم؟',
        a: 'بله، لغو سفارش پیش از ارسال رایگان است و مبلغ سفارش به‌طور کامل بازگردانده می‌شود. ' +
          'برای لغو، از طریق تلفن یا دایرکت اینستاگرام و با ذکر شمارهٔ سفارش با ما تماس بگیرید.'
      },
      {
        id: 'returns',
        q: 'شرایط بازگشت کالا و انصراف از خرید چیست؟',
        a: 'مهلت انصراف از خرید ' + returnDays + ' روز کاری از تاریخ تحویل کالا است. بازگشت کالا در این مهلت پذیرفته می‌شود به شرطی که کالا استفاده نشده باشد، ' +
          'بسته‌بندی یا پلمب اصلی آن سالم باشد و کالا همراه با فاکتور بازگردانده شود. ' +
          'محصولات آرایشی و بهداشتی بازشده یا استفاده‌شده به دلیل رعایت مسائل بهداشتی قابل بازگشت نیستند، مگر اینکه معیوب یا اشتباه ارسال شده باشند. ' +
          'اگر در این مهلت و با رعایت شرایط بالا از خرید منصرف شوید، هزینهٔ ارسال مرجوعی با خود شماست.'
      },
      {
        id: 'defect',
        q: 'اگر کالا معیوب، اشتباه یا در حین حمل آسیب‌دیده باشد چه کنم؟',
        a: 'اگر کالا معیوب، اشتباه یا در حین حمل آسیب‌دیده باشد، باید تا ' + returnDays + ' روز کاری از تاریخ تحویل به فروشگاه اطلاع دهید. ' +
          'در این حالت هزینهٔ ارسال مرجوعی با فروشگاه است و کالا تعویض یا مبلغ آن بازگردانده می‌شود. ' +
          'برای ثبت درخواست، از طریق تلفن یا دایرکت اینستاگرام با ذکر شمارهٔ سفارش با ما تماس بگیرید.'
      },
      {
        id: 'refund',
        q: 'بازپرداخت چقدر طول می‌کشد و به کدام حساب واریز می‌شود؟',
        a: 'بازپرداخت ظرف ' + refundDays + ' روز کاری پس از دریافت و بررسی کالای مرجوعی، به همان کارت یا حسابی انجام می‌شود که مبلغ پرداخت از آن آمده است.'
      },
      {
        id: 'tracking',
        q: 'وضعیت سفارشم را از کجا پیگیری کنم؟',
        a: 'برای مشاهدهٔ وضعیت سفارش و پرداخت، به صفحهٔ پیگیری سفارش در /track یا /order بروید و نام و شمارهٔ موبایلی را که سفارش با آن ثبت شده است وارد کنید. ' +
          'پس از ثبت سفارش، صفحهٔ سفارش با کد سفارش نیز نمایش داده می‌شود.'
      },
      {
        id: 'preorder',
        q: 'کالای پیش‌فروش یعنی چه و چقدر به زمان ارسال اضافه می‌شود؟',
        a: 'برخی کالاها ممکن است در حال حاضر در انبار موجود نباشند و به صورت پیش‌فروش عرضه شوند. ' +
          'اگر تعدادی از کالاهای سبد خرید شما بیشتر از موجودی واقعی انبار باشد، پیش از پرداخت و تأیید نهایی سفارش، کالاهای نیازمند تأمین به شما نمایش داده می‌شود ' +
          'و برای تأمین آن‌ها تا ' + preorder + ' روز کاری به زمان ارسال اضافه می‌شود.'
      },
      {
        id: 'contact',
        q: 'چطور با فروشگاه تماس بگیرم؟',
        a: 'می‌توانید از راه‌های تماس در صفحهٔ تماس با ما (/contact) استفاده کنید' +
          (phones ? ': ' + phones : '') + '. ' +
          'ساعات پاسخ‌دهی ' + days + '، ' + hours + ' است' +
          (instagram ? ' و در اینستاگرام (' + instagram + ') هم می‌توانید پیام دهید.' : '.')
      }
    ];
  }

  function items() { return buildItems(cfg()); }

  function itemHtml(item) {
    return '<details class="shop-faq__item" data-faq-item="' + esc(item.id) + '">' +
      '<summary class="shop-faq__q">' +
        '<span class="shop-faq__q-text">' + esc(item.q) + '</span>' +
        '<span class="shop-faq__chevron" aria-hidden="true">' + svg('chevron-down') + '</span>' +
      '</summary>' +
      '<div class="shop-faq__a"><p>' + esc(item.a) + '</p></div>' +
    '</details>';
  }
  function accordionHtml(list) {
    return '<div class="shop-faq">' + (list || []).map(itemHtml).join('') + '</div>';
  }

  function jsonLd(list) {
    var all = list || items();
    return {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: all.map(function (x) {
        return {
          '@type': 'Question',
          name: x.q,
          acceptedAnswer: { '@type': 'Answer', text: x.a }
        };
      })
    };
  }

  function mountHome() {
    var section = doc.getElementById ? doc.getElementById('home-faq') : null;
    var host = doc.getElementById ? doc.getElementById('home-faq-list') : null;
    if (!host) return false;
    if (isSsrPage() && host.firstElementChild) {
      if (section) section.hidden = false;
      return true;
    }
    var all = items();
    if (!all.length) {
      if (section) section.hidden = true;
      host.innerHTML = '';
      return false;
    }
    host.innerHTML = accordionHtml(all.slice(0, 6)) +
      '<div class="shop-home-more"><a class="btn btn--secondary shop-home-more__btn" href="/faq">مشاهده همه سوالات</a></div>';
    if (section) section.hidden = false;
    return true;
  }

  function mountPage() {
    var host = doc.getElementById ? doc.getElementById('faq-list') : null;
    if (!host) return false;
    if (isSsrPage() && host.firstElementChild) return true;
    var all = items();
    host.innerHTML = accordionHtml(all);
    if (root.ShopUI && typeof root.ShopUI.jsonLd === 'function') root.ShopUI.jsonLd('ld-faq', jsonLd(all));
    return true;
  }

  root.ShopFaq = {
    buildItems: buildItems,
    items: items,
    accordionHtml: accordionHtml,
    itemHtml: itemHtml,
    jsonLd: jsonLd,
    mountHome: mountHome,
    mountPage: mountPage
  };

  function boot() {
    if (doc.getElementById && doc.getElementById('faq-list')) mountPage();
    else if (doc.getElementById && doc.getElementById('home-faq-list')) mountHome();
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);
