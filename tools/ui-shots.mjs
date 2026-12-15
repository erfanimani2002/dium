/* tools/ui-shots.mjs — dev-only screenshot runner for the redesign.
   Serves the repo over http, drives Chrome/Edge over the DevTools Protocol and
   captures each shot at a given viewport, theme, glass mode and system-sim.
   Not a runtime dependency. Usage: node tools/ui-shots.mjs [preset] */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(process.cwd());
const OUT = path.join(ROOT, 'docs', 'screens');
fs.mkdirSync(OUT, { recursive: true });

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf' };

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
      if (p === '/') p = '/site/manager.html';
      const file = path.join(ROOT, p);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end('not found'); return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function chromePath() {
  const c = [
    path.join(process.env['PROGRAMFILES'] || '', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || '', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['PROGRAMFILES'] || '', 'Microsoft/Edge/Application/msedge.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft/Edge/Application/msedge.exe')
  ];
  for (const p of c) if (fs.existsSync(p)) return p;
  throw new Error('Chrome or Edge not found');
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- presets ---------------- */
const VIEWS = ['products', 'inventory', 'neworder', 'orders', 'accounting', 'settings'];
function appPreset() {
  const shots = [];
  for (const v of VIEWS) {
    shots.push({ name: `app/390-dark-${v}`, path: '/site/manager.html', w: 390, h: 844, theme: 'dark', eval: `window.Screens&&Screens.show('${v}')` });
    shots.push({ name: `app/1440-dark-${v}`, path: '/site/manager.html', w: 1440, h: 900, theme: 'dark', eval: `window.Screens&&Screens.show('${v}')` });
  }
  shots.push({ name: 'app/390-light-products', path: '/site/manager.html', w: 390, h: 844, theme: 'light', eval: "window.Screens&&Screens.show('products')" });
  shots.push({ name: 'app/1440-light-accounting', path: '/site/manager.html', w: 1440, h: 900, theme: 'light', eval: "window.Screens&&Screens.show('accounting')" });
  shots.push({ name: 'app/390-dark-orders-customers', path: '/site/manager.html', w: 390, h: 844, theme: 'dark', eval: "Screens.state.ordersTab='customers';window.Screens&&Screens.show('orders')" });
  return shots;
}

const TRACK_SUBMIT = "document.getElementById('track-phone').value='09121234567';document.getElementById('track-name').value='مریم احمدی';document.getElementById('track-form').dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));";

const PRESETS = {
  kit: [
    { name: 'kit/dark', path: '/ui-kit.html', w: 1440, h: 3200, theme: 'dark' },
    { name: 'kit/light', path: '/ui-kit.html', w: 1440, h: 3200, theme: 'light' },
    { name: 'kit/dark-rt', path: '/ui-kit.html', w: 1440, h: 3200, theme: 'dark', sim: 'rt' },
    { name: 'kit/light-contrast', path: '/ui-kit.html', w: 1440, h: 3200, theme: 'light', sim: 'contrast' },
    { name: 'kit/phone-dark', path: '/ui-kit.html', w: 390, h: 3600, theme: 'dark' }
  ],
  app: appPreset(),
  track: trackPreset()
};
function trackPreset() {
  return [
    { name: 'track/390-dark-form', path: '/site/track.html', w: 390, h: 900, theme: 'dark' },
    { name: 'track/390-dark-results', path: '/site/track.html', w: 390, h: 1500, theme: 'dark', eval: TRACK_SUBMIT },
    { name: 'track/390-light-results', path: '/site/track.html', w: 390, h: 1500, theme: 'light', eval: TRACK_SUBMIT },
    { name: 'track/1440-dark-results', path: '/site/track.html', w: 1440, h: 1000, theme: 'dark', eval: TRACK_SUBMIT },
    { name: 'track/390-dark-notfound', path: '/site/track.html', w: 390, h: 900, theme: 'dark', eval: "window.__trackMode='not_found';" + TRACK_SUBMIT }
  ];
}
function trackMockSource() {
  return `(function(){
    window.__trackMode = 'ok';
    var OK = { status: 'ok', orders: [
      { stage: 'shipped', created_at: '2026-12-02T09:00:00Z', shipped_at: '2026-12-04T12:00:00Z', delivered_at: null, shipping_method: 'post', tracking: '12345678901234567890', items: [{ name: 'سرم ویتامین سی ۳۰ میلی‌لیتر', qty: 2 }, { name: 'کرم مرطوب‌کننده', qty: 1 }] },
      { stage: 'preparing', created_at: '2026-12-09T10:00:00Z', shipped_at: null, delivered_at: null, shipping_method: 'courier', tracking: null, items: [{ name: 'ماسک ورقه‌ای', qty: 3 }] }
    ] };
    var NF = { status: 'not_found' };
    window.fetch = function(){ return Promise.resolve({ ok: true, status: 200, json: function(){ return Promise.resolve(window.__trackMode === 'not_found' ? NF : OK); } }); };
  })();`;
}

function mockSource() {
  const fixture = fs.readFileSync(path.join(ROOT, 'tools', 'fixtures', 'rpc-shapes.json'), 'utf8');
  return `(function(){
    var F = ${fixture};
    var session = { user: { id: 'owner-test', email: 'owner@dium.co' } };
    function rowsFor(table){
      if (table === 'products') { var vs = F.tables.product_variants || []; return (F.tables.products || []).map(function(p){ var c = Object.assign({}, p); c.variants = vs.filter(function(v){ return v.product_id === p.id; }); return c; }); }
      if (table === 'profiles') return [{ user_id: 'owner-test', role: 'admin' }];
      return (F.tables[table] || []).slice();
    }
    function builder(table){
      var data = rowsFor(table); var b = {};
      ['select','range','order','limit','eq','gte','lte','neq','in','is','filter'].forEach(function(m){ b[m] = function(){ return b; }; });
      b.maybeSingle = function(){ return Promise.resolve({ data: data[0] || null, error: null }); };
      b.single = b.maybeSingle;
      b.then = function(res, rej){ return Promise.resolve({ data: data, error: null }).then(res, rej); };
      return b;
    }
    function rpc(name, params){
      if (name === 'list_customers') { var s = params && params.p_sort; return { data: F.rpc['list_customers' + (s ? ' ' + s : '')] || F.rpc.list_customers || [], error: null }; }
      if (name === 'my_notification_status') return { data: F.rpc.my_notification_status || { telegram_connected: true, push_devices: 1 }, error: null };
      var d = F.rpc[name];
      if (d === undefined) { if (name.indexOf('report_') === 0) d = {}; else d = []; }
      return { data: d, error: null };
    }
    window.supabase = { createClient: function(){
      return {
        auth: {
          getSession: function(){ return Promise.resolve({ data: { session: session }, error: null }); },
          onAuthStateChange: function(cb){ setTimeout(function(){ cb('SIGNED_IN', session); }, 0); return { data: { subscription: { unsubscribe: function(){} } } }; },
          signInWithPassword: function(){ return Promise.resolve({ data: { session: session }, error: null }); },
          signOut: function(){ return Promise.resolve({ error: null }); }
        },
        from: function(t){ return builder(t); },
        rpc: function(n, p){ return Promise.resolve(rpc(n, p)); },
        channel: function(){ var ch = { on: function(){ return ch; }, subscribe: function(cb){ if (cb) setTimeout(function(){ cb('SUBSCRIBED'); }, 0); return ch; } }; return ch; },
        removeChannel: function(){},
        storage: { from: function(){ return { getPublicUrl: function(){ return { data: { publicUrl: 'assets/logos/dium-tache-icon.svg' } }; }, upload: function(){ return Promise.resolve({ data: { path: '' }, error: null }); } }; } },
        functions: { invoke: function(){ return Promise.resolve({ data: { updated: 0, skipped: [] }, error: null }); } }
      };
    } };
  })();`;
}


const preset = process.argv[2] || 'kit';
const SHOTS = PRESETS[preset];
if (!SHOTS) { console.error('unknown preset: ' + preset); process.exit(1); }

const server = await serve();
const base = 'http://127.0.0.1:' + server.address().port;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dium-shots-'));
const chrome = spawn(chromePath(), [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader',
  '--hide-scrollbars', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'
], { stdio: 'ignore' });

const devTools = path.join(profile, 'DevToolsActivePort');
let cdpPort = null;
for (let i = 0; i < 120; i++) {
  if (fs.existsSync(devTools)) { cdpPort = Number(fs.readFileSync(devTools, 'utf8').split(/\r?\n/)[0]); if (cdpPort) break; }
  await delay(100);
}
if (!cdpPort) throw new Error('Chrome DevTools port did not appear');

const list = await (await fetch('http://127.0.0.1:' + cdpPort + '/json/list')).json();
const target = list.find((t) => t.type === 'page');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });

