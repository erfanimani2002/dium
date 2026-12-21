/* shop-ui.js — pure DOM/render helpers for the storefront: cards, grid,
   gallery, variants, details, share and a small toast. No data fetching.
   The markup is presentational only; every hook the other shop scripts use
   (.shop-card*, data-wish*, #shop-gallery-main, .shop-gallery__thumb,
   .shop-variant, .shop-details, .shop-empty) is preserved. */
(function (root, doc) {
  'use strict';

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function price(n) { return root.ShopI18n ? root.ShopI18n.money(n) : String(n); }
  function fa(n) { return root.ShopI18n ? root.ShopI18n.faNum(n) : String(n); }
  function icon(name, opts) { return root.ShopIcons ? root.ShopIcons.svg(name, opts) : ''; }

  function discountPct(item) {
    var c = Number(item.compare_at), p = Number(item.price);
    if (item.discount_pct != null) return Number(item.discount_pct) || 0;
    return c > p && c > 0 ? Math.round((c - p) * 100 / c) : 0;
  }

  function photo(item) { return root.ShopDB ? root.ShopDB.photoUrl(item && item.image) : (item && item.image) || ''; }
  function media(path) { return root.ShopDB ? root.ShopDB.mediaUrl(path) : path; }

  /* Product card — rebuilt from scratch (Phase 10): a square editorial stage
     with the discount marker and a solid wishlist button, a tight info block
     (brand + availability, two-line title, price/compare), and a full-width
     add-to-cart CTA. `opts.wishlist` reuses the same card for /wishlist with
     its existing data-wish-remove / data-wish-add hooks. */
  function card(item, opts) {
    opts = opts || {};
    var wishlist = !!opts.wishlist;
    var slug = encodeURIComponent(item.slug || '');
    var href = '/product/' + slug;
    var disc = discountPct(item);
    var out = item.available === false;
    var hasAvail = item.available === true || item.available === false;
    var image = item.image
      ? '<img src="' + esc(photo(item)) + '" alt="" loading="lazy" width="400" height="400" decoding="async">'
      : '<span class="shop-card__placeholder" aria-hidden="true"><img src="/assets/logos/dium-tache-icon.svg" alt="" width="120" height="120" loading="lazy"></span>';
    var badge = disc > 0 ? '<span class="shop-card__discount">٪' + esc(fa(disc)) + '</span>' : '';
    var compare = item.compare_at ? '<span class="shop-price__was">' + esc(price(item.compare_at)) + '</span>' : '';
    var wish;
    if (wishlist) {
      wish = '<button type="button" class="shop-card__wish is-active" data-wish-remove="' +
        esc(item.product_id || item.id || '') + '" aria-label="حذف از علاقه‌مندی‌ها" aria-pressed="true">' + icon('heart') + '</button>';
    } else {
      wish = '<button type="button" class="shop-card__wish" data-wish="' + esc(item.id) + '"' +
        ' data-wish-slug="' + esc(item.slug || '') + '" data-wish-name="' + esc(item.name) + '"' +
        ' data-wish-price="' + esc(item.price) + '" data-wish-image="' + esc(item.image || '') + '"' +
        ' aria-label="افزودن به علاقه‌مندی‌ها" aria-pressed="false">' + icon('heart') + '</button>';
    }
    var meta = wishlist ? '' :
      '<div class="shop-card__meta">' +
        '<span class="shop-card__brand">' + esc(item.brand || '') + '</span>' +
        (hasAvail
          ? '<span class="shop-card__stock shop-pill ' + (out ? 'shop-pill--out' : 'shop-pill--in') + '">' +
            (out ? 'ناموجود' : 'موجود') + '</span>'
          : '') +
      '</div>';
    var addAttrs = wishlist
      ? ' data-wish-add="' + esc(item.product_id || item.id || '') + '"'
      : ' data-add-cart="' + esc(item.id) + '" data-add-slug="' + esc(item.slug || '') + '"' +
        ' data-add-name="' + esc(item.name) + '" data-add-price="' + esc(item.price) + '"' +
        ' data-add-image="' + esc(item.image || '') + '"' +
        (out ? ' disabled aria-disabled="true"' : '');
    var add = '<div class="shop-card__actions">' +
      '<button type="button" class="shop-card__add' + (out ? ' is-out' : '') + '"' + addAttrs +
        ' aria-label="' + (out ? 'ناموجود' : 'افزودن به سبد خرید') + '">' +
        '<span class="shop-card__add-icon" aria-hidden="true">' + icon('cart') + '</span>' +
        '<span class="shop-card__add-label">' + (out ? 'ناموجود' : 'افزودن به سبد') + '</span>' +
      '</button>' +
    '</div>';
    return '<article class="shop-card' + (out ? ' shop-card--out' : '') + '">' +
      '<div class="shop-card__stage">' +
        '<a class="shop-card__photo" href="' + href + '" tabindex="-1" aria-hidden="true">' + image + '</a>' +
        badge +
        wish +
      '</div>' +
      '<div class="shop-card__body">' +
        meta +
        '<h3 class="shop-card__name"><a class="shop-card__name-link" href="' + href + '">' + esc(item.name) + '</a></h3>' +
        '<div class="shop-card__pricing shop-price"><b class="shop-price__now">' + esc(price(item.price)) + '</b>' + compare + '</div>' +
      '</div>' +
      add +
    '</article>';
  }

  function grid(items, host) {
    if (!host) return;
    if (!items || !items.length) { empty(host, 'محصولی برای نمایش نیست.'); return; }
    host.innerHTML = (items || []).map(function (it) { return card(it); }).join('');
    if (root.ShopWishlist) root.ShopWishlist.paint();
  }

  function empty(host, text) {
    if (host) host.innerHTML = '<div class="shop-empty"><strong class="shop-empty__title">' + esc(text || 'موردی پیدا نشد.') + '</strong></div>';
  }
  function error(host, text) {
    if (host) host.innerHTML = '<div class="shop-empty shop-empty--error"><strong class="shop-empty__title">' + esc(text || 'خطا در دریافت اطلاعات.') + '</strong></div>';
  }
  function skeleton(host, n) {
    if (!host) return;
    host.innerHTML = new Array(n || 6).fill(
      '<div class="shop-card shop-card--skeleton" aria-hidden="true">' +
        '<span class="shop-card__stage skeleton"></span>' +
        '<span class="shop-card__body">' +
          '<span class="skeleton skeleton--line skeleton--short"></span>' +
          '<span class="skeleton skeleton--line"></span>' +
          '<span class="skeleton skeleton--line skeleton--short"></span>' +
        '</span>' +
        '<span class="shop-card__actions"><span class="skeleton skeleton--line"></span></span>' +
      '</div>'
    ).join('');
  }

  function categoryImage(c) {
    if (!c || !c.image) return '';
    return c.image_kind === 'product' ? photo({ image: c.image }) : media(c.image);
  }

  function categoryCard(c) {
    var src = categoryImage(c);
    var name = (c && c.name) || '';
    var img = src
      ? '<img src="' + esc(src) + '" alt="" width="320" height="320" loading="lazy">'
      : '<span class="shop-cat__placeholder" aria-hidden="true">' + icon('grid') + '</span>';
    return '<a class="shop-cat" href="/category/' + encodeURIComponent((c && c.slug) || '') + '">' +
      '<span class="shop-cat__media">' + img + '</span>' +
      '<span class="shop-cat__body">' +
        '<span class="shop-cat__name">' + esc(name) + '</span>' +
        '<span class="shop-cat__more">مشاهده' + icon('chevron-start') + '</span>' +
      '</span></a>';
  }

  function brandChip(b) {
    var logo = b && b.logo
      ? '<img class="shop-brand-chip__logo" src="' + esc(media(b.logo)) + '" alt="" width="80" height="80" loading="lazy">'
      : '<span class="shop-brand-chip__mark" aria-hidden="true">' + esc(String((b && b.name) || '?').trim().charAt(0)) + '</span>';
    return '<a class="shop-brand-chip" href="/brand/' + encodeURIComponent((b && b.slug) || '') + '">' +
      '<span class="shop-brand-chip__media">' + logo + '</span>' +
      '<span class="shop-brand-chip__body">' +
        '<span class="shop-brand-chip__name">' + esc((b && b.name) || '') + '</span>' +
        '<span class="shop-brand-chip__more">مشاهده' + icon('chevron-start') + '</span>' +
      '</span></a>';
  }

  function gallery(product, host) {
    if (!host) return;
    var images = (product.images || []).slice();
    if (!images.length && product.image) images.push({ path: product.image, alt: product.name, kind: 'image', primary: true });
    if (!images.length) { host.innerHTML = '<div class="shop-gallery__main shop-gallery__main--empty"></div>'; return; }

    function src(img) { return img.primary ? photo({ image: img.path }) : media(img.path); }
    function mainHtml(img, i) {
      if (img.kind === 'video') {
        return '<video controls playsinline preload="metadata" src="' + esc(src(img)) + '"></video>';
      }
      return '<img src="' + esc(src(img)) + '" alt="' + esc(img.alt || product.name) + '" width="900" height="900"' +
        (i === 0 ? ' fetchpriority="high"' : ' loading="lazy"') + '>';
    }
    function paint(i) {
      var img = images[i] || images[0];
      main.innerHTML = mainHtml(img, i);
      var thumbs = host.querySelectorAll('.shop-gallery__thumb');
      Array.prototype.forEach.call(thumbs, function (b) { b.classList.toggle('is-active', Number(b.dataset.index) === i); });
      var dots = host.querySelectorAll('.shop-gallery__dot');
      Array.prototype.forEach.call(dots, function (d) { d.classList.toggle('is-active', Number(d.dataset.index) === i); });
      current = i;
    }

    host.innerHTML =
      '<div class="shop-gallery__main" id="shop-gallery-main">' + mainHtml(images[0], 0) + '</div>' +
      (images.length > 1
        ? '<div class="shop-gallery__thumbs" role="list">' + images.map(function (img, i) {
            return '<button type="button" class="shop-gallery__thumb' + (i === 0 ? ' is-active' : '') +
              '" data-index="' + i + '" aria-label="تصویر ' + (i + 1) + '">' +
              (img.kind === 'video' ? '<span class="shop-gallery__play">' + icon('image') + '</span>' :
                '<img src="' + esc(src(img)) + '" alt="" width="120" height="120" loading="lazy">') +
              '</button>';
          }).join('') + '</div>' +
          '<div class="shop-gallery__dots" role="tablist" aria-label="تصاویر محصول">' + images.map(function (img, i) {
            return '<button type="button" class="shop-gallery__dot' + (i === 0 ? ' is-active' : '') +
              '" data-index="' + i + '" role="tab" aria-selected="' + (i === 0 ? 'true' : 'false') +
              '" aria-label="تصویر ' + (i + 1) + '"></button>';
          }).join('') + '</div>'
        : '');

    var main = host.querySelector('#shop-gallery-main');
    var current = 0;
    Array.prototype.forEach.call(host.querySelectorAll('.shop-gallery__thumb, .shop-gallery__dot'), function (btn) {
      btn.addEventListener('click', function () { paint(Number(btn.dataset.index) || 0); });
    });

    /* swipe on the main image (presentational) */
    var startX = null;
    main.addEventListener('touchstart', function (e) { startX = e.touches[0].clientX; }, { passive: true });
    main.addEventListener('touchend', function (e) {
      if (startX == null) return;
      var dx = e.changedTouches[0].clientX - startX;
      startX = null;
      if (Math.abs(dx) < 40) return;
      var next = current + (dx < 0 ? 1 : -1);
      paint(Math.max(0, Math.min(images.length - 1, next)));
    }, { passive: true });

    /* click-to-zoom lightbox (presentational; glass overlay) */
    var lightbox = null;
    var lastFocus = null;
    function onLbKey(e) {
      if (!lightbox) return;
      if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); return; }
      if (e.key === 'Tab') {
        e.preventDefault();
        var b = lightbox.querySelector('.shop-lightbox__close');
        if (b) b.focus();
      }
    }
    function closeLightbox() {
      if (!lightbox) return;
      var lb = lightbox;
      lightbox = null;
      lb.classList.remove('is-open');
      doc.removeEventListener('keydown', onLbKey);
      setTimeout(function () { if (lb.parentNode) lb.parentNode.removeChild(lb); }, 240);
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    function openLightbox(image, alt) {
      if (lightbox) return;
      lastFocus = doc.activeElement;
      lightbox = doc.createElement('div');
      lightbox.className = 'shop-lightbox';
      lightbox.setAttribute('role', 'dialog');
      lightbox.setAttribute('aria-modal', 'true');
      lightbox.setAttribute('aria-label', 'نمایش تصویر');
      lightbox.innerHTML = '<button type="button" class="shop-lightbox__close" aria-label="بستن">' + icon('close') + '</button>' +
        '<img src="' + esc(image) + '" alt="' + esc(alt || '') + '">';
      doc.body.appendChild(lightbox);
      root.requestAnimationFrame(function () { lightbox.classList.add('is-open'); });
      lightbox.addEventListener('click', function (e) {
        if (e.target === lightbox || (e.target.closest && e.target.closest('.shop-lightbox__close'))) closeLightbox();
      });
      doc.addEventListener('keydown', onLbKey);
      var closeBtn = lightbox.querySelector('.shop-lightbox__close');
      if (closeBtn) closeBtn.focus();
    }
    main.style.cursor = 'zoom-in';
    main.addEventListener('click', function () {
      var img = images[current];
      if (!img || img.kind === 'video') return;
      openLightbox(src(img), img.alt || product.name);
    });
  }

  function variants(product, host, onChange) {
    var list = product.variants || [];
    if (host) host.hidden = !list.length;
    if (!list.length) { if (onChange) onChange(null); return { selected: null }; }
    var selected = null;
    function isOn(v) { return !!v && v.available !== false && v.in_stock !== false; }
    host.innerHTML = '<span class="shop-variants__label">انتخاب نوع</span><div class="shop-variants__list">' +
      list.map(function (v) {
        var on = isOn(v);
        return '<button type="button" class="shop-variant' + (on ? '' : ' is-disabled') +
          '" data-variant="' + esc(v.id) + '" aria-pressed="false"' + (on ? '' : ' disabled') + '>' +
          (v.swatch_color ? '<span class="shop-variant__swatch" style="background:' + esc(v.swatch_color) + '"></span>' : '') +
          '<span>' + esc(v.name) + '</span></button>';
      }).join('') + '</div>';
    Array.prototype.forEach.call(host.querySelectorAll('.shop-variant'), function (btn) {
      btn.addEventListener('click', function () {
        selected = list.filter(function (v) { return v.id === btn.dataset.variant; })[0] || null;
        Array.prototype.forEach.call(host.querySelectorAll('.shop-variant'), function (b) {
          var on = b === btn;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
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

  /* Add-to-cart buttons on product cards. Delegated so every grid (home,
     catalog, brand, category, similar) gets the same feedback: the button
     icon turns into a check, the label changes briefly, the toast shows and
     ShopCart dispatches dium:cart-added for the mini-cart. */
  function wireCardAdd() {
    doc.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-add-cart]') : null;
      if (!btn || btn.disabled || !root.ShopCart) return;
      e.preventDefault();
      e.stopPropagation();
      var id = btn.getAttribute('data-add-cart');
      if (!id) return;
      root.ShopCart.add({
        product_id: id,
        variant_id: null,
        slug: btn.getAttribute('data-add-slug') || '',
        name: btn.getAttribute('data-add-name') || '',
        price: Number(btn.getAttribute('data-add-price')) || 0,
        image: btn.getAttribute('data-add-image') || '',
        qty: 1
      });
      var iconEl = btn.querySelector('.shop-card__add-icon');
      var labelEl = btn.querySelector('.shop-card__add-label');
      if (iconEl) {
        if (!btn.__shopAddHtml) btn.__shopAddHtml = iconEl.innerHTML;
        iconEl.innerHTML = icon('check');
      } else {
        if (!btn.__shopAddHtml) btn.__shopAddHtml = btn.innerHTML;
        btn.innerHTML = icon('check');
      }
      if (labelEl) {
        if (btn.__shopAddLabel == null) btn.__shopAddLabel = labelEl.textContent;
        labelEl.textContent = root.ShopI18n ? root.ShopI18n.t('added', 'اضافه شد') : 'اضافه شد';
      }
      btn.classList.add('is-added');
      clearTimeout(btn.__shopAddTimer);
      btn.__shopAddTimer = setTimeout(function () {
        btn.classList.remove('is-added');
        if (iconEl) iconEl.innerHTML = btn.__shopAddHtml || icon('cart');
        else btn.innerHTML = btn.__shopAddHtml || icon('cart');
        if (labelEl && btn.__shopAddLabel != null) labelEl.textContent = btn.__shopAddLabel;
      }, 1300);
      toast('به سبد خرید اضافه شد');
    });
  }
  if (doc && doc.addEventListener) wireCardAdd();

  root.ShopUI = {
    esc: esc, price: price, fa: fa, discountPct: discountPct,
    card: card, grid: grid, empty: empty, error: error, skeleton: skeleton,
    categoryImage: categoryImage, categoryCard: categoryCard, brandChip: brandChip,
    gallery: gallery, variants: variants, details: details, toast: toast, share: share,
    setMeta: setMeta, jsonLd: jsonLd
  };
})(window, document);