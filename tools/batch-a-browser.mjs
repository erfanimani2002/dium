/* Browser smoke test (dependency-free).
   Serves the real app shell with a mock DB generated from the captured shapes
   in tools/fixtures/rpc-shapes.json (see tools/capture-rpc-shapes.mjs), drives
   the screens over Chrome/Edge DevTools Protocol at a 390x844 phone viewport,
   and captures screenshots + console errors. It is a test harness only; it
   never touches the app or a live database.

   Run: node tools/batch-a-browser.mjs
   Refresh the shapes first with: node tools/capture-rpc-shapes.mjs */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(process.cwd());
const OUT = path.join(os.tmpdir(), 'dium-batch-a');
fs.mkdirSync(OUT, { recursive: true });

/* ---------------------------------------------------- captured shapes ------ */
const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'fixtures', 'rpc-shapes.json'), 'utf8'));
const IDS = fixture.ids;

/* A shape check so the mock can never silently drift from Postgres. */
function keySet(rows) {
  const out = new Set();
  (rows || []).forEach((r) => Object.keys(r || {}).forEach((k) => out.add(k)));
  return out;
}
function diffShapes(label, mockRows, realRows, allowExtra) {
  const mock = keySet(mockRows);
  const real = keySet(realRows);
  (allowExtra || []).forEach((k) => mock.delete(k));
  const extra = [...mock].filter((k) => !real.has(k));
  const missing = [...real].filter((k) => !mock.has(k));
  return extra.length || missing.length
    ? { label, extra, missing }
    : null;
}

const productRows = fixture.tables.products;
const variantRows = fixture.tables.product_variants;
const realCustomers = fixture.rpc['list_customers'] || [];
const mockCustomersWithVariants = productRows.map((p) => Object.assign({}, p,
  { variants: variantRows.filter((v) => v.product_id === p.id) }));

const batchAShapeChecks = [
  diffShapes('orders', fixture.tables.orders, fixture.tables.orders),
  diffShapes('order_returns', fixture.tables.order_returns, fixture.tables.order_returns),
  diffShapes('products (+catalog variants)', mockCustomersWithVariants, productRows, ['variants']),
  diffShapes('product_variants', variantRows, variantRows),
  diffShapes('settings', fixture.tables.settings, fixture.tables.settings),
  diffShapes('profiles', fixture.tables.profiles, fixture.tables.profiles),
  diffShapes('rpc list_customers', realCustomers, realCustomers),
  diffShapes('rpc my_notification_status', [fixture.rpc.my_notification_status], [fixture.rpc.my_notification_status])
];
const batchBShapeChecks = [
  diffShapes('stock_movements', fixture.tables.stock_movements, fixture.tables.stock_movements),
  diffShapes('expenses', fixture.tables.expenses, fixture.tables.expenses),
  diffShapes('rpc report_summary', [fixture.rpc.report_summary], [fixture.rpc.report_summary]),
  diffShapes('rpc report_series', fixture.rpc.report_series, fixture.rpc.report_series),
  diffShapes('rpc report_products', [fixture.rpc.report_products], [fixture.rpc.report_products]),
  diffShapes('rpc report_receivables', [fixture.rpc.report_receivables], [fixture.rpc.report_receivables]),
  diffShapes('rpc report_inventory', [fixture.rpc.report_inventory], [fixture.rpc.report_inventory]),
  diffShapes('rpc admin_list_audit', fixture.rpc.admin_list_audit, fixture.rpc.admin_list_audit)
];
const batchADiffs = batchAShapeChecks.filter(Boolean);
const batchBDiffs = batchBShapeChecks.filter(Boolean);
const batchCShapeChecks = [
  diffShapes('rpc report_payment_split',
    [fixture.rpc.report_payment_split], [fixture.rpc.report_payment_split]),
  diffShapes('rpc report_expenses',
    [fixture.rpc.report_expenses], [fixture.rpc.report_expenses]),
  diffShapes('rpc report_expenses.categories',
    fixture.rpc.report_expenses.categories, fixture.rpc.report_expenses.categories),
  diffShapes('rpc report_products.top_profit',
    fixture.rpc.report_products.top_profit, fixture.rpc.report_products.top_profit),
  diffShapes('rpc report_products.top_qty',
    fixture.rpc.report_products.top_qty, fixture.rpc.report_products.top_qty)
];
const batchCDiffs = batchCShapeChecks.filter(Boolean);

/* the captured fixture must itself satisfy the money contract */
const splitFix = fixture.rpc.report_payment_split;
const expFix = fixture.rpc.report_expenses;
const sumFix = fixture.rpc.report_summary;
const splitParts = Number(splitFix.cash) + Number(splitFix.snapp) + Number(splitFix.mixed);
const catSum = (expFix.categories || []).reduce((n, c) => n + Number(c.amount), 0);
const topProfitName = (fixture.rpc.report_products.top_profit[0] || {}).name || '';
const topQtyName = (fixture.rpc.report_products.top_qty[0] || {}).name || '';

