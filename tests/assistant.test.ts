import test from 'node:test'
import assert from 'node:assert/strict'
import {demoReplies,demoReply} from '../src/demo.ts'
import {jobs,professions} from '../src/catalog.ts'
import {day,minute} from '../src/rules.ts'
import {arithmetic,type Memo} from '../server/assistant.ts'
import {type Companion,save} from '../server/growth.ts'
import {id} from '../server/database.ts'
import {instants,when} from '../server/time.ts'
import {fixture} from './room.ts'
import {Ledger} from '../server/ledger.ts'

test('AC07/08/10　全役割を選択可能な子。提案・計算は役割と結びつき、服と熟練度は保持',async t=>{
  const {db,client}=fixture(t),a=await client()
  await a.act('help',{text:'12 ÷ 3'},403)
  await a.act('gift',{item:'straw_hat'})
  await db.atomic(async tx=>{
    const c=await tx.need<Companion>('companion',a.child.id)
    for(const job in jobs)c.mastery[job]=10
    c.learned['animals/キリンの背']={lessonId:'animals-3',at:c.lastSettledAt}
    save(tx,c)
  })
  for(const [job,text,expected] of [
    ['word_friend','ありがとう',/助かったよ/],['animal_guide','キリン',/陸の動物/],['number_partner','９ ÷ ３',/＝ 3/],
    ['english_guide','apples',/Do you like apples/],['listener','手伝ってくれたね',/気にかけて/],
    ['planner','遠足\n支度',/水筒/],['language_secretary','meeting',/Meeting arrangements/],
    ['numbers_secretary','読書 2 10\n散歩 1 5',/合計　25 分.*[\s\S]*15分/],['daily_secretary','準備 10\n読書 25',/翌日 00:05〜翌日 00:30/]
  ] as const){
    await a.act('job',{job})
    const r=await a.act('help',{text,start:'23:55'})
    assert.match(String(r.proposal),expected)
    assert.equal(a.child.mastery[job],10);assert.equal(a.child.look.head,'straw_hat')
  }
  await a.act('job',{job:'beginner'})
  assert.equal(a.child.mastery.daily_secretary,10)
  assert.equal((await db.atomic(tx=>tx.list('task',{}))).length,0)
  assert.match(arithmetic('０．１ × ０．２')!,/＝ 0\.02$/)
  assert.match(arithmetic('5 ÷ 3')!,/約1\.6666667$/)
  assert.match(arithmetic('3/0')!,/できない/)
  assert.equal(arithmetic('1+new Function()'),undefined)
  const r=await a.act('turn',{turnId:id(),conversationId:id(),message:'１２÷４はいくつ？'})
  assert.match(JSON.stringify(r),/＝ 3/)
})
test('AC10/35　本人確認前は本文を保管しない。改変・他人の証明を拒否し、訂正・削除で本文を残さない',async t=>{
  const {client,db}=fixture(t),a=await client(),b=await client()
  const data={kind:'memory',content:'草色の鍵をいつも窓辺に置く'}
  const {proof}=await a.act('memo',data)
  assert.deepEqual((await a.act('notebook')).notes,[])
  assert.doesNotMatch(JSON.stringify(await db.atomic(tx=>tx.list('confirmation',{}))),/草色/)
  await a.act('memo',{...data,proof,content:'違う内容'},409)
  await b.act('memo',{...data,proof},409)
  await a.act('memo',{...data,proof})
  await a.act('memo',{...data,proof},409)
  const [m]=(await a.act('notebook')).notes as Memo[]
  assert.equal(m.content,data.content)
  assert.deepEqual((await b.act('notebook')).notes,[])
  await b.act('forget',{kind:m.kind,key:m.id},404)
  const update={...data,key:m.id,content:'今は棚の中'}
  await a.act('memo',{...update,proof:(await a.act('memo',update)).proof})
  assert.equal(((await a.act('notebook')).notes as Memo[])[0].content,update.content)
  await a.act('forget',{key:m.id,kind:m.kind})
  assert.deepEqual((await a.act('notebook')).notes,[])
  for(const k of ['receipt','confirmation','memory','tombstone'] as const)
    assert.doesNotMatch(JSON.stringify(await db.atomic(tx=>tx.list(k,{}))),/草色の鍵|今は棚の中/)
})
test('AC10/27　タイムゾーン・夏時間と停止。本人の予定はおやすみ・相談に左右されない',async t=>{
  const {time,client}=fixture(t),a=await client()
  const zone='America/New_York'
  assert.equal(instants(Date.parse('2027-03-14T02:30Z'),zone).length,0)
  assert.equal(instants(Date.parse('2027-11-07T01:30Z'),zone).length,2)
  assert.throws(()=>when('2027-02-29T10:00',zone,time.now),/CLOCK/)
  const data={kind:'reminder',zone:'Asia/Tokyo',local:'2026-12-15T10:03',content:'えんぴつを削る'}
  const {proof}=await a.act('memo',data)
  await a.act('memo',{...data,proof,zone:'Asia/Seoul'},409)
  await a.act('memo',{...data,proof})
  await a.act('sleep',{on:true})
  time.now+=3*minute-1;await a.act('state');assert.equal(a.view.due,false)
  time.now++;await a.act('state');assert.equal(a.view.due,true)
  await a.act('reminderMode',{enabled:false});assert.equal(a.view.due,false)
  const [m]=(await a.act('notebook')).notes as Memo[]
  assert.equal(m.at,time.now)
  time.now+=day
  await a.act('reminderMode',{enabled:true});assert.equal(a.view.due,true)
  const stop={...data,key:m.id,active:false}
  await a.act('memo',{...stop,proof:(await a.act('memo',stop)).proof})
  assert.equal(a.view.due,false)
})
test('会話の同時実行は会話IDごとの排他、本人上限と全体枠を個別適用',()=>{
  const ledger=new Ledger(':memory:',5,100,2,2)
  try{
    assert.equal(ledger.reserve('1',5,1000,'A','a'),'OK')
    assert.equal(ledger.reserve('2',5,1000,'A','a'),'BUSY')
    assert.equal(ledger.reserve('2',5,1000,'B','a'),'OK')
    assert.equal(ledger.reserve('3',5,1000,'C','b'),'BUSY')
    ledger.settle('2','complete',5)
    assert.equal(ledger.reserve('4',5,1000,'A','b'),'OK')
    ledger.settle('1','complete',5)
    assert.equal(ledger.reserve('5',5,1000,'A','c'),'LIMIT_REACHED')
    assert.equal(ledger.reserve('6',5,1000,'C','a'),'OK')
  }finally{ledger.close()}
})

