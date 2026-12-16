// Minimal Telegram Bot API client: send, edit and delete messages, with the
// retry behaviour section 9.2 requires (429 -> wait retry_after, at most 3
// times). The API base can be pointed at a local mock for the smoke test.

const DEFAULT_API = 'https://api.telegram.org';
const MAX_RETRIES = 3;

/** Read lazily so importing this module never touches Deno.env. */
function apiBase(): string {
  return (Deno.env.get('TELEGRAM_API_BASE') ?? DEFAULT_API).replace(/\/+$/, '');
}

export type TgResult = {
  ok: boolean;
  result?: { message_id: number; [k: string]: unknown };
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
};

export class TelegramError extends Error {
  code: number;
  retryAfter?: number;
  constructor(message: string, code = 0, retryAfter?: number) {
    super(message);
    this.name = 'TelegramError';
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

function token(): string {
  // accept the legacy lowercase name too (case-sensitive env vars)
  const t = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? Deno.env.get('bot_token');
  if (!t) throw new TelegramError('TELEGRAM_BOT_TOKEN is not configured', 0);
  return t;
}

/** One call to the Bot API, retrying HTTP 429 with the server's retry_after. */
export async function callApi(method: string, payload: unknown): Promise<TgResult> {
  const url = `${apiBase()}/bot${token()}/${method}`;
  let lastError = new TelegramError(`${method} failed`, 0);
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      lastError = new TelegramError(`${method}: ${e instanceof Error ? e.message : String(e)}`);
      await sleep(500 * (attempt + 1));
      continue;
    }

    if (res.status === 429) {
      const body = (await res.json().catch(() => ({}))) as TgResult;
      const wait = body.parameters?.retry_after ?? 1;
      lastError = new TelegramError(`${method}: too many requests`, 429, wait);
      if (attempt < MAX_RETRIES) {
        await sleep(Math.min(wait, 30) * 1000);
        continue;
      }
      throw lastError;
    }

    const body = (await res.json().catch(() => ({ ok: false }))) as TgResult;
    if (res.ok && body.ok) return body;
    throw new TelegramError(
      `${method}: ${body.description ?? res.statusText}`,
      body.error_code ?? res.status,
      body.parameters?.retry_after,
    );
  }
  throw lastError;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export type InlineButton = { text: string; url?: string; callback_data?: string };

export async function sendMessage(
  chatId: number | string,
  text: string,
  buttons: InlineButton[] = [],
): Promise<number> {
  const out = await callApi('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(buttons.length ? { reply_markup: { inline_keyboard: [buttons] } } : {}),
  });
  return out.result?.message_id ?? 0;
}

/** Send a photo (Telegram fetches the URL) with an optional caption + buttons. */
export async function sendPhoto(
  chatId: number | string,
  photoUrl: string,
  caption = '',
  buttons: InlineButton[] = [],
): Promise<number> {
  const out = await callApi('sendPhoto', {
    chat_id: chatId,
    photo: photoUrl,
    ...(caption ? { caption, parse_mode: 'HTML' } : {}),
    ...(buttons.length ? { reply_markup: { inline_keyboard: [buttons] } } : {}),
  });
  return out.result?.message_id ?? 0;
}

/** Acknowledge a button press (clears the client's spinner; optional toast/alert). */
export async function answerCallbackQuery(
  callbackQueryId: string,
  text?: string,
  showAlert = false,
): Promise<void> {
  await callApi('answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    ...(text ? { text } : {}),
    ...(showAlert ? { show_alert: true } : {}),
  });
}

/** Remove the inline keyboard once its action has been taken. */
export async function clearInlineKeyboard(
  chatId: number | string,
  messageId: number,
): Promise<void> {
  await callApi('editMessageReplyMarkup', {
    chat_id: chatId,
    message_id: messageId,
    reply_markup: { inline_keyboard: [] },
  });
}

export type EditOutcome =
  | { status: 'edited'; messageId: number }
  | { status: 'unchanged'; messageId: number }
  | { status: 'missing'; messageId: number };

/**
 * Edit a message. "message is not modified" counts as success (the hash did
 * its job); a message that Telegram no longer knows about is reported as
 * `missing` so the caller can post a new one.
 */
export async function editMessageText(
  chatId: number | string,
  messageId: number,
  text: string,
  buttons: InlineButton[] = [],
): Promise<EditOutcome> {
  try {
    await callApi('editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: 'HTML',
      ...(buttons.length ? { reply_markup: { inline_keyboard: [buttons] } } : {}),
    });
    return { status: 'edited', messageId };
  } catch (e) {
    const err = e instanceof TelegramError ? e : null;
    const description = err?.message ?? String(e);
    if (description.includes('message is not modified')) {
      return { status: 'unchanged', messageId };
    }
    if (
      description.includes('message to edit not found') ||
      description.includes("message can't be edited") ||
      description.includes('message identifier is not specified') ||
      description.includes('message to delete not found')
    ) {
      return { status: 'missing', messageId };
    }
    throw e;
  }
}

/**
 * Delete a message. Telegram reports "message to delete not found" when it is
 * already gone; like `editMessageText` that is reported as `missing` rather
 * than thrown.
 */
export async function deleteMessage(
  chatId: number | string,
  messageId: number,
): Promise<{ status: 'deleted' | 'missing'; messageId: number }> {
  try {
    await callApi('deleteMessage', { chat_id: chatId, message_id: messageId });
    return { status: 'deleted', messageId };
  } catch (e) {
    const err = e instanceof TelegramError ? e : null;
    const description = err?.message ?? String(e);
    if (description.includes('message to delete not found')) {
      return { status: 'missing', messageId };
    }
    throw e;
  }
}

/** Channel chat id, e.g. -1001234567890 */
export function channelId(): string {
  // accept the legacy lowercase name too (case-sensitive env vars)
  const id = Deno.env.get('TELEGRAM_CHANNEL_ID') ?? Deno.env.get('channel_id');
  if (!id) throw new TelegramError('TELEGRAM_CHANNEL_ID is not configured', 0);
  return id;
}
