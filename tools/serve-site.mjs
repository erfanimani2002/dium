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
 *   /            200  site/index.html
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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';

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
  if (pathname === '/manager' || pathname === '/track') h['X-Robots-Tag'] = 'noindex, nofollow';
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

const server = http.createServer((req, res) => {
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

  /* vercel.json rewrites: dynamic storefront shells */
  const REWRITES = [
    [/^\/product\/[^/]+$/, 'product.html'],
    [/^\/brand\/[^/]+$/, 'brand.html'],
    [/^\/category\/[^/]+$/, 'category.html']
  ];
  for (const [re, dest] of REWRITES) {
    if (re.test(pathname)) {
      const target = path.join(SITE, dest);
      return isFile(target) ? serveFile(res, target, pathname, req.method) : notFound(res, req.method);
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

  return notFound(res, req.method);
});

server.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}`;
  console.log(`serving ${SITE}`);
  console.log(`cleanUrls: true, trailingSlash: false`);
  console.log(`${url}/  ·  ${url}/manager  ·  ${url}/track`);
});