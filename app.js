/* app.js — boot, authentication, navigation, realtime and the service worker.
   Screens own the product; this file owns the shell. */

/* -------------------------------------------------------------- CONFIG --- */
const CONFIG = {
  /* Supabase Dashboard -> Project Settings -> API */
  supabaseUrl: 'https://vrcgudrfndkikcczuwec.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZyY2d1ZHJmbmRraWtjY3p1d2VjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4MTMxNTksImV4cCI6MjExMTM4OTE1OX0.YT2D3FTmAn5lx2r4-4bCVWz1g90jpJnLkBb-HNLiyM8',
  /* Telegram bot of the app (no @), Dashboard -> Edge Functions -> Secrets */
  telegramBotUsername: 'diummanager_bot',
  /* Web Push: npx web-push generate-vapid-keys -> the PUBLIC key */
  vapidPublicKey: 'BFNDjF5teiYudEl2RKonOFcauX0Mv-HJ1h1wREiEmPGuA_IPYC3OOYV8l1kuUvuKiSTttEuTH0J22r1ss3gu-j0'
};

(function () {
  'use strict';

  var boot = document.getElementById('boot');
  var login = document.getElementById('screen-login');
  var main = document.getElementById('main');
  var form = document.getElementById('login-form');
  var loginBtn = document.getElementById('login-btn');
  var loginError = document.getElementById('login-error');
  var started = false;
  var hiddenAt = Date.now();
  var realtimeTimer = null;
  var pendingDeepLink = null;

  function showLogin(message) {
    boot.hidden = true;
    main.hidden = true;
    login.hidden = false;
    if (message) {
      loginError.textContent = message;
      loginError.hidden = false;
    }
    var email = document.getElementById('login-email');
    if (email) setTimeout(function () { email.focus(); }, 80);
  }

  function showMain() {
    boot.hidden = true;
    login.hidden = true;
    main.hidden = false;
  }

  /* ----------------------------------------------------------- deep links */
  /* Push notifications carry ?view=<view>&order=<id>. The same route is
     used on a cold start, from a hash change, and from a notification click
     while the app is already open (the service worker sends a message). */
  function readDeepLink(source) {
    try {
      var url = source ? new URL(source, location.href) : new URL(location.href);
      return { view: url.searchParams.get('view'), order: url.searchParams.get('order') };
    } catch (e) {
      return { view: null, order: null };
    }
  }

  function clearDeepLink() {
    try {
      if (!location.search) return;
      history.replaceState(null, '', location.pathname + location.hash);
    } catch (e) { /* private mode */ }
  }

  function applyDeepLink(link) {
    link = link || readDeepLink();
    if (!link.view && !link.order) { pendingDeepLink = null; return; }
    if (!App.user || !started || !window.Screens) { pendingDeepLink = link; return; }
    var view = link.view || 'orders';
    if (['products', 'inventory', 'neworder', 'orders', 'customers', 'accounting', 'settings'].indexOf(view) === -1) {
      view = link.order ? 'orders' : 'products';
    }
    /* revealOrder scrolls to the card; don't let show() schedule a second
       scroll-to-top that would cancel it on the next frame. */
    Screens.show(view, { keepScroll: !!link.order });
    clearDeepLink();
    pendingDeepLink = null;
    if (link.order && Screens.revealOrder) Screens.revealOrder(link.order);
  }

  function setBusy(btn, busy) {
    if (!btn) return;
    btn.disabled = !!busy;
    btn.classList.toggle('busy', !!busy);
    btn.textContent = busy ? 'در حال ورود…' : 'ورود';
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    loginError.hidden = true;
    var email = document.getElementById('login-email').value.trim();
    var password = document.getElementById('login-password').value;
    if (!email || !password) {
      loginError.textContent = 'ایمیل و رمز عبور را وارد کنید';
      loginError.hidden = false;
      return;
    }
    setBusy(loginBtn, true);
    DB.signIn(email, password).then(function () {
      /* onAuthStateChange starts the app; nothing else to do here */
    }).catch(function (err) {
      loginError.textContent = UI.errMessage(err);
      loginError.hidden = false;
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
        await DB.signOut();
        started = false;
        showLogin('این حساب به مدیریت دیوم دسترسی ندارد. با مالک برنامه تماس بگیرید.');
        return;
      }
      App.settings = await DB.loadSettings();
      Screens.state.settings = App.settings;
      /* Capture the query before Screens.init rewrites the URL to #view. */
      if (!pendingDeepLink) pendingDeepLink = readDeepLink();
      await Screens.init();
      showMain();
      wireShell();
      wireRealtime();
      syncPush();
      applyDeepLink(pendingDeepLink);
    } catch (err) {
      started = false;
      console.error(err);
      showLogin(UI.errMessage(err));
    }
  }

  function wireShell() {
    UI.qsa('.tab').forEach(function (tab) {
      tab.addEventListener('click', function () { Screens.show(tab.dataset.view); });
    });
    var settings = document.getElementById('btn-settings');
    if (settings) settings.addEventListener('click', function () { Screens.show('settings'); });
    var refresh = document.getElementById('btn-refresh');
    if (refresh) {
      refresh.addEventListener('click', function () {
        UI.withBusy(refresh, function () { return Screens.refresh({ toast: true }); });
      });
    }
    var logout = document.getElementById('btn-logout');
    if (logout) {
      logout.addEventListener('click', function () {
        UI.confirm('از حساب خارج شوید؟').then(function (yes) {
          if (!yes) return;
          DB.signOut().then(function () { location.reload(); });
        });
      });
    }
    updateSyncChip();
    setInterval(updateSyncChip, 30000);
  }

  function updateSyncChip() {
    var chip = document.getElementById('sync-chip');
    if (!chip) return;
    if (!App.online) {
      chip.hidden = false;
      chip.textContent = 'آفلاین';
      chip.className = 'chip off';
      return;
    }
    if (!App.syncedAt) { chip.hidden = true; return; }
    var age = Math.round((Date.now() - new Date(App.syncedAt).getTime()) / 1000);
    if (age < 15) {
      chip.hidden = false;
      chip.textContent = 'همگام';
      chip.className = 'chip on';
    } else {
      chip.hidden = true;
    }
  }

  function wireRealtime() {
    DB.watchNetwork();
    DB.subscribe(function (table) {
      if (!App.user) return;
      clearTimeout(realtimeTimer);
      realtimeTimer = setTimeout(async function () {
        try {
          if (table === 'settings') {
            App.settings = await DB.loadSettings();
            Screens.state.settings = App.settings;
          } else {
            await Screens.reloadCatalog();
          }
          if (Screens.state.view === 'neworder') return; /* don't wipe the form */
          await Screens.refresh({ silent: false });
        } catch (e) { /* realtime is best effort */ }
      }, 900);
    });
  }

  function syncPush() {
    if (!DB.pushSupported() || DB.pushPermission() !== 'granted') return;
    DB.syncPushSubscription().catch(function () { /* no VAPID key or SW not ready */ });
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (!App.user) return;
    if (Date.now() - hiddenAt > 60000) Screens.refresh({ silent: true });
  });

  window.addEventListener('error', function (e) {
    if (e && e.error) console.error(e.error);
  });
  window.addEventListener('unhandledrejection', function (e) {
    if (e && e.reason) console.error(e.reason);
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', function (event) {
      var data = event.data || {};
      if (data.type === 'dium:deep-link' && data.url) {
        applyDeepLink(readDeepLink(data.url));
      }
    });
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function (err) {
        console.warn('service worker', err);
      });
    });
  }

  window.addEventListener('hashchange', function () {
    if (!App.user || !started || !window.Screens) return;
    var view = (location.hash || '').replace(/^#/, '');
    if (view) Screens.show(view);
  });

  /* ---------------------------------------------------------------- boot */

  try {
    DB.init({ url: CONFIG.supabaseUrl, anonKey: CONFIG.supabaseAnonKey });
  } catch (e) {
    showLogin(UI.errMessage(e));
    return;
  }

  DB.onAuth(function (event, session) {
    if (event === 'SIGNED_OUT') { started = false; showLogin(); return; }
    if (session) start(session);
  });

  DB.session().then(function (session) {
    if (session) start(session);
    else showLogin();
  }).catch(function (e) {
    showLogin(UI.errMessage(e));
  });

})();
