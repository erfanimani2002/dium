/* shop-brand.js — /brands, /brand/:slug and /category/:slug. */
(function (root, doc) {
  'use strict';
  function $(s, c) { return (c || doc).querySelector(s); }
  function esc(s) { return root.ShopUI.esc(s); }
  function slugFromPath() {
    var parts = root.location.pathname.replace(/\/+$/, '').split('/');
    return decodeURIComponent(parts[parts.length - 1] || '');
  }
  function notFound(host, msg) {
    host.innerHTML = '<div class="shop-empty shop-empty--error">' + esc(msg || 'موردی پیدا نشد.') +
      '<a class="btn btn--primary btn--sm" href="/shop">بازگشت به فروشگاه</a></div>';
  }

  function renderBrands(host, list) {
    if (!list || !list.length) { notFound(host, 'برندی ثبت نشده است.'); return; }
    host.innerHTML = '<header class="shop-page-head shop-page-head--catalog"><div>' +
      '<span class="shop-eyebrow">DIUM · COSMETICS</span><h1>برندها</h1></div></header>' +
      '<div class="shop-brand-grid">' + list.map(function (b) {
      var photo = root.ShopUI.logoIsPhoto(b.logo);
      return '<a class="shop-brand-card" href="/brand/' + encodeURIComponent(b.slug) + '">' +
        '<span class="shop-brand-card__media">' +
          (b.logo
            ? '<img class="shop-brand-card__logo' + (photo ? ' shop-brand-card__logo--cover' : '') + '" src="' + esc(root.ShopDB.mediaUrl(b.logo)) + '" alt="" width="160" height="160" loading="lazy">'
            : '<span class="shop-brand-card__mark" aria-hidden="true">' + esc(String(b.name || '?').trim().charAt(0)) + '</span>') +
        '</span>' +
        '<span class="shop-brand-card__body">' +
          '<b class="shop-brand-card__name">' + esc(b.name) + '</b>' +
          (b.description ? '<span class="shop-brand-card__desc">' + esc(b.description) + '</span>' : '') +
        '</span>' +
      '</a>';
    }).join('') + '</div>';
    root.ShopUI.setMeta({ title: 'برندها | دیوم', canonical: root.location.origin + '/brands' });
  }

  function renderBrand(host, b) {
    if (!b) { notFound(host, 'برند پیدا نشد.'); return; }
    host.innerHTML =
      '<header class="shop-page-head">' +
        (b.logo ? '<img class="shop-page-head__logo" src="' + esc(root.ShopDB.mediaUrl(b.logo)) + '" alt="' + esc(b.name) + '" width="96" height="96">' : '') +
        '<div><h1>' + esc(b.name) + '</h1>' + (b.description ? '<p>' + esc(b.description) + '</p>' : '') + '</div>' +
      '</header><div class="shop-grid" id="brand-grid"></div>';
    root.ShopUI.grid(b.products, $('#brand-grid'));
    root.ShopUI.setMeta({
      title: b.name + ' | دیوم',
      description: b.description || undefined,
      canonical: root.location.origin + '/brand/' + encodeURIComponent(b.slug || ''),
      image: b.logo ? root.ShopDB.mediaUrl(b.logo) : undefined
    });
  }

  function renderCategory(host, c) {
    if (!c) { notFound(host, 'دسته پیدا نشد.'); return; }
    var categoryImg = root.ShopUI.categoryImage(c);
    host.innerHTML =
      '<header class="shop-page-head">' +
        (categoryImg ? '<img class="shop-page-head__logo" src="' + esc(categoryImg) + '" alt="' + esc(c.name) + '" width="96" height="96">' : '') +
        '<div><h1>' + esc(c.name) + '</h1>' + (c.seo_description ? '<p>' + esc(c.seo_description) + '</p>' : '') + '</div>' +
      '</header><div class="shop-grid" id="category-grid"></div>';
    root.ShopUI.grid(c.products, $('#category-grid'));
    root.ShopUI.setMeta({
      title: (c.seo_title || c.name) + ' | دیوم',
      description: c.seo_description || undefined,
      canonical: root.location.origin + '/category/' + encodeURIComponent(c.slug || ''),
      image: categoryImg || undefined
    });
  }

  function boot() {
    var host = $('#brand-root');
    if (!host) return;
    var page = doc.body.getAttribute('data-shop-page');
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

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);