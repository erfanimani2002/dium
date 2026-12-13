/* Batch A browser smoke test (dependency-free).
   Serves the real app shell with a mocked DB, drives the changed screens over
   Chrome/Edge DevTools Protocol at a 390x844 phone viewport, and captures
   screenshots + console errors. It is a test harness only; it never touches the
   app or a live database. Run with: node tools/batch-a-browser.mjs */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(process.cwd());
const OUT = path.join(os.tmpdir(), 'dium-batch-a');
fs.mkdirSync(OUT, { recursive: true });

const today = new Date().toISOString();
const product1 = {
  id: 'p1', name: 'کرم مرطوب‌کننده', sale_price: 650000, purchase_price: 500000,
  stock: 8, manual_unavailable: false, archived: false, sort_order: 0,
  photo_path: '', variants: []
};
const product2 = {
  id: 'p2', name: 'سرم ویتامین سی', sale_price: 200000, purchase_price: 150000,
  stock: 9, manual_unavailable: false, archived: false, sort_order: 1,
  photo_path: '', variants: [
    { id: 'v2a', product_id: 'p2', name: '۳۰ میلی‌لیتر', sku: 'P2-30',
      sale_price: null, purchase_price: null, stock: 5, available: true,
      archived: false, sort_order: 0 },
    { id: 'v2b', product_id: 'p2', name: '۵۰ میلی‌لیتر', sku: 'P2-50',
      sale_price: 260000, purchase_price: 190000, stock: 4, available: true,
      archived: false, sort_order: 1 }
  ]
};
const item1 = {
  product_id: 'p1', variant_id: null, name: 'کرم مرطوب‌کننده', variant_name: null,
  qty: 1, sale: 650000, cost: 500000
};
const item2 = {
  product_id: 'p2', variant_id: 'v2a', name: 'سرم ویتامین سی', variant_name: '۳۰ میلی‌لیتر',
  qty: 2, sale: 200000, cost: 150000
};
const orders = [
  {
    id: 'o1', customer: 'مشتری یک', phone: '09120000001', address: 'تهران، خیابان اول',
    postal_code: '1234567890', note: 'زنگ قبل از ارسال', items: [item1],
    method: 'cash', shipping_method: 'post', shipping_payment_method: 'cash',
    shipping_fee: 190000, snapp_multiplier: 1.15, rounding_step: 5000,
    discount: 0, sub: 650000, net: 650000, cogs: 500000, profit: 150000,
    total: 840000, payout: 840000, snapp_part: 0, snapp_charge: 0,
    cash_charge: 840000, snapp_fee: 0, snapp_deposit: 0, fee_in_snapp: true,
    status: 'new', status_history: [], tracking: '', pinned: false,
    created_at: today
  },
  {
    id: 'o2', customer: 'مشتری دو', phone: '09120000002', address: 'کرج، خیابان دوم',
    postal_code: '1234567891', note: '', items: [item2],
    method: 'mixed', shipping_method: 'courier', shipping_payment_method: 'cash',
    shipping_fee: 0, snapp_multiplier: 1.15, rounding_step: 5000,
    discount: 0, sub: 400000, net: 400000, cogs: 300000, profit: 100000,
    total: 436000, payout: 400000, snapp_part: 276000, snapp_charge: 276000,
    cash_charge: 160000, snapp_fee: 36000, snapp_deposit: 240000,
    fee_in_snapp: true, status: 'awaiting_snapp', status_history: [],
    tracking: '1234567890123', pinned: true, created_at: today
  },
  {
    id: 'o3', customer: 'مشتری سه', phone: '09120000003', address: 'اصفهان، خیابان سوم',
    postal_code: '1234567892', note: '', items: [Object.assign({}, item2, { qty: 1 })],
    method: 'cash', shipping_method: 'courier', shipping_payment_method: 'cash',
    shipping_fee: 0, snapp_multiplier: 1.15, rounding_step: 5000,
    discount: 0, sub: 200000, net: 200000, cogs: 150000, profit: 50000,
    total: 200000, payout: 200000, snapp_part: 0, snapp_charge: 0,
    cash_charge: 200000, snapp_fee: 0, snapp_deposit: 0, fee_in_snapp: true,
    status: 'delivered', status_history: [], tracking: '', pinned: false,
    created_at: today
  }
];
const customers = [
  { name: 'مشتری یک', phone: '09120000001', orders: 1, spent: 840000, avg: 840000, last_at: today },
  { name: 'مشتری دو', phone: '09120000002', orders: 1, spent: 436000, avg: 436000, last_at: today },
  { name: 'مشتری سه', phone: '09120000003', orders: 1, spent: 200000, avg: 200000, last_at: today }
];
const settings = {
  post_fee: 190000, snapp_multiplier: 1.15, rounding_step: 5000,
  telegram_paused: false, allow_negative_stock: false, low_stock_threshold: 3,
  expense_categories: ['تبلیغات', 'بسته‌بندی', 'حمل']
};
const fixture = { catalog: [product1, product2], orders, customers, settings };

