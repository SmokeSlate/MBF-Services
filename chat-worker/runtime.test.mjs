import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { migration } from './fixtures.mjs'

// Both Workers use the runtime pinned alongside Wrangler in logs/.
const { Miniflare } = createRequire(new URL('../logs/package.json', import.meta.url))('miniflare')

test('local D1 recovers legacy history and keeps concurrent appends', { timeout: 30000 }, async t => {
  const runtime = new Miniflare({
    modules: true,
    scriptPath: fileURLToPath(new URL('./worker.js', import.meta.url)),
    compatibilityDate: '2024-12-01',
    cf: false,
    d1Databases: ['DB'],
    d1Persist: false,
    outboundService: () => { throw new Error('Unexpected outbound request') }
  })
  t.after(() => runtime.dispose())
  const db = await runtime.getD1Database('DB')
  async function apply(number) {
    // Each statement in migrations 0001 through 0004 ends on its own line.
    const statements = migration(number).split(/;\s*$/m).filter(sql => sql.trim())
    await db.batch(statements.map(sql => db.prepare(sql)))
  }
  for (const number of [1, 2, 3]) await apply(number)
  await db.prepare("INSERT INTO conversations(id, created_at, last_message_at, token) VALUES ('chat', 1, 1, 'demo')").run()
  await db.prepare("INSERT INTO messages(id, conversation_id, sender_id, text, role, created_at) VALUES ('m', 'chat', 'visitor', 'legacy', 'user', 1)").run()
  await apply(4)
  await apply(4)
  async function api(text) {
    const response = await runtime.dispatchFetch('https://test.invalid/api/messages?conversationId=chat', {
      method: text ? 'POST' : 'GET',
      headers: { 'X-Client-Token': 'demo' },
      body: text && JSON.stringify({ senderId: 'visitor', conversationId: 'chat', text })
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  const posts = await Promise.all(Array.from({ length: 6 }, (_, i) => api('sample ' + i)))
  const result = await api()
  assert.equal(result.messages[0].text, 'legacy')
  assert.equal(result.cursor, 7)
  assert.deepEqual(new Set(result.messages.slice(1).map(m => m.id)), new Set(posts.map(p => p.message.id)))
})
