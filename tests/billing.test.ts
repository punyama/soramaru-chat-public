import assert from 'node:assert/strict'
import test,{type TestContext} from 'node:test'
import {day,minute,relations,rules,type Relation} from '../src/rules.ts'
import {allocate,purchasePercent,type contract,type quote} from '../server/billing.ts'
import {dispatchPayments,receive,type Notice,type Order} from '../server/commerce.ts'
import {id} from '../server/database.ts'
import {save,type Companion} from '../server/growth.ts'
import {mockPayment} from '../server/mock-payment.ts'
import {command} from '../server/service.ts'
import {debit,wallet,type Ledger} from '../server/wallet.ts'
import {connect,fixture,type Client} from './room.ts'

const E=rules.economy
function shop(t:TestContext){
  const payments=mockPayment()
  const room=fixture(t,{payments},'mock')
  const {db,time,runtime}=room
  const estimate=async(c:Client)=>(await c.act('quote') as Awaited<ReturnType<typeof quote>>).quote
  const purchase=async(c:Client)=>{
    const q=await estimate(c)
    return String((await c.act('beginOrder',{product:'points',quoteId:q.id})).orderId)
  }
  const settle=async(c:Client,orderId:string,action='paid')=>{
    await c.act('mockCheckout',{orderId,action});await c.act('state')
  }
  const balance=(owner:string)=>db.atomic(tx=>wallet(tx,owner))
  const entries=(root:string)=>db.atomic(tx=>tx.list<Ledger>('ledger',{peer:root}))
  const sub=async(c:Client)=>(await c.act('orders')).contract as NonNullable<Awaited<ReturnType<typeof contract>>>
  const queue=async(c:Client,orderId:string,action='paid')=>{
    await command(runtime,{cookie:c.cookie,secure:true,hosted:false},c.packet('mockCheckout',{orderId,action}))
    await c.act('state')
    return (await db.atomic(tx=>tx.list<Notice>('outbox',{tag:'mock'}))).find(n=>n.data.object.orderId===orderId&&n.data.object.status===action)!
  }
  const send=(notice:Notice)=>{
    const {bytes,signature}=payments.sign(notice,time.now)
    return receive(runtime,bytes,signature)
  }
  return {...room,queue,send,estimate,purchase,settle,entries,balance,sub}
}
test('AC21/SEC07　倍率境界・見積期限・所有者と固定価格。確定まで残高を動かさない',async t=>{
  assert.deepEqual([0,39,40,69,70,89,90,100].map(purchasePercent),[100,100,105,105,110,110,115,115])
  const {client,db,time,estimate,settle}=shop(t)
  const a=await client('空'),b=await client('海'),guest=await client()
  await guest.act('quote',{},403)
  await a.act('quote',{percent:115},400)
  const expired=await estimate(a)
  time.now+=E.purchase.quoteMinutes*minute
  await a.act('beginOrder',{product:'points',quoteId:expired.id},409)
  const q=await estimate(a)
  const body={product:'points',quoteId:q.id}
  await b.act('beginOrder',body,404)
  await a.act('beginOrder',{...body,price:1},400)
  await db.atomic(async tx=>{
    const child=await tx.need<Companion>('companion',a.child.id)
    child.bond=100;save(tx,child)
  })
  const packet=a.packet('beginOrder',body)
  const [x,y]=await Promise.all([a.send(packet),a.send(packet)])
  assert.equal(x.orderId,y.orderId)
  assert.equal((await a.act('beginOrder',body)).orderId,x.orderId)
  assert.equal(a.view.wallet.paid,0)
  await settle(a,String(x.orderId))
  assert.equal(a.view.wallet.paid,1000)
  assert.equal(a.view.wallet.free,E.initial.demo+50)
  assert.equal(a.view.wallet.sendFree,0)
  assert.equal(a.view.wallet.sendPaid,1000)
  await a.act('beginOrder',body,409)
  assert.equal((await estimate(a)).percent,115)
  const list=(await a.act('orders')).orders as Order[]
  assert.equal(list.length,1);assert.equal(list[0].amount,1000)
})
test('AC21/30/31 SEC08/09/16　決済成立時の関係を固定。重複・遅延通知、付替え、送付・使用後の返金',async t=>{
  const {client,db,time,queue,send,purchase,entries,settle,balance}=shop(t)
  const a=await client('空'),b=await client('海'),c=await client('森')
  await connect(a,b)
  const {group}=await a.act('createGroup',{name:'仲間'})
  await a.act('supportGroup',{group,support:true})
  time.now+=day
  const root=await purchase(a)
  const paid=await queue(a,root)
  await a.act('supportGroup',{group,support:false})
  await a.act('removeFriend',{peer:b.user})
  await connect(a,c)
  assert.equal((await balance(a.user)).paid,0)
  await Promise.all([send(paid),send(paid),send({...paid,id:id()})])
  const posted=await entries(root)
  assert.deepEqual(posted.map(e=>e.delta).sort((a,b)=>a-b),[50,50,50,1000])
  assert.equal(posted.filter(e=>e.kind==='allocation').length,2)
  assert.equal((await balance(String(group))).free,50)
  await b.act('state')
  assert.equal(b.view.wallet.sendFree,100)
  assert.equal(b.view.wallet.free,E.initial.demo+150)
  assert.equal((await balance(c.user)).free,E.initial.demo+100)
  const snapshot=await db.atomic(tx=>tx.need<{version:string,base:number,entries:ReturnType<typeof allocate>}>('allocation',root))
  assert.equal(snapshot.base,1000);assert.equal(snapshot.version,E.version)
  assert.equal(snapshot.entries[0].user,b.user);assert.equal(snapshot.entries[0].rate,10)
  assert.equal(snapshot.entries[0].affinity,0)
  assert.doesNotMatch(JSON.stringify(await a.act('orders')),new RegExp(b.user+'|'+group))
  const letter={peer:c.user,id:id(),purpose:'ありがとう',body:'またね',points:600}
  const draft=await a.act('letter',letter)
  assert.deepEqual((draft.review as {breakdown:unknown}).breakdown,{free:100,paid:500})
  assert.equal((await balance(a.user)).paid,1000)
  await a.act('letter',{...letter,proof:draft.proof})
  assert.equal((await balance(c.user)).paid,500)
  assert.equal((await balance(a.user)).paid,500)
  await a.act('recall',{id:letter.id})
  assert.equal((await balance(c.user)).paid,500)
  assert.equal((await entries(root)).filter(e=>e.kind==='allocation').length,2)
  await db.atomic(async tx=>{
    const w=await wallet(tx,c.user)
    await debit(tx,w,id(),'draw',w.free+100,time.now)
  })
  const another=await purchase(a)
  await settle(a,another)
  const refund=await queue(a,root,'refunded')
  await Promise.all([send(refund),send({...refund,id:id()})])
  await send({...paid,id:id()})
  assert.equal((await balance(a.user)).paid,1000)
  assert.equal((await balance(b.user)).free,E.initial.demo+100)
  const result=await balance(c.user)
  assert.equal(result.debt,100);assert.equal(result.free,50)
  assert.equal(result.paid,0);assert.equal(result.sendPaid,0)
  assert.equal((await balance(String(group))).free,0)
  assert.equal((await entries(root)).filter(e=>e.kind==='reversal').length,5)
  assert.equal((await entries(another)).filter(e=>e.kind==='reversal').length,0)
})
test('AC21　契約単位の更新・失敗・再試行・解約予約・期間満了・過去の期間だけの返金',async t=>{
  const {client,queue,send,balance,runtime,sub,settle,time,entries}=shop(t)
  const a=await client('空'),b=await client('海')
  await connect(a,b)
  const begin=async()=>String((await a.act('beginOrder',{product:'monthly'})).orderId)
  const first=await begin()
  assert.equal(await begin(),first)
  const notice=await queue(a,first)
  time.now+=day
  await dispatchPayments(runtime)
  await send({...notice,id:id()})
  assert.equal((await balance(a.user)).free,E.initial.demo+1000)
  assert.equal((await balance(a.user)).sendFree,0)
  assert.equal((await balance(b.user)).free,E.initial.demo)
  const c=await sub(a)
  assert.equal(c.phase,'active');assert.equal(c.period,1)
  assert.equal(c.end! - c.start!,30*day)
  await a.act('beginOrder',{product:'monthly'},409)
  time.now=c.end!
  assert.equal((await sub(a)).phase,'ended')
  await settle(a,await begin(),'failed')
  assert.equal((await sub(a)).phase,'failed')
  const next=await begin()
  await settle(a,next)
  const second=await sub(a)
  assert.equal(second.id,c.id);assert.equal(second.period,2)
  assert.equal((await entries(next)).length,1)
  await settle(a,first,'refunded')
  assert.deepEqual(await sub(a),second)
  await b.act('stopRenewal',{orderId:next},404)
  await a.act('stopRenewal',{orderId:next})
  assert.equal((await sub(a)).phase,'ending')
  time.now=second.end!-1
  assert.equal((await sub(a)).phase,'ending')
  time.now++
  assert.equal((await sub(a)).phase,'ended')
  await begin()
  assert.notEqual((await sub(a)).id,c.id)
})

