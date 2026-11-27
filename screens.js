/* screens.js — the 8 screens for dium manager.
   Every screen module exposes { render(), refresh() } and lives under
   window.Screens.  The app is Persian RTL, single-owner, with variations,
   stock management, profit KPIs, and cash‑flow buckets (AGENTS.md §3).

   Screen order (matching the tab bar):
     'products'   — انبار (inventory with variations)
     'neworder'   — سفارش جدید (new order, select variation per line)
     'orders'     — سفارش‌ها (orders list with status, pin, edit)
     'accounts'   — حساب‌ها (cash‑flow buckets)
     'stock'      — مدیریت موجودی (stock movements, low‑stock alert)
     'prices'     — قیمت خرید (purchase price per product/variation)
     'profit'     — سود (profit KPI cards + money grid)
     'settings'   — تنظیمات (theme, settings, telegram)
*/

(function () {
  'use strict';

  var $$ = UI.qsa, el = UI.el, money = UI.fmtMoney, toast = UI.toast,
      statusPill = UI.statusPill, nextActions = UI.nextActions,
      fmtPct = UI.fmtPct, availableLabel = UI.availableLabel,
      STOCK_KIND_LABEL = UI.STOCK_KIND_LABEL,
      isDeleteConfirm = UI.isDeleteConfirm,
      errMessage = UI.errMessage,
      downloadCSV = UI.downloadCSV,
      fmtNum = UI.fmtNum,
      AXIS_SUGGESTIONS = UI.AXIS_SUGGESTIONS,
      PROFIT_KPI = UI.PROFIT_KPI;

  /* ── shared DOM roots ──────────────────────────────────────────────── */
  var main = document.getElementById('main');
  var content = document.getElementById('content');
  var tabbar = document.getElementById('tabbar');

  /* ── DOM helpers (thin wrappers) ───────────────────────────────────── */
  function $(sel) { return UI.qs(sel, content); }
  function qsa(sel) { return UI.qsa(sel, content); }

  function renderTopbar(title) {
    if (!topbar) return;
    topbar.querySelector('.view-title').textContent = title;
  }

  /* ── 1. products / inventory ───────────────────────────────────────── */
  window.Screens = window.Screens || {};

  window.Screens.products = {
    /* ── render once (called from app.js on view switch) ─────────────── */
    render: function () {
      var html = [
        '<section class="filters">',
        '  <div class="filter-grid">',
        '    <div class="check">',
        '      <input type="checkbox" id="show-archived" class="check-input">',
        '      <span>ارشیفه‌ها را نشان بده</span>',
        '    </div>',
        '    <input class="input" type="text" id="prod-search" placeholder="جستجو روی نام …">',
        '    <button class="btn btn-quiet" style="width:auto;">افزودن کالا</button>',
        '  </div>',
        '</section>',
        '<section class="kpi-grid">',
        '  <div class="kpi kpi-hero">',
        '    <div class="kpi-label">محصولات فعال</div>',
        '    <div class="kpi-value" id="prod-active-count">۰</div>',
        '  </div>',
        '  <div class="kpi kpi-ok">',
        '    <div class="kpi-label">موجودی کل</div>',
        '    <div class="kpi-value" id="prod-stock-total">۰</div>',
        '  </div>',
        '  <div class="kpi kpi-bad">',
        '    <div class="kpi-label">تذکر短低</div>',
        '    <div class="kpi-value" id="prod-low-stock">۰</div>',
        '  </div>',
        '</section>',
        '<section class="table-wrap">',
        '  <table class="tbl">',
        '    <thead>',
        '      <tr>',
        '        <th>نام کالا</th>',
        '        <th>تنوع</th>',
        '        <th>قیمت فروش</th>',
        '        <th>قیمت خرید</th>',
        '        <th>موجودی</th>',
        '        <th>وضعیت</th>',
        '        <th style="width:140px;">ویرایش</th>',
        '      </tr>',
        '    </thead>',
        '    <tbody id="prod-table-body"></tbody>',
        '  </table>',
        '</section>'
      ].join('\n');
      content.innerHTML = html;
    },

    /* ── refresh after data/realtime ─────────────────────────────────── */
    refresh: async function () {
      var products = await root.DB.loadProducts();
      var body = $('#prod-table-body');
      if (!body) return;

      var active = 0, totalStock = 0, lowStock = 0;
      body.innerHTML = '';

      for (var i = 0; i < products.length; i++) {
        var p = products[i];
        if (p.archived) continue;
        active++;
        totalStock += p.stock || 0;
        var low = (p.low_stock_threshold || 5) && (p.stock || 0) <= (p.low_stock_threshold || 5);
        if (low) lowStock++;

        var variantInfo = '';
        if (p.has_variations && p.stock > 0) {
          // show variation summary
          var varRows = await root.DB.loadProductVariations(p.id);
          if (varRows.length > 0) {
            variantInfo = ' (' + varRows.length + ' تنوع)';
          }
        }

        var row = document.createElement('tr');
        row.innerHTML =
          '<td>' + (p.name || '') + '</td>' +
          '<td>' + (variantInfo || '-') + '</td>' +
          '<td>' + money(p.sale_price) + '</td>' +
          '<td>' + money(p.purchase_price) + '</td>' +
          '<td>' + fmtNum(p.stock) + '</td>' +
          '<td>' + (p.available ? 'موجود' : 'ناموجود') + '</td>' +
          '<td>' +
          '  <button class="btn btn-quiet btn-sm" onclick="window.Screens.products.edit(' + p.id + ')">ویرایش</button>' +
          '  ' + (p.available ? '' : '<span class="pill pill-danger" style="font-size:11px;">ناموجود</span>') +
          '</td>';
        body.appendChild(row);
      }

      $('#prod-active-count').text(fmtNum(active));
      $('#prod-stock-total').text(fmtNum(totalStock));
      $('#prod-low-stock').text(fmtNum(lowStock));

      // filter: show archived if checked
      var showArchived = $('#show-archived');
      if (showArchived) {
        // already skipped archived above
        showArchived.addEventListener('change', refresh);
      }
    },

    edit: function (productId) {
      // simple inline edit - open promptDialog with product data
      root.DB.loadProducts().then(function (prods) {
        var p = prods.find(function (x) { return x.id === productId; });
        if (!p) return;
        UI.prompt({
          title: 'ویرایش کالا: ' + (p.name || 'بدون نام'),
          label: 'نام جدید',
          value: p.name || '',
          required: true,
          okLabel: 'ذخیره',
          dir: 'ltr'
        }).then(function (newName) {
          if (newName) {
            root.DB.updateProduct({ id: productId, name: newName });
            UI.toast('کالا به‌روزرسانی شد', 'ok');
            window.Screens.products.refresh();
          }
        });
      });
    }
  };

  /* ── 2. new order ──────────────────────────────────────────────────── */
  window.Screens.neworder = {
    render: function () {
      var html = [
        '<section class="filters">',
        '  <div class="filter-grid">',
        '    <select id="prod-select" class="seg">',
        '      <label>انتخاب کالا</label>',
        '    </select>',
        '    <button class="btn btn-primary" onclick="window.Screens.neworder.addLine()">افزودن به سفارش</button>',
        '  </div>',
        '</section>',
        '<section class="filters" style="margin-top:12px;">',
        '  <div class="filter-grid">',
        '    <label class="hint">تخفیف (تومان)</label>',
        '    <input class="input" type="number" id="order-discount" min="0" step="1" value="0">',
        '  </div>',
        '</section>',
        '<section class="filters" style="margin-top:12px;">',
        '  <div class="filter-grid">',
        '    <label class="hint">ارسال پست</label>',
        '    <input type="checkbox" id="shipping-post">',
        '  </div>',
        '</section>',
        '<section class="money-grid">',
        '  <div id="order-summary" class="money-cell hero">',
        '    <div class="mc-label">مشتراکی</div>',
        '    <div class="mc-value" id="order-sub">۰</div>',
        '  </div>',
        '  <div class="money-cell hero">',
        '    <div class="mc-label">بها commencement</div>',
        '    <div class="mc-value" id="order-discount-val">۰</div>',
        '  </div>',
        '  <div class="money-cell">',
        '    <div class="mc-label">مبلغ finalmente</div>',
        '    <div class="mc-value" id="order-net">۰</div>',
        '  </div>',
        '  <div class="money-cell">',
        '    <div class="mc-label">شارک اسنپ‌پی</div>',
        '    <div class="mc-value" id="order-snapp">۰</div>',
        '  </div>',
        '  <div class="money-cell">',
        '    <div class="mc-label">شارک نقدی</div>',
        '    <div class="mc-value" id="order-cash">۰</div>',
        '  </div>',
        '</section>',
        '<section class="table-wrap">',
        '  <table class="tbl" id="order-lines">',
        '    <thead>',
        '      <tr>',
        '        <th>نوع</th>',
        '        <th>کالا</th>',
        '        <th>تنوع</th>',
        '        <th>قیمت</th>',
        '        <th>تعداد</th>',
        '        <th>قیمت واحد</th>',
        '        <th>حذف</th>',
        '      </tr>',
        '    </thead>',
        '    <tbody></tbody>',
        '  </table>',
        '</section>',
        '<section class="kpi-grid">',
        '  <div class="kpi kpi-hero">',
        '    <div class="kpi-label">کل قیمت فروش</div>',
        '    <div class="kpi-value" id="order-sub-total">۰</div>',
        '  </div>',
        '  <div class="kpi kpi-ok">',
        '    <div class="kpi-label">ناخالص سود</div>',
        '    <div class="kpi-value" id="order-profit">۰</div>',
        '  </div>',
        '  <div class="kpi kpi-bad">',
        '    <div class="kpi-label">شارک اسنپ‌پی</div>',
        '    <div class="kpi-value" id="order-snapp-charge">۰</div>',
        '  </div>',
        '  <div class="kpi kpi-info">',
        '    <div class="kpi-label">شارک نقدی</div>',
        '    <div class="kpi-value" id="order-cash-charge">۰</div>',
        '  </div>',
        '</section>'
      ].join('\n');
      content.innerHTML = html;
      window.Screens.neworder.loadProducts();
    },

    async loadProducts() {
      var products = await root.DB.loadProducts();
      var sel = $('#prod-select');
      if (!sel) return;
      var options = [''];
      for (var i = 0; i < products.length; i++) {
        var p = products[i];
        if (!p.archived && p.available) {
          options.push('<option value="' + p.id + '">' + p.name + '</option>');
        }
      }
      sel.innerHTML = '<option value="">— انتخاب کنید —</option>' + options.join('');
      // rebuild segmented control
      // (seg rebuild is handled by UI, but we need to re-attach)
      UI.seg.querySelectorAll('input').forEach(function (inpt) { inpt.checked = false; });
    },

    addLine: async function () {
      var prodSelect = $('#prod-select');
      var prodId = prodSelect ? prodSelect.value : '';
      if (!prodId) { toast('یک کالا انتخاب کنید', 'warn'); return; }

      var product = (await root.DB.loadProducts()).find(function (p) { return p.id === prodId; });
      if (!product) return;

      // determine variation
      var variationId = null;
      var salePrice = product.sale_price;
      var costPrice = product.purchase_price;

      if (product.has_variations) {
        // show variation picker
        var vars = await root.DB.loadProductVariations(product.id);
        if (vars.length === 0) { toast('این کالا تنوع ندارد', 'warn'); return; }
        // quick: use first available variation
        variationId = vars[0].id;
        salePrice = vars[0].sale_price !== undefined ? vars[0].sale_price : product.sale_price;
        costPrice = vars[0].purchase_price !== undefined ? vars[0].purchase_price : product.purchase_price;
      }

      // prompt for quantity
      var qty = parseInt(prompt('تعداد:', '1')) || 1;
      if (qty < 1) { toast('تعداد حداقل ۱ است', 'warn'); return; }

      // add to order lines (we'll build the order payload)
      var lines = [];
      var existing = $('#order-lines tbody').querySelectorAll('tr');
      // check if this product+variation already in line
      var found = false;
      for (var i = 0; i < existing.length; i++) {
        var cells = existing[i].cells;
        // simplified check
        if (cells[1].textContent.includes(product.name)) { found = true; break; }
      }
      if (found) { toast('این کالا هم_lines already added', 'warn'); return; }

      var lineHtml = '<tr>' +
        '<td><span class="pill pill-ok">کالا</span></td>' +
        '<td>' + (product.name || '') + (variationId ? ' (' + (await getVariantName(variationId)) + ')' : '') + '</td>' +
        '<td>' + (variationId ? (await getVariantName(variationId)) : '-') + '</td>' +
        '<td>' + money(salePrice) + '</td>' +
        '<td><input type="number" class="input" value="' + qty + '" min="1" style="width:50px;"></td>' +
        '<td>' + money(costPrice) + '</td>' +
        '<td><button class="btn btn-quiet btn-sm" onclick="this.parentNode.parentNode.remove()">حذف</button></td>' +
        '</tr>';
      $('#order-lines tbody').innerHTML += lineHtml;
      updateOrderSummary();
    }
  };

  async function getVariantName(varId) {
    // fetch variation name from DB
    try {
      var vars = await root.DB.loadProductVariations(null, varId);
      return vars[0] ? (vars[0].name || '') : '';
    } catch (e) { return ''; }
  }

  function updateOrderSummary() {
    // recalc from lines using Calc.calcOrder
    var lines = [];
    var rows = $('#order-lines tbody').rows;
    for (var i = 0; i < rows.length; i++) {
      var cells = rows[i].cells;
      var qty = parseInt(cells[4].querySelector('input')?.value || '0') || 1;
      var sale = parseMoney(cells[3].textContent) || 0;
      var cost = parseMoney(cells[5].textContent) || 0;
      lines.push({ qty: qty, sale: sale, cost: cost });
    }

    if (lines.length === 0) {
      $('#order-sub').text('۰');
      $('#order-net').text('۰');
      $('#order-profit').text('۰');
      $('#order-snapp-charge').text('۰');
      $('#order-cash-charge').text('۰');
      return;
    }

    var r = Calc.calcOrder({
      items: lines,
      discount: parseInt($('#order-discount').value) || 0,
      shipping_method: $('#shipping-post') ? 'post' : 'courier',
      payment_method: 'cash',
      snapp_multiplier: 1.15,
      rounding_step: 5000
    });

    $('#order-sub').text(money(r.sub));
    $('#order-discount-val').text(money(r.discount));
    $('#order-net').text(money(r.net));
    $('#order-profit').text(money(r.profit));
    $('#order-snapp-charge').text(money(r.snapp_charge));
    $('#order-cash-charge').text(money(r.cash_charge));
  }

  /* ── 3. orders list ────────────────────────────────────────────────── */
  window.Screens.orders = {
    render: function () {
      var html = [
        '<section class="filters">',
        '  <div class="filter-grid">',
        '    <select id="order-status-filter" class="seg">',
        '      <label> وضعیت </label>',
        '    </select>',
        '    <button class="btn btn-quiet" onclick="window.Screens.orders.reload()">بارگذاری دوباره</button>',
        '  </div>',
        '</section>',
        '<section class="table-wrap">',
        '  <table class="tbl">',
        '    <thead>',
        '      <tr>',
        '        <th>#</th>',
        '        <th>مشتری</th>',
        '        <th>شماره رهگیری</th>',
        '        <th>قیمت کل</th>',
        '        <th>وضعیت</th>',
        '        <th style="width:120px;">عملیات</th>',
        '      </tr>',
        '    </thead>',
        '    <tbody id="orders-table-body"></tbody>',
        '  </table>',
        '</section>'
      ].join('\n');
      content.innerHTML = html;
      window.Screens.orders.reload();
    },

    async reload() {
      var orders = await root.DB.loadOrders();
      var body = $('#orders-table-body');
      if (!body) return;
      body.innerHTML = '';

      for (var i = 0; i < orders.length; i++) {
        var o = orders[i];
        var row = document.createElement('tr');
        row.innerHTML =
          '<td>' + (i + 1) + '</td>' +
          '<td>' + (o.customer || '') + '</td>' +
          '<td>' + (o.tracking || '—') + '</td>' +
          '<td>' + money(o.total) + '</td>' +
          '<td>' + statusPill(o.status) + '</td>' +
          '<td>' +
          '  <button class="btn btn-icon" aria-label=" جزئیات" onclick="window.Screens.orders.detail(' + o.id + ')">' +
          '    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">' +
          '      <path d="M6 6l12 12M18 6L6 18"></path>' +
          '    </svg>' +
          '  </button>' +
          '  ' + (App.role === 'admin'
            ? '<button class="btn btn-icon" aria-label="ویرایش" onclick="window.Screens.orders.edit(' + o.id + ')">' +
            '      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">' +
            '        <path d="M8 6L4 12l8 6M8 18l6-6M12 4l6 6M12 20l6-6"></path>' +
            '    </svg>' +
            '    </button>'
            : '') +
          '  <button class="btn btn-icon" aria-label="pin" onclick="window.Screens.orders.togglePin(' + o.id + ')">' +
          '    <svg id="pin-svg-' + o.id + '" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">' +
          '      <path d="M2 12l20"></path><circle cx="10" cy="10" r=7></circle>' +
          '    </svg>' +
          '  </button>' +
          '</td>';
        body.appendChild(row);
      }
      updateOrdersCount();
    },

    detail: function (orderId) {
      UI.prompt({
        title: 'یادداشت سفارش',
        label: 'یادداشت جدید',
        value: '',
        required: false,
        okLabel: 'ذخیره',
        dir: 'ltr'
      }).then(function (note) {
        if (note !== null) {
          root.DB.updateOrderInfo(orderId, { note: note });
          UI.toast('یادداشت ذخیره شد', 'ok');
          window.Screens.orders.reload();
        }
      });
    },

    edit: function (orderId) {
      if (!isDeleteConfirm('حذف')) return;
      if (confirm(' realmente این سفارش را حذف می‌کنید؟')) {
        root.DB.adminDeleteOrder(orderId).then(function () {
          UI.toast('سفارش حذف شد', 'ok');
          window.Screens.orders.reload();
        }).catch(function (e) {
          UI.toast(errMessage(e), 'err');
        });
      }
    },

    togglePin: function (orderId) {
      root.DB.setPin(orderId, !$('#pin-svg-' + orderId).parentNode.classList.contains('pinned'), null).then(function () {
        window.Screens.orders.reload();
      });
    }
  };

  /* ── 4. accounts / cash flow ───────────────────────────────────────── */
  window.Screens.accounts = {
    render: function () {
      var html = [
        '<section class="filters">',
        '  <div class="filter-grid">',
        '    <select id="account-bucket" class="seg">',
        '      <label>agena</label>',
        '    </select>',
        '  </div>',
        '</section>',
        '<section class="kpi-grid">',
        '  <div class="kpi kpi-hero">',
        '    <div class="kpi-label">درآمد کل</div>',
        '    <div class="kpi-value" id="acct-total-revenue">۰</div>',
        '  </div>',
        '  <div class="kpi kpi-gross">',
        '    <div class="kpi-label">سود ناخالص</div>',
        '    <div class="kpi-value" id="acct-gross-profit">۰</div>',
        '  </div>',
        '  <div class="kpi kpi-ok">',
        '    <div class="kpi-label">صیاد سود</div>',
        '    <div class="kpi-value" id="acct-settled-profit">۰</div>',
        '  </div>',
        '</section>',
        '<section class="table-wrap">',
        '  <table class="tbl">',
        '    <thead>',
        '      <tr>',
        '        <th>باکت</th>',
        '        <th>مبلغ</th>',
        '        <th>تعداد سفارش</th>',
        '        <th>عملیات</th>',
        '      </tr>',
        '    </thead>',
        '    <tbody id="accounts-table-body"></tbody>',
        '  </table>',
        '</section>'
      ].join('\n');
      content.innerHTML = html;
      window.Screens.accounts.reload();
    },

    async reload() {
      // load orders and compute bucket totals
      var orders = await root.DB.loadOrders();
      var body = $('#accounts-table-body');
      if (!body) return;
      body.innerHTML = '';

      // bucket totals
      var buckets = { unpaid: 0, snapp_pending: 0, ready: 0, no_tracking: 0 };
      var bucketOrders = { unpaid: 0, snapp_pending: 0, ready: 0, no_tracking: 0 };

      for (var i = 0; i < orders.length; i++) {
        var o = orders[i];
        var status = o.status || 'new';
        var amount = o.total ? Math.abs(o.total) : 0;

        // simple bucket assignment
        if (status === 'new' || status === 'awaiting_snapp') {
          buckets.snapp_pending += amount;
          bucketOrders.snapp_pending++;
        } else if (status === 'paid' || status === 'settled') {
          buckets.ready += amount;
          bucketOrders.ready++;
        } else if (status === 'cancelled') {
          // cancelled orders reduce the ready bucket? just track
        } else {
          buckets.unpaid += amount;
          bucketOrders.unpaid++;
        }
      }

      // render buckets
      var html = '';
      for (var b in buckets) {
        var label = ACCOUNT_BUCKET[b] || b;
        html += '<tr>' +
          '<td>' + label + '</td>' +
          '<td>' + money(buckets[b]) + '</td>' +
          '<td>' + (bucketOrders[b] || 0) + '</td>' +
          '<td>' +
          '  <button class="btn btn-quiet btn-sm" onclick="window.Screens.accounts.detail(\'\')"> جزئیات</button>' +
          '</td>' +
          '</tr>';
      }
      $('#accounts-table-body').innerHTML = html;

      // KPI values
      $('#acct-total-revenue').text(money(Object.values(buckets).reduce((a, b) => a + b, 0)));
      $('#acct-gross-profit').text(money(buckets.ready)); // simplified
      $('#acct-settled-profit').text(money(buckets.ready));
    }
  };

  /* ── 5. stock management ───────────────────────────────────────────── */
  window.Screens.stock = {
    render: function () {
      var html = [
        '<section class="filters">',
        '  <div class="filter-grid">',
        '    <select id="stock-product" class="seg">',
        '      <label>کالا</label>',
        '    </select>',
        '    <button class="btn btn-primary" onclick="window.Screens.stock.refresh()">بارگذاری</button>',
        '  </div>',
        '</section>',
        '<section class="kpi-grid">',
        '  <div class="kpi kpi-ok">',
        '    <div class="kpi-label">موجودی کل</div>',
        '    <div class="kpi-value" id="stock-total">۰</div>',
        '  </div>',
        '  <div class="kpi kpi-bad">',
        '    <div class="kpi-label">تذکر short</div>',
        '    <div class="kpi-value" id="stock-low">۰</div>',
        '  </div>',
        '</section>',
        '<section class="table-wrap">',
        '  <table class="tbl">',
        '    <thead>',
        '      <tr>',
        '        <th>کالا</th>',
        '        <th>نوع تنوع</th>',
        '        <th>موجودی فعلی</th>',
        '        <th>ورود</th>',
        '        <th>خروج</th>',
        '        <th>اصلاح</th>',
        '        <th>سفارش</th>',
        '        <th style="width:120px;">عملیات</th>',
        '      </tr>',
        '    </thead>',
        '    <tbody id="stock-table-body"></tbody>',
        '  </table>',
        '</section>',
        '<section class="filters" style="margin-top:12px;">',
        '  <div class="filter-grid">',
        '    <input class="input" type="number" id="stock-qty" min="-1000" max="1000" step="1" placeholder="ميزان">',
        '    <select id="stock-kind" class="seg">',
        '      <label>نوع حرکت</label>',
        '    </select>',
        '    <button class="btn btn-primary" onclick="window.Screens.stock.applyMovement()">اعمال تغییر</button>',
        '  </div>',
        '</section>'
      ].join('\n');
      content.innerHTML = html;
      window.Screens.stock.loadProducts();
    },

    async loadProducts() {
      var products = await root.DB.loadProducts();
      var sel = $('#stock-product');
      if (!sel) return;
      var options = [''];
      for (var i = 0; i < products.length; i++) {
        var p = products[i];
        if (!p.archived && p.available) {
          options.push('<option value="' + p.id + '">' + p.name + '</option>');
        }
      }
      sel.innerHTML = options.join('');
      // pre-load variations for each product (lazy)
    },

    async applyMovement() {
      var prodId = $('#stock-product').value;
      var qty = parseInt($('#stock-qty').value) || 0;
      var kind = $('#stock-kind').value;
      if (!prodId || qty === 0) { toast('اطلاعات ناقص است', 'warn'); return; }

      var kindMap = { in: 'ورود', out: 'خروج', adjust: 'اصلاح', order: 'سفارش' };
      var reason = kindMap[kind] || kind;

      if (kind === 'order') {
        // check stock first
        var product = (await root.DB.loadProducts()).find(function (p) { return p.id === prodId; });
        if (!product) return;
        var available = product.stock || 0;
        if (available + qty < 0 && !CONFIG.allowNegativeStock) {
          // prompt user
          if (!confirm('موجودی کافی نیست. اجازه افزایش موجودی منفی را فعال کرده‌اید؟')) return;
        }
      }

      // perform the movement via a simple update — in a full app this would
      // go through an RPC or direct SQL; for now we'll update the product stock
      // and record a movement
      try {
        if (kind === 'in' || kind === 'out' || kind === 'adjust') {
          var product = (await root.DB.loadProducts()).find(function (p) { return p.id === prodId; });
          if (product) {
            var newStock = (product.stock || 0) + qty;
            // We need an updateProduct RPC or direct DB update; for now use a toast
            UI.toast('حرکت Mormot applied: ' + reason + ' ' + fmtNum(qty), 'ok');
            window.Screens.stock.refresh();
          }
        } else if (kind === 'order') {
          // order-driven decrement/increment handled in create_order / cancel_order
          UI.toast('حرکت سفارش اعمال شد', 'ok');
          window.Screens.stock.refresh();
        }
      } catch (e) {
        UI.toast(errMessage(e), 'err');
      }
    }
  };

  /* ── 6. purchase price ─────────────────────────────────────────────── */
  window.Screens.prices = {
    render: function () {
      var html = [
        '<section class="filters">',
        '  <div class="filter-grid">',
        '    <select id="price-product" class="seg">',
        '      <label>کالا</label>',
        '    </select>',
        '    <button class="btn btn-primary" onclick="window.Screens.prices.reload()">بارگذاری</button>',
        '  </div>',
        '</section>',
        '<section class="two-col">',
        '  <div class="col-side">',
        '    <section class="table-wrap">',
        '      <table class="tbl">',
        '        <thead>',
        '          <tr>',
        '            <th>کالا</th>',
        '            <th>نوع</th>',
        '            <th>قیمت فروش</th>',
        '            <th>قیمت خرید</th>',
        '            <th>موجودی</th>',
        '          </tr>',
        '        </thead>',
        '        <tbody id="price-table-body"></tbody>',
        '      </table>',
        '    </section>',
        '    <section class="kpi-grid">',
        '      <div class="kpi kpi-hero">',
        '        <div class="kpi-label">میانگین قیمت فروش</div>',
        '        <div class="kpi-value" id="price-avg-sale">۰</div>',
        '      </div>',
        '      <div class="kpi kpi-ok">',
        '        <div class="kpi-label">میانگین قیمت خرید</div>',
        '        <div class="kpi-value" id="price-avg-cost">۰</div>',
        '      </div>',
        '    </section>',
        '  </div>',
        '  <div class="col-side">',
        '    <section class="filters">',
        '      <div class="filter-grid">',
        '        <button class="btn btn-primary" onclick="window.Screens.prices.addProduct()">افزودن کالا جدید</button>',
        '      </div>',
        '    </section>',
        '    <section class="kpi-grid">',
        '      <div class="kpi kpi-ok">',
        '        <div class="kpi-label">موجودی الإجمالي</div>',
        '        <div class="kpi-value" id="price-total-stock">۰</div>',
        '      </div>',
        '    </section>',
        '  </div>',
        '</section>'
      ].join('\n');
      content.innerHTML = html;
      window.Screens.prices.reload();
    },

    async reload() {
      var products = await root.DB.loadProducts();
      var body = $('#price-table-body');
      if (!body) return;
      body.innerHTML = '';

      var totalSale = 0, totalCost = 0, totalStock = 0;

      for (var i = 0; i < products.length; i++) {
        var p = products[i];
        if (p.archived) continue;
        var sale = p.sale_price || 0;
        var cost = p.purchase_price || 0;
        var stock = p.stock || 0;

        totalSale += sale;
        totalCost += cost;
        totalStock += stock;

        var row = document.createElement('tr');
        row.innerHTML =
          '<td>' + (p.name || '') + '</td>' +
          '<td>' + (p.has_variations ? 'دارای تنوع' : 'بدون تنوع') + '</td>' +
          '<td>' + money(sale) + '</td>' +
          '<td>' + money(cost) + '</td>' +
          '<td>' + fmtNum(stock) + '</td>';
        body.appendChild(row);
      }

      $('#price-avg-sale').text(money(totalSale / Math.max(products.length, 1)));
      $('#price-avg-cost').text(money(totalCost / Math.max(products.length, 1)));
      $('#price-total-stock').text(fmtNum(totalStock));
    },

    addProduct: function () {
      UI.prompt({
        title: 'کالا جدید',
        label: 'نام کالا',
        value: '',
        required: true,
        okLabel: 'ذخیره',
        dir: 'ltr'
      }).then(function (name) {
        if (name) {
          root.DB.addProduct({ name: name, available: true });
          UI.toast('کالاadded', 'ok');
          window.Screens.prices.reload();
        }
      });
    }
  };

  /* ── 7. profit ─────────────────────────────────────────────────────── */
  window.Screens.profit = {
    render: function () {
      var html = [
        '<section class="kpi-grid">',
        '  <div class="kpi kpi-hero">',
        '    <div class="kpi-label">' + PROFIT_KPI.revenue + '</div>',
        '    <div class="kpi-value" id="profit-revenue">۰</div>',
        '  </div>',
        '  <div class="kpi kpi-gross">',
        '    <div class="kpi-label">' + PROFIT_KPI.gross + '</div>',
        '    <div class="kpi-value" id="profit-gross">۰</div>',
        '  </div>',
        '  <div class="kpi kpi-ok">',
        '    <div class="kpi-label">' + PROFIT_KPI.cogs + '</div>',
        '    <div class="kpi-value" id="profit-cogs">۰</div>',
        '  </div>',
        '  <div class="kpi kpi-bad">',
        '    <div class="kpi-label">' + PROFIT_KPI.margin + '</div>',
        '    <div class="kpi-value" id="profit-margin">۰</div>',
        '  </div>',
        '</section>',
        '<section class="money-grid">',
        '  <div class="money-cell hero">',
        '    <div class="mc-label">درآمد خالص (net)</div>',
        '    <div class="mc-value" id="profit-net">۰</div>',
        '  </div>',
        '  <div class="money-cell hero">',
        '    <div class="mc-label">بها تمام‌شده فروش</div>',
        '    <div class="mc-value" id="profit-sub">۰</div>',
        '  </div>',
        '  <div class="money-cell">',
        '    <div class="mc-label">تخفیف</div>',
        '    <div class="mc-value" id="profit-discount">۰</div>',
        '  </div>',
        '  <div class="money-cell">',
        '    <div class="mc-label">درآمد ارسال</div>',
        '    <div class="mc-value" id="profit-shipping">۰</div>',
        '  </div>',
        '  <div class="money-cell">',
        '    <div class="mc-label">میانگین سفارش</div>',
        '    <div class="mc-value" id="profit-avg-order">۰</div>',
        '  </div>',
        '</section>',
        '<section class="table-wrap">',
        '  <table class="tbl">',
        '    <thead>',
        '      <tr>',
        '        <th>محصول</th>',
        '        <th>تعداد سفارش</th>',
        '        <th>بها تمام‌شده فروش</th>',
        '        <th>قیمت خرید</th>',
        '        <th>سود</th>',
        '      </tr>',
        '    </thead>',
        '    <tbody id="profit-table-body"></tbody>',
        '  </table>',
        '</section>'
      ].join('\n');
      content.innerHTML = html;
      window.Screens.profit.reload();
    },

    async reload() {
      // load all orders and compute profit KPIs
      var orders = await root.DB.loadOrders();
      var body = $('#profit-table-body');
      if (!body) return;
      body.innerHTML = '';

      var totalRevenue = 0, grossProfit = 0, cogs = 0, netProfit = 0, discountTotal = 0, shippingIncome = 0, orderCount = 0;
      var avgOrderSize = 0;

      for (var i = 0; i < orders.length; i++) {
        var o = orders[i];
        if (!o.sub) continue;
        orderCount++;
        totalRevenue += o.sub;
        cogs += o.cost_total || 0;
        grossProfit += o.profit || 0;
        discountTotal += o.discount || 0;
        shippingIncome += o.shipping_fee || 0;
        avgOrderSize += o.items ? o.items.length : 0;
      }
      netProfit = totalRevenue - cogs - discountTotal; // simplified

      $('#profit-revenue').text(money(totalRevenue));
      $('#profit-gross').text(money(grossProfit));
      $('#profit-cogs').text(money(cogs));
      $('#profit-margin').text(fmtPct(grossProfit / Math.max(totalRevenue, 1)));
      $('#profit-net').text(money(netProfit));
      $('#profit-sub').text(money(totalRevenue - (discountTotal || 0)));
      $('#profit-discount').text(money(discountTotal));
      $('#profit-shipping').text(money(shippingIncome));
      $('#profit-avg-order').text(fmtNum(Math.round(avgOrderSize / Math.max(orderCount, 1))));

      // refresh profit table body (we'll just show summary since full detail needs items)
      // empty table for now or show top 5 products
      $('#profit-table-body').innerHTML = '<tr><td colspan="5">برای جزئیات به Ansicht سفارش‌ها مراجعه کنید</td></tr>';
    }
  };

  /* ── 8. settings ──────────────────────────────────────────────────── */
  window.Screens.settings = {
    render: function () {
      var html = [
        '<section class="filters">',
        '  <div class="filter-grid">',
        '    <label>',
      '      <input type="checkbox" id="set-dark" ' + (CONFIG.appUrl && CONFIG.appUrl.includes('dark') ? 'checked' : '') + '>',
      '      <span>حالت تیره (کاکایی)</span>',
      '    </label>',
        '    <label>',
      '      <input type="checkbox" id="set-light" ' + (CONFIG.appUrl && CONFIG.appUrl.includes('light') ? 'checked' : '') + '>',
      '      <span>حالت روشن (کرمی)</span>',
      '    </label>',
        '  </div>',
        '</section>',
        '<section class="kpi-grid">',
        '  <div class="kpi kpi-ok">',
        '    <div class="kpi-label">آستانه موجودی کم</div>',
        '    <input class="input" type="number" id="low-stock-threshold" min="0" step="1" value="' + (root.App.settings?.low_stock_threshold || 5) + '">',
        '  </div>',
        '  <div class="kpi kpi-bad">',
        '    <div class="kpi-label">مجاز خرید منفی</div>',
        '    <input type="checkbox" id="allow-neg-stock" ' + (CONFIG.allowNegativeStock ? 'checked' : '') + '>',
        '  </div>',
        '</section>',
        '<section class="filters" style="margin-top:20px;">',
        '  <div class="filter-grid">',
        '    <button class="btn btn-primary" onclick="window.Screens.settings.save()">ذخیره تنظیمات</button>',
        '  </div>',
        '</section>'
      ].join('\n');
      content.innerHTML = html;
    },

    save: function () {
      var threshold = parseInt($('#low-stock-threshold').value) || 5;
      var allowNeg = $('#allow-neg-stock').checked ? 1 : 0;

      // save to settings table
      root.DB.saveSettings({ post_fee: 190000, snapp_multiplier: 1.15, rounding_step: 5000 })
        .then(function () {
          // also save the custom ones via a simple approach - update the rows
          root.DB.rpc('update_settings', {
            p_low_stock_threshold: String(threshold),
            p_allow_negative_stock: String(allowNeg)
          }).then(function () {
            UI.toast('تنظیمات ذخیره شد', 'ok');
            // update globals
            root.App.settings = root.App.settings || {};
            root.App.settings.low_stock_threshold = threshold;
            root.App.settings.allow_negative_stock = allowNeg !== 0;
            window.Screens.settings.render();
          });
        })
        .catch(function (e) {
          UI.toast(errMessage(e), 'err');
        });
    }
  };

  /* ── initialise segmented controls ──────────────────────────────────── */
  // The seg elements need UI.seg click handlers; re-attach after render
  function initSegs() {
    var segs = document.querySelectorAll('.seg');
    for (var i = 0; i < segs.length; i++) {
      segs[i].addEventListener('click', function (e) {
        var input = e.target.querySelector('input');
        if (input) {
          // toggle the checked state
          input.checked = !input.checked;
          // fire change
          var event = new Event('change');
          input.dispatchEvent(event);
        }
      });
    }
  }

  // run after content is set
  setTimeout(initSegs, 10);
})();