/* Builds the server-rendered <head> tags. All canonical/OG URLs use the
   fixed production origin (https://diumgirl.ir) — never the request host. */
'use strict';

const { esc, escAttr, safeJson } = require('./html');
const {
  SITE_ORIGIN,
  SITE_NAME,
  DEFAULT_OG_IMAGE,
  DEFAULT_OG_IMAGE_ALT
} = require('./constants');

function absoluteUrl(pathOrUrl) {
  if (!pathOrUrl) return '';
  if (/^https?:\/\//i.test(String(pathOrUrl))) return String(pathOrUrl);
  var p = String(pathOrUrl);
  if (p.charAt(0) !== '/') p = '/' + p;
  return SITE_ORIGIN + p;
}

function jsonLdTag(id, data) {
  if (!data) return '';
  return '<script type="application/ld+json" id="' + escAttr(id) + '">' + safeJson(data) + '</script>';
}

function clean(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function buildHead(opts) {
  opts = opts || {};
  var title = clean(opts.title) || SITE_NAME;
  var description = clean(opts.description);
  var canonical = opts.canonical ? absoluteUrl(opts.canonical) : '';
  var robots = clean(opts.robots);
  var ogType = opts.ogType || 'website';
  var image = opts.image ? absoluteUrl(opts.image) : DEFAULT_OG_IMAGE;
  var imageAlt = clean(opts.imageAlt) || DEFAULT_OG_IMAGE_ALT;
  var lines = [];

  var preloads = Array.isArray(opts.preloads) ? opts.preloads : [];
  for (var p = 0; p < preloads.length; p++) {
    var pre = preloads[p];
    if (!pre || !pre.href) continue;
    var attrs = ' rel="preload" as="image" href="' + escAttr(absoluteUrl(pre.href)) + '"';
    if (pre.media) attrs += ' media="' + escAttr(pre.media) + '"';
    if (pre.priority) attrs += ' fetchpriority="' + escAttr(pre.priority) + '"';
    lines.push('<link' + attrs + '>');
  }

  lines.push('<title>' + esc(title) + '</title>');
  if (description) lines.push('<meta name="description" content="' + escAttr(description) + '">');
  if (robots) lines.push('<meta name="robots" content="' + escAttr(robots) + '">');
  if (canonical) lines.push('<link rel="canonical" href="' + escAttr(canonical) + '">');

  lines.push('<meta property="og:type" content="' + escAttr(ogType) + '">');
  lines.push('<meta property="og:site_name" content="' + escAttr(SITE_NAME) + '">');
  lines.push('<meta property="og:locale" content="fa_IR">');
  lines.push('<meta property="og:title" content="' + escAttr(title) + '">');
  if (description) lines.push('<meta property="og:description" content="' + escAttr(description) + '">');
  if (canonical) lines.push('<meta property="og:url" content="' + escAttr(canonical) + '">');
  lines.push('<meta property="og:image" content="' + escAttr(image) + '">');
  lines.push('<meta property="og:image:alt" content="' + escAttr(imageAlt) + '">');

  lines.push('<meta name="twitter:card" content="' + (opts.image ? 'summary_large_image' : 'summary') + '">');
  lines.push('<meta name="twitter:title" content="' + escAttr(title) + '">');
  if (description) lines.push('<meta name="twitter:description" content="' + escAttr(description) + '">');
  lines.push('<meta name="twitter:image" content="' + escAttr(image) + '">');

  var jsonLd = opts.jsonLd || [];
  for (var i = 0; i < jsonLd.length; i++) {
    var item = jsonLd[i];
    if (!item || !item.data) continue;
    lines.push(jsonLdTag(item.id, item.data));
  }
  return lines.join('\n');
}

module.exports = { buildHead, jsonLdTag, absoluteUrl };
