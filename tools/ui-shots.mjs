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
      if (p === '/') p = '/index.html';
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
const PRESETS = {
  kit: [
    { name: 'kit/dark', path: '/ui-kit.html', w: 1440, h: 3200, theme: 'dark' },
    { name: 'kit/light', path: '/ui-kit.html', w: 1440, h: 3200, theme: 'light' },
    { name: 'kit/dark-rt', path: '/ui-kit.html', w: 1440, h: 3200, theme: 'dark', sim: 'rt' },
    { name: 'kit/light-contrast', path: '/ui-kit.html', w: 1440, h: 3200, theme: 'light', sim: 'contrast' },
    { name: 'kit/phone-dark', path: '/ui-kit.html', w: 390, h: 3600, theme: 'dark' }
  ]
};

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
  const png = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, fromSurface: true });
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
  saved.push({ file: path.relative(ROOT, file), probe });
}

try { chrome.kill(); } catch (e) {}
server.close();
console.log(JSON.stringify({ saved, consoleErrors }, null, 2));
process.exit(consoleErrors.length ? 1 : 0);
