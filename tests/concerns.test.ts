import test from 'node:test'
import assert from 'node:assert/strict'
import {day,hour,minute,rules} from '../src/rules.ts'
import {id} from '../server/database.ts'
import {availableAt,thanks,type Concern} from '../server/concerns.ts'
import {jobs} from '../server/jobs.ts'
import {sender,type Delivery,type Outbox} from '../server/push.ts'
import {openDatabase} from '../server/sqlite.ts'
import {fixture,type Client} from './room.ts'

const b64=(bytes:ArrayBuffer|Uint8Array)=>Buffer.from(bytes instanceof ArrayBuffer?new Uint8Array(bytes):bytes).toString('base64url')
async function keys(){
  const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
  return {raw:b64(await crypto.subtle.exportKey('raw',pair.publicKey)),secret:(await crypto.subtle.exportKey('jwk',pair.privateKey)).d!}
}
async function subscription(){
  return {endpoint:'https://fcm.googleapis.com/fcm/send/'+id(),expirationTime:null,
    keys:{p256dh:(await keys()).raw,auth:b64(crypto.getRandomValues(new Uint8Array(16)))}}
}
const fake=(fn:(req:Delivery)=>Promise<number>)=>({random:()=>0,push:{publicKey:'stub',send:fn}})
async function enable(a:Client){
  const device=await subscription()
  await a.act('pushOn',{subscription:device})
  return device
}

