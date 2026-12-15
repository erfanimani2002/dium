#!/usr/bin/env node
/**
 * Generate PNG PWA icons from the brand mark.
 *
 * Rasterises a tiny HTML page showing site/assets/icons/icon.svg on the brand
 * deep-cocoa ground, using headless Chrome/Edge (already on this machine).
 *
 *   node tools/make-icons.mjs
 *
 * Outputs (into site/assets/icons/):
 *   icon-192.png, icon-512.png, icon-maskable-192.png, icon-maskable-512.png
 *
 * Run again only when the brand mark changes.
 */
import { writeFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const iconDir = join(root, 'site', 'assets', 'icons');

const CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  process.env.LOCALAPPDATA ? `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe` : '',
];

function findBrowser() {
  for (const p of CANDIDATES) if (p && existsSync(p)) return p;
  throw new Error('No Chrome/Edge found — cannot rasterise icons.');
}

/** Inner content of the brand mark (outer <svg> wrapper stripped). */
function brandInner() {
  const raw = readFileSync(join(iconDir, 'icon.svg'), 'utf8');
  return raw
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>[\s\S]*$/, '');
}

function svgOnCocoa(size, maskable) {
  // Maskable icons must keep a 20 % safe zone (AGENTS.md §2.4); the plain icon
  // is full-bleed because the mark carries its own cocoa ground.
  const pad = maskable ? size * 0.2 : 0;
  const side = size - pad * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}"
     viewBox="0 0 100 100" style="position:absolute;left:${pad}px;top:${pad}px">
  ${brandInner()}
</svg>`;
}

function page(size, maskable) {
  return `<!doctype html><meta charset="utf-8">
<style>
  html,body{margin:0;padding:0;width:${size}px;height:${size}px;overflow:hidden;background:#33251B}
  #w{position:relative;width:${size}px;height:${size}px}
</style>
<div id="w"><svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100" style="position:absolute;inset:0"><rect width="100" height="100" fill="#33251B"/></svg>${svgOnCocoa(size, maskable)}</div>`;
}

function shot(html, out, size) {
  const tmp = join(iconDir, `.tmp-${size}-${Date.now()}.html`);
  writeFileSync(tmp, html);
  const res = spawnSync(
    findBrowser(),
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      `--window-size=${size},${size}`,
      `--screenshot=${out}`,
      '--hide-scrollbars',
      'file:///' + tmp.replace(/\\/g, '/'),
    ],
    { stdio: 'ignore', timeout: 60000 }
  );
  try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
  if (!existsSync(out)) throw new Error(`screenshot failed (status ${res.status})`);
}

if (!existsSync(iconDir)) mkdirSync(iconDir, { recursive: true });

const browser = findBrowser();
console.log('browser:', browser);

for (const [size, maskable] of [[192, false], [512, false], [192, true], [512, true]]) {
  const name = maskable ? `icon-maskable-${size}.png` : `icon-${size}.png`;
  try {
    shot(page(size, maskable), join(iconDir, name), size);
    console.log('OK   ' + name);
  } catch (e) {
    console.error('FAIL ' + name + ' — ' + e.message);
    process.exitCode = 1;
  }
}
