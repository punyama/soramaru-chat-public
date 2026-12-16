import test from 'node:test'
import assert from 'node:assert/strict'
import {id} from '../server/database.ts'
import {save,type Companion} from '../server/growth.ts'
import {day,hour} from '../src/rules.ts'
import {fixture} from './room.ts'

test('AC01/16/24　登録前に育成可能。CSRF、偽所有者、時刻・版の注入と後勝ち更新を拒否',async t=>{
  const {request,client}=fixture(t)
  const init=await request({op:'boot'})
  assert.match(init.headers.get('set-cookie')!,/^__Host-room_personal=\w{64}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=\d+; Secure$/)
  for(const pair of [{origin:'null'},{origin:'https://other.test'},{'sec-fetch-site':'cross-site'}] as Record<string,string>[])
    assert.equal((await request({op:'boot'},pair)).status,403)
  assert.equal((await request({op:'boot',now:Date.now()+100*day})).status,400)
  assert.equal((await request({op:'boot',extra:'a'.repeat(17000)})).status,413)
  const a=await client(),b=await client()
  assert.equal(a.child.bond,60);assert.notEqual(a.user,b.user);assert.equal(a.view.account.linked,false)
  await b.send(a.packet('gift',{item:'flower'}),409)
  await a.act('outfit',{userId:b.user,look:{}},400)
  await a.act('gift',{item:'flower',xp:300},400)
  const one=a.packet('outfit',{look:{body:'vest',head:'wreath'}}),two=a.packet('outfit',{look:{neck:'ribbon'}})
  const results=await Promise.all([one,two].map(p=>request(p,{cookie:a.cookie})))
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409])
  await a.act('state')
  assert.deepEqual(a.child.look,results[0].ok?one.body!.look:two.body!.look)
  assert.equal(a.child.bond,60);assert.deepEqual(b.child.look,{})
})
test('AC02/04/43　一度限りの無料帽子、試着に権利なし、保存5組、課金なし',async t=>{
  const {client,db}=fixture(t),a=await client(),migrationId=id()
  await a.act('migrate',{migrationId,hat:'cape'},400)
  await a.act('migrate',{migrationId,hat:'straw_hat',purchased:['cape']},400)
  await a.act('migrate',{migrationId,hat:'straw_hat'})
  assert.deepEqual(a.child.look,{head:'straw_hat'})
  const look={head:'wreath',body:'bib',neck:'ribbon',hand:'book'}
  await a.act('outfit',{look});await a.act('migrate',{migrationId,hat:'straw_hat'})
  await a.act('migrate',{migrationId:id(),hat:'straw_hat'},409)
  assert.deepEqual(a.child.look,look)
  await a.act('outfit',{look:{head:'cape'}},400)
  await a.act('outfit',{look:{body:'cape'}},403)
  await a.act('outfit',{look:{body:'constructor'}},400)
  await a.act('gift',{item:'beret'},403)
  await a.act('reading',{book:'travel',mode:'read'},403)
  for(let i=1;i<=5;i++)await a.act('preset',{slot:String(i),look})
  await a.act('preset',{slot:'6',look},400)
  assert.equal(Object.keys(a.child.presets).length,5)
  await a.act('gift',{item:'flower'});assert.deepEqual(a.child.look,look)
  await a.act('outfit',{look:{}});assert.deepEqual(a.child.look,{})
  assert.equal((await db.atomic(tx=>tx.list('migration',{}))).length,1)
  assert.equal((await db.atomic(tx=>tx.list('order',{}))).length,0)
})
test('AC06/20/22　操作再送、別IDで同じ実践・会話、おやすみ解除を重ねても重複なし',async t=>{
  const {client,time,db}=fixture(t),a=await client()
  await a.act('job',{job:'planner'},403)
  await a.act('reading',{book:'words',mode:'read'})
  const packet=a.packet('gift',{item:'flower'})
  await a.send(packet);assert.equal((await a.send(packet)).replayed,true)
  await a.send({...packet,body:{item:'onigiri'}},409)
  assert.equal(a.child.bond,62)
  const message={conversationId:id(),turnId:id(),message:'幸せって本で覚えた？'}
  assert.doesNotMatch(JSON.stringify(await a.act('turn',message)),/心が満たされ/)
  time.now+=130*60_000
  const notice=await a.act('welcome')
  assert.deepEqual(notice.discovery,{count:1,lessonId:'words-1'})
  assert.equal((await a.act('welcome')).discovery,undefined)
  const newTurn={...message,turnId:id()}
  assert.match(JSON.stringify(await a.act('turn',newTurn)),/心が満たされ/)
  await a.act('talked',newTurn);await a.act('talked',newTurn)
  await a.act('talked',{...newTurn,message:'新しい内容'},409)
  assert.equal(a.child.xp.language,8)
  assert.equal((await db.atomic(tx=>tx.list('reference',{owner:a.child.id}))).length,1)
  await a.act('practiceStart',{lessonId:'words-2'},403)
  const {practiceOccurrenceId}=await a.act('practiceStart',{lessonId:'words-1'})
  const answer={practiceOccurrenceId,answer:'一緒に過ごすと幸せ'}
  await a.act('practiceDone',answer);await a.act('practiceDone',answer,409)
  assert.equal(a.child.practice.language,1);assert.equal(a.child.xp.language,13)
  await a.act('sleep',{on:true});time.now+=21*day
  const resume=a.packet('sleep',{on:false});await a.send(resume)
  time.now+=hour;await a.send(resume)
  assert.equal(a.child.remainingMs,23*hour);assert.equal(a.child.bond,66)
})
test('AC41/42　連携後にセッションを更新し他端末で明示選択。選ばなかった子の装備・進度を保全',async t=>{
  for(const keep of ['device','account']){
    const {client,request,db}=fixture(t),a=await client()
    const cookie=a.cookie,original=a.child.id
    await a.act('gift',{item:'straw_hat'})
    const key=await a.register('あお')
    assert.equal(a.child.id,original);assert.equal(a.child.bond,62)
    assert.equal((await request(a.packet('state'),{cookie})).status,401)
    const b=await client(),device=b.child.id
    await b.act('gift',{item:'wreath'})
    assert.deepEqual(b.child.look,{})
    await b.act('outfit',{look:{head:'wreath'}})
    const link={mode:'recover',key}
    const select=await b.act('link',link)
    assert.ok(select.select);assert.equal(b.child.id,device)
    await b.act('link',{...link,keep,target:id()},409)
    await b.act('link',{...link,keep,target:original})
    const chosen=keep==='account'
    assert.equal(b.child.id,chosen?original:device);assert.equal(b.view.account.archived,1)
    assert.equal(b.child.bond,chosen?62:60)
    assert.equal(b.child.look.head,chosen?'straw_hat':'wreath')
    assert.equal(b.user,a.user)
    const archived=await db.atomic(tx=>tx.list<{id:string}>('companion',{owner:b.user,tag:'archived'}))
    assert.deepEqual(archived.map(x=>x.id),[chosen?device:original])
    await a.act('state',{},chosen?200:409)
    await b.act('logout');await b.act('state',{},401)
  }
})
test('AC41　ホスト認証ヘッダーは公開版の信頼境界でのみ採用し、サインアウトで本人を分離',async t=>{
  const {client}=fixture(t,{hosted:true}),a=await client()
  await a.act('link',{mode:'register',name:'みどり'},403)
  a.headers={'oai-authenticated-user-id':'verified','oai-authenticated-user-email':'a@example.test'}
  await a.act('link',{mode:'register',name:'みどり'})
  const child=a.child.id
  a.headers={}
  await a.act('state',{},401);await a.act('boot')
  assert.notEqual(a.child.id,child)
})

