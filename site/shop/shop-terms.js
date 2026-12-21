/* shop-terms.js — checkout terms modal + /terms as the single legal source.
   The legal text lives only in /terms (site/terms.html); this helper fetches
   that page, extracts the .shop-prose article and sanitises it before showing
   it inside an accessible dialog. Pure helpers are exported for the Node
   tests. */
(function (root) {
  'use strict';
  var doc = root.document;

  function extract(html) {
    var s = String(html == null ? '' : html);
    var openRe = /<([a-zA-Z][\w:-]*)\b([^>]*)>/g;
    var m;
    while ((m = openRe.exec(s))) {
      var tag = m[1].toLowerCase();
      var attrs = m[2] || '';
      var cls = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
      var names = cls ? (cls[1] || cls[2] || '') : '';
      if (!/(^|\s)shop-prose(\s|$)/.test(names)) continue;
      var start = m.index + m[0].length;
      var closeRe = new RegExp('</' + tag + '\\s*>', 'ig');
      closeRe.lastIndex = start;
      var end = closeRe.exec(s);
      if (!end) return '';
      return s.slice(start, end.index).trim();
    }
    return '';
  }

  function sanitize(html) {
    return String(html == null ? '' : html)
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(script|style|iframe|object|embed|form|template|svg|math)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<\/?(script|style|iframe|object|embed|form|template|svg|math)\b[^>]*>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\b(href|src|xlink:href|action|formaction|srcdoc)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, function (m, name, dq, sq, uq) {
        var value = dq != null ? dq : (sq != null ? sq : (uq != null ? uq : ''));
        var clean = String(value).replace(/[\u0000-\u0020]+/g, '').toLowerCase();
        if (/^(javascript|data|vbscript):/.test(clean)) return name + '="#"';
        return m;
      });
  }

  /* Modal links open in a new tab so the checkout form and its state stay
     intact. */
  function linksNewTab(html) {
    return String(html == null ? '' : html).replace(/<a\b([^>]*)>/gi, function (m, attrs) {
      if (/\btarget\s*=/i.test(attrs)) return m;
      return '<a' + attrs + ' target="_blank" rel="noopener noreferrer">';
    });
  }

  function prepare(html) {
    return linksNewTab(sanitize(extract(html)));
  }

  var cached = null;
  function load() {
    if (cached) return cached;
    if (typeof root.fetch !== 'function') return Promise.reject(new Error('fetch unavailable'));
    cached = root.fetch('/terms', { credentials: 'same-origin' }).then(function (res) {
      if (!res || !res.ok) throw new Error('terms fetch failed');
      return res.text();
    }).then(function (html) {
      var body = prepare(html);
      if (!body) throw new Error('terms content missing');
      return body;
    }).catch(function (e) {
      cached = null;
      throw e;
    });
    return cached;
  }

  /* ------------------------------------------------------------- modal */
  var modal = null;

  function focusables(el) {
    if (!el || !el.querySelectorAll) return [];
    return Array.prototype.slice.call(
      el.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
    ).filter(function (x) { return x.offsetParent !== null; });
  }

  function contains(panel, el) {
    if (!panel || !el) return false;
    if (panel.contains) return panel.contains(el);
    return false;
  }

  function onKey(e) {
    if (!modal) return;
    if (e.key === 'Escape') {
      if (e.preventDefault) e.preventDefault();
      closeModal();
      return;
    }
    if (e.key !== 'Tab') return;
    var panel = modal.panel;
    var items = focusables(panel);
    if (!items.length) {
      if (e.preventDefault) e.preventDefault();
      if (panel && panel.focus) panel.focus();
      return;
    }
    var first = items[0], last = items[items.length - 1];
    var active = doc.activeElement;
    var inside = contains(panel, active);
    if (e.shiftKey) {
      if (!inside || active === first) {
        if (e.preventDefault) e.preventDefault();
        last.focus();
      }
    } else if (!inside || active === last) {
      if (e.preventDefault) e.preventDefault();
      first.focus();
    }
  }

  function fill(ctx) {
    var body = ctx.wrap.querySelector('#shop-terms-modal-body');
    var accept = ctx.wrap.querySelector('#shop-terms-accept');
    if (body) {
      body.setAttribute('aria-busy', 'true');
      body.innerHTML = '<p class="shop-terms-modal__status">در حال بارگذاری…</p>';
    }
    if (accept) accept.disabled = true;
    load().then(function (html) {
      if (modal !== ctx) return;
      if (body) {
        body.innerHTML = html;
        body.removeAttribute('aria-busy');
      }
      if (accept) accept.disabled = false;
    }).catch(function () {
      if (modal !== ctx) return;
      if (!body) return;
      body.innerHTML = '<p class="shop-terms-modal__error" role="alert">بارگذاری قوانین ناموفق بود.</p>' +
        '<button type="button" class="btn btn--secondary btn--sm" data-terms-retry>تلاش دوباره</button>';
      body.removeAttribute('aria-busy');
      var retry = body.querySelector('[data-terms-retry]');
      if (retry) retry.addEventListener('click', function () {
        if (modal === ctx) fill(ctx);
      });
    });
  }

  function closeModal() {
    if (!modal) return;
    var ctx = modal;
    modal = null;
    doc.removeEventListener('keydown', onKey);
    if (doc.documentElement && doc.documentElement.classList) doc.documentElement.classList.remove('shop-terms-open');
    if (ctx.wrap && ctx.wrap.parentNode) ctx.wrap.parentNode.removeChild(ctx.wrap);
    var trigger = ctx.trigger;
    if (trigger && trigger.focus) {
      try { trigger.focus(); } catch (e) { /* ignore */ }
    }
  }

  function openModal(opts) {
    opts = opts || {};
    if (!doc || !doc.body) return null;
    closeModal();
    var checkbox = opts.checkbox || doc.getElementById('co-terms');
    var trigger = opts.trigger || doc.activeElement || null;
    var wrap = doc.createElement('div');
    wrap.id = 'shop-terms-modal';
    wrap.className = 'shop-terms-modal';
    wrap.innerHTML =
      '<div class="shop-terms-modal__scrim" data-terms-close></div>' +
      '<section class="shop-terms-modal__panel" role="dialog" aria-modal="true" aria-labelledby="shop-terms-modal-title" tabindex="-1">' +
        '<header class="shop-terms-modal__head">' +
          '<h2 class="shop-terms-modal__title" id="shop-terms-modal-title">قوانین و مقررات</h2>' +
          '<button type="button" class="shop-icon-btn" data-terms-close aria-label="بستن">×</button>' +
        '</header>' +
        '<div class="shop-terms-modal__body shop-prose" id="shop-terms-modal-body" aria-live="polite" aria-busy="true"></div>' +
        '<footer class="shop-terms-modal__foot">' +
          '<button type="button" class="btn btn--primary" id="shop-terms-accept" disabled>قبول می‌کنم</button>' +
          '<button type="button" class="btn btn--quiet" id="shop-terms-decline">بیخیال</button>' +
        '</footer>' +
      '</section>';
    doc.body.appendChild(wrap);
    var panel = wrap.querySelector('.shop-terms-modal__panel');
    var accept = wrap.querySelector('#shop-terms-accept');
    var decline = wrap.querySelector('#shop-terms-decline');
    if (doc.documentElement && doc.documentElement.classList) doc.documentElement.classList.add('shop-terms-open');
    var ctx = { wrap: wrap, panel: panel, trigger: trigger, checkbox: checkbox };
    modal = ctx;
    doc.addEventListener('keydown', onKey);
    wrap.addEventListener('click', function (e) {
      var t = e.target;
      if (t && t.closest && t.closest('[data-terms-close]')) closeModal();
    });
    if (accept) accept.addEventListener('click', function () {
      if (accept.disabled) return;
      if (checkbox) checkbox.checked = true;
      if (checkbox && typeof checkbox.focus === 'function') ctx.trigger = checkbox;
      closeModal();
    });
    if (decline) decline.addEventListener('click', function () {
      if (checkbox) checkbox.checked = false;
      closeModal();
    });
    var first = focusables(panel);
    if (first.length) first[0].focus();
    else if (panel && panel.focus) panel.focus();
    fill(ctx);
    return ctx;
  }

  root.ShopTerms = {
    extract: extract,
    sanitize: sanitize,
    linksNewTab: linksNewTab,
    prepare: prepare,
    load: load,
    openModal: openModal,
    closeModal: closeModal
  };
})(window);
