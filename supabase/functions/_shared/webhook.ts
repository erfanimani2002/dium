// The `telegram-webhook` message logic, split out of index.ts so the smoke
// test can drive it with an in-memory Admin stub (no network, no Supabase).
//
//   /start <token>  -> link the chat to the app user that created the token
//   /start          -> tell the user how to link from inside the app
//   /stop           -> stop notifications for this chat
//   /help           -> short help
//   anything else   -> ignored; an unlinked chat never learns any data

import { sendMessage } from './telegram.ts';

/** The service-role Supabase client is untyped on purpose (see supabase.ts). */
// deno-lint-ignore no-explicit-any
export type Admin = any;

export type Update = {
  message?: { chat?: { id?: number | string }; text?: string };
};

export const MSG_LINKED = '✅ اتصال برقرار شد. از این پس اعلان‌ها و فاکتورها اینجا می‌آید.';
export const MSG_NOT_LINKED =
  'برای اتصال، از داخل اپ، بخش تنظیمات، دکمه «اتصال تلگرام» را بزنید.';
export const MSG_STOPPED = 'اعلان‌ها متوقف شد.';
export const MSG_HELP =
  'دستورات:\n' +
  '/start — اتصال حساب به اپ دیوم منیجر\n' +
  '/stop — توقف اعلان‌ها\n' +
  '/help — همین راهنما';

/** Handle one Telegram update. Never throws for an ignored update. */
export async function handleUpdate(admin: Admin, update: Update): Promise<void> {
  const message = update.message;
  const chatId = Number(message?.chat?.id ?? 0);
  const text = typeof message?.text === 'string' ? message.text.trim() : '';
  if (!chatId || !text) return; // stickers, photos, edits: ignore
  await handleMessage(admin, chatId, text);
}

export async function handleMessage(admin: Admin, chatId: number, text: string): Promise<void> {
  const parts = text.split(/\s+/);
  // "/start@MyBot token" and "/start token" are the same command
  const command = (parts[0] ?? '').split('@')[0].toLowerCase();
  const arg = parts.slice(1).join(' ').trim();

  if (command === '/start') await handleStart(admin, chatId, arg);
  else if (command === '/stop') await handleStop(admin, chatId);
  else if (command === '/help') await sendMessage(chatId, MSG_HELP);
  // anything else: ignore, never reveal data to an unlinked chat
}

/* ------------------------------------------------------------------ /start */
async function handleStart(admin: Admin, chatId: number, token: string): Promise<void> {
  if (!token) {
    await sendMessage(chatId, MSG_NOT_LINKED);
    return;
  }

  const { data: link, error } = await admin
    .from('telegram_links')
    .select('token, user_id, expires_at, used')
    .eq('token', token)
    .maybeSingle();
  if (error) throw new Error(`telegram_links: ${error.message}`);

  const fresh = link && !link.used && new Date(link.expires_at).getTime() > Date.now();
  if (!fresh) {
    await sendMessage(chatId, MSG_NOT_LINKED);
    return;
  }

  // one Telegram chat can only belong to one app user: the newest token wins
  const { error: dropError } = await admin
    .from('telegram_chats')
    .delete()
    .eq('chat_id', chatId)
    .neq('user_id', link.user_id);
  if (dropError) throw new Error(`telegram_chats: ${dropError.message}`);

  const { error: upsertError } = await admin.from('telegram_chats').upsert(
    { user_id: link.user_id, chat_id: chatId, connected_at: new Date().toISOString(), active: true },
    { onConflict: 'user_id' },
  );
  if (upsertError) throw new Error(`telegram_chats: ${upsertError.message}`);

  const { error: usedError } = await admin
    .from('telegram_links')
    .update({ used: true })
    .eq('token', token);
  if (usedError) throw new Error(`telegram_links: ${usedError.message}`);

  await sendMessage(chatId, MSG_LINKED);
}

/* ------------------------------------------------------------------- /stop */
async function handleStop(admin: Admin, chatId: number): Promise<void> {
  const { error } = await admin
    .from('telegram_chats')
    .update({ active: false })
    .eq('chat_id', chatId)
    .eq('active', true);
  if (error) throw new Error(`telegram_chats: ${error.message}`);
  await sendMessage(chatId, MSG_STOPPED);
}
