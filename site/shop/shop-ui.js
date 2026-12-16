/* shop-ui.js — pure DOM/render helpers for the storefront: cards, grid,
   gallery, variants, details, share and a small toast. No data fetching. */
(function (root, doc) {
  'use strict';

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function price(n) { return root.ShopI18n ? root.ShopI18n.money(n) : String(n); }
  function fa(n) { return root.ShopI18n ? root.ShopI18n.faNum(n) : String(n); }

  function discountPct(item) {
    var c = Number(item.compare_at), p = Number(item.price);
    if (item.discount_pct != null) return Number(item.discount_pct) || 0;
    return c > p && c > 0 ? Math.round((c - p) * 100 / c) : 0;
  }

  function photo(item) { return root.ShopDB ? root.ShopDB.photoUrl(item && item.image) : (item && item.image) || ''; }
  function media(path) { return root.ShopDB ? root.ShopDB.mediaUrl(path) : path; }

  function card(item) {
    var slug = encodeURIComponent(item.slug || '');
    var disc = discountPct(item);
    var compare = item.compare_at ? '<span class="shop-card__compare">' + esc(price(item.compare_at)) + '</span>' : '';
    var badge = disc > 0 ? '<span class="shop-card__badge">٪' + esc(fa(disc)) + '</span>' : '';
    var pill = item.available
      ? '<span class="shop-pill shop-pill--in">موجود</span>'
      : '<span class="shop-pill shop-pill--out">ناموجود</span>';
    var image = item.image
      ? '<img src="' + esc(photo(item)) + '" alt="' + esc(item.name) + '" loading="lazy" width="400" height="400">'
      : '';
    return '<div class="shop-card">' +
      '<a class="shop-card__link" href="/product/' + slug + '">' +
        '<span class="shop-card__media">' + image + badge + '</span>' +
        '<span class="shop-card__body">' +
          '<span class="shop-card__brand">' + esc(item.brand || '') + '</span>' +
          '<span class="shop-card__name">' + esc(item.name) + '</span>' +
          '<span class="shop-card__price"><b>' + esc(price(item.price)) + '</b>' + compare + '</span>' +
        '</span>' +
        '<span class="shop-card__foot">' + pill + '<span class="shop-card__more">مشاهده</span></span>' +
      '</a>' +
      '<button type="button" class="shop-card__wish" data-wish="' + esc(item.id) + '"' +
        ' data-wish-slug="' + esc(item.slug || '') + '" data-wish-name="' + esc(item.name) + '"' +
        ' data-wish-price="' + esc(item.price) + '" data-wish-image="' + esc(item.image || '') + '"' +
        ' aria-label="افزودن به علاقه‌مندی‌ها" aria-pressed="false">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 20s-7-4.4-7-9.3A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7 3.7C19 15.6 12 20 12 20Z"/></svg>' +
      '</button>' +
    '</div>';
  }

  function grid(items, host) {
    if (!host) return;
    if (!items || !items.length) { empty(host, 'محصولی برای نمایش نیست.'); return; }
    host.innerHTML = items.map(card).join('');
    if (root.ShopWishlist) root.ShopWishlist.paint();
  }

  function empty(host, text) {
    if (host) host.innerHTML = '<div class="shop-empty">' + esc(text || 'موردی پیدا نشد.') + '</div>';
  }
  function error(host, text) {
    if (host) host.innerHTML = '<div class="shop-empty shop-empty--error">' + esc(text || 'خطا در دریافت اطلاعات.') + '</div>';
  }
  function skeleton(host, n) {
    if (!host) return;
    host.innerHTML = new Array(n || 6).fill(
      '<div class="shop-card shop-card--skeleton"><span class="shop-card__media skeleton"></span>' +
      '<span class="shop-card__body"><span class="skeleton skeleton--line"></span><span class="skeleton skeleton--line skeleton--short"></span></span></div>'
    ).join('');
  }

  function gallery(product, host) {
    if (!host) return;
    var images = (product.images || []).slice();
    if (!images.length && product.image) images.push({ path: product.image, alt: product.name, kind: 'image', primary: true });
    if (!images.length) { host.innerHTML = '<div class="shop-gallery__main shop-gallery__main--empty"></div>'; return; }

    function src(img) { return img.primary ? photo({ image: img.path }) : media(img.path); }
    function mainHtml(img) {
      if (img.kind === 'video') {
        return '<video controls playsinline preload="metadata" src="' + esc(src(img)) + '"></video>';
      }
      return '<img src="' + esc(src(img)) + '" alt="' + esc(img.alt || product.name) + '" width="900" height="900">';
    }

    host.innerHTML =
      '<div class="shop-gallery__main" id="shop-gallery-main">' + mainHtml(images[0]) + '</div>' +
      (images.length > 1
        ? '<div class="shop-gallery__thumbs" role="list">' + images.map(function (img, i) {
            return '<button type="button" class="shop-gallery__thumb' + (i === 0 ? ' is-active' : '') +
              '" data-index="' + i + '" aria-label="تصویر ' + (i + 1) + '">' +
              (img.kind === 'video' ? '<span class="shop-gallery__play">▶</span>' :
                '<img src="' + esc(src(img)) + '" alt="" width="120" height="120" loading="lazy">') +
              '</button>';
          }).join('') + '</div>'
        : '');
    var main = host.querySelector('#shop-gallery-main');
    Array.prototype.forEach.call(host.querySelectorAll('.shop-gallery__thumb'), function (btn) {
      btn.addEventListener('click', function () {
        var img = images[Number(btn.dataset.index)] || images[0];
        main.innerHTML = mainHtml(img);
        Array.prototype.forEach.call(host.querySelectorAll('.shop-gallery__thumb'), function (b) {
          b.classList.toggle('is-active', b === btn);
        });
      });
    });
  }

  function variants(product, host, onChange) {
    var list = product.variants || [];
    if (host) host.hidden = !list.length;
    if (!list.length) { if (onChange) onChange(null); return { selected: null }; }
    var selected = null;
    host.innerHTML = '<span class="shop-variants__label">انتخاب نوع</span><div class="shop-variants__list">' +
      list.map(function (v) {
        return '<button type="button" class="shop-variant' + (v.available ? '' : ' is-disabled') +
          '" data-variant="' + esc(v.id) + '"' + (v.available ? '' : ' disabled') + '>' +
          (v.swatch_color ? '<span class="shop-variant__swatch" style="background:' + esc(v.swatch_color) + '"></span>' : '') +
          '<span>' + esc(v.name) + '</span></button>';
      }).join('') + '</div>';
    Array.prototype.forEach.call(host.querySelectorAll('.shop-variant'), function (btn) {
      btn.addEventListener('click', function () {
        selected = list.filter(function (v) { return v.id === btn.dataset.variant; })[0] || null;
        Array.prototype.forEach.call(host.querySelectorAll('.shop-variant'), function (b) {
          b.classList.toggle('is-active', b === btn);
        });
        if (onChange) onChange(selected);
      });
    });
    return { get selected() { return selected; } };
  }

  var DETAIL_LABELS = {
    shade_code: 'کد رنگ', volume: 'حجم', weight: 'وزن', country: 'کشور سازنده',
    skin_type: 'نوع پوست', usage: 'کاربرد', ingredients: 'ترکیبات',
    how_to_use: 'روش استفاده', warnings: 'هشدارها', authenticity: 'اصالت کالا'
  };
  function details(details) {
    if (!details) return '';
    var rows = Object.keys(DETAIL_LABELS).filter(function (k) { return details[k]; }).map(function (k) {
      return '<div class="shop-detail"><dt>' + esc(DETAIL_LABELS[k]) + '</dt><dd>' + esc(details[k]) + '</dd></div>';
    });
    if (!rows.length) return '';
    return '<details class="shop-details" open><summary>اطلاعات تکمیلی محصول</summary><dl>' + rows.join('') + '</dl></details>';
  }

  var toastTimer = null;
  function toast(text) {
    var el = doc.getElementById('shop-notice');
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2600);
  }

  /* --------------------------------------------------------------- SEO */
  function setProp(property, content) {
    if (!content) return;
    var el = doc.head.querySelector('meta[property="' + property + '"]');
    if (!el) {
      el = doc.createElement('meta');
      el.setAttribute('property', property);
      doc.head.appendChild(el);
    }
    el.setAttribute('content', content);
  }
  function setName(name, content) {
    if (!content) return;
    var el = doc.head.querySelector('meta[name="' + name + '"]');
    if (!el) {
      el = doc.createElement('meta');
      el.setAttribute('name', name);
      doc.head.appendChild(el);
    }
    el.setAttribute('content', content);
  }
  /* Keep the document head in step with the rendered page (title, description,
     canonical, Open Graph / Twitter, and an optional JSON-LD block). */
  function setMeta(opts) {
    opts = opts || {};
    var canonical = opts.canonical || (root.location.origin + root.location.pathname);
    if (opts.title) doc.title = opts.title;
    setName('description', opts.description);
    setProp('og:title', opts.title);
    setProp('og:description', opts.description);
    setProp('og:url', canonical);
    setProp('og:type', opts.type || 'website');
    setProp('og:image', opts.image);
    setProp('twitter:card', opts.image ? 'summary_large_image' : 'summary');
    setProp('twitter:title', opts.title);
    setProp('twitter:description', opts.description);
    setProp('twitter:image', opts.image);
    var link = doc.head.querySelector('link[rel="canonical"]');
    if (!link) {
      link = doc.createElement('link');
      link.rel = 'canonical';
      doc.head.appendChild(link);
    }
    link.href = canonical;
  }
  function jsonLd(id, data) {
    var el = doc.getElementById(id);
    if (!el) {
      el = doc.createElement('script');
      el.type = 'application/ld+json';
      el.id = id;
      doc.head.appendChild(el);
    }
    el.textContent = JSON.stringify(data);
  }

  function share(product) {
    var url = root.location.origin + '/product/' + encodeURIComponent(product.slug || '');
    if (root.navigator && root.navigator.share) {
      root.navigator.share({ title: product.name, url: url }).catch(function () {});
      return;
    }
    var done = function () { toast('لینک کپی شد'); };
    if (root.navigator && root.navigator.clipboard && root.navigator.clipboard.writeText) {
      root.navigator.clipboard.writeText(url).then(done).catch(function () { toast(url); });
    } else { toast(url); }
  }

  root.ShopUI = {
    esc: esc, price: price, fa: fa, discountPct: discountPct,
    card: card, grid: grid, empty: empty, error: error, skeleton: skeleton,
    gallery: gallery, variants: variants, details: details, toast: toast, share: share,
    setMeta: setMeta, jsonLd: jsonLd
  };
})(window, document);