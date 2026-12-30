import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../api/handler.js';

test('invalid diagnostic and follow-up JSON has no storage side effects', async () => {
  const env = {
    OPENROUTER_API_KEY: 'test-configured',
    LOGS: {
      get() { assert.fail('Invalid requests must not read KV'); },
      put() { assert.fail('Invalid requests must not write KV'); },
    },
  };

  for (const [path, body] of [
    ['/', '[]'],
    ['/', 'null'],
    ['/followup/abc12', '[]'],
    ['/followup/abc12', 'null'],
    ['/followup/abc12', '{"question":{"text":"hello"}}'],
  ]) {
    const response = await worker.fetch(new Request(`https://logs.mbf.tools${path}`, {
      method: 'POST',
      body,
    }), env);
    assert.equal(response.status, 400, `${path}: ${body}`);
    assert.equal((await response.json()).ok, false);
  }
});

test('legacy redirects preserve POST and preflights terminate locally', async () => {
  const r = await worker.fetch(new Request('https://logs.sm0ke.org/followup/abc12?x=1', { method: 'POST', body: '{}' }), {});
  assert.equal(r.status, 308);
  assert.equal(r.headers.get('location'), 'https://logs.mbf.tools/followup/abc12?x=1');
  const preflight = await worker.fetch(new Request('https://logs.sm0ke.org/', { method: 'OPTIONS' }), {});
  assert.match(preflight.headers.get('access-control-allow-methods'), /POST/);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('location'), null);
});

test('old, partial and typed recovery reports round trip through the viewer and analyzer',async()=>{
  const state = new Map();
  const env = {LOGS:{get:key=>state.get(key),put:(key,value)=>state.set(key,value)}};
  const event = {automatic:true,step:'song-metadata',mod:'songcore',version:'1.1.26',song:'123ab (demo)',
    mapId:'123ab',confidence:'compatibility',evidence:'missing lightshowDataFilename <script>bad()</script>',
    action:'inspect',outcome:'reported'};
  for(const troubleshooting of [undefined,{schema:1,events:{},findings:[null,{}]},
    {schema:1,findings:[event],events:[{...event,action:'repair',outcome:'failed',recovery:'Backup retained'}]}]){
    const payload={app:{versionName:'4.0.4'},troubleshooting};
    const upload=await worker.fetch(new Request('https://logs.mbf.tools/',{method:'POST',body:JSON.stringify(payload)}),env);
    assert.equal(upload.status,200);
    const {code,viewerUrl,messageUrl,dataUrl}=await upload.json();
    const get=url=>worker.fetch(new Request(url),env);
    const data=await (await get(dataUrl)).json();
    assert.deepEqual(data.payload.troubleshooting,troubleshooting);
    const html=await (await get(viewerUrl)).text();
    const message=await (await get(messageUrl)).text();
    const summary=await (await get('https://logs.mbf.tools/summary/'+code)).json();
    if(Array.isArray(troubleshooting?.events)){
      for(const body of [html,message]){
        assert.match(body,/songcore 1\.1\.26/);
        assert.match(body,/compatibility/);
        assert.match(body,/Backup retained/);
        assert.doesNotMatch(body,/<script>bad\(\)<\/script>/);
      }
      assert.match(summary.issues.join(' '),/1 failed/);
    }else assert.doesNotMatch(html,/Troubleshooting history/);
  }
});

async function viewReport(payload) {
  const state = new Map();
  const env = { LOGS: { get: key => state.get(key), put: (key, value) => state.set(key, value) } };
  const response = await worker.fetch(new Request('https://logs.mbf.tools/', {
    method: 'POST', body: JSON.stringify(payload),
  }), env);
  assert.equal(response.status, 200);
  const { viewerUrl, summary } = await response.json();
  const page = await worker.fetch(new Request(viewerUrl), env);
  assert.equal(page.status, 200);
  return { html: (await page.text()).split('<div id="tab-json"')[0], summary };
}

test('automatic debug matches crash frames and explicit loader failures without trusting uploaded markup', async () => {
  const { html, summary } = await viewReport({
    latestBeatSaberCrash: '#02 pc f001 /mods/libSongCore.so',
    mods: { items: ['songcore_v1.1.26'] },
    recentTrackingWarning: true,
    beatSaberLogs: { lines: ['Loading unrelated song', 'Failed to load /CustomLevels/Demo/<img src=x>'] },
    library: { songs: { items: ['<script>bad()</script>'] }, recent: { items: ['Yesterday'] },
      playlists: { available: false, reason: 'Permission denied' } },
    logs: [{ tag: 'App', message: 'Structured log' }],
    runtime: { maxMemory: 268435456 },
  });
  assert.match(summary, /tracking warning/);
  assert.match(html, /Frame #02 references songcore 1.1.26/);
  assert.match(html, /cause is still uncertain/);
  assert.match(html, /song loading error/);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(html, /<img src=x>|<script>bad/);
  for (const field of ['Yesterday', 'Permission denied', 'Structured log', '256 MiB', '&lt;script&gt;bad'])
    assert.ok(html.includes(field), field);
});

test('partial reports skip unavailable checks and ambiguous mod versions', async () => {
  const partial = await viewReport({
    beatSaber: { installed: true }, mods: { available: false, count: 0 },
    beatSaberLogs: { lines: ['Loading /CustomLevels/Demo', 'Crash'], lineCount: 2 },
    troubleshooting: { schema: 2, events: [] },
  });
  assert.doesNotMatch(partial.summary, /No mods|ADB|developer mode|song loading error|matching line/);
  assert.match(partial.html, /Unavailable/);
  assert.doesNotMatch(partial.html, /Troubleshooting history/);
  const ambiguous = await viewReport({
    latestBeatSaberCrash: '#01 pc 222 /libTest.so', mods: { items: ['Test_v1', 'Test_v2'] },
  });
  assert.doesNotMatch(ambiguous.html, /Frame #01 references/);
});

test('library preserves folder names and hashes without embedding untrusted markup or lookup URLs', async () => {
  const hash = 'ab'.repeat(20);
  const { html } = await viewReport({ library: {
    songs: { items: ['1a2b (Example)', '"><img src=x onerror=alert(1)>'] },
    recent: { items: [hash] },
    playlists: { items: ['Demo.bplist'] },
  } });
  assert.equal(html.match(/class="songs" data-items=/g)?.length, 2);
  assert.match(html, /1a2b \(Example\)/);
  assert.ok(html.includes(hash));
  assert.match(html, /Demo.bplist/);
  assert.doesNotMatch(html, /<img src=x|api\.beatsaver\.com\/maps\/.*1a2b/);
});
