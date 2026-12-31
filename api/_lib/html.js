/* Small HTML helpers for injecting server-rendered head tags and content into
   the existing static shells. No dependencies. */
'use strict';

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function escAttr(value) { return esc(value); }

/* JSON inside <script type="application/ld+json"> must not contain raw
   `<`, `>` or `&` (which can break out of the script element) or the JS
   line separators U+2028/U+2029. */
function safeJson(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/* Find the opening tag and matching closing tag for an element with a given
   id in a shell. Shells are trusted static templates with simple markup, so
   a small same-tag depth scanner is enough (no parser dependency). */
function findElement(html, id) {
  var re = new RegExp('<([a-zA-Z][a-zA-Z0-9:-]*)\\b[^>]*\\bid=["\']' + escapeRegExp(id) + '["\'][^>]*>');
  var m = re.exec(html);
  if (!m) return null;
  var tag = m[1];
  var start = m.index;
  var openEnd = start + m[0].length;
  if (/\/>$/.test(m[0]) || /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i.test(tag)) {
    return { tag: tag, start: start, openEnd: openEnd, closeStart: openEnd, closeEnd: openEnd };
  }
  var tagRe = new RegExp('<(/?)' + tag + '\\b[^>]*>', 'gi');
  tagRe.lastIndex = openEnd;
  var depth = 1;
  var mm;
  while ((mm = tagRe.exec(html))) {
    if (mm[1]) depth--;
    else if (!/\/>$/.test(mm[0])) depth++;
    if (depth === 0) {
      return { tag: tag, start: start, openEnd: openEnd, closeStart: mm.index, closeEnd: mm.index + mm[0].length };
    }
  }
  return null;
}

function replaceInnerById(html, id, inner, opts) {
  var el = findElement(html, id);
  if (!el) return html;
  var openTag = html.slice(el.start, el.openEnd);
  if (opts && opts.dataSsr && !/\bdata-ssr=/.test(openTag)) {
    openTag = openTag.replace(/>$/, ' data-ssr="1">');
  }
  return html.slice(0, el.start) + openTag + inner + html.slice(el.closeStart);
}

function setHiddenById(html, id, hidden) {
  var el = findElement(html, id);
  if (!el) return html;
  var openTag = html.slice(el.start, el.openEnd);
  var next;
  if (hidden) {
    next = /\shidden(?=[\s>])/.test(openTag) ? openTag : openTag.replace(/>$/, ' hidden>');
  } else {
    next = openTag.replace(/\s+hidden(?=[\s>])/g, '');
  }
  return html.slice(0, el.start) + next + html.slice(el.openEnd);
}

function setBooleanAttrById(html, id, attr, enabled) {
  var el = findElement(html, id);
  if (!el) return html;
  var openTag = html.slice(el.start, el.openEnd);
  var re = new RegExp('\\s' + escapeRegExp(attr) + '(?=[\\s>])');
  var next = openTag;
  if (enabled && !re.test(next)) next = next.replace(/>$/, ' ' + attr + '>');
  if (!enabled) next = next.replace(new RegExp('\\s' + escapeRegExp(attr) + '(?:="[^"]*")?(?=[\\s>])', 'g'), '');
  return html.slice(0, el.start) + next + html.slice(el.openEnd);
}

function setAttrById(html, id, attr, value) {
  var el = findElement(html, id);
  if (!el) return html;
  var openTag = html.slice(el.start, el.openEnd);
  var re = new RegExp('\\s' + escapeRegExp(attr) + '(?:="[^"]*")?(?=[\\s>])');
  var next = re.test(openTag)
    ? openTag.replace(re, ' ' + attr + '="' + escAttr(value) + '"')
    : openTag.replace(/>$/, ' ' + attr + '="' + escAttr(value) + '">');
  return html.slice(0, el.start) + next + html.slice(el.openEnd);
}

function removeAttrById(html, id, attr) {
  var el = findElement(html, id);
  if (!el) return html;
  var openTag = html.slice(el.start, el.openEnd);
  var re = new RegExp('\\s' + escapeRegExp(attr) + '(?:="[^"]*")?(?=[\\s>])', 'g');
  var next = openTag.replace(re, '');
  return html.slice(0, el.start) + next + html.slice(el.openEnd);
}

function toggleClassById(html, id, cls, on) {
  var el = findElement(html, id);
  if (!el) return html;
  var openTag = html.slice(el.start, el.openEnd);
  var classRe = /\sclass="([^"]*)"/;
  var m = classRe.exec(openTag);
  var classes = m ? m[1].split(/\s+/).filter(Boolean) : [];
  var has = classes.indexOf(cls) >= 0;
  if (on && !has) classes.push(cls);
  if (!on && has) classes = classes.filter(function (c) { return c !== cls; });
  var next = m
    ? openTag.replace(classRe, ' class="' + escAttr(classes.join(' ')) + '"')
    : openTag.replace(/>$/, ' class="' + escAttr(classes.join(' ')) + '">');
  return html.slice(0, el.start) + next + html.slice(el.openEnd);
}

