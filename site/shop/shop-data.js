/* shop-data.js — the storefront's only data layer. It calls the narrow public
   RPCs with the anon key from config.js (no supabase-js, no table access). */
(function (root) {
  'use strict';
  var cfg = root.DIUM_CONFIG || {};

  function rpc(name, params) {
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
      return Promise.reject(new Error('config.js is missing'));
    }
    return fetch(cfg.supabaseUrl + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.supabaseAnonKey,
        Authorization: 'Bearer ' + cfg.supabaseAnonKey
      },
      body: JSON.stringify(params || {})
    }).then(function (res) {
      if (!res.ok) throw new Error('catalog request failed (' + res.status + ')');
      return res.json();
    });
  }

  function publicUrl(bucket, path) {
    if (!path) return '';
    if (/^https?:/i.test(path)) return path;
    return cfg.supabaseUrl + '/storage/v1/object/public/' + bucket + '/' + encodeURI(path);
  }

  /* The home RPC feeds both the landing page and the mobile drawer categories.
     Memoize the in-flight/settled promise (cleared on failure so retries work). */
  var homePromise = null;
  function home() {
    if (!homePromise) {
      homePromise = rpc('storefront_home', {}).catch(function (e) {
        homePromise = null;
        throw e;
      });
    }
    return homePromise;
  }

  /* Per-line order cap from storefront_settings(); 10 when the setting is
     absent (older backend) or malformed. The server enforces the same cap. */
  function maxQtyPerLine(settings) {
    var n = Number(settings && settings.max_qty_per_line);
    if (!isFinite(n) || n < 1) n = 10;
    return Math.max(1, Math.min(999, Math.floor(n)));
  }

  root.ShopDB = {
    rpc: rpc,
    maxQtyPerLine: maxQtyPerLine,
    home: home,
    catalog: function (limit, offset) { return rpc('storefront_catalog', { p_limit: limit || 24, p_offset: offset || 0 }); },
    search: function (params) { return rpc('storefront_search', params || {}); },
    suggest: function (query, limit) {
      return rpc('storefront_search_suggest', { p_query: query || '', p_limit: limit || 8 });
    },
    settings: function () { return rpc('storefront_settings', {}); },
    checkDiscount: function (code, phone, subtotal) {
      return rpc('storefront_check_discount', { p_code: code, p_phone: phone, p_subtotal: subtotal });
    },
    checkBackorder: function (items) {
      return rpc('storefront_check_backorder', { p_items: items || [] });
    },
    placeOrder: function (payload) { return rpc('storefront_place_order', payload || {}); },
    orderSummary: function (code, phone) { return rpc('storefront_order_summary', { p_code: code, p_phone: phone }); },
    submitReceipt: function (code, phone, kind, text, path) {
      return rpc('storefront_submit_receipt', {
        p_code: code, p_phone: phone, p_kind: kind || 'text',
        p_text: text || '', p_path: path || ''
      });
    },
    orderLookup: function (name, phone) {
      return rpc('storefront_order_lookup', { p_name: name, p_phone: phone });
    },
    /* The image goes through the storefront-receipt Edge Function (a guest has no
       storage write). It compresses client-side first. */
    submitReceiptImage: function (code, phone, file) {
      if (!root.ShopImage) return Promise.reject(new Error('image helper missing'));
      return root.ShopImage.compress(file).then(function (blob) {
        return root.ShopImage.toBase64(blob);
      }).then(function (base64) {
        return fetch(cfg.supabaseUrl + '/functions/v1/storefront-receipt', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: cfg.supabaseAnonKey,
            Authorization: 'Bearer ' + cfg.supabaseAnonKey
          },
          body: JSON.stringify({ code: code, phone: phone, image: base64 })
        });
      }).then(function (res) {
        return res.json();
      });
    },
    product: function (slug) { return rpc('storefront_product', { p_slug: slug }); },
    brands: function () { return rpc('storefront_brands', {}); },
    brand: function (slug) { return rpc('storefront_brand', { p_slug: slug }); },
    category: function (slug) { return rpc('storefront_category', { p_slug: slug }); },
    photoUrl: function (path) { return publicUrl('product-photos', path); },
    mediaUrl: function (path) { return publicUrl('product-media', path); }
  };
})(window);