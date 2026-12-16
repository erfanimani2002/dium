/* shop.js — storefront base behaviour: sticky header, mobile drawer (focus
   trap), cart badge from local storage, search routing. Phase 1 only; catalog
   data and cart/checkout logic arrive in later phases. No dependencies. */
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

  function wireHeaderShrink() {
    var header = $('#shop-header');
    if (!header) return;
    var onScroll = function () {
      header.classList.toggle('is-scrolled', root.scrollY > 8);
    };
    root.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  function wireDrawer() {
    var drawer = $('#shop-drawer');
    var scrim = $('#shop-scrim');
    var openBtn = $('#shop-menu-btn');
    var closeBtn = $('#shop-drawer-close');
    if (!drawer || !openBtn) return;
    var lastFocus = null;

    function focusables() {
      return $all('a[href], button:not([disabled]), input, [tabindex]:not([tabindex="-1"])', drawer)
        .filter(function (el) { return el.offsetParent !== null; });
    }

    function open() {
      lastFocus = doc.activeElement;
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
    wireDrawer();
    wireSearch();
    wireSoon();
    wireYear();
    paintCartBadge();
    root.addEventListener('storage', function (e) { if (!e.key || e.key === CART_KEY) paintCartBadge(); });
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);