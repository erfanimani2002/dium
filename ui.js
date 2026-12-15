/* ui.js — shared UI layer for the Liquid Glass redesign.
   DOM helpers, Persian formatting, toasts, sheets/dialogs, popovers, the
   segmented lens, skeletons, empty/error states, validation, CSV, inline-SVG
   charts and theme/glass control. Brings no business logic: money text comes
   from Intl, all order maths stays in calc.js. No framework, no globals other
   than `window.UI` (and `window.Icons` from icons.js). */
(function (root) {
  'use strict';

  var FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
  var AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
  var SVG_NS = 'http://www.w3.org/2000/svg';

  /* ------------------------------------------------------------ escaping */
  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function qs(sel, ctx) { return (ctx || document).querySelector(sel); }
  function qsa(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }

  /* el('div', {class, html, text, dataset, on*, ...}, ...children) */
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') node.className = v;
      else if (k === 'html') node.innerHTML = v;           /* trusted static HTML only */
      else if (k === 'text') node.textContent = v;
      else if (k === 'dataset') Object.keys(v).forEach(function (d) { node.dataset[d] = v[d]; });
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') node.addEventListener(k.slice(2), v);
      else if (k === 'value') node.value = v;
      else if (k === 'checked') node.checked = !!v;
      else if (v === true) node.setAttribute(k, '');
      else node.setAttribute(k, v);
    });
    appendKids(node, arguments, 2);
    return node;
  }
  function appendKids(parent, args, from) {
    for (var i = from; i < args.length; i++) {
      var c = args[i];
      if (c === null || c === undefined || c === false) continue;
      if (Array.isArray(c)) { appendKids(parent, c, 0); continue; }
      if (typeof c === 'string' || typeof c === 'number' || typeof c === 'boolean') {
        parent.appendChild(document.createTextNode(String(c))); continue;
      }
      parent.appendChild(c);
    }
  }

  /* --------------------------------------------------------------- icons */
  function icon(name, opts) {
    if (!root.Icons) return document.createTextNode('');
    return Icons.icon(name, opts || {});
  }
  function iconHtml(name, opts) { return root.Icons ? Icons.svg(name, opts || {}) : ''; }

  /* --------------------------------------------------------------- digits */
  function toEnDigits(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/[۰-۹]/g, function (d) { return String(FA_DIGITS.indexOf(d)); })
      .replace(/[٠-٩]/g, function (d) { return String(AR_DIGITS.indexOf(d)); });
  }
  function toFaDigits(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[0-9]/g, function (d) { return FA_DIGITS[Number(d)]; });
  }
  var DASHES = /[\u2212\u2013\u2014]/g;
  function trailingMinus(t) {
    if (t.length > 1 && t.charAt(t.length - 1) === '-' && t.indexOf('-') === t.length - 1) return '-' + t.slice(0, -1);
    return t;
  }
  function parseInt10(s, allowNegative) {
    if (s === null || s === undefined) return null;
    var t = toEnDigits(s).replace(DASHES, '-').replace(/[,\s٫٬]/g, '').replace(/[^\d-]/g, '');
    if (t === '' || t === '-') return null;
    t = trailingMinus(t);
    var n = Number(t);
    if (!isFinite(n)) return null;
    n = Math.trunc(n);
    if (n < 0 && !allowNegative) return null;
    return n;
  }
  function parseFloat10(s) {
    if (s === null || s === undefined) return null;
    var t = toEnDigits(s).replace(DASHES, '-').replace(/[,\s]/g, '').replace(/[٫]/g, '.').replace(/[^\d.\-]/g, '');
    if (t === '' || t === '-' || t === '.') return null;
    t = trailingMinus(t);
    var n = Number(t);
    return isFinite(n) ? n : null;
  }

  /* --------------------------------------------------------------- money */
  var moneyFmt = null;
  function fmtMoney(n) {
    var v = Math.trunc(Number(n) || 0);
    if (!moneyFmt) { try { moneyFmt = new Intl.NumberFormat('fa-IR'); } catch (e) { moneyFmt = new Intl.NumberFormat('en-US'); } }
    return moneyFmt.format(v);
  }
  function money(n) { return fmtMoney(n) + ' تومان'; }

  /* Group thousands while typing, keep it live and Persian-digit friendly. */
  function groupMoney(text) {
    var neg = /^\s*-/.test(String(text));
    var digits = toEnDigits(text).replace(/[^\d]/g, '');
    if (!digits) return neg ? '-' : '';
    var n = digits.replace(/^0+(?=\d)/, '');
    var grouped = n.replace(/\B(?=(\d{3})+(?!\d))/g, '٬');
    return (neg ? '-' : '') + toFaDigits(grouped);
  }
  function moneyInput(attrs) {
    var a = Object.assign({ type: 'text', inputmode: 'numeric', dir: 'ltr', class: 'field__input money-input ltr' }, attrs || {});
    var node = el('input', a);
    if (!node.getAttribute('inputmode')) node.setAttribute('inputmode', 'numeric');
    node.addEventListener('input', function () {
      var atEnd = node.selectionStart === node.value.length;
      node.value = groupMoney(node.value);
      if (atEnd) { try { node.setSelectionRange(node.value.length, node.value.length); } catch (e) {} }
    });
    return node;
  }

  /* --------------------------------------------------------------- dates */
  var jalaliDT = null, jalaliD = null;
  function fmtDateTime(iso) {
    if (!iso) return '—';
    try {
      if (!jalaliDT) jalaliDT = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
      return jalaliDT.format(new Date(iso));
    } catch (e) { return new Date(iso).toLocaleString(); }
  }
  function fmtDate(iso) {
    if (!iso) return '—';
    try {
      if (!jalaliD) jalaliD = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit' });
      return jalaliD.format(new Date(iso));
    } catch (e) { return new Date(iso).toLocaleDateString(); }
  }
  function startOfDay(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  function addDays(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function toLocalInputDate(d) {
    var x = new Date(d), m = String(x.getMonth() + 1).padStart(2, '0'), day = String(x.getDate()).padStart(2, '0');
    return x.getFullYear() + '-' + m + '-' + day;
  }

  /* --------------------------------------------------------------- toasts */
  function toast(msg, type, opts) {
    opts = opts || {};
    var host = document.getElementById('toasts');
    if (!host) return;
    var t = el('div', { class: 'toast toast--' + (type || 'ok'), role: 'status' });
    t.appendChild(icon(type === 'err' ? 'x-circle' : type === 'warn' ? 'warn' : 'check-circle', { size: 18 }));
    var label = el('span', { text: msg });
    t.appendChild(label);
    var life = opts.ms || (type === 'err' ? 5200 : 2800);
    var timer;
    function dismiss() {
      clearTimeout(timer);
      t.style.transition = 'opacity .3s, transform .3s';
      t.style.opacity = '0'; t.style.transform = 'translateY(8px)';
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 320);
    }
    if (opts.undoLabel) {
      var u = el('button', { class: 'toast__undo', type: 'button', text: opts.undoLabel });
      u.addEventListener('click', function () { dismiss(); if (opts.onUndo) opts.onUndo(); });
      t.appendChild(u);
      life = opts.ms || 6000;
    }
    host.appendChild(t);
    timer = setTimeout(dismiss, life);
    return { dismiss: dismiss, node: t };
  }

  /* ------------------------------------------------------- sheet / dialog */
  /* sheet({title, body:Node|string, actions:[{label,cls,primary,value,onClick}],
           size:'wide'|'side', dismissible}) -> {close, body, box} */
  var openStack = [];
  function sheet(opts) {
    var root_ = document.getElementById('modal-root');
    var prevFocus = document.activeElement;
    var body = opts.body instanceof Node ? opts.body : el('div', { class: 'sheet__body', html: opts.body || '' });
    if (!(opts.body instanceof Node)) body = el('div', { class: 'sheet__body', html: opts.body || '' });
    else if (!body.classList.contains('sheet__body')) { var wrap = el('div', { class: 'sheet__body' }); wrap.appendChild(body); body = wrap; }

    var scrim = el('div', { class: 'scrim' });
    var box = el('div', { class: 'sheet glass glass--thick' + (opts.size === 'wide' ? '' : '') + (opts.size === 'side' ? ' sheet--side' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title || '' });
    if (opts.size !== 'side') box.appendChild(el('div', { class: 'sheet__grabber', 'aria-hidden': 'true' }));
    var head = el('div', { class: 'sheet__head' },
      el('span', { class: 'sheet__title', text: opts.title || '' }),
      el('button', { class: 'btn btn--icon btn--sm', type: 'button', 'aria-label': 'بستن', onclick: function () { close(null); } }, icon('close', { size: 18 })));
    box.appendChild(head);
    box.appendChild(body);
    var actions = opts.actions || [];
    if (actions.length) {
      var row = el('div', { class: 'sheet__actions' });
      actions.forEach(function (a) {
        var b = el('button', { type: 'button', class: 'btn ' + (a.cls || (a.primary ? 'btn--primary' : 'btn--quiet')), text: a.label });
        b.addEventListener('click', function () {
          if (typeof a.onClick === 'function') {
            var r; try { r = a.onClick(close, b); } catch (e) { toast(errMessage(e), 'err'); return; }
            if (r && typeof r.catch === 'function') r.catch(function (e) { toast(errMessage(e), 'err'); });
          } else close(a.value === undefined ? null : a.value);
        });
        row.appendChild(b);
      });
      box.appendChild(row);
    }
    var host = document.getElementById('modal-root');
    host.appendChild(scrim); host.appendChild(box);

    var closed = false;
    function close(value) {
      if (closed) return; closed = true;
      var idx = openStack.indexOf(close); if (idx >= 0) openStack.splice(idx, 1);
      document.removeEventListener('keydown', onKey, true);
      scrim.classList.remove('is-open'); box.classList.remove('is-open');
      setTimeout(function () { if (scrim.parentNode) scrim.remove(); if (box.parentNode) box.remove(); }, 300);
      if (prevFocus && prevFocus !== document.body && document.contains(prevFocus) && typeof prevFocus.focus === 'function') {
        try { prevFocus.focus(); } catch (e) { /* detached */ }
      }
      if (opts.onClose) opts.onClose(value);
    }
    function onKey(e) {
      if (e.key === 'Escape' && opts.dismissible !== false && openStack[openStack.length - 1] === close) { e.preventDefault(); e.stopPropagation(); close(null); }
      if (e.key === 'Tab') {
        var f = box.querySelectorAll('a[href],button:not([disabled]),input:not([type=hidden]),textarea,select,[tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    }
    scrim.addEventListener('click', function () { if (opts.dismissible !== false) close(null); });
    document.addEventListener('keydown', onKey, true);
    openStack.push(close);
    requestAnimationFrame(function () { scrim.classList.add('is-open'); box.classList.add('is-open'); });
    var focusable = box.querySelector('input:not([type=hidden]),textarea,select,button');
    if (focusable) setTimeout(function () { try { focusable.focus(); } catch (e) {} }, 80);
    return { close: close, body: body, box: box };
  }

  function confirmDialog(msg, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var body = el('div', { class: 'stack' },
        el('p', { text: msg }),
        opts.detail ? el('p', { class: 'muted small', text: opts.detail }) : null);
      sheet({
        title: opts.title || 'تأیید عملیات', body: body,
        actions: [
          { label: opts.cancelLabel || 'انصراف', value: false },
          { label: opts.okLabel || 'تأیید', cls: opts.danger ? 'btn--danger' : 'btn--primary', value: true }
        ],
        onClose: function (v) { resolve(v === true); }
      });
    });
  }

  function promptDialog(opts) {
    opts = opts || {};
    var input = opts.multiline
      ? el('textarea', { class: 'field__input', placeholder: opts.placeholder || '', rows: 3 })
      : el('input', { class: 'field__input' + (opts.dir === 'ltr' ? ' ltr' : ''), type: opts.type || 'text', placeholder: opts.placeholder || '', value: opts.value || '' });
    if (opts.inputmode && !opts.multiline) input.setAttribute('inputmode', opts.inputmode);
    var body = el('div', { class: 'field' }, el('label', { class: 'field__label', text: opts.label || '' }), input,
      opts.hint ? el('span', { class: 'field__hint', text: opts.hint }) : null);
    return new Promise(function (resolve) {
      sheet({
        title: opts.title || 'ورود اطلاعات', body: body,
        actions: [
          { label: 'انصراف', value: null },
          { label: opts.okLabel || 'ثبت', cls: 'btn--primary', onClick: function (close) {
            var val = String(input.value || '').trim();
            if (opts.required && !val) { toast(opts.requiredMessage || 'این فیلد اجباری است', 'warn'); input.focus(); return; }
            close(val);
          } }
        ],
        onClose: function (v) { resolve(v === null || v === undefined ? null : v); }
      });
    });
  }

  /* popover/context menu anchored to an element or a point */
  function menu(anchor, items, opts) {
    opts = opts || {};
    var pop = el('div', { class: 'menu', role: 'menu', 'aria-label': opts.label || '' });
    items.forEach(function (it) {
      if (it.sep) { pop.appendChild(el('div', { class: 'menu__sep' })); return; }
      var b = el('button', { class: 'menu__item' + (it.danger ? ' menu__item--danger' : ''), type: 'button', role: 'menuitem' });
      b.appendChild(icon(it.icon || 'chevron-end', { size: 18 }));
      b.appendChild(el('span', { text: it.label }));
      if (it.hint) b.appendChild(el('span', { class: 'menu__hint', text: it.hint }));
      b.addEventListener('click', function () { dismiss(); if (it.onClick) it.onClick(); });
      pop.appendChild(b);
    });
    var scrim = el('div', { class: 'scrim', style: 'background:transparent;-webkit-backdrop-filter:none;backdrop-filter:none' });
    document.body.appendChild(scrim); document.body.appendChild(pop);
    var r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : null;
    var x = r ? r.left : (opts.x || 0), y = r ? r.bottom + 6 : (opts.y || 0);
    pop.style.insetBlockStart = Math.min(y, window.innerHeight - 40) + 'px';
    pop.style.insetInlineStart = Math.max(8, Math.min(x, window.innerWidth - 220)) + 'px';
    var closed = false;
    function dismiss() {
      if (closed) return; closed = true;
      document.removeEventListener('keydown', onKey, true);
      pop.classList.remove('is-open');
      setTimeout(function () { pop.remove(); scrim.remove(); }, 200);
    }
    function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); dismiss(); } }
    document.addEventListener('keydown', onKey, true);
    scrim.addEventListener('click', dismiss);
    requestAnimationFrame(function () { pop.classList.add('is-open'); });
    var f = pop.querySelector('button'); if (f) f.focus();
    return { dismiss: dismiss };
  }

  /* --------------------------------------------------- segmented lens ---- */
  /* Positions a .segmented__lens behind the active child. RTL-safe: animates
     inset-inline-start + width (logical), never a physical transform. */
  function syncLens(seg) {
    var lens = seg.querySelector('.segmented__lens');
    if (!lens) return;
    var active = seg.querySelector('[aria-selected="true"],[aria-checked="true"],.is-active');
    if (!active) return;
    var cont = seg.getBoundingClientRect(), b = active.getBoundingClientRect();
    if (!b.width) return;
    var rtl = getComputedStyle(seg).direction === 'rtl';
    var start = rtl ? (cont.right - b.right) : (b.left - cont.left);
    lens.style.setProperty('--lens-start', Math.max(0, start - 1) + 'px');
    lens.style.setProperty('--lens-w', b.width + 'px');
  }
  function segmented(items, value, onPick, opts) {
    opts = opts || {};
    var seg = el('div', { class: 'segmented' + (opts.big ? ' segmented--big' : ''), role: 'tablist', 'aria-label': opts.label || '' },
      el('span', { class: 'segmented__lens', 'aria-hidden': 'true' }));
    items.forEach(function (it) {
      var b = el('button', { type: 'button', role: 'tab', text: it.label,
        'aria-selected': String(it.value) === String(value) ? 'true' : 'false' });
      b.addEventListener('click', function () {
        qsa('button', seg).forEach(function (x) { x.setAttribute('aria-selected', 'false'); });
        b.setAttribute('aria-selected', 'true');
        syncLens(seg);
        if (onPick) onPick(it.value);
      });
      seg.appendChild(b);
    });
    requestAnimationFrame(function () { syncLens(seg); });
    return seg;
  }

  /* --------------------------------------------------------------- busy -- */
  function withBusy(btn, fn) {
    if (!btn || btn.disabled) return Promise.resolve();
    var html = btn.innerHTML;
    btn.disabled = true; btn.classList.add('is-loading');
    return Promise.resolve().then(fn).then(function (r) { btn.disabled = false; btn.classList.remove('is-loading'); btn.innerHTML = html; return r; },
      function (e) { btn.disabled = false; btn.classList.remove('is-loading'); btn.innerHTML = html; throw e; });
  }

  function skeleton(host, n) {
    host.innerHTML = '';
    for (var i = 0; i < (n || 3); i++) host.appendChild(el('div', { class: 'skeleton', style: 'height:' + (i % 3 === 0 ? 18 : 44) + 'px' + (i % 3 === 0 ? ';width:55%' : '') }));
  }

  function emptyState(title, sub, action) {
    return el('div', { class: 'empty' },
      el('span', { class: 'empty__art', html: emptyArt() }),
      el('span', { class: 'empty__title', text: title }),
      sub ? el('p', { text: sub }) : null,
      action || null);
  }
  function emptyArt() {
    return '<svg viewBox="0 0 120 120" fill="none" aria-hidden="true">' +
      '<path d="M22 62c-6-18 6-38 26-40 16-2 26 6 34 2 10-5 20 2 20 14 0 20-16 42-40 42-18 0-34-6-40-18Z" fill="var(--blush)"/>' +
      '<path d="M34 66c8 10 30 12 42 2" stroke="var(--cocoa-mid)" stroke-width="3" stroke-linecap="round"/>' +
      '<circle cx="48" cy="54" r="3" fill="var(--cocoa)"/><circle cx="70" cy="54" r="3" fill="var(--cocoa)"/></svg>';
  }
  function errorState(title, sub, retry) {
    var box = el('div', { class: 'state-error' });
    var ic = el('span', { style: 'color:var(--danger-text)' }); ic.appendChild(icon('x-circle', { size: 34 })); box.appendChild(ic);
    box.appendChild(el('span', { class: 'state-error__title', text: title }));
    if (sub) box.appendChild(el('p', { text: sub }));
    if (retry) box.appendChild(el('button', { class: 'btn btn--secondary', type: 'button', onclick: retry }, icon('refresh'), el('span', { text: 'تلاش دوباره' })));
    return box;
  }

  /* ------------------------------------------------------ validation ----- */
  function normalizePostal(v) { return toEnDigits(v).replace(/[^\d]/g, ''); }
  function isValidPostal(v) { return /^[0-9]{10}$/.test(normalizePostal(v)); }
  function normalizePhone(v) { return toEnDigits(v).replace(/[^\d+]/g, ''); }
  function isValidPhone(v) { var d = normalizePhone(v).replace(/\D/g, ''); return d.length >= 10 && d.length <= 15; }

  /* --------------------------------------------------------------- labels */
  var STATUS = { new: 'جدید', awaiting_snapp: 'در انتظار اسنپ‌پی', paid: 'پرداخت شده', settled: 'تسویه شده', shipped: 'ارسال شده', delivered: 'تحویل شده', cancelled: 'لغو شده' };
  var STATUS_FLOW = { new: ['paid', 'cancelled'], awaiting_snapp: ['paid', 'cancelled'], paid: ['settled', 'cancelled'], settled: ['shipped', 'cancelled'], shipped: ['delivered'], delivered: [], cancelled: [] };
  var ACTION_LABEL = { paid: 'دریافت پول', settled: 'تسویه شد', shipped: 'ارسال شد', delivered: 'تحویل شد', cancelled: 'لغو سفارش' };
  var STATUS_PILL = { new: 'pill--info', awaiting_snapp: 'pill--warn', paid: 'pill--accent', settled: 'pill--accent', shipped: 'pill--on', delivered: 'pill--on', cancelled: 'pill--off' };
  function statusLabel(s) { return STATUS[s] || s; }
  function statusPill(s) { return el('span', { class: 'pill ' + (STATUS_PILL[s] || 'pill--archive'), text: STATUS[s] || s }); }
  function nextActions(order) {
    return (STATUS_FLOW[order.status] || []).map(function (s) {
      return {
        status: s,
        label: s === 'paid' ? (order.status === 'awaiting_snapp' ? 'واریز اسنپ انجام شد' : 'پرداخت شد') : ACTION_LABEL[s],
        danger: s === 'cancelled'
      };
    });
  }
  function methodLabel(m) { return m === 'snapp' ? 'اسنپ‌پی' : m === 'mixed' ? 'ترکیبی' : 'نقدی/کارت'; }
  function shippingLabel(s) { return s === 'post' ? 'پست' : 'پیک'; }
  function shippingPaymentLabel(m) { return m === 'snapp' ? 'اسنپ‌پی' : 'نقدی/کارت'; }

  /* ------------------------------------------------------------------ CSV */
  function csvCell(v) {
    var s = v === null || v === undefined ? '' : String(v);
    if (/^[=+@\-\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function downloadCSV(filename, rows) {
    var csv = rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
    var blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = el('a', { href: url, download: filename });
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 400);
  }

  /* --------------------------------------------------------------- errors */
  function errMessage(e) {
    var raw = '';
    if (!e) return 'خطای ناشناخته';
    if (typeof e === 'string') raw = e;
    else raw = e.message || e.error_description || e.error || e.code || '';
    raw = String(raw);
    var map = [
      ['Invalid login credentials', 'ایمیل یا رمز عبور اشتباه است'],
      ['Email not confirmed', 'ایمیل هنوز تأیید نشده است'],
      ['Password should be at least', 'رمز عبور باید حداقل ۶ کاراکتر باشد'],
      ['Failed to fetch', 'اتصال به سرور برقرار نشد؛ اینترنت را بررسی کنید'],
      ['NetworkError', 'اتصال به سرور برقرار نشد؛ اینترنت را بررسی کنید'],
      ['JWT expired', 'نشست شما منقضی شده؛ دوباره وارد شوید'],
      ['row-level security', 'شما دسترسی لازم برای این عملیات را ندارید'],
      ['duplicate key', 'این رکورد قبلاً ثبت شده است'],
      ['violates check', 'مقدار واردشده مجاز نیست'],
      ['permission denied', 'شما دسترسی لازم برای این عملیات را ندارید'],
      ['could not find the function', 'این قابلیت روی دیتابیس فعال نیست؛ setup.sql را در SQL Editor اجرا کنید'],
      ['PGRST202', 'این قابلیت روی دیتابیس فعال نیست؛ setup.sql را در SQL Editor اجرا کنید'],
      ['does not exist', 'داده موردنظر پیدا نشد؛ صفحه را تازه‌سازی کنید'],
      ['aborted', 'درخواست ناتمام ماند؛ دوباره تلاش کنید']
    ];
    for (var i = 0; i < map.length; i++) if (raw.toLowerCase().indexOf(map[i][0].toLowerCase()) !== -1) return map[i][1];
    return raw || 'خطای ناشناخته؛ دوباره تلاش کنید';
  }

  function debounce(fn, ms) {
    var t = null;
    return function () { var a = arguments, self = this; clearTimeout(t); t = setTimeout(function () { fn.apply(self, a); }, ms || 250); };
  }
  function isDeleteConfirm(text) { return String(text === null || text === undefined ? '' : text).trim() === 'حذف'; }

  /* --------------------------------------------------------------- theme */
  var THEME_KEY = 'dium-theme';
  var GLASS_KEY = 'dium-glass';
  var THEME_COLOR = { light: '#FCF7D9', dark: '#33251B' };
  function storedTheme() {
    try { var t = localStorage.getItem(THEME_KEY); return (t === 'light' || t === 'dark') ? t : null; } catch (e) { return null; }
  }
  function systemTheme() {
    try { return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; } catch (e) { return 'dark'; }
  }
  function currentTheme() { return storedTheme() || systemTheme(); }
  function applyTheme(t, animate) {
    if (animate && document.startViewTransition && !reducedMotion()) {
      document.startViewTransition(function () { document.documentElement.setAttribute('data-theme', t); });
    } else document.documentElement.setAttribute('data-theme', t);
    var m = document.querySelector('meta[name="theme-color"]');
    if (m && THEME_COLOR[t]) m.content = THEME_COLOR[t];
  }
  function setTheme(t) { try { localStorage.setItem(THEME_KEY, t); } catch (e) {} applyTheme(t, true); }
  function setSystemTheme() { try { localStorage.removeItem(THEME_KEY); } catch (e) {} applyTheme(systemTheme(), true); }
  function toggleTheme() { setTheme(currentTheme() === 'dark' ? 'light' : 'dark'); }
  function storedGlass() { try { var g = localStorage.getItem(GLASS_KEY); return g === 'reduced' ? 'reduced' : 'full'; } catch (e) { return 'full'; } }
  function applyGlass(g) { document.documentElement.setAttribute('data-glass', g === 'reduced' ? 'reduced' : 'full'); }
  function setGlass(g) { try { localStorage.setItem(GLASS_KEY, g); } catch (e) {} applyGlass(g); }
  function reducedMotion() { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }

  /* --------------------------------------------------------------- charts */
  function chartNum(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function svgNode(tag, attrs, text) {
    var n = document.createElementNS(SVG_NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { if (attrs[k] !== null && attrs[k] !== undefined) n.setAttribute(k, attrs[k]); });
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function chartEmpty() { return el('p', { class: 'muted', text: 'داده‌ای برای نمایش نیست' }); }
  function chartLine(series) {
    var rows = (series || []).map(function (s) { return { bucket: s.bucket, net: chartNum(s.net_sales), profit: chartNum(s.profit) }; });
    if (!rows.length) return chartEmpty();
    var W = 640, H = 220, padL = 10, padR = 10, padT = 16, padB = 30;
    var innerW = W - padL - padR, innerH = H - padT - padB;
    var values = [0]; rows.forEach(function (r) { values.push(r.net, r.profit); });
    var min = Math.min.apply(null, values), max = Math.max.apply(null, values);
    if (min === max) max = min + 1;
    var range = max - min;
    function xFor(i) { return rows.length === 1 ? padL + innerW / 2 : padL + (i / (rows.length - 1)) * innerW; }
    function yFor(v) { return padT + (max - v) / range * innerH; }
    var svg = svgNode('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'icon', style: 'width:100%;height:auto', role: 'img', 'aria-label': 'نمودار روند فروش و سود' });
    [max, (max + min) / 2, min].forEach(function (v) { svg.appendChild(svgNode('line', { x1: padL, x2: W - padR, y1: yFor(v), y2: yFor(v), stroke: 'var(--line)', 'stroke-width': 1 })); });
    if (min < 0 && max > 0) svg.appendChild(svgNode('line', { x1: padL, x2: W - padR, y1: yFor(0), y2: yFor(0), stroke: 'var(--line-strong)', 'stroke-width': 1 }));
    ['net', 'profit'].forEach(function (key) {
      var d = rows.map(function (r, i) { return (i ? 'L' : 'M') + xFor(i).toFixed(1) + ' ' + yFor(r[key]).toFixed(1); }).join(' ');
      svg.appendChild(svgNode('path', { d: d, fill: 'none', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        stroke: key === 'net' ? 'var(--info)' : 'var(--accent)' }));
    });
    var idxs = rows.length <= 4 ? rows.map(function (_, i) { return i; }) : [0, Math.floor((rows.length - 1) / 2), rows.length - 1];
    var seen = {};
    idxs.forEach(function (i) {
      if (seen[i]) return; seen[i] = 1;
      svg.appendChild(svgNode('text', { x: xFor(i).toFixed(1), y: H - 9, 'text-anchor': 'middle', 'font-size': 11, fill: 'var(--text-muted)' }, fmtDate(rows[i].bucket)));
    });
    return el('div', { class: 'stack' }, svg,
      el('div', { class: 'cluster small muted' }, el('span', { text: '■ فروش خالص' }), el('span', { text: '■ سود' })));
  }
  function chartBars(rows) {
    var data = (rows || []).map(function (r) { return { label: r.label == null ? '' : String(r.label), value: chartNum(r.value), text: r.text }; });
    if (!data.length) return chartEmpty();
    var W = 640, rowH = 44, padL = 10, padR = 10, H = 12 + data.length * rowH, innerW = W - padL - padR;
    var values = [0]; data.forEach(function (r) { values.push(r.value); });
    var min = Math.min.apply(null, values), max = Math.max.apply(null, values);
    if (min === max) max = min + 1;
    var range = max - min, zeroX = padL + (0 - min) / range * innerW;
    function xFor(v) { return padL + (v - min) / range * innerW; }
    var svg = svgNode('svg', { viewBox: '0 0 ' + W + ' ' + H, style: 'width:100%;height:auto', role: 'img', 'aria-label': 'نمودار میله‌ای' });
    svg.appendChild(svgNode('line', { x1: zeroX.toFixed(1), x2: zeroX.toFixed(1), y1: 4, y2: H - 4, stroke: 'var(--line-strong)', 'stroke-width': 1 }));
    data.forEach(function (r, i) {
      var top = 6 + i * rowH;
      var label = r.label.length > 40 ? r.label.slice(0, 38) + '…' : r.label;
      svg.appendChild(svgNode('text', { x: W - padR, y: top + 15, 'text-anchor': 'end', 'font-size': 12, fill: 'var(--text)' }, label + (r.text != null && r.text !== '' ? ' · ' + r.text : '')));
      var xv = xFor(r.value), x = Math.min(zeroX, xv), w = Math.max(2, Math.abs(xv - zeroX));
      svg.appendChild(svgNode('rect', { x: x.toFixed(1), y: top + 25, width: w.toFixed(1), height: 12, rx: 6, fill: r.value < 0 ? 'var(--danger)' : 'var(--accent)' }));
    });
    return svg;
  }
  function sparkline(values) {
    var v = (values || []).map(chartNum);
    if (v.length < 2) return el('span');
    var W = 100, H = 26, min = Math.min.apply(null, v), max = Math.max.apply(null, v), range = (max - min) || 1;
    var d = v.map(function (n, i) { return (i ? 'L' : 'M') + (i / (v.length - 1) * W).toFixed(1) + ' ' + (H - (n - min) / range * H).toFixed(1); }).join(' ');
    var svg = svgNode('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'tile-kpi__spark icon', style: 'width:100%;height:26px', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    svg.appendChild(svgNode('path', { d: d, fill: 'none', stroke: 'var(--accent)', 'stroke-width': 2, 'stroke-linecap': 'round' }));
    return svg;
  }

  /* ------------------------------------------------------- misc fragments */
  function pill(label, cls) { return el('span', { class: 'pill ' + (cls || '') , text: label }); }
  function chip(label, cls) { return el('span', { class: 'chip ' + (cls || ''), text: label }); }
  function thumb(src, name) {
    if (src) return el('img', { class: 'thumb', src: src, alt: '', loading: 'lazy', style: 'width:48px;height:48px' });
    return el('span', { class: 'thumb thumb--placeholder', style: 'width:48px;height:48px', text: (name || '?').trim().charAt(0) || '?' });
  }
  function avatar(name) { return el('span', { class: 'avatar', text: (name || '?').trim().charAt(0) || '?' }); }
  function field(label, control, hint) {
    return el('div', { class: 'field' },
      label ? el('label', { class: 'field__label', text: label }) : null,
      control,
      hint ? el('span', { class: 'field__hint', text: hint }) : null);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('کپی شد', 'ok'); }, function () { legacyCopy(text); });
    } else legacyCopy(text);
  }
  function legacyCopy(text) {
    try {
      var ta = el('textarea', { value: text }); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('کپی شد', 'ok');
    } catch (e) { toast('کپی نشد؛ دستی انتخاب کنید', 'warn'); }
  }

  root.UI = {
    esc: esc, qs: qs, qsa: qsa, el: el, icon: icon, iconHtml: iconHtml,
    toEnDigits: toEnDigits, toFaDigits: toFaDigits, parseInt10: parseInt10, parseFloat10: parseFloat10,
    groupMoney: groupMoney, moneyInput: moneyInput, fmtMoney: fmtMoney, money: money,
    fmtDateTime: fmtDateTime, fmtDate: fmtDate, startOfDay: startOfDay, addDays: addDays, toLocalInputDate: toLocalInputDate,
    toast: toast, sheet: sheet, confirm: confirmDialog, prompt: promptDialog, promptDialog: promptDialog, menu: menu,
    segmented: segmented, syncLens: syncLens,
    withBusy: withBusy, skeleton: skeleton, skeletons: skeleton, emptyState: emptyState, errorState: errorState,
    normalizePostal: normalizePostal, isValidPostal: isValidPostal, normalizePhone: normalizePhone, isValidPhone: isValidPhone,
    statusLabel: statusLabel, statusPill: statusPill, nextActions: nextActions,
    STATUS: STATUS, STATUS_FLOW: STATUS_FLOW, ACTION_LABEL: ACTION_LABEL,
    methodLabel: methodLabel, shippingLabel: shippingLabel, shippingPaymentLabel: shippingPaymentLabel,
    downloadCSV: downloadCSV, errMessage: errMessage, debounce: debounce, isDeleteConfirm: isDeleteConfirm,
    chartLine: chartLine, chartBars: chartBars, sparkline: sparkline,
    pill: pill, chip: chip, thumb: thumb, avatar: avatar, field: field, copyText: copyText,
    reducedMotion: reducedMotion,
    theme: { current: currentTheme, stored: storedTheme, system: systemTheme, apply: applyTheme, set: setTheme, setSystem: setSystemTheme, toggle: toggleTheme, paint: function () {} },
    glass: { stored: storedGlass, apply: applyGlass, set: setGlass }
  };
})(window);
