import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {createService,validSteps,modOptions} from './service.mjs'

test('the selector only offers the two versions supported by Literal Fix',()=>{
  const feed={}
  for(const [id,v] of [['chroma','2.10.3'],['NoodleExtensions','1.6.3']]){
    feed[id]={}
    for(const version of [v,'9.9.9']){
      feed[id][version]={id,version,modloader:'Scotland2',hash:'a'.repeat(40),
        download:'https://github.com/user/demo/releases/download/v1/demo.qmod'}
    }
  }
  assert.deepEqual(modOptions(feed).map(m=>m.version),['2.10.3','1.6.3'])
})
const origin='https://staff.mbf.tools'
const config={owner:'123456789012345678',clientId:'client',clientSecret:'secret',chatKey:'fake',website:'app',username:'reader',password:'test-password'}
function staff(options){
  return createService({...options,config,upstream:async(url,init)=>{
    if(url==='https://discord.com/api/oauth2/token')return Response.json({access_token:init.body.get('code')})
    if(url==='https://discord.com/api/v10/users/@me')return Response.json({id:init.headers.Authorization.slice(7),username:'S'})
    return options.upstream(url,init)
  }})
}
async function loginAs(service,id=config.owner){
  const start=await service(new Request(origin+'/auth/discord'))
  const state=new URL(start.headers.get('location')).searchParams.get('state')
  const cookie=start.headers.get('set-cookie').split(';')[0]
  const callback=()=>service(new Request(origin+'/auth/callback?state='+state+'&code='+id,{headers:{cookie}}))
  const result=await callback()
  assert.equal((await callback()).headers.get('location'),'/?error=login')
  return result
}
const catalog=new Set(['CustomModels'])
test('staff changes wake a live inbox and preserve deleted text without allowing player impersonation',async()=>{
  const rows=[{role:'support',id:'reply1',createdAt:20,text:'old'},{role:'user',id:'user1',createdAt:21,text:'hello'}]
  const calls=[]
  const service=staff({store:{list:()=>[],get:()=>({})},upstream:async(url,init)=>{
    if(init.method!=='GET')calls.push([init.method,JSON.parse(init.body)])
    return Response.json({messages:rows,conversations:[],discordSync:true})
  }})
  let cookie=''
  const origin='https://staff.mbf.tools'
  const api=(path,body)=>service(new Request(origin+'/api/'+path,{method:body?'POST':'GET',
    headers:{origin,cookie,'content-type':'application/json'},body:body&&JSON.stringify(body)}))
  assert.equal((await api('events')).status,401)
  cookie=(await loginAs(service)).headers.get('set-cookie').split(';')[0]
  const reader=(await api('events')).body.getReader()
  await reader.read()
  try{
    const edit={id:'demo',messageId:'reply1',text:'new',revision:20}
    assert.equal((await api('edit',{...edit,revision:12})).status,409)
    assert.equal((await api('edit',{...edit,messageId:'user1',revision:21})).status,403)
    assert.equal((await api('edit',edit)).status,200)
    assert.equal(new TextDecoder().decode((await reader.read()).value),'data: demo\n\n')
    assert.equal((await api('delete',{id:'demo',messageId:'user1',revision:21})).status,200)
    assert.deepEqual(calls.map(([method])=>method),['PATCH','DELETE'])
    rows[1].deletedAt=999
    const thread=await (await api('thread?id=demo')).json()
    assert.equal(thread.messages[1].text,'hello')
    assert.equal(thread.messages[1].deletedAt,999)
  }finally{await reader.cancel()}
})
test('the Discord key only creates persistent review links for supported requests',async()=>{
  const state=new Map()
  let time=100
  const service=createService({discordKey:'bot-test',now:()=>time,store:{
    get:k=>({value:state.get(String(k))}),set:(k,v,opts)=>{assert.equal(opts?.expireIn,undefined);state.set(String(k),v)}
  },upstream:()=>assert.fail('No chat admin call')})
  const call=(action,key='bot-test',more={})=>service(new Request('https://staff.mbf.tools/api/discord/plan',
    {method:'POST',headers:{authorization:'Bearer '+key,'X-Support-Action':action,...more}}))
  assert.equal((await call('diagnostic','bad')).status,401)
  assert.equal((await call('diagnostic','bot-test',{origin:'https://example.org'})).status,401)
  for (const name of ['mod-remove','launch','unknown']) assert.equal((await call(name)).status,400)
  assert.equal(state.size,0)
  for (const action of ['diagnostic','screenshot','video']) {
    const response=await call(action)
    assert.equal(response.status,201)
    const {code}=await response.json()
    assert.match(code,/^[0-9a-f]{32}$/)
    const read=()=>service(new Request('https://staff.mbf.tools/plan/'+code,{headers:{accept:'application/json'}}))
    time+=7*86400000
    const plan=await (await read()).json()
    assert.deepEqual(plan.steps,[{action}])
    assert(plan.expiresAt>time)
    state.clear()
    assert.equal((await read()).status,404)
  }
})
test('reply keyboard shortcuts preserve composition, drafts and action-only replies',()=>{
  const controls=new Map()
  const node=()=>({value:'',dataset:{},append(){},classList:{remove(){}}})
  const document={createElement:node,querySelectorAll:()=>[],getElementById(id){
    if(!controls.has(id))controls.set(id,node())
    return controls.get(id)
  }}
  const context={document,fetch:()=>new Promise(()=>{})}
  runInNewContext(readFileSync(new URL('./public/app.js',import.meta.url),'utf8'),context)
  let submits=0
  controls.get('reply').requestSubmit=()=>submits++
  const input=controls.get('message')
  function enter(flags={}){
    let prevented=false
    input.onkeydown({key:'Enter',preventDefault(){prevented=true},...flags})
    return prevented
  }
  input.value='hello'
  for(const flags of [{shiftKey:true},{isComposing:true},{keyCode:229},{key:'x'}])assert(!enter(flags))
  assert(enter({repeat:true}))
  assert.equal(submits,0)
  assert(enter())
  assert.equal(submits,1)
  input.value=' '
  enter()
  assert.equal(submits,1)
  runInNewContext("setSteps([{action:'diagnostic'}])",context)
  enter()
  runInNewContext('sending=true',context)
  enter()
  assert.equal(submits,2)
})
test('allows one diagnostic plus separately approved captures and mod changes',()=>{
  assert(validSteps([{action:'diagnostic'},{action:'screenshot'},{action:'mod-disable',id:'CustomModels'}],catalog))
  for(const invalid of [[],[{action:'recent'}],[{action:'songs'}],[{action:'shell'}],[{action:'diagnostic',cmd:'x'}],[{action:'diagnostic'},{action:'diagnostic'}],[{action:'mod-enable',id:'fake'}]])assert(!validSteps(invalid,catalog))
})
test('gated inbox, draft, persistent approval link and sign out',async()=>{
  let time=100,auth='',sent,requests=0
  const state=new Map()
  const service=staff({now:()=>time,store:{list:()=>[],get:key=>({value:state.get(String(key))}),set:(k,v)=>state.set(String(k),v)},upstream:async(url,init)=>{
    if(url==='https://mods.bsquest.xyz/1.40.8_7379.json'){
      assert.equal(init.headers,undefined)
      if(++requests>1)return new Response('',{status:503})
      const release=(version,id='demo')=>({id,version,name:'Demo',hash:'a'.repeat(40),modloader:'Scotland2',
        download:'https://github.com/user/demo/releases/download/v1/demo.qmod'})
      return Response.json({demo:{'1.0.9':release('1.0.9'),'1.0.10':release('1.0.10')},
        chroma:{'1.0.0':release('1.0.0','chroma')},bad:{'1.0.0':release('1.0.0')}})
    }
    if(init.headers['X-Admin-Key']!=='fake')return new Response('',{status:403})
    if(init.body)sent=JSON.parse(init.body)
    return Response.json({conversations:[{id:'abc',lastMessageAt:50}],clientToken:'hidden',messages:[]})
  }})
  const origin='https://staff.mbf.tools'
  const api=(path,body,from=origin)=>service(new Request(origin+path,{method:body?'POST':'GET',headers:{cookie:auth,accept:'application/json',origin:from,'content-type':'application/json'},body:body&&JSON.stringify(body)}))
  assert.equal((await api('/api/inbox')).status,401)
  assert.equal((await api('/api/login',{name:'S',key:'invalid'})).status,401)
  const login=await loginAs(service)
  assert.equal(login.status,303);auth=login.headers.get('set-cookie').split(';')[0]
  assert.equal((await api('/api/reply',{id:'abc',message:'hello'},'https://other.invalid')).status,403)
  assert.equal((await api('/api/reply',{id:'abc',message:'',steps:[{action:'recent'}]})).status,400)
  assert.equal((await api('/api/reply',{id:'missing',message:'x'})).status,404)
  assert(!sent)
  assert.equal(requests,0)
  const list=[{id:'demo',version:'1.0.10',name:'Demo'}]
  assert.deepEqual(await (await api('/api/catalog')).json(),list)
  assert.equal((await api('/api/reply',{id:'abc',steps:[{action:'mod-add',id:'bad'}],message:''})).status,400)
  assert.equal(requests,1)
  time+=900001
  assert.deepEqual(await (await api('/api/catalog')).json(),list)
  assert.equal(requests,2)
  const steps=[{action:'diagnostic'},{action:'screenshot'},{action:'mod-add',id:'demo'}]
  const response=await api('/api/reply',{id:'abc',steps,message:'Review'})
  assert.deepEqual(await response.json(),{ok:true});assert.equal(sent.role,'support')
  const path=sent.text.match(/\/plan\/[a-f0-9]{32}/)[0]
  assert.equal((await api('/api/case',{id:'abc',note:'Test',resolved:true})).status,200)
  assert.equal((await (await api('/api/inbox')).json()).cases[0].resolved,true)
  assert.equal((await (await api('/api/thread?id=abc')).json()).note,'Test')
  await api('/api/logout',{})
  assert.equal((await api('/api/inbox')).status,401)
  assert.deepEqual((await (await api(path)).json()).steps,steps)
  assert.doesNotMatch(sent.text,/expire/i)
  time+=7*86400000
  assert.deepEqual((await (await api(path)).json()).steps,steps)
})

