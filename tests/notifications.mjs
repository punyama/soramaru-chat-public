// AC25〜30 権限拒否はブラウザー内で模擬。実際のService Workerで表示引数とクリック先を確認する。
import assert from 'node:assert/strict'
import {testRoom} from './room-browser.mjs'
import {chromium} from 'playwright'
import {browserOptions,errors,ready,shot} from './driver.mjs'
import {jobs} from '../server/jobs.ts'
import {day} from '../src/rules.ts'

const room=await testRoom({options:{random:()=>0,push:{publicKey:'stub',send:async()=>{throw Error('unexpected send')}}}})
const p=await room.browser.newPage({viewport:{width:375,height:667},hasTouch:true,reducedMotion:'reduce'})
observeErrors()
function observeErrors(){p.on('pageerror',e=>errors.push(e.message))}
await p.addInitScript(()=>{
  window.permissionRequests=0
  Object.defineProperty(Notification,'permission',{configurable:true,get:()=>window.permissionRequests?'denied':'default'})
  Notification.requestPermission=async()=>{window.permissionRequests++;return 'denied'}
})
const click=name=>p.getByRole('button',{name,exact:true}).first().click()
const sync=async()=>{await ready(p);await p.waitForSelector('#growth')}
try{
  await p.goto(room.url);await sync()
  assert.equal(await p.evaluate(()=>window.permissionRequests),0)
  assert.equal(room.browser.contexts()[0].serviceWorkers().length,0)
  assert.equal(await p.evaluate(()=>fetch('/app.webmanifest').then(r=>r.json()).then(x=>x.display)),'standalone')
  await p.click('#menu');await click('この子の相談');await click('相談の時間と通知')
  await click('通知を受け取る')
  await p.getByText(/ブラウザーの設定で通知がオフ/).waitFor()
  assert.equal(await p.evaluate(()=>window.permissionRequests),1)
  await shot(p,'notify-denied')
  await p.locator('#panels .close').click()
  const [pref]=await room.db.atomic(tx=>tx.list('preferences',{}))
  room.time.now=pref.scheduledAt;await jobs(room.runtime)
  await p.reload();await sync()
  await p.click('#growth');await click('相談が届いたよ')
  const [event]=await room.db.atomic(tx=>tx.list('concern',{tag:'available'}))
  await p.getByRole('button',{name:/^1\s/}).waitFor()
  assert.equal(await p.getByRole('button',{name:/^[1-4]\s/}).count(),4)
  await shot(p,'notify-answer')
  await p.getByRole('button',{name:/^1\s/}).click();await p.locator('#words').filter({hasText:'ありがとう！'}).waitFor()
  await shot(p,'notify-thanks')
  const worker=p.context().waitForEvent('serviceworker')
  await p.evaluate(async()=>{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready})
  const sw=await worker
  // 通知だけを有効にしても、試着用の保存を開始しない。
  assert.deepEqual(await p.evaluate(()=>caches.keys()),[])
  // ヘッドレスシェルと権限拒否用のモックから独立した、フルブラウザーの一時プロファイルで配信結果も読む。
  const context=await chromium.launchPersistentContext('',{...browserOptions,executablePath:process.env.SORAMARU_TEST_CHROME??chromium.executablePath()})
  try{
    await context.grantPermissions(['notifications'],{origin:new URL(room.url).origin})
    const actual=await context.newPage()
    await actual.goto(room.url)
    assert.equal(await actual.evaluate(()=>Notification.permission),'granted')
    const w=context.waitForEvent('serviceworker')
    await actual.evaluate(async()=>{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready})
    const delivered=await (await w).evaluate(async eventId=>{
    let result
    const push=new PushEvent('push',{data:JSON.stringify({eventId})})
    Object.defineProperty(push,'waitUntil',{value:p=>{result=p}})
    self.dispatchEvent(push);await result
    const list=await self.registration.getNotifications()
    const output=list.map(n=>[n.title,n.data.eventId])
    for(const item of list)item.close()
    return output
  },event.id)
    assert.deepEqual(delivered,[['そらまるから、おはなしがあるよ',event.id]])
  }finally{await context.close()}
  const locked=await sw.evaluate(async eventId=>{
    let captured,opened,result
    self.registration.showNotification=async(title,options)=>{captured={title,options}}
    self.clients.openWindow=async url=>{opened=url}
    const push=new PushEvent('push',{data:JSON.stringify({eventId,body:'表示しない情報'})})
    Object.defineProperty(push,'waitUntil',{value:p=>{result=p}})
    self.dispatchEvent(push);await result
    const click=new Event('notificationclick')
    Object.assign(click,{notification:{...captured.options,close(){}},waitUntil:p=>{result=p}})
    self.dispatchEvent(click);await result
    return {captured,opened}
  },event.id)
  assert.equal(locked.captured.title,'そらまるから、おはなしがあるよ')
  assert.doesNotMatch(JSON.stringify(locked),/表示しない情報|お花|似合いそう/)
  assert.deepEqual(locked.captured.options.data,{eventId:event.id})
  assert.equal(locked.opened,'/#concern='+event.id)
  room.time.now+=day
  await p.goto(new URL(locked.opened,room.url).href)
  await p.getByText('このお話は開けないよ').waitFor()
  await shot(p,'notify-expired')
  assert.equal(await p.locator('#panels textarea').count(),0)
  assert.equal((await room.db.atomic(tx=>tx.list('outbox',{}))).length,0)
  assert.deepEqual(errors,[])
  console.log('Chromium 375×667　初回許可なし、拒否後の相談とお礼、実SWの模擬Push、対象終了の再認可 OK')
}catch(e){
  await shot(p,'notify-failure')
  console.error(errors,await p.locator('#panels').innerText().then(s=>s.slice(0,140)))
  throw e
}finally{await room.finish()}
