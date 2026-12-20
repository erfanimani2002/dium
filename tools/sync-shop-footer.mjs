#!/usr/bin/env node
/* tools/sync-shop-footer.mjs — refresh the static (no-JS / crawler) footer
 * fallback in every storefront shell from site/shop/shop-config.js.
 *
 * The live footer is rendered client-side by shop-chrome.js from ShopConfig.
 * The shells keep a pre-rendered copy between the `shop-footer:start/end`
 * markers so curl, crawlers and visitors without JavaScript still get the
 * address, phones, legal links and e-Namad slot.
 *
 *   node tools/sync-shop-footer.mjs          # rewrite the shells
 *   node tools/sync-shop-footer.mjs --check  # exit 1 if any shell is stale
 *
 * Dev-only, no dependencies. Run after editing shop-config.js.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const check = process.argv.includes('--check');

function read(p) { return fs.readFileSync(p, 'utf8'); }

function loadFooterHtml() {
  const sandbox = {
    window: {},
    document: {
      readyState: 'loading',
      addEventListener: function () {},
      getElementById: function () { return null; },
      querySelector: function () { return null; },
      querySelectorAll: function () { return []; },
      documentElement: { classList: { toggle: function () {}, add: function () {}, remove: function () {} } },
      body: { classList: { contains: function () { return false; }, add: function () {} }, appendChild: function () {} },
      hidden: false
    },
    localStorage: { getItem: function () { return null; }, setItem: function () {} },
    location: { pathname: '/' },
    Intl: Intl
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read(path.join(SITE, 'shop', 'shop-i18n.js')), sandbox, { filename: 'shop-i18n.js' });
  vm.runInContext(read(path.join(SITE, 'shop', 'shop-config.js')), sandbox, { filename: 'shop-config.js' });
  vm.runInContext(read(path.join(SITE, 'shop', 'shop-chrome.js')), sandbox, { filename: 'shop-chrome.js' });
  return sandbox.ShopFooter.html(sandbox.ShopConfig);
}

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (p.endsWith('.html')) out.push(p);
  }
  return out;
}

const inner = loadFooterHtml();
const htmlFiles = walk(SITE).filter((p) => /class="[^"]*shop-body/.test(read(p)));
let changed = 0;
let stale = 0;

for (const file of htmlFiles) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const src = read(file);
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const re = /([ \t]*)<!-- shop-footer:start -->[\s\S]*?<!-- shop-footer:end -->/;
  if (!re.test(src)) {
    console.error('missing shop-footer markers: ' + rel);
    stale++;
    continue;
  }
  const next = src.replace(re, (m, indent) => {
    const pad = indent;
    return pad + '<!-- shop-footer:start -->' + eol +
      pad + '  ' + inner.replace(/\n/g, eol + pad + '  ') + eol +
      pad + '<!-- shop-footer:end -->';
  });
  if (next !== src) {
    changed++;
    if (!check) fs.writeFileSync(file, next);
    else console.log('stale: ' + rel);
  }
}

if (check) {
  if (stale) { console.error(`shop footer: ${stale} shell(s) missing markers`); process.exit(1); }
  if (changed) { console.error(`shop footer: ${changed} shell(s) stale — run node tools/sync-shop-footer.mjs`); process.exit(1); }
  console.log(`shop footer: ${htmlFiles.length} shells in sync with shop-config.js`);
} else {
  if (stale) process.exit(1);
  console.log(`shop footer: ${htmlFiles.length} shells scanned, ${changed} updated`);
}
