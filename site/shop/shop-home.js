/* shop-home.js — the storefront landing at "/": categories, brands and the
   newest products. Data comes only from ShopDB (anon RPCs). */
(function (root, doc) {
  'use strict';
  function $(s, c) { return (c || doc).querySelector(s); }
  function esc(s) { return root.ShopUI.esc(s); }

  function renderCategories(cats) {
    var host = $('#home-categories');
    if (!host) return;
    host.innerHTML = cats && cats.length
      ? cats.map(function (c) {
          return '<a class="shop-cat" href="/category/' + encodeURIComponent(c.slug) + '">' +
            (c.image ? '<img src="' + esc(root.ShopDB.mediaUrl(c.image)) + '" alt="" width="120" height="120" loading="lazy">' : '') +
            '<span>' + esc(c.name) + '</span></a>';
        }).join('')
      : '<div class="shop-empty">دسته‌بندی‌ای ثبت نشده است.</div>';
  }

  function renderBrands(brands) {
    var host = $('#home-brands');
    if (!host) return;
    host.innerHTML = brands && brands.length
      ? brands.map(function (b) {
          return '<a class="shop-brand-chip" href="/brand/' + encodeURIComponent(b.slug) + '">' + esc(b.name) + '</a>';
        }).join('')
      : '<div class="shop-empty">برندی ثبت نشده است.</div>';
  }

  function renderProducts(items) {
    root.ShopUI.grid(items || [], $('#home-grid'));
  }

  function boot() {
    var host = $('#home-root');
    if (!host) return;

    var origin = root.location.origin;
    root.ShopUI.setMeta({
      title: 'دیوم | مراقبت از پوست',
      description: 'فروشگاه آنلاین دیوم؛ محصولات مراقبت از پوست، خرید آسان با ارسال پستی و پرداخت کارت‌به‌کارت.',
      canonical: origin + '/',
      image: origin + '/assets/logos/dium-tache-avatar.png'
    });
    root.ShopUI.jsonLd('ld-site', {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'دیوم',
      url: origin + '/',
      potentialAction: {
        '@type': 'SearchAction',
        target: origin + '/shop?q={search_term_string}',
        'query-input': 'required name=search_term_string'
      }
    });

    root.ShopUI.skeleton($('#home-grid'), 4);
    root.ShopDB.home().then(function (home) {
      renderCategories((home && home.categories) || []);
      renderBrands((home && home.brands) || []);
    }).catch(function (e) { console.error(e); });

    root.ShopDB.search({ p_sort: 'newest', p_limit: 8 }).then(function (r) {
      renderProducts((r && r.items) || []);
    }).catch(function (e) {
      root.ShopUI.error($('#home-grid'), 'دریافت محصولات ناموفق بود. اتصال را بررسی کنید.');
      console.error(e);
    });
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);