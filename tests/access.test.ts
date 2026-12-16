import assert from 'node:assert/strict'
import {once} from 'node:events'
import test from 'node:test'
import {day,minute,rules} from '../src/rules.ts'
import {id,token} from '../server/database.ts'
import {serve} from '../server/http.ts'
import {identitySettings,verifiedIdentity} from '../server/identity.ts'
import {jobs} from '../server/jobs.ts'
import {type Effect,type View} from '../server/service.ts'
import {fixture} from './room.ts'

// 実運用の接続先・秘密値を受け取らない。署名の最終判定はスタブとし、ローカルの前提条件を検査する。
test('SEC01/19　プロジェクト・期限・署名なし・無効化を拒否し、別の本人として扱わない',async t=>{
  const {time,client,request,runtime}=fixture(t)
  const config=identitySettings({FIREBASE_PROJECT_ID:'local-fixture',FIREBASE_WEB_API_KEY:'fixture'.repeat(5)})!
  runtime.identity=config
  assert.throws(()=>identitySettings({FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:9099'}),/UNSAFE_EMULATOR/)
  assert.throws(()=>identitySettings({FIREBASE_PROJECT_ID:'invalid'}),/IDENTITY_CONFIG/)
  const a=await client()
  const claims={sub:'local',aud:config.projectId,iss:'https://securetoken.google.com/'+config.projectId,
    firebase:{sign_in_provider:'password'},email:'sample@example.invalid',email_verified:true,
    iat:time.now/1000,auth_time:time.now/1000,exp:time.now/1000+300}
  const encode=(value:unknown)=>Buffer.from(JSON.stringify(value)).toString('base64url')
  const sample=(v:Effect,empty=false)=>'Bearer '+[encode(empty?{alg:'none'}:{alg:'RS256',kid:'test'}),encode({...claims,...v}),empty?'':'test'].join('.')
  let calls=0
  const reject=async()=>{calls++;return new Response(null,{status:400})}
  for(const value of [sample({},true),sample({sub:''}),sample({exp:time.now/1000}),sample({aud:'other-project'}),sample({auth_time:time.now/1000-601})])
    await assert.rejects(verifiedIdentity(config,value,time.now,reject),/IDENTITY/)
  assert.equal(calls,0)
  const packet=a.packet('link',{name:'テスト',mode:'register'})
  for(const authorization of [sample({},true),sample({aud:'other-project'}),'Bearer invalid']){
    const res=await request(packet,{cookie:a.cookie,authorization})
    assert.equal(res.status,401)
    assert.deepEqual(await res.json(),{error:'IDENTITY'})
  }
  await assert.rejects(verifiedIdentity(config,sample({}),time.now,reject),/IDENTITY/)
  assert.equal(calls,1)
  for(const wrong of [{localId:'unrelated'},{disabled:true},{emailVerified:false}]){
    const users=[{localId:'local',email:claims.email,emailVerified:true,...wrong}]
    await assert.rejects(verifiedIdentity(config,sample({}),time.now,async()=>Response.json({users})),/IDENTITY/)
  }
  await a.act('state');assert.equal(a.view.account.linked,false)
  assert.equal((await request({op:'authSend',channel:'email'},{cookie:a.cookie})).status,200)
  assert.equal((await request({op:'authSend',channel:'email'},{cookie:a.cookie})).status,429)
  await a.act('state')
})

test('SEC02/03/04/05/06/08/12/15/17/18　隔離したHTTP APIで権限、再送の不変条件、他人の操作と回復を検査',{timeout:60000},async t=>{
  const {runtime,db,time}=fixture(t)
  const http=serve('dist',undefined,runtime)
  http.listen(0,'127.0.0.1')
  await once(http,'listening')
  t.after(()=>{http.close();http.closeAllConnections()})
  const address=http.address()
  assert.ok(address&&typeof address!=='string'&&address.address==='127.0.0.1')
  const origin='http://127.0.0.1:'+address.port,endpoint=new URL('/api/life',origin)
  assert.equal(endpoint.hostname,'127.0.0.1')
  const begin=performance.now(),timing:number[]=[],counts:Record<number,number>={}
  let count=0,active=0,peak=0
  async function request(payload:unknown,status:number,headers:Record<string,string>={}){
    assert.ok(++count<=180&&performance.now()-begin<55000)
    peak=Math.max(peak,++active);assert.ok(peak<=5)
    try{
      const response=await fetch(endpoint,{method:'POST',redirect:'error',headers:{origin,'Content-Type':'application/json',...headers},
        body:JSON.stringify(payload),signal:AbortSignal.timeout(5000)})
      assert.equal(response.status,status,String((payload as Effect).op))
      assert.match(response.headers.get('cache-control')!,/no-store/)
      counts[status]=(counts[status]??0)+1
      const body=await response.text()
      if(status!==200&&body)assert.match(body,/^\{"error":"[A-Z0-9_]+"\}$/)
      const result=body?JSON.parse(body):{}
      if(status===200)assert.ok(!('traits' in result.view.child)&&!('owner' in result.view.child))
      return {data:result as {view:View,result:Effect},cookie:response.headers.get('set-cookie')?.split(';')[0]}
    }finally{active--}
  }
  async function person(){
    const initial=await request({op:'boot'},200)
    let view=initial.data.view,cookie=initial.cookie!
    const packet=(op:string,body:Effect={})=>({op,body,scope:view.child.id,version:view.child.version,actionId:id()})
    const call=async(op:string,body:Effect={},status=200)=>{
      const result=await request(packet(op,body),status,{cookie})
      if(status===200){view=result.data.view;cookie=result.cookie??cookie}
      return result.data.result
    }
    return {call,packet,get view(){return view},get cookie(){return cookie}}
  }
  const a=await person(),b=await person(),c=await person()
  const owner=a.view.account.id,child=a.view.child.id,initial=a.view.wallet.free
  const old=a.cookie
  await request(a.packet('state'),401)
  await request(a.packet('state'),401,{cookie:'room_personal='+token()})
  for(const headers of [{origin:'null'},{origin:'https://unrelated.invalid'},{'sec-fetch-site':'cross-site'}] as Record<string,string>[])
    await request(a.packet('state'),403,{cookie:old,...headers})
  await request(a.packet('room'),415,{cookie:old,'content-type':'text/plain'})
  const claimed=await request(a.packet('state'),200,{cookie:old,'oai-authenticated-user-id':'not-hosted','oai-authenticated-user-email':'invalid@example.invalid'})
  assert.equal(claimed.data.view.account.signedIn,false)
  await a.call('link',{mode:'register',key:token(),name:'<b>名前</b>'},400)
  await a.call('link',{mode:'register',key:token(),name:'A'})
  await request(a.packet('state'),401,{cookie:old})
  await a.call('link',{mode:'register',key:token(),name:'別名'},409)
  await b.call('link',{mode:'register',key:token(),name:'B'})
  await c.call('link',{mode:'register',key:token(),name:'C'})
  await request(a.packet('room',{room:'peach'}),409,{cookie:b.cookie})
  for(const op of ['state','room','outfit','knowledge','notices','drawHistory','clearHistory'])
    await b.call(op,{ownerId:owner,scope:child},400)
  await a.call('room',{room:'sunny',role:'admin',balance:1,debug:true},400)
  await a.call('debugTraits',{},404)
  for(const room of [false,4,[],{room:'peach'},"O'Reilly",null])await a.call('room',{room},400)
  await a.call('turn',{turnId:id(),conversationId:id(),message:'あ'.repeat(6000)},413)
  await a.call('draw',{pool:rules.economy.pool,kind:'one',rarity:'SSR'},400)
  await a.call('relation',{peer:b.view.account.id,category:'family'},404)
  const {group}=await a.call('createGroup',{name:"O'Reilly"})
  assert.equal((await a.call('groups')).groups instanceof Array,true)
  await c.call('post',{group,text:'未参加'},404)
  await c.call('messages',{group},404)
  const {code}=await a.call('invite')
  await b.call('join',{code,role:'admin'},400)
  const {proof}=await b.call('join',{code});await b.call('join',{code,proof})
  const letter={id:id(),peer:b.view.account.id,body:'テスト用の手紙',purpose:'お手紙'}
  await a.call('letter',{...letter,proof:(await a.call('letter',letter)).proof})
  await b.call('mail')
  await c.call('openLetter',{id:letter.id},404)
  assert.equal((await b.call('openLetter',{id:letter.id})).body,letter.body)
  const values=()=>db.atomic(async tx=>({
    accounts:(await tx.list('account',{})).length,
    entries:(await tx.list('ledger',{owner})).length,
    items:(await tx.list('entitlement',{owner})).length
  }))
  assert.deepEqual(await values(),{accounts:3,entries:2,items:0})
  const purchase=a.packet('draw',{pool:rules.economy.pool,kind:'ten'})
  const draws=await Promise.all([1,2,3].map(()=>request(purchase,200,{cookie:a.cookie})))
  assert.equal(draws.filter(d=>d.data.result.replayed).length,2)
  await a.call('state')
  assert.equal(a.view.wallet.free,initial-rules.economy.ten)
  assert.deepEqual(await values(),{accounts:3,entries:3,items:10})
  const preview={pool:rules.economy.pool}
  for(let i=0;i<12;i++)await a.call('previewDraw',preview)
  await Promise.all([...Array.from({length:4},()=>a.call('previewDraw',preview,429)),b.call('room',{room:'lilac'})])
  assert.equal(b.view.child.room,'lilac')
  time.now+=minute
  await a.call('previewDraw',preview)
  assert.deepEqual(await values(),{accounts:3,entries:3,items:10})
  for(let n=0;n<60;n++){
    const at=performance.now()
    await b.call('room',{room:n%2?'sunny':'peach'})
    timing.push(performance.now()-at)
  }
  const p95=timing.sort((a,b)=>a-b)[Math.ceil(timing.length*.95)-1]
  assert.ok(p95<1000)
  console.log('ローカルHTTP',JSON.stringify({requests:count,peak,counts,elapsedMs:Math.ceil(performance.now()-begin),saves:timing.length,p95ms:Number(p95.toFixed(2))}))
})

test('SEC10/17/20　通常版の分離、通知先の制限、本人同意と90日経過時の削除',async t=>{
  let sent=0
  const {client,db,time,runtime}=fixture(t,{push:{publicKey:'stub',send:async()=>{sent++;return 201}}},'standard')
  const user=await client('テスト')
  assert.equal(user.view.mode,'standard')
  assert.equal(user.view.wallet.free,5000)
  assert.equal(user.view.research,false)
  await user.act('demoChat',{message:'こんにちは'},403)
  await user.act('startAd',{},404)
  await user.act('quote',{},404)
  await user.act('beginOrder',{product:'points'},404)
  await user.act('debugTraits',{},404)
  for(const endpoint of ['http://127.0.0.1/unused','https://invalid.example/unused','data:text/plain,sample']){
    await user.act('pushOn',{subscription:{endpoint,expirationTime:null,keys:{auth:'k'.repeat(22),p256dh:'B'.repeat(87)}}},400)
  }
  assert.equal(sent,0)
  assert.deepEqual(await db.atomic(tx=>tx.list('subscription',{})),[])
  const body={turnId:id(),conversationId:id(),message:'自分のお部屋だけ'}
  await user.act('turn',body);await user.act('talked',{...body,reply:'おかえり。'})
  await user.act('research',{allow:true})
  await user.act('research',{allow:false})
  assert.equal(user.view.research,false)
  assert.equal((await db.atomic(tx=>tx.list('consent',{owner:user.user}))).length,2)
  const rows=()=>db.atomic(tx=>tx.list('history',{owner:user.child.id}))
  time.now+=90*day-1
  await jobs(runtime);assert.equal((await rows()).length,1)
  time.now++
  await jobs(runtime);assert.equal((await rows()).length,0)
  assert.ok(await db.atomic(tx=>tx.get('companion',user.child.id)))
  runtime.devAdmin=user.user
  assert.ok((await user.act('debugTraits')).traits)
  const other=await client('別の本人')
  await other.act('debugTraits',{},404)
  runtime.hosted=true
  // PC用の認可情報はホスト上で受理しない。
  await user.act('state',{},401)
})
