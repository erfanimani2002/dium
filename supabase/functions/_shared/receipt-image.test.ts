// receipt-image.test.ts — the guest receipt image decoder.
// Run with: deno test supabase/functions/_shared/

import {
  decodeBase64Image,
  extensionFor,
  MAX_RECEIPT_BYTES,
  sniffImageType,
} from './receipt-image.ts';

function eq<T>(actual: T, expected: T, label: string) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${label}: got ${a}, expected ${b}`);
}

function throws(fn: () => unknown, label: string) {
  try {
    fn();
  } catch {
    return;
  }
  throw new Error(`${label}: expected a throw`);
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
]);

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

Deno.test('sniffImageType reads the magic bytes', () => {
  eq(sniffImageType(JPEG), 'image/jpeg', 'jpeg');
  eq(sniffImageType(PNG), 'image/png', 'png');
  eq(sniffImageType(WEBP), 'image/webp', 'webp');
  eq(sniffImageType(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])), null, 'unknown');
  eq(sniffImageType(new Uint8Array(0)), null, 'empty');
});

Deno.test('extensionFor maps the three types', () => {
  eq(extensionFor('image/jpeg'), 'jpg', 'jpeg');
  eq(extensionFor('image/png'), 'png', 'png');
  eq(extensionFor('image/webp'), 'webp', 'webp');
});

Deno.test('decodeBase64Image handles a bare base64 string', () => {
  const out = decodeBase64Image(b64(JPEG));
  eq(Array.from(out.slice(0, 3)), [0xff, 0xd8, 0xff], 'decoded jpeg prefix');
});

Deno.test('decodeBase64Image strips a data URL prefix', () => {
  const out = decodeBase64Image('data:image/jpeg;base64,' + b64(PNG));
  eq(sniffImageType(out), 'image/png', 'png detected after the prefix');
});

Deno.test('decodeBase64Image rejects empty and non-base64 input', () => {
  throws(() => decodeBase64Image(''), 'empty');
  throws(() => decodeBase64Image('   '), 'blank');
  throws(() => decodeBase64Image('not base64 !!!'), 'invalid');
});

Deno.test('decodeBase64Image enforces the size cap', () => {
  const big = new Uint8Array(MAX_RECEIPT_BYTES + 1);
  throws(() => decodeBase64Image(b64(big), MAX_RECEIPT_BYTES), 'over the cap');
  eq(decodeBase64Image(b64(big), MAX_RECEIPT_BYTES + 8).length, big.length, 'under a larger cap');
});
