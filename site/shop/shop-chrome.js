/* shop-chrome.js — presentational shell behaviour for the storefront:
   hydrates the shared icon set, builds the mobile bottom tab bar with its
   sliding lens, keeps cart badges in sync, pauses the ambient layer when the
   tab is hidden, and wraps the existing #shop-filters form in a glass sheet on
   phones. It never fetches, never computes money and never changes a hook. */
(function (root, doc) {
  'use strict';

  var TABS = [
    { key: 'home', href: '/', icon: 'home', label: 'خانه' },
    { key: 'shop', href: '/shop', icon: 'store', label: 'فروشگاه' },
    { key: 'brands', href: '/brands', icon: 'tag', label: 'برندها' },
    { key: 'cart', href: '/cart', icon: 'cart', label: 'سبد خرید', badge: true },
    { key: 'wishlist', href: '/wishlist', icon: 'heart', label: 'علاقه‌مندی‌ها' }
  ];

  function svg(name) {
    return root.ShopIcons ? root.ShopIcons.svg(name) : '';
  }

  function hydrateIcons() {
    Array.prototype.forEach.call(doc.querySelectorAll('[data-shop-icon]'), function (el) {
      var name = el.getAttribute('data-shop-icon');
      if (!name) return;
      el.innerHTML = svg(name);
      el.removeAttribute('data-shop-icon');
      el.classList.add('icon-slot');
    });
  }

  function currentIndex(page) {
    var path = root.location.pathname.replace(/\/+$/, '') || '/';
    if (page === 'cart' || path === '/cart') return 3;
    if (page === 'wishlist' || path === '/wishlist') return 4;
    if (page === 'brands' || path === '/brands') return 2;
    if (page === 'catalog' || page === 'product' || page === 'brand' || page === 'category') return 1;
    if (page === 'home' || path === '/') return 0;
    return -1;
  }

  function buildTabbar() {
    if (!doc.body || !doc.body.classList.contains('shop-body')) return null;
    if (doc.getElementById('shop-tabbar')) return doc.getElementById('shop-tabbar');
    var page = doc.body.getAttribute('data-shop-page');
    var active = currentIndex(page);

    var nav = doc.createElement('nav');
    nav.id = 'shop-tabbar';
    nav.className = 'shop-tabbar glass';
    nav.setAttribute('aria-label', 'ناوبری اصلی');
    nav.style.setProperty('--i', String(active < 0 ? 0 : active));

    var lens = doc.createElement('span');
    lens.className = 'shop-tabbar__lens';
    lens.setAttribute('aria-hidden', 'true');
    if (active < 0) lens.style.display = 'none';
    nav.appendChild(lens);

    TABS.forEach(function (tab, i) {
      var a = doc.createElement('a');
      a.className = 'shop-tabbar__item' + (i === active ? ' is-active' : '');
      a.href = tab.href;
      if (i === active) a.setAttribute('aria-current', 'page');
      a.innerHTML = svg(tab.icon) + '<span class="shop-tabbar__label">' + tab.label + '</span>' +
        (tab.badge ? '<span class="shop-tabbar__badge" data-tab-cart hidden>۰</span>' : '');
      nav.appendChild(a);
    });

    doc.body.appendChild(nav);
    var hide = page === 'checkout' || page === 'success';
    if (!hide) doc.body.classList.add('has-tabbar');
    return nav;
  }

  function cartCount() {
    try {
      if (root.ShopCart && root.ShopCart.count) return root.ShopCart.count();
      var raw = root.localStorage.getItem('dium-shop-cart');
      var list = raw ? JSON.parse(raw) : [];
      return (Array.isArray(list) ? list : []).reduce(function (n, l) {
        var q = Number(l && l.qty);
        return n + (isFinite(q) && q > 0 ? q : 0);
      }, 0);
    } catch (e) { return 0; }
  }

  function paintCounts() {
    var n = cartCount();
    var text = root.ShopI18n ? root.ShopI18n.faNum(n) : String(n);
    Array.prototype.forEach.call(doc.querySelectorAll('#shop-cart-count, [data-tab-cart]'), function (el) {
      el.textContent = text;
      el.hidden = n === 0;
    });
  }

  function wireCartPaint() {
    paintCounts();
    root.addEventListener('storage', function (e) { if (!e.key || e.key === 'dium-shop-cart') paintCounts(); });
    root.addEventListener('dium:cart-added', function () { setTimeout(paintCounts, 0); });
    root.addEventListener('pageshow', paintCounts);
    doc.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('[data-cart-minus],[data-cart-plus],[data-cart-remove],[data-mini-minus],[data-mini-plus],[data-mini-remove]')) {
        setTimeout(paintCounts, 0);
      }
    });
  }

  function wireAmbient() {
    function apply() { doc.documentElement.classList.toggle('is-tab-hidden', !!doc.hidden); }
    doc.addEventListener('visibilitychange', apply);
    apply();
  }

  function wireCurrentNav() {
    var path = root.location.pathname.replace(/\/+$/, '') || '/';
    var shopSection = /^\/(product|brand|category)\//.test(path) || path === '/shop';
    Array.prototype.forEach.call(doc.querySelectorAll('.shop-nav a, .shop-drawer__nav a'), function (a) {
      var href = (a.getAttribute('href') || '').replace(/\/+$/, '') || '/';
      if (href === path || (shopSection && href === '/shop')) a.setAttribute('aria-current', 'page');
    });
  }

  /* Move the untouched #shop-filters form into a glass sheet on phones; same
     ids, same listeners, same behaviour. */
  function wireFilterSheet() {
    var form = doc.getElementById('shop-filters');
    var openFilter = doc.getElementById('shop-filter-open');
    var openSort = doc.getElementById('shop-sort-open');
    if (!form || (!openFilter && !openSort)) return;

    var scrim = doc.createElement('div');
    scrim.className = 'shop-sheet-scrim';
    scrim.hidden = true;
    var sheet = doc.createElement('section');
    sheet.className = 'shop-sheet glass glass--thick';
    sheet.id = 'shop-filter-sheet';
    sheet.hidden = true;
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', 'فیلتر و مرتب‌سازی');
    sheet.innerHTML =
      '<div class="shop-sheet__grabber" aria-hidden="true"></div>' +
      '<div class="shop-sheet__head"><span class="shop-sheet__title">فیلتر و مرتب‌سازی</span>' +
        '<button type="button" class="shop-icon-btn" data-sheet-close aria-label="بستن">' + svg('close') + '</button></div>' +
      '<div class="shop-sheet__body" data-sheet-body></div>' +
      '<div class="shop-sheet__foot"><button type="button" class="btn btn--primary btn--block" data-sheet-close>نمایش نتایج</button></div>';
    doc.body.appendChild(scrim);
    doc.body.appendChild(sheet);

    var body = sheet.querySelector('[data-sheet-body]');
    var parent = form.parentNode;
    var next = form.nextSibling;
    var lastFocus = null;
    var isOpen = false;

    function focusables() {
      return Array.prototype.slice.call(
        sheet.querySelectorAll('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])')
      ).filter(function (el) { return el.offsetParent !== null; });
    }
    function onKey(e) {
      if (!isOpen) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab') return;
      var items = focusables();
      if (!items.length) return;
      var first = items[0], last = items[items.length - 1];
      if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    function open(focusId) {
      if (isOpen) return;
      isOpen = true;
      lastFocus = doc.activeElement;
      body.appendChild(form);
      scrim.hidden = false;
      sheet.hidden = false;
      doc.documentElement.classList.add('shop-drawer-open');
      if (openFilter) openFilter.setAttribute('aria-expanded', 'true');
      if (openSort) openSort.setAttribute('aria-expanded', 'true');
      root.requestAnimationFrame(function () {
        root.requestAnimationFrame(function () { scrim.classList.add('is-open'); sheet.classList.add('is-open'); });
      });
      var target = focusId && doc.getElementById(focusId);
      (target || focusables()[0] || sheet).focus();
    }
    function close() {
      if (!isOpen) return;
      isOpen = false;
      scrim.classList.remove('is-open');
      sheet.classList.remove('is-open');
      doc.documentElement.classList.remove('shop-drawer-open');
      if (openFilter) openFilter.setAttribute('aria-expanded', 'false');
      if (openSort) openSort.setAttribute('aria-expanded', 'false');
      var finish = function () {
        if (!isOpen) {
          scrim.hidden = true;
          sheet.hidden = true;
          if (parent) parent.insertBefore(form, next && next.parentNode === parent ? next : null);
        }
      };
      if (root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches) finish();
      else setTimeout(finish, 380);
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }

    if (openFilter) openFilter.addEventListener('click', function () { open('filter-q'); });
    if (openSort) openSort.addEventListener('click', function () { open('filter-sort'); });
    Array.prototype.forEach.call(sheet.querySelectorAll('[data-sheet-close]'), function (b) {
      b.addEventListener('click', close);
    });
    scrim.addEventListener('click', close);
    doc.addEventListener('keydown', onKey);
  }

  function wireOffline() {
    var main = doc.querySelector('.shop-main');
    if (!main) return;
    var el = doc.getElementById('shop-offline');
    if (!el) {
      el = doc.createElement('div');
      el.id = 'shop-offline';
      el.className = 'shop-offline';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.textContent = 'اتصال اینترنت قطع است. برای تازه‌سازی، دوباره تلاش کنید.';
      el.hidden = true;
      main.insertBefore(el, main.firstChild);
    }
    function apply() { el.hidden = root.navigator.onLine !== false; }
    root.addEventListener('online', apply);
    root.addEventListener('offline', apply);
    apply();
  }

  function boot() {
    hydrateIcons();
    buildTabbar();
    wireCartPaint();
    wireAmbient();
    wireCurrentNav();
    wireFilterSheet();
    wireOffline();
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);