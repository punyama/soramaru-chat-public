import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {durationMs,type Companion} from '../server/growth.ts'
import {library} from '../server/lessons.ts'
import {hour,rules} from '../src/rules.ts'
import {id} from '../server/database.ts'
import {mockPayment} from '../server/mock-payment.ts'
import {eventNames,putPayment,type Notice,type Order,type Payment} from '../server/commerce.ts'
import type {Grant} from '../server/companion.ts'
import {api,command} from '../server/service.ts'
import {jobs} from '../server/jobs.ts'
import {openDatabase} from '../server/sqlite.ts'
import {accept,connect,fixture,offer,origin,type Client} from './room.ts'

const route='/api/payments/webhook'
function store(t:TestContext){
  const payments=mockPayment(),room=fixture(t,{payments},'mock')
  const {db,time,runtime}=room
  const order=(key:string)=>db.atomic(tx=>tx.need<Order>('order',key))
  const grants=(a:Client)=>db.atomic(tx=>tx.list<Grant>('entitlement',{owner:a.user}))
  async function begin(a:Client,product='holiday'){
    const {orderId}=await a.act('beginOrder',{product})
    return order(String(orderId))
  }
  async function pay(a:Client,product='holiday'){
    const o=await begin(a,product)
    await a.act('mockCheckout',{orderId:o.orderId,action:'paid'})
    await a.act('state')
    return o
  }
  async function notify(o:Order,status:Payment['status'],providerAt=time.now){
    return db.atomic(async tx=>{
      const p=await tx.need<Payment>('payment',o.paymentId)
      p.status=status;p.providerAt=providerAt
      putPayment(tx,p)
      return {id:id(),type:eventNames[status],livemode:false,created:Math.floor(providerAt/1000),data:{object:p}} as Notice
    })
  }
  async function send(event:Notice,status=200,kind='',env=runtime){
    const {bytes,signature}=payments.sign(event,time.now+(kind==='late'?-301000:kind==='future'?301000:0))
    if(kind==='body')bytes[10]^=1
    const res=await api(env,new Request(origin+route,{method:'POST',headers:{'stripe-signature':kind==='header'?'':signature},body:new Uint8Array(bytes)}))
    assert.equal(res.status,status,JSON.stringify({status:res.status,answer:await res.json()}))
  }
  return {...room,grants,order,begin,pay,notify,send}
}

test('AC44/48/53　通常版・仮公開・別環境での操作と紹介・贈り物経由の譲渡を拒否',async t=>{
  const {client,file,send,notify,begin,grants,runtime,pay}=store(t)
  assert.deepEqual(rules.commerce,{mode:'off',transferable:false,resaleEnabled:false,cashoutEnabled:false})
  const guest=await client()
  await guest.act('beginOrder',{product:'holiday'},403)
  const a=await client('青'),b=await client('緑')
  for(const op of ['transfer','cashout','resale','adjust','grant'])await a.act(op,{peer:b.user},404)
  await a.act('gift',{item:'diary',peer:b.user},400)
  await a.act('beginOrder',{product:'holiday',amount:0},400)
  await a.act('beginOrder',{product:'other'},400)
  const o=await begin(a)
  assert.equal((await begin(a)).orderId,o.orderId)
  await b.act('mockCheckout',{orderId:o.orderId,action:'paid'},404)
  const paid=await notify(o,'paid')
  await send(paid,404,'',{...runtime,hosted:true})
  await send(paid,404,'',{...runtime,payments:undefined})
  assert.deepEqual(await grants(a),[])
  await send(paid)
  await a.act('state')
  await a.act('beginOrder',{product:'holiday'},409)
  await a.act('gift',{item:'beret',peer:b.user},400)
  await b.act('gift',{item:'beret'},403)
  await pay(b,'night')
  for(const space of ['personal','test','live'] as const){
    const other=openDatabase(file,space);t.after(()=>other.close())
    const env={...runtime,db:other.database}
    await send(paid,404,'',env)
    await other.database.atomic(async tx=>{
      for(const kind of ['order','payment','entitlement','companion','identity'] as const)assert.deepEqual(await tx.list(kind,{}),[])
    })
    const next=await command(env,{cookie:a.cookie,secure:true,hosted:false},{op:'boot'})
    assert.notEqual(next.response.view.account.id,a.user)
    assert.equal(next.response.view.mock,false)
    assert.ok(!next.response.view.child.owned.includes('beret'))
  }
  const regular=fixture(t)
  const real=await regular.client('通常')
  await real.act('orders',{},404)
  await real.act('beginOrder',{product:'night'},404)
  await real.act('mockCheckout',{orderId:o.orderId,action:'paid'},404)
})