test('AC25〜27　通知なしでも相談は一度だけ。同じSQLiteを開き直しても予定を引き継ぎ、時差で上限は復活しない',async t=>{
  const room=fixture(t,{random:()=>.45}),{db,time,client,runtime}=room,a=await client()
  const scheduled=a.view.notifications.scheduledAt!
  assert.equal(a.view.notifications.enabled,false)
  assert.equal(a.view.notifications.publicKey,undefined)
  const other=openDatabase(room.file)
  try{
    runtime.db=other.database;runtime.random=()=>.85
    await a.act('state')
    assert.equal(a.view.notifications.scheduledAt,scheduled)
  }finally{runtime.db=db;other.close()}
  await a.act('noticeSettings',{zone:'Asia/Tokyo',start:'10:00',end:'20:00',weekly:3})
  assert.equal(a.view.notifications.scheduledAt,scheduled)
  const times:number[]=[]
  for(let n=0;n<6;n++){
    time.now=a.view.notifications.scheduledAt!
    times.push(time.now)
    await jobs(runtime);await a.act('state')
    const eventId=a.view.notifications.current!.id
    assert.equal((await db.atomic(tx=>tx.list('concern',{tag:'available'}))).length,1)
    const bond=a.child.bond
    await a.act('dismissConcern',{eventId});assert.equal(a.child.bond,bond)
    if(n===0)await a.act('noticeSettings',{zone:'America/New_York',start:'10:00',end:'20:00',weekly:3})
  }
  assert.deepEqual(times.map(n=>new Date(n+9*hour).getUTCHours()),[13,17,21,1,5,9])
  assert.ok(times.slice(1).every((n,i)=>n-times[i]===4*hour))
  assert.equal(availableAt([0,day,2*day],3,7*day-1),7*day)
  assert.equal(availableAt([0,day,2*day],3,7*day),7*day)
  assert.equal(availableAt([0],3,day-1),day)
  assert.equal(availableAt([0],3,day),day)
})
test('AC28/29/30　2台の同時回答は1件。お礼の生成失敗は定型文。期限切れ・他人のクリックは非表示',async t=>{
  const {client,db,time,request}=fixture(t,{random:()=>0,thank:()=>{throw Error('stub')}})
  const a=await client(),key=await a.register('a'),b=await client(),other=await client()
  await b.act('link',{mode:'recover',key,keep:'account',target:a.child.id})
  time.now=a.view.notifications.scheduledAt!
  await a.act('state');await b.act('state')
  const eventId=a.view.notifications.current!.id
  assert.equal((await other.act('openConcern',{eventId})).available,false)
  assert.equal((await a.act('openConcern',{eventId})).available,true)
  const results=await Promise.all([a,b].map((x,i)=>request(x.packet('answerConcern',{eventId,choice:i+1}),{cookie:x.cookie})))
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
  assert.equal(((await results.find(r=>r.ok)!.json()) as {result:{thanks:string}}).result.thanks,thanks)
  await a.act('state')
  assert.equal(a.child.bond,61);assert.equal(a.child.xp.care,2);assert.equal(a.child.xp.language,0)
  assert.equal(a.view.wallet.sendFree,15);assert.equal(a.view.wallet.free,9999999+15)
  await a.act('answerConcern',{eventId,choice:4},409)
  const stored=await db.atomic(tx=>tx.need<Concern>('concern',eventId))
  assert.equal(stored.status,'answered');assert.equal(stored.rewarded,true)
  assert.equal((await db.atomic(tx=>tx.list('reward',{owner:a.user,tag:'concern'}))).length,1)
  time.now=a.view.notifications.scheduledAt!
  await a.act('state')
  const expired=a.view.notifications.current!
  time.now=expired.opensAt+12*hour
  assert.equal((await a.act('openConcern',{eventId:expired.id})).available,false)
  assert.equal((await db.atomic(tx=>tx.need<Concern>('concern',expired.id))).status,'expired')
})
test('AC29/49　本人の未回答相談への初回Push・並行ジョブ・429再試行・410の購読破棄',async t=>{
  const calls:Delivery[]=[]
  const {client,runtime,db,time}=fixture(t,fake(async d=>{calls.push(d);return calls.length===1?429:410}))
  const a=await client()
  const bad=await subscription()
  for(const endpoint of ['https://localhost/test','https://fcm.googleapis.com@rejected.test/test','http://fcm.googleapis.com/test','https://fcm.googleapis.com.evil.test/test'])
    await a.act('pushOn',{subscription:{...bad,endpoint}},400)
  await enable(a)
  time.now=a.view.notifications.scheduledAt!
  await Promise.all([jobs(runtime),jobs(runtime)])
  assert.equal(calls.length,1);assert.equal(calls[0].ttl,1800)
  await a.act('state')
  assert.equal(a.view.notifications.current!.id,calls[0].eventId)
  time.now+=minute-1;await jobs(runtime);assert.equal(calls.length,1)
  time.now++;await jobs(runtime);assert.equal(calls.length,2)
  assert.equal(calls[1].eventId,calls[0].eventId);assert.equal(calls[1].ttl,1740)
  assert.equal((await db.atomic(tx=>tx.list('subscription',{}))).length,0)
  assert.equal((await db.atomic(tx=>tx.list<Outbox>('outbox',{})))[0].state,'expired')
  await jobs(runtime);assert.equal(calls.length,2)
})
test('AC25/27/29　おやすみ、OFF、7日休止、時間外、失効で送らない。事前に届いた相談は休止中にも回答できる',async t=>{
  for(const mode of ['sleep','off','late','away','expired','window']){
    let sent=0
    const {client,runtime,time}=fixture(t,fake(async()=>{sent++;return 201}))
    const a=await client()
    const sub=await subscription()
    await a.act('pushOn',{subscription:{...sub,expirationTime:mode==='expired'?time.now+minute:null}})
    const at=a.view.notifications.scheduledAt!
    time.now=at+(mode==='away'?7*day:mode==='late'?hour:0)
    await a.act('state')
    const eventId=a.view.notifications.current!.id
    if(mode==='sleep')await a.act('sleep',{on:true})
    if(mode==='off')await a.act('pushOff')
    if(mode==='window')await a.act('noticeSettings',{zone:'Asia/Tokyo',start:'14:00',end:'15:00',weekly:1})
    await jobs(runtime)
    assert.equal(sent,0,mode)
    if(mode==='sleep'){
      await a.act('answerConcern',{eventId,choice:1})
      assert.equal(a.view.notifications.scheduledAt,undefined)
      time.now+=8*day;await jobs(runtime);await a.act('state')
      assert.equal(a.view.notifications.current,undefined)
      await a.act('sleep',{on:false})
      assert.ok(a.view.notifications.scheduledAt!>time.now)
    }
  }
})
test('AC30/49　実際のVAPIDとaes128gcm生成、送信先だけ模擬。時間帯の残り秒を上限とする',async t=>{
  const pair=await keys()
  let sends=0
  const push=sender({VAPID_PRIVATE_KEY:pair.secret,VAPID_PUBLIC_KEY:pair.raw,VAPID_SUBJECT:'mailto:push@example.test'},async(url,options)=>{
    sends++
    const headers=new Headers(options!.headers)
    assert.ok(String(url).startsWith('https://fcm.googleapis.com/'))
    assert.match(headers.get('authorization')!,/^vapid t=/)
    assert.equal(headers.get('ttl'),'60')
    assert.equal(headers.get('content-encoding'),'aes128gcm')
    assert.equal(headers.get('topic')!.length,32)
    assert.equal(options!.redirect,'error')
    assert.doesNotMatch(Buffer.from(options!.body as Uint8Array).toString(),/お花|友人|相談|eventId/)
    return new Response(null,{status:201})
  })
  const {client,time,db,runtime}=fixture(t,{push,random:()=>.9999})
  const a=await client()
  await a.act('noticeSettings',{zone:'Asia/Tokyo',start:'08:00',end:'13:01',weekly:3})
  await enable(a);time.now=a.view.notifications.scheduledAt!
  await jobs(runtime)
  assert.equal(sends,1)
  assert.equal((await db.atomic(tx=>tx.list<Outbox>('outbox',{})))[0].state,'sent')
})

test('AC27　通知設定の最短時間と週の回数をサーバーで判定し、範囲外の要求で予約が変わらない',async t=>{
  const {client}=fixture(t,{random:()=>.5}),a=await client()
  const {maxPushPerRolling7Days:max,minimumWindowMinutes:min}=rules.notifications
  const settings={zone:'Asia/Tokyo',start:'10:00',end:'10:'+min,weekly:max}
  await a.act('noticeSettings',settings)
  const before=a.view.notifications
  for(const weekly of [0,max+1,1.5,'1'])await a.act('noticeSettings',{...settings,weekly},400)
  const invalid=await a.act('noticeSettings',{...settings,end:'10:'+(min-1)},400)
  assert.equal(invalid.error,'WINDOW')
  await a.act('state')
  assert.deepEqual(a.view.notifications,before)
})