test('AUTH06　50回を超える復元でも元の子・財布を維持。短時間の上限と別人の保管庫も確認',async t=>{
  const {client,time,db}=fixture(t)
  const owner=await client(),key=await owner.register('長期利用'),target=owner.child.id
  const oldCookie=owner.cookie,initial=owner.view.wallet
  let first=''
  for(let i=0;i<51;i++){
    const guest=await client(),previous=guest.child.id,guestBefore=guest.cookie
    const input={mode:'recover',key,target,keep:'account'}
    if(i%10===0&&i){
      await guest.act('link',input,429)
      assert.equal(guest.child.id,previous)
      time.now+=hour
    }
    if(!i)first=previous
    await guest.act('link',input)
    assert.equal(guest.child.id,target);assert.notEqual(guest.cookie,guestBefore)
    assert.deepEqual(guest.view.wallet,initial)
    assert.equal(guest.view.account.archived,i+1)
  }
  assert.equal(owner.cookie,oldCookie)
  await owner.act('state')
  const third=await client('別アカウント')
  await third.act('restoreChild',{child:first},400)
  await owner.act('restoreChild',{child:first})
  assert.equal(owner.child.id,first);assert.deepEqual(owner.view.wallet,initial)
  assert.equal((await db.atomic(tx=>tx.list('companion',{owner:owner.user,tag:'active'}))).length,1)
  const {proof}=await owner.act('deleteAccount')
  await owner.act('deleteAccount',{proof})
  assert.deepEqual(await db.atomic(tx=>tx.list('companion',{owner:owner.user})),[])
  await third.act('state')
})
test('AUTH09/SEC01　匿名の30日超・再発行・旧セッション失効・期限切れでデータ自体を上書きしない',async t=>{
  const {client,time,db,request}=fixture(t),a=await client()
  const previous=a.cookie,ref=a.child.id
  time.now+=31*day
  await a.act('boot');assert.equal(a.child.id,ref)
  time.now+=310*day
  await a.act('boot');assert.notEqual(a.cookie,previous);assert.equal(a.child.id,ref)
  assert.equal((await request(a.packet('state'),{cookie:previous})).status,401)
  time.now+=365*day
  await a.act('state',{},401);await a.act('boot')
  assert.notEqual(a.child.id,ref)
  assert.ok(await db.atomic(tx=>tx.get('companion',ref)))
})


// 目的は保管中の旧個体を失わないこと。旧版の保管記録を戻し、時刻補正前の原本と再開後の成長を別々に確認する。
test('BASE03　旧版の保管庫から戻す際も、保管日時を含む原本を同じ取引で残す',async t=>{
  const {client,time,db}=fixture(t)
  const owner=await client(),key=await owner.register('あお'),guest=await client()
  const stored=guest.child.id
  await guest.act('link',{mode:'recover',key,target:owner.child.id,keep:'account'})
  const original=await db.atomic(async tx=>{
    const c=await tx.need<Companion>('companion',stored)
    Reflect.deleteProperty(c,'traits')
    c.rulesVersion='growth-v1'
    save(tx,c)
    return c
  })
  time.now+=10*day
  await owner.act('state')
  await owner.act('restoreChild',{child:stored})
  const entry=await db.atomic(tx=>tx.need<{before:Companion}>('migration','growth-v1/'+stored))
  assert.deepEqual(entry.before,original)
  assert.equal(owner.child.id,stored)
  assert.equal(owner.child.bond,original.bond)
  const {proof}=await owner.act('deleteAccount')
  await owner.act('deleteAccount',{proof})
  assert.equal(await db.atomic(tx=>tx.get('migration','growth-v1/'+stored)),undefined)
})