test('AC30/SEC16　全20人、各人案と区分案を比較。1P未満の端数・自分・重複・上限超過を検査',()=>{
  const owner=id(),group=id()
  const all=Object.keys(relations).flatMap(k=>{
    const category=k as Relation
    return Array.from({length:relations[category].limit},()=>({user:id(),category,affinity:100,relationship:id()}))
  })
  const sum=(entries:ReturnType<typeof allocate>)=>entries.reduce((n,e)=>n+e.amount,0)
  assert.equal(all.length,20)
  assert.equal(sum(allocate(1000,owner,all)),3200)
  assert.equal(sum(allocate(1000,owner,all,group)),3250)
  assert.equal(sum(allocate(1000,owner,all,group,'category')),798)
  const lowest=all.map(e=>({...e,affinity:0}))
  assert.equal(sum(allocate(1000,owner,lowest,group)),1650)
  assert.equal(sum(allocate(1000,owner,lowest,group,'category')),424)
  assert.equal(sum(allocate(1000,owner,[{...all[0],affinity:1}])),126)
  assert.equal(sum(allocate(1000,owner,[{...all[0],affinity:0}])),125)
  assert.throws(()=>allocate(1000,owner,[{...all[0],user:owner}]),/ALLOCATION/)
  assert.throws(()=>allocate(1000,owner,[all[0],{...all[0],category:'best'}]),/ALLOCATION/)
  assert.throws(()=>allocate(1000,owner,all,all[0].user),/ALLOCATION/)
  assert.throws(()=>allocate(1000,owner,all.concat({...all[0],user:id()})),/RELATION_LIMIT/)
})
test('AC29/31　1通1000P、複数の宛先を合算して1日3000P。日本日付をまたいで再開',async t=>{
  const {client,purchase,settle,time,balance}=shop(t)
  const a=await client('青'),b=await client('桃'),c=await client('白')
  await connect(a,b);await connect(a,c)
  for(let n=0;n<4;n++)await settle(a,await purchase(a))
  for(const x of [b,c,b]){
    const data={peer:x.user,id:id(),purpose:'お手紙',body:'お便り',points:1000}
    const {proof}=await a.act('letter',data)
    await a.act('letter',{...data,proof})
  }
  const more={peer:c.user,id:id(),purpose:'お手紙',body:'お便り',points:1}
  await a.act('letter',more,409)
  assert.equal(a.view.wallet.sendLeft,0)
  assert.equal((await balance(b.user)).paid,2000);assert.equal((await balance(c.user)).paid,1000)
  assert.equal((await balance(a.user)).paid,1000)
  time.now+=day
  assert.ok((await a.act('letter',more)).proof)
  assert.equal(a.view.wallet.sendLeft,3000)
})