test('AC44/45　戻り画面を経由せず、署名、時刻、金額、通貨、購入者と台帳を確認。2接続の並行通知は明細ごと1件',async t=>{
  const {client,db,file,begin,notify,send,order,grants,runtime}=store(t)
  const a=await client('青')
  const initial=a.child.bond,o=await begin(a)
  assert.equal(o.amount,450)
  assert.equal(o.space,'mock')
  assert.deepEqual(o.lines.map(l=>l.item),['beret','travel','diary'])
  const pending=await notify(o,'pending')
  const fake={...pending,id:id(),data:{object:{...pending.data.object,status:'paid' as const}}}
  await send(fake)
  assert.equal((await order(o.orderId)).status,'pending')
  assert.deepEqual(await grants(a),[])
  const paid=await notify(o,'paid')
  for(const kind of ['late','future','body','header'])await send(paid,400,kind)
  await send({...paid,livemode:true} as unknown as Notice,400)
  for(const patch of [{amount:1},{currency:'usd'},{owner:id()},{space:'live'},{product:'night'},{paymentId:id()},{orderId:id()}]){
    await send({...paid,data:{object:{...paid.data.object,...patch} as Payment}},patch.orderId||patch.paymentId?404:patch.space||patch.currency?400:409)
  }
  assert.deepEqual(await grants(a),[])
  const other=openDatabase(file,'mock');t.after(()=>other.close())
  const second={...runtime,db:other.database}
  const parallel={...paid,id:id(),type:'checkout.session.completed'}
  await Promise.all([send(paid),send(paid,200,'',second),send(parallel),send(parallel,200,'',second)])
  await send(pending);await send(paid)
  await send({...paid,type:'checkout.session.completed'},409)
  assert.deepEqual((await grants(a)).map(g=>g.line).sort(),o.lines.map(l=>l.id).sort())
  const ready=await order(o.orderId)
  assert.equal(ready.status,'paid')
  assert.equal((await db.atomic(tx=>tx.list('payment',{tag:'verified'}))).length,4)
  await a.act('state')
  assert.equal(a.child.bond,initial)
  assert.deepEqual(a.child.look,{})
  assert.equal(a.child.reading,undefined)
  assert.ok(a.child.owned.includes('beret'))
  assert.ok(a.child.owned.includes('travel'))
})

test('AC45　支払取消・失敗・期限切れ、先に返金が確定した注文、通知前の停止と再開',async t=>{
  const {client,time,begin,order,notify,send,grants,runtime,db}=store(t)
  const a=await client('あお')
  for(const action of ['cancelled','failed','expired'] as const){
    const o=await begin(a)
    if(action==='expired')time.now+=hour
    await a.act('mockCheckout',{orderId:o.orderId,action:action==='expired'?'paid':action})
    assert.equal((await order(o.orderId)).status,action)
    assert.deepEqual(await grants(a),[])
    await a.act('mockCheckout',{orderId:o.orderId,action:'paid'},409)
  }
  const o=await begin(a),first=await notify(o,'paid'),refund=await notify(o,'refunded')
  await send(refund);await send(first);await send({...first,id:id()})
  assert.equal((await order(o.orderId)).status,'refunded')
  assert.deepEqual(await grants(a),[])
  await a.act('state')
  const next=await begin(a,'night')
  await command(runtime,{cookie:a.cookie,secure:true,hosted:false},a.packet('mockCheckout',{orderId:next.orderId,action:'paid'}))
  assert.equal((await order(next.orderId)).status,'pending')
  assert.equal((await db.atomic(tx=>tx.list('outbox',{tag:'mock'}))).length,1)
  const restarted={...runtime,payments:mockPayment()}
  await Promise.all([jobs(restarted),jobs(restarted)])
  assert.equal((await order(next.orderId)).status,'paid')
  assert.equal((await grants(a)).length,1)
  assert.equal((await db.atomic(tx=>tx.list('outbox',{tag:'mock'}))).length,0)
})