test('AC-04/05/12　定型10種と通常モードの職業解放。衣装、台帳、会話履歴を勝手に変えない',async t=>{
  const results=Array.from({length:1000},(_,n)=>demoReply(()=>n/1000))
  assert.equal(new Set(results).size,10)
  for(const reply of demoReplies)assert.equal(results.filter(r=>r===reply).length,100)
  const {client,db}=fixture(t,{},'standard'),a=await client()
  assert.equal(a.view.chatUnlocked,false)
  const message='デモのテスト'
  await a.act('demoChat',{message},403)
  await a.act('outfit',{look:{head:'wreath'}})
  assert.equal(a.view.chatUnlocked,false)
  await db.atomic(async tx=>{
    const c=await tx.need<Companion>('companion',a.child.id)
    for(const k in professions)c.mastery[k]=3
    save(tx,c)
  })
  for(const [key,job] of Object.entries(professions)){
    await a.act('job',{job:key})
    assert.equal(a.view.chatUnlocked,true)
    assert.deepEqual(a.child.look,{head:'wreath'})
    assert.ok(Object.keys(professions).every(k=>a.child.mastery[k]===3))
    const reply=await a.act('turn',{conversationId:id(),turnId:id(),message:'今のお仕事は？'})
    assert.ok(JSON.stringify(reply).includes(job.name)&&JSON.stringify(reply).includes(job.topic))
  }
  const child=a.child
  const request=a.packet('demoChat',{message})
  const reply=await a.send(request)
  assert.ok(demoReplies.some(x=>x===reply.reply))
  assert.equal((await a.send(request)).reply,reply.reply)
  assert.deepEqual(a.child,child)
  assert.equal(a.view.wallet.free,5000)
  assert.equal((await db.atomic(tx=>tx.list('history',{owner:child.id}))).length,8)
})
