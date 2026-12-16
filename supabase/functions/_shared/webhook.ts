// The `telegram-webhook` message logic, split out of index.ts so the smoke
// test can drive it with an in-memory Admin stub (no network, no Supabase).
//
//   /start <token>  -> link the chat to the app user that created the token
//   /start          -> tell the user how to link from inside the app
//   /stop           -> stop notifications for this chat
//   /help           -> short help
//   anything else   -> ignored; an unlinked chat never learns any data

import { answerCallbackQuery, clearInlineKeyboard, sendMessage } from './telegram.ts';
import { parseReceiptCallback } from './format.ts';

/** The service-role Supabase client is untyped on purpose (see supabase.ts). */
// deno-lint-ignore no-explicit-any
export type Admin = any;

export type Update = {
  message?: { chat?: { id?: number | string }; text?: string };
  callback_query?: {
    id: string;
    data?: string;
    message?: { message_id?: number; chat?: { id?: number | string } };
  };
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
export const MSG_RECEIPT_OK = '✅ پرداخت تأیید شد.';
export const MSG_RECEIPT_NO = '❌ رسید رد شد.';
export const MSG_RECEIPT_DENIED = 'این حساب اجازه انجام این کار را ندارد.';
export const RECEIPT_REJECT_REASON = 'رسید توسط فروشنده رد شد؛ لطفاً تصویر واضح‌تری بفرستید.';

/** Handle one Telegram update. Never throws for an ignored update. */
export async function handleUpdate(admin: Admin, update: Update): Promise<void> {
  if (update.callback_query) {
    await handleCallback(admin, update.callback_query);
    return;
  }
  const message = update.message;
  const chatId = Number(message?.chat?.id ?? 0);
  const text = typeof message?.text === 'string' ? message.text.trim() : '';
  if (!chatId || !text) return; // stickers, photos, edits: ignore
  await handleMessage(admin, chatId, text);
}

/* ------------------------------------------------- receipt approve/reject */
async function handleCallback(
  admin: Admin,
  cq: NonNullable<Update['callback_query']>,
): Promise<void> {
  const chatId = Number(cq.message?.chat?.id ?? 0);
  const messageId = Number(cq.message?.message_id ?? 0);
  const parsed = parseReceiptCallback(cq.data);
  if (!parsed) {
    await answerCallbackQuery(cq.id);
    return;
  }

  // only a linked member may review a receipt
  const { data: chat, error } = await admin
    .from('telegram_chats')
    .select('user_id')
    .eq('chat_id', chatId)
    .eq('active', true)
    .maybeSingle();
  if (error) {
    await answerCallbackQuery(cq.id, 'خطا در بررسی درخواست', true);
    return;
  }
  if (!chat) {
    await answerCallbackQuery(cq.id, MSG_RECEIPT_DENIED, true);
    return;
  }
  const { data: profile } = await admin
    .from('profiles')
    .select('user_id')
    .eq('user_id', chat.user_id)
    .maybeSingle();
  if (!profile) {
    await answerCallbackQuery(cq.id, MSG_RECEIPT_DENIED, true);
    return;
  }

  const { error: reviewError } = await admin.rpc('review_receipt_internal', {
    p_order_id: parsed.orderId,
    p_approve: parsed.approve,
    p_reason: parsed.approve ? '' : RECEIPT_REJECT_REASON,
    p_actor: chat.user_id,
  });
  if (reviewError) {
    await answerCallbackQuery(cq.id, String(reviewError.message).slice(0, 180), true);
    return;
  }

  // the buttons are gone either way, so the receipt can never be reviewed twice
  if (messageId) {
    try {
      await clearInlineKeyboard(chatId, messageId);
    } catch { /* the message may be too old to edit */ }
  }
  await answerCallbackQuery(cq.id, parsed.approve ? MSG_RECEIPT_OK : MSG_RECEIPT_NO);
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
