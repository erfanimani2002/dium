/* shop-brand.js — /brands, /brand/:slug and /category/:slug. */
(function (root, doc) {
  'use strict';
  function $(s, c) { return (c || doc).querySelector(s); }
  function esc(s) { return root.ShopUI.esc(s); }
  function slugFromPath() {
    var parts = root.location.pathname.replace(/\/+$/, '').split('/');
    return decodeURIComponent(parts[parts.length - 1] || '');
  }
  function notFoundHtml(msg) {
    return '<div class="shop-empty shop-empty--error">' + esc(msg || 'موردی پیدا نشد.') +
      '<a class="btn btn--primary btn--sm" href="/shop">بازگشت به فروشگاه</a></div>';
  }
  function notFound(host, msg) {
    host.innerHTML = notFoundHtml(msg);
  }
  function readSsrData() {
    if (!doc.getElementById) return null;
    var el = doc.getElementById('dium-ssr-data');
    if (!el || !el.textContent) return null;
    try { return JSON.parse(el.textContent); } catch (e) { return null; }
  }

  function brandsMarkup(list) {
    if (!list || !list.length) return notFoundHtml('برندی ثبت نشده است.');
    return root.ShopUI.breadcrumb([{ name: 'خانه', href: '/' }, { name: 'برندها' }]) +
      '<header class="shop-page-head shop-page-head--catalog"><div>' +
      '<span class="shop-eyebrow">DIUM · COSMETICS</span><h1>برندها</h1></div></header>' +
      '<div class="shop-brand-grid">' + list.map(function (b) {
      var photo = root.ShopUI.logoIsPhoto(b.logo);
      return '<a class="shop-brand-card" href="/brand/' + encodeURIComponent(b.slug) + '">' +
        '<span class="shop-brand-card__media">' +
          (b.logo
            ? '<img class="shop-brand-card__logo' + (photo ? ' shop-brand-card__logo--cover' : '') + '" src="' + esc(root.ShopDB.mediaUrl(b.logo)) + '" alt="' + esc(b.name || '') + '" width="160" height="160" loading="lazy">'
            : '<span class="shop-brand-card__mark" aria-hidden="true">' + esc(String(b.name || '?').trim().charAt(0)) + '</span>') +
        '</span>' +
        '<span class="shop-brand-card__body">' +
          '<b class="shop-brand-card__name">' + esc(b.name) + '</b>' +
          (b.description ? '<span class="shop-brand-card__desc">' + esc(b.description) + '</span>' : '') +
        '</span>' +
      '</a>';
    }).join('') + '</div>';
  }

  function brandMarkup(b) {
    return root.ShopUI.breadcrumb([{ name: 'خانه', href: '/' }, { name: 'برندها', href: '/brands' }, { name: b.name }]) +
      '<header class="shop-page-head">' +
      (b.logo ? '<img class="shop-page-head__logo" src="' + esc(root.ShopDB.mediaUrl(b.logo)) + '" alt="' + esc(b.name) + '" width="96" height="96">' : '') +
      '<div><h1>' + esc(b.name) + '</h1>' + (b.description ? '<p>' + esc(b.description) + '</p>' : '') + '</div>' +
      '</header><div class="shop-grid" id="brand-grid">' +
      root.ShopUI.gridHtml(b.products) + '</div>';
  }

  function categoryMarkup(c) {
    var categoryImg = root.ShopUI.categoryImage(c);
    return root.ShopUI.breadcrumb([{ name: 'خانه', href: '/' }, { name: 'فروشگاه', href: '/shop' }, { name: c.name }]) +
      '<header class="shop-page-head">' +
      (categoryImg ? '<img class="shop-page-head__logo" src="' + esc(categoryImg) + '" alt="' + esc(c.name) + '" width="96" height="96">' : '') +
      '<div><h1>' + esc(c.name) + '</h1>' + (c.seo_description ? '<p>' + esc(c.seo_description) + '</p>' : '') + '</div>' +
      '</header><div class="shop-grid" id="category-grid">' +
      root.ShopUI.gridHtml(c.products) + '</div>';
  }

  function siteOrigin() { return (root.ShopUI && root.ShopUI.origin) || 'https://diumgirl.ir'; }

  function renderBrands(host, list) {
    if (!list || !list.length) { notFound(host, 'برندی ثبت نشده است.'); return; }
    host.innerHTML = brandsMarkup(list);
    root.ShopUI.setMeta({ title: 'برندها | دیوم', canonical: siteOrigin() + '/brands' });
  }

  function renderBrand(host, b) {
    if (!b) { notFound(host, 'برند پیدا نشد.'); return; }
    host.innerHTML = brandMarkup(b);
    root.ShopUI.setMeta({
      title: b.name + ' | دیوم',
      description: b.description || undefined,
      canonical: siteOrigin() + '/brand/' + encodeURIComponent(b.slug || ''),
      image: b.logo ? root.ShopDB.mediaUrl(b.logo) : undefined
    });
  }

  function renderCategory(host, c) {
    if (!c) { notFound(host, 'دسته پیدا نشد.'); return; }
    var categoryImg = root.ShopUI.categoryImage(c);
    host.innerHTML = categoryMarkup(c);
    root.ShopUI.setMeta({
      title: (c.seo_title || c.name) + ' | دیوم',
      description: c.seo_description || undefined,
      canonical: siteOrigin() + '/category/' + encodeURIComponent(c.slug || ''),
      image: categoryImg || undefined
    });
  }

  function boot() {
    var host = $('#brand-root');
    if (!host) return;
    var page = doc.body.getAttribute('data-shop-page');
    var ssr = readSsrData();
    if (ssr && ssr.route === page && ssr.data) {
      /* Server-rendered markup is already final; keep the same DOM so card
         images are not recreated after first paint. */
      if (root.ShopWishlist) root.ShopWishlist.paint();
      return;
    }
    host.innerHTML = '<div class="shop-empty">در حال بارگذاری…</div>';
    if (page === 'brands') {
      root.ShopDB.brands().then(function (list) { renderBrands(host, list); }).catch(function (e) { root.ShopUI.error(host, 'دریافت برندها ناموفق بود.'); console.error(e); });
      return;
    }
    var slug = slugFromPath();
    if (!slug) { notFound(host); return; }
    if (page === 'brand') {
      root.ShopDB.brand(slug).then(function (b) { renderBrand(host, b); }).catch(function (e) { root.ShopUI.error(host, 'دریافت برند ناموفق بود.'); console.error(e); });
    } else if (page === 'category') {
      root.ShopDB.category(slug).then(function (c) { renderCategory(host, c); }).catch(function (e) { root.ShopUI.error(host, 'دریافت دسته ناموفق بود.'); console.error(e); });
    }
  }

  root.ShopBrand = {
    brandsMarkup: brandsMarkup,
    brandMarkup: brandMarkup,
    categoryMarkup: categoryMarkup,
    notFoundHtml: notFoundHtml,
    renderBrands: renderBrands,
    renderBrand: renderBrand,
    renderCategory: renderCategory,
    readSsrData: readSsrData
  };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);
