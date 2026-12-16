// receipt-image.ts — decode and type-check a guest's receipt image.
//
// The image arrives as base64 in the `storefront-receipt` request body. We never
// trust the client's declared content type: the magic bytes decide. The bucket
// limit is 3 MB, so anything larger is rejected before it reaches storage.

export const MAX_RECEIPT_BYTES = 3 * 1024 * 1024;

export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp';

export function sniffImageType(bytes: Uint8Array): ImageType | null {
  // JPEG: FF D8 FF
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e &&
    bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WEBP: "RIFF" .... "WEBP"
  if (
    bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 &&
    bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function extensionFor(type: ImageType): string {
  return type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
}

/**
 * A data URL or a bare base64 string -> bytes. Throws on an empty body, a
 * non-base64 string or anything over `maxBytes` (checked before and after the
 * decode so a huge body never allocates).
 */
export function decodeBase64Image(input: string, maxBytes: number = MAX_RECEIPT_BYTES): Uint8Array {
  const s = String(input ?? '').trim();
  const comma = s.indexOf(',');
  const raw = s.startsWith('data:') && comma >= 0 ? s.slice(comma + 1) : s;
  const clean = raw.replace(/\s+/g, '');
  if (clean.length === 0) throw new Error('empty image');
  if (!/^[A-Za-z0-9+/=]+$/.test(clean)) throw new Error('invalid base64');
  // 4 base64 chars encode 3 bytes
  if (Math.floor((clean.length * 3) / 4) > maxBytes + 3) throw new Error('image too large');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (bytes.length === 0) throw new Error('empty image');
  if (bytes.length > maxBytes) throw new Error('image too large');
  return bytes;
}
