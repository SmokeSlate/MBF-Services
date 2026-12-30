import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setImmediate as tick } from 'node:timers/promises'
import { JSDOM } from 'jsdom'
import MarkdownIt from 'markdown-it'

const html = await readFile(new URL('./public/index.html', import.meta.url), 'utf8')
const source = await readFile(new URL('./public/chat.js', import.meta.url), 'utf8')

async function player(t, respond, returning = false) {
  const dom = new JSDOM(html, { url: 'https://chat.invalid/', runScripts: 'outside-only' })
  const { window } = dom
  t.after(() => window.close())
  if (returning) {
    window.localStorage.setItem('supportChatToken', 'visitor')
    window.localStorage.setItem('supportChatUserId', 'tester')
  }
  const calls = []
  Object.assign(window, {
    MarkdownIt, TextDecoderStream, AbortSignal,
    fetch: async (path, options) => {
      calls.push({ path, ...options })
      if (path === '/api/resume') return Response.json({})
      if (path === '/api/presence') return Response.json({ online: false })
      return respond(path, options)
    }
  })
  await window.eval(source.replace("import MarkdownIt from '/markdown.mjs'", ''))
  await tick()
  const get = id => window.document.getElementById(id)
  const input = get('message-input')
  const submit = () => get('message-form').onsubmit({ preventDefault() {} })
  return { get, calls, input, submit, window }
}

test('player applies cursor edits and removals without waiting for a new reply', async t => {
  let stream
  const msg = { id: 'a', text: 'first', createdAt: 1, role: 'support' }
  const { get, calls } = await player(t, path => {
    if (path.startsWith('/api/messages?')) return Response.json({ messages: [msg], cursor: 1 })
    if (path.startsWith('/api/stream?')) return new Response(new ReadableStream({ start(c) { stream = c } }))
    throw new Error(path)
  }, true)
  const req = calls.find(c => c.path.startsWith('/api/stream?'))
  assert.match(req.path, /cursor=1/)
  assert.ok(!req.path.includes('visitor'))
  assert.equal(req.headers['X-Client-Token'], 'visitor')
  assert.match(get('presence').textContent, /Away/)
  async function change(cursor, message) {
    const data = JSON.stringify({ cursor, messages: [message] })
    stream.enqueue(new TextEncoder().encode('id: ' + cursor + '\nevent: messages\ndata: ' + data + '\n\n'))
    await tick()
  }
  await change(2, { ...msg, text: 'replacement', editedAt: 2 })
  assert.match(get('messages').textContent, /replacement/)
  await change(3, { id: 'a', deleted: true, changeSeq: 3 })
  await change(2, msg)
  assert.equal(get('messages').childElementCount, 0)
  assert.equal(get('welcome').hidden, false)
})

test('player keeps creation order across cursor pages and ignores edits outside the snapshot', async t => {
  let stream
  const msg = { id: 'a', text: 'first', role: 'support', createdAt: 20, createdSeq: 2 }
  const { get } = await player(t, path => {
    if (path.startsWith('/api/messages?')) return Response.json({ messages: [msg], cursor: 2 })
    if (path.startsWith('/api/stream?')) return new Response(new ReadableStream({ start(c) { stream = c } }))
    throw new Error(path)
  }, true)
  async function page(cursor, messages) {
    const data = JSON.stringify({ cursor, messages })
    stream.enqueue(new TextEncoder().encode('id: ' + cursor + '\nevent: messages\ndata: ' + data + '\n\n'))
    await tick()
  }
  await page(4, [{ ...msg, id: 'c', text: 'third', createdAt: 40, createdSeq: 4 }])
  await page(6, [
    { ...msg, id: 'b', text: 'second edited', createdAt: 30, createdSeq: 3, editedAt: 50 },
    { ...msg, id: 'old', text: 'outside', createdAt: 10, createdSeq: 1, editedAt: 60 }
  ])
  assert.deepEqual([...get('messages').querySelectorAll('.bubble')].map(row => row.textContent.trim()),
    ['first', 'second edited', 'third'])
  assert.equal(get('messages').querySelectorAll('.day').length, 1)
})

test('one pending send keeps a newer draft and a failed attachment remains retryable', async t => {
  const pending = Promise.withResolvers()
  let posts = 0
  const { input, window, get, submit } = await player(t, path => {
    if (path === '/api/uploads') return Response.json({ id: 'upload', chunkSize: 10 })
    if (path === '/api/messages') {
      posts++
      return posts === 1 ? Response.json({ error: 'Offline' }, { status: 503 }) : pending.promise
    }
    if (path.startsWith('/api/stream?')) return new Response(new ReadableStream())
    throw new Error(path)
  })
  window.URL.createObjectURL = () => 'blob:local'
  window.URL.revokeObjectURL = () => {}
  window.XMLHttpRequest = class {
    upload = {}
    open() {}
    setRequestHeader() {}
    send() {
      this.status = 200
      this.response = { offset: 1, path: '/media/test.png' }
      this.onload()
    }
  }
  input.value = 'old draft'
  window.document.onpaste({ clipboardData: { files: [new window.File(['x'], 'x.png', { type: 'image/png' })] }, preventDefault() {} })
  await submit()
  assert.equal(input.value, 'old draft')
  assert.equal(get('previews').childElementCount, 1)
  const retry = submit()
  await submit()
  assert.equal(posts, 2)
  input.value = 'new draft'
  input.dispatchEvent(new window.Event('input'))
  pending.resolve(Response.json({ message: { id: 'b', text: 'old draft', createdAt: 1, role: 'user' } }))
  await retry
  assert.equal(input.value, 'new draft')
  assert.equal(window.localStorage.getItem('supportChatDraft'), 'new draft')
  assert.equal(get('previews').childElementCount, 0)
  assert.equal(get('messages').querySelectorAll('article').length, 1)
})
