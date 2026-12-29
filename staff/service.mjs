const library = {
  'game-versions':'Check installed and supported Beat Saber versions',
  'game-switch':'Switch modded Beat Saber version', 'game-unmod':'Unmod Beat Saber via Meta Store',
  'song-list':'List song folders', 'playlist-list':'List playlists', 'config-list':'List mod configs',
  'config-read':'Read safe config settings', 'config-edit':'Change config setting',
  'song-info':'Read map metadata', 'playlist-read':'Read playlist tracks',
  'song-add':'Add BeatSaver song', 'playlist-add':'Add BeatSaver playlist file',
  'song-remove':'Back up and remove song', 'playlist-remove':'Back up and remove playlist'
}
const sensitive = /key|pass|pin|code|reset|delete|wipe|save|backup|execute|token|secret|auth|cookie|login|session|account|credential|identity|user|email|url|host|port|path|file|command|script|debug|server|network|webhook|address|private|access|upload|download|remote|socket|tracking|telemetry/i
function validLibraryStep(s) {
  const count=Object.keys(s).length
  if(s.action==='game-versions'||s.action==='game-unmod')return count===1
  if(s.action==='game-switch')return count===2&&typeof s.id==='string'&&/^\d{1,3}\.\d{1,3}\.\d{1,3}(?:_\d{1,15})?$/.test(s.id)
  if(s.action.endsWith('-list')) return count===1
  if(typeof s.id!=='string'||count!==(s.action==='config-edit'?4:2))return false
  if(s.action==='song-add')return /^[a-f0-9]{1,12}$/.test(s.id)
  if(s.action==='playlist-add')return /^[1-9]\d{0,8}$/.test(s.id)
  if(!/^[A-Za-z0-9_][A-Za-z0-9_ ()+.,-]{0,119}$/.test(s.id)||s.id.includes('..')||/[. ]$/.test(s.id))return false
  if(s.action.startsWith('playlist-'))return /\.(bplist|json)$/i.test(s.id)
  if(s.action.startsWith('config-')){
    if(!/^[\w.-]+\.json$/i.test(s.id)||sensitive.test(s.id))return false
    if(s.action==='config-edit')return typeof s.key==='string'&&/^[a-zA-Z][a-zA-Z0-9 _-]{0,47}$/.test(s.key)&&
      !sensitive.test(s.key)&&(typeof s.value==='boolean'||(Number.isSafeInteger(s.value)&&Math.abs(s.value)<=10000))
  }
  return true
}
const describe=s=>actions[s.action]+(s.id?' · '+s.id:'')+(s.key?' · '+s.key+' = '+s.value:'')
export const actions = {
  ...library,
  diagnostic: 'Request diagnostic',
  screenshot: 'Request screenshot',
  video: 'Request a screen recording',
  launch: 'Open Beat Saber',
  'mod-add': 'Add mod', 'mod-enable': 'Enable mod', 'mod-disable': 'Disable mod', 'mod-remove': 'Remove mod'
}
const usageScreens = new Set(['launch','home','guide','setup','game','advanced','support','shell'])
const site = 'https://staff.mbf.tools'
const chat = 'https://bsm-api.sm0ke.org/api/'
// Keep a numeric timestamp for clients that check expiresAt. Use the maximum JS date.
const neverExpires = 8640000000000000
const token = () => crypto.randomUUID().replaceAll('-', '')
const json = (value, status = 200, headers = {}) => Response.json(value, {status, headers})
const error = (message, status = 400) => json({error:message}, status)
const cookie = (value, age) => ({'Set-Cookie':'__Host-staff=' + value + '; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + age})
const validId = id => typeof id === 'string' && /^[\w.-]{1,96}$/.test(id)
const modId = /^[a-zA-Z0-9_-][a-zA-Z0-9_+.-]{0,63}$/
const blocked = new Set(['chroma','noodleextensions','replay','mbf_tools_recmod_1.40.8_7379'])
const effectVersions = new Map([['chroma','2.10.3'],['NoodleExtensions','1.6.3']])
const core = new Set(['bsml','custom-types','FakeId','lapiz','metacore','paper2_scotland2','datakeeper',
  'playlistcore','songcore','songdownloader','unicode','beatsaber-hook','tinyxml2','web-utils','beatsaverplusplus','song-details'])

// Staff can propose IDs only. The headset resolves the release and verifies its archive independently.
export function modOptions(feed) {
  const items=[]
  for(const [id,versions] of Object.entries(feed)){
    if(!modId.test(id)||core.has(id)||(blocked.has(id.toLowerCase())&&!effectVersions.has(id))||!versions)continue
    const keys=Object.keys(versions).filter(v=>/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(v))
      .sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))
    for(const version of keys){
      if(effectVersions.has(id)&&effectVersions.get(id)!==version)continue
      const m=versions[version]
      if(m?.id!==id||m.version!==version||m.modloader!=='Scotland2'||m.isLibrary||
        !/^[a-f0-9]{40}$/i.test(m.hash)||!/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/[^/?]+\.qmod(?:\?.*)?$/i.test(m.download))continue
      const deps=m.dependencies??[]
      if(!Array.isArray(deps)||deps.some(d=>typeof d?.id!=='string'||(d.required!==false&&blocked.has(d.id.toLowerCase()))))continue
      items.push({id,version,name:typeof m.name==='string'&&m.name.trim()||id})
      break
    }
  }
  return items.sort((a,b)=>a.name.localeCompare(b.name))
}