test('remediation can name local mods but cannot install them or target core packages',()=>{
  for(const id of ['Chroma','NoodleExtensions','Replay','Local.Mod']) {
    for(const action of ['mod-disable','mod-remove']) assert(validSteps([{action,id}],catalog))
    for(const action of ['mod-add','mod-enable']) assert(!validSteps([{action,id}],catalog))
  }
  for(const id of ['songcore','custom-types','MBF_Tools_RecMod_1.40.8_7379','bad/id','']) {
    assert(!validSteps([{action:'mod-disable',id}],catalog))
  }
})

test('owner controls support and analytics independently and revokes active sessions',async()=>{
  const entries=new Map(),id='223456789012345678'
  const service=staff({store:{
    get:key=>({value:entries.get(key[1])}),
    set:(key,value)=>entries.set(key[1],value),
    delete:key=>entries.delete(key[1]),
    async *list(){for(const [key,value] of entries)yield {key:['member',key],value}}
  },upstream:async(url,opts)=>{
    if(url.includes('conversations'))return Response.json({conversations:[]})
    if(url==='http://umami-app-1:3000/api/auth/login'){
      assert.deepEqual(JSON.parse(opts.body),{username:'reader',password:'test-password'})
      return Response.json({token:'private'})
    }
    assert.equal(opts.headers.Authorization,'Bearer private')
    return Response.json([{x:'/home',y:3},{x:'/launch',y:2}])
  }})
  const api=(cookie,path,body)=>service(new Request(origin+'/api/'+path,{method:body?'POST':'GET',
    headers:{cookie,origin,'content-type':'application/json'},body:body&&JSON.stringify(body)}))
  const login=async id=>(await loginAs(service,id)).headers.get('set-cookie').split(';')[0]
  assert.equal((await loginAs(service,id)).headers.get('location'),'/?error=denied')
  const owner=await login(config.owner)
  const grant=(support,analytics)=>api(owner,'members',{id,support,analytics})
  assert.equal((await grant(false,true)).status,200)
  assert.equal((await (await api(owner,'members')).json())[0].id,id)
  const analyst=await login(id)
  for(const route of ['members','events','inbox','thread?id=abc','catalog'])assert.equal((await api(analyst,route)).status,403)
  assert.equal((await api(analyst,'members',{id,support:true,analytics:true})).status,403)
  assert.deepEqual(await (await api(analyst,'analytics')).json(),{views:3,launches:2,screens:[{name:'/home',views:3}]})
  await grant(true,false)
  assert.equal((await api(analyst,'analytics')).status,401)
  const support=await login(id)
  assert.equal((await api(support,'analytics')).status,403)
  assert.equal((await api(support,'inbox')).status,200)
  await grant(false,false)
  assert.equal((await api(support,'me')).status,401)
  assert.equal((await loginAs(service,id)).headers.get('location'),'/?error=denied')
})

