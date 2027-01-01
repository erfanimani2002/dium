#!/usr/bin/env node
/* tools/serve-site.mjs — local preview for the deployed `site/` directory.
 *
 *   node tools/serve-site.mjs            # http://127.0.0.1:3000
 *   PORT=4173 node tools/serve-site.mjs  # custom port
 *
 * No dependencies. It emulates the Vercel routing in vercel.json:
 *   outputDirectory = site/
 *   cleanUrls       = true
 *   trailingSlash   = false
 * so the same URLs the owner will see on the preview resolve here:
 *   /            200  site/_shells/index.html
 *   /manager     200  site/manager.html
 *   /track       200  site/track.html
 *   /manager.html, /track.html, /index.html, /foo/  -> 308 to the clean URL
 * and it sends the same security/cache headers (for `curl -I` checks).
 * Anything outside site/ (setup.sql, AGENTS.md, supabase/…) is a 404.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const { renderFromRequest } = require(path.join(ROOT, 'api', 'render.js'));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf'
};

const GLOBAL_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin'
};

function headersFor(pathname) {
  const h = { ...GLOBAL_HEADERS };
  if (pathname === '/sw.js' || pathname === '/manifest.json') h['Cache-Control'] = 'no-cache';
  if (pathname === '/manager' || pathname === '/track' || pathname === '/cart' ||
      pathname === '/wishlist' || pathname === '/checkout' || pathname === '/order' ||
      pathname.startsWith('/order/')) {
    h['X-Robots-Tag'] = 'noindex, nofollow';
  }
  return h;
}

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}
function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}
function safeFile(pathname) {
  const file = path.join(SITE, decodeURIComponent(pathname));
  if (file !== SITE && !file.startsWith(SITE + path.sep)) return null;
  return file;
}

function redirect(res, pathname, search, method) {
  const location = pathname + (search || '');
  res.writeHead(308, { ...headersFor(pathname), Location: location, 'Content-Length': '0' });
  res.end(method === 'HEAD' ? undefined : '');
}

function serveFile(res, file, pathname, method) {
  let body;
  try { body = fs.readFileSync(file); } catch { return notFound(res, method); }
  const ext = path.extname(file).toLowerCase();
  const headers = {
    ...headersFor(pathname),
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': String(body.length)
  };
  res.writeHead(200, headers);
  res.end(method === 'HEAD' ? undefined : body);
}

function notFound(res, method) {
  const body = Buffer.from('not found', 'utf8');
  res.writeHead(404, { ...GLOBAL_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': String(body.length) });
  res.end(method === 'HEAD' ? undefined : body);
}

/* Unmatched storefront routes mirror Vercel's static 404.html (404 status,
   noindex meta, no canonical) instead of a bare text response. */
function notFoundPage(res, method) {
  const file = path.join(SITE, '404.html');
  let body;
  try { body = isFile(file) ? fs.readFileSync(file) : null; } catch { body = null; }
  if (!body) return notFound(res, method);
  res.writeHead(404, { ...headersFor('/404'), 'Content-Type': MIME['.html'], 'Content-Length': String(body.length) });
  res.end(method === 'HEAD' ? undefined : body);
}

/* vercel.json `routes`: server-rendered storefront routes handled by
   api/render.js before the static shells are considered. */
const SSR_ROUTES = [
  [/^\/$/, 'home', null],
  [/^\/shop$/, 'shop', null],
  [/^\/brands$/, 'brands', null],
  [/^\/faq$/, 'faq', null],
  [/^\/product$/, 'product', null],
  [/^\/product\/([^/]+)$/, 'product', 1],
  [/^\/category$/, 'category', null],
  [/^\/category\/([^/]+)$/, 'category', 1],
  [/^\/brand$/, 'brand', null],
  [/^\/brand\/([^/]+)$/, 'brand', 1]
];

async function serveSsr(res, method, pathname, search, route, slug) {
  const u = new URL('http://localhost/api/render');
  u.searchParams.set('__route', route);
  if (slug != null) u.searchParams.set('__slug', slug);
  const original = new URLSearchParams(search || '');
  original.forEach((value, key) => {
    if (key !== '__route' && key !== '__slug') u.searchParams.set(key, value);
  });
  const result = await renderFromRequest(u);
  const body = Buffer.from(result.body || '', 'utf8');
  res.writeHead(result.status, { ...(result.headers || {}), 'Content-Length': String(body.length) });
  res.end(method === 'HEAD' ? undefined : body);
}

async function handle(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { ...GLOBAL_HEADERS, Allow: 'GET, HEAD' });
    res.end();
    return;
  }
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch { return notFound(res, req.method); }
  const pathname = url.pathname;
  const search = url.search;

  /* trailingSlash: false — every non-root trailing slash is a 308 */
  if (pathname !== '/' && pathname.endsWith('/')) {
    return redirect(res, pathname.replace(/\/+$/, '') || '/', search, req.method);
  }

  /* cleanUrls: true — *.html is a 308 to the extensionless URL */
  if (/\.html?$/i.test(pathname)) {
    if (/\/index\.html?$/i.test(pathname)) {
      const dir = pathname.replace(/\/index\.html?$/i, '');
      return redirect(res, dir || '/', search, req.method);
    }
    return redirect(res, pathname.replace(/\.html?$/i, ''), search, req.method);
  }

  /* vercel.json routes: server-rendered storefront pages (before static files) */
  for (const [re, route, group] of SSR_ROUTES) {
    const m = re.exec(pathname);
    if (m) {
      const slug = group == null ? null : m[group];
      return serveSsr(res, req.method, pathname, search, route, slug);
    }
  }

  /* vercel.json rewrite: /sitemap.xml is served by the storefront-sitemap Edge
     Function in production; the local preview returns the static route list. */
  if (pathname === '/sitemap.xml') {
    const origin = `http://${HOST}:${PORT}`;
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      ['/', '/shop', '/brands', '/contact', '/faq', '/shipping-returns', '/terms', '/privacy'].map((p) => `  <url><loc>${origin}${p}</loc></url>`).join('\n') +
      '\n</urlset>\n';
    const body = Buffer.from(xml, 'utf8');
    res.writeHead(200, { ...GLOBAL_HEADERS, 'Content-Type': 'application/xml; charset=utf-8', 'Content-Length': String(body.length) });
    return res.end(req.method === 'HEAD' ? undefined : body);
  }

  const file = safeFile(pathname);
  if (!file) return notFound(res, req.method);
  if (isFile(file)) return serveFile(res, file, pathname, req.method);

  /* clean URL backed by foo.html */
  if (isFile(file + '.html')) return serveFile(res, file + '.html', pathname, req.method);

  /* a directory with an index.html is served at the clean dir path */
  if (isDir(file) && isFile(path.join(file, 'index.html'))) {
    return serveFile(res, path.join(file, 'index.html'), pathname, req.method);
  }

  return notFoundPage(res, req.method);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error(err);
    if (!res.headersSent) {
      res.writeHead(500, { ...GLOBAL_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end('server error');
  });
});

server.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}`;
  console.log(`serving ${SITE}`);
  console.log(`cleanUrls: true, trailingSlash: false`);
  console.log(`${url}/  ·  ${url}/manager  ·  ${url}/track`);
});