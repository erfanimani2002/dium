/* db.js — the only data layer. Every write is a security-definer RPC;
   reads use RLS-protected selects. No business formula lives here:
   money is computed by calc.js for previews and by SQL for the truth. */

(function (root) {
  'use strict';

  var App = root.App = root.App || {
    supabase: null,
    user: null,
    profile: null,
    role: null,
    settings: null,
    online: true,
    channel: null,
    syncedAt: null
  };

  var DEFAULTS = {
    post_fee: 190000,
    snapp_multiplier: 1.15,
    rounding_step: 5000,
    telegram_paused: false,
    allow_negative_stock: false,
    low_stock_threshold: 3,
    expense_categories: ['بسته‌بندی', 'پست', 'تبلیغات', 'حقوق', 'سایر']
  };
  var PHOTO_BUCKET = 'product-photos';
  var PAGE = 1000;

  function fail(error) {
    var e = error instanceof Error ? error : new Error(
      (error && (error.message || error.error_description || error.details)) || String(error));
    e.cause = error;
    return e;
  }

  async function unwrap(promise) {
    var res = await promise;
    if (res && res.error) throw fail(res.error);
    return res;
  }

  async function fetchAll(table, select, orderCol, ascending, filter) {
    var out = [];
    var from = 0;
    while (true) {
      var q = App.supabase.from(table).select(select)
        .range(from, from + PAGE - 1);
      if (orderCol) q = q.order(orderCol, { ascending: !!ascending });
      if (typeof filter === 'function') q = filter(q);
      var res = await unwrap(q);
      var rows = res.data || [];
      out = out.concat(rows);
      if (rows.length < PAGE) break;
      from += PAGE;
    }
    return out;
  }

  var DB = {};

  DB.DEFAULTS = DEFAULTS;
  DB.PHOTO_BUCKET = PHOTO_BUCKET;

  DB.init = function (opts) {
    if (!root.supabase || !root.supabase.createClient) {
      throw new Error('کتابخانه Supabase بارگذاری نشد');
    }
    App.supabase = root.supabase.createClient(opts.url, opts.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    return App.supabase;
  };

  DB.rpc = async function (name, params) {
    var res = await unwrap(App.supabase.rpc(name, params || {}));
    return res.data;
  };

  /* ----------------------------------------------------------------- auth */

  DB.session = async function () {
    var res = await unwrap(App.supabase.auth.getSession());
    return res.data ? res.data.session : null;
  };

  DB.onAuth = function (fn) {
    return App.supabase.auth.onAuthStateChange(function (event, session) {
      fn(event, session);
    });
  };

  DB.signIn = async function (email, password) {
    var res = await unwrap(App.supabase.auth.signInWithPassword({ email: email, password: password }));
    return res.data;
  };

  DB.signOut = async function () {
    try { await App.supabase.auth.signOut(); } catch (e) { /* offline */ }
    App.user = null;
    App.profile = null;
    App.role = null;
  };

  DB.loadProfile = async function () {
    if (!App.user) return null;
    var res = await unwrap(
      App.supabase.from('profiles').select('*').eq('user_id', App.user.id).maybeSingle());
    App.profile = res.data || null;
    App.role = App.profile ? App.profile.role : null;
    return App.profile;
  };

  DB.loadSettings = async function () {
    var res = await unwrap(App.supabase.from('settings').select('key, value'));
    var s = {
      post_fee: DEFAULTS.post_fee,
      snapp_multiplier: DEFAULTS.snapp_multiplier,
      rounding_step: DEFAULTS.rounding_step,
      telegram_paused: DEFAULTS.telegram_paused,
      allow_negative_stock: DEFAULTS.allow_negative_stock,
      low_stock_threshold: DEFAULTS.low_stock_threshold,
      expense_categories: DEFAULTS.expense_categories.slice(),
      storefront_bank_name: '',
      storefront_card_number: '',
      storefront_card_holder: '',
      storefront_hero_desktop: '',
      storefront_hero_mobile: '',
      storefront_hero_interval: 5
    };
    (res.data || []).forEach(function (row) {
      var v = row.value;
      if (row.key === 'post_fee' || row.key === 'rounding_step' || row.key === 'low_stock_threshold') {
        var n = Number(v);
        if (isFinite(n) && n >= 0) s[row.key] = Math.floor(n);
      } else if (row.key === 'storefront_hero_interval') {
        var hi = Number(v);
        if (v !== '' && isFinite(hi) && hi >= 0 && hi <= 60) s.storefront_hero_interval = Math.floor(hi);
      } else if (row.key === 'snapp_multiplier') {
        var m = Number(v);
        if (isFinite(m) && m > 0) s.snapp_multiplier = m;
      } else if (row.key === 'telegram_paused' || row.key === 'allow_negative_stock') {
        s[row.key] = v === '1' || v === 'true';
      } else if (row.key === 'expense_categories') {
        try {
          var arr = JSON.parse(v);
          if (Array.isArray(arr)) s.expense_categories = arr.map(String);
        } catch (e) { /* keep defaults */ }
      } else if (row.key === 'storefront_bank_name' || row.key === 'storefront_card_number' ||
                 row.key === 'storefront_card_holder' || row.key === 'storefront_hero_desktop' ||
                 row.key === 'storefront_hero_mobile') {
        s[row.key] = String(v || '');
      }
    });
    App.settings = s;
    return s;
  };

  DB.setSetting = function (key, value) {
    return DB.rpc('set_setting', { p_key: key, p_value: String(value) });
  };

  /* --------------------------------------------------------------- catalog */

  DB.catalog = async function () {
    var res = await Promise.all([
      fetchAll('products', '*', 'sort_order', true),
      fetchAll('product_variants', '*', 'sort_order', true)
    ]);
    var products = res[0];
    var variants = res[1];
    var byProduct = {};
    variants.forEach(function (v) {
      (byProduct[v.product_id] = byProduct[v.product_id] || []).push(v);
    });
    products.forEach(function (p) {
      p.variants = byProduct[p.id] || [];
    });
    return products;
  };

  DB.brands = async function () {
    var res = await unwrap(App.supabase.from('brands').select('*').order('name'));
    return res.data || [];
  };

  DB.brandStorefront = async function (brandId) {
    var res = await unwrap(App.supabase.from('brand_storefront').select('*')
      .eq('brand_id', brandId).maybeSingle());
    return res.data || null;
  };

  DB.saveBrand = function (id, name) {
    return DB.rpc('save_brand', { p_id: id || null, p_name: name });
  };

  DB.archiveBrand = function (id, archived) {
    return DB.rpc('archive_brand', { p_id: id, p_archived: !!archived });
  };

  DB.mergeBrands = function (fromId, toId) {
    return DB.rpc('merge_brands', { p_from: fromId, p_to: toId });
  };

  DB.deleteBrand = function (id) {
    return DB.rpc('delete_brand', { p_id: id });
  };

  DB.setProductsBrand = function (ids, brandId, strip) {
    return DB.rpc('set_products_brand', {
      p_product_ids: ids || [],
      p_brand_id: brandId || null,
      p_strip_from_name: !!strip
    });
  };

  DB.undoBrandBatch = function (auditId) {
    return DB.rpc('undo_brand_batch', { p_audit_id: auditId == null ? null : auditId });
  };

  function phantomParam(obj) {
    if (!obj || !Object.prototype.hasOwnProperty.call(obj, 'phantom_stock') ||
        obj.phantom_stock === undefined || obj.phantom_stock === null) return null;
    var n = Number(obj.phantom_stock);
    return isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }
  /* Degrade safely before migration 018: if the deployed DB does not know
     p_phantom_stock yet, retry once without it so ordinary edits still save. */
  function rpcWithOptionalPhantom(name, params, hasPhantom) {
    return DB.rpc(name, params).catch(function (err) {
      if (!hasPhantom || !/p_phantom_stock|schema cache/i.test(String(err && err.message))) throw err;
      var legacy = {};
      Object.keys(params).forEach(function (k) { if (k !== 'p_phantom_stock') legacy[k] = params[k]; });
      return DB.rpc(name, legacy);
    });
  }

  DB.saveProduct = function (p) {
    var params = {
      p_id: p.id || null,
      p_name: p.name,
      p_photo_path: p.photo_path == null ? '' : p.photo_path,
      p_sale: Number(p.sale_price) || 0,
      p_cost: Number(p.purchase_price) || 0,
      p_manual_unavailable: !!p.manual_unavailable,
      p_archived: !!p.archived,
      p_sort: Number(p.sort_order) || 0,
      p_initial_stock: Number(p.initial_stock) || 0,
      /* NULL keeps the current brand, so a partial update (an availability or
         archive toggle) can never wipe it. The form clears it explicitly. */
      p_brand_id: p.brand_id || null,
      p_clear_brand: !!p.clear_brand
    };
    var phantom = phantomParam(p);
    if (phantom !== null) params.p_phantom_stock = phantom;
    return rpcWithOptionalPhantom('save_product', params, phantom !== null);
  };

  DB.saveVariant = function (v) {
    var params = {
      p_id: v.id || null,
      p_product_id: v.product_id,
      p_name: v.name,
      p_sale: v.sale_price === '' || v.sale_price == null ? null : Number(v.sale_price),
      p_cost: v.purchase_price === '' || v.purchase_price == null ? null : Number(v.purchase_price),
      p_initial_stock: Number(v.initial_stock) || 0,
      p_archived: !!v.archived,
      p_sort: Number(v.sort_order) || 0
    };
    var phantom = phantomParam(v);
    if (phantom !== null) params.p_phantom_stock = phantom;
    return rpcWithOptionalPhantom('save_variant', params, phantom !== null);
  };

  DB.updatePrices = function (items) {
    return DB.rpc('update_prices', { p_items: items });
  };

  DB.adjustStock = function (productId, variantId, mode, value, note) {
    return DB.rpc('adjust_stock', {
      p_product_id: productId,
      p_variant_id: variantId || null,
      p_mode: mode,
      p_value: Number(value) || 0,
      p_note: note || ''
    });
  };

  /* One atomic batch; before migration 022 fall back to sequential calls so
     the screen keeps working on an older database. */
  DB.adjustStockBatch = function (items) {
    items = items || [];
    if (!items.length) return Promise.resolve(0);
    return DB.rpc('adjust_stock_batch', { p_items: items }).catch(function (err) {
      if (!/adjust_stock_batch|schema cache|does not exist|not find/i.test(String(err && err.message))) throw err;
      return items.reduce(function (p, it) {
        return p.then(function () {
          return DB.adjustStock(it.product_id, it.variant_id, it.mode, it.value, it.note || '');
        });
      }, Promise.resolve()).then(function () { return items.length; });
    });
  };

  DB.addVariantsBatch = function (productId, items) {
    items = items || [];
    if (!items.length) return Promise.resolve(0);
    return DB.rpc('add_variants_batch', { p_product_id: productId, p_items: items }).catch(function (err) {
      if (!/add_variants_batch|schema cache|does not exist|not find/i.test(String(err && err.message))) throw err;
      return items.reduce(function (p, it) {
        return p.then(function () {
          return DB.saveVariant({
            product_id: productId,
            name: it.name,
            sale_price: it.sale_price == null ? '' : it.sale_price,
            purchase_price: it.purchase_price == null ? '' : it.purchase_price,
            initial_stock: it.initial_stock || 0,
            phantom_stock: it.phantom_stock || 0,
            archived: false,
            sort_order: it.sort_order || 0
          });
        });
      }, Promise.resolve()).then(function () { return items.length; });
    });
  };

  DB.stocktake = function (items) {
    return DB.rpc('stocktake_items', { p_items: items });
  };

  DB.movements = function (filter) {
    filter = filter || {};
    var select = '*';
    function build(q) {
      if (filter.productId) q = q.eq('product_id', filter.productId);
      if (filter.variantId) q = q.eq('variant_id', filter.variantId);
      if (filter.kind) q = q.eq('kind', filter.kind);
      if (filter.from) q = q.gte('created_at', filter.from + 'T00:00:00');
      if (filter.to) q = q.lte('created_at', filter.to + 'T23:59:59');
      return q;
    }
    if (filter.limit) {
      /* A caller-managed window: no silent cap, the caller pages explicitly. */
      var limit = Math.max(1, Math.floor(filter.limit));
      var offset = Math.max(0, Math.floor(Number(filter.offset) || 0));
      var q = build(App.supabase.from('stock_movements').select(select)
        .order('created_at', { ascending: false }).range(offset, offset + limit - 1));
      return unwrap(q).then(function (res) { return res.data || []; });
    }
    return fetchAll('stock_movements', select, 'created_at', false, build);
  };

  /* ---------------------------------------------------------------- orders */

  DB.orders = async function (limit) {
    var q = App.supabase.from('orders').select('*')
      .order('created_at', { ascending: false })
      .limit(Math.max(1, Math.min(limit || 500, 2000)));
    var res = await unwrap(q);
    return res.data || [];
  };

  DB.order = async function (id) {
    var res = await unwrap(App.supabase.from('orders').select('*').eq('id', id).maybeSingle());
    return res.data || null;
  };

  DB.returns = async function (orderId) {
    var q = App.supabase.from('order_returns').select('*').order('created_at', { ascending: false });
    if (orderId) q = q.eq('order_id', orderId);
    var res = await unwrap(q);
    return res.data || [];
  };

  DB.createOrder = function (data) {
    return DB.rpc('create_order', {
      p_items: data.items,
      p_customer: data.customer,
      p_phone: data.phone,
      p_address: data.address,
      p_postal_code: data.postal_code,
      p_shipping_method: data.shipping_method,
      p_method: data.method,
      p_discount: Number(data.discount) || 0,
      p_note: data.note || '',
      p_status: data.status || null,
      p_snapp_part: data.snapp_part == null || data.snapp_part === '' ? null : Number(data.snapp_part),
      p_shipping_payment_method: data.shipping_payment_method || null,
      p_cash_part: data.cash_part == null || data.cash_part === '' ? null : Number(data.cash_part),
      p_snapp_multiplier: data.snapp_multiplier == null ? null : Number(data.snapp_multiplier)
    });
  };

  DB.setStatus = function (id, status, tracking, note) {
    return DB.rpc('set_order_status', {
      p_order_id: id,
      p_status: status,
      p_tracking: tracking == null || tracking === '' ? null : tracking,
      p_note: note || null
    });
  };

  DB.cancelOrder = function (id) {
    return DB.rpc('cancel_order', { p_order_id: id });
  };

  DB.bulkStatus = function (ids, target) {
    return DB.rpc('bulk_set_status', { p_order_ids: ids, p_target: target });
  };

  DB.setTracking = function (id, tracking) {
    return DB.rpc('set_tracking', { p_order_id: id, p_tracking: tracking });
  };

  DB.bulkSetTracking = function (items, overwrite, markShipped) {
    return DB.rpc('bulk_set_tracking', {
      p_items: items,
      p_overwrite: !!overwrite,
      p_mark_shipped: !!markShipped
    });
  };

  DB.updateOrderInfo = function (id, data) {
    return DB.rpc('update_order_info', {
      p_order_id: id,
      p_customer: data.customer,
      p_phone: data.phone,
      p_address: data.address,
      p_postal_code: data.postal_code,
      p_note: data.note || ''
    });
  };

  DB.setPin = function (id, pinned, note) {
    return DB.rpc('set_pin', { p_order_id: id, p_pinned: !!pinned, p_pin_note: note || '' });
  };

  DB.createReturn = function (orderId, lines, refund, method, note) {
    return DB.rpc('create_return', {
      p_order_id: orderId,
      p_lines: lines,
      p_refund: refund == null || refund === '' ? null : Number(refund),
      p_refund_method: method || 'cash',
      p_note: note || ''
    });
  };

  DB.voidReturn = function (id) {
    return DB.rpc('void_return', { p_return_id: id });
  };

  DB.adminUpdateOrder = function (id, data) {
    return DB.rpc('admin_update_order', { p_order_id: id, p_data: data });
  };

  DB.adminDeleteOrder = function (id) {
    return DB.rpc('admin_delete_order', { p_order_id: id });
  };

  DB.restoreOrder = function (auditId) {
    return DB.rpc('admin_restore_order', { p_audit_id: auditId });
  };

  DB.audit = function (limit) {
    return DB.rpc('admin_list_audit', { p_limit: limit || 100 });
  };

  /* ------------------------------------------------------------ customers */

  DB.customers = function (sort) {
    return DB.rpc('list_customers', sort ? { p_sort: sort } : {});
  };

  /* -------------------------------------------------------------- expenses */

  DB.expenses = async function (from, to) {
    var q = App.supabase.from('expenses').select('*')
      .eq('voided', false).order('spent_on', { ascending: false });
    if (from) q = q.gte('spent_on', from);
    if (to) q = q.lte('spent_on', to);
    var res = await unwrap(q);
    return res.data || [];
  };

  DB.addExpense = function (data) {
    return DB.rpc('add_expense', {
      p_spent_on: data.spent_on,
      p_amount: Number(data.amount),
      p_category: data.category,
      p_note: data.note || ''
    });
  };

  DB.updateExpense = function (id, data) {
    return DB.rpc('update_expense', {
      p_id: id,
      p_spent_on: data.spent_on,
      p_amount: Number(data.amount),
      p_category: data.category,
      p_note: data.note || ''
    });
  };

  DB.deleteExpense = function (id) {
    return DB.rpc('delete_expense', { p_id: id });
  };

  /* --------------------------------------------------------------- reports */

  DB.reportSummary = function (from, to) {
    return DB.rpc('report_summary', { p_from: from, p_to: to });
  };
  DB.reportSeries = function (from, to, grain) {
    return DB.rpc('report_series', { p_from: from, p_to: to, p_grain: grain || 'day' });
  };
  DB.reportProducts = function (from, to) {
    return DB.rpc('report_products', { p_from: from, p_to: to });
  };
  DB.reportPaymentSplit = function (from, to) {
    return DB.rpc('report_payment_split', { p_from: from, p_to: to });
  };
  DB.reportExpenses = function (from, to) {
    return DB.rpc('report_expenses', { p_from: from, p_to: to });
  };
  DB.reportReceivables = function () {
    return DB.rpc('report_receivables');
  };
  DB.reportInventory = function () {
    return DB.rpc('report_inventory');
  };
  DB.reportBrands = function (from, to) {
    return DB.rpc('report_brands', { p_from: from, p_to: to });
  };

  /* ---------------------------------------------------------- notifications */

  DB.createTelegramLink = function () {
    return DB.rpc('create_telegram_link');
  };
  DB.notificationStatus = function () {
    return DB.rpc('my_notification_status');
  };
  DB.disconnectTelegram = function () {
    return DB.rpc('disconnect_telegram');
  };
  DB.sendInvoice = function (orderId) {
    return DB.fn('send-invoice', { order_id: orderId });
  };

  DB.fn = async function (name, body) {
    var res = await App.supabase.functions.invoke(name, { body: body || {} });
    if (res && res.error) throw fail(res.error);
    return res ? res.data : res;
  };

  DB.testNotify = function () {
    return DB.fn('test-notify');
  };

  /* ------------------------------------------------------------ web push */

  DB.pushSupported = function () {
    return typeof navigator !== 'undefined' && 'serviceWorker' in navigator &&
           typeof window !== 'undefined' && 'PushManager' in window &&
           typeof window !== 'undefined' && 'Notification' in window;
  };

  DB.pushPermission = function () {
    if (!DB.pushSupported()) return 'unsupported';
    return Notification.permission || 'default';
  };

  DB.vapidKey = function () {
    var key = (typeof CONFIG !== 'undefined' && CONFIG.vapidPublicKey) || '';
    return key && key.indexOf('YOUR_') !== 0 ? key : '';
  };

  function urlBase64ToUint8Array(base64String) {
    var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(base64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  async function savePushSubscription(sub) {
    var json = sub.toJSON();
    await DB.rpc('save_push_subscription', {
      p_endpoint: sub.endpoint,
      p_p256dh: json.keys.p256dh,
      p_auth: json.keys.auth,
      p_user_agent: navigator.userAgent
    });
  }

  DB.syncPushSubscription = async function (registration) {
    if (!DB.pushSupported() || DB.pushPermission() !== 'granted') return null;
    /* pass the new /manager registration explicitly after a scope change;
       the Settings flow still falls back to the page's ready registration */
    var reg = registration || await navigator.serviceWorker.ready;
    var sub = await reg.pushManager.getSubscription();
    if (!sub) {
      var key = DB.vapidKey();
      if (!key) return null;
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key)
      });
    }
    await savePushSubscription(sub);
    return sub;
  };

  DB.enablePush = async function () {
    if (!DB.pushSupported()) return { permission: 'unsupported' };
    var perm = await Notification.requestPermission();
    if (perm !== 'granted') return { permission: perm };
    var sub = await DB.syncPushSubscription();
    return { permission: perm, subscription: sub };
  };

  DB.disablePush = async function () {
    if (!DB.pushSupported()) return;
    var reg = await navigator.serviceWorker.ready;
    var sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    var endpoint = sub.endpoint;
    await sub.unsubscribe();
    try { await DB.rpc('remove_push_subscription', { p_endpoint: endpoint }); }
    catch (e) { /* the row disappears on the next 404/410 anyway */ }
  };

  /* --------------------------------------------------------------- photos */

  function readImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function (e) { URL.revokeObjectURL(url); reject(new Error('عکس خوانده نشد')); };
      img.src = url;
    });
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise(function (resolve) {
      canvas.toBlob(function (b) { resolve(b); }, type, quality);
    });
  }

  async function compress(file, maxSide, targetBytes, maxBytes) {
    if (!file.type || file.type.indexOf('image/') !== 0) throw new Error('فایل باید عکس باشد');
    if (file.size > 25 * 1024 * 1024) throw new Error('حجم عکس بیش از ۲۵ مگابایت است');
    var img = await readImage(file);
    maxSide = maxSide || 800;
    targetBytes = targetBytes || 150 * 1024;
    maxBytes = maxBytes || 1024 * 1024;
    var scale = Math.min(1, maxSide / Math.max(img.width, img.height));
    var w = Math.max(1, Math.round(img.width * scale));
    var h = Math.max(1, Math.round(img.height * scale));
    var canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    var types = ['image/webp', 'image/jpeg'];
    var best = null;
    for (var t = 0; t < types.length; t++) {
      var qualities = [0.85, 0.7, 0.55, 0.4];
      for (var q = 0; q < qualities.length; q++) {
        var blob = await canvasToBlob(canvas, types[t], qualities[q]);
        if (!blob) continue;
        if (!best || blob.size < best.blob.size) {
          best = { blob: blob, type: types[t], quality: qualities[q] };
        }
        if (blob.size <= targetBytes) {
          return { blob: blob, type: types[t], ext: types[t] === 'image/webp' ? 'webp' : 'jpg' };
        }
      }
    }
    if (!best) throw new Error('فشرده‌سازی عکس ناموفق بود');
    if (best.blob.size > maxBytes) throw new Error('عکس حتی پس از فشرده‌سازی بزرگ است');
    return { blob: best.blob, type: best.type, ext: best.type === 'image/webp' ? 'webp' : 'jpg' };
  }

  DB.uploadProductPhoto = async function (file) {
    if (!App.user) throw new Error('ابتدا وارد شوید');
    var packed = await compress(file);
    var name = Date.now().toString(36) + '-' +
      Math.random().toString(36).slice(2, 10) + '.' + packed.ext;
    var path = App.user.id + '/' + name;
    var res = await App.supabase.storage.from(PHOTO_BUCKET)
      .upload(path, packed.blob, { contentType: packed.type, upsert: false });
    if (res.error) throw fail(res.error);
    return path;
  };

  DB.photoUrl = function (path) {
    if (!path) return '';
    if (/^https?:/i.test(path)) return path;
    var res = App.supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path);
    return res && res.data ? res.data.publicUrl : '';
  };

  /* ------------------------------------------------------- storefront (Phase 2) */

  DB.categories = async function () {
    var res = await unwrap(App.supabase.from('categories').select('*').order('sort_order', { ascending: true }));
    return res.data || [];
  };
  DB.productStorefront = async function (productId) {
    var res = await unwrap(App.supabase.from('product_storefront').select('*')
      .eq('product_id', productId).maybeSingle());
    return res.data || null;
  };
  DB.productMedia = async function (productId) {
    var res = await unwrap(App.supabase.from('product_media').select('*')
      .eq('product_id', productId).order('sort_order', { ascending: true }));
    return res.data || [];
  };
  DB.productCategories = async function (productId) {
    var res = await unwrap(App.supabase.from('product_categories').select('category_id, is_primary')
      .eq('product_id', productId));
    return res.data || [];
  };
  DB.saveProductStorefront = function (productId, data) {
    return DB.rpc('save_product_storefront', { p_product_id: productId, p_data: data });
  };
  DB.setProductVisibility = function (productId, visible) {
    return DB.rpc('set_product_visibility', { p_product_id: productId, p_visible: !!visible });
  };
  DB.addProductMedia = function (productId, path, kind, alt, sort) {
    return DB.rpc('add_product_media', {
      p_product_id: productId, p_path: path, p_kind: kind || 'image',
      p_alt: alt || '', p_sort: Number(sort) || 0
    });
  };
  DB.removeProductMedia = function (id) {
    return DB.rpc('remove_product_media', { p_id: id });
  };
  DB.reorderProductMedia = function (productId, ids) {
    return DB.rpc('reorder_product_media', { p_product_id: productId, p_ids: ids || [] });
  };
  DB.saveCategory = function (data) {
    /* Omitting image_path keeps the stored one (RPC coalesce); passing ''
       explicitly clears it. */
    var hasImage = Object.prototype.hasOwnProperty.call(data, 'image_path');
    return DB.rpc('save_category', {
      p_id: data.id || null, p_name: data.name, p_slug: data.slug,
      p_image_path: hasImage ? (data.image_path || '') : null, p_icon: data.icon || '',
      p_sort: Number(data.sort_order) || 0, p_active: data.active !== false,
      p_seo_title: data.seo_title || '', p_seo_description: data.seo_description || ''
    });
  };
  DB.archiveCategory = function (id, active) {
    return DB.rpc('archive_category', { p_id: id, p_active: !!active });
  };
  DB.deleteCategory = function (id) {
    return DB.rpc('delete_category', { p_id: id });
  };
  DB.heroSlides = function () {
    return DB.rpc('admin_hero_slides');
  };
  DB.saveHeroSlide = function (payload) {
    return DB.rpc('save_hero_slide', payload || {});
  };
  DB.deleteHeroSlide = function (id) {
    return DB.rpc('delete_hero_slide', { p_id: id });
  };
  DB.setHeroSlideEnabled = function (id, enabled) {
    return DB.rpc('set_hero_slide_enabled', { p_id: id, p_enabled: !!enabled });
  };
  DB.reorderHeroSlides = function (ids) {
    return DB.rpc('reorder_hero_slides', { p_ids: ids || [] });
  };
  DB.setProductCategories = function (productId, ids, primary) {
    return DB.rpc('set_product_categories', {
      p_product_id: productId, p_category_ids: ids || [], p_primary: primary || null
    });
  };
  DB.saveBrandStorefront = function (brandId, data) {
    return DB.rpc('save_brand_storefront', { p_brand_id: brandId, p_data: data || {} });
  };
  DB.pendingPayments = function () {
    return DB.rpc('admin_pending_payments');
  };
  DB.reviewReceipt = function (orderId, approve, reason) {
    return DB.rpc('admin_review_receipt', { p_order_id: orderId, p_approve: !!approve, p_reason: reason || '' });
  };
  DB.discountCodes = function () {
    return DB.rpc('admin_discount_codes');
  };
  DB.saveDiscountCode = function (payload) {
    return DB.rpc('save_discount_code', payload || {});
  };
  DB.archiveDiscountCode = function (id, archived) {
    return DB.rpc('archive_discount_code', { p_id: id, p_archived: archived !== false });
  };
  DB.receiptUrl = async function (path) {
    if (!App.supabase) throw new Error('اتصال به سرور برقرار نیست');
    var res = await App.supabase.storage.from('order-receipts').createSignedUrl(path, 3600);
    if (res.error) throw fail(res.error);
    return res.data.signedUrl;
  };
  DB.uploadProductMedia = async function (file) {
    if (!App.user) throw new Error('ابتدا وارد شوید');
    var packed = await compress(file, 1200, 1536 * 1024, 2 * 1024 * 1024);
    var name = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10) + '.' + packed.ext;
    var path = App.user.id + '/' + name;
    var res = await App.supabase.storage.from('product-media')
      .upload(path, packed.blob, { contentType: packed.type, upsert: false });
    if (res.error) throw fail(res.error);
    return path;
  };
  DB.mediaUrl = function (path) {
    if (!path) return '';
    if (/^https?:/i.test(path)) return path;
    var res = App.supabase.storage.from('product-media').getPublicUrl(path);
    return res && res.data ? res.data.publicUrl : '';
  };

  /* -------------------------------------------------------------- realtime */

  DB.subscribe = function (onChange) {
    if (App.channel) return App.channel;
    var tables = ['orders', 'order_returns', 'order_payments', 'order_receipts',
                  'products', 'product_variants', 'stock_movements', 'expenses', 'settings'];
    var ch = App.supabase.channel('dium-realtime');
    tables.forEach(function (table) {
      ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: table },
        function (payload) { onChange(table, payload); });
    });
    ch.subscribe(function (status) {
      if (status === 'SUBSCRIBED') App.syncedAt = new Date().toISOString();
    });
    App.channel = ch;
    return ch;
  };

  DB.unsubscribe = function () {
    if (App.channel) {
      try { App.supabase.removeChannel(App.channel); } catch (e) { /* ignore */ }
      App.channel = null;
    }
  };

  DB.watchNetwork = function () {
    var update = function (online) {
      App.online = online;
      if (typeof UI !== 'undefined') {
        UI.toast(online ? 'اتصال برقرار شد' : 'آفلاین هستید؛ تغییرات ذخیره نمی‌شوند', online ? 'ok' : 'warn');
      }
    };
    window.addEventListener('online', function () { update(true); });
    window.addEventListener('offline', function () { update(false); });
    App.online = navigator.onLine !== false;
  };

  root.DB = DB;
})(window);
