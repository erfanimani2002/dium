/* shop-image.js — compress a receipt photo in the browser before upload, so a
   phone snapshot stays under the 3 MB bucket limit. No dependencies; canvas +
   FileReader only. The Edge Function re-checks the bytes. */
(function (root, doc) {
  'use strict';

  var MAX_BYTES = 3 * 1024 * 1024;

  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = root.URL.createObjectURL(file);
      var img = new root.Image();
      img.onload = function () { resolve({ img: img, url: url }); };
      img.onerror = function () { root.URL.revokeObjectURL(url); reject(new Error('bad image')); };
      img.src = url;
    });
  }

  function toBlob(canvas, type, quality) {
    return new Promise(function (resolve) {
      canvas.toBlob(function (blob) { resolve(blob); }, type, quality);
    });
  }

  /* Downscale to maxDim then try a few JPEG qualities until it fits maxBytes. */
  function compress(file, maxDim, maxBytes) {
    maxDim = maxDim || 1600;
    maxBytes = maxBytes || MAX_BYTES;
    return loadImage(file).then(function (r) {
      var scale = Math.min(1, maxDim / Math.max(r.img.width || 1, r.img.height || 1));
      var w = Math.max(1, Math.round((r.img.width || 1) * scale));
      var h = Math.max(1, Math.round((r.img.height || 1) * scale));
      var canvas = doc.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(r.img, 0, 0, w, h);
      root.URL.revokeObjectURL(r.url);
      var qualities = [0.82, 0.7, 0.6, 0.5, 0.4];
      var i = 0;
      function attempt() {
        return toBlob(canvas, 'image/jpeg', qualities[i]).then(function (blob) {
          if (!blob) throw new Error('encode failed');
          if (blob.size <= maxBytes || i === qualities.length - 1) return blob;
          i += 1;
          return attempt();
        });
      }
      return attempt();
    });
  }

  function toBase64(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new root.FileReader();
      fr.onload = function () {
        var s = String(fr.result || '');
        resolve(s.slice(s.indexOf(',') + 1));
      };
      fr.onerror = function () { reject(new Error('read failed')); };
      fr.readAsDataURL(blob);
    });
  }

  root.ShopImage = { compress: compress, toBase64: toBase64, MAX_BYTES: MAX_BYTES };
})(window, document);
