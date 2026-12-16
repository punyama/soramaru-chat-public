import {strict as assert} from 'node:assert'
import test from 'node:test'
import {day,minute,relations,rules,type Relation} from '../src/rules.ts'
import {id} from '../server/database.ts'
import type {messages} from '../server/messages.ts'
import type {friends} from '../server/social.ts'
import {connect,fixture,type Client} from './room.ts'

async function contact(a:Client,b:Client){
  const {contacts}=await a.act('friends') as Awaited<ReturnType<typeof friends>>
  return contacts.find(c=>c.id===b.user)!
}
async function join(a:Client,b:Client,group:unknown){
  const {code}=await a.act('inviteGroup',{group})
  await b.act('joinGroup',{code})
  return code
}
async function history(a:Client,options:Record<string,unknown>){
  return await a.act('messages',options) as Awaited<ReturnType<typeof messages>>
}
test('AC25/SEC15　友だちの本文、日次の相互交流と通報。無関係な第三者・解除後は取得できない',async t=>{
  const {client,db,time}=fixture(t)
  const a=await client('A'),b=await client('B'),c=await client('C'),guest=await client()
  const peers={peer:a.user},dest={peer:b.user}
  await guest.act('post',{...dest,text:'試験'},403)
  await c.act('messages',dest,404)
  await connect(a,b)
  await a.act('post',{...dest,text:'あ'.repeat(1001)},400)
  await a.act('post',{...dest,text:'a',role:'admin'},400)
  const packet=a.packet('post',{...dest,text:'あ'.repeat(1000)})
  const {id:message}=await a.send(packet)
  assert.ok((await a.send(packet)).replayed)
  const {items}=await history(b,peers)
  assert.equal(items.length,1)
  assert.equal(items[0].name,'A');assert.equal(items[0].text.length,1000)
  assert.equal((await contact(a,b)).affinity,0)
  await b.act('removeMessage',{...peers,message},404)
  await b.act('report',{...peers,message,reason:'spam'})
  await b.act('report',{...peers,message,reason:'spam'})
  await b.act('report',{...peers,reason:'other'})
  const reports=await db.atomic(tx=>tx.list('report',{owner:b.user}))
  assert.equal(reports.length,2);assert.ok(!JSON.stringify(reports).includes('あ'))
  await b.act('post',{...peers,text:'返信1'})
  await b.act('post',{...peers,text:'返信2'})
  assert.equal((await contact(b,a)).affinity,2)
  time.now+=day
  await b.act('post',{...peers,text:'また明日'})
  assert.equal((await contact(b,a)).affinity,2)
  await a.act('post',{...dest,text:'またね'})
  assert.equal((await contact(b,a)).affinity,4)
  await a.act('removeMessage',{...dest,message})
  assert.deepEqual((await history(b,peers)).items.map(m=>m.text).sort(),['返信1','返信2','また明日','またね'].sort())
  await a.act('removeFriend',dest)
  await b.act('messages',peers,404)
  await connect(a,b)
  assert.deepEqual((await history(a,dest)).items,[])
  await b.act('messages',{...peers,before:message},404)
})
test('AC25/SEC15/18　参加前履歴、同時刻50件ページ、頻度、招待、管理権、除名、退会と退出',async t=>{
  const {client,time}=fixture(t)
  const a=await client('管理者'),b=await client('参加者'),c=await client('もう一人'),d=await client('外部')
  await a.act('createGroup',{name:'部屋',role:'admin'},400)
  const {group}=await a.act('createGroup',{name:'部屋'})
  await d.act('roster',{group},404)
  await d.act('messages',{group},404)
  const initial=await a.act('inviteGroup',{group})
  await a.act('cancelGroupInvite',{group})
  await b.act('joinGroup',initial,400)
  await b.act('joinGroup',{code:initial.code},404)
  const old=await a.act('inviteGroup',{group})
  time.now+=7*day
  await b.act('joinGroup',{code:old.code},404)
  for(let i=0;i<53;i++){
    if(i%15===0&&i){await a.act('post',{group,text:'制限'},429);time.now+=minute}
    await a.act('post',{group,text:'お話し '+i})
  }
  const used=await join(a,b,group)
  await c.act('joinGroup',{code:used},404)
  await b.act('inviteGroup',{group},404)
  await b.act('banMember',{group,user:a.user},404)
  const first=await history(b,{group}),second=await history(b,{group,before:first.next})
  assert.equal(first.items.length,50);assert.equal(second.items.length,3)
  assert.equal(new Set([...first.items,...second.items].map(m=>m.text)).size,53)
  const other=await b.act('createGroup',{name:'別の部屋'})
  await b.act('messages',{group:other.group,before:first.next},404)
  await b.act('removeMessage',{group,message:first.items[0].id},404)
  time.now+=minute
  await join(a,c,group)
  await c.act('supportGroup',{group,support:true})
  const post=await c.act('post',{group,text:'メンバーの投稿'})
  await b.act('report',{group,message:post.id,reason:'privacy'})
  await a.act('removeMessage',{group,message:post.id})
  assert.doesNotMatch(JSON.stringify(await history(b,{group})),/メンバーの投稿/)
  await a.act('banMember',{group,user:c.user})
  await c.act('post',{group,text:'退出後'},404)
  await c.act('messages',{group},404)
  await c.act('joinGroup',{code:(await a.act('inviteGroup',{group})).code},404)
  await b.act('rename',{name:'新しい名前'})
  assert.match(JSON.stringify(await a.act('roster',{group})),/新しい名前/)
  const {proof}=await a.act('deleteAccount')
  await a.act('deleteAccount',{proof})
  assert.deepEqual((await b.act('roster',{group})).members,[{id:b.user,name:'新しい名前',admin:true}])
  assert.deepEqual((await history(b,{group})).items,[])
  await join(b,d,group)
  await b.act('leaveGroup',{group})
  await b.act('inviteGroup',{group},404)
  await b.act('messages',{group},404)
  await b.act('post',{group,text:'退出後'},404)
  await d.act('leaveGroup',{group})
  assert.deepEqual((await d.act('groups')).groups,[])
})
test('AC25　同じコミュニティでもブロック後の相互投稿を除外し、他の参加者の投稿は残す',async t=>{
  const {client}=fixture(t)
  const a=await client('A'),b=await client('B'),c=await client('C')
  await connect(a,b)
  const {group}=await a.act('createGroup',{name:'部屋'})
  await join(a,b,group);await join(a,c,group)
  for(const x of [a,b,c])await x.act('post',{group,text:x.user})
  await a.act('block',{peer:b.user})
  for(const [x,y] of [[a,b],[b,a]]){
    const {items}=await history(x,{group})
    assert.equal(items.length,2);assert.ok(items.every(m=>m.from!==y.user))
  }
  assert.equal((await history(c,{group})).items.length,3)
  await a.act('messages',{peer:b.user},404)
})
test('AC30　区分ごとの上限を双方で検査し、申請者の自己承諾・同一区分の二重承諾を防ぐ',async t=>{
  const {client}=fixture(t),a=await client('中心')
  for(const category of Object.keys(relations) as Relation[]){
    for(let i=0;i<relations[category].limit;i++){
      const b=await client(category+i)
      await connect(a,b)
      if(category!=='friend'){
        await a.act('relation',{peer:b.user,category})
        const proposal=(await contact(a,b)).proposal!.id
        await a.act('answerRelation',{peer:b.user,proposal,accept:true},404)
        await b.act('answerRelation',{peer:a.user,proposal,accept:true})
        await b.act('answerRelation',{peer:a.user,proposal,accept:true},409)
      }
      assert.equal((await contact(a,b)).category,category)
    }
    const c=await client('追加')
    if(category==='friend'){
      const {code}=await a.act('invite'),{proof}=await c.act('join',{code})
      await c.act('join',{code,proof},409)
    }else{
      await connect(a,c)
      await c.act('relation',{peer:a.user,category},409)
      await c.act('removeFriend',{peer:a.user})
    }
  }
  const {contacts}=await a.act('friends')
  assert.equal((contacts as unknown[]).length,20)
})
test('AC29/SEC07/08　ポイント付き手紙は確認で動かず、同時再送は1回、ブロックで不成立',async t=>{
  const {client,time}=fixture(t)
  const a=await client('A'),b=await client('B')
  await connect(a,b);time.now+=day
  await a.act('state');await b.act('state')
  const before=a.view.wallet.free
  const data={id:id(),peer:b.user,purpose:'お誘い',body:'海を見にいこう',points:70}
  for(const points of [-1,0.1,1001,'1',null])await a.act('letter',{...data,points},400)
  await a.act('letter',{...data,points:101},409)
  const {proof}=await a.act('letter',data)
  assert.equal(a.view.wallet.free,before)
  assert.deepEqual((await b.act('mail')).letters,[])
  const packet=a.packet('letter',{...data,proof})
  const result=await Promise.all([a.send(packet),a.send(packet)])
  assert.equal(result.filter(x=>x.replayed).length,1)
  assert.equal(a.view.wallet.free,before-70)
  const mail=await b.act('mail')
  assert.equal(b.view.wallet.free,before+70)
  assert.equal((mail.letters as unknown[]).length,1)
  const second={...data,id:id(),points:30}
  const draft=await a.act('letter',second)
  await b.act('block',{peer:a.user})
  await a.act('letter',{...second,proof:draft.proof},404)
  await a.act('state')
  assert.equal(a.view.wallet.sendFree,rules.economy.daily-70)
})
