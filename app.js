/* app.js — CONFIG, auth, navigation, realtime, deep links, SW, boot.
   dium manager — Persian RTL, single-owner, greenfield Supabase backend.
   The app loads with classic `<script src="…">` (no `type="module"`).
   This file is the single bootstrapping module; everything else lives in
   screens.js / ui.js / db.js / calc.js. */

(function () {
  'use strict';

  /* ── CONFIG — fill these after Supabase project setup ────────────────── */
  // See AGENTS.md §7 checklist: paste these secrets into the <script> block
  // or into the Supabase dashboard → Settings → Secrets before deploying.
//* AGENTS.md §7: Secrets - never commit secrets to code. Only anon key and VAPID public key in frontend. All other secrets (bot token, webhook secret, vapid private key) must be in Supabase Dashboard → Secrets. Owner should set these before deploying. */
  window.CONFIG = {
    /* Base URL of the deployed app (scheme + host), e.g. https://dium.pw or
       http://localhost:8080. Used for webhook callbacks and VAPID registration. */
    appUrl: '',

    /* Supabase */
    supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZyY2d1ZHJmbmRraWtjY3p1d2VjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4MTMxNTksImV4cCI6MjExMTM4OTE1OX0.YT2D3FTmAn5lx2r4-4bCVWz1g90jpJnLkBb-HNLiyM8',   // the anon key from Supabase project Settings → API
    supabaseUrl: 'https://vrcgudrfndkikcczuwec.supabase.co',       // your project ref: https://<ref>.supabase.co

    /* Telegram (reviewed & configured from scratch, AGENTS.md §8) */
    telegramBotToken: '',        // BotFather token
    telegramBotUsername: '',     // @username without @
    telegramChannelId: '',       // numeric channel ID or -100... for broadcast
    telegramWebhookSecret: '',   // shared secret for webhook verification

    /* VAPID push (web push notifications) — public key only lives here */
    vapidPublicKey: '',          // base64url-encoded, no padding
    vapidPrivateKey: '',         // stored ONLY in Supabase secrets / app_private.config

    /* Misc */
    lowStockThreshold: 5,      // default from AGENTS.md settings table
    allowNegativeStock: false  // default off
  };

  /* ── DOM roots ───────────────────────────────────────────────────────── */
  var root = document.body;
  var topbar = document.querySelector('.topbar');
  var content = document.getElementById('content');
  var tabbar = document.getElementById('tabbar');
  var boot = document.getElementById('boot');
  var login = document.getElementById('screen-login');
  var main = document.getElementById('main');
  var toasts = document.getElementById('toasts');
  var modalRoot = document.getElementById('modal-root');

  /* ── state (kept small; the real data lives in App via db.js) ─────────── */
  var App = window.App = {
    user: null,       // { id, email }
    profile: null,    // { role }
    role: 'admin',    // always 'admin' in this model (AGENTS.md §3.1)
    view: 'products', // current top-level tab
    online: navigator.onLine !== false,
    initialized: false
  };

  /* ── UI helpers ──────────────────────────────────────────────────────── */
  function show(view) {
    // hide all views
    var views = document.querySelectorAll('.view');
    for (var i = 0; i < views.length; i++) views[i].classList.remove('active');
    // show the selected one
    var selected = document.getElementById('view-' + view);
    if (selected) selected.classList.add('active');
    // update breadcrumb / title
    var titles = {
      'products': 'انبار',
      'neworder': 'سفارش جدید',
      'orders': 'سفارش‌ها',
      'accounts': 'حساب‌ها',
      'stock': 'مدیریت موجودی',
      'prices': 'قیمت خرید',
      'profit': 'سود',
      'settings': 'تنظیمات'
    };
    if (topbar) {
      topbar.querySelector('.view-title').textContent = titles[view] || view;
    }
    // update active tab
    var tabs = document.querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].dataset.view === view);
    }
    App.view = view;
    // focus management: return to the trigger when a modal closes (handled
    // in screen modules via UI.modal, but ensure the main tab is focusable)
    if (selected && selected.focus) selected.focus();
  }

  function navigate(view) {
    // update URL hash for deep linking (without breaking anything)
    // example: ?view=neworder
    var h = view;
    if (window.location.hash) {
      h = window.location.hash.slice(1);
    }
    window.location.hash = h;
    show(view);
  }

  function toast(msg, type) {
    if (!toasts) return;
    var t = UI ? UI.el('div', { class: 'toast ' + (type || ''), text: msg }) :
      document.createElement('div');
    t.className = 'toast ' + (type || '');
    t.textContent = msg;
    toasts.appendChild(t);
    // auto-remove after 5s
    setTimeout(function () {
      try { t.parentNode.removeChild(t); } catch (e) { /* detached */ }
    }, 5200);
  }

  /* ── deep-link on hashchange ─────────────────────────────────────────── */
  window.addEventListener('hashchange', function () {
    var h = window.location.hash.slice(1) || 'products';
    navigate(h);
  });

  /* ── login ───────────────────────────────────────────────────────────── */
  function tryLogin() {
    // If no credentials yet, show the login screen; otherwise attempt to
    // init Supabase and check the profile. The actual sign-in flow is in
    // db.js.signIn; here we just decide whether to show login or the app.
    if (!CONFIG.supabaseUrl || !CONFIG.supabaseAnonKey) {
      // secrets missing — show login, hide app
      if (login) login.hidden = false;
      if (main) main.hidden = true;
      return;
    }
    // secrets present — attempt to init Supabase and load profile
    // (the actual sign-in will happen when the user taps “ورود” in the form)
    if (login) login.hidden = true;
    if (main) main.hidden = false;
    initApp();
  }

  async function initApp() {
    if (App.initialized) return;
    App.initialized = true;

    // init Supabase client (anon key only — no service role here)
    var supa = await window.DB.init({
      url: CONFIG.supabaseUrl,
      anonKey: CONFIG.supabaseAnonKey
    });

    // load the signed-in user's profile (role = 'admin')
    await window.DB.loadProfile();

    // load settings (post_fee, snapp_multiplier, rounding_step, etc.)
    await window.DB.loadSettings();

    // subscribe to realtime changes (orders + products + settings)
    window.DB.subscribe(function (table, payload) {
      // the screen modules decide what to refresh; here we just ensure the
      // view is consistent — e.g. re‑load the current view's data.
      if (App.view === 'products' || App.view === 'stock') {
        // refresh inventory
        if (window.Screens && window.Screens[App.view] && typeof window.Screens[App.view].refresh === 'function') {
          window.Screens[App.view].refresh();
        }
      }
      if (table === 'orders') {
        // a new/changed order may affect profit / stock / accounts
        if (window.Screens && window.Screens[App.view] && typeof window.Screens[App.view].refresh === 'function') {
          window.Screens[App.view].refresh();
        }
      }
    });

    // render the initial view
    navigate(App.view || 'products');

    // update online status
    window.DB.watchNetwork();
  }

  /* ── Telegram setup ────────────────────────────────────────────────────
     Per AGENTS.md §8: full pipeline (channel posts, DMs, webhook, daily
     reminder, test mode, Web Push). The implementation details live in the
     Edge Functions; this file only wires the RPC calls and the webhook
     listener (runs on the deployed URL, not on `file://`). */

  function setupTelegram() {
    if (!CONFIG.telegramBotToken || !CONFIG.telegramBotUsername) {
      toast('اطلاعات ربات تلگرام کامل نیستند؛ بخش notifications غیرفعال است', 'warn');
      return;
    }
    // Register the Telegram webhook with Supabase. The webhook URL will be
    // https://<your-domain>/functions/telegram-webhook?secret=<shared>
    // The actual route is handled by the Edge Function; we just trigger it.
    window.DB.sendInvoice = function (orderId) {
      return window.DB.fn('send-invoice', { order_id: orderId });
    };
    window.DB.testNotify = function () {
      return window.fn('test-notify');
    };
  }

  /* ── push (Web) ──────────────────────────────────────────────────────── */
  function setupPush() {
    if (!CONFIG.vapidPublicKey) {
      toast('تنظیمات.push فعال نیست؛ کلید VAPID کامل نیست', 'warn');
      return;
    }
    // The app will request permission on user gesture (via UI.modal.prompt or
    // a Settings button). The actual subscription & server save happens via
    // DB.enablePush() → DB.syncPushSubscription() → Edge Function.
  }

  /* ── render the login form ───────────────────────────────────────────── */
  function renderLogin() {
    if (!login) return;
    login.innerHTML = [
      '<div class="login-card">',
      '<div class="brand">',
      '  <img class="brand-mark" src="assets/logos/dium-tache-icon.svg" alt="" width="84" height="84">',
      '  <h1>دیوم منیجر</h1>',
      '  <span class="brand-latin">dium manager</span>',
      '  <p>انبار، موجودی، فروش و سود — در یک جا</p>',
      '</div>',
      '<form id="login-form" novalidate>',
      '  <div class="field">',
      '    <label for="login-email">ایمیل</label>',
      '    <input class="input" type="email" id="login-email" name="email" autocomplete="username" inputmode="email" placeholder="you@example.com" dir="ltr">',
      '  </div>',
      '  <div class="field">',
      '    <label for="login-password">رمز عبور</label>',
      '    <input class="input" type="password" id="login-password" name="password" autocomplete="current-password" placeholder="••••••••" dir="ltr">',
      '  </div>',
      '  <p id="login-error" class="hint hint-err" role="alert" hidden></p>',
      '  <button class="btn btn-primary btn-block btn-lg" type="submit" id="login-btn">ورود</button>',
      '</form>',
      '<p class="hint" style="margin-top:16px">حساب‌ها فقط توسط مدیر ساخته می‌شوند؛ ثبت‌نام pública وجود ندارد.</p>',
      '</div>'
    ].join('');

    document.getElementById('login-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var email = document.getElementById('login-email').value.trim();
      var password = document.getElementById('login-password').value;
      window.DB.signIn(email, password).then(function (session) {
        if (session) {
          window.App.user = session.user;
          window.DB.loadProfile().then(function () {
            // after profile load, init the app
            initApp();
          });
        } else {
          showLoginError('ایمیل یا رمز عبور اشتباه است');
        }
      }).catch(function (e) {
        showLoginError(e.message || 'خطای ناشناخته');
      });
    });
  }

  function showLoginError(msg) {
    var el = document.getElementById('login-error');
    if (el) {
      el.textContent = msg;
      el.hidden = false;
    } else {
      toast(msg, 'err');
    }
  }

  /* ── public tracking page (track.html) ─────────────────────────────────
     Minimal: just the form + results. No admin code, no login required. */

  function renderTrackPage() {
    // track.html is served as a separate page; its JS is inline below.
    // The public can paste an order ID or tracking code to see status.
    var html = [
      '<!DOCTYPE html>',
      '<html lang="fa" dir="rtl">',
      '<head>',
      '  <meta charset="utf-8">',
      '  <meta name="viewport" content="width=device-width, initial-scale=1">',
      '  <title>حالت سفارش — دیوم منیجر</title>',
      '  <link rel="stylesheet" href="track.css">',
      '  <script src="track.js"></script>',
      '</head>',
      '<body>',
      '  <div class="topbar" style="position:fixed;top:0;left:0;right:0;z-index:50;background:var(--bg);padding:8px 16px;">',
      '    <h1 style="margin:0;font-size:18px;">حالت سفارش</h1>',
      '    <button onclick="window.history.back()" style="margin-left:auto;">بازگشت</button>',
      '  </div>',
      '  <main style="padding:64px 16px;">',
      '    <div class="field" style="max-width:400px;margin:0 auto;">',
      '      <label style="display:block;margin-bottom:8px;">کد رهگیری یا ID سفارش</label>',
      '      <input class="input" type="text" id="track-input" style="width:100%;padding:12px;font-size:16px;" placeholder="...">',
      '    </div>',
      '    <div style="text-align:center;margin-top:24px;">',
      '      <button class="btn btn-primary" onclick="loadTrack()" style="min-width:200px;">بجای بگیر</button>',
      '    </div>',
      '    <div id="track-result" style="margin-top:32px;display:none;"></div>',
      '  </main>',
      '</body>',
      '</html>'
    ].join('\n');
    document.open();
    document.write(html);
    document.close();
    // ensure track.js runs after the DOM is ready
    if (window.loadTrack) window.loadTrack();
  }

  /* ── bootstrap ───────────────────────────────────────────────────────── */
  function bootstrap() {
    // 1. render login if no secrets, otherwise attempt init
    renderLogin();

    // 2. if we're on track.html, render the tracking page
    if (window.location.pathname.endsWith('track.html') || window.location.pathname === '/track.html') {
      renderTrackPage();
      return;
    }

    // 3. secrets present → try to init the app
    tryLogin();

    // 4. Telegram & Push setup (only after config is potentially present)
    setupTelegram();
    setupPush();
  }

  // start as soon as the DOM is ready (the script is loaded at the end of body,
  // but just in case)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootstrap);
  else bootstrap();
})();