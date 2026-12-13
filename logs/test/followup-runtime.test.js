import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';

test('concurrent follow-ups share a quota per IP in the Workers runtime', { timeout: 30000 }, async t => {
  let calls = 0;
  const runtime = new Miniflare({
    modules: true,
    script: readFileSync(new URL('../api/handler.js', import.meta.url), 'utf8'),
    compatibilityDate: '2024-01-01',
    cf: false,
    kvNamespaces: ['LOGS'],
    durableObjects: {
      FOLLOWUP_LIMITER: { className: 'FollowupLimiter', useSQLite: true },
      SUPPORT_SESSIONS: { className: 'SupportSession', useSQLite: true },
    },
    bindings: { OPENROUTER_API_KEY: 'synthetic' },
    outboundService: async request => {
      await request.text();
      calls++;
      return Response.json({ choices: [{ message: { content: 'Restart MBF.' } }] });
    },
  });
  t.after(() => runtime.dispose());

  const base = 'https://logs.mbf.tools/';
  const upload = await runtime.dispatchFetch(base, { method: 'POST', body: '{}' });
  const { code } = await upload.json();
  assert.ok(code);

  async function submit(ip) {
    const response = await runtime.dispatchFetch(base + 'followup/' + code, {
      method: 'POST',
      headers: { 'CF-Connecting-IP': ip },
      body: JSON.stringify({ question: 'MBF?' }),
    });
    const body = await response.json();
    if (response.status === 429) {
      assert.equal(Number(response.headers.get('retry-after')), body.retryAfter);
      assert.ok(body.retryAfter > 0 && body.retryAfter <= 60);
    }
    return response.status;
  }

  const statuses = await Promise.all(Array.from({ length: 11 }, () => submit('192.0.2.7')));
  assert.equal(statuses.filter(s => s === 200).length, 10);
  assert.equal(statuses.filter(s => s === 429).length, 1);
  assert.equal(calls, 10);
  assert.equal(await submit('192.0.2.8'), 200);
  assert.equal(calls, 11);
});
