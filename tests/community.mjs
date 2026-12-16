// 前提 ループバックの隔離DBと2端末。目的 メッセージと手紙の到着、承諾、閲覧権を画面から照合する。
import assert from 'node:assert/strict'
import {day} from '../src/rules.ts'
import {account,testRoom} from './room-browser.mjs'
import {errors,geometry,ready,shot} from './driver.mjs'

const room=await testRoom()
const click=(p,name)=>p.getByRole('button',{name,exact:true}).first().click()
const fill=(p,name,value)=>p.getByLabel(name,{exact:true}).fill(value)
const visible=(p,s)=>p.locator('#panel-main').getByText(s,{exact:true}).first().waitFor()
const back=p=>p.click('#panel-back')
const reload=async p=>{await p.reload();await ready(p);await p.click('#friends')}
const harmless='<strong title="文字">秋のお茶</strong>'
const check=async p=>{
  await visible(p,harmless)
  assert.equal(await p.locator('#panel-main strong[title="文字"]').count(),0)
}
let a,b
try{
  a=await room.page();b=await room.page({width:1024,height:768})
  const alice=await account(a.context(),room.url,'なつ'),bob=await account(b.context(),room.url,'あき')
  const {code}=await alice.act('invite')
  const {proof}=await bob.act('join',{code})
  await bob.act('join',{code,proof})
  room.time.now+=day
  await reload(a);await reload(b)
  await click(a,'関係を変更');await a.getByLabel('新しい関係').selectOption('family')
  await click(a,'変更を提案する')
  await visible(a,'家族への変更を提案中')
  await click(b,'更新');await click(b,'変更を承諾する')
  await visible(b,'家族　親密度 0 / 100')
  await click(a,'メッセージ');await fill(a,'メッセージ本文',harmless)
  await click(a,'送信する');await check(a)
  await click(b,'メッセージ');await check(b)
  await fill(b,'メッセージ本文','あたたかいね')
  await click(b,'送信する');await visible(b,'あたたかいね')
  await fill(a,'メッセージ本文','下書き')
  await click(a,'更新する');await visible(a,'あたたかいね')
  assert.equal(await a.getByLabel('メッセージ本文').inputValue(),'下書き')
  await back(a);await back(b);await visible(a,'家族　親密度 2 / 100')
  await click(a,'お手紙を書く')
  await a.getByLabel('目的').selectOption('お誘い')
  await fill(a,'お手紙の本文',harmless)
  await fill(a,'添えるポイント（任意）','30')
  await click(a,'確認画面へ');await visible(a,'添付 30P（無償 30P・有償 0P）')
  await shot(a,'letter-points');await click(a,'このお手紙を届ける')
  await visible(a,'お届け済み')
  await click(b,'お届け箱');await click(b,'手紙を開く');await check(b)
  await reload(a);await reload(b)
  await click(a,'コミュニティ');await fill(a,'コミュニティ名','海のお茶会')
  await click(a,'コミュニティを作る')
  await click(a,'参加コードを作る')
  const join=await a.getByLabel('参加コード',{exact:true}).inputValue()
  await click(a,'一覧へ')
  await click(b,'コミュニティ');await fill(b,'受け取った参加コード',join)
  await click(b,'コードで参加する');await click(b,'ここを応援する')
  await click(b,'応援をやめる');await b.getByRole('button',{name:'ここを応援する'}).waitFor()
  await click(b,'みんなの会話');await fill(b,'メッセージ本文',harmless)
  await click(b,'送信する');await check(b)
  await click(a,'みんなの会話');await check(a)
  await geometry(a);await shot(a,'community')
  await click(a,'投稿を通報');await click(a,'通報を送る')
  await a.getByText('通報を受け付けました。').waitFor()
  await back(a);await click(a,'メンバーを見る')
  a.once('dialog',dialog=>dialog.accept())
  await click(a,'除名する');await visible(a,'海のお茶会　1人')
  await click(b,'更新する')
  await b.getByRole('button',{name:'一覧に戻る'}).waitFor()
  assert.equal(await b.getByText(harmless,{exact:true}).count(),0)
  assert.deepEqual(errors,[])
  console.log('2端末で区分合意・親密度、双方向DM、添付30P、グループ作成・参加・投稿・通報・除名と除名後の表示消去を確認')
}catch(e){
  if(a)await shot(a,'community-failed-a')
  if(b)await shot(b,'community-failed-b')
  throw e
}finally{await room.finish()}