const remediation = action => action==='mod-disable' || action==='mod-remove'
const needsCatalog = action => action==='mod-add' || action==='mod-enable'

export function validSteps(steps, catalog) {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 8) return false
  if(steps.filter(s=>s?.action==='game-switch'||s?.action==='game-unmod').length>1)return false
  const seen = new Set()
  for (const step of steps) {
    if (!step || typeof step.action !== 'string' || !Object.hasOwn(actions,step.action)) return false
    if(Object.hasOwn(library,step.action)){
      if(!validLibraryStep(step))return false
      const key=[step.action,step.id,step.key].join(':')
      if(seen.has(key))return false
      seen.add(key)
      continue
    }
    const mod = step.action.startsWith('mod-')
    if (Object.keys(step).length !== (mod ? 2 : 1)) return false
    if (mod) {
      if (typeof step.id!=='string' || !modId.test(step.id)) return false
      // The device checks installation and core status again before applying the change.
      if (remediation(step.action)) {
        if (core.has(step.id) || step.id.toLowerCase()==='mbf_tools_recmod_1.40.8_7379') return false
      } else if (!catalog.has(step.id)) return false
    }
    const key = step.action + ':' + (mod ? step.id : '')
    if (seen.has(key)) return false
    seen.add(key)
  }
  return true
}

