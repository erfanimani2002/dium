/* shop-backorder.js — pure pre-order notice helpers shared by checkout and
   the storefront order view. Server RPCs only expose per-line backorder
   quantities (never the phantom/real split). */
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
  function lineText(item) {
    return fa(Number(item && item.backorder_qty) || 0) + ' عدد از «' + labelFor(item) + '»';
  }

  function build(affected) {
    var list = (Array.isArray(affected) ? affected : []).filter(function (x) {
      return x && Number(x.backorder_qty) > 0;
    }).map(function (x) {
      return {
        product_id: x.product_id || null,
        variant_id: x.variant_id || null,
        name: x.name || '',
        brand: x.brand || '',
        variant_name: x.variant_name || '',
        qty: x.qty == null ? null : Number(x.qty),
        backorder_qty: Number(x.backorder_qty)
      };
    });
    if (!list.length) return null;
    var singular = list.length === 1;
    return {
      count: list.length,
      totalQty: list.reduce(function (n, x) { return n + x.backorder_qty; }, 0),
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
      if (!r || Number(r.backorder_qty) <= 0) return;
      var pid = String(r.product_id || '');
      var vid = r.variant_id == null ? null : String(r.variant_id);
      var match = lines.filter(function (l) {
        return String(l.product_id || '') === pid &&
          (l.variant_id == null ? null : String(l.variant_id)) === vid;
      })[0];
      if (!match) return;
      found.push({
        product_id: match.product_id,
        variant_id: match.variant_id || null,
        name: match.name || '',
        brand: match.brand || '',
        variant_name: match.variant_name || '',
        qty: Number(match.qty) || null,
        backorder_qty: Number(r.backorder_qty) || 0
      });
    });
    return build(found);
  }

  function forOrderItems(items) {
    var list = (Array.isArray(items) ? items : []).filter(function (i) {
      return Number(i && i.backorder_qty) > 0;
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
    labelFor: labelFor
  };
})(window);
