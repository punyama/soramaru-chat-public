// 目的は長い履歴の保持・消去の確認。200件の保存値を使い、押し出し・再訪時も旧本文が表示や読み上げに出ないこと。
import assert from 'node:assert/strict'
import { fresh, give, startTurn, recordReply } from '../src/state.ts'
import { setup, observe, ready, shown, hat, send, input, count, saved, shot, errors, sleep } from './driver.mjs'

const state=fresh()
give(state,'straw_hat',0)
for(let i=0;i<100;i++){
  const request=startTurn(state,'記録'+i)
  recordReply(state,request,'思い出'+i,'complete')
}
assert.equal(state.timeline.length,200)
const {browser,url}=await setup()
try{
  const p=await browser.newPage({viewport:{width:420,height:780},reducedMotion:'reduce'})
  observe(p,url)
  await p.goto(url)
  await ready(p)
  const emptySize=await count(p,'body *')
  await p.evaluate(state=>new Promise((resolve,reject)=>{
    const db=indexedDB.open('soramaru-chat',1)
    db.onerror=()=>reject(db.error)
    db.onsuccess=()=>{
      const store=db.result.transaction('history','readwrite')
      store.onabort=()=>reject(store.error)
      store.oncomplete=()=>{db.result.close();resolve()}
      store.objectStore('history').put(state,'current')
    }
  }),state)
  await p.reload()
  await ready(p)
  await shown(p,'ready')
  await hat(p,true)
  const hidden=async()=>{
    assert.ok(await p.isVisible('#greeting'))
    assert.equal(await count(p,'#entries,#log,#latest,article,.reply,.present,.user'),0)
    assert.equal(await count(p,'#bubble'),1)
    assert.equal(await count(p,'body *'),emptySize)
    assert.doesNotMatch(await p.textContent('body'),/記録\d|思い出\d|ちょっと休もう/)
    assert.doesNotMatch(await p.locator('body').ariaSnapshot(),/記録\d|思い出\d|ちょっと休もう/)
  }
  await hidden()
  assert.deepEqual((await saved(p)).timeline,state.timeline)
  await shot(p,'history-hidden')
  const session=await p.context().newCDPSession(p)
  await session.send('Performance.enable')
  async function nodes(){
    await session.send('HeapProfiler.collectGarbage')
    return (await session.send('Performance.getMetrics')).metrics.find(m=>m.name==='Nodes').value
  }
  const high=await nodes()
  const answer=await send(p,'ちょっと休もう')
  const after=(await saved(p)).timeline
  assert.equal(after.length,200)
  assert.equal(after[0].text,'記録1')
  assert.equal(after.at(-2).text,'ちょっと休もう')
  assert.equal(after.at(-1).text,answer)
  assert.ok(answer)
  assert.doesNotMatch(await p.textContent('body'),/記録\d|思い出\d|ちょっと休もう/)
  assert.equal(await count(p,'body *'),emptySize)
  await p.click('#touch')
  assert.ok(!(await p.textContent('body')).includes(answer))
  assert.deepEqual((await saved(p)).timeline,after)
  await p.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})))
  await hidden()
  assert.equal(await p.textContent('#announcement'),'')
  assert.deepEqual((await saved(p)).timeline,after)
  await input(p,'復帰しても読める下書き')
  await p.emulateMedia({reducedMotion:'no-preference'})
  await p.evaluate(()=>{
    window.drawCount=0
    const clear=WebGL2RenderingContext.prototype.clear
    WebGL2RenderingContext.prototype.clear=function(...args){
      window.drawCount++
      return clear.apply(this,args)
    }
  })
  await p.waitForFunction(()=>window.drawCount>=3)
  const stopped=await p.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true})
    document.dispatchEvent(new Event('visibilitychange'))
    return window.drawCount
  })
  await sleep(320)
  assert.equal(await p.evaluate(()=>window.drawCount),stopped)
  await p.evaluate(()=>{
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await p.waitForFunction(stopped=>window.drawCount>stopped,stopped)
  await p.emulateMedia({reducedMotion:'reduce'})
  await p.reload()
  await ready(p)
  assert.equal(await p.inputValue('#draft'),'復帰しても読める下書き')
  await hat(p,true)
  await hidden()
  assert.deepEqual((await saved(p)).timeline,after)
  assert.ok(!(await p.textContent('body')).includes(answer))
  await p.click('#menu')
  await p.click('#clear')
  await p.click('#erase')
  await p.waitForSelector('#greeting')
  await p.waitForSelector('#confirm',{state:'hidden'})
  const low=await nodes()
  assert.equal((await saved(p)).timeline.length,0)
  await hidden()
  await p.reload()
  await ready(p)
  await hat(p,true)
  assert.equal(await p.inputValue('#draft'),'')
  await hidden()
  assert.equal((await saved(p)).timeline.length,0)
  assert.deepEqual(errors,[])
  console.log('履歴200件の整理・本文の非表示・疑似バックグラウンド・復帰・消去 OK', {high,low})
}finally{await browser.close()}