let nextId = 1; const pending = new Map(); const consoleErrors = [];
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id) { const w = pending.get(msg.id); if (w) { pending.delete(msg.id); w(msg); } return; }
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    consoleErrors.push((msg.params.args || []).map((a) => a.value || a.description || '').join(' '));
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    consoleErrors.push('EXC ' + ((msg.params.exceptionDetails || {}).text || ''));
  }
});
const send = (method, params) => new Promise((res, rej) => {
  const id = nextId++; pending.set(id, (m) => m.error ? rej(new Error(method + ': ' + JSON.stringify(m.error))) : res(m.result || {}));
  ws.send(JSON.stringify({ id, method, params: params || {} }));
});
const evalJS = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception || {}).description || ''));
  return r.result ? r.result.value : undefined;
};
async function waitFor(expr, timeout) {
  const end = Date.now() + (timeout || 8000);
  while (Date.now() < end) { try { if (await evalJS(expr)) return true; } catch (e) {} await delay(80); }
  return false;
}

await send('Page.enable');
await send('Runtime.enable');
/* stable screenshots: freeze motion so no view-transition snapshot or drift
   animation can be captured mid-flight (motion is verified separately). */
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });

if (preset === 'app') {
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['*cdn.jsdelivr.net*'] });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: mockSource() });
}
if (preset === 'track') {
  await send('Page.addScriptToEvaluateOnNewDocument', { source: trackMockSource() });
}

