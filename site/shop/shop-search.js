/* shop-search.js — Phase 12: live product suggestions under the header search.
   Typing in #shop-search debounces a storefront_search_suggest call, renders
   matching products (thumbnail, highlighted name, brand, price/discount) plus a
   «مشاهدهٔ همهٔ نتایج» row, and supports arrow keys, Enter, Escape, touch and
   screen readers (combobox/listbox pattern). Pure helpers are exported for
   tests. No dependencies. */
(function (root, doc) {
  'use strict';

  var MIN_CHARS = 2;
  var MAX_ITEMS = 8;
  var DEBOUNCE_MS = 200;
  var CACHE_MAX = 24;
  var OPTION_PREFIX = 'shop-suggest-opt-';

  /* One-to-one character fold (length preserved) so highlight offsets map
     straight back to the original text. Mirrors the SQL search_fold for the
     variants that matter in Persian/Arabic input. */
  var FOLD_MAP = {
    'ي': 'ی', 'ى': 'ی', 'ك': 'ک', 'ۀ': 'ه', 'ة': 'ه',
    'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ؤ': 'و', 'ئ': 'ی',
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
    '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9'
  };
  var FOLD_RE = /[يىكۀةأإآؤئ٠-٩۰-۹]/g;

  function esc(value) {
    if (root.ShopUI && root.ShopUI.esc) return root.ShopUI.esc(value);
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function t(key, fallback) {
    return root.ShopI18n && root.ShopI18n.t ? root.ShopI18n.t(key, fallback) : fallback;
  }
  function fa(n) {
    return root.ShopUI && root.ShopUI.fa ? root.ShopUI.fa(n) : String(n);
  }
  function icon(name) {
    return root.ShopIcons && root.ShopIcons.svg ? root.ShopIcons.svg(name) : '';
  }
  function photoUrl(path) {
    return root.ShopDB && root.ShopDB.photoUrl ? root.ShopDB.photoUrl(path) : path;
  }

  function fold(value) {
    return String(value == null ? '' : value).replace(FOLD_RE, function (ch) {
      return FOLD_MAP[ch] || ch;
    }).toLowerCase();
  }
  function normalizeQuery(value) {
    return fold(value).replace(/\s+/g, ' ').trim();
  }
  function tokensOf(query) {
    var norm = normalizeQuery(query);
    return norm ? norm.split(' ') : [];
  }

  function findRange(folded, needle) {
    if (!needle) return null;
    var at = folded.indexOf(needle);
    return at < 0 ? null : [at, at + needle.length];
  }

  /* Character ranges [start, end) in `text` that match the query tokens.
     Exact token hits win; if a token has a typo (e.g. «کرن» for «کرم») the
     longest matching prefix (>= 2 chars) is highlighted instead. */
  function highlightRanges(text, query) {
    var folded = fold(text);
    var tokens = tokensOf(query);
    var ranges = [];
    tokens.forEach(function (tok) {
      var found = findRange(folded, tok);
      if (!found && tok.length > 2) {
        for (var len = tok.length - 1; len >= 2 && !found; len--) {
          found = findRange(folded, tok.slice(0, len));
        }
      }
      if (found) ranges.push(found);
    });
    ranges.sort(function (a, b) { return a[0] - b[0] || b[1] - a[1]; });
    var merged = [];
    ranges.forEach(function (r) {
      var last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else merged.push([r[0], r[1]]);
    });
    return merged;
  }

  /* Escaped text with <mark> around the matched parts. */
  function highlight(text, query) {
    var raw = String(text == null ? '' : text);
    var ranges = highlightRanges(raw, query);
    if (!ranges.length) return esc(raw);
    var out = '';
    var cursor = 0;
    ranges.forEach(function (r) {
      out += esc(raw.slice(cursor, r[0]));
      out += '<mark>' + esc(raw.slice(r[0], r[1])) + '</mark>';
      cursor = r[1];
    });
    out += esc(raw.slice(cursor));
    return out;
  }

  function itemMarkup(item, query, index) {
    var disc = root.ShopUI && root.ShopUI.discountPct ? root.ShopUI.discountPct(item) : 0;
    var price = root.ShopUI && root.ShopUI.price ? root.ShopUI.price(item.price) : String(item.price);
    var was = item.compare_at && Number(item.compare_at) > Number(item.price)
      ? '<s class="shop-suggest__was">' + esc(root.ShopUI && root.ShopUI.price ? root.ShopUI.price(item.compare_at) : item.compare_at) + '</s>'
      : '';
    var off = disc > 0 ? '<span class="shop-suggest__off">٪' + esc(fa(disc)) + '</span>' : '';
    var stock = item.available === false
      ? '<span class="shop-suggest__stock">' + esc(t('unavailable', 'ناموجود')) + '</span>' : '';
    var brand = item.brand
      ? '<span class="shop-suggest__brand">' + highlight(item.brand, query) + '</span>' : '';
    var photo = item.image ? photoUrl(item.image) : '';
    var thumb = photo
      ? '<img src="' + esc(photo) + '" alt="" width="44" height="44" loading="lazy" decoding="async">'
      : '<span class="shop-suggest__ph" aria-hidden="true">' + icon('grid') + '</span>';
    var slug = String(item.slug == null ? '' : item.slug);
    return '<a class="shop-suggest__item" role="option" id="' + OPTION_PREFIX + index + '"' +
      ' data-suggest-item data-index="' + index + '"' +
      ' href="/product/' + encodeURIComponent(slug) + '">' +
      '<span class="shop-suggest__thumb" aria-hidden="true">' + thumb + '</span>' +
      '<span class="shop-suggest__body">' +
        '<span class="shop-suggest__name">' + highlight(item.name, query) + '</span>' +
        '<span class="shop-suggest__meta">' + brand + stock + '</span>' +
        '<span class="shop-suggest__pricing">' +
          '<span class="shop-suggest__price">' + esc(price) + '</span>' + was + off +
        '</span>' +
      '</span>' +
    '</a>';
  }

  /* Result → dropdown HTML. Always includes the «مشاهدهٔ همهٔ نتایج» link when
     there is at least one suggestion, and a clear empty state otherwise. */
  function markup(result, query) {
    var items = (result && result.items) || [];
    var q = String(query == null ? (result && result.query) || '' : query).trim();
    if (!items.length) {
      return '<div class="shop-suggest__empty" role="status">' +
        '<span class="shop-suggest__empty-icon" aria-hidden="true">' + icon('search') + '</span>' +
        '<p class="shop-suggest__empty-title">' + esc(t('searchEmpty', 'نتیجه‌ای پیدا نشد')) + '</p>' +
        '<p class="shop-suggest__empty-hint">' + esc(t('searchEmptyHint', 'عبارت دیگری را امتحان کنید.')) + '</p>' +
      '</div>';
    }
    var total = Number(result && result.total) || items.length;
    var shown = items.slice(0, MAX_ITEMS);
    var list = shown.map(function (item, i) { return itemMarkup(item, q, i); }).join('');
    var count = total > shown.length
      ? '<span class="shop-suggest__all-count">' + esc(fa(total)) + '</span>' : '';
    var all = '<a class="shop-suggest__all" role="option" id="' + OPTION_PREFIX + shown.length + '"' +
      ' data-suggest-all href="/shop?q=' + encodeURIComponent(q) + '">' +
      '<span>' + esc(t('searchAll', 'مشاهدهٔ همهٔ نتایج')) + '</span>' + count +
    '</a>';
    return list + all;
  }

  function statusMarkup(kind) {
    if (kind === 'loading') {
      return '<div class="shop-suggest__status" role="status">' +
        '<span class="shop-suggest__spinner" aria-hidden="true"></span>' +
        esc(t('searchLoading', 'در حال جست‌وجو…')) +
      '</div>';
    }
    return '<div class="shop-suggest__status" role="status">' +
      esc(t('searchError', 'جست‌وجو ناموفق بود. دوباره تلاش کنید.')) +
    '</div>';
  }

  function attach(options) {
    options = options || {};
    var form = options.form || doc.querySelector('#shop-search');
    if (!form) return null;
    if (form.getAttribute('data-suggest-ready') === '1') return null;
    var input = options.input || form.querySelector('input[name="q"]');
    var box = options.box || doc.querySelector('#shop-suggest');
    if (!input || !box) return null;
    form.setAttribute('data-suggest-ready', '1');

    var boxId = box.id || 'shop-suggest';
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', boxId);
    input.setAttribute('aria-haspopup', 'listbox');
    box.setAttribute('role', 'listbox');
    box.setAttribute('aria-label', t('searchSuggestLabel', 'پیشنهادهای جست‌وجو'));

    var live = null;
    if (doc.createElement) {
      live = doc.createElement('span');
      live.className = 'shop-suggest__sr';
      live.setAttribute('aria-live', 'polite');
      live.setAttribute('role', 'status');
      if (form.appendChild) form.appendChild(live);
    }

    var seq = 0;
    var timer = null;
    var open = false;
    var active = -1;
    var cache = {};
    var cacheKeys = [];

    function cacheGet(key) {
      return Object.prototype.hasOwnProperty.call(cache, key) ? cache[key] : null;
    }
    function cachePut(key, value) {
      if (!cacheGet(key)) {
        cacheKeys.push(key);
        if (cacheKeys.length > CACHE_MAX) delete cache[cacheKeys.shift()];
      }
      cache[key] = value;
    }

    function options() {
      if (!box.querySelectorAll) return [];
      return Array.prototype.slice.call(box.querySelectorAll('[data-suggest-item],[data-suggest-all]'));
    }

    function announce(result, query) {
      if (!live) return;
      var items = (result && result.items) || [];
      if (!items.length) {
        live.textContent = t('searchEmpty', 'نتیجه‌ای پیدا نشد') + ' — ' + t('searchEmptyHint', 'عبارت دیگری را امتحان کنید.');
      } else {
        var total = Number(result && result.total) || items.length;
        live.textContent = fa(total) + ' ' + t('searchResults', 'نتیجه') + ' — ' +
          t('searchAll', 'مشاهدهٔ همهٔ نتایج');
      }
    }

    function close() {
      if (!open && box.hidden) return;
      open = false;
      active = -1;
      box.hidden = true;
      box.innerHTML = '';
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }

    function show(html) {
      box.innerHTML = html;
      box.hidden = false;
      open = true;
      active = -1;
      input.setAttribute('aria-expanded', 'true');
      input.removeAttribute('aria-activedescendant');
    }

    function setActive(idx) {
      var list = options();
      if (!list.length) return;
      if (idx < 0) idx = list.length - 1;
      if (idx >= list.length) idx = 0;
      list.forEach(function (el, i) {
        var on = i === idx;
        if (el.classList) el.classList.toggle('is-active', on);
        if (on) el.setAttribute('aria-selected', 'true');
        else el.removeAttribute('aria-selected');
      });
      active = idx;
      var current = list[idx];
      input.setAttribute('aria-activedescendant', current.id || '');
      if (current.scrollIntoView) current.scrollIntoView({ block: 'nearest' });
    }

    function choose(el) {
      if (!el) return;
      var href = el.getAttribute('href') || '';
      if (el.hasAttribute('data-suggest-item')) {
        var nameEl = el.querySelector ? el.querySelector('.shop-suggest__name') : null;
        if (nameEl) input.value = String(nameEl.textContent || '').trim();
      }
      close();
      if (href) root.location.href = href;
    }

    function fetchSuggestions(raw) {
      var key = normalizeQuery(raw);
      var my = ++seq;
      show(statusMarkup('loading'));
      if (!root.ShopDB || !root.ShopDB.suggest) {
        show(statusMarkup('error'));
        return;
      }
      root.ShopDB.suggest(String(raw).trim(), MAX_ITEMS).then(function (result) {
        if (my !== seq) return;
        cachePut(key, result);
        show(markup(result, raw));
        announce(result, raw);
      }).catch(function () {
        if (my !== seq) return;
        show(statusMarkup('error'));
        if (live) live.textContent = t('searchError', 'جست‌وجو ناموفق بود. دوباره تلاش کنید.');
      });
    }

    function onInput() {
      var raw = String(input.value || '');
      var key = normalizeQuery(raw);
      if (timer) { clearTimeout(timer); timer = null; }
      if (key.length < MIN_CHARS) { close(); return; }
      var hit = cacheGet(key);
      if (hit) { show(markup(hit, raw)); return; }
      timer = setTimeout(function () {
        timer = null;
        var now = normalizeQuery(input.value);
        if (now.length < MIN_CHARS) { close(); return; }
        var cached = cacheGet(now);
        if (cached) { show(markup(cached, input.value)); return; }
        fetchSuggestions(input.value);
      }, DEBOUNCE_MS);
    }

    function onKeydown(e) {
      var key = e.key;
      if (key === 'ArrowDown') {
        e.preventDefault();
        if (!open) { onInput(); return; }
        setActive(active + 1);
      } else if (key === 'ArrowUp') {
        e.preventDefault();
        if (!open) return;
        setActive(active - 1);
      } else if (key === 'Enter') {
        if (!open) return;
        var list = options();
        if (active >= 0 && list[active]) {
          e.preventDefault();
          choose(list[active]);
        }
      } else if (key === 'Escape') {
        if (open) {
          e.preventDefault();
          if (e.stopPropagation) e.stopPropagation();
          close();
        } else if (input.value) {
          input.value = '';
        }
      } else if (key === 'Tab') {
        close();
      }
    }

    input.addEventListener('input', onInput);
    input.addEventListener('keydown', onKeydown);
    input.addEventListener('focus', function () {
      var key = normalizeQuery(input.value);
      if (key.length >= MIN_CHARS) {
        var hit = cacheGet(key);
        if (hit) show(markup(hit, input.value));
      }
    });
    form.addEventListener('submit', close);

    if (box.addEventListener) {
      box.addEventListener('mousedown', function (e) {
        var target = e.target;
        var el = target && target.closest ? target.closest('[data-suggest-item],[data-suggest-all]') : null;
        if (el && e.preventDefault) e.preventDefault();
      });
      box.addEventListener('click', function (e) {
        var target = e.target;
        var el = target && target.closest ? target.closest('[data-suggest-item],[data-suggest-all]') : null;
        if (!el) return;
        if (e.preventDefault) e.preventDefault();
        choose(el);
      });
      box.addEventListener('mouseover', function (e) {
        var target = e.target;
        var el = target && target.closest ? target.closest('[data-suggest-item],[data-suggest-all]') : null;
        if (!el) return;
        var list = options();
        var idx = list.indexOf(el);
        if (idx >= 0 && idx !== active) setActive(idx);
      });
    }
    doc.addEventListener('click', function (e) {
      if (form.contains && form.contains(e.target)) return;
      close();
    });

    return {
      close: close,
      isOpen: function () { return open; },
      activeIndex: function () { return active; },
      options: options,
      choose: choose
    };
  }

  root.ShopSearch = {
    attach: attach,
    markup: markup,
    highlight: highlight,
    highlightRanges: highlightRanges,
    fold: fold,
    normalizeQuery: normalizeQuery,
    tokensOf: tokensOf,
    statusMarkup: statusMarkup,
    MIN_CHARS: MIN_CHARS,
    MAX_ITEMS: MAX_ITEMS,
    DEBOUNCE_MS: DEBOUNCE_MS
  };
})(window, document);
