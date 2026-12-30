import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('gateway preserves bookmarks, transfers legacy sessions by POST and forwards only visitor credentials', async t => {
  const media = await mkdtemp(join(tmpdir(), 'chat-test-'))
  Object.assign(process.env, { PORT: '0', HOST: '127.0.0.1', CHAT_WORKER: 'https://worker.invalid',
    MEDIA_DIR: media, REVISION_KEY_FILE: '' })
  const upstream = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    upstream.push({ url, ...options })
    return new Response('event: messages\ndata: {}\n\n')
  })
  const { server } = await import('./server.mjs')
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(media, { force: true, recursive: true })
  })
  if (!server.listening) await once(server, 'listening')
  function local(path, headers = {}, body) {
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: server.address().port, path,
        method: body ? 'POST' : 'GET', headers: { host: 'chat.mbf.tools', ...headers } }, async res => {
        let text = ''
        for await (const chunk of res) text += chunk
        resolve({ status: res.statusCode, headers: res.headers, text })
      })
      req.on('error', reject)
      req.end(body)
    })
  }
  const legacy = { host: 'wiki.sm0ke.org' }
  for (const path of ['/support', '/support/', '/support/index.html', '/support/old_index.html']) {
    assert.match((await local(path, legacy)).text, /resume.js/)
    const redirect = await local(path + '?log=abc12')
    assert.equal(redirect.status, 308)
    assert.equal(redirect.headers.location, 'https://chat.mbf.tools/?log=abc12')
  }
  assert.equal((await local('/resume.js', legacy)).status, 200)
  assert.equal((await local('/markdown.mjs')).status, 200)
  const wiki = await local('/fix/?log=abc12', legacy)
  assert.equal(wiki.status, 308)
  assert.equal(wiki.headers.location, 'https://wiki.mbf.tools/fix/?log=abc12')
  const headers = { 'content-type': 'application/x-www-form-urlencoded' }
  const token = 'a'.repeat(32)
  const body = 'id=tester&token=' + token
  assert.equal((await local('/resume', headers, body)).status, 403)
  const resume = await local('/resume?log=abc12', { ...headers, origin: 'https://wiki.sm0ke.org' }, body)
  assert.equal(resume.status, 303)
  assert.equal(resume.headers.location, 'https://chat.mbf.tools/?log=abc12')
  const cookie = resume.headers['set-cookie'][0]
  assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/)
  const session = await local('/api/resume', { cookie: cookie.split(';')[0] })
  assert.deepEqual(JSON.parse(session.text), { id: 'tester', token })
  assert.match(session.headers['set-cookie'][0], /Expires=Thu, 01 Jan 1970/)
  const stream = await local('/api/stream?conversationId=tester&cursor=4&adminKey=bad&token=bad',
    { 'X-Client-Token': token, 'X-Admin-Key': 'bad', 'Last-Event-ID': '7' })
  assert.equal(stream.status, 200)
  assert.equal(upstream.length, 1)
  assert.equal(upstream[0].url.href, 'https://worker.invalid/api/stream?conversationId=tester&cursor=4')
  assert.deepEqual(upstream[0].headers, { 'Content-Type': 'application/json', 'X-Client-Token': token, 'Last-Event-ID': '7' })
})
