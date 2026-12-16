import assert from 'node:assert/strict'
import test from 'node:test'
import {spawnSync} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {hour,day,rules} from '../src/rules.ts'
import {id} from '../server/database.ts'
import {outage} from '../server/recovery.ts'
import {mockPayment} from '../server/mock-payment.ts'
import {openDatabase} from '../server/sqlite.ts'
import {accept,connect,fixture,offer,share} from './room.ts'

function cli(ok:boolean,...args:string[]){
  const {status,stderr}=spawnSync(process.execPath,['scripts/recover.mjs',...args],{encoding:'utf8',timeout:15000})
  assert.equal(status,ok?0:1,stderr)
  return stderr
}
test('障害で親密さの低下だけを除外する。訪問期限をまたぐ子・おやすみ中の子を分けて再実行できる',async t=>{
  const {client,time,db}=fixture(t)
  const a=await client('あお'),b=await client('みどり'),c=await client('もも'),d=await client()
  await connect(a,b);await accept(b,await offer(a,b))
  await c.act('sleep',{on:true})
  const start=time.now
  time.now+=6*day
  const first=await outage(db,start,time.now,time.now)
  assert.equal(first.affected,4)
  assert.deepEqual(await outage(db,start,time.now,time.now+hour),first)
  await assert.rejects(outage(db,start+hour,time.now,time.now),/OVERLAP/)
  await assert.rejects(outage(db,time.now,time.now+hour,time.now),/INTERVAL/)
  assert.equal((await db.atomic(tx=>tx.list('audit',{tag:'outage'}))).length,1)
  for(const person of [a,b,d]){
    await person.act('state')
    assert.equal(person.child.bond,60);assert.equal(person.child.mood,'calm')
    assert.equal(person.child.xp.nature,4);assert.equal(person.child.remainingMs,0)
  }
  await c.act('state')
  assert.equal(c.child.xp.nature,0);assert.equal(c.child.sleepSince,start)
  time.now+=4*day
  for(const person of [a,b,d]){
    await person.act('state')
    assert.equal(person.child.bond,59)
    assert.equal(person.child.recent.find(r=>r.kind==='loss')!.occurredAt,time.now)
  }
  await assert.rejects(outage(db,time.now-day,time.now,time.now),/ALREADY_SETTLED/)
})
test('障害開始より前に確定した親密さの低下は維持。別ファイルへのオフライン調整だけが許される',async t=>{
  const {client,file,db}=fixture(t,{clock:()=>Date.UTC(2025,1,1)})
  const a=await client()
  const start=Date.UTC(2025,1,5),end=start+10*day,out=file+'.adjust'
  cli(true,'outage',file,'personal',new Date(start).toISOString(),new Date(end).toISOString(),out)
  const copy=openDatabase(out)
  try{
    const value=await copy.database.atomic(tx=>tx.need<{bond:number}>('companion',a.child.id))
    assert.equal(value.bond,59)
    assert.equal((await db.atomic(tx=>tx.need<{bond:number}>('companion',a.child.id))).bond,60)
    assert.match(cli(false,'outage',file,'mock',new Date(start).toISOString(),new Date(end).toISOString(),file+'.bad'),/WRONG_DATABASE/)
  }finally{copy.close()}
})
test('復旧で古い秘密・認証・使用権を復活させない。基点の違い・取違え・差分欠落を拒否',async t=>{
  const {client,file,db}=fixture(t,{payments:mockPayment()},'mock')
  const a=await client('あお'),b=await client('みどり'),c=await client('もも')
  await connect(a,b);await connect(b,c)
  const secret='復元したくない秘密の本文'
  const card=await share(a,b,secret)
  const memo={kind:'memory',content:secret}
  await a.act('memo',{...memo,proof:(await a.act('memo',memo)).proof})
  const memory=(await db.atomic(tx=>tx.list<{id:string}>('memory',{owner:a.child.id})))[0]
  const letter={id:id(),peer:b.user,body:secret,purpose:'お手紙'}
  await a.act('letter',{...letter,proof:(await a.act('letter',letter)).proof})
  const {orderId}=await a.act('beginOrder',{product:'night'})
  await a.act('mockCheckout',{orderId,action:'paid'});await a.act('state')
  await a.act('outfit',{look:{body:'cape'}})
  const base=file+'.base',delta=file+'.diff',result=file+'.restored'
  cli(true,'backup',file,base)
  assert.ok(readFileSync(base).includes(secret))
  await a.act('revoke',{id:card});await a.act('recall',{id:letter.id})
  await a.act('forget',{kind:'memory',key:memory.id})
  await a.act('mockCheckout',{orderId,action:'refunded'})
  await a.act('state');await a.act('block',{peer:b.user})
  await c.act('deleteAccount',{proof:(await c.act('deleteAccount')).proof})
  cli(true,'changes',base,file,delta)
  assert.ok(!readFileSync(delta).includes(secret))
  cli(true,'restore',base,delta,result)
  assert.ok(!readFileSync(result).includes(secret))
  const ready=openDatabase(result,'mock')
  try{
    await ready.database.atomic(async tx=>{
      assert.equal(await tx.get('account',c.user),undefined)
      assert.equal((await tx.list('session',{owner:c.user})).length,0)
      assert.equal(await tx.get('body','card/'+card),undefined)
      assert.equal(await tx.get('body','letter/'+letter.id),undefined)
      assert.equal(await tx.get('memory',memory.id),undefined)
      assert.equal((await tx.list('friend',{})).length,0)
      assert.equal((await tx.list('entitlement',{tag:'active'})).length,0)
      assert.ok((await tx.list('tombstone',{})).length>=5)
      assert.deepEqual((await tx.need<{look:object}>('companion',a.child.id)).look,{})
    })
  }finally{ready.close()}
  const alternative=fixture(t,{},'mock')
  await alternative.client('別環境')
  assert.match(cli(false,'changes',base,alternative.file,file+'.no'),/WRONG_DATABASE/)
  assert.match(cli(false,'restore',file,delta,file+'.no'),/WRONG_SNAPSHOT/)
  assert.match(cli(false,'backup',file,base),/EEXIST/)
  assert.ok(readFileSync(base).includes(secret))
  const damaged=new DatabaseSync(delta)
  damaged.exec('DELETE FROM removed')
  damaged.close()
  assert.match(cli(false,'restore',base,delta,file+'.no'),/INCOMPLETE_DELTA/)
  assert.ok(!existsSync(file+'.no'))
})

test('BASE03　通常と認証エミュレーターは各自のDBから別名で復旧し、台帳と所持記録を保持する',async t=>{
  for(const space of ['standard','emulator'] as const){
    const {client,file}=fixture(t,{clock:()=>Date.UTC(2025,1,1)},space)
    const a=await client()
    await a.act('draw',{pool:rules.economy.pool,kind:'ten'})
    const out=file+'.copy'
    cli(true,'outage',file,space,'2025-02-02T00:00:00Z','2025-02-04T00:00:00Z',out)
    const {database,close}=openDatabase(out,space)
    try{
      const recovered=await database.atomic(tx=>tx.need<{free:number}>('wallet',a.user))
      assert.equal(recovered.free,a.view.wallet.free)
      assert.equal((await database.atomic(tx=>tx.list('entitlement',{owner:a.user}))).length,10)
      assert.equal((await database.atomic(tx=>tx.list('ledger',{owner:a.user}))).length,3)
    }finally{close()}
  }
})