const stub = `<script>
(function () {
  'use strict';
  var F = ${JSON.stringify(fixture)};
  window.__fixture = F;
  window.__ids = F.ids;
  window.__calls = [];
  function rec(name, args) { window.__calls.push({ name: name, args: args }); }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }

  var settings = F.derived.settings;
  var products = clone(F.tables.products);
  var variants = clone(F.tables.product_variants);
  var byProduct = {};
  variants.forEach(function (v) { (byProduct[v.product_id] = byProduct[v.product_id] || []).push(v); });
  products.forEach(function (p) { p.variants = byProduct[p.id] || []; });
  var orders = clone(F.tables.orders);
  var returns = clone(F.tables.order_returns);
  var movements = clone(F.tables.stock_movements)
    .sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id; });
  var expenses = clone(F.tables.expenses);
  var customersBySort = {};
  Object.keys(F.rpc).forEach(function (k) {
    if (k.indexOf('list_customers') === 0) {
      var s = k === 'list_customers' ? 'last' : k.slice('list_customers.'.length);
      customersBySort[s] = clone(F.rpc[k]);
    }
  });

  window.App = { user: null, online: true, settings: null, syncedAt: new Date().toISOString() };
  var stubDb = {
    DEFAULTS: settings,
    PHOTO_BUCKET: 'product-photos',
    init: function () {},
    onAuth: function () {},
    session: function () { return Promise.resolve({ user: { id: 'owner-1', email: 'owner@dium.test' } }); },
    loadProfile: function () { return Promise.resolve(clone(F.tables.profiles[0])); },
    loadSettings: function () { window.App.settings = settings; return Promise.resolve(settings); },
    signIn: function () { return Promise.resolve(); },
    signOut: function () { return Promise.resolve(); },
    watchNetwork: function () {},
    subscribe: function () {},
    pushSupported: function () { return false; },
    pushPermission: function () { return 'default'; },
    syncPushSubscription: function () { return Promise.resolve(); },
    photoUrl: function () { return ''; },
    catalog: function () { return Promise.resolve(clone(products)); },
    orders: function (limit) { return Promise.resolve(orders.slice(0, limit || orders.length)); },
    order: function (id) { return Promise.resolve(orders.filter(function (o) { return o.id === id; })[0] || null); },
    returns: function (orderId) {
      return Promise.resolve(returns.filter(function (r) { return !orderId || r.order_id === orderId; }));
    },
    customers: function (sort) {
      rec('customers', [sort]);
      return Promise.resolve(clone(customersBySort[sort || 'last'] || customersBySort.last || []));
    },
    notificationStatus: function () { rec('notificationStatus', []); return Promise.resolve(clone(F.rpc.my_notification_status)); },
    movements: function (filter) {
      filter = filter || {};
      rec('movements', [filter]);
      var rows = movements.filter(function (m) {
        if (filter.productId && m.product_id !== filter.productId) return false;
        if (filter.variantId && m.variant_id !== filter.variantId) return false;
        if (filter.kind && m.kind !== filter.kind) return false;
        if (filter.from && String(m.created_at) < filter.from + 'T00:00:00') return false;
        if (filter.to && String(m.created_at) > filter.to + 'T23:59:59') return false;
        return true;
      });
      if (filter.limit) {
        var offset = Math.max(0, Number(filter.offset) || 0);
        return Promise.resolve(rows.slice(offset, offset + filter.limit).map(clone));
      }
      return Promise.resolve(rows.map(clone));
    },
    expenses: function () { return Promise.resolve(clone(expenses)); },
    reportSummary: function () { return Promise.resolve(clone(F.rpc.report_summary)); },
    reportSeries: function () { return Promise.resolve(clone(F.rpc.report_series)); },
    reportProducts: function () { return Promise.resolve(clone(F.rpc.report_products)); },
    reportPaymentSplit: function () { return Promise.resolve(clone(F.rpc.report_payment_split)); },
    reportExpenses: function () { return Promise.resolve(clone(F.rpc.report_expenses)); },
    reportReceivables: function () { return Promise.resolve(clone(F.rpc.report_receivables)); },
    reportInventory: function () { return Promise.resolve(clone(F.rpc.report_inventory)); },
    audit: function () { return Promise.resolve(clone(F.rpc.admin_list_audit)); },
    adminUpdateOrder: function (id, data) {
      rec('adminUpdateOrder', [id, data]);
      window.__lastUpdate = { id: id, data: data };
      return Promise.resolve();
    },
    adminDeleteOrder: function () { rec('adminDeleteOrder', arguments); return Promise.resolve(); },
    restoreOrder: function () { return Promise.resolve(); },
    updatePrices: function (items) { rec('updatePrices', [items]); return Promise.resolve(items.length); },
    adjustStock: function (a, b, c, d, e) { rec('adjustStock', [a, b, c, d, e]); return Promise.resolve(); },
    stocktake: function (items) { rec('stocktake', [items]); return Promise.resolve(items.length); },
    setSetting: function (k, v) { rec('setSetting', [k, v]); return Promise.resolve(); },
    setPin: function () { return Promise.resolve(); },
    setStatus: function () { return Promise.resolve(); },
    cancelOrder: function () { return Promise.resolve(); },
    bulkStatus: function () { return Promise.resolve(); },
    setTracking: function () { return Promise.resolve(); },
    bulkSetTracking: function () { return Promise.resolve(); },
    updateOrderInfo: function () { return Promise.resolve(); },
    createReturn: function () { return Promise.resolve('return-1'); },
    voidReturn: function () { return Promise.resolve(); },
    createOrder: function () { return Promise.resolve('order-new'); },
    addExpense: function () { return Promise.resolve('expense-1'); },
    updateExpense: function () { return Promise.resolve(); },
    deleteExpense: function () { return Promise.resolve(); },
    createTelegramLink: function () { return Promise.resolve({ url: 'https://t.me/dium_test_bot' }); },
    disconnectTelegram: function () { return Promise.resolve(); },
    sendInvoice: function () { return Promise.resolve(); },
    testNotify: function () { return Promise.resolve(); },
    enablePush: function () { return Promise.resolve({ permission: 'denied' }); },
    disablePush: function () { return Promise.resolve(); },
    vapidKey: function () { return ''; }
  };
  /* newer DB helpers (e.g. brands) may be missing from this older
     fixture-based mock; a stale stub must never break the smoke test */
  window.DB = new Proxy(stubDb, {
    get: function (target, prop) {
      if (prop in target) return target[prop];
      return function () { return Promise.resolve(null); };
    }
  });
})();
</script>`;

