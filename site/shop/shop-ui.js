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
      ? '<img src="' + esc(photo(item)) + '" alt="' + esc((item.name || '') + (item.brand ? ' ' + item.brand : '')) + '" loading="lazy" width="400" height="400" decoding="async">'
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

  function gridHtml(items, emptyText) {
    if (!items || !items.length) {
      return '<div class="shop-empty"><strong class="shop-empty__title">' + esc(emptyText || 'محصولی برای نمایش نیست.') + '</strong></div>';
    }
    return (items || []).map(function (it) { return card(it); }).join('');
  }

  function grid(items, host) {
    if (!host) return;
    if (!items || !items.length) { empty(host, 'محصولی برای نمایش نیست.'); return; }
    host.innerHTML = gridHtml(items);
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
      ? '<img src="' + esc(src) + '" alt="' + esc(name) + '" width="320" height="320" loading="lazy">'
      : '<span class="shop-cat__placeholder" aria-hidden="true">' + icon('grid') + '</span>';
    return '<a class="shop-cat" href="/category/' + encodeURIComponent((c && c.slug) || '') + '">' +
      '<span class="shop-cat__media">' + img + '</span>' +
      '<span class="shop-cat__body">' +
        '<span class="shop-cat__name">' + esc(name) + '</span>' +
        '<span class="shop-cat__more">مشاهده' + icon('chevron-start') + '</span>' +
      '</span></a>';
  }

  function logoIsPhoto(path) {
    return /\.(jpe?g|gif)(\?|#|$)/i.test(String(path || ''));
  }

  function brandChip(b) {
    var photo = logoIsPhoto(b && b.logo);
    var logo = b && b.logo
      ? '<img class="shop-brand-chip__logo' + (photo ? ' shop-brand-chip__logo--cover' : '') + '" src="' + esc(media(b.logo)) + '" alt="' + esc((b && b.name) || '') + '" width="160" height="160" loading="lazy">'
      : '<span class="shop-brand-chip__mark" aria-hidden="true">' + esc(String((b && b.name) || '?').trim().charAt(0)) + '</span>';
    return '<a class="shop-brand-chip" href="/brand/' + encodeURIComponent((b && b.slug) || '') + '">' +
      '<span class="shop-brand-chip__media">' + logo + '</span>' +
      '<span class="shop-brand-chip__body">' +
        '<span class="shop-brand-chip__name">' + esc((b && b.name) || '') + '</span>' +
      '</span></a>';
  }

  function galleryImages(product) {
    var images = (product.images || []).slice();
    if (!images.length && product.image) images.push({ path: product.image, alt: product.name, kind: 'image', primary: true });
    return images;
  }
  function gallerySrc(img) { return img.primary ? photo({ image: img.path }) : media(img.path); }
  function galleryFa(n) { return root.ShopI18n && root.ShopI18n.faNum ? root.ShopI18n.faNum(n) : String(n); }
  function galleryAlt(product, img) {
    if (img && img.alt) return img.alt;
    var name = (product && product.name) || '';
    var brand = (product && product.brand) || '';
    return brand ? (name + ' ' + brand) : name;
  }
  function galleryMainHtml(product, img, i) {
    if (img.kind === 'video') {
      return '<video controls playsinline preload="metadata" src="' + esc(gallerySrc(img)) + '"></video>';
    }
    return '<img src="' + esc(gallerySrc(img)) + '" alt="' + esc(galleryAlt(product, img)) + '" width="1200" height="1500"' +
      (i === 0 ? ' fetchpriority="high" loading="eager"' : ' loading="lazy"') + ' decoding="async">';
  }
  function galleryThumbHtml(product, img, i, total) {
    return '<button type="button" class="shop-gallery__thumb' + (i === 0 ? ' is-active' : '') +
      '" data-index="' + i + '" aria-current="' + (i === 0 ? 'true' : 'false') +
      '" aria-label="تصویر ' + galleryFa(i + 1) + ' از ' + galleryFa(total) + '">' +
      (img.kind === 'video'
        ? '<span class="shop-gallery__play">' + icon('image') + '</span>'
        : '<img src="' + esc(gallerySrc(img)) + '" alt="" width="120" height="120" loading="lazy" decoding="async">') +
    '</button>';
  }
  function galleryMarkup(product) {
    var images = galleryImages(product);
    if (!images.length) return '<div class="shop-gallery__main shop-gallery__main--empty"></div>';
    var multiple = images.length > 1;
    return '<div class="shop-gallery">' +
      '<div class="shop-gallery__main" id="shop-gallery-main" tabindex="0" role="group" aria-label="تصاویر محصول">' +
        '<div class="shop-gallery__media" id="shop-gallery-media">' + galleryMainHtml(product, images[0], 0) + '</div>' +
        (multiple
          ? '<button type="button" class="shop-gallery__nav shop-gallery__nav--prev" data-gallery-prev aria-label="تصویر قبلی">' + icon('chevron-start') + '</button>' +
            '<button type="button" class="shop-gallery__nav shop-gallery__nav--next" data-gallery-next aria-label="تصویر بعدی">' + icon('chevron-end') + '</button>' +
            '<span class="shop-gallery__count" id="shop-gallery-count" aria-live="polite">' + galleryFa(1) + ' از ' + galleryFa(images.length) + '</span>'
          : '') +
      '</div>' +
      (multiple
        ? '<div class="shop-gallery__thumbs" aria-label="تصاویر محصول">' +
            images.map(function (img, i) { return galleryThumbHtml(product, img, i, images.length); }).join('') +
          '</div>'
        : '') +
    '</div>';
  }

  function gallery(product, host) {
    if (!host) return { current: 0, count: 0, showImage: function () { return false; } };
    var images = galleryImages(product);
    if (!images.length) {
      host.innerHTML = '<div class="shop-gallery__main shop-gallery__main--empty"></div>';
      return { current: 0, count: 0, showImage: function () { return false; } };
    }

    function src(img) { return gallerySrc(img); }
    function fa(n) { return galleryFa(n); }
    function mainHtml(img, i) { return galleryMainHtml(product, img, i); }
    function thumbHtml(img, i) { return galleryThumbHtml(product, img, i, images.length); }

    var multiple = images.length > 1;
    var current = 0;
    /* Hydrate server-rendered gallery markup instead of replacing it (avoids
       re-requesting the LCP image and a layout shift on DOMContentLoaded). */
    var preserve = !!(host.querySelector && host.querySelector('#shop-gallery-main'));
    if (!preserve) host.innerHTML = galleryMarkup(product);

    var main = host.querySelector('#shop-gallery-main');
    var mediaEl = host.querySelector('#shop-gallery-media');
    var prevBtn = host.querySelector('[data-gallery-prev]');
    var nextBtn = host.querySelector('[data-gallery-next]');
    var countEl = host.querySelector('#shop-gallery-count');

    function scrollActiveThumb() {
      var active = host.querySelector('.shop-gallery__thumb.is-active');
      if (!active || !active.scrollIntoView) return;
      try { active.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) { /* no smooth support */ }
    }
    function paint(i, opts) {
      opts = opts || {};
      current = Math.max(0, Math.min(images.length - 1, Number(i) || 0));
      if (mediaEl && !opts.skipMedia) mediaEl.innerHTML = mainHtml(images[current], current);
      Array.prototype.forEach.call(host.querySelectorAll('.shop-gallery__thumb'), function (b) {
        var on = Number(b.dataset.index) === current;
        b.classList.toggle('is-active', on);
        if (b.setAttribute) b.setAttribute('aria-current', on ? 'true' : 'false');
      });
      if (countEl) countEl.textContent = fa(current + 1) + ' از ' + fa(images.length);
      if (prevBtn) prevBtn.disabled = current === 0;
      if (nextBtn) nextBtn.disabled = current === images.length - 1;
      if (opts.scroll) scrollActiveThumb();
    }
    function step(delta) { paint(current + delta, { scroll: true }); }
    function showImage(path) {
      var wanted = String(path || '').trim();
      if (!wanted) return false;
      var idx = -1;
      images.forEach(function (img, i) {
        if (String(img.path || '').trim() === wanted) idx = i;
      });
      if (idx < 0) return false;
      paint(idx, { scroll: true });
      return true;
    }

    Array.prototype.forEach.call(host.querySelectorAll('.shop-gallery__thumb'), function (btn) {
      btn.addEventListener('click', function () { paint(Number(btn.dataset.index) || 0, { scroll: true }); });
    });
    if (prevBtn) prevBtn.addEventListener('click', function () { step(-1); });
    if (nextBtn) nextBtn.addEventListener('click', function () { step(1); });
    if (multiple) paint(0, { skipMedia: preserve });

    /* Keyboard: RTL means ArrowLeft advances, ArrowRight goes back. */
    if (main) {
      main.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowLeft') { e.preventDefault(); step(1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); step(-1); }
      });
    }

    /* swipe on the main image */
    var startX = null;
    if (main) {
      main.addEventListener('touchstart', function (e) { startX = e.touches[0].clientX; }, { passive: true });
      main.addEventListener('touchend', function (e) {
        if (startX == null) return;
        var dx = e.changedTouches[0].clientX - startX;
        startX = null;
        if (Math.abs(dx) < 40) return;
        step(dx < 0 ? 1 : -1);
      }, { passive: true });
    }

    /* preload the first image; later images stay lazy. Skip when the SSR head
       already emitted a preload for the product image. */
    var hasPreload = !!(doc.head && doc.head.querySelector && doc.head.querySelector('link[rel="preload"][as="image"]'));
    if (images[0].kind !== 'video' && doc.head && doc.createElement && !hasPreload) {
      var link = doc.createElement('link');
      link.rel = 'preload';
      link.as = 'image';
      link.href = src(images[0]);
      if (link.setAttribute) link.setAttribute('fetchpriority', 'high');
      doc.head.appendChild(link);
    }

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
      if (doc.documentElement && doc.documentElement.classList) doc.documentElement.classList.remove('shop-lightbox-open');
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
      if (doc.documentElement && doc.documentElement.classList) doc.documentElement.classList.add('shop-lightbox-open');
      root.requestAnimationFrame(function () { lightbox.classList.add('is-open'); });
      lightbox.addEventListener('click', function (e) {
        if (e.target === lightbox || (e.target.closest && e.target.closest('.shop-lightbox__close'))) closeLightbox();
      });
      doc.addEventListener('keydown', onLbKey);
      var closeBtn = lightbox.querySelector('.shop-lightbox__close');
      if (closeBtn) closeBtn.focus();
    }
    if (main) {
      main.addEventListener('click', function (e) {
        if (e.target && e.target.closest && (e.target.closest('[data-gallery-prev]') || e.target.closest('[data-gallery-next]'))) return;
        var img = images[current];
        if (!img || img.kind === 'video') return;
        openLightbox(src(img), galleryAlt(product, img));
      });
    }

    return {
      get current() { return current; },
      count: images.length,
      showImage: showImage,
      go: paint
    };
  }

  function isVariantAvailable(v) {
    return !!v && v.available !== false && v.in_stock !== false;
  }
  function variantLabel(list) {
    var items = list || [];
    if (items.length && items.every(function (v) {
      return /(ml|oz|میلی)/i.test(String(v && v.name || ''));
    })) return 'انتخاب سایز';
    return 'انتخاب نوع';
  }
  function variantOptions(list, selectedId) {
    var out = '<option value="" disabled' + (selectedId ? '' : ' selected') + '>انتخاب کنید…</option>';
    (list || []).forEach(function (v) {
      var ok = isVariantAvailable(v);
      out += '<option value="' + esc(v.id) + '"' + (v.id === selectedId ? ' selected' : '') +
        (ok ? '' : ' disabled') + '>' + esc(v.name || '') + (ok ? '' : ' — ناموجود') + '</option>';
    });
    return out;
  }
  function variantsMarkup(product, hostId) {
    var list = (product && product.variants) || [];
    if (!list.length) return { hidden: true, html: '', label: '', selectId: '' };
    var label = variantLabel(list);
    var selectId = String(hostId || 'shop-variants') + '-select';
    return {
      hidden: false,
      label: label,
      selectId: selectId,
      html: '<label class="shop-variants__label" for="' + esc(selectId) + '">' + esc(label) + '</label>' +
        '<select class="shop-select shop-variants__select" id="' + esc(selectId) + '" name="variant" ' +
          'data-variant-select aria-label="' + esc(label) + '" dir="rtl">' +
        variantOptions(list, null) + '</select>'
    };
  }

  function variants(product, host, onChange) {
    var list = product.variants || [];
    if (host) host.hidden = !list.length;
    if (!list.length) { if (onChange) onChange(null); return { selected: null }; }
    var selected = null;
    /* Hydrate an existing server-rendered select instead of replacing it. */
    var select = host.querySelector ? host.querySelector('select[data-variant-select]') : null;
    if (!(select && select.getAttribute && select.getAttribute('data-variant-select') !== null)) select = null;
    if (!select) {
      var markup = variantsMarkup(product, host && host.id ? host.id : 'shop-variants');
      host.innerHTML = markup.html;
      select = host.querySelector('select');
    }
    if (select) {
      select.addEventListener('change', function () {
        selected = list.filter(function (v) { return v.id === select.value; })[0] || null;
        if (selected && !isVariantAvailable(selected)) selected = null;
        if (onChange) onChange(selected);
      });
    }
    return { get selected() { return selected; }, select: select };
  }

  /* Quick-add / wishlist variant dialog: a native <select> in an accessible
     sheet. Used when a card product turns out to have variants. */
  var quickWrap = null;
  var quickLastFocus = null;
  var quickKeyHandler = null;
  function closeVariantPicker() {
    if (!quickWrap) return;
    var wrap = quickWrap;
    quickWrap = null;
    if (quickKeyHandler) { doc.removeEventListener('keydown', quickKeyHandler); quickKeyHandler = null; }
    if (doc.documentElement && doc.documentElement.classList) doc.documentElement.classList.remove('shop-quick-open');
    if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
    var focus = quickLastFocus;
    quickLastFocus = null;
    if (focus && focus.focus) focus.focus();
  }
  function openVariantPicker(product, opts) {
    opts = opts || {};
    var list = (product && product.variants) || [];
    if (!list.length) { if (opts.onAdd) opts.onAdd(null); return null; }
    closeVariantPicker();
    quickLastFocus = opts.trigger || doc.activeElement;
    var label = variantLabel(list);
    var wrap = doc.createElement('div');
    wrap.className = 'shop-quick-layer';
    wrap.innerHTML = '<div class="shop-quick__scrim" data-quick-close></div>' +
      '<section class="shop-quick" id="shop-quick-picker" role="dialog" aria-modal="true" aria-labelledby="shop-quick-title">' +
        '<div class="shop-quick__head">' +
          '<h2 class="shop-quick__title" id="shop-quick-title">' + esc(label) + ' «' + esc(product.name || '') + '»</h2>' +
          '<button type="button" class="shop-icon-btn" data-quick-close aria-label="بستن">' + icon('close') + '</button>' +
        '</div>' +
        '<div class="shop-quick__body">' +
          '<label class="shop-variants__label" for="shop-quick-select">' + esc(label) + '</label>' +
          '<select class="shop-select shop-quick__select" id="shop-quick-select" data-quick-select aria-label="' + esc(label) + '" dir="rtl">' +
            variantOptions(list, null) +
          '</select>' +
        '</div>' +
        '<div class="shop-quick__actions">' +
          '<button type="button" class="btn btn--primary btn--lg" id="shop-quick-add" data-quick-add disabled>افزودن به سبد</button>' +
          '<button type="button" class="btn btn--quiet" data-quick-close>بیخیال</button>' +
        '</div>' +
      '</section>';
    doc.body.appendChild(wrap);
    quickWrap = wrap;
    if (doc.documentElement && doc.documentElement.classList) doc.documentElement.classList.add('shop-quick-open');
    var select = wrap.querySelector('#shop-quick-select');
    var addBtn = wrap.querySelector('#shop-quick-add');
    function sync() { if (addBtn) addBtn.disabled = !select || !select.value; }
    if (select) select.addEventListener('change', sync);
    sync();
    quickKeyHandler = function (e) {
      if (e.key === 'Escape') { e.preventDefault(); closeVariantPicker(); return; }
      if (e.key !== 'Tab' || !wrap.querySelectorAll) return;
      var items = Array.prototype.slice.call(
        wrap.querySelectorAll('button:not([disabled]), select:not([disabled]), a[href], input')
      ).filter(function (el) { return el.offsetParent !== null; });
      if (!items.length) return;
      var first = items[0], last = items[items.length - 1];
      var active = doc.activeElement;
      var inside = wrap.contains ? wrap.contains(active) : false;
      if (e.shiftKey) {
        if (!inside || active === first) { e.preventDefault(); last.focus(); }
      } else if (!inside || active === last) {
        e.preventDefault(); first.focus();
      }
    };
    doc.addEventListener('keydown', quickKeyHandler);
    wrap.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('[data-quick-close]')) { closeVariantPicker(); return; }
      if (t.closest('[data-quick-add]')) {
        var v = list.filter(function (x) { return x.id === select.value; })[0];
        if (!v || !isVariantAvailable(v)) return;
        closeVariantPicker();
        if (opts.onAdd) opts.onAdd(v);
      }
    });
    if (select && select.focus) select.focus();
    return wrap;
  }

  var DETAIL_LABELS = {
    shade_code: 'کد رنگ', volume: 'حجم', weight: 'وزن', country: 'کشور سازنده',
    skin_type: 'نوع پوست', usage: 'کاربرد', ingredients: 'ترکیبات',
    how_to_use: 'روش استفاده', warnings: 'هشدارها', authenticity: 'اصالت کالا'
  };
  function breadcrumb(items) {
    var list = items || [];
    return '<nav class="shop-breadcrumb" aria-label="مسیر صفحه">' +
      list.map(function (it, i) {
        var sep = i > 0 ? icon('chevron-start', { rtl: false }) : '';
        var label = i === list.length - 1
          ? '<span aria-current="page">' + esc(it.name) + '</span>'
          : '<a href="' + esc(it.href) + '">' + esc(it.name) + '</a>';
        return sep + label;
      }).join('') +
    '</nav>';
  }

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
  /* True when the document was server-rendered by api/render. In that case the
     head (title/description/canonical/OG/JSON-LD) is already authoritative and
     client scripts must not rewrite it (especially never derive canonical from
     location.origin, which would break on preview/custom hosts). */
  function isSsr() {
    return !!(doc && doc.documentElement && doc.documentElement.getAttribute &&
      doc.documentElement.getAttribute('data-ssr'));
  }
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
    if (isSsr()) return;
    opts = opts || {};
    var canonical = opts.canonical || (SITE_ORIGIN + root.location.pathname);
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
    if (isSsr()) return;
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
     ShopCart dispatches dium:cart-added for the mini-cart. Products with
     variants open the native-select quick picker instead of adding a
     variant-less line. */
  var cardProductCache = {};
  function loadCardProduct(slug) {
    if (!slug || !root.ShopDB || typeof root.ShopDB.product !== 'function') return Promise.resolve(null);
    if (cardProductCache[slug]) return cardProductCache[slug];
    var p = root.ShopDB.product(slug).catch(function () {
      delete cardProductCache[slug];
      return null;
    });
    cardProductCache[slug] = p;
    return p;
  }
  function cardAddedFeedback(btn) {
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
  }
  function addCardSimple(btn, id) {
    root.ShopCart.add({
      product_id: id,
      variant_id: null,
      slug: btn.getAttribute('data-add-slug') || '',
      name: btn.getAttribute('data-add-name') || '',
      price: Number(btn.getAttribute('data-add-price')) || 0,
      image: btn.getAttribute('data-add-image') || '',
      qty: 1
    });
    cardAddedFeedback(btn);
  }
  function wireCardAdd() {
    doc.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-add-cart]') : null;
      if (!btn || btn.disabled || !root.ShopCart) return;
      e.preventDefault();
      e.stopPropagation();
      var id = btn.getAttribute('data-add-cart');
      if (!id) return;
      var slug = btn.getAttribute('data-add-slug') || '';
      if (!slug || !root.ShopDB || typeof root.ShopDB.product !== 'function') { addCardSimple(btn, id); return; }
      loadCardProduct(slug).then(function (p) {
        if (p && (p.variants || []).length) {
          openVariantPicker(p, {
            trigger: btn,
            onAdd: function (v) {
              root.ShopCart.add({
                product_id: p.id || id,
                variant_id: v.id,
                slug: p.slug || slug,
                name: p.name || btn.getAttribute('data-add-name') || '',
                variant_name: v.name || '',
                price: Number(v.price) || 0,
                image: p.image || btn.getAttribute('data-add-image') || '',
                qty: 1
              });
              cardAddedFeedback(btn);
            }
          });
        } else {
          addCardSimple(btn, id);
        }
      }).catch(function () { addCardSimple(btn, id); });
    });
  }
  if (doc && doc.addEventListener) wireCardAdd();

  var SITE_ORIGIN = 'https://diumgirl.ir';

  root.ShopUI = {
    origin: SITE_ORIGIN,
    esc: esc, price: price, fa: fa, discountPct: discountPct,
    card: card, grid: grid, gridHtml: gridHtml, empty: empty, error: error, skeleton: skeleton,
    categoryImage: categoryImage, categoryCard: categoryCard, brandChip: brandChip, logoIsPhoto: logoIsPhoto,
    gallery: gallery, galleryMarkup: galleryMarkup, variants: variants, variantsMarkup: variantsMarkup, variantLabel: variantLabel,
    variantOptions: variantOptions, openVariantPicker: openVariantPicker,
    closeVariantPicker: closeVariantPicker, breadcrumb: breadcrumb, details: details, toast: toast, share: share,
    setMeta: setMeta, jsonLd: jsonLd, isSsr: isSsr
  };
})(window, document);