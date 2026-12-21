/* shop.js — storefront base behaviour: sticky header, mobile drawer (lazy
   categories section + focus trap), cart badge from local storage, search
   routing. No dependencies. */
(function (root, doc) {
  'use strict';

  var CART_KEY = 'dium-shop-cart';

  function $(sel, ctx) { return (ctx || doc).querySelector(sel); }
  function $all(sel, ctx) { return Array.prototype.slice.call((ctx || doc).querySelectorAll(sel)); }

  function readCart() {
    try {
      var raw = root.localStorage.getItem(CART_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }

  function cartCount() {
    return readCart().reduce(function (sum, line) {
      var qty = Number(line && line.qty);
      return sum + (isFinite(qty) && qty > 0 ? qty : 0);
    }, 0);
  }

  function paintCartBadge() {
    var badge = $('#shop-cart-count');
    if (!badge) return;
    var n = cartCount();
    badge.textContent = root.ShopI18n ? root.ShopI18n.faNum(n) : String(n);
    badge.hidden = n === 0;
  }

  /* Pure scroll-direction decision for the mobile auto-hiding header.
     Returns { hidden, anchor }: `anchor` only advances when the threshold is
     crossed (or at the top / while suppressed), so small scroll gestures
     accumulate instead of firing on every pixel. Negative scrollY (rubber
     band) is clamped to 0 and always shows the header. */
  function headerScrollStep(prevY, y, opts) {
    opts = opts || {};
    var threshold = Number(opts.threshold);
    if (!isFinite(threshold) || threshold <= 0) threshold = 10;
    var top = opts.top == null ? 8 : Number(opts.top);
    if (!isFinite(top) || top < 0) top = 8;
    var prev = Math.max(0, Number(prevY) || 0);
    var cur = Math.max(0, Number(y) || 0);
    var hidden = !!opts.hidden;
    if (cur <= top) return { hidden: false, anchor: cur };
    if (opts.suppressed) return { hidden: false, anchor: cur };
    var delta = cur - prev;
    if (delta > threshold) return { hidden: true, anchor: cur };
    if (delta < -threshold) return { hidden: false, anchor: cur };
    return { hidden: hidden, anchor: prev };
  }
  root.ShopHeaderScroll = { step: headerScrollStep };

  function wireHeaderShrink() {
    var header = $('#shop-header');
    if (!header) return;
    var desktop = root.matchMedia ? root.matchMedia('(min-width: 1024px)') : null;
    var hidden = false;
    var anchor = Math.max(0, Number(root.scrollY) || 0);
    var ticking = false;

    function isDesktop() {
      if (desktop) return !!desktop.matches;
      return (Number(root.innerWidth) || 0) >= 1024;
    }
    function focusInHeader() {
      var a = doc.activeElement;
      return !!(a && header.contains && header.contains(a));
    }
    function overlayOpen() {
      var html = doc.documentElement;
      if (html && html.classList &&
        (html.classList.contains('shop-drawer-open') ||
         html.classList.contains('shop-terms-open') ||
         html.classList.contains('shop-quick-open') ||
         html.classList.contains('shop-lightbox-open'))) return true;
      var mini = doc.getElementById('shop-mini');
      if (mini && !mini.hidden) return true;
      var suggest = doc.getElementById('shop-suggest');
      return !!(suggest && !suggest.hidden);
    }
    function apply(next) {
      hidden = !!next;
      header.classList.toggle('is-hidden', hidden);
    }
    function show(syncAnchor) {
      apply(false);
      if (syncAnchor) anchor = Math.max(0, Number(root.scrollY) || 0);
    }
    function evaluate() {
      ticking = false;
      var y = Math.max(0, Number(root.scrollY) || 0);
      header.classList.toggle('is-scrolled', y > 8);
      if (isDesktop()) {
        anchor = y;
        apply(false);
        return;
      }
      var suppress = overlayOpen() || focusInHeader();
      var res = headerScrollStep(anchor, y, { hidden: hidden, suppressed: suppress });
      anchor = res.anchor;
      apply(res.hidden);
    }
    function onScroll() {
      if (ticking) return;
      if (!root.requestAnimationFrame) { evaluate(); return; }
      ticking = true;
      root.requestAnimationFrame(evaluate);
    }
    function forceShow() { show(true); }
    root.addEventListener('scroll', onScroll, { passive: true });
    root.addEventListener('resize', forceShow);
    root.addEventListener('load', forceShow);
    root.addEventListener('pageshow', forceShow);
    root.addEventListener('hashchange', forceShow);
    root.addEventListener('popstate', forceShow);
    root.addEventListener('dium:cart-added', forceShow);
    if (desktop && desktop.addEventListener) desktop.addEventListener('change', forceShow);
    else if (desktop && desktop.addListener) desktop.addListener(forceShow);
    doc.addEventListener('focusin', function (e) {
      if (e && e.target && header.contains && header.contains(e.target)) show(true);
    });
    doc.addEventListener('click', function (e) {
      var t = e && e.target;
      var link = t && t.closest ? t.closest('a[href^="#"]') : null;
      if (link) show(true);
      if (root.requestAnimationFrame) {
        root.requestAnimationFrame(function () { if (overlayOpen()) show(true); });
      }
    }, true);
    if (root.MutationObserver && doc.documentElement) {
      try {
        new root.MutationObserver(function () {
          if (overlayOpen() || focusInHeader()) show(true);
        }).observe(doc.documentElement, { attributes: true, attributeFilter: ['class'] });
      } catch (e) { /* ignore */ }
    }
    apply(false);
    header.classList.toggle('is-scrolled', anchor > 8);
  }

  /* Category / brand rails: overflow-only RTL-aware arrows, wheel + drag
     scrolling and focus reveal. On desktop the rails become wrapping grids
     (no overflow), so the arrows hide themselves. */
  function wireRails() {
    if (!doc.querySelectorAll) return;
    function rtlOf(el) {
      try {
        var cs = root.getComputedStyle ? root.getComputedStyle(el) : null;
        if (cs && cs.direction) return cs.direction === 'rtl';
      } catch (e) { /* ignore */ }
      return !doc.documentElement || doc.documentElement.dir !== 'ltr';
    }
    function maxScroll(el) { return Math.max(0, el.scrollWidth - el.clientWidth); }
    function schemeOf(el) {
      if (!rtlOf(el)) return 'ltr';
      if (el.scrollLeft > 0) return 'pos';
      return 'neg';
    }
    function posOf(el) {
      var scheme = schemeOf(el);
      if (scheme === 'ltr') return Math.max(0, el.scrollLeft);
      if (scheme === 'neg') return Math.max(0, -el.scrollLeft);
      return Math.max(0, maxScroll(el) - el.scrollLeft);
    }
    function scrollToPos(el, pos, smooth) {
      var scheme = schemeOf(el);
      var max = maxScroll(el);
      var p = Math.max(0, Math.min(max, pos));
      var left = scheme === 'ltr' ? p : (scheme === 'neg' ? -p : max - p);
      try { el.scrollTo({ left: left, behavior: smooth ? 'smooth' : 'auto' }); }
      catch (e) { el.scrollLeft = left; }
    }
    function reduced() {
      try { return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); }
      catch (e) { return false; }
    }
    Array.prototype.forEach.call(doc.querySelectorAll('[data-shop-rail]'), function (wrap) {
      var id = wrap.getAttribute('data-shop-rail');
      var el = id && doc.getElementById ? doc.getElementById(id) : null;
      if (!el) return;
      var nav = doc.querySelector ? doc.querySelector('[data-rail-nav="' + id + '"]') : null;
      var prev = null, next = null;
      var btns = doc.querySelectorAll ? doc.querySelectorAll('[data-rail-scroll][data-rail-target="' + id + '"]') : [];
      Array.prototype.forEach.call(btns, function (b) {
        if (b.getAttribute('data-rail-scroll') === 'prev') prev = b;
        if (b.getAttribute('data-rail-scroll') === 'next') next = b;
      });
      var overflow = false;
      function update() {
        var max = maxScroll(el);
        overflow = max > 2;
        wrap.classList.toggle('is-overflowing', overflow);
        if (nav) nav.hidden = !overflow;
        if (!overflow) {
          wrap.classList.add('at-start');
          wrap.classList.add('at-end');
          if (prev) prev.disabled = true;
          if (next) next.disabled = true;
          return;
        }
        var p = posOf(el);
        var atStart = p <= 2;
        var atEnd = p >= max - 2;
        wrap.classList.toggle('at-start', atStart);
        wrap.classList.toggle('at-end', atEnd);
        if (prev) prev.disabled = atStart;
        if (next) next.disabled = atEnd;
      }
      function step(dir) {
        var amount = Math.max(180, Math.round(el.clientWidth * 0.8));
        var p = posOf(el);
        scrollToPos(el, dir === 'next' ? p + amount : p - amount, !reduced());
      }
      if (prev) prev.addEventListener('click', function () { step('prev'); });
      if (next) next.addEventListener('click', function () { step('next'); });
      el.addEventListener('scroll', update, { passive: true });
      el.addEventListener('wheel', function (e) {
        if (!overflow) return;
        var dy = Number(e.deltaY) || 0;
        var dx = Number(e.deltaX) || 0;
        if (Math.abs(dy) <= Math.abs(dx)) return;
        var max = maxScroll(el);
        var target = posOf(el) + dy;
        if (target <= 0 || target >= max) return;
        if (e.preventDefault) e.preventDefault();
        el.scrollLeft += schemeOf(el) === 'ltr' ? dy : -dy;
      }, { passive: false });
      var down = false, moved = false, startX = 0, startLeft = 0, suppress = false;
      el.addEventListener('pointerdown', function (e) {
        if (!overflow || e.pointerType === 'touch') return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        down = true; moved = false;
        startX = e.clientX;
        startLeft = el.scrollLeft;
      });
      el.addEventListener('pointermove', function (e) {
        if (!down) return;
        var delta = e.clientX - startX;
        if (!moved && Math.abs(delta) > 6) {
          moved = true;
          el.classList.add('is-dragging');
          try { if (el.setPointerCapture && e.pointerId != null) el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        }
        if (moved) el.scrollLeft = startLeft - delta;
      });
      function endDrag() {
        if (!down) return;
        down = false;
        el.classList.remove('is-dragging');
        if (moved) {
          suppress = true;
          setTimeout(function () { suppress = false; }, 0);
        }
        moved = false;
      }
      el.addEventListener('pointerup', endDrag);
      el.addEventListener('pointercancel', endDrag);
      el.addEventListener('lostpointercapture', endDrag);
      el.addEventListener('click', function (e) {
        if (suppress) {
          if (e.preventDefault) e.preventDefault();
          if (e.stopPropagation) e.stopPropagation();
        }
      }, true);
      el.addEventListener('dragstart', function (e) { if (overflow && e.preventDefault) e.preventDefault(); });
      el.addEventListener('focusin', function (e) {
        var t = e.target;
        if (!overflow || !t || !t.scrollIntoView) return;
        try { t.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduced() ? 'auto' : 'smooth' }); } catch (err) { /* ignore */ }
      });
      if (root.MutationObserver) {
        try { new root.MutationObserver(update).observe(el, { childList: true, subtree: true }); } catch (e) { /* ignore */ }
      }
      if (root.ResizeObserver) {
        try { new root.ResizeObserver(update).observe(el); } catch (e) { /* ignore */ }
      }
      root.addEventListener('resize', update);
      update();
      setTimeout(update, 400);
    });
  }

  /* Mobile drawer categories: rendered lazily from the home RPC on first open,
     with loading / empty / error (retry) states and the current category marked. */
  function drawerCategories() {
    var host = $('#shop-drawer-cats');
    if (!host || !root.ShopDB || !root.ShopUI) return null;
    var loaded = false;
    var loading = false;

    function currentSlug() {
      var m = /^\/category\/([^/]+)/.exec(root.location.pathname || '');
      if (!m) return '';
      try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
    }

    function categoryRow(c) {
      var slug = String((c && c.slug) || '');
      var active = !!slug && currentSlug() === slug;
      var src = root.ShopUI.categoryImage(c);
      var media = src
        ? '<img src="' + root.ShopUI.esc(src) + '" alt="" width="40" height="40" loading="lazy">'
        : (root.ShopIcons ? root.ShopIcons.svg('grid') : '');
      return '<a class="shop-drawer__cat" href="/category/' + encodeURIComponent(slug) + '"' +
        (active ? ' aria-current="page"' : '') + '>' +
        '<span class="shop-drawer__cat-media" aria-hidden="true">' + media + '</span>' +
        '<span class="shop-drawer__cat-name">' + root.ShopUI.esc((c && c.name) || '') + '</span>' +
        '<span class="shop-drawer__cat-arrow" aria-hidden="true">' + (root.ShopIcons ? root.ShopIcons.svg('chevron-start') : '') + '</span>' +
      '</a>';
    }

    function render(list) {
      var cats = (list || []).filter(function (c) { return c && c.slug && c.name; });
      if (!cats.length) {
        var emptyText = root.ShopI18n ? root.ShopI18n.t('emptyCategories') : 'دسته‌بندی‌ها به‌زودی اضافه می‌شوند.';
        host.innerHTML = '<span class="shop-drawer__cats-note">' + root.ShopUI.esc(emptyText) + '</span>';
        return;
      }
      host.innerHTML = cats.map(categoryRow).join('');
    }

    function fail() {
      host.innerHTML = '<div class="shop-drawer__cats-error">' +
        '<p>دریافت دسته‌بندی‌ها ناموفق بود.</p>' +
        '<button type="button" class="shop-drawer__cats-retry" data-drawer-cats-retry>تلاش دوباره</button>' +
      '</div>';
      var retry = host.querySelector('[data-drawer-cats-retry]');
      if (retry) retry.addEventListener('click', function () { load(true); });
    }

    function load(force) {
      if (loading || (loaded && !force)) return;
      loading = true;
      if (!loaded) host.innerHTML = '<span class="shop-drawer__cats-note">در حال بارگذاری…</span>';
      root.ShopDB.home().then(function (home) {
        loading = false;
        loaded = true;
        render(home && home.categories);
      }).catch(function () {
        loading = false;
        fail();
      });
    }

    return { load: function () { load(false); } };
  }

  function wireDrawer() {
    var drawer = $('#shop-drawer');
    var scrim = $('#shop-scrim');
    var openBtn = $('#shop-menu-btn');
    var closeBtn = $('#shop-drawer-close');
    if (!drawer || !openBtn) return;
    var lastFocus = null;
    var cats = drawerCategories();

    function focusables() {
      return $all('a[href], button:not([disabled]), input, [tabindex]:not([tabindex="-1"])', drawer)
        .filter(function (el) { return el.offsetParent !== null; });
    }

    function open() {
      lastFocus = (doc.activeElement && doc.activeElement !== doc.body) ? doc.activeElement : openBtn;
      drawer.hidden = false;
      if (scrim) scrim.hidden = false;
      doc.documentElement.classList.add('shop-drawer-open');
      openBtn.setAttribute('aria-expanded', 'true');
      var reveal = function () {
        drawer.classList.add('is-open');
        if (scrim) scrim.classList.add('is-open');
      };
      if (root.requestAnimationFrame) root.requestAnimationFrame(function () { root.requestAnimationFrame(reveal); });
      else reveal();
      if (cats) cats.load();
      var first = focusables()[0];
      if (first) first.focus();
    }

    function close() {
      drawer.classList.remove('is-open');
      if (scrim) scrim.classList.remove('is-open');
      drawer.hidden = true;
      if (scrim) scrim.hidden = true;
      doc.documentElement.classList.remove('shop-drawer-open');
      openBtn.setAttribute('aria-expanded', 'false');
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }

    openBtn.addEventListener('click', open);
    if (closeBtn) closeBtn.addEventListener('click', close);
    if (scrim) scrim.addEventListener('click', close);

    doc.addEventListener('keydown', function (e) {
      if (drawer.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab') return;
      var items = focusables();
      if (!items.length) return;
      var first = items[0];
      var last = items[items.length - 1];
      if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
    });
  }

  function wireSearch() {
    var form = $('#shop-search');
    if (!form) return;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var input = form.querySelector('input[name="q"]');
      var q = input ? String(input.value || '').trim() : '';
      if (!q) return;
      root.location.href = '/shop?q=' + encodeURIComponent(q);
    });
  }

  function wireYear() {
    var y = $('#shop-year');
    if (y) y.textContent = new Intl.DateTimeFormat('fa-IR', { year: 'numeric' }).format(new Date());
  }

  /* Phase 1: routes that arrive in later phases must not 404. */
  function wireSoon() {
    var notice = $('#shop-notice');
    var timer = null;
    $all('[data-soon]').forEach(function (el) {
      el.addEventListener('click', function (e) {
        e.preventDefault();
        if (!notice) return;
        notice.textContent = root.ShopI18n ? root.ShopI18n.t('comingSoon') + ' — این بخش به‌زودی اضافه می‌شود.' : 'به‌زودی';
        notice.hidden = false;
        clearTimeout(timer);
        timer = setTimeout(function () { notice.hidden = true; }, 2600);
      });
    });
  }

  /* All user-facing strings live in shop-i18n.js. */
  function applyI18n() {
    if (!root.ShopI18n) return;
    $all('[data-i18n]').forEach(function (el) { el.textContent = root.ShopI18n.t(el.getAttribute('data-i18n')); });
    $all('[data-i18n-placeholder]').forEach(function (el) { el.setAttribute('placeholder', root.ShopI18n.t(el.getAttribute('data-i18n-placeholder'))); });
    $all('[data-i18n-aria]').forEach(function (el) { el.setAttribute('aria-label', root.ShopI18n.t(el.getAttribute('data-i18n-aria'))); });
  }

  function boot() {
    applyI18n();
    wireHeaderShrink();
    wireRails();
    wireDrawer();
    wireSearch();
    if (root.ShopSearch) root.ShopSearch.attach();
    wireSoon();
    wireYear();
    paintCartBadge();
    root.addEventListener('storage', function (e) { if (!e.key || e.key === CART_KEY) paintCartBadge(); });
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);