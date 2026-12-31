/* Public, read-only Supabase RPC client for the renderer. Uses the same
   public anon URL/key the storefront already ships in site/config.js; no
   service-role key or private table access is ever used. */
'use strict';

const fs = require('fs');
const path = require('path');

const CONFIG_FILE = path.resolve(__dirname, '../../site/config.js');
const REQUEST_TIMEOUT_MS = 4000;
var cachedConfig = null;

function getConfig() {
  if (cachedConfig) return cachedConfig;
  var url = process.env.SUPABASE_URL || process.env.DIUM_SUPABASE_URL || '';
  var key = process.env.SUPABASE_ANON_KEY || process.env.DIUM_SUPABASE_ANON_KEY || '';
  if (!url || !key) {
    try {
      var source = fs.readFileSync(CONFIG_FILE, 'utf8');
      url = url || (source.match(/supabaseUrl\s*:\s*['"]([^'"]+)['"]/) || [])[1] || '';
      key = key || (source.match(/supabaseAnonKey\s*:\s*['"]([^'"]+)['"]/) || [])[1] || '';
    } catch (e) { /* fall through to the error below */ }
  }
  if (!url || !key) throw new Error('public Supabase config is unavailable');
  cachedConfig = {
    supabaseUrl: url.replace(/\/+$/, ''),
    supabaseAnonKey: key
  };
  return cachedConfig;
}

function rpcWith(config, name, params, timeoutMs) {
  var url = config.supabaseUrl + '/rest/v1/rpc/' + name;
  var controller = typeof AbortController === 'function' ? new AbortController() : null;
  var timer = controller ? setTimeout(function () { controller.abort(); }, timeoutMs || REQUEST_TIMEOUT_MS) : null;
  var options = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: config.supabaseAnonKey,
      Authorization: 'Bearer ' + config.supabaseAnonKey
    },
    body: JSON.stringify(params || {})
  };
  if (controller) options.signal = controller.signal;
  return fetch(url, options).then(function (res) {
    if (timer) clearTimeout(timer);
    return res.text().then(function (text) {
      if (!res.ok) throw new Error(name + ' request failed (' + res.status + ')');
      return text ? JSON.parse(text) : null;
    });
  }, function (err) {
    if (timer) clearTimeout(timer);
    throw err;
  });
}

function client(config) {
  config = config || getConfig();
  function call(name, params) { return rpcWith(config, name, params); }
  return {
    config: config,
    rpc: function (name, params) { return call(name, params); },
    home: function () { return call('storefront_home', {}); },
    product: function (slug) { return call('storefront_product', { p_slug: slug }); },
    category: function (slug) { return call('storefront_category', { p_slug: slug }); },
    brand: function (slug) { return call('storefront_brand', { p_slug: slug }); },
    brands: function () { return call('storefront_brands', {}); },
    search: function (params) { return call('storefront_search', params || {}); },
    settings: function () { return call('storefront_settings', {}); }
  };
}

module.exports = { getConfig, rpcWith, client };
