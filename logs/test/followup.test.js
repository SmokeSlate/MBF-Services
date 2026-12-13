import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { FollowupLimiter } from '../api/handler.js';

function limiter() {
  const values = new Map();
  const txn = {
    get: async key => values.get(key),
    put: async (key, value) => values.set(key, value),
    delete: async key => values.delete(key),
    setAlarm: async () => {},
  };
  const obj = new FollowupLimiter({ storage: { transaction: fn => fn(txn) } });
  return { obj, values, binding: { idFromName: ip => ip, get: () => obj } };
}

function env() {
  return {
    OPENROUTER_API_KEY: 'synthetic',
    FOLLOWUP_LIMITER: limiter().binding,
    LOGS: {
      async get(key) {
        return key.startsWith('log:') ? JSON.stringify({ payload: {} }) : null;
      },
      async put() {},
    },
  };
}

function post(body) {
  return new Request('https://logs.mbf.tools/followup/abc12', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

test('history rejects unsupported roles and excessive lengths before calling AI', async t => {
  let sent;
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    sent = JSON.parse(options.body);
    return Response.json({ choices: [{ message: { content: 'Try restarting MBF.' } }] });
  });
  for (const history of [[{ role: 'system', content: 'inert' }], {},
    Array(11).fill({ role: 'user', content: 'x' }), [{ role: 'user', content: 'x'.repeat(4001) }]]) {
    assert.equal((await worker.fetch(post({ question: 'MBF?', history }), env())).status, 400);
  }
  assert.equal(sent, undefined);
  assert.equal((await worker.fetch(post({ question: 'x'.repeat(4001) }), env())).status, 400);
  assert.equal((await worker.fetch(post({ question: 'MBF?', history: [{ role: 'assistant', content: 'inert' }] }), env())).status, 200);
  assert.deepEqual(sent.messages.map(x => x.role), ['system', 'assistant', 'user']);
});

test('invalid request bodies do not access storage or consume quota', async () => {
  const e = { OPENROUTER_API_KEY: 'synthetic', LOGS: {}, FOLLOWUP_LIMITER: {} };
  for (const body of [null, [], 1, { question: 'MBF?', history: [{ role: 'developer', content: 'inert' }] }]) {
    assert.equal((await worker.fetch(post(body), e)).status, 400);
  }
});

test('only role and content from valid history reach the upstream request', async t => {
  let sent;
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    sent = JSON.parse(options.body);
    return Response.json({ choices: [{ message: { content: 'Restart MBF.' } }] });
  });
  const history = [{ role: 'user', content: 'inert', name: 'unexpected', tool_calls: [] }];
  assert.equal((await worker.fetch(post({ question: 'MBF?', history }), env())).status, 200);
  assert.deepEqual(sent.messages[1], { role: 'user', content: 'inert' });
});

test('quota resets at the boundary and stale alarms preserve a new window', async t => {
  const { obj, values } = limiter();
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const consume = async () => (await obj.fetch()).json();
  for (let i = 0; i < 10; i++) assert.equal((await consume()).allowed, true);
  now = 60999;
  assert.deepEqual(await consume(), { allowed: false, retryAfter: 1 });
  now = 61000;
  assert.equal((await consume()).allowed, true);
  await obj.alarm();
  assert.equal((await consume()).remaining, 8);
  now = 121000;
  await obj.alarm();
  assert.equal(values.size, 0);
});

test('storage failures return 503 without AI calls', async t => {
  const ai = t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected AI call'); });
  const fail = async () => { throw Error('synthetic storage failure'); };
  const broken = env();
  broken.FOLLOWUP_LIMITER.get = () => ({ fetch: fail });
  const missingLogStore = env();
  missingLogStore.LOGS.get = fail;
  const cases = [broken, missingLogStore];
  for (const method of ['get', 'put', 'setAlarm']) {
    const txn = { get: async () => null, put: async () => {}, setAlarm: async () => {}, [method]: fail };
    const failing = env();
    failing.FOLLOWUP_LIMITER.get = () => new FollowupLimiter({ storage: { transaction: fn => fn(txn) } });
    cases.push(failing);
  }
  for (const bindings of cases) {
    const response = await worker.fetch(post({ question: 'MBF?' }), bindings);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).ok, false);
  }
  assert.equal(ai.mock.callCount(), 0);
});