test('Discord requires a matching, unexpired state cookie before exchanging the code',async()=>{
  let time=0
  const service=staff({now:()=>time})
  const start=await service(new Request(origin+'/auth/discord'))
  const url=new URL(start.headers.get('location'))
  assert.equal(url.origin,'https://discord.com')
  assert.equal(url.searchParams.get('scope'),'identify')
  assert.equal(url.searchParams.get('redirect_uri'),origin+'/auth/callback')
  const callback=origin+'/auth/callback?code='+config.owner+'&state='+url.searchParams.get('state')
  const cookie=start.headers.get('set-cookie').split(';')[0]
  assert.equal((await service(new Request(callback))).headers.get('location'),'/?error=login')
  time=300001
  assert.equal((await service(new Request(callback,{headers:{cookie}}))).headers.get('location'),'/?error=login')
})

test('anonymous relay forwards only known screens, never client metadata or Umami identifiers',async()=>{
  const calls=[]
  const service=staff({upstream:async(url,opts)=>{
    calls.push([url,opts])
    return Response.json({cache:'private'})
  }})
  const send=(screen,headers={},body)=>service(new Request(origin+'/api/usage',{method:'POST',body,
    headers:{'X-MBF-Screen':screen,'X-MBF-Website':'app','CF-Connecting-IP':'192.0.2.1','X-Forwarded-For':'192.0.2.1',
      cookie:'visitor=private','User-Agent':'identifying device',authorization:'private',...headers}}))
  assert.equal((await send('home?player=private')).status,400)
  assert.equal((await send('launch',{'X-MBF-Website':'other'})).status,400)
  assert.equal((await send('game',{origin})).status,400)
  assert.equal((await send('game',{'Content-Length':'7'},'private')).status,400)
  const response=await send('home')
  assert.equal(response.status,204)
  assert.equal(await response.text(),'')
  assert.equal(calls.length,1)
  const [[url,opts]]=calls
  assert.equal(url,'http://umami-app-1:3000/api/send')
  assert.deepEqual(opts.headers,{'Content-Type':'application/json','User-Agent':'MBFTools/Android'})
  assert.deepEqual(JSON.parse(opts.body),{type:'event',payload:{hostname:'app.mbf.tools',website:'app',url:'/home'}})
})