test('AC-13　21→1→5→9時で最古だけ失効し、後から届いた相談に答えても未回答を維持',async t=>{
  const {client,time,db}=fixture(t)
  time.now=Date.UTC(2026,11,15,11,59)
  const a=await client(),first=time.now+minute
  assert.equal(a.view.notifications.queue.length,0)
  for(let i=0;i<4;i++){
    time.now=first+4*i*hour
    await a.act('state')
    const q=a.view.notifications.queue
    assert.equal(q.length,Math.min(i+1,3))
    assert.ok(q.every(e=>e.choices.length===4))
  }
  const rows=await db.atomic(tx=>tx.list<Concern>('concern',{owner:a.user}))
  assert.equal(rows.length,4);assert.equal(rows[0].reason,'overflow')
  await a.act('answerConcern',{eventId:rows[0].id,choice:1},409)
  for(const choice of [0,5,1.5,'1',null])await a.act('answerConcern',{eventId:rows[2].id,choice},400)
  await a.act('answerConcern',{eventId:rows[2].id,choice:4})
  time.now+=4*hour;await a.act('state')
  assert.deepEqual(a.view.notifications.queue.map(q=>q.opensAt),[first+4*hour,first+12*hour,first+16*hour])
  time.now+=180*day;await a.act('state')
  assert.deepEqual(a.view.notifications.queue.map(q=>q.opensAt),[time.now-8*hour,time.now-4*hour,time.now])
  assert.equal((await db.atomic(tx=>tx.list<Concern>('concern',{owner:a.user}))).length,8)
})
test('AC-14　前日の3件と当日6件のすべてに報酬。なかよしだけは日次+6まで',async t=>{
  const {client,db,time}=fixture(t,{random:()=>0})
  const a=await client()
  time.now=Date.UTC(2026,11,15,15)
  await a.act('state')
  const before=a.view.wallet.free
  for(let i=0;i<9;i++){
    if(i>=3){time.now=a.view.notifications.scheduledAt!;await a.act('state')}
    const e=a.view.notifications.current!
    const action=a.packet('answerConcern',{eventId:e.id,choice:i%4+1})
    const result=await a.send(action)
    assert.ok(String(result.thanks).includes(e.choices[i%4]))
    assert.equal((await a.send(action)).replayed,true)
  }
  assert.equal(a.view.wallet.free,before+9*15);assert.equal(a.child.bond,66)
  assert.equal(a.child.xp.care,18)
  assert.equal((await db.atomic(tx=>tx.list('ledger',{owner:a.user,tag:'question'}))).length,9)
})
test('AC-15　夜間2枠は蓄積のみ。朝の1件は非公開のIDだけで、睡眠中の枠は後から作らない',async t=>{
  const calls:Delivery[]=[]
  const {client,runtime,time}=fixture(t,fake(async d=>{calls.push(d);return 201}))
  time.now=Date.UTC(2026,11,15,15)
  const a=await client()
  await enable(a)
  for(let i=0;i<3;i++){time.now=a.view.notifications.scheduledAt!;await jobs(runtime);await a.act('state')}
  assert.equal(calls.length,1)
  assert.equal(calls[0].eventId,a.view.notifications.queue[2].id)
  const before=a.view.notifications.queue
  await a.act('sleep',{on:true});time.now+=40*day;await a.act('sleep',{on:false})
  assert.deepEqual(a.view.notifications.queue,before)
  time.now+=4*hour;await a.act('state')
  assert.equal(a.view.notifications.queue[0].id,before[1].id)
})

test('AUTH05　登録・期限前再発行では本人の通知を維持し、別の子に切り替わる復元とログアウトでは解除',async t=>{
  const {client,time,db}=fixture(t,fake(async()=>201))
  const a=await client()
  const devices=()=>db.atomic(tx=>tx.list<{owner:string,session:string,child:string}>('subscription',{}))
  await enable(a)
  const before=(await devices())[0]
  const key=await a.register('元の子')
  const after=(await devices())[0]
  assert.notEqual(before.session,after.session)
  assert.equal(before.child,after.child)
  assert.equal(after.owner,a.user)
  assert.ok(await db.atomic(tx=>tx.get('session',after.session)))
  const guest=await client()
  await enable(guest)
  await guest.act('link',{mode:'recover',key,target:a.child.id,keep:'account'})
  assert.equal((await devices()).length,1)
  time.now+=345*day
  await a.act('boot')
  const [renewed]=await devices()
  assert.notEqual(renewed.session,after.session)
  assert.ok(await db.atomic(tx=>tx.get('session',renewed.session)))
  await a.act('logout')
  assert.deepEqual(await devices(),[])
})
