/* shop-product.js — /product/:slug detail page: gallery, variants, quantity,
   add to cart, share, details and similar products. */
(function (root, doc) {
  'use strict';
  function $(s, c) { return (c || doc).querySelector(s); }
  function esc(s) { return root.ShopUI.esc(s); }
  function slugFromPath() {
    var parts = root.location.pathname.replace(/\/+$/, '').split('/');
    return decodeURIComponent(parts[parts.length - 1] || '');
  }
  function maxQtyFrom(settings) {
    if (root.ShopDB && typeof root.ShopDB.maxQtyPerLine === 'function') return root.ShopDB.maxQtyPerLine(settings);
    var n = Number(settings && settings.max_qty_per_line);
    if (!isFinite(n) || n < 1) n = 10;
    return Math.max(1, Math.min(999, Math.floor(n)));
  }
  function isAvailable(item) {
    return !!item && item.available !== false && item.in_stock !== false;
  }

  function notFound(host) {
    host.innerHTML = '<div class="shop-empty shop-empty--error">محصول پیدا نشد یا دیگر در فروشگاه نیست.' +
      '<a class="btn btn--primary btn--sm" href="/shop">بازگشت به فروشگاه</a></div>';
  }

  function readSsrData() {
    if (!doc.getElementById) return null;
    var el = doc.getElementById('dium-ssr-data');
    if (!el || !el.textContent) return null;
    try { return JSON.parse(el.textContent); } catch (e) { return null; }
  }

  /* Every real product gallery image (videos skipped). Falls back to the
     legacy single product.image field; never invents a placeholder image. */
  function productImages(p) {
    var list = Array.isArray(p && p.images) ? p.images.filter(function (img) {
      return img && img.kind !== 'video' && img.path;
    }) : [];
    if (list.length) {
      return list.map(function (img) {
        return img.primary ? root.ShopDB.photoUrl(img.path) : root.ShopDB.mediaUrl(img.path);
      });
    }
    return p && p.image ? [root.ShopDB.photoUrl(p.image)] : [];
  }

  /* Product + Offer JSON-LD shared by the Vercel renderer and the client
     fallback render. Prices are stored in integer toman; schema.org IRR is
     rial, so price is toman × 10. Availability is boolean-only from the same
     public rule as the buy box (`available !== false && in_stock !== false`).
     No ratings/reviews/priceValidUntil; variants use one Offer at the visible
     default product price (see docs/seo-audit.md). Missing images omitted. */
  function productSchema(p, opts) {
    opts = opts || {};
    var canonical = opts.url || '';
    var images = productImages(p);
    var toman = Number(p && p.price);
    if (!isFinite(toman) || toman < 0) toman = 0;
    var available = isAvailable(p);
    var description = String((p && (p.description || p.seo_description)) || '').replace(/\s+/g, ' ').trim();
    var data = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: String((p && p.name) || '').replace(/\s+/g, ' ').trim(),
      url: canonical,
      offers: {
        '@type': 'Offer',
        url: canonical,
        priceCurrency: 'IRR',
        price: Math.round(toman * 10),
        availability: available ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock'
      }
    };
    if (images.length) data.image = images;
    if (description) data.description = description;
    if (p && p.brand) {
      data.brand = { '@type': 'Brand', name: String(p.brand).replace(/\s+/g, ' ').trim() };
      if (opts.brandUrl) data.brand.url = opts.brandUrl;
    }
    return data;
  }

  function findBrandSlug(name, list) {
    var target = String(name || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!target || !Array.isArray(list)) return '';
    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      if (b && b.slug && String(b.name || '').replace(/\s+/g, ' ').trim().toLowerCase() === target) return String(b.slug);
    }
    return '';
  }

  /* Shared price block: used by the server-rendered PDP markup, the client
     render (paintPrice) and variant selection so HTML never diverges. */
  function priceMarkup(p, price, avail) {
    var compare = p.compare_at && p.compare_at > price
      ? '<span class="shop-price__was">' + esc(root.ShopUI.price(p.compare_at)) + '</span>' : '';
    var disc = p.compare_at > price ? Math.round((p.compare_at - price) * 100 / p.compare_at) : 0;
    return '<b class="shop-price__now">' + esc(root.ShopUI.price(price)) + '</b>' + compare +
      (disc ? '<span class="shop-pill shop-pill--disc">٪' + esc(root.ShopUI.fa(disc)) + '</span>' : '') +
      (avail ? '' : '<span class="shop-pill shop-pill--out">ناموجود</span>');
  }

  /* Pure markup for the whole PDP host. Shared by the Vercel renderer and the
     client render() below. opts.similar (array) pre-fills related products;
     when omitted the client fetches them after render. */
  function pdpMarkup(p, opts) {
    opts = opts || {};
    var categories = p.categories || [];
    var cat0 = categories[0];
    var similar = Array.isArray(opts.similar) ? opts.similar : null;
    var similarHtml = similar
      ? (similar.length
          ? similar.map(function (it) { return root.ShopUI.card(it); }).join('')
          : '<div class="shop-empty"><strong class="shop-empty__title">محصولی مشابهی نیست.</strong></div>')
      : '';
    var variantsInfo = root.ShopUI.variantsMarkup
      ? root.ShopUI.variantsMarkup(p, 'pdp-variants')
      : { hidden: !(p.variants || []).length, html: '' };
    var avail = isAvailable(p);
    var crumbs = [{ name: 'خانه', href: '/' }, { name: 'فروشگاه', href: '/shop' }];
    if (cat0) crumbs.push({ name: cat0.name, href: '/category/' + encodeURIComponent(cat0.slug) });
    crumbs.push({ name: p.name });
    var brandHref = opts.brandSlug ? '/brand/' + encodeURIComponent(opts.brandSlug) : '/brands';
    return root.ShopUI.breadcrumb(crumbs) +
      '<div class="shop-pdp">' +
        '<div class="shop-pdp__gallery" id="pdp-gallery">' + root.ShopUI.galleryMarkup(p) + '</div>' +
        '<div class="shop-pdp__info">' +
          '<div class="shop-pdp__buybox">' +
            '<a class="shop-pdp__brand" href="' + esc(brandHref) + '">' + esc(p.brand || '') + '</a>' +
            '<h1 class="shop-pdp__title">' + esc(p.name) + '</h1>' +
            '<div class="shop-pdp__price shop-price" id="pdp-price" aria-live="polite">' + priceMarkup(p, Number(p.price) || 0, avail) + '</div>' +
            (p.short_description ? '<p class="shop-pdp__short">' + esc(p.short_description) + '</p>' : '') +
            '<div class="shop-variants" id="pdp-variants"' + (variantsInfo.hidden ? ' hidden' : '') + '>' + variantsInfo.html + '</div>' +
            '<div class="shop-pdp__buy" id="pdp-buy">' +
              '<div class="shop-qty" role="group" aria-label="تعداد">' +
                '<button type="button" class="shop-qty__btn" id="pdp-minus" aria-label="کمتر">−</button>' +
                '<input class="shop-qty__input" id="pdp-qty" value="۱" inputmode="numeric" aria-label="تعداد">' +
                '<button type="button" class="shop-qty__btn" id="pdp-plus" aria-label="بیشتر">+</button>' +
              '</div>' +
              '<button type="button" class="btn btn--primary btn--lg grow" id="pdp-add"' + (avail ? '' : ' disabled') + '>افزودن به سبد</button>' +
            '</div>' +
            '<span class="shop-pdp__stock" id="pdp-stock-note" aria-live="polite"></span>' +
            '<span class="sr-only" id="pdp-qty-live" aria-live="polite"></span>' +
            '<div class="shop-pdp__actions">' +
              '<button type="button" class="btn btn--quiet btn--sm" id="pdp-share">' + root.ShopIcons.svg('share') + ' اشتراک‌گذاری</button>' +
              '<button type="button" class="btn btn--quiet btn--sm" id="pdp-wishlist" data-soon>' + root.ShopIcons.svg('heart') + ' علاقه‌مندی</button>' +
            '</div>' +
            '<div id="pdp-details">' + root.ShopUI.details(p.details) + '</div>' +
            (p.description ? '<div class="shop-pdp__desc">' + esc(p.description).replace(/\n/g, '<br>') + '</div>' : '') +
          '</div>' +
        '</div>' +
      '</div>' +
      '<section class="shop-section"><div class="shop-section__head"><h2 class="shop-section__title">محصولات مشابه</h2></div>' +
        '<div class="shop-grid" id="pdp-similar">' + similarHtml + '</div></section>' +
      '<div class="shop-sticky-buy glass glass--thick" id="pdp-sticky" hidden>' +
        '<span id="pdp-sticky-price">' + esc(root.ShopUI.price(p.price)) + '</span>' +
        '<button type="button" class="btn btn--primary" id="pdp-sticky-add"' + (avail ? '' : ' disabled') + '>افزودن به سبد</button>' +
      '</div>';
  }

  function render(host, p, settings, opts) {
    opts = opts || {};
    var categories = p.categories || [];
    var cat0 = categories[0];
    var maxPerLine = maxQtyFrom(settings);
    var preserve = !!opts.preserveMarkup;
    if (!preserve) host.innerHTML = pdpMarkup(p, opts);

    var gallery = root.ShopUI.gallery(p, $('#pdp-gallery'));

    var selected = null;
    var qty = 1;
    var qtyInput = $('#pdp-qty');

    function variantPrice() { return selected ? selected.price : p.price; }
    function available() { return isAvailable(selected || p); }
    function maxQty() { return maxPerLine; }
    function paintQty() {
      var plus = $('#pdp-plus'), minus = $('#pdp-minus'), note = $('#pdp-stock-note');
      var m = maxQty();
      if (plus) plus.disabled = !available() || qty >= m;
      if (minus) minus.disabled = qty <= 1;
      if (note) note.textContent = '';
    }
    function paintPrice() {
      var price = variantPrice();
      $('#pdp-price').innerHTML = priceMarkup(p, price, available());
      var sp = $('#pdp-sticky-price'); if (sp) sp.textContent = root.ShopUI.price(price);
      var add = $('#pdp-add'), sadd = $('#pdp-sticky-add');
      if (add) add.disabled = !available();
      if (sadd) sadd.disabled = !available();
      paintQty();
    }

    root.ShopUI.variants(p, $('#pdp-variants'), function (v) {
      selected = v;
      if (v && v.swatch_image && gallery && gallery.showImage) gallery.showImage(v.swatch_image);
      if (qty > maxQty()) setQty(maxQty());
      paintPrice();
    });
    paintPrice();

    function readQty() {
      var n = Number(root.ShopI18n.toEnDigits(qtyInput.value));
      return Math.max(1, Math.min(maxQty(), isFinite(n) && n > 0 ? Math.floor(n) : 1));
    }
    function setQty(n) {
      qty = Math.max(1, Math.min(maxQty(), Math.floor(n) || 1));
      qtyInput.value = root.ShopI18n.faNum(qty);
      var live = $('#pdp-qty-live');
      if (live) live.textContent = 'تعداد: ' + root.ShopI18n.faNum(qty);
      paintQty();
    }
    setQty(1);
    $('#pdp-minus').addEventListener('click', function () { setQty(qty - 1); });
    $('#pdp-plus').addEventListener('click', function () { setQty(qty + 1); });
    qtyInput.addEventListener('change', function () { setQty(readQty()); });

    function add() {
      if ((p.variants || []).length && !selected) { root.ShopUI.toast('ابتدا نوع محصول را انتخاب کنید.'); return; }
      if (!available()) { root.ShopUI.toast('این محصول موجود نیست.'); return; }
      var max = maxQty(), requested = readQty();
      var existing = root.ShopCart.read().filter(function (x) {
        return x.product_id === p.id && (x.variant_id || null) === (selected ? selected.id : null);
      })[0];
      var have = existing ? (Number(existing.qty) || 0) : 0;
      if (have >= max) {
        root.ShopUI.toast('حداکثر تعداد مجاز برای هر قلم در سبد خرید است.');
        return;
      }
      var qtyToAdd = requested;
      if (have + qtyToAdd > max) qtyToAdd = Math.max(1, max - have);
      root.ShopCart.add({
        product_id: p.id,
        variant_id: selected ? selected.id : null,
        slug: p.slug,
        name: p.name,
        variant_name: selected ? selected.name : '',
        price: variantPrice(),
        image: p.image,
        qty: qtyToAdd,
        max: max
      });
      root.ShopUI.toast(qtyToAdd < requested ? 'تعداد به حداکثر مجاز هر قلم محدود شد.' : 'به سبد خرید اضافه شد.');
    }
    $('#pdp-add').addEventListener('click', add);
    $('#pdp-sticky-add').addEventListener('click', add);
    $('#pdp-share').addEventListener('click', function () { root.ShopUI.share(p); });
    var wishBtn = $('#pdp-wishlist');
    if (wishBtn) {
      wishBtn.removeAttribute('data-soon');
      wishBtn.setAttribute('data-wish', p.id);
      wishBtn.setAttribute('data-wish-slug', p.slug || '');
      wishBtn.setAttribute('data-wish-name', p.name);
      wishBtn.setAttribute('data-wish-price', String(p.price));
      wishBtn.setAttribute('data-wish-image', p.image || '');
      if (root.ShopWishlist) root.ShopWishlist.paint();
    }

    var buy = $('#pdp-buy'), sticky = $('#pdp-sticky');
    if (buy && sticky && 'IntersectionObserver' in root) {
      new root.IntersectionObserver(function (entries) {
        sticky.hidden = entries[0].isIntersecting;
      }, { threshold: 0 }).observe(buy);
    }

    var similarHost = $('#pdp-similar');
    if (similarHost) {
      if (Array.isArray(opts.similar)) {
        if (!preserve) root.ShopUI.grid(opts.similar, similarHost);
      } else {
        var cat = categories[0] && categories[0].slug;
        if (cat) {
          root.ShopDB.search({ p_category: cat, p_limit: 8 }).then(function (r) {
            var items = (r.items || []).filter(function (x) { return x.id !== p.id; }).slice(0, 4);
            root.ShopUI.grid(items, similarHost);
          }).catch(function () { root.ShopUI.empty(similarHost, 'محصول مشابهی نیست.'); });
        } else {
          root.ShopUI.empty(similarHost, 'محصولی مشابهی نیست.');
        }
      }
    }

    var origin = root.ShopUI.origin || 'https://diumgirl.ir';
    var url = origin + '/product/' + encodeURIComponent(p.slug || '');
    var images = productImages(p);
    var brandSlug = opts.brandSlug || '';
    root.ShopUI.setMeta({
      title: p.seo_title || ((p.name || 'محصول') + ' | دیوم'),
      description: p.seo_description || p.short_description || p.description ||
        ((p.name || 'محصول') + (p.brand ? ' از برند ' + p.brand : '') + ' در فروشگاه اینترنتی دیوم.'),
      canonical: url,
      type: 'product',
      image: images[0] || undefined
    });
    root.ShopUI.jsonLd('ld-product', productSchema(p, {
      url: url,
      brandUrl: brandSlug ? origin + '/brand/' + encodeURIComponent(brandSlug) : ''
    }));

    /* Client fallback (non-SSR shell): resolve the brand slug after paint so
       the brand chip still points at /brand/:slug when the list is available. */
    if (!brandSlug && p.brand && !root.ShopUI.isSsr() && root.ShopDB && typeof root.ShopDB.brands === 'function') {
      root.ShopDB.brands().then(function (list) {
        var slug = findBrandSlug(p.brand, list);
        if (!slug) return;
        var link = host.querySelector ? host.querySelector('.shop-pdp__brand') : null;
        if (link) link.setAttribute('href', '/brand/' + encodeURIComponent(slug));
        root.ShopUI.jsonLd('ld-product', productSchema(p, {
          url: url,
          brandUrl: origin + '/brand/' + encodeURIComponent(slug)
        }));
      }).catch(function () {});
    }
  }

  function boot() {
    var host = $('#product-root');
    if (!host) return;
    var slug = slugFromPath();
    var ssr = readSsrData();
    if (ssr && ssr.route === 'product' && ssr.data && ssr.data.product && ssr.data.product.slug === slug) {
      render(host, ssr.data.product, ssr.data.settings || {}, {
        similar: Array.isArray(ssr.data.similar) ? ssr.data.similar : [],
        brandSlug: ssr.data.brandSlug || '',
        preserveMarkup: true
      });
      return;
    }
    host.innerHTML = '<div class="shop-empty">در حال بارگذاری…</div>';
    if (!slug) { notFound(host); return; }
    root.ShopDB.product(slug).then(function (p) {
      if (!p) { notFound(host); return null; }
      var settingsP = root.ShopDB && typeof root.ShopDB.settings === 'function'
        ? root.ShopDB.settings().catch(function () { return {}; })
        : Promise.resolve({});
      return settingsP.then(function (s) { render(host, p, s || {}); });
    }).catch(function (e) {
      root.ShopUI.error(host, 'دریافت محصول ناموفق بود. اتصال را بررسی کنید.');
      console.error(e);
    });
  }

  root.ShopProduct = {
    markup: pdpMarkup,
    priceMarkup: priceMarkup,
    productImages: productImages,
    productSchema: productSchema,
    findBrandSlug: findBrandSlug,
    render: render,
    notFound: notFound,
    readSsrData: readSsrData
  };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);
