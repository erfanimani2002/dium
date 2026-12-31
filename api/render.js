/* Vercel serverless entry point for server-rendered storefront HTML.
   Rewritten from the public routes in vercel.json via `routes`
   (`/api/render?__route=...&__slug=...`). Only GET/HEAD are supported. */
'use strict';

const { renderFromRequest } = require('./_lib/render');

async function handler(req, res) {
  var method = String((req && req.method) || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Method Not Allowed');
    return;
  }

  var result;
  try {
    var url = new URL((req && req.url) || '/', 'http://localhost');
    result = await renderFromRequest(url);
  } catch (err) {
    console.error('[seo-render] request failed: ' + (err && err.message ? err.message : String(err)));
    var body = '<!DOCTYPE html><html lang="fa" dir="rtl"><head><meta charset="utf-8">' +
      '<meta name="robots" content="noindex, follow"><title>دیوم</title></head><body></body></html>';
    result = {
      status: 500,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, follow'
      },
      body: body
    };
  }

  res.statusCode = result.status;
  var headers = result.headers || {};
  Object.keys(headers).forEach(function (k) { res.setHeader(k, headers[k]); });
  res.setHeader('Content-Length', String(Buffer.byteLength(result.body || '', 'utf8')));
  res.end(method === 'HEAD' ? undefined : result.body);
}

module.exports = handler;
module.exports.handler = handler;
module.exports.renderFromRequest = renderFromRequest;