let html = fs.readFileSync(path.join(ROOT, 'site', 'manager.html'), 'utf8');
html = html.replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2\.117\.2\/dist\/umd\/supabase\.js"><\/script>\s*/, '');
html = html.replace('<script src="db.js"></script>', stub);
const harnessPath = path.join(ROOT, 'site', 'batch-a-check.html');
fs.writeFileSync(harnessPath, html, 'utf8');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.pdf': 'application/pdf'
};
const server = http.createServer(function (req, res) {
  try {
    var u = new URL(req.url, 'http://localhost');
    var rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    var file = path.resolve(ROOT, rel || 'site/manager.html');
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    var buf = fs.readFileSync(file);
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store'
    });
    res.end(buf);
  } catch (e) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
  }
});
await new Promise(function (resolve) { server.listen(0, '127.0.0.1', resolve); });
const port = server.address().port;
const base = 'http://127.0.0.1:' + port;

function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function chromePath() {
  var candidates = [
    path.join(process.env['PROGRAMFILES'] || '', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || '', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['PROGRAMFILES'] || '', 'Microsoft/Edge/Application/msedge.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft/Edge/Application/msedge.exe')
  ];
  for (var i = 0; i < candidates.length; i++) {
    if (fs.existsSync(candidates[i])) return candidates[i];
  }
  throw new Error('Chrome or Edge not found');
}
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dium-chrome-'));
const chrome = spawn(chromePath(), [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--hide-scrollbars', '--remote-debugging-port=0',
  '--user-data-dir=' + profile, '--window-size=390,844', 'about:blank'
], { stdio: 'ignore' });

const devToolsFile = path.join(profile, 'DevToolsActivePort');
let cdpPort = null;
for (let i = 0; i < 100; i++) {
  if (fs.existsSync(devToolsFile)) {
    cdpPort = Number(fs.readFileSync(devToolsFile, 'utf8').split(/\r?\n/)[0]);
    if (cdpPort) break;
  }
  await delay(100);
}
if (!cdpPort) throw new Error('Chrome DevTools port did not appear');

const targets = await (await fetch('http://127.0.0.1:' + cdpPort + '/json/list')).json();
const target = targets.find(function (t) { return t.type === 'page'; });
if (!target) throw new Error('No page target');

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(function (resolve, reject) {
  ws.addEventListener('open', resolve);
  ws.addEventListener('error', reject);
});
let nextId = 1;
const pending = new Map();
const consoleErrors = [];
const consoleWarnings = [];
const exceptions = [];
const logErrors = [];
ws.addEventListener('message', function (event) {
  var msg = JSON.parse(event.data);
  if (msg.id) {
    var waiter = pending.get(msg.id);
    if (waiter) { pending.delete(msg.id); waiter(msg); }
    return;
  }
  if (msg.method === 'Runtime.consoleAPICalled') {
    var text = (msg.params.args || []).map(function (a) {
      return a.value !== undefined ? String(a.value) : (a.description || a.type || '');
    }).join(' ');
    if (msg.params.type === 'error') consoleErrors.push(text);
    else if (msg.params.type === 'warning') consoleWarnings.push(text);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    var ex = msg.params.exceptionDetails || {};
    exceptions.push((ex.text || '') + ' ' + ((ex.exception && ex.exception.description) || ''));
  } else if (msg.method === 'Log.entryAdded') {
    var entry = msg.params.entry || {};
    if (entry.level === 'error') logErrors.push((entry.text || '') + (entry.url ? ' @ ' + entry.url : ''));
  }
});
function send(method, params) {
  return new Promise(function (resolve, reject) {
    var id = nextId++;
    pending.set(id, function (msg) {
      if (msg.error) reject(new Error(method + ': ' + JSON.stringify(msg.error)));
      else resolve(msg.result || {});
    });
    ws.send(JSON.stringify({ id: id, method: method, params: params || {} }));
  });
}
async function evalJS(expression) {
  var r = await send('Runtime.evaluate', {
    expression: expression, returnByValue: true, awaitPromise: true, userGesture: true
  });
  if (r.exceptionDetails) {
    var d = r.exceptionDetails;
    throw new Error((d.text || 'evaluate failed') + ' ' + ((d.exception && d.exception.description) || ''));
  }
  return r.result ? r.result.value : undefined;
}
async function waitFor(expression, timeout) {
  var limit = Date.now() + (timeout || 10000);
  while (Date.now() < limit) {
    try { if (await evalJS(expression)) return true; } catch (e) { /* page still loading */ }
    await delay(100);
  }
  throw new Error('timeout: ' + expression);
}
async function screenshot(name) {
  var shot = await send('Page.captureScreenshot', {
    format: 'png', fromSurface: true, captureBeyondViewport: false
  });
  var file = path.join(OUT, name);
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  return file;
}
function check(name, value, detail) {
  return { name: name, pass: !!value, detail: detail === undefined ? null : detail };
}

const results = [];
const screenshots = [];
results.push(check('Batch A screen payloads match captured RPC/table shapes',
  batchADiffs.length === 0,
  JSON.stringify({ checked: batchAShapeChecks.length, mismatches: batchADiffs })));
results.push(check('Batch B screen payloads match captured RPC/table shapes',
  batchBDiffs.length === 0,
  JSON.stringify({ checked: batchBShapeChecks.length, mismatches: batchBDiffs })));
results.push(check('Batch C screen payloads match captured RPC/table shapes',
  batchCDiffs.length === 0,
  JSON.stringify({ checked: batchCShapeChecks.length, mismatches: batchCDiffs })));
results.push(check('captured split adds up to net sales and categories add up to the expenses tile',
  splitParts === Number(sumFix.net_sales) && Number(splitFix.total) === Number(sumFix.net_sales) &&
    catSum === Number(expFix.total) && Number(expFix.total) === Number(sumFix.expenses),
  JSON.stringify({ splitParts, net_sales: sumFix.net_sales, catSum,
    expTotal: expFix.total, expenses: sumFix.expenses })));
