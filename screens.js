/* screens.js — the six tabs. All money previews come from calc.js; all
   writes go through DB (security-definer RPCs). The screen layer never
   invents a price, a stock number or a status transition. */

(function (root) {
  'use strict';

  var E = UI.el;
  var S = {
    view: 'products',
    catalog: [],
    orders: [],
    returns: [],
    customers: [],
    settings: null,
    loadedAt: 0,
    cart: [],
    draft: null,
    ordersTab: 'orders',
    ordersFilter: { q: '', status: '', method: '', from: '', to: '', pinned: false },
    customersSort: 'last',
    productsFilter: { q: '', kind: 'all' },
    inventoryFilter: { q: '', kind: 'all' },
    selected: {},
    report: null,
    reportKey: 'month',
    reportFrom: '',
    reportTo: '',
    expenses: [],
    settingsStatus: null
  };

  /* Invalidates a pending next-frame scroll-to-top when a deep link takes
     over the scroll position. */
  var scrollSeq = 0;

  var SVG = {
    plus: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    edit: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    history: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 7v5l3 2"/></svg>',
    box: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8.5 12 3 3 8.5v7L12 21l9-5.5v-7Z"/><path d="M3 8.5 12 14l9-5.5"/><path d="M12 14v7"/></svg>',
    search: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    download: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 21h16"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>',
    pin: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3Z"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    truck: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 3h13v13H1z"/><path d="M14 8h4l3 3v5h-7"/><circle cx="5.5" cy="18.5" r="2"/><circle cx="17.5" cy="18.5" r="2"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m4 12 5 5L20 6"/></svg>'
  };

  /* ------------------------------------------------------------- helpers */

  function clear(host) { host.innerHTML = ''; return host; }
  function money(n) { return UI.money(n); }
  function plain(n) { return UI.fmtMoney(n); }
  function fa(v) { return UI.toFaDigits(String(v == null ? '' : v)); }
  function date(iso) { return iso ? UI.fmtDate(iso) : '—'; }
  function dateTime(iso) { return iso ? UI.fmtDateTime(iso) : '—'; }
  function pct(v) { return fa((Math.round(Number(v) || 0)) + '٪'); }
  function debounce(fn, ms) { return UI.debounce(fn, ms); }
  function esc(s) { return UI.esc(s); }

  function field(label, input, hint) {
    return E('div', { class: 'field' },
      E('label', { text: label }), input,
      hint ? E('span', { class: 'hint', text: hint }) : null);
  }

  function input(attrs) {
    var a = { type: 'text' };
    Object.keys(attrs || {}).forEach(function (k) { a[k] = attrs[k]; });
    return E('input', a);
  }

  function select(options, value) {
    var s = E('select');
    options.forEach(function (o) {
      s.appendChild(E('option', { value: o.value, text: o.label, selected: String(o.value) === String(value) }));
    });
    s.value = value;
    return s;
  }

  function thumb(path, name, cls) {
    if (path) {
      return E('img', { class: 'thumb ' + (cls || ''), src: DB.photoUrl(path), alt: '', loading: 'lazy' });
    }
    return E('div', { class: 'thumb placeholder ' + (cls || ''), text: (name || '?').trim().charAt(0) || '?' });
  }

  function productLabel(p, v) {
    return p.name + (v && v.name ? ' / ' + v.name : '');
  }

  function productById(id) {
    for (var i = 0; i < S.catalog.length; i++) if (S.catalog[i].id === id) return S.catalog[i];
    return null;
  }
  function variantById(p, id) {
    if (!p || !id) return null;
    for (var i = 0; i < (p.variants || []).length; i++) if (p.variants[i].id === id) return p.variants[i];
    return null;
  }
  function activeVariants(p) {
    return (p.variants || []).filter(function (v) { return !v.archived; });
  }
  function productHasVariants(p) { return (p.variants || []).length > 0; }

  function productStatus(p) {
    if (p.archived) return { label: 'آرشیو', cls: 'archived' };
    if (p.manual_unavailable) return { label: 'ناموجود دستی', cls: 'off' };
    if (Calc.productAvailable(p, p.variants)) return { label: 'موجود', cls: 'on' };
    return { label: 'ناموجود', cls: 'off' };
  }

  function stockOf(p, v) { return v ? Number(v.stock) || 0 : Number(p.stock) || 0; }

  function addBtn(label, icon, cls, onClick) {
    return E('button', { type: 'button', class: 'btn ' + (cls || ''), onclick: onClick },
      icon ? E('span', { class: 'btn-ico', html: icon }) : null, label);
  }

  function iconBtn(icon, title, cls, onClick) {
    return E('button', { type: 'button', class: 'icon-btn ' + (cls || ''), title: title,
      'aria-label': title, onclick: onClick }, E('span', { class: 'ico', html: icon }));
  }

  function viewHead(title, sub, actions) {
    return E('div', { class: 'view-head' },
      E('div', {},
        E('h2', { text: title }),
        sub ? E('p', { class: 'muted', text: sub }) : null),
      E('div', { class: 'view-head-actions' }, actions || null));
  }

  function statBox(label, value, cls, hint) {
    return E('div', { class: 'stat ' + (cls || '') },
      E('span', { class: 'label', text: label }),
      E('strong', { class: 'value', text: value }),
      hint ? E('span', { class: 'hint', text: hint }) : null);
  }

  function readMoney(node, label) {
    return Calc.parseMoney(node.value, label || 'مبلغ');
  }
  function readQty(node) { return Calc.parseQty(node.value); }

  /* A modal that does not close on its own: action callbacks get close().
     This is how forms keep themselves open when validation or the server
     rejects a value. */
  function sheet(opts) {
    var rootEl = document.getElementById('modal-root');
    var prev = document.activeElement;
    rootEl.innerHTML = '';
    var body = opts.body instanceof Node ? opts.body
      : E('div', { class: 'modal-body', html: opts.body || '' });
    var row = E('div', { class: 'modal-actions' });
    var box = E('div', {
      class: 'modal' + (opts.cls ? ' ' + opts.cls : ''),
      role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title || ''
    }, E('h3', { text: opts.title || '' }), body, row);
    var back = E('div', { class: 'modal-backdrop', onclick: function (e) {
      if (e.target === back && opts.dismissible !== false) close(null);
    } }, box);
    rootEl.appendChild(back);
    var closed = false;

    function close(value) {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      back.style.opacity = '0';
      back.style.transition = 'opacity .12s';
      setTimeout(function () {
        rootEl.innerHTML = '';
        if (prev && prev !== document.body && document.contains(prev) &&
            typeof prev.focus === 'function') {
          try { prev.focus(); } catch (e) { /* detached */ }
        }
      }, 120);
      if (opts.onClose) opts.onClose(value);
    }
    function onKey(e) {
      if (e.key === 'Escape' && opts.dismissible !== false) { e.preventDefault(); close(null); }
    }
    document.addEventListener('keydown', onKey);

    (opts.actions || [{ label: 'بستن', value: null }]).forEach(function (a) {
      var b = E('button', {
        type: 'button', class: 'btn ' + (a.cls || (a.primary ? 'primary' : '')),
        text: a.label
      });
      b.addEventListener('click', function () {
        if (typeof a.onClick === 'function') {
          var r;
          try { r = a.onClick(close, b); }
          catch (err) { UI.toast(UI.errMessage(err), 'err'); return; }
          if (r && typeof r.catch === 'function') {
            r.catch(function (err) { UI.toast(UI.errMessage(err), 'err'); });
          }
        } else close(a.value === undefined ? null : a.value);
      });
      row.appendChild(b);
    });

    var first = box.querySelector('input:not([type=hidden]),textarea,select');
    if (first) setTimeout(function () { first.focus(); }, 60);
    return { close: close, body: body, box: box };
  }

  /* ------------------------------------------------------------- loading */

  async function loadCore() {
    var results = await Promise.all([
      DB.catalog(),
      DB.orders(800),
      DB.returns(),
      DB.customers(S.customersSort).catch(function () { return []; })
    ]);
    S.catalog = results[0];
    S.orders = results[1];
    S.returns = results[2];
    S.customers = results[3] || [];
    S.loadedAt = Date.now();
    syncBadges();
    return S;
  }

  async function reloadCatalog() {
    S.catalog = await DB.catalog();
  }

  async function reloadOrders() {
    var res = await Promise.all([
      DB.orders(800),
      DB.returns(),
      DB.customers(S.customersSort).catch(function () { return S.customers; })
    ]);
    S.orders = res[0];
    S.returns = res[1];
    S.customers = res[2] || [];
    syncBadges();
  }

  function syncBadges() {
    var badge = document.getElementById('badge-pinned');
    if (!badge) return;
    var n = S.orders.filter(function (o) { return o.pinned && o.status !== 'cancelled'; }).length;
    badge.hidden = n === 0;
    badge.textContent = fa(n);
  }

  function returnsFor(orderId) {
    return S.returns.filter(function (r) { return r.order_id === orderId && !r.voided; });
  }
  function refundOf(orderId) {
    return returnsFor(orderId).reduce(function (n, r) { return n + Number(r.refund_amount || 0); }, 0);
  }

  /* ---------------------------------------------------------- navigation */

  var RENDER = {};

  function show(view, opts) {
    /* Any pending next-frame scroll belongs to the previous view. */
    var seq = ++scrollSeq;
    /* Customers are a segment of the orders tab, not a seventh tab. Keep
       old #customers links working by routing them to that segment. */
    if (view === 'customers') { S.ordersTab = 'customers'; view = 'orders'; }
    if (!RENDER[view]) view = 'products';
    S.view = view;
    UI.qsa('.view').forEach(function (node) { node.hidden = true; });
    UI.qsa('.tab').forEach(function (tab) {
      tab.classList.toggle('active', tab.dataset.view === view);
      tab.setAttribute('aria-current', tab.dataset.view === view ? 'page' : 'false');
    });
    var host = document.getElementById('view-' + view);
    if (!host) return;
    host.hidden = false;
    RENDER[view](host);
    try { history.replaceState(null, '', '#' + view); } catch (e) { /* file:// */ }
    if (!opts || !opts.keepScroll) {
      window.scrollTo({ top: 0, behavior: 'auto' });
      /* Replacing a long view with a short one can make scroll anchoring
         move the page a few pixels after the first scroll. Settle it next
         frame without cancelling a deep-link scrollIntoView. */
      if (window.requestAnimationFrame) {
        window.requestAnimationFrame(function () {
          if (seq === scrollSeq) window.scrollTo(0, 0);
        });
      }
    }
  }

  /* A push notification deep link (?view=orders&order=<id>) must find the
     order even when the current filters hide it. The caller (app.js) has
     already loaded the data; retry while a realtime refresh settles. */
  function revealOrder(id) {
    if (!id) return;
    S.ordersTab = 'orders';
    var known = S.orders.some(function (o) { return o.id === id; });
    if (known) {
      S.ordersFilter = { q: '', status: '', method: '', from: '', to: '', pinned: false };
    }
    show('orders', { keepScroll: true });
    var attempt = 0;
    (function tick() {
      var card = document.querySelector('.order-card[data-order-id="' + id + '"]');
      if (card) {
        /* Instant, not smooth: a notification must land on the order even in
           a background tab or a browser that suppresses smooth scrolling. */
        try { card.scrollIntoView({ block: 'center', behavior: 'auto' }); } catch (e) { /* noop */ }
        card.classList.add('flash');
        setTimeout(function () { card.classList.remove('flash'); }, 3000);
        return;
      }
      if (++attempt > 40) return;   /* ~10 s */
      setTimeout(tick, 250);
    })();
  }

  async function refresh(opts) {
    opts = opts || {};
    try {
      await loadCore();
      if (opts.toast) UI.toast('به‌روز شد', 'ok');
      if (!opts.silent) show(S.view);
    } catch (e) {
      UI.toast(UI.errMessage(e), 'err');
    }
  }

  /* ------------------------------------------------------------- products */

  RENDER.products = function (host) {
    clear(host);
    var f = S.productsFilter;
    var search = input({ type: 'search', placeholder: 'جستجوی نام محصول یا نوع…', value: f.q });
    var filter = select([
      { value: 'all', label: 'همه' },
      { value: 'available', label: 'موجود' },
      { value: 'unavailable', label: 'ناموجود' },
      { value: 'archived', label: 'آرشیو' }
    ], f.kind);
    var grid = E('div', { class: 'grid cards' });

    function matches(p) {
      if (f.kind === 'archived' && !p.archived) return false;
      if (f.kind !== 'archived' && f.kind !== 'all' && p.archived) return false;
      if (f.kind === 'available' && !Calc.productAvailable(p, p.variants)) return false;
      if (f.kind === 'unavailable' && Calc.productAvailable(p, p.variants)) return false;
      if (f.q) {
        var q = f.q.trim().toLowerCase();
        var hay = p.name + ' ' + (p.variants || []).map(function (v) { return v.name; }).join(' ');
        if (hay.toLowerCase().indexOf(q) === -1) return false;
      }
      return true;
    }

    function paint() {
      clear(grid);
      var list = S.catalog.filter(matches);
      list.sort(function (a, b) {
        return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) ||
          a.name.localeCompare(b.name, 'fa');
      });
      if (!list.length) {
        grid.appendChild(UI.emptyState('محصولی پیدا نشد', 'اولین محصول را اضافه کنید.'));
        return;
      }
      list.forEach(function (p) { grid.appendChild(productCard(p, paint)); });
    }

    search.addEventListener('input', debounce(function () { f.q = search.value; paint(); }, 140));
    filter.addEventListener('change', function () { f.kind = filter.value; paint(); });

    host.appendChild(viewHead('محصولات', 'کاتالوگ فروشگاه، قیمت‌ها و انواع', [
      addBtn('محصول جدید', SVG.plus, 'primary', function () { openProduct(null, paint); })
    ]));
    host.appendChild(E('div', { class: 'filters' },
      E('div', { class: 'search-wrap' }, E('span', { class: 'search-ico', html: SVG.search }), search),
      filter));
    host.appendChild(grid);
    paint();
  };

  function productCard(p, onChange) {
    var st = productStatus(p);
    var variants = p.variants || [];
    var active = activeVariants(p);
    var priceLine = active.length
      ? E('div', { class: 'chip-row' }, active.map(function (v) {
          return E('span', { class: 'chip' + (Number(v.stock) > 0 ? '' : ' off') },
            v.name + ' · ' + fa(v.stock));
        }))
      : E('p', { class: 'muted small', text: p.purchase_price
          ? 'خرید: ' + money(p.purchase_price) : 'قیمت خرید ثبت نشده' });

    var archiveBtn = p.archived
      ? addBtn('بازگردانی', '', 'small ghost', function () {
          runAction(function () {
            return DB.saveProduct({ id: p.id, name: p.name, photo_path: p.photo_path,
              sale_price: p.sale_price, purchase_price: p.purchase_price,
              manual_unavailable: p.manual_unavailable, archived: false,
              sort_order: p.sort_order });
          }, onChange);
        })
      : addBtn('آرشیو', '', 'small ghost danger-outline', function () {
          UI.confirm('محصول «' + p.name + '» آرشیو شود؟ از فروش خارج می‌شود اما تاریخچه می‌ماند.',
            { danger: true, okLabel: 'آرشیو' }).then(function (yes) {
            if (!yes) return;
            runAction(function () {
              return DB.saveProduct({ id: p.id, name: p.name, photo_path: p.photo_path,
                sale_price: p.sale_price, purchase_price: p.purchase_price,
                manual_unavailable: p.manual_unavailable, archived: true,
                sort_order: p.sort_order });
            }, onChange);
          });
        });

    return E('article', { class: 'product-card' + (p.archived ? ' dim' : '') },
      E('div', { class: 'product-media' }, thumb(p.photo_path, p.name, 'product-photo')),
      E('div', { class: 'product-body' },
        E('div', { class: 'product-head' },
          E('div', {},
            E('h3', { class: 'product-name', text: p.name }),
            E('div', { class: 'product-pills' },
              E('span', { class: 'pill ' + st.cls, text: st.label }),
              E('span', { class: 'pill ghost', text: fa(Calc.productStock(p, variants)) + ' عدد' }))),
          E('div', { class: 'product-price', text: money(p.sale_price) })),
        priceLine,
        E('div', { class: 'card-actions' },
          addBtn('ویرایش', SVG.edit, 'small', function () { openProduct(p, onChange); }),
          archiveBtn)));
  }

  function runAction(fn, after) {
    return Promise.resolve().then(fn).then(function (r) {
      if (after) return after();
      return r;
    }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
  }

  function openProduct(p, onChange) {
    var isNew = !p;
    var photo = { file: null, remove: false, preview: p && p.photo_path ? DB.photoUrl(p.photo_path) : '' };
    var rows = (p && p.variants ? p.variants.slice() : []).map(function (v) {
      return { id: v.id, name: v.name, sale_price: v.sale_price, purchase_price: v.purchase_price,
        stock: v.stock, archived: v.archived, sort_order: v.sort_order, _new: false };
    });

    var name = input({ value: p ? p.name : '', placeholder: 'مثلاً کرم مرطوب‌کننده', maxlength: 160 });
    var sale = input({ value: p ? plain(p.sale_price) : '', inputmode: 'numeric', placeholder: '۶۵۰٬۰۰۰', dir: 'ltr' });
    var cost = input({ value: p ? plain(p.purchase_price) : '', inputmode: 'numeric', placeholder: '۵۰۰٬۰۰۰', dir: 'ltr' });
    var stock = input({ value: '0', inputmode: 'numeric', dir: 'ltr', placeholder: '۰' });
    var manual = E('input', { type: 'checkbox', checked: !!(p && p.manual_unavailable) });
    var archived = E('input', { type: 'checkbox', checked: !!(p && p.archived) });
    var photoInput = E('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
    var preview = thumb(photo.preview, p ? p.name : '?', 'photo-preview');
    var variantsBox = E('div', { class: 'variant-editor' });

    var body = E('div', { class: 'modal-body product-form' },
      E('div', { class: 'photo-row' },
        E('label', { class: 'photo-pick' },
          preview,
          E('span', { class: 'btn small', text: 'انتخاب عکس' }),
          photoInput),
        E('div', { class: 'photo-actions' },
          E('p', { class: 'hint', text: 'عکس روی گوشی فشرده می‌شود (حداکثر ۸۰۰ پیکسل، زیر ۱۵۰ کیلوبایت).' }),
          photo.preview ? E('label', { class: 'check' },
            E('input', { type: 'checkbox', onchange: function (e) {
              photo.remove = e.target.checked;
              if (e.target.checked) { preview.src = ''; preview.className = 'thumb placeholder photo-preview'; preview.textContent = '×'; }
            } }), 'حذف عکس فعلی') : null)),
      field('نام محصول', name),
      E('div', { class: 'grid two' }, field('قیمت فروش (تومان)', sale), field('قیمت خرید (تومان)', cost)),
      E('div', { class: 'grid two' },
        isNew ? field('موجودی اولیه (محصول ساده)', stock, 'اگر نوع اضافه می‌کنید، موجودی را در هر نوع وارد کنید.') :
          E('div', { class: 'field' },
            E('label', { text: 'موجودی فعلی' }),
            E('p', { class: 'readonly-box', text: fa(Calc.productStock(p, p.variants)) + ' عدد — از تب انبار تغییر دهید' })),
        E('div', { class: 'field' },
          E('label', { text: 'وضعیت' }),
          E('div', { class: 'check-row' },
            E('label', { class: 'check' }, manual, 'ناموجود دستی'),
            E('label', { class: 'check' }, archived, 'آرشیو')))),
      E('div', { class: 'section-head' },
        E('h3', { text: 'انواع محصول' }),
        addBtn('افزودن نوع', SVG.plus, 'small ghost', function () {
          rows.push({ id: null, name: '', sale_price: null, purchase_price: null,
            stock: 0, archived: false, sort_order: rows.length, _new: true });
          paintRows();
        })),
      variantsBox,
      E('p', { class: 'hint', text: 'قیمت خالی در هر نوع یعنی همان قیمت محصول. موجودی محصول نوع‌دار از جمع انواع فعال می‌آید.' }));

    function paintRows() {
      clear(variantsBox);
      if (!rows.length) {
        variantsBox.appendChild(E('p', { class: 'muted small', text: 'نوعی ثبت نشده؛ این محصول ساده است.' }));
        return;
      }
      rows.forEach(function (r, idx) {
        var saleI = input({ value: r.sale_price == null ? '' : plain(r.sale_price), inputmode: 'numeric',
          placeholder: 'ارث‌بری', dir: 'ltr' });
        var costI = input({ value: r.purchase_price == null ? '' : plain(r.purchase_price), inputmode: 'numeric',
          placeholder: 'ارث‌بری', dir: 'ltr' });
        var nameI = input({ value: r.name, placeholder: 'مثلاً ۳۰ میلی‌لیتر', maxlength: 80 });
        var stockI = input({ value: String(r.stock || 0), inputmode: 'numeric', dir: 'ltr' });
        var arch = E('input', { type: 'checkbox', checked: !!r.archived });
        saleI.addEventListener('change', function () { r.sale_price = saleI.value.trim() === '' ? null : Calc.parseMoney(saleI.value, 'قیمت فروش'); });
        costI.addEventListener('change', function () { r.purchase_price = costI.value.trim() === '' ? null : Calc.parseMoney(costI.value, 'قیمت خرید'); });
        nameI.addEventListener('input', function () { r.name = nameI.value; });
        stockI.addEventListener('input', function () { r.stock = Math.max(0, UI.parseInt10(stockI.value) || 0); });
        arch.addEventListener('change', function () { r.archived = arch.checked; });
        variantsBox.appendChild(E('div', { class: 'variant-row' + (r.archived ? ' dim' : '') },
          E('div', { class: 'variant-main' },
            field('نام نوع', nameI),
            E('div', { class: 'grid three' },
              field('فروش', saleI), field('خرید', costI),
              isNew ? field('موجودی', stockI) : E('div', { class: 'field' },
                E('label', { text: 'موجودی' }),
                E('p', { class: 'readonly-box', text: fa(r.stock || 0) + ' عدد' })))),
          E('div', { class: 'variant-side' },
            E('label', { class: 'check' }, arch, 'آرشیو'),
            iconBtn(SVG.close, 'حذف نوع', 'danger', function () {
              if (r._new) { rows.splice(idx, 1); paintRows(); }
              else { r.archived = true; arch.checked = true; r.archived = true; paintRows(); }
            }))));
      });
    }

    photoInput.addEventListener('change', function () {
      var file = photoInput.files && photoInput.files[0];
      if (!file) return;
      photo.file = file;
      photo.remove = false;
      var url = URL.createObjectURL(file);
      preview.src = url;
      preview.className = 'thumb photo-preview';
    });

    paintRows();

    sheet({
      title: isNew ? 'محصول جدید' : 'ویرایش محصول',
      cls: 'wide',
      body: body,
      actions: [
        { label: 'انصراف', value: null },
        { label: 'ذخیره', primary: true, onClick: function (close, btn) {
          return UI.withBusy(btn, async function () {
            var nm = name.value.trim();
            if (!nm) throw new Error('نام محصول الزامی است');
            var saleVal = Calc.parseMoney(sale.value, 'قیمت فروش');
            var costVal = cost.value.trim() === '' ? 0 : Calc.parseMoney(cost.value, 'قیمت خرید');
            var validRows = rows.filter(function (r) { return r.name.trim() !== '' || r._new; });
            for (var i = 0; i < validRows.length; i++) {
              if (!validRows[i].name.trim()) throw new Error('نام نوع ' + fa(i + 1) + ' خالی است');
            }
            var path = p ? p.photo_path : '';
            if (photo.remove) path = '';
            if (photo.file) path = await DB.uploadProductPhoto(photo.file);

            var id = await DB.saveProduct({
              id: p ? p.id : null,
              name: nm, photo_path: path,
              sale_price: saleVal,
              purchase_price: costVal,
              manual_unavailable: manual.checked,
              archived: archived.checked,
              sort_order: p ? p.sort_order : 0,
              initial_stock: isNew && validRows.length === 0 ? (UI.parseInt10(stock.value) || 0) : 0
            });

            for (var j = 0; j < validRows.length; j++) {
              var r = validRows[j];
              await DB.saveVariant({
                id: r.id, product_id: id, name: r.name.trim(),
                sale_price: r.sale_price, purchase_price: r.purchase_price,
                initial_stock: r._new ? (Number(r.stock) || 0) : 0,
                archived: !!r.archived,
                sort_order: j
              });
            }
            close(true);
            UI.toast(isNew ? 'محصول اضافه شد' : 'محصول ذخیره شد', 'ok');
            await reloadCatalog();
            if (onChange) onChange(); else show(S.view);
          });
        } }
      ]
    });
  }

  /* ------------------------------------------------------------ inventory */

  RENDER.inventory = function (host) {
    clear(host);
    var f = S.inventoryFilter;
    var search = input({ type: 'search', placeholder: 'جستجوی محصول یا نوع…', value: f.q });
    var filter = select([
      { value: 'all', label: 'همه فعال‌ها' },
      { value: 'low', label: 'کم‌موجود' },
      { value: 'out', label: 'ناموجود' },
      { value: 'archived', label: 'آرشیو' }
    ], f.kind);
    var list = E('div', { class: 'inv-list' });

    function rows() {
      var out = [];
      S.catalog.forEach(function (p) {
        var active = activeVariants(p);
        if (productHasVariants(p)) {
          (p.variants || []).forEach(function (v) {
            if (f.kind === 'archived' ? !v.archived : v.archived) return;
            out.push({ p: p, v: v });
          });
          if (!active.length) return;
        } else {
          if (p.archived && f.kind !== 'archived') return;
          out.push({ p: p, v: null });
        }
      });
      return out.filter(function (r) {
        if (f.q) {
          var hay = (r.p.name + ' ' + (r.v ? r.v.name : '')).toLowerCase();
          if (hay.indexOf(f.q.trim().toLowerCase()) === -1) return false;
        }
        var st = stockOf(r.p, r.v);
        if (f.kind === 'low') return st > 0 && st <= Number((S.settings && S.settings.low_stock_threshold) || 3);
        if (f.kind === 'out') return st <= 0;
        return true;
      });
    }

    function paint() {
      clear(list);
      var data = rows();
      var totals = { cost: 0, retail: 0, units: 0, low: 0, out: 0 };
      S.catalog.forEach(function (p) {
        if (p.archived) return;
        if (productHasVariants(p)) {
          activeVariants(p).forEach(function (v) {
            var st = Number(v.stock) || 0;
            totals.units += st;
            totals.cost += st * Number(v.purchase_price == null ? p.purchase_price : v.purchase_price) || 0;
            totals.retail += st * Number(v.sale_price == null ? p.sale_price : v.sale_price) || 0;
            if (st <= 0) totals.out++;
            else if (st <= Number((S.settings && S.settings.low_stock_threshold) || 3)) totals.low++;
          });
        } else {
          var st2 = Number(p.stock) || 0;
          totals.units += st2;
          totals.cost += st2 * Number(p.purchase_price) || 0;
          totals.retail += st2 * Number(p.sale_price) || 0;
          if (st2 <= 0) totals.out++;
          else if (st2 <= Number((S.settings && S.settings.low_stock_threshold) || 3)) totals.low++;
        }
      });

      var head = E('div', { class: 'stat-grid' },
        statBox('واحدهای موجود', fa(totals.units), ''),
        statBox('ارزش انبار (خرید)', money(totals.cost), 'accent'),
        statBox('ارزش فروش انبار', money(totals.retail), 'ok'),
        statBox('کم‌موجود / ناموجود', fa(totals.low) + ' / ' + fa(totals.out), totals.out ? 'danger' : ''));
      list.appendChild(head);

      if (!data.length) {
        list.appendChild(UI.emptyState('ردیفی پیدا نشد', 'فیلتر را عوض کنید یا محصول اضافه کنید.'));
        return;
      }

      var lastProduct = null;
      data.forEach(function (r) {
        var isGroup = productHasVariants(r.p);
        var showProduct = !isGroup || lastProduct !== r.p.id;
        lastProduct = r.p.id;
        var st = stockOf(r.p, r.v);
        var low = st <= Number((S.settings && S.settings.low_stock_threshold) || 3);
        var resolved = Calc.resolvePrice(r.p, r.v);
        var stockValue = st * (Number(resolved.cost) || 0);
        var margin = Calc.unitPrices(resolved.sale, resolved.cost, S.settings).margin;
        var saleValue = r.v ? (r.v.sale_price == null ? '' : plain(r.v.sale_price)) : plain(r.p.sale_price);
        var costValue = r.v ? (r.v.purchase_price == null ? '' : plain(r.v.purchase_price)) : plain(r.p.purchase_price);
        var saleI = input({ value: saleValue, inputmode: 'numeric', dir: 'ltr',
          placeholder: r.v ? plain(resolved.sale) : '', class: 'money-input' });
        var costI = input({ value: costValue, inputmode: 'numeric', dir: 'ltr',
          placeholder: r.v ? plain(resolved.cost) : '', class: 'money-input' });

        function savePrices() {
          var saleN, costN;
          try {
            saleN = saleI.value.trim() === '' ? null : Calc.parseMoney(saleI.value, 'قیمت فروش');
            costN = costI.value.trim() === '' ? null : Calc.parseMoney(costI.value, 'قیمت خرید');
          } catch (e) { UI.toast(e.message, 'err'); return; }
          if (!r.v && (saleN == null || costN == null)) { UI.toast('قیمت محصول ساده نمی‌تواند خالی باشد', 'err'); return; }
          if (!r.v && saleN === Number(r.p.sale_price) && costN === Number(r.p.purchase_price)) return;
          if (r.v && saleN === (r.v.sale_price == null ? null : Number(r.v.sale_price)) &&
              costN === (r.v.purchase_price == null ? null : Number(r.v.purchase_price))) return;
          DB.updatePrices([{
            product_id: r.p.id, variant_id: r.v ? r.v.id : null,
            sale_price: saleN, purchase_price: costN
          }]).then(function () {
            UI.toast('قیمت ذخیره شد', 'ok');
            reloadCatalog().then(paint);
          }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
        }
        saleI.addEventListener('change', savePrices);
        costI.addEventListener('change', savePrices);

        list.appendChild(E('div', { class: 'inv-row' + (st <= 0 ? ' out' : low ? ' low' : '') + (r.v && r.v.archived ? ' dim' : '') },
          E('div', { class: 'inv-product' },
            showProduct ? thumb(r.p.photo_path, r.p.name, 'inv-thumb') : E('span', { class: 'inv-thumb spacer' }),
            E('div', { class: 'inv-names' },
              showProduct ? E('strong', { text: r.p.name }) : null,
              r.v ? E('span', { class: r.v.archived ? 'muted' : 'variant-name', text: r.v.name + (r.v.archived ? ' (آرشیو)' : '') }) : null,
              showProduct ? E('span', { class: 'muted tiny', text: productHasVariants(r.p) ? 'محصول نوع‌دار' : 'محصول ساده' }) : null,
              E('span', { class: 'inv-meta',
                text: 'حاشیه ' + fa(margin) + '٪ · ارزش ' + money(stockValue) }))),
          E('div', { class: 'inv-stock' },
            E('span', { class: 'stock-num' + (st <= 0 ? ' zero' : low ? ' low' : ''), text: fa(st) }),
            E('span', { class: 'muted tiny', text: 'عدد' })),
          E('div', { class: 'inv-price' },
            E('label', {}, E('span', { text: 'فروش' }), saleI),
            E('label', {}, E('span', { text: 'خرید' }), costI)),
          E('div', { class: 'inv-actions' },
            iconBtn(SVG.plus, 'ورود موجودی', 'ok', function () { openStock(r, 'in', paint); }),
            iconBtn('−', 'خروج موجودی', 'danger', function () { openStock(r, 'out', paint); }),
            iconBtn('=', 'اصلاح موجودی', '', function () { openStock(r, 'adjust', paint); }),
            iconBtn(SVG.history, 'تاریخچه', '', function () { openHistory(r.p, r.v); }))));
      });
    }

    search.addEventListener('input', debounce(function () { f.q = search.value; paint(); }, 140));
    filter.addEventListener('change', function () { f.kind = filter.value; paint(); });

    host.appendChild(viewHead('انبار', 'موجودی، قیمت خرید و فروش، انبارگردانی', [
      addBtn('انبارگردانی', SVG.box, 'primary', function () { openStocktake(paint); }),
      addBtn('تاریخچه کل', SVG.history, 'ghost', function () { openHistory(null, null); })
    ]));
    host.appendChild(E('div', { class: 'filters' },
      E('div', { class: 'search-wrap' }, E('span', { class: 'search-ico', html: SVG.search }), search),
      filter));
    host.appendChild(list);
    paint();
  };

  function openStock(r, mode, after) {
    var labels = { in: 'ورود موجودی', out: 'خروج موجودی', adjust: 'اصلاح موجودی' };
    var amount = input({ inputmode: 'numeric', dir: 'ltr', value: mode === 'adjust' ? String(stockOf(r.p, r.v)) : '', placeholder: '۰' });
    var note = input({ placeholder: 'دلیل (اختیاری)', maxlength: 120 });
    var body = E('div', { class: 'modal-body' },
      E('p', { class: 'muted', text: productLabel(r.p, r.v) + ' — موجودی فعلی: ' + fa(stockOf(r.p, r.v)) }),
      field(mode === 'adjust' ? 'موجودی صحیح' : 'تعداد', amount),
      field('یادداشت', note));
    sheet({
      title: labels[mode], body: body,
      actions: [
        { label: 'انصراف', value: null },
        { label: labels[mode], primary: true, onClick: function (close, btn) {
          return UI.withBusy(btn, async function () {
            var val = UI.parseInt10(amount.value);
            if (val == null || val < 0) throw new Error('تعداد معتبر وارد کنید');
            await DB.adjustStock(r.p.id, r.v ? r.v.id : null, mode, val, note.value.trim());
            close(true);
            UI.toast('موجودی به‌روز شد', 'ok');
            await reloadCatalog();
            after();
          });
        } }
      ]
    });
  }

  function openStocktake(after) {
    var entries = [];
    var rowsBox = E('div', { class: 'stocktake-list' });
    S.catalog.forEach(function (p) {
      if (p.archived) return;
      if (productHasVariants(p)) {
        activeVariants(p).forEach(function (v) {
          entries.push({ p: p, v: v, current: Number(v.stock) || 0, counted: Number(v.stock) || 0 });
        });
      } else {
        entries.push({ p: p, v: null, current: Number(p.stock) || 0, counted: Number(p.stock) || 0 });
      }
    });
    var inputs = {};
    entries.forEach(function (ent, i) {
      var inp = input({ inputmode: 'numeric', dir: 'ltr', value: String(ent.counted), class: 'stocktake-input' });
      var diff = E('span', { class: 'stocktake-diff tiny' });
      function paintDiff() {
        var d = ent.counted - ent.current;
        diff.textContent = d === 0 ? '—' : (d > 0 ? '+' : '') + fa(d);
        diff.className = 'stocktake-diff tiny ' + (d > 0 ? 'pos' : d < 0 ? 'neg' : 'muted');
      }
      inp.addEventListener('input', function () {
        var n = UI.parseInt10(inp.value);
        ent.counted = n == null || n < 0 ? 0 : n;
        inp.classList.toggle('changed', ent.counted !== ent.current);
        paintDiff();
        countChanged();
      });
      inputs[i] = inp;
      rowsBox.appendChild(E('label', { class: 'stocktake-row' },
        E('span', { class: 'grow' }, E('strong', { text: ent.p.name }),
          ent.v ? E('span', { class: 'muted', text: ' / ' + ent.v.name }) : null),
        E('span', { class: 'muted', text: 'فعلی: ' + fa(ent.current) }),
        diff,
        inp));
      paintDiff();
    });
    var summary = E('p', { class: 'muted' });
    function countChanged() {
      var n = entries.filter(function (e) { return e.counted !== e.current; }).length;
      summary.textContent = n ? fa(n) + ' ردیف تغییر کرده است' : 'همه مطابق موجودی سیستم است';
    }
    countChanged();
    var body = E('div', { class: 'modal-body' },
      E('p', { class: 'hint', text: 'موجودی شمارش‌شده را وارد کنید؛ فقط ردیف‌های تغییرکرده ثبت می‌شوند.' }),
      rowsBox, summary);
    sheet({
      title: 'انبارگردانی', cls: 'wide', body: body,
      actions: [
        { label: 'انصراف', value: null },
        { label: 'ثبت شمارش', primary: true, onClick: function (close, btn) {
          return UI.withBusy(btn, async function () {
            var items = entries.filter(function (e) { return e.counted !== e.current; })
              .map(function (e) {
                return { product_id: e.p.id, variant_id: e.v ? e.v.id : null, counted: e.counted };
              });
            if (!items.length) { close(null); UI.toast('تغییری ثبت نشد', 'warn'); return; }
            var n = await DB.stocktake(items);
            close(true);
            UI.toast(fa(n) + ' ردیف انبارگردانی ثبت شد', 'ok');
            await reloadCatalog();
            after();
          });
        } }
      ]
    });
  }

  function movementKind(k) {
    return ({ sale: 'فروش', in: 'ورود', out: 'خروج', adjust: 'اصلاح', stocktake: 'انبارگردانی',
      return_restock: 'مرجوعی', cancel_restore: 'لغو سفارش' })[k] || k;
  }

  function openHistory(p, v) {
    var PAGE = 50;
    var filter = { kind: '', from: '', to: '' };
    var offset = 0;
    var reqSeq = 0;
    var body = E('div', { class: 'modal-body' });
    body.appendChild(E('p', { class: 'muted', text: p ? productLabel(p, v) : 'همه حرکات اخیر' }));

    var kind = select([
      { value: '', label: 'همه انواع' },
      { value: 'sale', label: 'فروش' },
      { value: 'in', label: 'ورود' },
      { value: 'out', label: 'خروج' },
      { value: 'adjust', label: 'اصلاح' },
      { value: 'stocktake', label: 'انبارگردانی' },
      { value: 'return_restock', label: 'مرجوعی' },
      { value: 'cancel_restore', label: 'لغو سفارش' }
    ], filter.kind);
    var from = input({ type: 'date', dir: 'ltr' });
    var to = input({ type: 'date', dir: 'ltr' });
    body.appendChild(E('div', { class: 'filters' },
      field('نوع حرکت', kind), field('از تاریخ', from), field('تا تاریخ', to)));

    var tbl = E('div', { class: 'movement-list' });
    var more = addBtn('نمایش موارد بیشتر', '', 'ghost small', function () { load(false); });
    more.hidden = true;
    body.appendChild(tbl);
    body.appendChild(more);

    function renderRow(m) {
      var prod = productById(m.product_id);
      var vv = prod && m.variant_id ? variantById(prod, m.variant_id) : null;
      tbl.appendChild(E('div', { class: 'movement-row' },
        E('div', { class: 'grow' },
          E('strong', { text: movementKind(m.kind) + (prod ? ' — ' + productLabel(prod, vv) : '') }),
          E('span', { class: 'muted tiny', text: dateTime(m.created_at) + (m.note ? ' · ' + m.note : '') })),
        E('span', { class: 'delta ' + (Number(m.delta) < 0 ? 'neg' : 'pos'),
          text: (Number(m.delta) > 0 ? '+' : '') + fa(m.delta) }),
        E('span', { class: 'muted tiny', text: fa(m.stock_before) + ' ← ' + fa(m.stock_after) })));
    }

    function load(reset) {
      var seq = ++reqSeq;
      if (reset) { offset = 0; clear(tbl); tbl.textContent = 'در حال بارگذاری…'; }
      DB.movements({
        productId: p ? p.id : null, variantId: v ? v.id : null,
        kind: filter.kind || null, from: filter.from || null, to: filter.to || null,
        limit: PAGE, offset: offset
      }).then(function (rows) {
        if (seq !== reqSeq) return;   /* a newer filter replaced this request */
        if (reset) clear(tbl);
        rows.forEach(renderRow);
        offset += rows.length;
        more.hidden = rows.length < PAGE;
        if (!rows.length && reset) tbl.appendChild(UI.emptyState('حرکتی ثبت نشده', 'فیلتر را عوض کنید.'));
      }).catch(function (e) {
        if (seq !== reqSeq) return;
        if (reset) { clear(tbl); tbl.appendChild(E('p', { class: 'form-error', text: UI.errMessage(e) })); }
        more.hidden = true;
      });
    }

    kind.addEventListener('change', function () { filter.kind = kind.value; load(true); });
    from.addEventListener('change', function () { filter.from = from.value; load(true); });
    to.addEventListener('change', function () { filter.to = to.value; load(true); });

    sheet({ title: 'تاریخچه موجودی', cls: 'wide', body: body,
      actions: [{ label: 'بستن', value: null }] });
    load(true);
  }

  /* ------------------------------------------------------------ new order */

  RENDER.neworder = function (host) {
    clear(host);
    if (!S.draft) resetDraft();
    var d = S.draft;

    host.appendChild(viewHead('سفارش جدید', 'اطلاعات مشتری، کالاها و پرداخت', [
      addBtn('پاک کردن فرم', '', 'ghost small', function () {
        UI.confirm('فرم و سبد خرید پاک شود؟').then(function (yes) {
          if (!yes) return;
          S.cart = []; resetDraft(); show('neworder');
        });
      })
    ]));

    /* customer form */
    var customer = input({ value: d.customer, placeholder: 'نام و نام خانوادگی', maxlength: 120 });
    var phone = input({ value: d.phone, placeholder: '۰۹۱۲۱۲۳۴۵۶۷', inputmode: 'tel', dir: 'ltr', maxlength: 20 });
    var address = E('textarea', { rows: 2, placeholder: 'نشانی کامل', maxlength: 400 });
    address.value = d.address;
    var postal = input({ value: d.postal_code, placeholder: '۱۰ رقم', inputmode: 'numeric', dir: 'ltr', maxlength: 10 });
    var paste = E('textarea', { rows: 3, placeholder: 'متن سفارش را اینجا بچسبانید؛ نام، تلفن، نشانی و کد پستی خودکار پر می‌شود.' });
    var pasteMsg = E('p', { class: 'hint' });

    function bindDraft(node, key, event) {
      node.addEventListener(event || 'input', function () { d[key] = node.value; });
    }
    bindDraft(customer, 'customer'); bindDraft(phone, 'phone');
    bindDraft(address, 'address'); bindDraft(postal, 'postal_code');

    var parseBtn = addBtn('خواندن اطلاعات', '', 'small ghost', function () {
      var r = parseCustomerText(paste.value);
      if (r.name) { customer.value = r.name; d.customer = r.name; }
      if (r.phone) { phone.value = r.phone; d.phone = r.phone; }
      if (r.postalCode) { postal.value = r.postalCode; d.postal_code = r.postalCode; }
      if (r.address) { address.value = r.address; d.address = r.address; }
      if (r.province && !r.address) { address.value = r.province; d.address = r.province; }
      pasteMsg.textContent = r.warnings.length ? r.warnings.join(' · ') : 'همه فیلدها خوانده شد؛ بازبینی کنید.';
      pasteMsg.className = r.warnings.length ? 'form-error' : 'hint ok-text';
    });

    var customerCard = E('section', { class: 'card pad-lg form-card' },
      E('div', { class: 'section-head' }, E('h3', { text: 'مشتری' })),
      E('div', { class: 'grid two' }, field('نام مشتری *', customer), field('تلفن *', phone)),
      field('نشانی *', address),
      field('کد پستی (۱۰ رقم) *', postal),
      E('details', { class: 'paste-box' },
        E('summary', { text: 'چسباندن اطلاعات مشتری' }),
        paste,
        E('div', { class: 'row wrap' }, parseBtn, pasteMsg)));

    /* product picker */
    var pickSearch = input({ type: 'search', placeholder: 'جستجوی محصول…' });
    var pickList = E('div', { class: 'picker-list' });
    var pickerCard = E('section', { class: 'card pad-lg form-card' },
      E('div', { class: 'section-head' }, E('h3', { text: 'افزودن کالا' })),
      E('div', { class: 'search-wrap' }, E('span', { class: 'search-ico', html: SVG.search }), pickSearch),
      pickList);

    function addToCart(p, variant, qty) {
      var existing = S.cart.filter(function (c) {
        return c.product_id === p.id && (c.variant_id || null) === (variant ? variant.id : null);
      })[0];
      var want = (existing ? existing.qty : 0) + (qty || 1);
      var chk = Calc.canSell(p, p.variants, variant ? variant.id : null, want,
        !!(S.settings && S.settings.allow_negative_stock));
      if (!chk.ok) { UI.toast(chk.message, 'warn'); return; }
      if (existing) existing.qty = want;
      else S.cart.push({ product_id: p.id, variant_id: variant ? variant.id : null, qty: qty || 1 });
      paintCart();
      paintPicker();
    }

    function paintPicker() {
      clear(pickList);
      var q = pickSearch.value.trim().toLowerCase();
      var list = S.catalog.filter(function (p) {
        if (p.archived) return false;
        if (!q) return true;
        return (p.name + ' ' + (p.variants || []).map(function (v) { return v.name; }).join(' '))
          .toLowerCase().indexOf(q) !== -1;
      });
      if (!list.length) { pickList.appendChild(E('p', { class: 'muted', text: 'محصولی پیدا نشد' })); return; }
      list.forEach(function (p) {
        var active = activeVariants(p);
        var available = Calc.productAvailable(p, p.variants);
        var price = active.length
          ? Math.min.apply(null, active.map(function (v) { return Number(Calc.resolvePrice(p, v).sale); }))
          : Number(p.sale_price);
        var varSel = active.length ? select(active.map(function (v) {
          return { value: v.id, label: v.name + ' — ' + plain(Calc.resolvePrice(p, v).sale) + ' تومان · ' + fa(v.stock) + ' عدد' };
        }), active[0].id) : null;
        var add = addBtn('افزودن', SVG.plus, 'small primary', function () {
          var v = varSel ? variantById(p, varSel.value) : null;
          addToCart(p, v, 1);
        });
        add.disabled = !available && !(S.settings && S.settings.allow_negative_stock);
        pickList.appendChild(E('div', { class: 'picker-item' + (available ? '' : ' off') },
          thumb(p.photo_path, p.name, 'picker-thumb'),
          E('div', { class: 'grow' },
            E('strong', { text: p.name }),
            E('span', { class: 'muted tiny', text: (active.length ? fa(active.reduce(function (n, v) { return n + Number(v.stock || 0); }, 0)) : fa(p.stock)) + ' عدد · ' + plain(price) + ' تومان' }),
            varSel),
          add));
      });
    }
    pickSearch.addEventListener('input', debounce(paintPicker, 120));

    /* cart + money */
    var cartBox = E('section', { class: 'card pad-lg form-card' },
      E('div', { class: 'section-head' }, E('h3', { text: 'سبد سفارش' })),
      E('div', { class: 'cart-lines' }));
    var linesBox = cartBox.querySelector('.cart-lines');
    var summaryBox = E('div', { class: 'order-summary' });

    var discount = input({ value: d.discount, inputmode: 'numeric', dir: 'ltr', placeholder: '۰' });
    var ship = select([{ value: 'post', label: 'پست' }, { value: 'courier', label: 'پیک' }], d.shipping_method);
    var shipPay = select([{ value: 'cash', label: 'نقدی/کارت' }, { value: 'snapp', label: 'اسنپ‌پی' }], d.shipping_payment_method);
    var method = select([
      { value: 'cash', label: 'نقدی / کارت' },
      { value: 'snapp', label: 'اسنپ‌پی' },
      { value: 'mixed', label: 'ترکیبی (نقدی + اسنپ‌پی)' }
    ], d.payment_method);
    var mult = input({ value: d.snapp_multiplier || String((S.settings && S.settings.snapp_multiplier) || 1.15), inputmode: 'decimal', dir: 'ltr', class: 'short' });
    var cashPart = input({ value: d.cash_part, inputmode: 'numeric', dir: 'ltr', placeholder: 'مبلغ نقدی' });
    var snappPart = input({ value: d.snapp_part, inputmode: 'numeric', dir: 'ltr', placeholder: 'مبلغ اسنپ‌پی' });
    var note = E('textarea', { rows: 2, placeholder: 'یادداشت سفارش (اختیاری)', maxlength: 500 });
    note.value = d.note || '';

    [['discount', discount], ['note', note], ['cash_part', cashPart], ['snapp_part', snappPart]]
      .forEach(function (pair) { bindDraft(pair[1], pair[0]); });
    bindDraft(mult, 'snapp_multiplier');
    ship.addEventListener('change', function () { d.shipping_method = ship.value; paintSummary(); });
    shipPay.addEventListener('change', function () { d.shipping_payment_method = shipPay.value; paintSummary(); });
    method.addEventListener('change', function () {
      d.payment_method = method.value;
      if (method.value === 'snapp') {
        shipPay.value = 'snapp'; d.shipping_payment_method = 'snapp';
      } else if (method.value === 'cash') {
        shipPay.value = 'cash'; d.shipping_payment_method = 'cash';
      }
      if (method.value === 'mixed' && !cashPart.value) {
        var net = cartNet();
        var c = Math.floor(net / 2);
        cashPart.value = String(c);
        d.cash_part = cashPart.value;
        snappPart.value = String(Calc.expectedSnappPart(net, c, Number(mult.value) || 1.15));
        d.snapp_part = snappPart.value;
      }
      toggleMixed();
      paintSummary();
    });
    mult.addEventListener('input', function () { d.snapp_multiplier = mult.value; paintSummary(); });
    discount.addEventListener('input', function () { paintSummary(); });
    cashPart.addEventListener('input', function () {
      var net = cartNet();
      var c = UI.parseInt10(cashPart.value);
      if (c != null && c > 0 && c < net) {
        var p = Calc.expectedSnappPart(net, c, Number(mult.value) || 1.15);
        snappPart.value = String(p);
        d.snapp_part = snappPart.value;
      }
      paintSummary();
    });
    snappPart.addEventListener('input', paintSummary);

    var mixedBox = E('div', { class: 'mixed-box' },
      field('مبلغ نقدی (C)', cashPart),
      field('مبلغ اسنپ‌پی (P)', snappPart),
      E('p', { class: 'hint', text: 'با تغییر مبلغ نقدی، مبلغ اسنپ‌پی خودکار محاسبه می‌شود؛ کارمزد داخل مبلغ اسنپ‌پی است.' }));

    function toggleMixed() { mixedBox.hidden = method.value !== 'mixed'; }
    toggleMixed();

    var paymentCard = E('section', { class: 'card pad-lg form-card' },
      E('div', { class: 'section-head' }, E('h3', { text: 'پرداخت و ارسال' })),
      E('div', { class: 'grid three' },
        field('تخفیف (تومان)', discount),
        field('روش ارسال', ship),
        field('پرداخت هزینه ارسال', shipPay)),
      E('div', { class: 'grid three' },
        field('روش پرداخت', method),
        field('ضریب اسنپ‌پی', mult),
        E('div', { class: 'field' }, E('label', { text: ' ' }),
          addBtn('محاسبه اسنپ‌پی', '', 'small ghost', function () {
            var net = cartNet(); var c = UI.parseInt10(cashPart.value);
            if (c == null || c <= 0 || c >= net) { UI.toast('مبلغ نقدی باید بین ۱ و مبلغ کالاها باشد', 'warn'); return; }
            var p = Calc.expectedSnappPart(net, c, Number(mult.value) || 1.15);
            snappPart.value = String(p); d.snapp_part = String(p); paintSummary();
          }))),
      mixedBox,
      field('یادداشت', note));

    function cartNet() {
      return S.cart.reduce(function (sum, c) {
        var p = productById(c.product_id); if (!p) return sum;
        try { return sum + Calc.resolveLine(p, p.variants, c.variant_id, c.qty).line_total; }
        catch (e) { return sum; }
      }, 0) - (UI.parseInt10(discount.value) || 0);
    }

    function preview() {
      var items = S.cart.map(function (c) {
        var p = productById(c.product_id);
        if (!p) throw new Error('محصول سبد پیدا نشد');
        var line = Calc.resolveLine(p, p.variants, c.variant_id, c.qty);
        return { qty: line.qty, sale: line.sale, cost: line.cost };
      });
      return Calc.calcOrder({
        items: items,
        discount: UI.parseInt10(discount.value) || 0,
        shipping_method: ship.value,
        payment_method: method.value,
        shipping_payment_method: shipPay.value,
        post_fee: S.settings.post_fee,
        snapp_multiplier: Number(mult.value) || S.settings.snapp_multiplier,
        rounding_step: S.settings.rounding_step,
        snapp_part: method.value === 'mixed' ? (UI.parseInt10(snappPart.value) || 0) : undefined,
        cash_part: method.value === 'mixed' ? (UI.parseInt10(cashPart.value) || 0) : undefined,
        fee_in_snapp: true
      });
    }

    function paintCart() {
      clear(linesBox);
      if (!S.cart.length) {
        linesBox.appendChild(E('p', { class: 'muted', text: 'سبد خالی است؛ از کالاها اضافه کنید.' }));
      }
      S.cart.forEach(function (c, idx) {
        var p = productById(c.product_id);
        if (!p) return;
        var v = variantById(p, c.variant_id);
        var resolved = Calc.resolvePrice(p, v);
        var qty = input({ type: 'number', min: '1', step: '1', value: String(c.qty), class: 'qty-input', dir: 'ltr' });
        qty.addEventListener('change', function () {
          var n = UI.parseInt10(qty.value);
          if (n == null || n < 1) { qty.value = String(c.qty); return; }
          var chk = Calc.canSell(p, p.variants, c.variant_id, n,
            !!(S.settings && S.settings.allow_negative_stock));
          if (!chk.ok) { UI.toast(chk.message, 'warn'); qty.value = String(c.qty); return; }
          c.qty = n; paintCart(); paintPicker();
        });
        linesBox.appendChild(E('div', { class: 'line-item' },
          thumb(p.photo_path, p.name, 'line-thumb'),
          E('div', { class: 'grow' },
            E('strong', { text: p.name }),
            v ? E('span', { class: 'muted tiny', text: v.name }) : null,
            E('span', { class: 'muted tiny', text: plain(resolved.sale) + ' تومان · موجودی ' + fa(v ? v.stock : p.stock) })),
          E('div', { class: 'qty-box' }, qty, E('span', { class: 'muted tiny', text: 'عدد' })),
          E('div', { class: 'line-total', text: money(c.qty * resolved.sale) }),
          iconBtn(SVG.close, 'حذف', 'danger', function () {
            S.cart.splice(idx, 1); paintCart(); paintPicker();
          })));
      });
      cartBox.appendChild(summaryBox);
      paintSummary();
    }

    function paintSummary() {
      clear(summaryBox);
      if (!S.cart.length) {
        summaryBox.appendChild(E('p', { class: 'muted', text: 'برای دیدن محاسبه، کالا اضافه کنید.' }));
        return;
      }
      var r;
      try { r = preview(); }
      catch (e) {
        summaryBox.appendChild(E('p', { class: 'form-error', text: e.message }));
        return;
      }
      summaryBox.appendChild(E('div', { class: 'money-grid' },
        statBox('مبلغ کالاها', money(r.sub), ''),
        statBox('تخفیف', money(r.discount), r.discount ? 'warn' : ''),
        statBox('خالص کالا', money(r.net), ''),
        statBox('هزینه ارسال', money(r.shipping_fee), ''),
        statBox('مبلغ کل', money(r.total), 'accent'),
        statBox('سود', money(r.profit), r.profit >= 0 ? 'ok' : 'danger'),
        statBox('سهم اسنپ‌پی', money(r.snapp_charge), ''),
        statBox('سهم نقدی', money(r.cash_charge), ''),
        statBox('کارمزد اسنپ‌پی', money(r.snapp_fee), ''),
        statBox('واریز اسنپ‌پی', money(r.snapp_deposit), ''),
        statBox('دریافتی', money(r.payout), ''),
        statBox('حاشیه سود', pct(r.margin), r.margin >= 0 ? 'ok' : 'danger')));
      if (method.value === 'mixed' && r.snapp_part) {
        summaryBox.appendChild(E('p', { class: 'hint',
          text: 'اسنپ‌پی ' + plain(r.snapp_part) + ' + نقدی ' + plain(r.cash_part) + ' — کارمزد ' + plain(r.snapp_fee) + ' تومان' }));
      }
    }

    var submit = addBtn('ثبت سفارش', SVG.check || '', 'primary block big', function () {
      return UI.withBusy(submit, async function () {
        if (!S.cart.length) throw new Error('سبد خرید خالی است');
        d.customer = customer.value.trim();
        d.phone = UI.normalizePhone(phone.value);
        d.address = address.value.trim();
        d.postal_code = UI.normalizePostal(postal.value);
        if (!d.customer) throw new Error('نام مشتری الزامی است');
        if (!UI.isValidPhone(d.phone)) throw new Error('شماره تماس معتبر نیست');
        if (!d.address) throw new Error('نشانی الزامی است');
        if (!/^[0-9]{10}$/.test(d.postal_code)) throw new Error('کد پستی باید ۱۰ رقم باشد');
        var r = preview();
        var items = S.cart.map(function (c) {
          return { product_id: c.product_id, variant_id: c.variant_id || null, qty: c.qty };
        });
        var id = await DB.createOrder({
          items: items,
          customer: d.customer, phone: d.phone, address: d.address,
          postal_code: d.postal_code,
          shipping_method: ship.value, method: method.value,
          shipping_payment_method: shipPay.value,
          discount: UI.parseInt10(discount.value) || 0,
          note: note.value.trim(),
          snapp_part: method.value === 'mixed' ? (UI.parseInt10(snappPart.value) || null) : null,
          cash_part: method.value === 'mixed' ? (UI.parseInt10(cashPart.value) || null) : null,
          snapp_multiplier: Number(mult.value) || null
        });
        S.cart = []; resetDraft();
        await reloadOrders(); await reloadCatalog();
        UI.toast('سفارش ثبت شد — ' + money(r.total), 'ok');
        show('orders');
        var o = S.orders.filter(function (x) { return x.id === id; })[0];
        if (o) openOrder(o);
      });
    });

    host.appendChild(customerCard);
    host.appendChild(E('div', { class: 'order-layout' },
      E('div', { class: 'order-main' }, pickerCard, cartBox),
      E('div', { class: 'order-side' }, paymentCard, submit)));

    paintPicker();
    paintCart();
  };

  /* --------------------------------------------------------------- orders */

  function paymentStatusLabel(status) {
    return UI.statusLabel(status);
  }

  function orderNet(o) { return Number(o.net) - refundOf(o.id); }
  function orderProfit(o) {
    var p = Number(o.profit) || 0;
    returnsFor(o.id).forEach(function (r) {
      p -= (Number(r.refund_amount) || 0) - (Number(r.restock_cogs) || 0);
    });
    return p;
  }
  function orderTotal(o) { return Number(o.total) || 0; }
  function itemsSummary(o) {
    return (o.items || []).map(function (i) {
      return (i.name || '') + (i.variant_name ? '/' + i.variant_name : '') + ' ×' + fa(i.qty);
    }).join('، ');
  }

  RENDER.orders = function (host) {
    clear(host);
    var f = S.ordersFilter;

    host.appendChild(viewHead('سفارش‌ها', 'پیگیری وضعیت، مرجوعی و تحویل پست', [
      addBtn('خروجی CSV', SVG.download, 'ghost small', function () { exportOrdersCSV(filtered()); }),
      addBtn('ورود بارکد پست', SVG.truck, 'ghost small', function () { openPostImport(); })
    ]));

    host.appendChild(E('div', { class: 'segmented big' },
      E('button', { type: 'button', class: S.ordersTab === 'orders' ? 'active' : '', text: 'سفارش‌ها',
        onclick: function () { S.ordersTab = 'orders'; show('orders'); } }),
      E('button', { type: 'button', class: S.ordersTab === 'customers' ? 'active' : '', text: 'مشتری‌ها',
        onclick: function () { S.ordersTab = 'customers'; show('orders'); } })));

    if (S.ordersTab === 'customers') {
      renderCustomersInside(host);
      return;
    }

    var search = input({ type: 'search', placeholder: 'نام، تلفن، بارکد یا کالا…', value: f.q });
    var st = select([{ value: '', label: 'همه وضعیت‌ها' }].concat(
      ['new', 'awaiting_snapp', 'paid', 'settled', 'shipped', 'delivered', 'cancelled']
        .map(function (s) { return { value: s, label: UI.statusLabel(s) }; })), f.status);
    var pm = select([
      { value: '', label: 'همه پرداخت‌ها' },
      { value: 'cash', label: 'نقدی' }, { value: 'snapp', label: 'اسنپ‌پی' }, { value: 'mixed', label: 'ترکیبی' }
    ], f.method);
    var from = input({ type: 'date', value: f.from, dir: 'ltr' });
    var to = input({ type: 'date', value: f.to, dir: 'ltr' });
    var pinned = E('input', { type: 'checkbox', checked: !!f.pinned });

    var list = E('div', { class: 'orders-list' });
    var bulk = E('div', { class: 'bulk-bar', hidden: true });

    function filtered() {
      return S.orders.filter(function (o) {
        if (f.status && o.status !== f.status) return false;
        if (f.method && o.method !== f.method) return false;
        if (f.pinned && !o.pinned) return false;
        var day = (o.created_at || '').slice(0, 10);
        if (f.from && day < f.from) return false;
        if (f.to && day > f.to) return false;
        if (f.q) {
          var hay = [o.customer, o.phone, o.tracking, o.note, itemsSummary(o)].join(' ').toLowerCase();
          if (hay.indexOf(f.q.trim().toLowerCase()) === -1) return false;
        }
        return true;
      });
    }

    function paint(falseOnly) {
      clear(list);
      var rows = filtered();
      if (!rows.length) {
        list.appendChild(UI.emptyState('سفارشی پیدا نشد', 'فیلتر را عوض کنید یا سفارش جدید ثبت کنید.'));
        paintBulk();
        return;
      }
      rows.forEach(function (o) { list.appendChild(orderCard(o, paint)); });
      paintBulk();
    }

    function selectedIds() {
      return S.orders.filter(function (o) { return S.selected[o.id]; }).map(function (o) { return o.id; });
    }

    function paintBulk() {
      var ids = selectedIds();
      bulk.hidden = ids.length === 0;
      clear(bulk);
      if (!ids.length) return;
      var target = select([
        { value: '', label: 'انتخاب وضعیت…' },
        { value: 'paid', label: 'دریافت پول' },
        { value: 'settled', label: 'تسویه' },
        { value: 'shipped', label: 'ارسال شد' },
        { value: 'delivered', label: 'تحویل شد' }
      ], '');
      bulk.appendChild(E('strong', { text: fa(ids.length) + ' سفارش انتخاب شده' }));
      bulk.appendChild(target);
      bulk.appendChild(addBtn('اعمال', '', 'small primary', function () {
        if (!target.value) return;
        UI.confirm('وضعیت ' + fa(ids.length) + ' سفارش به «' + UI.statusLabel(target.value) + '» تغییر کند؟')
          .then(function (yes) {
            if (!yes) return;
            DB.bulkStatus(ids, target.value).then(function () {
              UI.toast('وضعیت سفارش‌ها تغییر کرد', 'ok');
              S.selected = {}; reloadOrders().then(paint);
            }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
          });
      }));
      bulk.appendChild(addBtn('لغو انتخاب', '', 'small ghost', function () { S.selected = {}; paint(); }));
    }

    search.addEventListener('input', debounce(function () { f.q = search.value; paint(); }, 140));
    [st, pm].forEach(function (sel) {
      sel.addEventListener('change', function () {
        f.status = st.value; f.method = pm.value; paint();
      });
    });
    from.addEventListener('change', function () { f.from = from.value; paint(); });
    to.addEventListener('change', function () { f.to = to.value; paint(); });
    pinned.addEventListener('change', function () { f.pinned = pinned.checked; paint(); });

    host.appendChild(E('div', { class: 'filters orders-filters' },
      E('div', { class: 'search-wrap' }, E('span', { class: 'search-ico', html: SVG.search }), search),
      st, pm,
      E('label', { class: 'date-field' }, E('span', { text: 'از' }), from),
      E('label', { class: 'date-field' }, E('span', { text: 'تا' }), to),
      E('label', { class: 'check' }, pinned, 'فقط سنجاق‌شده')));
    host.appendChild(bulk);
    host.appendChild(list);
    paint();
  };

  function orderCard(o, onChange) {
    var items = itemsSummary(o);
    var net = orderNet(o);
    var profit = orderProfit(o);
    var rets = returnsFor(o.id);
    var card = E('article', { 'data-order-id': o.id,
      class: 'order-card' + (o.pinned ? ' pinned' : '') + (o.status === 'cancelled' ? ' dim' : '') },
      E('div', { class: 'order-head' },
        E('label', { class: 'check bulk-check' },
          E('input', { type: 'checkbox', checked: !!S.selected[o.id], onchange: function (e) {
            if (e.target.checked) S.selected[o.id] = true; else delete S.selected[o.id];
            if (onChange) onChange();
          } })),
        E('div', { class: 'grow' },
          E('div', { class: 'row wrap' },
            E('strong', { text: o.customer || 'بدون نام' }),
            UI.statusPill(o.status),
            o.pinned ? E('span', { class: 'pill pin', text: 'سنجاق' }) : null,
            rets.length ? E('span', { class: 'pill warn', text: fa(rets.length) + ' مرجوعی' }) : null),
          E('span', { class: 'muted tiny', text: (o.phone || '') + ' · ' + dateTime(o.created_at) +
            (o.tracking ? ' · بارکد ' + o.tracking : '') })),
        E('div', { class: 'order-total' },
          E('strong', { text: money(orderTotal(o)) }),
          E('span', { class: 'muted tiny', text: UI.methodLabel(o.method) + ' · ' + UI.shippingLabel(o.shipping_method) }))),
      E('p', { class: 'order-items', text: items }),
      E('div', { class: 'order-money' },
        E('span', {}, E('b', { text: 'خالص: ' }), money(net)),
        E('span', {}, E('b', { text: 'سود: ' }), money(profit)),
        E('span', { class: 'muted', text: 'اسنپ ' + plain(o.snapp_charge) + ' · نقدی ' + plain(o.cash_charge) })),
      E('div', { class: 'order-actions' },
        (UI.nextActions(o) || []).map(function (a) {
          return addBtn(a.label, '', 'small ' + (a.danger ? 'danger-outline' : 'primary'), function () {
            changeStatus(o, a.status, onChange);
          });
        }),
        addBtn('جزئیات', '', 'small ghost', function () { openOrder(o); }),
        iconBtn(SVG.pin, o.pinned ? 'برداشتن سنجاق' : 'سنجاق', o.pinned ? 'ok' : '', function () {
          DB.setPin(o.id, !o.pinned, o.pin_note).then(function () {
            o.pinned = !o.pinned; onChange();
          }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
        }),
        iconBtn(SVG.edit, 'ویرایش', '', function () { openEditOrder(o, onChange); }),
        iconBtn(SVG.trash, 'حذف', 'danger', function () { deleteOrder(o, onChange); })));
    return card;
  }

  function changeStatus(o, target, onChange) {
    if (target === 'cancelled') {
      UI.confirm('سفارش «' + o.customer + '» لغو شود؟ موجودی و حساب اصلاح می‌شود.', { danger: true, okLabel: 'لغو سفارش' })
        .then(function (yes) {
          if (!yes) return;
          DB.setStatus(o.id, 'cancelled').then(function () {
            UI.toast('سفارش لغو شد', 'ok'); reloadOrders().then(onChange);
          }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
        });
      return;
    }
    var run = function (tracking) {
      DB.setStatus(o.id, target, tracking).then(function () {
        UI.toast('وضعیت به «' + UI.statusLabel(target) + '» تغییر کرد', 'ok');
        reloadOrders().then(onChange);
      }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
    };
    if (target === 'shipped') {
      UI.promptDialog({ title: 'ارسال سفارش', label: 'بارکد رهگیری پست (اختیاری)', value: o.tracking || '', dir: 'ltr' })
        .then(function (t) { if (t !== null) run(t); });
    } else {
      UI.confirm('وضعیت سفارش «' + o.customer + '» به «' + UI.statusLabel(target) + '» تغییر کند؟')
        .then(function (yes) { if (yes) run(); });
    }
  }

  function deleteOrder(o, onChange) {
    UI.confirm('سفارش «' + o.customer + '» حذف شود؟', {
      danger: true, okLabel: 'حذف', title: 'حذف سفارش',
      detail: 'سفارش از فهرست حذف می‌شود، موجودی برمی‌گردد و از بخش «سابقه تغییرات» تنظیمات قابل بازگردانی است.'
    }).then(function (yes) {
      if (!yes) return;
      DB.adminDeleteOrder(o.id).then(function () {
        UI.toast('سفارش حذف شد؛ از تنظیمات قابل بازگردانی است', 'ok');
        reloadOrders().then(onChange);
      }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
    });
  }

  function openOrder(o) {
    var rets = returnsFor(o.id);
    var body = E('div', { class: 'modal-body order-detail' },
      E('div', { class: 'row wrap' },
        UI.statusPill(o.status),
        E('span', { class: 'muted', text: dateTime(o.created_at) }),
        o.tracking ? E('span', { class: 'chip', text: 'بارکد ' + o.tracking }) : null),
      E('div', { class: 'detail-grid' },
        E('div', {}, E('span', { class: 'k', text: 'مشتری' }), E('b', { text: o.customer })),
        E('div', {}, E('span', { class: 'k', text: 'تلفن' }), E('b', { text: o.phone, dir: 'ltr' })),
        E('div', { class: 'span-2' }, E('span', { class: 'k', text: 'نشانی' }), E('span', { text: o.address })),
        E('div', {}, E('span', { class: 'k', text: 'کد پستی' }), E('b', { text: o.postal_code, dir: 'ltr' })),
        E('div', {}, E('span', { class: 'k', text: 'پرداخت' }), E('b', { text: UI.methodLabel(o.method) + ' · ' + UI.shippingLabel(o.shipping_method) })),
        E('div', {}, E('span', { class: 'k', text: 'پرداخت ارسال' }), E('b', { text: UI.shippingPaymentLabel(o.shipping_payment_method) })),
        E('div', {}, E('span', { class: 'k', text: 'ضریب اسنپ' }), E('b', { text: fa(o.snapp_multiplier) })),
        o.note ? E('div', { class: 'span-2' }, E('span', { class: 'k', text: 'یادداشت' }), E('span', { text: o.note })) : null,
        o.pin_note ? E('div', { class: 'span-2' }, E('span', { class: 'k', text: 'یادداشت سنجاق' }), E('span', { text: o.pin_note })) : null),
      E('h4', { text: 'کالاها' }),
      E('div', { class: 'table-wrap' }, E('table', { class: 'data-table' },
        E('thead', {}, E('tr', {}, ['کالا', 'تعداد', 'قیمت فروش', 'قیمت خرید', 'جمع'].map(function (h) { return E('th', { text: h }); }))),
        E('tbody', {}, (o.items || []).map(function (i) {
          return E('tr', {},
            E('td', { text: (i.name || '') + (i.variant_name ? ' / ' + i.variant_name : '') }),
            E('td', { text: fa(i.qty) }),
            E('td', { text: plain(i.sale) }),
            E('td', { text: plain(i.cost) }),
            E('td', { text: plain(Number(i.qty) * Number(i.sale)) }));
        })))),
      E('div', { class: 'money-grid compact' },
        statBox('جمع کالاها', money(o.sub), ''),
        statBox('تخفیف', money(o.discount), o.discount ? 'warn' : ''),
        statBox('خالص', money(o.net), ''),
        statBox('ارسال', money(o.shipping_fee), ''),
        statBox('کل', money(o.total), 'accent'),
        statBox('سود', money(orderProfit(o)), orderProfit(o) >= 0 ? 'ok' : 'danger'),
        statBox('اسنپ', money(o.snapp_charge), ''),
        statBox('نقدی', money(o.cash_charge), ''),
        statBox('کارمزد اسنپ', money(o.snapp_fee), ''),
        statBox('واریز اسنپ', money(o.snapp_deposit), ''),
        statBox('بهای تمام‌شده', money(o.cogs), ''),
        statBox('دریافتی', money(o.payout), '')),
      rets.length ? E('div', {},
        E('h4', { text: 'مرجوعی‌ها' }),
        E('div', { class: 'movement-list' }, rets.map(function (r) {
          return E('div', { class: 'movement-row' },
            E('div', { class: 'grow' },
              E('strong', { text: money(r.refund_amount) + ' بازگشت' }),
              E('span', { class: 'muted tiny', text: dateTime(r.created_at) + ' · ' + (r.refund_method === 'snapp' ? 'اسنپ‌پی' : 'نقدی') + (r.note ? ' · ' + r.note : '') })),
            addBtn('ابطال', '', 'tiny danger-outline', function () {
              UI.confirm('این مرجوعی ابطال شود؟ موجودی و سود برمی‌گردد.', { danger: true, okLabel: 'ابطال' })
                .then(function (yes) {
                  if (!yes) return;
                  DB.voidReturn(r.id).then(function () {
                    UI.toast('مرجوعی ابطال شد', 'ok');
                    reloadOrders().then(function () { openOrder(o); });
                  }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
                });
            }));
        }))) : null,
      E('h4', { text: 'تاریخچه وضعیت' }),
      E('div', { class: 'timeline' }, (o.status_history || []).map(function (h) {
        return E('div', { class: 'timeline-row' },
          E('span', { class: 'dot' }),
          E('div', {}, E('strong', { text: UI.statusLabel(h.status) }),
            E('span', { class: 'muted tiny', text: ' · ' + dateTime(h.at) + (h.note ? ' — ' + h.note : '') })));
      })));

    sheet({
      title: 'سفارش ' + (o.customer || ''), cls: 'wide', body: body,
      actions: [
        { label: 'بستن', value: null },
        { label: 'ویرایش', onClick: function (close) { close(); openEditOrder(o, function () { show('orders'); }); } },
        { label: 'مرجوعی', onClick: function (close) { close(); openReturn(o); } },
        { label: 'ارسال فاکتور', onClick: function (close, btn) {
          return UI.withBusy(btn, function () {
            return DB.sendInvoice(o.id).then(function () { UI.toast('فاکتور به تلگرام ارسال شد', 'ok'); })
              .catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
          });
        } },
        { label: 'بارکد', onClick: function (close) {
          UI.promptDialog({ title: 'بارکد رهگیری', label: 'بارکد پست', value: o.tracking || '', dir: 'ltr' })
            .then(function (t) {
              if (t == null) return;
              DB.setTracking(o.id, t).then(function () {
                UI.toast('بارکد ذخیره شد', 'ok'); reloadOrders().then(function () { close(); show('orders'); });
              }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
            });
        } }
      ]
    });
  }

  function openEditOrder(o, onChange) {
    var d = {
      customer: o.customer, phone: o.phone, address: o.address, postal_code: o.postal_code,
      note: o.note || '', discount: String(o.discount || 0),
      method: o.method, shipping_method: o.shipping_method,
      shipping_payment_method: o.shipping_payment_method,
      snapp_multiplier: String(o.snapp_multiplier || 1.15),
      snapp_part: String(o.snapp_part || ''),
      cash_part: o.method === 'mixed'
        ? String(Math.max(0, Number(o.net) - Number(o.snapp_part) + Number(o.snapp_fee)))
        : ''
    };
    var items = (o.items || []).map(function (i) {
      return { product_id: i.product_id, variant_id: i.variant_id || null,
        name: i.name, variant_name: i.variant_name, qty: Number(i.qty) || 1,
        sale: Number(i.sale) || 0, cost: Number(i.cost) || 0 };
    });
    var customer = input({ value: d.customer });
    var phone = input({ value: d.phone, dir: 'ltr' });
    var address = E('textarea', { rows: 2 }); address.value = d.address;
    var postal = input({ value: d.postal_code, dir: 'ltr', maxlength: 10 });
    var note = E('textarea', { rows: 2 }); note.value = d.note;
    var discount = input({ value: d.discount, inputmode: 'numeric', dir: 'ltr' });
    var method = select([{ value: 'cash', label: 'نقدی' }, { value: 'snapp', label: 'اسنپ‌پی' }, { value: 'mixed', label: 'ترکیبی' }], d.method);
    var ship = select([{ value: 'post', label: 'پست' }, { value: 'courier', label: 'پیک' }], d.shipping_method);
    var shipPay = select([{ value: 'cash', label: 'نقدی/کارت' }, { value: 'snapp', label: 'اسنپ‌پی' }], d.shipping_payment_method);
    var mult = input({ value: d.snapp_multiplier, dir: 'ltr' });
    var cash = input({ value: d.cash_part, inputmode: 'numeric', dir: 'ltr', placeholder: 'در صورت ترکیبی' });
    var snapp = input({ value: d.method === 'mixed' ? d.snapp_part : '', inputmode: 'numeric', dir: 'ltr', placeholder: 'در صورت ترکیبی' });
    var itemsBox = E('div', { class: 'table-wrap' });
    var mixedFields = E('div', { class: 'mixed-box' },
      field('نقدی C', cash), field('اسنپ P', snapp),
      E('p', { class: 'hint', text: 'برای پرداخت ترکیبی، مبلغ نقدی و اسنپ‌پی را وارد کنید.' }));

    /* Add/remove lines: the server restores the old stock and applies the
       edited lines in one transaction, so this picker only needs the catalog. */
    var pickProducts = S.catalog.filter(function (p) {
      return !p.archived && (!productHasVariants(p) || activeVariants(p).length > 0);
    });
    var pickProduct = select(pickProducts.map(function (p) { return { value: p.id, label: p.name }; }),
      pickProducts.length ? pickProducts[0].id : '');
    var pickVariant = E('select');
    var pickQty = input({ type: 'number', min: '1', step: '1', value: '1', dir: 'ltr', class: 'qty-input' });

    function fillVariantPicker() {
      clear(pickVariant);
      var p = productById(pickProduct.value);
      var active = p ? activeVariants(p) : [];
      if (active.length) {
        active.forEach(function (v) {
          pickVariant.appendChild(E('option', { value: v.id,
            text: v.name + ' — ' + plain(Calc.resolvePrice(p, v).sale) + ' تومان · ' + fa(v.stock) + ' عدد' }));
        });
        pickVariant.disabled = false;
      } else {
        pickVariant.appendChild(E('option', { value: '', text: p ? 'محصول ساده' : 'کالایی نیست' }));
        pickVariant.disabled = true;
      }
    }
    pickProduct.addEventListener('change', fillVariantPicker);
    fillVariantPicker();

    function itemsNet() {
      var sub = items.reduce(function (sum, it) {
        var p = productById(it.product_id);
        var sale = it.sale;
        if (p) {
          try { sale = Calc.resolveLine(p, p.variants, it.variant_id, it.qty).sale; }
          catch (e) { sale = it.sale; }
        }
        return sum + (Number(it.qty) || 0) * (Number(sale) || 0);
      }, 0);
      return Math.max(0, sub - (UI.parseInt10(discount.value) || 0));
    }

    function toggleMixedEdit() { mixedFields.hidden = method.value !== 'mixed'; }

    /* Keep the Snapp part valid whenever the editable net changes. When the
       order switches into mixed, start from half the goods if the old cash
       value is absent or no longer below the net. */
    function syncMixed(force) {
      if (method.value !== 'mixed') { toggleMixedEdit(); return; }
      var net = itemsNet();
      var c = UI.parseInt10(cash.value);
      if (force || c == null || c <= 0 || c >= net || net <= 1) {
        c = net > 1 ? Math.max(1, Math.min(net - 1, Math.floor(net / 2))) : 0;
      }
      cash.value = String(c);
      if (c > 0 && c < net) {
        try { snapp.value = String(Calc.expectedSnappPart(net, c, Number(mult.value) || 1.15)); }
        catch (e) { snapp.value = ''; }
      } else {
        snapp.value = '';
      }
      toggleMixedEdit();
    }

    function paintItems() {
      clear(itemsBox);
      if (!items.length) { itemsBox.appendChild(E('p', { class: 'muted', text: 'کالایی ندارد' })); return; }
      var tbl = E('table', { class: 'data-table' });
      tbl.appendChild(E('thead', {}, E('tr', {}, ['کالا', 'تعداد', 'جمع', ''].map(function (h) { return E('th', { text: h }); }))));
      var tb = E('tbody');
      items.forEach(function (it, idx) {
        var q = input({ type: 'number', min: '1', step: '1', value: String(it.qty), dir: 'ltr', class: 'qty-input' });
        q.addEventListener('change', function () {
          var n = UI.parseInt10(q.value);
          if (n == null || n < 1) { q.value = String(it.qty); return; }
          it.qty = n;
          paintItems();
          syncMixed(false);
        });
        tb.appendChild(E('tr', {},
          E('td', { text: (it.name || '') + (it.variant_name ? ' / ' + it.variant_name : '') }),
          E('td', {}, q),
          E('td', { text: money((Number(it.qty) || 0) * (Number(it.sale) || 0)) }),
          E('td', {}, iconBtn(SVG.close, 'حذف کالا', 'danger', function () {
            items.splice(idx, 1);
            paintItems();
            syncMixed(false);
          }))));
      });
      tbl.appendChild(tb);
      itemsBox.appendChild(tbl);
    }

    function addEditItem() {
      var p = productById(pickProduct.value);
      if (!p) throw new Error('کالایی انتخاب نشده است');
      var active = activeVariants(p);
      var vid = active.length ? pickVariant.value : null;
      if (active.length && !vid) throw new Error('نوع کالا را انتخاب کنید');
      var v = variantById(p, vid);
      var qty = Math.max(1, UI.parseInt10(pickQty.value) || 1);
      var existing = items.filter(function (it) {
        return it.product_id === p.id && (it.variant_id || null) === (v ? v.id : null);
      })[0];
      if (existing) {
        existing.qty += qty;
      } else {
        var price = Calc.resolvePrice(p, v);
        items.push({ product_id: p.id, variant_id: v ? v.id : null,
          name: p.name, variant_name: v ? v.name : null, qty: qty,
          sale: price.sale, cost: price.cost });
      }
      paintItems();
      syncMixed(false);
    }

    var addBox = E('div', { class: 'edit-add' },
      E('div', { class: 'grid three' },
        field('افزودن کالا', pickProduct),
        field('نوع', pickVariant),
        E('div', { class: 'field' }, E('label', { text: 'تعداد' }),
          E('div', { class: 'row' }, pickQty,
            addBtn('افزودن', SVG.plus, 'small primary', addEditItem)))));

    method.addEventListener('change', function () {
      if (method.value === 'mixed') syncMixed(true);
      else toggleMixedEdit();
    });
    cash.addEventListener('input', function () {
      if (method.value !== 'mixed') return;
      var net = itemsNet();
      var c = UI.parseInt10(cash.value);
      if (c != null && c > 0 && c < net) {
        try { snapp.value = String(Calc.expectedSnappPart(net, c, Number(mult.value) || 1.15)); }
        catch (e) { /* keep the typed value; the server will explain */ }
      }
    });
    mult.addEventListener('input', function () {
      if (method.value !== 'mixed') return;
      var net = itemsNet();
      var c = UI.parseInt10(cash.value);
      if (c != null && c > 0 && c < net) {
        try { snapp.value = String(Calc.expectedSnappPart(net, c, Number(mult.value) || 1.15)); }
        catch (e) { /* keep */ }
      }
    });
    discount.addEventListener('input', function () {
      if (method.value === 'mixed') syncMixed(false);
    });

    paintItems();
    syncMixed(false);

    var body = E('div', { class: 'modal-body' },
      E('p', { class: 'hint', text: 'ویرایش سفارش موجودی را اصلاح و مبلغ را با قیمت‌های فعلی کالا دوباره حساب می‌کند.' }),
      E('div', { class: 'grid two' }, field('نام مشتری', customer), field('تلفن', phone)),
      field('نشانی', address), field('کد پستی', postal),
      E('h4', { text: 'کالاها' }), itemsBox, addBox,
      E('div', { class: 'grid three' }, field('تخفیف', discount), field('روش پرداخت', method), field('روش ارسال', ship)),
      E('div', { class: 'grid three' }, field('پرداخت ارسال', shipPay), field('ضریب اسنپ', mult),
        E('div', { class: 'field' }, E('label', { text: ' ' }),
          addBtn('محاسبه اسنپ', '', 'tiny ghost', function () {
            var net = itemsNet();
            var c = UI.parseInt10(cash.value);
            if (c == null || c <= 0 || c >= net) { UI.toast('مبلغ نقدی معتبر نیست', 'warn'); return; }
            snapp.value = String(Calc.expectedSnappPart(net, c, Number(mult.value) || 1.15));
          }))),
      mixedFields,
      field('یادداشت', note));

    sheet({
      title: 'ویرایش سفارش', cls: 'wide', body: body,
      actions: [
        { label: 'انصراف', value: null },
        { label: 'ذخیره', primary: true, onClick: function (close, btn) {
          return UI.withBusy(btn, async function () {
            if (!customer.value.trim()) throw new Error('نام مشتری الزامی است');
            if (!address.value.trim()) throw new Error('نشانی الزامی است');
            if (!items.length) throw new Error('حداقل یک کالا لازم است');
            var rawItems = items.map(function (it) {
              return { product_id: it.product_id, variant_id: it.variant_id || null, qty: it.qty };
            });
            var data = {
              items: rawItems,
              customer: customer.value.trim(), phone: phone.value.trim(),
              address: address.value.trim(), postal_code: UI.normalizePostal(postal.value),
              note: note.value.trim(), discount: UI.parseInt10(discount.value) || 0,
              method: method.value, shipping_method: ship.value,
              shipping_payment_method: shipPay.value,
              snapp_multiplier: Number(mult.value) || 1.15,
              tracking: o.tracking
            };
            if (method.value === 'mixed') {
              var net = itemsNet();
              var cashN = UI.parseInt10(cash.value);
              var snappN = UI.parseInt10(snapp.value);
              if (cashN == null || cashN <= 0 || cashN >= net) {
                throw new Error('مبلغ نقدی باید بین ۱ و مبلغ کالاها پس از تخفیف باشد');
              }
              var expected = Calc.expectedSnappPart(net, cashN, Number(mult.value) || 1.15);
              if (snappN == null || Math.abs(snappN - expected) > 5000) {
                throw new Error('مبلغ اسنپ‌پی با مبلغ نقدی هم‌خوانی ندارد؛ دوباره محاسبه کنید');
              }
              data.cash_part = cashN;
              data.snapp_part = snappN;
            }
            await DB.adminUpdateOrder(o.id, data);
            close(true);
            UI.toast('سفارش ویرایش شد', 'ok');
            await Promise.all([reloadOrders(), reloadCatalog()]);
            if (onChange) onChange(); else show('orders');
          });
        } }
      ]
    });
  }

  function openReturn(o) {
    var body = E('div', { class: 'modal-body' });
    var rows = [];
    var existing = returnsFor(o.id);

    var tbl = E('div', { class: 'table-wrap' });
    var items = o.items || [];
    items.forEach(function (it, idx) {
      var prev = 0;
      existing.forEach(function (r) {
        (r.lines || []).forEach(function (l) { if (Number(l.item_index) === idx) prev += Number(l.qty) || 0; });
      });
      var max = Math.max(0, Number(it.qty) - prev);
      var qty = input({ type: 'number', min: '0', max: String(max), step: '1', value: '0', dir: 'ltr', class: 'qty-input' });
      var restock = E('input', { type: 'checkbox', checked: true });
      qty.disabled = max === 0;
      rows.push({ item_index: idx, qtyNode: qty, restock: restock, max: max });
      tbl.appendChild(E('div', { class: 'return-row' },
        E('div', { class: 'grow' },
          E('strong', { text: (it.name || '') + (it.variant_name ? ' / ' + it.variant_name : '') }),
          E('span', { class: 'muted tiny', text: 'فروش ' + fa(it.qty) + ' · قبلاً مرجوع ' + fa(prev) + ' · قابل مرجوع ' + fa(max) })),
        qty,
        E('label', { class: 'check' }, restock, 'برگشت به انبار')));
    });

    var refund = input({ placeholder: 'خالی = محاسبه سرور', inputmode: 'numeric', dir: 'ltr' });
    var method = select([{ value: 'cash', label: 'نقدی/کارت' }, { value: 'snapp', label: 'اسنپ‌پی' }], o.method === 'snapp' ? 'snapp' : 'cash');
    var note = input({ placeholder: 'یادداشت (اختیاری)' });

    body.appendChild(E('p', { class: 'hint', text: 'تعداد مرجوعی هر ردیف را وارد کنید. مبلغ بازگشتی را خالی بگذارید تا سرور بر اساس قیمت فروش حساب کند.' }));
    body.appendChild(tbl);
    body.appendChild(E('div', { class: 'grid two' }, field('مبلغ بازگشتی (تومان)', refund), field('روش بازگشت', method)));
    body.appendChild(field('یادداشت', note));
    if (existing.length) {
      body.appendChild(E('h4', { text: 'مرجوعی‌های قبلی' }));
      body.appendChild(E('div', { class: 'movement-list' }, existing.map(function (r) {
        return E('div', { class: 'movement-row' },
          E('span', { class: 'grow', text: dateTime(r.created_at) + ' · ' + money(r.refund_amount) }),
          addBtn('ابطال', '', 'tiny danger-outline', function () {
            UI.confirm('این مرجوعی ابطال شود؟', { danger: true, okLabel: 'ابطال' }).then(function (yes) {
              if (!yes) return;
              DB.voidReturn(r.id).then(function () {
                UI.toast('ابطال شد', 'ok'); reloadOrders().then(function () { openReturn(o); });
              }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
            });
          }));
      })));
    }

    sheet({
      title: 'ثبت مرجوعی', cls: 'wide', body: body,
      actions: [
        { label: 'انصراف', value: null },
        { label: 'ثبت مرجوعی', primary: true, onClick: function (close, btn) {
          return UI.withBusy(btn, async function () {
            var lines = rows.filter(function (r) {
              var n = UI.parseInt10(r.qtyNode.value);
              r._qty = n == null ? 0 : n;
              return r._qty > 0;
            }).map(function (r) {
              if (r._qty > r.max) throw new Error('تعداد مرجوعی از فروش بیشتر است');
              return { item_index: r.item_index, qty: r._qty, restock: r.restock.checked };
            });
            if (!lines.length) throw new Error('حداقل یک ردیف مرجوعی وارد کنید');
            await DB.createReturn(o.id, lines, refund.value.trim() === '' ? null : Calc.parseMoney(refund.value, 'مبلغ بازگشتی'),
              method.value, note.value.trim());
            close(true);
            UI.toast('مرجوعی ثبت شد', 'ok');
            await Promise.all([reloadOrders(), reloadCatalog()]);
            show('orders');
          });
        } }
      ]
    });
  }

  /* ----------------------------------------------------------- customers */

  RENDER.customers = function (host) {
    clear(host);
    host.appendChild(viewHead('مشتری‌ها', 'ساخته‌شده از سفارش‌های ثبت‌شده', [
      addBtn('سفارش جدید', SVG.plus, 'primary small', function () { show('neworder'); }),
      addBtn('خروجی CSV', SVG.download, 'ghost small', function () {
        var rows = [['نام', 'تلفن', 'تعداد سفارش', 'مجموع خرید', 'میانگین', 'آخرین سفارش']];
        (S.customers || []).forEach(function (c) {
          rows.push([c.name, c.phone, c.orders, c.spent, c.avg, date(c.last_at)]);
        });
        UI.downloadCSV('dium-customers-' + UI.toLocalInputDate(new Date()) + '.csv', rows);
      })
    ]));
    renderCustomersInside(host);
  };

  function renderCustomersInside(host) {
    var box = E('div', { class: 'customers-view' });
    host.appendChild(box);
    var search = input({ type: 'search', placeholder: 'جستجوی نام یا تلفن…' });
    var sort = select([
      { value: 'last', label: 'جدیدترین' },
      { value: 'spent', label: 'بیشترین خرید' },
      { value: 'orders', label: 'بیشترین سفارش' },
      { value: 'name', label: 'نام' }
    ], S.customersSort);
    var list = E('div', { class: 'customer-list' });
    box.appendChild(E('div', { class: 'filters' },
      E('div', { class: 'search-wrap' }, E('span', { class: 'search-ico', html: SVG.search }), search),
      sort));
    box.appendChild(list);

    function paint() {
      clear(list);
      var q = search.value.trim().toLowerCase();
      var rows = (S.customers || []).filter(function (c) {
        return !q || ((c.name || '') + ' ' + (c.phone || '')).toLowerCase().indexOf(q) !== -1;
      });
      if (!rows.length) { list.appendChild(UI.emptyState('مشتری‌ای پیدا نشد', 'مشتری‌ها از سفارش‌های ثبت‌شده ساخته می‌شوند.')); return; }
      rows.forEach(function (c) {
        list.appendChild(E('div', { class: 'customer-row' },
          E('div', { class: 'avatar', text: (c.name || '?').trim().charAt(0) }),
          E('div', { class: 'grow' },
            E('strong', { text: c.name || 'بدون نام' }),
            E('span', { class: 'muted tiny', text: (c.phone || '') + ' · ' + fa(c.orders) + ' سفارش · آخرین ' + date(c.last_at) })),
          E('div', { class: 'customer-money' },
            E('strong', { text: money(c.spent) }),
            E('span', { class: 'muted tiny', text: 'میانگین ' + money(c.avg) })),
          addBtn('سفارش‌ها', '', 'small ghost', function () {
            S.ordersTab = 'orders';
            S.ordersFilter.q = String(c.phone || '').slice(-10);
            show('orders');
          })));
      });
    }
    search.addEventListener('input', debounce(paint, 140));
    sort.addEventListener('change', function () {
      S.customersSort = sort.value;
      list.textContent = 'در حال بارگذاری…';
      DB.customers(S.customersSort).then(function (rows) {
        S.customers = rows || [];
        paint();
      }).catch(function (e) {
        clear(list);
        list.appendChild(E('p', { class: 'form-error', text: UI.errMessage(e) }));
      });
    });
    paint();
  }

  /* ------------------------------------------------------------- post pdf */

  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'lib/pdfjs/pdf.min.js';
      s.onload = function () {
        if (!window.pdfjsLib) { reject(new Error('کتابخانه PDF بارگذاری نشد')); return; }
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdfjs/pdf.worker.min.js';
        resolve(window.pdfjsLib);
      };
      s.onerror = function () { reject(new Error('کتابخانه PDF بارگذاری نشد؛ فایل‌های lib/pdfjs را بررسی کنید')); };
      document.head.appendChild(s);
    });
  }

  function openPostImport() {
    var file = E('input', { type: 'file', accept: 'application/pdf' });
    var overwrite = E('input', { type: 'checkbox' });
    var markShipped = E('input', { type: 'checkbox', checked: true });
    var resultBox = E('div', { class: 'import-results' });
    var status = E('p', { class: 'hint' });
    var parsed = [];
    var matches = [];

    var body = E('div', { class: 'modal-body' },
      E('p', { class: 'hint', text: 'فایل PDF لیست پست را انتخاب کنید؛ بارکدها با سفارش‌های پستی تطبیق داده می‌شوند.' }),
      field('فایل PDF', file),
      E('div', { class: 'check-row' },
        E('label', { class: 'check' }, overwrite, 'بارکدهای قبلی بازنویسی شوند'),
        E('label', { class: 'check' }, markShipped, 'وضعیت «ارسال شد» ثبت شود')),
      status, resultBox);

    file.addEventListener('change', async function () {
      var f = file.files && file.files[0];
      if (!f) return;
      status.textContent = 'در حال خواندن PDF…';
      clear(resultBox);
      try {
        var lib = await loadPdfJs();
        var buf = await f.arrayBuffer();
        var doc = await lib.getDocument({ data: new Uint8Array(buf) }).promise;
        var pages = [];
        for (var i = 1; i <= doc.numPages; i++) {
          var page = await doc.getPage(i);
          var content = await page.getTextContent();
          pages.push(content.items);
        }
        var parsedRes = PostImport.parseItems(pages);
        parsed = parsedRes.rows;
        matches = PostImport.matchRows(parsed, S.orders);
        status.textContent = fa(parsed.length) + ' ردیف خوانده شد؛ ' + fa(parsedRes.skipped.length) + ' ردیف ناخوانا.';
        paintImport();
      } catch (e) {
        status.textContent = '';
        resultBox.appendChild(E('p', { class: 'form-error', text: UI.errMessage(e) }));
      }
    });

    function paintImport() {
      clear(resultBox);
      if (!matches.length) return;
      matches.forEach(function (m, idx) {
        var sel = E('select');
        sel.appendChild(E('option', { value: '', text: '— انتخاب سفارش —' }));
        (m.candidates || []).forEach(function (c) {
          sel.appendChild(E('option', { value: c.order_id, text: c.customer + ' · ' + c.address + ' · ' + UI.statusLabel(c.status) }));
        });
        if (m.candidates && m.candidates.length === 1) sel.value = m.candidates[0].order_id;
        resultBox.appendChild(E('div', { class: 'import-row ' + m.verdict },
          E('div', { class: 'grow' },
            E('strong', { text: m.row.recipient || 'ناخوانا', dir: 'rtl' }),
            E('span', { class: 'muted tiny', dir: 'ltr', text: m.row.barcode || '—' }),
            E('span', { class: 'muted tiny', text: (m.row.city || '') + ' · ' + (m.row.weight || '') + ' گرم' })),
          sel));
        m._select = sel;
      });
    }

    sheet({
      title: 'ورود بارکدهای پست', cls: 'wide', body: body,
      actions: [
        { label: 'بستن', value: null },
        { label: 'اعمال بارکدها', primary: true, onClick: function (close, btn) {
          return UI.withBusy(btn, async function () {
            var items = [];
            matches.forEach(function (m) {
              var id = m._select && m._select.value;
              if (id && m.row.barcode) items.push({ order_id: id, tracking: m.row.barcode });
            });
            if (!items.length) throw new Error('هیچ ردیفی انتخاب نشده است');
            var res = await DB.bulkSetTracking(items, overwrite.checked, markShipped.checked);
            close(true);
            UI.toast(fa(res.updated) + ' بارکد ثبت شد' +
              (res.skipped && res.skipped.length ? '؛ ' + fa(res.skipped.length) + ' ردیف رد شد' : ''), 'ok');
            await reloadOrders();
            show('orders');
          });
        } }
      ]
    });
  }

  function exportOrdersCSV(rows) {
    rows = rows || S.orders;
    var csv = [['تاریخ', 'مشتری', 'تلفن', 'وضعیت', 'روش پرداخت', 'ارسال', 'بارکد',
      'جمع کالا', 'تخفیف', 'خالص', 'ارسال', 'کل', 'سود', 'اسنپ', 'نقدی', 'واریز اسنپ', 'یادداشت']];
    rows.forEach(function (o) {
      csv.push([dateTime(o.created_at), o.customer, o.phone, UI.statusLabel(o.status),
        UI.methodLabel(o.method), UI.shippingLabel(o.shipping_method), o.tracking,
        o.sub, o.discount, o.net, o.shipping_fee, o.total, orderProfit(o),
        o.snapp_charge, o.cash_charge, o.snapp_deposit, o.note]);
    });
    UI.downloadCSV('dium-orders-' + UI.toLocalInputDate(new Date()) + '.csv', csv);
  }

  /* ----------------------------------------------------------- accounting */

  function addDaysISO(iso, n) {
    var d = new Date(iso + 'T12:00:00');
    d.setDate(d.getDate() + n);
    return UI.toLocalInputDate(d);
  }

  function jalaliMonthStart() {
    var now = new Date();
    try {
      var parts = new Intl.DateTimeFormat('en-US-u-ca-persian', {
        year: 'numeric', month: 'numeric', day: 'numeric'
      }).formatToParts(now);
      var day = 1;
      parts.forEach(function (p) { if (p.type === 'day') day = Number(p.value) || 1; });
      var d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
      d.setDate(d.getDate() - (day - 1));
      return UI.toLocalInputDate(d);
    } catch (e) {
      return UI.toLocalInputDate(new Date(now.getFullYear(), now.getMonth(), 1));
    }
  }

  function reportRange() {
    var today = UI.toLocalInputDate(new Date());
    var key = S.reportKey;
    if (key === 'custom') {
      return { from: S.reportFrom || today, to: S.reportTo || today };
    }
    if (key === 'today') return { from: today, to: today };
    if (key === '7') return { from: addDaysISO(today, -6), to: today };
    if (key === '30') return { from: addDaysISO(today, -29), to: today };
    if (key === 'month') return { from: jalaliMonthStart(), to: today };
    return { from: addDaysISO(today, -29), to: today };
  }

  function daysBetween(from, to) {
    var a = new Date(from + 'T12:00:00'), b = new Date(to + 'T12:00:00');
    return Math.max(1, Math.round((b - a) / 86400000) + 1);
  }

  RENDER.accounting = function (host) {
    clear(host);
    var range = reportRange();
    var grain = daysBetween(range.from, range.to) > 120 ? 'month'
      : daysBetween(range.from, range.to) > 45 ? 'week' : 'day';

    var chips = E('div', { class: 'range-btns' });
    [['today', 'امروز'], ['7', '۷ روز'], ['30', '۳۰ روز'], ['month', 'این ماه'], ['custom', 'بازه دلخواه']]
      .forEach(function (pair) {
        chips.appendChild(E('button', {
          type: 'button', class: 'chip-filter' + (S.reportKey === pair[0] ? ' active' : ''),
          text: pair[1], onclick: function () {
            S.reportKey = pair[0];
            if (pair[0] === 'custom' && !S.reportFrom) {
              S.reportFrom = range.from; S.reportTo = range.to;
            }
            show('accounting');
          }
        }));
      });

    var custom = null;
    if (S.reportKey === 'custom') {
      var from = input({ type: 'date', value: range.from, dir: 'ltr' });
      var to = input({ type: 'date', value: range.to, dir: 'ltr' });
      custom = E('div', { class: 'filters' },
        E('label', { class: 'date-field' }, E('span', { text: 'از' }), from),
        E('label', { class: 'date-field' }, E('span', { text: 'تا' }), to),
        addBtn('نمایش', '', 'small primary', function () {
          S.reportFrom = from.value || range.from;
          S.reportTo = to.value || range.to;
          show('accounting');
        }));
    }

    host.appendChild(viewHead('حسابداری', 'فروش خالص، سود، هزینه‌ها و مطالبات', [
      addBtn('هزینه جدید', SVG.plus, 'primary small', function () { openExpense(null, function () { show('accounting'); }); }),
      addBtn('خروجی سفارش‌ها', SVG.download, 'ghost small', exportOrdersCSV)
    ]));
    host.appendChild(E('div', { class: 'accounting-toolbar' }, chips, custom));

    var box = E('div', { class: 'accounting-body' });
    host.appendChild(box);
    UI.skeletons(box, 5);

    Promise.all([
      DB.reportSummary(range.from, range.to),
      DB.reportSeries(range.from, range.to, grain),
      DB.reportProducts(range.from, range.to),
      DB.reportReceivables(),
      DB.reportInventory(),
      DB.expenses(range.from, range.to),
      DB.reportPaymentSplit(range.from, range.to),
      DB.reportExpenses(range.from, range.to)
    ]).then(function (res) {
      S.report = { summary: res[0], series: res[1], products: res[2],
        receivables: res[3], inventory: res[4], from: range.from, to: range.to,
        split: res[6], expenseReport: res[7] };
      S.expenses = res[5];
      paintAccounting(box, range);
    }).catch(function (e) {
      clear(box);
      box.appendChild(E('div', { class: 'alert danger', text: UI.errMessage(e) }));
    });
  };

  function paintAccounting(host, range) {
    var r = S.report;
    var sm = r.summary || {};
    var series = r.series || [];
    var prod = r.products || {};
    var recv = r.receivables || {};
    var inv = r.inventory || {};
    var split = r.split || {};
    var expReport = r.expenseReport || { categories: [], total: 0 };
    var exp = S.expenses || [];

    clear(host);
    host.appendChild(E('p', { class: 'muted tiny', text: 'بازه: ' + date(range.from) + ' تا ' + date(range.to) }));

    host.appendChild(E('div', { class: 'stat-grid kpi-grid' },
      statBox('فروش خالص', money(sm.net_sales), 'accent'),
      statBox('بهای تمام‌شده', money(sm.cogs), ''),
      statBox('سود ناخالص', money(sm.gross_profit), 'ok', 'حاشیه ' + pct(sm.margin)),
      statBox('هزینه‌ها', money(sm.expenses), 'warn'),
      statBox('سود خالص', money(sm.net_profit), Number(sm.net_profit) >= 0 ? 'ok' : 'danger'),
      statBox('سفارش‌ها', fa(sm.order_count), '', 'میانگین ' + money(sm.avg_order)),
      statBox('مرجوعی', money(sm.returns_total), ''),
      statBox('مطالبه اسنپ‌پی', money(sm.snapp_receivable), Number(sm.snapp_receivable) > 0 ? 'warn' : '',
        fa(sm.receivable_count) + ' سفارش' + (Number(sm.oldest_age_days) ? ' · قدیمی‌ترین ' + fa(sm.oldest_age_days) + ' روز' : '')),
      statBox('ارزش انبار', money(sm.inventory_cost), '', 'فروش ' + money(sm.inventory_sale))));

    host.appendChild(E('section', { class: 'card pad-lg' },
      E('div', { class: 'section-head' },
        E('h3', { text: 'روند فروش و سود' }),
        addBtn('CSV', SVG.download, 'tiny ghost', function () { exportSeriesCSV(series); })),
      UI.chartLine(series)));

    var left = E('div', { class: 'accounting-col' });
    var right = E('div', { class: 'accounting-col' });

    left.appendChild(E('section', { class: 'card pad-lg' },
      E('div', { class: 'section-head' },
        E('h3', { text: 'پرفروش‌ترین بر اساس تعداد' }),
        addBtn('CSV', SVG.download, 'tiny ghost', function () { exportProductsCSV(prod.top_qty || [], 'dium-top-qty'); })),
      dataTable(['کالا', 'تعداد', 'فروش', 'سود'], (prod.top_qty || []).map(function (p) {
        return [p.name, fa(p.qty), plain(p.sales), plain(p.profit)];
      }), 'هنوز فروشی در این بازه نیست')));

    left.appendChild(E('section', { class: 'card pad-lg' },
      E('div', { class: 'section-head' },
        E('h3', { text: 'سودآورترین کالاها (۱۰)' }),
        addBtn('CSV', SVG.download, 'tiny ghost', function () { exportProductsCSV(prod.top_profit || [], 'dium-top-profit'); })),
      UI.chartBars((prod.top_profit || []).map(function (p) {
        return { label: p.name, value: p.profit, text: UI.fmtMoney(p.profit) };
      }))));

    left.appendChild(E('section', { class: 'card pad-lg' },
      E('div', { class: 'section-head' },
        E('h3', { text: 'هزینه‌ها' }),
        addBtn('CSV', SVG.download, 'tiny ghost', function () { exportExpensesCSV(exp); })),
      expenseBlock(exp, expReport)));

    right.appendChild(E('section', { class: 'card pad-lg' },
      E('div', { class: 'section-head' },
        E('h3', { text: 'ترکیب پرداخت' }),
        addBtn('CSV', SVG.download, 'tiny ghost', function () { exportPaymentSplitCSV(split); })),
      UI.chartBars([
        { label: 'نقدی', value: split.cash, text: UI.fmtMoney(split.cash) },
        { label: 'اسنپ‌پی', value: split.snapp, text: UI.fmtMoney(split.snapp) },
        { label: 'ترکیبی', value: split.mixed, text: UI.fmtMoney(split.mixed) }
      ]),
      E('p', { class: 'muted tiny', text: 'جمع: ' + money(split.total) + ' — برابر فروش خالص بازه' })));

    right.appendChild(E('section', { class: 'card pad-lg' },
      E('div', { class: 'section-head' },
        E('h3', { text: 'مطالبات و کارها' }),
        addBtn('CSV', SVG.download, 'tiny ghost', function () { exportReceivablesCSV(recv); })),
      E('div', { class: 'recv-grid' },
        recvCard('در انتظار اسنپ‌پی', recv.awaiting_snapp, 'warn'),
        recvCard('آماده ارسال', recv.ready_to_ship, ''),
        recvCard('در راه', recv.not_arrived, ''),
        recvCard('بدون بارکد', recv.tracking_missing, 'danger'))));

    right.appendChild(E('section', { class: 'card pad-lg' },
      E('div', { class: 'section-head' },
        E('h3', { text: 'موجودی و کم‌موجودها' }),
        addBtn('CSV', SVG.download, 'tiny ghost', function () { exportInventoryCSV(inv); })),
      E('div', { class: 'inventory-mini' },
        E('div', {}, E('span', { class: 'muted', text: 'واحد انبار' }), E('strong', { text: fa(inv.units || 0) })),
        E('div', {}, E('span', { class: 'muted', text: 'ارزش خرید' }), E('strong', { text: money(inv.value_cost) })),
        E('div', {}, E('span', { class: 'muted', text: 'ارزش فروش' }), E('strong', { text: money(inv.value_sale) }))),
      E('h4', { text: 'کم‌موجود / ناموجود' }),
      (prod.low_stock || []).concat(prod.out_of_stock || []).length
        ? E('div', { class: 'chip-row' }, (prod.low_stock || []).map(function (p) {
            return E('span', { class: 'chip warn', text: p.name + ' · ' + fa(p.stock) });
          }).concat((prod.out_of_stock || []).map(function (p) {
            return E('span', { class: 'chip off', text: p.name + ' · ناموجود' });
          })))
        : E('p', { class: 'muted small', text: 'همه موجودی‌ها بالای حد هشدار است.' }),
      (prod.slow || []).length ? E('div', {},
        E('h4', { text: 'کم‌فروش' }),
        E('div', { class: 'chip-row' }, prod.slow.slice(0, 8).map(function (p) {
          return E('span', { class: 'chip', text: p.name + ' · ' + fa(p.stock) });
        }))) : null,
      ((prod.low_stock || []).length || (prod.out_of_stock || []).length || (prod.slow || []).length)
        ? addBtn('CSV هشدارهای موجودی', SVG.download, 'tiny ghost', function () { exportWatchlistCSV(prod); })
        : null));

    host.appendChild(E('div', { class: 'accounting-grid' }, left, right));
  }

  function recvCard(title, data, cls) {
    data = data || {};
    return E('div', { class: 'recv-card ' + (cls || '') },
      E('span', { class: 'muted tiny', text: title }),
      E('strong', { text: fa(data.count || 0) }),
      E('span', { class: 'muted tiny', text: data.amount != null ? money(data.amount) +
        (data.oldest_days ? ' · ' + fa(data.oldest_days) + ' روز' : '') : '' }));
  }

  function dataTable(headers, rows, empty) {
    if (!rows.length) return E('p', { class: 'muted', text: empty || 'داده‌ای نیست' });
    return E('div', { class: 'table-wrap' }, E('table', { class: 'data-table' },
      E('thead', {}, E('tr', {}, headers.map(function (h) { return E('th', { text: h }); }))),
      E('tbody', {}, rows.map(function (row) {
        return E('tr', {}, row.map(function (cell) {
          return E('td', { text: cell == null ? '' : String(cell) });
        }));
      }))));
  }

  function expenseBlock(exp, expReport) {
    var box = E('div');
    var report = expReport || {};
    var cats = report.categories || [];
    var total = report.total != null ? Number(report.total)
      : exp.reduce(function (n, e) { return n + Number(e.amount || 0); }, 0);
    box.appendChild(E('p', { class: 'muted', text: 'جمع این بازه: ' + money(total) }));
    if (cats.length) {
      box.appendChild(UI.chartBars(cats.map(function (c) {
        return { label: c.category, value: c.amount, text: UI.fmtMoney(c.amount) };
      })));
      box.appendChild(addBtn('CSV دسته‌ها', SVG.download, 'tiny ghost', function () {
        exportExpenseCatsCSV(cats);
      }));
    } else {
      box.appendChild(E('p', { class: 'muted', text: 'هزینه‌ای ثبت نشده است' }));
    }
    exp.slice(0, 20).forEach(function (e) {
      box.appendChild(E('div', { class: 'expense-row' },
        E('div', { class: 'grow' },
          E('strong', { text: e.category }),
          E('span', { class: 'muted tiny', text: date(e.spent_on) + (e.note ? ' · ' + e.note : '') })),
        E('b', { text: money(e.amount) }),
        iconBtn(SVG.edit, 'ویرایش', '', function () { openExpense(e, function () { show('accounting'); }); }),
        iconBtn(SVG.trash, 'حذف', 'danger', function () {
          UI.confirm('این هزینه حذف شود؟', { danger: true, okLabel: 'حذف' }).then(function (yes) {
            if (!yes) return;
            DB.deleteExpense(e.id).then(function () {
              UI.toast('هزینه حذف شد', 'ok'); show('accounting');
            }).catch(function (err) { UI.toast(UI.errMessage(err), 'err'); });
          });
        })));
    });
    return box;
  }

  function openExpense(exp, after) {
    var today = UI.toLocalInputDate(new Date());
    var d = exp ? exp.spent_on : today;
    var dateI = input({ type: 'date', value: d, dir: 'ltr' });
    var amount = input({ value: exp ? String(exp.amount) : '', inputmode: 'numeric', dir: 'ltr', placeholder: '۰' });
    var cat = input({ value: exp ? exp.category : '', list: 'expense-cats', placeholder: 'دسته هزینه' });
    var cats = E('datalist', { id: 'expense-cats' },
      (S.settings.expense_categories || []).map(function (c) { return E('option', { value: c }); }));
    var note = input({ value: exp ? exp.note : '', placeholder: 'توضیح (اختیاری)' });
    var body = E('div', { class: 'modal-body' },
      E('div', { class: 'grid two' }, field('تاریخ', dateI), field('مبلغ (تومان)', amount)),
      field('دسته', cat), cats, field('یادداشت', note));
    sheet({
      title: exp ? 'ویرایش هزینه' : 'هزینه جدید', body: body,
      actions: [
        { label: 'انصراف', value: null },
        { label: 'ذخیره', primary: true, onClick: function (close, btn) {
          return UI.withBusy(btn, async function () {
            var amt = Calc.parseMoney(amount.value, 'مبلغ');
            if (!cat.value.trim()) throw new Error('دسته هزینه الزامی است');
            if (exp) await DB.updateExpense(exp.id, { spent_on: dateI.value, amount: amt, category: cat.value.trim(), note: note.value.trim() });
            else await DB.addExpense({ spent_on: dateI.value, amount: amt, category: cat.value.trim(), note: note.value.trim() });
            close(true);
            UI.toast('هزینه ذخیره شد', 'ok');
            if (after) after();
          });
        } }
      ]
    });
  }

  function csvName(prefix) {
    return prefix + '-' + UI.toLocalInputDate(new Date()) + '.csv';
  }

  function exportProductsCSV(rows, prefix) {
    UI.downloadCSV(csvName(prefix || 'dium-products'),
      [['کالا', 'تعداد', 'فروش', 'سود']].concat(rows.map(function (p) {
        return [p.name, p.qty, p.sales, p.profit];
      })));
  }

  function exportSeriesCSV(series) {
    UI.downloadCSV(csvName('dium-series'),
      [['بازه', 'فروش خالص', 'سود', 'سفارش‌ها']].concat((series || []).map(function (s) {
        return [s.bucket, s.net_sales, s.profit, s.orders];
      })));
  }

  function exportPaymentSplitCSV(split) {
    split = split || {};
    UI.downloadCSV(csvName('dium-payment-split'),
      [['روش پرداخت', 'مبلغ'],
        ['نقدی', split.cash || 0],
        ['اسنپ‌پی', split.snapp || 0],
        ['ترکیبی', split.mixed || 0],
        ['جمع', split.total || 0]]);
  }

  function exportExpenseCatsCSV(cats) {
    UI.downloadCSV(csvName('dium-expense-categories'),
      [['دسته', 'مبلغ']].concat((cats || []).map(function (c) { return [c.category, c.amount]; })));
  }

  function exportExpensesCSV(exp) {
    UI.downloadCSV(csvName('dium-expenses'),
      [['تاریخ', 'دسته', 'مبلغ', 'یادداشت']].concat((exp || []).map(function (e) {
        return [e.spent_on, e.category, e.amount, e.note || ''];
      })));
  }

  function exportReceivablesCSV(recv) {
    recv = recv || {};
    UI.downloadCSV(csvName('dium-receivables'),
      [['بخش', 'تعداد', 'مبلغ'],
        ['در انتظار اسنپ‌پی', (recv.awaiting_snapp || {}).count || 0, (recv.awaiting_snapp || {}).amount || 0],
        ['آماده ارسال', (recv.ready_to_ship || {}).count || 0, (recv.ready_to_ship || {}).amount || 0],
        ['در راه', (recv.not_arrived || {}).count || 0, (recv.not_arrived || {}).amount || 0],
        ['بدون بارکد', (recv.tracking_missing || {}).count || 0, '']]);
  }

  function exportInventoryCSV(inv) {
    inv = inv || {};
    UI.downloadCSV(csvName('dium-inventory'),
      [['کالا', 'نوع', 'موجودی', 'قیمت خرید', 'قیمت فروش']].concat((inv.rows || []).map(function (row) {
        return [row.name, row.variant_name || '', row.stock, row.cost, row.sale];
      })));
  }

  function exportWatchlistCSV(prod) {
    prod = prod || {};
    var rows = [];
    (prod.low_stock || []).forEach(function (p) { rows.push([p.name, 'کم‌موجود', p.stock]); });
    (prod.out_of_stock || []).forEach(function (p) { rows.push([p.name, 'ناموجود', p.stock]); });
    (prod.slow || []).forEach(function (p) { rows.push([p.name, 'کم‌فروش', p.stock]); });
    UI.downloadCSV(csvName('dium-stock-watchlist'), [['کالا', 'وضعیت', 'موجودی']].concat(rows));
  }

  /* ------------------------------------------------------------- settings */

  function buildSettingsBody() {
    var body = E('div', { class: 'modal-body settings-body' });
    var s = S.settings || App.settings || DB.DEFAULTS;

    /* pricing */
    var postFee = input({ value: plain(s.post_fee), inputmode: 'numeric', dir: 'ltr' });
    var mult = input({ value: String(s.snapp_multiplier), inputmode: 'decimal', dir: 'ltr' });
    var step = input({ value: String(s.rounding_step), inputmode: 'numeric', dir: 'ltr' });
    var low = input({ value: String(s.low_stock_threshold), inputmode: 'numeric', dir: 'ltr' });
    var neg = E('input', { type: 'checkbox', checked: !!s.allow_negative_stock });
    var pricing = miniSection('قیمت‌گذاری و انبار', [
      E('div', { class: 'grid two' },
        field('هزینه پست (تومان)', postFee),
        field('ضریب اسنپ‌پی', mult)),
      E('div', { class: 'grid two' },
        field('گام گرد کردن', step),
        field('حد هشدار موجودی', low)),
      E('label', { class: 'check' }, neg, 'اجازه فروش با موجودی منفی'),
      addBtn('ذخیره تنظیمات', '', 'small primary', function (e) {
        UI.withBusy(e.currentTarget, async function () {
          await DB.setSetting('post_fee', UI.parseInt10(postFee.value) || 0);
          await DB.setSetting('snapp_multiplier', String(Number(mult.value) || 1.15));
          await DB.setSetting('rounding_step', UI.parseInt10(step.value) || 5000);
          await DB.setSetting('low_stock_threshold', UI.parseInt10(low.value) || 0);
          await DB.setSetting('allow_negative_stock', neg.checked ? '1' : '0');
          S.settings = await DB.loadSettings(); App.settings = S.settings;
          UI.toast('تنظیمات ذخیره شد', 'ok');
        });
      })
    ]);

    /* expense categories */
    var cats = E('textarea', { rows: 2 });
    cats.value = (s.expense_categories || []).join('، ');
    var catBox = miniSection('دسته‌های هزینه', [
      cats,
      E('p', { class: 'hint', text: 'دسته‌ها را با ویرگول جدا کنید.' }),
      addBtn('ذخیره دسته‌ها', '', 'small primary', function (e) {
        UI.withBusy(e.currentTarget, async function () {
          var arr = cats.value.split(/[،,]/).map(function (x) { return x.trim(); }).filter(Boolean);
          if (!arr.length) throw new Error('حداقل یک دسته وارد کنید');
          await DB.setSetting('expense_categories', JSON.stringify(arr));
          S.settings = await DB.loadSettings(); App.settings = S.settings;
          UI.toast('دسته‌ها ذخیره شد', 'ok');
        });
      })
    ]);

    /* telegram */
    var tgStatus = E('p', { class: 'muted', text: 'وضعیت در حال بررسی…' });
    var tgConnected = false;
    var linkBox = E('div', { class: 'copy-box', hidden: true });
    var paused = E('input', { type: 'checkbox', checked: !!s.telegram_paused });

    var tg = miniSection('اعلان تلگرام', [
      tgStatus,
      E('div', { class: 'row wrap' },
        addBtn('اتصال تلگرام', '', 'small primary', async function (e) {
          return UI.withBusy(e.currentTarget, async function () {
            var token = await DB.createTelegramLink();
            var bot = (typeof CONFIG !== 'undefined' && CONFIG.telegramBotUsername) || '';
            var url = 'https://t.me/' + bot + '?start=' + token;
            linkBox.hidden = false;
            clear(linkBox);
            linkBox.appendChild(E('p', { class: 'hint', text: 'لینک را باز کنید و در تلگرام Start را بزنید (۱۵ دقیقه اعتبار).' }));
            linkBox.appendChild(E('input', { value: url, readonly: true, dir: 'ltr' }));
            linkBox.appendChild(addBtn('کپی لینک', '', 'tiny', function () { copyText(url); }));
            linkBox.appendChild(addBtn('باز کردن تلگرام', '', 'tiny primary', function () {
              window.open(url, '_blank', 'noopener');
            }));
          });
        }),
        addBtn('بررسی وضعیت', '', 'small ghost', function (e) {
          return UI.withBusy(e.currentTarget, function () { return loadNotifyStatus(); });
        }),
        addBtn('قطع اتصال', '', 'small danger-outline', function (e) {
          UI.confirm('اتصال تلگرام قطع شود؟').then(function (yes) {
            if (!yes) return;
            DB.disconnectTelegram().then(function () { UI.toast('قطع شد', 'ok'); loadNotifyStatus(); })
              .catch(function (err) { UI.toast(UI.errMessage(err), 'err'); });
          });
        }),
        addBtn('اعلان آزمایشی', '', 'small ghost', function (e) {
          return UI.withBusy(e.currentTarget, function () {
            return DB.testNotify().then(function () { UI.toast('اعلان آزمایشی ارسال شد', 'ok'); })
              .catch(function (err) { UI.toast(UI.errMessage(err), 'err'); });
          });
        })),
      linkBox,
      E('label', { class: 'check' }, paused, 'توقف اعلان‌های تلگرام'),
      addBtn('ذخیره توقف', '', 'tiny ghost', function () {
        DB.setSetting('telegram_paused', paused.checked ? '1' : '0').then(function () {
          UI.toast('ذخیره شد', 'ok');
        }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
      })
    ]);

    function loadNotifyStatus() {
      tgStatus.textContent = 'در حال بررسی…';
      return DB.notificationStatus().then(function (st) {
        tgConnected = !!(st && st.telegram_connected);
        tgStatus.textContent = tgConnected ? 'متصل است' : 'متصل نیست';
        tgStatus.className = tgConnected ? 'ok-text' : 'muted';
        pushStatus.textContent = (st && st.push_devices ? 'فعال روی ' + fa(st.push_devices) + ' دستگاه' : 'فعال نیست');
      }).catch(function (e) {
        tgStatus.textContent = UI.errMessage(e);
        tgStatus.className = 'form-error';
        return null;
      });
    }

    /* push */
    var pushStatus = E('span', { class: 'muted', text: 'در حال بررسی…' });
    var pushBox = miniSection('اعلان مرورگر (Push)', [
      E('p', {}, 'وضعیت: ', pushStatus),
      E('p', { class: 'hint', text: 'برای دریافت اعلان روی همین دستگاه فعال کنید. اجازه مرورگر لازم است.' }),
      E('div', { class: 'row wrap' },
        addBtn('فعال‌سازی', '', 'small primary', function (e) {
          return UI.withBusy(e.currentTarget, async function () {
            var r = await DB.enablePush();
            if (r.permission !== 'granted') throw new Error('اجازه اعلان داده نشد');
            UI.toast('اعلان مرورگر فعال شد', 'ok');
            await loadNotifyStatus();
          });
        }),
        addBtn('غیرفعال‌سازی', '', 'small danger-outline', function (e) {
          return UI.withBusy(e.currentTarget, function () {
            return DB.disablePush().then(function () { UI.toast('غیرفعال شد', 'ok'); return loadNotifyStatus(); });
          });
        }))
    ]);

    /* theme + tracking */
    var theme = UI.theme.current();
    var themeButtons = {};
    function markTheme(choice) {
      Object.keys(themeButtons).forEach(function (k) {
        themeButtons[k].classList.toggle('active', k === choice);
      });
    }
    function chooseTheme(choice) {
      try {
        if (choice === 'system') {
          localStorage.removeItem('dium-theme');
          localStorage.removeItem('delsana-theme');
          UI.theme.set(UI.theme.system());
        } else {
          localStorage.setItem('dium-theme', choice);
          UI.theme.set(choice);
        }
      } catch (err) { /* private mode */ }
      markTheme(choice);
    }
    themeButtons.light = E('button', { type: 'button', class: 'chip-filter', text: 'روشن',
      onclick: function () { chooseTheme('light'); } });
    themeButtons.dark = E('button', { type: 'button', class: 'chip-filter', text: 'تیره',
      onclick: function () { chooseTheme('dark'); } });
    themeButtons.system = E('button', { type: 'button', class: 'chip-filter', text: 'سیستم',
      onclick: function () { chooseTheme('system'); } });
    markTheme(UI.theme.stored() || 'system');
    var themeBox = miniSection('ظاهر و لینک پیگیری', [
      E('div', { class: 'range-btns' },
        themeButtons.light, themeButtons.dark, themeButtons.system),
      E('p', { class: 'hint', text: 'لینک عمومی پیگیری سفارش را برای مشتری بفرستید:' }),
      trackingLinkBox()
    ]);

    /* audit */
    var auditBox = miniSection('سابقه تغییرات', [
      addBtn('بارگذاری سابقه', '', 'small ghost', function (e) {
        var row = e.currentTarget.parentNode;
        return UI.withBusy(e.currentTarget, async function () {
          var rows = await DB.audit(100);
          var list = E('div', { class: 'audit-list' });
          if (!rows.length) list.appendChild(E('p', { class: 'muted', text: 'سابقه‌ای نیست' }));
          rows.forEach(function (a) {
            var canRestore = a.entity === 'order' && a.action === 'delete';
            list.appendChild(E('div', { class: 'audit-row' },
              E('div', { class: 'grow' },
                E('strong', { text: (a.action || '') + ' · ' + (a.entity || '') }),
                E('span', { class: 'muted tiny', text: dateTime(a.at) + (a.entity_id ? ' · ' + a.entity_id : '') })),
              canRestore ? addBtn('بازگردانی', '', 'tiny primary', function (ev) {
                return UI.withBusy(ev.currentTarget, async function () {
                  await DB.restoreOrder(a.id);
                  UI.toast('سفارش بازگردانی شد', 'ok');
                  await reloadOrders();
                  show(S.view === 'accounting' ? 'accounting' : S.view);
                });
              }) : null));
          });
          row.appendChild(list);
        });
      })
    ]);

    /* account + reset */
    var softUrl = location.origin + location.pathname.replace(/index\.html?$/i, 'README.md');
    var account = miniSection('حساب و بازنشانی', [
      E('p', { class: 'muted', text: 'کاربر: ' + (App.user && App.user.email ? App.user.email : '—') }),
      E('p', { class: 'hint', text: 'برای بازنشانی کامل داده‌های کسب‌وکار، soft-reset.sql را در SQL Editor اجرا کنید. کاربران و تنظیمات اتصال باقی می‌مانند.' }),
      E('div', { class: 'row wrap' },
        addBtn('راهنمای بازنشانی', '', 'small ghost', function () { window.open(softUrl, '_blank'); }),
        addBtn('خروج از حساب', '', 'small danger-outline', function () {
          UI.confirm('از حساب خارج شوید؟').then(function (yes) { if (yes) DB.signOut().then(function () { location.reload(); }); });
        }))
    ]);

    body.appendChild(pricing);
    body.appendChild(catBox);
    body.appendChild(tg);
    body.appendChild(pushBox);
    body.appendChild(themeBox);
    body.appendChild(auditBox);
    body.appendChild(account);

    return { body: body, refresh: loadNotifyStatus };
  }

  RENDER.settings = function (host) {
    clear(host);
    host.appendChild(viewHead('تنظیمات', 'قیمت‌ها، اعلان‌ها، ظاهر و سابقه تغییرات'));
    var built = buildSettingsBody();
    built.body.classList.remove('modal-body');
    host.appendChild(built.body);
    built.refresh();
  };

  function openSettings() {
    var built = buildSettingsBody();
    sheet({
      title: 'تنظیمات', cls: 'wide', body: built.body,
      actions: [{ label: 'بستن', value: null }]
    });
    built.refresh();
  }

  function miniSection(title, children) {
    return E('section', { class: 'settings-section' },
      E('h3', { text: title }), children);
  }

  function trackingLinkBox() {
    var base = location.origin + location.pathname.replace(/index\.html?$/i, '');
    if (!/\/$/.test(base)) base += '/';
    var url = base + 'track.html';
    return E('div', { class: 'copy-box' },
      E('input', { value: url, readonly: true, dir: 'ltr' }),
      addBtn('کپی', '', 'tiny', function () { copyText(url); }));
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { UI.toast('کپی شد', 'ok'); })
        .catch(function () { UI.toast('کپی نشد؛ دستی انتخاب کنید', 'warn'); });
    } else {
      UI.toast('کپی در این مرورگر پشتیبانی نمی‌شود', 'warn');
    }
  }

  root.Screens = {
    state: S,
    init: async function () {
      S.settings = App.settings;
      if (!S.draft) resetDraft();
      await loadCore();
      show((location.hash || '#products').slice(1));
    },
    show: show,
    refresh: refresh,
    reloadCatalog: reloadCatalog,
    reloadOrders: reloadOrders,
    revealOrder: revealOrder,
    openSettings: function () { openSettings(); },
    resetDraft: function () { resetDraft(); }
  };

  function resetDraft() {
    S.draft = {
      customer: '', phone: '', address: '', postal_code: '',
      shipping_method: 'post', payment_method: 'cash', shipping_payment_method: 'cash',
      discount: '', cash_part: '', snapp_part: '', note: '', snapp_multiplier: ''
    };
  }

})(window);

