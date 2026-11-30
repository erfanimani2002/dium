/* screens.js â€” all six screens: products, new order, orders, accounts,
   reports, settings.  Every screen exposes render() (build once + paint)
   and refresh() (repaint after data/realtime changes). */
var Screens = (function () {
  'use strict';

  var $ = UI.qs, $$ = UI.qsa, el = UI.el;

  /* ============================================================== helpers */

  function host(id) { return document.getElementById(id); }

  function shell(id, key, build) {
    var h = host(id);
    if (h.dataset.shell === key) return false;
    h.innerHTML = '';
    h.dataset.shell = key;
    build(h);
    return true;
  }

  function productById(id) {
    for (var i = 0; i < App.products.length; i++) {
      if (App.products[i].id === id) return App.products[i];
    }
    return null;
  }

  /* price info for one unit (section 3.3). Both partners see the same
     numbers: there is no cost and no shop profit any more. */
  function priceInfo(p) {
    var base = Number(p.base_price) || 0;
    var hp = Number(p.hp) || 0;
    return { base: base, hp: hp, unit_sum: base + hp };
  }

  function isFocusedIn(node) {
    var a = document.activeElement;
    if (!a || a === document.body) return false;
    return node.contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName);
  }

  function moneyCell(k, v, cls) {
    return el('div', { class: 'money-cell ' + (cls || '') },
      el('span', { class: 'k', text: k }),
      el('span', { class: 'v', text: v }));
  }

  /* ---------- page-claims ledger (migration 013) ---------- */

  /* received so far for one order: the allocations of NON-voided receipts */
  function claimsReceivedFor(orderId) {
    var cl = App.claims || { receipts: [], allocations: [] };
    var live = {};
    cl.receipts.forEach(function (r) { if (!r.voided_at) live[r.id] = true; });
    var sum = 0;
    cl.allocations.forEach(function (a) {
      if (a.order_id === orderId && live[a.receipt_id]) sum += Number(a.amount) || 0;
    });
    return sum;
  }

  /* which orders the ledger may collect on: Snap Pay must have settled to
     the shop first (never new / awaiting_snapp / cancelled) */
  function claimEligible(o) {
    return o.status === 'paid' || o.status === 'settled' ||
           o.status === 'shipped' || o.status === 'delivered';
  }

  function showErr(e) { UI.toast(UI.errMessage(e), 'err'); }

  /* Re-render the orders list, but first let go of any tracking input the
     user still has focused â€” otherwise the focus guard would hide our own
     update (the input lives inside #ord-list). */
  function repaintOrders() {
    var list = $('#ord-list');
    var a = document.activeElement;
    if (list && a && list.contains && list.contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName)) a.blur();
    Screens.orders.refresh();
  }

  /* ============================================================== PRODUCTS */
  /* Sort groups: available (by name), then unavailable, then archived. */
  function availabilityRank(p) {
    if (p.archived) return 2;
    return p.available === false ? 1 : 0;
  }

  var products = {
    q: '',
    filter: '',          /* '' = Ù‡Ù…Ù‡ | 'unavailable' = Ù†Ø§Ù…ÙˆØ¬ÙˆØ¯ */
    selected: {},

    render: function () {
      shell('view-products', 'v1', build);
      this.refresh();
    },

    refresh: function () {
      var list = $('#prod-list');
      if (!list) return;
      if (isFocusedIn(list)) return;

      var q = products.q.trim().toLowerCase();
      var rows = App.products.filter(function (p) {
        if (q && String(p.name).toLowerCase().indexOf(q) === -1) return false;
        if (products.filter === 'unavailable') return !p.archived && p.available === false;
        return true;
      });
      rows.sort(function (a, b) {
        var ra = availabilityRank(a), rb = availabilityRank(b);
        if (ra !== rb) return ra - rb;
        return String(a.name).localeCompare(String(b.name), 'fa');
      });

      list.innerHTML = '';
      if (!rows.length) {
        list.appendChild(UI.emptyState('Ù…Ø­ØµÙˆÙ„ÛŒ Ù¾ÛŒØ¯Ø§ Ù†Ø´Ø¯',
          q ? 'Ø¹Ø¨Ø§Ø±Øª Ø¯ÛŒÚ¯Ø±ÛŒ Ø±Ø§ Ø¬Ø³ØªØ¬Ùˆ Ú©Ù†ÛŒØ¯' : ''));
      } else {
        rows.forEach(function (p) { list.appendChild(productCard(p)); });
      }
      renderChips();
      updateBulkBar();
      var addBtn = $('#prod-add');
      if (addBtn) addBtn.hidden = false;
      var bulkBtn = $('#prod-bulk');
      if (bulkBtn) bulkBtn.hidden = false;
    }
  };

  /* Â«Ù‡Ù…Ù‡Â» / Â«Ù†Ø§Ù…ÙˆØ¬ÙˆØ¯Â» filter chips with their counts. */
  function renderChips() {
    var hostEl = $('#prod-chips');
    if (!hostEl) return;
    var all = App.products.length;
    var off = App.products.filter(function (p) { return !p.archived && p.available === false; }).length;
    hostEl.innerHTML = '';
    [
      { v: '', label: 'Ù‡Ù…Ù‡', n: all },
      { v: 'unavailable', label: 'Ù†Ø§Ù…ÙˆØ¬ÙˆØ¯', n: off }
    ].forEach(function (c) {
      hostEl.appendChild(el('button', {
        type: 'button',
        class: 'btn tiny chip-filter' + (products.filter === c.v ? ' active' : ''),
        'aria-pressed': products.filter === c.v ? 'true' : 'false',
        text: c.label + ' (' + UI.toFaDigits(c.n) + ')',
        onclick: function () { products.filter = c.v; products.refresh(); }
      }));
    });
  }

  function build(h) {
    h.appendChild(el('div', { class: 'view-head' },
      el('h2', { text: 'Ù…Ø­ØµÙˆÙ„Ø§Øª' }),
      el('span', { class: 'spacer' }),
      el('button', {
        class: 'btn small', type: 'button', text: 'Ø®Ø±ÙˆØ¬ÛŒ CSV',
        title: 'Ø®Ø±ÙˆØ¬ÛŒ Ù…Ø­ØµÙˆÙ„Ø§Øª: Ù†Ø§Ù…ØŒ Ù‚ÛŒÙ…Øª Ù…ØºØ§Ø²Ù‡ØŒ Ø³ÙˆØ¯ Ù¾ÛŒØ¬ØŒ Ù…ÙˆØ¬ÙˆØ¯ÛŒ',
        onclick: exportProductsCSV
      }),
      el('button', {
        class: 'btn small', id: 'prod-bulk', type: 'button', text: 'Ø¨Ù‡â€ŒØ±ÙˆØ²Ø±Ø³Ø§Ù†ÛŒ Ù‚ÛŒÙ…Øª Ú¯Ø±ÙˆÙ‡ÛŒ',
        hidden: !App.isMahdi,
        onclick: function () { toggleBulkMode(); }
      }),
      el('button', {
        class: 'btn primary small', id: 'prod-add', type: 'button', text: 'ï¼‹ Ù…Ø­ØµÙˆÙ„ Ø¬Ø¯ÛŒØ¯',
        hidden: !App.isMahdi,
        onclick: addProductDialog
      })
    ));

    h.appendChild(el('div', { class: 'field' },
      el('input', {
        type: 'search', id: 'prod-search', placeholder: 'Ø¬Ø³ØªØ¬ÙˆÛŒ Ù†Ø§Ù… Ù…Ø­ØµÙˆÙ„â€¦',
        oninput: UI.debounce(function (e) { products.q = e.target.value; products.refresh(); }, 180)
      })
    ));
    h.appendChild(el('div', { class: 'chip-row', id: 'prod-chips' }));

    h.appendChild(el('div', { id: 'prod-list' }));
    h.appendChild(el('div', { id: 'prod-bulkbar' }));
  }

  /* section 7.3 â€” name, base price, page profit, availability */
  function exportProductsCSV() {
    var rows = [['name', 'base_price', 'page_profit', 'available']];
    App.products.filter(function (p) { return !p.archived; })
      .sort(function (a, b) { return String(a.name || '').localeCompare(String(b.name || ''), 'fa'); })
      .forEach(function (p) {
        rows.push([
          p.name,
          Number(p.base_price) || 0,
          Number(p.hp) || 0,
          p.available === false ? 'no' : 'yes'
        ]);
      });
    if (rows.length === 1) { UI.toast('Ù…Ø­ØµÙˆÙ„ÛŒ Ø¨Ø±Ø§ÛŒ Ø®Ø±ÙˆØ¬ÛŒ ÙˆØ¬ÙˆØ¯ Ù†Ø¯Ø§Ø±Ø¯', 'warn'); return; }
    UI.downloadCSV('products.csv', rows);
    UI.toast('Ø®Ø±ÙˆØ¬ÛŒ CSV Ù…Ø­ØµÙˆÙ„Ø§Øª Ø¯Ø§Ù†Ù„ÙˆØ¯ Ø´Ø¯', 'ok');
  }

  var bulkMode = false;
  /* Keep what the user typed across re-renders (checking a box or a
     realtime refresh rebuilds the bar). */
  var bulkState = { mode: 'percent', value: '' };

  function toggleBulkMode() {
    bulkMode = !bulkMode;
    if (!bulkMode) products.selected = {};
    products.refresh();
  }

  function updateBulkBar() {
    var hostEl = $('#prod-bulkbar');
    if (!hostEl) return;
    hostEl.innerHTML = '';
    if (!bulkMode) return;

    var ids = Object.keys(products.selected);
    var bar = el('div', { class: 'bulk-bar' });
    bar.appendChild(el('div', { class: 'row wrap' },
      el('strong', { text: UI.toFaDigits(ids.length) + ' Ù…Ø­ØµÙˆÙ„ Ø§Ù†ØªØ®Ø§Ø¨ Ø´Ø¯Ù‡' }),
      el('select', {
        id: 'bulk-mode', class: 'grow', 'aria-label': 'Ù†ÙˆØ¹ ØªØºÛŒÛŒØ±',
        onchange: function (e) { bulkState.mode = e.target.value; }
      },
        el('option', { value: 'percent', text: 'Ø¯Ø±ØµØ¯ÛŒ', selected: bulkState.mode === 'percent' }),
        el('option', { value: 'fixed', text: 'Ù…Ø¨Ù„Øº Ø«Ø§Ø¨Øª', selected: bulkState.mode === 'fixed' })),
      el('input', {
        type: 'text', id: 'bulk-value', class: 'grow', inputmode: 'decimal',
        value: bulkState.value,
        placeholder: 'Ù…Ù‚Ø¯Ø§Ø± (Ù…Ø«Ù„Ø§Ù‹ Û±Û° ÛŒØ§ ÛµÛ°Û°Û°âˆ’)', 'aria-label': 'Ù…Ù‚Ø¯Ø§Ø± ØªØºÛŒÛŒØ±',
        oninput: function (e) { bulkState.value = e.target.value; }
      }),
      el('button', {
        class: 'btn primary small', type: 'button', text: 'Ø§Ø¹Ù…Ø§Ù„ Ø±ÙˆÛŒ Ù‚ÛŒÙ…Øª Ù…ØºØ§Ø²Ù‡',
        onclick: applyBulk
      }),
      el('button', {
        class: 'btn small', type: 'button', text: 'Ù¾Ø§ÛŒØ§Ù†',
        onclick: function () { bulkMode = false; products.selected = {}; products.refresh(); }
      })
    ));
    bar.appendChild(el('p', {
      class: 'hint', style: 'margin:6px 0 0',
      text: 'Ø¯Ø±ØµØ¯ÛŒ: Ù‚ÛŒÙ…Øª Ù…ØºØ§Ø²Ù‡ Ã— (Û± + Ù…Ù‚Ø¯Ø§Ø± Ã· Û±Û°Û°) â€” Ù…Ø¨Ù„Øº Ø«Ø§Ø¨Øª: Ù‚ÛŒÙ…Øª Ù…ØºØ§Ø²Ù‡ + Ù…Ù‚Ø¯Ø§Ø±. Ù…Ù‚Ø§Ø¯ÛŒØ± Ù…Ù†ÙÛŒ Ù…Ø¬Ø§Ø²Ù†Ø¯.'
    }));
    hostEl.appendChild(bar);
  }

  /* Same rounding as bulk_price_update: round(old * (1 + value/100)) or
     old + value, clamped to >= 0. PostgreSQL rounds half away from zero,
     so mirror that instead of JS Math.round's "half toward +Infinity". */
  function pgRound(x) {
    return x < 0 ? -Math.round(-x) : Math.round(x);
  }

  function bulkNewPrice(oldPrice, mode, value) {
    var n = mode === 'percent' ? pgRound(oldPrice * (1 + value / 100)) : pgRound(oldPrice + value);
    return n < 0 ? 0 : n;
  }

  async function applyBulk() {
    var ids = Object.keys(products.selected);
    if (!ids.length) { UI.toast('Ø§Ø¨ØªØ¯Ø§ Ú†Ù†Ø¯ Ù…Ø­ØµÙˆÙ„ Ø±Ø§ Ø§Ù†ØªØ®Ø§Ø¨ Ú©Ù†ÛŒØ¯', 'warn'); return; }
    var mode = bulkState.mode;
    var value = UI.parseFloat10(bulkState.value);
    if (value === null) { UI.toast('Ù…Ù‚Ø¯Ø§Ø± ØªØºÛŒÛŒØ± Ø±Ø§ ÙˆØ§Ø±Ø¯ Ú©Ù†ÛŒØ¯', 'warn'); return; }
    var label = mode === 'percent' ? (UI.toFaDigits(value) + ' Ø¯Ø±ØµØ¯') : (UI.money(value));

    /* preview the first three products, computed client-side */
    var lines = [];
    ids.slice(0, 3).forEach(function (id) {
      var p = productById(id);
      if (!p) return;
      var oldPrice = Number(p.base_price) || 0;
      lines.push('Â«' + p.name + 'Â»: ' + UI.fmtMoney(oldPrice) + ' â† ' +
                 UI.fmtMoney(bulkNewPrice(oldPrice, mode, value)));
    });
    if (ids.length > 3) lines.push('â€¦ Ùˆ ' + UI.toFaDigits(ids.length - 3) + ' Ù…Ø­ØµÙˆÙ„ Ø¯ÛŒÚ¯Ø±');

    var yes = await UI.confirm(
      'Ù‚ÛŒÙ…Øª Ø§Ø² Ù…ØºØ§Ø²Ù‡ ' + UI.toFaDigits(ids.length) + ' Ù…Ø­ØµÙˆÙ„ Ø¨Ø§ ØªØºÛŒÛŒØ± ' + label + ' Ø¨Ù‡â€ŒØ±ÙˆØ² Ø´ÙˆØ¯ØŸ',
      { title: 'Ø¨Ù‡â€ŒØ±ÙˆØ²Ø±Ø³Ø§Ù†ÛŒ Ú¯Ø±ÙˆÙ‡ÛŒ Ù‚ÛŒÙ…Øª', okLabel: 'Ø§Ø¹Ù…Ø§Ù„', detail: lines.join('\n') });
    if (!yes) return;
    try {
      var n = await DB.bulkPriceUpdate(ids, mode, value);
      UI.toast('Ù‚ÛŒÙ…Øª ' + UI.toFaDigits(n || 0) + ' Ù…Ø­ØµÙˆÙ„ Ø¨Ù‡â€ŒØ±ÙˆØ² Ø´Ø¯', 'ok');
      products.selected = {};
      bulkMode = false;
      bulkState = { mode: 'percent', value: '' };
      products.refresh();
    } catch (e) { showErr(e); }
  }

  function productCard(p) {
    var pi = priceInfo(p);
    var up = Calc.unitPrices(pi.base, pi.hp, App.settings);
    var unavailable = p.available === false;
    var card = el('div', { class: 'card product' + (unavailable && !p.archived ? ' dim' : '') });

    var head = el('div', { class: 'product-head' },
      el('div', {},
        el('div', { class: 'product-name', text: p.name }),
        el('span', { class: 'product-pills' },
          p.archived
            ? el('span', { class: 'pill muted archived-tag', text: 'Ø¨Ø§ÛŒÚ¯Ø§Ù†ÛŒâ€ŒØ´Ø¯Ù‡' })
            : (unavailable
                ? el('span', { class: 'pill danger', text: 'Ù†Ø§Ù…ÙˆØ¬ÙˆØ¯' })
                : el('span', { class: 'pill brand', text: 'Ù…ÙˆØ¬ÙˆØ¯' })),
        /* single-role model: bulk select always available */
        el('input', {
          type: 'checkbox',
          style: 'width:22px;height:22px;accent-color:var(--brand)',
          'aria-label': 'Ø§Ù†ØªØ®Ø§Ø¨ ' + p.name,
          checked: !!products.selected[p.id],
          onchange: function (e) {
            if (e.target.checked) products.selected[p.id] = true;
            else delete products.selected[p.id];
            updateBulkBar();
          }
        })
      )
    ));

    card.appendChild(head);

    card.appendChild(el('div', { class: 'price-grid' },
      el('div', { class: 'price-box hero' },
        el('span', { class: 'k', text: 'Ù‚ÛŒÙ…Øª Ø®Ø±ÛŒØ¯' }),
        el('span', { class: 'v', text: UI.fmtMoney(pi.base) })),
      el('div', { class: 'price-box' },
        el('span', { class: 'k', text: 'Ø³ÙˆØ¯ Ù¾ÛŒØ¬' }),
        el('span', { class: 'v', text: UI.fmtMoney(pi.hp) })),
      el('div', { class: 'price-box' },
        el('span', { class: 'k', text: 'Ù‚ÛŒÙ…Øª Ù¾ÛŒØ´â€ŒÙØ±Ø¶ ÙØ±ÙˆØ´' }),
        el('span', { class: 'v', text: UI.fmtMoney(up.unit_sum) })),
      p.stock !== null ? el('div', { class: 'price-box' },
        el('span', { class: 'k', text: 'Ù…ÙˆØ¬ÙˆØ¯ÛŒ' }),
        el('span', { class: 'v', text: UI.fmtMoney(p.stock) + ' Ø¹Ø¯Ø¯' })) : '',
      p.available === false ? el('div', { class: 'price-box dim' },
        el('span', { class: 'k', text: 'ÙˆØ¶Ø¹ÛŒØª' }),
        el('span', { class: 'v', text: 'Ù†Ø§Ù…ÙˆØ¬ÙˆØ¯' })) : ''
    ));

    var saveBtn = el('button', { class: 'btn primary small', type: 'button', text: 'Ø°Ø®ÛŒØ±Ù‡' });
    var edit = el('div', { class: 'edit-grid', hidden: true });

    /* always available: name, base price, hp, stock, available toggle */
    var nameIn = el('input', { type: 'text', value: p.name, 'aria-label': 'Ù†Ø§Ù… Ù…Ø­ØµÙˆÙ„' });
    var baseIn = el('input', {
      type: 'text', inputmode: 'numeric', value: String(pi.base), 'aria-label': 'Ù‚ÛŒÙ…Øª Ø§Ø² Ù…ØºØ§Ø²Ù‡'
    });
    var hpIn = el('input', {
      type: 'text', inputmode: 'numeric', value: String(pi.hp), 'aria-label': 'Ø³ÙˆØ¯ Ù¾ÛŒØ¬'
    });
    var stockIn = el('input', {
      type: 'text', inputmode: 'numeric', value: String(p.stock || ''), 'aria-label': 'Ù…ÙˆØ¬ÙˆØ¯ÛŒ Gesamt'
    });
    var avIn = el('input', { type: 'checkbox', checked: p.available !== false, 'aria-label': 'Ù…ÙˆØ¬ÙˆØ¯' });

    edit.appendChild(fieldWrap('Ù†Ø§Ù…', nameIn));
    edit.appendChild(fieldWrap('Ù‚ÛŒÙ…Øª Ø§Ø² Ù…ØºØ§Ø²Ù‡ (ØªÙˆÙ…Ø§Ù†)', baseIn));
    edit.appendChild(fieldWrap('Ø³ÙˆØ¯ Peyj (Ù‡Ø± ÙˆØ§Ø­Ø¯)', hpIn));
    edit.appendChild(fieldWrap('Ù…ÙˆØ¬ÙˆØ¯ÛŒ Ú©Ù„ÛŒ (stock)', stockIn));
    edit.appendChild(fieldWrap('Ù…ÙˆØ¬ÙˆØ¯', avIn));

    saveBtn.addEventListener('click', async function () {
      var name = nameIn.value.trim();
      var base = UI.parseInt10(baseIn.value);
      var hp = UI.parseInt10(hpIn.value);
      var stock = UI.parseInt10(stockIn.value);
      if (!name) { UI.toast('Ù†Ø§Ù… Ù…Ø­ØµÙˆÙ„ Ø§Ø¬Ø¨Ø§Ø±ÛŒ Ø§Ø³Øª', 'warn'); return; }
      if (base === null || base < 0) {
        UI.toast('Ù‚ÛŒÙ…Øª Ø§Ø² Ù…ØºØ§Ø²Ù‡ Ø¨Ø§ÛŒØ¯ Ø¹Ø¯Ø¯ ØµØ­ÛŒØ­ ØºÛŒØ±Ù…Ù†ÙÛŒ Ø¨Ø§Ø´Ø¯', 'warn'); return;
      }
      if (hp === null || hp < 0) {
        UI.toast('Ø³ÙˆØ¯ Ø¨Ø§ÛŒØ¯ Ø¹Ø¯Ø¯ ØµØ­ÙŠÙ ØºÛŒØ±Ù…Ù†ÙÙŠ Ø¨Ø§Ø´Ø¯', 'warn'); return;
      }
      if (stock !== null && stock < 0) {
        UI.toast('Ù…ÙˆØ¬ÙˆØ¯ÙŠ Ø¨Ø§ÛŒØ¯ Ø¹Ø¯Ø¯ ØµØ­ÛŒØ­ ØºÙŠØ± Ù…Ù†ÙÙŠ Ø¨Ø§Ø´Ø¯', 'warn'); return;
      }
      await UI.withBusy(saveBtn, async function () {
        try {
          var changes = [];
          if (name !== p.name) changes.push(DB.updateProduct({ id: p.id, name: name, archived: p.archived }));
          if (base !== pi.base) changes.push(DB.setBasePrice(p.id, base));
          if (hp !== pi.hp) changes.push(DB.setHp(p.id, hp));
          if (stock !== p.stock) changes.push(DB.setStock({ p_product_id: p.id, p_stock: stock }));
          if (changes.length) await Promise.all(changes);
          UI.toast('Ø°Ø®ÛŒØ±Ù‡ Ø´Ø¯', 'ok', 1600);
          Screens.products.refresh();
        } catch (e) { showErr(e); throw e; }
      });
    });

    /* the edit form (name/price inputs + save) stays collapsed until
       the single Â«ÙˆÛŒØ±Ø§ÛŒØ´Â» button opens it; availability and archive stay
       separate one-tap buttons in the actions row */
    edit.appendChild(el('div', { class: 'row wrap', style: 'margin-top:6px' }, saveBtn));

    var editToggle = el('button', {
      class: 'btn small', type: 'button', text: 'ÙˆÛŒØ±Ø§ÛŒØ´',
      'aria-label': 'ÙˆÛŒØ±Ø§ÛŒØ´ ' + p.name,
      onclick: function () {
        edit.hidden = !edit.hidden;
        editToggle.textContent = edit.hidden ? 'ÙˆÛŒØ±Ø§ÛŒØ´' : 'Ø¨Ø³ØªÙ† ÙˆÛŒØ±Ø§ÛŒØ´';
      }
    });

    var actions = el('div', { class: 'row wrap', style: 'margin-top:10px' }, editToggle);
    /* always available: toggle availability and archive (single role) */
    actions.appendChild(el('button', {
      class: 'btn small' + (unavailable ? '' : ' danger-outline'), type: 'button',
      text: unavailable ? 'Ù…ÙˆØ¬ÙˆØ¯ Ø´Ø¯' : 'Ø¹Ø¯Ù… Ù…ÙˆØ¬ÙˆØ¯ÛŒ',
      onclick: function () { toggleAvailability(p); }
    }));
    actions.appendChild(el('button', {
      class: 'btn small', type: 'button',
      text: p.archived ? 'Ø¨Ø§Ø²gardani Ø§Ø² Ø¨Ø§ÛŒÚ¯Ø§Ù†ÛŒ' : 'Ø¨Ø§ÛŒÚ¯Ø§Ù†ÛŒ',
      onclick: async function () {
        var wasArchived = !!p.archived;
        if (!wasArchived) {
          var yes = await UI.confirm('Ù…Ø­ØµÙˆÙ„ Â«' + p.name + 'Â» Ø¨Ø§ÛŒÚ¯Ø§Ù†ÛŒ Ø´ÙˆØ¯ØŸ Ø¯ÛŒÚ¯Ø± Ø¯Ø± Ø³ÙØ§Ø±Ø´ Ø¬Ø¯ÛŒØ¯ Ù†Ù…Ø§ÛŒØ´ Ø¯Ø§Ø¯Ù‡ Ù†Ù…ÛŒâ€ŒØ´ÙˆØ¯.',
            { title: 'Ø¨Ø§ÛŒÚ¯Ø§Ù†ÛŒ Ù…Ø­ØµÙˆÙ„', okLabel: 'Ø¨Ø§ÛŒÚ¯Ø§Ù†ÛŒ', danger: true });
          if (!yes) return;
        }
        try {
          await DB.updateProduct({ id: p.id, name: p.name, archived: !wasArchived });
          UI.toast(wasArchived ? 'Ø¨Ø§Ø²Ú¯Ø±Ø¯Ø§Ù†Ø¯Ù‡ Ø´Ø¯' : 'Ø¨Ø§ÛŒÚ¯Ø§Ù†ÛŒ Ø´Ø¯', 'ok', 1600);
          Screens.products.refresh();
        } catch (e) { showErr(e); }
      }
    }));

    card.appendChild(edit);
    card.appendChild(actions);
    /* PART B: admin-only full edit (all fields at once) + hard delete */
    if (App.isAdmin) {
      card.appendChild(el('div', { class: 'row wrap', style: 'margin-top:8px' },
        el('button', {
          class: 'btn small', type: 'button', text: 'ÙˆÛŒØ±Ø§ÛŒØ´ Ú©Ø§Ù…Ù„',
          'aria-label': 'ÙˆÛŒØ±Ø§ÛŒØ´ Ú©Ø§Ù…Ù„ Ù…Ø­ØµÙˆÙ„ Â«' + p.name + 'Â» ØªÙˆØ³Ø· Ø§Ø¯Ù…ÛŒÙ†',
          onclick: function () { adminEditProduct(p); }
        }),
        el('button', {
          class: 'btn small danger-outline', type: 'button', text: 'Ø­Ø°Ù Ú©Ø§Ù…Ù„ Ù…Ø­ØµÙˆÙ„',
          'aria-label': 'Ø­Ø°Ù Ø¯Ø§Ø¦Ù…ÛŒ Ù…Ø­ØµÙˆÙ„ Â«' + p.name + 'Â» ØªÙˆØ³Ø· Ø§Ø¯Ù…ÛŒÙ†',
          onclick: function () { adminDeleteProduct(p); }
        })));
    }
    return card;
  }

  async function toggleAvailability(p) {
    var unavailable = p.available === false;
    if (!unavailable) {
      var yes = await UI.confirm('Ø§ÛŒÙ† Ù…Ø­ØµÙˆÙ„ Ù†Ø§Ù…ÙˆØ¬ÙˆØ¯ Ø´ÙˆØ¯ØŸ Ø¯Ø± Ø³ÙØ§Ø±Ø´ Ø¬Ø¯ÛŒØ¯ Ù‚Ø§Ø¨Ù„ Ø§Ù†ØªØ®Ø§Ø¨ Ù†Ø®ÙˆØ§Ù‡Ø¯ Ø¨ÙˆØ¯.',
        { title: 'Ø¹Ø¯Ù… Ù…ÙˆØ¬ÙˆØ¯ÛŒ', okLabel: 'Ù†Ø§Ù…ÙˆØ¬ÙˆØ¯ Ø´ÙˆØ¯', danger: true });
      if (!yes) return;
    }
    try {
      await DB.setAvailability(p.id, unavailable);
      UI.toast(unavailable ? 'Ù…ÙˆØ¬ÙˆØ¯ Ø´Ø¯' : 'Ù†Ø§Ù…ÙˆØ¬ÙˆØ¯ Ø´Ø¯', 'ok', 1600);
      Screens.products.refresh();
    } catch (e) { showErr(e); }
  }

  /* PART B: admin edits name/base/hp/available/archived in one form.
     Existing orders are unaffected (they store price snapshots). */
  async function adminEditProduct(p) {
    if (!App.isAdmin) { UI.toast('Ø§ÛŒÙ† Ú¯Ø²ÛŒÙ†Ù‡ ÙÙ‚Ø· Ø¨Ø±Ø§ÛŒ Ø§Ø¯Ù…ÛŒÙ† Ø§Ø³Øª', 'warn'); return; }
    var pi = priceInfo(p);
    var fName = el('input', { type: 'text', value: p.name, 'aria-label': 'Ù†Ø§Ù… Ù…Ø­ØµÙˆÙ„' });
    var fBase = el('input', { type: 'text', inputmode: 'numeric', value: String(pi.base), 'aria-label': 'Ù‚ÛŒÙ…Øª Ø§Ø² Ù…ØºØ§Ø²Ù‡' });
    var fHp = el('input', { type: 'text', inputmode: 'numeric', value: String(pi.hp), 'aria-label': 'Ø³ÙˆØ¯ Ù¾ÛŒØ¬' });
    var fAv = el('input', { type: 'checkbox', checked: p.available !== false, 'aria-label': 'Ù…ÙˆØ¬ÙˆØ¯' });
    var fAr = el('input', { type: 'checkbox', checked: !!p.archived, 'aria-label': 'Ø¨Ø§ÛŒÚ¯Ø§Ù†ÛŒâ€ŒØ´Ø¯Ù‡' });
    var v = await UI.modal({
      title: 'ÙˆÛŒØ±Ø§ÛŒØ´ Ú©Ø§Ù…Ù„ Ù…Ø­ØµÙˆÙ„ Â«' + p.name + 'Â»',
      body: el('div', {},
        fieldWrap('Ù†Ø§Ù…', fName),
        fieldWrap('Ù‚ÛŒÙ…Øª Ø§Ø² Ù…ØºØ§Ø²Ù‡ (ØªÙˆÙ…Ø§Ù†)', fBase),
        fieldWrap('Ø³ÙˆØ¯ Ù¾ÛŒØ¬ (Ù‡Ø± ÙˆØ§Ø­Ø¯)', fHp),
        fieldWrap('Ù…ÙˆØ¬ÙˆØ¯', fAv),
        fieldWrap('Ø¨Ø§ÛŒÚ¯Ø§Ù†ÛŒâ€ŒØ´Ø¯Ù‡', fAr),
        el('p', { class: 'hint', text: 'Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§ÛŒ Ù‚Ø¨Ù„ÛŒ Ø¨Ø¯ÙˆÙ† ØªØºÛŒÛŒØ± Ù…ÛŒâ€ŒÙ…Ø§Ù†Ù†Ø¯ (Ù‚ÛŒÙ…Øªâ€ŒÙ‡Ø§ Ø¯Ø± ÙØ§Ú©ØªÙˆØ± Ø°Ø®ÛŒØ±Ù‡ Ø´Ø¯Ù‡ Ø§Ø³Øª).' })),
      actions: [{ label: 'Ø§Ù†ØµØ±Ø§Ù', value: null }, { label: 'Ø°Ø®ÛŒØ±Ù‡', value: '__ok__', primary: true }]
    });
    if (v !== '__ok__') return;
    var name = fName.value.trim();
    var base = UI.parseInt10(fBase.value);
    var hp = UI.parseInt10(fHp.value);
    if (!name) { UI.toast('Ù†Ø§Ù… Ù…Ø­ØµÙˆÙ„ Ø§Ø¬Ø¨Ø§Ø±ÛŒ Ø§Ø³Øª', 'warn'); return; }
    if (base === null || base < 0 || hp === null || hp < 0) {
      UI.toast('Ù‚ÛŒÙ…Øªâ€ŒÙ‡Ø§ Ø¨Ø§ÛŒØ¯ Ø¹Ø¯Ø¯ ØµØ­ÛŒØ­ ØºÛŒØ±Ù…Ù†ÙÛŒ Ø¨Ø§Ø´Ù†Ø¯', 'warn'); return;
    }
    try {
      await DB.adminUpdateProduct(p.id, {
        name: name, base_price: base, hp: hp, available: !!fAv.checked, archived: !!fAr.checked
      });
      UI.toast('Ù…Ø­ØµÙˆÙ„ Ø¨Ù‡â€ŒØ±ÙˆØ² Ø´Ø¯', 'ok', 1600);
      Screens.products.refresh();
    } catch (e) { showErr(e); }
  }

  /* PART B: hard delete with a typed Â«Ø­Ø°ÙÂ». Old orders keep snapshots. */
  async function adminDeleteProduct(p) {
    if (!App.isAdmin) { UI.toast('Ø§ÛŒÙ† Ú¯Ø²ÛŒÙ†Ù‡ ÙÙ‚Ø· Ø¨Ø±Ø§ÛŒ Ø§Ø¯Ù…ÛŒÙ† Ø§Ø³Øª', 'warn'); return; }
    var refs = App.orders.filter(function (o) {
      return (o.items || []).some(function (it) { return it.product_id === p.id; });
    }).length;
    var word = el('input', { type: 'text', placeholder: 'Ø­Ø°Ù', 'aria-label': 'ØªØ£ÛŒÛŒØ¯ Ø­Ø°Ù Ø¨Ø§ Ù†ÙˆØ´ØªÙ† Ø­Ø°Ù' });
    var v = await UI.modal({
      title: 'Ø­Ø°Ù Ú©Ø§Ù…Ù„ Ù…Ø­ØµÙˆÙ„',
      body: el('div', {},
        el('p', { text: 'Ù…Ø­ØµÙˆÙ„ Â«' + p.name + 'Â» Ø¨Ø±Ø§ÛŒ Ù‡Ù…ÛŒØ´Ù‡ Ø­Ø°Ù Ø´ÙˆØ¯ØŸ' }),
        el('p', { class: 'hint', text: UI.toFaDigits(refs) + ' Ø³ÙØ§Ø±Ø´ Ø§Ø² Ø§ÛŒÙ† Ù…Ø­ØµÙˆÙ„ Ø§Ø³ØªÙØ§Ø¯Ù‡ Ú©Ø±Ø¯Ù‡â€ŒØ§Ù†Ø¯Ø› Ø¢Ù†â€ŒÙ‡Ø§ Ø¨Ø¯ÙˆÙ† ØªØºÛŒÛŒØ± Ù…ÛŒâ€ŒÙ…Ø§Ù†Ù†Ø¯.' }),
        el('p', { class: 'hint', text: 'Ø¨Ø±Ø§ÛŒ ÙØ¹Ø§Ù„ Ø´Ø¯Ù† Ø¯Ú©Ù…Ù‡ Ø­Ø°ÙØŒ Ú©Ù„Ù…Ù‡ Â«Ø­Ø°ÙÂ» Ø±Ø§ Ø¨Ù†ÙˆÛŒØ³ÛŒØ¯.' }),
        fieldWrap('ØªØ£ÛŒÛŒØ¯', word)),
      actions: [{ label: 'Ø§Ù†ØµØ±Ø§Ù', value: null }, { label: 'Ø­Ø°Ù Ù…Ø­ØµÙˆÙ„', value: '__ok__', cls: 'danger' }]
    });
    if (v !== '__ok__') return;
    if (!UI.isDeleteConfirm(word.value)) { UI.toast('Ø¨Ø±Ø§ÛŒ Ø­Ø°ÙØŒ Ú©Ù„Ù…Ù‡ Â«Ø­Ø°ÙÂ» Ø±Ø§ Ø¨Ù†ÙˆÛŒØ³ÛŒØ¯', 'warn'); return; }
    try {
      var res = await DB.adminDeleteProduct(p.id);
      var n = res && res.referenced_by_orders !== undefined ? res.referenced_by_orders : refs;
      UI.toast('Ù…Ø­ØµÙˆÙ„ Ø­Ø°Ù Ø´Ø¯ (' + UI.toFaDigits(n) + ' Ø³ÙØ§Ø±Ø´ Ø¯Ø³Øªâ€ŒÙ†Ø®ÙˆØ±Ø¯Ù‡ Ù…Ø§Ù†Ø¯)', 'ok');
      Screens.products.refresh();
    } catch (e) { showErr(e); }
  }

  function fieldWrap(label, input) {
    return el('div', { class: 'field' }, el('label', { text: label }), input);
  }

  async function addProductDialog() {
    var name = el('input', { type: 'text', placeholder: 'Ù…Ø«Ù„Ø§Ù‹ Ú©Ø±Ù… Ù…Ø±Ø·ÙˆØ¨â€ŒÚ©Ù†Ù†Ø¯Ù‡' });
    var base = el('input', { type: 'text', inputmode: 'numeric', placeholder: 'ÛµÛ°Û°Û°Û°Û°' });
    var hp = el('input', { type: 'text', inputmode: 'numeric', placeholder: 'Û±ÛµÛ°Û°Û°Û°' });
    var available = el('input', { type: 'checkbox', checked: true });

    var body = el('div', {},
      fieldWrap('Ù†Ø§Ù… Ù…Ø­ØµÙˆÙ„', name),
      fieldWrap('Ù‚ÛŒÙ…Øª Ø§Ø² Ù…ØºØ§Ø²Ù‡', base),
      fieldWrap('Ø³ÙˆØ¯ Ù¾ÛŒØ¬', hp),
      el('label', { class: 'check' }, available, el('span', { text: 'Ù…ÙˆØ¬ÙˆØ¯ Ø§Ø³Øª' })),
      el('p', { class: 'hint', text: 'Ù‚ÛŒÙ…Øª Ù†Ù‚Ø¯ÛŒ = Ù‚ÛŒÙ…Øª Ø§Ø² Ù…ØºØ§Ø²Ù‡ + Ø³ÙˆØ¯ Ù¾ÛŒØ¬' })
    );

    var v = await UI.modal({
      title: 'Ù…Ø­ØµÙˆÙ„ Ø¬Ø¯ÛŒØ¯',
      body: body,
      actions: [{ label: 'Ø§Ù†ØµØ±Ø§Ù', value: null }, { label: 'Ø«Ø¨Øª Ù…Ø­ØµÙˆÙ„', value: '__ok__', primary: true }]
    });
    if (v !== '__ok__') return;

    var p = {
      name: name.value.trim(),
      base_price: UI.parseInt10(base.value),
      hp: UI.parseInt10(hp.value),
      available: available.checked
    };
    if (!p.name) { UI.toast('Ù†Ø§Ù… Ù…Ø­ØµÙˆÙ„ Ø§Ø¬Ø¨Ø§Ø±ÛŒ Ø§Ø³Øª', 'warn'); return; }
    if (p.base_price === null || p.base_price < 0 || p.hp === null || p.hp < 0) {
      UI.toast('Ù‚ÛŒÙ…Øªâ€ŒÙ‡Ø§ Ø¨Ø§ÛŒØ¯ Ø¹Ø¯Ø¯ ØµØ­ÛŒØ­ ØºÛŒØ±Ù…Ù†ÙÛŒ Ø¨Ø§Ø´Ù†Ø¯', 'warn'); return;
    }
    try {
      await DB.addProduct(p);
      UI.toast('Ù…Ø­ØµÙˆÙ„ Ø³Ø§Ø®ØªÙ‡ Ø´Ø¯', 'ok');
      Screens.products.refresh();
    } catch (e) { showErr(e); }
  }

  /* ============================================================ NEW ORDER */
  var neworder = {
    cart: [],           /* [{product_id, qty}] */
    pickerQ: '',
    built: false,
    shipPayTouched: false,   /* shipping follows goods until the user picks one */

    render: function () {
      shell('view-neworder', 'v1', buildNewOrder);
      this.refresh();
    },

    refresh: function () {
      if (!this.built && $('#no-lines')) this.built = true;
      /* section 5.13: the placeholder must track the live setting */
      var mult = $('#no-mult');
      if (mult) mult.placeholder = String(App.settings.snapp_multiplier);
      renderLines();
      renderPicker();
      updateSummary();
    }
  };

  function buildNewOrder(h) {
    h.appendChild(el('div', { class: 'view-head' },
      el('h2', { text: 'Ø³ÙØ§Ø±Ø´ Ø¬Ø¯ÛŒØ¯' }),
      el('span', { class: 'spacer' }),
      el('button', {
        class: 'btn small', type: 'button', text: 'Ù¾Ø§Ú©â€ŒÚ©Ø±Ø¯Ù† ÙØ±Ù…',
        onclick: async function () {
          if (!neworder.cart.length && !$('#no-customer').value) return;
          var yes = await UI.confirm('ÙØ±Ù… Ù¾Ø§Ú© Ø´ÙˆØ¯ØŸ', { title: 'Ù¾Ø§Ú©â€ŒÚ©Ø±Ø¯Ù† ÙØ±Ù…', okLabel: 'Ù¾Ø§Ú© Ø´ÙˆØ¯', danger: true });
          if (yes) resetOrderForm();
        }
      })
    ));

    var grid = el('div', { class: 'grid cols' });

    /* -------- left column: products + customer + shipping ------------- */
    var left = el('div', {});

    left.appendChild(el('div', { class: 'card' },
      el('div', { class: 'card-title' }, el('h3', { text: 'Ú©Ø§Ù„Ø§Ù‡Ø§' })),
      el('div', { class: 'field' },
        el('input', {
          type: 'search', id: 'no-search', placeholder: 'Ø¬Ø³ØªØ¬ÙˆÛŒ Ù…Ø­ØµÙˆÙ„â€¦',
          oninput: UI.debounce(function (e) { neworder.pickerQ = e.target.value; renderPicker(); }, 160)
        })),
      el('div', { class: 'picker', id: 'no-picker' }),
      el('div', { id: 'no-lines', class: 'lines', style: 'margin-top:10px' })
    ));

    left.appendChild(el('div', { class: 'card' },
      el('div', { class: 'card-title' }, el('h3', { text: 'Ø§Ø·Ù„Ø§Ø¹Ø§Øª Ù…Ø´ØªØ±ÛŒ' })),
      // Paste customer info area
      el('div', { class: 'field', style: 'margin-bottom:8px' },
        el('textarea', { id: 'paste-customer-info', placeholder: 'Ù…ØªÙ† Ø§Ø·Ù„Ø§Ø¹Ø§Øª Ù…Ø´ØªØ±ÛŒ Ø±Ø§ Ø§ÛŒÙ†Ø¬Ø§ Ø¨Ú†Ø³Ø¨Ø§Ù†ÛŒØ¯', rows: 4, dir: 'rtl', style: 'width:100%; margin-bottom:4px;',
        onpaste: function () { setTimeout(function () { parsePasteCustomer(); }, 0); } }),
        el('button', { id: 'paste-btn', type: 'button', text: 'Ø§Ø³ØªØ®Ø±Ø§Ø¬ Ø®ÙˆØ¯Ú©Ø§Ø±', style: 'float:right;', onclick: function () { parsePasteCustomer(); } }),
        el('button', { id: 'clear-paste-btn', type: 'button', text: 'Ù¾Ø§Ú© Ú©Ø±Ø¯Ù†', style: 'float:right; margin-right:8px; display:none;', onclick: function () { $('#paste-customer-info').value = ''; $('#paste-warnings').textContent = ''; $('#clear-paste-btn').style.display = 'none'; } })
      ),
      el('div', { id: 'paste-warnings', style: 'margin-top:4px; color:#d64a4a; font-size:12px; min-height:20px;' }),
      el('div', { class: 'field' },
        el('label', { for: 'no-customer', text: 'Ù†Ø§Ù… Ù…Ø´ØªØ±ÛŒ' }),
        el('input', { type: 'text', id: 'no-customer', autocomplete: 'off', placeholder: 'Ù†Ø§Ù… Ùˆ Ø®Ø§Ù†ÙˆØ§Ø¯Ú¯ÛŒ' })),
      el('div', { class: 'field' },
        el('label', { for: 'no-phone', text: 'Ø´Ù…Ø§Ø±Ù‡ ØªÙ…Ø§Ø³' }),
        el('input', { type: 'tel', id: 'no-phone', inputmode: 'tel', dir: 'ltr', placeholder: '09121234567' })),
      el('div', { class: 'field' },
        el('label', { for: 'no-address', text: 'Ø¢Ø¯Ø±Ø³' }),
        el('textarea', { id: 'no-address', placeholder: 'Ø§Ø³ØªØ§Ù†ØŒ Ø´Ù‡Ø±ØŒ Ø®ÛŒØ§Ø¨Ø§Ù†ØŒ Ù¾Ù„Ø§Ú©' })),
      el('div', { class: 'field' },
        el('label', { for: 'no-postal', text: 'Ú©Ø¯ Ù¾Ø³ØªÛŒ (Û±Û° Ø±Ù‚Ù…)' }),
        el('input', { type: 'text', id: 'no-postal', inputmode: 'numeric', dir: 'ltr', maxlength: '14', placeholder: '1234567890' }),
        el('p', { class: 'hint', id: 'no-postal-hint', text: 'Ø§Ø±Ù‚Ø§Ù… ÙØ§Ø±Ø³ÛŒ Ù‡Ù… Ù¾Ø°ÛŒØ±ÙØªÙ‡ Ù…ÛŒâ€ŒØ´ÙˆØ¯' }))
    ));

    var shipSeg = segmented('no-ship', [
      { value: 'post', label: 'Ù¾Ø³Øª Ù¾ÛŒØ´ØªØ§Ø²' },
      { value: 'courier', label: 'Ù¾ÛŒÚ© Ø´Ù‡Ø±ÛŒ' }
    ], 'post');
    var paySeg = segmented('no-pay', [
      { value: 'cash', label: 'Ù†Ù‚Ø¯ÛŒ / Ú©Ø§Ø±Øª' },
      { value: 'snapp', label: 'Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ' },
      { value: 'mixed', label: 'ØªØ±Ú©ÛŒØ¨ÛŒ' }
    ], 'cash');
    var shipPaySeg = segmented('no-pay-ship', [
      { value: 'cash', label: 'Ù†Ù‚Ø¯ÛŒ / Ú©Ø§Ø±Øª' },
      { value: 'snapp', label: 'Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ' }
    ], 'cash');

    var shipCard = el('div', { class: 'card' },
      el('div', { class: 'card-title' }, el('h3', { text: 'Ø§Ø±Ø³Ø§Ù„ Ùˆ Ù¾Ø±Ø¯Ø§Ø®Øª' })),
      el('div', { class: 'field' }, el('label', { text: 'Ø±ÙˆØ´ Ø§Ø±Ø³Ø§Ù„' }), shipSeg),
      el('div', { class: 'field' },
        el('label', { text: 'Ù¾Ø±Ø¯Ø§Ø®Øª Ù‡Ø²ÛŒÙ†Ù‡ Ú©Ø§Ù„Ø§' }), paySeg,
        el('p', { class: 'hint', text: 'Ù¾Ø±Ø¯Ø§Ø®Øª Ù…Ø¨Ù„Øº Ú©Ø§Ù„Ø§Ù‡Ø§ Ù¾Ø³ Ø§Ø² ØªØ®ÙÛŒÙ' })),
      el('div', { class: 'field' },
        el('label', { text: 'Ù¾Ø±Ø¯Ø§Ø®Øª Ù‡Ø²ÛŒÙ†Ù‡ Ø§Ø±Ø³Ø§Ù„' }), shipPaySeg,
        el('p', { class: 'hint', text: 'Ø¨Ù‡â€ŒØ·ÙˆØ± Ù¾ÛŒØ´â€ŒÙØ±Ø¶ Ù…Ø«Ù„ Ø±ÙˆØ´ Ù¾Ø±Ø¯Ø§Ø®Øª Ú©Ø§Ù„Ø§Ø› Ù…ÛŒâ€ŒØªÙˆØ§Ù†ÛŒØ¯ Ø¬Ø¯Ø§ Ú©Ù†ÛŒØ¯' })),
      el('div', { class: 'field', id: 'no-mult-wrap', hidden: true },
        el('label', { for: 'no-mult', text: 'Ø¶Ø±ÛŒØ¨ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)' }),
        el('input', { type: 'text', id: 'no-mult', inputmode: 'decimal', placeholder: String(App.settings.snapp_multiplier) }),
        el('p', { class: 'hint', text: 'Ù¾ÛŒØ´â€ŒÙØ±Ø¶ Ø§Ø² ØªÙ†Ø¸ÛŒÙ…Ø§Øª Ø®ÙˆØ§Ù†Ø¯Ù‡ Ù…ÛŒâ€ŒØ´ÙˆØ¯Ø› Ø³ÙØ§Ø±Ø´ Ù‡Ù…ÛŒÙ† Ù…Ù‚Ø¯Ø§Ø± Ø±Ø§ Ø°Ø®ÛŒØ±Ù‡ Ù…ÛŒâ€ŒÚ©Ù†Ø¯' })),
      el('div', { class: 'field', id: 'no-cash-wrap', hidden: true },
        el('label', { for: 'no-cash-part', text: 'Ù…Ø¨Ù„Øº Ù†Ù‚Ø¯ÛŒ/Ú©Ø§Ø±Øª Ù…Ø´ØªØ±ÛŒ (ØªÙˆÙ…Ø§Ù†)' }),
        el('input', { type: 'text', id: 'no-cash-part', inputmode: 'numeric', placeholder: 'Ù…Ø«Ù„Ø§Ù‹ Û±Û°Û°Ù¬Û°Û°Û°',
          oninput: function () { suggestFromCash(); } }),
        el('p', { class: 'hint', text: 'Ø¨Ø®Ø´ÛŒ Ø§Ø² Ù…Ø¨Ù„Øº Ú©Ø§Ù„Ø§Ù‡Ø§ Ú©Ù‡ Ù†Ù‚Ø¯ÛŒ Ù¾Ø±Ø¯Ø§Ø®Øª Ù…ÛŒâ€ŒØ´ÙˆØ¯Ø› Ú©Ø§Ø±Ù…Ø²Ø¯ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ø¯Ø± Ø§ÛŒÙ† Ù…Ø¨Ù„Øº Ù†ÛŒØ³Øª' })),
      el('div', { class: 'field', id: 'no-part-wrap', hidden: true },
        el('label', { for: 'no-snapp-part', text: 'Ù…Ø¨Ù„Øº Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ù…Ø´ØªØ±ÛŒ (ØªÙˆÙ…Ø§Ù†)' }),
        el('input', { type: 'text', id: 'no-snapp-part', inputmode: 'numeric', placeholder: 'Ù…Ø«Ù„Ø§Ù‹ Û¶Ù¬Û±Û°Û²Ù¬Û°Û°Û°',
          oninput: function () { suggestFromSnap(); } }),
        el('p', { class: 'hint', text: 'Ù…Ø¨Ù„ØºÛŒ Ú©Ù‡ Ù…Ø´ØªØ±ÛŒ Ø¨Ø§ Ø§Ø¹ØªØ¨Ø§Ø± Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ù¾Ø±Ø¯Ø§Ø®Øª Ù…ÛŒâ€ŒÚ©Ù†Ø¯Ø› Ú©Ø§Ø±Ù…Ø²Ø¯ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ø¯Ø§Ø®Ù„ Ù‡Ù…ÛŒÙ† Ù…Ø¨Ù„Øº Ø§Ø³Øª' }),
        el('div', { class: 'row wrap', style: 'margin-top:6px' },
          el('button', { class: 'btn tiny', type: 'button', text: 'Û²ÛµÙª Ù†Ù‚Ø¯ÛŒ', onclick: function () { fillCashPart(25); } }),
          el('button', { class: 'btn tiny', type: 'button', text: 'ÛµÛ°Ùª Ù†Ù‚Ø¯ÛŒ', onclick: function () { fillCashPart(50); } }),
          el('button', { class: 'btn tiny', type: 'button', text: 'Û·ÛµÙª Ù†Ù‚Ø¯ÛŒ', onclick: function () { fillCashPart(75); } }))),
      el('div', { class: 'field', id: 'no-status-wrap', hidden: false },
        el('label', { for: 'no-status', text: 'ÙˆØ¶Ø¹ÛŒØª Ø§ÙˆÙ„ÛŒÙ‡ Ø³ÙØ§Ø±Ø´' }),
        el('select', { id: 'no-status' },
          el('option', { value: 'new', text: 'Ø¬Ø¯ÛŒØ¯ (Ù¾ÙˆÙ„ Ù‡Ù†ÙˆØ² Ù†Ø±Ø³ÛŒØ¯Ù‡)' }),
          el('option', { value: 'paid', text: 'Ù¾Ø±Ø¯Ø§Ø®Øª Ø´Ø¯Ù‡ (Ù¾ÙˆÙ„ Ø¯Ø± Ø­Ø³Ø§Ø¨ Ù¾ÛŒØ¬)' }))),
      el('div', { class: 'field' },
        el('label', { for: 'no-discount', text: 'ØªØ®ÙÛŒÙ (ØªÙˆÙ…Ø§Ù†)' }),
        el('input', { type: 'text', id: 'no-discount', inputmode: 'numeric', placeholder: 'Û°' })),
      /* bearer is always 'owner' in the single-role model; hidden */
      el('div', { class: 'field', id: 'no-bearer-wrap', hidden: true },
        el('label', { text: 'ØªØ®ÙÛŒÙ Ø¨Ø± Ø¹Ù‡Ø¯Ù‡' }),
        el('span', { text: 'owner' })),
      el('div', { class: 'field' },
        el('label', { for: 'no-note', text: 'ÛŒØ§Ø¯Ø¯Ø§Ø´Øª (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)' }),
        el('textarea', { id: 'no-note', placeholder: 'Ù…Ø«Ù„Ø§Ù‹: Ù…Ø´ØªØ±ÛŒ Ø³Ø§Ø¹Øª Û¶ Ø¹ØµØ± ØªÙ…Ø§Ø³ Ù…ÛŒâ€ŒÚ¯ÛŒØ±Ø¯' }))
    );
    left.appendChild(shipCard);

    /* -------- right column: summary ------------------------------------ */
    var right = el('div', {});
    var summaryCard = el('div', { class: 'card pad-lg' },
      el('div', { class: 'card-title' }, el('h3', { text: 'Ø®Ù„Ø§ØµÙ‡ Ø³ÙØ§Ø±Ø´' })),
      el('div', { id: 'no-warnings' }),
      el('div', { class: 'summary', id: 'no-summary' })
    );
    right.appendChild(summaryCard);

    var saveBtn = el('button', {
      class: 'btn primary block', id: 'no-save', type: 'button', text: 'Ø«Ø¨Øª Ø³ÙØ§Ø±Ø´',
      style: 'min-height:52px;font-size:1.02rem',
      onclick: saveOrder
    });
    right.appendChild(saveBtn);
    right.appendChild(el('p', {
      class: 'hint', style: 'text-align:center',
      text: 'Ù…Ø¨Ù„Øºâ€ŒÙ‡Ø§ Ø¯Ø± Ø³Ø±ÙˆØ± Ù…Ø­Ø§Ø³Ø¨Ù‡ Ùˆ Ø¯ÙˆØ¨Ø§Ø±Ù‡ Ø¨Ø±Ø±Ø³ÛŒ Ù…ÛŒâ€ŒØ´ÙˆÙ†Ø¯'
    }));

    grid.appendChild(left);
    grid.appendChild(right);
    h.appendChild(grid);

    /* shipping payment follows the goods method until the user changes it */
    paySeg.addEventListener('change', function () {
      if (neworder.shipPayTouched) return;
      var m = radioValue('no-pay') || 'cash';
      setRadio('no-pay-ship', m === 'mixed' ? 'cash' : m);
    });
    shipPaySeg.addEventListener('change', function () {
      neworder.shipPayTouched = true;
    });

    /* live updates */
    h.addEventListener('input', function (e) {
      if (e.target.id === 'no-search') return;
      updateSummary();
    });
    h.addEventListener('change', function () { updateSummary(); });
    h.addEventListener('input', function (e) {
      if (e.target.id === 'no-postal') {
        var hint = $('#no-postal-hint');
        hint.textContent = UI.isValidPostal(e.target.value)
          ? 'Ú©Ø¯ Ù¾Ø³ØªÛŒ Ù…Ø¹ØªØ¨Ø± Ø§Ø³Øª âœ“'
          : 'Ø§Ø±Ù‚Ø§Ù… ÙØ§Ø±Ø³ÛŒ Ù‡Ù… Ù¾Ø°ÛŒØ±ÙØªÙ‡ Ù…ÛŒâ€ŒØ´ÙˆØ¯';
        hint.style.color = UI.isValidPostal(e.target.value) ? 'var(--ok)' : 'var(--muted)';
      }
    });

    neworder.built = true;
  }

  function segmented(id, options, checked) {
    var wrap = el('div', { class: 'segmented', id: id, role: 'radiogroup' });
    options.forEach(function (o, i) {
      var input = el('input', {
        type: 'radio', name: id, value: o.value, id: id + '-' + o.value,
        checked: o.value === checked || (checked === null && i === 0)
      });
      var label = el('label', { for: id + '-s' + i, text: o.label });
      input.id = id + '-s' + i;
      label.setAttribute('for', input.id);
      if (input.checked) label.classList.add('on');
      input.addEventListener('change', function () {
        UI.qsa('label', wrap).forEach(function (l) { l.classList.remove('on'); });
        label.classList.add('on');
        wrap.dispatchEvent(new Event('change', { bubbles: true }));
      });
      wrap.appendChild(input);
      wrap.appendChild(label);
    });
    return wrap;
  }

  function radioValue(id) {
    var checked = document.querySelector('#' + id + ' input:checked');
    return checked ? checked.value : null;
  }
  function setRadio(id, value) {
    UI.qsa('#' + id + ' input').forEach(function (i) {
      i.checked = i.value === value;
      var lab = document.querySelector('label[for="' + i.id + '"]');
      if (lab) lab.classList.toggle('on', i.checked);
    });
  }

  function renderPicker() {
    var box = $('#no-picker');
    if (!box) return;
    var q = neworder.pickerQ.trim().toLowerCase();
    box.innerHTML = '';
    var rows = App.products.filter(function (p) {
      if (p.archived) return false;
      if (!q) return true;
      return String(p.name).toLowerCase().indexOf(q) !== -1;
    }).slice(0, 40);

    if (!rows.length) {
      box.appendChild(el('div', { class: 'empty', style: 'border:0', text: 'Ù…Ø­ØµÙˆÙ„ÛŒ Ù¾ÛŒØ¯Ø§ Ù†Ø´Ø¯' }));
      return;
    }
    rows.forEach(function (p) {
      var pi = priceInfo(p);
      var up = Calc.unitPrices(pi.base, pi.hp, App.settings);
      var unavailable = p.available === false;
      var inCart = neworder.cart.some(function (c) { return c.product_id === p.id; });
      box.appendChild(el('button', {
        type: 'button', class: 'picker-item',
        disabled: unavailable,
        'aria-disabled': unavailable ? 'true' : 'false',
        onclick: function () { if (unavailable) return; addToCart(p); }
      },
        el('span', {},
          el('span', { class: 'pi-name', text: p.name }),
          el('span', { class: 'pi-meta', style: 'display:block',
            text: UI.fmtMoney(up.unit_sum) + ' ØªÙˆÙ…Ø§Ù†' })),
        el('span', { class: 'pill ' + (unavailable ? 'danger' : (inCart ? 'brand' : 'muted')),
          text: unavailable ? 'Ù†Ø§Ù…ÙˆØ¬ÙˆØ¯' : (inCart ? 'Ø¯Ø± Ø³Ø¨Ø¯ âœ“' : 'Ù…ÙˆØ¬ÙˆØ¯') })
      ));
    });
  }

  function addToCart(p, variantId) {
    if (p.available === false) {
      UI.toast('Â«' + p.name + 'Â» Ù†Ø§Ù…ÙˆØ¬ÙˆØ¯ Ø§Ø³Øª', 'warn');
      return;
    }
    var line = neworder.cart.filter(function (c) { return c.product_id === p.id && c.variant_id === variantId; })[0];
    if (line) line.qty += 1;
    else {
      var newLine = { product_id: p.id, qty: 1 };
      if (variantId) newLine.variant_id = variantId;
      neworder.cart.push(newLine);
    }
    UI.toast('Â«' + p.name + 'Â» Ø§Ø¶Ø§ÙÙ‡ Ø´Ø¯', 'ok', 1300);
    neworder.refresh();
  }

  function renderLines() {
    var hostEl = $('#no-lines');
    if (!hostEl) return;
    hostEl.innerHTML = '';
    if (!neworder.cart.length) {
      hostEl.appendChild(el('p', { class: 'hint', text: 'Ù‡Ù†ÙˆØ² Ú©Ø§Ù„Ø§ÛŒÛŒ Ø§Ù†ØªØ®Ø§Ø¨ Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª' }));
      return;
    }
    neworder.cart.forEach(function (line) {
      var p = productById(line.product_id);
      if (!p) return;
      var pi = priceInfo(p);
      var gone = p.available === false;
      var qtyInput = el('input', {
        type: 'text', inputmode: 'numeric', class: 'qty-input', value: String(line.qty),
        'aria-label': 'ØªØ¹Ø¯Ø§Ø¯ ' + p.name,
        onchange: function (e) {
          var v = UI.parseInt10(e.target.value);
          if (v === null || v < 1) v = 1;
          line.qty = v;
          renderLines();
          updateSummary();
        }
      });
      hostEl.appendChild(el('div', { class: 'line-item' + (gone ? ' gone' : '') },
        el('div', { class: 'grow' },
          el('div', { class: 'name', text: p.name }),
          el('div', {
            class: 'meta',
            text: UI.fmtMoney(pi.unit_sum) + ' Ã— Ù‡Ø± ÙˆØ§Ø­Ø¯' + (gone ? ' â€” Ù†Ø§Ù…ÙˆØ¬ÙˆØ¯ Ø´Ø¯' : '')
          })),
        qtyInput,
        el('span', { class: 'line-total', text: UI.fmtMoney(line.qty * pi.unit_sum) }),
        el('button', {
          class: 'btn tiny', type: 'button', text: 'âœ•', title: 'Ø­Ø°Ù', 'aria-label': 'Ø­Ø°Ù ' + p.name,
          onclick: function () {
            neworder.cart = neworder.cart.filter(function (c) { return c !== line; });
            renderLines(); renderPicker(); updateSummary();
          }
        })
      ));
    });
  }

  function orderCalc() {
    var items = [];
    for (var i = 0; i < neworder.cart.length; i++) {
      var line = neworder.cart[i];
      var p = productById(line.product_id);
      if (!p) continue;
      var pi = priceInfo(p);
      items.push({ qty: line.qty, base: pi.base, hp: pi.hp });
    }
    if (!items.length) return null;
    var discount = UI.parseInt10($('#no-discount') ? $('#no-discount').value : '0') || 0;
    var method = radioValue('no-pay') || 'cash';
    var shipPay = radioValue('no-pay-ship') || (method === 'mixed' ? 'cash' : method);
    var shipping = radioValue('no-ship') || 'post';
    var bearer = radioValue('no-bearer') || 'owner';
    var mult = null;
    if (method === 'snapp' || method === 'mixed') {
      var raw = UI.parseFloat10($('#no-mult') ? $('#no-mult').value : '');
      mult = raw === null ? App.settings.snapp_multiplier : raw;
    }
    /* raw text goes to Calc: it validates Persian digits and rejects
       fractional input itself, so the live summary shows the same error */
    var snappPart, cashPart;
    if (method === 'mixed') {
      snappPart = $('#no-snapp-part') ? $('#no-snapp-part').value : '';
      cashPart = $('#no-cash-part') ? $('#no-cash-part').value : '';
    }
    try {
      return Calc.calcOrder({
        items: items,
        discount: discount,
        discount_bearer: bearer,
        shipping_method: shipping,
        payment_method: method,
        shipping_payment_method: shipPay,
        post_fee: App.settings.post_fee,
        snapp_multiplier: mult === null ? App.settings.snapp_multiplier : mult,
        rounding_step: App.settings.rounding_step,
        snapp_part: snappPart,
        cash_part: cashPart,
        fee_in_snapp: true
      });
    } catch (e) { return { error: e.message }; }
  }

  /* goods value after discount, for the mixed helper chips (fill once,
     never auto-update afterwards) */
  function mixedCartNet() {
    var sub = 0;
    for (var i = 0; i < neworder.cart.length; i++) {
      var p = productById(neworder.cart[i].product_id);
      if (!p) continue;
      var pi = priceInfo(p);
      sub += neworder.cart[i].qty * (pi.base + pi.hp);
    }
    var discount = UI.parseInt10($('#no-discount') ? $('#no-discount').value : '0') || 0;
    return sub - discount;
  }

  /* the multiplier currently in force for the mixed suggestion */
  function mixedMult() {
    var raw = UI.parseFloat10($('#no-mult') ? $('#no-mult').value : '');
    return raw === null ? Number(App.settings.snapp_multiplier) : raw;
  }

  /* v5 mixed live suggestion. Typing either amount re-fills the other one
     (rounded to Calc.MIXED_ROUND); the user may then edit either field.
     A discount/cart change never auto-updates already-typed amounts. */
  function suggestFromCash() {
    var cashEl = $('#no-cash-part'), snapEl = $('#no-snapp-part');
    if (!cashEl || !snapEl) return;
    var net = mixedCartNet(), mult = mixedMult();
    if (!(net >= 1) || !(mult > 0) || !(mult <= 10)) return;
    var C;
    try { C = Calc.parseCashPart(cashEl.value); } catch (e) { return; }
    if (C >= net) return; /* the live error row explains this */
    var expected = 0;
    try { expected = Calc.snappRound(net - C, mult, Calc.MIXED_ROUND); } catch (e) { return; }
    snapEl.value = UI.toFaDigits(String(expected));
  }

  function suggestFromSnap() {
    var cashEl = $('#no-cash-part'), snapEl = $('#no-snapp-part');
    if (!cashEl || !snapEl) return;
    var net = mixedCartNet(), mult = mixedMult();
    if (!(net >= 1) || !(mult > 0) || !(mult <= 10)) return;
    var P;
    try { P = Calc.parseSnappPart(snapEl.value); } catch (e) { return; }
    var covered;
    try { covered = Calc.snappInverseRound(P, mult); } catch (e) { return; }
    var C = Math.round((net - covered) / Calc.MIXED_ROUND) * Calc.MIXED_ROUND;
    if (C < 0) C = 0;
    cashEl.value = UI.toFaDigits(String(C));
  }

  function fillCashPart(pct) {
    var cashEl = $('#no-cash-part');
    if (!cashEl) return;
    var net = mixedCartNet();
    if (!(net >= 2)) { UI.toast('Ø§Ø¨ØªØ¯Ø§ Ú©Ø§Ù„Ø§Ù‡Ø§ Ùˆ ØªØ®ÙÛŒÙ Ø±Ø§ Ù…Ø´Ø®Øµ Ú©Ù†ÛŒØ¯', 'warn'); return; }
    cashEl.value = UI.toFaDigits(String(Math.floor(net * pct / 100)));
    suggestFromCash();
    updateSummary();
  }

  function updateSummary() {
    var wrap = $('#no-summary');
    if (!wrap) return;

    var multWrap = $('#no-mult-wrap');
    var partWrap = $('#no-part-wrap');
    var cashWrap = $('#no-cash-wrap');
    var statusWrap = $('#no-status-wrap');
    var bearerWrap = $('#no-bearer-wrap');
    var method = radioValue('no-pay') || 'cash';
    var shipPay = radioValue('no-pay-ship') || (method === 'mixed' ? 'cash' : method);
    var hasSnapp = method === 'snapp' || method === 'mixed' || shipPay === 'snapp';
    if (multWrap) multWrap.hidden = method !== 'snapp' && method !== 'mixed';
    if (partWrap) partWrap.hidden = method !== 'mixed';
    if (cashWrap) cashWrap.hidden = method !== 'mixed';
    if (statusWrap) statusWrap.hidden = hasSnapp;
    var discount = UI.parseInt10($('#no-discount') ? $('#no-discount').value : '0') || 0;
    if (bearerWrap) bearerWrap.hidden = !(discount > 0);

    var warn = $('#no-warnings');
    warn.innerHTML = '';

    /* a product that became unavailable while it sits in the cart blocks
       the save button until the line is removed */
    var gone = neworder.cart.filter(function (line) {
      var p = productById(line.product_id);
      return p && p.available === false;
    });
    var saveBtn = $('#no-save');
    if (saveBtn) saveBtn.disabled = gone.length > 0;
    gone.forEach(function (line) {
      var p = productById(line.product_id);
      warn.appendChild(el('div', {
        class: 'alert danger',
        text: 'Â«' + p.name + 'Â» Ù†Ø§Ù…ÙˆØ¬ÙˆØ¯ Ø´Ø¯Ù‡ Ø§Ø³ØªØ› ØªØ§ Ø­Ø°Ù Ø¢Ù† Ø§Ø² Ø³Ø¨Ø¯ Ø§Ù…Ú©Ø§Ù† Ø«Ø¨Øª Ù†ÛŒØ³Øª'
      }));
    });

    var r = orderCalc();
    wrap.innerHTML = '';
    if (!r) {
      wrap.appendChild(el('p', { class: 'hint', text: 'Ø¨Ø±Ø§ÛŒ Ø¯ÛŒØ¯Ù† Ø®Ù„Ø§ØµÙ‡ØŒ Ú©Ø§Ù„Ø§ÛŒÛŒ Ø§Ù†ØªØ®Ø§Ø¨ Ú©Ù†ÛŒØ¯' }));
      return;
    }
    if (r.error) {
      warn.appendChild(el('div', { class: 'alert danger', text: r.error }));
      /* a mixed order with a bad Snapp part cannot be saved until fixed */
      if (method === 'mixed' && saveBtn) saveBtn.disabled = true;
      return;
    }

    if (r.negative_helia_share) {
      warn.appendChild(el('div', { class: 'alert warn', text: 'Ø³ÙˆØ¯ Ù¾ÛŒØ¬ Ù…Ù†ÙÛŒ Ù…ÛŒâ€ŒØ´ÙˆØ¯Ø› ØªØ®ÙÛŒÙ Ø±Ø§ Ú©Ù… Ú©Ù†ÛŒØ¯' }));
    }
    if (r.snapp_fee_clamped) {
      warn.appendChild(el('div', { class: 'alert warn', text: 'Ù…Ø¨Ù„Øº Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ø®ÛŒÙ„ÛŒ Ú©Ù… Ø§Ø³ØªØ› Ú©Ø§Ø±Ù…Ø²Ø¯ ØµÙØ± Ø¯Ø± Ù†Ø¸Ø± Ú¯Ø±ÙØªÙ‡ Ø´Ø¯' }));
    }
    if (!r.invariant_ok) {
      warn.appendChild(el('div', { class: 'alert danger', text: 'Ø®Ø·Ø§ÛŒ Ù…Ø­Ø§Ø³Ø¨Ø§ØªÛŒ Ø¯Ø§Ø®Ù„ÛŒØ› Ù„Ø·ÙØ§Ù‹ ØµÙØ­Ù‡ Ø±Ø§ ØªØ§Ø²Ù‡â€ŒØ³Ø§Ø²ÛŒ Ú©Ù†ÛŒØ¯' }));
    }

    var rows = [
      ['Ù…Ø¨Ù„Øº Ú©Ø§Ù„Ø§Ù‡Ø§', UI.fmtMoney(r.sub), ''],
      ['ØªØ®ÙÛŒÙ' + (discount > 0 ? ' (' + UI.bearerLabel(r.discount_bearer) + ')' : ''), 'âˆ’ ' + UI.fmtMoney(r.discount), ''],
      ['Ù‡Ø²ÛŒÙ†Ù‡ Ø§Ø±Ø³Ø§Ù„ (' + UI.shippingLabel(r.shipping_method) + ')', UI.fmtMoney(r.shipping_fee), '']
    ];
    if (method === 'mixed') {
      if (r.fee_in_snapp) {
        rows.push(['Ù¾Ø±Ø¯Ø§Ø®Øª Ú©Ø§Ù„Ø§ Ù†Ù‚Ø¯ÛŒ/Ú©Ø§Ø±Øª (Ù…Ø´ØªØ±ÛŒ)', UI.fmtMoney(r.goods_cash_charge), ''],
          ['Ú©Ø§Ù„Ø§ÛŒ Ø¨Ø§Ù‚ÛŒâ€ŒÙ…Ø§Ù†Ø¯Ù‡ Ø¨Ø±Ø§ÛŒ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ', UI.fmtMoney(r.remaining_goods), ''],
          ['Ù…Ø¨Ù„Øº Ù…ÙˆØ±Ø¯ Ø§Ù†ØªØ¸Ø§Ø± Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ', UI.fmtMoney(r.expected_snapp), ''],
          { k: 'Ù¾Ø±Ø¯Ø§Ø®Øª Ú©Ø§Ù„Ø§ Ø¨Ø§ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ (Ù…Ø´ØªØ±ÛŒØŒ Ø´Ø§Ù…Ù„ Ú©Ø§Ø±Ù…Ø²Ø¯)', v: UI.fmtMoney(r.goods_snapp_charge),
            hint: 'Ú©Ø§Ø±Ù…Ø²Ø¯ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ø¯Ø§Ø®Ù„ Ø§ÛŒÙ† Ù…Ø¨Ù„Øº: ' + UI.fmtMoney(r.snapp_fee) });
      } else {
        rows.push(['Ù¾Ø±Ø¯Ø§Ø®Øª Ú©Ø§Ù„Ø§ Ø¨Ø§ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ (Ù…Ø´ØªØ±ÛŒ)', UI.fmtMoney(r.goods_snapp_charge), ''],
          { k: 'Ù¾Ø±Ø¯Ø§Ø®Øª Ú©Ø§Ù„Ø§ Ù†Ù‚Ø¯ÛŒ/Ú©Ø§Ø±Øª (Ù…Ø´ØªØ±ÛŒ)', v: UI.fmtMoney(r.goods_cash_charge),
            hint: 'Ø´Ø§Ù…Ù„ Ú©Ø§Ø±Ù…Ø²Ø¯ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ: ' + UI.fmtMoney(r.snapp_fee) });
      }
    }
    rows.push(
      ['Ù¾Ø±Ø¯Ø§Ø®Øª Ù‡Ø²ÛŒÙ†Ù‡ Ú©Ø§Ù„Ø§ (' + UI.methodLabel(method) + ')', UI.fmtMoney(r.goods_charge), ''],
      ['Ù¾Ø±Ø¯Ø§Ø®Øª Ù‡Ø²ÛŒÙ†Ù‡ Ø§Ø±Ø³Ø§Ù„ (' + UI.shippingPaymentLabel(r.shipping_payment_method) + ')',
        UI.fmtMoney(r.shipping_charge), ''],
      ['Ù…Ø¨Ù„Øº Ù‚Ø§Ø¨Ù„ Ù¾Ø±Ø¯Ø§Ø®Øª Ù…Ø´ØªØ±ÛŒ', UI.fmtMoney(r.customer_total), 'total']
    );
    if (r.snapp_charge > 0) rows.push(['Ø¯Ø±ÛŒØ§ÙØªÛŒ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ', UI.fmtMoney(r.snapp_charge), '']);
    if (r.cash_charge > 0) rows.push(['Ø¯Ø±ÛŒØ§ÙØªÛŒ Ù†Ù‚Ø¯ÛŒ/Ú©Ø§Ø±Øª', UI.fmtMoney(r.cash_charge), 'cash']);
    rows.push(
      ['Ø³Ù‡Ù… Ù…ØºØ§Ø²Ù‡', UI.fmtMoney(r.owe), ''],
      ['Ø³Ù‡Ù… Ù¾ÛŒØ¬', UI.fmtMoney(r.h_share), '']);
    if (r.snapp_deposit > 0) {
      rows.push(['ÙˆØ§Ø±ÛŒØ²ÛŒ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡', UI.fmtMoney(r.snapp_deposit), '']);
    }
    if (r.page_claim > 0) {
      rows.push({ k: 'Ø·Ù„Ø¨ Ù¾ÛŒØ¬ Ø§Ø² Ù…ØºØ§Ø²Ù‡', v: UI.fmtMoney(r.page_claim),
        hint: 'Ø³Ù‡Ù… Ù¾ÛŒØ¬ Ø§Ø² Ù¾ÙˆÙ„Ù Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ú©Ù‡ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡ ÙˆØ§Ø±ÛŒØ² Ù…ÛŒâ€ŒØ´ÙˆØ¯' });
    }
    if (r.page_debt > 0) {
      rows.push(['Ø¨Ø¯Ù‡ÛŒ Ù¾ÛŒØ¬ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡', UI.fmtMoney(r.page_debt), '']);
    }

    rows.forEach(function (row) {
      var label = row.k !== undefined ? row.k : row[0];
      var val = row.v !== undefined ? row.v : row[1];
      wrap.appendChild(el('div', { class: 'sum-row ' + (row[2] || '') },
        el('span', { class: 'k', text: label }),
        el('span', { class: 'v', text: val })));
      if (row.hint) {
        wrap.appendChild(el('p', { class: 'hint', style: 'margin:-4px 0 6px', text: row.hint }));
      }
    });
  }

  function resetOrderForm() {
    neworder.cart = [];
    neworder.pickerQ = '';
    ['no-customer', 'no-phone', 'no-address', 'no-postal', 'no-discount', 'no-note', 'no-mult', 'no-snapp-part', 'no-cash-part'].forEach(function (id) {
      var n = document.getElementById(id);
      if (n) n.value = '';
    });
    var s = $('#no-search'); if (s) s.value = '';
    neworder.shipPayTouched = false;
    setRadio('no-ship', 'post');
    setRadio('no-pay', 'cash');
    setRadio('no-pay-ship', 'cash');
    var st = $('#no-status'); if (st) st.value = 'new';
    var hint = $('#no-postal-hint');
    if (hint) { hint.textContent = 'Ø§Ø±Ù‚Ø§Ù… ÙØ§Ø±Ø³ÛŒ Ù‡Ù… Ù¾Ø°ÛŒØ±ÙØªÙ‡ Ù…ÛŒâ€ŒØ´ÙˆØ¯'; hint.style.color = ''; }
    /* Clear paste textarea and warnings */
    var pt = $('#paste-customer-info');
    if (pt) { pt.value = ''; }
    var pw = $('#paste-warnings');
    if (pw) { pw.textContent = ''; }
    var cp = $('#clear-paste-btn');
    if (cp) { cp.style.display = 'none'; }
    neworder.refresh();
  }

  /* ---------- parse pasted customer text ---------- */
  async function parsePasteCustomer() {
    var textarea = $('#paste-customer-info');
    if (!textarea) return;
    var text = textarea.value.trim();
    if (!text) return;

    /* Ask before overwriting if form already has values in the four fields */
    var customer = $('#no-customer').value.trim();
    var phone = $('#no-phone').value.trim();
    var address = $('#no-address').value.trim();
    var postal = $('#no-postal').value.trim();
    var hasExisting = customer || phone || address || postal;
    if (hasExisting) {
      var yes = await UI.confirm('Ù…Ù‚Ø§Ø¯ÛŒØ± ÙØ¹Ù„ÛŒ Ø¬Ø§ÛŒÚ¯Ø²ÛŒÙ† Ø´ÙˆØ¯ØŸ', { title: 'ØªØ£ÛŒÛŒØ¯ ØªØºÛŒÛŒØ±', okLabel: 'Ø¨Ù„Ù‡', cancelLabel: 'Ø®ÛŒØ±', danger: true });
      if (!yes) return;
    }

    var r = window.parseCustomerText(text);
    /* Fill fields (only if empty, unless user confirmed overwrite above) */
    if (r.name) $('#no-customer').value = r.name;
    if (r.phone) $('#no-phone').value = r.phone;
    if (r.postalCode) $('#no-postal').value = r.postalCode;
    if (r.address) $('#no-address').value = r.address;

    /* Show warnings in new element under textarea */
    var warningsEl = $('#paste-warnings');
    if (warningsEl) {
      warningsEl.textContent = '';
      var w = r.warnings || [];
      if (w.length > 0) {
        w.forEach(function (x) {
          warningsEl.appendChild(el('div', { style: 'color:#d64a4a; font-size:12px; margin:2px 0;' }, UI.toFaDigits(x)));
        });
      }
    }

    /* Show/hide clear button and focus */
    textarea.value ? $('#clear-paste-btn').style.display = 'inline' : $('#clear-paste-btn').style.display = 'none';
    textarea.focus();
  }

  async function saveOrder() {
    var customer = ($('#no-customer').value || '').trim();
    var phone = ($('#no-phone').value || '').trim();
    var address = ($('#no-address').value || '').trim();
    var postal = ($('#no-postal').value || '').trim();
    var note = ($('#no-note').value || '').trim();
    var method = radioValue('no-pay') || 'cash';
    var shipPay = radioValue('no-pay-ship') || (method === 'mixed' ? 'cash' : method);
    var shipping = radioValue('no-ship') || 'post';
    var bearer = radioValue('no-bearer') || 'owner';
    var discount = UI.parseInt10($('#no-discount').value) || 0;
    var hasSnapp = method === 'snapp' || method === 'mixed' || shipPay === 'snapp';
    var status = hasSnapp ? null : ($('#no-status') || {}).value || 'new';

    if (!neworder.cart.length) { UI.toast('Ø­Ø¯Ø§Ù‚Ù„ ÛŒÚ© Ú©Ø§Ù„Ø§ Ø§Ù†ØªØ®Ø§Ø¨ Ú©Ù†ÛŒØ¯', 'warn'); return; }
    var goneLine = neworder.cart.filter(function (line) {
      var p = productById(line.product_id);
      return p && p.available === false;
    })[0];
    if (goneLine) {
      UI.toast('Â«' + goneLine.name + 'Â» Ù†Ø§Ù…ÙˆØ¬ÙˆØ¯ Ø´Ø¯Ù‡ Ø§Ø³ØªØ› Ø§Ø¨ØªØ¯Ø§ Ø¢Ù† Ø±Ø§ Ø§Ø² Ø³Ø¨Ø¯ Ø­Ø°Ù Ú©Ù†ÛŒØ¯', 'warn');
      return;
    }
    if (!customer) { UI.toast('Ù†Ø§Ù… Ù…Ø´ØªØ±ÛŒ Ø§Ø¬Ø¨Ø§Ø±ÛŒ Ø§Ø³Øª', 'warn'); $('#no-customer').focus(); return; }
    if (!UI.isValidPhone(phone)) { UI.toast('Ø´Ù…Ø§Ø±Ù‡ ØªÙ…Ø§Ø³ Ù…Ø¹ØªØ¨Ø± Ù†ÛŒØ³Øª', 'warn'); $('#no-phone').focus(); return; }
    if (!address) { UI.toast('Ø¢Ø¯Ø±Ø³ Ø§Ø¬Ø¨Ø§Ø±ÛŒ Ø§Ø³Øª', 'warn'); $('#no-address').focus(); return; }
    if (!UI.isValidPostal(postal)) {
      UI.toast('Ú©Ø¯ Ù¾Ø³ØªÛŒ Ø¨Ø§ÛŒØ¯ Ø¯Ù‚ÛŒÙ‚Ø§Ù‹ Û±Û° Ø±Ù‚Ù… Ø¨Ø§Ø´Ø¯', 'warn'); $('#no-postal').focus(); return;
    }

    var mult = null;
    if (method === 'snapp' || method === 'mixed') {
      var raw = UI.parseFloat10($('#no-mult').value);
      if (raw !== null && (raw <= 0 || raw > 10)) { UI.toast('Ø¶Ø±ÛŒØ¨ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ù†Ø§Ù…Ø¹ØªØ¨Ø± Ø§Ø³Øª', 'warn'); return; }
      mult = raw;
    }

    /* the amounts are validated with the exact server messages */
    var snappPart = null, cashPart = null;
    if (method === 'mixed') {
      try {
        cashPart = Calc.parseCashPart($('#no-cash-part').value);
      } catch (e) {
        UI.toast(UI.errMessage(e), 'warn');
        $('#no-cash-part').focus();
        return;
      }
      try {
        snappPart = Calc.parseSnappPart($('#no-snapp-part').value);
      } catch (e) {
        UI.toast(UI.errMessage(e), 'warn');
        $('#no-snapp-part').focus();
        return;
      }
    }

    /* client side pre-check (server recomputes everything anyway) */
    var r = orderCalc();
    if (r && r.error) { UI.toast(r.error, 'warn'); return; }

    var confirmText = 'Ø³ÙØ§Ø±Ø´ Â«' + customer + 'Â» Ø¨Ù‡ Ù…Ø¨Ù„Øº ' + UI.money(r.customer_total) +
      ' Ø«Ø¨Øª Ø´ÙˆØ¯ØŸ\nÚ©Ø§Ù„Ø§: ' + UI.money(r.goods_charge) + ' â€” ' + UI.methodLabel(method) +
      '\nØ§Ø±Ø³Ø§Ù„: ' + UI.money(r.shipping_charge) + ' â€” ' + UI.shippingPaymentLabel(r.shipping_payment_method);
    if (method === 'mixed') {
      if (r.fee_in_snapp) {
        confirmText += '\nØ§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ú©Ø§Ù„Ø§ ' + UI.money(r.goods_snapp_charge) +
          ' â€” Ù†Ù‚Ø¯ÛŒ Ú©Ø§Ù„Ø§ ' + UI.money(r.goods_cash_charge);
      } else {
        confirmText += '\nØ§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ú©Ø§Ù„Ø§ ' + UI.money(r.goods_snapp_charge) +
          ' + Ù†Ù‚Ø¯ÛŒ Ú©Ø§Ù„Ø§ ' + UI.money(r.goods_cash_charge);
      }
    }
    var yes = await UI.confirm(confirmText, { title: 'Ø«Ø¨Øª Ø³ÙØ§Ø±Ø´', okLabel: 'Ø«Ø¨Øª Ù†Ù‡Ø§ÛŒÛŒ' });
    if (!yes) return;

    var btn = $('#no-save');
    await UI.withBusy(btn, async function () {
      try {
        await DB.createOrder({
          items: neworder.cart.map(function (c) { return { product_id: c.product_id, qty: c.qty }; }),
          customer: customer,
          phone: phone,
          address: address,
          postal_code: UI.normalizePostal(postal),
          shipping_method: shipping,
          method: method,
          shipping_payment_method: shipPay,
          discount: discount,
          discount_bearer: bearer,
          snapp_multiplier: mult,
          snapp_part: snappPart,
          cash_part: cashPart,
          note: note || null,
          status: status
        });
        UI.toast('Ø³ÙØ§Ø±Ø´ Ø«Ø¨Øª Ø´Ø¯ âœ“', 'ok');
        resetOrderForm();
        await DB.loadOrders();
        await DB.loadProducts();
        Screens.orders.render();
        if (window.App$ && App$.switchView) App$.switchView('orders');
      } catch (e) { showErr(e); throw e; }
    });
  }

  /* =============================================================== ORDERS */
  var orders = {
    f: { q: '', status: '', pay: '', ship: '', pinned: false, noCode: false },

    render: function () {
      shell('view-orders', 'v1', buildOrders);
      this.refresh();
    },

    refresh: function () {
      var list = $('#ord-list');
      if (!list) return;
      /* never rebuild while the user is typing a tracking code in a card;
         filters/search live outside the list and must keep working */
      if (isFocusedIn(list)) { updateOrdersCount(null); return; }

      var f = orders.f;
      var q = f.q.trim().toLowerCase();
      var qDigits = UI.toEnDigits(q).replace(/\s/g, '');

      var rows = App.orders.filter(function (o) {
        if (f.status && o.status !== f.status) return false;
        if (f.pay && o.method !== f.pay) return false;
        if (f.ship && o.shipping_method !== f.ship) return false;
        if (f.pinned && !o.pinned) return false;
        if (f.noCode && !awaitingTracking(o)) return false;   /* section 6 */
        if (!q) return true;

        var hay = [o.customer, o.phone, o.postal_code, o.tracking, o.note, o.pin_note]
          .concat((o.items || []).map(function (it) { return it.name; }))
          .join(' ').toLowerCase();
        if (hay.indexOf(q) !== -1) return true;
        var digits = UI.toEnDigits(hay).replace(/[\s\-]/g, '');
        return qDigits && digits.indexOf(qDigits) !== -1;
      });

      rows.sort(function (a, b) {
        if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        if (a.pinned && b.pinned) return new Date(b.pinned_at || 0) - new Date(a.pinned_at || 0);
        return new Date(b.created_at) - new Date(a.created_at);
      });

      list.innerHTML = '';
      if (!rows.length) {
        list.appendChild(UI.emptyState('Ø³ÙØ§Ø±Ø´ÛŒ Ù¾ÛŒØ¯Ø§ Ù†Ø´Ø¯',
          (f.q || f.status || f.pay || f.ship || f.pinned || f.noCode) ? 'ÙÛŒÙ„ØªØ±Ù‡Ø§ Ø±Ø§ Ù¾Ø§Ú© Ú©Ù†ÛŒØ¯' : 'Ù‡Ù†ÙˆØ² Ø³ÙØ§Ø±Ø´ÛŒ Ø«Ø¨Øª Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª'));
      } else {
        rows.forEach(function (o) { list.appendChild(orderCard(o)); });
      }
      updateOrdersCount(rows);
    },

    /* 9.5 deep links: a notification can arrive while a filter hides the order */
    clearFilters: function () {
      orders.f = { q: '', status: '', pay: '', ship: '', pinned: false, noCode: false };
      var q = $('#ord-q'); if (q) q.value = '';
      var st = $('#ord-status'); if (st) st.value = '';
      var pay = $('#ord-pay'); if (pay) pay.value = '';
      var ship = $('#ord-ship'); if (ship) ship.value = '';
      UI.qsa('#view-orders .filters input[type=checkbox]').forEach(function (cb) { cb.checked = false; });
    }
  };

  function buildOrders(h) {
    h.appendChild(el('div', { class: 'view-head' },
      el('h2', { text: 'Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§' }),
      el('span', { class: 'spacer' }),
      el('button', {
        class: 'btn small', type: 'button', text: 'Ø§ÛŒÙ…Ù¾ÙˆØ±Øª Ù„ÛŒØ³Øª Ù¾Ø³Øª',
        title: 'Ø®ÙˆØ§Ù†Ø¯Ù† Ø¨Ø§Ø±Ú©Ø¯Ù‡Ø§ Ø§Ø² ÙØ§ÛŒÙ„ PDF Ø§Ø¯Ø§Ø±Ù‡ Ù¾Ø³Øª Ùˆ Ø«Ø¨Øª Ú¯Ø±ÙˆÙ‡ÛŒ Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ',
        onclick: function () { openPostImport(); }
      }),
      el('button', {
        class: 'btn small', type: 'button', text: 'Ø®Ø±ÙˆØ¬ÛŒ CSV',
        title: 'Ø®Ø±ÙˆØ¬ÛŒ Ø§Ú©Ø³Ù„ (ÙØ§Ø±Ø³ÛŒ)ØŒ Ø´Ø§Ù…Ù„ Ù‡Ù…Ù‡ Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§',
        onclick: exportCSV
      }),
      el('button', {
        class: 'btn small', type: 'button', text: 'Ø®Ø±ÙˆØ¬ÛŒ Ø¯Ø±ÛŒØ§ÙØªÛŒâ€ŒÙ‡Ø§ (CSV)',
        title: 'Ø®Ø±ÙˆØ¬ÛŒ Ø§Ú©Ø³Ù„ (ÙØ§Ø±Ø³ÛŒ) Ø§Ø² Ø¯Ø±ÛŒØ§ÙØªÛŒâ€ŒÙ‡Ø§ÛŒ Â«Ø·Ù„Ø¨ Ù¾ÛŒØ¬ Ø§Ø² Ù…ØºØ§Ø²Ù‡Â»',
        onclick: exportReceiptsCSV
      })
    ));

    var filters = el('div', { class: 'card filters' });
    filters.appendChild(el('div', { class: 'field' },
      el('input', {
        type: 'search', id: 'ord-q', placeholder: 'Ù†Ø§Ù…ØŒ Ù…ÙˆØ¨Ø§ÛŒÙ„ØŒ Ú©Ø¯Ù¾Ø³ØªÛŒØŒ Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒØŒ Ù…Ø­ØµÙˆÙ„â€¦',
        'aria-label': 'Ø¬Ø³ØªØ¬Ùˆ',
        oninput: UI.debounce(function (e) { orders.f.q = e.target.value; orders.refresh(); }, 200)
      })));
    filters.appendChild(el('div', { class: 'field' },
      el('select', {
        id: 'ord-status', 'aria-label': 'ÙˆØ¶Ø¹ÛŒØª',
        onchange: function (e) { orders.f.status = e.target.value; orders.refresh(); }
      },
        el('option', { value: '', text: 'Ù‡Ù…Ù‡ ÙˆØ¶Ø¹ÛŒØªâ€ŒÙ‡Ø§' }),
        Object.keys(UI.STATUS).map(function (k) { return el('option', { value: k, text: UI.STATUS[k] }); })
      )));
    filters.appendChild(el('div', { class: 'field' },
      el('select', {
        id: 'ord-pay', 'aria-label': 'Ù¾Ø±Ø¯Ø§Ø®Øª',
        onchange: function (e) { orders.f.pay = e.target.value; orders.refresh(); }
      },
        el('option', { value: '', text: 'Ù‡Ù…Ù‡ Ù¾Ø±Ø¯Ø§Ø®Øªâ€ŒÙ‡Ø§' }),
        el('option', { value: 'cash', text: 'Ù†Ù‚Ø¯ÛŒ / Ú©Ø§Ø±Øª' }),
        el('option', { value: 'snapp', text: 'Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ' }),
        el('option', { value: 'mixed', text: 'ØªØ±Ú©ÛŒØ¨ÛŒ' })
      )));
    filters.appendChild(el('div', { class: 'field' },
      el('select', {
        id: 'ord-ship', 'aria-label': 'Ø§Ø±Ø³Ø§Ù„',
        onchange: function (e) { orders.f.ship = e.target.value; orders.refresh(); }
      },
        el('option', { value: '', text: 'Ù‡Ù…Ù‡ Ø±ÙˆØ´â€ŒÙ‡Ø§ÛŒ Ø§Ø±Ø³Ø§Ù„' }),
        el('option', { value: 'post', text: 'Ù¾Ø³Øª' }),
        el('option', { value: 'courier', text: 'Ù¾ÛŒÚ©' })
      )));
    filters.appendChild(el('label', { class: 'check' },
      el('input', {
        type: 'checkbox',
        onchange: function (e) { orders.f.pinned = e.target.checked; orders.refresh(); }
      }),
      el('span', { text: 'ÙÙ‚Ø· Ø³Ù†Ø¬Ø§Ù‚â€ŒØ´Ø¯Ù‡â€ŒÙ‡Ø§' })));
    filters.appendChild(el('label', { class: 'check' },
      el('input', {
        type: 'checkbox',
        'aria-label': 'ÙÙ‚Ø· Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§ÛŒ Ø¨Ø¯ÙˆÙ† Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ',
        onchange: function (e) { orders.f.noCode = e.target.checked; orders.refresh(); }
      }),
      el('span', { text: 'Ø¨Ø¯ÙˆÙ† Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ' })));
    filters.appendChild(el('div', { class: 'field' },
      el('button', {
        class: 'btn tiny block', type: 'button', text: 'Ù¾Ø§Ú©â€ŒÚ©Ø±Ø¯Ù† ÙÛŒÙ„ØªØ±Ù‡Ø§',
        onclick: function () { orders.clearFilters(); orders.refresh(); }
      })));

    h.appendChild(filters);
    h.appendChild(el('p', { class: 'hint', id: 'ord-count' }));
    h.appendChild(el('div', { id: 'ord-list' }));
  }

  function updateOrdersCount(rows) {
    var n = $('#ord-count');
    if (!n) return;
    if (rows === null) return;
    n.textContent = UI.toFaDigits(rows.length) + ' Ø³ÙØ§Ø±Ø´ Ù†Ù…Ø§ÛŒØ´ Ø¯Ø§Ø¯Ù‡ Ù…ÛŒâ€ŒØ´ÙˆØ¯';
  }

  function orderCard(o) {
    var card = el('div', { class: 'card order-card' + (o.pinned ? ' pinned' : ''), dataset: { orderId: o.id } });

    /* header */
    var head = el('div', { class: 'order-head' },
      el('div', { class: 'who' },
        el('div', { class: 'cust', text: o.customer }),
        el('div', { class: 'sub', text: UI.fmtDateTime(o.created_at) + ' Â· ' + UI.methodLabel(o.method) +
          ' Â· ' + UI.shippingLabel(o.shipping_method) +
          ' Â· Ù¾Ø±Ø¯Ø§Ø®Øª Ø§Ø±Ø³Ø§Ù„: ' + UI.shippingPaymentLabel(Calc.shippingPaymentMethod(o)) })),
      el('div', { class: 'order-actions' },
        UI.statusPill(o.status),
        /* section 6: shipped, still waiting for the postal code */
        awaitingTracking(o)
          ? el('span', {
              class: 'pill warn',
              text: 'Ù…Ù†ØªØ¸Ø± Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Â· ' +
                    UI.toFaDigits(daysSince(shippedAt(o) || o.created_at)) + ' Ø±ÙˆØ²'
            })
          : null,
        /* section 7.1: customer data only, money stays read-only */
        el('button', {
          class: 'btn tiny', type: 'button', text: 'ÙˆÛŒØ±Ø§ÛŒØ´ Ø§Ø·Ù„Ø§Ø¹Ø§Øª',
          'aria-label': 'ÙˆÛŒØ±Ø§ÛŒØ´ Ø§Ø·Ù„Ø§Ø¹Ø§Øª Ù…Ø´ØªØ±ÛŒ Ø³ÙØ§Ø±Ø´ Â«' + o.customer + 'Â»',
          onclick: function () { editOrderInfo(o); }
        }),
        /* section 9.4: the full invoice into my own Telegram chat */
        el('button', {
          class: 'btn tiny', type: 'button', text: 'ÙØ§Ú©ØªÙˆØ± Ø¯Ø± ØªÙ„Ú¯Ø±Ø§Ù… Ù…Ù†',
          'aria-label': 'Ø§Ø±Ø³Ø§Ù„ ÙØ§Ú©ØªÙˆØ± Ø³ÙØ§Ø±Ø´ Â«' + o.customer + 'Â» Ø¨Ù‡ ØªÙ„Ú¯Ø±Ø§Ù… Ù…Ù†',
          onclick: function () { sendInvoiceToTelegram(o, this); }
        }),
        el('button', {
          class: 'btn tiny pin-btn' + (o.pinned ? ' active' : ''), type: 'button',
          title: o.pinned ? 'Ø¨Ø±Ø¯Ø§Ø´ØªÙ† Ø³Ù†Ø¬Ø§Ù‚' : 'Ø³Ù†Ø¬Ø§Ù‚â€ŒØ²Ø¯Ù† Ø¨Ø±Ø§ÛŒ Ù¾ÛŒÚ¯ÛŒØ±ÛŒ',
          'aria-label': o.pinned ? 'Ø¨Ø±Ø¯Ø§Ø´ØªÙ† Ø³Ù†Ø¬Ø§Ù‚ Ø³ÙØ§Ø±Ø´' : 'Ø³Ù†Ø¬Ø§Ù‚â€ŒØ²Ø¯Ù† Ø³ÙØ§Ø±Ø´',
          text: (o.pinned ? 'ðŸ“Œ Ø³Ù†Ø¬Ø§Ù‚â€ŒØ´Ø¯Ù‡' : 'ðŸ“Ž Ø³Ù†Ø¬Ø§Ù‚'),
          onclick: function () { togglePin(o); }
        }),
        /* PART B: admin-only full edit + hard delete (server enforces) */
        App.isAdmin ? el('button', {
          class: 'btn tiny', type: 'button', text: 'ÙˆÛŒØ±Ø§ÛŒØ´ Ú©Ø§Ù…Ù„',
          'aria-label': 'ÙˆÛŒØ±Ø§ÛŒØ´ Ú©Ø§Ù…Ù„ Ø³ÙØ§Ø±Ø´ Â«' + o.customer + 'Â» ØªÙˆØ³Ø· Ø§Ø¯Ù…ÛŒÙ†',
          onclick: function () { adminEditOrder(o); }
        }) : null,
        App.isAdmin ? el('button', {
          class: 'btn tiny danger-outline', type: 'button', text: 'Ø­Ø°Ù Ø³ÙØ§Ø±Ø´',
          'aria-label': 'Ø­Ø°Ù Ø¯Ø§Ø¦Ù…ÛŒ Ø³ÙØ§Ø±Ø´ Â«' + o.customer + 'Â» ØªÙˆØ³Ø· Ø§Ø¯Ù…ÛŒÙ†',
          onclick: function () { adminDeleteOrder(o); }
        }) : null));
    if (o.pinned && o.pin_note) {
      head.querySelector('.who').appendChild(el('div', {
        class: 'pill brand', style: 'margin-top:4px', text: 'âš  ' + o.pin_note
      }));
    }
    card.appendChild(head);

    /* items */
    var items = el('div', { class: 'order-items' });
    (o.items || []).forEach(function (it) {
      items.appendChild(el('div', { class: 'oi' },
        el('span', { text: it.name }),
        el('span', { class: 'q', text: UI.toFaDigits(it.qty) + ' Ã— ' + UI.fmtMoney(it.base + it.hp) })));
    });
    card.appendChild(items);

    /* money â€” both partners see the same cells (section 3.3) */
    var money = el('div', { class: 'money-grid' },
      moneyCell('Ù…Ø¨Ù„Øº Ù…Ø´ØªØ±ÛŒ', UI.fmtMoney(o.total), 'hero'),
      moneyCell('Ø³Ù‡Ù… Ù…ØºØ§Ø²Ù‡', UI.fmtMoney(o.owe)),
      moneyCell('Ø³Ù‡Ù… Ù¾ÛŒØ¬', UI.fmtMoney(o.h_share))
    );
    if (o.discount > 0) {
      money.appendChild(moneyCell('ØªØ®ÙÛŒÙ (' + UI.bearerLabel(o.discount_bearer) + ')', UI.fmtMoney(o.discount), 'warn'));
    }
    var split = Calc.orderSplit(o);
    money.appendChild(moneyCell('Ù¾Ø±Ø¯Ø§Ø®Øª Ú©Ø§Ù„Ø§ (' + UI.methodLabel(o.method) + ')', UI.fmtMoney(split.goods_charge)));
    money.appendChild(moneyCell('Ù¾Ø±Ø¯Ø§Ø®Øª Ø§Ø±Ø³Ø§Ù„ (' + UI.shippingPaymentLabel(split.shipping_payment_method) + ')',
      UI.fmtMoney(split.shipping_charge)));
    if (o.method === 'mixed') {
      if (o.fee_in_snapp) {
        /* v5 row: the fee was collected inside the Snapp amount */
        money.appendChild(moneyCell('Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ú©Ø§Ù„Ø§ (Ù…Ø´ØªØ±ÛŒØŒ Ø´Ø§Ù…Ù„ Ú©Ø§Ø±Ù…Ø²Ø¯)', UI.fmtMoney(split.goods_snapp_charge)));
        money.appendChild(moneyCell('Ù†Ù‚Ø¯ÛŒ Ú©Ø§Ù„Ø§ (Ù…Ø´ØªØ±ÛŒ)', UI.fmtMoney(split.goods_cash_charge)));
      } else {
        /* legacy row: the fee was collected in the cash part */
        money.appendChild(moneyCell('Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ú©Ø§Ù„Ø§ (Ù…Ø´ØªØ±ÛŒ)', UI.fmtMoney(split.goods_snapp_charge)));
        money.appendChild(moneyCell('Ù†Ù‚Ø¯ÛŒ Ú©Ø§Ù„Ø§ (Ù…Ø´ØªØ±ÛŒØŒ Ø´Ø§Ù…Ù„ Ú©Ø§Ø±Ù…Ø²Ø¯)', UI.fmtMoney(split.goods_cash_charge)));
      }
    } else {
      if (split.snapp_charge > 0) {
        money.appendChild(moneyCell('Ø¯Ø±ÛŒØ§ÙØªÛŒ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ', UI.fmtMoney(split.snapp_charge)));
      }
      if (split.cash_charge > 0) {
        money.appendChild(moneyCell('Ø¯Ø±ÛŒØ§ÙØªÛŒ Ù†Ù‚Ø¯ÛŒ/Ú©Ø§Ø±Øª', UI.fmtMoney(split.cash_charge)));
      }
    }
    if (Calc.snappDeposit(o) > 0) {
      money.appendChild(moneyCell('ÙˆØ§Ø±ÛŒØ²ÛŒ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ', UI.fmtMoney(Calc.snappDeposit(o))));
    }
    /* two SEPARATE accounts, never netted: the page's claim ON the shop and
       the page's debt TO the shop (v6/v7 model) */
    var psp = Calc.pageSplit(o);
    if (psp.page_claim > 0) {
      var claimCell = el('div', { class: 'money-cell' },
        el('span', { class: 'k', text: 'Ø·Ù„Ø¨ Ù¾ÛŒØ¬ Ø§Ø² Ù…ØºØ§Ø²Ù‡' }),
        el('span', { class: 'v', text: UI.fmtMoney(psp.page_claim) }));
      if (o.status === 'awaiting_snapp') {
        claimCell.appendChild(el('span', { class: 'pill muted', text: 'Ù¾Ø³ Ø§Ø² ÙˆØ§Ø±ÛŒØ² Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ' }));
      } else {
        var got = claimsReceivedFor(o.id);
        claimCell.appendChild(el('span', {
          class: 'pill' + (got >= psp.page_claim ? ' ok' : ' brand'),
          text: 'Ø¯Ø±ÛŒØ§ÙØª Ø´Ø¯Ù‡ ' + UI.fmtMoney(got) + ' Ø§Ø² ' + UI.fmtMoney(psp.page_claim)
        }));
      }
      money.appendChild(claimCell);
    }
    if (psp.page_debt > 0) {
      money.appendChild(moneyCell('Ø¨Ø¯Ù‡ÛŒ Ù¾ÛŒØ¬ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡', UI.fmtMoney(psp.page_debt), 'warn'));
    }
    card.appendChild(money);

    /* tracking */
    var trackInput = el('input', {
      type: 'text', dir: 'ltr', value: o.tracking || '',
      placeholder: o.shipping_method === 'post' ? 'Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ù¾Ø³ØªÛŒâ€¦' : 'Ù†Ø§Ù… Ù¾ÛŒÚ© / Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒâ€¦',
      'aria-label': 'Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ'
    });
    var trackSave = el('button', { class: 'btn tiny', type: 'button', text: 'Ø°Ø®ÛŒØ±Ù‡ Ú©Ø¯' });
    trackSave.addEventListener('click', async function () {
      await UI.withBusy(trackSave, async function () {
        try {
          await DB.setTracking(o.id, trackInput.value);
          UI.toast('Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ø°Ø®ÛŒØ±Ù‡ Ø´Ø¯', 'ok', 1500);
          await DB.loadOrders();
          repaintOrders();
        } catch (e) { showErr(e); throw e; }
      });
    });
    card.appendChild(el('div', { class: 'track-row' }, trackInput, trackSave));

    /* status actions */
    var acts = el('div', { class: 'status-actions' });
    UI.nextActions(o).forEach(function (a) {
      acts.appendChild(el('button', {
        class: 'btn small ' + (a.cls || ''), type: 'button', text: a.label,
        onclick: function () { changeStatus(o, a.status); }
      }));
    });
    if (!acts.children.length) {
      acts.appendChild(el('span', { class: 'pill muted', text: 'ÙˆØ¶Ø¹ÛŒØª Ù†Ù‡Ø§ÛŒÛŒ' }));
    }
    card.appendChild(acts);

    /* footer: postal + phone + note */
    var foot = el('div', { class: 'order-foot' },
      el('span', { text: 'Ú©Ø¯ Ù¾Ø³ØªÛŒ: ' }),
      el('b', { dir: 'ltr', style: 'letter-spacing:1px', text: o.postal_code || 'â€”' }),
      el('span', { dir: 'ltr', text: o.phone || '' }),
      o.shipping_method === 'post'
        ? el('span', { class: 'pill muted', text: 'Ù¾Ø³Øª' })
        : el('span', { class: 'pill muted', text: 'Ù¾ÛŒÚ©' })
    );
    card.appendChild(foot);

    if (o.address) {
      card.appendChild(el('p', { class: 'hint', style: 'margin:6px 0 0', text: 'Ø¢Ø¯Ø±Ø³: ' + o.address }));
    }
    if (o.note) {
      card.appendChild(el('p', { class: 'hint', style: 'margin:2px 0 0', text: 'ÛŒØ§Ø¯Ø¯Ø§Ø´Øª: ' + o.note }));
    }

    /* history */
    if ((o.status_history || []).length) {
      var ol = el('ol', {});
      o.status_history.forEach(function (h) {
        ol.appendChild(el('li', {},
          el('span', { text: UI.statusLabel(h.status) }),
          el('span', { text: 'Â· ' + UI.fmtDateTime(h.at) }),
          h.note ? el('span', { text: 'Â· ' + h.note }) : null));
      });
      card.appendChild(el('details', { class: 'history' },
        el('summary', { text: 'ØªØ§Ø±ÛŒØ®Ú†Ù‡ ÙˆØ¶Ø¹ÛŒØªâ€ŒÙ‡Ø§ (' + UI.toFaDigits(o.status_history.length) + ')' }),
        ol));
    }

    return card;
  }

  /* section 7.1 â€” customer data only. Money fields are never editable. */
  async function editOrderInfo(o) {
    var c  = el('input', { type: 'text', value: o.customer || '' });
    var ph = el('input', { type: 'tel', dir: 'ltr', inputmode: 'tel', value: o.phone || '' });
    var pc = el('input', { type: 'text', dir: 'ltr', inputmode: 'numeric', maxlength: 10, value: o.postal_code || '' });
    var ad = el('textarea', { rows: 3, value: o.address || '' });
    var nt = el('textarea', { rows: 2, value: o.note || '' });

    var body = el('div', {},
      fieldWrap('Ù†Ø§Ù… Ù…Ø´ØªØ±ÛŒ', c),
      fieldWrap('Ø´Ù…Ø§Ø±Ù‡ ØªÙ…Ø§Ø³', ph),
      fieldWrap('Ú©Ø¯ Ù¾Ø³ØªÛŒ (Û±Û° Ø±Ù‚Ù…)', pc),
      fieldWrap('Ø¢Ø¯Ø±Ø³', ad),
      fieldWrap('ÛŒØ§Ø¯Ø¯Ø§Ø´Øª (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)', nt),
      el('p', { class: 'hint', text: 'Ù…Ø¨Ù„Øºâ€ŒÙ‡Ø§ Ùˆ ÙˆØ¶Ø¹ÛŒØª Ø³ÙØ§Ø±Ø´ Ø§Ø² Ø§ÛŒÙ†â€ŒØ¬Ø§ Ù‚Ø§Ø¨Ù„ ØªØºÛŒÛŒØ± Ù†ÛŒØ³ØªÙ†Ø¯.' })
    );

    var v = await UI.modal({
      title: 'ÙˆÛŒØ±Ø§ÛŒØ´ Ø§Ø·Ù„Ø§Ø¹Ø§Øª Ø³ÙØ§Ø±Ø´ Â«' + o.customer + 'Â»',
      body: body,
      actions: [{ label: 'Ø§Ù†ØµØ±Ø§Ù', value: null }, { label: 'Ø°Ø®ÛŒØ±Ù‡', value: '__ok__', primary: true }]
    });
    if (v !== '__ok__') return;

    var data = {
      customer: c.value.trim(),
      phone: ph.value.trim(),
      postal_code: UI.toEnDigits(pc.value).replace(/[^0-9]/g, ''),
      address: ad.value.trim(),
      note: nt.value.trim() || null
    };
    if (!data.customer) { UI.toast('Ù†Ø§Ù… Ù…Ø´ØªØ±ÛŒ Ø§Ø¬Ø¨Ø§Ø±ÛŒ Ø§Ø³Øª', 'warn'); c.focus(); return; }
    if (data.postal_code.length !== 10) { UI.toast('Ú©Ø¯ Ù¾Ø³ØªÛŒ Ø¨Ø§ÛŒØ¯ Ø¯Ù‚ÛŒÙ‚Ø§Ù‹ Û±Û° Ø±Ù‚Ù… Ø¨Ø§Ø´Ø¯', 'warn'); pc.focus(); return; }
    if (!data.address) { UI.toast('Ø¢Ø¯Ø±Ø³ Ø§Ø¬Ø¨Ø§Ø±ÛŒ Ø§Ø³Øª', 'warn'); ad.focus(); return; }
    if (UI.toEnDigits(data.phone).replace(/[^0-9]/g, '').length < 10) {
      UI.toast('Ø´Ù…Ø§Ø±Ù‡ ØªÙ…Ø§Ø³ Ù…Ø¹ØªØ¨Ø± Ù†ÛŒØ³Øª', 'warn'); ph.focus(); return;
    }
    if (data.note && data.note.length > 1000) { UI.toast('ÛŒØ§Ø¯Ø¯Ø§Ø´Øª Ø®ÛŒÙ„ÛŒ Ø¨Ù„Ù†Ø¯ Ø§Ø³Øª', 'warn'); nt.focus(); return; }

    try {
      await DB.updateOrderInfo(o.id, data);
      UI.toast('Ø§Ø·Ù„Ø§Ø¹Ø§Øª Ø³ÙØ§Ø±Ø´ Ø¨Ù‡â€ŒØ±ÙˆØ² Ø´Ø¯', 'ok', 1600);
      await DB.loadOrders();
      repaintOrders();
      if (window.App$ && App$.refresh) App$.refresh(false);
    } catch (e) { showErr(e); }
  }
  /* ================================================== PART B (admin) */
  /* Admin-only order tools. Buttons are hidden for non-admins; the server
     enforces is_admin() on every RPC. */

  var ADMIN_ORDER_STATUSES = ['new', 'awaiting_snapp', 'paid', 'settled', 'shipped', 'delivered', 'cancelled'];

  var ADMIN_FIELD_FA = {
    customer: 'Ù…Ø´ØªØ±ÛŒ', phone: 'ØªÙ„ÙÙ†', address: 'Ø¢Ø¯Ø±Ø³', postal_code: 'Ú©Ø¯ Ù¾Ø³ØªÛŒ',
    note: 'ÛŒØ§Ø¯Ø¯Ø§Ø´Øª', shipping_method: 'Ø±ÙˆØ´ Ø§Ø±Ø³Ø§Ù„', method: 'Ø±ÙˆØ´ Ù¾Ø±Ø¯Ø§Ø®Øª Ú©Ø§Ù„Ø§',
    shipping_payment_method: 'Ù¾Ø±Ø¯Ø§Ø®Øª Ù‡Ø²ÛŒÙ†Ù‡ Ø§Ø±Ø³Ø§Ù„',
    snapp_part: 'Ù…Ø¨Ù„Øº Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ', cash_part: 'Ù…Ø¨Ù„Øº Ù†Ù‚Ø¯ÛŒ Ù…Ø´ØªØ±ÛŒ', discount: 'ØªØ®ÙÛŒÙ', discount_bearer: 'Ø¨Ø± Ø¹Ù‡Ø¯Ù‡ ØªØ®ÙÛŒÙ',
    tracking: 'Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ', status: 'ÙˆØ¶Ø¹ÛŒØª', shipping_fee: 'Ù‡Ø²ÛŒÙ†Ù‡ Ø§Ø±Ø³Ø§Ù„',
    snapp_multiplier: 'Ø¶Ø±ÛŒØ¨ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ', rounding_step: 'Ú¯Ø±Ø¯ Ú©Ø±Ø¯Ù†', items: 'Ú©Ø§Ù„Ø§Ù‡Ø§',
    total: 'Ù…Ø¨Ù„Øº Ú©Ù„', payout: 'Ù¾Ø±Ø¯Ø§Ø®ØªÛŒ', owe: 'Ø³Ù‡Ù… Ù…ØºØ§Ø²Ù‡', h_share: 'Ø³Ù‡Ù… Ù¾ÛŒØ¬'
  };

  function adminFieldFa(k) { return ADMIN_FIELD_FA[k] || k; }

  function adminSel(id, options, current) {
    var s = el('select', { id: id });
    options.forEach(function (op) {
      s.appendChild(el('option', { value: op.value, text: op.label }));
    });
    s.value = current;
    return s;
  }

  /* Full order edit modal (admin only). Reuses Calc.calcOrder with the
     order's own snapshots for the live summary; the server recomputes. */
  async function adminEditOrder(o) {
    if (!App.isAdmin) { UI.toast('Ø§ÛŒÙ† Ú¯Ø²ÛŒÙ†Ù‡ ÙÙ‚Ø· Ø¨Ø±Ø§ÛŒ Ø§Ø¯Ù…ÛŒÙ† Ø§Ø³Øª', 'warn'); return; }

    var cShip = adminSel('ae-ship', [
      { value: 'post', label: 'Ù¾Ø³Øª Ù¾ÛŒØ´ØªØ§Ø²' }, { value: 'courier', label: 'Ù¾ÛŒÚ© Ø´Ù‡Ø±ÛŒ' }
    ], o.shipping_method);
    var cPay = adminSel('ae-pay', [
      { value: 'cash', label: 'Ù†Ù‚Ø¯ÛŒ / Ú©Ø§Ø±Øª' }, { value: 'snapp', label: 'Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ' }, { value: 'mixed', label: 'ØªØ±Ú©ÛŒØ¨ÛŒ' }
    ], o.method);
    var cShipPay = adminSel('ae-ship-pay', [
      { value: 'cash', label: 'Ù†Ù‚Ø¯ÛŒ / Ú©Ø§Ø±Øª' }, { value: 'snapp', label: 'Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ' }
    ], Calc.shippingPaymentMethod(o));
    var cBearer = adminSel('ae-bearer', [
      { value: 'owner', label: 'Ù…Ø§Ù„Ú©' }, { value: 'helia', label: 'Ù¾ÛŒØ¬' },
      { value: 'mahdi', label: 'Ù…ØºØ§Ø²Ù‡' }, { value: 'split', label: 'Ù†ØµÙâ€ŒÙ†ØµÙ' }
    ], o.discount_bearer);
    var cStatus = adminSel('ae-status', ADMIN_ORDER_STATUSES.map(function (s) {
      return { value: s, label: UI.statusLabel(s) };
    }), o.status);

    var fCustomer = el('input', { type: 'text', value: o.customer || '' });
    var fPhone = el('input', { type: 'tel', dir: 'ltr', value: o.phone || '' });
    var fPostal = el('input', { type: 'text', dir: 'ltr', inputmode: 'numeric', value: o.postal_code || '' });
    var fAddr = el('textarea', { rows: 2, value: o.address || '' });
    var fNote = el('textarea', { rows: 2, value: o.note || '' });
    var fTrack = el('input', { type: 'text', dir: 'ltr', value: o.tracking || '' });
    var fDisc = el('input', { type: 'text', inputmode: 'numeric', value: String(o.discount || 0) });
    var fMult = el('input', { type: 'text', inputmode: 'decimal', dir: 'ltr', value: String(o.snapp_multiplier) });
    var fShipFee = el('input', { type: 'text', inputmode: 'numeric', dir: 'ltr', value: String(o.shipping_fee) });
    var fStep = el('input', { type: 'text', inputmode: 'numeric', dir: 'ltr', value: String(o.rounding_step) });
    var fPart = el('input', { type: 'text', inputmode: 'numeric', value: o.method === 'mixed' ? String(o.snapp_part) : '' });
    /* v5 mixed rows take the customer's cash part (fee lives in the Snapp
       amount); legacy mixed rows never get a cash field (fee was in cash). */
    var isV5Mixed = o.method === 'mixed' && !!o.fee_in_snapp;
    var fCash = el('input', {
      type: 'text', inputmode: 'numeric',
      value: isV5Mixed ? String(Calc.orderSplit(o).goods_cash_charge) : ''
    });
    var fHeliaProfit = el('input', { type: 'text', inputmode: 'numeric', dir: 'ltr', value: String(o.helia_discount || 0) });

    /* editable line list (admin may override the price snapshot per line) */
    var linesBox = el('div', { id: 'ae-lines' });
    function lineRow(it) {
      var q = el('input', { type: 'text', inputmode: 'numeric', dir: 'ltr', style: 'width:64px', value: String(it.qty), 'aria-label': 'ØªØ¹Ø¯Ø§Ø¯' });
      var nm = el('input', { type: 'text', style: 'min-width:120px', value: it.name || '', 'aria-label': 'Ù†Ø§Ù… Ú©Ø§Ù„Ø§' });
      var b = el('input', { type: 'text', inputmode: 'numeric', dir: 'ltr', style: 'width:110px', value: String(it.base), 'aria-label': 'Ù‚ÛŒÙ…Øª Ù…ØºØ§Ø²Ù‡' });
      var h = el('input', { type: 'text', inputmode: 'numeric', dir: 'ltr', style: 'width:110px', value: String(it.hp), 'aria-label': 'Ø³ÙˆØ¯ Ù¾ÛŒØ¬' });
      var row = el('div', { class: 'row wrap', dataset: { pid: it.product_id || '' } }, q, nm, b, h,
        el('button', {
          class: 'btn tiny', type: 'button', text: 'Ø­Ø°Ù', 'aria-label': 'Ø­Ø°Ù Ø±Ø¯ÛŒÙ Ú©Ø§Ù„Ø§',
          onclick: function () { row.remove(); aeSummary(); }
        }));
      row._q = q; row._nm = nm; row._b = b; row._h = h;
      return row;
    }
    (o.items || []).forEach(function (it) { linesBox.appendChild(lineRow(it)); });

    /* Â«Ø§ÙØ²ÙˆØ¯Ù† Ú©Ø§Ù„Ø§ Ø§Ø² Ù„ÛŒØ³ØªÂ»: prefills name/base/hp from the live product */
    var prodSel = el('select', { id: 'ae-add-sel', 'aria-label': 'Ø§ÙØ²ÙˆØ¯Ù† Ú©Ø§Ù„Ø§ Ø§Ø² Ù„ÛŒØ³Øª' });
    function refillProdSel() {
      prodSel.innerHTML = '';
      prodSel.appendChild(el('option', { value: '', text: 'Ø§Ù†ØªØ®Ø§Ø¨ Ú©Ø§Ù„Ø§â€¦' }));
      App.products.forEach(function (p) {
        prodSel.appendChild(el('option', { value: p.id, text: p.name }));
      });
    }
    refillProdSel();
    var addBtn = el('button', {
      class: 'btn small', type: 'button', text: 'Ø§ÙØ²ÙˆØ¯Ù† Ú©Ø§Ù„Ø§ Ø§Ø² Ù„ÛŒØ³Øª',
      onclick: function () {
        var p = productById(prodSel.value);
        if (!p) { UI.toast('ÛŒÚ© Ú©Ø§Ù„Ø§ Ø§Ù†ØªØ®Ø§Ø¨ Ú©Ù†ÛŒØ¯', 'warn'); return; }
        var pi = priceInfo(p);
        linesBox.appendChild(lineRow({ product_id: p.id, name: p.name, qty: 1, base: pi.base, hp: pi.hp }));
        aeSummary();
      }
    });

    var warnBox = el('div', { id: 'ae-warnings' });
    var sumBox = el('div', { class: 'summary', id: 'ae-summary' });

    function aeLines() {
      var rows = linesBox.querySelectorAll('.row');
      var out = [];
      for (var i = 0; i < rows.length; i++) {
        out.push({
          product_id: rows[i].dataset.pid || null,
          name: rows[i]._nm.value,
          qty: rows[i]._q.value,
          base: rows[i]._b.value,
          hp: rows[i]._h.value
        });
      }
      return out;
    }

    /* live summary with the order's own snapshots (never global settings) */
    function aeCalc() {
      var rawLines = aeLines();
      var items = [];
      try {
        for (var i = 0; i < rawLines.length; i++) {
          var L = rawLines[i];
          var q = UI.parseInt10(L.qty);
          var b = UI.parseInt10(L.base);
          var h = UI.parseInt10(L.hp);
          if (q === null || q < 1) throw new Error('ØªØ¹Ø¯Ø§Ø¯ Ø±Ø¯ÛŒÙ ' + UI.toFaDigits(i + 1) + ' Ø¨Ø§ÛŒØ¯ Ø­Ø¯Ø§Ù‚Ù„ Û± Ø¨Ø§Ø´Ø¯');
          if (b === null || b < 0 || h === null || h < 0) throw new Error('Ù‚ÛŒÙ…Øª Ø±Ø¯ÛŒÙ ' + UI.toFaDigits(i + 1) + ' Ù†Ø§Ù…Ø¹ØªØ¨Ø± Ø§Ø³Øª');
          if (!String(L.name || '').trim()) throw new Error('Ù†Ø§Ù… Ø±Ø¯ÛŒÙ ' + UI.toFaDigits(i + 1) + ' Ø§Ø¬Ø¨Ø§Ø±ÛŒ Ø§Ø³Øª');
          items.push({ qty: q, base: b, hp: h });
        }
      } catch (e) { return { error: e.message }; }
      if (!items.length) return { error: 'Ø­Ø¯Ø§Ù‚Ù„ ÛŒÚ© Ú©Ø§Ù„Ø§ Ø§Ù†ØªØ®Ø§Ø¨ Ú©Ù†ÛŒØ¯' };
      var method = cPay.value, ship = cShip.value, bearer = cBearer.value;
      var shipPay = cShipPay.value;
      var discount = UI.parseInt10(fDisc.value) || 0;
      var postFee = UI.parseInt10(fShipFee.value);
      var mult = UI.parseFloat10(fMult.value);
      var step = UI.parseInt10(fStep.value);
      if (postFee === null || postFee < 0) return { error: 'Ù‡Ø²ÛŒÙ†Ù‡ Ø§Ø±Ø³Ø§Ù„ Ù†Ø§Ù…Ø¹ØªØ¨Ø± Ø§Ø³Øª' };
      if (mult === null || mult <= 0 || mult > 10) return { error: 'Ø¶Ø±ÛŒØ¨ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ù†Ø§Ù…Ø¹ØªØ¨Ø± Ø§Ø³Øª' };
      if (step === null || step <= 0) return { error: 'Ú¯Ø±Ø¯ Ú©Ø±Ø¯Ù† Ø¨Ø§ÛŒØ¯ Ø¹Ø¯Ø¯ Ù…Ø«Ø¨Øª Ø¨Ø§Ø´Ø¯' };
      var part = null, cashVal = null;
      if (method === 'mixed' && isV5Mixed) {
        try { cashVal = Calc.parseCashPart(fCash.value); }
        catch (e) { return { error: e.message }; }
      }
      if (method === 'mixed') {
        try { part = Calc.parseSnappPart(fPart.value); }
        catch (e) { return { error: e.message }; }
      }
      try {
        return Calc.calcOrder({
          items: items, discount: discount, discount_bearer: bearer,
          shipping_method: ship, payment_method: method,
          shipping_payment_method: shipPay,
          post_fee: postFee, snapp_multiplier: mult, rounding_step: step,
          snapp_part: part,
          cash_part: isV5Mixed ? cashVal : undefined,
          fee_in_snapp: isV5Mixed
        });
      } catch (e) { return { error: e.message }; }
    }

    function aeSummary() {
      warnBox.innerHTML = '';
      sumBox.innerHTML = '';
      var isMixed = cPay.value === 'mixed';
      fPart.disabled = !isMixed;
      fCash.disabled = !isMixed || !isV5Mixed;
      var r = aeCalc();
      if (!r || r.error) {
        if (r && r.error) warnBox.appendChild(el('div', { class: 'alert danger', text: r.error }));
        return;
      }
      if (r.negative_helia_share) {
        warnBox.appendChild(el('div', { class: 'alert warn', text: 'Ø³ÙˆØ¯ Ù¾ÛŒØ¬ Ù…Ù†ÙÛŒ Ù…ÛŒâ€ŒØ´ÙˆØ¯Ø› ØªØ®ÙÛŒÙ Ø±Ø§ Ú©Ù… Ú©Ù†ÛŒØ¯' }));
      }
      if (r.snapp_fee_clamped) {
        warnBox.appendChild(el('div', { class: 'alert warn', text: 'Ù…Ø¨Ù„Øº Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ø®ÛŒÙ„ÛŒ Ú©Ù… Ø§Ø³ØªØ› Ú©Ø§Ø±Ù…Ø²Ø¯ ØµÙØ± Ø¯Ø± Ù†Ø¸Ø± Ú¯Ø±ÙØªÙ‡ Ø´Ø¯' }));
      }
      var rows = [
        ['Ù…Ø¨Ù„Øº Ú©Ø§Ù„Ø§Ù‡Ø§', UI.fmtMoney(r.sub), ''],
        ['ØªØ®ÙÛŒÙ', 'âˆ’ ' + UI.fmtMoney(r.discount), ''],
        ['Ù‡Ø²ÛŒÙ†Ù‡ Ø§Ø±Ø³Ø§Ù„ (' + UI.shippingLabel(r.shipping_method) + ')', UI.fmtMoney(r.shipping_fee), '']
      ];
      if (r.payment_method === 'mixed') {
        if (r.fee_in_snapp) {
          rows.push(['Ù¾Ø±Ø¯Ø§Ø®Øª Ú©Ø§Ù„Ø§ Ù†Ù‚Ø¯ÛŒ/Ú©Ø§Ø±Øª (Ù…Ø´ØªØ±ÛŒ)', UI.fmtMoney(r.goods_cash_charge), ''],
            ['Ù…Ø¨Ù„Øº Ù…ÙˆØ±Ø¯ Ø§Ù†ØªØ¸Ø§Ø± Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ', UI.fmtMoney(r.expected_snapp), ''],
            { k: 'Ù¾Ø±Ø¯Ø§Ø®Øª Ú©Ø§Ù„Ø§ Ø¨Ø§ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ (Ù…Ø´ØªØ±ÛŒØŒ Ø´Ø§Ù…Ù„ Ú©Ø§Ø±Ù…Ø²Ø¯)', v: UI.fmtMoney(r.goods_snapp_charge),
              hint: 'Ú©Ø§Ø±Ù…Ø²Ø¯ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ø¯Ø§Ø®Ù„ Ø§ÛŒÙ† Ù…Ø¨Ù„Øº: ' + UI.fmtMoney(r.snapp_fee) });
        } else {
          rows.push(['Ù¾Ø±Ø¯Ø§Ø®Øª Ú©Ø§Ù„Ø§ Ø¨Ø§ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ (Ù…Ø´ØªØ±ÛŒ)', UI.fmtMoney(r.goods_snapp_charge), ''],
            { k: 'Ù¾Ø±Ø¯Ø§Ø®Øª Ú©Ø§Ù„Ø§ Ù†Ù‚Ø¯ÛŒ/Ú©Ø§Ø±Øª (Ù…Ø´ØªØ±ÛŒ)', v: UI.fmtMoney(r.goods_cash_charge),
              hint: 'Ø´Ø§Ù…Ù„ Ú©Ø§Ø±Ù…Ø²Ø¯ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ: ' + UI.fmtMoney(r.snapp_fee) });
        }
      }
      rows.push(
        ['Ù¾Ø±Ø¯Ø§Ø®Øª Ù‡Ø²ÛŒÙ†Ù‡ Ú©Ø§Ù„Ø§ (' + UI.methodLabel(r.payment_method) + ')', UI.fmtMoney(r.goods_charge), ''],
        ['Ù¾Ø±Ø¯Ø§Ø®Øª Ù‡Ø²ÛŒÙ†Ù‡ Ø§Ø±Ø³Ø§Ù„ (' + UI.shippingPaymentLabel(r.shipping_payment_method) + ')', UI.fmtMoney(r.shipping_charge), ''],
        ['Ù…Ø¨Ù„Øº Ù‚Ø§Ø¨Ù„ Ù¾Ø±Ø¯Ø§Ø®Øª Ù…Ø´ØªØ±ÛŒ', UI.fmtMoney(r.customer_total), 'total'],
        ['Ø³Ù‡Ù… Ù…ØºØ§Ø²Ù‡', UI.fmtMoney(r.owe), ''],
        ['Ø³Ù‡Ù… Ù¾ÛŒØ¬', UI.fmtMoney(r.h_share), '']);
      if (r.snapp_deposit > 0) {
        rows.push(['ÙˆØ§Ø±ÛŒØ²ÛŒ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡', UI.fmtMoney(r.snapp_deposit), '']);
      }
      if (r.page_claim > 0) {
        rows.push({ k: 'Ø·Ù„Ø¨ Ù¾ÛŒØ¬ Ø§Ø² Ù…ØºØ§Ø²Ù‡', v: UI.fmtMoney(r.page_claim),
          hint: 'Ø³Ù‡Ù… Ù¾ÛŒØ¬ Ø§Ø² Ù¾ÙˆÙ„Ù Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ú©Ù‡ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡ ÙˆØ§Ø±ÛŒØ² Ù…ÛŒâ€ŒØ´ÙˆØ¯' });
      }
      if (r.page_debt > 0) {
        rows.push(['Ø¨Ø¯Ù‡ÛŒ Ù¾ÛŒØ¬ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡', UI.fmtMoney(r.page_debt), '']);
      }
      rows.forEach(function (row) {
        var label = row.k !== undefined ? row.k : row[0];
        var val = row.v !== undefined ? row.v : row[1];
        sumBox.appendChild(el('div', { class: 'sum-row ' + (row[2] || '') },
          el('span', { class: 'k', text: label }),
          el('span', { class: 'v', text: val })));
        if (row.hint) {
          sumBox.appendChild(el('p', { class: 'hint', style: 'margin:-4px 0 6px', text: row.hint }));
        }
      });
    }

    var body = el('div', { id: 'ae-body' },
      el('div', { class: 'alert warn', text: 'Ø´Ù…Ø§ Ø¨Ù‡â€ŒØ¹Ù†ÙˆØ§Ù† Ø§Ø¯Ù…ÛŒÙ† Ø¯Ø± Ø­Ø§Ù„ ÙˆÛŒØ±Ø§ÛŒØ´ ÛŒÚ© Ø³ÙØ§Ø±Ø´ Ø«Ø¨Øªâ€ŒØ´Ø¯Ù‡ Ù‡Ø³ØªÛŒØ¯Ø› Ù‡Ù…Ù‡Ù” Ù…Ø¨Ø§Ù„Øº Ø¯ÙˆØ¨Ø§Ø±Ù‡ Ù…Ø­Ø§Ø³Ø¨Ù‡ Ù…ÛŒâ€ŒØ´ÙˆØ¯' }),
      fieldWrap('Ù†Ø§Ù… Ù…Ø´ØªØ±ÛŒ', fCustomer),
      fieldWrap('Ø´Ù…Ø§Ø±Ù‡ ØªÙ…Ø§Ø³', fPhone),
      fieldWrap('Ú©Ø¯ Ù¾Ø³ØªÛŒ (Û±Û° Ø±Ù‚Ù…)', fPostal),
      fieldWrap('Ø¢Ø¯Ø±Ø³', fAddr),
      fieldWrap('ÛŒØ§Ø¯Ø¯Ø§Ø´Øª', fNote),
      fieldWrap('ÙˆØ¶Ø¹ÛŒØª', cStatus),
      fieldWrap('Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ', fTrack),
      fieldWrap('Ø±ÙˆØ´ Ø§Ø±Ø³Ø§Ù„', cShip),
      fieldWrap('Ù¾Ø±Ø¯Ø§Ø®Øª Ù‡Ø²ÛŒÙ†Ù‡ Ú©Ø§Ù„Ø§', cPay),
      fieldWrap('Ù¾Ø±Ø¯Ø§Ø®Øª Ù‡Ø²ÛŒÙ†Ù‡ Ø§Ø±Ø³Ø§Ù„', cShipPay),
      el('div', { class: 'field' },
        el('label', { text: 'Ù…Ø¨Ù„Øº Ù†Ù‚Ø¯ÛŒ/Ú©Ø§Ø±Øª Ù…Ø´ØªØ±ÛŒ (ØªÙˆÙ…Ø§Ù†)' }),
        fCash,
        el('p', { class: 'hint', text: isV5Mixed
          ? 'Ø¨Ø®Ø´ÛŒ Ø§Ø² Ù…Ø¨Ù„Øº Ú©Ø§Ù„Ø§Ù‡Ø§ Ú©Ù‡ Ù†Ù‚Ø¯ÛŒ Ù¾Ø±Ø¯Ø§Ø®Øª Ù…ÛŒâ€ŒØ´ÙˆØ¯Ø› Ú©Ø§Ø±Ù…Ø²Ø¯ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ø¯Ø± Ø§ÛŒÙ† Ù…Ø¨Ù„Øº Ù†ÛŒØ³Øª'
          : 'Ø§ÛŒÙ† Ø³ÙØ§Ø±Ø´ Ø¨Ø§ Ù…Ø¯Ù„ Ù‚Ø¯ÛŒÙ…ÛŒ (Ú©Ø§Ø±Ù…Ø²Ø¯ Ø¯Ø± Ù†Ù‚Ø¯ÛŒ) Ø«Ø¨Øª Ø´Ø¯Ù‡ Ø§Ø³Øª Ùˆ Ø¨Ø¯ÙˆÙ† ØªØºÛŒÛŒØ± ÙˆÛŒØ±Ø§ÛŒØ´ Ù…ÛŒâ€ŒØ´ÙˆØ¯' })),
      el('div', { class: 'field' },
        el('label', { text: 'Ù…Ø¨Ù„Øº Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ù…Ø´ØªØ±ÛŒ (ØªÙˆÙ…Ø§Ù†)' }), fPart,
        el('p', { class: 'hint', text: isV5Mixed
          ? 'Ù…Ø¨Ù„ØºÛŒ Ú©Ù‡ Ù…Ø´ØªØ±ÛŒ Ø¨Ø§ Ø§Ø¹ØªØ¨Ø§Ø± Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ù¾Ø±Ø¯Ø§Ø®Øª Ù…ÛŒâ€ŒÚ©Ù†Ø¯Ø› Ú©Ø§Ø±Ù…Ø²Ø¯ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ø¯Ø§Ø®Ù„ Ù‡Ù…ÛŒÙ† Ù…Ø¨Ù„Øº Ø§Ø³Øª'
          : 'Ù…Ø¨Ù„ØºÛŒ Ú©Ù‡ Ù…Ø´ØªØ±ÛŒ Ø¨Ø§ Ø§Ø¹ØªØ¨Ø§Ø± Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ø®ÙˆØ¯Ø´ Ù¾Ø±Ø¯Ø§Ø®Øª Ù…ÛŒâ€ŒÚ©Ù†Ø¯Ø› Ú©Ø§Ø±Ù…Ø²Ø¯ Ø¬Ø¯Ø§ Ùˆ Ù†Ù‚Ø¯ÛŒ Ú¯Ø±ÙØªÙ‡ Ù…ÛŒâ€ŒØ´ÙˆØ¯' })),
      fieldWrap('ØªØ®ÙÛŒÙ (ØªÙˆÙ…Ø§Ù†)', fDisc),
      fieldWrap('ÛŒØ§ÙØ·Ø© Helia (ØªÙˆÙ…Ø§Ù†)', fHeliaProfit),
      fieldWrap('ØªØ®ÙÛŒÙ Ø¨Ø± Ø¹Ù‡Ø¯Ù‡', cBearer),
      el('details', { class: 'history' },
        el('summary', { text: 'ØªÙ†Ø¸ÛŒÙ…Ø§Øª Ø§ÛŒÙ† Ø³ÙØ§Ø±Ø´' }),
        fieldWrap('Ù‡Ø²ÛŒÙ†Ù‡ Ù¾Ø³Øª (ØªÙˆÙ…Ø§Ù†)', fShipFee),
        fieldWrap('Ø¶Ø±ÛŒØ¨ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ', fMult),
        fieldWrap('Ú¯Ø±Ø¯ Ú©Ø±Ø¯Ù† (ØªÙˆÙ…Ø§Ù†)', fStep)),
      el('div', { class: 'field' },
        el('label', { text: 'Ú©Ø§Ù„Ø§Ù‡Ø§ (ØªØ¹Ø¯Ø§Ø¯ Â· Ù†Ø§Ù… Â· Ù‚ÛŒÙ…Øª Ù…ØºØ§Ø²Ù‡ Â· Ø³ÙˆØ¯ Ù¾ÛŒØ¬)' }),
        linesBox,
        el('div', { class: 'row wrap', style: 'margin-top:6px' }, prodSel, addBtn)),
      warnBox,
      el('div', { class: 'card pad-lg', style: 'margin-top:8px' },
        el('div', { class: 'card-title' }, el('h3', { text: 'Ø®Ù„Ø§ØµÙ‡ Ø²Ù†Ø¯Ù‡' })), sumBox)
    );
    body.addEventListener('input', aeSummary);
    body.addEventListener('change', aeSummary);
    aeSummary();

    var v = await UI.modal({
      title: 'ÙˆÛŒØ±Ø§ÛŒØ´ Ú©Ø§Ù…Ù„ Ø³ÙØ§Ø±Ø´ Â«' + o.customer + 'Â»',
      body: body, cls: 'wide',
      actions: [{ label: 'Ø§Ù†ØµØ±Ø§Ù', value: null }, { label: 'Ø°Ø®ÛŒØ±Ù‡ ØªØºÛŒÛŒØ±Ø§Øª', value: '__ok__', primary: true }]
    });
    if (v !== '__ok__') return;

    /* build the patch (server revalidates everything and recomputes money) */
    var rawLines = aeLines();
    var items = rawLines.map(function (L) {
      return {
        product_id: L.product_id || null,
        name: String(L.name || '').trim(),
        qty: Math.floor(Number(UI.toEnDigits(String(L.qty)).replace(/[^0-9-]/g, '')) || 0),
        base: Math.floor(Number(UI.toEnDigits(String(L.base)).replace(/[^0-9-]/g, '')) || 0),
        hp: Math.floor(Number(UI.toEnDigits(String(L.hp)).replace(/[^0-9-]/g, '')) || 0)
      };
    });
    var method = cPay.value;
    var part = null, cashOut = undefined;
    if (method === 'mixed') {
      if (isV5Mixed) {
        try { cashOut = Calc.parseCashPart(fCash.value); }
        catch (e) { UI.toast(UI.errMessage(e), 'warn'); return; }
      }
      try { part = Calc.parseSnappPart(fPart.value); }
      catch (e) { UI.toast(UI.errMessage(e), 'warn'); return; }
    }
    var patch = {
      customer: fCustomer.value.trim(),
      phone: UI.toEnDigits(fPhone.value).replace(/[\s-]/g, ''),
      address: fAddr.value.trim(),
      postal_code: UI.toEnDigits(fPostal.value).replace(/[^0-9]/g, ''),
      note: fNote.value,
      shipping_method: cShip.value,
      method: method,
      shipping_payment_method: cShipPay.value,
      snapp_part: part,
      cash_part: cashOut,
      discount: UI.parseInt10(fDisc.value) || 0,
      helia_discount: UI.parseInt10(fHeliaProfit.value) || 0,
      discount_bearer: cBearer.value,
      tracking: fTrack.value.trim(),
      status: cStatus.value,
      shipping_fee: UI.parseInt10(fShipFee.value),
      snapp_multiplier: UI.parseFloat10(fMult.value),
      rounding_step: UI.parseInt10(fStep.value),
      items: items
    };
    try {
      await DB.adminUpdateOrder(o.id, patch);
      UI.toast('Ø³ÙØ§Ø±Ø´ Ø¨Ù‡â€ŒØ±ÙˆØ² Ø´Ø¯ âœ“', 'ok');
      await DB.loadOrders();
      repaintOrders();
      if (window.App$ && App$.refresh) App$.refresh(false);
    } catch (e) { showErr(e); }
  }

  /* Hard delete (admin only): shows customer/total/status and requires
     typing Â«Ø­Ø°ÙÂ». After success the card disappears; realtime removes it on
     other devices, and a deleted order in a deep link simply never matches
     (highlightOrder gives up silently). */
  async function adminDeleteOrder(o) {
    if (!App.isAdmin) { UI.toast('Ø§ÛŒÙ† Ú¯Ø²ÛŒÙ†Ù‡ ÙÙ‚Ø· Ø¨Ø±Ø§ÛŒ Ø§Ø¯Ù…ÛŒÙ† Ø§Ø³Øª', 'warn'); return; }
    var word = el('input', { type: 'text', placeholder: 'Ø­Ø°Ù', 'aria-label': 'ØªØ£ÛŒÛŒØ¯ Ø­Ø°Ù Ø¨Ø§ Ù†ÙˆØ´ØªÙ† Ø­Ø°Ù' });
    var v = await UI.modal({
      title: 'Ø­Ø°Ù Ø³ÙØ§Ø±Ø´',
      body: el('div', {},
        el('p', { text: 'Ø³ÙØ§Ø±Ø´ Â«' + o.customer + 'Â» Ø¨Ù‡ Ù…Ø¨Ù„Øº ' + UI.money(o.total) + ' (' + UI.statusLabel(o.status) + ') Ø¨Ø±Ø§ÛŒ Ù‡Ù…ÛŒØ´Ù‡ Ø§Ø² Ù‡Ù…Ù‡Ù” Ú¯Ø²Ø§Ø±Ø´â€ŒÙ‡Ø§ Ø­Ø°Ù Ù…ÛŒâ€ŒØ´ÙˆØ¯.' }),
        el('p', { class: 'hint', text: 'Ø§ÛŒÙ† Ú©Ø§Ø± Ø³ÙØ§Ø±Ø´ Ø±Ø§ Ø¨Ø±Ø§ÛŒ Ù‡Ù…ÛŒØ´Ù‡ Ø§Ø² Ù‡Ù…Ù‡Ù” Ú¯Ø²Ø§Ø±Ø´â€ŒÙ‡Ø§ Ø­Ø°Ù Ù…ÛŒâ€ŒÚ©Ù†Ø¯. Ø¨Ø±Ø§ÛŒ ÙØ¹Ø§Ù„ Ø´Ø¯Ù† Ø¯Ú©Ù…Ù‡ Ø­Ø°ÙØŒ Ú©Ù„Ù…Ù‡ Â«Ø­Ø°ÙÂ» Ø±Ø§ Ø¨Ù†ÙˆÛŒØ³ÛŒØ¯.' }),
        fieldWrap('ØªØ£ÛŒÛŒØ¯', word)),
      actions: [{ label: 'Ø§Ù†ØµØ±Ø§Ù', value: null }, { label: 'Ø­Ø°Ù Ø³ÙØ§Ø±Ø´', value: '__ok__', cls: 'danger' }]
    });
    if (v !== '__ok__') return;
    if (!UI.isDeleteConfirm(word.value)) { UI.toast('Ø¨Ø±Ø§ÛŒ Ø­Ø°ÙØŒ Ú©Ù„Ù…Ù‡ Â«Ø­Ø°ÙÂ» Ø±Ø§ Ø¨Ù†ÙˆÛŒØ³ÛŒØ¯', 'warn'); return; }
    try {
      await DB.adminDeleteOrder(o.id);
      UI.toast('Ø³ÙØ§Ø±Ø´ Ø­Ø°Ù Ø´Ø¯', 'ok');
      await DB.loadOrders();
      repaintOrders();
      if (window.App$ && App$.refresh) App$.refresh(false);
    } catch (e) { showErr(e); }
  }

  /* section 9.4 â€” the full invoice (8.3) into my own Telegram chat */
  async function sendInvoiceToTelegram(o, btn) {
    await UI.withBusy(btn, async function () {
      try {
        var res = await DB.sendInvoice(o.id);
        if (res && res.ok === false) {
          UI.toast(res.reason === 'not_connected'
            ? 'Ø§Ø¨ØªØ¯Ø§ ØªÙ„Ú¯Ø±Ø§Ù… Ø±Ø§ Ø¯Ø± ØªÙ†Ø¸ÛŒÙ…Ø§Øª ÙˆØµÙ„ Ú©Ù†ÛŒØ¯'
            : 'ÙØ§Ú©ØªÙˆØ± Ø§Ø±Ø³Ø§Ù„ Ù†Ø´Ø¯Ø› ÙÙ‡Ø±Ø³Øª Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§ Ø±Ø§ Ø¨Ù‡â€ŒØ±ÙˆØ²Ø±Ø³Ø§Ù†ÛŒ Ú©Ù†ÛŒØ¯', 'warn', 4000);
          return;
        }
        UI.toast('ÙØ§Ú©ØªÙˆØ± Ø¨Ù‡ ØªÙ„Ú¯Ø±Ø§Ù… Ø´Ù…Ø§ Ø§Ø±Ø³Ø§Ù„ Ø´Ø¯', 'ok');
      } catch (e) { showErr(e); }
    });
  }

  async function togglePin(o) {
    if (o.pinned) {
      try {
        await DB.setPin(o.id, false, null);
        UI.toast('Ø³Ù†Ø¬Ø§Ù‚ Ø¨Ø±Ø¯Ø§Ø´ØªÙ‡ Ø´Ø¯', 'ok', 1400);
        await DB.loadOrders();
        repaintOrders();
        if (window.App$ && App$.refresh) App$.refresh(false);
      } catch (e) { showErr(e); }
      return;
    }
    var note = await UI.prompt({
      title: 'Ø³Ù†Ø¬Ø§Ù‚â€ŒØ²Ø¯Ù† Ø³ÙØ§Ø±Ø´',
      label: 'Ø¯Ù„ÛŒÙ„ Ø³Ù†Ø¬Ø§Ù‚ (Ø§Ø®ØªÛŒØ§Ø±ÛŒ) â€” Ù…Ø«Ù„Ø§Ù‹: ØªØ­ÙˆÛŒÙ„ Ø¯Ø§Ø¯Ù‡ Ù†Ø´Ø¯Ù‡ØŒ Ù…Ø´ØªØ±ÛŒ Ø´Ú©Ø§ÛŒØª Ø¯Ø§Ø±Ø¯',
      placeholder: 'Ø¯Ù„ÛŒÙ„ Ù¾ÛŒÚ¯ÛŒØ±ÛŒâ€¦',
      maxlength: 300
    });
    if (note === null) return;
    try {
      await DB.setPin(o.id, true, note);
      UI.toast('Ø³ÙØ§Ø±Ø´ Ø³Ù†Ø¬Ø§Ù‚ Ø´Ø¯', 'ok', 1400);
      await DB.loadOrders();
      repaintOrders();
      if (window.App$ && App$.refresh) App$.refresh(false);
    } catch (e) { showErr(e); }
  }

  async function changeStatus(o, target) {
    if (target === 'cancelled') {
      var yes = await UI.confirm(
        'Ø³ÙØ§Ø±Ø´ Â«' + o.customer + 'Â» Ù„ØºÙˆ Ø´ÙˆØ¯ØŸ Ø§Ø² Ú¯Ø²Ø§Ø±Ø´â€ŒÙ‡Ø§ Ø­Ø°Ù Ù…ÛŒâ€ŒØ´ÙˆØ¯ Ùˆ Ù‚Ø§Ø¨Ù„ Ø¨Ø§Ø²Ú¯Ø´Øª Ù†ÛŒØ³Øª.',
        { title: 'Ù„ØºÙˆ Ø³ÙØ§Ø±Ø´', okLabel: 'Ù„ØºÙˆ Ø³ÙØ§Ø±Ø´', danger: true });
      if (!yes) return;
      try {
        await DB.cancelOrder(o.id);
        UI.toast('Ø³ÙØ§Ø±Ø´ Ù„ØºÙˆ Ø´Ø¯', 'ok');
        await Promise.all([DB.loadOrders(), DB.loadProducts()]);
        repaintOrders();
        if (window.App$ && App$.refresh) App$.refresh(false);
      } catch (e) { showErr(e); }
      return;
    }

    if (target === 'shipped') {
      /* section 5.7 + 6: the code may arrive days after the parcel leaves,
         so it is optional â€” but ask once when it is still missing */
      var card = document.querySelector('#ord-list .order-card[data-order-id="' + o.id + '"]');
      var trackInput = card ? card.querySelector('.track-row input') : null;
      var val = trackInput ? String(trackInput.value || '').trim() : (o.tracking || '').trim();
      if (!val && o.shipping_method === 'post') {
        var goOn = await UI.confirm(
          'Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ù‡Ù†ÙˆØ² Ø«Ø¨Øª Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª. Ø³ÙØ§Ø±Ø´ Ø¨Ø¯ÙˆÙ† Ú©Ø¯ Ø§Ø±Ø³Ø§Ù„ Ø´ÙˆØ¯ Ùˆ Ú©Ø¯ Ø¨Ø¹Ø¯Ø§Ù‹ Ø«Ø¨Øª Ø´ÙˆØ¯ØŸ',
          { title: 'Ø§Ø±Ø³Ø§Ù„ Ø¨Ø¯ÙˆÙ† Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ', okLabel: 'Ø§Ø±Ø³Ø§Ù„ Ø¨Ø¯ÙˆÙ† Ú©Ø¯' });
        if (!goOn) {
          if (trackInput) trackInput.focus();
          return;
        }
      }
      try {
        await DB.setStatus(o.id, target, val || null, null);
        UI.toast(val ? 'Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ø°Ø®ÛŒØ±Ù‡ Ùˆ Ø³ÙØ§Ø±Ø´ Ø§Ø±Ø³Ø§Ù„ Ø´Ø¯' : 'Ø³ÙØ§Ø±Ø´ Ø§Ø±Ø³Ø§Ù„ Ø´Ø¯Ø› Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ø¨Ø¹Ø¯Ø§Ù‹ Ø«Ø¨Øª Ù…ÛŒâ€ŒØ´ÙˆØ¯', 'ok');
        await DB.loadOrders();
        repaintOrders();
        if (window.App$ && App$.refresh) App$.refresh(false);
      } catch (e) { showErr(e); }
      return;
    }

    try {
      await DB.setStatus(o.id, target, null, null);
      UI.toast('ÙˆØ¶Ø¹ÛŒØª Ø¨Ù‡ Â«' + UI.statusLabel(target) + 'Â» ØªØºÛŒÛŒØ± Ú©Ø±Ø¯', 'ok', 1700);
      await DB.loadOrders();
      repaintOrders();
      if (window.App$ && App$.refresh) App$.refresh(false);
    } catch (e) { showErr(e); }
  }

  function exportCSV() {
    var header = [
      'id', 'created_at (ISO)', 'customer', 'phone', 'postal_code', 'address', 'items',
      'payment', 'shipping', 'shipping_payment', 'shipping_fee', 'snapp_multiplier', 'rounding_step',
      'discount', 'discount_bearer', 'shop_discount', 'page_discount',
      'customer_total', 'owe_to_shop', 'page_share', 'snapp_payout',
      'snapp_part', 'snapp_charge', 'cash_charge', 'snapp_fee', 'snapp_deposit',
      'goods_charge', 'shipping_charge', 'goods_snapp_charge', 'goods_cash_charge',
      'shipping_snapp_charge', 'shipping_cash_charge',
      'status', 'tracking', 'pinned', 'pin_note', 'note',
      'page_claim', 'page_debt', 'page_claim_received'
    ];

    var rows = [header];
    App.orders.slice().sort(function (a, b) {
      return new Date(b.created_at) - new Date(a.created_at);
    }).forEach(function (o) {
      var items = (o.items || []).map(function (it) {
        return it.name + ' Ã—' + it.qty;
      }).join(' | ');
      var split = Calc.orderSplit(o);
      var psp = Calc.pageSplit(o);
      rows.push([
        o.id, o.created_at, o.customer, o.phone, o.postal_code, o.address, items,
        o.method, o.shipping_method, split.shipping_payment_method, o.shipping_fee, o.snapp_multiplier, o.rounding_step,
        o.discount, UI.bearerLabel(o.discount_bearer), o.mahdi_discount, o.helia_discount,
        o.total, o.owe, o.h_share, o.payout,
        o.snapp_part || 0, o.snapp_charge || 0, o.cash_charge || 0, o.snapp_fee || 0, o.snapp_deposit || 0,
        split.goods_charge, split.shipping_charge, split.goods_snapp_charge, split.goods_cash_charge,
        split.shipping_snapp_charge, split.shipping_cash_charge,
        UI.statusLabel(o.status), o.tracking, o.pinned ? 'yes' : 'no', o.pin_note, o.note,
        psp.page_claim, psp.page_debt, claimsReceivedFor(o.id)
      ]);
    });
    UI.downloadCSV('delsana-orders-' + UI.toLocalInputDate(new Date()) + '.csv', rows);
    UI.toast('Ø®Ø±ÙˆØ¬ÛŒ CSV Ø¯Ø§Ù†Ù„ÙˆØ¯ Ø´Ø¯', 'ok');
  }

  /* one row per receipt (migration 013): the ledger's own backup */
  function exportReceiptsCSV() {
    var cl = App.claims || { receipts: [], allocations: [] };
    var header = ['receipt_id', 'received_on', 'amount', 'note', 'created_at (ISO)',
      'voided', 'voided_at (ISO)', 'invoices'];
    var rows = [header];
    cl.receipts.slice().sort(function (a, b) {
      return new Date(b.created_at) - new Date(a.created_at);
    }).forEach(function (r) {
      var invs = cl.allocations.filter(function (a) { return a.receipt_id === r.id; })
        .map(function (a) {
          return a.customer + ' Â· ' + UI.fmtDate(a.order_created_at) + ' Â· ' + UI.fmtMoney(a.amount);
        }).join(' | ');
      rows.push([
        r.id, r.received_on, r.amount, r.note, r.created_at,
        r.voided_at ? 'yes' : 'no', r.voided_at, invs
      ]);
    });
    UI.downloadCSV('delsana-page-claim-receipts-' + UI.toLocalInputDate(new Date()) + '.csv', rows);
    UI.toast('Ø®Ø±ÙˆØ¬ÛŒ CSV Ø¯Ø±ÛŒØ§ÙØªÛŒâ€ŒÙ‡Ø§ Ø¯Ø§Ù†Ù„ÙˆØ¯ Ø´Ø¯', 'ok');
  }

  /* ========================================================== post import */
  /* Â«Ø§ÛŒÙ…Ù¾ÙˆØ±Øª Ù„ÛŒØ³Øª Ù¾Ø³ØªÂ» (post-import-prompt.md): upload postal PDF(s), the
     browser reads the 24-digit barcodes (pdf.js is lazy-loaded), matches
     each row to a post order by name + city (postimport.js, pure), shows a
     review table, and only the final button writes â€” chunked calls to the
     bulk_set_tracking RPC (migration 004). Nothing leaves the device until
     then; closing the modal discards everything. */

  var PDFJS_SRC = 'lib/pdfjs/pdf.min.js';
  var PDFJS_WORKER = 'lib/pdfjs/pdf.worker.min.js';
  var pdfJsPromise = null;
  var PI_CHUNK = 200;   /* RPC hard limit */

  var PI_SKIP_LABEL = {
    not_found: 'Ø³ÙØ§Ø±Ø´ Ù¾ÛŒØ¯Ø§ Ù†Ø´Ø¯',
    cancelled: 'Ø³ÙØ§Ø±Ø´ Ù„ØºÙˆ Ø´Ø¯Ù‡ Ø§Ø³Øª',
    code_in_use: 'Ø§ÛŒÙ† Ú©Ø¯ Ø±ÙˆÛŒ Ø³ÙØ§Ø±Ø´ Ø¯ÛŒÚ¯Ø±ÛŒ Ø«Ø¨Øª Ø§Ø³Øª',
    has_code: 'Ø³ÙØ§Ø±Ø´ Ø§Ø² Ù‚Ø¨Ù„ Ú©Ø¯ Ø¯Ø§Ø±Ø¯'
  };

  function loadPdfJs() {
    if (window.pdfjsLib) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
      return Promise.resolve(window.pdfjsLib);
    }
    if (pdfJsPromise) return pdfJsPromise;
    pdfJsPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = PDFJS_SRC;
      s.async = true;
      s.onload = function () {
        if (!window.pdfjsLib) {
          pdfJsPromise = null;
          reject(new Error('Ú©ØªØ§Ø¨Ø®Ø§Ù†Ù‡ Ø®ÙˆØ§Ù†Ø¯Ù† PDF Ø¨Ø§Ø±Ú¯Ø°Ø§Ø±ÛŒ Ù†Ø´Ø¯'));
          return;
        }
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
        resolve(window.pdfjsLib);
      };
      s.onerror = function () {
        pdfJsPromise = null;
        reject(new Error('Ú©ØªØ§Ø¨Ø®Ø§Ù†Ù‡ Ø®ÙˆØ§Ù†Ø¯Ù† PDF Ø¨Ø§Ø±Ú¯Ø°Ø§Ø±ÛŒ Ù†Ø´Ø¯Ø› Ø§ÛŒÙ†ØªØ±Ù†Øª Ø±Ø§ Ø¨Ø±Ø±Ø³ÛŒ Ú©Ù†ÛŒØ¯'));
      };
      document.head.appendChild(s);
    });
    return pdfJsPromise;
  }

  function pdfErrorText(e, fileName) {
    var name = (e && e.name) || '';
    if (name.indexOf('PasswordException') !== -1) {
      return 'ÙØ§ÛŒÙ„ Â«' + fileName + 'Â» Ø±Ù…Ø² Ø¯Ø§Ø±Ø¯ Ùˆ Ù‚Ø§Ø¨Ù„ Ø®ÙˆØ§Ù†Ø¯Ù† Ù†ÛŒØ³Øª';
    }
    if (name.indexOf('InvalidPDFException') !== -1 || name.indexOf('ResponseException') !== -1) {
      return 'ÙØ§ÛŒÙ„ Â«' + fileName + 'Â» ÛŒÚ© PDF Ù…Ø¹ØªØ¨Ø± Ù†ÛŒØ³Øª';
    }
    return 'Ø®ÙˆØ§Ù†Ø¯Ù† ÙØ§ÛŒÙ„ Â«' + fileName + 'Â» Ù…Ù…Ú©Ù† Ù†Ø´Ø¯: ' + UI.errMessage(e);
  }

  async function readPdfPages(file) {
    var buf = await file.arrayBuffer();
    var pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
    var pages = [];
    try {
      for (var p = 1; p <= pdf.numPages; p++) {
        var page = await pdf.getPage(p);
        var tc = await page.getTextContent();
        pages.push(tc.items);
      }
    } finally {
      try { pdf.destroy(); } catch (e) { /* already closed */ }
    }
    return pages;
  }

  function findOrder(id) {
    for (var i = 0; i < App.orders.length; i++) {
      if (App.orders[i].id === id) return App.orders[i];
    }
    return null;
  }

  function shortAddr(o) {
    var a = String(o.address || '').split('ØŒ').slice(0, 2).join('ØŒ').trim();
    return a || o.customer;
  }

  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(t).then(function () {
        UI.toast('Ú©Ø¯ Ú©Ù¾ÛŒ Ø´Ø¯', 'ok', 1400);
      }).catch(function () { legacyCopy(t); });
    }
    legacyCopy(t);
    return Promise.resolve();
  }
  function legacyCopy(t) {
    var ta = el('textarea', { value: t, style: 'position:fixed;opacity:0' });
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); UI.toast('Ú©Ø¯ Ú©Ù¾ÛŒ Ø´Ø¯', 'ok', 1400); } catch (e) { /* ignore */ }
    ta.remove();
  }

  function openPostImport() {
    if (!App.online) {
      UI.toast('Ø¢ÙÙ„Ø§ÛŒÙ† Ù‡Ø³ØªÛŒØ¯Ø› Ø¨Ø±Ø§ÛŒ Ø§ÛŒÙ…Ù¾ÙˆØ±Øª Ø§Ø¨ØªØ¯Ø§ Ø§ØªØµØ§Ù„ Ø±Ø§ Ø¨Ø±Ù‚Ø±Ø§Ø± Ú©Ù†ÛŒØ¯', 'warn', 4000);
      return;
    }

    var st = { entries: [], notices: [], skipped: [], seenBarcodes: {} };

    var fileInput = el('input', {
      type: 'file', accept: 'application/pdf,.pdf', multiple: true,
      'aria-label': 'ÙØ§ÛŒÙ„ PDF Ù„ÛŒØ³Øª Ù¾Ø³Øª',
      onchange: function (e) { onFiles(e.target.files); }
    });
    var statusEl = el('p', { class: 'hint', text: 'ÙØ§ÛŒÙ„â€ŒÙ‡Ø§ ÙÙ‚Ø· Ø±ÙˆÛŒ Ù‡Ù…ÛŒÙ† Ø¯Ø³ØªÚ¯Ø§Ù‡ Ø®ÙˆØ§Ù†Ø¯Ù‡ Ù…ÛŒâ€ŒØ´ÙˆÙ†Ø¯Ø› Ú†ÛŒØ²ÛŒ Ø¢Ù¾Ù„ÙˆØ¯ Ù†Ù…ÛŒâ€ŒØ´ÙˆØ¯.' });
    var reviewHost = el('div', {});
    var countsEl = el('p', { class: 'hint pi-counts' });
    var dupMsgEl = el('p', { class: 'alert danger', hidden: true });
    var markShipped = el('input', { type: 'checkbox' });
    var submitBtn = el('button', { class: 'btn primary', type: 'button', text: 'Ø«Ø¨Øª Ú©Ø¯Ù‡Ø§ÛŒ Ø§Ù†ØªØ®Ø§Ø¨â€ŒØ´Ø¯Ù‡' });

    submitBtn.addEventListener('click', function () { submit(st, markShipped.checked, submitBtn); });

    var body = el('div', {},
      el('div', { class: 'field' },
        el('label', { text: 'ÙØ§ÛŒÙ„ PDF Ù„ÛŒØ³Øª Ù¾Ø³Øª (Ú†Ù†Ø¯ ÙØ§ÛŒÙ„ Ù…Ø¬Ø§Ø²)' }),
        fileInput),
      statusEl,
      reviewHost,
      el('div', { class: 'pi-footer' },
        countsEl,
        dupMsgEl,
        el('label', { class: 'check' }, markShipped,
          el('span', { text: 'Ù‡Ù…Ø²Ù…Ø§Ù† ÙˆØ¶Ø¹ÛŒØª Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§ÛŒ Â«Ø¢Ù…Ø§Ø¯Ù‡ Ø§Ø±Ø³Ø§Ù„Â» Ø±Ø§ Â«Ø§Ø±Ø³Ø§Ù„â€ŒØ´Ø¯Ù‡Â» Ú©Ù†' })),
        submitBtn));

    UI.modal({
      title: 'Ø§ÛŒÙ…Ù¾ÙˆØ±Øª Ù„ÛŒØ³Øª Ù¾Ø³Øª',
      body: body,
      cls: 'wide',
      dismissible: true,
      actions: [{ label: 'Ø¨Ø³ØªÙ†', value: null }]
    }).then(function () {
      /* closing the modal discards everything â€” no state survives */
    });

    function render() {
      renderReview();
      refreshFooter();
    }

    function renderReview() {
      reviewHost.innerHTML = '';
      if (!st.entries.length && !st.skipped.length && !st.notices.length) return;

      st.notices.forEach(function (n) {
        reviewHost.appendChild(el('p', { class: 'alert warn', text: n }));
      });
      st.skipped.forEach(function (s) {
        reviewHost.appendChild(el('p', { class: 'alert danger',
          text: 'Ø±Ø¯ÛŒÙ Ø®ÙˆØ§Ù†Ø¯Ù‡ Ù†Ø´Ø¯ â€” ' + s.reason + ': ' + s.raw }));
      });
      if (!st.entries.length) return;

      var table = el('table', { class: 'pi-table' },
        el('thead', {}, el('tr', {},
          el('th', { text: 'Ø¨Ø§Ø±Ú©Ø¯' }),
          el('th', { text: 'Ø§Ø·Ù„Ø§Ø¹Ø§Øª Ù¾ÛŒâ€ŒØ¯ÛŒâ€ŒØ§Ù' }),
          el('th', { text: 'Ø³ÙØ§Ø±Ø´' }),
          el('th', { text: 'ÙˆØ¶Ø¹ÛŒØª ØªØ·Ø¨ÛŒÙ‚' }),
          el('th', { text: 'Ø«Ø¨Øª' }))));
      var tbody = el('tbody', {});
      st.entries.forEach(function (entry, idx) { tbody.appendChild(entryRow(entry, idx)); });
      table.appendChild(tbody);
      reviewHost.appendChild(table);
    }

    function entryRow(entry, idx) {
      var tr = el('tr', { dataset: { piIdx: String(idx) } });

      var code = el('code', { class: 'pi-code', dir: 'ltr', text: entry.barcode,
        title: 'Ø¨Ø±Ø§ÛŒ Ú©Ù¾ÛŒ Ú©Ù„ÛŒÚ© Ú©Ù†ÛŒØ¯',
        onclick: function () { copyText(entry.barcode); } });
      tr.appendChild(el('td', {}, code));

      var info = el('div', { class: 'pi-info' },
        el('div', { text: (entry.recipient || 'â€”') + (entry.city ? ' â€” ' + entry.city : '') }),
        entry.weight ? el('div', { class: 'muted', text: 'ÙˆØ²Ù†: ' + UI.toFaDigits(entry.weight) + ' Ú¯Ø±Ù…' }) : null);
      tr.appendChild(el('td', {}, info));

      /* the select: top-5 candidates first, then every non-cancelled post order */
      var select = el('select', { 'aria-label': 'Ø§Ù†ØªØ®Ø§Ø¨ Ø³ÙØ§Ø±Ø´ Ø¨Ø±Ø§ÛŒ Ø§ÛŒÙ† Ú©Ø¯' });
      select.appendChild(el('option', { value: '', text: 'Ù‡ÛŒÚ†â€ŒÚ©Ø¯Ø§Ù… / Ù†Ø§Ø¯ÛŒØ¯Ù‡ Ø¨Ú¯ÛŒØ±' }));
      var chosen = {};
      if (entry.candidates.length) {
        var g1 = el('optgroup', { label: 'Ù¾ÛŒØ´Ù†Ù‡Ø§Ø¯Ù‡Ø§' });
        entry.candidates.forEach(function (c) {
          chosen[c.order_id] = true;
          g1.appendChild(el('option', { value: c.order_id,
            text: c.customer + ' â€” ' + shortAddr(c) + ' â€” ' + UI.statusLabel(c.status) +
                  ' â€” ' + UI.fmtDate(c.created_at) }));
        });
        select.appendChild(g1);
      }
      var rest = App.orders.filter(function (o) {
        return o.shipping_method === 'post' && o.status !== 'cancelled' && !chosen[o.id];
      }).sort(function (a, b) { return new Date(b.created_at) - new Date(a.created_at); });
      if (rest.length) {
        var g2 = el('optgroup', { label: 'Ø¨Ù‚ÛŒÙ‡ Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§ÛŒ Ù¾Ø³Øª' });
        rest.forEach(function (o) {
          g2.appendChild(el('option', { value: o.id,
            text: o.customer + ' â€” ' + shortAddr(o) + ' â€” ' + UI.statusLabel(o.status) +
                  ' â€” ' + UI.fmtDate(o.created_at) }));
        });
        select.appendChild(g2);
      }
      select.value = entry.orderId || '';
      select.addEventListener('change', function () {
        entry.orderId = select.value;
        if (entry.orderId) entry.checked = true;
        else entry.checked = false;
        repaintRow(entry, idx);
        refreshFooter();
      });
      tr.appendChild(el('td', {}, select));

      var chipHost = el('td', { class: 'pi-verdict' });
      tr.appendChild(chipHost);

      var check = el('input', { type: 'checkbox', 'aria-label': 'Ø«Ø¨Øª Ø§ÛŒÙ† Ú©Ø¯' });
      check.checked = !!entry.checked;
      check.addEventListener('change', function () {
        entry.checked = check.checked;
        refreshFooter();
      });
      tr.appendChild(el('td', {}, el('label', { class: 'check' }, check)));

      var warnHost = el('td', { class: 'pi-warn', colspan: 5 });
      tr.appendChild(warnHost);

      entry._dom = { select: select, check: check, chipHost: chipHost, warnHost: warnHost, tr: tr };
      repaintRow(entry, idx);
      return tr;
    }

    /* chip + warnings for one row; `blocked` unchecks and disables */
    function repaintRow(entry, idx) {
      var d = entry._dom;
      if (!d) return;
      var vClass = entry.verdict === 'green' ? 'pi-g' :
                   entry.verdict === 'yellow' ? 'pi-y' : 'pi-r';
      var vText = entry.verdict === 'green' ? 'Ø³Ø¨Ø² â€” Ø¯Ù‚ÛŒÙ‚' :
                  entry.verdict === 'yellow' ? 'Ø²Ø±Ø¯ â€” Ø¨Ø±Ø±Ø³ÛŒ Ú©Ù†' : 'Ù‚Ø±Ù…Ø² â€” Ø¨Ø¯ÙˆÙ† Ú©Ø§Ù†Ø¯ÛŒØ¯Ø§';
      d.chipHost.innerHTML = '';
      d.chipHost.appendChild(el('span', { class: 'pill ' + vClass, text: vText }));

      var warnings = (entry.parseWarnings || []).slice();
      var blocked = false;
      var order = entry.orderId ? findOrder(entry.orderId) : null;

      if (order && order.tracking && order.tracking !== entry.barcode) {
        warnings.push('Ø§ÛŒÙ† Ø³ÙØ§Ø±Ø´ Ø§Ø² Ù‚Ø¨Ù„ Ú©Ø¯ Â«' + order.tracking + 'Â» Ø¯Ø§Ø±Ø¯');
      }
      var elsewhere = App.orders.some(function (o) {
        return o.tracking === entry.barcode && o.id !== entry.orderId;
      });
      if (elsewhere) {
        warnings.push('Ø§ÛŒÙ† Ú©Ø¯ Ø±ÙˆÛŒ Ø³ÙØ§Ø±Ø´ Ø¯ÛŒÚ¯Ø±ÛŒ Ø«Ø¨Øª Ø´Ø¯Ù‡ Ø§Ø³ØªØ› Ø§ÛŒÙ† Ø±Ø¯ÛŒÙ Ø«Ø¨Øª Ù†Ù…ÛŒâ€ŒØ´ÙˆØ¯');
        blocked = true;
      }
      entry.blocked = blocked;

      d.warnHost.innerHTML = '';
      warnings.forEach(function (w) {
        d.warnHost.appendChild(el('div', { class: 'pi-warn-line', text: 'âš  ' + w }));
      });

      /* explicit Â«Ø¬Ø§ÛŒÚ¯Ø²ÛŒÙ† Ø´ÙˆØ¯Â» toggle when the chosen order already has code */
      if (order && order.tracking && order.tracking !== entry.barcode) {
        var ow = el('input', { type: 'checkbox', 'aria-label': 'Ø¬Ø§ÛŒÚ¯Ø²ÛŒÙ†ÛŒ Ú©Ø¯ Ù‚Ø¨Ù„ÛŒ' });
        ow.checked = !!entry.overwrite;
        ow.addEventListener('change', function () { entry.overwrite = ow.checked; refreshFooter(); });
        d.warnHost.appendChild(el('label', { class: 'check pi-ow' }, ow,
          el('span', { text: 'Ø¬Ø§ÛŒÚ¯Ø²ÛŒÙ† Ø´ÙˆØ¯ (Ú©Ø¯ Ù‚Ø¨Ù„ÛŒ Ø³ÙØ§Ø±Ø´ Ù¾Ø§Ú© Ù…ÛŒâ€ŒØ´ÙˆØ¯)' })));
      }

      if (blocked) {
        entry.checked = false;
        d.check.checked = false;
      }
      d.check.disabled = blocked;
      d.select.disabled = false;
      d.tr.classList.toggle('pi-blocked', blocked);
      d.tr.classList.toggle('pi-dup', !!entry.dupOrder);
      if (idx !== undefined && entry.dupOrder) {
        d.warnHost.appendChild(el('div', {
          class: 'pi-warn-line',
          text: 'âš  Ø§ÛŒÙ† Ø³ÙØ§Ø±Ø´ Ø¯Ø± Ú†Ù†Ø¯ Ø±Ø¯ÛŒÙ Ø§Ù†ØªØ®Ø§Ø¨ Ø´Ø¯Ù‡ Ø§Ø³ØªØ› ÙÙ‚Ø· Ø¯Ø± ÛŒÚ© Ø±Ø¯ÛŒÙ Ø«Ø¨Øª Ø´ÙˆØ¯'
        }));
      }
    }

    function refreshFooter() {
      var g = 0, y = 0, r = 0, sel = 0;
      var byOrder = {};
      st.entries.forEach(function (e) {
        if (e.verdict === 'green') g++;
        else if (e.verdict === 'yellow') y++;
        else r++;
        e.dupOrder = false;
        if (e.checked && e.orderId) {
          sel++;
          if (!byOrder[e.orderId]) byOrder[e.orderId] = [];
          byOrder[e.orderId].push(e);
        }
      });
      var dups = 0;
      Object.keys(byOrder).forEach(function (id) {
        if (byOrder[id].length > 1) {
          dups++;
          byOrder[id].forEach(function (e) { e.dupOrder = true; });
        }
      });
      st.entries.forEach(function (e, i) { repaintRow(e, i); });

      countsEl.textContent = st.entries.length
        ? 'Ø³Ø¨Ø²: ' + UI.toFaDigits(g) + ' Â· Ø²Ø±Ø¯: ' + UI.toFaDigits(y) +
          ' Â· Ù‚Ø±Ù…Ø²: ' + UI.toFaDigits(r) + ' Â· Ø§Ù†ØªØ®Ø§Ø¨â€ŒØ´Ø¯Ù‡: ' + UI.toFaDigits(sel)
        : '';
      dupMsgEl.hidden = dups === 0;
      if (dups) {
        dupMsgEl.textContent = 'Ø¨Ø±Ø®ÛŒ Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§ Ø¯Ø± Ú†Ù†Ø¯ Ø±Ø¯ÛŒÙ Ø§Ù†ØªØ®Ø§Ø¨ Ø´Ø¯Ù‡â€ŒØ§Ù†Ø¯Ø› ØªØ§ Ø±ÙØ¹ ØªØ¯Ø§Ø®Ù„ Ø«Ø¨Øª Ù†Ù…ÛŒâ€ŒØ´ÙˆØ¯.';
      }
      submitBtn.disabled = sel === 0 || dups > 0 || !App.online;
      submitBtn.textContent = sel > 0
        ? 'Ø«Ø¨Øª ' + UI.toFaDigits(sel) + ' Ú©Ø¯ Ø§Ù†ØªØ®Ø§Ø¨â€ŒØ´Ø¯Ù‡'
        : 'Ø«Ø¨Øª Ú©Ø¯Ù‡Ø§ÛŒ Ø§Ù†ØªØ®Ø§Ø¨â€ŒØ´Ø¯Ù‡';
    }

    async function onFiles(files) {
      var list = Array.prototype.slice.call(files || []);
      if (!list.length) return;
      statusEl.textContent = 'Ø¯Ø± Ø­Ø§Ù„ Ø¨Ø§Ø±Ú¯Ø°Ø§Ø±ÛŒ pdf.jsâ€¦';
      try { await loadPdfJs(); }
      catch (e) { statusEl.textContent = ''; UI.toast(UI.errMessage(e), 'err'); return; }

      var startIdx = st.entries.length;   /* later batches never re-match old rows */
      for (var fi = 0; fi < list.length; fi++) {
        var file = list[fi];
        statusEl.textContent = 'Ø¯Ø± Ø­Ø§Ù„ Ø®ÙˆØ§Ù†Ø¯Ù† Â«' + file.name + 'Â»â€¦';
        var pages;
        try {
          pages = await readPdfPages(file);
        } catch (e) {
          st.notices.push(pdfErrorText(e, file.name));
          continue;
        }
        var parsed = window.PostImport.parseItems(pages);
        parsed.skipped.forEach(function (s) { st.skipped.push(s); });
        if (!parsed.rows.length) {
          st.notices.push('Ø¯Ø± ÙØ§ÛŒÙ„ Â«' + file.name + 'Â» Ù‡ÛŒÚ† Ø±Ø¯ÛŒÙÛŒ Ø¨Ø§ Ø¨Ø§Ø±Ú©Ø¯ Ù¾Ø³ØªÛŒ Ù¾ÛŒØ¯Ø§ Ù†Ø´Ø¯' +
            (parsed.skipped.length ? '' : ' (ÙØ§ÛŒÙ„ Ø§Ø³Ú©Ù†â€ŒØ´Ø¯Ù‡ ÛŒØ§ Ø¨Ø¯ÙˆÙ† Ù…ØªÙ† Ø§Ø³Øª)'));
          continue;
        }
        parsed.rows.forEach(function (r) {
          if (st.seenBarcodes[r.barcode]) {
            st.notices.push('Ú©Ø¯ Â«' + r.barcode + 'Â» ØªÚ©Ø±Ø§Ø±ÛŒ Ø¨ÙˆØ¯ (Ø¯Ø± Â«' + file.name +
              'Â» Ù‡Ù… Ù‡Ø³Øª) Ùˆ Ù†Ø§Ø¯ÛŒØ¯Ù‡ Ú¯Ø±ÙØªÙ‡ Ø´Ø¯');
            return;
          }
          st.seenBarcodes[r.barcode] = true;
          st.entries.push({
            barcode: r.barcode,
            recipient: r.recipient,
            city: r.city,
            weight: r.weight,
            raw: r.raw,
            parseWarnings: r.warnings || [],
            verdict: 'red',
            candidates: [],
            orderId: '',
            checked: false,
            overwrite: false,
            blocked: false,
            dupOrder: false
          });
        });
      }

      /* match only the rows added by this batch, so earlier user edits survive */
      var added = st.entries.slice(startIdx);
      var matched = window.PostImport.matchRows(
        added.map(function (e) {
          return { barcode: e.barcode, recipient: e.recipient, city: e.city, raw: e.raw, warnings: e.parseWarnings };
        }),
        App.orders
      );
      matched.forEach(function (m, i) {
        var e = added[i];
        e.verdict = m.verdict;
        e.candidates = m.candidates || [];
        if (m.verdict === 'green' && e.candidates.length) {
          e.orderId = e.candidates[0].order_id;
          e.checked = true;
        } else if (m.verdict === 'yellow' && e.candidates.length > 1) {
          /* preselect only when one candidate clearly leads (gap >= 1) */
          if (e.candidates[0].score - e.candidates[1].score >= 1) {
            e.orderId = e.candidates[0].order_id;
          }
        }
      });

      statusEl.textContent = st.entries.length
        ? UI.toFaDigits(st.entries.length) + ' Ø±Ø¯ÛŒÙ Ø§Ø² ' + UI.toFaDigits(list.length) +
          ' ÙØ§ÛŒÙ„ Ø®ÙˆØ§Ù†Ø¯Ù‡ Ø´Ø¯Ø› Ù‚Ø¨Ù„ Ø§Ø² Ø«Ø¨ØªØŒ Ø¬Ø¯ÙˆÙ„ Ø±Ø§ Ø¨Ø±Ø±Ø³ÛŒ Ú©Ù†ÛŒØ¯.'
        : 'Ù‡ÛŒÚ† Ø±Ø¯ÛŒÙÛŒ Ø¨Ø§ Ø¨Ø§Ø±Ú©Ø¯ Ù¾Ø³ØªÛŒ Ù¾ÛŒØ¯Ø§ Ù†Ø´Ø¯.';
      fileInput.value = '';
      render();
    }

    async function submit(state, markShip, btn) {
      var chosen = state.entries.filter(function (e) { return e.checked && e.orderId && !e.blocked && !e.dupOrder; });
      if (!chosen.length) {
        UI.toast('Ù‡ÛŒÚ† Ø±Ø¯ÛŒÙÛŒ Ø¨Ø±Ø§ÛŒ Ø«Ø¨Øª Ø§Ù†ØªØ®Ø§Ø¨ Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª', 'warn');
        return;
      }
      var yes = await UI.confirm(
        UI.toFaDigits(chosen.length) + ' Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ø«Ø¨Øª Ø´ÙˆØ¯ØŸ ØªØ§ Ø§ÛŒÙ† Ù„Ø­Ø¸Ù‡ Ú†ÛŒØ²ÛŒ Ø°Ø®ÛŒØ±Ù‡ Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª.',
        { title: 'Ø«Ø¨Øª Ú©Ø¯Ù‡Ø§ÛŒ Ù¾Ø³ØªÛŒ', okLabel: 'Ø«Ø¨Øª' });
      if (!yes) return;

      await UI.withBusy(btn, async function () {
        try {
          var plain = [], overwrite = [];
          chosen.forEach(function (e) {
            var item = { order_id: e.orderId, tracking: e.barcode };
            if (e.overwrite) overwrite.push(item); else plain.push(item);
          });
          var updated = 0, skipped = [];
          var groups = [{ items: plain, ow: false }, { items: overwrite, ow: true }];
          for (var gi = 0; gi < groups.length; gi++) {
            var g = groups[gi];
            for (var from = 0; from < g.items.length; from += PI_CHUNK) {
              var res = await DB.bulkSetTracking(g.items.slice(from, from + PI_CHUNK), {
                overwrite: g.ow, markShipped: markShip
              });
              updated += res.updated || 0;
              skipped = skipped.concat(res.skipped || []);
            }
          }
          UI.toast(UI.toFaDigits(updated) + ' Ú©Ø¯ Ø«Ø¨Øª Ø´Ø¯', 'ok', 3000);
          if (skipped.length) {
            var lines = skipped.map(function (s) {
              return (PI_SKIP_LABEL[s.reason] || s.reason) + ' (' + String(s.order_id).slice(0, 8) + 'â€¦)';
            });
            UI.toast(UI.toFaDigits(skipped.length) + ' Ø±Ø¯ÛŒÙ Ø«Ø¨Øª Ù†Ø´Ø¯: ' + lines.join('ØŒ '), 'warn', 7000);
          }
          await DB.loadOrders();
          repaintOrders();
          if (window.App$ && App$.refresh) App$.refresh(false);
        } catch (e) {
          showErr(e);
          throw e;
        }
      });
    }
  }

  /* ============================================================= ACCOUNTS */
  var accounts = {
    render: function () {
      shell('view-accounts', 'v1', function (h) {
        h.appendChild(el('div', { class: 'view-head' },
          el('h2', { text: 'Ø­Ø³Ø§Ø¨â€ŒÙ‡Ø§' }),
          el('span', { class: 'spacer' }),
          el('button', {
            class: 'btn small', type: 'button', text: 'Ø¨Ù‡â€ŒØ±ÙˆØ²Ø±Ø³Ø§Ù†ÛŒ',
            onclick: function () {
              if (window.App$ && App$.refresh) App$.refresh(true);
            }
          })));
        h.appendChild(el('div', { id: 'acc-body' }));
      });
      this.refresh();
    },

    refresh: function () {
      var body = $('#acc-body');
      if (!body) return;
      if (isFocusedIn(body)) return;
      body.innerHTML = '';
      pruneSel();

      var live = App.orders.filter(function (o) { return o.status !== 'cancelled'; });
      var sumOf = function (rows, f) {
        return rows.reduce(function (s, o) { return s + Number(o[f] || 0); }, 0);
      };

      /* v6/v7 model: Snap Pay settles to the SHOP. The claims ledger sits
         at the top and is visible to both partners (identical numbers). */
      body.appendChild(claimsCard());

      /* bucket 0: money has not arrived yet (section 5.9) */
      var fresh = live.filter(function (o) { return o.status === 'new'; });
      body.appendChild(bucketCard({
        title: 'Ù¾ÙˆÙ„ Ù‡Ù†ÙˆØ² Ù†Ø±Ø³ÛŒØ¯Ù‡',
        hint: 'Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§ÛŒÛŒ Ú©Ù‡ Ù‡Ù†ÙˆØ² Ù¾ÙˆÙ„ Ù…Ø´ØªØ±ÛŒ Ø¨Ù‡ Ø¯Ø³Øª Ù†Ø±Ø³ÛŒØ¯Ù‡ Ø§Ø³Øª',
        kind: 'new',
        rows: fresh,
        sumLabel: 'Ø¬Ù…Ø¹ Ù…Ø¨Ø§Ù„Øº',
        sum: sumOf(fresh, 'total'),
        accent: 'warn',
        bulkLabel: 'Ø«Ø¨Øª Ù‡Ù…Ù‡ Ø¨Ù‡â€ŒØ¹Ù†ÙˆØ§Ù† Ø¯Ø±ÛŒØ§ÙØªâ€ŒØ´Ø¯Ù‡',
        bulkTarget: 'paid',
        rowLabel: 'Ù¾ÙˆÙ„ Ø±Ø³ÛŒØ¯',
        empty: 'Ø³ÙØ§Ø±Ø´ÛŒ Ø¯Ø± Ø§Ù†ØªØ¸Ø§Ø± Ù¾ÙˆÙ„ Ù†Ø¯Ø§Ø±ÛŒØ¯ âœ“'
      }));

      /* bucket 1: Snap Pay pending â€” the money has not reached the SHOP's
         account yet. Sums and rows use the Snapp deposit. */
      var snapp = live.filter(function (o) { return o.status === 'awaiting_snapp'; });
      body.appendChild(bucketCard({
        title: 'Ø¯Ø± Ø§Ù†ØªØ¸Ø§Ø± ØªØ³ÙˆÛŒÙ‡ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ',
        hint: 'Ù¾ÙˆÙ„ Ø§ÛŒÙ† Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§ Ù‡Ù†ÙˆØ² Ø¨Ù‡ Ø­Ø³Ø§Ø¨ Ù…ØºØ§Ø²Ù‡ ÙˆØ§Ø±ÛŒØ² Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª',
        kind: 'snapp',
        rows: snapp,
        sumLabel: 'Ø¬Ù…Ø¹ Ø¯Ø± Ø§Ù†ØªØ¸Ø§Ø±',
        sum: snapp.reduce(function (s, o) { return s + Calc.snappDeposit(o); }, 0),
        accent: 'warn',
        bulkLabel: 'Ø«Ø¨Øª Ù‡Ù…Ù‡ Ø¨Ù‡â€ŒØ¹Ù†ÙˆØ§Ù† ÙˆØ§Ø±ÛŒØ²Ø´Ø¯Ù‡ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡',
        bulkTarget: 'paid',
        doneLabel: 'ÙˆØ§Ø±ÛŒØ²Ø´Ø¯Ù‡ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡',
        rowLabel: 'ÙˆØ§Ø±ÛŒØ² Ø´Ø¯ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡',
        empty: 'Ø³ÙØ§Ø±Ø´ Ø¯Ø± Ø§Ù†ØªØ¸Ø§Ø± Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ù†Ø¯Ø§Ø±ÛŒØ¯ âœ“'
      }));

      /* bucket 2: the page's debt to the shop â€” the shop's share inside the
         money the page received in cash/card (page_debt, never owe and
         never netted against the page's claim above). */
      var paid = live.filter(function (o) { return o.status === 'paid'; });
      var inDebt = paid.filter(function (o) { return Calc.pageSplit(o).page_debt > 0; });
      var noDebt = paid.filter(function (o) { return Calc.pageSplit(o).page_debt <= 0; });
      body.appendChild(bucketCard({
        title: 'Ø¨Ø¯Ù‡ÛŒ Ù¾ÛŒØ¬ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡',
        hint: 'Ø³Ù‡Ù… Ù…ØºØ§Ø²Ù‡ Ø¯Ø§Ø®Ù„ Ù¾ÙˆÙ„ Ù†Ù‚Ø¯ÛŒ/Ú©Ø§Ø±ØªÛŒ Ú©Ù‡ Ù†Ø²Ø¯ Ù¾ÛŒØ¬ Ø§Ø³Øª',
        kind: 'owed',
        rows: inDebt,
        rowValue: function (o) { return Calc.pageSplit(o).page_debt; },
        sumLabel: 'Ø¬Ù…Ø¹ Ø¨Ø¯Ù‡ÛŒ',
        sum: inDebt.reduce(function (s, o) { return s + Calc.pageSplit(o).page_debt; }, 0),
        accent: 'accent',
        bulkLabel: 'Ø«Ø¨Øª Ù‡Ù…Ù‡ Ø¨Ù‡â€ŒØ¹Ù†ÙˆØ§Ù† ØªØ³ÙˆÛŒÙ‡â€ŒØ´Ø¯Ù‡',
        bulkTarget: 'settled',
        rowLabel: 'ØªØ³ÙˆÛŒÙ‡ Ø´Ø¯',
        empty: 'Ø¨Ø¯Ù‡ÛŒ Ù¾ÛŒØ¬ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡ Ù†Ø¯Ø§Ø±ÛŒØ¯ âœ“',
        sub: {
          title: 'Ø¨Ø¯ÙˆÙ† Ø¨Ø¯Ù‡ÛŒ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡',
          hint: 'Ù¾ÙˆÙ„ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡ Ø±Ø³ÛŒØ¯Ù‡Ø› ÙÙ‚Ø· Ø¨Ø§ÛŒØ¯ Ø¨Ù‡ Â«Ø¢Ù…Ø§Ø¯Ù‡ Ø§Ø±Ø³Ø§Ù„Â» Ø¨Ø±ÙˆØ¯',
          rows: noDebt,
          rowLabel: 'Ø¢Ù…Ø§Ø¯Ù‡ Ø§Ø±Ø³Ø§Ù„'
        }
      }));

      /* bucket 3: ready to ship (shop only) */
      if (App.isMahdi) {
        var ready = live.filter(function (o) { return o.status === 'settled'; });
        body.appendChild(bucketCard({
          title: 'Ø¢Ù…Ø§Ø¯Ù‡ Ø§Ø±Ø³Ø§Ù„',
          hint: 'ØªØ³ÙˆÛŒÙ‡ Ø´Ø¯Ù‡â€ŒØ§Ù†Ø¯ Ùˆ Ø¨Ø§ÛŒØ¯ Ø§Ø² Ø§Ù†Ø¨Ø§Ø± Ù¾Ø³Øª/Ù¾ÛŒÚ© Ø´ÙˆÙ†Ø¯',
          kind: 'ready',
          rows: ready,
          sumLabel: 'Ø¬Ù…Ø¹ Ù…Ø¨Ø§Ù„Øº',
          sum: sumOf(ready, 'total'),
          accent: 'ok',
          bulkLabel: null,
          bulkTarget: null,
          rowLabel: null,
          rowAction: 'ship',
          empty: 'Ø³ÙØ§Ø±Ø´ÛŒ Ø¯Ø± Ø§Ù†ØªØ¸Ø§Ø± Ø§Ø±Ø³Ø§Ù„ Ù†ÛŒØ³Øª âœ“'
        }));
      }

      /* bucket 4: shipped, but the code has not arrived yet (section 6) â€”
         both partners see it */
      var noCode = live.filter(awaitingTracking);
      body.appendChild(bucketCard({
        title: 'Ù…Ù†ØªØ¸Ø± Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ',
        hint: 'Ø§Ø±Ø³Ø§Ù„ Ø´Ø¯Ù‡â€ŒØ§Ù†Ø¯ ÙˆÙ„ÛŒ Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ù‡Ù†ÙˆØ² Ø«Ø¨Øª Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª',
        kind: 'nocode',
        rows: noCode,
        sumLabel: 'Ø¬Ù…Ø¹ Ù…Ø¨Ø§Ù„Øº',
        sum: sumOf(noCode, 'total'),
        accent: 'warn',
        bulkLabel: null,
        bulkTarget: null,
        rowLabel: null,
        rowAction: 'track',
        empty: 'Ù‡Ù…Ù‡ Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§ Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ø¯Ø§Ø±Ù†Ø¯ âœ“'
      }));

      if (!body.children.length) {
        body.appendChild(UI.emptyState('Ú†ÛŒØ²ÛŒ Ø¨Ø±Ø§ÛŒ Ù†Ù…Ø§ÛŒØ´ Ù†ÛŒØ³Øª', ''));
      }
    }
  };

  /* ====================================================== PAGE CLAIMS (B) */
  /* Â«Ø·Ù„Ø¨ Ù¾ÛŒØ¬ Ø§Ø² Ù…ØºØ§Ø²Ù‡Â» â€” the page's profit share inside money that Snap Pay
     paid to the SHOP. Derived per order with Calc.pageSplit; the recorded
     receipts + allocations live in App.claims (migration 013). The two
     accounts (claim here, debt in the bucket below) are never netted. */

  var claimsFilter = 'open';          /* 'open' | 'done' | 'all' */
  var claimsExpanded = {};            /* order_id -> true while Â«Ø¬Ø²Ø¦ÛŒØ§ØªÂ» is open */

  function canWriteClaims() {
    return App.role === 'helia' || App.isAdmin;
  }

  /* full bookkeeping for the ledger, recomputed on every repaint */
  function claimsBook() {
    var book = { invoices: [], pendingSnapp: 0, totalClaim: 0, totalReceived: 0, remaining: 0, mismatches: [] };
    var withAlloc = {};
    (App.claims ? App.claims.allocations : []).forEach(function (a) {
      if (claimsReceiptLive(a.receipt_id)) withAlloc[a.order_id] = true;
    });
    App.orders.forEach(function (o) {
      if (o.status === 'cancelled' && !withAlloc[o.id]) return;
      var split = Calc.pageSplit(o);
      var received = claimsReceivedFor(o.id);
      var eligible = claimEligible(o);

      if (o.status === 'awaiting_snapp' && !withAlloc[o.id]) {
        book.pendingSnapp += split.page_claim;
        return;
      }
      if (!eligible && !withAlloc[o.id]) {
        /* not collectable and nothing recorded (new/cash orders: claim 0) */
        return;
      }

      var item = {
        o: o, split: split, received: received,
        remaining: Math.max(0, split.page_claim - received),
        mismatch: null
      };
      if (!eligible && withAlloc[o.id]) {
        item.mismatch = 'ineligible';
      } else if (received > split.page_claim) {
        item.mismatch = 'over';
      }
      if (item.mismatch) book.mismatches.push(item);

      if (eligible && split.page_claim > 0) {
        book.invoices.push(item);
        book.totalClaim += split.page_claim;
        book.totalReceived += received;
        book.remaining += item.remaining;
      }
    });
    book.invoices.sort(function (a, b) {
      return new Date(a.o.created_at) - new Date(b.o.created_at);
    });
    return book;
  }

  function claimsReceiptLive(receiptId) {
    var cl = App.claims || { receipts: [] };
    for (var i = 0; i < cl.receipts.length; i++) {
      if (cl.receipts[i].id === receiptId) return !cl.receipts[i].voided_at;
    }
    return false;
  }

  /* the receipts recorded against one order, newest first */
  function claimsReceiptsFor(orderId) {
    var cl = App.claims || { receipts: [], allocations: [] };
    var out = [];
    cl.receipts.forEach(function (r) {
      cl.allocations.forEach(function (a) {
        if (a.receipt_id === r.id && a.order_id === orderId) {
          out.push({ r: r, amount: Number(a.amount) || 0 });
        }
      });
    });
    out.sort(function (a, b) { return new Date(b.r.created_at) - new Date(a.r.created_at); });
    return out;
  }

  /* client-side mirror of the RPC's automatic FIFO allocation (preview only;
     the server re-validates and is the single source of truth) */
  function claimsAutoAlloc(amount) {
    var plan = [], left = amount;
    var candidates = App.orders.filter(function (o) {
      return claimEligible(o) && Calc.pageSplit(o).page_claim > 0;
    }).sort(function (a, b) {
      return new Date(a.created_at) - new Date(b.created_at);
    });
    for (var i = 0; i < candidates.length && left > 0; i++) {
      var o = candidates[i];
      var split = Calc.pageSplit(o);
      var remaining = Math.max(0, split.page_claim - claimsReceivedFor(o.id));
      if (remaining <= 0) continue;
      var take = Math.min(left, remaining);
      plan.push({ o: o, amount: take, remainingAfter: remaining - take });
      left -= take;
    }
    return left > 0 ? null : plan;   /* null = amount above the total remaining */
  }

  function claimsCard() {
    var book = claimsBook();
    var canWrite = canWriteClaims();

    var card = el('div', { class: 'card pad-lg', id: 'claims-card' });
    var head = el('div', { class: 'card-title' },
      el('h3', { text: 'Ø·Ù„Ø¨ Ù¾ÛŒØ¬ Ø§Ø² Ù…ØºØ§Ø²Ù‡' }),
      el('span', { class: 'pill brand', text: UI.toFaDigits(book.invoices.length) + ' ÙØ§Ú©ØªÙˆØ±' }));
    if (canWrite) {
      head.appendChild(el('button', {
        class: 'btn small primary', type: 'button', text: 'Ø«Ø¨Øª Ø¯Ø±ÛŒØ§ÙØªÛŒ Ø§Ø² Ù…ØºØ§Ø²Ù‡',
        onclick: function () { openRecordReceipt(null); }
      }));
    }
    card.appendChild(head);
    card.appendChild(el('p', { class: 'hint', style: 'margin-top:-4px',
      text: 'Ø³Ù‡Ù… Ù¾ÛŒØ¬ Ø¯Ø§Ø®Ù„ Ù¾ÙˆÙ„Ù Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ú©Ù‡ Ø¨Ù‡ Ø­Ø³Ø§Ø¨ Ù…ØºØ§Ø²Ù‡ ÙˆØ§Ø±ÛŒØ² Ø´Ø¯Ù‡ Ø§Ø³Øª' }));

    var stats = el('div', { class: 'grid three', style: 'margin-bottom:8px' },
      el('div', { class: 'stat' },
        el('span', { class: 'label', text: 'Ø¬Ù…Ø¹ Ø·Ù„Ø¨' }),
        el('span', { class: 'value', text: UI.fmtMoney(book.totalClaim) + ' ØªÙˆÙ…Ø§Ù†' })),
      el('div', { class: 'stat ok' },
        el('span', { class: 'label', text: 'Ø¯Ø±ÛŒØ§ÙØªâ€ŒØ´Ø¯Ù‡' }),
        el('span', { class: 'value', text: UI.fmtMoney(book.totalReceived) + ' ØªÙˆÙ…Ø§Ù†' })),
      el('div', { class: 'stat accent' },
        el('span', { class: 'label', text: 'Ù…Ø§Ù†Ø¯Ù‡' }),
        el('span', { class: 'value', text: UI.fmtMoney(book.remaining) + ' ØªÙˆÙ…Ø§Ù†' })));
    card.appendChild(stats);
    if (book.pendingSnapp > 0) {
      card.appendChild(el('p', { class: 'hint', style: 'margin:-2px 0 8px',
        text: 'Ø¯Ø± Ø§Ù†ØªØ¸Ø§Ø± ÙˆØ§Ø±ÛŒØ² Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡ (Ù‡Ù†ÙˆØ² Ù‚Ø§Ø¨Ù„ Ù…Ø·Ø§Ù„Ø¨Ù‡ Ù†ÛŒØ³Øª): ' +
              UI.fmtMoney(book.pendingSnapp) + ' ØªÙˆÙ…Ø§Ù†' }));
    }

    /* ---- invoice list (the "which invoice is it about" requirement) ---- */
    var tabs = [
      { v: 'open', label: 'Ù…Ø§Ù†Ø¯Ù‡â€ŒØ¯Ø§Ø±' },
      { v: 'done', label: 'ØªØ³ÙˆÛŒÙ‡â€ŒØ´Ø¯Ù‡' },
      { v: 'all', label: 'Ù‡Ù…Ù‡' }
    ];
    var tabBar = el('div', { class: 'range-btns', style: 'margin-bottom:8px' });
    tabs.forEach(function (t) {
      tabBar.appendChild(el('button', {
        class: 'btn small' + (claimsFilter === t.v ? ' active' : ''), type: 'button', text: t.label,
        onclick: function () { claimsFilter = t.v; accounts.refresh(); }
      }));
    });
    card.appendChild(tabBar);

    var rows = book.invoices.filter(function (it) {
      if (claimsFilter === 'open') return it.remaining > 0;
      if (claimsFilter === 'done') return it.received >= it.split.page_claim;
      return true;
    });
    if (!rows.length) {
      card.appendChild(el('p', { class: 'hint',
        text: claimsFilter === 'open' ? 'Ù…Ø§Ù†Ø¯Ù‡â€ŒØ§ÛŒ Ø¨Ø±Ø§ÛŒ ÙˆØµÙˆÙ„ Ù†ÛŒØ³Øª âœ“' : 'ÙØ§Ú©ØªÙˆØ±ÛŒ Ø¨Ø±Ø§ÛŒ Ù†Ù…Ø§ÛŒØ´ Ù†ÛŒØ³Øª' }));
    } else {
      var list = el('div', { style: 'display:flex;flex-direction:column;gap:8px' });
      rows.forEach(function (it) { list.appendChild(claimsInvoiceRow(it, canWrite)); });
      card.appendChild(list);
    }

    /* ---- receipts history ---- */
    var receipts = (App.claims ? App.claims.receipts : []).slice()
      .sort(function (a, b) {
        return new Date(b.received_on + 'T00:00:00') - new Date(a.received_on + 'T00:00:00') ||
               new Date(b.created_at) - new Date(a.created_at);
      });
    card.appendChild(el('p', { class: 'hint', style: 'margin:14px 0 6px;font-weight:700;color:var(--text)',
      text: 'Ø¯Ø±ÛŒØ§ÙØªÛŒâ€ŒÙ‡Ø§ (' + UI.toFaDigits(receipts.length) + ')' }));
    if (!receipts.length) {
      card.appendChild(el('p', { class: 'hint', text: 'Ù‡Ù†ÙˆØ² Ø¯Ø±ÛŒØ§ÙØªÛŒ Ø«Ø¨Øª Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª' }));
    } else {
      var rlist = el('div', { style: 'display:flex;flex-direction:column;gap:8px' });
      receipts.forEach(function (r) { rlist.appendChild(claimsReceiptRow(r, canWrite)); });
      card.appendChild(rlist);
    }

    /* ---- mismatches ---- */
    if (book.mismatches.length) {
      card.appendChild(el('p', { class: 'hint', style: 'margin:14px 0 6px;font-weight:700;color:var(--danger)',
        text: 'Ù†ÛŒØ§Ø² Ø¨Ù‡ Ø¨Ø±Ø±Ø³ÛŒ (' + UI.toFaDigits(book.mismatches.length) + ')' }));
      var mlist = el('div', { style: 'display:flex;flex-direction:column;gap:8px' });
      book.mismatches.forEach(function (it) {
        mlist.appendChild(el('div', { class: 'line-item' },
          el('div', { class: 'grow' },
            el('div', { class: 'name', text: it.o.customer }),
            el('div', { class: 'meta', text: UI.fmtDateTime(it.o.created_at) }),
            el('div', { class: 'meta', text: it.mismatch === 'over'
              ? 'Ø¯Ø±ÛŒØ§ÙØªÛŒ Ø«Ø¨Øªâ€ŒØ´Ø¯Ù‡ (' + UI.fmtMoney(it.received) + ' ØªÙˆÙ…Ø§Ù†) Ø§Ø² Ø·Ù„Ø¨ ÙØ¹Ù„ÛŒ (' +
                UI.fmtMoney(it.split.page_claim) + ' ØªÙˆÙ…Ø§Ù†) Ø¨ÛŒØ´ØªØ± Ø§Ø³ØªØ› Ø§Ø­ØªÙ…Ø§Ù„Ø§Ù‹ Ø³ÙØ§Ø±Ø´ Ø¨Ø¹Ø¯Ø§Ù‹ ÙˆÛŒØ±Ø§ÛŒØ´ Ø´Ø¯Ù‡ Ø§Ø³Øª'
              : 'Ø§ÛŒÙ† Ø³ÙØ§Ø±Ø´ Ø¯ÛŒÚ¯Ø± Ù‚Ø§Ø¨Ù„ Ù…Ø·Ø§Ù„Ø¨Ù‡ Ù†ÛŒØ³Øª ÙˆÙ„ÛŒ Ø¯Ø±ÛŒØ§ÙØªÛŒÙ Ø«Ø¨Øªâ€ŒØ´Ø¯Ù‡ Ø¯Ø§Ø±Ø¯' })),
          el('span', { class: 'pill danger', text: 'Ù…ØºØ§ÛŒØ±Øª' })));
      });
      card.appendChild(mlist);
    }
    return card;
  }

  function claimsInvoiceRow(it, canWrite) {
    var o = it.o, split = it.split;
    var open = !!claimsExpanded[o.id];
    var pct = split.page_claim > 0
      ? Math.min(100, Math.round(it.received / split.page_claim * 100)) : 0;

    var row = el('div', { class: 'line-item claim-row' },
      el('div', { class: 'grow' },
        el('div', { class: 'name' },
          el('span', { text: o.customer }),
          el('span', { class: 'pill muted', style: 'margin-inline-start:6px', text: UI.statusLabel(o.status) }),
          it.mismatch ? el('span', { class: 'pill danger', style: 'margin-inline-start:6px', text: 'Ù…ØºØ§ÛŒØ±Øª' }) : null),
        el('div', { class: 'meta', text: UI.fmtDateTime(o.created_at) + ' Â· ' +
          UI.methodLabel(o.method) + ' Â· Ø§Ø±Ø³Ø§Ù„: ' +
          UI.shippingPaymentLabel(Calc.shippingPaymentMethod(o)) }),
        el('div', { class: 'meta', text:
          'Ø·Ù„Ø¨ ' + UI.fmtMoney(split.page_claim) + ' Â· Ø¯Ø±ÛŒØ§ÙØªâ€ŒØ´Ø¯Ù‡ ' + UI.fmtMoney(it.received) +
          ' Â· Ù…Ø§Ù†Ø¯Ù‡ ' + UI.fmtMoney(it.remaining) + ' ØªÙˆÙ…Ø§Ù†' }),
        el('div', { class: 'bar-row' },
          el('div', { class: 'bar-track', style: 'height:6px;margin-top:4px' },
            el('div', { class: 'bar-fill', style: 'width:' + pct + '%' })))),
      el('span', { class: 'row-actions' },
        canWrite && it.remaining > 0 ? el('button', {
          class: 'btn tiny primary', type: 'button', text: 'Ø¯Ø±ÛŒØ§ÙØªâ€¦',
          onclick: function () { openRecordReceipt({ order_id: o.id }); }
        }) : null,
        el('button', {
          class: 'btn tiny', type: 'button', text: open ? 'Ø¨Ø³ØªÙ† Ø¬Ø²Ø¦ÛŒØ§Øª' : 'Ø¬Ø²Ø¦ÛŒØ§Øª',
          onclick: function () {
            claimsExpanded[o.id] = !open;
            accounts.refresh();
          }
        })));

    if (open) {
      row.appendChild(claimsInvoiceDetails(it));
    }
    return row;
  }

  function claimsInvoiceDetails(it) {
    var o = it.o, split = it.split;
    var net = (o.owe - Number(o.shipping_fee || 0)) + o.h_share;
    var box = el('div', { class: 'claim-details', style: 'width:100%;background:var(--surface-2);border-radius:8px;padding:8px 10px;margin-top:6px' });

    box.appendChild(el('p', { class: 'hint', style: 'font-weight:700;margin:0 0 4px', text: 'Ú©Ø§Ù„Ø§Ù‡Ø§' }));
    (o.items || []).forEach(function (x) {
      box.appendChild(el('div', { class: 'meta', text: x.name + ' Ã— ' + UI.toFaDigits(x.qty) +
        ' â€” Ø³ÙˆØ¯ Ù¾ÛŒØ¬: ' + UI.fmtMoney((Number(x.hp) || 0) * (Number(x.qty) || 0)) + ' ØªÙˆÙ…Ø§Ù†' }));
    });

    if (split.page_claim > 0) {
      box.appendChild(el('p', { class: 'hint', style: 'font-weight:700;margin:8px 0 4px', text: 'Ù…Ø­Ø§Ø³Ø¨Ù‡ Ø·Ù„Ø¨' }));
      box.appendChild(el('div', { class: 'meta', text: 'Ú©Ø§Ù„Ø§ÛŒ Ù¾Ø±Ø¯Ø§Ø®Øªâ€ŒØ´Ø¯Ù‡ Ø¨Ø§ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ (ÙˆØ§Ø±ÛŒØ²ÛŒ Ø¨Ù‡ Ù…ØºØ§Ø²Ù‡): ' + UI.fmtMoney(split.goods_snapp) + ' ØªÙˆÙ…Ø§Ù†' }));
      box.appendChild(el('div', { class: 'meta', text: 'Ø§Ø±Ø²Ø´ Ú©Ø§Ù„Ø§Ù‡Ø§ÛŒ ÙØ§Ú©ØªÙˆØ± Ù¾Ø³ Ø§Ø² ØªØ®ÙÛŒÙ: ' + UI.fmtMoney(net) + ' ØªÙˆÙ…Ø§Ù†' }));
      box.appendChild(el('div', { class: 'meta', text: 'Ø³Ù‡Ù… Ù¾ÛŒØ¬: ' + UI.fmtMoney(o.h_share) + ' ØªÙˆÙ…Ø§Ù†' }));
      box.appendChild(el('div', { class: 'meta', text: 'Ø·Ù„Ø¨ = Ø³Ù‡Ù… Ù¾ÛŒØ¬ Ã— Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ú©Ø§Ù„Ø§ Ã· Ø§Ø±Ø²Ø´ Ú©Ø§Ù„Ø§ = ' + UI.fmtMoney(split.page_claim) + ' ØªÙˆÙ…Ø§Ù†' }));
    }

    var recs = claimsReceiptsFor(o.id);
    box.appendChild(el('p', { class: 'hint', style: 'font-weight:700;margin:8px 0 4px', text: 'Ø¯Ø±ÛŒØ§ÙØªÛŒâ€ŒÙ‡Ø§ÛŒ Ø§ÛŒÙ† ÙØ§Ú©ØªÙˆØ±' }));
    if (!recs.length) {
      box.appendChild(el('p', { class: 'hint', style: 'margin:0', text: 'Ù‡ÛŒÚ† Ø¯Ø±ÛŒØ§ÙØªÛŒ Ø«Ø¨Øª Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª' }));
    } else {
      recs.forEach(function (x) {
        box.appendChild(el('div', { class: 'meta', style: x.r.voided_at ? 'text-decoration:line-through;opacity:.6' : '',
          text: UI.fmtDate(x.r.received_on) + ' â€” ' + UI.fmtMoney(x.amount) + ' ØªÙˆÙ…Ø§Ù†' +
                (x.r.note ? ' Â· ' + x.r.note : '') + ' Â· #' + String(x.r.id).slice(0, 8) +
                (x.r.voided_at ? ' Â· Ø§Ø¨Ø·Ø§Ù„â€ŒØ´Ø¯Ù‡' : '') }));
      });
    }
    return box;
  }

  function claimsReceiptRow(r, canWrite) {
    var cl = App.claims || { allocations: [] };
    var voided = !!r.voided_at;
    var allocs = cl.allocations.filter(function (a) { return a.receipt_id === r.id; });
    var style = voided ? 'opacity:.55' : '';
    var row = el('div', { class: 'line-item', style: style },
      el('div', { class: 'grow' },
        el('div', { class: 'name' },
          el('span', { text: UI.fmtMoney(r.amount) + ' ØªÙˆÙ…Ø§Ù†' }),
          voided ? el('span', { class: 'pill danger', style: 'margin-inline-start:6px', text: 'Ø§Ø¨Ø·Ø§Ù„â€ŒØ´Ø¯Ù‡' }) : null),
        el('div', { class: 'meta', text: UI.fmtDate(r.received_on) + ' Â· #' + String(r.id).slice(0, 8) +
          (r.note ? ' Â· ' + r.note : '') }),
        el('div', { class: 'meta', text: allocs.length
          ? 'ÙØ§Ú©ØªÙˆØ±Ù‡Ø§: ' + allocs.map(function (a) {
              return a.customer + ' Â· ' + UI.fmtDate(a.order_created_at) + ' Â· ' + UI.fmtMoney(a.amount);
            }).join(' | ')
          : 'Ø¨Ø¯ÙˆÙ† ØªØ®ØµÛŒØµ' })),
      el('span', { class: 'row-actions' },
        canWrite && !voided ? el('button', {
          class: 'btn tiny danger-outline', type: 'button', text: 'Ø§Ø¨Ø·Ø§Ù„',
          onclick: function () {
            UI.confirm('Ø§ÛŒÙ† Ø¯Ø±ÛŒØ§ÙØªÛŒ Ø¨Ù‡ Ù…Ø¨Ù„Øº ' + UI.fmtMoney(r.amount) +
              ' ØªÙˆÙ…Ø§Ù† Ø§Ø¨Ø·Ø§Ù„ Ø´ÙˆØ¯ØŸ Ù…Ø§Ù†Ø¯Ù‡Ù” ÙØ§Ú©ØªÙˆØ±Ù‡Ø§ Ø¨Ø±Ù…ÛŒâ€ŒÚ¯Ø±Ø¯Ø¯ Ùˆ Ø³Ø§Ø¨Ù‚Ù‡ Ø¨Ø§Ø¹ØªØ¨Ø± Â«Ø§Ø¨Ø·Ø§Ù„â€ŒØ´Ø¯Ù‡Â» Ù…ÛŒâ€ŒÙ…Ø§Ù†Ø¯.',
              { title: 'Ø§Ø¨Ø·Ø§Ù„ Ø¯Ø±ÛŒØ§ÙØªÛŒ', okLabel: 'Ø§Ø¨Ø·Ø§Ù„', danger: true })
              .then(function (yes) {
                if (!yes) return;
                UI.withBusy(row.querySelector('.btn'), async function () {
                  try {
                    await DB.voidPageClaimReceipt(r.id, null);
                    UI.toast('Ø¯Ø±ÛŒØ§ÙØªÛŒ Ø§Ø¨Ø·Ø§Ù„ Ø´Ø¯', 'ok', 1800);
                    await Promise.all([DB.loadOrders(), DB.loadClaims()]);
                    accounts.refresh();
                    repaintOrders();
                    if (window.App$ && App$.refresh) App$.refresh(false);
                  } catch (e) { showErr(e); throw e; }
                });
              });
          }
        }) : null));
    return row;
  }

  /* the Â«Ø«Ø¨Øª Ø¯Ø±ÛŒØ§ÙØªÛŒ Ø§Ø² Ù…ØºØ§Ø²Ù‡Â» dialog.
     preset: { order_id } -> manual mode with that invoice preselected. */
  function openRecordReceipt(preset) {
    if (!canWriteClaims()) { UI.toast('ÙÙ‚Ø· Ù¾ÛŒØ¬ ÛŒØ§ Ø§Ø¯Ù…ÛŒÙ† Ù…ÛŒâ€ŒØªÙˆØ§Ù†Ø¯ Ø¯Ø±ÛŒØ§ÙØªÛŒ Ø«Ø¨Øª Ú©Ù†Ø¯', 'warn'); return; }
    var book = claimsBook();
    var open = book.invoices.filter(function (it) { return it.remaining > 0; });
    if (!open.length) { UI.toast('Ù…Ø§Ù†Ø¯Ù‡â€ŒØ§ÛŒ Ø¨Ø±Ø§ÛŒ ÙˆØµÙˆÙ„ Ù†ÛŒØ³Øª', 'warn'); return; }

    var manual = !!(preset && preset.order_id);
    var fAmount = el('input', { type: 'text', inputmode: 'numeric', placeholder: 'Ù…Ø«Ù„Ø§Ù‹ ÛµÛ°Û°Ù¬Û°Û°Û°' });
    var fDate = el('input', { type: 'date', value: UI.toLocalInputDate(new Date()), max: UI.toLocalInputDate(new Date()) });
    var fNote = el('input', { type: 'text', placeholder: 'Ø§Ø®ØªÛŒØ§Ø±ÛŒ â€” Ù…Ø«Ù„Ø§Ù‹ Â«Ù‚Ø³Ø· Ø§ÙˆÙ„Â»' });
    var modeSeg = segmented('claim-mode', [
      { value: 'auto', label: 'Ø®ÙˆØ¯Ú©Ø§Ø± â€” Ù‚Ø¯ÛŒÙ…ÛŒâ€ŒØªØ±ÛŒÙ† ÙØ§Ú©ØªÙˆØ±Ù‡Ø§ Ø§ÙˆÙ„' },
      { value: 'manual', label: 'Ø§Ù†ØªØ®Ø§Ø¨ Ø¯Ø³ØªÛŒ ÙØ§Ú©ØªÙˆØ±Ù‡Ø§' }
    ], manual ? 'manual' : 'auto');

    var totalRemaining = open.reduce(function (s, it) { return s + it.remaining; }, 0);
    var errBox = el('p', { class: 'hint', style: 'color:var(--danger);margin:4px 0' });
    var previewBox = el('div', {});
    var manualBox = el('div', { style: 'display:none' });
    var manualInputs = {};   /* order_id -> input */

    open.forEach(function (it) {
      var inp = el('input', {
        type: 'text', inputmode: 'numeric', style: 'width:110px',
        value: preset && preset.order_id === it.o.id ? String(it.remaining) : '',
        'aria-label': 'Ù…Ø¨Ù„Øº ØªØ®ØµÛŒØµ Ø¨Ù‡ ' + it.o.customer
      });
      manualInputs[it.o.id] = inp;
      var allBtn = el('button', {
        class: 'btn tiny', type: 'button', text: 'Ù‡Ù…Ù‡',
        onclick: function () { inp.value = String(it.remaining); paint(); }
      });
      manualBox.appendChild(el('div', { class: 'row wrap', style: 'align-items:center;gap:6px;margin-bottom:4px' },
        el('span', { class: 'grow', text: it.o.customer + ' â€” Ù…Ø§Ù†Ø¯Ù‡ ' + UI.fmtMoney(it.remaining) }),
        inp, allBtn));
    });

    function readAmount() {
      try { return { v: Calc.parseMoney(fAmount.value, 'Ù…Ø¨Ù„Øº Ø¨Ø§ÛŒØ¯ Ø¹Ø¯Ø¯ÛŒ Ù…Ø«Ø¨Øª Ùˆ ØµØ­ÛŒØ­ Ø¨Ø§Ø´Ø¯') }; }
      catch (e) { return { err: e.message }; }
    }
    function sumManual() {
      var sum = 0, allocs = [], over = false;
      open.forEach(function (it) {
        var raw = manualInputs[it.o.id].value;
        if (!raw || !raw.trim()) return;
        var v;
        try { v = Calc.parseMoney(raw, ''); } catch (e) { v = -1; }
        if (v < 0) { over = true; return; }
        if (v > it.remaining) over = true;
        sum += v;
        if (v > 0) allocs.push({ order_id: it.o.id, amount: v });
      });
      return { sum: sum, allocs: allocs, over: over };
    }

    function paint() {
      errBox.textContent = '';
      var isManual = radioValue('claim-mode') === 'manual';
      previewBox.style.display = isManual ? 'none' : '';
      manualBox.style.display = isManual ? '' : 'none';

      var btn = document.querySelector('#modal-root .modal-actions .btn.primary');
      var amt = readAmount();
      if (amt.err) {
        errBox.textContent = amt.err;
        if (btn) btn.disabled = true;
        return;
      }
      if (isManual) {
        var m = sumManual();
        previewBox.innerHTML = '';
        previewBox.appendChild(el('p', { class: 'hint', style: 'margin:2px 0',
          text: 'ØªØ®ØµÛŒØµâ€ŒÛŒØ§ÙØªÙ‡: ' + UI.fmtMoney(m.sum) + ' / Ù…Ø¨Ù„Øº Ø¯Ø±ÛŒØ§ÙØªÛŒ: ' + UI.fmtMoney(amt.v) +
                ' / Ø¨Ø§Ù‚ÛŒâ€ŒÙ…Ø§Ù†Ø¯Ù‡ Ø¨Ø±Ø§ÛŒ ØªØ®ØµÛŒØµ: ' + UI.fmtMoney(Math.max(0, amt.v - m.sum)) + ' ØªÙˆÙ…Ø§Ù†' }));
        if (m.over) errBox.textContent = 'Ù…Ø¨Ù„Øº ÛŒÚ© ÙØ§Ú©ØªÙˆØ± Ù†Ù…ÛŒâ€ŒØªÙˆØ§Ù†Ø¯ Ù…Ù†ÙÛŒ ÛŒØ§ Ø§Ø² Ù…Ø§Ù†Ø¯Ù‡Ù” Ø¢Ù† Ø¨ÛŒØ´ØªØ± Ø¨Ø§Ø´Ø¯';
        if (btn) btn.disabled = m.over || m.sum !== amt.v;
        return;
      }
      /* auto preview */
      var plan = claimsAutoAlloc(amt.v);
      previewBox.innerHTML = '';
      if (!plan) {
        errBox.textContent = 'Ù…Ø¨Ù„Øº Ø¨ÛŒØ´ Ø§Ø² Ø¬Ù…Ø¹ Ù…Ø§Ù†Ø¯Ù‡Ù” Ø·Ù„Ø¨â€ŒÙ‡Ø§Ø³ØªØ› Ø­Ø¯Ø§Ú©Ø«Ø± ' + UI.fmtMoney(totalRemaining) + ' ØªÙˆÙ…Ø§Ù†';
        if (btn) btn.disabled = true;
        return;
      }
      var tbl = el('table', { class: 'data' });
      tbl.appendChild(el('thead', {}, el('tr', {},
        el('th', { text: 'Ù…Ø´ØªØ±ÛŒ' }), el('th', { text: 'ØªØ§Ø±ÛŒØ®' }),
        el('th', { text: 'Ù…Ø¨Ù„Øº ØªØ®ØµÛŒØµ' }), el('th', { text: 'Ù…Ø§Ù†Ø¯Ù‡ Ø¨Ø¹Ø¯' }))));
      var tb = el('tbody', {});
      plan.forEach(function (p) {
        tb.appendChild(el('tr', {},
          el('td', { text: p.o.customer }),
          el('td', { text: UI.fmtDateTime(p.o.created_at) }),
          el('td', { text: UI.fmtMoney(p.amount) }),
          el('td', { text: UI.fmtMoney(p.remainingAfter) })));
      });
      tbl.appendChild(tb);
      previewBox.appendChild(el('p', { class: 'hint', style: 'margin:2px 0',
        text: 'Ø§ÛŒÙ† Ù…Ø¨Ù„Øº Ø¨Ù‡ Ø§ÛŒÙ† ÙØ§Ú©ØªÙˆØ±Ù‡Ø§ ØªØ®ØµÛŒØµ Ø¯Ø§Ø¯Ù‡ Ù…ÛŒâ€ŒØ´ÙˆØ¯:' }));
      previewBox.appendChild(tbl);
      if (btn) btn.disabled = false;
    }

    modeSeg.addEventListener('change', paint);
    [fAmount, fDate, fNote].forEach(function (inp) { inp.addEventListener('input', paint); });
    manualBox.addEventListener('input', paint);

    var body = el('div', { class: 'field' },
      el('div', { class: 'field' }, el('label', { text: 'Ù…Ø¨Ù„Øº Ø¯Ø±ÛŒØ§ÙØªÛŒ (ØªÙˆÙ…Ø§Ù†)' }), fAmount),
      el('div', { class: 'field' }, el('label', { text: 'ØªØ§Ø±ÛŒØ® Ø¯Ø±ÛŒØ§ÙØª' }), fDate),
      el('div', { class: 'field' }, el('label', { text: 'ÛŒØ§Ø¯Ø¯Ø§Ø´Øª' }), fNote),
      el('div', { class: 'field' }, el('label', { text: 'Ù†Ø­ÙˆÙ‡Ù” ØªØ®ØµÛŒØµ' }), modeSeg),
      el('p', { class: 'hint', style: 'margin:2px 0',
        text: 'Ø¬Ù…Ø¹ Ù…Ø§Ù†Ø¯Ù‡Ù” ÙØ¹Ù„ÛŒ: ' + UI.fmtMoney(totalRemaining) + ' ØªÙˆÙ…Ø§Ù†' }),
      previewBox, manualBox, errBox);
    /* keep the two preview boxes outside the outer .field wrapper */
    var wrap = el('div', {}, body, el('div', {}));

    UI.modal({
      title: 'Ø«Ø¨Øª Ø¯Ø±ÛŒØ§ÙØªÛŒ Ø§Ø² Ù…ØºØ§Ø²Ù‡',
      body: wrap,
      actions: [
        { label: 'Ø§Ù†ØµØ±Ø§Ù', value: null },
        { label: 'Ø«Ø¨Øª Ø¯Ø±ÛŒØ§ÙØªÛŒ', value: '__ok__', primary: true }
      ]
    }).then(function (v) {
      if (v !== '__ok__') return;
      var amount = readAmount();
      if (amount.err || amount.v <= 0) { UI.toast('Ù…Ø¨Ù„Øº Ø¯Ø±ÛŒØ§ÙØªÛŒ Ù†Ø§Ù…Ø¹ØªØ¨Ø± Ø§Ø³Øª', 'warn'); return; }
      var dateVal = fDate.value;
      if (!dateVal) { UI.toast('ØªØ§Ø±ÛŒØ® Ø¯Ø±ÛŒØ§ÙØª Ø§Ø¬Ø¨Ø§Ø±ÛŒ Ø§Ø³Øª', 'warn'); return; }
      if (dateVal > UI.toLocalInputDate(new Date())) { UI.toast('ØªØ§Ø±ÛŒØ® Ø¯Ø±ÛŒØ§ÙØª Ù†Ù…ÛŒâ€ŒØªÙˆØ§Ù†Ø¯ Ø¯Ø± Ø¢ÛŒÙ†Ø¯Ù‡ Ø¨Ø§Ø´Ø¯', 'warn'); return; }
      var isManual = radioValue('claim-mode') === 'manual';
      var allocs = null;
      if (isManual) {
        var m = sumManual();
        if (m.over || m.sum !== amount.v) { UI.toast('Ø¬Ù…Ø¹ ØªØ®ØµÛŒØµâ€ŒÙ‡Ø§ Ø¨Ø§ÛŒØ¯ Ø¯Ù‚ÛŒÙ‚Ø§Ù‹ Ø¨Ø±Ø§Ø¨Ø± Ù…Ø¨Ù„Øº Ø¯Ø±ÛŒØ§ÙØªÛŒ Ø¨Ø§Ø´Ø¯', 'warn'); return; }
        allocs = m.allocs;
      } else if (amount.v > totalRemaining) {
        UI.toast('Ù…Ø¨Ù„Øº Ø¨ÛŒØ´ Ø§Ø² Ø¬Ù…Ø¹ Ù…Ø§Ù†Ø¯Ù‡Ù” Ø·Ù„Ø¨â€ŒÙ‡Ø§Ø³ØªØ› Ø­Ø¯Ø§Ú©Ø«Ø± ' + UI.fmtMoney(totalRemaining) + ' ØªÙˆÙ…Ø§Ù†', 'warn');
        return;
      }
      UI.withBusy(document.querySelector('#modal-root .modal-actions .btn.primary'), async function () {
        try {
          await DB.recordPageClaimReceipt(amount.v, dateVal, fNote.value.trim() || null, allocs);
          UI.toast('Ø¯Ø±ÛŒØ§ÙØªÛŒ Ø«Ø¨Øª Ø´Ø¯', 'ok');
          await Promise.all([DB.loadOrders(), DB.loadClaims()]);
          accounts.refresh();
          repaintOrders();
          if (window.App$ && App$.refresh) App$.refresh(false);
        } catch (e) { showErr(e); throw e; }
      }).catch(function () { /* message shown */ });
    });

    paint();
  }

  /* --------------------------------------------------------- accounts bits */
  /* section 5.11: selections live outside the render, so a live refresh
     (or switching away and back) keeps what the user ticked */
  var accSel = {};

  function selGet(kind, id) {
    var k = kind + ':' + id;
    return accSel[k] === undefined ? true : !!accSel[k];
  }
  function selSet(kind, id, v) { accSel[kind + ':' + id] = !!v; }
  function pruneSel() {
    var live = {};
    App.orders.forEach(function (o) { live[o.id] = true; });
    Object.keys(accSel).forEach(function (k) {
      if (!live[k.slice(k.indexOf(':') + 1)]) delete accSel[k];
    });
  }

  function daysSince(iso) {
    var t = iso ? new Date(iso).getTime() : 0;
    if (!t) return 0;
    return Math.max(0, Math.floor((Date.now() - t) / 86400000));
  }

  /* last `shipped` entry of status_history (section 6) */
  function shippedAt(o) {
    var h = o.status_history || [];
    for (var i = h.length - 1; i >= 0; i--) {
      if (h[i] && h[i].status === 'shipped') return h[i].at || null;
    }
    return null;
  }

  function awaitingTracking(o) {
    return o.status === 'shipped' && o.shipping_method === 'post' &&
           !String(o.tracking || '').trim();
  }

  function bucketCard(cfg) {
    var card = el('div', { class: 'card pad-lg' });
    card.appendChild(el('div', { class: 'card-title' },
      el('h3', { text: cfg.title }),
      el('span', { class: 'pill ' + (cfg.accent === 'accent' ? 'brand' : 'muted'),
        text: UI.toFaDigits(cfg.rows.length) + ' Ø³ÙØ§Ø±Ø´' })));
    card.appendChild(el('p', { class: 'hint', style: 'margin-top:-4px', text: cfg.hint }));

    card.appendChild(el('div', { class: 'stat ' + (cfg.accent || ''), style: 'margin-bottom:10px' },
      el('span', { class: 'label', text: cfg.sumLabel }),
      el('span', { class: 'value', text: UI.fmtMoney(cfg.sum) + ' ØªÙˆÙ…Ø§Ù†' })));

    if (!cfg.rows.length) {
      card.appendChild(el('p', { class: 'hint', text: cfg.empty }));
      return card;
    }

    /* checkboxes only matter where a bulk button exists */
    var withSel = !!cfg.bulkLabel;
    var rowBoxes = [];
    var selectAll = el('input', {
      type: 'checkbox',
      checked: cfg.rows.every(function (o) { return selGet(cfg.kind, o.id); }),
      'aria-label': 'Ø§Ù†ØªØ®Ø§Ø¨ Ù‡Ù…Ù‡',
      onchange: function (e) {
        cfg.rows.forEach(function (o) { selSet(cfg.kind, o.id, e.target.checked); });
        rowBoxes.forEach(function (b) { b.checked = e.target.checked; });
      }
    });
    var listWrap = el('div', { style: 'display:flex;flex-direction:column;gap:6px' });

    cfg.rows.forEach(function (o) {
      var box = withSel ? el('input', {
        type: 'checkbox',
        checked: selGet(cfg.kind, o.id),
        'aria-label': 'Ø§Ù†ØªØ®Ø§Ø¨ Ø³ÙØ§Ø±Ø´ ' + o.customer,
        onchange: function (e) { selSet(cfg.kind, o.id, e.target.checked); }
      }) : null;
      if (box) rowBoxes.push(box);

      var age = daysSince(o.created_at);
      var money = UI.money(cfg.rowValue ? cfg.rowValue(o)
        : (cfg.kind === 'snapp' ? Calc.snappDeposit(o)
          : (cfg.kind === 'owed' ? o.owe : o.total)));
      var metaText = UI.fmtDateTime(o.created_at) + ' Â· ' + money;
      var split = Calc.orderSplit(o);
      var pills = el('span', { class: 'row-pills' });

      /* section 6 â€” shipped without a code yet */
      if (cfg.kind === 'nocode') {
        metaText += ' Â· ' + UI.toFaDigits(daysSince(shippedAt(o) || o.created_at)) + ' Ø±ÙˆØ² Ø§Ø² Ø§Ø±Ø³Ø§Ù„';
        pills.appendChild(el('span', { class: 'pill danger', text: 'Ø¨Ø¯ÙˆÙ† Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ' }));
      }

      /* section 7.2 â€” money that has been sitting too long */
      var stale = (cfg.kind === 'snapp' && age > 14) || (cfg.kind === 'owed' && age > 7);
      if (stale) pills.appendChild(el('span', { class: 'pill danger', text: UI.toFaDigits(age) + ' Ø±ÙˆØ² Ù…Ø¹Ø·Ù„' }));

      var actions = el('span', { class: 'row-actions' });
      if (cfg.rowAction === 'track') {
        actions.appendChild(el('button', {
          class: 'btn tiny primary', type: 'button', text: 'Ø«Ø¨Øª Ú©Ø¯',
          onclick: function () { openTrack(o); }
        }));
      } else if (cfg.rowLabel) {
        actions.appendChild(el('button', {
          class: 'btn tiny', type: 'button', text: cfg.rowLabel,
          onclick: function () { singleAction(cfg, o); }
        }));
      } else {
        actions.appendChild(el('button', {
          class: 'btn tiny', type: 'button', text: 'Ø§Ø±Ø³Ø§Ù„',
          onclick: function () { openShip(o); }
        }));
      }
      if (stale) {
        actions.appendChild(el('button', {
          class: 'btn tiny', type: 'button', text: 'Ø³Ù†Ø¬Ø§Ù‚',
          'aria-label': 'Ø³Ù†Ø¬Ø§Ù‚â€ŒØ²Ø¯Ù† Ø³ÙØ§Ø±Ø´ ' + o.customer,
          onclick: function () { togglePin(o); }
        }));
      }

      listWrap.appendChild(el('div', { class: 'line-item' },
        box,
        el('div', { class: 'grow' },
          el('div', { class: 'name', text: o.customer }),
          el('div', { class: 'meta', text: metaText }),
          /* split rows in the Snapp bucket show both parts */
          (cfg.kind === 'snapp' && split.cash_charge > 0)
            ? el('div', {
                class: 'meta',
                text: 'Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ ' + UI.fmtMoney(split.snapp_charge) +
                      ' + Ù†Ù‚Ø¯ÛŒ/Ú©Ø§Ø±Øª ' + UI.fmtMoney(split.cash_charge) +
                      ' (Ú©Ø§Ù„Ø§: ' + UI.methodLabel(o.method) +
                      ' Â· Ø§Ø±Ø³Ø§Ù„: ' + UI.shippingPaymentLabel(split.shipping_payment_method) + ')'
              })
            : null,
          pills),
        actions));
    });

    card.appendChild(listWrap);

    /* optional sub-list under its own small heading (e.g. paid orders with
       page_debt === 0: nothing owed, but they must reach `settled` before
       the shop can ship) */
    if (cfg.sub) {
      card.appendChild(el('p', { class: 'hint', style: 'margin:14px 0 6px;font-weight:700;color:var(--text)',
        text: cfg.sub.title + ' (' + UI.toFaDigits(cfg.sub.rows.length) + ')' }));
      if (cfg.sub.hint) {
        card.appendChild(el('p', { class: 'hint', style: 'margin:-2px 0 6px', text: cfg.sub.hint }));
      }
      if (!cfg.sub.rows.length) {
        card.appendChild(el('p', { class: 'hint', text: 'Ù…ÙˆØ±Ø¯ÛŒ Ù†ÛŒØ³Øª âœ“' }));
      } else {
        var subWrap = el('div', { style: 'display:flex;flex-direction:column;gap:6px' });
        cfg.sub.rows.forEach(function (o) {
          subWrap.appendChild(el('div', { class: 'line-item' },
            el('div', { class: 'grow' },
              el('div', { class: 'name', text: o.customer }),
              el('div', { class: 'meta', text: UI.fmtDateTime(o.created_at) + ' Â· ' + UI.money(o.total) })),
            el('span', { class: 'row-actions' },
              el('button', {
                class: 'btn tiny', type: 'button', text: cfg.sub.rowLabel || 'Ø¢Ù…Ø§Ø¯Ù‡ Ø§Ø±Ø³Ø§Ù„',
                onclick: function () { singleAction(cfg, o); }
              }))));
        });
        card.appendChild(subWrap);
      }
    }

    if (cfg.bulkLabel) {
      var bulkBtn = el('button', {
        class: 'btn primary block', type: 'button', style: 'margin-top:12px',
        text: cfg.bulkLabel,
        onclick: async function () {
          var ids = cfg.rows.filter(function (o) { return selGet(cfg.kind, o.id); })
            .map(function (o) { return o.id; });
          if (!ids.length) { UI.toast('Ø­Ø¯Ø§Ù‚Ù„ ÛŒÚ© Ø³ÙØ§Ø±Ø´ Ø±Ø§ Ø§Ù†ØªØ®Ø§Ø¨ Ú©Ù†ÛŒØ¯', 'warn'); return; }
          var yes = await UI.confirm(
            UI.toFaDigits(ids.length) + ' Ø³ÙØ§Ø±Ø´ Ø¨Ù‡â€ŒØ¹Ù†ÙˆØ§Ù† Â«' +
            (cfg.doneLabel || (cfg.bulkTarget === 'settled' ? 'ØªØ³ÙˆÛŒÙ‡â€ŒØ´Ø¯Ù‡' : 'Ø¯Ø±ÛŒØ§ÙØªâ€ŒØ´Ø¯Ù‡')) + 'Â» Ø«Ø¨Øª Ø´ÙˆØ¯ØŸ',
            { title: cfg.title, okLabel: 'Ø«Ø¨Øª' });
          if (!yes) return;
          await UI.withBusy(bulkBtn, async function () {
            try {
              var n = await DB.bulkStatus(ids, cfg.bulkTarget);
              UI.toast(UI.toFaDigits(n || 0) + ' Ø³ÙØ§Ø±Ø´ Ø¨Ù‡â€ŒØ±ÙˆØ² Ø´Ø¯', 'ok');
              await DB.loadOrders();
              accounts.refresh();
              if (window.App$ && App$.refresh) App$.refresh(false);
            } catch (e) { showErr(e); throw e; }
          });
        }
      });
      card.appendChild(el('label', { class: 'check', style: 'margin-top:10px' },
        selectAll, el('span', { text: 'Ø§Ù†ØªØ®Ø§Ø¨ Ù‡Ù…Ù‡' })));
      card.appendChild(bulkBtn);
    }
    return card;
  }

  async function singleAction(cfg, o) {
    try {
      if (cfg.kind === 'ready') {
        await openShip(o);
        return;
      }
      await DB.setStatus(o.id, cfg.bulkTarget, null, null);
      UI.toast('Ø«Ø¨Øª Ø´Ø¯', 'ok', 1500);
      await DB.loadOrders();
      accounts.refresh();
      if (window.App$ && App$.refresh) App$.refresh(false);
    } catch (e) { showErr(e); }
  }

  /* section 6 â€” the code may be typed days after the parcel left */
  async function openTrack(o) {
    var code = await UI.prompt({
      title: 'Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ø³ÙØ§Ø±Ø´ Â«' + o.customer + 'Â»',
      label: 'Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ù¾Ø³ØªÛŒ',
      placeholder: 'Ù…Ø«Ù„Ø§Ù‹ XX123456789IR',
      value: o.tracking || ''
    });
    if (code === null) return;
    var val = String(code || '').trim();
    try {
      await DB.setTracking(o.id, val || null);
      UI.toast(val ? 'Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ø°Ø®ÛŒØ±Ù‡ Ø´Ø¯' : 'Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ù¾Ø§Ú© Ø´Ø¯', 'ok', 1600);
      await DB.loadOrders();
      accounts.refresh();
      repaintOrders();
      if (window.App$ && App$.refresh) App$.refresh(false);
    } catch (e) { showErr(e); }
  }

  async function openShip(o) {
    var tracking = await UI.prompt({
      title: 'Ø§Ø±Ø³Ø§Ù„ Ø³ÙØ§Ø±Ø´ Â«' + o.customer + 'Â»',
      label: o.shipping_method === 'post'
        ? 'Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ù¾Ø³ØªÛŒ (Ø§Ø®ØªÛŒØ§Ø±ÛŒ â€” Ø¨Ø¹Ø¯Ø§Ù‹ Ù‡Ù… Ù‚Ø§Ø¨Ù„ Ø«Ø¨Øª Ø§Ø³Øª)'
        : 'Ù†Ø§Ù… Ù¾ÛŒÚ© ÛŒØ§ Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ (Ø§Ø®ØªÛŒØ§Ø±ÛŒ)',
      placeholder: o.shipping_method === 'post' ? 'Ù…Ø«Ù„Ø§Ù‹ XX123456789IR' : 'Ù…Ø«Ù„Ø§Ù‹ Ø¢Ù‚Ø§ÛŒ Ø±Ø¶Ø§ÛŒÛŒ',
      value: o.tracking || ''
    });
    if (tracking === null) return;
    var val = String(tracking || '').trim();
    if (!val && o.shipping_method === 'post') {
      var goOn = await UI.confirm(
        'Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ù‡Ù†ÙˆØ² Ø«Ø¨Øª Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª. Ø³ÙØ§Ø±Ø´ Ø¨Ø¯ÙˆÙ† Ú©Ø¯ Ø§Ø±Ø³Ø§Ù„ Ø´ÙˆØ¯ Ùˆ Ú©Ø¯ Ø¨Ø¹Ø¯Ø§Ù‹ Ø«Ø¨Øª Ø´ÙˆØ¯ØŸ',
        { title: 'Ø§Ø±Ø³Ø§Ù„ Ø¨Ø¯ÙˆÙ† Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ', okLabel: 'Ø§Ø±Ø³Ø§Ù„ Ø¨Ø¯ÙˆÙ† Ú©Ø¯' });
      if (!goOn) return;
    }
    try {
      await DB.setStatus(o.id, 'shipped', val || null, null);
      UI.toast(val ? 'Ø³ÙØ§Ø±Ø´ Ø§Ø±Ø³Ø§Ù„ Ø´Ø¯' : 'Ø³ÙØ§Ø±Ø´ Ø§Ø±Ø³Ø§Ù„ Ø´Ø¯Ø› Ú©Ø¯ Ø±Ù‡Ú¯ÛŒØ±ÛŒ Ø¨Ø¹Ø¯Ø§Ù‹ Ø«Ø¨Øª Ù…ÛŒâ€ŒØ´ÙˆØ¯', 'ok');
      await DB.loadOrders();
      accounts.refresh();
      repaintOrders();
      if (window.App$ && App$.refresh) App$.refresh(false);
    } catch (e) { showErr(e); }
  }

  /* ============================================================== PRICING */
  var pricing = {
    range: '7',
    customTo: null,

    render: function () {
      shell('view-pricing', 'v1', buildPricing);
      this.refresh();
    },

    refresh: function () {
      var body = $('#rep-body');
      if (!body) return;
      UI.qsa('#rep-range .btn').forEach(function (b) {
        b.classList.toggle('active', b.dataset.range === reports.range);
      });
      var customWrap = $('#rep-custom');
      if (customWrap) customWrap.hidden = reports.range !== 'custom';

      var from = null, to = null;
      if (reports.range === 'today') from = UI.startOfDay(new Date());
      else if (reports.range === '7') from = UI.startOfDay(UI.addDays(new Date(), -6));
      else if (reports.range === '30') from = UI.startOfDay(UI.addDays(new Date(), -29));
      else if (reports.range === 'custom') {
        if (reports.customFrom) from = UI.startOfDay(new Date(reports.customFrom + 'T00:00:00'));
        if (reports.customTo) to = UI.startOfDay(UI.addDays(new Date(reports.customTo + 'T00:00:00'), 1));
      }

      var rows = App.orders.filter(function (o) {
        if (o.status === 'cancelled') return false;
        var t = new Date(o.created_at).getTime();
        if (from && t < from.getTime()) return false;
        if (to && t >= to.getTime()) return false;
        return true;
      });

      body.innerHTML = '';
      if (!rows.length) {
        body.appendChild(UI.emptyState('Ø³ÙØ§Ø±Ø´ÛŒ Ø¯Ø± Ø§ÛŒÙ† Ø¨Ø§Ø²Ù‡ Ù†ÛŒØ³Øª', 'Ø¨Ø§Ø²Ù‡ Ø¯ÛŒÚ¯Ø±ÛŒ Ø±Ø§ Ø§Ù†ØªØ®Ø§Ø¨ Ú©Ù†ÛŒØ¯'));
        return;
      }

      var total = rows.reduce(function (s, o) { return s + Number(o.total || 0); }, 0);
      var pageShare = rows.reduce(function (s, o) { return s + Number(o.h_share || 0); }, 0);
      var oweSum = rows.reduce(function (s, o) { return s + Number(o.owe || 0); }, 0);
      var dTotal = rows.reduce(function (s, o) { return s + Number(o.discount || 0); }, 0);
      /* section 5.8: split by the bearer that was actually chosen */
      var dBy = { helia: 0, mahdi: 0, split: 0 };
      rows.forEach(function (o) {
        dBy[o.discount_bearer] = (dBy[o.discount_bearer] || 0) + Number(o.discount || 0);
      });

      /* top products by quantity */
      var byProduct = {};
      rows.forEach(function (o) {
        (o.items || []).forEach(function (it) {
          var key = it.product_id || it.name;
          if (!byProduct[key]) byProduct[key] = { name: it.name, qty: 0, sum: 0 };
          byProduct[key].qty += Number(it.qty) || 0;
          byProduct[key].sum += (Number(it.qty) || 0) * (Number(it.base) + Number(it.hp));
        });
      });
      var top = Object.keys(byProduct).map(function (k) { return byProduct[k]; })
        .sort(function (a, b) { return b.qty - a.qty; }).slice(0, 5);
      var maxQty = top.length ? top[0].qty : 1;

      /* an order can fund both channels (goods Snapp + shipping cash, mixed,
         or cash goods + Snapp shipping), so count channels, not methods */
      var cashCount = rows.filter(function (o) { return Calc.orderSplit(o).cash_charge > 0; }).length;
      var snappCount = rows.filter(function (o) { return Calc.orderSplit(o).snapp_charge > 0; }).length;
      var bothCount = rows.filter(function (o) {
        var s = Calc.orderSplit(o);
        return s.cash_charge > 0 && s.snapp_charge > 0;
      }).length;
      var onlyCash = rows.filter(function (o) {
        var s = Calc.orderSplit(o);
        return s.cash_charge > 0 && s.snapp_charge === 0;
      }).length;
      var onlySnapp = rows.filter(function (o) {
        var s = Calc.orderSplit(o);
        return s.snapp_charge > 0 && s.cash_charge === 0;
      }).length;
      /* money by channel: every order contributes only its own channel parts */
      var cashSum = rows.reduce(function (s, o) { return s + Number(o.cash_charge || 0); }, 0);
      var snappSum = rows.reduce(function (s, o) { return s + Number(o.snapp_charge || 0); }, 0);
      /* the Snapp fee the customer paid inside the Snapp amount (mostly mixed
         rows; pure Snapp rows store 0). Shown separately, never counted as
         product revenue: payout/owe/h_share are untouched by it. */
      var snapFeeSum = rows.reduce(function (s, o) {
        return s + (o.method === 'mixed' ? Number(o.snapp_fee || 0) : 0);
      }, 0);
      var shippingSnapCount = rows.filter(function (o) {
        return Calc.shippingPaymentMethod(o) === 'snapp';
      }).length;
      var postCount = rows.filter(function (o) { return o.shipping_method === 'post'; }).length;
      var courierCount = rows.length - postCount;

      /* KPI cards (section 3.3 â€” both partners see the same four) */
      body.appendChild(el('div', { class: 'grid four', style: 'margin-bottom:12px' },
        statCard('ØªØ¹Ø¯Ø§Ø¯ Ø³ÙØ§Ø±Ø´', UI.toFaDigits(rows.length), ''),
        statCard('ÙØ±ÙˆØ´ Ú©Ù„', UI.fmtMoney(total) + ' ØªÙˆÙ…Ø§Ù†', 'accent'),
        statCard('Ø³Ù‡Ù… Ù¾ÛŒØ¬', UI.fmtMoney(pageShare) + ' ØªÙˆÙ…Ø§Ù†', 'ok'),
        statCard('Ø³Ù‡Ù… Ù…ØºØ§Ø²Ù‡', UI.fmtMoney(oweSum) + ' ØªÙˆÙ…Ø§Ù†', 'accent')
      ));

      /* split by channel (a mixed order funds both sides) */
      var splitCard = el('div', { class: 'card' },
        el('div', { class: 'card-title' }, el('h3', { text: 'Ù†Ù‚Ø¯ÛŒ Ø¯Ø± Ø¨Ø±Ø§Ø¨Ø± Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ' })),
        el('div', { class: 'split' },
          el('i', { class: 's1', style: 'width:' + (rows.length ? (onlyCash / rows.length * 100) : 0) + '%' }),
          el('i', { class: 's2', style: 'width:' + (rows.length ? (onlySnapp / rows.length * 100) : 0) + '%' }),
          el('i', { style: 'background:var(--warn);width:' + (rows.length ? (bothCount / rows.length * 100) : 0) + '%' })),
        el('div', { class: 'split-legend' },
          el('span', {}, el('i', { style: 'background:var(--brand)' }),
            'Ù†Ù‚Ø¯ÛŒ: ' + UI.toFaDigits(cashCount) + ' Ø³ÙØ§Ø±Ø´ Â· ' + UI.fmtMoney(cashSum)),
          el('span', {}, el('i', { style: 'background:var(--info)' }),
            'Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ: ' + UI.toFaDigits(snappCount) + ' Ø³ÙØ§Ø±Ø´ Â· ' + UI.fmtMoney(snappSum)),
          el('span', {}, el('i', { style: 'background:var(--warn)' }),
            'ØªØ±Ú©ÛŒØ¨ÛŒ: ' + UI.toFaDigits(bothCount) + ' Ø³ÙØ§Ø±Ø´')),
        el('p', { class: 'hint', style: 'margin-top:8px',
          text: 'Ø§Ø±Ø³Ø§Ù„: Ù¾Ø³Øª ' + UI.toFaDigits(postCount) + ' Â· Ù¾ÛŒÚ© ' + UI.toFaDigits(courierCount) +
                ' Â· Ù‡Ø²ÛŒÙ†Ù‡ Ø§Ø±Ø³Ø§Ù„ Ø¨Ø§ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ: ' + UI.toFaDigits(shippingSnapCount) })
      );
      if (snapFeeSum > 0) splitCard.appendChild(el('p', {
        class: 'hint', style: 'margin:-6px 0 0',
        text: 'Ú©Ø§Ø±Ù…Ø²Ø¯ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ (Ø§Ø² Ù…Ø´ØªØ±ÛŒ): ' + UI.fmtMoney(snapFeeSum) + ' ØªÙˆÙ…Ø§Ù†'
      }));
      body.appendChild(splitCard);

      /* top products */
      var topCard = el('div', { class: 'card' },
        el('div', { class: 'card-title' }, el('h3', { text: 'Ûµ Ù…Ø­ØµÙˆÙ„ Ù¾Ø±ÙØ±ÙˆØ´ (Ø¨Ø± Ø§Ø³Ø§Ø³ ØªØ¹Ø¯Ø§Ø¯)' })),
        el('div', { class: 'bar-list' }));
      var barHost = topCard.querySelector('.bar-list');
      if (!top.length) barHost.appendChild(el('p', { class: 'hint', text: 'Ø¯Ø§Ø¯Ù‡â€ŒØ§ÛŒ Ù…ÙˆØ¬ÙˆØ¯ Ù†ÛŒØ³Øª' }));
      top.forEach(function (t) {
        barHost.appendChild(el('div', { class: 'bar-row' },
          el('div', { class: 'bar-top' },
            el('span', { text: t.name }),
            el('b', { text: UI.toFaDigits(t.qty) + ' Ø¹Ø¯Ø¯ Â· ' + UI.fmtMoney(t.sum) })),
          el('div', { class: 'bar-track' },
            el('div', { class: 'bar-fill', style: 'width:' + (t.qty / maxQty * 100) + '%' }))));
      });
      body.appendChild(topCard);

      /* discounts */
      body.appendChild(el('div', { class: 'card' },
        el('div', { class: 'card-title' }, el('h3', { text: 'ØªØ®ÙÛŒÙâ€ŒÙ‡Ø§ÛŒ Ø¯Ø§Ø¯Ù‡â€ŒØ´Ø¯Ù‡' })),
        el('table', { class: 'data' },
          el('tbody', {},
            row2('Ø¬Ù…Ø¹ Ú©Ù„ ØªØ®ÙÛŒÙ', UI.fmtMoney(dTotal)),
            row2('ØªØ®ÙÛŒÙâ€ŒÙ‡Ø§ÛŒ Ø¨Ø± Ø¹Ù‡Ø¯Ù‡ Ù¾ÛŒØ¬', UI.fmtMoney(dBy.helia || 0)),
            row2('ØªØ®ÙÛŒÙâ€ŒÙ‡Ø§ÛŒ Ø¨Ø± Ø¹Ù‡Ø¯Ù‡ Ù…ØºØ§Ø²Ù‡', UI.fmtMoney(dBy.mahdi || 0)),
            row2('ØªØ®ÙÛŒÙâ€ŒÙ‡Ø§ÛŒ Ù†ØµÙâ€ŒÙ†ØµÙ', UI.fmtMoney(dBy.split || 0))
          ))));

      body.appendChild(el('p', {
        class: 'hint',
        text: 'Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§ÛŒ Ù„ØºÙˆØ´Ø¯Ù‡ Ø¯Ø± Ø§ÛŒÙ† Ú¯Ø²Ø§Ø±Ø´ Ø­Ø³Ø§Ø¨ Ù†Ù…ÛŒâ€ŒØ´ÙˆÙ†Ø¯. Ø¨Ø§Ø²Ù‡: ' +
              (reports.range === 'today' ? 'Ø§Ù…Ø±ÙˆØ²' :
               reports.range === '7' ? 'Û· Ø±ÙˆØ² Ø§Ø®ÛŒØ±' :
               reports.range === '30' ? 'Û³Û° Ø±ÙˆØ² Ø§Ø®ÛŒØ±' :
               reports.range === 'all' ? 'Ù‡Ù…Ù‡ Ø²Ù…Ø§Ù†â€ŒÙ‡Ø§' : 'Ø¨Ø§Ø²Ù‡ Ø¯Ù„Ø®ÙˆØ§Ù‡')
      }));
    }
  };

  function statCard(label, value, cls) {
    return el('div', { class: 'stat ' + (cls || '') },
      el('span', { class: 'label', text: label }),
      el('span', { class: 'value', text: value }));
  }
  function row2(k, v) {
    return el('tr', {}, el('td', { text: k }), el('td', { style: 'text-align:end;font-weight:700', text: v }));
  }

  function buildReports(h) {
    h.appendChild(el('div', { class: 'view-head' }, el('h2', { text: 'Ú¯Ø²Ø§Ø±Ø´â€ŒÙ‡Ø§' })));

    var ranges = [
      { r: 'today', label: 'Ø§Ù…Ø±ÙˆØ²' },
      { r: '7', label: 'Û· Ø±ÙˆØ²' },
      { r: '30', label: 'Û³Û° Ø±ÙˆØ²' },
      { r: 'all', label: 'Ù‡Ù…Ù‡' },
      { r: 'custom', label: 'Ø¨Ø§Ø²Ù‡ Ø¯Ù„Ø®ÙˆØ§Ù‡' }
    ];
    var bar = el('div', { class: 'range-btns', id: 'rep-range' });
    ranges.forEach(function (x) {
      bar.appendChild(el('button', {
        class: 'btn small', type: 'button', text: x.label, dataset: { range: x.r },
        onclick: function () { reports.range = x.r; reports.refresh(); }
      }));
    });
    h.appendChild(bar);

    h.appendChild(el('div', { class: 'card row wrap', id: 'rep-custom', hidden: true },
      el('div', { class: 'field grow' },
        el('label', { for: 'rep-from', text: 'Ø§Ø² ØªØ§Ø±ÛŒØ®' }),
        el('input', {
          type: 'date', id: 'rep-from',
          onchange: function (e) { reports.customFrom = e.target.value; reports.refresh(); }
        })),
      el('div', { class: 'field grow' },
        el('label', { for: 'rep-to', text: 'ØªØ§ ØªØ§Ø±ÛŒØ®' }),
        el('input', {
          type: 'date', id: 'rep-to',
          onchange: function (e) { reports.customTo = e.target.value; reports.refresh(); }
        }))));

    h.appendChild(el('div', { id: 'rep-body' }));
  }

  /* ============================================================= SETTINGS */
  var settings = {
    render: function () {
      shell('view-settings', 'v1', buildSettings);
      fillSettings();
      refreshNotify();
      refreshTelegramPaused();
      refreshPush();
      this.refresh();
    },
    refresh: function () { fillSettings(true); refreshTelegramPaused(); }
  };

  /* Ù„ÛŒÙ†Ú© Ù¾ÛŒÚ¯ÛŒØ±ÛŒ Ù…Ø´ØªØ±ÛŒ: <site>/<dir>/track.html â€” the directory is derived
     from location.pathname so it also works when the app is not hosted at
     the domain root */
  function trackPageLink() {
    var path = location.pathname || '/';
    var dir = path.slice(0, path.lastIndexOf('/') + 1);
    return location.origin + dir + 'track.html';
  }

  function copyTrackLink() {
    var link = trackPageLink();
    var done = function () { UI.toast('Ù„ÛŒÙ†Ú© Ù¾ÛŒÚ¯ÛŒØ±ÛŒ Ú©Ù¾ÛŒ Ø´Ø¯', 'ok'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(done, function () { copyFallback(link, done); });
    } else {
      copyFallback(link, done);
    }
  }

  /* execCommand fallback (Instagram in-app browser etc.) */
  function copyFallback(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* best effort */ }
    document.body.removeChild(ta);
    if (done) done();
  }

  function buildSettings(h) {
    h.appendChild(el('div', { class: 'view-head' }, el('h2', { text: 'ØªÙ†Ø¸ÛŒÙ…Ø§Øª' })));

    h.appendChild(el('div', { class: 'card pad-lg' },
      el('div', { class: 'alert info', text: 'Ø§ÛŒÙ† Ù…Ù‚Ø§Ø¯ÛŒØ± ÙÙ‚Ø· Ø±ÙˆÛŒ Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§ÛŒ Ø¬Ø¯ÛŒØ¯ Ø§Ø¹Ù…Ø§Ù„ Ù…ÛŒâ€ŒØ´ÙˆÙ†Ø¯Ø› Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§ÛŒ Ù‚Ø¨Ù„ÛŒ ØªØºÛŒÛŒØ± Ù†Ù…ÛŒâ€ŒÚ©Ù†Ù†Ø¯.' }),
      el('div', { class: 'field' },
        el('label', { for: 'set-post', text: 'Ù‡Ø²ÛŒÙ†Ù‡ Ù¾Ø³Øª Ù¾ÛŒØ´ØªØ§Ø² (ØªÙˆÙ…Ø§Ù†)' }),
        el('input', { type: 'text', id: 'set-post', inputmode: 'numeric', dir: 'ltr' }),
        el('p', { class: 'hint', text: 'Ù¾ÛŒØ´â€ŒÙØ±Ø¶: Û±Û¹Û°Ù¬Û°Û°Û° â€” ÙÙ‚Ø· Ø¨Ø±Ø§ÛŒ Ø±ÙˆØ´ Ø§Ø±Ø³Ø§Ù„ Â«Ù¾Ø³ØªÂ» Ø§Ø¶Ø§ÙÙ‡ Ù…ÛŒâ€ŒØ´ÙˆØ¯' })),
      el('div', { class: 'field' },
        el('label', { for: 'set-mult', text: 'Ø¶Ø±ÛŒØ¨ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ' }),
        el('input', { type: 'text', id: 'set-mult', inputmode: 'decimal', dir: 'ltr' }),
        el('p', { class: 'hint', text: 'Ù¾ÛŒØ´â€ŒÙØ±Ø¶: Û±Ù«Û±Ûµ â€” Ù…Ø¨Ù„Øº Ú©Ø§Ù„Ø§Ù‡Ø§ Ã— Ø§ÛŒÙ† Ø¶Ø±ÛŒØ¨ØŒ Ø³Ù¾Ø³ Ú¯Ø±Ø¯ Ù…ÛŒâ€ŒØ´ÙˆØ¯' })),
      el('div', { class: 'field' },
        el('label', { for: 'set-step', text: 'Ú¯Ø±Ø¯ Ú©Ø±Ø¯Ù† Ù…Ø¨Ù„Øº Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ (ØªÙˆÙ…Ø§Ù†)' }),
        el('input', { type: 'text', id: 'set-step', inputmode: 'numeric', dir: 'ltr' }),
        el('p', { class: 'hint', text: 'Ù¾ÛŒØ´â€ŒÙØ±Ø¶: ÛµÙ¬Û°Û°Û° â€” Ù…Ø¨Ù„Øº Ù†Ù‡Ø§ÛŒÛŒ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ù…Ø¶Ø±Ø¨ÛŒ Ø§Ø² Ø§ÛŒÙ† Ø¹Ø¯Ø¯ Ù…ÛŒâ€ŒØ´ÙˆØ¯' })),
      el('div', { class: 'row wrap', style: 'margin-top:6px' },
        el('button', {
          class: 'btn primary', id: 'set-save', type: 'button', text: 'Ø°Ø®ÛŒØ±Ù‡ ØªÙ†Ø¸ÛŒÙ…Ø§Øª',
          onclick: saveSettings
        }),
        el('button', {
          class: 'btn', type: 'button', text: 'Ø¨Ø§Ø²Ú¯Ø±Ø¯Ø§Ù†ÛŒ Ù¾ÛŒØ´â€ŒÙØ±Ø¶',
          onclick: function () {
            $('#set-post').value = '190000';
            $('#set-mult').value = '1.15';
            $('#set-step').value = '5000';
          }
        }))));

    /* Ø¸Ø§Ù‡Ø± â€” light/dark: follows the system until the user picks (stored) */
    h.appendChild(el('div', { class: 'card' },
      el('div', { class: 'card-title' }, el('h3', { text: 'Ø¸Ø§Ù‡Ø±' })),
      el('p', { class: 'hint', id: 'theme-hint', text: '' }),
      el('div', { class: 'row wrap', style: 'margin-top:6px' },
        el('button', {
          class: 'btn', id: 'set-theme', type: 'button',
          onclick: function () { UI.theme.toggle(); }
        }))));
    UI.theme.paint();

    /* Ù„ÛŒÙ†Ú© Ù¾ÛŒÚ¯ÛŒØ±ÛŒ Ù…Ø´ØªØ±ÛŒ â€” the public tracking page (migrations/014).
       The full link is derived from where the app is hosted, so it also
       works when the app is NOT at the domain root. */
    h.appendChild(el('div', { class: 'card' },
      el('div', { class: 'card-title' }, el('h3', { text: 'Ù„ÛŒÙ†Ú© Ù¾ÛŒÚ¯ÛŒØ±ÛŒ Ù…Ø´ØªØ±ÛŒ' })),
      el('p', { class: 'hint', text: 'Ù„ÛŒÙ†Ú© Ø¹Ù…ÙˆÙ…ÛŒ Â«Ù¾ÛŒÚ¯ÛŒØ±ÛŒ Ø³ÙØ§Ø±Ø´Â» Ø±Ø§ Ø¯Ø± Ø¨Ø§ÛŒÙˆ Ø¨Ú¯Ø°Ø§Ø±ÛŒØ¯ ÛŒØ§ Ø¨Ø±Ø§ÛŒ Ù…Ø´ØªØ±ÛŒ Ø¨ÙØ±Ø³ØªÛŒØ¯.' }),
      el('div', { class: 'row wrap', style: 'margin-top:6px' },
        el('button', {
          class: 'btn', type: 'button', text: 'Ú©Ù¾ÛŒ Ù„ÛŒÙ†Ú© Ù¾ÛŒÚ¯ÛŒØ±ÛŒ',
          onclick: copyTrackLink
        }))));

    /* section 9.5 â€” notifications card (Telegram + phone) */
    h.appendChild(el('div', { class: 'card', id: 'notify-card' },
      el('div', { class: 'card-title' }, el('h3', { text: 'Ø§Ø¹Ù„Ø§Ù†â€ŒÙ‡Ø§' })),
      el('div', { class: 'field' },
        el('label', { text: 'ØªÙ„Ú¯Ø±Ø§Ù…' }),
        el('p', { class: 'hint', id: 'tg-status', text: 'Ø¯Ø± Ø­Ø§Ù„ Ø¨Ø±Ø±Ø³ÛŒ ÙˆØ¶Ø¹ÛŒØª ØªÙ„Ú¯Ø±Ø§Ù…â€¦' }),
        el('div', { class: 'row wrap', style: 'margin-top:6px' },
          el('button', {
            class: 'btn primary', id: 'tg-connect', type: 'button', text: 'Ø§ØªØµØ§Ù„ ØªÙ„Ú¯Ø±Ø§Ù…',
            onclick: connectTelegram
          }),
          el('button', {
            class: 'btn', id: 'tg-disconnect', type: 'button', text: 'Ù‚Ø·Ø¹ Ø§ØªØµØ§Ù„',
            onclick: disconnectTelegram
          }))),
      /* 007: the test-mode switch is admin-only â€” hidden from everyone else */
      el('div', { class: 'field', id: 'tg-pause-field', hidden: !App.isAdmin },
        el('label', { text: 'Ø­Ø§Ù„Øª ØªØ³Øª (Ø¨ÛŒâ€ŒØµØ¯Ø§)' }),
        el('p', { class: 'hint', id: 'tg-pause-status', text: 'â€¦' }),
        el('div', { class: 'row wrap', style: 'margin-top:6px' },
          el('button', {
            class: 'btn', id: 'tg-pause-toggle', type: 'button', text: 'Ø´Ø±ÙˆØ¹ ØªØ³Øª (Ø¨ÛŒâ€ŒØµØ¯Ø§)',
            onclick: toggleTelegramPaused
          }))),
      el('div', { class: 'field' },
        el('label', { text: 'Ø§Ø¹Ù„Ø§Ù† Ø±ÙˆÛŒ Ú¯ÙˆØ´ÛŒ' }),
        el('p', { class: 'hint', id: 'push-status', text: 'Ø¯Ø± Ø­Ø§Ù„ Ø¨Ø±Ø±Ø³ÛŒ ÙˆØ¶Ø¹ÛŒØª Ø§Ø¹Ù„Ø§Ù†â€¦' }),
        el('div', { class: 'row wrap', style: 'margin-top:6px', id: 'push-actions' }))));

    /* PART B: admin audit log (admin only; table has no client policies,
       reads go through admin_list_audit, restore through the RPCs) */
    if (App.isAdmin) {
      h.appendChild(el('div', { class: 'card', id: 'audit-card' },
        el('div', { class: 'card-title' }, el('h3', { text: 'ØªØ§Ø±ÛŒØ®Ú†Ù‡ ØªØºÛŒÛŒØ±Ø§Øª Ø§Ø¯Ù…ÛŒÙ†' })),
        el('p', { class: 'hint', text: 'ÙˆÛŒØ±Ø§ÛŒØ´â€ŒÙ‡Ø§ Ùˆ Ø­Ø°Ùâ€ŒÙ‡Ø§ÛŒ Ø§Ø¯Ù…ÛŒÙ† Ø¨Ø§ Ø§Ù…Ú©Ø§Ù† Ø¨Ø§Ø²Ú¯Ø±Ø¯Ø§Ù†ÛŒ Ù…ÙˆØ§Ø±Ø¯ Ø­Ø°Ùâ€ŒØ´Ø¯Ù‡.' }),
        el('div', { class: 'row wrap', style: 'margin-top:6px' },
          el('button', {
            class: 'btn', id: 'audit-reload', type: 'button', text: 'Ù†Ù…Ø§ÛŒØ´ ØªØ§Ø±ÛŒØ®Ú†Ù‡',
            'aria-label': 'Ù†Ù…Ø§ÛŒØ´ ØªØ§Ø±ÛŒØ®Ú†Ù‡ ØªØºÛŒÛŒØ±Ø§Øª Ø§Ø¯Ù…ÛŒÙ†',
            onclick: refreshAuditLog
          })),
        el('div', { id: 'audit-list', style: 'margin-top:8px' })));
    }

    h.appendChild(el('div', { class: 'card' },
      el('div', { class: 'card-title' }, el('h3', { text: 'Ø¯Ø±Ø¨Ø§Ø±Ù‡ Ø§Ù¾Ù„ÛŒÚ©ÛŒØ´Ù†' })),
      el('p', { class: 'hint', style: 'margin:0',
        text: 'Ù…Ø¯ÛŒØ±ÛŒØª Ø¯Ù„Ø³Ø§Ù†Ø§ â€” Ù†Ø³Ø®Ù‡ Û±Ù«Û°. Ù‡Ù…Ù‡ Ù…Ø¨Ø§Ù„Øº Ø¨Ù‡ ØªÙˆÙ…Ø§Ù† Ùˆ Ø¨Ø¯ÙˆÙ† Ø§Ø¹Ø´Ø§Ø± Ø«Ø¨Øª Ù…ÛŒâ€ŒØ´ÙˆÙ†Ø¯. ' +
              'Ø¯Ø§Ø¯Ù‡â€ŒÙ‡Ø§ Ø¨Ù‡â€ŒØµÙˆØ±Øª Ø²Ù†Ø¯Ù‡ Ø¨ÛŒÙ† Ø¯Ùˆ Ø´Ø±ÛŒÚ© Ù‡Ù…Ú¯Ø§Ù… Ù…ÛŒâ€ŒØ´ÙˆÙ†Ø¯.' }),
      /* section 7.4 */
      el('p', { class: 'hint', style: 'margin:8px 0 0',
        text: 'ÛŒØ§Ø¯Ø¢ÙˆØ±ÛŒ Ù¾Ø´ØªÛŒØ¨Ø§Ù†â€ŒÚ¯ÛŒØ±ÛŒ: Ù‡Ø± Ù‡ÙØªÙ‡ ÙÙ‡Ø±Ø³Øª Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§ Ø±Ø§ Ø¨Ø§ Ø¯Ú©Ù…Ù‡ Â«Ø®Ø±ÙˆØ¬ÛŒ CSVÂ» ' +
              'Ø¯Ø± ØµÙØ­Ù‡ Ø³ÙØ§Ø±Ø´â€ŒÙ‡Ø§ Ø¯Ø§Ù†Ù„ÙˆØ¯ Ùˆ Ù†Ú¯Ù‡â€ŒØ¯Ø§Ø±ÛŒ Ú©Ù†ÛŒØ¯.' })));
  }

  function fillSettings(skipFocused) {
    var p = $('#set-post'), m = $('#set-mult'), s = $('#set-step');
    if (!p) return;
    if (skipFocused) {
      if ([p, m, s].indexOf(document.activeElement) !== -1) return;
    }
    p.value = String(App.settings.post_fee);
    m.value = String(App.settings.snapp_multiplier);
    s.value = String(App.settings.rounding_step);
  }

  async function saveSettings() {
    var post = UI.parseInt10($('#set-post').value);
    var mult = UI.parseFloat10($('#set-mult').value);
    var step = UI.parseInt10($('#set-step').value);
    if (post === null || post < 0) { UI.toast('Ù‡Ø²ÛŒÙ†Ù‡ Ù¾Ø³Øª Ø¨Ø§ÛŒØ¯ Ø¹Ø¯Ø¯ ØµØ­ÛŒØ­ ØºÛŒØ±Ù…Ù†ÙÛŒ Ø¨Ø§Ø´Ø¯', 'warn'); return; }
    if (mult === null || mult <= 0 || mult > 10) { UI.toast('Ø¶Ø±ÛŒØ¨ Ø§Ø³Ù†Ù¾â€ŒÙ¾ÛŒ Ø¨Ø§ÛŒØ¯ Ø¨ÛŒÙ† Û° Ùˆ Û±Û° Ø¨Ø§Ø´Ø¯', 'warn'); return; }
    if (step === null || step <= 0) { UI.toast('Ú¯Ø±Ø¯ Ú©Ø±Ø¯Ù† Ø¨Ø§ÛŒØ¯ Ø¹Ø¯Ø¯ Ù…Ø«Ø¨Øª Ø¨Ø§Ø´Ø¯', 'warn'); return; }

    await UI.withBusy($('#set-save'), async function () {
      try {
        await DB.saveSettings({ post_fee: post, snapp_multiplier: mult, rounding_step: step });
        UI.toast('ØªÙ†Ø¸ÛŒÙ…Ø§Øª Ø°Ø®ÛŒØ±Ù‡ Ø´Ø¯', 'ok');
        fillSettings();
      } catch (e) { showErr(e); throw e; }
    });
  }

  /* ------------------------------------------- 9.5: Telegram in settings */
  async function refreshNotify() {
    var box = $('#tg-status');
    var disconnect = $('#tg-disconnect');
    if (!box) return;
    try {
      var st = await DB.notificationStatus();
      var connected = !!(st && st.telegram_connected);
      box.textContent = connected
        ? 'Ù…ØªØµÙ„ Ø§Ø³ØªØ› Ø§Ø¹Ù„Ø§Ù†â€ŒÙ‡Ø§ Ùˆ ÙØ§Ú©ØªÙˆØ±Ù‡Ø§ Ø¨Ù‡ Ú†Øª ØªÙ„Ú¯Ø±Ø§Ù… Ø´Ù…Ø§ Ù…ÛŒâ€ŒØ¢ÛŒØ¯.'
        : 'Ø§ØªØµØ§Ù„ Ø¨Ø±Ù‚Ø±Ø§Ø± Ù†ÛŒØ³ØªØ› Ø¯Ú©Ù…Ù‡ Â«Ø§ØªØµØ§Ù„ ØªÙ„Ú¯Ø±Ø§Ù…Â» Ø±Ø§ Ø¨Ø²Ù†ÛŒØ¯ Ùˆ Ø¯Ø± Ú†Øª Ø±Ø¨Ø§Øª Ø¯Ú©Ù…Ù‡ Start Ø±Ø§ ÙØ´Ø§Ø± Ø¯Ù‡ÛŒØ¯.';
      if (disconnect) disconnect.disabled = !connected;
    } catch (e) {
      box.textContent = 'ÙˆØ¶Ø¹ÛŒØª ØªÙ„Ú¯Ø±Ø§Ù… Ù‚Ø§Ø¨Ù„ Ø¨Ø±Ø±Ø³ÛŒ Ù†ÛŒØ³ØªØ› ØµÙØ­Ù‡ Ø±Ø§ Ø¯ÙˆØ¨Ø§Ø±Ù‡ Ø¨Ø§Ø² Ú©Ù†ÛŒØ¯.';
    }
  }

  async function connectTelegram() {
    var bot = typeof CONFIG !== 'undefined' ? String(CONFIG.telegramBotUsername || '') : '';
    if (!bot || bot.indexOf('YOUR_') === 0) {
      UI.toast('Ù†Ø§Ù… Ø±Ø¨Ø§Øª ØªÙ„Ú¯Ø±Ø§Ù… Ù‡Ù†ÙˆØ² Ø¯Ø± app.js ØªÙ†Ø¸ÛŒÙ… Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª', 'warn');
      return;
    }
    /* open the window synchronously, otherwise the popup blocker wins */
    var win = window.open('about:blank', '_blank');
    await UI.withBusy($('#tg-connect'), async function () {
      try {
        var token = await DB.createTelegramLink();
        var url = 'https://t.me/' + bot + '?start=' + encodeURIComponent(token);
        if (win && !win.closed) {
          win.location.href = url;
          UI.toast('Ø¯Ø± ØªÙ„Ú¯Ø±Ø§Ù… Ø¯Ú©Ù…Ù‡ Start Ø±Ø§ Ø¨Ø²Ù†ÛŒØ¯ ØªØ§ Ø§ØªØµØ§Ù„ Ú©Ø§Ù…Ù„ Ø´ÙˆØ¯', 'ok', 5000);
        } else {
          try {
            await navigator.clipboard.writeText(url);
            UI.toast('Ù„ÛŒÙ†Ú© Ø§ØªØµØ§Ù„ Ú©Ù¾ÛŒ Ø´Ø¯Ø› Ø¢Ù† Ø±Ø§ Ø¯Ø± ØªÙ„Ú¯Ø±Ø§Ù… Ø¨Ø§Ø² Ú©Ù†ÛŒØ¯', 'ok', 5000);
          } catch (e2) {
            UI.toast('Ù¾Ù†Ø¬Ø±Ù‡ Ù…Ø±ÙˆØ±Ú¯Ø± Ù…Ø³Ø¯ÙˆØ¯ Ø´Ø¯Ø› Ø¯ÙˆØ¨Ø§Ø±Ù‡ ØªÙ„Ø§Ø´ Ú©Ù†ÛŒØ¯', 'warn');
          }
        }
        refreshNotify();
      } catch (e) { showErr(e); }
    });
  }

  async function disconnectTelegram() {
    await UI.withBusy($('#tg-disconnect'), async function () {
      try {
        await DB.disconnectTelegram();
        UI.toast('Ø§ØªØµØ§Ù„ ØªÙ„Ú¯Ø±Ø§Ù… Ù‚Ø·Ø¹ Ø´Ø¯', 'ok');
        refreshNotify();
      } catch (e) { showErr(e); }
    });
  }

  /* ----------------------------------- 006: test mode (shared pause) */
  function isTelegramPaused() {
    return !!(App.settings && App.settings.telegram_paused);
  }

  /* Sync read from App.settings (already loaded + kept fresh by realtime),
     so both partners see the same switch without an extra RPC round-trip. */
  function refreshTelegramPaused() {
    var box = $('#tg-pause-status');
    var btn = $('#tg-pause-toggle');
    if (!box || !btn) return;
    var paused = isTelegramPaused();
    box.textContent = paused
      ? 'ÙØ¹Ø§Ù„ Ø§Ø³ØªØ› Ø§Ø¹Ù„Ø§Ù†â€ŒÙ‡Ø§ÛŒ Ø®ÙˆØ¯Ú©Ø§Ø± (Ù¾ÛŒØ§Ù… Ø´Ø±ÛŒÚ©ØŒ Ù¾ÛŒØ§Ù… Ú©Ø§Ù†Ø§Ù„ Ùˆ Ø§Ø¹Ù„Ø§Ù† Ú¯ÙˆØ´ÛŒ Ø§Ùˆ) Ø§Ø±Ø³Ø§Ù„ Ù†Ù…ÛŒâ€ŒØ´ÙˆØ¯. Â«Ø§Ø¹Ù„Ø§Ù† Ø¢Ø²Ù…Ø§ÛŒØ´ÛŒÂ» Ùˆ Â«ÙØ§Ú©ØªÙˆØ± Ø¯Ø± ØªÙ„Ú¯Ø±Ø§Ù… Ù…Ù†Â» Ù‡Ù…Ú†Ù†Ø§Ù† Ú©Ø§Ø± Ù…ÛŒâ€ŒÚ©Ù†Ù†Ø¯.'
      : 'Ø®Ø§Ù…ÙˆØ´ Ø§Ø³ØªØ› Ø§Ø¹Ù„Ø§Ù†â€ŒÙ‡Ø§ Ø¹Ø§Ø¯ÛŒ Ø§Ø±Ø³Ø§Ù„ Ù…ÛŒâ€ŒØ´ÙˆÙ†Ø¯. Ù‚Ø¨Ù„ Ø§Ø² ØªØ³ØªØŒ Â«Ø´Ø±ÙˆØ¹ ØªØ³ØªÂ» Ø±Ø§ Ø¨Ø²Ù†ÛŒØ¯ ØªØ§ Ø´Ø±ÛŒÚ© Ø´Ù…Ø§ Ù¾ÛŒØ§Ù… Ø¢Ø²Ù…Ø§ÛŒØ´ÛŒ Ù†Ú¯ÛŒØ±Ø¯.';
    btn.textContent = paused ? 'Ù¾Ø§ÛŒØ§Ù† ØªØ³Øª (ÙØ¹Ø§Ù„â€ŒØ³Ø§Ø²ÛŒ Ù…Ø¬Ø¯Ø¯)' : 'Ø´Ø±ÙˆØ¹ ØªØ³Øª (Ø¨ÛŒâ€ŒØµØ¯Ø§)';
    btn.className = paused ? 'btn primary' : 'btn';
  }

  async function toggleTelegramPaused() {
    /* client-side gate (the server enforces it too via RLS, migration 007) */
    if (!App.isAdmin) { UI.toast('Ø§ÛŒÙ† Ú¯Ø²ÛŒÙ†Ù‡ ÙÙ‚Ø· Ø¨Ø±Ø§ÛŒ Ø§Ø¯Ù…ÛŒÙ† Ø§Ø³Øª', 'warn'); return; }
    var paused = isTelegramPaused();
    if (!paused) {
      var yes = await UI.confirm(
        'Ø§Ø¹Ù„Ø§Ù†â€ŒÙ‡Ø§ÛŒ Ø®ÙˆØ¯Ú©Ø§Ø± (Ù¾ÛŒØ§Ù… Ø´Ø±ÛŒÚ©ØŒ Ù¾ÛŒØ§Ù… Ú©Ø§Ù†Ø§Ù„ Ùˆ Ø§Ø¹Ù„Ø§Ù† Ú¯ÙˆØ´ÛŒ Ø§Ùˆ) ØªØ§ Ù¾Ø§ÛŒØ§Ù† ØªØ³Øª Ø§Ø±Ø³Ø§Ù„ Ù†Ù…ÛŒâ€ŒØ´ÙˆØ¯. Â«Ø§Ø¹Ù„Ø§Ù† Ø¢Ø²Ù…Ø§ÛŒØ´ÛŒÂ» Ùˆ ÙØ§Ú©ØªÙˆØ± Ø®ÙˆØ¯ØªØ§Ù† Ù‡Ù…Ú†Ù†Ø§Ù† Ú©Ø§Ø± Ù…ÛŒâ€ŒÚ©Ù†Ø¯.',
        { title: 'Ø´Ø±ÙˆØ¹ ØªØ³Øª Ø¨ÛŒâ€ŒØµØ¯Ø§', okLabel: 'Ø´Ø±ÙˆØ¹ ØªØ³Øª' });
      if (!yes) return;
    }
    await UI.withBusy($('#tg-pause-toggle'), async function () {
      try {
        await DB.setTelegramPaused(!paused);
        UI.toast(!paused ? 'Ø­Ø§Ù„Øª ØªØ³Øª ÙØ¹Ø§Ù„ Ø´Ø¯Ø› Ø§Ø¹Ù„Ø§Ù†â€ŒÙ‡Ø§ Ø¨ÛŒâ€ŒØµØ¯Ø§ Ø´Ø¯Ù†Ø¯' : 'Ø­Ø§Ù„Øª ØªØ³Øª ØªÙ…Ø§Ù… Ø´Ø¯Ø› Ø§Ø¹Ù„Ø§Ù†â€ŒÙ‡Ø§ ÙØ¹Ø§Ù„ Ø´Ø¯Ù†Ø¯', 'ok');
        refreshTelegramPaused();
      } catch (e) { showErr(e); throw e; }
    });
  }

  /* --------------------------------- PART B: admin audit log (010) */
  function auditActionFa(a) {
    return a === 'edit' ? 'ÙˆÛŒØ±Ø§ÛŒØ´' : (a === 'delete' ? 'Ø­Ø°Ù' : (a === 'restore' ? 'Ø¨Ø§Ø²Ú¯Ø±Ø¯Ø§Ù†ÛŒ' : a));
  }

  /* short diff of changed fields for edits (max 4 Persian labels) */
  function auditDiff(row) {
    if (row.action !== 'edit' || !row.before || !row.after) return '';
    var keys = {};
    Object.keys(row.before).forEach(function (k) { keys[k] = true; });
    Object.keys(row.after).forEach(function (k) { keys[k] = true; });
    var skip = { id: 1, created_at: 1, last_actor: 1, status_history: 1, tg_channel_hash: 1, pinned_at: 1 };
    var changed = Object.keys(keys).filter(function (k) {
      if (skip[k]) return false;
      return JSON.stringify(row.before[k]) !== JSON.stringify(row.after[k]);
    });
    return changed.slice(0, 4).map(adminFieldFa).join('ØŒ ') +
      (changed.length > 4 ? 'â€¦' : '');
  }

  function auditName(row) {
    var src = row.after || row.before || {};
    if (row.entity === 'order') return src.customer || 'â€”';
    return src.name || 'â€”';
  }

  async function refreshAuditLog() {
    var list = $('#audit-list');
    if (!list) return;
    list.innerHTML = '';
    list.appendChild(el('p', { class: 'hint', text: 'Ø¯Ø± Ø­Ø§Ù„ Ø¨Ø§Ø±Ú¯Ø°Ø§Ø±ÛŒâ€¦' }));
    try {
      var rows = await DB.adminListAudit(100) || [];
      list.innerHTML = '';
      if (!rows.length) {
        list.appendChild(el('p', { class: 'hint', text: 'ØªØºÛŒÛŒØ±ÛŒ Ø«Ø¨Øª Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª.' }));
        return;
      }
      rows.forEach(function (r) {
        var head = el('div', { class: 'name',
          text: (r.entity === 'order' ? 'Ø³ÙØ§Ø±Ø´ Â«' + auditName(r) + 'Â»' : 'Ù…Ø­ØµÙˆÙ„ Â«' + auditName(r) + 'Â»') +
                ' â€” ' + auditActionFa(r.action) });
        var meta = el('div', { class: 'meta',
          text: UI.fmtDateTime(r.at) + (r.action === 'edit' && auditDiff(r) ? ' Â· ' + auditDiff(r) : '') });
        var item = el('div', { class: 'line-item' }, el('div', { class: 'grow' }, head, meta));
        if (r.action === 'delete') {
          item.appendChild(el('button', {
            class: 'btn tiny', type: 'button', text: 'Ø¨Ø§Ø²Ú¯Ø±Ø¯Ø§Ù†ÛŒ',
            'aria-label': 'Ø¨Ø§Ø²Ú¯Ø±Ø¯Ø§Ù†ÛŒ ' + auditName(r),
            onclick: function () { adminRestoreAudit(r); }
          }));
        }
        list.appendChild(item);
      });
    } catch (e) { showErr(e); list.innerHTML = ''; }
  }

  async function adminRestoreAudit(r) {
    var yes = await UI.confirm(
      (r.entity === 'order' ? 'Ø³ÙØ§Ø±Ø´ Â«' + auditName(r) + 'Â»' : 'Ù…Ø­ØµÙˆÙ„ Â«' + auditName(r) + 'Â»') +
      ' Ø¨Ø§ Ù‡Ù…Ø§Ù† Ø´Ù†Ø§Ø³Ù‡ Ø¨Ø§Ø²Ú¯Ø±Ø¯Ø§Ù†Ø¯Ù‡ Ø´ÙˆØ¯ØŸ',
      { title: 'Ø¨Ø§Ø²Ú¯Ø±Ø¯Ø§Ù†ÛŒ', okLabel: 'Ø¨Ø§Ø²Ú¯Ø±Ø¯Ø§Ù†ÛŒ' });
    if (!yes) return;
    try {
      if (r.entity === 'order') {
        await DB.adminRestoreOrder(r.id);
        UI.toast('Ø³ÙØ§Ø±Ø´ Ø¨Ø§Ø²Ú¯Ø±Ø¯Ø§Ù†Ø¯Ù‡ Ø´Ø¯', 'ok');
        await DB.loadOrders();
        repaintOrders();
      } else {
        await DB.adminRestoreProduct(r.id);
        UI.toast('Ù…Ø­ØµÙˆÙ„ Ø¨Ø§Ø²Ú¯Ø±Ø¯Ø§Ù†Ø¯Ù‡ Ø´Ø¯', 'ok');
      }
      refreshAuditLog();
      if (window.App$ && App$.refresh) App$.refresh(false);
    } catch (e) { showErr(e); }
  }

  /* -------------------------------------------- 9.5: phone notifications */
  async function refreshPush() {
    var box = $('#push-status'), acts = $('#push-actions');
    if (!box || !acts) return;
    acts.innerHTML = '';

    if (!DB.pushSupported()) {
      box.textContent = 'Ù…Ø±ÙˆØ±Ú¯Ø± Ø¯Ø³ØªÚ¯Ø§Ù‡ Ø´Ù…Ø§ Ø§Ø¹Ù„Ø§Ù† ÙˆØ¨ Ø±Ø§ Ù¾Ø´ØªÛŒØ¨Ø§Ù†ÛŒ Ù†Ù…ÛŒâ€ŒÚ©Ù†Ø¯.';
      return;
    }

    var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) === true ||
      navigator.standalone === true;
    if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !standalone) {
      box.textContent = 'Ø§Ø¨ØªØ¯Ø§ Ø§Ù¾ Ø±Ø§ Ø¨Ù‡ ØµÙØ­Ù‡ Ø§ØµÙ„ÛŒ Ø§Ø¶Ø§ÙÙ‡ Ú©Ù†ÛŒØ¯: Ø¯Ú©Ù…Ù‡ Ø§Ø´ØªØ±Ø§Ú©â€ŒÚ¯Ø°Ø§Ø±ÛŒ (Share)ØŒ ' +
        'Ø³Ù¾Ø³ Add to Home ScreenØŒ Ùˆ Ø¨Ø¹Ø¯ Ø§Ù¾ Ø±Ø§ Ø§Ø² ØµÙØ­Ù‡ Ø§ØµÙ„ÛŒ Ø¨Ø§Ø² Ú©Ù†ÛŒØ¯.';
      return;
    }

    var perm = DB.pushPermission();
    if (perm === 'denied') {
      box.textContent = 'Ø§Ø¬Ø§Ø²Ù‡ Ø§Ø¹Ù„Ø§Ù† Ø±Ø¯ Ø´Ø¯Ù‡ Ø§Ø³Øª. Ø¨Ø±Ø§ÛŒ ÙØ¹Ø§Ù„â€ŒØ³Ø§Ø²ÛŒØŒ Ø¨Ù‡ ØªÙ†Ø¸ÛŒÙ…Ø§Øª Ú¯ÙˆØ´ÛŒ ' +
        '(Settings â†’ Notifications) Ø¨Ø±ÙˆÛŒØ¯ Ùˆ Ø§ÛŒÙ† Ø§Ù¾ Ø±Ø§ Ù…Ø¬Ø§Ø² Ú©Ù†ÛŒØ¯.';
      return;
    }

    if (perm === 'default') {
      box.textContent = 'Ø¨Ø±Ø§ÛŒ Ø¯Ø±ÛŒØ§ÙØª Ø§Ø¹Ù„Ø§Ù† Ø±ÙˆÛŒ Ø§ÛŒÙ† Ø¯Ø³ØªÚ¯Ø§Ù‡ØŒ Ø¯Ú©Ù…Ù‡ Ø²ÛŒØ± Ø±Ø§ Ø¨Ø²Ù†ÛŒØ¯.';
      acts.appendChild(el('button', {
        class: 'btn primary', id: 'push-enable', type: 'button', text: 'ÙØ¹Ø§Ù„â€ŒØ³Ø§Ø²ÛŒ Ø§Ø¹Ù„Ø§Ù†',
        onclick: enablePush
      }));
      return;
    }

    /* permission granted */
    var sub = null;
    try {
      var reg = await navigator.serviceWorker.ready;
      sub = await reg.pushManager.getSubscription();
    } catch (e) { sub = null; }

    if (!sub && !DB.vapidKey()) {
      box.textContent = 'Ú©Ù„ÛŒØ¯ Ø§Ø¹Ù„Ø§Ù† (VAPID) Ù‡Ù†ÙˆØ² Ø¯Ø± Ø§Ø¨ØªØ¯Ø§ÛŒ ÙØ§ÛŒÙ„ app.js ØªÙ†Ø¸ÛŒÙ… Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª.';
      return;
    }
    if (!sub) {
      box.textContent = 'Ø§Ø¬Ø§Ø²Ù‡ Ø§Ø¹Ù„Ø§Ù† Ø¯Ø§Ø¯Ù‡ Ø´Ø¯Ù‡ Ø§Ù…Ø§ Ù‡Ù†ÙˆØ² Ø«Ø¨Øª Ù†Ø´Ø¯Ù‡ Ø§Ø³ØªØ› Ø¯Ú©Ù…Ù‡ Ø²ÛŒØ± Ø±Ø§ Ø¨Ø²Ù†ÛŒØ¯.';
      acts.appendChild(el('button', {
        class: 'btn primary', id: 'push-enable', type: 'button', text: 'ÙØ¹Ø§Ù„â€ŒØ³Ø§Ø²ÛŒ Ø§Ø¹Ù„Ø§Ù†',
        onclick: enablePush
      }));
      return;
    }

    box.textContent = 'ÙØ¹Ø§Ù„ Ø§Ø³ØªØ› Ø§Ø¹Ù„Ø§Ù†â€ŒÙ‡Ø§ Ø±ÙˆÛŒ Ø§ÛŒÙ† Ø¯Ø³ØªÚ¯Ø§Ù‡ Ù†Ù…Ø§ÛŒØ´ Ø¯Ø§Ø¯Ù‡ Ù…ÛŒâ€ŒØ´ÙˆÙ†Ø¯.';
    acts.appendChild(el('button', {
      class: 'btn', id: 'push-disable', type: 'button', text: 'ØºÛŒØ±ÙØ¹Ø§Ù„â€ŒØ³Ø§Ø²ÛŒ',
      onclick: disablePush
    }));
    acts.appendChild(el('button', {
      class: 'btn', id: 'push-test', type: 'button', text: 'Ø§Ø±Ø³Ø§Ù„ Ø§Ø¹Ù„Ø§Ù† Ø¢Ø²Ù…Ø§ÛŒØ´ÛŒ',
      onclick: testPush
    }));
  }

  async function enablePush(btn) {
    await UI.withBusy(btn, async function () {
      try {
        var res = await DB.enablePush();
        if (res.permission === 'unsupported') {
          UI.toast('Ù…Ø±ÙˆØ±Ú¯Ø± Ø´Ù…Ø§ Ø§Ø¹Ù„Ø§Ù† ÙˆØ¨ Ø±Ø§ Ù¾Ø´ØªÛŒØ¨Ø§Ù†ÛŒ Ù†Ù…ÛŒâ€ŒÚ©Ù†Ø¯', 'warn');
        } else if (res.permission !== 'granted') {
          UI.toast('Ø§Ø¬Ø§Ø²Ù‡ Ø§Ø¹Ù„Ø§Ù† Ø¯Ø§Ø¯Ù‡ Ù†Ø´Ø¯Ø› Ø§Ø² ØªÙ†Ø¸ÛŒÙ…Ø§Øª Ú¯ÙˆØ´ÛŒ Ù…ÛŒâ€ŒØªÙˆØ§Ù†ÛŒØ¯ ÙØ¹Ø§Ù„ Ú©Ù†ÛŒØ¯', 'warn', 5000);
        } else if (!res.subscription) {
          UI.toast('Ú©Ù„ÛŒØ¯ Ø§Ø¹Ù„Ø§Ù† (VAPID) Ø¯Ø± app.js ØªÙ†Ø¸ÛŒÙ… Ù†Ø´Ø¯Ù‡ Ø§Ø³Øª', 'warn', 5000);
        } else {
          UI.toast('Ø§Ø¹Ù„Ø§Ù† Ø±ÙˆÛŒ Ú¯ÙˆØ´ÛŒ ÙØ¹Ø§Ù„ Ø´Ø¯', 'ok');
        }
        refreshPush();
      } catch (e) { showErr(e); refreshPush(); }
    });
  }

  async function disablePush(btn) {
    await UI.withBusy(btn, async function () {
      try {
        await DB.disablePush();
        UI.toast('Ø§Ø¹Ù„Ø§Ù† Ø±ÙˆÛŒ Ú¯ÙˆØ´ÛŒ ØºÛŒØ±ÙØ¹Ø§Ù„ Ø´Ø¯', 'ok');
        refreshPush();
      } catch (e) { showErr(e); refreshPush(); }
    });
  }

  async function testPush(btn) {
    await UI.withBusy(btn, async function () {
      try {
        var res = await DB.testNotify();
        var sent = (res && res.push && res.push.sent) || 0;
        var failed = (res && res.push && res.push.failed) || 0;
        var tg = !!(res && res.telegram === 'sent');
        var parts = [tg ? 'Ù¾ÛŒØ§Ù… ØªÙ„Ú¯Ø±Ø§Ù… Ø§Ø±Ø³Ø§Ù„ Ø´Ø¯' : 'ØªÙ„Ú¯Ø±Ø§Ù… ÙˆØµÙ„ Ù†ÛŒØ³Øª'];
        var line = 'Ø§Ø¹Ù„Ø§Ù† Ú¯ÙˆØ´ÛŒ: ' + UI.toFaDigits(sent) + ' Ø¯Ø³ØªÚ¯Ø§Ù‡';
        if (failed) line += 'ØŒ ' + UI.toFaDigits(failed) + ' Ù†Ø§Ù…ÙˆÙÙ‚';
        parts.push(line);
        UI.toast('Ø§Ø¹Ù„Ø§Ù† Ø¢Ø²Ù…Ø§ÛŒØ´ÛŒ â€” ' + parts.join(' Â· '), (tg || sent > 0) ? 'ok' : 'warn', 6000);
      } catch (e) { showErr(e); }
    });
  }

  return {
    products: products,
    neworder: neworder,
    orders: orders,
    accounts: accounts,
    reports: reports,
    settings: settings
  };
})();