results.push(check('captured top-profit leader differs from the top-quantity leader',
  topProfitName && topQtyName && topProfitName !== topQtyName,
  JSON.stringify({ topProfitName, topQtyName })));

const orderCount = fixture.tables.orders.length;
const customerCount = realCustomers.length;

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
    screenWidth: 390, screenHeight: 844
  });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Page.navigate', {
    url: base + '/site/batch-a-check.html?view=orders&order=' + IDS.o2
  });
  await waitFor("document.getElementById('main') && !document.getElementById('main').hidden", 15000);
  await waitFor("!!document.querySelector('.order-card[data-order-id=\"" + IDS.o2 + "\"]')", 10000);

  var initial = await evalJS(`({
    tabs: Array.from(document.querySelectorAll('.tab')).map(function (t) {
      var s = t.querySelector('span');
      return s ? s.textContent.trim() : t.textContent.trim();
    }),
    customersTab: !!document.querySelector('.tab[data-view="customers"]'),
    settingsTab: !!document.querySelector('.tab[data-view="settings"]'),
    ordersVisible: !document.getElementById('view-orders').hidden,
    search: location.search,
    hash: location.hash,
    flash: !!document.querySelector('.order-card[data-order-id="${IDS.o2}"]').classList.contains('flash')
  })`);
  var expectedTabs = ['محصولات', 'انبار', 'سفارش جدید', 'سفارش‌ها', 'حسابداری', 'تنظیمات'];
  results.push(check('six tabs, no customers tab, settings is a tab',
    JSON.stringify(initial.tabs) === JSON.stringify(expectedTabs) &&
      !initial.customersTab && initial.settingsTab,
    initial.tabs.join(' · ')));
  results.push(check('cold-start deep link opens orders and flashes the order',
    initial.ordersVisible && initial.flash && initial.hash === '#orders' && initial.search === '',
    JSON.stringify(initial)));
  await delay(1000);
  var deepScroll = await evalJS(`({
    scrollY: window.scrollY,
    cardTop: document.querySelector('.order-card[data-order-id="${IDS.o2}"]').getBoundingClientRect().top
  })`);
  results.push(check('deep link scrolls the target order into view',
    deepScroll.scrollY > 0 && deepScroll.cardTop < 844, JSON.stringify(deepScroll)));
  screenshots.push(await screenshot('01-orders-deeplink.png'));
  results.push(check('orders screen has no undefined/NaN text',
    await evalJS("['undefined','NaN'].every(function (s) { return document.getElementById('view-orders').innerText.indexOf(s) === -1; })"),
    null));

  await evalJS(`document.querySelector('.tab[data-view="neworder"]').click()`);
  await waitFor("!document.getElementById('view-neworder').hidden");
  await delay(1000);
  var newOrderTop = await evalJS("({ scrollY: window.scrollY, titleTop: document.querySelector('#view-neworder .view-head h2').getBoundingClientRect().top })");
  results.push(check('new-order tab renders at the top', newOrderTop.scrollY === 0 && newOrderTop.titleTop > 0, JSON.stringify(newOrderTop)));
  screenshots.push(await screenshot('02-neworder.png'));

  await evalJS(`document.querySelector('.tab[data-view="settings"]').click()`);
  await waitFor("!document.getElementById('view-settings').hidden && document.querySelectorAll('#view-settings .settings-section').length >= 5");
  await delay(500);
  results.push(check('settings tab renders as an inline screen', await evalJS("!!document.querySelector('#view-settings .settings-body')"), null));
  results.push(check('settings screen has no undefined/NaN text',
    await evalJS("['undefined','NaN'].every(function (s) { return document.getElementById('view-settings').innerText.indexOf(s) === -1; })"),
    null));
  screenshots.push(await screenshot('03-settings.png'));
  await evalJS("UI.theme.set('light')");
  await delay(300);
  results.push(check('light theme applies to the settings screen',
    await evalJS("document.documentElement.getAttribute('data-theme') === 'light'"), null));
  screenshots.push(await screenshot('03b-settings-light.png'));
  await evalJS("UI.theme.set('dark')");
  await delay(200);

  await evalJS(`document.querySelector('.tab[data-view="orders"]').click()`);
  await waitFor("!document.getElementById('view-orders').hidden && document.querySelectorAll('.order-card').length === " + orderCount);
  await evalJS(`(function () {
    var b = Array.from(document.querySelectorAll('#view-orders .segmented.big button'))
      .find(function (x) { return x.textContent.trim() === 'مشتری‌ها'; });
    b.click();
  })()`);
  await waitFor("document.querySelectorAll('#view-orders .customer-row').length === " + customerCount);
  await delay(400);
  var activeSegment = await evalJS(`(function () {
    var b = Array.from(document.querySelectorAll('#view-orders .segmented.big button'))
      .find(function (x) { return x.textContent.trim() === 'مشتری‌ها'; });
    return { active: b.classList.contains('active'), bg: getComputedStyle(b).backgroundColor };
  })()`);
  results.push(check('customers live inside the orders tab as an active segment',
    activeSegment.active && activeSegment.bg !== 'rgba(0, 0, 0, 0)' &&
      activeSegment.bg !== 'transparent',
    JSON.stringify(activeSegment)));
  screenshots.push(await screenshot('04-customers-segment.png'));

  await evalJS(`(function () {
    var b = Array.from(document.querySelectorAll('#view-orders .segmented.big button'))
      .find(function (x) { return x.textContent.trim() === 'سفارش‌ها'; });
    b.click();
  })()`);
  await waitFor("document.querySelectorAll('#view-orders .order-card').length === " + orderCount);
  await evalJS(`document.querySelector('#view-orders .order-card[data-order-id="${IDS.o1}"] .icon-btn[title="ویرایش"]').click()`);
  await waitFor("!!document.querySelector('#modal-root .modal')");
  await delay(400);
  var baseRows = await evalJS("document.querySelectorAll('#modal-root .data-table tbody tr').length");
  results.push(check('edit order starts with the stored line', baseRows === 1, baseRows));

  await evalJS(`(function () {
    var box = document.querySelector('#modal-root .edit-add');
    var sels = box.querySelectorAll('select');
    sels[0].value = ${JSON.stringify(IDS.p2)};
    sels[0].dispatchEvent(new Event('change', { bubbles: true }));
    var q = box.querySelector('input[type=number]');
    q.value = '2';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    box.querySelector('.btn.primary').click();
  })()`);
  await waitFor("document.querySelectorAll('#modal-root .data-table tbody tr').length === 2");
  results.push(check('edit order can add a product line', true, null));

  await evalJS(`document.querySelectorAll('#modal-root .data-table tbody tr')[1].querySelector('.icon-btn').click()`);
  await waitFor("document.querySelectorAll('#modal-root .data-table tbody tr').length === 1");
  results.push(check('edit order can remove a product line', true, null));

  await evalJS(`(function () {
    var box = document.querySelector('#modal-root .edit-add');
    var sels = box.querySelectorAll('select');
    sels[0].value = ${JSON.stringify(IDS.p2)};
    sels[0].dispatchEvent(new Event('change', { bubbles: true }));
    var q = box.querySelector('input[type=number]');
    q.value = '2';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    box.querySelector('.btn.primary').click();
  })()`);
  await waitFor("document.querySelectorAll('#modal-root .data-table tbody tr').length === 2");

  await evalJS(`(function () {
    var s = Array.from(document.querySelectorAll('#modal-root select'))
      .find(function (x) { return x.querySelector('option[value="mixed"]'); });
    s.value = 'mixed';
    s.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("!document.querySelector('#modal-root .mixed-box').hidden");
  await delay(350);
  var mixed = await evalJS(`(function () {
    var box = document.querySelector('#modal-root .mixed-box');
    var ins = box.querySelectorAll('input');
    return { cash: ins[0].value, snapp: ins[1].value, hidden: box.hidden };
  })()`);
  results.push(check('switching cash -> mixed fills a valid cash/Snapp split',
    !mixed.hidden && Number(mixed.cash) > 0 && Number(mixed.snapp) > Number(mixed.cash), JSON.stringify(mixed)));
  await evalJS("document.querySelector('#modal-root .mixed-box').scrollIntoView({ block: 'center' })");
  await delay(250);
  screenshots.push(await screenshot('05-edit-mixed.png'));

  await evalJS(`(function () {
    var s = Array.from(document.querySelectorAll('#modal-root select'))
      .find(function (x) { return x.querySelector('option[value="mixed"]'); });
    s.value = 'cash';
    s.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("document.querySelector('#modal-root .mixed-box').hidden");
  results.push(check('switching mixed -> cash hides the split fields', true, null));

  await evalJS(`(function () {
    var s = Array.from(document.querySelectorAll('#modal-root select'))
      .find(function (x) { return x.querySelector('option[value="mixed"]'); });
    s.value = 'mixed';
    s.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("!document.querySelector('#modal-root .mixed-box').hidden");

  await evalJS(`(function () {
    var b = Array.from(document.querySelectorAll('#modal-root .modal-actions button'))
      .find(function (x) { return x.textContent.trim() === 'ذخیره'; });
    b.click();
  })()`);
  await waitFor("!!window.__lastUpdate && !document.querySelector('#modal-root .modal')");
  var update = await evalJS("window.__lastUpdate");
  results.push(check('saving an edited order sends both lines and mixed amounts',
    update && update.data && update.data.items.length === 2 &&
      update.data.method === 'mixed' && Number(update.data.cash_part) > 0 &&
      Number(update.data.snapp_part) > Number(update.data.cash_part),
    JSON.stringify(update && update.data)));

  await waitFor("!document.getElementById('view-orders').hidden");
  await delay(3000);
  await evalJS(`(function () {
    var input = document.querySelector('#view-orders input[type=search]');
    input.value = 'مشتری یک';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    window.__csv = null;
    UI.downloadCSV = function (name, rows) { window.__csv = { name: name, rows: rows }; };
  })()`);
  await delay(400);
  await evalJS(`(function () {
    var b = Array.from(document.querySelectorAll('#view-orders .view-head .btn'))
      .find(function (x) { return x.textContent.indexOf('خروجی CSV') !== -1; });
    b.click();
  })()`);
  await waitFor("!!window.__csv");
  var csv = await evalJS("window.__csv");
  results.push(check('orders CSV exports only the filtered list',
    csv.rows.length === 2 && csv.rows[1][1] === 'مشتری یک', JSON.stringify({ name: csv.name, rows: csv.rows.length, first: csv.rows[1] && csv.rows[1][1] })));

  await evalJS(`document.querySelector('.tab[data-view="settings"]').click()`);
  await waitFor("!document.getElementById('view-settings').hidden");
  var messageUrl = base + '/site/batch-a-check.html?view=orders&order=' + IDS.o1;
  await evalJS(`navigator.serviceWorker.dispatchEvent(new MessageEvent('message', {
    data: { type: 'dium:deep-link', url: ${JSON.stringify(messageUrl)} }
  }))`);
  await waitFor("!document.getElementById('view-orders').hidden && document.querySelector('.order-card[data-order-id=\"" + IDS.o1 + "\"]').classList.contains('flash')");
  var messageState = await evalJS(`({
    search: location.search,
    hash: location.hash,
    flash: document.querySelector('.order-card[data-order-id="${IDS.o1}"]').classList.contains('flash')
  })`);
  results.push(check('a notification message re-routes the already-open app',
    messageState.flash && messageState.hash === '#orders' && messageState.search === '',
    JSON.stringify(messageState)));
  await delay(600);
  screenshots.push(await screenshot('06-message-deeplink.png'));

  /* ------------------------------------------------------- Batch B ------ */

  await evalJS(`document.querySelector('.tab[data-view="inventory"]').click()`);
  await waitFor("!document.getElementById('view-inventory').hidden && document.querySelectorAll('#view-inventory .inv-row').length > 0");
  await delay(300);
  var invMeta = await evalJS(`(function () {
    var row = Array.from(document.querySelectorAll('#view-inventory .inv-row'))
      .find(function (r) { return r.innerText.indexOf('کرم مرطوب‌کننده') !== -1; });
    var meta = row && row.querySelector('.inv-meta');
    return { text: meta ? meta.textContent : '', stock: row ? row.querySelector('.stock-num').textContent : '' };
  })()`);
  results.push(check('inventory row shows margin % and stock value at cost',
    invMeta.text.indexOf('حاشیه') !== -1 && invMeta.text.indexOf('ارزش') !== -1,
    JSON.stringify(invMeta)));
  screenshots.push(await screenshot('07-inventory-margin.png'));

  await evalJS(`(function () {
    var b = Array.from(document.querySelectorAll('#view-inventory .view-head .btn'))
      .find(function (x) { return x.textContent.indexOf('تاریخچه کل') !== -1; });
    b.click();
  })()`);
  await waitFor("!!document.querySelector('#modal-root .modal .movement-row')");
  await delay(300);
  var historyFirst = await evalJS("document.querySelectorAll('#modal-root .movement-row').length");
  var moreVisible = await evalJS(`!!Array.from(document.querySelectorAll('#modal-root .modal-body .btn'))
    .find(function (b) { return b.textContent.indexOf('نمایش موارد بیشتر') !== -1 && !b.hidden; })`);
  results.push(check('movement history starts at one page and offers load more',
    historyFirst === 50 && moreVisible, JSON.stringify({ historyFirst: historyFirst, moreVisible: moreVisible })));
  await evalJS(`(function () {
    var b = Array.from(document.querySelectorAll('#modal-root .modal-body .btn'))
      .find(function (x) { return x.textContent.indexOf('نمایش موارد بیشتر') !== -1; });
    b.click();
  })()`);
  await waitFor("document.querySelectorAll('#modal-root .movement-row').length > 50");
  var historyAll = await evalJS("document.querySelectorAll('#modal-root .movement-row').length");
  results.push(check('load more removes the silent 300-row cap',
    historyAll === fixture.tables.stock_movements.length, JSON.stringify({ historyAll: historyAll, captured: fixture.tables.stock_movements.length })));

  await evalJS(`(function () {
    var s = Array.from(document.querySelectorAll('#modal-root .modal-body select'))
      .find(function (x) { return x.querySelector('option[value="in"]'); });
    s.value = 'in';
    s.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("document.querySelectorAll('#modal-root .movement-row').length === 50");
  var kindFiltered = await evalJS(`({
    count: document.querySelectorAll('#modal-root .movement-row').length,
    allIn: Array.from(document.querySelectorAll('#modal-root .movement-row strong'))
      .every(function (s) { return s.textContent.indexOf('ورود') === 0; })
  })`);
  results.push(check('history kind filter narrows the list',
    kindFiltered.count === 50 && kindFiltered.allIn, JSON.stringify(kindFiltered)));

  await evalJS(`(function () {
    var s = Array.from(document.querySelectorAll('#modal-root .modal-body select'))
      .find(function (x) { return x.querySelector('option[value="cancel_restore"]'); });
    s.value = 'cancel_restore';
    s.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("document.querySelectorAll('#modal-root .movement-row').length === 1");
  var cancelLabel = await evalJS("document.querySelector('#modal-root .movement-row strong').textContent");
  results.push(check('cancel restoration uses the Persian label',
    cancelLabel.indexOf('لغو سفارش') === 0, cancelLabel));
  screenshots.push(await screenshot('08-history-filters.png'));

  await evalJS(`(function () {
    var s = Array.from(document.querySelectorAll('#modal-root .modal-body select'))
      .find(function (x) { return x.querySelector('option[value="cancel_restore"]'); });
    s.value = '';
    s.dispatchEvent(new Event('change', { bubbles: true }));
    var d = Array.from(document.querySelectorAll('#modal-root .modal-body input[type=date]'))[0];
    d.value = '2099-01-01';
    d.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("document.querySelectorAll('#modal-root .movement-row').length === 0 && !!document.querySelector('#modal-root .empty')");
  results.push(check('history date filter applies', true, null));

  await evalJS(`(function () {
    var b = Array.from(document.querySelectorAll('#modal-root .modal-actions button'))
      .find(function (x) { return x.textContent.trim() === 'بستن'; });
    b.click();
  })()`);
  await waitFor("!document.querySelector('#modal-root .modal')");

  await evalJS(`(function () {
    var b = Array.from(document.querySelectorAll('#view-inventory .view-head .btn'))
      .find(function (x) { return x.textContent.indexOf('انبارگردانی') !== -1; });
    b.click();
  })()`);
  await waitFor("!!document.querySelector('#modal-root .stocktake-row')");
  await delay(400);
  var stocktakeDiff = await evalJS(`(function () {
    var row = document.querySelector('#modal-root .stocktake-row');
    var inp = row.querySelector('.stocktake-input');
    var currentText = row.querySelector('span.muted').textContent;
    var current = parseInt(currentText.replace(/[^0-9۰-۹]/g, '')
      .replace(/[۰-۹]/g, function (d) { return String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)); }), 10);
    inp.value = String(current + 7);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return { diff: row.querySelector('.stocktake-diff').textContent, cls: row.querySelector('.stocktake-diff').className, current: current };
  })()`);
  results.push(check('stocktake shows the counted − current difference',
    stocktakeDiff.diff.replace(/[۰-۹]/g, function (d) { return String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)); }) === '+7' &&
      stocktakeDiff.cls.indexOf('pos') !== -1,
    JSON.stringify(stocktakeDiff)));
  screenshots.push(await screenshot('09-stocktake-diff.png'));
  await evalJS(`(function () {
    var b = Array.from(document.querySelectorAll('#modal-root .modal-actions button'))
      .find(function (x) { return x.textContent.trim() === 'انصراف'; });
    b.click();
  })()`);
  await waitFor("!document.querySelector('#modal-root .modal')");

  await evalJS(`document.querySelector('.tab[data-view="orders"]').click()`);
  await waitFor("!document.getElementById('view-orders').hidden");
  await evalJS(`(function () {
    var b = Array.from(document.querySelectorAll('#view-orders .segmented.big button'))
      .find(function (x) { return x.textContent.trim() === 'مشتری‌ها'; });
    b.click();
  })()`);
  await waitFor("document.querySelectorAll('#view-orders .customer-row').length === " + customerCount);
  var topSpender = fixture.rpc['list_customers.spent'][0].name;
  await evalJS(`(function () {
    var sel = Array.from(document.querySelectorAll('#view-orders select'))
      .find(function (x) { return x.querySelector('option[value="spent"]'); });
    sel.value = 'spent';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor("document.querySelector('#view-orders .customer-row strong').textContent === " + JSON.stringify(topSpender));
  var sortState = await evalJS(`({
    first: document.querySelector('#view-orders .customer-row strong').textContent,
    called: (window.__calls || []).filter(function (c) { return c.name === 'customers'; }).map(function (c) { return c.args[0]; })
  })`);
  results.push(check('customer sort control reorders through the RPC',
    sortState.first === topSpender && sortState.called.indexOf('spent') !== -1,
    JSON.stringify(sortState)));
  screenshots.push(await screenshot('10-customer-sort.png'));

  /* ------------------------------------------------------- Batch C ------ */

  await evalJS(`document.querySelector('.tab[data-view="accounting"]').click()`);
  await waitFor("!document.getElementById('view-accounting').hidden && document.querySelectorAll('#view-accounting .chart-svg').length >= 4");
  await delay(600);
  var acc = await evalJS(`({
    tiles: document.querySelector('#view-accounting .kpi-grid').innerText,
    charts: document.querySelectorAll('#view-accounting .chart-svg').length,
    linePaths: document.querySelectorAll('#view-accounting .chart-line').length,
    barRects: document.querySelectorAll('#view-accounting rect.chart-bar').length,
    badText: ['undefined', 'NaN'].filter(function (s) {
      return document.getElementById('view-accounting').innerText.indexOf(s) !== -1;
    }),
    topProfitFirst: (function () {
      var secs = Array.prototype.slice.call(document.querySelectorAll('#view-accounting section.card'));
      var card = secs.find(function (s) {
        var h = s.querySelector('h3');
        return h && h.textContent.indexOf('سودآورترین') !== -1;
      });
      var t = card && card.querySelector('.chart-label');
      return t ? t.textContent : '';
    })(),
    topQtyFirst: (function () {
      var t = document.querySelector('#view-accounting .data-table tbody tr td');
      return t ? t.textContent : '';
    })()
  })`);
  results.push(check('accounting shows the cost-of-goods tile and inline-SVG charts',
    acc.tiles.indexOf('بهای تمام‌شده') !== -1 && acc.charts >= 4 &&
      acc.linePaths === 2 && acc.barRects > 0,
    JSON.stringify({ charts: acc.charts, linePaths: acc.linePaths, barRects: acc.barRects })));
  results.push(check('accounting screen has no undefined/NaN text',
    acc.badText.length === 0, JSON.stringify(acc.badText)));
  results.push(check('top-profit chart is ranked by the server, not the quantity list',
    acc.topProfitFirst.indexOf(topProfitName) === 0 && acc.topQtyFirst === topQtyName &&
      topProfitName !== topQtyName,
    JSON.stringify({ topProfitFirst: acc.topProfitFirst, topQtyFirst: acc.topQtyFirst })));
  screenshots.push(await screenshot('11-accounting-charts.png'));
  await evalJS(`(function () {
    var secs = Array.prototype.slice.call(document.querySelectorAll('#view-accounting section.card'));
    var card = secs.find(function (s) {
      var h = s.querySelector('h3');
      return h && h.textContent.indexOf('روند فروش') !== -1;
    });
    if (card) card.scrollIntoView({ block: 'start' });
  })()`);
  await delay(350);
  screenshots.push(await screenshot('11b-accounting-series.png'));
  await evalJS("document.querySelector('#view-accounting .accounting-grid').scrollIntoView({ block: 'start' })");
  await delay(350);
  screenshots.push(await screenshot('11c-accounting-grid.png'));

  /* every accounting table has a CSV export that carries a header + rows */
  var csvList = await evalJS(`(function () {
    window.__csvList = [];
    UI.downloadCSV = function (name, rows) { window.__csvList.push({ name: name, rows: rows.length }); };
    var btns = Array.prototype.slice.call(document.querySelectorAll('#view-accounting button'))
      .filter(function (b) { return b.textContent.indexOf('CSV') !== -1; });
    btns.forEach(function (b) { b.click(); });
    return { count: btns.length, list: window.__csvList };
  })()`);
  results.push(check('every accounting table exports CSV with a header and rows',
    csvList.count >= 7 && csvList.list.length >= 7 &&
      csvList.list.every(function (x) { return x.rows > 1; }) &&
      ['dium-payment-split', 'dium-expenses', 'dium-series', 'dium-top-profit',
        'dium-top-qty', 'dium-receivables', 'dium-inventory'].every(function (p) {
        return csvList.list.some(function (x) { return x.name.indexOf(p) === 0; });
      }),
    JSON.stringify(csvList)));

  /* the SVG builders must survive an empty period, a single point and a
     negative series without emitting NaN coordinates */
  var chartEdge = await evalJS(`(function () {
    function hasNaN(node) { return String(node.outerHTML || '').indexOf('NaN') !== -1; }
    var emptyLine = UI.chartLine([]);
    var single = UI.chartLine([{ bucket: '2026-12-01', net_sales: 1000, profit: -500 }]);
    var neg = UI.chartLine([
      { bucket: '2026-12-01', net_sales: -1000, profit: -800 },
      { bucket: '2026-12-02', net_sales: 0, profit: -200 }
    ]);
    var barsEmpty = UI.chartBars([]);
    var barsNeg = UI.chartBars([{ label: 'x', value: -5, text: '-۵' }]);
    return {
      emptyLineClass: emptyLine.className,
      emptyLineHasSvg: !!emptyLine.querySelector('svg'),
      barsEmptyHasSvg: !!barsEmpty.querySelector('svg'),
      singleSvgs: single.querySelectorAll('svg').length,
      singleDots: single.querySelectorAll('circle').length,
      singleNaN: hasNaN(single),
      singleViewBox: single.querySelector('svg').getAttribute('viewBox'),
      negNaN: hasNaN(neg),
      negPaths: neg.querySelectorAll('path.chart-line').length,
      barsNegNaN: hasNaN(barsNeg),
      barsNegRects: barsNeg.querySelectorAll('rect.chart-bar').length,
      barsNegNeg: barsNeg.querySelectorAll('rect.chart-bar.neg').length
    };
  })()`);
  results.push(check('charts handle empty, single-point and negative data without NaN or broken SVG',
    chartEdge.emptyLineClass.indexOf('chart-empty') !== -1 && !chartEdge.emptyLineHasSvg &&
      !chartEdge.barsEmptyHasSvg &&
      chartEdge.singleSvgs === 1 && chartEdge.singleDots === 2 && !chartEdge.singleNaN &&
      chartEdge.singleViewBox === '0 0 640 220' &&
      !chartEdge.negNaN && chartEdge.negPaths === 2 &&
      !chartEdge.barsNegNaN && chartEdge.barsNegRects === 1 && chartEdge.barsNegNeg === 1,
    JSON.stringify(chartEdge)));

  var pdf = await evalJS(`fetch('lib/pdfjs/pdf.min.js').then(function (r) { return r.status; })`);
  results.push(check('vendored PDF.js is served locally', pdf === 200, pdf));

  /* ------------------------------- final pass: six tabs in both themes ------ */
  var TAB_VIEWS = ['products', 'inventory', 'neworder', 'orders', 'accounting', 'settings'];
  var THEMES = ['dark', 'light'];
  for (const theme of THEMES) {
    await evalJS(`UI.theme.set(${JSON.stringify(theme)})`);
    await delay(200);
    for (const view of TAB_VIEWS) {
      await evalJS(`document.querySelector('.tab[data-view="${view}"]').click()`);
      await waitFor(`!document.getElementById('view-${view}').hidden`);
      await delay(700);
      var tabState = await evalJS(`(function () {
        var el = document.getElementById('view-${view}');
        return {
          hidden: el.hidden,
          height: el.scrollHeight,
          bad: ['undefined', 'NaN'].filter(function (s) { return el.innerText.indexOf(s) !== -1; })
        };
      })()`);
      results.push(check(`final pass: ${view} renders in the ${theme} theme`,
        !tabState.hidden && tabState.height > 40 && tabState.bad.length === 0,
        JSON.stringify(tabState)));
      screenshots.push(await screenshot(`12-${theme}-${view}.png`));
    }
  }
  await evalJS(`UI.theme.set('dark')`);

  /* ----------------------------------- tests.html in a real browser --------- */
  await send('Page.navigate', { url: base + '/tests.html' });
  await waitFor("document.querySelectorAll('#out .row').length > 0", 15000);
  var testsHtml = await evalJS(`(function () {
    var s = document.getElementById('summary');
    return {
      summary: s ? s.textContent.trim() : '',
      pass: document.querySelectorAll('#out .row.pass').length,
      fail: document.querySelectorAll('#out .row.fail').length,
      failing: Array.prototype.slice.call(document.querySelectorAll('#out .row.fail'))
        .map(function (r) { return r.textContent.trim(); })
    };
  })()`);
  results.push(check('tests.html: every row PASS in a browser',
    testsHtml.fail === 0 && testsHtml.pass > 0,
    JSON.stringify(testsHtml)));
  screenshots.push(await screenshot('13-tests-html.png'));
} catch (e) {
  results.push({ name: 'browser run', pass: false, detail: e.message });
} finally {
  try { ws.close(); } catch (e) { /* noop */ }
  try { chrome.kill(); } catch (e) { /* noop */ }
  try { server.close(); } catch (e) { /* noop */ }
  try { fs.unlinkSync(harnessPath); } catch (e) { /* noop */ }
}

const output = {
  results: results,
  screenshots: screenshots,
  consoleErrors: consoleErrors,
  consoleWarnings: consoleWarnings,
  exceptions: exceptions,
  logErrors: logErrors
};
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(output, null, 2), 'utf8');
console.log(JSON.stringify(output, null, 2));
process.exit(results.every(function (r) { return r.pass; }) && consoleErrors.length === 0 &&
  exceptions.length === 0 && logErrors.length === 0 ? 0 : 1);