export function createService({store, upstream=fetch, now=Date.now, discordKey='', config={}}) {
  let options=[],expires=0,pending
  const {owner,clientId,clientSecret,chatKey,website,username,password}=config
  const validDiscord=id=>typeof id==='string' && /^[1-9][0-9]{16,19}$/.test(id)
  const access=async id=>id===owner?{support:true,analytics:true}:(await store.get(['member',id])).value
  const states=new Map()
  const callback=site+'/auth/callback'
  const redirect=(location,headers={})=>new Response(null,{status:303,headers:{location,...headers}})
  async function external(url,options){
    const response=await upstream(url,{redirect:'error',signal:AbortSignal.timeout(10000),...options})
    if(!response.ok) throw Error('Provider unavailable')
    return response.json()
  }
  const umami='http://umami-app-1:3000/api'
  let reportingSession, collecting=0
  async function reportingToken(){
    if(!reportingSession){
      reportingSession=external(umami+'/auth/login',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})
      }).then(result=>{
        if(!result.token) throw Error('Umami login failed')
        return result.token
      }).catch(error=>{reportingSession=undefined;throw error})
    }
    return reportingSession
  }
  async function catalog(){
    if(now()<expires)return options
    if(!pending)pending=(async()=>{
      try {
        const response=await upstream('https://mods.bsquest.xyz/1.40.8_7379.json',{signal:AbortSignal.timeout(10000)})
        if(!response.ok)throw Error()
        const fresh=modOptions(await response.json())
        if(!fresh.length)throw Error()
        options=fresh
        expires=now()+900000
      } catch {
        expires=now()+30000
      }
    })().finally(()=>{pending=null})
    await pending
    return options
  }
  const sessions = new Map(), attempts = new Map(), listeners = new Set()
  const encoder=new TextEncoder()
  async function credential(purpose) {
    const key=await crypto.subtle.importKey('raw',encoder.encode(discordKey),{name:'HMAC',hash:'SHA-256'},false,['sign'])
    const bytes=await crypto.subtle.sign('HMAC',key,encoder.encode(purpose))
    return 'Bearer '+Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
  }
  function announce(id) {
    for (const send of listeners) send(id)
  }
  function changed(id,revision) {
    announce(id)
    if(discordKey) return credential('refresh-player').then(authorization=>upstream('https://chat.mbf.tools/api/update',{
      method:'POST',headers:{authorization,'X-Conversation':id,'Content-Type':'application/json'},
      body:JSON.stringify({revision}),redirect:'error',signal:AbortSignal.timeout(12000)
    })).then(r=>r.ok).catch(()=>false)
  }
  function stream(sid,user) {
    let stop
    const body=new ReadableStream({
      start(controller) {
        const send=id=>{
          if(sessions.get(sid)!==user || user.until<=now()) return stop()
          if(controller.desiredSize>0)controller.enqueue(encoder.encode(id?'data: '+id+'\n\n':': connected\n\n'))
        }
        const timer=setInterval(()=>send(),20000)
        stop=()=>{clearInterval(timer);listeners.delete(send);try{controller.close()}catch{}}
        listeners.add(send)
        send()
      },
      cancel(){stop()}
    })
    return new Response(body,{headers:{'Content-Type':'text/event-stream','Cache-Control':'no-store'}})
  }
  const lifetime=7*86400000
  async function createPlan(steps,caseId) {
    const code=token()
    const scoped=steps.some(s=>Object.hasOwn(library,s.action))
    const route=caseId?{caseId}:{discord:true}
    await store.set(['plan',code],scoped?{steps,...route,expiresAt:now()+lifetime}:{steps},
      scoped?{expireIn:lifetime}:undefined)
    return code
  }
  const remote = async (key, path, body, method=body?'POST':'GET') => {
    const r = await upstream(chat+path, {
      method, redirect:'error', signal:AbortSignal.timeout(15000),
      headers:{'X-Admin-Key':key,'Content-Type':'application/json'},
      body:body ? JSON.stringify(body) : undefined
    })
    if (r.status===401 || r.status===403) throw error('Chat credentials need updating on the server.',503)
    if (r.status===409) throw error('This message changed. Refresh the conversation and try again.',409)
    if (!r.ok) throw error('Chat returned HTTP '+r.status+'. Check the conversation before retrying.',502)
    return r.json()
  }
  const cleanup = () => {
    for (const map of [sessions, attempts, states]) for (const [id, entry] of map) if (entry.until <= now()) map.delete(id)
  }
  async function handle(request, ip) {
    const {pathname:path,searchParams:q} = new URL(request.url)
    const method = request.method
    if (method==='GET' && path==='/health') return json({ok:true})
    if(method==='POST' && path==='/api/usage'){
      const screen=request.headers.get('x-mbf-screen')
      if(!website || request.headers.get('x-mbf-website')!==website || !usageScreens.has(screen) ||
         request.headers.has('origin') || q.size || Number(request.headers.get('content-length')||0)!==0)
        return error('Invalid usage event.',400)
      if(collecting>=16) return error('Busy.',429)
      collecting++
      try{
        // Rebuild the request so Umami only sees the relay's network identity.
        const response=await upstream(umami+'/send',{
          method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),
          headers:{'Content-Type':'application/json','User-Agent':'MBFTools/Android'},
          body:JSON.stringify({type:'event',payload:{website,hostname:'app.mbf.tools',url:'/'+screen}})
        })
        if(!response.ok || (await response.json()).beep) return error('Collection unavailable.',502)
        return new Response(null,{status:204})
      }catch{return error('Collection unavailable.',502)}
      finally{collecting--}
    }
    const result=/^\/plan\/([a-f0-9]{32})\/result\/([0-7])$/.exec(path)
    if(method==='POST'&&result){
      if(request.headers.has('origin')||request.headers.get('content-type')!=='application/json'||
          !(+request.headers.get('content-length')>0 && +request.headers.get('content-length')<=64000))return error('Invalid submission.')
      const [,code,index]=result
      const item=(await store.get(['plan',code])).value
      const step=item?.steps[index]
      if(!item?.caseId||!(item.expiresAt>now())||!Object.hasOwn(library,step?.action))return error('Unavailable.',404)
      const body=await request.json().catch(()=>null)
      if(typeof body?.result!=='string'||!body.result.trim()||body.result.length>12000||
          typeof body.attempt!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(body.attempt)||Object.keys(body).length!==2)
        return error('Invalid result.')
      const key=['result',item.caseId,item.expiresAt,code,index]
      const value={...body,label:describe(step),time:now()}
      const saved=await store.atomic().check({key,versionstamp:null}).set(key,value,{expireIn:lifetime}).commit()
      if(!saved.ok){
        const prior=(await store.get(key)).value
        if(prior?.attempt!==value.attempt||prior.result!==value.result)return error('Already submitted.',409)
      }else {
        await store.set(['last-result',item.caseId],{time:value.time,label:value.label},{expireIn:lifetime})
        announce(item.caseId)
      }
      return new Response(null,{status:204})
    }
    const plan = /^\/plan\/([a-f0-9]{32})$/.exec(path)
    if (method==='GET' && plan) {
      const item = (await store.get(['plan',plan[1]])).value
      if (!item || item.expiresAt<=now()) return error('This request is unavailable. Ask support for another one.',404)
      if (request.headers.get('accept')?.includes('application/json')) return json({steps:item.steps,expiresAt:item.expiresAt??neverExpires,
        ...(item.caseId?{case:item.caseId.slice(-8)}:item.discord?{discord:true}:{})})
      return new Response('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><title>Review support request</title><main class="login"><img src="/brand.png" alt="MBF Tools"><h1>Review on your Quest</h1><ol>'+
        item.steps.map(s=>'<li>'+describe(s)+'</li>').join('')+
        '</ol><p>Choose which steps to approve in MBF Tools. No information has been shared.</p><a class="primary" href="mbftools://staff-plan/'+plan[1]+'">Review in MBF Tools</a></main>',
        {headers:{'Content-Type':'text/html; charset=utf-8'}})
    }
    cleanup()
    if (!['GET','POST'].includes(method)) return error('Method not allowed.',405)
    if (method==='POST' && path==='/api/update') {
      if (!discordKey || request.headers.get('authorization')!==await credential('refresh-staff')) return error('Unauthorized.',401)
      const id=request.headers.get('x-conversation')
      if (!validId(id)) return error('Invalid conversation.')
      announce(id)
      return new Response(null,{status:204})
    }
    // Discord can create one review link. It cannot sign in, read chats or change mods.
    if (method==='POST' && path==='/api/discord/plan') {
      if (!discordKey || request.headers.has('origin') ||
          request.headers.get('authorization')!=='Bearer '+discordKey) return error('Unauthorized.',401)
      const action=request.headers.get('x-support-action')
      if(Object.hasOwn(library,action)){
        if(request.headers.get('content-type')!=='application/json'||!(+request.headers.get('content-length')>0&&+request.headers.get('content-length')<=1024))
          return error('Invalid step.')
        const step=await request.json().catch(()=>null)
        if(step?.action!==action||!validSteps([step],new Set()))return error('Invalid step.')
        return json({code:await createPlan([step])},201)
      }
      if (!['diagnostic','screenshot','video'].includes(action)) return error('Unknown request.')
      return json({code:await createPlan([{action}])},201)
    }
    let body = {}
    if (method==='POST') {
      if (request.headers.get('origin')!==site || request.headers.get('content-type')?.split(';')[0]!=='application/json') return error('Invalid origin or format.',403)
      if (+request.headers.get('content-length')>24000) return error('Too large.',413)
      const text = await request.text()
      if (text.length>24000) return error('Too large.',413)
      try {body=JSON.parse(text)} catch {return error('Invalid request.')}
      if (!body || typeof body!=='object') return error('Invalid request.')
    }
    const sid = request.headers.get('cookie')?.match(/(?:^|; *)__Host-staff=([a-f0-9]{32})(?:;|$)/)?.[1]
    if(method==='GET' && path==='/auth/discord'){
      if(!validDiscord(owner)||!clientId||!clientSecret) return redirect('/?error=config')
      const limit=attempts.get(ip) || {count:0,until:now()+300000}
      attempts.set(ip,limit)
      if(++limit.count>8) return error('Too many attempts. Try again in five minutes.',429)
      const state=token()
      states.set(state,{until:now()+300000})
      const params=new URLSearchParams({client_id:clientId,scope:'identify',response_type:'code',redirect_uri:callback,state})
      return redirect('https://discord.com/oauth2/authorize?'+params,{
        'Set-Cookie':'__Host-oauth='+state+'; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=300'
      })
    }
    if(method==='GET' && path==='/auth/callback'){
      const state=request.headers.get('cookie')?.match(/(?:^|; *)__Host-oauth=([a-f0-9]{32})(?:;|$)/)?.[1]
      if(!state || state!==q.get('state') || !states.delete(state) || !q.get('code')) return redirect('/?error=login')
      try{
        const auth=await external('https://discord.com/api/oauth2/token',{method:'POST',
          body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,grant_type:'authorization_code',
            redirect_uri:callback,code:q.get('code')})})
        if(!auth.access_token) return redirect('/?error=login')
        const {id,username}=await external('https://discord.com/api/v10/users/@me',{
          headers:{Authorization:'Bearer '+auth.access_token}})
        if(!validDiscord(id)||!username||!await access(id)) return redirect('/?error=denied')
        sessions.delete(sid)
        const session=token()
        sessions.set(session,{id,name:username,key:chatKey,until:now()+14400000})
        return redirect('/',cookie(session,14400))
      }catch{return redirect('/?error=login')}
    }
    if (method==='POST'&&path==='/api/logout') {
      sessions.delete(sid)
      return json({ok:true},200,cookie('',0))
    }
    const user=sessions.get(sid)
    if (!user) return error('Please sign in.',401)
    const rights=await access(user.id)
    if(!rights) return error('Access removed.',401)
    if(method==='GET' && path==='/api/me') return json({name:user.name,owner:user.id===owner,...rights})
    if(path==='/api/members'){
      if(user.id!==owner) return error('Only the owner can manage access.',403)
      if(method==='GET'){
        const members=[]
        for await(const {key,value} of store.list({prefix:['member']})){
          if(key[1]!==owner) members.push({id:key[1],...value})
        }
        return json(members)
      }
      const {id,support,analytics}=body
      if(!validDiscord(id)||id===owner||typeof support!=='boolean'||typeof analytics!=='boolean')
        return error('Enter a different Discord user ID and select permissions.')
      if(support||analytics) await store.set(['member',id],{support,analytics})
      else await store.delete(['member',id])
      for(const [key,session] of sessions) if(session.id===id) sessions.delete(key)
      return json({ok:true})
    }
    if(method==='GET' && path==='/api/analytics'){
      if(!rights.analytics) return error('Analytics access required.',403)
      if(!website||!username||!password) return error('Umami is not configured.',503)
      const endAt=now(), days=[1,7,30].includes(+q.get('days'))?+q.get('days'):7
      const base=umami+'/websites/'+encodeURIComponent(website)
      const range='?startAt='+(endAt-days*86400000)+'&endAt='+endAt
      try{
        const options={headers:{Authorization:'Bearer '+await reportingToken()}}
        const paths=await external(base+'/metrics'+range+'&type=path&limit=100',options)
        const screens=paths.filter(({x})=>x!=='/launch' && usageScreens.has(x.slice(1)))
          .map(({x,y})=>({name:x,views:Number(y)}))
        return json({launches:Number(paths.find(({x})=>x==='/launch')?.y??0),
          views:screens.reduce((sum,item)=>sum+item.views,0),screens})
      }catch{
        reportingSession=undefined
        return error('Could not load Umami data. Try again or check the reporting account.',502)
      }
    }
    if(!rights.support) return error('Support access required.',403)
    if(!chatKey) return error('Chat access is not configured.',503)
    if(method==='GET' && path==='/api/catalog'){
      const list=await catalog()
      return list.length?json(list):error('Mod list unavailable. Try again shortly.',503)
    }
    if(method==='GET' && path==='/api/events') return stream(sid,user)
    if (method==='GET' && path==='/api/inbox') {
      const {conversations}=await remote(user.key,'conversations')
      user.inbox=new Set(conversations.map(c=>c.id))
      const cases=await Promise.all(conversations.map(async c=>{
        const [{value:state},{value:receipt}]=await Promise.all([store.get(['case',c.id]),store.get(['last-result',c.id])])
        const newer=receipt?.time>c.lastMessageAt
        const time=newer?receipt.time:c.lastMessageAt
        return {id:c.id,name:c.name,preview:newer?'Quest response · '+receipt.label:c.lastMessagePreview,
          time,role:newer?'user':c.lastMessageRole,resolved:Boolean(state?.resolved && state.resolved>=time)}
      }))
      return json({cases:cases.sort((a,b)=>b.time-a.time),name:user.name})
    }
    const id=method==='GET'?q.get('id'):body.id
    if (!validId(id)) return error('Select a conversation.')
    if (method==='GET'&&path==='/api/thread') {
      const {messages}=await remote(user.key,'messages?conversationId='+encodeURIComponent(id))
      const state=(await store.get(['case',id])).value
      const results=[]
      for await(const {value} of store.list({prefix:['result',id]},{limit:64,reverse:true})){
        results.push({label:value.label,result:value.result,time:value.time})
      }
      results.sort((a,b)=>b.time-a.time)
      return json({results,messages:messages.map(({id,text,role,senderName,createdAt,editedAt,deletedAt,senderId})=>
        ({id,text,role,senderName,createdAt,editedAt,deletedAt,discord:senderId?.startsWith('discord:')})),note:state?.note||''})
    }
    if(method==='POST' && (path==='/api/edit'||path==='/api/delete')) {
      const edit=path==='/api/edit'
      if(!validId(body.messageId))return error('Select a message.')
      if(edit&&(typeof body.text!=='string'||!body.text.trim()||body.text.length>8000))return error('Enter up to 8,000 characters.')
      const {messages}=await remote(user.key,'messages?conversationId='+encodeURIComponent(id))
      const m=messages.find(item=>item.id===body.messageId)
      if(!m||m.deletedAt||body.revision!==(m.editedAt||m.createdAt))return error('This message changed. Reopen it and try again.',409)
      if(edit && m.role!=='support')return error('Only staff replies can be edited.',403)
      const fields={conversationId:id,messageId:m.id,expectedRevision:body.revision}
      if(edit)fields.text=body.text.trim()
      const result=await remote(user.key,'messages',fields,edit?'PATCH':'DELETE')
      const updated=result.message || {...m,...(edit?{text:fields.text,editedAt:now()}:{deletedAt:now()})}
      const revision=result.discordSync?undefined:{
        ...updated,id:m.id,role:m.role,conversationId:id,originalText:m.originalText||m.text,
        discordCorrection:m.senderId?.startsWith('discord:')||false
      }
      const delivery=changed(id,revision)
      return json({ok:true,discordSync:!!result.discordSync||!!(await delivery)})
    }
    if (method==='POST'&&path==='/api/case') {
      const state=(await store.get(['case',id])).value||{}
      if (typeof body.note==='string') state.note=body.note.slice(0,2000)
      if (typeof body.resolved==='boolean') state.resolved=body.resolved?now():0
      await store.set(['case',id],state,{expireIn:2592000000})
      return json({ok:true})
    }
    if (method==='POST' && path==='/api/reply') {
      if (typeof body.message!=='string'||body.message.length>3500) return error('Use up to 3,500 characters.')
      let text=body.message.trim()
      if (body.steps!==undefined) {
        const needsMods=Array.isArray(body.steps)&&body.steps.some(step=>needsCatalog(step?.action))
        const ids=new Set(needsMods?(await catalog()).map(m=>m.id):[])
        if (!validSteps(body.steps,ids)) return error('Check the requested actions.')
      }
      if (!text && !body.steps) return error('Write a message or choose an action.')
      if (!user.inbox?.has(id)) {
        const {conversations}=await remote(user.key,'conversations')
        user.inbox=new Set(conversations.map(c=>c.id))
        if (!user.inbox.has(id)) return error('Conversation not found.',404)
      }
      if (body.steps) {
        const code=await createPlan(body.steps,id)
        const summary=body.steps.map(describe).join(', ')
        text=[text,summary,'[Review in MBF Tools]('+site+'/plan/'+code+') You can skip any step.'].filter(Boolean).join('\n\n')
      }
      const result=await remote(user.key,'messages',{conversationId:id,role:'support',senderName:user.name,senderId:'staff-'+user.name.replace(/\W/g,'_'),text})
      changed(id)
      return json({ok:true,message:result.message})
    }
    return error('Unknown action.',404)
  }
  return async (req,ip='local')=>{
    try {return await handle(req,ip)}
    catch(e){return e instanceof Response?e:error('Support is temporarily unavailable. Check the thread before retrying.',502)}
  }
}