const stub = `<script>
(function () {
  'use strict';
  var fixture = ${JSON.stringify(fixture)};
  window.__fixture = fixture;
  window.App = { user: null, online: true, settings: null, syncedAt: new Date().toISOString() };
  window.DB = {
    DEFAULTS: fixture.settings,
    PHOTO_BUCKET: 'product-photos',
    init: function () {},
    onAuth: function () {},
    session: function () {
      return Promise.resolve({ user: { id: 'owner-1', email: 'owner@dium.test' } });
    },
    loadProfile: function () {
      return Promise.resolve({ id: 'owner-1', role: 'admin', full_name: 'مالک' });
    },
    loadSettings: function () {
      window.App.settings = fixture.settings;
      return Promise.resolve(fixture.settings);
    },
    signIn: function () { return Promise.resolve(); },
    signOut: function () { return Promise.resolve(); },
    watchNetwork: function () {},
    subscribe: function () {},
    pushSupported: function () { return false; },
    pushPermission: function () { return 'default'; },
    syncPushSubscription: function () { return Promise.resolve(); },
    photoUrl: function () { return ''; },
    catalog: function () { return Promise.resolve(fixture.catalog.slice()); },
    orders: function () { return Promise.resolve(fixture.orders.slice()); },
    returns: function () { return Promise.resolve([]); },
    customers: function () { return Promise.resolve(fixture.customers.slice()); },
    notificationStatus: function () {
      return Promise.resolve({ telegram_connected: false, push_devices: 0 });
    },
    adminUpdateOrder: function (id, data) {
      window.__lastUpdate = { id: id, data: data };
      return Promise.resolve();
    }
  };
})();
</script>`;

let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
html = html.replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2\.117\.2\/dist\/umd\/supabase\.js"><\/script>\s*/, '');
html = html.replace('<script src="db.js"></script>', stub);
const harnessPath = path.join(ROOT, 'batch-a-check.html');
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
    var file = path.resolve(ROOT, rel || 'index.html');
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
    url: base + '/batch-a-check.html?view=orders&order=o2'
  });
  await waitFor("document.getElementById('main') && !document.getElementById('main').hidden", 15000);
  await waitFor("!!document.querySelector('.order-card[data-order-id=\"o2\"]')", 10000);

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
    flash: !!document.querySelector('.order-card[data-order-id="o2"]').classList.contains('flash')
  })`);
  var expectedTabs = ['محصولات', 'انبار', 'سفارش جدید', 'سفارش‌ها', 'حسابداری', 'تنظیمات'];
  results.push(check('six tabs, no customers tab, settings is a tab',
    JSON.stringify(initial.tabs) === JSON.stringify(expectedTabs) &&
      !initial.customersTab && initial.settingsTab,
    initial.tabs.join(' · ')));
  results.push(check('cold-start ?view=orders&order=o2 opens orders and flashes o2',
    initial.ordersVisible && initial.flash && initial.hash === '#orders' && initial.search === '',
    JSON.stringify(initial)));
  await delay(1000);   /* let the smooth scroll settle before the screenshot */
  var deepScroll = await evalJS(`({
    scrollY: window.scrollY,
    cardTop: document.querySelector('.order-card[data-order-id="o2"]').getBoundingClientRect().top
  })`);
  results.push(check('deep link scrolls the target order into view',
    deepScroll.scrollY > 0 && deepScroll.cardTop < 844, JSON.stringify(deepScroll)));
  screenshots.push(await screenshot('01-orders-deeplink.png'));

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
  screenshots.push(await screenshot('03-settings.png'));
  await evalJS("UI.theme.set('light')");
  await delay(300);
  results.push(check('light theme applies to the settings screen',
    await evalJS("document.documentElement.getAttribute('data-theme') === 'light'"), null));
  screenshots.push(await screenshot('03b-settings-light.png'));
  await evalJS("UI.theme.set('dark')");
  await delay(200);

  await evalJS(`document.querySelector('.tab[data-view="orders"]').click()`);
  await waitFor("!document.getElementById('view-orders').hidden && document.querySelectorAll('.order-card').length === 3");
  await evalJS(`(function () {
    var b = Array.from(document.querySelectorAll('#view-orders .segmented.big button'))
      .find(function (x) { return x.textContent.trim() === 'مشتری‌ها'; });
    b.click();
  })()`);
  await waitFor("document.querySelectorAll('#view-orders .customer-row').length === 3");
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
  await waitFor("document.querySelectorAll('#view-orders .order-card').length === 3");
  await evalJS(`document.querySelector('#view-orders .order-card[data-order-id="o1"] .icon-btn[title="ویرایش"]').click()`);
  await waitFor("!!document.querySelector('#modal-root .modal')");
  await delay(400);
  var baseRows = await evalJS("document.querySelectorAll('#modal-root .data-table tbody tr').length");
  results.push(check('edit order starts with the stored line', baseRows === 1, baseRows));

  await evalJS(`(function () {
    var box = document.querySelector('#modal-root .edit-add');
    var sels = box.querySelectorAll('select');
    sels[0].value = 'p2';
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
    sels[0].value = 'p2';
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
  await delay(3000);   /* let the save toast clear before the next screenshots */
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
  var messageUrl = base + '/batch-a-check.html?view=orders&order=o1';
  await evalJS(`navigator.serviceWorker.dispatchEvent(new MessageEvent('message', {
    data: { type: 'dium:deep-link', url: ${JSON.stringify(messageUrl)} }
  }))`);
  await waitFor("!document.getElementById('view-orders').hidden && document.querySelector('.order-card[data-order-id=\"o1\"]').classList.contains('flash')");
  var messageState = await evalJS(`({
    search: location.search,
    hash: location.hash,
    flash: document.querySelector('.order-card[data-order-id="o1"]').classList.contains('flash')
  })`);
  results.push(check('a notification message re-routes the already-open app',
    messageState.flash && messageState.hash === '#orders' && messageState.search === '',
    JSON.stringify(messageState)));
  await delay(600);   /* let scrollIntoView finish while the flash is still on */
  screenshots.push(await screenshot('06-message-deeplink.png'));

  var pdf = await evalJS(`fetch('lib/pdfjs/pdf.min.js').then(function (r) { return r.status; })`);
  results.push(check('vendored PDF.js is served locally', pdf === 200, pdf));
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
