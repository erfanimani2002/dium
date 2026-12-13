// Deno half of `node tools/telegram-smoke.mjs --mock`. It drives the real
// Telegram client and the real webhook logic against a mock Bot API started by
// the Node orchestrator, using an in-memory Admin stub for the link flow.
//
// Run through the orchestrator, never directly:
//   node tools/telegram-smoke.mjs --mock

import {
  deleteMessage,
  editMessageText,
  sendMessage,
} from '../supabase/functions/_shared/telegram.ts';
import {
  handleUpdate,
  type Admin,
} from '../supabase/functions/_shared/webhook.ts';

/* ------------------------------------------------ in-memory Supabase stub -- */
type Row = Record<string, unknown>;

function matches(row: Row, q: Q): boolean {
  return q.filters.every(([c, v]) => row[c] === v) && q.notFilters.every(([c, v]) => row[c] !== v);
}

type Q = {
  table: string;
  type: 'select' | 'delete' | 'update' | 'upsert' | 'insert';
  filters: [string, unknown][];
  notFilters: [string, unknown][];
  payload: Row | Row[] | null;
  cols: string;
  single: boolean;
  onConflict: string;
};

function run(state: Record<string, Row[]>, q: Q): { data?: unknown; error: null } {
  const rows = (state[q.table] ??= []);
  if (q.type === 'select') {
    const out = rows.filter((r) => matches(r, q));
    return { data: q.single ? (out[0] ?? null) : out, error: null };
  }
  if (q.type === 'delete') {
    state[q.table] = rows.filter((r) => !matches(r, q));
    return { error: null };
  }
  if (q.type === 'update') {
    for (const r of rows) if (matches(r, q)) Object.assign(r, q.payload as Row);
    return { error: null };
  }
  if (q.type === 'upsert' || q.type === 'insert') {
    const list = Array.isArray(q.payload) ? q.payload : [q.payload as Row];
    for (const item of list) {
      const key = q.type === 'upsert' ? q.onConflict : 'id';
      const idx = key ? rows.findIndex((r) => r[key] === item[key]) : -1;
      if (idx >= 0) rows[idx] = { ...rows[idx], ...item };
      else rows.push({ ...item });
    }
    return { error: null };
  }
  return { error: null };
}

function fakeAdmin(state: Record<string, Row[]>): Admin {
  return {
    from(table: string) {
      const q: Q = {
        table, type: 'select', filters: [], notFilters: [], payload: null,
        cols: '*', single: false, onConflict: 'id',
      };
      const api: Record<string, unknown> = {
        select(cols?: string) { q.type = 'select'; q.cols = cols ?? '*'; return api; },
        eq(col: string, val: unknown) { q.filters.push([col, val]); return api; },
        neq(col: string, val: unknown) { q.notFilters.push([col, val]); return api; },
        delete() { q.type = 'delete'; return api; },
        update(payload: Row) { q.type = 'update'; q.payload = payload; return api; },
        insert(payload: Row | Row[]) { q.type = 'insert'; q.payload = payload; return api; },
        upsert(payload: Row, opts?: { onConflict?: string }) {
          q.type = 'upsert'; q.payload = payload; q.onConflict = opts?.onConflict ?? 'id';
          return api;
        },
        maybeSingle() { q.single = true; return api; },
        then(resolve: (v: unknown) => void, reject: (e: unknown) => void) {
          return Promise.resolve(run(state, q)).then(resolve, reject);
        },
      };
      return api;
    },
  };
}

/* --------------------------------------------------------------- scenario -- */
const results: Record<string, unknown> = {
  botApiBase: Deno.env.get('TELEGRAM_API_BASE') ?? '',
};

try {
  if (!results.botApiBase) throw new Error('TELEGRAM_API_BASE is not set');

  // Bot API client: send, edit, edit-again, missing edit, delete, missing delete
  const id = await sendMessage(111000111, 'سلام');
  results.sentId = id;
  results.edited = (await editMessageText(111000111, id, 'سلام ۲')).status;
  results.unchanged = (await editMessageText(111000111, id, 'سلام ۲')).status;
  results.missingEdit = (await editMessageText(111000111, 999999, 'x')).status;
  results.deleted = (await deleteMessage(111000111, id)).status;
  results.missingDelete = (await deleteMessage(111000111, 999999)).status;

  // Webhook link flow against the in-memory admin
  const state: Record<string, Row[]> = {
    telegram_links: [{
      token: 'TOKEN-1',
      user_id: 'user-a',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      used: false,
    }],
    telegram_chats: [],
  };
  const admin = fakeAdmin(state);

  await handleUpdate(admin, { message: { chat: { id: 111000111 }, text: '/start TOKEN-1' } });
  results.linked = state.telegram_chats.some((c) => c.chat_id === 111000111 && c.active === true);
  results.linkUsed = state.telegram_links[0].used === true;

  await handleUpdate(admin, { message: { chat: { id: 111000111 }, text: '/stop' } });
  results.stopped = state.telegram_chats[0].active === false;

  // an unlinked chat and /help: both only ever send the safe texts
  await handleUpdate(admin, { message: { chat: { id: 222000222 }, text: '/start' } });
  await handleUpdate(admin, { message: { chat: { id: 222000222 }, text: '/help' } });
  // anything else is ignored, nothing is sent
  const before = Date.now();
  await handleUpdate(admin, { message: { chat: { id: 222000222 }, text: 'سلام ربات' } });
  results.ignoredNoThrow = Date.now() >= before;

  console.log('SMOKE_RESULT ' + JSON.stringify(results));
} catch (e) {
  console.error('SMOKE_ERROR ' + (e instanceof Error ? e.message : String(e)));
  Deno.exit(1);
}
