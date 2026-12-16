import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {day,hour,rules} from '../src/rules.ts'
import {id,type Database} from '../server/database.ts'
import {wallet,login,issue,transfer,debit,reverse,split,type Ledger,type Lot} from '../server/wallet.ts'
import {fixture} from './room.ts'

// 目的・前提・期待 使い捨ての実SQLiteで、成功・競合・取消後も原資と台帳の各残高を照合する。
export async function reconcile(db:Database,owner:string){
  return db.atomic(async tx=>{
    const w=await wallet(tx,owner)
    const entries=await tx.list<Ledger>('ledger',{owner}),lots=await tx.list<Lot>('lot',{owner})
    for(const b of ['free','paid'] as const){
      const rows=lots.filter(l=>l.balance===b)
      assert.equal(entries.reduce((n,x)=>n+(x.balance===b?x.delta:0),0),w[b])
      assert.equal(rows.reduce((n,l)=>n+l.remaining,0),w[b])
      assert.equal(rows.reduce((n,l)=>n+(l.transferable?l.remaining:0),0),b==='free'?w.sendFree:w.sendPaid)
      assert.ok(w[b]>=0&&rows.every(l=>l.remaining>=0))
    }
    assert.equal(entries.reduce((n,x)=>n+(x.debt??0),0),w.debt)
    return w
  })
}
test('AC-19　両モードで初日の総額、並行再訪・登録・復元・交代前後の残高は不変',async t=>{
  for(const space of ['personal','standard'] as const){
    const {db,client,time}=fixture(t,{},space)
    const a=await client(),amount=space==='personal'?9999999:5000
    assert.equal(a.view.wallet.free,amount)
    assert.equal(a.view.wallet.paid,0);assert.equal(a.view.wallet.sendFree,0)
    await Promise.all([a.act('boot'),a.act('boot'),a.act('state')])
    const key=await a.register('おや')
    time.now+=day
    await a.act('boot')
    const b=await client(),guest=b.user,old=a.child.id
    await b.act('link',{mode:'recover',key,keep:'device',target:old})
    assert.equal(b.user,a.user);assert.equal(b.view.wallet.free,amount+100)
    await b.act('restoreChild',{child:old})
    assert.equal(b.view.wallet.free,amount+100)
    assert.equal((await reconcile(db,guest)).free,amount)
    assert.equal((await reconcile(db,a.user)).sendFree,100)
  }
})
test('AC-20　日本の0時、7・30日と両特典の重なる210日、欠席後に連続日数だけリセット',async t=>{
  const {db,time}=fixture(t)
  const owner=id(),at=Date.UTC(2026,0,1,15)
  time.now=at-1
  await db.atomic(tx=>login(tx,owner,time.now))
  for(let i=2;i<=210;i++){
    time.now=at+(i-2)*day
    const run=()=>db.atomic(tx=>login(tx,owner,time.now))
    const w=await run()
    assert.equal(w.streak,i)
    assert.deepEqual(w.tickets,{SR:Math.floor(i/7),SSR:Math.floor(i/30)})
    assert.equal(w.free,9999999+(i-1)*100+w.tickets.SR*200+w.tickets.SSR*1000)
    if(i===210){
      assert.equal(w.earned,1300)
      assert.deepEqual(await Promise.all([run(),run()]),[w,w])
    }
  }
  const before=await reconcile(db,owner)
  const next=await db.atomic(tx=>login(tx,owner,time.now+2*day))
  assert.equal(next.free,before.free+100);assert.equal(next.streak,1)
  assert.deepEqual(next.tickets,before.tickets)
  assert.deepEqual(await db.atomic(tx=>login(tx,owner,time.now-hour)),next)
})
test('AC-29/31　異なる原資の移転・再移転後、同時返金でも元購入の残りと未回収のみを分離',async t=>{
  const {db,time:{now}}=fixture(t,{},'mock')
  const a=id(),b=id(),c=id(),root=id()
  await db.atomic(async tx=>{
    const w=await wallet(tx,a)
    issue(tx,w,'gift','question',15,now)
    issue(tx,w,'ad','ad',20,now)
    issue(tx,w,'purchase','purchase',1000,now,root)
    issue(tx,w,'bonus','bonus',50,now,root)
    assert.deepEqual(split(w,515,now),{free:15,paid:500})
    await transfer(tx,a,b,id(),515,now)
    await transfer(tx,b,c,id(),215,now)
    await debit(tx,await wallet(tx,c),id(),'draw',100,now)
    issue(tx,await wallet(tx,b),'unrelated','purchase',1000,now+1,id())
  })
  const initial=await reconcile(db,a)
  assert.equal(initial.paid,500);assert.equal(initial.sendFree,0);assert.equal(initial.free,70)
  assert.equal((await reconcile(db,b)).paid,1300)
  assert.equal((await reconcile(db,c)).paid,115)
  await Promise.all([1,2,3].map(()=>db.atomic(tx=>reverse(tx,root,now+1))))
  const x=await reconcile(db,a),y=await reconcile(db,b),z=await reconcile(db,c)
  assert.deepEqual([x.free,x.paid,x.debt,y.paid,y.debt,z.paid,z.debt],[20,0,0,1000,0,0,85])
  await assert.rejects(db.atomic(tx=>transfer(tx,a,b,id(),1,now+2)),/INSUFFICIENT/)
})
test('ECO-11　競合、条件更新0件、同じ発行キー、過大な送付は原子的に拒否',async t=>{
  const {db,time:{now},file}=fixture(t)
  const a=id(),b=id()
  const credit=()=>db.atomic(async tx=>issue(tx,await wallet(tx,a),'one','login',100,now))
  await credit()
  await assert.rejects(credit(),/UNIQUE/)
  const send=()=>db.atomic(tx=>transfer(tx,a,b,id(),100,now))
  const ctl=new DatabaseSync(file)
  try{
    ctl.exec('CREATE TRIGGER ignore_revision BEFORE UPDATE ON growth_revision BEGIN SELECT RAISE(IGNORE); END')
    await assert.rejects(send(),/UNIQUE|CHECK/)
    assert.equal((await reconcile(db,a)).free,100);assert.equal((await reconcile(db,b)).free,0)
    ctl.exec('DROP TRIGGER ignore_revision')
  }finally{ctl.close()}
  const results=await Promise.allSettled([send(),send(),send()])
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1)
  assert.equal((await reconcile(db,a)).free,0);assert.equal((await reconcile(db,b)).free,100)
  for(const n of [-1,0,0.1,NaN,rules.economy.letterMax+1])await assert.rejects(db.atomic(tx=>transfer(tx,b,a,id(),n,now)))
  assert.equal((await reconcile(db,b)).free,100)
})