/* Replace the contents of a <select id="..."> with pre-rendered options. */
function replaceSelectInnerById(html, id, inner) {
  var el = findElement(html, id);
  if (!el) return html;
  return html.slice(0, el.openEnd) + inner + html.slice(el.closeStart);
}

/* Remove the managed SEO tags from the shell head and append the
   server-rendered head block. Keeps charset/viewport/theme/icons/CSS/scripts. */
function injectHead(html, headTags) {
  var open = /<head\b[^>]*>/i.exec(html);
  if (!open) return html;
  var headStart = open.index + open[0].length;
  var lower = html.toLowerCase();
  var headEnd = lower.indexOf('</head>', headStart);
  if (headEnd < 0) return html;
  var head = html.slice(headStart, headEnd);
  head = head
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>\s*/gi, '')
    .replace(/<meta\b[^>]*\bname=["'](?:description|keywords|robots|twitter:[^"']+)["'][^>]*>\s*/gi, '')
    .replace(/<meta\b[^>]*\bproperty=["'](?:og:[^"']+|twitter:[^"']+)["'][^>]*>\s*/gi, '')
    .replace(/<link\b[^>]*\brel=["']canonical["'][^>]*>\s*/gi, '')
    .replace(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>\s*/gi, '');
  var injected = '\n  ' + String(headTags).trim().replace(/\n/g, '\n  ') + '\n';
  head = head.replace(/\s*$/, '\n') + injected;
  return html.slice(0, headStart) + head + html.slice(headEnd);
}

/* Used when the renderer falls back to the static shell (Supabase/function
   failure): the shell must never be indexed with generic/placeholder content. */
function injectNoindexMeta(html) {
  var tag = '<meta name="robots" content="noindex, follow">';
  var re = /<meta\b[^>]*\bname=["']robots["'][^>]*>/i;
  if (re.test(html)) return html.replace(re, tag);
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, '  ' + tag + '\n</head>');
  return html;
}

/* Embed the data the client used to fetch, so hydration re-renders the exact
   same markup without a second network round trip. type="application/json" is
   inert; safeJson escapes `<`/`>`/`&` so the payload cannot close the tag. */
function injectSsrData(html, payload) {
  var tag = '<script type="application/json" id="dium-ssr-data">' + safeJson(payload) + '</script>\n';
  if (/<\/body>/i.test(html)) return html.replace(/<\/body>/i, function (m) { return tag + m; });
  return html + tag;
}

/* Mark the document as server-rendered. Client scripts check this attribute
   so they do not overwrite server metadata/JSON-LD or wipe server content. */
function markServerRendered(html, route) {
  return html.replace(/<html\b([^>]*)>/i, function (all, attrs) {
    var clean = attrs.replace(/\sdata-ssr(?:="[^"]*")?/i, '');
    return '<html' + clean + ' data-ssr="' + escAttr(route || '1') + '">';
  });
}

module.exports = {
  esc,
  escAttr,
  safeJson,
  findElement,
  replaceInnerById,
  setHiddenById,
  setBooleanAttrById,
  setAttrById,
  removeAttrById,
  toggleClassById,
  replaceSelectInnerById,
  injectNoindexMeta,
  injectSsrData,
  injectHead,
  markServerRendered
};
