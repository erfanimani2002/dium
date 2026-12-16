#!/usr/bin/env node
/* tools/telegram-smoke.mjs — local mock of the Telegram Bot API plus a runner
 * that drives the REAL Edge Function code (telegram.ts send/edit/delete and
 * webhook.ts /start, /stop, /help, ignore) against it.
 *
 *   node tools/telegram-smoke.mjs --mock
 *
 * No real credentials, no Supabase. The Deno side is tools/telegram-smoke-deno.ts.
 */
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mock = process.argv.includes('--mock');

const calls = [];
const messages = new Map();
let nextId = 1000;

const server = http.createServer((req, res) => {
  if (req.method !== 'POST') { res.writeHead(404); res.end(); return; }
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    let payload = {};
    try { payload = JSON.parse(body || '{}'); } catch { /* ignore */ }
    const method = req.url.replace(/^\/bot[^/]+\//, '').replace(/\?.*$/, '');
    const chatId = payload.chat_id;
    const messageId = Number(payload.message_id ?? 0);
    calls.push({ method, chatId, messageId, text: payload.text });

    const fail = (description) => {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error_code: 400, description }));
    };

    if (method === 'sendMessage') {
      const id = ++nextId;
      messages.set(id, payload.text);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: { message_id: id } }));
    } else if (method === 'editMessageText') {
      if (!messages.has(messageId)) return fail('Bad Request: message to edit not found');
      if (messages.get(messageId) === payload.text) return fail('Bad Request: message is not modified');
      messages.set(messageId, payload.text);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: { message_id: messageId } }));
    } else if (method === 'deleteMessage') {
      if (!messages.has(messageId)) return fail('Bad Request: message to delete not found');
      messages.delete(messageId);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: true }));
    } else if (method === 'answerCallbackQuery') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: true }));
    } else if (method === 'editMessageReplyMarkup') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: { message_id: messageId } }));
    } else if (method === 'sendPhoto') {
      const id = ++nextId;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: { message_id: id } }));
    } else {
      fail('Bad Request: method not supported by the mock');
    }
  });
});

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? null : detail });
}

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

function runDeno() {
  return new Promise((resolve) => {
    const exe = process.platform === 'win32' ? 'deno.exe' : 'deno';
    const child = spawn(exe, ['run', '--allow-net', '--allow-env', 'tools/telegram-smoke-deno.ts'], {
      cwd: ROOT,
      env: {
        ...process.env,
        TELEGRAM_API_BASE: base,
        TELEGRAM_BOT_TOKEN: 'test-token',
        TELEGRAM_CHANNEL_ID: '-1001234567890',
      },
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => resolve({ code, out, err }));
    child.on('error', (e) => resolve({ code: -1, out, err: String(e) }));
  });
}

if (!mock) {
  console.log('This harness only runs the local mock: node tools/telegram-smoke.mjs --mock');
}

const run = mock ? await runDeno() : { code: 1, out: '', err: 'not run' };

let payload = null;
const line = run.out.split(/\r?\n/).find((l) => l.startsWith('SMOKE_RESULT '));
if (line) {
  try { payload = JSON.parse(line.slice('SMOKE_RESULT '.length)); } catch (e) { payload = null; }
}

check('deno smoke script exited cleanly', run.code === 0 && !!payload,
  run.code === 0 ? 'exit 0' : `exit ${run.code}: ${run.err.trim() || run.out.trim()}`);

if (payload) {
  check('sendMessage returned a message id', Number(payload.sentId) > 0, String(payload.sentId));
  check('editMessageText edits a live message', payload.edited === 'edited', payload.edited);
  check('editMessageText reports "not modified" as unchanged', payload.unchanged === 'unchanged', payload.unchanged);
  check('editMessageText reports a gone message as missing', payload.missingEdit === 'missing', payload.missingEdit);
  check('deleteMessage deletes a live message', payload.deleted === 'deleted', payload.deleted);
  check('deleteMessage reports a gone message as missing', payload.missingDelete === 'missing', payload.missingDelete);
  check('webhook /start links the chat', payload.linked === true && payload.linkUsed === true, JSON.stringify(payload));
  check('webhook /stop deactivates the chat', payload.stopped === true, String(payload.stopped));
  check('webhook ignores an unknown message', payload.ignoredNoThrow === true, String(payload.ignoredNoThrow));
  check('webhook approves a receipt from a button', payload.callbackApproved === true, String(payload.callbackApproved));
  check('webhook denies a button from an unlinked chat', payload.callbackDenied === true, String(payload.callbackDenied));

  const sentTexts = calls.filter((c) => c.method === 'sendMessage').map((c) => c.text);
  check('the mock Bot API received the sent message',
    sentTexts.includes('سلام'), JSON.stringify(sentTexts));
  check('the mock Bot API received the edit',
    calls.some((c) => c.method === 'editMessageText' && c.messageId === Number(payload.sentId) && c.text === 'سلام ۲'),
    JSON.stringify(calls.filter((c) => c.method === 'editMessageText')));
  check('the mock Bot API received the delete',
    calls.some((c) => c.method === 'deleteMessage'), JSON.stringify(calls.map((c) => c.method)));
  check('the mock Bot API received the callback answer',
    calls.some((c) => c.method === 'answerCallbackQuery'), JSON.stringify(calls.map((c) => c.method)));
  check('the webhook sent the linked, stopped, help and not-linked texts',
    sentTexts.some((t) => t.includes('اتصال برقرار شد')) &&
      sentTexts.some((t) => t.includes('اعلان‌ها متوقف شد')) &&
      sentTexts.some((t) => t.includes('دستورات:')) &&
      sentTexts.some((t) => t.includes('دکمه «اتصال تلگرام»')),
    JSON.stringify(sentTexts));
  check('no message names the legacy brand',
    sentTexts.every((t) => !t.includes('دلسانا')), JSON.stringify(sentTexts));
}

server.close();

const failed = results.filter((r) => !r.ok).length;
for (const r of results) {
  console.log(`${r.ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m'}  ${r.name}${!r.ok && r.detail ? '\n      ' + r.detail : ''}`);
}
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