test('file flows only accept scoped names, IDs and scalar settings',()=>{
  const edit={action:'config-edit',id:'CustomModels.json',key:'ShowTrail',value:false}
  assert(validSteps([edit,{...edit,key:'Size',value:4},{action:'song-add',id:'abc123'},
    {action:'song-info',id:'abc12 (Test)'},{action:'playlist-remove',id:'demo.bplist'}],catalog))
  for(const change of [{id:'../save.json'},{id:'x;id.json'},{key:'AccessToken'},{key:'api_key'},
                        {value:'false'},{value:20000},{key:'url'},{value:{}},{shell:'id'}])
    assert(!validSteps([{...edit,...change}],catalog))
  for(const step of [{action:'song-remove',id:'..'},{action:'playlist-add',id:'-1'},
    {action:'config-read',id:'PlayerData.dat'},{action:'playlist-read',id:'demo.zip'},
    {action:'song-add',id:'https://example.org'},{action:'song-list',id:''}]) assert(!validSteps([step],catalog))
})

test('staff file results are write-once, private to the case and expire with the request',async()=>{
  let time=100, message
  const db=new Map()
  const store={
    get:key=>({value:db.get(String(key))}),set:(key,value)=>db.set(String(key),value),
    list:({prefix})=>Array.from(db).filter(([key])=>key.startsWith(prefix+',')).map(([,value])=>({value})),
    atomic:()=>({check:({key})=>({set:(destination,value,opts)=>({commit(){
      assert.deepEqual(destination,key)
      assert.equal(opts.expireIn,604800000)
      if(db.has(String(key)))return {ok:false}
      store.set(key,value)
      return {ok:true}
    }})})})
  }
  const service=staff({store,now:()=>time,discordKey:'bot-test',upstream:async(url,init)=>{
    if(init.body)message=JSON.parse(init.body)
    return Response.json({conversations:[{id:'case-1234'}],messages:[]})
  }})
  const cookie=(await loginAs(service)).headers.get('set-cookie').split(';')[0]
  const post=(path,obj,headers={})=>{
    const body=JSON.stringify(obj)
    return service(new Request(origin+path,{method:'POST',body,headers:{
      'content-type':'application/json','content-length':String(Buffer.byteLength(body)),...headers}}))
  }
  const read=async(path,headers={})=>(await service(new Request(origin+path,{headers:{accept:'application/json',...headers}}))).json()
  const step={action:'config-read',id:'demo.json'}
  assert.equal((await post('/api/reply',{id:'case-1234',message:'',steps:[step,{action:'video'}]},{cookie,origin})).status,200)
  const path=message.text.match(/\/plan\/[a-f0-9]{32}/)[0]
  assert.equal((await read(path)).case,'ase-1234')
  const body={attempt:crypto.randomUUID(),result:'switch = false'}
  for(const [suffix,value,headers,status] of [['1',body,{},404],['0',body,{origin},400],
    ['0',{...body,channel:'other'},{},400],['0',{...body,result:'x'.repeat(12001)},{},400],
    ['0',body,{},204],['0',body,{},204],['0',{...body,result:'different'},{},409]])
    assert.equal((await post(path+'/result/'+suffix,value,headers)).status,status)
  assert(!JSON.stringify(await read(path)).includes(body.result))
  assert.equal((await read('/api/thread?id=case-1234',{cookie})).results[0].result,body.result)
  assert.deepEqual((await read('/api/thread?id=other',{cookie})).results,[])
  const botHeaders={'x-support-action':step.action,authorization:'Bearer bot-test'}
  assert.equal((await post('/api/discord/plan',step,{})).status,401)
  assert.equal((await post('/api/discord/plan',{...step,id:'../bad'},botHeaders)).status,400)
  const link=await (await post('/api/discord/plan',step,botHeaders)).json()
  const route='/plan/'+link.code
  assert.equal((await read(route)).discord,true)
  assert.equal((await post(route+'/result/0',body)).status,404)
  time+=604800001
  assert.equal((await post(path+'/result/0',body)).status,404)
})

