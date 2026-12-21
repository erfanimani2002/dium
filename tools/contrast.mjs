/* tools/contrast.mjs — WCAG contrast check for the dium Liquid Glass system.
   Resolved token values (kept in sync with style.css). Reports every text/
   background pair that matters, compositing the glass tint over the worst-case
   ambient blobs and over the solid surfaces. Dev-only. Run: node tools/contrast.mjs */

const hex = (h) => {
  h = h.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};
const rgba = (hexStr, a) => { const [r, g, b] = hex(hexStr); return [r, g, b, a]; };
function over(fg, bg) {
  const a = fg[3] === undefined ? 1 : fg[3];
  return [0, 1, 2].map((i) => Math.round(fg[i] * a + bg[i] * (1 - a)));
}
function lum([r, g, b]) {
  const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function ratio(a, b) {
  const l1 = lum(a), l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
const fmt = (n) => n.toFixed(2).padStart(6);

const themes = {
  dark: {
    bg: hex('#33251B'), surface: hex('#4A3627'), surfaceRaised: hex('#563F2E'),
    text: hex('#FCF7D9'), textMuted: rgba('#FCF7D9', .80), textFaint: rgba('#FCF7D9', .58),
    accent: hex('#F0C5D4'), accentText: hex('#F0C5D4'), onAccent: hex('#33251B'),
    success: hex('#6E8A66'), successText: hex('#9DC094'),
    danger: hex('#A8462F'), dangerText: hex('#E7A18D'),
    warning: hex('#8A5A22'), warningText: hex('#E4B478'),
    info: hex('#7B5A49'), infoText: hex('#CBB2A1'),
    onFill: hex('#FFFDF0'),
    btnB: hex('#EADFB4'), btnInk: hex('#33251B'),
    glassTint: rgba('#322419', .62), glassThick: rgba('#281C13', .72),
    blobs: { 'pink-mid': hex('#E0A5BB'), rosewood: hex('#7B5A49'), 'dusty-rose': hex('#D9A9B8'), 'cocoa-mid': hex('#8C6F5C') }
  },
  light: {
    bg: hex('#FCF7D9'), surface: hex('#FFFDF0'), surfaceRaised: hex('#FFFFFF'),
    text: hex('#4A3627'), textMuted: rgba('#4A3627', .80), textFaint: rgba('#4A3627', .62),
    accent: hex('#DC9DB5'), accentText: hex('#604734'), onAccent: hex('#33251B'),
    success: hex('#4E6A47'), successText: hex('#4E6A47'),
    danger: hex('#A8462F'), dangerText: hex('#97381F'),
    warning: hex('#855314'), warningText: hex('#855314'),
    info: hex('#7B5A49'), infoText: hex('#6B4C3C'),
    onFill: hex('#FFFDF0'),
    btnB: hex('#4A3627'), btnInk: hex('#FFFDF0'),
    glassTint: rgba('#FFFDF0', .64), glassThick: rgba('#FFFDF0', .76),
    blobs: { pink: hex('#F0C5D4'), 'blush-deep': hex('#E9BFBC'), 'pink-hi': hex('#F9E0E8'), 'cream-deep': hex('#EADFB4') }
  }
};

const body = 4.5, large = 3.0;
const rows = [];
function test(theme, name, fg, bg, need) {
  const fgC = fg.length === 4 ? over(fg, bg) : fg;
  const r = ratio(fgC, bg);
  rows.push({ theme, name, r, need, ok: r >= need });
}
const pillMix = (c, a, bg) => over([c[0], c[1], c[2], a], bg);

for (const [name, t] of Object.entries(themes)) {
  test(name, 'text on surface', t.text, t.surface, body);
  test(name, 'text on raised surface', t.text, t.surfaceRaised, body);
  test(name, 'muted text on surface', t.textMuted, t.surface, body);
  test(name, 'text on base bg', t.text, t.bg, body);
  test(name, 'accent text on base bg', t.accentText, t.bg, large);

  const unders = Object.entries(t.blobs).map(([k, v]) => [k, v]).concat([['base', t.bg], ['surface', t.surface]]);
  for (const [bk, under] of unders) {
    for (const [layer, tint] of [['tint', t.glassTint], ['thick', t.glassThick]]) {
      const eff = over(tint, under);
      test(name, `text on glass-${layer} / over ${bk}`, t.text, eff, body);
      test(name, `muted text on glass-${layer} / over ${bk}`, t.textMuted, eff, body);
      test(name, `accent text on glass-${layer} / over ${bk}`, t.accentText, eff, large);
    }
  }

  test(name, 'success pill', t.successText, pillMix(t.success, .16, t.surface), large);
  test(name, 'danger pill', t.dangerText, pillMix(t.danger, .16, t.surface), large);
  test(name, 'warning pill', t.warningText, pillMix(t.warning, .18, t.surface), large);
  test(name, 'info pill', t.infoText, pillMix(t.info, .16, t.surface), large);

  test(name, 'primary button ink on gradient', t.btnInk, t.btnB, body);
  test(name, 'danger button ink on fill', t.onFill, t.danger, body);
  test(name, 'accent badge ink on fill', t.onAccent, t.accent, large);
}

/* ------------------------- storefront (light-only) explicit pairs -------- */
/* The shop builds everything from the same tokens; these pairs cover the
   storefront-specific surfaces and the worst-case ambient background under
   glass. Keep them in sync with site/shop/shop.css. */
{
  const L = themes.light;
  const creamHi = hex('#FFFDF0');
  const blushInset = hex('#F6D8D6');
  const pinkHi = hex('#F9E0E8');
  const pink = hex('#F0C5D4');
  const creamDeep = hex('#EADFB4');
  const accentSoft = pillMix(L.accent, .16, L.surface);

  test('light-shop', 'price on card surface', L.text, L.surface, body);
  test('light-shop', 'price on raised surface', L.text, L.surfaceRaised, body);
  test('light-shop', 'brand/caption muted on surface', L.textMuted, L.surface, body);
  test('light-shop', 'hero title cocoa on cream-hi', hex('#604734'), creamHi, body);
  test('light-shop', 'hero title cocoa on pink-hi', hex('#604734'), pinkHi, body);
  test('light-shop', 'eyebrow cocoa on blush-hi', hex('#604734'), hex('#FCECEA'), body);
  test('light-shop', 'discount pill cocoa on accent-soft', L.accentText, accentSoft, body);
  test('light-shop', 'tab active text on accent lens', L.text, accentSoft, body);
  test('light-shop', 'track/step muted on surface', L.textMuted, L.surface, body);
  test('light-shop', 'field text on blush inset', L.text, blushInset, body);
  test('light-shop', 'field label muted on surface', L.textMuted, L.surface, body);
  test('light-shop', 'footer link muted on surface', L.textMuted, L.surface, body);
  test('light-shop', 'footer heading on surface', L.text, L.surface, body);
  test('light-shop', 'footer complaint link on surface', L.accentText, L.surface, body);
  test('light-shop', 'footer contact number on surface', L.text, L.surface, body);
  test('light-shop', 'footer contact label muted on surface', L.textMuted, L.surface, body);
  test('light-shop', 'footer contact icon accent on accent-soft', L.accentText, accentSoft, large);
  test('light-shop', 'footer brand note accent on soft surface', L.accentText, pillMix(hex('#F6D8D6'), .14, L.surface), large);
  test('light-shop', 'faq question text on surface', L.text, L.surface, body);
  test('light-shop', 'faq answer text on surface', L.text, L.surface, body);
  test('light-shop', 'faq muted marker on surface', L.textMuted, L.surface, large);
  test('light-shop', 'prose body text on prose card', L.text, L.surface, body);
  test('light-shop', 'prose heading cocoa on prose card', hex('#604734'), L.surface, body);
  test('light-shop', 'prose muted text on prose card', L.textMuted, L.surface, body);
  test('light-shop', 'prose link cocoa on prose card', L.accentText, L.surface, body);
  test('light-shop', 'prose note text on blush inset', L.text, blushInset, body);
  test('light-shop', 'contact card hint muted on surface', L.textMuted, L.surface, body);
  test('light-shop', 'contact card link cocoa on surface', L.accentText, L.surface, body);
  test('light-shop', 'breadcrumb muted on base bg', L.textMuted, L.bg, body);
  test('light-shop', 'checkout pay links cocoa on surface', L.accentText, L.surface, body);

  for (const [bk, under] of [['pink', pink], ['pink-hi', pinkHi], ['cream-deep', creamDeep], ['cream-hi', creamHi]]) {
    for (const [layer, tint] of [['thin', rgba('#FFFDF0', .52)], ['tint', L.glassTint], ['thick', L.glassThick]]) {
      const eff = over(tint, under);
      test('light-shop', `tab text on glass-${layer} / ${bk}`, L.text, eff, body);
      test('light-shop', `tab inactive on glass-${layer} / ${bk}`, L.textMuted, eff, body);
      test('light-shop', `discount badge on glass-${layer} / ${bk}`, L.dangerText, eff, large);
    }
  }

  test('light-shop', 'success pill', L.successText, pillMix(L.success, .16, L.surface), large);
  test('light-shop', 'danger pill', L.dangerText, pillMix(L.danger, .14, L.surface), large);
  test('light-shop', 'warning pill', L.warningText, pillMix(L.warning, .18, L.surface), large);
  test('light-shop', 'info pill', L.infoText, pillMix(L.info, .16, L.surface), large);
  test('light-shop', 'badge ink on accent', L.onAccent, L.accent, large);
}

let fails = 0;
for (const r of rows) if (!r.ok) fails++;
const pad = (s, n) => String(s).padEnd(n);
if (fails) {
  console.log('FAILURES:');
  for (const r of rows) if (!r.ok) console.log('\x1b[31m' + pad(r.theme, 6) + pad(r.name, 44) + fmt(r.r) + '  need ' + r.need.toFixed(1) + '\x1b[0m');
}
console.log('\n---- all checks ----');
for (const r of rows) console.log(pad(r.theme, 6) + pad(r.name, 44) + fmt(r.r) + '  ' + r.need.toFixed(1) + '  ' + (r.ok ? 'PASS' : 'FAIL'));
console.log(`\n${rows.length - fails}/${rows.length} pass  (${fails} fail)`);
process.exit(fails ? 1 : 0);
