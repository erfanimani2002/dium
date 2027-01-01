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
const OUT = process.env.UI_SHOTS_OUT ? path.resolve(process.env.UI_SHOTS_OUT) : path.join(ROOT, 'docs', 'screens');
fs.mkdirSync(OUT, { recursive: true });

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf' };

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);

      /* Direct repo files first (/site/…, /ui-kit.html, /tools/…). */
      const direct = path.join(ROOT, p);
      let file = (p !== '/' && direct.startsWith(ROOT) && fs.existsSync(direct) && fs.statSync(direct).isFile())
        ? direct
        : null;

      /* The deployed site root is `site/`, so root-relative storefront assets
         (/style.css, /shop/…, /assets/…) resolve inside site/ in the harness
         too. Direct repo files (fixtures, ui-kit) still win above. */
      if (!file) {
        const inSite = path.join(ROOT, 'site', p.replace(/^\//, ''));
        if (inSite.startsWith(path.join(ROOT, 'site')) && fs.existsSync(inSite) && fs.statSync(inSite).isFile()) file = inSite;
      }

      /* Clean URLs + the storefront rewrites from vercel.json. Kept only for
         the harness so /shop, /product/:slug and /order/success behave like
         the deployed site; the manager/kit/track presets still use direct
         /site/… paths. */
      if (!file) {
        const CLEAN = {
          '/': 'site/_shells/index.html',
          '/shop': 'site/_shells/shop.html',
          '/brands': 'site/_shells/brands.html',
          '/cart': 'site/cart.html',
          '/wishlist': 'site/wishlist.html',
          '/checkout': 'site/checkout.html',
          '/order': 'site/order.html',
          '/order/success': 'site/order/success.html',
          '/manager': 'site/manager.html',
          '/track': 'site/track.html'
        };
        let rel = CLEAN[p];
        if (!rel && /^\/product\/[^/]+$/.test(p)) rel = 'site/_shells/product.html';
        if (!rel && /^\/brand\/[^/]+$/.test(p)) rel = 'site/_shells/brand.html';
        if (!rel && /^\/category\/[^/]+$/.test(p)) rel = 'site/_shells/category.html';
        if (!rel) {
          const clean = path.join(ROOT, 'site', p.replace(/^\//, '') + '.html');
          if (fs.existsSync(clean) && fs.statSync(clean).isFile()) rel = path.relative(ROOT, clean).replace(/\\/g, '/');
        }
        if (rel) file = path.join(ROOT, rel);
      }

      if (!file || !file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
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
const VIEWS = ['products', 'inventory', 'neworder', 'orders', 'accounting', 'settings'];
function appPreset() {
  const shots = [];
  for (const v of VIEWS) {
    shots.push({ name: `app/390-dark-${v}`, path: '/site/manager.html', w: 390, h: 844, theme: 'dark', eval: `window.Screens&&Screens.show('${v}')` });
    shots.push({ name: `app/1440-dark-${v}`, path: '/site/manager.html', w: 1440, h: 900, theme: 'dark', eval: `window.Screens&&Screens.show('${v}')` });
  }
  shots.push({ name: 'app/390-light-products', path: '/site/manager.html', w: 390, h: 844, theme: 'light', eval: "window.Screens&&Screens.show('products')" });
  shots.push({ name: 'app/1440-light-accounting', path: '/site/manager.html', w: 1440, h: 900, theme: 'light', eval: "window.Screens&&Screens.show('accounting')" });
  shots.push({ name: 'app/390-dark-orders-customers', path: '/site/manager.html', w: 390, h: 844, theme: 'dark', eval: "Screens.state.ordersTab='customers';window.Screens&&Screens.show('orders')" });
  return shots;
}

const TRACK_SUBMIT = "document.getElementById('track-phone').value='09121234567';document.getElementById('track-name').value='مریم احمدی';document.getElementById('track-form').dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));";

const PRESETS = {
  kit: [
    { name: 'kit/dark', path: '/ui-kit.html', w: 1440, h: 3200, theme: 'dark' },
    { name: 'kit/light', path: '/ui-kit.html', w: 1440, h: 3200, theme: 'light' },
    { name: 'kit/dark-rt', path: '/ui-kit.html', w: 1440, h: 3200, theme: 'dark', sim: 'rt' },
    { name: 'kit/light-contrast', path: '/ui-kit.html', w: 1440, h: 3200, theme: 'light', sim: 'contrast' },
    { name: 'kit/phone-dark', path: '/ui-kit.html', w: 390, h: 3600, theme: 'dark' },
    { name: 'kit/storefront-light', path: '/ui-kit.html#storefront', w: 1440, h: 1400, theme: 'light' }
  ],
  app: appPreset(),
  inventory: (function () {
    const probe = "(()=>{var host=document.getElementById('view-inventory');var rows=host?host.querySelectorAll('.inv-row'):[];var first=rows[0];var bar=host?host.querySelector('.inv-savebar'):null;var th=host?host.querySelector('.inv-thead'):null;return {vw:innerWidth,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,rows:rows.length,variants44:host?Array.prototype.slice.call(rows).filter(function(r){return r.textContent.indexOf('44 ml')>=0;}).length:0,thead:!!th,theadDisplay:th?getComputedStyle(th).display:null,savebar:!!bar,savebarHidden:bar?bar.hasAttribute('hidden'):null,first:first?{w:Math.round(first.getBoundingClientRect().width),h:Math.round(first.getBoundingClientRect().height)}:null};})()";
    const dirtyProbe = "(()=>{var host=document.getElementById('view-inventory');var rows=host?host.querySelectorAll('.inv-row.is-dirty'):[];var bar=host?host.querySelector('.inv-savebar'):null;return {vw:innerWidth,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,dirty:rows.length,savebar:!!bar,savebarHidden:bar?bar.hasAttribute('hidden'):null,count:bar?bar.textContent:null};})()";
    const showEval = "(async function(){for(var i=0;i<100 && !(window.Screens && Screens.state.catalog && Screens.state.catalog.length);i++)await new Promise(function(r){setTimeout(r,80);});window.Screens&&Screens.show('inventory');for(var n=0;n<100;n++){var r=document.querySelector('#view-inventory .inv-row');if(r){await new Promise(function(res){setTimeout(res,450);});window.scrollTo(0,r.getBoundingClientRect().top+scrollY-260);return;}await new Promise(function(r){setTimeout(r,80);});}})()";
    const dirtyEval = "(async function(){for(var i=0;i<100 && !(window.Screens && Screens.state.catalog && Screens.state.catalog.length);i++)await new Promise(function(r){setTimeout(r,80);});window.Screens&&Screens.show('inventory');for(var n=0;n<100;n++){var el=document.querySelector('#view-inventory .inv-input--stock');if(el){el.value='۹۹';el.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(function(res){setTimeout(res,450);});var row=el.closest('.inv-row');if(row)window.scrollTo(0,row.getBoundingClientRect().top+scrollY-260);return;}await new Promise(function(r){setTimeout(r,80);});}})()";
    return [
      { name: 'inventory/390-stress', path: '/site/manager.html?stress=1', w: 390, h: 844, theme: 'dark', viewportOnly: true, eval: showEval, wait: '#view-inventory .inv-row', probe: probe },
      { name: 'inventory/1280-stress', path: '/site/manager.html?stress=1', w: 1280, h: 900, theme: 'dark', viewportOnly: true, eval: showEval, wait: '#view-inventory .inv-row', probe: probe },
      { name: 'inventory/390-dirty', path: '/site/manager.html?stress=1', w: 390, h: 844, theme: 'dark', viewportOnly: true, eval: dirtyEval, wait: '#view-inventory .inv-row.is-dirty', probe: dirtyProbe },
      { name: 'inventory/1280-dirty', path: '/site/manager.html?stress=1', w: 1280, h: 900, theme: 'dark', viewportOnly: true, eval: dirtyEval, wait: '#view-inventory .inv-row.is-dirty', probe: dirtyProbe }
    ];
  })(),
  track: trackPreset()
};
function trackPreset() {
  return [
    { name: 'track/390-dark-form', path: '/site/track.html', w: 390, h: 900, theme: 'dark' },
    { name: 'track/390-dark-results', path: '/site/track.html', w: 390, h: 1500, theme: 'dark', eval: TRACK_SUBMIT },
    { name: 'track/390-light-results', path: '/site/track.html', w: 390, h: 1500, theme: 'light', eval: TRACK_SUBMIT },
    { name: 'track/1440-dark-results', path: '/site/track.html', w: 1440, h: 1000, theme: 'dark', eval: TRACK_SUBMIT },
    { name: 'track/390-dark-notfound', path: '/site/track.html', w: 390, h: 900, theme: 'dark', eval: "window.__trackMode='not_found';" + TRACK_SUBMIT }
  ];
}
function trackMockSource() {
  return `(function(){
    window.__trackMode = 'ok';
    var OK = { status: 'ok', orders: [
      { stage: 'shipped', created_at: '2026-12-02T09:00:00Z', shipped_at: '2026-12-04T12:00:00Z', delivered_at: null, shipping_method: 'post', tracking: '12345678901234567890', items: [{ name: 'سرم ویتامین سی ۳۰ میلی‌لیتر', qty: 2 }, { name: 'کرم مرطوب‌کننده', qty: 1 }] },
      { stage: 'preparing', created_at: '2026-12-09T10:00:00Z', shipped_at: null, delivered_at: null, shipping_method: 'courier', tracking: null, items: [{ name: 'ماسک ورقه‌ای', qty: 3 }] }
    ] };
    var NF = { status: 'not_found' };
    window.fetch = function(){ return Promise.resolve({ ok: true, status: 200, json: function(){ return Promise.resolve(window.__trackMode === 'not_found' ? NF : OK); } }); };
  })();`;
}

function mockSource() {
  const fixture = fs.readFileSync(path.join(ROOT, 'tools', 'fixtures', 'rpc-shapes.json'), 'utf8');
  const inventory = fs.readFileSync(path.join(ROOT, 'tools', 'fixtures', 'inventory-40.json'), 'utf8');
  return `(function(){
    var F = ${fixture};
    var INV = ${inventory};
    var stress = location.search.indexOf('stress=1') >= 0;
    var session = { user: { id: 'owner-test', email: 'owner@dium.co' } };
    function rowsFor(table){
      if (stress) {
        if (table === 'products') return INV.products.slice();
        if (table === 'product_variants') return INV.variants.slice();
        if (table === 'brands') return INV.brands.slice();
        if (table === 'stock_movements') return INV.movements.slice();
        if (table === 'settings') return (F.tables.settings || []).slice();
      }
      if (table === 'products') { var vs = F.tables.product_variants || []; return (F.tables.products || []).map(function(p){ var c = Object.assign({}, p); c.variants = vs.filter(function(v){ return v.product_id === p.id; }); return c; }); }
      if (table === 'profiles') return [{ user_id: 'owner-test', role: 'admin' }];
      return (F.tables[table] || []).slice();
    }
    function builder(table){
      var data = rowsFor(table); var b = {};
      ['select','range','order','limit','eq','gte','lte','neq','in','is','filter'].forEach(function(m){ b[m] = function(){ return b; }; });
      b.maybeSingle = function(){ return Promise.resolve({ data: data[0] || null, error: null }); };
      b.single = b.maybeSingle;
      b.then = function(res, rej){ return Promise.resolve({ data: data, error: null }).then(res, rej); };
      return b;
    }
    function rpc(name, params){
      if (name === 'list_customers') { var s = params && params.p_sort; return { data: F.rpc['list_customers' + (s ? ' ' + s : '')] || F.rpc.list_customers || [], error: null }; }
      if (name === 'my_notification_status') return { data: F.rpc.my_notification_status || { telegram_connected: true, push_devices: 1 }, error: null };
      var d = F.rpc[name];
      if (d === undefined) { if (name.indexOf('report_') === 0) d = {}; else d = []; }
      return { data: d, error: null };
    }
    window.supabase = { createClient: function(){
      return {
        auth: {
          getSession: function(){ return Promise.resolve({ data: { session: session }, error: null }); },
          onAuthStateChange: function(cb){ setTimeout(function(){ cb('SIGNED_IN', session); }, 0); return { data: { subscription: { unsubscribe: function(){} } } }; },
          signInWithPassword: function(){ return Promise.resolve({ data: { session: session }, error: null }); },
          signOut: function(){ return Promise.resolve({ error: null }); }
        },
        from: function(t){ return builder(t); },
        rpc: function(n, p){ return Promise.resolve(rpc(n, p)); },
        channel: function(){ var ch = { on: function(){ return ch; }, subscribe: function(cb){ if (cb) setTimeout(function(){ cb('SUBSCRIBED'); }, 0); return ch; } }; return ch; },
        removeChannel: function(){},
        storage: { from: function(){ return { getPublicUrl: function(){ return { data: { publicUrl: 'assets/logos/dium-tache-icon.svg' } }; }, upload: function(){ return Promise.resolve({ data: { path: '' }, error: null }); } }; } },
        functions: { invoke: function(){ return Promise.resolve({ data: { updated: 0, skipped: [] }, error: null }); } }
      };
    } };
  })();`;
}


function storefrontFixtures() {
  const IMG = (n) => '/tools/fixtures/shop-media/' + n + '.svg';
  const cats = [
    { id: 'c1', name: 'آرایش چشم', slug: 'eye-makeup', image: IMG('cream'), image_kind: 'media', icon: null },
    { id: 'c2', name: 'رژ و لب', slug: 'lip', image: IMG('cleanser'), image_kind: 'media', icon: null },
    { id: 'c3', name: 'کرم و پودر', slug: 'face-makeup', image: IMG('lotion'), image_kind: 'media', icon: null },
    { id: 'c4', name: 'رایحه و عطر', slug: 'fragrance', image: IMG('mask'), image_kind: 'media', icon: null }
  ];
  const brands = [
    { id: 'b1', name: 'دیوم', slug: 'dium', logo: '/assets/logos/dium-tache-avatar.svg', description: 'لوازم آرایشی برای هر روز' },
    { id: 'b2', name: 'گلو', slug: 'glow', logo: null, description: 'درخشش و رنگ برای هر سلیقه' },
    { id: 'b3', name: 'نیلا', slug: 'nila', logo: null, description: 'رنگ‌های ملایم و ماندگار' }
  ];
  const products = [
    { id: 'p1', slug: 'lipstick-matte', name: 'رژ لب مات', brand: 'دیوم', price: 890000, compare_at: 1100000, available: true, image: IMG('serum'), short_description: 'رژ لب مات با پوشش کامل برای هر روز.', categories: [cats[1]], discount_pct: 19 },
    { id: 'p2', slug: 'foundation-light', name: 'کرم پودر سبک', brand: 'گلو', price: 640000, compare_at: null, available: true, image: IMG('cream'), short_description: 'کرم پودر سبک با پوشش یکدست.', categories: [cats[2]], discount_pct: 0 },
    { id: 'p3', slug: 'eyeliner-pencil', name: 'خط چشم مدادی', brand: 'نیلا', price: 420000, compare_at: 520000, available: true, image: IMG('cleanser'), short_description: 'خط چشم مدادی با کشیدن روان.', categories: [cats[0]], discount_pct: 19 },
    { id: 'p4', slug: 'eyeshadow-palette', name: 'پالت سایهٔ چشم', brand: 'دیوم', price: 380000, compare_at: null, available: false, image: IMG('lotion'), short_description: 'پالت سایهٔ چشم با رنگ‌های روزمره.', categories: [cats[0]], discount_pct: 0 },
    { id: 'p5', slug: 'floral-perfume', name: 'عطر گلی روزانه', brand: 'گلو', price: 760000, compare_at: 900000, available: true, image: IMG('oil'), short_description: 'رایحهٔ گلی و ملایم برای هر روز.', categories: [cats[3]], discount_pct: 16 },
    { id: 'p6', slug: 'night-cologne', name: 'ادکلن شب', brand: 'نیلا', price: 290000, compare_at: null, available: true, image: IMG('mask'), short_description: 'رایحهٔ گرم و ماندگار برای شب.', categories: [cats[3]], discount_pct: 0 },
    { id: 'p7', slug: 'volumizing-mascara', name: 'ریمل حجم‌دهنده', brand: 'دیوم', price: 720000, compare_at: 820000, available: true, image: IMG('serum'), short_description: 'ریمل حجم‌دهنده با فرمول ضدلک.', categories: [cats[0]], discount_pct: 12 },
    { id: 'p8', slug: 'compact-powder', name: 'پودر فشرده', brand: 'گلو', price: 850000, compare_at: null, available: true, image: IMG('cream'), short_description: 'پودر فشرده برای جلوهٔ مات.', categories: [cats[2]], discount_pct: 0 }
  ];
  const detail = {
    description: 'رژ لب مات با بافت سبک و پوشش کامل؛ مناسب استفادهٔ روزانه.',
    seo_title: 'رژ لب مات | دیوم',
    seo_description: 'رژ لب مات با پوشش کامل و ماندگاری مناسب برای استفادهٔ روزانه.',
    details: { volume: '۳٫۵ گرم', country: 'ایران', skin_type: 'همهٔ پوست‌ها', usage: 'روزانه', ingredients: 'روغن جوجوبا، ویتامین E', how_to_use: 'روی لب‌ها بزنید.', warnings: 'دور از دسترس کودکان نگهداری شود.' },
    images: [
      { path: IMG('serum'), alt: 'رژ لب مات', kind: 'image' },
      { path: IMG('cream'), alt: 'بافت رژ لب', kind: 'image' },
      { path: IMG('oil'), alt: 'بسته‌بندی', kind: 'image' }
    ],
    variants: [
      { id: 'v1', name: '۳٫۵ گرم', price: 890000, available: true, in_stock: true, swatch_color: null },
      { id: 'v2', name: '۵ گرم', price: 1290000, available: false, in_stock: false, swatch_color: null }
    ]
  };
  const details = {};
  products.forEach((p) => {
    details[p.slug] = p.slug === 'lipstick-matte'
      ? Object.assign({}, detail)
      : {
          description: p.short_description,
          seo_title: p.name + ' | دیوم',
          seo_description: p.short_description,
          details: {},
          images: [{ path: p.image, alt: p.name, kind: 'image' }],
          variants: p.slug === 'foundation-light' ? [
            { id: 'w1', name: '۳۰ میلی‌لیتر', price: p.price, available: true, in_stock: true, swatch_color: null },
            { id: 'w2', name: '۵۰ میلی‌لیتر', price: p.price + 120000, available: true, in_stock: true, swatch_color: null }
          ] : []
        };
  });
  const cart = [
    { product_id: 'p1', variant_id: null, slug: 'lipstick-matte', name: 'رژ لب مات', variant_name: '۳٫۵ گرم', price: 890000, image: IMG('serum'), qty: 1 },
    { product_id: 'p2', variant_id: 'w1', slug: 'foundation-light', name: 'کرم پودر سبک', variant_name: '۳۰ میلی‌لیتر', price: 640000, image: IMG('cream'), qty: 2 },
    { product_id: 'p5', variant_id: null, slug: 'floral-perfume', name: 'عطر گلی روزانه', variant_name: '', price: 760000, image: IMG('oil'), qty: 1 }
  ];
  const wishlist = [
    { product_id: 'p5', slug: 'floral-perfume', name: 'عطر گلی روزانه', price: 760000, image: IMG('oil') },
    { product_id: 'p6', slug: 'night-cologne', name: 'ادکلن شب', price: 290000, image: IMG('mask') }
  ];
  const summary = {
    ok: true, public_code: 'DM-8F3K2', order_status: 'new', payment_status: 'unpaid',
    total: 1580000, sub: 1390000, discount: 0, shipping_fee: 190000, discount_code: null,
    created_at: '2026-12-16T09:00:00Z', expires_at: '2026-12-16T09:30:00Z', review_deadline: null,
    items: [
      { name: 'رژ لب مات', brand: 'دیوم', variant_name: '۳٫۵ گرم', qty: 1, sale: 890000, backorder: false },
      { name: 'کرم پودر سبک', brand: 'گلو', variant_name: '', qty: 2, sale: 320000, backorder: false }
    ]
  };
  const settings = { post_fee: 190000, max_qty_per_line: 10, bank_name: 'بانک ملت', card_number: '6104 3377 1234 5678', card_holder: 'دیوم', hero_desktop: '', hero_mobile: '', alopeyk_cities: ['تهران'] };
  return { cats, brands, products, details, cart, wishlist, summary, settings };
}

function storefrontMockSource() {
  const F = storefrontFixtures();
  return `(function(){
    var F = ${JSON.stringify(F)};
    function A(s){ return (typeof s === 'string' && s.charAt(0) === '/') ? location.origin + s : s; }
    function P(seed, extra){ return Object.assign({}, seed, extra || {}); }
    var PRODUCTS = F.products.map(function(p){ var c = P(p); c.image = A(c.image); c.categories = (c.categories || []).map(function(x){ return P(x, {image: A(x.image)}); }); return c; });
    var BRANDS = F.brands.map(function(b){ return P(b, {logo: A(b.logo)}); });
    var CATS = F.cats.map(function(c){ return P(c, {image: A(c.image)}); });
    var CART = F.cart.map(function(l){ return P(l, {image: A(l.image)}); });
    var WISH = F.wishlist.map(function(l){ return P(l, {image: A(l.image)}); });
    var Q = {};
    try {
      (location.search || '').replace(/^\\?/, '').split('&').forEach(function(kv){
        if (!kv) return;
        var parts = kv.split('=');
        Q[decodeURIComponent(parts[0])] = decodeURIComponent(parts.slice(1).join('=') || '');
      });
    } catch (e0) {}
    function qaCats(n) {
      var out = [], names = ['آرایش چشم', 'رژ و لب', 'کرم و پودر', 'رایحه و عطر', 'مراقبت پوست', 'پاک‌کننده', 'ماسک', 'مو', 'ناخن', 'ابزار'];
      var imgs = ['cream', 'cleanser', 'lotion', 'mask', 'oil', 'serum'];
      for (var i = 0; i < n; i++) out.push({ id: 'cq' + i, name: names[i % names.length] + ' ' + (i + 1), slug: 'qa-cat-' + (i + 1), image: A('/tools/fixtures/shop-media/' + imgs[i % imgs.length] + '.svg'), image_kind: 'media', icon: null });
      return out;
    }
    function qaBrands(n) {
      var out = [], names = ['دیوم', 'گلو', 'نیلا', 'لومینا', 'آرتا', 'مونا', 'رزا', 'ویرا', 'سِلِن', 'نورا'];
      var logos = ['/assets/logos/dium-tache-avatar.svg', '/tools/fixtures/shop-media/cream.svg', '/assets/logos/dium-tache-icon.svg', '/tools/fixtures/shop-media/oil.svg'];
      for (var i = 0; i < n; i++) out.push({ id: 'bq' + i, name: names[i % names.length] + ' ' + (i + 1), slug: 'qa-brand-' + (i + 1), logo: i % 4 === 3 ? null : A(logos[i % logos.length]), description: 'معرفی کوتاه برند آزمایشی شماره ' + (i + 1) });
      return out;
    }
    if (Q.cats) CATS = qaCats(Math.max(0, Number(Q.cats) || 0));
    if (Q.brands) BRANDS = qaBrands(Math.max(0, Number(Q.brands) || 0));
    var QA_LONG = {
      id: 'qa-long', slug: 'qa-long',
      name: 'کرم پودر بسیار حرفه‌ای با پوشش کامل و ماندگاری طولانی برای استفادهٔ روزانه',
      brand: 'دیوم', price: 1234567, compare_at: null, available: true, in_stock: true,
      image: A('/tools/fixtures/shop-media/cream.svg'),
      short_description: 'محصول آزمایشی با نام بلند برای بررسی چیدمان.',
      categories: [CATS[0]], discount_pct: 0
    };
    if (Q.qa) {
      PRODUCTS.push(QA_LONG);
      F.details[QA_LONG.slug] = {
        description: QA_LONG.short_description,
        seo_title: QA_LONG.name + ' | دیوم',
        seo_description: QA_LONG.short_description,
        details: {}, images: [{ path: QA_LONG.image, alt: QA_LONG.name, kind: 'image' }], variants: []
      };
    }

    function fullProduct(p){
      if (!p) return null;
      var d = F.details[p.slug] || {};
      var c = P(p, d);
      c.image = A(c.image);
      c.images = (c.images || []).map(function(im){ return P(im, {path: A(im.path)}); });
      return c;
    }
    function key(s){ return String(s == null ? '' : s).replace(/\\s+/g, ' ').trim().toLowerCase(); }
    function search(params){
      params = params || {};
      var items = PRODUCTS.slice();
      if (params.p_query) { var q = key(params.p_query); items = items.filter(function(p){ return (key(p.name) + ' ' + key(p.brand)).indexOf(q) >= 0; }); }
      if (params.p_brand) { items = items.filter(function(p){ return BRANDS.some(function(b){ return b.slug === params.p_brand && (b.name === p.brand || b.slug === 'dium' && p.brand === 'دیوم'); }); }); }
      if (params.p_category) { items = items.filter(function(p){ return (p.categories || []).some(function(c){ return c.slug === params.p_category; }); }); }
      if (params.p_min_price != null) items = items.filter(function(p){ return p.price >= params.p_min_price; });
      if (params.p_max_price != null) items = items.filter(function(p){ return p.price <= params.p_max_price; });
      if (params.p_available === true) items = items.filter(function(p){ return p.available; });
      if (params.p_discounted === true) items = items.filter(function(p){ return p.compare_at > p.price; });
      if (params.p_sort === 'price_asc') items.sort(function(a,b){ return a.price - b.price; });
      else if (params.p_sort === 'price_desc') items.sort(function(a,b){ return b.price - a.price; });
      else if (params.p_sort === 'best') items.sort(function(a,b){ return b.id.localeCompare(a.id); });
      var filtered = !!(params.p_query || params.p_brand || params.p_category || params.p_min_price != null || params.p_max_price != null || params.p_available || params.p_discounted);
      var slice = items.slice(params.p_offset || 0, (params.p_offset || 0) + (params.p_limit || 24));
      return { total: filtered ? items.length : 30, items: slice };
    }
    function suggest(params){
      params = params || {};
      var raw = String(params.p_query || '');
      var q = key(raw);
      if (q.length < 2) return { query: raw, total: 0, items: [] };
      var hits = PRODUCTS.filter(function(p){
        var hay = key(p.name) + ' ' + key(p.brand) + ' ' + key(p.short_description || '') + ' ' +
          (p.categories || []).map(function(c){ return key(c.name || ''); }).join(' ');
        return hay.indexOf(q) >= 0;
      });
      var avail = hits.filter(function(p){ return p.available !== false; });
      var visible = avail.length ? avail : hits;
      return { query: raw, total: hits.length, items: visible.slice(0, params.p_limit || 8) };
    }
    function brandBySlug(slug){
      var b = BRANDS.filter(function(x){ return x.slug === slug; })[0];
      if (!b) return null;
      var products = PRODUCTS.filter(function(p){ return p.brand === b.name || (b.slug === 'dium'); });
      return P(b, {products: products});
    }
    function categoryBySlug(slug){
      var c = CATS.filter(function(x){ return x.slug === slug; })[0];
      if (!c) return null;
      return P(c, {products: PRODUCTS.filter(function(p){ return (p.categories || []).some(function(k){ return k.slug === slug; }); })});
    }
    var HERO_SLIDES = [
      { id: 'h1', desktop: A('/tools/fixtures/shop-media/serum.svg'), mobile: A('/tools/fixtures/shop-media/serum.svg'), cta_label: 'شروع خرید', cta_href: '/shop' },
      { id: 'h2', desktop: A('/tools/fixtures/shop-media/oil.svg'), mobile: A('/tools/fixtures/shop-media/oil.svg'), cta_label: 'دیدن برندها', cta_href: '/brands' }
    ];
    var RPC = {
      storefront_home: function(){
        var all = search({p_limit: 60}).items;
        var disc = all.filter(function(p){ return Number(p.compare_at) > Number(p.price); });
        return {categories: CATS, brands: BRANDS, products: all.slice(0, 16), discounted: disc.slice(0, 12), newest: all.slice(0, 12), hero_interval: 5, hero_slides: HERO_SLIDES};
      },
      storefront_catalog: function(){ var s = search({p_limit: 60}); return s.items; },
      storefront_search: search,
      storefront_search_suggest: suggest,
      storefront_product: function(p){
        if (p && /^gallery-\\d+$/.test(p.p_slug)) {
          var count = Number(p.p_slug.slice(8));
          var names = ['serum', 'cream', 'oil', 'mask', 'cleanser', 'lotion'];
          var imgs = [];
          for (var i = 0; i < count; i++) {
            imgs.push({ path: A('/tools/fixtures/shop-media/' + names[i % names.length] + '.svg'), alt: 'تصویر ' + (i + 1), kind: 'image' });
          }
          return { id: 'g' + count, slug: p.p_slug, name: 'محصول گالری ' + count, brand: 'دیوم', price: 640000, compare_at: null, available: true, in_stock: true, image: imgs[0].path, short_description: 'گالری آزمایشی محصول.', categories: [CATS[2]], images: imgs, variants: [] };
        }
        if (p && p.p_slug === 'many-variants') {
          var img = A('/tools/fixtures/shop-media/cream.svg');
          var many = { id: 'p44', slug: 'many-variants', name: 'کرم پودر حرفه‌ای', brand: 'دیوم', price: 640000, compare_at: null, available: true, in_stock: true, image: img, short_description: 'کرم پودر با ۴۴ سایز برای انتخاب سریع.', categories: [CATS[2]], images: [{ path: img, alt: 'کرم پودر حرفه‌ای', kind: 'image' }], variants: [] };
          for (var i = 1; i <= 44; i++) {
            many.variants.push({ id: 'mv' + i, name: i + ' ml', price: 640000 + i * 5000, available: i % 7 !== 0, in_stock: i % 7 !== 0, swatch_color: null });
          }
          return many;
        }
        return fullProduct(PRODUCTS.filter(function(x){ return x.slug === (p && p.p_slug); })[0]);
      },
      storefront_brands: function(){ return BRANDS; },
      storefront_brand: function(p){ return brandBySlug(p && p.p_slug); },
      storefront_category: function(p){ return categoryBySlug(p && p.p_slug); },
      storefront_settings: function(){ return F.settings; },
      storefront_order_summary: function(){
        if (location.search.indexOf('backorder=1') >= 0) {
          return P(F.summary, { items: F.summary.items.map(function(i, idx){ return P(i, idx === 0 ? { backorder: true } : {}); }) });
        }
        return F.summary;
      },
      storefront_order_lookup: function(){ return F.summary; },
      storefront_check_discount: function(){ return {ok: true, code_id: 'd1', code: 'DIUM10', kind: 'percent', value: 10, amount: 139000}; },
      storefront_check_backorder: function(p){
        if (location.search.indexOf('backorder=1') < 0) return [];
        var items = (p && p.p_items) || [];
        return items.filter(function(x){ return x && x.product_id === 'p2'; })
          .map(function(x){ return { product_id: x.product_id, variant_id: x.variant_id || null, backorder: true }; });
      }
    };
    try {
      var path = location.pathname;
      var empty = location.search.indexOf('empty=1') >= 0;
      if (empty) {
        try { localStorage.removeItem('dium-shop-cart'); localStorage.removeItem('dium-shop-wishlist'); } catch (e0) {}
      }
      if (!empty && path === '/checkout' && Q.qa) {
        var qaCart = [];
        if (Q.qa === '5') {
          qaCart = [
            { product_id: 'p2', variant_id: 'w1', slug: 'foundation-light', name: 'کرم پودر سبک', variant_name: '۳۰ میلی‌لیتر', price: 640000, image: A('/tools/fixtures/shop-media/cream.svg'), qty: 2 },
            { product_id: 'p3', variant_id: null, slug: 'eyeliner-pencil', name: 'خط چشم مدادی', variant_name: '', price: 420000, image: A('/tools/fixtures/shop-media/cleanser.svg'), qty: 1 },
            { product_id: 'p5', variant_id: null, slug: 'floral-perfume', name: 'عطر گلی روزانه', variant_name: '', price: 760000, image: A('/tools/fixtures/shop-media/oil.svg'), qty: 1 },
            { product_id: 'p6', variant_id: null, slug: 'night-cologne', name: 'ادکلن شب', variant_name: '', price: 290000, image: A('/tools/fixtures/shop-media/mask.svg'), qty: 3 },
            { product_id: 'p7', variant_id: null, slug: 'volumizing-mascara', name: 'ریمل حجم‌دهنده', variant_name: '', price: 720000, image: A('/tools/fixtures/shop-media/serum.svg'), qty: 1 }
          ];
        } else if (Q.qa === 'long') {
          qaCart = [
            { product_id: 'qa-long', variant_id: null, slug: 'qa-long', name: QA_LONG.name, variant_name: 'رنگ بژ روشن با بسته‌بندی ویژه و درب طلایی محدود', price: 1234567, image: QA_LONG.image, qty: 2 }
          ];
        } else {
          qaCart = [
            { product_id: 'p3', variant_id: null, slug: 'eyeliner-pencil', name: 'خط چشم مدادی', variant_name: '', price: 420000, image: A('/tools/fixtures/shop-media/cleanser.svg'), qty: 1 }
          ];
        }
        localStorage.setItem('dium-shop-cart', JSON.stringify(qaCart));
      } else if (!empty && path === '/checkout' && (location.search.indexOf('backorder=1') >= 0 || location.search.indexOf('e2e=1') >= 0)) {
        localStorage.setItem('dium-shop-cart', JSON.stringify(CART.slice(1)));
      } else if (!empty && (path === '/cart' || path === '/checkout') && !localStorage.getItem('dium-shop-cart')) {
        localStorage.setItem('dium-shop-cart', JSON.stringify(CART));
      }
      if (!empty && path === '/wishlist' && !localStorage.getItem('dium-shop-wishlist')) localStorage.setItem('dium-shop-wishlist', JSON.stringify(WISH));
      if (path === '/order/success' || location.search.indexOf('result=1') >= 0) sessionStorage.setItem('dium-order-phone', '9121234567');
    } catch (e) {}

    window.__sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
    window.__wait = function(sel, ms){
      return new Promise(function(res){
        var end = Date.now() + (ms || 6000);
        (function f(){
          var e = document.querySelector(sel);
          if (e || Date.now() > end) { res(e); return; }
          setTimeout(f, 80);
        })();
      });
    };
    var realFetch = window.fetch ? window.fetch.bind(window) : null;
    window.fetch = function(url, opts){
      try {
        var u = String(url && url.url || url);
        var marker = '/rest/v1/rpc/';
        var at = u.indexOf(marker);
        if (at >= 0) {
          var name = u.slice(at + marker.length).split('?')[0];
          var params = {};
          try { params = JSON.parse((opts && opts.body) || '{}'); } catch (e2) {}
          var fn = RPC[name];
          var data = fn ? fn(params) : null;
          return Promise.resolve({ ok: true, status: 200, json: function(){ return Promise.resolve(data); } });
        }
      } catch (e3) {}
      return realFetch ? realFetch(url, opts) : Promise.reject(new Error('no fetch'));
    };
  })();`;
}

const STOREFRONT_PAGES = [
  { key: 'home', path: '/', wait: '#home-grid .shop-card' },
  { key: 'shop', path: '/shop', wait: '#shop-grid .shop-card' },
  { key: 'product', path: '/product/lipstick-matte', wait: '#pdp-buy' },
  { key: 'brand', path: '/brand/dium', wait: '#brand-grid .shop-card' },
  { key: 'category', path: '/category/eye-makeup', wait: '#category-grid .shop-card' },
  { key: 'brands', path: '/brands', wait: '.shop-brand-card' },
  { key: 'cart', path: '/cart', wait: '#cart-summary' },
  { key: 'wishlist', path: '/wishlist', wait: '#wishlist-root .shop-card' },
  { key: 'checkout', path: '/checkout', wait: '#co-step' },
  { key: 'order', path: '/order', wait: '#or-lookup' },
  { key: 'success', path: '/order/success?code=DM-8F3K2', wait: '#su-copy' }
];
function storefrontPreset(prefix, viewportOnly) {
  const shots = [];
  for (const pg of STOREFRONT_PAGES) {
    shots.push({ name: prefix + '/390-' + pg.key, path: pg.path, w: 390, h: 844, wait: pg.wait, viewportOnly: viewportOnly });
    shots.push({ name: prefix + '/1280-' + pg.key, path: pg.path, w: 1280, h: 800, wait: pg.wait, viewportOnly: viewportOnly });
  }
  return shots;
}

PRESETS['storefront-gallery'] = (function () {
  const probe = "(()=>{var de=document.documentElement;var main=document.getElementById('shop-gallery-main');var img=main?main.querySelector('img'):null;var navs=document.querySelectorAll('.shop-gallery__nav');var thumbs=document.querySelectorAll('.shop-gallery__thumb');var count=document.getElementById('shop-gallery-count');var cs=main?getComputedStyle(main):null;var r=main?main.getBoundingClientRect():null;var first=img?getComputedStyle(img):null;return {vw:innerWidth,overflow:de.scrollWidth>de.clientWidth,hasMain:!!main,img:!!img,aspect:cs?cs.aspectRatio:null,fit:first?first.objectFit:null,width:r?Math.round(r.width):0,height:r?Math.round(r.height):0,navs:navs.length,thumbs:thumbs.length,active:document.querySelectorAll('.shop-gallery__thumb.is-active').length,count:count?count.textContent:null,firstPriority:img?img.getAttribute('fetchpriority'):null};})()";
  const shots = [];
  [1, 3, 8].forEach(function (n) {
    shots.push({ name: 'gallery/390-' + n, path: '/product/gallery-' + n, w: 390, h: 844, viewportOnly: true, wait: '#shop-gallery-main img', probe: probe });
    shots.push({ name: 'gallery/1280-' + n, path: '/product/gallery-' + n, w: 1280, h: 800, viewportOnly: true, wait: '#shop-gallery-main img', probe: probe });
  });
  return shots;
})();

PRESETS['storefront-variants'] = (function () {
  const probe = "(()=>{var de=document.documentElement;var s=document.querySelector('#pdp-variants select');var l=document.querySelector('#pdp-variants label');var o=s?s.options:[];var r=s?s.getBoundingClientRect():null;return {vw:innerWidth,overflow:de.scrollWidth>de.clientWidth,hasSelect:!!s,tag:s?s.tagName:null,label:l?l.textContent:null,aria:s?s.getAttribute('aria-label'):null,dir:s?s.getAttribute('dir'):null,height:r?Math.round(r.height):0,width:r?Math.round(r.width):0,options:o.length,placeholder:o.length?o[0].textContent:null,placeholderDisabled:o.length?o[0].disabled:false,unavailable:s?s.querySelectorAll('option[disabled]').length:0,unavailableText:s&&s.querySelector('option[disabled]:not([value=\"\"])')?s.querySelector('option[disabled]:not([value=\"\"])').textContent:null};})()";
  return [
    { name: 'variants/390-pdp-2', path: '/product/lipstick-matte', w: 390, h: 844, viewportOnly: true, wait: '#pdp-variants select', probe: probe },
    { name: 'variants/1280-pdp-2', path: '/product/lipstick-matte', w: 1280, h: 800, viewportOnly: true, wait: '#pdp-variants select', probe: probe },
    { name: 'variants/390-pdp-44', path: '/product/many-variants', w: 390, h: 844, viewportOnly: true, wait: '#pdp-variants select', probe: probe },
    { name: 'variants/1280-pdp-44', path: '/product/many-variants', w: 1280, h: 800, viewportOnly: true, wait: '#pdp-variants select', probe: probe }
  ];
})();

PRESETS.storefront = storefrontPreset('storefront');
PRESETS['storefront-viewport'] = storefrontPreset('storefront-viewport', true);
PRESETS['storefront-baseline'] = storefrontPreset('storefront-baseline');
const CLICK_WHEN = (id, then) => `(function f(){var el=document.getElementById(${JSON.stringify(id)});if(!el){setTimeout(f,100);return;}el.click();${then || ''}})()`;
PRESETS['storefront-interactions'] = [
  { name: 'interactions/390-drawer', path: '/shop', w: 390, h: 844, viewportOnly: true, eval: CLICK_WHEN('shop-menu-btn'), wait: '#shop-drawer:not([hidden])' },
  { name: 'interactions/390-filter-sheet', path: '/shop', w: 390, h: 844, viewportOnly: true, eval: CLICK_WHEN('shop-filter-open'), wait: '#shop-filter-sheet:not([hidden])' },
  { name: 'interactions/390-mini-cart', path: '/product/lipstick-matte', w: 390, h: 844, viewportOnly: true,
    eval: "(function f(){var s=document.querySelector('#pdp-variants select');var b=document.getElementById('pdp-add');if(!s||!b){setTimeout(f,100);return;}var o=s.querySelector('option:not([disabled])[value]:not([value=\"\"])');if(!o){setTimeout(f,100);return;}s.value=o.value;s.dispatchEvent(new Event('change',{bubbles:true}));b.click();})()",
    wait: '#shop-mini:not([hidden])',
    probe: "(()=>{var m=document.getElementById('shop-mini');var p=document.querySelector('.shop-mini');var s=document.querySelector('.shop-mini__scrim');var r=e=>{var x=e.getBoundingClientRect();return [Math.round(x.x),Math.round(x.y),Math.round(x.width),Math.round(x.height)]};return {exists:!!m,hidden:m?m.hidden:null,scrim:s?getComputedStyle(s).display:null,rect:p?r(p):null,display:p?getComputedStyle(p).display:null,bg:p?getComputedStyle(p).backgroundColor:null,count:window.ShopCart?ShopCart.count():-1};})()" },
  { name: 'interactions/390-lightbox', path: '/product/lipstick-matte', w: 390, h: 844, viewportOnly: true, eval: CLICK_WHEN('shop-gallery-main'), wait: '.shop-lightbox' },
  {
    name: 'interactions/390-checkout-review', path: '/checkout', w: 390, h: 844, viewportOnly: true,
    eval: "(function f(){var n=document.getElementById('co-name');if(!n){setTimeout(f,100);return;}" +
      "n.value='مریم احمدی';document.getElementById('co-phone').value='09121234567';" +
      "document.getElementById('co-province').value='تهران';document.getElementById('co-city').value='تهران';" +
      "document.getElementById('co-address').value='خیابان نمونه، پلاک ۱';document.getElementById('co-postal').value='1234567890';" +
      "document.getElementById('co-next').click();" +
      "setTimeout(function(){var b=document.getElementById('co-next');if(b)b.click();},400);})()",
    wait: '#co-terms',
    probe: "(()=>{var de=document.documentElement;var R=function(e){if(!e)return null;var r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),r:Math.round(r.right)}};var items=Array.prototype.slice.call(document.querySelectorAll('.shop-checkout-line'));return {vw:innerWidth,overflow:de.scrollWidth>de.clientWidth,scrollW:de.scrollWidth,notice:!!document.querySelector('[data-backorder-notice]'),inlineSummary:getComputedStyle(document.querySelector('.shop-checkout__summary')).display,aside:getComputedStyle(document.querySelector('.shop-checkout-aside')).display,items:items.map(function(i){return {rect:R(i),bad:i.classList.contains('is-bad'),note:!!i.querySelector('.shop-checkout-line__note')}}),summary:R(document.querySelector('.shop-checkout__summary')),actions:R(document.querySelector('.shop-form__actions'))};})()"
  },
  { name: 'interactions/390-cart-empty', path: '/cart?empty=1', w: 390, h: 844, viewportOnly: true, wait: '#cart-root .shop-empty' },
  { name: 'interactions/390-wishlist-empty', path: '/wishlist?empty=1', w: 390, h: 844, viewportOnly: true, wait: '#wishlist-root .shop-empty' },
  {
    name: 'interactions/390-order-result', path: '/order', w: 390, h: 844, viewportOnly: true,
    eval: "(function f(){var n=document.getElementById('or-name');if(!n){setTimeout(f,100);return;}" +
      "n.value='مریم احمدی';document.getElementById('or-phone').value='09121234567';" +
      "document.getElementById('or-lookup').click();})()",
    wait: '#su-copy'
  }
];

PRESETS['storefront-search'] = [
  { name: 'search/390-suggest', path: '/', w: 390, h: 844, viewportOnly: true,
    eval: "(function f(){var i=document.querySelector('#shop-search input[name=q]');if(!i||!window.ShopSearch){setTimeout(f,100);return;}i.focus();i.value='کرم';i.dispatchEvent(new Event('input',{bubbles:true}));})()",
    wait: '#shop-suggest:not([hidden]) .shop-suggest__item' },
  { name: 'search/1280-suggest', path: '/', w: 1280, h: 800, viewportOnly: true,
    eval: "(function f(){var i=document.querySelector('#shop-search input[name=q]');if(!i||!window.ShopSearch){setTimeout(f,100);return;}i.focus();i.value='کرم';i.dispatchEvent(new Event('input',{bubbles:true}));})()",
    wait: '#shop-suggest:not([hidden]) .shop-suggest__item' },
  { name: 'search/390-active', path: '/', w: 390, h: 844, viewportOnly: true,
    eval: "(function f(){var i=document.querySelector('#shop-search input[name=q]');var box=document.getElementById('shop-suggest');if(!i||!box||!window.ShopSearch){setTimeout(f,100);return;}if(!box.querySelector('.shop-suggest__item')){if(!i.value){i.focus();i.value='کرم';i.dispatchEvent(new Event('input',{bubbles:true}));}setTimeout(f,80);return;}i.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));})()",
    wait: '#shop-suggest .shop-suggest__item.is-active' },
  { name: 'search/390-empty', path: '/', w: 390, h: 844, viewportOnly: true,
    eval: "(function f(){var i=document.querySelector('#shop-search input[name=q]');if(!i||!window.ShopSearch){setTimeout(f,100);return;}i.focus();i.value='zzzz';i.dispatchEvent(new Event('input',{bubbles:true}));})()",
    wait: '#shop-suggest:not([hidden]) .shop-suggest__empty' }
];

PRESETS['storefront-home'] = (function () {
  const probe = "(()=>{var de=document.documentElement;var secs=['home-delivery','shop-hero','home-brands-section','home-discounted-section','home-categories-section','home-new-section','home-all-section'];var r=document.getElementById('home-new');return {vw:innerWidth,overflow:de.scrollWidth>de.clientWidth,scrollW:de.scrollWidth,sections:secs.map(function(id){var e=document.getElementById(id);return e?{id:id,hidden:e.hidden}:null;}),brands:document.querySelectorAll('#home-brands .shop-brand-chip').length,cats:document.querySelectorAll('#home-categories .shop-cat').length,disc:document.querySelectorAll('#home-discounted .shop-card:not(.shop-card--skeleton)').length,newest:document.querySelectorAll('#home-new .shop-card:not(.shop-card--skeleton)').length,all:document.querySelectorAll('#home-grid .shop-card:not(.shop-card--skeleton)').length,row:r?{sw:r.scrollWidth,cw:r.clientWidth}:null,gridCols:getComputedStyle(document.getElementById('home-grid')).gridTemplateColumns};})()";
  return [390, 768, 1280].map(function (w) {
    return {
      name: 'home/' + w + '-home', path: '/', w: w, h: w >= 1024 ? 900 : 844,
      viewportOnly: false, wait: '#home-grid .shop-card:not(.shop-card--skeleton)', probe: probe
    };
  });
})();

PRESETS['storefront-faq'] = (function () {
  const probe = "(()=>{var de=document.documentElement;var items=document.querySelectorAll('#faq-list [data-faq-item]');var ld=document.getElementById('ld-faq');return {vw:innerWidth,overflow:de.scrollWidth>de.clientWidth,scrollW:de.scrollWidth,items:items.length,jsonLd:!!ld,ldType:ld?JSON.parse(ld.textContent)['@type']:null};})()";
  const footerProbe = "(()=>{var de=document.documentElement;var f=document.getElementById('shop-footer');return {vw:innerWidth,overflow:de.scrollWidth>de.clientWidth,scrollW:de.scrollWidth,footer:!!f,cards:document.querySelectorAll('.shop-footer__contact-card').length,links:document.querySelectorAll('.shop-footer__links-list a').length,trust:!!document.querySelector('.shop-footer__trust #enamad-slot'),complaintSlot:!!document.querySelector('.shop-footer__complaint'),owner:document.body.textContent.indexOf('عرفان ایمانی')>=0};})()";
  return [
    { name: 'faq/390-faq', path: '/faq', w: 390, h: 844, viewportOnly: false, wait: '#faq-list [data-faq-item]', probe: probe },
    { name: 'faq/360-faq', path: '/faq', w: 360, h: 800, viewportOnly: false, wait: '#faq-list [data-faq-item]', probe: probe },
    { name: 'faq/1280-faq', path: '/faq', w: 1280, h: 900, viewportOnly: false, wait: '#faq-list [data-faq-item]', probe: probe },
    { name: 'faq/390-footer', path: '/faq', w: 390, h: 1100, viewportOnly: true, wait: '#shop-footer .shop-footer__contact-card', eval: "document.getElementById('shop-footer').scrollIntoView({block:'start'})", probe: footerProbe },
    { name: 'faq/360-footer', path: '/faq', w: 360, h: 1000, viewportOnly: true, wait: '#shop-footer .shop-footer__contact-card', eval: "document.getElementById('shop-footer').scrollIntoView({block:'start'})", probe: footerProbe },
    { name: 'faq/1280-footer', path: '/faq', w: 1280, h: 800, viewportOnly: true, wait: '#shop-footer .shop-footer__contact-card', eval: "document.getElementById('shop-footer').scrollIntoView({block:'start'})", probe: footerProbe }
  ];
})();

PRESETS['storefront-phantom'] = (function () {
  const fill = "(function f(){var n=document.getElementById('co-name');if(!n){setTimeout(f,100);return;}" +
    "n.value='مریم احمدی';document.getElementById('co-phone').value='09121234567';" +
    "document.getElementById('co-province').value='تهران';document.getElementById('co-city').value='تهران';" +
    "document.getElementById('co-address').value='خیابان نمونه، پلاک ۱';document.getElementById('co-postal').value='1234567890';" +
    "document.getElementById('co-next').click();" +
    "setTimeout(function(){var n=document.querySelector('#co-backorder [data-backorder-notice]');if(n)n.scrollIntoView({block:'center'});},500);})()";
  const probe = "(()=>{var de=document.documentElement;var n=document.querySelector('#co-backorder [data-backorder-notice]');" +
    "var b=n?n.getBoundingClientRect():null;var a=document.getElementById('co-place');" +
    "return {vw:innerWidth,overflow:de.scrollWidth>de.clientWidth,notice:!!n,text:n?n.textContent:null," +
    "aboveConfirm:!!(n&&a&&b.top<a.getBoundingClientRect().top)};})()";
  return [
    { name: 'interactions/390-checkout-backorder', path: '/checkout?backorder=1', w: 390, h: 844, viewportOnly: true, eval: fill, wait: '[data-backorder-notice]', probe: probe },
    { name: 'interactions/1280-checkout-backorder', path: '/checkout?backorder=1', w: 1280, h: 800, viewportOnly: true, eval: fill, wait: '[data-backorder-notice]', probe: probe },
    { name: 'interactions/390-success-backorder', path: '/order/success?code=DM-8F3K2&backorder=1', w: 390, h: 844, viewportOnly: false, wait: '[data-backorder-notice]' },
    { name: 'interactions/1280-success-backorder', path: '/order/success?code=DM-8F3K2&backorder=1', w: 1280, h: 800, viewportOnly: false, wait: '[data-backorder-notice]' }
  ];
})();

PRESETS['storefront-e2e'] = (function () {
  const fill = function (province, city) {
    return "(async function(){await __wait('#co-name');" +
      "var set=function(id,v){var e=document.getElementById(id);e.value=v;};" +
      "set('co-name','مریم احمدی');set('co-phone','09121234567');" +
      "set('co-province'," + JSON.stringify(province) + ");set('co-city'," + JSON.stringify(city) + ");" +
      "set('co-address','خیابان نمونه، پلاک ۱');set('co-postal','1234567890');" +
      "document.getElementById('co-next').click();" +
      "await __wait('#co-ship-post');})()";
  };
  const cartMissing = "(()=>{var de=document.documentElement;var b=document.getElementById('cart-checkout');return {vw:innerWidth,overflow:de.scrollWidth>de.clientWidth,bad:document.querySelectorAll('.shop-cart__line.is-bad').length,checkoutDisabled:!!(b&&b.disabled),pickerSelect:!!document.querySelector('select[data-cart-variant]'),summary:document.getElementById('cart-summary')?document.getElementById('cart-summary').textContent:''};})()";
  const pickerProbe = "(()=>{var s=document.querySelector('select[data-cart-variant]');var o=s?s.querySelectorAll('option'):[];return {exists:!!s,tag:s?s.tagName:null,label:s?s.getAttribute('aria-label'):null,options:o.length,disabled:s?s.querySelectorAll('option[disabled]').length:0,placeholder:o.length?o[0].textContent:''};})()";
  const fixedProbe = "(()=>{var b=document.getElementById('cart-checkout');return {bad:document.querySelectorAll('.shop-cart__line.is-bad').length,checkoutDisabled:!!(b&&b.disabled),summary:document.getElementById('cart-summary')?document.getElementById('cart-summary').textContent:''};})()";
  const checkoutProbe = "(()=>{var de=document.documentElement;var s=document.querySelector('.shop-checkout__summary');var a=document.getElementById('co-ship-alopeyk');return {vw:innerWidth,overflow:de.scrollWidth>de.clientWidth,alopeykChecked:!!(a&&a.checked),alopeykDisabled:!!(a&&a.disabled),summary:s?s.textContent:'',wish:s?null:null};})()";
  const termsOpenProbe = "(()=>{var m=document.getElementById('shop-terms-modal');var p=m?m.querySelector('[role=dialog]'):null;var a=document.getElementById('shop-terms-accept');return {open:!!m,dialog:!!p,ariaModal:!!(p&&p.getAttribute('aria-modal')==='true'),acceptEnabled:!!(a&&!a.disabled),locked:document.documentElement.classList.contains('shop-terms-open'),bodyLen:m&&m.querySelector('#shop-terms-modal-body')?m.querySelector('#shop-terms-modal-body').textContent.length:0};})()";
  const termsResultProbe = "(()=>({modal:!!document.getElementById('shop-terms-modal'),checked:!!(document.getElementById('co-terms')&&document.getElementById('co-terms').checked),locked:document.documentElement.classList.contains('shop-terms-open')}))()";
  return [
    { name: 'e2e/390-cart-missing-variant', path: '/cart', w: 390, h: 844, viewportOnly: true, wait: '#cart-root .shop-cart__line.is-bad', probe: cartMissing },
    { name: 'e2e/390-cart-picker', path: '/cart', w: 390, h: 844, viewportOnly: true,
      eval: "(async function(){var s=await __wait('select[data-cart-variant=\"0\"]');s.scrollIntoView({block:'center'});})()",
      wait: 'select[data-cart-variant="0"]', probe: pickerProbe },
    { name: 'e2e/390-cart-fixed', path: '/cart', w: 390, h: 844, viewportOnly: true,
      eval: "(async function(){var s=await __wait('select[data-cart-variant=\"0\"]');var o=s.querySelector('option:not([disabled])[value]:not([value=\"\"])');s.value=o.value;s.dispatchEvent(new Event('change',{bubbles:true}));await __wait('#cart-checkout:not([disabled])');})()",
      wait: '#cart-checkout:not([disabled])', probe: fixedProbe },
    { name: 'e2e/390-checkout-post-tehran', path: '/checkout?e2e=1', w: 390, h: 844, viewportOnly: true, eval: fill('تهران', 'تهران'), wait: '#co-ship-post:checked', probe: checkoutProbe },
    { name: 'e2e/390-checkout-alopeyk-tehran', path: '/checkout?e2e=1', w: 390, h: 844, viewportOnly: true,
      eval: "(async function(){" + fill('تهران', 'تهران').replace(/^\(async function\(\)\{|\}\)\(\)$/g, '') + "var r=document.getElementById('co-ship-alopeyk');r.checked=true;r.dispatchEvent(new Event('change',{bubbles:true}));await __sleep(150);})()",
      wait: '#co-ship-alopeyk:checked', probe: checkoutProbe },
    { name: 'e2e/390-checkout-alopeyk-disabled', path: '/checkout?e2e=1', w: 390, h: 844, viewportOnly: true, eval: fill('البرز', 'کرج'), wait: '#co-ship-alopeyk[disabled]', probe: checkoutProbe },
    { name: 'e2e/390-checkout-terms-open', path: '/checkout?e2e=1', w: 390, h: 844, viewportOnly: true,
      eval: "(async function(){" + fill('تهران', 'تهران').replace(/^\(async function\(\)\{|\}\)\(\)$/g, '') + "document.getElementById('co-terms-open').click();await __wait('#shop-terms-accept:not([disabled])');})()",
      wait: '#shop-terms-accept:not([disabled])', probe: termsOpenProbe },
    { name: 'e2e/390-checkout-terms-accept', path: '/checkout?e2e=1', w: 390, h: 844, viewportOnly: true,
      eval: "(async function(){" + fill('تهران', 'تهران').replace(/^\(async function\(\)\{|\}\)\(\)$/g, '') + "document.getElementById('co-terms-open').click();var a=await __wait('#shop-terms-accept:not([disabled])');a.click();await __sleep(100);})()",
      wait: '#co-terms', probe: termsResultProbe },
    { name: 'e2e/390-checkout-terms-cancel', path: '/checkout?e2e=1', w: 390, h: 844, viewportOnly: true,
      eval: "(async function(){" + fill('تهران', 'تهران').replace(/^\(async function\(\)\{|\}\)\(\)$/g, '') + "document.getElementById('co-terms-open').click();var a=await __wait('#shop-terms-accept:not([disabled])');document.getElementById('shop-terms-decline').click();await __sleep(100);})()",
      wait: '#co-terms', probe: termsResultProbe }
  ];
})();

PRESETS['storefront-cart'] = (function () {
  const probe = "(()=>{var host=document.getElementById('cart-root');var cart=host?host.querySelector('.shop-cart'):null;" +
    "var lines=host?Array.prototype.slice.call(host.querySelectorAll('.shop-cart__line')):[];" +
    "var R=function(e){if(!e)return null;var r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),r:Math.round(r.right),b:Math.round(r.bottom)}};" +
    "var O=function(a,b){if(!a||!b)return false;var x=a.getBoundingClientRect(),y=b.getBoundingClientRect();return !(x.right<=y.left||y.right<=x.left||x.bottom<=y.top||y.bottom<=x.top)};" +
    "var cs=cart?getComputedStyle(cart):null;" +
    "return {vw:innerWidth,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,scrollW:document.documentElement.scrollWidth," +
    "cart:cart?{w:cs.width,h:cs.height,rect:R(cart)}:null,count:lines.length," +
    "lines:lines.map(function(l){var body=l.querySelector('.shop-cart__body'),img=l.querySelector('img'),qty=l.querySelector('.shop-cart__qty'),tot=l.querySelector('.shop-cart__line-total'),rem=l.querySelector('.shop-cart__remove'),foot=l.querySelector('.shop-cart__foot');" +
    "return {rect:R(l),body:R(body),img:R(img),qty:R(qty),total:R(tot),remove:R(rem),foot:R(foot),cols:getComputedStyle(l).gridTemplateColumns," +
    "overlaps:{imgBody:O(img,body),bodyRemove:O(body,rem),qtyTotal:O(qty,tot),qtyRemove:O(qty,rem),totalRemove:O(tot,rem),bodyQty:O(body,qty)}}})," +
    "summary:R(document.getElementById('cart-summary')),checkout:R(document.getElementById('cart-checkout'))};})()";
  const shots = [];
  for (const w of [320, 360, 390, 430, 600, 768, 900, 1024, 1280]) {
    shots.push({
      name: 'cart/' + w + '-cart', path: '/cart', w: w, h: w >= 900 ? 900 : 844,
      viewportOnly: true, wait: '#cart-root .shop-cart__line', probe: probe
    });
  }
  shots.push({
    name: 'cart/390-cart-full', path: '/cart', w: 390, h: 1250,
    viewportOnly: true, wait: '#cart-root .shop-cart__line', probe: probe
  });
  return shots;
})();

PRESETS['storefront-trust'] = (function () {
  const pages = ['/contact', '/terms', '/privacy', '/shipping-returns'];
  const shots = [];
  pages.forEach((p) => {
    const key = p.slice(1);
    shots.push({ name: 'trust/390-' + key, path: p, w: 390, h: 844, viewportOnly: false, wait: '#shop-footer .shop-footer__contact' });
    shots.push({ name: 'trust/1280-' + key, path: p, w: 1280, h: 800, viewportOnly: false, wait: '#shop-footer .shop-footer__contact' });
  });
  shots.push({
    name: 'trust/390-footer', path: '/contact', w: 390, h: 1100, viewportOnly: true,
    wait: '#shop-footer .shop-footer__contact',
    eval: "document.getElementById('shop-footer').scrollIntoView({ block: 'start' })"
  });
  shots.push({
    name: 'trust/1280-footer', path: '/contact', w: 1280, h: 800, viewportOnly: true,
    wait: '#shop-footer .shop-footer__contact',
    eval: "document.getElementById('shop-footer').scrollIntoView({ block: 'start' })"
  });
  return shots;
})();

PRESETS['storefront-bugfixes'] = (function () {
  function checkoutEval(opts) {
    opts = opts || {};
    return "(async function(){" +
      "await __wait('#co-name');" +
      "var set=function(id,v){var e=document.getElementById(id);if(e)e.value=v;};" +
      "set('co-name','مریم احمدی');set('co-phone','09121234567');" +
      "set('co-province','تهران');set('co-city','تهران');" +
      "set('co-address','خیابان نمونه، پلاک ۱');set('co-postal','1234567890');" +
      "document.getElementById('co-next').click();" +
      "await __wait('#co-terms');" +
      (opts.discount ? "var d=document.getElementById('co-discount');if(d){d.value='DIUM10';document.getElementById('co-discount-apply').click();await __sleep(350);}" : "") +
      (opts.alopeyk ? "var r=document.getElementById('co-ship-alopeyk');if(r){r.checked=true;r.dispatchEvent(new Event('change',{bubbles:true}));await __sleep(120);}" : "") +
      (opts.scrollTerms ? "var t=document.querySelector('.shop-terms');if(t)t.scrollIntoView({block:'center'});await __sleep(260);" : "") +
      "})()";
  }
  const termsClickEval = "(async function(){" +
    "await __wait('#co-name');" +
    "var set=function(id,v){var e=document.getElementById(id);if(e)e.value=v;};" +
    "set('co-name','مریم احمدی');set('co-phone','09121234567');" +
    "set('co-province','تهران');set('co-city','تهران');" +
    "set('co-address','خیابان نمونه، پلاک ۱');set('co-postal','1234567890');" +
    "document.getElementById('co-next').click();" +
    "await __wait('#co-terms');" +
    "var t=document.querySelector('.shop-terms');if(t)t.scrollIntoView({block:'center'});await __sleep(200);" +
    "var cb=document.getElementById('co-terms');var link=document.getElementById('co-terms-link');var text=document.querySelector('.shop-terms__text');" +
    "var out={initial:cb.checked};" +
    "link.click();await __sleep(350);" +
    "out.modalOpen=!!document.getElementById('shop-terms-modal');out.checkedAfterLink=cb.checked;" +
    "var close=document.querySelector('[data-terms-close]');if(close)close.click();await __sleep(150);" +
    "out.modalClosed=!document.getElementById('shop-terms-modal');" +
    "text.click();await __sleep(150);out.checkedAfterLabel=cb.checked;" +
    "window.__tc=out;})()";
  const termsClickProbe = "(function(){return window.__tc||null;})()";
  const checkoutProbe = "(()=>{var lines=Array.prototype.slice.call(document.querySelectorAll('.shop-checkout-line'));function R(e){if(!e)return null;var r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),r:Math.round(r.right),b:Math.round(r.bottom)}}function O(a,b){if(!a||!b)return false;var x=a.getBoundingClientRect(),y=b.getBoundingClientRect();return !(x.right<=y.left||y.right<=x.left||x.bottom<=y.top||y.bottom<=x.top)}var overlaps=0;lines.forEach(function(l){var kids=['.shop-checkout-line__thumb','.shop-checkout-line__body','.shop-checkout-line__total'].map(function(s){return l.querySelector(s)});for(var i=0;i<kids.length;i++)for(var j=i+1;j<kids.length;j++)if(O(kids[i],kids[j]))overlaps++;});return {vw:innerWidth,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,lines:lines.length,overlaps:overlaps,grid:lines[0]?getComputedStyle(lines[0]).gridTemplateColumns:null,first:lines[0]?R(lines[0]):null,thumb:lines[0]?R(lines[0].querySelector('.shop-checkout-line__thumb')):null,body:lines[0]?R(lines[0].querySelector('.shop-checkout-line__body')):null,total:lines[0]?R(lines[0].querySelector('.shop-checkout-line__total')):null,notice:!!document.querySelector('[data-backorder-notice]'),alopeyk:!!(document.getElementById('co-ship-alopeyk')&&document.getElementById('co-ship-alopeyk').checked),discount:!!document.querySelector('.shop-cart__row--discount')};})()";
  const termsProbe = "(()=>{var lab=document.querySelector('.shop-terms');var inp=document.querySelector('#co-terms');var link=document.querySelector('.shop-terms__link');var txt=document.querySelector('.shop-terms__text');function R(e){if(!e)return null;var r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),top:Math.round(r.top),bottom:Math.round(r.bottom)}}var cs=link?getComputedStyle(link):null;return {vw:innerWidth,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,label:R(lab),input:R(inp),link:R(link),text:R(txt),linkDisplay:cs?cs.display:null,linkMinHeight:cs?cs.minHeight:null,linkLineHeight:cs?cs.lineHeight:null,labelDisplay:lab?getComputedStyle(lab).display:null,labelAlign:lab?getComputedStyle(lab).alignItems:null,linkVertical:cs?cs.verticalAlign:null};})()";
  const homeCatsProbe = "(()=>{var cats=document.querySelectorAll('#home-categories .shop-cat');var brands=document.querySelectorAll('#home-brands .shop-brand-chip');var cg=document.getElementById('home-categories');var bg=document.getElementById('home-brands');function vis(list){return Array.prototype.filter.call(list,function(e){return getComputedStyle(e).display!=='none'&&e.getBoundingClientRect().width>0}).length}return {vw:innerWidth,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,cats:cats.length,catsVisible:vis(cats),brands:brands.length,brandsVisible:vis(brands),catsGrid:cg?getComputedStyle(cg).gridTemplateColumns:null,catsOverflow:cg?cg.scrollWidth>cg.clientWidth+1:null,brandsGrid:bg?getComputedStyle(bg).gridTemplateColumns:null,brandsOverflow:bg?bg.scrollWidth>bg.clientWidth+1:null,catsMore:!!document.querySelector('#home-categories-section .shop-home-more a'),brandsMore:!!document.querySelector('#home-brands-section .shop-home-more a')};})()";
  const shopRailProbe = "(()=>{var cats=document.querySelectorAll('#shop-categories .shop-cat');var brands=document.querySelectorAll('#shop-brands .shop-brand-chip');var cg=document.getElementById('shop-categories');var bg=document.getElementById('shop-brands');function vis(list){return Array.prototype.filter.call(list,function(e){return getComputedStyle(e).display!=='none'&&e.getBoundingClientRect().width>0}).length}function nav(id){var n=document.querySelector('[data-rail-nav=\"'+id+'\"]');if(!n)return null;var bs=n.querySelectorAll('button');return {hidden:!!n.hidden,count:bs.length,prev:bs[0]?!!bs[0].disabled:null,next:bs[1]?!!bs[1].disabled:null}}return {vw:innerWidth,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,cats:cats.length,catsVisible:vis(cats),brands:brands.length,brandsVisible:vis(brands),catsOverflowX:cg?cg.scrollWidth>cg.clientWidth+1:null,brandsOverflowX:bg?bg.scrollWidth>bg.clientWidth+1:null,catsDisplay:cg?getComputedStyle(cg).display:null,brandsDisplay:bg?getComputedStyle(bg).display:null,catsNav:nav('shop-categories'),brandsNav:nav('shop-brands')};})()";
  const brandProbe = "(()=>{var cards=Array.prototype.slice.call(document.querySelectorAll('.shop-brand-card,.shop-brand-chip'));var first=cards[0];var media=first?first.querySelector('.shop-brand-card__media,.shop-brand-chip__media'):null;var img=first?first.querySelector('img'):null;function R(e){if(!e)return null;var r=e.getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height)}}return {vw:innerWidth,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,cards:cards.length,card:R(first),media:media?R(media):null,cardPad:first?getComputedStyle(first).padding:null,imgFit:img?getComputedStyle(img).objectFit:null,imgPad:img?getComputedStyle(img).padding:null,imgClass:img?img.className:null,heights:cards.slice(0,8).map(function(c){return Math.round(c.getBoundingClientRect().height)})};})()";
  const headerProbe = "(()=>{var h=document.getElementById('shop-header');var r=h.getBoundingClientRect();var cs=getComputedStyle(h);return {vw:innerWidth,scrollY:Math.round(scrollY),cls:h.className,transform:cs.transform,opacity:cs.opacity,top:Math.round(r.top),height:Math.round(r.height),ariaHidden:h.getAttribute('aria-hidden'),inert:h.hasAttribute('inert'),visible:cs.opacity!=='0'&&r.bottom>0};})()";
  const scrollDown = "(async function(){await __wait('#shop-header');window.scrollTo(0,760);await __sleep(420);})()";
  const scrollUp = "(async function(){await __wait('#shop-header');window.scrollTo(0,760);await __sleep(360);window.scrollBy(0,-90);await __sleep(360);})()";
  const searchFocus = "(async function(){await __wait('#shop-header');window.scrollTo(0,760);await __sleep(360);var i=document.querySelector('#shop-search input[name=q]');if(i)i.focus();await __sleep(200);})()";
  const shots = [];
  function addCheckout(name, w, path, opts, wait) {
    shots.push({ name: name, path: path, w: w, h: w >= 900 ? 900 : 844, viewportOnly: true, eval: checkoutEval(opts), wait: wait || '#co-terms', probe: checkoutProbe });
  }
  addCheckout('checkout-1024-1line-post', 1024, '/checkout?qa=1');
  addCheckout('checkout-390-5lines-backorder', 390, '/checkout?qa=5&backorder=1');
  addCheckout('checkout-768-5lines-backorder', 768, '/checkout?qa=5&backorder=1');
  addCheckout('checkout-1280-5lines-backorder', 1280, '/checkout?qa=5&backorder=1');
  addCheckout('checkout-1440-long-discount-alopeyk', 1440, '/checkout?qa=long&discount=1&ship=alopeyk', { discount: true, alopeyk: true });
  [360, 390, 412].forEach(function (w) {
    shots.push({ name: 'terms-' + w, path: '/checkout?qa=1', w: w, h: 844, viewportOnly: true, eval: checkoutEval({ scrollTerms: true }), wait: '#co-terms', probe: termsProbe });
  });
  shots.push({ name: 'terms-1280', path: '/checkout?qa=1', w: 1280, h: 900, viewportOnly: true, eval: checkoutEval({ scrollTerms: true }), wait: '#co-terms', probe: termsProbe });
  shots.push({
    name: 'terms-click-390', path: '/checkout?qa=1', w: 390, h: 844, viewportOnly: true, wait: '#co-terms',
    eval: termsClickEval, probe: termsClickProbe
  });
  const railClickEval = "(async function(){" +
    "await __wait('#shop-categories .shop-cat');" +
    "var nav=document.querySelector('[data-rail-nav=\\\"shop-categories\\\"]');" +
    "var rail=document.getElementById('shop-categories');" +
    "var next=nav?nav.querySelector('[data-rail-scroll=\\\"next\\\"]'):null;" +
    "var prev=nav?nav.querySelector('[data-rail-scroll=\\\"prev\\\"]'):null;" +
    "var out={max:rail.scrollWidth-rail.clientWidth,startLeft:rail.scrollLeft,startPos:nav?prev.disabled:null};" +
    "if(next)next.click();await __sleep(700);" +
    "out.afterNextLeft=rail.scrollLeft;out.afterNextPrevDisabled=prev?!!prev.disabled:null;out.afterNextNextDisabled=next?!!next.disabled:null;" +
    "var wrap=rail.parentNode;" +
    "out.wrapClasses=wrap.className;" +
    "if(prev)prev.click();await __sleep(700);" +
    "out.afterPrevLeft=rail.scrollLeft;" +
    "window.__rc=out;})()";
  const railClickProbe = "(function(){return window.__rc||null;})()";
  shots.push({
    name: 'shop-rail-click-390', path: '/shop?cats=8&brands=8', w: 390, h: 844, viewportOnly: true, wait: '#shop-brands .shop-brand-chip',
    eval: railClickEval, probe: railClickProbe
  });
  [3, 8, 30].forEach(function (n) {
    shots.push({ name: 'home-' + n + '-390', path: '/?cats=' + n + '&brands=' + n, w: 390, h: 844, viewportOnly: true, wait: '#home-brands .shop-brand-chip', probe: homeCatsProbe });
    shots.push({ name: 'home-' + n + '-1280', path: '/?cats=' + n + '&brands=' + n, w: 1280, h: 900, viewportOnly: true, wait: '#home-brands .shop-brand-chip', probe: homeCatsProbe });
    shots.push({ name: 'shop-' + n + '-390', path: '/shop?cats=' + n + '&brands=' + n, w: 390, h: 844, viewportOnly: true, wait: '#shop-brands .shop-brand-chip', probe: shopRailProbe });
    shots.push({ name: 'shop-' + n + '-1280', path: '/shop?cats=' + n + '&brands=' + n, w: 1280, h: 900, viewportOnly: true, wait: '#shop-brands .shop-brand-chip', probe: shopRailProbe });
  });
  [390, 1280].forEach(function (w) {
    shots.push({ name: 'brands-home-' + w, path: '/?brands=8', w: w, h: w >= 900 ? 900 : 844, viewportOnly: true, wait: '#home-brands .shop-brand-chip', probe: brandProbe });
    shots.push({ name: 'brands-page-' + w, path: '/brands?brands=8', w: w, h: w >= 900 ? 900 : 844, viewportOnly: true, wait: '.shop-brand-card', probe: brandProbe });
  });
  shots.push({ name: 'header-390-top', path: '/?cats=30&brands=30', w: 390, h: 844, viewportOnly: true, wait: '#shop-header', probe: headerProbe });
  shots.push({ name: 'header-390-hidden', path: '/?cats=30&brands=30', w: 390, h: 844, viewportOnly: true, eval: scrollDown, wait: '#shop-header', probe: headerProbe });
  shots.push({ name: 'header-390-up', path: '/?cats=30&brands=30', w: 390, h: 844, viewportOnly: true, eval: scrollUp, wait: '#shop-header', probe: headerProbe });
  shots.push({ name: 'header-390-search', path: '/?cats=30&brands=30', w: 390, h: 844, viewportOnly: true, eval: searchFocus, wait: '#shop-header', probe: headerProbe });
  shots.push({
    name: 'header-390-drawer', path: '/?cats=30&brands=30', w: 390, h: 844, viewportOnly: true, wait: '#shop-header',
    eval: "(async function(){await __wait('#shop-header');window.scrollTo(0,760);await __sleep(360);var b=document.getElementById('shop-menu-btn');if(b)b.click();await __sleep(260);})()",
    probe: "(function(){var h=document.getElementById('shop-header');var r=h.getBoundingClientRect();var cs=getComputedStyle(h);var d=document.getElementById('shop-drawer');return {scrollY:Math.round(scrollY),cls:h.className,opacity:cs.opacity,top:Math.round(r.top),visible:cs.opacity!=='0'&&r.bottom>0,drawerOpen:!!d&&!d.hidden,htmlCls:document.documentElement.className};})()"
  });
  shots.push({ name: 'header-1280-top', path: '/?cats=30&brands=30', w: 1280, h: 900, viewportOnly: true, wait: '#shop-header', probe: headerProbe });
  shots.push({ name: 'header-1280-scrolled', path: '/?cats=30&brands=30', w: 1280, h: 900, viewportOnly: true, eval: scrollDown, wait: '#shop-header', probe: headerProbe });
  return shots;
})();

const preset = process.argv[2] || 'kit';
if (!PRESETS[preset]) { console.error('unknown preset: ' + preset); process.exit(1); }
const ONLY = process.env.UI_SHOTS_ONLY ? process.env.UI_SHOTS_ONLY.split(',') : null;
const SHOTS = ONLY ? PRESETS[preset].filter((s) => ONLY.some((o) => s.name.indexOf(o) >= 0)) : PRESETS[preset];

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
/* stable screenshots: freeze motion so no view-transition snapshot or drift
   animation can be captured mid-flight (motion is verified separately). */
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });

if (preset === 'app' || preset === 'inventory') {
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['*cdn.jsdelivr.net*'] });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: mockSource() });
}
if (preset === 'track') {
  await send('Page.addScriptToEvaluateOnNewDocument', { source: trackMockSource() });
}
if (preset.startsWith('storefront')) {
  /* Harness-only RPC fixtures — no mock code lives in site/. */
  await send('Page.addScriptToEvaluateOnNewDocument', { source: storefrontMockSource() });
}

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
  if (shot.wait) await waitFor(`!!document.querySelector(${JSON.stringify(shot.wait)})`, 8000);
  await delay(600);
  /* full-page capture mis-positions fixed chrome (top bar/sidebar) on some
     desktop screens, so desktop shots capture the real viewport instead. */
  const viewportOnly = shot.viewportOnly !== undefined ? shot.viewportOnly : shot.w >= 900;
  const png = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !viewportOnly, fromSurface: true });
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
  const extra = shot.probe ? await evalJS(shot.probe) : undefined;
  saved.push({ file: path.relative(ROOT, file), probe, extra });
}

try { chrome.kill(); } catch (e) {}
server.close();
console.log(JSON.stringify({ saved, consoleErrors }, null, 2));
process.exit(consoleErrors.length ? 1 : 0);
