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
