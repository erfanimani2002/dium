/* Loads the storefront's pure browser helpers (ShopConfig, ShopI18n,
   ShopIcons, ShopUI, ShopFaq, ShopHome) inside a minimal Node vm sandbox.
   This keeps server-rendered markup and FAQ content on the exact same single
   source of truth as the client without adding any dependency. */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SHOP_DIR = path.resolve(__dirname, '../../site/shop');
const SCRIPTS = [
  'shop-config.js',
  'shop-i18n.js',
  'shop-icons.js',
  'shop-ui.js',
  'shop-data.js',
  'shop-faq.js',
  'shop-home.js',
  'shop-product.js',
  'shop-brand.js',
  'shop-catalog.js'
];

var cache = {};

function fakeDocument() {
  return {
    readyState: 'loading',
    hidden: false,
    addEventListener: function () {},
    removeEventListener: function () {},
    querySelector: function () { return null; },
    querySelectorAll: function () { return []; },
    getElementById: function () { return null; },
    createElement: function () {
      return {
        style: {},
        classList: { add: function () {}, remove: function () {}, toggle: function () {}, contains: function () { return false; } },
        setAttribute: function () {},
        removeAttribute: function () {},
        appendChild: function () {},
        addEventListener: function () {}
      };
    },
    head: { appendChild: function () {}, querySelector: function () { return null; }, querySelectorAll: function () { return []; } },
    body: { getAttribute: function () { return null; }, appendChild: function () {} },
    documentElement: {
      getAttribute: function () { return null; },
      classList: { add: function () {}, remove: function () {} }
    }
  };
}

function loadLegacy(config) {
  config = config || {};
  var key = String(config.supabaseUrl || '') + '|' + String(config.supabaseAnonKey || '');
  if (cache[key]) return cache[key];

  var doc = fakeDocument();
  var sandbox = {
    console: console,
    Intl: Intl,
    URL: URL,
    URLSearchParams: URLSearchParams,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    requestAnimationFrame: function (fn) { return fn(); },
    matchMedia: function () { return { matches: false, addEventListener: function () {}, addListener: function () {} }; },
    location: { origin: 'https://diumgirl.ir', pathname: '/', href: 'https://diumgirl.ir/', search: '', hash: '' },
    navigator: {},
    document: doc,
    DIUM_CONFIG: {
      supabaseUrl: config.supabaseUrl || '',
      supabaseAnonKey: config.supabaseAnonKey || ''
    }
  };
  vm.createContext(sandbox);
  vm.runInContext('var window = globalThis;', sandbox);

  SCRIPTS.forEach(function (name) {
    var file = path.join(SHOP_DIR, name);
    var source = fs.readFileSync(file, 'utf8');
    vm.runInContext(source, sandbox, { filename: 'site/shop/' + name });
  });

  cache[key] = sandbox;
  return sandbox;
}

module.exports = { loadLegacy };
