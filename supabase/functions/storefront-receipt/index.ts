// Edge Function `storefront-receipt` — Phase 4b (guest, --no-verify-jwt).
//
//   POST /functions/v1/storefront-receipt
//   body { code, phone, image }   // image = base64 or a data URL
//
// A guest has no storage write, so the image is uploaded here with the service
// role. The order is validated through the public RPCs (code + phone), the
// bytes are type-checked by magic number, then storefront_submit_receipt records
// the path. A failed submit removes the orphan object.
//
// CORS: the storefront calls this from a different origin. Supabase does not add
// CORS to a function's own responses, so this handler answers OPTIONS and sets
// the headers itself.

import { createAdminClient, type Admin } from '../_shared/supabase.ts';
import {
  decodeBase64Image,
  extensionFor,
  sniffImageType,
} from '../_shared/receipt-image.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Max-Age': '86400',
};
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', ...CORS };
// a base64 body carries ~4/3 of the decoded size; reject clearly-oversized bodies early
const MAX_BODY_BYTES = 4 * 1024 * 1024 + 65536;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared && declared > MAX_BODY_BYTES) {
    return json({ ok: false, status: 'receipt_file', message: 'حجم تصویر بیش از حد مجاز است' }, 413);
  }

  let body: { code?: string; phone?: string; image?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad request' }, 400);
  }
  const code = String(body?.code ?? '').trim().toUpperCase();
  const phone = String(body?.phone ?? '').trim();
  const image = typeof body?.image === 'string' ? body.image : '';
  if (!code || !phone || !image) return json({ error: 'bad request' }, 400);

  let bytes: Uint8Array;
  try {
    bytes = decodeBase64Image(image);
  } catch {
    return json({ ok: false, status: 'receipt_file', message: 'تصویر نامعتبر یا بیش از ۳ مگابایت است' }, 400);
  }
  const type = sniffImageType(bytes);
  if (!type) {
    return json({ ok: false, status: 'receipt_file', message: 'فقط تصویر JPG، PNG یا WEBP' }, 400);
  }

  let admin: Admin;
  try {
    admin = createAdminClient();
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }

  // validate the order through the same public RPC the page uses
  const { data: summary, error: sumErr } = await admin.rpc('storefront_order_summary', {
    p_code: code,
    p_phone: phone,
  });
  if (sumErr) return json({ error: sumErr.message }, 500);
  if (!summary || !summary.ok) return json({ ok: false, status: summary?.status ?? 'not_found' }, 200);
  if (summary.payment_status !== 'unpaid' && summary.payment_status !== 'rejected') {
    return json({ ok: false, status: summary.payment_status }, 200);
  }

  const path = `${code}/${crypto.randomUUID()}.${extensionFor(type)}`;
  const { error: upErr } = await admin.storage
    .from('order-receipts')
    .upload(path, bytes, { contentType: type, upsert: false });
  if (upErr) return json({ error: 'upload failed' }, 500);

  const { data: submitted, error: subErr } = await admin.rpc('storefront_submit_receipt', {
    p_code: code,
    p_phone: phone,
    p_kind: 'image',
    p_text: '',
    p_path: path,
  });
  if (subErr || !submitted || !submitted.ok) {
    // the order changed (cancelled / already pending): drop the orphan upload
    await admin.storage.from('order-receipts').remove([path]);
    return json(submitted ?? { ok: false, status: 'error' }, 200);
  }
  return json({ ok: true, status: submitted.status ?? 'awaiting_review' }, 200);
});