test('installation steps accept a single change and no package, URL or backup overrides',()=>{
  const change={action:'game-switch',id:'1.40.8_7379'}
  const unmod={action:'game-unmod'}
  assert(validSteps([{action:'game-versions'},change,{action:'diagnostic'}],catalog))
  assert(validSteps([unmod],catalog))
  assert(validSteps([{...change,id:'1.40.8'}],catalog))
  for(const steps of [[change,unmod],[change,{...change,id:'1.37.0'}],[{...unmod,id:'other'}],
    [{...unmod,backup:false}],[{action:'game-versions',id:'x'}],[{...change,force:true}],
    [{action:'game-switch'}],[{...change,id:'1.40.8; id'}],[{...change,id:'https://example.org'}]]) {
    assert(!validSteps(steps,catalog))
  }
})

test('staff can build a switch request and both origins issue installation links',async()=>{
  const controls=new Map()
  const node=()=>({value:'',dataset:{},children:[],append(){},replaceChildren(){},setCustomValidity(){},reportValidity(){}})
  const document={createElement:node,querySelectorAll:()=>[],getElementById(id){
    if(!controls.has(id))controls.set(id,node())
    return controls.get(id)
  }}
  const context={document,fetch:()=>new Promise(()=>{})}
  runInNewContext(readFileSync(new URL('./public/app.js',import.meta.url),'utf8'),context)
  controls.get('gameVersion').value='bad'
  controls.get('switchVersion').onclick()
  assert.equal(runInNewContext('draft.length',context),0)
  controls.get('gameVersion').value='1.40.8_7379'
  controls.get('switchVersion').onclick()
  assert(controls.get('unmod').disabled)
  const steps=JSON.parse(runInNewContext('JSON.stringify(draft)',context))
  assert.deepEqual(steps,[{action:'game-switch',id:'1.40.8_7379'}])
  const db=new Map()
  let message
  const service=staff({discordKey:'bot-test',store:{get:k=>({value:db.get(String(k))}),set:(k,v)=>db.set(String(k),v)},
    upstream:async(url,init)=>{
      if(init.body)message=JSON.parse(init.body)
      return Response.json({conversations:[{id:'abc'}]})
    }})
  const cookie=(await loginAs(service)).headers.get('set-cookie').split(';')[0]
  const post=(path,data,headers)=>{
    const body=JSON.stringify(data)
    return service(new Request(origin+path,{method:'POST',body,headers:{...headers,
      'content-type':'application/json','content-length':String(body.length)}}))
  }
  const read=async path=>(await service(new Request(origin+path,{headers:{accept:'application/json'}}))).json()
  const reply={id:'abc',message:'',steps}
  assert.equal((await post('/api/reply',reply,{origin})).status,401)
  assert.equal((await post('/api/reply',reply,{origin,cookie})).status,200)
  const plan=await read(message.text.match(/\/plan\/[a-f0-9]{32}/)[0])
  assert.deepEqual(plan.steps,steps)
  assert.equal(plan.case,'abc')
  for(const step of [...steps,{action:'game-unmod'},{action:'game-versions'}]){
    const headers={authorization:'Bearer bot-test','x-support-action':step.action}
    assert.equal((await post('/api/discord/plan',{...step,force:true},headers)).status,400)
    const res=await post('/api/discord/plan',step,headers)
    assert.equal(res.status,201)
    const item=await read('/plan/'+(await res.json()).code)
    assert.equal(item.discord,true)
    assert.deepEqual(item.steps,[step])
  }
})
