/* shop-backorder.js — pure pre-order notice helpers shared by checkout and
   the storefront order view. Server RPCs only expose a boolean backorder
   flag per line (never inventory counts or phantom/real splits); the notice
   only ever repeats the customer's own ordered quantity. */
(function (root) {
  'use strict';

  var SINGLE_MESSAGE = 'این محصول در حال حاضر در انبار موجود نیست و برای تأمین آن تا ۲ روز کاری به زمان ارسال اضافه می‌شود.';
  var PLURAL_MESSAGE = 'برخی از اقلام سفارش شما در حال حاضر در انبار موجود نیست و برای تأمین آنها تا ۲ روز کاری به زمان ارسال اضافه می‌شود.';
  var ALOPEYK_NOTE = 'با انتخاب الوپیک، ارسال امروز ممکن است به دلیل تأمین کالای پیش‌فروش با تأخیر انجام شود.';

  function fa(v) {
    if (root.ShopI18n && typeof root.ShopI18n.faNum === 'function') return root.ShopI18n.faNum(v);
    return String(v == null ? '' : v);
  }
  function esc(s) {
    if (root.ShopUI && typeof root.ShopUI.esc === 'function') return root.ShopUI.esc(s);
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function labelFor(item) {
    var label = String(item && item.name || '');
    var brand = String(item && item.brand || '').trim();
    if (brand) label = (label + ' ' + brand).trim();
    var variant = String(item && item.variant_name || '').trim();
    if (variant) label += ' (' + variant + ')';
    return label;
  }

  /* A line is affected when the server says backorder === true. Pre-021
     payloads only include affected lines (without a boolean), so anything
     that is not explicitly false counts as affected. */
  function isBackorder(item) {
    if (!item) return false;
    if (item.backorder === true) return true;
    if (item.backorder === false) return false;
    var keys = Object.keys(item);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].indexOf('backorder') === 0 && Number(item[keys[i]]) > 0) return true;
    }
    return false;
  }

  function lineText(item) {
    var label = '«' + labelFor(item) + '»';
    var qty = Number(item && item.qty);
    if (isFinite(qty) && qty > 0) return fa(qty) + ' عدد از ' + label;
    return label;
  }

  function build(affected) {
    var list = (Array.isArray(affected) ? affected : []).filter(isBackorder).map(function (x) {
      var qty = Number(x.qty);
      return {
        product_id: x.product_id || null,
        variant_id: x.variant_id || null,
        name: x.name || '',
        brand: x.brand || '',
        variant_name: x.variant_name || '',
        qty: isFinite(qty) && qty > 0 ? qty : null,
        backorder: true
      };
    });
    if (!list.length) return null;
    var singular = list.length === 1;
    return {
      count: list.length,
      totalQty: list.reduce(function (n, x) { return n + (x.qty || 0); }, 0),
      singular: singular,
      lines: list.map(lineText),
      items: list,
      message: singular ? SINGLE_MESSAGE : PLURAL_MESSAGE
    };
  }

  function forCheck(items, result) {
    if (!Array.isArray(result) || !result.length) return null;
    var lines = Array.isArray(items) ? items : [];
    var found = [];
    result.forEach(function (r) {
      if (!r || r.backorder === false) return;
      var pid = String(r.product_id || '');
      var vid = r.variant_id == null ? null : String(r.variant_id);
      var match = lines.filter(function (l) {
        return String(l.product_id || '') === pid &&
          (l.variant_id == null ? null : String(l.variant_id)) === vid;
      })[0];
      if (!match) return;
      var qty = Number(match.qty);
      found.push({
        product_id: match.product_id,
        variant_id: match.variant_id || null,
        name: match.name || '',
        brand: match.brand || '',
        variant_name: match.variant_name || '',
        qty: isFinite(qty) && qty > 0 ? qty : null,
        backorder: true
      });
    });
    return build(found);
  }

  function forOrderItems(items) {
    var list = (Array.isArray(items) ? items : []).filter(isBackorder).map(function (i) {
      var qty = Number(i.qty);
      return {
        product_id: i.product_id || null,
        variant_id: i.variant_id || null,
        name: i.name || '',
        brand: i.brand || '',
        variant_name: i.variant_name || '',
        qty: isFinite(qty) && qty > 0 ? qty : null,
        backorder: true
      };
    });
    return build(list);
  }

  function html(notice, opts) {
    if (!notice || !notice.lines || !notice.lines.length) return '';
    opts = opts || {};
    return '<div class="shop-backorder" role="status" data-backorder-notice>' +
      '<strong class="shop-backorder__title">اطلاعیه پیش‌فروش</strong>' +
      '<ul class="shop-backorder__items">' + notice.lines.map(function (line) {
        return '<li>' + esc(line) + '</li>';
      }).join('') + '</ul>' +
      '<p class="shop-backorder__message">' + esc(notice.message) + '</p>' +
      (opts.alopeykNote ? '<p class="shop-backorder__ship">' + esc(ALOPEYK_NOTE) + '</p>' : '') +
    '</div>';
  }

  root.ShopBackorder = {
    SINGLE_MESSAGE: SINGLE_MESSAGE,
    PLURAL_MESSAGE: PLURAL_MESSAGE,
    ALOPEYK_NOTE: ALOPEYK_NOTE,
    build: build,
    html: html,
    forCheck: forCheck,
    forOrderItems: forOrderItems,
    lineText: lineText,
    labelFor: labelFor,
    isBackorder: isBackorder
  };
})(window);
