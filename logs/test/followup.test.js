import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../api/handler.js';

function env() {
  return {
    OPENROUTER_API_KEY: 'synthetic',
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
