/* shop-catalog.js — /shop: facets, search, filters, sort, pagination and the
   header suggestion dropdown. Data comes only from ShopDB (anon RPCs). */
(function (root, doc) {
  'use strict';
  var PAGE_SIZE = 24;
  var state = { page: 1, total: 0, facets: { categories: [], brands: [] } };
  function $(s, c) { return (c || doc).querySelector(s); }
  function val(id) { var el = document.getElementById(id); return el ? el.value : ''; }
  function checked(id) { var el = document.getElementById(id); return !!(el && el.checked); }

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

  function render(result) {
    var grid = $('#shop-grid');
    state.total = Number(result && result.total) || 0;
    ShopUI.grid(result ? result.items : [], grid);
    var count = $('#shop-count');
    if (count) count.textContent = state.total ? ShopUI.fa(state.total) + ' محصول' : '';
    var info = $('#shop-page-info');
    var pages = Math.max(1, Math.ceil(state.total / PAGE_SIZE));
    if (info) info.textContent = 'صفحه ' + ShopUI.fa(state.page) + ' از ' + ShopUI.fa(pages);
    var prev = $('#shop-prev'), next = $('#shop-next');
    if (prev) prev.disabled = state.page <= 1;
    if (next) next.disabled = state.page >= pages;
    var pager = $('#shop-pagination'); if (pager) pager.hidden = state.total <= PAGE_SIZE;
  }

  function load() {
    var grid = $('#shop-grid');
    ShopUI.skeleton(grid, 6);
    ShopDB.search(currentParams()).then(render).catch(function (e) {
      ShopUI.error(grid, 'دریافت محصولات ناموفق بود. اتصال را بررسی کنید.');
      console.error(e);
    });
  }

  function fillSelect(id, items, label, valueKey) {
    var sel = document.getElementById(id);
    if (!sel) return;
    var first = sel.options[0] ? sel.options[0].outerHTML : '<option value="">' + label + '</option>';
    sel.innerHTML = first + (items || []).map(function (it) {
      return '<option value="' + ShopUI.esc(it[valueKey]) + '">' + ShopUI.esc(it.name) + '</option>';
    }).join('');
  }

  function renderFacets(home) {
    state.facets = { categories: (home && home.categories) || [], brands: (home && home.brands) || [] };
    fillSelect('filter-category', state.facets.categories, 'همهٔ دسته‌ها', 'slug');
    fillSelect('filter-brand', state.facets.brands, 'همهٔ برندها', 'slug');
    var cats = $('#shop-categories');
    if (cats) {
      cats.innerHTML = state.facets.categories.length
        ? state.facets.categories.map(function (c) {
            return '<a class="shop-cat" href="/category/' + encodeURIComponent(c.slug) + '">' +
              (c.image ? '<img src="' + ShopUI.esc(ShopDB.mediaUrl(c.image)) + '" alt="" width="120" height="120" loading="lazy">' : '') +
              '<span>' + ShopUI.esc(c.name) + '</span></a>';
          }).join('')
        : '<div class="shop-empty">دسته‌بندی‌ای ثبت نشده است.</div>';
    }
    var brands = $('#shop-brands');
    if (brands) {
      brands.innerHTML = state.facets.brands.length
        ? state.facets.brands.map(function (b) {
            return '<a class="shop-brand-chip" href="/brand/' + encodeURIComponent(b.slug) + '">' + ShopUI.esc(b.name) + '</a>';
          }).join('')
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
    var prev = $('#shop-prev'); if (prev) prev.addEventListener('click', function () { if (state.page > 1) { state.page--; applyFromControls(false); } });
    var next = $('#shop-next'); if (next) next.addEventListener('click', function () { state.page++; applyFromControls(false); });
  }

  /* header suggestions */
  function wireSuggestions() {
    var form = $('#shop-search');
    var input = form && form.querySelector('input[name="q"]');
    var box = $('#shop-suggest');
    if (!form || !input || !box) return;
    var timer = null;
    function hide() { box.hidden = true; box.innerHTML = ''; }
    input.addEventListener('input', function () {
      var q = input.value.trim();
      clearTimeout(timer);
      if (q.length < 2) { hide(); return; }
      timer = setTimeout(function () {
        ShopDB.search({ p_query: q, p_limit: 6 }).then(function (r) {
          var items = (r && r.items) || [];
          if (!items.length) { hide(); return; }
          box.innerHTML = items.map(function (p) {
            return '<a class="shop-suggest__item" href="/product/' + encodeURIComponent(p.slug) + '">' +
              (p.image ? '<img src="' + ShopUI.esc(ShopDB.photoUrl(p.image)) + '" alt="" width="44" height="44">' : '') +
              '<span class="shop-suggest__name">' + ShopUI.esc(p.name) + '</span>' +
              '<span class="shop-suggest__price">' + ShopUI.esc(ShopUI.price(p.price)) + '</span></a>';
          }).join('');
          box.hidden = false;
        }).catch(hide);
      }, 220);
    });
    input.addEventListener('keydown', function (e) { if (e.key === 'Escape') hide(); });
    doc.addEventListener('click', function (e) { if (!form.contains(e.target)) hide(); });
  }

  function boot() {
    state.page = Math.max(1, Number(new URL(root.location.href).searchParams.get('page')) || 1);
    wire();
    wireSuggestions();
    ShopDB.home().then(renderFacets).catch(function (e) {
      console.error(e);
      renderFacets({ categories: [], brands: [] });
    });
    syncControls();
    load();
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window, document);