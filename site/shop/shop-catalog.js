/* shop-catalog.js — /shop: facets, filters, sort, pagination. Data comes only
   from ShopDB (anon RPCs). Header suggestions live in shop-search.js. */
(function (root, doc) {
  'use strict';
  var PAGE_SIZE = 24;
  var state = { page: 1, total: 0, facets: { categories: [], brands: [] } };
  function $(s, c) { return (c || doc).querySelector(s); }
  function val(id) { var el = doc.getElementById(id); return el ? el.value : ''; }
  function checked(id) { var el = doc.getElementById(id); return !!(el && el.checked); }

  function readSsrData() {
    if (!doc.getElementById) return null;
    var el = doc.getElementById('dium-ssr-data');
    if (!el || !el.textContent) return null;
    try { return JSON.parse(el.textContent); } catch (e) { return null; }
  }

  function queryObject(sp) {
    var out = {};
    ['q', 'brand', 'category', 'min', 'max', 'available', 'discounted', 'sort'].forEach(function (k) {
      if (sp && typeof sp.get === 'function' && sp.has(k)) {
        var v = sp.get(k);
        if (v != null && v !== '') out[k] = v;
      } else if (sp && Object.prototype.hasOwnProperty.call(sp, k) && sp[k] != null && sp[k] !== '') {
        out[k] = String(sp[k]);
      }
    });
    return out;
  }

  function shopUrl(query, page) {
    var sp = new URLSearchParams();
    var q = query || {};
    ['q', 'brand', 'category', 'min', 'max', 'available', 'discounted', 'sort'].forEach(function (k) {
      if (q[k] != null && q[k] !== '') sp.set(k, String(q[k]));
    });
    var n = Number(page) || 1;
    if (n > 1) sp.set('page', String(n));
    var qs = sp.toString();
    return '/shop' + (qs ? '?' + qs : '');
  }

  function pagerLinks(query, page, total) {
    var pages = Math.max(1, Math.ceil((Number(total) || 0) / PAGE_SIZE));
    var p = Math.max(1, Number(page) || 1);
    return {
      show: (Number(total) || 0) > PAGE_SIZE,
      pages: pages,
      info: 'صفحه ' + root.ShopUI.fa(p) + ' از ' + root.ShopUI.fa(pages),
      prev: p > 1 ? shopUrl(query, p - 1) : null,
      next: p < pages ? shopUrl(query, p + 1) : null
    };
  }

  function countText(total) {
    var n = Number(total) || 0;
    return n ? root.ShopUI.fa(n) + ' محصول' : '';
  }

  function selectOptionsHtml(items, label, valueKey, selected) {
    var out = '<option value="">' + root.ShopUI.esc(label) + '</option>';
    (items || []).forEach(function (it) {
      var v = String(it && it[valueKey] != null ? it[valueKey] : '');
      out += '<option value="' + root.ShopUI.esc(v) + '"' +
        (selected != null && v === String(selected) ? ' selected' : '') + '>' +
        root.ShopUI.esc(it && it.name || '') + '</option>';
    });
    return out;
  }

  function currentParams() {
    var u = new URL(root.location.href);
    var min = u.searchParams.get('min'), max = u.searchParams.get('max');
    return {
      p_query: u.searchParams.get('q') || null,
      p_brand: u.searchParams.get('brand') || null,
      p_category: u.searchParams.get('category') || null,
      p_min_price: min ? Number(min) : null,
      p_max_price: max ? Number(max) : null,
      p_available: u.searchParams.get('available') === '1' ? true : null,
      p_discounted: u.searchParams.get('discounted') === '1' ? true : null,
      p_sort: u.searchParams.get('sort') || 'newest',
      p_limit: PAGE_SIZE,
      p_offset: (state.page - 1) * PAGE_SIZE
    };
  }

  function syncControls() {
    var u = new URL(root.location.href);
    if ($('#filter-q')) $('#filter-q').value = u.searchParams.get('q') || '';
    if ($('#filter-min')) $('#filter-min').value = u.searchParams.get('min') || '';
    if ($('#filter-max')) $('#filter-max').value = u.searchParams.get('max') || '';
    if ($('#filter-sort')) $('#filter-sort').value = u.searchParams.get('sort') || 'newest';
    if ($('#filter-available')) $('#filter-available').checked = u.searchParams.get('available') === '1';
    if ($('#filter-discounted')) $('#filter-discounted').checked = u.searchParams.get('discounted') === '1';
    var brand = u.searchParams.get('brand'); if ($('#filter-brand')) $('#filter-brand').value = brand || '';
    var cat = u.searchParams.get('category'); if ($('#filter-category')) $('#filter-category').value = cat || '';
  }

  function applyFromControls(resetPage) {
    if (resetPage) state.page = 1;
    var u = new URL(root.location.href);
    var map = [['q', 'filter-q'], ['min', 'filter-min'], ['max', 'filter-max'], ['brand', 'filter-brand'], ['category', 'filter-category']];
    map.forEach(function (pair) {
      var v = val(pair[1]).trim();
      if (v) u.searchParams.set(pair[0], v); else u.searchParams.delete(pair[0]);
    });
    var sort = val('filter-sort') || 'newest';
    if (sort !== 'newest') u.searchParams.set('sort', sort); else u.searchParams.delete('sort');
    if (checked('filter-available')) u.searchParams.set('available', '1'); else u.searchParams.delete('available');
    if (checked('filter-discounted')) u.searchParams.set('discounted', '1'); else u.searchParams.delete('discounted');
    if (state.page > 1) u.searchParams.set('page', String(state.page)); else u.searchParams.delete('page');
    root.history.replaceState(null, '', u.pathname + (u.search || ''));
    load();
  }

  function setPagerLink(el, href) {
    if (!el) return;
    if (href) {
      el.setAttribute('href', href);
      el.removeAttribute('aria-disabled');
      el.removeAttribute('tabindex');
    } else {
      el.removeAttribute('href');
      el.setAttribute('aria-disabled', 'true');
      el.setAttribute('tabindex', '-1');
    }
  }

  function render(result) {
    var grid = $('#shop-grid');
    state.total = Number(result && result.total) || 0;
    root.ShopUI.grid(result ? result.items : [], grid);
    var count = $('#shop-count');
    if (count) count.textContent = countText(state.total);
    var links = pagerLinks(queryObject(new URL(root.location.href).searchParams), state.page, state.total);
    var info = $('#shop-page-info');
    if (info) info.textContent = links.info;
    setPagerLink($('#shop-prev'), links.prev);
    setPagerLink($('#shop-next'), links.next);
    var pager = $('#shop-pagination'); if (pager) pager.hidden = !links.show;
  }

  function load() {
    var grid = $('#shop-grid');
    root.ShopUI.skeleton(grid, 6);
    root.ShopDB.search(currentParams()).then(render).catch(function (e) {
      root.ShopUI.error(grid, 'دریافت محصولات ناموفق بود. اتصال را بررسی کنید.');
      console.error(e);
    });
  }

  function fillSelect(id, items, label, valueKey) {
    var sel = doc.getElementById(id);
    if (!sel) return;
    var first = sel.options[0] ? sel.options[0].outerHTML : '<option value="">' + label + '</option>';
    sel.innerHTML = first + (items || []).map(function (it) {
      return '<option value="' + root.ShopUI.esc(it[valueKey]) + '">' + root.ShopUI.esc(it.name) + '</option>';
    }).join('');
  }

  function renderFacets(home) {
    state.facets = { categories: (home && home.categories) || [], brands: (home && home.brands) || [] };
    fillSelect('filter-category', state.facets.categories, 'همهٔ دسته‌ها', 'slug');
    fillSelect('filter-brand', state.facets.brands, 'همهٔ برندها', 'slug');
    var cats = $('#shop-categories');
    if (cats) {
      cats.innerHTML = state.facets.categories.length
        ? state.facets.categories.map(function (c) { return root.ShopUI.categoryCard(c); }).join('')
        : '<div class="shop-empty">دسته‌بندی‌ای ثبت نشده است.</div>';
    }
    var brands = $('#shop-brands');
    if (brands) {
      brands.innerHTML = state.facets.brands.length
        ? state.facets.brands.map(function (b) { return root.ShopUI.brandChip(b); }).join('')
        : '<div class="shop-empty">برندی ثبت نشده است.</div>';
    }
    syncControls();
  }

  function wire() {
    var form = $('#shop-filters');
    if (form) {
      form.addEventListener('submit', function (e) { e.preventDefault(); applyFromControls(true); });
      form.addEventListener('change', function () { applyFromControls(true); });
    }
    var clear = $('#filter-clear');
    if (clear) clear.addEventListener('click', function () {
      root.history.replaceState(null, '', '/shop');
      state.page = 1; syncControls(); load();
    });
    var prev = $('#shop-prev'); if (prev) prev.addEventListener('click', function (e) {
      e.preventDefault();
      if (state.page > 1) { state.page--; applyFromControls(false); }
    });
    var next = $('#shop-next'); if (next) next.addEventListener('click', function (e) {
      e.preventDefault();
      var links = pagerLinks(queryObject(new URL(root.location.href).searchParams), state.page, state.total);
      if (links.next) { state.page++; applyFromControls(false); }
    });
  }

  function boot() {
    var u = new URL(root.location.href);
    state.page = Math.max(1, Number(u.searchParams.get('page')) || 1);
    var ssr = readSsrData();
    if (ssr && ssr.route === 'shop' && ssr.data) {
      /* Keep server-rendered facets/grid/pager DOM intact (no image re-fetch
         or layout shift); just restore internal state and wire the controls. */
      var facets = ssr.data.facets || { categories: [], brands: [] };
      state.facets = {
        categories: Array.isArray(facets.categories) ? facets.categories : [],
        brands: Array.isArray(facets.brands) ? facets.brands : []
      };
      state.page = Math.max(1, Number(ssr.data.page) || state.page);
      state.total = Number(ssr.data.result && ssr.data.result.total) || 0;
      syncControls();
      wire();
      return;
    }
    wire();
    root.ShopDB.home().then(renderFacets).catch(function (e) {
      console.error(e);
      renderFacets({ categories: [], brands: [] });
    });
    syncControls();
    load();
  }

  root.ShopCatalog = {
    PAGE_SIZE: PAGE_SIZE,
    queryObject: queryObject,
    shopUrl: shopUrl,
    pagerLinks: pagerLinks,
    countText: countText,
    selectOptionsHtml: selectOptionsHtml,
    setPagerLink: setPagerLink,
    readSsrData: readSsrData
  };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);
