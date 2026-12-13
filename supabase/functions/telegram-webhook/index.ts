// Edge Function `telegram-webhook` — section 9.4.
//
//   POST /functions/v1/telegram-webhook   (--no-verify-jwt: Telegram calls us,
//   authentication is the secret header the platform configured)
//
// The message logic lives in ../_shared/webhook.ts so the smoke test can drive
// it without a database.

import { createAdminClient, type Admin } from '../_shared/supabase.ts';
import { handleUpdate, type Update } from '../_shared/webhook.ts';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

Deno.serve(async (req) => {
  const secret = Deno.env.get('TELEGRAM_WEBHOOK_SECRET');
  const given = req.headers.get('X-Telegram-Bot-Api-Secret-Token');
  if (!secret || given !== secret) return json({ error: 'unauthorized' }, 401);

  let update: Update;
  try {
    update = await req.json();
  } catch {
    return json({ ok: true });
  }

  let admin: Admin;
  try {
    admin = createAdminClient();
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }

  try {
    await handleUpdate(admin, update);
    return json({ ok: true });
  } catch (e) {
    // a transient failure must not be swallowed: Telegram retries a 5xx
    console.error(`telegram-webhook: ${e instanceof Error ? e.message : String(e)}`);
    return json({ error: 'internal' }, 500);
  }
});