const saved = [];
for (const shot of SHOTS) {
  await send('Emulation.setDeviceMetricsOverride', { width: shot.w, height: shot.h, deviceScaleFactor: 1, mobile: shot.w < 700 });
  if (shot.theme) await evalJS(`try{localStorage.setItem('dium-theme',${JSON.stringify(shot.theme)})}catch(e){}`);
  await send('Page.navigate', { url: base + shot.path });
  await delay(700);
  await waitFor('document.readyState === "complete"', 6000);
  if (shot.theme) await evalJS(`document.documentElement.setAttribute('data-theme',${JSON.stringify(shot.theme)})`);
  if (shot.glass) await evalJS(`document.documentElement.setAttribute('data-glass',${JSON.stringify(shot.glass)})`);
  if (shot.sim) await evalJS(`document.documentElement.setAttribute('data-sim',${JSON.stringify(shot.sim)})`);
  if (shot.eval) await evalJS(shot.eval);
  await delay(600);
  /* full-page capture mis-positions fixed chrome (top bar/sidebar) on some
     desktop screens, so desktop shots capture the real viewport instead. */
  const viewportOnly = shot.viewportOnly !== undefined ? shot.viewportOnly : shot.w >= 900;
  const png = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !viewportOnly, fromSurface: true });
  const file = path.join(OUT, shot.name + '.png');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(png.data, 'base64'));
  const probe = await evalJS(`(function(){
    var g = document.querySelector('.glass, .glass--thin, .glass--thick');
    var cs = g ? getComputedStyle(g) : null;
    return {
      supportsBackdrop: CSS.supports('backdrop-filter','blur(1px)') || CSS.supports('-webkit-backdrop-filter','blur(1px)'),
      glassBackdrop: cs ? (cs.backdropFilter || cs.webkitBackdropFilter) : null,
      glassBg: cs ? cs.backgroundColor : null
    };
  })()`);
  const extra = shot.probe ? await evalJS(shot.probe) : undefined;
  saved.push({ file: path.relative(ROOT, file), probe, extra });
}

try { chrome.kill(); } catch (e) {}
server.close();
console.log(JSON.stringify({ saved, consoleErrors }, null, 2));
process.exit(consoleErrors.length ? 1 : 0);
