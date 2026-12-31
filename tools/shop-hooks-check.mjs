/* tools/shop-hooks-check.mjs — the Phase 0 safety net for the storefront
 * redesign.
 *
 * The storefront is rendered by classic scripts that own a contract of element
 * ids, data-* attributes and class names. A redesign may change layout, but it
 * must never delete a hook a script reads or writes.
 *
 * This tool:
 *   1. finds every storefront shell (`body.shop-body`),
 *   2. reads the `<script src>` list on each shell,
 *   3. extracts every id / data-* / class hook a script *reads*, and
 *   4. fails when a read hook is neither present in the page markup nor created
 *      by some shop script (runtime-generated markup is allowed).
 *
 * A committed baseline (`tools/fixtures/shop-hooks.json`) records the static
 * hooks of the untouched code; every later run also fails if one is removed.
 *
 *   node tools/shop-hooks-check.mjs                 # check
 *   node tools/shop-hooks-check.mjs --write-baseline  # (re)write the baseline
 *
 * Dev-only. No dependencies.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const BASELINE = path.join(ROOT, 'tools', 'fixtures', 'shop-hooks.json');

const writeBaseline = process.argv.includes('--write-baseline');

function read(p) { return fs.readFileSync(p, 'utf8'); }
function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/* ------------------------------------------------------------ shells */
const htmlFiles = walk(SITE).filter((p) => p.endsWith('.html'));
const shells = [];
for (const file of htmlFiles) {
  const html = read(file);
  if (!/class="[^"]*shop-body/.test(html)) continue;
  shells.push({ file, rel: path.relative(ROOT, file).replace(/\\/g, '/'), html });
}

/* --------------------------------------------------- script references */
function resolveScript(src) {
  // Absolute site paths: /shop/shop.js -> site/shop/shop.js ; /style.css etc.
  if (src.startsWith('/')) return path.join(SITE, src.slice(1));
  return path.resolve(path.dirname(shell.file), src); // (unused in practice)
}

for (const shell of shells) {
  shell.scripts = [];
  const re = /<script\b[^>]*\bsrc="([^"]+)"/gi;
  let m;
  while ((m = re.exec(shell.html))) {
    if (!/\.js($|\?)/.test(m[1])) continue;
    const abs = resolveScript(m[1]);
    if (fs.existsSync(abs)) shell.scripts.push(abs);
  }
}

/* ------------------------------------------------ hook extraction (JS) */
function kebab(name) {
  return name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
}

