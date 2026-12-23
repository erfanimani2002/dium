/* screens.js — the six tabs, redesigned. Every money preview comes from
   calc.js; every write goes through DB (security-definer RPCs). The screen
   layer invents no price, stock number or status transition; it only presents
   data from the frozen db.js/calc.js contracts. */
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
    productsFilter: { q: '', kind: 'all', sort: 'default', brand: 'all' },
    inventoryFilter: { q: '', kind: 'all' },
    inventoryTab: 'list',
    inventoryGroup: true,
    inventoryDirty: 0,
    stocktakeBrand: 'all',
    neworderBrand: 'all',
    brands: [],
    phantomReady: true,
    selected: {},
    report: null,
    reportKey: 'month',
    reportFrom: '',
    reportTo: '',
    expenses: [],
    expandedVariant: null
  };

  var scrollSeq = 0;

  /* ------------------------------------------------------------- helpers */
  function clear(n) { n.innerHTML = ''; return n; }
  function money(n) { return UI.money(n); }
  function plain(n) { return UI.fmtMoney(n); }
  function fa(v) { return UI.toFaDigits(String(v == null ? '' : v)); }
  function date(iso) { return iso ? UI.fmtDate(iso) : '—'; }
  function dateTime(iso) { return iso ? UI.fmtDateTime(iso) : '—'; }
  function pct(v) { return fa(Math.round(Number(v) || 0)) + '٪'; }
  function debounce(fn, ms) { return UI.debounce(fn, ms); }

  function btn(label, opts) {
    opts = opts || {};
    var b = E('button', { type: 'button', class: 'btn ' + (opts.cls || ''), title: opts.title || '' });
    if (opts.icon) b.appendChild(UI.icon(opts.icon, { size: opts.iconSize || 18 }));
    if (label) b.appendChild(E('span', { text: label }));
    if (opts.onClick) b.addEventListener('click', opts.onClick);
    b.disabled = !!opts.disabled;
    return b;
  }
  function iconBtn(name, label, cls, onClick) { return btn('', { icon: name, cls: 'btn--icon ' + (cls || ''), title: label, onClick: onClick }); }
  function pageTitle(title, lede, actions) {
    return E('div', { class: 'cluster cluster--between', style: 'gap:12px' },
      E('div', { style: 'min-width:0' }, E('h1', { class: 'page-title', text: title }), lede ? E('p', { class: 'page-lede', text: lede }) : null),
      actions ? E('div', { class: 'cluster' }, actions) : null);
  }
  function card(children, cls) { return E('section', { class: 'card card--pad stack ' + (cls || '') }, children); }
  function statCell(label, value, cls) {
    return E('div', { class: 'money-cell ' + (cls || '') }, E('span', { text: label }), E('span', { class: 'money-cell__value num', text: value }));
  }
  function tile(label, value, delta, spark) {
    return E('div', { class: 'tile-kpi' },
      E('span', { class: 'tile-kpi__label', text: label }),
      E('span', { class: 'tile-kpi__value', text: value }),
      delta ? E('span', { class: 'tile-kpi__delta tile-kpi__delta--' + delta.dir }, delta.text) : null,
      spark || null);
  }
  function input(attrs) { return E('input', Object.assign({ class: 'field__input' }, attrs || {})); }
  function select(options, value) {
    var s = E('select', { class: 'select' });
    options.forEach(function (o) { s.appendChild(E('option', { value: o.value, text: o.label, selected: String(o.value) === String(value) })); });
    s.value = value;
    return s;
  }
  function searchInput(placeholder, value) {
    var wrap = E('div', { class: 'search' });
    wrap.appendChild(E('span', { class: 'search__icon', html: UI.iconHtml('search', { size: 20 }) }));
    var i = E('input', { class: 'field__input search__input', type: 'search', placeholder: placeholder, value: value || '' });
    wrap.appendChild(i);
    wrap.input = i;
    return wrap;
  }
  function thumb(path, name, size) {
    var s = (size || 48) + 'px';
    if (path) return E('img', { class: 'thumb', src: DB.photoUrl(path), alt: '', loading: 'lazy', style: 'width:' + s + ';height:' + s });
    return E('span', { class: 'thumb thumb--placeholder', style: 'width:' + s + ';height:' + s, text: (name || '?').trim().charAt(0) || '?' });
  }
  function chipRow(items) { return E('span', { class: 'cluster', style: 'gap:4px' }, items); }

  function productById(id) { return S.catalog.filter(function (p) { return p.id === id; })[0] || null; }
  function variantById(p, id) { return p && id ? (p.variants || []).filter(function (v) { return v.id === id; })[0] || null : null; }
  function activeVariants(p) { return (p.variants || []).filter(function (v) { return !v.archived; }); }
  function hasVariants(p) { return (p.variants || []).length > 0; }
  function stockOf(p, v) { return v ? Number(v.stock) || 0 : Number(p.stock) || 0; }
  function phantomOf(p, v) { return v ? Number(v.phantom_stock) || 0 : (p ? Number(p.phantom_stock) || 0 : 0); }
  function lowThreshold() { return Number((S.settings && S.settings.low_stock_threshold) || 3); }
  function setPhantomReady(list) {
    S.phantomReady = list && list.length
      ? Object.prototype.hasOwnProperty.call(list[0], 'phantom_stock')
      : true;
  }
  function backorderItemsOf(o) {
    return ((o && o.items) || []).filter(function (i) { return Number(i && i.backorder_qty) > 0; });
  }
  function backorderQtyOf(o) {
    return backorderItemsOf(o).reduce(function (sum, i) { return sum + (Number(i.backorder_qty) || 0); }, 0);
  }
  function backorderBadge(o) {
    var qty = backorderQtyOf(o);
    if (!qty) return null;
    return E('span', { class: 'pill pill--warn', text: 'شامل کالای پیش‌فروش / موجود نیست در انبار (' + fa(qty) + ' عدد)' });
  }
  function backorderLineText(i) {
    return Brands.itemLabel(i) + (i.variant_name ? ' / ' + i.variant_name : '') + ' — ' + fa(i.backorder_qty) + ' عدد';
  }
  function productLabel(p, v) { return Brands.displayName(p.name, brandNameOf(p)) + (v && v.name ? ' / ' + v.name : ''); }
  function productStatus(p) {
    if (p.archived) return { label: 'آرشیو', cls: 'pill--archive' };
    if (p.manual_unavailable) return { label: 'ناموجود دستی', cls: 'pill--off' };
    if (Calc.productAvailable(p, p.variants)) return { label: 'موجود', cls: 'pill--on' };
    return { label: 'ناموجود', cls: 'pill--off' };
  }
  function confirmAsync(title, msg, opts) { return UI.confirm(msg, Object.assign({ title: title }, opts || {})); }
  function runAction(fn, after) {
    return Promise.resolve().then(fn).then(function (r) { if (after) return after(); return r; })
      .catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
  }

  /* ------------------------------------------------------------- loading */
  async function loadCore() {
    var res = await Promise.all([
      DB.catalog(), DB.orders(800), DB.returns(),
      DB.customers(S.customersSort).catch(function () { return []; }),
      DB.brands().catch(function () { return []; })
    ]);
    S.catalog = res[0]; S.orders = res[1]; S.returns = res[2]; S.customers = res[3] || [];
    S.brands = res[4] || [];
    setPhantomReady(S.catalog);
    attachBrands();
    S.loadedAt = Date.now();
    syncBadges();
    return S;
  }
  async function reloadCatalog() {
    var res = await Promise.all([DB.catalog(), DB.brands().catch(function () { return S.brands; })]);
    S.catalog = res[0];
    S.brands = res[1] || [];
    setPhantomReady(S.catalog);
    attachBrands();
    syncBadges();
  }
  async function reloadOrders() {
    var res = await Promise.all([DB.orders(800), DB.returns(), DB.customers(S.customersSort).catch(function () { return S.customers; })]);
    S.orders = res[0]; S.returns = res[1]; S.customers = res[2] || [];
    syncBadges();
  }
  /* product.brand is the resolved brand row (or null) for the views */
  function attachBrands() {
    var byId = {};
    (S.brands || []).forEach(function (b) { byId[b.id] = b; });
    (S.catalog || []).forEach(function (p) {
      p.brand_id = p.brand_id || null;
      p.brand = p.brand_id ? (byId[p.brand_id] || null) : null;
    });
  }
  function activeBrands() { return (S.brands || []).filter(function (b) { return !b.archived; }); }
  function brandById(id) { return (S.brands || []).filter(function (b) { return b.id === id; })[0] || null; }
  function brandNameOf(p) { var b = p && p.brand; return b ? b.name : ''; }
  function productDisplayName(p) { return Brands.displayName(p && p.name, brandNameOf(p)); }
  function brandCounts() {
    var counts = {};
    (S.catalog || []).forEach(function (p) {
      var key = p.brand_id || 'none';
      counts[key] = (counts[key] || 0) + 1;
    });
    return counts;
  }
  function syncBadges() {
    var pinned = S.orders.filter(function (o) { return o.pinned && o.status !== 'cancelled'; }).length;
    var pb = document.getElementById('badge-pinned');
    if (pb) { pb.hidden = pinned === 0; pb.textContent = fa(pinned); }
    var low = 0;
    S.catalog.forEach(function (p) {
      if (p.archived) return;
      if (hasVariants(p)) activeVariants(p).forEach(function (v) { if (Number(v.stock) <= lowThreshold()) low++; });
      else if (Number(p.stock) <= lowThreshold()) low++;
    });
    var lb = document.getElementById('badge-low');
    if (lb) { lb.hidden = low === 0; lb.textContent = fa(low); }
  }
  function returnsFor(orderId) { return S.returns.filter(function (r) { return r.order_id === orderId && !r.voided; }); }
  function refundOf(orderId) { return returnsFor(orderId).reduce(function (n, r) { return n + Number(r.refund_amount || 0); }, 0); }

  /* ---------------------------------------------------------- navigation */
  var RENDER = {};
  function show(view, opts) {
    if (!(opts && opts.force) && S.inventoryDirty > 0) {
      if (S._inventoryGuard) return;
      S._inventoryGuard = true;
      UI.confirm('تغییرات ذخیره‌نشده انبار از بین می‌رود. خارج شوید؟', {
        title: 'تغییرات ذخیره‌نشده',
        okLabel: 'خروج بدون ذخیره',
        cancelLabel: 'بمانم',
        danger: true
      }).then(function (yes) {
        S._inventoryGuard = false;
        if (!yes) return;
        if (S.inventoryDiscard) S.inventoryDiscard();
        S.inventoryDirty = 0;
        show(view, Object.assign({}, opts || {}, { force: true }));
      });
      return;
    }
    var seq = ++scrollSeq;
    if (view === 'customers') { S.ordersTab = 'customers'; view = 'orders'; }
    if (!RENDER[view]) view = 'products';
    S.view = view;
    UI.qsa('.view').forEach(function (n) { n.hidden = true; });
    var host = document.getElementById('view-' + view);
    if (!host) return;
    host.hidden = false;
    var paint = function () { RENDER[view](host); };
    if (document.startViewTransition && !UI.reducedMotion() && !(opts && opts.transition === false)) {
      try {
        var vt = document.startViewTransition(paint);
        if (vt) ['ready', 'updateCallbackDone', 'finished'].forEach(function (k) { if (vt[k] && vt[k].catch) vt[k].catch(function () {}); });
      } catch (e) { paint(); }
    } else paint();
    if (window.App && App.setActive) App.setActive(view);
    try { history.replaceState(null, '', '#' + view); } catch (e) {}
    if (!opts || !opts.keepScroll) {
      window.scrollTo({ top: 0, behavior: 'auto' });
      if (window.requestAnimationFrame) window.requestAnimationFrame(function () { if (seq === scrollSeq) window.scrollTo(0, 0); });
    }
  }
  function revealOrder(id) {
    if (!id) return;
    S.ordersTab = 'orders';
    if (S.orders.some(function (o) { return o.id === id; })) S.ordersFilter = { q: '', status: '', method: '', from: '', to: '', pinned: false };
    show('orders', { keepScroll: true });
    var attempt = 0;
    (function tick() {
      var card = document.querySelector('[data-order-id="' + id + '"]');
      if (card) {
        try { card.scrollIntoView({ block: 'center', behavior: 'auto' }); } catch (e) {}
        card.style.transition = 'box-shadow .3s';
        card.style.boxShadow = '0 0 0 3px var(--accent)';
        setTimeout(function () { card.style.boxShadow = ''; }, 3000);
        return;
      }
      if (++attempt > 40) return;
      setTimeout(tick, 250);
    })();
  }
  async function refresh(opts) {
    opts = opts || {};
    try { await loadCore(); if (opts.toast) UI.toast('به‌روز شد', 'ok'); if (!opts.silent) show(S.view); }
    catch (e) { UI.toast(UI.errMessage(e), 'err'); }
  }

  /* ============================================================ PRODUCTS */
  RENDER.products = function (host) {
    clear(host);
    var f = S.productsFilter;
    var search = searchInput('جستجوی نام یا برند…', f.q);
    var grid = E('div', { class: 'grid grid--auto' });

    var kindChips = E('div', { class: 'cluster' });
    [['all', 'همه'], ['available', 'موجود'], ['unavailable', 'ناموجود'], ['archived', 'آرشیو']].forEach(function (pair) {
      var b = E('button', { type: 'button', class: 'chip chip--filter' + (f.kind === pair[0] ? ' is-active' : ''), text: pair[1] });
      b.addEventListener('click', function () { f.kind = pair[0]; UI.qsa('button', kindChips).forEach(function (x) { x.classList.remove('is-active'); }); b.classList.add('is-active'); paint(); });
      kindChips.appendChild(b);
    });

    /* Brand filter: a horizontal chip rail, «بدون برند» always last. */
    var brandChips = E('div', { class: 'chips-scroll', role: 'group', 'aria-label': 'فیلتر برند' });
    function brandChip(value, label, count) {
      var active = f.brand === value;
      var b = E('button', {
        type: 'button',
        class: 'chip chip--filter' + (active ? ' is-active' : ''),
        'aria-pressed': active ? 'true' : 'false'
      }, E('span', { text: label }), count != null ? E('span', { class: 'chip__count', text: fa(count) }) : null);
      b.addEventListener('click', function () {
        f.brand = value;
        UI.qsa('button', brandChips).forEach(function (x) {
          x.classList.remove('is-active');
          x.setAttribute('aria-pressed', 'false');
        });
        b.classList.add('is-active');
        b.setAttribute('aria-pressed', 'true');
        paint();
      });
      return b;
    }
    function paintBrandChips() {
      clear(brandChips);
      var counts = brandCounts();
      brandChips.appendChild(brandChip('all', 'همه برندها', (S.catalog || []).length));
      activeBrands().forEach(function (br) {
        brandChips.appendChild(brandChip(br.id, br.name, counts[br.id] || 0));
      });
      brandChips.appendChild(brandChip('none', 'بدون برند', counts.none || 0));
    }

    var sort = select([
      { value: 'default', label: 'ترتیب پیش‌فرض' },
      { value: 'brand', label: 'برند' },
      { value: 'name', label: 'نام' },
      { value: 'price', label: 'قیمت' }
    ], f.sort);
    sort.addEventListener('change', function () { f.sort = sort.value; paint(); });

    function matches(p) {
      if (f.brand === 'none' && p.brand_id) return false;
      if (f.brand !== 'all' && f.brand !== 'none' && p.brand_id !== f.brand) return false;
      if (f.kind === 'archived' && !p.archived) return false;
      if (f.kind !== 'archived' && f.kind !== 'all' && p.archived) return false;
      if (f.kind === 'available' && !Calc.productAvailable(p, p.variants)) return false;
      if (f.kind === 'unavailable' && Calc.productAvailable(p, p.variants)) return false;
      if (f.q) {
        var q = f.q.trim().toLowerCase();
        var hay = p.name + ' ' + brandNameOf(p) + ' ' + (p.variants || []).map(function (v) { return v.name; }).join(' ');
        if (hay.toLowerCase().indexOf(q) === -1) return false;
      }
      return true;
    }
    function paint() {
      clear(grid);
      paintBrandChips();
      var list = S.catalog.filter(matches);
      if (f.sort === 'brand') {
        list = Brands.sortByBrandThenName(list, brandNameOf, function (p) { return p.name; });
      } else {
        list.sort(function (a, b) {
          if (f.sort === 'name') return Brands.compareFa(a.name, b.name);
          if (f.sort === 'price') return Number(b.sale_price) - Number(a.sale_price);
          return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || Brands.compareFa(a.name, b.name);
        });
      }
      if (!list.length) { grid.appendChild(UI.emptyState('محصولی پیدا نشد', 'فیلتر را عوض کنید یا محصول اضافه کنید.', btn('افزودن محصول', { cls: 'btn--primary', icon: 'plus', onClick: function () { openProduct(null, paint); } }))); return; }
      list.forEach(function (p) { grid.appendChild(productTile(p, paint)); });
    }
    search.input.addEventListener('input', debounce(function () { f.q = search.input.value; paint(); }, 140));
    host.appendChild(pageTitle('محصولات', 'کاتالوگ فروشگاه، برندها، قیمت‌ها و انواع', [
      btn('مدیریت برندها', { cls: 'btn--quiet btn--sm', icon: 'tag', onClick: function () { show('brands'); } }),
      btn('افزودن محصول', { cls: 'btn--primary', icon: 'plus', onClick: function () { openProduct(null, paint); } })
    ]));
    host.appendChild(E('div', { class: 'cluster', style: 'gap:8px' }, search, E('span', { class: 'grow' }), sort));
    host.appendChild(brandChips);
    host.appendChild(kindChips);
    host.appendChild(grid);
    paint();
  };

  function productTile(p, onChange) {
    var st = productStatus(p);
    var active = activeVariants(p);
    var media = E('div', { class: 'tile-product__media' }, thumb(p.photo_path, p.name, 0));
    media.querySelector('.thumb').style.width = '100%';
    media.querySelector('.thumb').style.height = '100%';
    media.querySelector('.thumb').style.borderRadius = '0';
    var brand = brandNameOf(p);
    var tile = E('article', { class: 'tile-product' }, media,
      E('div', { class: 'tile-product__body' },
        E('span', { class: 'brand-caption' + (brand ? '' : ' brand-caption--none'), text: brand || 'بدون برند' }),
        E('span', { class: 'tile-product__name', text: p.name }),
        E('span', { class: 'cluster', style: 'gap:4px' },
          E('span', { class: 'pill ' + st.cls, text: st.label }),
          active.length ? E('span', { class: 'chip', text: fa(active.length) + ' نوع' }) : null,
          E('span', { class: 'chip', text: fa(Calc.productStock(p, p.variants)) + ' موجود' }),
          Calc.productPhantomStock(p, p.variants) > 0
            ? E('span', { class: 'chip', text: 'پیش‌فروش: ' + fa(Calc.productPhantomStock(p, p.variants)) })
            : null),
        E('span', { class: 'tile-product__price', text: money(p.sale_price) })));
    tile.addEventListener('click', function () { openProductDetail(p, onChange); });
    return tile;
  }

  function openProductDetail(p, onChange) {
    var st = productStatus(p);
    var media = E('div', { style: 'border-radius:var(--r-card);overflow:hidden;background:var(--surface-inset)' }, thumb(p.photo_path, p.name, 220));
    var t = media.querySelector('.thumb'); if (t) { t.style.width = '100%'; t.style.height = '220px'; t.style.borderRadius = '0'; }
    var body = E('div', { class: 'stack' },
      E('div', { class: 'cluster' }, E('span', { class: 'pill ' + st.cls, text: st.label }),
        E('span', { class: 'chip', text: brandNameOf(p) || 'بدون برند' }),
        E('span', { class: 'chip', text: 'موجودی ' + fa(Calc.productStock(p, p.variants)) }),
        E('span', { class: 'chip', text: 'پیش‌فروش: ' + fa(Calc.productPhantomStock(p, p.variants)) }),
        E('span', { class: 'chip', text: money(p.sale_price) }),
        p.purchase_price ? E('span', { class: 'chip', text: 'خرید ' + money(p.purchase_price) }) : null),
      media,
      (p.variants || []).length ? E('div', { class: 'stack' }, E('h3', { text: 'انواع' }),
        E('div', { class: 'inset-list' }, (p.variants || []).map(function (v) {
          var r = Calc.resolvePrice(p, v);
          return E('div', { class: 'inset-row' },
            E('span', { class: 'inset-row__main' }, E('span', { class: 'inset-row__title', text: v.name + (v.archived ? ' (آرشیو)' : '') }),
              E('span', { class: 'inset-row__sub', text: 'موجودی ' + fa(v.stock) + ' · پیش‌فروش: ' + fa(v.phantom_stock || 0) + ' · ' + plain(r.sale) + ' تومان' })),
            v.sale_price != null ? E('span', { class: 'chip', text: 'قیمت اختصاصی' }) : null);
        }))) : null);
    return UI.sheet({
      title: productDisplayName(p), body: body,
      actions: [
        { label: 'بستن', value: null },
        { label: 'ویرایش', cls: 'btn--primary', onClick: function (close) { close(); openProduct(p, onChange); } },
        p.archived
          ? { label: 'بازگردانی', onClick: function (close) { toggleArchive(p, false, close, onChange); } }
          : { label: 'آرشیو', cls: 'btn--danger-quiet', onClick: function (close) { toggleArchive(p, true, close, onChange); } }
      ]
    });
  }

  function toggleArchive(p, archived, close, onChange) {
    var run = function () {
      return runAction(function () {
        return DB.saveProduct({ id: p.id, name: p.name, photo_path: p.photo_path, sale_price: p.sale_price, purchase_price: p.purchase_price, manual_unavailable: p.manual_unavailable, archived: archived, sort_order: p.sort_order });
      }, function () { if (close) close(true); UI.toast(archived ? 'محصول آرشیو شد' : 'محصول بازگردانی شد', 'ok'); reloadCatalog().then(onChange); });
    };
    if (archived) UI.confirm('محصول «' + p.name + '» آرشیو شود؟ از فروش خارج می‌شود اما تاریخچه می‌ماند.', { title: 'آرشیو محصول', danger: true, okLabel: 'آرشیو' }).then(function (yes) { if (yes) run(); });
    else run();
  }

  async function openProduct(p, onChange) {
    var isNew = !p;
    var sf = null, mediaRows = [], pcat = [], allCategories = [];
    if (!isNew) {
      try { sf = (await DB.productStorefront(p.id)) || null; } catch (e) { sf = null; }
      try { mediaRows = (await DB.productMedia(p.id)) || []; } catch (e) { mediaRows = []; }
      try { pcat = (await DB.productCategories(p.id)) || []; } catch (e) { pcat = []; }
    }
    try { allCategories = (await DB.categories()) || []; } catch (e) { allCategories = []; }
    var photo = { file: null, remove: false, preview: p && p.photo_path ? DB.photoUrl(p.photo_path) : '' };
    var productHasVariants = !!(p && (p.variants || []).length);
    var stockEditable = !p || !productHasVariants;
    var rows = (p && p.variants ? p.variants.slice() : []).map(function (v) {
      return { id: v.id, name: v.name, sale_price: v.sale_price, purchase_price: v.purchase_price, stock: Number(v.stock) || 0, phantom_stock: v.phantom_stock || 0, archived: v.archived, sort_order: v.sort_order, _new: false, _stock0: Number(v.stock) || 0 };
    });
    var name = input({ value: p ? p.name : '', placeholder: 'مثلاً کرم مرطوب‌کننده', maxlength: 160 });
    var sale = UI.moneyInput({ value: p ? plain(p.sale_price) : '', placeholder: '۶۵۰٬۰۰۰' });
    var cost = UI.moneyInput({ value: p ? plain(p.purchase_price) : '', placeholder: '۵۰۰٬۰۰۰' });
    var stock = UI.moneyInput({ value: p && !productHasVariants ? String(Number(p.stock) || 0) : '0', placeholder: '۰' });
    var phantom = S.phantomReady ? UI.moneyInput({ value: p ? String(p.phantom_stock || 0) : '0', placeholder: '۰' }) : null;
    var manual = E('input', { type: 'checkbox', checked: !!(p && p.manual_unavailable) });
    var archived = E('input', { type: 'checkbox', checked: !!(p && p.archived) });
    /* Gallery input has NO capture attribute: on phones `capture` forces the camera and hides the gallery. */
    var photoInput = E('input', { type: 'file', accept: 'image/*', hidden: true });
    var cameraInput = E('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
    var preview = thumb(photo.preview, p ? p.name : '?', 96);
    var progress = E('div', { class: 'progress', hidden: true }, E('span', { class: 'progress__fill', style: 'width:0' }));
    var variantsBox = E('div', { class: 'stack' });

    /* Brand: autocomplete over the existing brands, create inline. */
    var brandInput = input({
      value: p && p.brand ? p.brand.name : '',
      placeholder: 'بدون برند — مثلاً شارلوت',
      list: 'brand-names',
      maxlength: 80
    });
    var brandList = E('datalist', { id: 'brand-names' },
      activeBrands().map(function (b) { return E('option', { value: b.name }); }));
    var brandHint = E('p', { class: 'field__hint' });
    function brandMatch(value) {
      var key = Brands.nameKey(value);
      if (!key) return null;
      return (S.brands || []).filter(function (b) { return Brands.nameKey(b.name) === key; })[0] || null;
    }
    function refreshBrandHint() {
      var typed = brandInput.value.trim();
      if (!typed) { brandHint.textContent = 'بدون برند'; return; }
      var found = brandMatch(typed);
      if (found) brandHint.textContent = found.archived ? 'این برند بایگانی شده است' : 'برند موجود';
      else brandHint.textContent = 'برند جدید ساخته می‌شود';
    }
    async function resolveBrand(name) {
      var found = brandMatch(name);
      if (found) {
        if (found.archived) throw new Error('این برند بایگانی شده است؛ ابتدا از «مدیریت برندها» بازگردانید');
        return found.id;
      }
      var id = await DB.saveBrand(null, name.trim());
      S.brands = await DB.brands();
      attachBrands();
      return id;
    }
    var addBrandBtn = btn('افزودن برند جدید', {
      cls: 'btn--quiet btn--sm', icon: 'plus',
      onClick: function (e) {
        return UI.withBusy(e.currentTarget, async function () {
          var typed = brandInput.value.trim();
          if (!typed) { brandInput.focus(); throw new Error('نام برند را وارد کنید'); }
          var id = await resolveBrand(typed);
          var b = brandById(id);
          brandInput.value = b ? b.name : typed;
          refreshBrandHint();
          UI.toast('برند «' + brandInput.value + '» ساخته شد', 'ok');
        });
      }
    });
    brandInput.addEventListener('input', refreshBrandHint);
    brandList.hidden = true;
    refreshBrandHint();

    var pickBtn = E('div', { class: 'cluster' },
      btn('گالری', { icon: 'image', cls: 'btn--secondary btn--sm', onClick: function () { photoInput.click(); } }),
      btn('دوربین', { icon: 'camera', cls: 'btn--secondary btn--sm', onClick: function () { cameraInput.click(); } }),
      photoInput, cameraInput);
    var photoRow = E('div', { class: 'cluster', style: 'gap:12px;align-items:center' }, preview,
      E('div', { class: 'stack', style: 'gap:6px' },
        E('div', { class: 'cluster' }, pickBtn, photo.preview ? E('label', { class: 'checkbox' }, E('input', { type: 'checkbox', onchange: function (e) { photo.remove = e.target.checked; if (e.target.checked) { preview.src = ''; preview.className = 'thumb thumb--placeholder'; preview.textContent = '×'; } } }), 'حذف عکس') : null),
        progress,
        E('span', { class: 'field__hint', text: 'عکس روی گوشی فشرده می‌شود (حداکثر ۸۰۰ پیکسل، زیر ۱۵۰ کیلوبایت).' })));

    function onPhotoPicked(inp) {
      var file = inp.files && inp.files[0]; if (!file) return;
      photo.file = file; photo.remove = false;
      preview.src = URL.createObjectURL(file); preview.className = 'thumb';
      preview.style.width = '96px'; preview.style.height = '96px';
      inp.value = ''; /* allow picking the same file again */
    }
    photoInput.addEventListener('change', function () { onPhotoPicked(photoInput); });
    cameraInput.addEventListener('change', function () { onPhotoPicked(cameraInput); });

    function paintRows() {
      clear(variantsBox);
      if (!rows.length) { variantsBox.appendChild(E('p', { class: 'muted small', text: 'نوعی ثبت نشده؛ این محصول ساده است.' })); return; }
      rows.forEach(function (r, idx) {
        var saleI = UI.moneyInput({ value: r.sale_price == null ? '' : plain(r.sale_price), placeholder: 'ارث‌بری' });
        var costI = UI.moneyInput({ value: r.purchase_price == null ? '' : plain(r.purchase_price), placeholder: 'ارث‌بری' });
        var nameI = input({ value: r.name, placeholder: 'مثلاً ۳۰ میلی‌لیتر', maxlength: 80 });
        var stockI = UI.moneyInput({ value: String(r.stock || 0) });
        var phantomI = S.phantomReady ? UI.moneyInput({ value: String(r.phantom_stock || 0) }) : null;
        var arch = E('input', { type: 'checkbox', checked: !!r.archived });
        saleI.addEventListener('change', function () { r.sale_price = saleI.value.trim() === '' ? null : Calc.parseMoney(saleI.value, 'قیمت فروش'); });
        costI.addEventListener('change', function () { r.purchase_price = costI.value.trim() === '' ? null : Calc.parseMoney(costI.value, 'قیمت خرید'); });
        nameI.addEventListener('input', function () { r.name = nameI.value; });
        stockI.addEventListener('input', function () { r.stock = Math.max(0, UI.parseInt10(stockI.value) || 0); });
        if (phantomI) phantomI.addEventListener('input', function () { r.phantom_stock = Math.max(0, UI.parseInt10(phantomI.value) || 0); });
        arch.addEventListener('change', function () { r.archived = arch.checked; });
        variantsBox.appendChild(E('div', { class: 'card', style: 'padding:12px' },
          UI.field('نام نوع', nameI),
          E('div', { class: 'grid grid--3' }, UI.field('فروش', saleI), UI.field('خرید', costI),
            UI.field('موجودی', stockI),
            phantomI ? UI.field('موجودی کاذب (پیش‌فروش)', phantomI) : null),
          E('div', { class: 'cluster cluster--between' },
            E('label', { class: 'checkbox' }, arch, 'آرشیو'),
            iconBtn('close', 'حذف نوع', 'btn--danger-quiet', function () {
              if (r._new) { rows.splice(idx, 1); paintRows(); } else { r.archived = true; arch.checked = true; paintRows(); }
            }))));
      });
    }
    paintRows();

    /* -------------------------------------------------- storefront fields (Phase 2) */
    var sfVisible = E('input', { type: 'checkbox', checked: !!(sf && sf.storefront_visible) });
    var sfSlug = input({ value: sf && sf.slug ? sf.slug : '', placeholder: 'مثلاً cream-moisturizer' });
    sfSlug.setAttribute('dir', 'ltr');
    var sfShort = input({ value: sf ? sf.short_description : '', placeholder: 'یک جمله کوتاه برای کارت محصول', maxlength: 200 });
    var sfDesc = E('textarea', { class: 'field__input', rows: 3, placeholder: 'توضیح کامل محصول' });
    sfDesc.value = sf ? sf.description : '';
    var sfCompare = UI.moneyInput({ value: sf && sf.compare_at_price != null ? plain(sf.compare_at_price) : '', placeholder: 'اختیاری' });
    var sfSeoTitle = input({ value: sf ? sf.seo_title : '', maxlength: 80 });
    var sfSeoDesc = input({ value: sf ? sf.seo_description : '', maxlength: 160 });
    var detailInputs = {};
    [['shade_code', 'کد رنگ'], ['volume', 'حجم'], ['weight', 'وزن'], ['country', 'کشور سازنده'],
     ['skin_type', 'نوع پوست'], ['usage', 'کاربرد'], ['ingredients', 'ترکیبات'],
     ['how_to_use', 'روش استفاده'], ['warnings', 'هشدارها'], ['authenticity', 'اصالت کالا']].forEach(function (pair) {
      var el = (pair[0] === 'ingredients' || pair[0] === 'how_to_use' || pair[0] === 'warnings')
        ? E('textarea', { class: 'field__input', rows: 2 }) : input({});
      el.value = sf ? (sf['detail_' + pair[0]] || '') : '';
      el._label = pair[1];
      detailInputs[pair[0]] = el;
    });
    var detailBox = E('div', { class: 'stack', style: 'margin-top:8px' });
    Object.keys(detailInputs).forEach(function (k) { detailBox.appendChild(UI.field(detailInputs[k]._label, detailInputs[k])); });
    var mediaList = mediaRows.slice();
    var removedMedia = [];
    var mediaBox = E('div', { class: 'stack' });
    function paintMedia() {
      clear(mediaBox);
      if (!mediaList.length) {
        mediaBox.appendChild(E('p', { class: 'muted small', text: 'تصویری در گالری نیست؛ عکس اصلی محصول استفاده می‌شود.' }));
        return;
      }
      mediaList.forEach(function (m, i) {
        mediaBox.appendChild(E('div', { class: 'cluster cluster--between', style: 'gap:8px;align-items:center' },
          E('img', { src: m._file ? m.path : DB.mediaUrl(m.path), alt: '', width: 44, height: 44, style: 'border-radius:10px;object-fit:cover' }),
          E('span', { class: 'small', text: m.alt || (m._file ? m._file.name : String(m.path).split('/').pop()) }),
          iconBtn('close', 'حذف', 'btn--danger-quiet', function () {
            if (m.id) removedMedia.push(m.id);
            mediaList.splice(i, 1);
            paintMedia();
          })));
      });
    }
    paintMedia();
    var mediaInput = E('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    mediaInput.addEventListener('change', function () {
      Array.prototype.forEach.call(mediaInput.files || [], function (file) {
        mediaList.push({ path: URL.createObjectURL(file), _file: file, alt: '' });
      });
      mediaInput.value = '';
      paintMedia();
    });
    var catBox = E('div', { class: 'stack' });
    var catChecks = {};
    allCategories.forEach(function (c) {
      var chk = E('input', { type: 'checkbox', checked: pcat.some(function (x) { return x.category_id === c.id; }) });
      catChecks[c.id] = chk;
      catBox.appendChild(E('label', { class: 'checkbox' }, chk, c.name));
    });
    if (!allCategories.length) {
      catBox.appendChild(E('p', { class: 'field__hint', text: 'دسته‌ای ثبت نشده؛ از تنظیمات → دسته‌بندی‌های فروشگاه اضافه کنید.' }));
    }
    var primarySel = E('select', { class: 'field__input' });
    function paintPrimary() {
      clear(primarySel);
      primarySel.appendChild(E('option', { value: '', text: '—' }));
      allCategories.forEach(function (c) {
        if (catChecks[c.id] && catChecks[c.id].checked) primarySel.appendChild(E('option', { value: c.id, text: c.name }));
      });
      var cur = pcat.filter(function (x) { return x.is_primary; })[0];
      if (cur) primarySel.value = cur.category_id;
    }
    Object.keys(catChecks).forEach(function (id) { catChecks[id].addEventListener('change', paintPrimary); });
    paintPrimary();
    function slugify(s) {
      return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
    }

    var body = E('div', { class: 'stack' },
      photoRow,
      UI.field('نام محصول', name, 'نام را بدون برند وارد کنید؛ برند فیلد بعدی است.'),
      UI.field('برند', E('div', { class: 'stack', style: 'gap:6px' },
        brandInput,
        E('div', { class: 'cluster' }, addBrandBtn),
        brandHint)),
      brandList,
      E('div', { class: 'grid grid--2' }, UI.field('قیمت فروش (تومان)', sale), UI.field('قیمت خرید (تومان)', cost)),
      E('div', { class: 'grid grid--2' },
        isNew ? UI.field('موجودی اولیه (محصول ساده)', stock, 'اگر نوع اضافه می‌کنید، موجودی را در هر نوع وارد کنید.')
          : stockEditable
            ? UI.field('موجودی', stock, 'تغییر موجودی محصول ساده به‌صورت یک حرکت «اصلاح موجودی» ثبت می‌شود.')
            : UI.field('موجودی فعلی', E('input', { class: 'field__input', value: fa(Calc.productStock(p, p.variants)) + ' عدد', disabled: true })),
        E('div', { class: 'stack', style: 'gap:6px' }, E('span', { class: 'field__label', text: 'وضعیت' }),
          E('label', { class: 'checkbox' }, manual, 'ناموجود دستی'),
          E('label', { class: 'checkbox' }, archived, 'آرشیو')),
        phantom ? UI.field('موجودی کاذب (پیش‌فروش)', phantom, 'برای فروش بیشتر از موجودی واقعی؛ در محصول نوع‌دار، این مقدار را در هر نوع وارد کنید.') : null),
      phantom ? E('p', { class: 'field__hint', text: 'موجودی کاذب (پیش‌فروش) از موجودی واقعی جداست و هرگز به آن اضافه نمی‌شود؛ فقط به مشتری اجازه می‌دهد کالا را پیش‌فروش سفارش دهد و مشتری پیش از پرداخت مطلع می‌شود. پس از رسیدن موجودی واقعی، «موجودی» را افزایش و «موجودی کاذب» را کاهش دهید.' }) : null,
      E('div', { class: 'cluster cluster--between' }, E('h3', { text: 'انواع محصول' }),
        btn('افزودن نوع', { icon: 'plus', cls: 'btn--sm btn--secondary', onClick: function () { rows.push({ id: null, name: '', sale_price: null, purchase_price: null, stock: 0, phantom_stock: 0, archived: false, sort_order: rows.length, _new: true }); paintRows(); } })),
      variantsBox,
      E('p', { class: 'field__hint', text: 'قیمت خالی در هر نوع یعنی همان قیمت محصول. موجودی محصول نوع‌دار از جمع انواع فعال می‌آید.' }),
      E('div', { class: 'card', style: 'padding:14px' },
        E('h3', { text: 'فروشگاه' }),
        E('label', { class: 'checkbox' }, sfVisible, 'نمایش در فروشگاه'),
        E('div', { class: 'grid grid--2' },
          UI.field('نشانی محصول (slug)', E('div', { class: 'cluster', style: 'gap:6px' }, sfSlug,
            btn('ساخت از نام', { cls: 'btn--quiet btn--sm', onClick: function () {
              var s = slugify(name.value);
              sfSlug.value = s || ('product-' + Date.now().toString(36));
            } }))),
          UI.field('قیمت قبل از تخفیف (تومان)', sfCompare)),
        UI.field('توضیح کوتاه (کارت)', sfShort),
        UI.field('توضیح کامل', sfDesc),
        E('details', { class: 'card', style: 'padding:10px' },
          E('summary', { text: 'اطلاعات تکمیلی محصول' }),
          detailBox),
        E('div', { class: 'grid grid--2' }, UI.field('عنوان سئو', sfSeoTitle), UI.field('توضیح سئو', sfSeoDesc)),
        E('div', { class: 'cluster cluster--between' },
          E('h3', { text: 'گالری تصاویر' }),
          btn('افزودن تصویر', { icon: 'plus', cls: 'btn--sm btn--secondary', onClick: function () { mediaInput.click(); } })),
        mediaInput, mediaBox,
        E('h3', { text: 'دسته‌بندی‌ها' }), catBox,
        UI.field('دسته اصلی', primarySel)
      )
    );

    UI.sheet({
      title: isNew ? 'محصول جدید' : 'ویرایش محصول', body: body,
      actions: [
        { label: 'انصراف', value: null },
        { label: 'ذخیره', cls: 'btn--primary', onClick: function (close, b) {
          return UI.withBusy(b, async function () {
            var nm = name.value.trim(); if (!nm) throw new Error('نام محصول الزامی است');
            var saleVal = Calc.parseMoney(sale.value, 'قیمت فروش');
            var costVal = cost.value.trim() === '' ? 0 : Calc.parseMoney(cost.value, 'قیمت خرید');
            var validRows = rows.filter(function (r) { return r.name.trim() !== '' || r._new; });
            validRows.forEach(function (r, i) { if (!r.name.trim()) throw new Error('نام نوع ' + fa(i + 1) + ' خالی است'); });
            var simpleStock = null;
            if (validRows.length === 0) {
              simpleStock = UI.parseInt10(stock.value);
              if (simpleStock == null) throw new Error('موجودی نامعتبر است');
            }
            var path = p ? p.photo_path : '';
            if (photo.remove) path = '';
            if (photo.file) {
              progress.hidden = false;
              var fill = progress.querySelector('.progress__fill'); fill.style.width = '30%';
              path = await DB.uploadProductPhoto(photo.file);
              fill.style.width = '100%';
            }
            /* Resolve the brand before saving. An untouched existing brand is
               kept; an empty field clears it; a new name creates the brand inline. */
            var typedBrand = brandInput.value.trim();
            var plan = Brands.brandPlan({
              isNew: isNew, typed: typedBrand,
              brand_id: p ? p.brand_id : null, brand_name: brandNameOf(p)
            });
            var brandPayload = plan.resolve === undefined
              ? plan
              : { brand_id: await resolveBrand(plan.resolve), clear_brand: false };
            var productPayload = Object.assign({
              id: p ? p.id : null, name: nm, photo_path: path, sale_price: saleVal, purchase_price: costVal,
              manual_unavailable: manual.checked, archived: archived.checked, sort_order: p ? p.sort_order : 0,
              initial_stock: isNew && validRows.length === 0 ? (simpleStock || 0) : 0
            }, brandPayload);
            if (phantom) productPayload.phantom_stock = Math.max(0, UI.parseInt10(phantom.value) || 0);
            var id = await DB.saveProduct(productPayload);
            if (!isNew && stockEditable && validRows.length === 0 && simpleStock !== (Number(p.stock) || 0)) {
              await DB.adjustStock(id, null, 'adjust', simpleStock, 'ویرایش محصول');
            }
            for (var j = 0; j < validRows.length; j++) {
              var r = validRows[j];
              var variantPayload = { id: r.id, product_id: id, name: r.name.trim(), sale_price: r.sale_price, purchase_price: r.purchase_price, initial_stock: r._new ? (Number(r.stock) || 0) : 0, archived: !!r.archived, sort_order: j };
              if (S.phantomReady) variantPayload.phantom_stock = Math.max(0, Number(r.phantom_stock) || 0);
              await DB.saveVariant(variantPayload);
              if (!r._new && Number(r.stock) !== r._stock0) {
                await DB.adjustStock(id, r.id, 'adjust', Math.max(0, Number(r.stock) || 0), 'ویرایش محصول');
              }
            }
            var slugVal = sfSlug.value.trim();
            if (sfVisible.checked && !slugVal) throw new Error('برای نمایش در فروشگاه، نشانی محصول (slug) را وارد کنید');
            var sfData = {
              slug: slugVal,
              storefront_visible: sfVisible.checked,
              short_description: sfShort.value.trim(),
              description: sfDesc.value,
              seo_title: sfSeoTitle.value.trim(),
              seo_description: sfSeoDesc.value.trim(),
              compare_at_price: sfCompare.value.trim() === '' ? null : Calc.parseMoney(sfCompare.value, 'قیمت قبل از تخفیف')
            };
            Object.keys(detailInputs).forEach(function (k) { sfData['detail_' + k] = detailInputs[k].value.trim(); });
            await DB.saveProductStorefront(id, sfData);
            for (var mi = 0; mi < removedMedia.length; mi++) await DB.removeProductMedia(removedMedia[mi]);
            for (mi = 0; mi < mediaList.length; mi++) {
              var mm = mediaList[mi];
              if (mm._file) {
                var storedPath = await DB.uploadProductMedia(mm._file);
                await DB.addProductMedia(id, storedPath, 'image', mm.alt || '', mi);
              }
            }
            var catIds = allCategories.filter(function (c) { return catChecks[c.id] && catChecks[c.id].checked; }).map(function (c) { return c.id; });
            await DB.setProductCategories(id, catIds, primarySel.value || null);
            close(true);
            UI.toast(isNew ? 'محصول اضافه شد' : 'محصول ذخیره شد', 'ok');
            await reloadCatalog();
            if (onChange) onChange(); else show(S.view);
          });
        } }
      ]
    });
  }

  /* ============================================================ INVENTORY */
  RENDER.inventory = function (host) {
    clear(host);
    host.appendChild(pageTitle('انبار', 'موجودی، قیمت خرید و فروش، انبارگردانی', [
      btn('انبارگردانی', { cls: 'btn--primary', icon: 'box', onClick: function () { openStocktake(S.inventoryTab === 'stocktake' ? function () { show('inventory'); } : function () { show('inventory'); }); } }),
      btn('تاریخچه کل', { cls: 'btn--secondary', icon: 'history', onClick: function () { openHistory(null, null); } })
    ]));
    var seg = UI.segmented([{ value: 'list', label: 'لیست' }, { value: 'history', label: 'تاریخچه حرکت' }, { value: 'stocktake', label: 'انبارگردانی' }], S.inventoryTab, function (v) {
      S.inventoryTab = v;
      if (v === 'stocktake') { openStocktake(function () { S.inventoryTab = 'list'; show('inventory'); }); return; }
      show('inventory');
    }, { label: 'بخش انبار' });
    host.appendChild(E('div', { class: 'cluster' }, seg));
    if (S.inventoryTab === 'history') { renderInventoryHistory(host); return; }
    inventoryList(host);
  };

  function inventoryKey(p, v) { return Inventory.rowKey(p.id, v ? v.id : null); }

  function inventoryModelRows() {
    var out = [];
    S.catalog.forEach(function (p) {
      var brand = brandNameOf(p);
      if (hasVariants(p)) {
        (p.variants || []).forEach(function (v) {
          var resolved = Calc.resolvePrice(p, v);
          out.push({
            key: inventoryKey(p, v), p: p, v: v,
            product_id: p.id, variant_id: v.id,
            brandId: p.brand_id || '', brand: brand,
            stock: Number(v.stock) || 0, phantom: Number(v.phantom_stock) || 0,
            sale_price: v.sale_price == null ? null : Number(v.sale_price),
            purchase_price: v.purchase_price == null ? null : Number(v.purchase_price),
            effective_sale: Number(resolved.sale) || 0, effective_cost: Number(resolved.cost) || 0,
            archived: !!(v.archived || p.archived)
          });
        });
      } else {
        var resolved = Calc.resolvePrice(p, null);
        out.push({
          key: inventoryKey(p, null), p: p, v: null,
          product_id: p.id, variant_id: null,
          brandId: p.brand_id || '', brand: brand,
          stock: Number(p.stock) || 0, phantom: Number(p.phantom_stock) || 0,
          sale_price: p.sale_price == null ? null : Number(p.sale_price),
          purchase_price: p.purchase_price == null ? null : Number(p.purchase_price),
          effective_sale: Number(resolved.sale) || 0, effective_cost: Number(resolved.cost) || 0,
          archived: !!p.archived
        });
      }
    });
    return out;
  }

  function inventoryFilterRows(rows) {
    var f = S.inventoryFilter;
    return rows.filter(function (r) {
      if (f.kind === 'archived') { if (!r.archived) return false; }
      else if (r.archived) return false;
      if (f.kind === 'low') { if (!(r.stock > 0 && r.stock <= lowThreshold())) return false; }
      if (f.kind === 'out') { if (!(r.stock <= 0)) return false; }
      if (f.q && !Inventory.matches(r.p.name + ' ' + r.brand + ' ' + (r.v ? r.v.name : ''), f.q)) return false;
      return true;
    });
  }

  function inventoryTotals(rows) {
    var t = { units: 0, cost: 0, retail: 0 };
    (rows || []).forEach(function (r) {
      if (r.archived) return;
      t.units += Number(r.stock) || 0;
      t.cost += (Number(r.stock) || 0) * (Number(r.effective_cost) || 0);
      t.retail += (Number(r.stock) || 0) * (Number(r.effective_sale) || 0);
    });
    return t;
  }

  function inventoryList(host) {
    var f = S.inventoryFilter;
    var search = searchInput('جستجوی محصول، برند یا نوع… (چند کلمه، هر ترتیبی)', f.q);
    var chips = E('div', { class: 'cluster inv-chips' });
    [['all', 'همه'], ['low', 'کم‌موجود'], ['out', 'ناموجود'], ['archived', 'آرشیو']].forEach(function (pair) {
      var b = E('button', { type: 'button', class: 'chip chip--filter' + (f.kind === pair[0] ? ' is-active' : ''), text: pair[1] });
      b.addEventListener('click', function () {
        f.kind = pair[0];
        UI.qsa('button', chips).forEach(function (x) { x.classList.remove('is-active'); });
        b.classList.add('is-active');
        renderBody();
      });
      chips.appendChild(b);
    });
    var groupToggle = E('label', { class: 'checkbox' }, E('input', {
      type: 'checkbox', checked: !!S.inventoryGroup,
      onchange: function (e) { S.inventoryGroup = e.target.checked; renderBody(); }
    }), 'گروه‌بندی برند');
    var toolbar = E('div', { class: 'inv-toolbar' },
      E('div', { class: 'inv-toolbar__row' }, search, chips),
      E('div', { class: 'inv-toolbar__row' },
        groupToggle,
        btn('دریافت کالا', { cls: 'btn--secondary btn--sm', icon: 'plus', onClick: function () { openReceiveSheet(afterExternalChange); } }),
        btn('افزودن انواع', { cls: 'btn--secondary btn--sm', icon: 'tag', onClick: function () { openBulkVariants(afterExternalChange); } }),
        btn('ابزار قیمت', { cls: 'btn--secondary btn--sm', icon: 'wallet', onClick: function () { openBulkPrices(afterExternalChange); } })),
      E('p', { class: 'inv-toolbar__hint', text: 'کلیدهای بالا/پایین بین ردیف‌ها جابه‌جا می‌شوند؛ برای چسباندن یک ستون، مقادیر را در اولین خانه بچسبانید.' }));

    var stats = E('div', { class: 'grid grid--3 inv-stats' });
    var statUnits = tile('واحدهای موجود', '۰');
    var statCost = tile('ارزش انبار (خرید)', money(0));
    var statRetail = tile('ارزش فروش انبار', money(0));
    stats.appendChild(statUnits); stats.appendChild(statCost); stats.appendChild(statRetail);

    var thead = E('div', { class: 'inv-thead' },
      E('span', { text: 'کالا / نوع' }), E('span', { text: 'موجودی' }),
      E('span', { text: 'قیمت خرید' }), E('span', { text: 'قیمت فروش' }),
      E('span', { text: 'حاشیه / ارزش' }), E('span', { text: 'تاریخچه' }));
    var body = E('div', { class: 'inv-body' });
    var table = E('div', { class: 'inv-table' }, thead, body);

    var saveCount = E('span', { class: 'inv-savebar__count', 'aria-live': 'polite' });
    var saveBtn = btn('ذخیره تغییرات', { cls: 'btn--primary', icon: 'check' });
    var discardBtn = btn('لغو تغییرات', { cls: 'btn--quiet' });
    var saveBar = E('div', { class: 'inv-savebar', hidden: true }, saveCount, discardBtn, saveBtn);

    var ctx = {
      allRows: inventoryModelRows(), entries: [], visible: [], rowEls: [],
      dirty: {}, groups: [], renderSeq: 0, saveBar: saveBar, saveCount: saveCount
    };
    S.inventoryDirty = 0;
    S.inventoryDiscard = function () { discardAll(ctx, true); };

    function afterExternalChange() {
      reloadCatalog().then(function () { show('inventory', { force: true }); });
    }
    function guardDirty() {
      if (Object.keys(ctx.dirty).length) { UI.toast('ابتدا تغییرات ذخیره‌نشده را ذخیره یا لغو کنید', 'warn'); return true; }
      return false;
    }

    function stockNumber(state) {
      var n = Inventory.parseNumber(state.stockI.value);
      return n === null || n < 0 ? Number(state.row.stock) : n;
    }
    function refreshRowPreview(state) {
      var row = state.row;
      var saleText = String(state.saleI.value == null ? '' : state.saleI.value).trim();
      var costText = String(state.costI.value == null ? '' : state.costI.value).trim();
      var sale = saleText === '' ? (row.v ? Number(row.p.sale_price) || 0 : row.effective_sale) : Inventory.parseNumber(saleText);
      var cost = costText === '' ? (row.v ? Number(row.p.purchase_price) || 0 : row.effective_cost) : Inventory.parseNumber(costText);
      if (sale === null) sale = row.effective_sale;
      if (cost === null) cost = row.effective_cost;
      state.marginEl.textContent = pct(Calc.unitPrices(sale, cost, S.settings).margin);
      state.valueEl.textContent = money(stockNumber(state) * (Number(cost) || 0));
    }
    function updateDirtyBar(ctx) {
      var n = Object.keys(ctx.dirty).length;
      S.inventoryDirty = n;
      ctx.saveBar.hidden = n === 0;
      ctx.saveCount.textContent = fa(n) + ' ردیف تغییر ذخیره‌نشده';
      saveBtn.disabled = n === 0;
    }
    function syncDirty(ctx, state) {
      var entry = { stock: state.stockI.value, sale: state.saleI.value, cost: state.costI.value };
      var one = {};
      one[state.row.key] = entry;
      var res = Inventory.buildDirty([state.row], one);
      var changed = res.count > 0 || res.errors.length > 0;
      if (changed) ctx.dirty[state.row.key] = entry;
      else delete ctx.dirty[state.row.key];
      state.el.classList.toggle('is-dirty', changed);
      state.stockI.classList.toggle('is-invalid', res.errors.some(function (x) { return /موجودی/.test(x.message); }));
      state.saleI.classList.toggle('is-invalid', res.errors.some(function (x) { return /قیمت/.test(x.message); }));
      state.costI.classList.toggle('is-invalid', res.errors.some(function (x) { return /قیمت/.test(x.message); }));
      refreshRowPreview(state);
      updateDirtyBar(ctx);
    }
    function refreshStats(ctx) {
      var t = inventoryTotals(ctx.allRows);
      statUnits.querySelector('.tile-kpi__value').textContent = fa(t.units);
      statCost.querySelector('.tile-kpi__value').textContent = money(t.cost);
      statRetail.querySelector('.tile-kpi__value').textContent = money(t.retail);
    }
    function refreshGroupSummaries(ctx) {
      ctx.groups.forEach(function (g) {
        var units = 0, cost = 0, sale = 0;
        g.rows.forEach(function (r) {
          var st = Number(r.stock) || 0;
          units += st; cost += st * (Number(r.effective_cost) || 0); sale += st * (Number(r.effective_sale) || 0);
        });
        g.unitsEl.textContent = fa(units) + ' عدد';
        g.costEl.textContent = 'خرید ' + money(cost);
        g.saleEl.textContent = 'فروش ' + money(sale);
      });
    }
    function refreshAfterSave(ctx) {
      refreshStats(ctx);
      refreshGroupSummaries(ctx);
      ctx.rowEls.forEach(function (el) { if (el && el._invState) refreshRowPreview(el._invState); });
    }
    function applySaved(ctx, res) {
      var byKey = {};
      ctx.allRows.forEach(function (r) { byKey[r.key] = r; });
      res.stocks.forEach(function (it) {
        var row = byKey[Inventory.rowKey(it.product_id, it.variant_id)];
        if (!row) return;
        row.stock = Number(it.value) || 0;
        if (row.v) row.v.stock = row.stock; else row.p.stock = row.stock;
      });
      res.prices.forEach(function (it) {
        var row = byKey[Inventory.rowKey(it.product_id, it.variant_id)];
        if (!row) return;
        if (Object.prototype.hasOwnProperty.call(it, 'sale_price')) {
          row.sale_price = it.sale_price;
          if (row.v) row.v.sale_price = it.sale_price; else row.p.sale_price = it.sale_price;
        }
        if (Object.prototype.hasOwnProperty.call(it, 'purchase_price')) {
          row.purchase_price = it.purchase_price;
          if (row.v) row.v.purchase_price = it.purchase_price; else row.p.purchase_price = it.purchase_price;
        }
        var resolved = Calc.resolvePrice(row.p, row.v);
        row.effective_sale = Number(resolved.sale) || 0;
        row.effective_cost = Number(resolved.cost) || 0;
      });
      /* variant products' aggregate stock follows their variants */
      S.catalog.forEach(function (p) {
        if (!hasVariants(p)) return;
        var total = 0, any = false;
        ctx.allRows.forEach(function (r) { if (r.p.id === p.id && !r.archived) { total += Number(r.stock) || 0; any = true; } });
        if (any) p.stock = total;
      });
      clearDirty(ctx, false);
      refreshAfterSave(ctx);
    }
    function clearDirty(ctx, resetInputs) {
      ctx.rowEls.forEach(function (el) {
        if (!el || !el._invState) return;
        var st = el._invState;
        if (resetInputs) {
          st.stockI.value = fa(st.row.stock);
          st.saleI.value = st.row.sale_price == null ? '' : plain(st.row.sale_price);
          st.costI.value = st.row.purchase_price == null ? '' : plain(st.row.purchase_price);
        }
        el.classList.remove('is-dirty');
        st.stockI.classList.remove('is-invalid');
        st.saleI.classList.remove('is-invalid');
        st.costI.classList.remove('is-invalid');
        refreshRowPreview(st);
      });
      ctx.dirty = {};
      updateDirtyBar(ctx);
    }
    function saveAll(ctx) {
      var res = Inventory.buildDirty(ctx.allRows, ctx.dirty);
      if (res.errors.length) { UI.toast(res.errors[0].message, 'err'); return; }
      if (!res.count) { clearDirty(ctx, false); return; }
      UI.withBusy(saveBtn, function () {
        var p = Promise.resolve();
        if (res.stocks.length) p = p.then(function () { return DB.adjustStockBatch(res.stocks); });
        p = p.then(function () {
          var chunks = Inventory.chunk(res.prices, 300);
          return chunks.reduce(function (q, list) { return q.then(function () { return DB.updatePrices(list); }); }, Promise.resolve());
        });
        return p.then(function () {
          applySaved(ctx, res);
          UI.toast('تغییرات انبار ذخیره شد', 'ok');
        });
      }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
    }
    function discardAll(ctx, announce) {
      if (!Object.keys(ctx.dirty).length) return;
      clearDirty(ctx, true);
      if (announce) UI.toast('تغییرات انبار لغو شد', 'warn');
    }
    saveBtn.addEventListener('click', function () { saveAll(ctx); });
    discardBtn.addEventListener('click', function () { discardAll(ctx, true); });

    function focusRowInput(state, field, dir) {
      var idx = ctx.visible.indexOf(state.row);
      if (idx < 0) return;
      var next = idx + dir;
      if (next < 0 || next >= ctx.visible.length) return;
      var el = ctx.rowEls[next];
      if (!el) return;
      var target = el.querySelector('input[data-field="' + field + '"]');
      if (target && target.focus) target.focus();
    }
    function applyPaste(ctx, state, field, text) {
      var values = Inventory.parseColumn(text);
      if (!values.length) return;
      var start = ctx.visible.indexOf(state.row);
      if (start < 0) return;
      var applied = 0;
      values.forEach(function (value, offset) {
        if (offset === 0 && values.length === 1 && value === null) return;
        var row = ctx.visible[start + offset];
        var el = ctx.rowEls[start + offset];
        if (!row || !el || !el._invState) return;
        if (value === null) return;
        var input = el._invState[field === 'stock' ? 'stockI' : field === 'cost' ? 'costI' : 'saleI'];
        input.value = field === 'stock' ? fa(value) : plain(value);
        syncDirty(ctx, el._invState);
        applied++;
      });
      if (applied) UI.toast(fa(applied) + ' ردیف از ستون چسبانده شد', 'ok');
    }
    function wireRow(ctx, state) {
      ['stock', 'cost', 'sale'].forEach(function (field) {
        var input = field === 'stock' ? state.stockI : field === 'cost' ? state.costI : state.saleI;
        input.setAttribute('data-field', field);
        input.addEventListener('input', function () { syncDirty(ctx, state); });
        input.addEventListener('change', function () { syncDirty(ctx, state); });
        input.addEventListener('keydown', function (e) {
          if (e.key === 'ArrowDown') { e.preventDefault(); focusRowInput(state, field, 1); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); focusRowInput(state, field, -1); }
          else if (e.key === 'Enter') { e.preventDefault(); focusRowInput(state, field, 1); }
        });
        input.addEventListener('paste', function (e) {
          var text = e.clipboardData && e.clipboardData.getData ? e.clipboardData.getData('text') : '';
          if (!text || text.indexOf('\n') < 0) return;
          e.preventDefault();
          applyPaste(ctx, state, field, text);
        });
      });
      state.minus.addEventListener('click', function () {
        var n = Math.max(0, stockNumber(state) - 1);
        state.stockI.value = fa(n);
        syncDirty(ctx, state);
      });
      state.plus.addEventListener('click', function () {
        state.stockI.value = fa(stockNumber(state) + 1);
        syncDirty(ctx, state);
      });
    }

    function buildRow(ctx, row, index) {
      var entry = ctx.dirty[row.key] || {};
      var stockI = E('input', {
        class: 'field__input inv-input inv-input--stock', type: 'text', inputmode: 'numeric',
        value: entry.stock !== undefined ? entry.stock : fa(row.stock),
        'aria-label': 'موجودی ' + productLabel(row.p, row.v)
      });
      var costI = UI.moneyInput({
        value: entry.cost !== undefined ? entry.cost : (row.purchase_price == null ? '' : plain(row.purchase_price)),
        placeholder: row.purchase_price == null ? plain(row.effective_cost) : '',
        'aria-label': 'قیمت خرید ' + productLabel(row.p, row.v)
      });
      var saleI = UI.moneyInput({
        value: entry.sale !== undefined ? entry.sale : (row.sale_price == null ? '' : plain(row.sale_price)),
        placeholder: row.sale_price == null ? plain(row.effective_sale) : '',
        'aria-label': 'قیمت فروش ' + productLabel(row.p, row.v)
      });
      costI.classList.add('inv-input', 'inv-input--price');
      saleI.classList.add('inv-input', 'inv-input--price');
      var minus = E('button', { type: 'button', class: 'inv-step', 'aria-label': 'کمتر' }, UI.icon('minus', { size: 16 }));
      var plus = E('button', { type: 'button', class: 'inv-step', 'aria-label': 'بیشتر' }, UI.icon('plus', { size: 16 }));
      var stockEl = E('div', { class: 'inv-stepper' }, minus, stockI, plus);
      var marginEl = E('b', { class: 'inv-derived__value' });
      var valueEl = E('b', { class: 'inv-derived__value' });
      var badges = E('span', { class: 'inv-item__badges' });
      if (row.phantom > 0) badges.appendChild(E('span', { class: 'chip', text: 'پیش‌فروش: ' + fa(row.phantom) }));
      if (row.stock <= 0) badges.appendChild(E('span', { class: 'pill pill--off', text: 'ناموجود' }));
      else if (row.stock <= lowThreshold()) badges.appendChild(E('span', { class: 'pill pill--warn', text: 'کم' }));
      if (row.archived) badges.appendChild(E('span', { class: 'pill pill--archive', text: 'آرشیو' }));
      var item = E('div', { class: 'inv-cell inv-cell--item' },
        thumb(row.p.photo_path, row.p.name, 40),
        E('div', { class: 'inv-item__text' },
          E('span', { class: 'brand-caption' + (row.brand ? '' : ' brand-caption--none'), text: row.brand || 'بدون برند' }),
          E('b', { class: 'inv-item__name', text: row.p.name }),
          row.v ? E('span', { class: 'inv-item__variant', text: row.v.name }) : null,
          badges));
      var el = E('article', { class: 'inv-row', 'data-key': row.key, 'data-product-id': row.p.id, 'data-variant-id': row.v ? row.v.id : '' },
        item,
        E('div', { class: 'inv-cell inv-cell--stock' }, E('span', { class: 'inv-cell__label', text: 'موجودی' }), stockEl),
        E('label', { class: 'inv-cell inv-cell--price' }, E('span', { class: 'inv-cell__label', text: 'قیمت خرید' }), costI),
        E('label', { class: 'inv-cell inv-cell--price' }, E('span', { class: 'inv-cell__label', text: 'قیمت فروش' }), saleI),
        E('div', { class: 'inv-cell inv-cell--derived' },
          E('span', { class: 'inv-cell__label', text: 'حاشیه' }), marginEl,
          E('span', { class: 'inv-cell__label', text: 'ارزش' }), valueEl),
        E('div', { class: 'inv-cell inv-cell--actions' },
          iconBtn('history', 'تاریخچه', 'btn--quiet btn--sm', function () { openHistory(row.p, row.v); })));
      var state = {
        row: row, el: el, stockI: stockI, costI: costI, saleI: saleI,
        marginEl: marginEl, valueEl: valueEl, minus: minus, plus: plus
      };
      el._invState = state;
      wireRow(ctx, state);
      refreshRowPreview(state);
      if (ctx.dirty[row.key]) el.classList.add('is-dirty');
      return el;
    }

    function renderBody() {
      var seq = ++ctx.renderSeq;
      clear(body);
      ctx.entries = inventoryFilterRows(ctx.allRows);
      ctx.visible = []; ctx.rowEls = []; ctx.groups = [];
      var targets = [];
      if (S.inventoryGroup) {
        var byKey = {}, groups = [];
        ctx.entries.forEach(function (r) {
          var k = r.brandId || 'none';
          var g = byKey[k];
          if (!g) { g = byKey[k] = { key: k, label: r.brand || 'بدون برند', rows: [] }; groups.push(g); }
          g.rows.push(r);
        });
        groups.sort(function (a, b) {
          if (a.key === 'none' && b.key !== 'none') return 1;
          if (b.key === 'none' && a.key !== 'none') return -1;
          return Brands.compareFa(a.label, b.label);
        });
        groups.forEach(function (g) {
          var unitsEl = E('span', { class: 'chip' });
          var costEl = E('span', { class: 'chip' });
          var saleEl = E('span', { class: 'chip' });
          var target = E('div', { class: 'inv-group__rows' });
          var det = E('details', { class: 'inv-group', open: true },
            E('summary', { class: 'inv-group__head' },
              E('span', { class: 'inv-group__name' },
                E('strong', { text: g.label }),
                E('span', { class: 'row__sub', text: fa(g.rows.length) + ' قلم' })),
              E('span', { class: 'inv-group__sum' }, unitsEl, costEl, saleEl)),
            target);
          body.appendChild(det);
          ctx.groups.push({ rows: g.rows, unitsEl: unitsEl, costEl: costEl, saleEl: saleEl });
          targets.push({ target: target, rows: g.rows });
        });
        refreshGroupSummaries(ctx);
      } else {
        targets.push({ target: body, rows: ctx.entries });
      }
      var queue = [];
      targets.forEach(function (t) {
        t.rows.forEach(function (row) { queue.push({ target: t.target, row: row }); });
      });
      var at = 0;
      function addChunk() {
        if (seq !== ctx.renderSeq) return;
        var end = Math.min(queue.length, at + 40);
        for (; at < end; at++) {
          var item = queue[at];
          var index = ctx.visible.length;
          var el = buildRow(ctx, item.row, index);
          item.target.appendChild(el);
          ctx.visible.push(item.row);
          ctx.rowEls.push(el);
        }
        if (at < queue.length) {
          if (window.requestAnimationFrame) window.requestAnimationFrame(addChunk);
          else setTimeout(addChunk, 0);
        }
      }
      addChunk();
      refreshStats(ctx);
      updateDirtyBar(ctx);
      if (!ctx.entries.length) body.appendChild(UI.emptyState('ردیفی پیدا نشد', 'فیلتر را عوض کنید یا محصول اضافه کنید.'));
    }

    search.input.addEventListener('input', debounce(function () { f.q = search.input.value; renderBody(); }, 140));

    host.appendChild(toolbar);
    host.appendChild(stats);
    host.appendChild(table);
    host.appendChild(saveBar);
    function syncStickyHeight() {
      table.style.setProperty('--inv-toolbar-h', (toolbar.offsetHeight || 0) + 'px');
    }
    syncStickyHeight();
    if (window.ResizeObserver) { try { new window.ResizeObserver(syncStickyHeight).observe(toolbar); } catch (e) { /* old browser */ } }
    else window.addEventListener('resize', syncStickyHeight);
    renderBody();

    /* --------------------------------------------------- receive goods */
    function openReceiveSheet(after) {
      if (guardDirty()) return;
      var active = (S.catalog || []).filter(function (p) { return !p.archived; });
      if (!active.length) { UI.toast('محصولی برای دریافت وجود ندارد', 'warn'); return; }
      var productSel = select(active.map(function (p) { return { value: p.id, label: productLabel(p, null) }; }), active[0].id);
      var matrix = E('div', { class: 'inv-receive' });
      var inputs = {};
      function paint() {
        clear(matrix); inputs = {};
        var p = productById(productSel.value);
        if (!p) return;
        var variants = activeVariants(p);
        if (variants.length) {
          variants.forEach(function (v) {
            var qty = E('input', { class: 'field__input inv-receive__qty', type: 'text', inputmode: 'numeric', value: '', 'aria-label': 'تعداد ' + v.name, placeholder: '۰' });
            inputs[v.id] = qty;
            matrix.appendChild(E('label', { class: 'inv-receive__row' }, E('span', { text: v.name }), qty));
          });
        } else {
          var qty = E('input', { class: 'field__input inv-receive__qty', type: 'text', inputmode: 'numeric', value: '', 'aria-label': 'تعداد', placeholder: '۰' });
          inputs.simple = qty;
          matrix.appendChild(E('label', { class: 'inv-receive__row' }, E('span', { text: p.name }), qty));
        }
      }
      productSel.addEventListener('change', paint);
      paint();
      UI.sheet({
        title: 'دریافت کالا', body: E('div', { class: 'stack' },
          UI.field('محصول', productSel),
          E('p', { class: 'field__hint', text: 'تعداد واردشده به موجودی واقعی اضافه می‌شود؛ پیش‌فروش تغییر نمی‌کند.' }),
          matrix),
        actions: [{ label: 'انصراف', value: null }, {
          label: 'ثبت ورود', cls: 'btn--primary', onClick: function (close, b) {
            return UI.withBusy(b, async function () {
              var p = productById(productSel.value);
              var counts = {};
              Object.keys(inputs).forEach(function (k) { counts[k] = inputs[k].value; });
              var payload = Inventory.receiveItems(p, counts);
              if (!payload.count) { UI.toast('تعدادی وارد کنید', 'warn'); return; }
              await DB.adjustStockBatch(payload.items);
              close(true);
              UI.toast(fa(payload.count) + ' ردیف دریافت شد', 'ok');
              if (after) await after();
            });
          }
        }]
      });
    }

    /* ----------------------------------------------- bulk variant creation */
    function openBulkVariants(after) {
      if (guardDirty()) return;
      var active = (S.catalog || []).filter(function (p) { return !p.archived; });
      if (!active.length) { UI.toast('محصولی برای افزودن نوع نیست', 'warn'); return; }
      var productSel = select(active.map(function (p) { return { value: p.id, label: productLabel(p, null) }; }), active[0].id);
      var text = E('textarea', { class: 'field__input', rows: 6, placeholder: 'قرمز | ۹۵۰۰۰۰ | ۵۵۰۰۰۰ | ۲\nآبی | ۹۵۰۰۰۰ | ۵۵۰۰۰۰ | ۰ | ۴' });
      var preview = E('p', { class: 'field__hint' });
      function refresh() {
        var items = Inventory.parseVariantLines(text.value);
        var errors = items.filter(function (x) { return !!x.error; }).length;
        preview.textContent = items.length
          ? fa(items.length) + ' نوع آماده افزودن' + (errors ? ' — ' + fa(errors) + ' خطا' : '')
          : 'هر خط یک نوع: نام | قیمت فروش | قیمت خرید | موجودی اولیه | موجودی کاذب';
      }
      text.addEventListener('input', refresh);
      refresh();
      UI.sheet({
        title: 'افزودن گروهی انواع', body: E('div', { class: 'stack' },
          UI.field('محصول', productSel),
          E('p', { class: 'field__hint', text: 'برای محصول ساده‌ای که موجودی دارد، ابتدا موجودی را صفر کنید (محافظ موجودی).' }),
          UI.field('انواع', text), preview),
        actions: [{ label: 'انصراف', value: null }, {
          label: 'افزودن انواع', cls: 'btn--primary', onClick: function (close, b) {
            return UI.withBusy(b, async function () {
              var items = Inventory.parseVariantLines(text.value);
              if (!items.length) { UI.toast('حداقل یک نوع وارد کنید', 'warn'); return; }
              var bad = items.filter(function (x) { return !!x.error; });
              if (bad.length) { UI.toast(bad[0].error, 'err'); return; }
              var payload = items.map(function (x, i) {
                return {
                  name: x.name,
                  sale_price: x.sale_price,
                  purchase_price: x.purchase_price,
                  initial_stock: x.initial_stock || 0,
                  phantom_stock: x.phantom_stock || 0,
                  sort_order: i
                };
              });
              var n = await DB.addVariantsBatch(productSel.value, payload);
              close(true);
              UI.toast(fa(n) + ' نوع اضافه شد', 'ok');
              if (after) await after();
            });
          }
        }]
      });
    }

    /* ---------------------------------------------------- bulk price tools */
    function openBulkPrices(after) {
      if (guardDirty()) return;
      var rows = ctx.entries.length ? ctx.entries : ctx.allRows.filter(function (r) { return !r.archived; });
      if (!rows.length) { UI.toast('ردیفی برای تغییر قیمت نیست', 'warn'); return; }
      var fieldSel = select([{ value: 'sale', label: 'قیمت فروش' }, { value: 'cost', label: 'قیمت خرید' }, { value: 'both', label: 'هر دو' }], 'sale');
      var opSel = select([
        { value: 'set', label: 'تعیین مقدار' },
        { value: 'increase_pct', label: 'افزایش درصدی' },
        { value: 'decrease_pct', label: 'کاهش درصدی' },
        { value: 'increase_amount', label: 'افزایش مبلغی' },
        { value: 'decrease_amount', label: 'کاهش مبلغی' }
      ], 'increase_pct');
      var valueI = UI.moneyInput({ value: '', placeholder: 'مثلاً ۱۰' });
      var preview = E('div', { class: 'inv-price-preview' });
      var result = null;
      function refresh() {
        result = Inventory.priceBulkPreview(rows.map(function (r) {
          return {
            product_id: r.p.id, variant_id: r.v ? r.v.id : null,
            name: r.p.name, variant_name: r.v ? r.v.name : '',
            sale_price: r.sale_price, purchase_price: r.purchase_price,
            effective_sale: r.effective_sale, effective_cost: r.effective_cost
          };
        }), { field: fieldSel.value, op: opSel.value, value: valueI.value });
        clear(preview);
        if (!result.ok) { preview.appendChild(E('p', { class: 'field__error', text: result.message })); return; }
        preview.appendChild(E('p', { class: 'field__hint', text: result.count ? fa(result.count) + ' ردیف تغییر می‌کند' : 'تغییری لازم نیست' }));
        result.preview.slice(0, 8).forEach(function (it) {
          preview.appendChild(E('div', { class: 'inv-price-preview__row' },
            E('span', { text: it.name + (it.variant_name ? ' / ' + it.variant_name : '') }),
            E('span', { class: 'num', text: it.changes.map(function (c) { return (c.field === 'sale' ? 'فروش ' : 'خرید ') + plain(c.before) + ' → ' + plain(c.after); }).join(' · ') })));
        });
      }
      [fieldSel, opSel, valueI].forEach(function (el) { el.addEventListener('input', refresh); el.addEventListener('change', refresh); });
      refresh();
      UI.sheet({
        title: 'ابزار گروهی قیمت', body: E('div', { class: 'stack' },
          E('div', { class: 'grid grid--3' }, UI.field('ستون', fieldSel), UI.field('عملیات', opSel), UI.field('مقدار', valueI)),
          E('p', { class: 'field__hint', text: 'پیش‌نمایش قبل از ثبت؛ پس از ثبت می‌توانید با «واگرد» قیمت‌ها را برگردانید.' }),
          preview),
        actions: [{ label: 'انصراف', value: null }, {
          label: 'اعمال قیمت', cls: 'btn--primary', onClick: function (close, b) {
            return UI.withBusy(b, async function () {
              if (!result || !result.ok) { UI.toast(result && result.message ? result.message : 'ورودی نامعتبر است', 'err'); return; }
              if (!result.count) { close(null); UI.toast('تغییری لازم نیست', 'warn'); return; }
              var chunks = Inventory.chunk(result.items, 300);
              for (var i = 0; i < chunks.length; i++) await DB.updatePrices(chunks[i]);
              close(true);
              UI.toast(fa(result.count) + ' ردیف قیمت به‌روز شد', 'ok', {
                undoLabel: 'واگرد', onUndo: function () {
                  var undoChunks = Inventory.chunk(result.undoItems, 300);
                  undoChunks.reduce(function (p, list) { return p.then(function () { return DB.updatePrices(list); }); }, Promise.resolve())
                    .then(function () { UI.toast('قیمت‌ها برگشت', 'ok'); if (after) after(); })
                    .catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
                }
              });
              if (after) await after();
            });
          }
        }]
      });
    }
  }

  function renderInventoryHistory(host) {
    var tbl = E('div', { class: 'stack' });
    host.appendChild(tbl);
    var state = { kind: '', from: '', to: '', offset: 0, loading: false };
    var kindSel = select([{ value: '', label: 'همه انواع' }, { value: 'sale', label: 'فروش' }, { value: 'in', label: 'ورود' }, { value: 'out', label: 'خروج' }, { value: 'adjust', label: 'اصلاح' }, { value: 'stocktake', label: 'انبارگردانی' }, { value: 'return_restock', label: 'مرجوعی' }, { value: 'cancel_restore', label: 'لغو سفارش' }], '');
    var from = input({ type: 'date', dir: 'ltr' }), to = input({ type: 'date', dir: 'ltr' });
    var more = btn('نمایش موارد بیشتر', { cls: 'btn--secondary btn--sm', onClick: function () { load(false); } });
    host.appendChild(E('div', { class: 'cluster', style: 'gap:8px' }, UI.field('نوع', kindSel), UI.field('از', from), UI.field('تا', to)));
    function load(reset) {
      if (reset) { state.offset = 0; clear(tbl); tbl.appendChild(E('div', { class: 'skeleton', style: 'height:44px' })); }
      DB.movements({ kind: state.kind || null, from: state.from || null, to: state.to || null, limit: 50, offset: state.offset }).then(function (rows) {
        if (reset) clear(tbl);
        rows.forEach(function (m) {
          var prod = productById(m.product_id); var vv = prod && m.variant_id ? variantById(prod, m.variant_id) : null;
          tbl.appendChild(E('div', { class: 'row' },
            E('span', { class: 'row__lead' }, UI.icon(m.delta < 0 ? 'minus' : 'plus', { size: 18 })),
            E('span', { class: 'row__main' }, E('span', { class: 'row__title', text: movementKind(m.kind) + (prod ? ' — ' + productLabel(prod, vv) : '') }), E('span', { class: 'row__sub', text: dateTime(m.created_at) + (m.note ? ' · ' + m.note : '') })),
            E('span', { class: 'num', style: 'color:' + (Number(m.delta) < 0 ? 'var(--danger-text)' : 'var(--success-text)') + ';font-weight:700', text: (Number(m.delta) > 0 ? '+' : '') + fa(m.delta) }),
            E('span', { class: 'row__trailing row__sub', text: fa(m.stock_before) + ' ← ' + fa(m.stock_after) })));
        });
        state.offset += rows.length;
        more.style.display = rows.length < 50 ? 'none' : '';
        if (!rows.length && reset) tbl.appendChild(UI.emptyState('حرکتی ثبت نشده', 'فیلتر را عوض کنید.'));
      }).catch(function (e) { if (reset) { clear(tbl); tbl.appendChild(UI.errorState('خطا', UI.errMessage(e), function () { load(true); })); } });
    }
    kindSel.addEventListener('change', function () { state.kind = kindSel.value; load(true); });
    from.addEventListener('change', function () { state.from = from.value; load(true); });
    to.addEventListener('change', function () { state.to = to.value; load(true); });
    host.appendChild(tbl); host.appendChild(E('div', { class: 'toolbar' }, more));
    load(true);
  }

  function movementKind(k) { return ({ sale: 'فروش', in: 'ورود', out: 'خروج', adjust: 'اصلاح', stocktake: 'انبارگردانی', return_restock: 'مرجوعی', cancel_restore: 'لغو سفارش' })[k] || k; }

  function openStocktake(after) {
    var all = [];
    var dirty = {};
    S.catalog.forEach(function (p) {
      if (p.archived) return;
      var brandId = p.brand_id || '';
      var brand = brandNameOf(p);
      if (hasVariants(p)) activeVariants(p).forEach(function (v) { all.push({ key: inventoryKey(p, v), p: p, v: v, brandId: brandId, brand: brand, current: Number(v.stock) || 0 }); });
      else all.push({ key: inventoryKey(p, null), p: p, v: null, brandId: brandId, brand: brand, current: Number(p.stock) || 0 });
    });
    var brandSel = select([{ value: 'all', label: 'همه برندها' }, { value: 'none', label: 'بدون برند' }]
      .concat(activeBrands().map(function (b) { return { value: b.id, label: b.name }; })), S.stocktakeBrand);
    var rowsBox = E('div', { class: 'stack inv-stocktake' });
    var summary = E('p', { class: 'muted small' });
    var visible = [];
    function filtered() {
      return all.filter(function (e) {
        if (S.stocktakeBrand === 'all') return true;
        if (S.stocktakeBrand === 'none') return !e.brandId;
        return e.brandId === S.stocktakeBrand;
      });
    }
    function changed() { return Inventory.stocktakeItems(visible, dirty); }
    function countChanged() {
      var n = changed().length;
      summary.textContent = visible.length
        ? (n ? fa(n) + ' ردیف تغییر کرده است' : 'همه مطابق موجودی سیستم است')
        : 'ردیفی برای این برند نیست';
    }
    function paintRows() {
      clear(rowsBox);
      visible = filtered();
      visible.forEach(function (ent) {
        var raw = dirty[ent.key] !== undefined ? dirty[ent.key] : String(ent.current);
        var inp = UI.moneyInput({ value: raw, style: 'max-width:120px' });
        inp.setAttribute('data-field', 'stock');
        var diff = E('span', { class: 'tiny' });
        function paintDiff() {
          var val = dirty[ent.key] !== undefined ? Inventory.parseNumber(dirty[ent.key]) : ent.current;
          var d = val === null || val < 0 ? null : val - ent.current;
          diff.textContent = d === null ? '—' : d === 0 ? '—' : (d > 0 ? '+' : '') + fa(d);
          diff.style.color = d > 0 ? 'var(--success-text)' : d < 0 ? 'var(--danger-text)' : 'var(--text-faint)';
        }
        inp.addEventListener('input', function () { dirty[ent.key] = inp.value; paintDiff(); countChanged(); });
        inp.addEventListener('keydown', function (e) {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          var idx = visible.indexOf(ent), next = idx + (e.key === 'ArrowDown' ? 1 : -1);
          if (next < 0 || next >= visible.length) return;
          var row = rowsBox.querySelector('[data-stocktake-key="' + visible[next].key + '"] input');
          if (row && row.focus) row.focus();
        });
        paintDiff();
        rowsBox.appendChild(E('div', { class: 'row', 'data-stocktake-key': ent.key },
          E('span', { class: 'row__main' },
            E('span', { class: 'row__title', text: ent.p.name }),
            E('span', { class: 'row__sub', text: (ent.brand || 'بدون برند') + (ent.v ? ' · ' + ent.v.name : '') })),
          E('span', { class: 'row__sub', text: 'فعلی: ' + fa(ent.current) }),
          E('span', { style: 'min-width:44px;text-align:center' }, diff), inp));
      });
      countChanged();
    }
    brandSel.addEventListener('change', function () { S.stocktakeBrand = brandSel.value; paintRows(); });
    paintRows();
    UI.sheet({
      title: 'انبارگردانی', body: E('div', { class: 'stack' },
        E('p', { class: 'field__hint', text: 'موجودی شمارش‌شده را وارد کنید؛ فقط ردیف‌های تغییرکرده ثبت می‌شوند. با فیلتر برند، یک قفسه را جداگانه بشمارید.' }),
        UI.field('برند', brandSel),
        rowsBox, summary),
      actions: [
        { label: 'انصراف', value: null },
        { label: 'ثبت شمارش', cls: 'btn--primary', onClick: function (close, b) {
          return UI.withBusy(b, async function () {
            var items = changed();
            if (!items.length) { close(null); UI.toast('تغییری ثبت نشد', 'warn'); return; }
            var n = await DB.stocktake(items);
            close(true); UI.toast(fa(n) + ' ردیف انبارگردانی ثبت شد', 'ok');
            await reloadCatalog(); if (after) after();
          });
        } }
      ]
    });
  }

  function openHistory(p, v) {
    var PAGE = 50, offset = 0, reqSeq = 0, filter = { kind: '', from: '', to: '' };
    var body = E('div', { class: 'stack' });
    body.appendChild(E('p', { class: 'muted small', text: p ? productLabel(p, v) : 'همه حرکات اخیر' }));
    var kind = select([{ value: '', label: 'همه انواع' }, { value: 'sale', label: 'فروش' }, { value: 'in', label: 'ورود' }, { value: 'out', label: 'خروج' }, { value: 'adjust', label: 'اصلاح' }, { value: 'stocktake', label: 'انبارگردانی' }, { value: 'return_restock', label: 'مرجوعی' }, { value: 'cancel_restore', label: 'لغو سفارش' }], '');
    var from = input({ type: 'date', dir: 'ltr' }), to = input({ type: 'date', dir: 'ltr' });
    var tbl = E('div', { class: 'stack' });
    var more = btn('نمایش موارد بیشتر', { cls: 'btn--secondary btn--sm', onClick: function () { load(false); } });
    body.appendChild(E('div', { class: 'cluster', style: 'gap:8px' }, UI.field('نوع', kind), UI.field('از', from), UI.field('تا', to)));
    body.appendChild(tbl); body.appendChild(more);
    function load(reset) {
      var seq = ++reqSeq;
      if (reset) { offset = 0; clear(tbl); tbl.textContent = 'در حال بارگذاری…'; }
      DB.movements({ productId: p ? p.id : null, variantId: v ? v.id : null, kind: filter.kind || null, from: filter.from || null, to: filter.to || null, limit: PAGE, offset: offset })
        .then(function (rows) {
          if (seq !== reqSeq) return;
          if (reset) clear(tbl);
          rows.forEach(function (m) {
            var prod = productById(m.product_id); var vv = prod && m.variant_id ? variantById(prod, m.variant_id) : null;
            tbl.appendChild(E('div', { class: 'row' },
              E('span', { class: 'row__main' }, E('span', { class: 'row__title', text: movementKind(m.kind) + (prod ? ' — ' + productLabel(prod, vv) : '') }), E('span', { class: 'row__sub', text: dateTime(m.created_at) + (m.note ? ' · ' + m.note : '') })),
              E('span', { class: 'num', text: (Number(m.delta) > 0 ? '+' : '') + fa(m.delta) }),
              E('span', { class: 'row__sub', text: fa(m.stock_before) + ' ← ' + fa(m.stock_after) })));
          });
          offset += rows.length; more.style.display = rows.length < PAGE ? 'none' : '';
          if (!rows.length && reset) tbl.appendChild(UI.emptyState('حرکتی ثبت نشده', 'فیلتر را عوض کنید.'));
        }).catch(function (e) { if (seq === reqSeq && reset) { clear(tbl); tbl.appendChild(UI.errorState('خطا', UI.errMessage(e), function () { load(true); })); } more.style.display = 'none'; });
    }
    kind.addEventListener('change', function () { filter.kind = kind.value; load(true); });
    from.addEventListener('change', function () { filter.from = from.value; load(true); });
    to.addEventListener('change', function () { filter.to = to.value; load(true); });
    UI.sheet({ title: 'تاریخچه موجودی', body: body, actions: [{ label: 'بستن', value: null }] });
    load(true);
  }

  /* ============================================================ NEW ORDER */
  RENDER.neworder = function (host) {
    clear(host);
    if (!S.draft) resetDraft();
    var d = S.draft;
    host.appendChild(pageTitle('سفارش جدید', 'اطلاعات مشتری، کالاها و پرداخت', [
      btn('پاک کردن فرم', { cls: 'btn--quiet btn--sm', onClick: function () { UI.confirm('فرم و سبد خرید پاک شود؟').then(function (yes) { if (yes) { S.cart = []; resetDraft(); show('neworder'); } }); } })
    ]));

    var customer = input({ value: d.customer, placeholder: 'نام و نام خانوادگی', maxlength: 120 });
    var phone = input({ value: d.phone, placeholder: '۰۹۱۲۱۲۳۴۵۶۷', inputmode: 'tel', dir: 'ltr', class: 'field__input ltr', maxlength: 20 });
    var address = E('textarea', { class: 'field__input', rows: 2, placeholder: 'نشانی کامل', maxlength: 400 }); address.value = d.address;
    var postal = input({ value: d.postal_code, placeholder: '۱۰ رقم', inputmode: 'numeric', dir: 'ltr', class: 'field__input ltr', maxlength: 10 });
    var paste = E('textarea', { class: 'field__input', rows: 3, placeholder: 'متن سفارش را اینجا بچسبانید؛ نام، تلفن، نشانی و کد پستی خودکار پر می‌شود.' });
    var pasteMsg = E('p', { class: 'field__hint' });
    function bind(node, key) { node.addEventListener('input', function () { d[key] = node.value; }); }
    bind(customer, 'customer'); bind(phone, 'phone'); bind(address, 'address'); bind(postal, 'postal_code');
    function parsePaste() {
      var r = parseCustomerText(paste.value);
      var filled = 0;
      if (r.name) { customer.value = r.name; d.customer = r.name; filled++; }
      if (r.phone) { phone.value = r.phone; d.phone = r.phone; filled++; }
      if (r.postalCode) { postal.value = r.postalCode; d.postal_code = r.postalCode; filled++; }
      if (r.address) { address.value = r.address; d.address = r.address; filled++; }
      else if (r.province) { address.value = r.province; d.address = r.province; filled++; }
      pasteMsg.textContent = (r.warnings.length ? r.warnings.join(' · ') + ' — ' : '') + fa(filled) + ' فیلد پر شد.';
      pasteMsg.className = 'field__hint';
      if (filled) UI.toast(fa(filled) + ' فیلد پر شد', 'ok');
    }
    var custCard = card([
      E('div', { class: 'cluster cluster--between' }, E('h3', { text: 'مشتری' }),
        btn('چسباندن اطلاعات', { icon: 'sparkles', cls: 'btn--secondary btn--sm', onClick: parsePaste })),
      E('div', { class: 'grid grid--2' }, UI.field('نام مشتری *', customer), UI.field('تلفن *', phone)),
      UI.field('نشانی *', address),
      UI.field('کد پستی (۱۰ رقم) *', postal),
      E('details', { class: 'stack' }, E('summary', { class: 'small muted', text: 'چسباندن متن سفارش' }), paste, E('div', { class: 'cluster' }, btn('خواندن اطلاعات', { cls: 'btn--secondary btn--sm', onClick: parsePaste }), pasteMsg))
    ]);

    var cartBox = card([E('h3', { text: 'سبد سفارش' }), E('div', { class: 'stack cart-lines' })]);
    var linesBox = cartBox.querySelector('.cart-lines');
    var summaryBox = E('div', { class: 'stack' });
    var discount = UI.moneyInput({ value: d.discount, placeholder: '۰' });
    var ship = select([{ value: 'post', label: 'پست' }, { value: 'courier', label: 'پیک' }], d.shipping_method);
    var shipPay = select([{ value: 'cash', label: 'نقدی/کارت' }, { value: 'snapp', label: 'اسنپ‌پی' }], d.shipping_payment_method);
    var mult = input({ value: d.snapp_multiplier || String((S.settings && S.settings.snapp_multiplier) || 1.15), inputmode: 'decimal', dir: 'ltr', class: 'field__input ltr' });
    var cashPart = UI.moneyInput({ value: d.cash_part, placeholder: 'مبلغ نقدی' });
    var snappPart = UI.moneyInput({ value: d.snapp_part, placeholder: 'مبلغ اسنپ‌پی' });
    var note = E('textarea', { class: 'field__input', rows: 2, placeholder: 'یادداشت سفارش (اختیاری)', maxlength: 500 }); note.value = d.note || '';
    var method = 'cash';
    var methodSeg = UI.segmented([{ value: 'cash', label: 'نقدی' }, { value: 'snapp', label: 'اسنپ‌پی' }, { value: 'mixed', label: 'ترکیبی' }], d.payment_method, function (v) {
      method = v; d.payment_method = v;
      if (v === 'snapp') { shipPay.value = 'snapp'; d.shipping_payment_method = 'snapp'; }
      else if (v === 'cash') { shipPay.value = 'cash'; d.shipping_payment_method = 'cash'; }
      if (v === 'mixed' && !cashPart.value) { var net = cartNet(); var c = Math.floor(net / 2); cashPart.value = plain(c); d.cash_part = String(c); snappPart.value = plain(Calc.expectedSnappPart(net, c, Number(mult.value) || 1.15)); d.snapp_part = snappPart.value; }
      mixedBox.hidden = v !== 'mixed'; paintSummary();
    }, { label: 'روش پرداخت', big: true });
    method = d.payment_method || 'cash';

    var mixedBox = E('div', { class: 'stack', hidden: method !== 'mixed' },
      E('div', { class: 'grid grid--2' }, UI.field('مبلغ نقدی (نقدی)', cashPart), UI.field('مبلغ اسنپ‌پی', snappPart)),
      E('p', { class: 'field__hint', text: 'با تغییر مبلغ نقدی، مبلغ اسنپ‌پی خودکار محاسبه می‌شود؛ کارمزد داخل مبلغ اسنپ‌پی است.' }),
      btn('محاسبه اسنپ‌پی', { cls: 'btn--secondary btn--sm', onClick: function () { var net = cartNet(); var c = UI.parseInt10(cashPart.value); if (c == null || c <= 0 || c >= net) { UI.toast('مبلغ نقدی باید بین ۱ و مبلغ کالاها باشد', 'warn'); return; } var p = Calc.expectedSnappPart(net, c, Number(mult.value) || 1.15); snappPart.value = plain(p); d.snapp_part = String(p); paintSummary(); } }));

    [['discount', discount], ['cash_part', cashPart], ['snapp_part', snappPart], ['note', note]].forEach(function (pair) { bind(pair[1], pair[0]); });
    bind(mult, 'snapp_multiplier');
    ship.addEventListener('change', function () { d.shipping_method = ship.value; paintSummary(); });
    shipPay.addEventListener('change', function () { d.shipping_payment_method = shipPay.value; paintSummary(); });
    mult.addEventListener('input', function () { d.snapp_multiplier = mult.value; paintSummary(); });
    discount.addEventListener('input', paintSummary);
    cashPart.addEventListener('input', function () { var net = cartNet(); var c = UI.parseInt10(cashPart.value); if (c != null && c > 0 && c < net) { snappPart.value = plain(Calc.expectedSnappPart(net, c, Number(mult.value) || 1.15)); d.snapp_part = snappPart.value; } paintSummary(); });
    snappPart.addEventListener('input', paintSummary);

    var payCard = card([E('h3', { text: 'پرداخت و ارسال' }), methodSeg,
      E('div', { class: 'grid grid--2' }, UI.field('تخفیف (تومان)', discount), UI.field('روش ارسال', ship)),
      E('div', { class: 'grid grid--2' }, UI.field('پرداخت هزینه ارسال', shipPay), UI.field('ضریب اسنپ‌پی', mult)),
      mixedBox, UI.field('یادداشت', note)]);

    function cartNet() {
      return S.cart.reduce(function (sum, c) { var p = productById(c.product_id); if (!p) return sum; try { return sum + Calc.resolveLine(p, p.variants, c.variant_id, c.qty).line_total; } catch (e) { return sum; } }, 0) - (UI.parseInt10(discount.value) || 0);
    }
    function preview() {
      var items = S.cart.map(function (c) { var p = productById(c.product_id); if (!p) throw new Error('محصول سبد پیدا نشد'); var line = Calc.resolveLine(p, p.variants, c.variant_id, c.qty); return { qty: line.qty, sale: line.sale, cost: line.cost }; });
      return Calc.calcOrder({ items: items, discount: UI.parseInt10(discount.value) || 0, shipping_method: ship.value, payment_method: method, shipping_payment_method: shipPay.value, post_fee: S.settings.post_fee, snapp_multiplier: Number(mult.value) || S.settings.snapp_multiplier, rounding_step: S.settings.rounding_step, snapp_part: method === 'mixed' ? (UI.parseInt10(snappPart.value) || 0) : undefined, cash_part: method === 'mixed' ? (UI.parseInt10(cashPart.value) || 0) : undefined, fee_in_snapp: true });
    }
    function paintCart() {
      clear(linesBox);
      if (!S.cart.length) linesBox.appendChild(E('p', { class: 'muted small', text: 'سبد خالی است؛ از کالاها اضافه کنید.' }));
      S.cart.forEach(function (c, idx) {
        var p = productById(c.product_id); if (!p) return;
        var v = variantById(p, c.variant_id);
        var resolved = Calc.resolvePrice(p, v);
        var stock = v ? v.stock : p.stock;
        var short = !(S.settings && S.settings.allow_negative_stock) && c.qty > Number(stock);
        var step = E('div', { class: 'stepper' },
          E('button', { type: 'button', 'aria-label': 'کمتر', onclick: function () { changeQty(idx, c.qty - 1); } }, UI.icon('minus', { size: 16 })),
          E('input', { value: fa(c.qty), inputmode: 'numeric', 'aria-label': 'تعداد', onchange: function (e) { var n = UI.parseInt10(e.target.value); changeQty(idx, n == null ? 1 : n); } }),
          E('button', { type: 'button', 'aria-label': 'بیشتر', onclick: function () { changeQty(idx, c.qty + 1); } }, UI.icon('plus', { size: 16 })));
        linesBox.appendChild(E('div', { class: 'row' }, thumb(p.photo_path, p.name, 44),
          E('span', { class: 'row__main' }, E('span', { class: 'row__title', text: productDisplayName(p) }), v ? E('span', { class: 'row__sub', text: v.name }) : null,
            E('span', { class: 'row__sub', text: plain(resolved.sale) + ' تومان · موجودی ' + fa(stock) }), short ? E('span', { class: 'pill pill--off', text: 'موجودی کافی نیست' }) : null),
          step,
          E('span', { class: 'row__trailing strong', text: money(c.qty * resolved.sale) }),
          iconBtn('close', 'حذف', '', function () { S.cart.splice(idx, 1); paintCart(); })));
      });
      paintSummary();
    }
    function changeQty(idx, n) {
      var c = S.cart[idx]; if (!c) return;
      if (n < 1) { S.cart.splice(idx, 1); paintCart(); return; }
      var p = productById(c.product_id);
      var chk = Calc.canSell(p, p.variants, c.variant_id, n, !!(S.settings && S.settings.allow_negative_stock));
      if (!chk.ok) { UI.toast(chk.message, 'warn'); }
      c.qty = n; paintCart();
    }
    function paintSummary() {
      clear(summaryBox);
      var total = E('span', { class: 'strong num', style: 'font-size:var(--fs-title)', text: money(0) });
      if (!S.cart.length) {
        summaryBox.appendChild(E('p', { class: 'muted small', text: 'برای دیدن محاسبه، کالا اضافه کنید.' }));
        total.textContent = money(0); updateBar(total);
        return;
      }
      var r; try { r = preview(); } catch (e) { summaryBox.appendChild(E('p', { class: 'field__error', text: e.message })); updateBar(null); return; }
      var grid = E('div', { class: 'money-grid' },
        statCell('مبلغ کالاها', money(r.sub)),
        statCell('تخفیف', money(r.discount)),
        statCell('خالص کالا', money(r.net)),
        statCell('هزینه ارسال', money(r.shipping_fee)),
        statCell('سود', money(r.profit)),
        statCell('دریافتی', money(r.payout)),
        statCell('مبلغ کل', money(r.total), 'money-cell--total'));
      summaryBox.appendChild(grid);
      if (method === 'mixed' && r.snapp_part) {
        var bar = E('div', { class: 'split-bar' });
        var totalParts = r.snapp_charge + r.cash_charge || 1;
        bar.appendChild(E('span', { class: 'split-bar__part split-bar__part--snapp', style: 'width:' + (r.snapp_charge / totalParts * 100) + '%' }));
        bar.appendChild(E('span', { class: 'split-bar__part split-bar__part--cash', style: 'width:' + (r.cash_charge / totalParts * 100) + '%' }));
        summaryBox.appendChild(bar);
        summaryBox.appendChild(E('p', { class: 'field__hint', text: 'اسنپ‌پی ' + plain(r.snapp_part) + ' + نقدی ' + plain(r.cash_part) + ' — کارمزد ' + plain(r.snapp_fee) + ' تومان' }));
      }
      total.textContent = money(r.total);
      updateBar(total);
    }
    function updateBar(totalNode) {
      var bar = document.getElementById('no-submit-bar');
      if (bar && totalNode) { bar.querySelector('.no-total').textContent = totalNode.textContent; }
    }

    var pickerSearch = searchInput('جستجوی نام یا برند…', '');
    var pickerList = E('div', { class: 'stack' });
    var pickerBrandChips = E('div', { class: 'chips-scroll', role: 'group', 'aria-label': 'فیلتر برند کالا' });
    function paintPickerBrands() {
      clear(pickerBrandChips);
      var counts = brandCounts();
      function chip(value, label) {
        var active = S.neworderBrand === value;
        var b = E('button', {
          type: 'button',
          class: 'chip chip--filter' + (active ? ' is-active' : ''),
          'aria-pressed': active ? 'true' : 'false',
          text: label
        });
        b.addEventListener('click', function () {
          S.neworderBrand = value;
          paintPickerBrands();
          paintPicker();
        });
        return b;
      }
      pickerBrandChips.appendChild(chip('all', 'همه'));
      activeBrands().forEach(function (br) {
        pickerBrandChips.appendChild(chip(br.id, br.name + (counts[br.id] ? ' · ' + fa(counts[br.id]) : '')));
      });
      pickerBrandChips.appendChild(chip('none', 'بدون برند'));
    }
    var pickerSheet = null;
    function paintPicker() {
      clear(pickerList);
      var q = pickerSearch.input.value.trim().toLowerCase();
      var list = S.catalog.filter(function (p) {
        if (p.archived) return false;
        if (S.neworderBrand === 'none' && p.brand_id) return false;
        if (S.neworderBrand !== 'all' && S.neworderBrand !== 'none' && p.brand_id !== S.neworderBrand) return false;
        if (!q) return true;
        return (p.name + ' ' + brandNameOf(p) + ' ' + (p.variants || []).map(function (v) { return v.name; }).join(' ')).toLowerCase().indexOf(q) !== -1;
      });
      if (!list.length) { pickerList.appendChild(E('p', { class: 'muted small', text: 'محصولی پیدا نشد' })); return; }
      list.forEach(function (p) {
        var active = activeVariants(p);
        var available = Calc.productAvailable(p, p.variants);
        var price = active.length ? Math.min.apply(null, active.map(function (v) { return Number(Calc.resolvePrice(p, v).sale); })) : Number(p.sale_price);
        var varSel = active.length ? select(active.map(function (v) { return { value: v.id, label: v.name + ' — ' + plain(Calc.resolvePrice(p, v).sale) + ' تومان · ' + fa(v.stock) + ' عدد' }; }), active[0].id) : null;
        var col = E('div', { class: 'tile-product', style: 'min-width:0' });
        var media = E('div', { class: 'tile-product__media' }, thumb(p.photo_path, p.name, 0));
        var t = media.querySelector('.thumb'); if (t) { t.style.width = '100%'; t.style.height = '100%'; t.style.borderRadius = '0'; }
        col.appendChild(media);
        var brand = brandNameOf(p);
        col.appendChild(E('div', { class: 'tile-product__body' },
          E('span', { class: 'brand-caption' + (brand ? '' : ' brand-caption--none'), text: brand || 'بدون برند' }),
          E('span', { class: 'tile-product__name', text: p.name }),
          E('span', { class: 'tile-product__price', text: plain(price) + ' تومان' }),
          E('span', { class: 'row__sub', text: fa(active.length ? active.reduce(function (n, v) { return n + Number(v.stock || 0); }, 0) : p.stock) + ' عدد' }),
          varSel,
          (function () { var b = btn('افزودن', { cls: 'btn--primary btn--sm', icon: 'plus', onClick: function () { var v = varSel ? variantById(p, varSel.value) : null; addToCart(p, v, 1); } }); b.disabled = !available && !(S.settings && S.settings.allow_negative_stock); return b; })()));
        pickerList.appendChild(col);
      });
    }
    function addToCart(p, variant, qty) {
      var existing = S.cart.filter(function (c) { return c.product_id === p.id && (c.variant_id || null) === (variant ? variant.id : null); })[0];
      var want = (existing ? existing.qty : 0) + (qty || 1);
      var chk = Calc.canSell(p, p.variants, variant ? variant.id : null, want, !!(S.settings && S.settings.allow_negative_stock));
      if (!chk.ok) { UI.toast(chk.message, 'warn'); return; }
      if (existing) existing.qty = want; else S.cart.push({ product_id: p.id, variant_id: variant ? variant.id : null, qty: qty || 1 });
      paintCart();
      if (!pickerSheet) { paintPicker(); }
    }
    pickerSearch.input.addEventListener('input', debounce(paintPicker, 120));

    function openPicker() {
      if (!pickerSheet) {
        paintPickerBrands();
        paintPicker();
        pickerSheet = UI.sheet({ title: 'افزودن کالا', size: 'wide', body: E('div', { class: 'stack' }, pickerSearch, pickerBrandChips, E('div', { class: 'grid grid--auto' }, pickerList)), actions: [{ label: 'بستن', value: null }], onClose: function () { pickerSheet = null; } });
      }
    }

    var addBtnFab = btn('افزودن کالا', { cls: 'btn--secondary btn--block', icon: 'plus', onClick: openPicker });

    var submitBtn = btn('ثبت سفارش', { cls: 'btn--primary btn--lg', icon: 'check', onClick: function () { return submit(); } });
    var bar = E('div', { id: 'no-submit-bar', class: 'glass glass--thick submit-bar' },
      E('span', { class: 'stack', style: 'gap:0' }, E('span', { class: 'row__sub', text: 'مبلغ کل' }), E('span', { class: 'no-total strong num', text: money(0) })),
      submitBtn);
    /* phone: one column, the summary bar floats above the tab bar.
       desktop: master-detail — customer + cart on the leading side,
       payment + summary on a sticky trailing column. */
    var colMain = E('div', { class: 'stack' }, custCard, E('div', { class: 'grid grid--2' }, addBtnFab, E('span')), cartBox);
    var colSide = E('div', { class: 'stack' }, payCard, bar);
    host.appendChild(E('div', { class: 'no-grid' }, colMain, colSide));

    async function submit() {
      return UI.withBusy(submitBtn, async function () {
        if (!S.cart.length) throw new Error('سبد خرید خالی است');
        d.customer = customer.value.trim(); d.phone = UI.normalizePhone(phone.value); d.address = address.value.trim(); d.postal_code = UI.normalizePostal(postal.value);
        if (!d.customer) throw new Error('نام مشتری الزامی است');
        if (!UI.isValidPhone(d.phone)) throw new Error('شماره تماس معتبر نیست');
        if (!d.address) throw new Error('نشانی الزامی است');
        if (!/^[0-9]{10}$/.test(d.postal_code)) throw new Error('کد پستی باید ۱۰ رقم باشد');
        var r = preview();
        var id = await DB.createOrder({
          items: S.cart.map(function (c) { return { product_id: c.product_id, variant_id: c.variant_id || null, qty: c.qty }; }),
          customer: d.customer, phone: d.phone, address: d.address, postal_code: d.postal_code,
          shipping_method: ship.value, method: method, shipping_payment_method: shipPay.value,
          discount: UI.parseInt10(discount.value) || 0, note: note.value.trim(),
          snapp_part: method === 'mixed' ? (UI.parseInt10(snappPart.value) || null) : null,
          cash_part: method === 'mixed' ? (UI.parseInt10(cashPart.value) || null) : null,
          snapp_multiplier: Number(mult.value) || null
        });
        S.cart = []; resetDraft();
        try { sessionStorage.removeItem('dium-order-draft'); } catch (e) {}
        await reloadOrders(); await reloadCatalog();
        UI.toast('سفارش ثبت شد — ' + money(r.total), 'ok');
        show('orders');
        var o = S.orders.filter(function (x) { return x.id === id; })[0];
        if (o) openOrder(o);
      });
    }

    paintCart();
    try { sessionStorage.setItem('dium-order-draft', '1'); } catch (e) {}
  };

  /* ================================================================ ORDERS */
  function orderNet(o) { return Number(o.net) - refundOf(o.id); }
  function orderProfit(o) { var p = Number(o.profit) || 0; returnsFor(o.id).forEach(function (r) { p -= (Number(r.refund_amount) || 0) - (Number(r.restock_cogs) || 0); }); return p; }
  function itemsSummary(o) { return (o.items || []).map(function (i) { return Brands.itemLabel(i) + ' ×' + fa(i.qty); }).join('، '); }

  RENDER.orders = function (host) {
    clear(host);
    var f = S.ordersFilter;
    host.appendChild(pageTitle('سفارش‌ها', 'پیگیری وضعیت، مرجوعی و تحویل پست', [
      btn('خروجی CSV', { cls: 'btn--secondary btn--sm', icon: 'download', onClick: function () { exportOrdersCSV(filtered()); } }),
      btn('ورود بارکد پست', { cls: 'btn--secondary btn--sm', icon: 'truck', onClick: openPostImport })
    ]));
    host.appendChild(UI.segmented([{ value: 'orders', label: 'سفارش‌ها' }, { value: 'customers', label: 'مشتری‌ها' }], S.ordersTab, function (v) { S.ordersTab = v; show('orders'); }, { label: 'بخش سفارش‌ها' }));
    if (S.ordersTab === 'customers') { renderCustomersInside(host); return; }

    var search = searchInput('نام، تلفن، بارکد یا کالا…', f.q);
    var statusChips = E('div', { class: 'cluster' });
    [['', 'همه'], ['new', 'جدید'], ['awaiting_snapp', 'در انتظار اسنپ'], ['paid', 'پرداخت‌شده'], ['settled', 'تسویه'], ['shipped', 'ارسال‌شده'], ['delivered', 'تحویل'], ['cancelled', 'لغو']].forEach(function (pair) {
      var b = E('button', { type: 'button', class: 'chip chip--filter' + (f.status === pair[0] ? ' is-active' : ''), text: pair[1] });
      b.addEventListener('click', function () { f.status = pair[0]; UI.qsa('button', statusChips).forEach(function (x) { x.classList.remove('is-active'); }); b.classList.add('is-active'); paint(); });
      statusChips.appendChild(b);
    });
    var pinnedChip = E('button', { type: 'button', class: 'chip chip--filter' + (f.pinned ? ' is-active' : ''), text: 'سنجاق‌شده' });
    pinnedChip.addEventListener('click', function () { f.pinned = !f.pinned; pinnedChip.classList.toggle('is-active', f.pinned); paint(); });
    statusChips.appendChild(pinnedChip);

    var list = E('div', { class: 'stack' });
    var bulk = E('div', { class: 'glass glass--thick bulk-bar', hidden: true });

    function filtered() {
      return S.orders.filter(function (o) {
        if (f.status && o.status !== f.status) return false;
        if (f.method && o.method !== f.method) return false;
        if (f.pinned && !o.pinned) return false;
        var day = (o.created_at || '').slice(0, 10);
        if (f.from && day < f.from) return false;
        if (f.to && day > f.to) return false;
        if (f.q) { var hay = [o.customer, o.phone, o.tracking, o.note, itemsSummary(o)].join(' ').toLowerCase(); if (hay.indexOf(f.q.trim().toLowerCase()) === -1) return false; }
        return true;
      });
    }
    function paint() {
      clear(list);
      var rows = filtered();
      if (!rows.length) { list.appendChild(UI.emptyState('سفارشی پیدا نشد', 'فیلتر را عوض کنید یا سفارش جدید ثبت کنید.', btn('سفارش جدید', { cls: 'btn--primary', icon: 'plus', onClick: function () { show('neworder'); } }))); paintBulk(); return; }
      rows.forEach(function (o) { list.appendChild(orderCard(o, paint)); });
      paintBulk();
    }
    function selectedIds() { return S.orders.filter(function (o) { return S.selected[o.id]; }).map(function (o) { return o.id; }); }
    function paintBulk() {
      var ids = selectedIds();
      bulk.hidden = ids.length === 0; clear(bulk);
      if (!ids.length) return;
      var target = select([{ value: '', label: 'انتخاب وضعیت…' }, { value: 'paid', label: 'دریافت پول' }, { value: 'settled', label: 'تسویه' }, { value: 'shipped', label: 'ارسال شد' }, { value: 'delivered', label: 'تحویل شد' }], '');
      bulk.appendChild(E('strong', { text: fa(ids.length) + ' سفارش' }));
      bulk.appendChild(target);
      bulk.appendChild(btn('اعمال', { cls: 'btn--primary btn--sm', onClick: function () {
        if (!target.value) return;
        UI.confirm('وضعیت ' + fa(ids.length) + ' سفارش به «' + UI.statusLabel(target.value) + '» تغییر کند؟').then(function (yes) {
          if (!yes) return;
          DB.bulkStatus(ids, target.value).then(function () { UI.toast('وضعیت سفارش‌ها تغییر کرد', 'ok'); S.selected = {}; reloadOrders().then(paint); }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
        });
      } }));
      bulk.appendChild(btn('لغو انتخاب', { cls: 'btn--quiet btn--sm', onClick: function () { S.selected = {}; paint(); } }));
    }
    search.input.addEventListener('input', debounce(function () { f.q = search.input.value; paint(); }, 140));
    host.appendChild(E('div', { class: 'cluster', style: 'gap:8px' }, search, statusChips));
    host.appendChild(bulk);
    host.appendChild(list);
    paint();
  };

  function orderCard(o, onChange) {
    var rets = returnsFor(o.id);
    var card = E('article', { class: 'card', 'data-order-id': o.id, style: 'cursor:pointer' });
    var head = E('div', { class: 'cluster cluster--between' },
      E('span', { style: 'display:inline-flex', onclick: function (e) { e.stopPropagation(); } }, E('label', { class: 'checkbox', style: 'min-height:auto' }, E('input', { type: 'checkbox', checked: !!S.selected[o.id], onchange: function (e) { if (e.target.checked) S.selected[o.id] = true; else delete S.selected[o.id]; if (onChange) onChange(); } }))),
      E('div', { class: 'grow' },
        E('div', { class: 'cluster' }, E('strong', { text: o.customer || 'بدون نام' }), UI.statusPill(o.status),
          o.pinned ? E('span', { class: 'pill pill--archive', text: 'سنجاق' }) : null,
          backorderBadge(o),
          rets.length ? E('span', { class: 'pill pill--warn', text: fa(rets.length) + ' مرجوعی' }) : null),
        E('span', { class: 'row__sub' }, E('span', { class: 'ltr', text: o.phone || '—' }), ' · ' + dateTime(o.created_at), o.tracking ? E('span', { class: 'ltr', text: ' · ' + o.tracking }) : null)),
      E('div', { class: 'row__trailing' }, E('strong', { class: 'num', text: money(o.total) }), E('span', { class: 'row__sub', text: UI.methodLabel(o.method) + ' · ' + UI.shippingLabel(o.shipping_method) })));
    card.appendChild(head);
    card.appendChild(E('p', { class: 'row__sub', style: 'margin:8px 0 0', text: itemsSummary(o) }));
    var acts = E('div', { class: 'cluster', style: 'gap:6px;margin-block-start:10px' });
    (UI.nextActions(o) || []).forEach(function (a) {
      acts.appendChild(btn(a.label, { cls: 'btn--sm ' + (a.danger ? 'btn--danger-quiet' : 'btn--primary'), onClick: function (e) { e.stopPropagation(); changeStatus(o, a.status, onChange); } }));
    });
    acts.appendChild(btn('جزئیات', { cls: 'btn--quiet btn--sm', onClick: function (e) { e.stopPropagation(); openOrder(o); } }));
    acts.appendChild(iconBtn('more', 'گزینه‌ها', '', function (e) { e.stopPropagation(); rowMenu(o, e.currentTarget, onChange); }));
    card.appendChild(acts);
    card.addEventListener('click', function () { openOrder(o); });
    return card;
  }

  function rowMenu(o, anchor, onChange) {
    UI.menu(anchor, [
      { label: o.pinned ? 'برداشتن سنجاق' : 'سنجاق', icon: 'pin', onClick: function () { DB.setPin(o.id, !o.pinned, o.pin_note).then(function () { o.pinned = !o.pinned; onChange(); }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); }); } },
      { label: 'ویرایش', icon: 'edit', onClick: function () { openEditOrder(o, onChange); } },
      { label: 'مرجوعی', icon: 'refresh', onClick: function () { openReturn(o); } },
      { label: 'ارسال فاکتور', icon: 'send', onClick: function () { DB.sendInvoice(o.id).then(function () { UI.toast('فاکتور به تلگرام ارسال شد', 'ok'); }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); }); } },
      { label: 'چاپ / PDF', icon: 'printer', onClick: function () { printInvoice(o); } },
      { sep: true },
      { label: 'حذف', icon: 'trash', danger: true, onClick: function () { deleteOrder(o, onChange); } }
    ], { label: 'گزینه‌های سفارش' });
  }

  /* A print-ready invoice: built into #print-root and shown by the print
     stylesheet, so «چاپ / PDF» uses the browser's own print dialog (save as
     PDF on every platform). */
  function printInvoice(o) {
    var rows = (o.items || []).map(function (i, n) {
      return '<tr>' +
        '<td>' + fa(n + 1) + '</td>' +
        '<td>' + UI.esc(Brands.itemLabel(i)) + '</td>' +
        '<td class="num">' + fa(i.qty) + '</td>' +
        '<td class="num">' + UI.esc(plain(i.sale)) + '</td>' +
        '<td class="num">' + UI.esc(plain(Number(i.qty) * Number(i.sale))) + '</td>' +
      '</tr>';
    }).join('');
    var html =
      '<div class="invoice" dir="rtl">' +
        '<header class="invoice__head">' +
          '<img src="/assets/logos/dium-tache-horizontal.svg" alt="دیوم" width="150" height="40">' +
          '<div class="invoice__title"><h1>فاکتور فروش</h1><span>دیوم — لوازم آرایشی</span></div>' +
        '</header>' +
        '<section class="invoice__meta">' +
          '<div><span>شماره سفارش</span><b class="ltr">' + UI.esc(String(o.id || '').slice(0, 8).toUpperCase()) + '</b></div>' +
          '<div><span>تاریخ</span><b>' + UI.esc(dateTime(o.created_at)) + '</b></div>' +
          '<div><span>وضعیت</span><b>' + UI.esc(UI.statusLabel(o.status)) + '</b></div>' +
        '</section>' +
        '<section class="invoice__party">' +
          '<div><span>مشتری</span><b>' + UI.esc(o.customer || '—') + '</b></div>' +
          '<div><span>موبایل</span><b class="ltr">' + UI.esc(o.phone || '—') + '</b></div>' +
          '<div class="invoice__wide"><span>آدرس</span><b>' + UI.esc(o.address || '—') +
            (o.postal_code ? ' — کد پستی ' + UI.esc(o.postal_code) : '') + '</b></div>' +
        '</section>' +
        '<table class="invoice__items"><thead><tr>' +
          '<th>#</th><th>کالا</th><th>تعداد</th><th>قیمت واحد</th><th>جمع</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table>' +
        '<section class="invoice__totals">' +
          '<div><span>جمع کالاها</span><b>' + UI.esc(money(o.sub)) + '</b></div>' +
          (Number(o.discount) > 0 ? '<div><span>تخفیف</span><b>− ' + UI.esc(money(o.discount)) + '</b></div>' : '') +
          '<div><span>هزینه ارسال (' + UI.esc(UI.shippingLabel(o.shipping_method)) + ')</span><b>' + UI.esc(money(o.shipping_fee)) + '</b></div>' +
          '<div class="invoice__grand"><span>مبلغ کل</span><b>' + UI.esc(money(o.total)) + '</b></div>' +
        '</section>' +
        '<section class="invoice__pay">' +
          '<div><span>روش پرداخت</span><b>' + UI.esc(UI.methodLabel(o.method)) + ' · ' + UI.esc(UI.shippingPaymentLabel(o.shipping_payment_method)) + '</b></div>' +
          (o.tracking ? '<div><span>کد رهگیری پست</span><b class="ltr">' + UI.esc(o.tracking) + '</b></div>' : '') +
        '</section>' +
        '<footer class="invoice__foot">دیوم — لوازم آرایشی</footer>' +
      '</div>';

    var root = document.getElementById('print-root');
    if (!root) { root = E('div', { id: 'print-root' }); document.body.appendChild(root); }
    root.innerHTML = html;
    var cleanup = function () {
      document.body.classList.remove('is-printing');
      root.innerHTML = '';
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    document.body.classList.add('is-printing');
    setTimeout(function () { try { window.print(); } catch (e) { cleanup(); } }, 80);
  }

  function changeStatus(o, target, onChange) {
    if (target === 'cancelled') {
      UI.confirm('سفارش «' + o.customer + '» لغو شود؟ موجودی و حساب اصلاح می‌شود.', { title: 'لغو سفارش', danger: true, okLabel: 'لغو سفارش' }).then(function (yes) {
        if (!yes) return;
        DB.setStatus(o.id, 'cancelled').then(function () { UI.toast('سفارش لغو شد', 'ok'); reloadOrders().then(onChange); }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
      });
      return;
    }
    var run = function (tracking) { DB.setStatus(o.id, target, tracking).then(function () { UI.toast('وضعیت به «' + UI.statusLabel(target) + '» تغییر کرد', 'ok'); reloadOrders().then(onChange); }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); }); };
    if (target === 'shipped') UI.prompt({ title: 'ارسال سفارش', label: 'بارکد رهگیری پست (اختیاری)', value: o.tracking || '', dir: 'ltr' }).then(function (t) { if (t !== null) run(t); });
    else UI.confirm('وضعیت سفارش «' + o.customer + '» به «' + UI.statusLabel(target) + '» تغییر کند؟').then(function (yes) { if (yes) run(); });
  }

  function deleteOrder(o, onChange) {
    UI.confirm('سفارش «' + o.customer + '» حذف شود؟', { title: 'حذف سفارش', danger: true, okLabel: 'حذف', detail: 'سفارش از فهرست حذف می‌شود، موجودی برمی‌گردد و از بخش «سابقه تغییرات» تنظیمات قابل بازگردانی است.' }).then(function (yes) {
      if (!yes) return;
      DB.adminDeleteOrder(o.id).then(function () { UI.toast('سفارش حذف شد؛ از تنظیمات قابل بازگردانی است', 'ok'); reloadOrders().then(onChange); }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
    });
  }

  function openOrder(o) {
    var rets = returnsFor(o.id);
    var boItems = backorderItemsOf(o);
    var body = E('div', { class: 'stack' },
      E('div', { class: 'cluster' }, UI.statusPill(o.status), E('span', { class: 'muted small', text: dateTime(o.created_at) }), o.tracking ? E('span', { class: 'chip', text: 'بارکد ' + o.tracking }) : null, backorderBadge(o)),
      boItems.length ? E('div', { class: 'card', style: 'padding:12px' },
        E('strong', { class: 'field__error', text: 'شامل کالای پیش‌فروش / موجود نیست در انبار' }),
        E('div', { class: 'stack', style: 'gap:4px;margin-top:6px' },
          boItems.map(function (i) { return E('span', { class: 'small', text: backorderLineText(i) }); }))) : null,
      E('div', { class: 'inset-list' },
        infoRow('مشتری', o.customer), infoRow('تلفن', o.phone, true), infoRow('نشانی', o.address), infoRow('کد پستی', o.postal_code, true),
        infoRow('پرداخت', UI.methodLabel(o.method) + ' · ' + UI.shippingLabel(o.shipping_method)),
        infoRow('پرداخت ارسال', UI.shippingPaymentLabel(o.shipping_payment_method)),
        o.note ? infoRow('یادداشت', o.note) : null),
      E('h3', { text: 'کالاها' }),
      dataTable(['کالا', 'تعداد', 'قیمت فروش', 'جمع'], (o.items || []).map(function (i) { return [Brands.itemLabel(i), fa(i.qty), plain(i.sale), plain(Number(i.qty) * Number(i.sale))]; })),
      E('div', { class: 'money-grid' },
        statCell('جمع کالاها', money(o.sub)), statCell('تخفیف', money(o.discount)), statCell('خالص', money(o.net)),
        statCell('ارسال', money(o.shipping_fee)), statCell('سود', money(orderProfit(o))), statCell('بهای تمام‌شده', money(o.cogs)),
        statCell('مبلغ کل', money(o.total), 'money-cell--total')),
      rets.length ? E('div', { class: 'stack' }, E('h3', { text: 'مرجوعی‌ها' }), E('div', { class: 'stack' }, rets.map(function (r) {
        return E('div', { class: 'row' }, E('span', { class: 'row__main' }, E('span', { class: 'row__title', text: money(r.refund_amount) + ' بازگشت' }), E('span', { class: 'row__sub', text: dateTime(r.created_at) + ' · ' + (r.refund_method === 'snapp' ? 'اسنپ‌پی' : 'نقدی') })),
          btn('ابطال', { cls: 'btn--sm btn--danger-quiet', onClick: function () { UI.confirm('این مرجوعی ابطال شود؟ موجودی و سود برمی‌گردد.', { danger: true, okLabel: 'ابطال' }).then(function (yes) { if (yes) DB.voidReturn(r.id).then(function () { UI.toast('مرجوعی ابطال شد', 'ok'); reloadOrders().then(function () { openOrder(o); }); }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); }); }); } }));
      }))) : null,
      E('h3', { text: 'زمان‌بندی وضعیت' }),
      E('div', { class: 'stack' }, (o.status_history || []).map(function (h) {
        return E('div', { class: 'row' }, E('span', { class: 'row__lead' }, UI.icon('check-circle', { size: 18 })),
          E('span', { class: 'row__main' }, E('span', { class: 'row__title', text: UI.statusLabel(h.status) }), E('span', { class: 'row__sub', text: dateTime(h.at) + (h.note ? ' — ' + h.note : '') })));
      })));
    var acts = [{ label: 'بستن', value: null }];
    var next = (UI.nextActions(o) || [])[0];
    if (next) acts.push({ label: next.label, cls: 'btn--primary', onClick: function (close) { close(); changeStatus(o, next.status, function () { show('orders'); }); } });
    acts.push({ label: 'ویرایش', onClick: function (close) { close(); openEditOrder(o, function () { show('orders'); }); } });
    acts.push({ label: 'چاپ / PDF', onClick: function (close) { close(); printInvoice(o); } });
    acts.push({ label: 'مرجوعی', onClick: function (close) { close(); openReturn(o); } });
    UI.sheet({ title: 'سفارش ' + (o.customer || ''), body: body, actions: acts });
  }
  function infoRow(k, v, ltr) { return E('div', { class: 'inset-row' }, E('span', { class: 'inset-row__main' }, E('span', { class: 'inset-row__sub', text: k }), E('span', { class: 'inset-row__title' + (ltr ? ' ltr' : ''), text: v || '—' }))); }

  function openEditOrder(o, onChange) {
    var items = (o.items || []).map(function (i) { return { product_id: i.product_id, variant_id: i.variant_id || null, name: i.name, variant_name: i.variant_name, qty: Number(i.qty) || 1, sale: Number(i.sale) || 0, cost: Number(i.cost) || 0 }; });
    var customer = input({ value: o.customer }); var phone = input({ value: o.phone, class: 'field__input ltr', dir: 'ltr' });
    var address = E('textarea', { class: 'field__input', rows: 2 }); address.value = o.address;
    var postal = input({ value: o.postal_code, class: 'field__input ltr', dir: 'ltr', maxlength: 10 });
    var note = E('textarea', { class: 'field__input', rows: 2 }); note.value = o.note || '';
    var discount = UI.moneyInput({ value: String(o.discount || 0) });
    var methodSelect = select([{ value: 'cash', label: 'نقدی' }, { value: 'snapp', label: 'اسنپ‌پی' }, { value: 'mixed', label: 'ترکیبی' }], o.method);
    var ship = select([{ value: 'post', label: 'پست' }, { value: 'courier', label: 'پیک' }], o.shipping_method);
    var shipPay = select([{ value: 'cash', label: 'نقدی/کارت' }, { value: 'snapp', label: 'اسنپ‌پی' }], o.shipping_payment_method);
    var mult = input({ value: String(o.snapp_multiplier || 1.15), class: 'field__input ltr', dir: 'ltr' });
    var cash = UI.moneyInput({ value: o.method === 'mixed' ? String(Math.max(0, Number(o.net) - Number(o.snapp_part) + Number(o.snapp_fee))) : '' });
    var snapp = UI.moneyInput({ value: o.method === 'mixed' ? String(o.snapp_part || '') : '' });
    var itemsBox = E('div', { class: 'stack' });
    var mixedFields = E('div', { class: 'grid grid--2', hidden: o.method !== 'mixed' }, UI.field('نقدی', cash), UI.field('اسنپ', snapp));
    var pickProducts = S.catalog.filter(function (p) { return !p.archived && (!hasVariants(p) || activeVariants(p).length > 0); });
    var pickProduct = select(pickProducts.map(function (p) { return { value: p.id, label: productDisplayName(p) }; }), pickProducts.length ? pickProducts[0].id : '');
    var pickVariant = E('select', { class: 'select' });
    var pickQty = UI.moneyInput({ value: '1', style: 'max-width:100px' });
    function fillVariantPicker() { clear(pickVariant); var p = productById(pickProduct.value); var active = p ? activeVariants(p) : []; if (active.length) { active.forEach(function (v) { pickVariant.appendChild(E('option', { value: v.id, text: v.name + ' — ' + plain(Calc.resolvePrice(p, v).sale) + ' تومان' })); }); pickVariant.disabled = false; } else { pickVariant.appendChild(E('option', { value: '', text: p ? 'محصول ساده' : 'کالایی نیست' })); pickVariant.disabled = true; } }
    pickProduct.addEventListener('change', fillVariantPicker); fillVariantPicker();
    function itemsNet() { var sub = items.reduce(function (sum, it) { var p = productById(it.product_id); var sale = it.sale; if (p) { try { sale = Calc.resolveLine(p, p.variants, it.variant_id, it.qty).sale; } catch (e) { sale = it.sale; } } return sum + (Number(it.qty) || 0) * (Number(sale) || 0); }, 0); return Math.max(0, sub - (UI.parseInt10(discount.value) || 0)); }
    function syncMixed(force) {
      mixedFields.hidden = methodSelect.value !== 'mixed';
      if (methodSelect.value !== 'mixed') return;
      var net = itemsNet(); var c = UI.parseInt10(cash.value);
      if (force || c == null || c <= 0 || c >= net || net <= 1) c = net > 1 ? Math.max(1, Math.min(net - 1, Math.floor(net / 2))) : 0;
      cash.value = plain(c);
      if (c > 0 && c < net) { try { snapp.value = plain(Calc.expectedSnappPart(net, c, Number(mult.value) || 1.15)); } catch (e) { snapp.value = ''; } } else snapp.value = '';
    }
    function paintItems() {
      clear(itemsBox);
      if (!items.length) { itemsBox.appendChild(E('p', { class: 'muted small', text: 'کالایی ندارد' })); return; }
      var tbl = E('table', { class: 'table' }, E('thead', {}, E('tr', {}, ['کالا', 'تعداد', 'جمع', ''].map(function (h) { return E('th', { text: h }); }))));
      var tb = E('tbody');
      items.forEach(function (it, idx) {
        var q = UI.moneyInput({ value: String(it.qty), style: 'max-width:80px' });
        q.addEventListener('change', function () { var n = UI.parseInt10(q.value); if (n == null || n < 1) { q.value = String(it.qty); return; } it.qty = n; paintItems(); syncMixed(false); });
        tb.appendChild(E('tr', {}, E('td', { text: Brands.itemLabel(it) }), E('td', {}, q), E('td', { class: 'num', text: money(Number(it.qty) * Number(it.sale)) }), E('td', {}, iconBtn('close', 'حذف کالا', 'btn--danger-quiet', function () { items.splice(idx, 1); paintItems(); syncMixed(false); }))));
      });
      tbl.appendChild(tb); itemsBox.appendChild(E('div', { class: 'table-wrap' }, tbl));
    }
    function addEditItem() {
      var p = productById(pickProduct.value); if (!p) throw new Error('کالایی انتخاب نشده است');
      var active = activeVariants(p); var vid = active.length ? pickVariant.value : null;
      if (active.length && !vid) throw new Error('نوع کالا را انتخاب کنید');
      var v = variantById(p, vid); var qty = Math.max(1, UI.parseInt10(pickQty.value) || 1);
      var existing = items.filter(function (it) { return it.product_id === p.id && (it.variant_id || null) === (v ? v.id : null); })[0];
      if (existing) existing.qty += qty; else { var price = Calc.resolvePrice(p, v); items.push({ product_id: p.id, variant_id: v ? v.id : null, name: p.name, variant_name: v ? v.name : null, brand: brandNameOf(p), legacy_name: false, qty: qty, sale: price.sale, cost: price.cost }); }
      paintItems(); syncMixed(false);
    }
    methodSelect.addEventListener('change', function () { if (methodSelect.value === 'mixed') syncMixed(true); else mixedFields.hidden = true; });
    cash.addEventListener('input', function () { if (methodSelect.value !== 'mixed') return; var net = itemsNet(); var c = UI.parseInt10(cash.value); if (c != null && c > 0 && c < net) { try { snapp.value = plain(Calc.expectedSnappPart(net, c, Number(mult.value) || 1.15)); } catch (e) {} } });
    discount.addEventListener('input', function () { if (methodSelect.value === 'mixed') syncMixed(false); });
    paintItems(); mixedFields.hidden = methodSelect.value !== 'mixed';
    var body = E('div', { class: 'stack' },
      E('p', { class: 'field__hint', text: 'ویرایش سفارش موجودی را اصلاح و مبلغ را با قیمت‌های فعلی کالا دوباره حساب می‌کند.' }),
      E('div', { class: 'grid grid--2' }, UI.field('نام مشتری', customer), UI.field('تلفن', phone)),
      UI.field('نشانی', address), UI.field('کد پستی', postal),
      E('h3', { text: 'کالاها' }), itemsBox,
      E('div', { class: 'grid grid--3' }, UI.field('افزودن کالا', pickProduct), UI.field('نوع', pickVariant), E('div', { class: 'field' }, E('label', { class: 'field__label', text: 'تعداد' }), E('div', { class: 'cluster' }, pickQty, btn('افزودن', { cls: 'btn--primary btn--sm', icon: 'plus', onClick: addEditItem })))),
      E('div', { class: 'grid grid--3' }, UI.field('تخفیف', discount), UI.field('روش پرداخت', methodSelect), UI.field('روش ارسال', ship)),
      E('div', { class: 'grid grid--2' }, UI.field('پرداخت ارسال', shipPay), UI.field('ضریب اسنپ', mult)),
      mixedFields, UI.field('یادداشت', note));
    UI.sheet({
      title: 'ویرایش سفارش', body: body,
      actions: [{ label: 'انصراف', value: null }, { label: 'ذخیره', cls: 'btn--primary', onClick: function (close, b) {
        return UI.withBusy(b, async function () {
          if (!customer.value.trim()) throw new Error('نام مشتری الزامی است');
          if (!address.value.trim()) throw new Error('نشانی الزامی است');
          if (!items.length) throw new Error('حداقل یک کالا لازم است');
          var data = { items: items.map(function (it) { return { product_id: it.product_id, variant_id: it.variant_id || null, qty: it.qty }; }), customer: customer.value.trim(), phone: phone.value.trim(), address: address.value.trim(), postal_code: UI.normalizePostal(postal.value), note: note.value.trim(), discount: UI.parseInt10(discount.value) || 0, method: methodSelect.value, shipping_method: ship.value, shipping_payment_method: shipPay.value, snapp_multiplier: Number(mult.value) || 1.15, tracking: o.tracking };
          if (methodSelect.value === 'mixed') {
            var net = itemsNet(); var cashN = UI.parseInt10(cash.value); var snappN = UI.parseInt10(snapp.value);
            if (cashN == null || cashN <= 0 || cashN >= net) throw new Error('مبلغ نقدی باید بین ۱ و مبلغ کالاها پس از تخفیف باشد');
            var expected = Calc.expectedSnappPart(net, cashN, Number(mult.value) || 1.15);
            if (snappN == null || Math.abs(snappN - expected) > 5000) throw new Error('مبلغ اسنپ‌پی با مبلغ نقدی هم‌خوانی ندارد؛ دوباره محاسبه کنید');
            data.cash_part = cashN; data.snapp_part = snappN;
          }
          await DB.adminUpdateOrder(o.id, data);
          close(true); UI.toast('سفارش ویرایش شد', 'ok');
          await Promise.all([reloadOrders(), reloadCatalog()]);
          if (onChange) onChange(); else show('orders');
        });
      } }]
    });
  }

  function openReturn(o) {
    var body = E('div', { class: 'stack' });
    var rows = []; var existing = returnsFor(o.id);
    var tbl = E('div', { class: 'stack' });
    (o.items || []).forEach(function (it, idx) {
      var prev = 0; existing.forEach(function (r) { (r.lines || []).forEach(function (l) { if (Number(l.item_index) === idx) prev += Number(l.qty) || 0; }); });
      var max = Math.max(0, Number(it.qty) - prev);
      var qty = UI.moneyInput({ value: '0', style: 'max-width:90px' }); qty.disabled = max === 0;
      var restock = E('input', { type: 'checkbox', checked: true });
      rows.push({ item_index: idx, qtyNode: qty, restock: restock, max: max });
      tbl.appendChild(E('div', { class: 'row' }, E('span', { class: 'row__main' }, E('span', { class: 'row__title', text: Brands.itemLabel(it) }), E('span', { class: 'row__sub', text: 'فروش ' + fa(it.qty) + ' · قبلاً مرجوع ' + fa(prev) + ' · قابل مرجوع ' + fa(max) })), qty, E('label', { class: 'checkbox' }, restock, 'برگشت به انبار')));
    });
    var refund = UI.moneyInput({ placeholder: 'خالی = محاسبه سرور' });
    var method = select([{ value: 'cash', label: 'نقدی/کارت' }, { value: 'snapp', label: 'اسنپ‌پی' }], o.method === 'snapp' ? 'snapp' : 'cash');
    var note = input({ placeholder: 'یادداشت (اختیاری)' });
    body.appendChild(E('p', { class: 'field__hint', text: 'تعداد مرجوعی هر ردیف را وارد کنید. مبلغ بازگشتی را خالی بگذارید تا سرور بر اساس قیمت فروش حساب کند.' }));
    body.appendChild(tbl);
    body.appendChild(E('div', { class: 'grid grid--2' }, UI.field('مبلغ بازگشتی (تومان)', refund), UI.field('روش بازگشت', method)));
    body.appendChild(UI.field('یادداشت', note));
    UI.sheet({ title: 'ثبت مرجوعی', body: body, actions: [{ label: 'انصراف', value: null }, { label: 'ثبت مرجوعی', cls: 'btn--primary', onClick: function (close, b) {
      return UI.withBusy(b, async function () {
        var lines = rows.filter(function (r) { var n = UI.parseInt10(r.qtyNode.value); r._qty = n == null ? 0 : n; return r._qty > 0; });
        lines.forEach(function (r) { if (r._qty > r.max) throw new Error('تعداد مرجوعی از فروش بیشتر است'); });
        if (!lines.length) throw new Error('حداقل یک ردیف مرجوعی وارد کنید');
        await DB.createReturn(o.id, lines.map(function (r) { return { item_index: r.item_index, qty: r._qty, restock: r.restock.checked }; }), refund.value.trim() === '' ? null : Calc.parseMoney(refund.value, 'مبلغ بازگشتی'), method.value, note.value.trim());
        close(true); UI.toast('مرجوعی ثبت شد', 'ok');
        await Promise.all([reloadOrders(), reloadCatalog()]); show('orders');
      });
    } }] });
  }

  /* ------------------------------------------------------------ customers */
  function renderCustomersInside(host) {
    var box = E('div', { class: 'stack' }); host.appendChild(box);
    var search = searchInput('جستجوی نام یا تلفن…', '');
    var sort = select([{ value: 'last', label: 'جدیدترین' }, { value: 'spent', label: 'بیشترین خرید' }, { value: 'orders', label: 'بیشترین سفارش' }, { value: 'name', label: 'نام' }], S.customersSort);
    var list = E('div', { class: 'stack' });
    box.appendChild(E('div', { class: 'cluster', style: 'gap:8px' }, search, E('span', { class: 'grow' }), sort,
      btn('خروجی CSV', { cls: 'btn--secondary btn--sm', icon: 'download', onClick: function () {
        UI.downloadCSV('dium-customers-' + UI.toLocalInputDate(new Date()) + '.csv', [['نام', 'تلفن', 'تعداد سفارش', 'مجموع خرید', 'میانگین', 'آخرین سفارش']].concat((S.customers || []).map(function (c) { return [c.name, c.phone, c.orders, c.spent, c.avg, date(c.last_at)]; })));
      } })));
    box.appendChild(list);
    function paint() {
      clear(list);
      var q = search.input.value.trim().toLowerCase();
      var rows = (S.customers || []).filter(function (c) { return !q || ((c.name || '') + ' ' + (c.phone || '')).toLowerCase().indexOf(q) !== -1; });
      if (!rows.length) { list.appendChild(UI.emptyState('مشتری‌ای پیدا نشد', 'مشتری‌ها از سفارش‌های ثبت‌شده ساخته می‌شوند.')); return; }
      rows.forEach(function (c) {
        list.appendChild(E('div', { class: 'row card', style: 'cursor:pointer' }, UI.avatar(c.name),
          E('span', { class: 'row__main' }, E('span', { class: 'row__title', text: c.name || 'بدون نام' }), E('span', { class: 'row__sub' }, E('span', { class: 'ltr', text: c.phone || '—' }), ' · ' + fa(c.orders) + ' سفارش · آخرین ' + date(c.last_at))),
          E('span', { class: 'row__trailing' }, E('strong', { class: 'num', text: money(c.spent) }), E('span', { class: 'row__sub', text: 'میانگین ' + money(c.avg) }))));
        list.lastChild.addEventListener('click', function () { S.ordersTab = 'orders'; S.ordersFilter.q = String(c.phone || '').slice(-10); show('orders'); });
      });
    }
    search.input.addEventListener('input', debounce(paint, 140));
    sort.addEventListener('change', function () { S.customersSort = sort.value; list.textContent = 'در حال بارگذاری…'; DB.customers(S.customersSort).then(function (rows) { S.customers = rows || []; paint(); }).catch(function (e) { clear(list); list.appendChild(UI.errorState('خطا', UI.errMessage(e))); }); });
    paint();
  }

  /* ----------------------------------------------------------- post PDF */
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script'); s.src = 'lib/pdfjs/pdf.min.js';
      s.onload = function () { if (!window.pdfjsLib) { reject(new Error('کتابخانه PDF بارگذاری نشد')); return; } window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdfjs/pdf.worker.min.js'; resolve(window.pdfjsLib); };
      s.onerror = function () { reject(new Error('کتابخانه PDF بارگذاری نشد؛ فایل‌های lib/pdfjs را بررسی کنید')); };
      document.head.appendChild(s);
    });
  }
  function openPostImport() {
    var file = E('input', { class: 'field__input ltr', type: 'file', accept: 'application/pdf', dir: 'ltr' });
    var overwrite = E('input', { type: 'checkbox' });
    var markShipped = E('input', { type: 'checkbox', checked: true });
    var resultBox = E('div', { class: 'stack' });
    var status = E('p', { class: 'field__hint' });
    var matches = [];
    file.addEventListener('change', async function () {
      var f = file.files && file.files[0]; if (!f) return;
      status.textContent = 'در حال خواندن PDF…'; clear(resultBox);
      try {
        var lib = await loadPdfJs(); var buf = await f.arrayBuffer();
        var doc = await lib.getDocument({ data: new Uint8Array(buf) }).promise; var pages = [];
        for (var i = 1; i <= doc.numPages; i++) { var page = await doc.getPage(i); var content = await page.getTextContent(); pages.push(content.items); }
        var parsed = PostImport.parseItems(pages); matches = PostImport.matchRows(parsed.rows, S.orders);
        status.textContent = fa(parsed.rows.length) + ' ردیف خوانده شد؛ ' + fa(parsed.skipped.length) + ' ردیف ناخوانا.';
        paintImport();
      } catch (e) { status.textContent = ''; resultBox.appendChild(UI.errorState('خطا', UI.errMessage(e), null)); }
    });
    function paintImport() {
      clear(resultBox);
      matches.forEach(function (m) {
        var sel = E('select', { class: 'select' });
        sel.appendChild(E('option', { value: '', text: '— انتخاب سفارش —' }));
        (m.candidates || []).forEach(function (c) { sel.appendChild(E('option', { value: c.order_id, text: c.customer + ' · ' + c.address + ' · ' + UI.statusLabel(c.status) })); });
        if (m.candidates && m.candidates.length === 1) sel.value = m.candidates[0].order_id;
        resultBox.appendChild(E('div', { class: 'row card' },
          E('span', { class: 'row__main' }, E('span', { class: 'row__title', text: m.row.recipient || 'ناخوانا' }), E('span', { class: 'row__sub ltr', text: m.row.barcode || '—' }), E('span', { class: 'row__sub', text: (m.row.city || '') + ' · ' + (m.row.weight || '') + ' گرم' })),
          sel));
        m._select = sel;
      });
    }
    UI.sheet({ title: 'ورود بارکدهای پست', body: E('div', { class: 'stack' }, E('p', { class: 'field__hint', text: 'فایل PDF لیست پست را انتخاب کنید؛ بارکدها با سفارش‌های پستی تطبیق داده می‌شوند.' }), UI.field('فایل PDF', file), E('label', { class: 'checkbox' }, overwrite, 'بارکدهای قبلی بازنویسی شوند'), E('label', { class: 'checkbox' }, markShipped, 'وضعیت «ارسال شد» ثبت شود'), status, resultBox), actions: [{ label: 'بستن', value: null }, { label: 'اعمال بارکدها', cls: 'btn--primary', onClick: function (close, b) {
      return UI.withBusy(b, async function () {
        var items = []; matches.forEach(function (m) { var id = m._select && m._select.value; if (id && m.row.barcode) items.push({ order_id: id, tracking: m.row.barcode }); });
        if (!items.length) throw new Error('هیچ ردیفی انتخاب نشده است');
        var res = await DB.bulkSetTracking(items, overwrite.checked, markShipped.checked);
        close(true); UI.toast(fa(res.updated) + ' بارکد ثبت شد' + (res.skipped && res.skipped.length ? '؛ ' + fa(res.skipped.length) + ' رد شد' : ''), 'ok');
        await reloadOrders(); show('orders');
      });
    } }] });
  }

  function exportOrdersCSV(rows) {
    rows = rows || S.orders;
    var csv = [['تاریخ', 'مشتری', 'تلفن', 'وضعیت', 'روش پرداخت', 'ارسال', 'بارکد', 'جمع کالا', 'تخفیف', 'خالص', 'ارسال', 'کل', 'سود', 'اسنپ', 'نقدی', 'واریز اسنپ', 'یادداشت']];
    rows.forEach(function (o) { csv.push([dateTime(o.created_at), o.customer, o.phone, UI.statusLabel(o.status), UI.methodLabel(o.method), UI.shippingLabel(o.shipping_method), o.tracking, o.sub, o.discount, o.net, o.shipping_fee, o.total, orderProfit(o), o.snapp_charge, o.cash_charge, o.snapp_deposit, o.note]); });
    UI.downloadCSV('dium-orders-' + UI.toLocalInputDate(new Date()) + '.csv', csv);
  }

  /* ============================================================ ACCOUNTING */
  function addDaysISO(iso, n) { var d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return UI.toLocalInputDate(d); }
  function jalaliMonthStart() {
    var now = new Date();
    try {
      var parts = new Intl.DateTimeFormat('en-US-u-ca-persian', { year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(now);
      var day = 1; parts.forEach(function (p) { if (p.type === 'day') day = Number(p.value) || 1; });
      var d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12); d.setDate(d.getDate() - (day - 1));
      return UI.toLocalInputDate(d);
    } catch (e) { return UI.toLocalInputDate(new Date(now.getFullYear(), now.getMonth(), 1)); }
  }
  function reportRange() {
    var today = UI.toLocalInputDate(new Date()); var key = S.reportKey;
    if (key === 'custom') return { from: S.reportFrom || today, to: S.reportTo || today };
    if (key === 'today') return { from: today, to: today };
    if (key === '7') return { from: addDaysISO(today, -6), to: today };
    if (key === '30') return { from: addDaysISO(today, -29), to: today };
    if (key === 'month') return { from: jalaliMonthStart(), to: today };
    return { from: addDaysISO(today, -29), to: today };
  }
  function daysBetween(from, to) { var a = new Date(from + 'T12:00:00'), b = new Date(to + 'T12:00:00'); return Math.max(1, Math.round((b - a) / 86400000) + 1); }

  RENDER.accounting = function (host) {
    clear(host);
    var range = reportRange();
    var grain = daysBetween(range.from, range.to) > 120 ? 'month' : daysBetween(range.from, range.to) > 45 ? 'week' : 'day';
    host.appendChild(pageTitle('حسابداری', 'فروش خالص، سود، هزینه‌ها و مطالبات', [
      btn('هزینه جدید', { cls: 'btn--primary btn--sm', icon: 'plus', onClick: function () { openExpense(null, function () { show('accounting'); }); } }),
      btn('خروجی سفارش‌ها', { cls: 'btn--secondary btn--sm', icon: 'download', onClick: function () { exportOrdersCSV(); } })
    ]));
    var period = UI.segmented([['today', 'امروز'], ['7', '۷ روز'], ['30', '۳۰ روز'], ['month', 'این ماه'], ['custom', 'بازه دلخواه']].map(function (p) { return { value: p[0], label: p[1] }; }), S.reportKey, function (v) { S.reportKey = v; if (v === 'custom' && !S.reportFrom) { S.reportFrom = range.from; S.reportTo = range.to; } show('accounting'); }, { label: 'بازه' });
    host.appendChild(E('div', { class: 'cluster' }, period));
    if (S.reportKey === 'custom') {
      var from = input({ type: 'date', value: range.from, class: 'field__input ltr', dir: 'ltr' });
      var to = input({ type: 'date', value: range.to, class: 'field__input ltr', dir: 'ltr' });
      host.appendChild(E('div', { class: 'cluster', style: 'gap:8px' }, UI.field('از', from), UI.field('تا', to), btn('نمایش', { cls: 'btn--primary btn--sm', onClick: function () { S.reportFrom = from.value || range.from; S.reportTo = to.value || range.to; show('accounting'); } })));
    }
    var box = E('div', { class: 'stack' }); host.appendChild(box); UI.skeleton(box, 5);
    Promise.all([DB.reportSummary(range.from, range.to), DB.reportSeries(range.from, range.to, grain), DB.reportProducts(range.from, range.to), DB.reportReceivables(), DB.reportInventory(), DB.expenses(range.from, range.to), DB.reportPaymentSplit(range.from, range.to), DB.reportExpenses(range.from, range.to), DB.reportBrands(range.from, range.to)])
      .then(function (res) {
        S.report = { summary: res[0], series: res[1], products: res[2], receivables: res[3], inventory: res[4], from: range.from, to: range.to, split: res[6], expenseReport: res[7], brands: res[8] };
        S.expenses = res[5];
        paintAccounting(box, range);
      }).catch(function (e) { clear(box); box.appendChild(UI.errorState('خطا در گزارش', UI.errMessage(e), function () { show('accounting'); })); });
  };

  function paintAccounting(host, range) {
    var r = S.report, sm = r.summary || {}, series = r.series || [], prod = r.products || {}, recv = r.receivables || {}, inv = r.inventory || {}, split = r.split || {}, expReport = r.expenseReport || { categories: [], total: 0 }, exp = S.expenses || [], brandReport = r.brands || { rows: [] };
    clear(host);
    host.appendChild(E('p', { class: 'muted small', text: 'بازه: ' + date(range.from) + ' تا ' + date(range.to) }));
    host.appendChild(E('div', { class: 'grid grid--3' },
      tile('فروش خالص', money(sm.net_sales)), tile('بهای تمام‌شده', money(sm.cogs)),
      tile('سود ناخالص', money(sm.gross_profit), null), tile('هزینه‌ها', money(sm.expenses)),
      tile('سود خالص', money(sm.net_profit)), tile('سفارش‌ها', fa(sm.order_count), { dir: 'up', text: 'میانگین ' + money(sm.avg_order) }),
      tile('مرجوعی', money(sm.returns_total)), tile('مطالبه اسنپ‌پی', money(sm.snapp_receivable)), tile('ارزش انبار', money(sm.inventory_cost))));
    host.appendChild(card([E('div', { class: 'cluster cluster--between' }, E('h3', { text: 'روند فروش و سود' }), btn('CSV', { cls: 'btn--sm btn--quiet', icon: 'download', onClick: function () { exportSeriesCSV(series); } })), UI.chartLine(series)]));
    var brandRows = (brandReport.rows || []);
    function brandLabel(row) { return row.brandless ? 'بدون برند' : (row.brand || 'بدون برند'); }
    host.appendChild(card([
      E('div', { class: 'cluster cluster--between' },
        E('h3', { text: 'گزارش برند' }),
        btn('CSV', { cls: 'btn--sm btn--quiet', icon: 'download', onClick: function () { exportBrandsCSV(brandRows); } })),
      brandRows.length
        ? E('div', { class: 'grid grid--split' },
          dataTable(['برند', 'فروش', 'بهای تمام‌شده', 'سود ناخالص', 'حاشیه', 'تعداد', 'سهم سود', 'ارزش انبار', 'کم‌موجود'],
            brandRows.map(function (row) {
              return [
                brandLabel(row), plain(row.sales), plain(row.cogs), plain(row.gross_profit),
                pct(row.margin), fa(row.units), pct(row.share), plain(row.stock_cost), fa(row.low_stock)
              ];
            })),
          E('div', { class: 'stack' },
            UI.chartBars(brandRows.filter(function (row) { return Number(row.gross_profit) !== 0; })
              .map(function (row) { return { label: brandLabel(row), value: row.gross_profit, text: UI.fmtMoney(row.gross_profit) }; })),
            E('p', { class: 'muted small', text: 'سود ناخالص پیش از هزینه‌ها — جمع ' + money(brandReport.total_profit || 0) })))
        : E('p', { class: 'muted small', text: 'در این بازه فروشی برای برندها ثبت نشده است.' })
    ]));
    var left = E('div', { class: 'stack' }), right = E('div', { class: 'stack' });
    left.appendChild(card([E('div', { class: 'cluster cluster--between' }, E('h3', { text: 'پرفروش‌ترین (تعداد)' }), btn('CSV', { cls: 'btn--sm btn--quiet', icon: 'download', onClick: function () { exportProductsCSV(prod.top_qty || [], 'dium-top-qty'); } })), dataTable(['کالا', 'برند', 'تعداد', 'فروش', 'سود'], (prod.top_qty || []).map(function (p) { return [p.label || p.name, p.brand || '—', fa(p.qty), plain(p.sales), plain(p.profit)]; }), 'هنوز فروشی در این بازه نیست')]));
    left.appendChild(card([E('div', { class: 'cluster cluster--between' }, E('h3', { text: 'سودآورترین کالاها (۱۰)' }), btn('CSV', { cls: 'btn--sm btn--quiet', icon: 'download', onClick: function () { exportProductsCSV(prod.top_profit || [], 'dium-top-profit'); } })), UI.chartBars((prod.top_profit || []).map(function (p) { return { label: p.label || p.name, value: p.profit, text: UI.fmtMoney(p.profit) }; }))]));
    left.appendChild(card([E('div', { class: 'cluster cluster--between' }, E('h3', { text: 'هزینه‌ها' }), btn('CSV', { cls: 'btn--sm btn--quiet', icon: 'download', onClick: function () { exportExpensesCSV(exp); } })), expenseBlock(exp, expReport)]));
    right.appendChild(card([E('div', { class: 'cluster cluster--between' }, E('h3', { text: 'ترکیب پرداخت' }), btn('CSV', { cls: 'btn--sm btn--quiet', icon: 'download', onClick: function () { exportPaymentSplitCSV(split); } })), UI.chartBars([{ label: 'نقدی', value: split.cash, text: UI.fmtMoney(split.cash) }, { label: 'اسنپ‌پی', value: split.snapp, text: UI.fmtMoney(split.snapp) }, { label: 'ترکیبی', value: split.mixed, text: UI.fmtMoney(split.mixed) }]), E('p', { class: 'muted small', text: 'جمع: ' + money(split.total) + ' — برابر فروش خالص بازه' })]));
    right.appendChild(card([E('div', { class: 'cluster cluster--between' }, E('h3', { text: 'مطالبات و کارها' }), btn('CSV', { cls: 'btn--sm btn--quiet', icon: 'download', onClick: function () { exportReceivablesCSV(recv); } })), E('div', { class: 'grid grid--2' }, recvCard('در انتظار اسنپ‌پی', recv.awaiting_snapp), recvCard('آماده ارسال', recv.ready_to_ship), recvCard('در راه', recv.not_arrived), recvCard('بدون بارکد', recv.tracking_missing))]));
    right.appendChild(card([E('div', { class: 'cluster cluster--between' }, E('h3', { text: 'موجودی و کم‌موجودها' }), btn('CSV', { cls: 'btn--sm btn--quiet', icon: 'download', onClick: function () { exportInventoryCSV(inv); } })),
      E('div', { class: 'grid grid--3' }, tile('واحد انبار', fa(inv.units || 0)), tile('ارزش خرید', money(inv.value_cost)), tile('ارزش فروش', money(inv.value_sale))),
      (prod.low_stock || []).concat(prod.out_of_stock || []).length ? E('div', { class: 'cluster' }, (prod.low_stock || []).map(function (p) { return E('span', { class: 'chip', text: Brands.displayName(p.name, p.brand) + ' · ' + fa(p.stock) }); }).concat((prod.out_of_stock || []).map(function (p) { return E('span', { class: 'chip', text: Brands.displayName(p.name, p.brand) + ' · ناموجود' }); }))) : E('p', { class: 'muted small', text: 'همه موجودی‌ها بالای حد هشدار است.' })]));
    host.appendChild(E('div', { class: 'grid grid--split' }, left, right));
  }
  function recvCard(title, data) { data = data || {}; return E('div', { class: 'tile-kpi' }, E('span', { class: 'tile-kpi__label', text: title }), E('span', { class: 'tile-kpi__value', text: fa(data.count || 0) }), E('span', { class: 'row__sub', text: data.amount != null ? money(data.amount) : '' })); }
  function dataTable(headers, rows, empty) {
    if (!rows.length) return E('p', { class: 'muted small', text: empty || 'داده‌ای نیست' });
    var box = E('div', { class: 'data-list' });
    rows.forEach(function (row) {
      var item = E('div', { class: 'data-item' },
        E('div', { class: 'data-item__title', text: row[0] == null ? '' : String(row[0]) }));
      var cells = E('div', { class: 'data-item__cells' });
      for (var i = 1; i < headers.length; i++) {
        cells.appendChild(E('div', { class: 'data-item__cell' },
          E('span', { class: 'data-item__label', text: headers[i] }),
          E('span', { class: 'data-item__value', text: row[i] == null ? '' : String(row[i]) })));
      }
      item.appendChild(cells);
      box.appendChild(item);
    });
    return box;
  }
  function expenseBlock(exp, expReport) {
    var box = E('div', { class: 'stack' }); var report = expReport || {}; var cats = report.categories || [];
    var total = report.total != null ? Number(report.total) : exp.reduce(function (n, e) { return n + Number(e.amount || 0); }, 0);
    box.appendChild(E('p', { class: 'muted small', text: 'جمع این بازه: ' + money(total) }));
    if (cats.length) { box.appendChild(UI.chartBars(cats.map(function (c) { return { label: c.category, value: c.amount, text: UI.fmtMoney(c.amount) }; }))); box.appendChild(btn('CSV دسته‌ها', { cls: 'btn--sm btn--quiet', icon: 'download', onClick: function () { exportExpenseCatsCSV(cats); } })); }
    else box.appendChild(E('p', { class: 'muted small', text: 'هزینه‌ای ثبت نشده است' }));
    exp.slice(0, 20).forEach(function (e) {
      box.appendChild(E('div', { class: 'row' }, E('span', { class: 'row__main' }, E('span', { class: 'row__title', text: e.category }), E('span', { class: 'row__sub', text: date(e.spent_on) + (e.note ? ' · ' + e.note : '') })), E('span', { class: 'num strong', text: money(e.amount) }),
        iconBtn('edit', 'ویرایش', '', function () { openExpense(e, function () { show('accounting'); }); }),
        iconBtn('trash', 'حذف', 'btn--danger-quiet', function () { UI.confirm('این هزینه حذف شود؟', { danger: true, okLabel: 'حذف' }).then(function (yes) { if (yes) DB.deleteExpense(e.id).then(function () { UI.toast('هزینه حذف شد', 'ok'); show('accounting'); }).catch(function (err) { UI.toast(UI.errMessage(err), 'err'); }); }); })));
    });
    return box;
  }
  function openExpense(exp, after) {
    var today = UI.toLocalInputDate(new Date());
    var dateI = input({ type: 'date', value: exp ? exp.spent_on : today, class: 'field__input ltr', dir: 'ltr' });
    var amount = UI.moneyInput({ value: exp ? String(exp.amount) : '', placeholder: '۰' });
    var cat = input({ value: exp ? exp.category : '', list: 'expense-cats', placeholder: 'دسته هزینه' });
    var cats = E('datalist', { id: 'expense-cats' }, (S.settings.expense_categories || []).map(function (c) { return E('option', { value: c }); }));
    var note = input({ value: exp ? exp.note : '', placeholder: 'توضیح (اختیاری)' });
    UI.sheet({ title: exp ? 'ویرایش هزینه' : 'هزینه جدید', body: E('div', { class: 'stack' }, E('div', { class: 'grid grid--2' }, UI.field('تاریخ', dateI), UI.field('مبلغ (تومان)', amount)), UI.field('دسته', cat), cats, UI.field('یادداشت', note)), actions: [{ label: 'انصراف', value: null }, { label: 'ذخیره', cls: 'btn--primary', onClick: function (close, b) {
      return UI.withBusy(b, async function () {
        var amt = Calc.parseMoney(amount.value, 'مبلغ'); if (!cat.value.trim()) throw new Error('دسته هزینه الزامی است');
        if (exp) await DB.updateExpense(exp.id, { spent_on: dateI.value, amount: amt, category: cat.value.trim(), note: note.value.trim() });
        else await DB.addExpense({ spent_on: dateI.value, amount: amt, category: cat.value.trim(), note: note.value.trim() });
        close(true); UI.toast('هزینه ذخیره شد', 'ok'); if (after) after();
      });
    } }] });
  }
  function csvName(prefix) { return prefix + '-' + UI.toLocalInputDate(new Date()) + '.csv'; }
  function exportProductsCSV(rows, prefix) { UI.downloadCSV(csvName(prefix || 'dium-products'), [['کالا', 'برند', 'تعداد', 'فروش', 'سود']].concat(rows.map(function (p) { return [p.label || p.name, p.brand || '', p.qty, p.sales, p.profit]; }))); }
  function exportSeriesCSV(series) { UI.downloadCSV(csvName('dium-series'), [['بازه', 'فروش خالص', 'سود', 'سفارش‌ها']].concat((series || []).map(function (s) { return [s.bucket, s.net_sales, s.profit, s.orders]; }))); }
  function exportPaymentSplitCSV(split) { split = split || {}; UI.downloadCSV(csvName('dium-payment-split'), [['روش پرداخت', 'مبلغ'], ['نقدی', split.cash || 0], ['اسنپ‌پی', split.snapp || 0], ['ترکیبی', split.mixed || 0], ['جمع', split.total || 0]]); }
  function exportExpenseCatsCSV(cats) { UI.downloadCSV(csvName('dium-expense-categories'), [['دسته', 'مبلغ']].concat((cats || []).map(function (c) { return [c.category, c.amount]; }))); }
  function exportExpensesCSV(exp) { UI.downloadCSV(csvName('dium-expenses'), [['تاریخ', 'دسته', 'مبلغ', 'یادداشت']].concat((exp || []).map(function (e) { return [e.spent_on, e.category, e.amount, e.note || '']; }))); }
  function exportReceivablesCSV(recv) { recv = recv || {}; UI.downloadCSV(csvName('dium-receivables'), [['بخش', 'تعداد', 'مبلغ'], ['در انتظار اسنپ‌پی', (recv.awaiting_snapp || {}).count || 0, (recv.awaiting_snapp || {}).amount || 0], ['آماده ارسال', (recv.ready_to_ship || {}).count || 0, (recv.ready_to_ship || {}).amount || 0], ['در راه', (recv.not_arrived || {}).count || 0, (recv.not_arrived || {}).amount || 0], ['بدون بارکد', (recv.tracking_missing || {}).count || 0, '']]); }
  function exportInventoryCSV(inv) { inv = inv || {}; UI.downloadCSV(csvName('dium-inventory'), [['کالا', 'برند', 'نوع', 'موجودی', 'قیمت خرید', 'قیمت فروش']].concat((inv.rows || []).map(function (row) { return [row.name, row.brand || '', row.variant_name || '', row.stock, row.cost, row.sale]; }))); }
  function exportWatchlistCSV(prod) { prod = prod || {}; var rows = []; (prod.low_stock || []).forEach(function (p) { rows.push([p.name, p.brand || '', 'کم‌موجود', p.stock]); }); (prod.out_of_stock || []).forEach(function (p) { rows.push([p.name, p.brand || '', 'ناموجود', p.stock]); }); (prod.slow || []).forEach(function (p) { rows.push([p.name, p.brand || '', 'کم‌فروش', p.stock]); }); UI.downloadCSV(csvName('dium-stock-watchlist'), [['کالا', 'برند', 'وضعیت', 'موجودی']].concat(rows)); }
  function exportBrandsCSV(rows) {
    UI.downloadCSV(csvName('dium-brands'), [['برند', 'فروش', 'بهای تمام‌شده', 'سود ناخالص', 'حاشیه', 'تعداد', 'سهم سود', 'ارزش انبار', 'کم‌موجود']]
      .concat((rows || []).map(function (r) {
        return [r.brandless ? 'بدون برند' : (r.brand || ''), r.sales, r.cogs, r.gross_profit, r.margin, r.units, r.share, r.stock_cost, r.low_stock];
      })));
  }

  /* ============================================================== BRANDS */
  RENDER.brands = function (host) {
    clear(host);
    var counts = brandCounts();
    var unbranded = (S.catalog || []).filter(function (p) { return !p.brand_id; });
    var cleanupState = { strip: true, selected: {} };
    var lastBatch = null;

    host.appendChild(pageTitle('مدیریت برندها', 'نام برند، محصولات هر برند و پاک‌سازی نام‌های قدیمی', [
      btn('برند جدید', { cls: 'btn--primary', icon: 'plus', onClick: createBrand }),
      btn('محصولات', { cls: 'btn--secondary', icon: 'products', onClick: function () { show('products'); } })
    ]));

    var cleanupBox = E('div', { class: 'stack' });
    var listBox = E('div', { class: 'stack' });
    host.appendChild(cleanupBox);
    host.appendChild(listBox);
    paintCleanup();
    paintList();
    loadLastBatch();

    /* -------------------------------------------------- brand list ---- */
    function paintList() {
      clear(listBox);
      var brands = (S.brands || []).slice().sort(function (a, b) { return Brands.compareFa(a.name, b.name); });
      listBox.appendChild(card([
        E('div', { class: 'cluster cluster--between' },
          E('h3', { text: 'برندها' }),
          E('span', { class: 'chip', text: fa(brands.length) + ' برند' })),
        brands.length
          ? E('div', { class: 'stack' }, brands.map(brandRow))
          : E('p', { class: 'muted small', text: 'هنوز برندی ثبت نشده است. با «برند جدید» شروع کنید.' })
      ]));
    }

    function brandRow(b) {
      var n = counts[b.id] || 0;
      return E('div', { class: 'row', 'data-brand-id': b.id },
        E('span', { class: 'row__main' },
          E('span', { class: 'row__title' },
            E('strong', { text: b.name }),
            b.archived ? E('span', { class: 'pill pill--archive', text: 'بایگانی' }) : null),
          E('span', { class: 'row__sub', text: fa(n) + ' محصول' })),
        iconBtn('edit', 'تغییر نام', '', function () { renameBrand(b); }),
        iconBtn('image', 'صفحه فروشگاه', '', function () { editBrandStorefront(b); }),
        iconBtn('tag', 'ادغام در برند دیگر', '', function () { mergeBrand(b); }),
        b.archived
          ? iconBtn('refresh', 'بازگردانی', '', function () { archiveBrand(b, false); })
          : iconBtn('box', 'بایگانی', '', function () { archiveBrand(b, true); }),
        iconBtn('trash', 'حذف', 'btn--danger-quiet', function () { removeBrand(b, n); }));
    }

    function createBrand() {
      UI.prompt({ title: 'برند جدید', label: 'نام برند', placeholder: 'مثلاً شارلوت' }).then(function (name) {
        if (name == null || !name.trim()) return;
        runAction(function () { return DB.saveBrand(null, name.trim()); }, function () {
          UI.toast('برند ساخته شد', 'ok');
          reloadCatalog().then(function () { show('brands'); });
        });
      });
    }

    function renameBrand(b) {
      UI.prompt({ title: 'تغییر نام برند', label: 'نام جدید', value: b.name }).then(function (name) {
        if (name == null || !name.trim()) return;
        runAction(function () { return DB.saveBrand(b.id, name.trim()); }, function () {
          UI.toast('نام برند تغییر کرد؛ تاریخچه سفارش‌ها تغییر نمی‌کند', 'ok');
          reloadCatalog().then(function () { show('brands'); });
        });
      });
    }

    function editBrandStorefront(b) {
      DB.brandStorefront(b.id).then(function (row) {
        var current = row || {};
        var slugI = input({ value: current.slug || '', placeholder: 'charlotte-tilbury', dir: 'ltr' });
        var descI = E('textarea', { class: 'field__input', rows: 3, placeholder: 'توضیح کوتاه برای صفحه برند' });
        descI.value = current.description || '';
        var logo = { file: null, remove: false, url: current.logo_path ? DB.mediaUrl(current.logo_path) : '' };
        var logoInput = E('input', { type: 'file', accept: 'image/*', hidden: true });
        var logoPreview = E('img', { class: 'thumb', alt: '', style: 'width:96px;height:96px;object-fit:contain;background:var(--surface-inset)' });
        var logoPlaceholder = E('span', { class: 'thumb thumb--placeholder', style: 'width:96px;height:96px', text: (b.name || '?').trim().charAt(0) || '?' });
        var removeLogoBtn = btn('حذف عکس', { icon: 'trash', cls: 'btn--quiet btn--sm' });
        function paintLogo() {
          var has = !!logo.url && !logo.remove;
          logoPreview.style.display = has ? '' : 'none';
          logoPlaceholder.style.display = has ? 'none' : '';
          if (has) logoPreview.src = logo.url; else logoPreview.removeAttribute('src');
          removeLogoBtn.hidden = !has;
        }
        paintLogo();
        logoInput.addEventListener('change', function () {
          var file = logoInput.files && logoInput.files[0];
          if (!file) return;
          logo.file = file; logo.remove = false; logo.url = URL.createObjectURL(file);
          logoInput.value = '';
          paintLogo();
        });
        removeLogoBtn.addEventListener('click', function () {
          logo.file = null; logo.remove = true; logo.url = '';
          paintLogo();
        });
        var body = E('div', { class: 'stack' },
          UI.field('نشانی برند (slug)', slugI, 'حروف انگلیسی کوچک، عدد و خط تیره'),
          UI.field('توضیح برند', descI, 'توضیح کوتاه برای صفحه برند'),
          E('div', { class: 'field' },
            E('label', { class: 'field__label', text: 'لوگوی برند' }),
            E('div', { class: 'cluster', style: 'gap:12px;align-items:center' },
              logoPreview, logoPlaceholder,
              E('div', { class: 'stack', style: 'gap:6px' },
                E('div', { class: 'cluster' },
                  btn('انتخاب عکس', { icon: 'image', cls: 'btn--secondary btn--sm', onClick: function () { logoInput.click(); } }),
                  removeLogoBtn),
                E('span', { class: 'field__hint', text: 'ترجیحاً مربعی با پس‌زمینه شفاف یا روشن. عکس فشرده می‌شود.' }))),
            logoInput));
        UI.sheet({
          title: 'صفحه فروشگاه برند',
          body: body,
          actions: [
            { label: 'انصراف', value: null },
            { label: 'ذخیره', cls: 'btn--primary', onClick: function (close, button) {
              var slug = slugI.value.trim().toLowerCase();
              return (async function () {
                button.disabled = true;
                var old = button.textContent;
                button.textContent = 'در حال ذخیره…';
                try {
                  var logoPath = current.logo_path || '';
                  if (logo.remove) logoPath = '';
                  if (logo.file) logoPath = await DB.uploadProductMedia(logo.file);
                  await DB.saveBrandStorefront(b.id, {
                    slug: slug,
                    description: descI.value.trim(),
                    logo_path: logoPath,
                    banner_path: current.banner_path || ''
                  });
                  UI.toast('اطلاعات فروشگاه برند ذخیره شد', 'ok');
                  close(true);
                } catch (e) {
                  button.disabled = false;
                  button.textContent = old;
                  throw e;
                }
              })();
            } }
          ]
        });
      }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); });
    }

    function archiveBrand(b, archived) {
      runAction(function () { return DB.archiveBrand(b.id, archived); }, function () {
        UI.toast(archived ? 'برند بایگانی شد' : 'برند بازگردانی شد', 'ok');
        reloadCatalog().then(function () { show('brands'); });
      });
    }

    function removeBrand(b, n) {
      if (n > 0) { UI.toast('این برند در ' + fa(n) + ' محصول استفاده شده است', 'warn'); return; }
      UI.confirm('برند «' + b.name + '» حذف شود؟', { title: 'حذف برند', danger: true, okLabel: 'حذف' }).then(function (yes) {
        if (!yes) return;
        runAction(function () { return DB.deleteBrand(b.id); }, function () {
          UI.toast('برند حذف شد', 'ok');
          reloadCatalog().then(function () { show('brands'); });
        });
      });
    }

    function mergeBrand(b) {
      var others = (S.brands || []).filter(function (x) { return x.id !== b.id && !x.archived; });
      if (!others.length) { UI.toast('برند دیگری برای ادغام نیست', 'warn'); return; }
      var sel = select(others.map(function (x) {
        return { value: x.id, label: x.name + ' (' + fa(counts[x.id] || 0) + ' محصول)' };
      }), others[0].id);
      UI.sheet({
        title: 'ادغام «' + b.name + '»',
        body: E('div', { class: 'stack' },
          E('p', { class: 'field__hint', text: 'همه محصولات به برند مقصد منتقل می‌شوند و «' + b.name + '» بایگانی می‌شود. متن سفارش‌های قدیمی دست‌نخورده می‌ماند.' }),
          UI.field('برند مقصد', sel)),
        actions: [{ label: 'انصراف', value: null }, {
          label: 'ادغام', cls: 'btn--primary', onClick: function (close, b2) {
            return UI.withBusy(b2, async function () {
              var moved = await DB.mergeBrands(b.id, sel.value);
              close(true);
              UI.toast(fa(moved) + ' محصول منتقل شد', 'ok');
              await reloadCatalog();
              show('brands');
            });
          }
        }]
      });
    }

    /* ------------------------------------------- cleanup suggestions --- */
    function paintCleanup() {
      clear(cleanupBox);
      if (!unbranded.length) {
        cleanupBox.appendChild(card([E('p', { class: 'muted small', text: 'همه محصولات برند دارند. چیزی برای پاک‌سازی نمانده است.' })]));
        return;
      }
      var suggestions = Brands.suggestSplit(S.catalog);
      suggestions.forEach(function (s) { if (cleanupState.selected[s.key] === undefined) cleanupState.selected[s.key] = true; });

      var strip = E('input', {
        type: 'checkbox', checked: cleanupState.strip,
        onchange: function (e) { cleanupState.strip = e.target.checked; paintCleanup(); }
      });
      var undoWrap = E('span', { hidden: true },
        btn('بازگردانی آخرین تغییر', { cls: 'btn--quiet btn--sm', icon: 'history', onClick: undo }));
      undoWrap.hidden = !lastBatch;

      var rowsBox = E('div', { class: 'stack' });
      suggestions.forEach(function (s) {
        var check = E('input', {
          type: 'checkbox', checked: cleanupState.selected[s.key] !== false,
          onchange: function (e) { cleanupState.selected[s.key] = e.target.checked; }
        });
        var preview = s.productIds.slice(0, 3).map(function (id) {
          var p = productById(id);
          if (!p) return null;
          var after = cleanupState.strip ? Brands.stripBrand(p.name, s.label) : p.name;
          return after === p.name ? p.name : (p.name + ' ← ' + after);
        }).filter(Boolean);
        rowsBox.appendChild(E('div', { class: 'suggest-row' },
          E('label', { class: 'checkbox' }, check, E('strong', { text: s.label })),
          E('span', { class: 'chip', text: fa(s.count) + ' محصول' }),
          E('span', { class: 'chip', text: s.position === 'end' ? 'انتهای نام' : 'ابتدای نام' }),
          E('div', { class: 'suggest-row__preview' },
            preview.map(function (t) { return E('span', { class: 'tiny', text: t }); }))));
      });

      cleanupBox.appendChild(card([
        E('div', { class: 'cluster cluster--between' },
          E('h3', { text: 'پاک‌سازی خودکار' }),
          E('span', { class: 'chip', text: fa(unbranded.length) + ' محصول بدون برند' })),
        E('p', { class: 'field__hint', text: 'برندهای پیشنهادی از پرتکرارترین بخش نام محصولات ساخته می‌شوند. هیچ تغییری تا تأیید شما اعمال نمی‌شود.' }),
        suggestions.length ? rowsBox : E('p', { class: 'muted small', text: 'پیشنهاد روشنی پیدا نشد؛ می‌توانید برند را از فرم محصول انتخاب کنید.' }),
        E('label', { class: 'checkbox' }, strip, 'حذف نام برند از نام محصول'),
        E('div', { class: 'cluster' },
          suggestions.length ? btn('اعمال پیشنهادهای انتخاب‌شده', { cls: 'btn--primary', icon: 'check', onClick: applySuggestions }) : null,
          undoWrap)
      ]));
    }

    function applySuggestions(e) {
      return UI.withBusy(e.currentTarget, async function () {
        var suggestions = Brands.suggestSplit(S.catalog);
        var chosen = suggestions.filter(function (s) { return cleanupState.selected[s.key] !== false; });
        if (!chosen.length) throw new Error('حداقل یک پیشنهاد را انتخاب کنید');
        var assigned = {};
        var total = 0;
        for (var i = 0; i < chosen.length; i++) {
          var s = chosen[i];
          var ids = s.productIds.filter(function (id) { return !assigned[id]; });
          if (!ids.length) continue;
          var existing = (S.brands || []).filter(function (b) {
            return !b.archived && Brands.nameKey(b.name) === s.key;
          })[0];
          var brandId = existing ? existing.id : await DB.saveBrand(null, s.label);
          await DB.setProductsBrand(ids, brandId, cleanupState.strip);
          ids.forEach(function (id) { assigned[id] = true; });
          total += ids.length;
        }
        await reloadCatalog();
        UI.toast(fa(total) + ' محصول به برندها اختصاص یافت', 'ok');
        show('brands');
      });
    }

    async function loadLastBatch() {
      try {
        var rows = await DB.audit(200);
        lastBatch = (rows || []).filter(function (a) {
          return a.entity === 'product_batch' && a.action === 'brand_assign';
        })[0] || null;
      } catch (e) { lastBatch = null; }
      paintCleanup();
    }

    function undo(e) {
      return UI.withBusy(e.currentTarget, async function () {
        var n = await DB.undoBrandBatch(lastBatch ? lastBatch.id : null);
        await reloadCatalog();
        UI.toast(fa(n) + ' محصول بازگردانی شد', 'ok');
        show('brands');
      });
    }
  };

  /* ============================================================= SETTINGS */
  RENDER.settings = function (host) {
    clear(host);
    host.appendChild(pageTitle('تنظیمات', 'قیمت‌ها، اعلان‌ها، ظاهر و سابقه تغییرات'));
    var s = S.settings || App.settings || DB.DEFAULTS;
    var postFee = UI.moneyInput({ value: plain(s.post_fee) });
    var mult = input({ value: String(s.snapp_multiplier), inputmode: 'decimal', class: 'field__input ltr', dir: 'ltr' });
    var step = UI.moneyInput({ value: String(s.rounding_step) });
    var low = UI.moneyInput({ value: String(s.low_stock_threshold) });
    var neg = E('input', { type: 'checkbox', checked: !!s.allow_negative_stock });
    host.appendChild(settingsGroup('قیمت‌گذاری و انبار', [
      UI.field('هزینه پست (تومان)', postFee), UI.field('ضریب اسنپ‌پی', mult), UI.field('گام گرد کردن', step), UI.field('حد هشدار موجودی', low),
      E('label', { class: 'switch' }, neg, E('span', { class: 'switch__track' }), E('span', { class: 'switch__thumb' }), E('span', { text: 'اجازه فروش با موجودی منفی' })),
      btn('ذخیره تنظیمات', { cls: 'btn--primary btn--sm', onClick: function (e) { return UI.withBusy(e.currentTarget, async function () {
        await DB.setSetting('post_fee', UI.parseInt10(postFee.value) || 0);
        await DB.setSetting('snapp_multiplier', String(Number(mult.value) || 1.15));
        await DB.setSetting('rounding_step', UI.parseInt10(step.value) || 5000);
        await DB.setSetting('low_stock_threshold', UI.parseInt10(low.value) || 0);
        await DB.setSetting('allow_negative_stock', neg.checked ? '1' : '0');
        S.settings = await DB.loadSettings(); App.settings = S.settings; syncBadges(); UI.toast('تنظیمات ذخیره شد', 'ok');
      }); } })
    ]));

    host.appendChild(settingsGroup('برندها', [
      E('p', { class: 'field__hint', text: 'فهرست برندها، ادغام، بایگانی و پاک‌سازی نام محصولات قدیمی.' }),
      btn('مدیریت برندها', { cls: 'btn--primary btn--sm', icon: 'tag', onClick: function () { show('brands'); } })
    ]));

    var catList = E('div', { class: 'stack' });
    function saveCategoryImage(c, imagePath) {
      return DB.saveCategory({
        id: c.id, name: c.name, slug: c.slug, image_path: imagePath,
        icon: c.icon, sort_order: c.sort_order, active: c.active,
        seo_title: c.seo_title, seo_description: c.seo_description
      });
    }
    function paintCatList() {
      clear(catList);
      DB.categories().then(function (list) {
        list = list || [];
        if (!list.length) { catList.appendChild(E('p', { class: 'muted small', text: 'دسته‌ای ثبت نشده است.' })); return; }
        list.forEach(function (c) {
          var catImage = c.image_path || '';
          var thumbImg = E('img', { class: 'thumb', alt: '', loading: 'lazy', style: 'width:48px;height:48px;object-fit:cover' });
          var thumbPh = E('span', { class: 'thumb thumb--placeholder', style: 'width:48px;height:48px', text: (c.name || '?').trim().charAt(0) || '?' });
          if (catImage) { thumbImg.src = DB.mediaUrl(catImage); thumbPh.style.display = 'none'; }
          else { thumbImg.style.display = 'none'; }
          var file = E('input', { type: 'file', accept: 'image/*', hidden: true });
          var uploadBtn = btn(catImage ? 'تغییر تصویر' : 'افزودن تصویر', { icon: 'image', cls: 'btn--quiet btn--sm' });
          uploadBtn.addEventListener('click', function () { file.click(); });
          var clearBtn = btn('حذف تصویر', { icon: 'trash', cls: 'btn--quiet btn--sm' });
          clearBtn.hidden = !catImage;
          clearBtn.addEventListener('click', function (e) {
            return UI.withBusy(e.currentTarget, async function () {
              await saveCategoryImage(c, '');
              UI.toast('تصویر دسته حذف شد', 'ok');
              paintCatList();
            }).catch(function (err) { UI.toast(UI.errMessage(err), 'err'); });
          });
          file.addEventListener('change', function () {
            var f = file.files && file.files[0];
            if (!f) return;
            return UI.withBusy(uploadBtn, async function () {
              var path = await DB.uploadProductMedia(f);
              await saveCategoryImage(c, path);
              UI.toast('تصویر دسته ذخیره شد', 'ok');
              paintCatList();
            }).catch(function (err) { UI.toast(UI.errMessage(err), 'err'); })
              .then(function () { file.value = ''; });
          });
          catList.appendChild(E('div', { class: 'cluster cluster--between', style: 'gap:8px;align-items:center' },
            E('div', { class: 'cluster', style: 'gap:10px;align-items:center;min-width:0' },
              thumbImg, thumbPh,
              E('div', { class: 'stack', style: 'gap:2px;min-width:0' },
                E('strong', { text: c.name }),
                E('span', { class: 'field__hint', text: (c.slug || '') + (c.active ? '' : ' · غیرفعال') }))),
            E('div', { class: 'cluster' },
              uploadBtn, clearBtn,
              btn('ویرایش', { cls: 'btn--quiet btn--sm', onClick: function (e) {
                return UI.withBusy(e.currentTarget, async function () {
                  var nm = await UI.prompt({ title: 'ویرایش دسته', label: 'نام دسته', value: c.name });
                  if (nm == null || !nm.trim()) return;
                  var sl = await UI.prompt({ title: 'نشانی دسته (slug)', label: 'حروف انگلیسی کوچک، عدد و خط تیره', value: c.slug });
                  if (sl == null || !sl.trim()) return;
                  await DB.saveCategory({ id: c.id, name: nm.trim(), slug: sl.trim().toLowerCase(), image_path: c.image_path || '', sort_order: c.sort_order, active: c.active, seo_title: c.seo_title, seo_description: c.seo_description });
                  UI.toast('دسته ذخیره شد', 'ok');
                  paintCatList();
                });
              } }),
              btn(c.active ? 'غیرفعال' : 'فعال', { cls: 'btn--quiet btn--sm', onClick: function (e) {
                return UI.withBusy(e.currentTarget, async function () {
                  await DB.archiveCategory(c.id, !c.active);
                  paintCatList();
                });
              } }),
              btn('حذف', { cls: 'btn--danger-quiet btn--sm', onClick: function (e) {
                return UI.withBusy(e.currentTarget, async function () {
                  await DB.deleteCategory(c.id);
                  UI.toast('دسته حذف شد', 'ok');
                  paintCatList();
                });
              } }),
              file)));
        });
      }).catch(function (e) { catList.appendChild(E('p', { class: 'muted small', text: UI.errMessage(e) })); });
    }
    host.appendChild(settingsGroup('دسته‌بندی‌های فروشگاه', [
      E('p', { class: 'field__hint', text: 'دسته‌ها در صفحه فروشگاه و در فرم محصول نمایش داده می‌شوند. اگر تصویری برای دسته ثبت نشود، تصویر اولین محصول همان دسته نمایش داده می‌شود.' }),
      btn('افزودن دسته', { cls: 'btn--primary btn--sm', icon: 'plus', onClick: function (e) {
        return UI.withBusy(e.currentTarget, async function () {
          var nm = await UI.prompt({ title: 'دسته جدید', label: 'نام دسته' });
          if (nm == null || !nm.trim()) return;
          var suggested = String(nm).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || ('cat-' + Date.now().toString(36));
          var sl = await UI.prompt({ title: 'نشانی دسته (slug)', label: 'حروف انگلیسی کوچک، عدد و خط تیره', value: suggested });
          if (sl == null || !sl.trim()) return;
          await DB.saveCategory({ name: nm.trim(), slug: sl.trim().toLowerCase(), active: true, sort_order: 0 });
          UI.toast('دسته ساخته شد', 'ok');
          paintCatList();
        });
      } }),
      catList
    ]));
    paintCatList();

    function heroEditor(label, initialPath, hint) {
      var initial = initialPath || '';
      var state = { file: null, remove: false, url: initial ? DB.mediaUrl(initial) : '' };
      var preview = E('img', { class: 'thumb', alt: '', style: 'width:140px;height:88px;object-fit:cover' });
      var placeholder = E('span', { class: 'thumb thumb--placeholder', style: 'width:140px;height:88px', text: 'بدون تصویر' });
      var fileInput = E('input', { type: 'file', accept: 'image/*', hidden: true });
      var chooseBtn = btn('انتخاب تصویر', { icon: 'image', cls: 'btn--secondary btn--sm', onClick: function () { fileInput.click(); } });
      var clearBtn = btn('حذف تصویر', { icon: 'trash', cls: 'btn--quiet btn--sm' });
      function paint() {
        var has = !!state.url && !state.remove;
        preview.style.display = has ? '' : 'none';
        placeholder.style.display = has ? 'none' : '';
        if (has) preview.src = state.url; else preview.removeAttribute('src');
        clearBtn.hidden = !has;
      }
      paint();
      fileInput.addEventListener('change', function () {
        var file = fileInput.files && fileInput.files[0];
        if (!file) return;
        state.file = file; state.remove = false; state.url = URL.createObjectURL(file);
        fileInput.value = '';
        paint();
      });
      clearBtn.addEventListener('click', function () {
        state.file = null; state.remove = true; state.url = '';
        paint();
      });
      var el = E('div', { class: 'field' },
        E('label', { class: 'field__label', text: label }),
        E('div', { class: 'cluster', style: 'gap:12px;align-items:center' },
          preview, placeholder,
          E('div', { class: 'stack', style: 'gap:6px' },
            E('div', { class: 'cluster' }, chooseBtn, clearBtn),
            E('span', { class: 'field__hint', text: hint })),
          fileInput));
      el.resolve = async function () {
        if (state.file) return await DB.uploadProductMedia(state.file);
        if (state.remove) return '';
        return initial;
      };
      el.commit = function (path) {
        initial = path || '';
        state = { file: null, remove: false, url: initial ? DB.mediaUrl(initial) : '' };
        paint();
      };
      return el;
    }

    /* ---- hero slider slides (Phase 11) ---- */
    var heroList = E('div', { class: 'stack' });
    var heroRows = [];
    var heroInterval = input({
      type: 'text', inputmode: 'numeric', dir: 'ltr',
      class: 'field__input ltr', style: 'max-width:120px',
      value: String(s.storefront_hero_interval != null ? s.storefront_hero_interval : 5)
    });
    function heroThumb(url, w, h) {
      return E('img', {
        class: 'thumb', src: url, alt: '', loading: 'lazy',
        style: 'width:' + w + 'px;height:' + h + 'px;object-fit:cover;flex:none'
      });
    }
    function heroBtn(label, opts) {
      var b = btn(label, opts);
      b.style.minHeight = '44px';
      b.style.paddingInline = '12px';
      b.style.fontSize = 'var(--fs-small)';
      return b;
    }
    function openHeroForm(slide) {
      var isNew = !slide;
      var desktop = heroEditor('تصویر اسلاید — دسکتاپ', slide ? slide.desktop : '', 'تصویر افقی برای نمایشگرهای بزرگ؛ پیشنهاد ۱۲:۵. عکس فشرده می‌شود.');
      var mobile = heroEditor('تصویر اسلاید — موبایل', slide ? slide.mobile : '', 'تصویر عمودی برای موبایل؛ پیشنهاد ۴:۵. اگر خالی بماند تصویر دسکتاپ نمایش داده می‌شود.');
      var labelI = input({
        value: slide ? (slide.cta_label || '') : 'شروع خرید',
        placeholder: 'شروع خرید', maxlength: 40
      });
      var hrefI = input({
        class: 'field__input ltr', dir: 'ltr',
        value: slide ? (slide.cta_href || '/shop') : '/shop',
        placeholder: '/shop', maxlength: 500
      });
      var enabledI = E('input', { type: 'checkbox', checked: slide ? !!slide.enabled : true });
      UI.sheet({
        title: isNew ? 'افزودن اسلاید هیرو' : 'ویرایش اسلاید هیرو',
        body: E('div', { class: 'stack' },
          desktop,
          mobile,
          UI.field('متن دکمه', labelI, 'اگر خالی بماند «شروع خرید» نمایش داده می‌شود.'),
          UI.field('نشانی دکمه', hrefI, 'مسیر داخلی مثل /shop یا نشانی کامل https://… .'),
          E('label', { class: 'cluster' }, enabledI, E('span', { text: 'نمایش این اسلاید در فروشگاه' }))),
        actions: [
          { label: 'انصراف', value: null },
          { label: 'ذخیره', cls: 'btn--primary', onClick: function (close, b) {
            return UI.withBusy(b, async function () {
              var d = await desktop.resolve();
              var m = await mobile.resolve();
              if (!d && !m) throw new Error('حداقل یک تصویر انتخاب کنید');
              await DB.saveHeroSlide({
                p_id: slide ? slide.id : null,
                p_desktop: d,
                p_mobile: m,
                p_cta_label: labelI.value.trim(),
                p_cta_href: hrefI.value.trim(),
                p_enabled: enabledI.checked
              });
              UI.toast(isNew ? 'اسلاید اضافه شد' : 'اسلاید ذخیره شد', 'ok');
              close(true);
              paintHeroList();
            });
          } }
        ]
      });
    }
    function moveHeroSlide(e, idx, delta) {
      return UI.withBusy(e.currentTarget, async function () {
        var j = idx + delta;
        if (j < 0 || j >= heroRows.length) return;
        var ids = heroRows.map(function (x) { return x.id; });
        var tmp = ids[idx]; ids[idx] = ids[j]; ids[j] = tmp;
        await DB.reorderHeroSlides(ids);
        paintHeroList();
      }).catch(function (err) { UI.toast(UI.errMessage(err), 'err'); });
    }
    function heroRow(sl, idx, total) {
      var label = sl.cta_label || 'شروع خرید';
      var preview = E('div', { class: 'cluster', style: 'gap:6px;flex:none' },
        sl.desktop ? heroThumb(DB.mediaUrl(sl.desktop), 96, 60) : null,
        sl.mobile ? heroThumb(DB.mediaUrl(sl.mobile), 44, 56) : null);
      return E('div', { class: 'card', style: 'padding:12px' },
        E('div', { class: 'cluster cluster--between', style: 'gap:10px' },
          E('div', { class: 'cluster', style: 'gap:10px;align-items:center;min-width:0' },
            preview,
            E('div', { class: 'stack', style: 'gap:2px;min-width:0' },
              E('strong', { text: fa(idx + 1) + '. ' + label + (sl.enabled ? '' : ' · غیرفعال') }),
              E('span', { class: 'field__hint ltr', dir: 'ltr', text: sl.cta_href || '/shop' }),
              E('span', { class: 'field__hint', text: (sl.desktop ? 'دسکتاپ' : 'بدون دسکتاپ') + ' · ' + (sl.mobile ? 'موبایل' : 'بدون موبایل') }))),
          E('div', { class: 'cluster' },
            heroBtn('بالا', { cls: 'btn--quiet', disabled: idx === 0, onClick: function (e) { return moveHeroSlide(e, idx, -1); } }),
            heroBtn('پایین', { cls: 'btn--quiet', disabled: idx === total - 1, onClick: function (e) { return moveHeroSlide(e, idx, 1); } }),
            heroBtn('ویرایش', { cls: 'btn--quiet', onClick: function () { openHeroForm(sl); } }),
            heroBtn(sl.enabled ? 'غیرفعال' : 'فعال', { cls: 'btn--quiet', onClick: function (e) {
              return UI.withBusy(e.currentTarget, async function () {
                await DB.setHeroSlideEnabled(sl.id, !sl.enabled);
                UI.toast(sl.enabled ? 'اسلاید غیرفعال شد' : 'اسلاید فعال شد', 'ok');
                paintHeroList();
              }).catch(function (err) { UI.toast(UI.errMessage(err), 'err'); });
            } }),
            heroBtn('حذف', { cls: 'btn--danger-quiet', onClick: function () {
              UI.confirm('اسلاید «' + label + '» حذف شود؟', { title: 'حذف اسلاید', danger: true, okLabel: 'حذف' }).then(function (yes) {
                if (!yes) return;
                DB.deleteHeroSlide(sl.id).then(function () {
                  UI.toast('اسلاید حذف شد', 'ok');
                  paintHeroList();
                }).catch(function (err) { UI.toast(UI.errMessage(err), 'err'); });
              });
            } }))));
    }
    function paintHeroList() {
      clear(heroList);
      DB.heroSlides().then(function (rows) {
        clear(heroList);
        heroRows = rows || [];
        if (!heroRows.length) {
          heroList.appendChild(E('p', { class: 'muted small', text: 'هنوز اسلایدی ثبت نشده است؛ تا زمانی که اسلایدی اضافه نشود لوگوی دیوم نمایش داده می‌شود.' }));
          return;
        }
        heroRows.forEach(function (sl, idx) { heroList.appendChild(heroRow(sl, idx, heroRows.length)); });
      }).catch(function (e) {
        clear(heroList);
        heroList.appendChild(E('p', { class: 'muted small', text: UI.errMessage(e) }));
      });
    }
    host.appendChild(settingsGroup('اسلایدهای هیرو فروشگاه', [
      E('p', { class: 'field__hint', text: 'اسلایدهای صفحه اصلی را اضافه، ویرایش، جابه‌جا یا فعال/غیرفعال کنید. هر اسلاید تصویر دسکتاپ و موبایل و دکمه مخصوص خودش را دارد؛ اگر هیچ اسلاید فعالی نباشد لوگوی دیوم نمایش داده می‌شود.' }),
      E('div', { class: 'cluster', style: 'align-items:flex-end' },
        UI.field('فاصله چرخش خودکار (ثانیه)', heroInterval, 'عدد ۰ تا ۶۰؛ ۰ یعنی چرخش خودکار خاموش است.'),
        heroBtn('ذخیره فاصله چرخش', { cls: 'btn--primary', onClick: function (e) {
          return UI.withBusy(e.currentTarget, async function () {
            var val = UI.parseInt10(heroInterval.value);
            if (val == null || val < 0 || val > 60) throw new Error('فاصله چرخش باید عددی بین ۰ تا ۶۰ باشد');
            await DB.setSetting('storefront_hero_interval', String(val));
            S.settings = await DB.loadSettings(); App.settings = S.settings;
            UI.toast('فاصله چرخش ذخیره شد', 'ok');
          }).catch(function (err) { UI.toast(UI.errMessage(err), 'err'); });
        } })),
      E('div', { class: 'divider' }),
      E('div', { class: 'cluster cluster--between' },
        E('strong', { text: 'اسلایدها' }),
        heroBtn('افزودن اسلاید', { cls: 'btn--primary', icon: 'plus', onClick: function () { openHeroForm(null); } })),
      heroList
    ]));
    paintHeroList();

    var cardBank = input({ value: s.storefront_bank_name || '', placeholder: 'نام بانک' });
    var cardNumber = input({ value: s.storefront_card_number || '', placeholder: '6037 …' });
    var cardHolder = input({ value: s.storefront_card_holder || '', placeholder: 'نام صاحب کارت' });
    var payList = E('div', { class: 'stack' });
    function paintPending() {
      clear(payList);
      DB.pendingPayments().then(function (rows) {
        rows = rows || [];
        if (!rows.length) { payList.appendChild(E('p', { class: 'muted small', text: 'پرداخت در انتظار بررسی نیست.' })); return; }
        rows.forEach(function (r) {
          var receipt = r.receipt || {};
          var media = null;
          if (receipt.kind === 'image' && receipt.path) {
            var thumb = E('img', { class: 'receipt-thumb', alt: 'تصویر رسید', width: 120, height: 120 });
            media = E('a', { class: 'receipt-link', href: '#', target: '_blank', rel: 'noopener' }, thumb);
            DB.receiptUrl(receipt.path).then(function (u) { thumb.src = u; media.href = u; })
              .catch(function () { media.replaceWith(E('p', { class: 'field__hint', text: 'تصویر رسید در دسترس نیست.' })); });
          } else if (receipt.kind === 'text' && receipt.text) {
            media = E('p', { class: 'small', text: 'متن رسید: ' + receipt.text });
          }
          payList.appendChild(E('div', { class: 'card', style: 'padding:12px' },
            E('div', { class: 'cluster cluster--between' },
              E('div', { class: 'stack', style: 'gap:2px' },
                E('strong', { text: r.customer + ' — ' + UI.fmtMoney(r.total) + ' تومان' }),
                E('span', { class: 'field__hint', text: 'کد: ' + r.public_code + ' · ' + r.phone })),
              E('div', { class: 'cluster' },
                btn('تأیید', { cls: 'btn--primary btn--sm', onClick: function (e) {
                  return UI.withBusy(e.currentTarget, async function () {
                    try {
                      await DB.reviewReceipt(r.order_id, true, '');
                      UI.toast('پرداخت تأیید شد', 'ok');
                      await reloadOrders();
                      paintPending();
                    } catch (err) { UI.toast(UI.errMessage(err), 'err'); }
                  });
                } }),
                btn('رد', { cls: 'btn--danger-quiet btn--sm', onClick: function (e) {
                  return UI.withBusy(e.currentTarget, async function () {
                    try {
                      var reason = await UI.prompt({ title: 'رد رسید', label: 'دلیل رد (برای مشتری نمایش داده می‌شود)' });
                      if (reason == null || !reason.trim()) return;
                      await DB.reviewReceipt(r.order_id, false, reason.trim());
                      UI.toast('رسید رد شد', 'ok');
                      await reloadOrders();
                      paintPending();
                    } catch (err) { UI.toast(UI.errMessage(err), 'err'); }
                  });
                } }))),
            media));
        });
      }).catch(function (e) { payList.appendChild(E('p', { class: 'muted small', text: UI.errMessage(e) })); });
    }
    host.appendChild(settingsGroup('پرداخت فروشگاه', [
      E('p', { class: 'field__hint', text: 'اطلاعات کارت برای پرداخت کارت‌به‌کارت مشتریان فروشگاه.' }),
      UI.field('نام بانک', cardBank),
      UI.field('شماره کارت', cardNumber),
      UI.field('نام صاحب کارت', cardHolder),
      btn('ذخیره اطلاعات کارت', { cls: 'btn--primary btn--sm', onClick: function (e) {
        return UI.withBusy(e.currentTarget, async function () {
          await DB.setSetting('storefront_bank_name', cardBank.value.trim());
          await DB.setSetting('storefront_card_number', cardNumber.value.trim());
          await DB.setSetting('storefront_card_holder', cardHolder.value.trim());
          S.settings = await DB.loadSettings(); App.settings = S.settings;
          UI.toast('اطلاعات کارت ذخیره شد', 'ok');
        });
      } }),
      E('div', { class: 'divider' }),
      E('p', { class: 'field__hint', text: 'رسیدهای در انتظار بررسی:' }),
      payList
    ]));
    paintPending();

    var dcList = E('div', { class: 'stack' });
    var dcForm = E('div', { class: 'stack' });
    function dcKindLabel(c) {
      return c.kind === 'percent' ? (UI.toFaDigits(c.value) + '٪') : (UI.fmtMoney(c.value) + ' تومان');
    }
    function toggleArchive(e, c, archived) {
      return UI.withBusy(e.currentTarget, async function () {
        try {
          await DB.archiveDiscountCode(c.id, archived);
          UI.toast(archived ? 'کد بایگانی شد' : 'کد بازگردانی شد', 'ok');
          paintDcList();
        } catch (err) { UI.toast(UI.errMessage(err), 'err'); }
      });
    }
    function dcRow(c) {
      var status = c.archived ? 'بایگانی‌شده' : (c.active ? 'فعال' : 'غیرفعال');
      var uses = UI.toFaDigits(c.used_count) + (c.max_uses == null ? '' : ' / ' + UI.toFaDigits(c.max_uses));
      return E('div', { class: 'card', style: 'padding:12px' },
        E('div', { class: 'cluster cluster--between' },
          E('div', { class: 'stack', style: 'gap:2px' },
            E('strong', { class: 'ltr', text: c.code }),
            E('span', { class: 'field__hint', text: dcKindLabel(c) + ' · استفاده: ' + uses + ' · ' + status +
              (c.min_subtotal > 0 ? ' · حداقل ' + UI.fmtMoney(c.min_subtotal) + ' تومان' : '') })),
          E('div', { class: 'cluster' },
            btn('ویرایش', { cls: 'btn--quiet btn--sm', onClick: function () { openDcForm(c); } }),
            c.archived
              ? btn('بازگردانی', { cls: 'btn--secondary btn--sm', onClick: function (e) { return toggleArchive(e, c, false); } })
              : btn('بایگانی', { cls: 'btn--danger-quiet btn--sm', onClick: function (e) { return toggleArchive(e, c, true); } }))));
    }
    function paintDcList() {
      clear(dcList);
      DB.discountCodes().then(function (rows) {
        rows = rows || [];
        if (!rows.length) { dcList.appendChild(E('p', { class: 'muted small', text: 'هنوز کد تخفیفی ساخته نشده است.' })); return; }
        rows.forEach(function (c) { dcList.appendChild(dcRow(c)); });
      }).catch(function (e) { dcList.appendChild(E('p', { class: 'muted small', text: UI.errMessage(e) })); });
    }
    function buildDcForm(c) {
      var isNew = !c;
      var fCode = input({ value: c ? c.code : '', placeholder: 'مثلاً OFF10', dir: 'ltr', maxlength: 32 });
      var fKind = E('select', { class: 'field__input' },
        E('option', { value: 'percent', selected: c ? c.kind === 'percent' : true }, 'درصدی'),
        E('option', { value: 'amount', selected: c ? c.kind === 'amount' : false }, 'مبلغ ثابت'));
      var fValue = input({ value: c ? String(c.value) : '', inputmode: 'numeric', dir: 'ltr' });
      var fMin = input({ value: c ? String(c.min_subtotal || 0) : '0', inputmode: 'numeric', dir: 'ltr' });
      var fMax = input({ value: c && c.max_uses != null ? String(c.max_uses) : '', inputmode: 'numeric', dir: 'ltr', placeholder: 'بی‌نهایت' });
      var fPer = input({ value: c ? String(c.max_per_customer || 1) : '1', inputmode: 'numeric', dir: 'ltr' });
      var fStart = input({ type: 'date', dir: 'ltr', value: c && c.starts_at ? String(c.starts_at).slice(0, 10) : '' });
      var fEnd = input({ type: 'date', dir: 'ltr', value: c && c.ends_at ? String(c.ends_at).slice(0, 10) : '' });
      var fActive = E('input', { type: 'checkbox', checked: c ? !!c.active : true });
      var fNote = input({ value: c ? (c.note || '') : '', maxlength: 200 });
      return E('div', { class: 'stack' },
        E('div', { class: 'grid grid--2' }, UI.field(isNew ? 'کد جدید' : 'کد', fCode), UI.field('نوع', fKind)),
        E('div', { class: 'grid grid--2' }, UI.field('مقدار (درصد یا تومان)', fValue), UI.field('حداقل مبلغ خرید (تومان)', fMin)),
        E('div', { class: 'grid grid--3' }, UI.field('سقف کل استفاده', fMax), UI.field('سقف هر مشتری', fPer),
          UI.field('فعال', E('label', { class: 'cluster' }, fActive))),
        E('div', { class: 'grid grid--2' }, UI.field('از تاریخ', fStart), UI.field('تا تاریخ', fEnd)),
        UI.field('یادداشت', fNote),
        E('div', { class: 'cluster' },
          btn(isNew ? 'ساخت کد تخفیف' : 'ذخیره تغییرات', { cls: 'btn--primary btn--sm', onClick: function (e) {
            return UI.withBusy(e.currentTarget, async function () {
              try {
                var payload = {
                  p_id: c ? c.id : null,
                  p_code: fCode.value.trim(),
                  p_kind: fKind.value,
                  p_value: UI.parseInt10(fValue.value),
                  p_min_subtotal: UI.parseInt10(fMin.value) || 0,
                  p_max_uses: fMax.value.trim() === '' ? null : UI.parseInt10(fMax.value),
                  p_max_per_customer: UI.parseInt10(fPer.value) || 1,
                  p_starts_at: fStart.value ? fStart.value + 'T00:00:00' : null,
                  p_ends_at: fEnd.value ? fEnd.value + 'T23:59:59' : null,
                  p_active: fActive.checked,
                  p_note: fNote.value.trim()
                };
                if (!(payload.p_value > 0)) throw new Error('مقدار تخفیف را وارد کنید');
                await DB.saveDiscountCode(payload);
                UI.toast(isNew ? 'کد تخفیف ساخته شد' : 'کد تخفیف ذخیره شد', 'ok');
                openDcForm(null);
                paintDcList();
              } catch (err) { UI.toast(UI.errMessage(err), 'err'); }
            });
          } }),
          (c ? btn('انصراف', { cls: 'btn--quiet btn--sm', onClick: function () { openDcForm(null); } }) : null)));
    }
    function openDcForm(c) {
      clear(dcForm);
      dcForm.appendChild(buildDcForm(c || null));
    }
    host.appendChild(settingsGroup('کدهای تخفیف', [
      E('p', { class: 'field__hint', text: 'تخفیف روی مبلغ کالاها اعمال می‌شود (نه هزینه ارسال). کد فقط حروف/عدد انگلیسی، خط تیره و زیرخط.' }),
      dcList,
      E('div', { class: 'divider' }),
      dcForm
    ]));
    paintDcList();
    openDcForm(null);

    var cats = E('textarea', { class: 'field__input', rows: 2 }); cats.value = (s.expense_categories || []).join('، ');
    host.appendChild(settingsGroup('دسته‌های هزینه', [cats, E('p', { class: 'field__hint', text: 'دسته‌ها را با ویرگول جدا کنید.' }), btn('ذخیره دسته‌ها', { cls: 'btn--primary btn--sm', onClick: function (e) { return UI.withBusy(e.currentTarget, async function () { var arr = cats.value.split(/[،,]/).map(function (x) { return x.trim(); }).filter(Boolean); if (!arr.length) throw new Error('حداقل یک دسته وارد کنید'); await DB.setSetting('expense_categories', JSON.stringify(arr)); S.settings = await DB.loadSettings(); App.settings = S.settings; UI.toast('دسته‌ها ذخیره شد', 'ok'); }); } })]));

    var tgStatus = E('p', { class: 'muted small', text: 'وضعیت در حال بررسی…' });
    var linkBox = E('div', { class: 'stack', hidden: true });
    var paused = E('input', { type: 'checkbox', checked: !!s.telegram_paused });
    host.appendChild(settingsGroup('اعلان‌ها', [
      tgStatus,
      E('div', { class: 'cluster' },
        btn('اتصال تلگرام', { cls: 'btn--primary btn--sm', onClick: function (e) { return UI.withBusy(e.currentTarget, async function () {
          var token = await DB.createTelegramLink(); var bot = (typeof CONFIG !== 'undefined' && CONFIG.telegramBotUsername) || '';
          var url = 'https://t.me/' + bot + '?start=' + token; linkBox.hidden = false; clear(linkBox);
          linkBox.appendChild(E('p', { class: 'field__hint', text: 'لینک را باز کنید و در تلگرام Start را بزنید (۱۵ دقیقه اعتبار).' }));
          linkBox.appendChild(E('input', { class: 'field__input ltr', value: url, readonly: true, dir: 'ltr' }));
          linkBox.appendChild(E('div', { class: 'cluster' }, btn('کپی لینک', { cls: 'btn--sm btn--secondary', onClick: function () { UI.copyText(url); } }), btn('باز کردن تلگرام', { cls: 'btn--sm btn--primary', onClick: function () { window.open(url, '_blank', 'noopener'); } })));
        }); } }),
        btn('بررسی وضعیت', { cls: 'btn--secondary btn--sm', onClick: function (e) { return UI.withBusy(e.currentTarget, function () { return loadNotifyStatus(); }); } }),
        btn('قطع اتصال', { cls: 'btn--danger-quiet btn--sm', onClick: function () { UI.confirm('اتصال تلگرام قطع شود؟').then(function (yes) { if (!yes) return; DB.disconnectTelegram().then(function () { UI.toast('قطع شد', 'ok'); loadNotifyStatus(); }).catch(function (err) { UI.toast(UI.errMessage(err), 'err'); }); }); } }),
        btn('اعلان آزمایشی', { cls: 'btn--secondary btn--sm', onClick: function (e) { return UI.withBusy(e.currentTarget, function () { return DB.testNotify().then(function () { UI.toast('اعلان آزمایشی ارسال شد', 'ok'); }).catch(function (err) { UI.toast(UI.errMessage(err), 'err'); }); }); } })),
      linkBox,
      E('label', { class: 'switch' }, paused, E('span', { class: 'switch__track' }), E('span', { class: 'switch__thumb' }), E('span', { text: 'توقف اعلان‌های تلگرام (حالت تست)' })),
      btn('ذخیره توقف', { cls: 'btn--secondary btn--sm', onClick: function () { DB.setSetting('telegram_paused', paused.checked ? '1' : '0').then(function () { UI.toast('ذخیره شد', 'ok'); }).catch(function (e) { UI.toast(UI.errMessage(e), 'err'); }); } })
    ]));

    var pushStatus = E('span', { class: 'muted small', text: 'در حال بررسی…' });
    host.appendChild(settingsGroup('اعلان مرورگر (Push)', [
      E('p', {}, 'وضعیت: ', pushStatus),
      E('p', { class: 'field__hint', text: 'برای دریافت اعلان روی همین دستگاه فعال کنید. اجازه مرورگر لازم است.' }),
      E('div', { class: 'cluster' }, btn('فعال‌سازی', { cls: 'btn--primary btn--sm', onClick: function (e) { return UI.withBusy(e.currentTarget, async function () { var res = await DB.enablePush(); if (res.permission !== 'granted') throw new Error('اجازه اعلان داده نشد'); UI.toast('اعلان مرورگر فعال شد', 'ok'); await loadNotifyStatus(); }); } }), btn('غیرفعال‌سازی', { cls: 'btn--danger-quiet btn--sm', onClick: function (e) { return UI.withBusy(e.currentTarget, function () { return DB.disablePush().then(function () { UI.toast('غیرفعال شد', 'ok'); return loadNotifyStatus(); }); }); } }))
    ]));

    function loadNotifyStatus() {
      tgStatus.textContent = 'در حال بررسی…';
      return DB.notificationStatus().then(function (st) {
        var conn = !!(st && st.telegram_connected);
        tgStatus.textContent = conn ? 'تلگرام: متصل است' : 'تلگرام: متصل نیست';
        pushStatus.textContent = (st && st.push_devices ? 'فعال روی ' + fa(st.push_devices) + ' دستگاه' : 'فعال نیست');
      }).catch(function (e) { tgStatus.textContent = UI.errMessage(e); return null; });
    }

    host.appendChild(settingsGroup('ظاهر', [
      E('p', { class: 'field__hint', text: 'پوسته' }),
      UI.segmented([{ value: 'system', label: 'سیستم' }, { value: 'light', label: 'روشن' }, { value: 'dark', label: 'تیره' }], UI.theme.stored() || 'system', function (v) { if (v === 'system') UI.theme.setSystem(); else UI.theme.set(v); }, { label: 'پوسته' }),
      E('p', { class: 'field__hint', text: 'جلوه شیشه‌ای' }),
      UI.segmented([{ value: 'full', label: 'کامل' }, { value: 'reduced', label: 'ساده' }], UI.glass.stored(), function (v) { UI.glass.set(v); }, { label: 'جلوه شیشه‌ای' })
    ]));

    host.appendChild(settingsGroup('لینک پیگیری مشتری', [trackingLinkBox()]));

    var auditList = E('div', { class: 'stack' });
    host.appendChild(settingsGroup('سابقه تغییرات', [btn('نمایش تاریخچه', { cls: 'btn--secondary btn--sm', onClick: function (e) { return UI.withBusy(e.currentTarget, async function () { var rows = await DB.audit(100); clear(auditList); if (!rows.length) auditList.appendChild(E('p', { class: 'muted small', text: 'سابقه‌ای نیست' })); rows.forEach(function (a) { var canRestore = a.entity === 'order' && a.action === 'delete'; auditList.appendChild(E('div', { class: 'row' }, E('span', { class: 'row__main' }, E('span', { class: 'row__title', text: (a.action || '') + ' · ' + (a.entity || '') }), E('span', { class: 'row__sub', text: dateTime(a.at) })), canRestore ? btn('بازگردانی', { cls: 'btn--sm btn--primary', onClick: function (ev) { return UI.withBusy(ev.currentTarget, async function () { await DB.restoreOrder(a.id); UI.toast('سفارش بازگردانی شد', 'ok'); await reloadOrders(); show('settings'); }); } }) : null)); }); }); } }), auditList]));

    host.appendChild(settingsGroup('حساب', [
      E('p', { class: 'muted small', text: 'کاربر: ' + (App.user && App.user.email ? App.user.email : '—') }),
      E('p', { class: 'field__hint', text: 'برای بازنشانی کامل داده‌های کسب‌وکار، soft-reset.sql را در SQL Editor اجرا کنید.' }),
      E('div', { class: 'cluster' }, btn('خروج از حساب', { cls: 'btn--danger-quiet btn--sm', onClick: function () { UI.confirm('از حساب خارج شوید؟').then(function (yes) { if (yes) DB.signOut().then(function () { location.reload(); }); }); } }))
    ]));

    loadNotifyStatus();
  };
  function settingsGroup(title, children) {
    return E('section', { class: 'stack' }, E('p', { class: 'inset-list__title', text: title }), E('div', { class: 'inset-list', style: 'padding:16px' }, E('div', { class: 'stack' }, children)));
  }
  function trackingLinkBox() {
    var url = location.origin + '/track';
    return E('div', { class: 'stack' }, E('input', { class: 'field__input ltr', value: url, readonly: true, dir: 'ltr' }), btn('کپی لینک', { cls: 'btn--secondary btn--sm', icon: 'copy', onClick: function () { UI.copyText(url); } }));
  }

  function resetDraft() {
    S.draft = { customer: '', phone: '', address: '', postal_code: '', shipping_method: 'post', payment_method: 'cash', shipping_payment_method: 'cash', discount: '', cash_part: '', snapp_part: '', note: '', snapp_multiplier: '' };
  }

  function isEditingPrice() {
    if (S.view !== 'inventory' || S.inventoryTab !== 'list') return false;
    var ae = document.activeElement;
    if (!ae || ae.tagName !== 'INPUT') return false;
    if (!ae.classList) return false;
    if (!ae.classList.contains('money-input') && !ae.classList.contains('inv-input')) return false;
    return !!(ae.closest && ae.closest('.inv-row'));
  }
  function hasUnsavedInventory() { return S.inventoryDirty > 0; }
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('beforeunload', function (e) {
      if (!hasUnsavedInventory()) return;
      e.preventDefault();
      e.returnValue = '';
      return '';
    });
  }
  root.Screens = {
    state: S,
    init: async function () {
      S.settings = App.settings;
      if (!S.draft) resetDraft();
      await loadCore();
      show((location.hash || '#products').slice(1));
    },
    show: show, refresh: refresh, reloadCatalog: reloadCatalog, reloadOrders: reloadOrders,
    revealOrder: revealOrder,
    isEditingPrice: isEditingPrice,
    hasUnsavedInventory: hasUnsavedInventory,
    openSettings: function () { show('settings'); },
    resetDraft: resetDraft
  };
})(window);