test('AC46/47/51/52　返金は確定時にだけ反映。保有中の進捗・無料の品を残し、訪問先やコーデの失効品を取り除く',async t=>{
  const {client,time,pay,notify,send,order,grants,db}=store(t)
  const a=await client('あお'),b=await client('みどり')
  await connect(a,b)
  const o=await pay(a)
  const bought=await notify(o,'paid')
  const look={head:'beret',hand:'diary'}
  await a.act('outfit',{look})
  await a.act('preset',{slot:'1',look})
  await a.act('reading',{book:'travel',mode:'read'})
  const visit=await offer(a,b)
  await accept(b,visit)
  assert.deepEqual(b.view.stay?.profile.look,look)
  const at=time.now
  const unit=durationMs(await db.atomic(tx=>tx.need<Companion>('companion',a.child.id)),library.travel[0])
  time.now+=hour
  const refund=await notify(o,'refunded')
  time.now+=unit-hour/2
  await send(refund)
  const end=time.now
  await a.act('state');await b.act('state')
  assert.equal((await order(o.orderId)).providerAt,at+hour)
  assert.equal((await order(o.orderId)).revokedAt,end)
  assert.equal(a.child.xp.english,6)
  assert.equal(a.child.pages.travel.index,1)
  assert.equal(a.child.pages.travel.ms,30*60_000)
  assert.equal(a.child.reading,undefined)
  assert.deepEqual(a.child.look,{hand:'diary'})
  assert.deepEqual(b.view.stay?.profile.look,{hand:'diary'})
  assert.deepEqual(a.child.presets['1'],{hand:'diary'})
  await a.act('reading',{book:'travel',mode:'read'},403)
  time.now+=3*hour
  await send(bought);await send(refund);await send({...refund,id:id()})
  assert.equal((await order(o.orderId)).revokedAt,end)
  assert.ok((await grants(a)).every(g=>g.revokedAt===end))
  await pay(a)
  await b.act('state')
  assert.deepEqual(b.view.stay?.profile.look,{hand:'diary'})
  assert.equal(a.child.pages.travel.index,1)
  assert.equal(a.child.xp.english,6)
  await a.act('reading',{book:'travel',mode:'read'})
  time.now+=unit-hour/2
  await a.act('state')
  assert.equal(a.child.xp.english,12)
  assert.equal(a.child.learnedCount,2)
  assert.equal(a.child.pages.travel.index,2)
  time.now+=6*unit
  await a.act('state')
  const previous=a.child.xp.english
  await a.act('reading',{book:'travel',mode:'read'})
  time.now+=unit
  await a.act('state')
  assert.equal(a.child.xp.english,previous+2)
})

test('AC46/52　同じ教材を2経路で取得。片方だけの失効なら読書は止まらず、最後の失効で停止',async t=>{
  const {client,time,pay,grants}=store(t)
  const a=await client('あお')
  const book=await pay(a,'journey'),set=await pay(a)
  await a.act('reading',{book:'travel',mode:'read'})
  time.now+=hour
  await a.act('mockCheckout',{orderId:set.orderId,action:'revoked'})
  await a.act('state')
  assert.equal(a.child.reading,'travel')
  assert.ok(!a.child.owned.includes('beret'))
  assert.equal((await grants(a)).filter(g=>!g.revokedAt).length,1)
  time.now+=70*60_000
  await a.act('mockCheckout',{orderId:book.orderId,action:'refunded'})
  await a.act('state')
  assert.equal(a.child.xp.english,6)
  assert.equal(a.child.reading,undefined)
  assert.ok(!a.child.owned.includes('travel'))
})
