/* shop-home.js — the storefront landing at "/": the hero slider, categories,
   brands and the newest products. Data comes only from ShopDB (anon RPCs). */
(function (root, doc) {
  'use strict';
  function $(s, c) { return (c || doc).querySelector(s); }
  function esc(s) { return root.ShopUI.esc(s); }
  function fa(v) {
    if (root.ShopI18n && typeof root.ShopI18n.faNum === 'function') return root.ShopI18n.faNum(v);
    return String(v);
  }
  function mediaUrl(path) {
    return root.ShopDB && root.ShopDB.mediaUrl ? root.ShopDB.mediaUrl(path) : path;
  }

  var DEFAULT_CTA_LABEL = 'شروع خرید';
  var DEFAULT_CTA_HREF = '/shop';

  function safeHref(href) {
    var h = String(href == null ? '' : href).trim();
    if (!h || /\s/.test(h)) return DEFAULT_CTA_HREF;
    if (/^\/(?!\/)/.test(h)) return h;
    if (/^https?:\/\//i.test(h)) return h;
    return DEFAULT_CTA_HREF;
  }

  function normalizeSlides(raw) {
    if (!Array.isArray(raw)) return [];
    var out = [];
    raw.forEach(function (s) {
      if (!s || typeof s !== 'object') return;
      var desktop = String(s.desktop == null ? '' : s.desktop).trim();
      var mobile = String(s.mobile == null ? '' : s.mobile).trim();
      if (!desktop && !mobile) return;
      out.push({
        desktop: desktop,
        mobile: mobile,
        cta_label: String(s.cta_label == null ? '' : s.cta_label).trim() || DEFAULT_CTA_LABEL,
        cta_href: safeHref(s.cta_href)
      });
    });
    return out;
  }

  function clampInterval(value) {
    if (value === null || value === undefined || value === '') return 5;
    var n = Number(value);
    if (!isFinite(n)) return 5;
    n = Math.floor(n);
    if (n < 0) return 0;
    if (n > 60) return 60;
    return n;
  }

  function slideMarkup(slide, index, total) {
    var active = index === 0;
    var desktopUrl = esc(mediaUrl(slide.desktop || slide.mobile));
    var mobileUrl = esc(mediaUrl(slide.mobile || slide.desktop));
    var source = (slide.mobile || slide.desktop)
      ? '<source media="(max-width: 767px)" ' +
        (active ? 'srcset="' + mobileUrl + '"' : 'data-srcset="' + mobileUrl + '"') + '>'
      : '';
    var img = active
      ? '<img class="shop-hero__img" src="' + desktopUrl + '" alt="" width="1600" height="667" loading="eager" fetchpriority="high" decoding="async">'
      : '<img class="shop-hero__img" data-src="' + desktopUrl + '" alt="" width="1600" height="667" loading="lazy" fetchpriority="low" decoding="async">';
    return '<div class="shop-hero__slide' + (active ? ' is-active' : '') + '" data-hero-slide' +
      ' role="group" aria-roledescription="slide" aria-label="' +
      esc('اسلاید ' + fa(index + 1) + ' از ' + fa(total)) + '"' +
      (active ? '' : ' aria-hidden="true" inert') + '>' +
      '<picture class="shop-hero__picture">' + source + img + '</picture>' +
      '<div class="shop-hero__actions">' +
        '<a class="btn btn--primary btn--lg shop-hero__cta"' + (active ? '' : ' tabindex="-1"') +
          ' href="' + esc(slide.cta_href) + '">' + esc(slide.cta_label) + '</a>' +
      '</div>' +
    '</div>';
  }

  function slidesMarkup(slides) {
    return (slides || []).map(function (s, i) { return slideMarkup(s, i, slides.length); }).join('');
  }

  function dotsMarkup(slides) {
    return (slides || []).map(function (_, i) {
      var active = i === 0;
      return '<button type="button" class="shop-hero__dot' + (active ? ' is-active' : '') +
        '" data-hero-dot="' + i + '" aria-label="' + esc('نمایش اسلاید ' + fa(i + 1)) + '"' +
        (active ? ' aria-current="true"' : '') + '>' +
        '<span class="shop-hero__dot-mark" aria-hidden="true"></span></button>';
    }).join('');
  }

  function stepIndex(index, delta, total) {
    if (!total) return 0;
    return ((index + delta) % total + total) % total;
  }

  function swipeStep(dx, dy) {
    if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy)) return 0;
    return dx < 0 ? 1 : -1;
  }

  function shouldAutoplay(count, interval, reducedMotion) {
    return count > 1 && interval > 0 && !reducedMotion;
  }

  function hydrateSlide(slide) {
    if (!slide || typeof slide.querySelector !== 'function') return;
    var source = slide.querySelector('source');
    if (source && !source.getAttribute('srcset')) {
      var dss = source.getAttribute('data-srcset');
      if (dss) {
        source.setAttribute('srcset', dss);
        source.removeAttribute('data-srcset');
      }
    }
    var img = slide.querySelector('img');
    if (img && !img.getAttribute('src')) {
      var ds = img.getAttribute('data-src');
      if (ds) {
        img.setAttribute('src', ds);
        img.removeAttribute('data-src');
      }
    }
  }

  function applyHero(settings) {
    var hero = $('#shop-hero');
    if (!hero || !settings) return;
    var desktop = String(settings.hero_desktop || '').trim();
    var mobile = String(settings.hero_mobile || '').trim();
    if (!desktop && !mobile) return;
    var huge = $('#shop-hero-img');
    var source = $('#shop-hero-mobile-src');
    var desktopUrl = root.ShopDB.mediaUrl(desktop || mobile);
    var mobileUrl = root.ShopDB.mediaUrl(mobile || desktop);
    if (source) source.srcset = mobileUrl;
    if (huge) {
      huge.src = desktopUrl;
      huge.removeAttribute('srcset');
    }
    hero.classList.remove('is-fallback');
    hero.classList.add('is-single');
  }

  function mountHero(rawSlides, rawInterval, opts) {
    opts = opts || {};
    var preserve = !!opts.preserveMarkup;
    var hero = $('#shop-hero');
    if (!hero) return false;
    var slides = normalizeSlides(rawSlides);
    if (!slides.length) return false;
    var host = $('#shop-hero-slides');
    if (!host) return false;

    hero.classList.remove('is-fallback');
    hero.classList.toggle('is-single', slides.length < 2);
    if (!preserve) host.innerHTML = slidesMarkup(slides);

    var slideEls = Array.prototype.slice.call(host.querySelectorAll('.shop-hero__slide'));
    var prevBtn = $('#shop-hero-prev');
    var nextBtn = $('#shop-hero-next');
    var dotsHost = $('#shop-hero-dots');
    if (dotsHost && !preserve) dotsHost.innerHTML = dotsMarkup(slides);
    var dotEls = dotsHost ? Array.prototype.slice.call(dotsHost.querySelectorAll('.shop-hero__dot')) : [];
    var single = slides.length < 2;
    if (prevBtn) prevBtn.hidden = single;
    if (nextBtn) nextBtn.hidden = single;
    if (dotsHost) dotsHost.hidden = single;

    var index = 0;
    var interval = clampInterval(rawInterval);
    var reduced = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    var auto = shouldAutoplay(slides.length, interval, reduced);
    var timer = null;
    var paused = { hover: false, focus: false, touch: false, hidden: !!doc.hidden };

    function applyActive(idx) {
      index = stepIndex(idx, 0, slides.length);
      slideEls.forEach(function (el, i) {
        var on = i === index;
        el.classList.toggle('is-active', on);
        if (on) {
          el.removeAttribute('aria-hidden');
          el.removeAttribute('inert');
          hydrateSlide(el);
        } else {
          el.setAttribute('aria-hidden', 'true');
          el.setAttribute('inert', '');
        }
        var cta = el.querySelector('.shop-hero__cta');
        if (cta) {
          if (on) cta.removeAttribute('tabindex');
          else cta.setAttribute('tabindex', '-1');
        }
      });
      dotEls.forEach(function (d, i) {
        d.classList.toggle('is-active', i === index);
        if (i === index) d.setAttribute('aria-current', 'true');
        else d.removeAttribute('aria-current');
      });
    }

    function isPaused() {
      return paused.hover || paused.focus || paused.touch || paused.hidden;
    }

    function syncTimer() {
      if (timer) { clearTimeout(timer); timer = null; }
      if (!auto || single || isPaused()) return;
      timer = setTimeout(function () {
        timer = null;
        if (isPaused()) return;
        applyActive(stepIndex(index, 1, slides.length));
        syncTimer();
      }, interval * 1000);
    }

    function go(delta) {
      if (single) return;
      applyActive(stepIndex(index, delta, slides.length));
      syncTimer();
    }

    if (prevBtn) prevBtn.addEventListener('click', function () { go(-1); });
    if (nextBtn) nextBtn.addEventListener('click', function () { go(1); });
    dotEls.forEach(function (d, i) {
      d.addEventListener('click', function () {
        if (i === index) return;
        applyActive(i);
        syncTimer();
      });
    });

    hero.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(-1); }
    });

    hero.addEventListener('pointerenter', function (e) {
      if (e.pointerType === 'mouse') { paused.hover = true; syncTimer(); }
    });
    hero.addEventListener('pointerleave', function (e) {
      if (e.pointerType === 'mouse') { paused.hover = false; syncTimer(); }
    });
    hero.addEventListener('focusin', function () { paused.focus = true; syncTimer(); });
    hero.addEventListener('focusout', function (e) {
      if (e.relatedTarget && hero.contains(e.relatedTarget)) return;
      paused.focus = false;
      syncTimer();
    });
    doc.addEventListener('visibilitychange', function () {
      paused.hidden = !!doc.hidden;
      syncTimer();
    });

    var touchX = 0, touchY = 0, touching = false;
    hero.addEventListener('touchstart', function (e) {
      var t = e.touches && e.touches[0];
      if (!t) return;
      touchX = t.clientX; touchY = t.clientY;
      touching = true; paused.touch = true; syncTimer();
    }, { passive: true });
    hero.addEventListener('touchend', function (e) {
      if (!touching) return;
      touching = false;
      var t = e.changedTouches && e.changedTouches[0];
      if (t) {
        var step = swipeStep(t.clientX - touchX, t.clientY - touchY);
        if (step) applyActive(stepIndex(index, step, slides.length));
      }
      paused.touch = false;
      syncTimer();
    }, { passive: true });
    hero.addEventListener('touchcancel', function () {
      touching = false; paused.touch = false; syncTimer();
    }, { passive: true });

    if (root.matchMedia) {
      var mq = root.matchMedia('(prefers-reduced-motion: reduce)');
      var onMotionChange = function () {
        reduced = !!mq.matches;
        auto = shouldAutoplay(slides.length, interval, reduced);
        syncTimer();
      };
      if (mq.addEventListener) mq.addEventListener('change', onMotionChange);
      else if (mq.addListener) mq.addListener(onMotionChange);
    }

    /* Smooth first paint: hydrate the remaining slides only after the first
       slide's image has loaded (or a short fallback delay), so the hero LCP is
       not competing with every slide image at once. */
    if (slides.length > 1) {
      var warmed = false;
      var warm = function () {
        if (warmed) return;
        warmed = true;
        slideEls.slice(1).forEach(hydrateSlide);
      };
      var firstImg = slideEls[0] && slideEls[0].querySelector('img');
      if (firstImg) {
        if (firstImg.complete) setTimeout(warm, 1200);
        else {
          firstImg.addEventListener('load', function () { setTimeout(warm, 200); }, { once: true });
          firstImg.addEventListener('error', function () { setTimeout(warm, 200); }, { once: true });
        }
      }
      setTimeout(warm, 2500);
    }

    applyActive(0);
    syncTimer();
    return true;
  }

  var SECTION_ORDER = [
    'home-delivery', 'shop-hero', 'home-brands-section', 'home-discounted-section',
    'home-categories-section', 'home-new-section', 'home-all-section', 'home-faq'
  ];
  var SECTION_LIMITS = { brands: 8, categories: 6, discounted: 12, newest: 12, all: 16 };

  function cleanList(value) {
    return Array.isArray(value) ? value.filter(function (x) { return x && typeof x === 'object'; }) : [];
  }

  /* Pure section planner: slices the single storefront_home() payload and
     decides which sections have content. Works with the pre-019 payload too
     (missing discounted/newest fall back to the products list). */
  function buildSections(home) {
    home = home || {};
    var brands = cleanList(home.brands);
    var categories = cleanList(home.categories);
    var all = cleanList(home.products);
    var discountedRaw = Array.isArray(home.discounted)
      ? cleanList(home.discounted)
      : all.filter(function (p) { return Number(p.compare_at) > Number(p.price); });
    var newestRaw = Array.isArray(home.newest) ? cleanList(home.newest) : all.slice();
    var discounted = discountedRaw.slice(0, SECTION_LIMITS.discounted);
    var newest = newestRaw.slice(0, SECTION_LIMITS.newest);
    var allList = all.slice(0, SECTION_LIMITS.all);
    var brandList = brands.slice(0, SECTION_LIMITS.brands);
    var categoryList = categories.slice(0, SECTION_LIMITS.categories);
    return {
      brands: brandList, brandsVisible: brandList.length > 0,
      discounted: discounted, discountedVisible: discounted.length > 0,
      categories: categoryList, categoriesVisible: categoryList.length > 0,
      newest: newest, newestVisible: newest.length > 0,
      all: allList, allVisible: allList.length > 0
    };
  }

  function scrollDelta(direction, step, rtl) {
    var amount = Math.max(1, Math.round(Number(step) || 0));
    if (direction === 'prev') return rtl ? amount : -amount;
    return rtl ? -amount : amount;
  }

  function rowStep(row) {
    var card = row && row.querySelector ? row.querySelector('.shop-card') : null;
    var w = card && card.getBoundingClientRect ? card.getBoundingClientRect().width : 0;
    var gap = 12;
    try {
      var cs = root.getComputedStyle ? root.getComputedStyle(row) : null;
      if (cs) gap = parseFloat(cs.columnGap || cs.gap) || gap;
    } catch (e) { /* keep default */ }
    return (w || 220) + gap;
  }

  function wireRowScrolling() {
    if (!doc.querySelectorAll) return;
    Array.prototype.forEach.call(doc.querySelectorAll('[data-home-scroll]'), function (btn) {
      btn.addEventListener('click', function () {
        var target = btn.getAttribute('data-home-target');
        var row = target && doc.getElementById ? doc.getElementById(target) : null;
        if (!row || !row.scrollBy) return;
        var dir = btn.getAttribute('data-home-scroll');
        var reduced = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
        var rtl = true;
        try {
          rtl = !doc.documentElement || doc.documentElement.dir !== 'ltr';
        } catch (e) { rtl = true; }
        var delta = scrollDelta(dir, rowStep(row), rtl);
        try {
          row.scrollBy({ left: delta, behavior: reduced ? 'auto' : 'smooth' });
        } catch (e) {
          row.scrollLeft += delta;
        }
      });
    });
  }

  function setSection(id, visible) {
    var el = doc.getElementById ? doc.getElementById(id) : $(id);
    if (el) el.hidden = !visible;
  }

  function paintBrands(items, visible) {
    var host = $('#home-brands');
    setSection('home-brands-section', visible);
    if (!host) return;
    if (!visible) { host.innerHTML = ''; return; }
    host.innerHTML = items.map(function (b) { return root.ShopUI.brandChip(b); }).join('');
  }

  function paintCategories(items, visible) {
    var host = $('#home-categories');
    setSection('home-categories-section', visible);
    if (!host) return;
    if (!visible) { host.innerHTML = ''; return; }
    host.innerHTML = items.map(function (c) { return root.ShopUI.categoryCard(c); }).join('');
  }

  function paintRow(sectionId, hostId, items, visible) {
    var host = doc.getElementById ? doc.getElementById(hostId) : $('#' + hostId);
    setSection(sectionId, visible);
    if (!host) return;
    if (!visible) { host.innerHTML = ''; return; }
    host.innerHTML = items.map(function (it) { return root.ShopUI.card(it); }).join('');
  }

  function paintAll(items, visible) {
    var host = $('#home-grid');
    setSection('home-all-section', visible);
    if (!host) return;
    if (!visible) { host.innerHTML = ''; return; }
    root.ShopUI.grid(items, host);
  }

  function hideLoadingSections() {
    ['home-brands-section', 'home-discounted-section', 'home-categories-section', 'home-new-section']
      .forEach(function (id) { setSection(id, false); });
    setSection('home-all-section', true);
  }

  function readSsrData() {
    if (!doc.getElementById) return null;
    var el = doc.getElementById('dium-ssr-data');
    if (!el || !el.textContent) return null;
    try { return JSON.parse(el.textContent); } catch (e) { return null; }
  }

  function boot() {
    var host = $('#home-root');
    if (!host) return;

    var origin = (root.ShopUI && root.ShopUI.origin) || 'https://diumgirl.ir';
    root.ShopUI.setMeta({
      title: 'دیوم | فروشگاه آنلاین لوازم آرایشی',
      description: 'فروشگاه آنلاین دیوم؛ خرید لوازم آرایشی با ارسال پستی و پرداخت کارت‌به‌کارت.',
      canonical: origin + '/',
      image: origin + '/assets/og/dium-og.jpg'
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

    wireRowScrolling();
    var ssr = readSsrData();
    var ssrHome = (ssr && ssr.route === 'home' && ssr.data && ssr.data.home) ? ssr.data.home : null;
    var homePromise = ssrHome ? Promise.resolve(ssrHome) : root.ShopDB.home();
    homePromise.then(function (home) {
      home = home || {};
      if (ssrHome) {
        /* Sections are already server-rendered; wire the slider without
           replacing markup so the hero LCP image is not re-requested. */
        if (root.ShopWishlist) root.ShopWishlist.paint();
        if (Array.isArray(home.hero_slides)) {
          root.ShopHome.mount(home.hero_slides, home.hero_interval, { preserveMarkup: true });
        } else {
          root.ShopDB.settings().then(applyHero).catch(function (e) { console.error(e); });
        }
        return;
      }
      var sections = buildSections(home);
      paintBrands(sections.brands, sections.brandsVisible);
      paintRow('home-discounted-section', 'home-discounted', sections.discounted, sections.discountedVisible);
      paintCategories(sections.categories, sections.categoriesVisible);
      paintRow('home-new-section', 'home-new', sections.newest, sections.newestVisible);
      paintAll(sections.all, sections.allVisible);
      if (root.ShopWishlist) root.ShopWishlist.paint();

      var slides = home.hero_slides;
      if (Array.isArray(slides)) {
        root.ShopHome.mount(slides, home.hero_interval);
      } else {
        /* pre-migration fallback: the single legacy hero image settings */
        root.ShopDB.settings().then(applyHero).catch(function (e) { console.error(e); });
      }
    }).catch(function (e) {
      hideLoadingSections();
      root.ShopUI.error($('#home-grid'), 'دریافت محصولات ناموفق بود. اتصال را بررسی کنید.');
      console.error(e);
    });
  }

  root.ShopHome = {
    DEFAULT_CTA_LABEL: DEFAULT_CTA_LABEL,
    DEFAULT_CTA_HREF: DEFAULT_CTA_HREF,
    safeHref: safeHref,
    normalizeSlides: normalizeSlides,
    clampInterval: clampInterval,
    slideMarkup: slideMarkup,
    slidesMarkup: slidesMarkup,
    dotsMarkup: dotsMarkup,
    stepIndex: stepIndex,
    swipeStep: swipeStep,
    shouldAutoplay: shouldAutoplay,
    SECTION_ORDER: SECTION_ORDER,
    SECTION_LIMITS: SECTION_LIMITS,
    buildSections: buildSections,
    scrollDelta: scrollDelta,
    readSsrData: readSsrData,
    mount: mountHero
  };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);
