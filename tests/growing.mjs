// AC01〜08/11/13/19/20 隔離ブラウザーで着せ替え・学習・再訪、画面外へのはみ出しを確認する。
import assert from 'node:assert/strict'
import {library} from '../server/lessons.ts'
import {save,durationMs} from '../server/growth.ts'
import {hour,day} from '../src/rules.ts'
import {testRoom} from './room-browser.mjs'
import {errors,geometry,give,ready,send,shot,shown} from './driver.mjs'

const room=await testRoom()
const p=await room.page()
const click=name=>p.getByRole('button',{name,exact:true}).first().click()
const close=async()=>{await p.locator('#panels .close').click();await p.waitForSelector('#panels',{state:'hidden'})}
const menu=async name=>{await p.click('#menu');await p.locator('#routes').getByRole('button',{name,exact:true}).click()}
const dress=async key=>p.waitForFunction(k=>document.getElementById('scene').dataset.outfit?.split(' ').includes(k),key)
const wear=async key=>{await p.click('[data-wear="'+key+'"]');await dress(key)}
const reload=async()=>{await p.reload();await ready(p);await p.waitForSelector('#growth');await shown(p,'ready')}
const current=async()=>(await room.db.atomic(tx=>tx.list('companion',{})))[0]
const panel=async name=>{
  assert.ok(await p.locator('#panels').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  await shot(p,'growth-'+name)
}
try{
  await p.waitForSelector('#growth');await shown(p,'ready')
  await geometry(p);await shot(p,'growth-top')
  await menu('着せ替え')
  await wear('beret')
  assert.ok(await p.getByRole('button',{name:'この姿にする'}).isDisabled())
  await panel('try')
  await wear('wreath');await click('くびもと');await wear('ribbon')
  await click('お洋服');await wear('vest');await click('手もち');await wear('leaf')
  await panel('closet')
  await click('この姿を保存');await p.getByText('コーデを保存したよ。').waitFor()
  await click('この姿にする')
  await p.waitForSelector('#room #scene');await dress('leaf')
  assert.deepEqual((await current()).look,{head:'wreath',neck:'ribbon',body:'vest',hand:'leaf'})
  await reload();await dress('wreath')
  await geometry(p)
  assert.ok(await p.evaluate(()=>{
    const scene=document.querySelector('#scene').getBoundingClientRect()
    return document.querySelector('.tail').getBoundingClientRect().bottom<scene.top+scene.height*.11
  }),'吹き出しの先端を花冠から離す')
  await shot(p,'growth-dressed')
  for(const gift of ['flower','onigiri']){
    await give(p,gift,()=>shot(p,'growth-'+gift))
    await dress('leaf');assert.equal((await current()).look.hand,'leaf')
  }
  await shot(p,'growth-restored')
  await menu('本棚')
  await panel('books')
  const words=p.locator('#panel-main section').filter({hasText:'ことばの絵本'})
  await words.getByRole('button',{name:'贈って読む'}).click()
  await dress('reading');await shot(p,'growth-reading')
  room.time.now+=durationMs(await current(),library.words[0])-1
  await reload()
  assert.equal((await current()).xp.language,0)
  room.time.now++
  await reload()
  await p.locator('#words').filter({hasText:'幸せ'}).waitFor()
  await shot(p,'growth-discovery')
  assert.match(await send(p,'幸せって本で覚えた？'),/心が満たされ/)
  await p.click('#growth');await panel('stats')
  await p.getByRole('button',{name:/覚えたこと/}).first().click()
  await p.getByText(/お話で使ったよ/).waitFor()
  await panel('lesson')
  await click('一緒に練習する')
  await p.getByLabel('あなたの答え').fill('そばにいて幸せだよ。')
  await click('答えを見せる')
  await click('成長を見る')
  assert.equal((await current()).practice.language,1)
  await click('役割と条件');await panel('roles')
  await close()
  await menu('設定');await click('おやすみにする')
  await click('育成を再開する')
  await close()
  room.time.now+=7*day
  await reload()
  await p.waitForSelector('#scene[data-motion=reunion]');await shot(p,'growth-welcome')
  const lost=await current();assert.equal(lost.absence.loss,4);assert.ok(lost.absence.tears)
  await reload()
  await p.waitForSelector('#scene[data-motion=lonely]')
  await give(p,'flower')
  assert.equal((await current()).absence.loss,0)
  // 条件達成自体は growth.test.ts で通す。ここでは習得後の画面を隔離DBから再現。
  const known=await current()
  known.mastery.daily_secretary=8
  await room.db.atomic(async tx=>save(tx,known))
  await reload();await menu('役割を選ぶ')
  await p.locator('#panel-main section').filter({hasText:'くらしの秘書'}).getByRole('button',{name:'この役割にする'}).click()
  await p.getByText('くらしの秘書になったよ。',{exact:false}).waitFor()
  await click('お手伝いを頼む');await click('案をつくる')
  const proposal=p.getByLabel('編集できる下書き')
  assert.match(await proposal.inputValue(),/09:20〜09:35/)
  await proposal.fill('明日は本を読む')
  await panel('plan')
  await click('予定を作る')
  const when=new Date(room.time.now+10*hour).toISOString().slice(0,16)
  await p.getByLabel('日時').fill(when)
  await click('保存内容を確認');await p.getByText('確定して保存').waitFor()
  await panel('confirm')
  assert.equal((await room.db.atomic(tx=>tx.list('reminder',{}))).length,0)
  await click('確定して保存')
  await p.getByText('保存しました。').waitFor()
  await close()
  room.time.now+=hour
  await reload();await p.waitForSelector('#growth[data-unread]');await p.click('#growth')
  await click('お知らせがあります。予定を見る');await p.getByText(/時間です/).waitFor();await panel('due')
  await click('停止');await click('停止する')
  await p.getByText('停止しました。').waitFor()
  await close()
  assert.ok(!(await room.db.atomic(tx=>tx.list('reminder',{tag:'active'}))).length)
  await p.setViewportSize({width:1440,height:900})
  await p.click('#growth');await panel('wide')
  await close();await geometry(p)
  assert.deepEqual(errors,[])
  console.log('3D試着・装備・2種の一時演出・読書・発見・実践・参照・復帰・スマホとPCの配置 OK')
}catch(error){
  await shot(p,'growth-failure')
  console.error('停止画面',await p.locator('body').innerText().then(s=>s.slice(0,220)),errors)
  throw error
}finally{await room.finish()}
