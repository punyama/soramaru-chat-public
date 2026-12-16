import test from 'node:test'
import assert from 'node:assert/strict'
import {conflict,pool,wardrobe} from '../src/catalog.ts'
import {minute,rules} from '../src/rules.ts'
import {drawItems,randomIndex,type Draw} from '../server/draw.ts'
import {issue,saveWallet,wallet,debit,type Ledger} from '../server/wallet.ts'
import type {Companion} from '../server/growth.ts'
import {fixture} from './room.ts'

const E=rules.economy
const ranks=(d:ReturnType<typeof drawItems>)=>d.items.map(k=>wardrobe[k].rarity)
// 目的・前提・期待 乱数境界だけを置換し、全100目と保証の優先順位、保証独立のチケットを検証。
test('AC-23　全確率・最後の保証・累積49→50・10連途中でのリセット',()=>{
  const counts={N:0,R:0,SR:0,SSR:0}
  for(let n=0;n<100;n++){
    const roll=(limit:number)=>limit===100?n:0
    const [r]=ranks(drawItems('one',0,roll))
    counts[r!]++
    const special=drawItems('SR',49,roll)
    assert.equal(ranks(special)[0],n<80?'SR':'SSR')
    assert.equal(special.after,49)
    const ticket=drawItems('SSR',49,roll)
    assert.equal(ranks(ticket)[0],'SSR');assert.equal(ticket.after,49)
  }
  assert.deepEqual(counts,{N:60,R:25,SR:12,SSR:3})
  assert.deepEqual(counts,E.rates)
  assert.equal(ranks(drawItems('one',48,()=>0))[0],'N')
  assert.equal(ranks(drawItems('one',49,()=>0))[0],'SSR')
  assert.deepEqual(ranks(drawItems('ten',39,()=>0)),[...Array(9).fill('N'),'SR'])
  assert.deepEqual(ranks(drawItems('ten',40,()=>0)),[...Array(9).fill('N'),'SSR'])
  const middle=drawItems('ten',44,()=>0)
  assert.equal(middle.after,4);assert.equal(ranks(middle)[5],'SSR');assert.equal(ranks(middle)[9],'N')
  const all=drawItems('ten',0,bound=>bound-1)
  assert.ok(ranks(all).every(t=>t==='SSR'));assert.equal(all.after,0)
  assert.ok(conflict({body:'dawn_cape',neck:'peach_bow'}))
  assert.ok(pool.every(k=>wardrobe[k].variant&&wardrobe[k].rarity))
  assert.throws(()=>randomIndex(0),/CATALOG/)
})
test('AC-23　同じ10連を同時送信、切断後の再表示、保証、数量、支出、チケットを実DBで照合',async t=>{
  const {client,db}=fixture(t,{},'standard'),a=await client()
  const funds=await db.atomic(async tx=>{
    const w=await wallet(tx,a.user)
    w.counters[E.pool]=49;w.tickets.SSR=1
    saveWallet(tx,w);return w
  })
  await a.act('draw',{pool:'old',kind:'ten'},409)
  await a.act('draw',{pool:E.pool,kind:'ten',price:1},400)
  await a.act('draw',{pool:E.pool,kind:'SSR'})
  assert.equal(a.view.wallet.pity,49);assert.equal(a.view.wallet.free,funds.free)
  await a.act('draw',{pool:E.pool,kind:'SSR'},409)
  const packet=a.packet('draw',{pool:E.pool,kind:'ten'})
  const draws=await Promise.all([a.send(packet),a.send(packet),a.send(packet)])
  const result=draws[0].draw as Draw
  assert.equal(result.items.length,10);assert.equal(wardrobe[result.items[0]].rarity,'SSR')
  for(const d of draws)assert.deepEqual(d.draw,result)
  assert.equal(draws.filter(d=>d.replayed).length,2)
  const history=await a.act('drawHistory')
  assert.equal((history.history as Draw[]).length,2)
  assert.equal(Object.values(history.counts as Record<string,number>).reduce((a,b)=>a+b,0),11)
  assert.equal(a.view.wallet.free,4000);assert.equal(a.view.wallet.pity,result.after)
  assert.deepEqual(a.child.look,{})
  assert.ok(result.items.every(k=>a.child.owned.includes(k)))
  await a.act('boot');assert.deepEqual((await a.send(packet)).draw,result)
  for(let i=0;i<4;i++)await a.act('draw',{pool:E.pool,kind:'ten'})
  await a.act('draw',{pool:E.pool,kind:'one'},409)
  assert.equal(a.view.wallet.free,0)
  assert.equal((await db.atomic(tx=>tx.list('entitlement',{owner:a.user}))).length,51)
  assert.equal((await db.atomic(tx=>tx.list<Ledger>('ledger',{owner:a.user,tag:'draw'}))).reduce((n,r)=>n+r.delta,0),-5000)
})
test('AC-24　お迎えの候補は所有権・残高・個体値に影響せず、一度だけ確定できる',async t=>{
  const {client,db,time}=fixture(t),a=await client()
  const traits=()=>db.atomic(async tx=>(await tx.need<Companion>('companion',a.child.id)).traits)
  const initial=await traits(),before=a.view.wallet.free
  const old=await a.act('previewDraw',{pool:E.pool})
  for(let i=1;i<12;i++)await a.act('previewDraw',{pool:E.pool})
  await a.act('previewDraw',{pool:E.pool},429)
  time.now+=minute;await a.act('previewDraw',{pool:E.pool})
  assert.equal((await db.atomic(tx=>tx.list('entitlement',{owner:a.user}))).length,0)
  assert.equal(a.view.wallet.free,before)
  await a.act('takeWelcome',{pool:E.pool,previewId:(old.preview as {id:string}).id},409)
  const candidate=a.view.wallet.preview!
  assert.ok(!a.child.owned.includes(candidate.item))
  const data={pool:E.pool,previewId:candidate.id}
  const packet=a.packet('takeWelcome',data)
  await Promise.all([a.send(packet),a.send(packet)])
  await a.act('takeWelcome',data,409);await a.act('previewDraw',{pool:E.pool},409)
  assert.equal((await db.atomic(tx=>tx.list('entitlement',{owner:a.user}))).length,1)
  assert.equal(a.view.wallet.first,candidate.item)
  assert.equal(a.view.wallet.free,before);assert.equal(a.view.wallet.pity,0)
  assert.deepEqual(await traits(),initial)
})
test('SEC-10　広告と送付可能分を混ぜた抽選でも装備は譲渡不能のまま',async t=>{
  const {client,db,time:{now}}=fixture(t),a=await client()
  await db.atomic(async tx=>{
    const w=await wallet(tx,a.user)
    await debit(tx,w,'prior','draw',w.free,now)
    issue(tx,w,'ad','ad',20,now)
    issue(tx,w,'earned','login',80,now)
  })
  await a.act('draw',{pool:E.pool,kind:'one'})
  const [item]=await db.atomic(tx=>tx.list<{origins:string[],transferable:boolean,mode:string}>('entitlement',{owner:a.user}))
  assert.deepEqual(item.origins.sort(),['ad','login']);assert.equal(item.transferable,false);assert.equal(item.mode,'demo')
  assert.equal(a.view.wallet.free,0);assert.equal(a.view.wallet.sendFree,0)
})