function extractReads(js) {
  const ids = new Set();
  const data = new Set();
  const classes = new Set();

  const addId = (s) => { if (s && /^[A-Za-z][\w-]*$/.test(s)) ids.add(s); };
  const addData = (s) => { if (s && /^data-[\w-]+$/.test(s)) data.add(s); };
  const addClass = (s) => { if (s && /^[A-Za-z_][\w-]*$/.test(s) && !/^\d/.test(s)) classes.add(s); };

  let m;
  const idRe = /getElementById\(\s*['"]([^'"]+)['"]/g;
  while ((m = idRe.exec(js))) addId(m[1]);

  const hashRe = /(?:querySelector(?:All)?|\$|\$\$)\(\s*['"]#([A-Za-z][\w-]*)/g;
  while ((m = hashRe.exec(js))) addId(m[1]);

  const dataAttrRe = /getAttribute\(\s*['"](data-[\w-]+)['"]/g;
  while ((m = dataAttrRe.exec(js))) addData(m[1]);

  const dataSelRe = /(?:querySelector(?:All)?|\$|\$\$)\(\s*['"][^'"]*?\[(data-[\w-]+)[\]=~|^$*]/g;
  while ((m = dataSelRe.exec(js))) addData(m[1]);

  const datasetRe = /\.dataset\.([A-Za-z][\w]*)/g;
  while ((m = datasetRe.exec(js))) addData('data-' + kebab(m[1]));

  const classSelRe = /(?:querySelector(?:All)?|closest|\$|\$\$)\(\s*['"]\.([A-Za-z][\w-]*)/g;
  while ((m = classSelRe.exec(js))) addClass(m[1]);

  const classListRe = /classList\.(?:add|remove|toggle|contains)\(\s*['"]([A-Za-z][\w-]*)['"]/g;
  while ((m = classListRe.exec(js))) addClass(m[1]);

  return { ids, data, classes };
}

/* --------------------------------------------- generated hooks (shop JS + SSR) */
/* The server renderer (api/_lib/html.js) injects the `#dium-ssr-data` payload
   into server-rendered HTML; count its literal markup as generated too. */
const shopJsFiles = walk(path.join(SITE, 'shop')).filter((p) => p.endsWith('.js'));
const ssrFiles = [path.join(ROOT, 'api', '_lib', 'html.js'), path.join(ROOT, 'api', '_lib', 'render.js')]
  .filter((p) => fs.existsSync(p));
const allShopJs = shopJsFiles.concat(ssrFiles).map(read).join('\n');

function extractGenerated(js) {
  const ids = new Set();
  const data = new Set();
  const classes = new Set();

  let m;
  // id="literal" / id='literal' / id = 'literal'
  const idRe = /\bid\s*=\s*['"]([A-Za-z][\w-]*)['"]/g;
  while ((m = idRe.exec(js))) ids.add(m[1]);
  // wrap.id = 'shop-mini'
  const dotIdRe = /\.id\s*=\s*['"]([A-Za-z][\w-]*)['"]/g;
  while ((m = dotIdRe.exec(js))) ids.add(m[1]);
  // setAttribute('id', 'x')
  const setIdRe = /setAttribute\(\s*['"]id['"]\s*,\s*['"]([A-Za-z][\w-]*)['"]/g;
  while ((m = setIdRe.exec(js))) ids.add(m[1]);

  // any data-* literal (templates, get/setAttribute, dataset writes)
  const dataRe = /\b(data-[a-z][\w-]*)\b/g;
  while ((m = dataRe.exec(js))) data.add(m[1]);

  // class="a b c" (also unterminated template fragments like class="shop-x' + …)
  const classAttrRe = /class="([^"'<>]*)/g;
  while ((m = classAttrRe.exec(js))) {
    for (const t of m[1].split(/\s+/)) {
      if (/^[A-Za-z_][\w-]*$/.test(t) && !t.includes('$')) classes.add(t);
    }
  }
  const classWriteRe = /classList\.(?:add|remove|toggle)\(([^)]*)\)/g;
  while ((m = classWriteRe.exec(js))) {
    const lit = /['"]([A-Za-z][\w-]*)['"]/g;
    let q;
    while ((q = lit.exec(m[1]))) classes.add(q[1]);
  }
  return { ids, data, classes };
}

const generated = extractGenerated(allShopJs);

/* ------------------------------------------------------- present in HTML */
function presentIn(html, kind, name) {
  if (kind === 'id') return new RegExp('\\bid="' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"').test(html);
  if (kind === 'data') return new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?==|\\s|>)').test(html);
  // class: parse class attributes
  const re = /class="([^"]*)"/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[1].split(/\s+/).includes(name)) return true;
  }
  return false;
}

/* ------------------------------------------------------------- check */
const problems = [];

/* A script may be shared by several shells (shop-order.js serves /order and
   /order/success and reads each page's root). A hook is therefore satisfied if
   it appears in *any* shell that loads that script, or is generated by shop JS. */
const shellsByScript = new Map();
for (const shell of shells) {
  for (const script of shell.scripts) {
    if (!shellsByScript.has(script)) shellsByScript.set(script, []);
    shellsByScript.get(script).push(shell);
  }
}

const baseline = writeBaseline || !fs.existsSync(BASELINE)
  ? null
  : JSON.parse(read(BASELINE));

const nextBaseline = { generated: { ids: [], data: [], classes: [] }, pages: {} };

const LABELS = { ids: 'id', data: 'data', classes: 'class' };

for (const shell of shells) {
  const staticHooks = [];

  // per-page reads, for the static baseline
  for (const kind of ['ids', 'data', 'classes']) {
    const pageReads = new Set();
    for (const script of shell.scripts) {
      extractReads(read(script))[kind].forEach((x) => pageReads.add(x));
    }
    for (const name of pageReads) {
      if (presentIn(shell.html, LABELS[kind], name)) staticHooks.push(kind + ':' + name);
    }
  }

  // contract: every read hook must be in a linked shell or generated
  for (const script of shell.scripts) {
    const r = extractReads(read(script));
    const linked = shellsByScript.get(script) || [];
    for (const kind of ['ids', 'data', 'classes']) {
      for (const name of r[kind]) {
        const inLinked = linked.some((s) => presentIn(s.html, LABELS[kind], name));
        const gen = generated[kind].has(name);
        if (!inLinked && !gen) {
          problems.push(`${shell.rel}: ${path.basename(script)} reads ${LABELS[kind]} "${name}" but it is neither in a shell that loads it nor created by shop JS`);
        }
      }
    }
  }

  // regression against the committed baseline: static hooks must stay in markup
  if (baseline && baseline.pages[shell.rel]) {
    for (const hook of baseline.pages[shell.rel]) {
      const [kind, name] = hook.split(':');
      if (!presentIn(shell.html, LABELS[kind], name)) {
        problems.push(`${shell.rel}: baseline ${LABELS[kind]} "${name}" was removed from the shell`);
      }
    }
  }

  nextBaseline.pages[shell.rel] = Array.from(new Set(staticHooks)).sort();
}

for (const kind of ['ids', 'data', 'classes']) {
  nextBaseline.generated[kind] = Array.from(generated[kind]).sort();
}

if (writeBaseline) {
  fs.mkdirSync(path.dirname(BASELINE), { recursive: true });
  fs.writeFileSync(BASELINE, JSON.stringify(nextBaseline, null, 2) + '\n');
  console.log(`wrote baseline: ${path.relative(ROOT, BASELINE)} (${shells.length} shells)`);
}

/* ------------------------------------------------------------- report */
let staticTotal = 0;
let readsTotal = 0;
for (const shell of shells) {
  const s = nextBaseline.pages[shell.rel] || [];
  staticTotal += s.length;
  readsTotal += shell.scripts.length;
}
console.log(`shop hooks: ${shells.length} shells, ${readsTotal} script references, ${staticTotal} static hooks`);

if (problems.length) {
  console.log('\nFAILURES:');
  for (const p of problems) console.log('  ✗ ' + p);
  process.exit(1);
}
console.log('ALL PASSED — every read hook is present in markup or generated by shop JS');