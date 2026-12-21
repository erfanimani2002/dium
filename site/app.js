/* app.js — the shell: boot, auth, navigation, command palette, keyboard
   shortcuts, realtime, deep links, the service worker and the network chip.
   Screens own the content (screens.js); this file owns everything around it. */

/* -------------------------------------------------------------- CONFIG --- */
/* The public values live in config.js (loaded before this file) so the
   storefront can share the exact same Supabase project without duplicating
   them. The defaults keep the app's "fill CONFIG" error if config.js is
   missing. */
const CONFIG = Object.assign({
  supabaseUrl: '',
  supabaseAnonKey: '',
  telegramBotUsername: '',
  vapidPublicKey: ''
}, window.DIUM_CONFIG || {});

(function () {
  'use strict';

  var NAV = [
    { view: 'products', label: 'محصولات', icon: 'products' },
    { view: 'inventory', label: 'انبار', icon: 'inventory' },
    { view: 'neworder', label: 'سفارش جدید', icon: 'plus' },
    { view: 'orders', label: 'سفارش‌ها', icon: 'orders' },
    { view: 'accounting', label: 'حسابداری', icon: 'accounting' },
    { view: 'settings', label: 'تنظیمات', icon: 'settings' }
  ];
  var TITLES = { products: 'محصولات', inventory: 'انبار', neworder: 'سفارش جدید', orders: 'سفارش‌ها', accounting: 'حسابداری', brands: 'مدیریت برندها', settings: 'تنظیمات' };

  var boot = document.getElementById('boot');
  var login = document.getElementById('screen-login');
  var app = document.getElementById('app');
  var form = document.getElementById('login-form');
  var loginBtn = document.getElementById('login-btn');
  var loginError = document.getElementById('login-error');
  var started = false;
  var hiddenAt = Date.now();
  var realtimeTimer = null;
  var pendingDeepLink = null;
  var lastView = 'products';

  function showLogin(message) {
    boot.hidden = true; app.hidden = true; login.hidden = false;
    if (message) { loginError.textContent = message; loginError.hidden = false; }
    var email = document.getElementById('login-email');
    if (email && !email.value) setTimeout(function () { email.focus(); }, 80);
  }
  function showApp() { boot.hidden = true; login.hidden = true; app.hidden = false; }

  /* ------------------------------------------------------------ deep links */
  function readDeepLink(source) {
    try {
      var url = source ? new URL(source, location.href) : new URL(location.href);
      return { view: url.searchParams.get('view'), order: url.searchParams.get('order') };
    } catch (e) { return { view: null, order: null }; }
  }
  function clearDeepLink() {
    try { if (location.search) history.replaceState(null, '', location.pathname + location.hash); } catch (e) {}
  }
  function applyDeepLink(link) {
    link = link || readDeepLink();
    if (!link.view && !link.order) { pendingDeepLink = null; return; }
    if (!App.user || !started || !window.Screens) { pendingDeepLink = link; return; }
    var view = link.view || 'orders';
    if (['products', 'inventory', 'neworder', 'orders', 'customers', 'accounting', 'settings'].indexOf(view) === -1) view = link.order ? 'orders' : 'products';
    Screens.show(view, { keepScroll: !!link.order });
    clearDeepLink(); pendingDeepLink = null;
    if (link.order && Screens.revealOrder) Screens.revealOrder(link.order);
  }

  /* ---------------------------------------------------------------- login */
  var toggle = document.getElementById('login-toggle');
  if (toggle) {
    toggle.appendChild(UI.icon('eye', { size: 20 }));
    toggle.addEventListener('click', function () {
      var p = document.getElementById('login-password');
      var show = p.type === 'password';
      p.type = show ? 'text' : 'password';
      toggle.setAttribute('aria-pressed', show ? 'true' : 'false');
      toggle.setAttribute('aria-label', show ? 'پنهان‌کردن رمز عبور' : 'نمایش رمز عبور');
      toggle.innerHTML = ''; toggle.appendChild(UI.icon(show ? 'eye-off' : 'eye', { size: 20 }));
      p.focus();
    });
  }
  try { var savedEmail = localStorage.getItem('dium-email'); if (savedEmail) document.getElementById('login-email').value = savedEmail; } catch (e) {}

  function setBusy(btn, busy) {
    if (!btn) return;
    btn.disabled = !!busy;
    btn.classList.toggle('is-loading', !!busy);
    btn.textContent = busy ? 'در حال ورود…' : 'ورود';
  }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    loginError.hidden = true;
    var email = document.getElementById('login-email').value.trim();
    var password = document.getElementById('login-password').value;
    if (!email || !password) { loginError.textContent = 'ایمیل و رمز عبور را وارد کنید'; loginError.hidden = false; return; }
    setBusy(loginBtn, true);
    DB.signIn(email, password).then(function () {
      try { localStorage.setItem('dium-email', email); } catch (e2) {}
    }).catch(function (err) {
      loginError.textContent = UI.errMessage(err); loginError.hidden = false;
    }).then(function () { setBusy(loginBtn, false); });
  });

  async function start(session) {
    if (!session || !session.user) { showLogin(); return; }
    if (started) return;
    started = true;
    App.user = session.user;
    try {
      var profile = await DB.loadProfile();
      if (!profile) {
        await DB.signOut(); started = false;
        showLogin('این حساب به دیوم منیجر دسترسی ندارد. با مالک برنامه تماس بگیرید.');
        return;
      }
      App.settings = await DB.loadSettings();
      Screens.state.settings = App.settings;
      if (!pendingDeepLink) pendingDeepLink = readDeepLink();
      await Screens.init();
      showApp();
      wireShell();
      wireRealtime();
      syncPush();
      applyDeepLink(pendingDeepLink);
    } catch (err) {
      started = false; console.error(err);
      showLogin(UI.errMessage(err));
    }
  }

  /* ---------------------------------------------------------------- shell */
  function fillNav() {
    UI.qsa('.tab, .sidebar__item[data-view]').forEach(function (node) {
      var view = node.dataset.view;
      var def = NAV.filter(function (n) { return n.view === view; })[0];
      if (!def) return;
      if (node.classList.contains('tab')) {
        if (node.classList.contains('tab--primary')) {
          node.innerHTML = '';
          node.appendChild(UI.el('span', { class: 'tab__fab' }, UI.icon('plus', { size: 26 })));
          node.appendChild(UI.el('span', { text: def.label }));
        } else {
          node.insertAdjacentHTML('afterbegin', UI.iconHtml(def.icon));
          node.appendChild(UI.el('span', { text: def.label }));
        }
      } else {
        node.insertAdjacentHTML('afterbegin', UI.iconHtml(def.icon));
        node.appendChild(UI.el('span', { class: 'sidebar__label', text: def.label }));
      }
      node.addEventListener('click', function () { Screens.show(view); });
    });
    var iconFor = { refresh: 'refresh', palette: 'search', account: 'user', rail: 'chevron-start' };
    Object.keys(iconFor).forEach(function (id) {
      var b = document.getElementById('btn-' + id) || document.getElementById('rail-toggle');
      if (id === 'rail') return;
      if (b) b.insertAdjacentHTML('afterbegin', UI.iconHtml(iconFor[id], { size: 20 }));
    });
    var railBtn = document.getElementById('rail-toggle');
    if (railBtn) {
      railBtn.insertAdjacentHTML('afterbegin', UI.iconHtml('chevron-start', { size: 20 }));
      railBtn.appendChild(UI.el('span', { class: 'sidebar__label', text: 'بزرگ‌کردن منو' }));
      railBtn.addEventListener('click', function () {
        var expanded = document.documentElement.getAttribute('data-rail') === 'expanded';
        if (expanded) { document.documentElement.removeAttribute('data-rail'); railBtn.setAttribute('aria-label', 'بزرگ‌کردن منو'); }
        else { document.documentElement.setAttribute('data-rail', 'expanded'); railBtn.setAttribute('aria-label', 'جمع‌کردن منو'); }
        try { localStorage.setItem('dium-rail', expanded ? '' : 'expanded'); } catch (e) {}
      });
    }
  }

  function wireShell() {
    fillNav();
    var refresh = document.getElementById('btn-refresh');
    if (refresh) refresh.addEventListener('click', function () { UI.withBusy(refresh, function () { return Screens.refresh({ toast: true }); }); });
    var pal = document.getElementById('btn-palette');
    if (pal) pal.addEventListener('click', openPalette);
    var account = document.getElementById('btn-account');
    if (account) {
      account.innerHTML = '';
      account.appendChild(UI.el('span', { class: 'avatar avatar--sm', text: ((App.user && App.user.email) || 'دیوم').trim().charAt(0).toUpperCase() }));
      account.addEventListener('click', openAccountMenu);
    }
    updateSyncChip();
    setInterval(updateSyncChip, 20000);
    wireShortcuts();
    setActive(Screens.state.view);
  }

  function setActive(view) {
    UI.qsa('.tab').forEach(function (t) { t.classList.toggle('is-active', t.dataset.view === view); t.setAttribute('aria-current', t.dataset.view === view ? 'page' : 'false'); });
    UI.qsa('.sidebar__item[data-view]').forEach(function (t) { t.classList.toggle('is-active', t.dataset.view === view); });
    var title = document.getElementById('topbar-title');
    if (title) title.textContent = TITLES[view] || 'دیوم';
  }

  function updateSyncChip() {
    var chip = document.getElementById('sync-chip');
    if (!chip) return;
    if (!App.online) { chip.hidden = false; chip.textContent = 'آفلاین'; chip.className = 'sync-chip sync-chip--off'; return; }
    if (!App.syncedAt) { chip.hidden = true; return; }
    var age = (Date.now() - new Date(App.syncedAt).getTime()) / 1000;
    if (age < 20) { chip.hidden = false; chip.textContent = 'همگام'; chip.className = 'sync-chip sync-chip--on'; }
    else { chip.hidden = true; }
  }

  /* ------------------------------------------------------------ account menu */
  function openAccountMenu(e) {
    var theme = UI.theme.stored() || 'system';
    var glass = UI.glass.stored();
    UI.menu(e.currentTarget, [
      { label: 'پوسته: سیستم', icon: 'monitor', hint: theme === 'system' ? '✓' : '', onClick: function () { UI.theme.setSystem(); } },
      { label: 'پوسته: روشن', icon: 'sun', hint: theme === 'light' ? '✓' : '', onClick: function () { UI.theme.set('light'); } },
      { label: 'پوسته: تیره', icon: 'moon', hint: theme === 'dark' ? '✓' : '', onClick: function () { UI.theme.set('dark'); } },
      { sep: true },
      { label: 'جلوه شیشه‌ای: کامل', icon: 'sparkles', hint: glass === 'full' ? '✓' : '', onClick: function () { UI.glass.set('full'); } },
      { label: 'جلوه شیشه‌ای: ساده', icon: 'layers', hint: glass === 'reduced' ? '✓' : '', onClick: function () { UI.glass.set('reduced'); } },
      { sep: true },
      { label: 'تنظیمات', icon: 'settings', onClick: function () { Screens.show('settings'); } },
      { label: 'خروج از حساب', icon: 'logout', danger: true, onClick: function () {
        UI.confirm('از حساب خارج شوید؟').then(function (yes) { if (yes) DB.signOut().then(function () { location.reload(); }); });
      } }
    ], { label: 'حساب کاربری' });
  }

  /* --------------------------------------------------------- command palette */
  var palette = document.getElementById('palette');
  var paletteInput = document.getElementById('palette-input');
  var paletteList = document.getElementById('palette-list');
  var paletteActive = 0;
  var paletteItems = [];
  document.getElementById('palette-icon').appendChild(UI.icon('search', { size: 20 }));
  document.getElementById('palette-close').appendChild(UI.icon('close', { size: 18 }));
  document.getElementById('palette-close').addEventListener('click', closePalette);

  function paletteCommands(q) {
    q = (q || '').trim().toLowerCase();
    var items = [];
    NAV.forEach(function (n) { items.push({ kind: 'صفحه', label: n.label, icon: n.icon, run: function () { Screens.show(n.view); } }); });
    items.push({ kind: 'صفحه', label: 'مدیریت برندها', icon: 'tag', run: function () { Screens.show('brands'); } });
    if (!q) return items;
    var out = items.filter(function (i) { return i.label.toLowerCase().indexOf(q) !== -1; });
    (Screens.state.brands || []).forEach(function (b) {
      var name = String(b.name || '');
      if (name.toLowerCase().indexOf(q) === -1) return;
      out.push({
        kind: 'برند', label: name, icon: 'tag',
        run: function () {
          Screens.show('brands');
          var row = document.querySelector('[data-brand-id="' + b.id + '"]');
          if (row && row.scrollIntoView) row.scrollIntoView({ block: 'center' });
        }
      });
    });
    (Screens.state.catalog || []).forEach(function (p) {
      var brand = p.brand ? String(p.brand.name || '') : '';
      if ((String(p.name || '') + ' ' + brand).toLowerCase().indexOf(q) === -1) return;
      out.push({ kind: 'محصول', label: [p.name, brand].filter(Boolean).join(' '), icon: 'products', run: function () { Screens.show('products'); } });
    });
    (Screens.state.orders || []).forEach(function (o) {
      if ((String(o.customer || '') + ' ' + String(o.phone || '')).toLowerCase().indexOf(q) !== -1) {
        out.push({ kind: 'سفارش', label: (o.customer || 'بدون نام') + ' · ' + UI.fmtMoney(o.total), icon: 'orders', run: function () { Screens.revealOrder(o.id); } });
      }
    });
    return out.slice(0, 30);
  }
  function renderPalette(q) {
    paletteItems = paletteCommands(q);
    paletteActive = 0;
    paletteList.innerHTML = '';
    if (!paletteItems.length) { paletteList.appendChild(UI.el('p', { class: 'muted small', style: 'padding:12px', text: 'نتیجه‌ای پیدا نشد' })); return; }
    paletteItems.forEach(function (it, i) {
      var b = UI.el('button', { class: 'palette__item' + (i === 0 ? ' is-active' : ''), type: 'button', role: 'option' });
      b.appendChild(UI.icon(it.icon, { size: 20 }));
      b.appendChild(UI.el('span', { text: it.label }));
      b.appendChild(UI.el('span', { class: 'menu__hint', text: it.kind }));
      b.addEventListener('click', function () { runPalette(i); });
      paletteList.appendChild(b);
    });
  }
  function runPalette(i) { var it = paletteItems[i]; closePalette(); if (it && it.run) it.run(); }
  function openPalette() {
    palette.hidden = false;
    renderPalette('');
    paletteInput.value = '';
    requestAnimationFrame(function () { paletteInput.focus(); });
  }
  function closePalette() { palette.hidden = true; }
  paletteInput.addEventListener('input', function () { renderPalette(paletteInput.value); });
  paletteInput.addEventListener('keydown', function (e) {
    var nodes = UI.qsa('.palette__item', paletteList);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      paletteActive = Math.max(0, Math.min(nodes.length - 1, paletteActive + (e.key === 'ArrowDown' ? 1 : -1)));
      nodes.forEach(function (n, i) { n.classList.toggle('is-active', i === paletteActive); });
      if (nodes[paletteActive]) nodes[paletteActive].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') { e.preventDefault(); runPalette(paletteActive); }
    else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
  });

  /* ------------------------------------------------------------- shortcuts */
  function isTyping() {
    var a = document.activeElement;
    return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable);
  }
  function wireShortcuts() {
    document.addEventListener('keydown', function (e) {
      var mod = e.ctrlKey || e.metaKey;
      if (mod && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); palette.hidden ? openPalette() : closePalette(); return; }
      if (isTyping()) return;
      if (e.key === '/') { e.preventDefault(); openPalette(); }
      else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); Screens.show('neworder'); }
    });
  }

  /* -------------------------------------------------------------- realtime */
  function wireRealtime() {
    DB.watchNetwork();
    document.addEventListener('online', updateSyncChip);
    document.addEventListener('offline', updateSyncChip);
    DB.subscribe(function (table) {
      if (!App.user) return;
      clearTimeout(realtimeTimer);
      realtimeTimer = setTimeout(function () { runRealtime(table); }, 900);
    });
  }
  async function runRealtime(table) {
    /* Never rebuild the inventory list while a price input is focused: a
       repaint would replace the focused node and drop the value being typed. */
    if (table !== 'settings' && Screens.isEditingPrice && Screens.isEditingPrice()) {
      clearTimeout(realtimeTimer);
      realtimeTimer = setTimeout(function () { runRealtime(table); }, 900);
      return;
    }
    try {
      if (table === 'settings') { App.settings = await DB.loadSettings(); Screens.state.settings = App.settings; }
      else await Screens.reloadCatalog();
      if (Screens.state.view === 'neworder') return;
      await Screens.refresh({ silent: false });
    } catch (e) { /* best effort */ }
  }
  /* The old root-scoped worker owned the previous push subscription. On start,
     if permission is already granted but the new /manager registration has no
     subscription (the common case after the URL change), subscribe again and
     save the new endpoint. The Settings screen still owns the permission-request
     flow for the case permission is not granted yet (DB.enablePush). */
  var swRegistrationPromise = null;
  function managerRegistration() {
    if (!('serviceWorker' in navigator)) return Promise.resolve(null);
    if (!swRegistrationPromise) {
      swRegistrationPromise = navigator.serviceWorker.register('/sw.js', { scope: '/manager' })
        .catch(function (err) { console.warn('service worker', err); return null; });
    }
    return swRegistrationPromise;
  }
  function whenActive(reg) {
    if (!reg) return Promise.resolve(null);
    if (reg.active) return Promise.resolve(reg);
    var worker = reg.installing || reg.waiting;
    if (!worker) return Promise.resolve(reg);
    return new Promise(function (resolve) {
      worker.addEventListener('statechange', function () {
        if (worker.state === 'activated') resolve(reg);
      });
    });
  }
  function syncPush() {
    if (!DB.pushSupported() || DB.pushPermission() !== 'granted') return;
    managerRegistration().then(whenActive).then(function (reg) {
      if (!reg) return null;
      return reg.pushManager.getSubscription().then(function (sub) {
        if (!sub) return DB.syncPushSubscription(reg);
        return null;
      });
    }).catch(function (err) { console.warn('push resubscribe', err); });
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (!App.user) return;
    if (Date.now() - hiddenAt > 60000) Screens.refresh({ silent: true });
  });
  window.addEventListener('error', function (e) { if (e && e.error) console.error(e.error); });
  window.addEventListener('unhandledrejection', function (e) { if (e && e.reason) console.error(e.reason); });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', function (event) {
      var data = event.data || {};
      if (data.type === 'dium:deep-link' && data.url) applyDeepLink(readDeepLink(data.url));
    });
    window.addEventListener('load', function () { managerRegistration(); });
  }
  window.addEventListener('hashchange', function () {
    if (!App.user || !started || !window.Screens) return;
    var view = (location.hash || '').replace(/^#/, '');
    if (view) Screens.show(view);
  });

  /* ------------------------------------------------------------------ boot */
  try { DB.init({ url: CONFIG.supabaseUrl, anonKey: CONFIG.supabaseAnonKey }); }
  catch (e) { showLogin(UI.errMessage(e)); return; }

  DB.onAuth(function (event, session) {
    if (event === 'SIGNED_OUT') { started = false; showLogin(); return; }
    if (session) start(session);
  });
  DB.session().then(function (session) { if (session) start(session); else showLogin(); })
    .catch(function (e) { showLogin(UI.errMessage(e)); });

  /* expose for screens.js navigation highlighting */
  window.App.setActive = setActive;
  window.App.openPalette = openPalette;
})();
