/* brands.js — pure brand helpers shared by the screens, the tests and the
   Node runners. No DOM, no network: this file is a classic script like
   calc.js/parse-customer.js and is also require()-able in Node.

   The normalization MUST match public.brand_name_key(text) in setup.sql;
   tools/run-sql-tests.mjs asserts the parity on a table of tricky inputs. */
(function (root) {
  'use strict';

  var AR_TO_FA = { '\u064A': '\u06CC', '\u0643': '\u06A9' }; // Arabic yeh/kaf -> Persian
  var DROP = /[\u200C\u200D\u0640\u064B-\u0652\u0670\u06D6-\u06ED\s\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;

  /* NFKC, lower case, Arabic yeh/kaf -> Persian, Persian/Arabic digits -> ASCII,
     ZWNJ/ZWJ, tatweel, harakat and every kind of whitespace removed. */
  function nameKey(value) {
    var s = String(value == null ? '' : value).normalize('NFKC').toLowerCase();
    s = s.replace(/[\u064A\u0643]/g, function (ch) { return AR_TO_FA[ch]; });
    s = s.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, function (ch) {
      var c = ch.charCodeAt(0);
      return String(c <= 0x0669 ? c - 0x0660 : c - 0x06F0);
    });
    return s.replace(DROP, '');
  }

  /* "{name} {brand}" — brand last, the order the shop already uses
     («کانسیلر شارلوت»). Empty parts never leave a double space. */
  function displayName(name, brand) {
    var n = String(name == null ? '' : name).trim();
    var b = String(brand == null ? '' : brand).trim();
    if (!b) return n;
    if (!n) return b;
    return n + ' ' + b;
  }

  /* An order line. Old snapshots were taken before brands existed: their
     `name` already contains the brand, so they render unchanged. */
  function itemText(item) {
    if (!item) return '';
    if (item.legacy_name) return String(item.name == null ? '' : item.name).trim();
    return displayName(item.name, item.brand);
  }

  function itemLabel(item) {
    var base = itemText(item);
    var v = item && item.variant_name ? String(item.variant_name).trim() : '';
    return v ? base + ' / ' + v : base;
  }

  function words(value) {
    return String(value == null ? '' : value).trim().split(/\s+/).filter(Boolean);
  }

  /* Removes the brand from the start or the end of a product name, comparing
     through nameKey. Mirrors public.strip_brand_from_name: never returns an
     empty string. */
  function stripBrand(name, brand) {
    var key = nameKey(brand);
    if (!key) return name;
    var w = words(name);
    if (w.length < 2) return name;
    var i, rest;
    for (i = w.length - 1; i >= 1; i--) {
      if (nameKey(w.slice(i).join(' ')) === key) {
        rest = w.slice(0, i).join(' ').replace(/[\s\-–—:,،/|]+$/, '');
        return rest || name;
      }
    }
    for (i = 1; i <= w.length - 1; i++) {
      if (nameKey(w.slice(0, i).join(' ')) === key) {
        rest = w.slice(i).join(' ').replace(/^[\s\-–—:,،/|]+/, '');
        return rest || name;
      }
    }
    return name;
  }

  /* Candidate brands from unbranded product names.
     Returns [{ key, label, position, count, productIds }] where position is
     'end' (the shop convention: type first, brand last) or 'start'. */
  function suggestSplit(products, opts) {
    opts = opts || {};
    var minCount = Math.max(2, Number(opts.minCount) || 2);
    var maxWords = Math.max(1, Math.min(4, Number(opts.maxWords) || 3));
    var limit = Math.max(1, Number(opts.limit) || 20);
    var byKey = {};

    function offer(label, position, product) {
      var key = nameKey(label);
      if (key.length < 2) return;
      var g = byKey[key] || (byKey[key] = { key: key, end: {}, start: {}, forms: {} });
      g[position][product.id] = true;
      g.forms[label] = (g.forms[label] || 0) + 1;
    }

    (products || []).forEach(function (p) {
      if (!p || !p.id || p.archived || p.brand_id) return;
      var w = words(p.name);
      if (w.length < 2) return;
      var n, max = Math.min(maxWords, w.length - 1);
      for (n = 1; n <= max; n++) offer(w.slice(w.length - n).join(' '), 'end', p);
      for (n = 1; n <= max; n++) offer(w.slice(0, n).join(' '), 'start', p);
    });

    var out = Object.keys(byKey).map(function (key) {
      var g = byKey[key];
      var endIds = Object.keys(g.end);
      var startIds = Object.keys(g.start);
      var useEnd = endIds.length >= startIds.length;
      var ids = useEnd ? endIds : startIds;
      var label = '';
      var best = -1;
      Object.keys(g.forms).forEach(function (form) {
        if (g.forms[form] > best || (g.forms[form] === best && form.length > label.length)) {
          best = g.forms[form];
          label = form;
        }
      });
      return {
        key: g.key,
        label: label,
        position: useEnd ? 'end' : 'start',
        count: ids.length,
        productIds: ids
      };
    }).filter(function (g) { return g.count >= minCount; });

    out.sort(function (a, b) {
      if (b.count !== a.count) return b.count - a.count;
      if (a.position !== b.position) return a.position === 'end' ? -1 : 1;
      if (b.label.length !== a.label.length) return b.label.length - a.label.length;
      return compareFa(a.label, b.label);
    });
    return out.slice(0, limit);
  }

  var faCollator = null;
  function compareFa(a, b) {
    if (typeof Intl !== 'undefined' && Intl.Collator) {
      if (!faCollator) faCollator = new Intl.Collator('fa', { sensitivity: 'base' });
      return faCollator.compare(String(a == null ? '' : a), String(b == null ? '' : b));
    }
    return String(a == null ? '' : a).localeCompare(String(b == null ? '' : b), 'fa');
  }

  /* Brand first (Persian collation), then the product name. Products without
     a brand sort after every branded product. */
  function sortByBrandThenName(list, brandOf, nameOf) {
    return (list || []).slice().sort(function (a, b) {
      var ba = String(brandOf(a) || '').trim();
      var bb = String(brandOf(b) || '').trim();
      var cmp;
      if (!ba && bb) cmp = 1;
      else if (ba && !bb) cmp = -1;
      else cmp = compareFa(ba, bb);
      if (cmp) return cmp;
      return compareFa(nameOf(a), nameOf(b));
    });
  }

  /* Product-form brand field → the DB.saveProduct() payload keys
     (brand_id / clear_brand, not the RPC's p_* names). Returns the payload
     directly when the choice is known, or { resolve: <name> } when the typed
     name still has to be looked up or created. */
  function brandPlan(opts) {
    opts = opts || {};
    var typed = String(opts.typed == null ? '' : opts.typed).trim();
    var currentId = opts.brand_id || null;
    if (!typed) {
      return currentId ? { brand_id: null, clear_brand: true }
                       : { brand_id: null, clear_brand: !!opts.isNew };
    }
    if (!opts.isNew && currentId && nameKey(typed) === nameKey(opts.brand_name)) {
      return { brand_id: currentId, clear_brand: false };
    }
    return { resolve: typed };
  }

  var Brands = {
    nameKey: nameKey,
    displayName: displayName,
    itemText: itemText,
    itemLabel: itemLabel,
    stripBrand: stripBrand,
    suggestSplit: suggestSplit,
    brandPlan: brandPlan,
    compareFa: compareFa,
    sortByBrandThenName: sortByBrandThenName
  };

  root.Brands = Brands;
  if (typeof module !== 'undefined' && module.exports) module.exports = Brands;
})(typeof window !== 'undefined' ? window : globalThis);