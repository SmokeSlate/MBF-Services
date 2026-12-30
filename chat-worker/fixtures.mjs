import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { timingSafeEqual } from 'node:crypto';
import worker from './worker.js';
export { worker };

crypto.subtle.timingSafeEqual ??= timingSafeEqual;

const migrations = new URL('./migrations/', import.meta.url);
const files = readdirSync(migrations).filter(file => file.endsWith('.sql')).sort();
export function migration(number) {
  return readFileSync(new URL(files[number - 1], migrations), 'utf8');
}

export function createDb({ through = files.length } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  for (let number = 1; number <= through; number++) sqlite.exec(migration(number));
  const db = {
    sqlite,
    beforeWrite: null,
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
    prepare(sql) {
      let params = [];
      const stmt = sqlite.prepare(sql);
      return {
        bind(...values) { params = values; return this; },
        async all() { return { results: stmt.all(...params) }; },
        async first() { return stmt.get(...params); },
        async run() {
          if (db.beforeWrite) await db.beforeWrite(sql, params);
          return stmt.run(...params);
        },
      };
    },
  };
  return db;
}

export function envFor(DB, extra = {}) {
  return { DB, ADMIN_KEY: 'admin-secret', BOT_API_KEY: 'bot-secret', DISCORD_BRIDGE_KEY: 'discord-secret', ...extra };
}

export async function request(env, path, { method = 'GET', body, admin, bot, headers = {} } = {}) {
  const response = await worker.fetch(new Request(`https://chat.test${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(admin ? { 'X-Admin-Key': admin } : {}), ...(bot ? { Authorization: `Bearer ${bot}` } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }), env, { waitUntil() { throw new Error('External work must not be scheduled in these fixtures'); } });
  return { status: response.status, data: await response.json() };
}

export async function seed(DB, { id = 'chat', token = 'visitor-token', messages = [], discordThread = 'thread' } = {}) {
  await DB.prepare(`INSERT INTO conversations (id, name, created_at, last_message_at, token, messages_json, discord_thread_id)
    VALUES (?, 'Visitor', 1, 1, ?, ?, ?)`).bind(id, token, JSON.stringify(messages), discordThread).run();
}

export function message(id, values = {}) {
  return { id, conversationId: 'chat', senderId: 'visitor', senderName: 'Visitor', text: id, role: 'user', createdAt: 100, changeSeq: 1, ...values };
}

export async function history(DB, id = 'chat') {
  const row = await DB.prepare('SELECT messages_json FROM conversations WHERE id = ?').bind(id).first();
  return row ? JSON.parse(row.messages_json) : [];
}

export function writeBarrier(DB, count) {
  let arrivals = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  DB.beforeWrite = async (sql) => {
    if (!/UPDATE conversations\s+SET messages_json/.test(sql) || arrivals >= count) return;
    arrivals++;
    if (arrivals === count) release();
    await gate;
  };
}

export async function openStream(t, env, suffix = '?conversationId=chat&token=visitor-token&cursor=0', headers = {}) {
  const timeouts = new Map();
  const intervals = new Map();
  let timerId = 0;
  t.mock.method(globalThis, 'setTimeout', (fn) => { const id = ++timerId; timeouts.set(id, fn); return id; });
  t.mock.method(globalThis, 'clearTimeout', (id) => timeouts.delete(id));
  t.mock.method(globalThis, 'setInterval', (fn) => { const id = ++timerId; intervals.set(id, fn); return id; });
  t.mock.method(globalThis, 'clearInterval', (id) => intervals.delete(id));
  const response = await worker.fetch(new Request(`https://chat.test/api/stream${suffix}`, { headers }), env, {});
  const reader = response.body.getReader();
  if (response.status !== 200) return { response, reader };
  await reader.read(); // retry
  await reader.read(); // connected
  return {
    response,
    reader,
    async tick() {
      const entry = timeouts.entries().next().value;
      if (!entry) throw new Error('No scheduled stream poll');
      timeouts.delete(entry[0]);
      await entry[1]();
    },
    async event() {
      let text = '';
      while (!text.includes('\n\n')) text += new TextDecoder().decode((await reader.read()).value);
      const data = text.match(/^data: (.+)$/m);
      return { text, data: data ? JSON.parse(data[1]) : null };
    },
    timers: { timeouts, intervals },
  };
}
