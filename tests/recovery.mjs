// 目的は異常復旧。合成応答を途中で切断し、同じ発言を再利用して後続操作と消去を守る。
import { setup, observe, ready, idle, hat, give, input, type, send, count, lastReply, shot, errors, sleep, shown, storedCount, saved } from './driver.mjs'
import { Ledger } from '../server/ledger.ts'
import { chat } from '../server/chat.ts'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const ledger=new Ledger(':memory:',5)
const requests=[]
const endpoint=chat(ledger,async(r,_messages,signal,delta)=>{
  requests.push(r)
  if(requests.length===1){
    delta('途切れた')
    await delay(450,null,{signal})
    throw Error('do-not-emit')
  }
  if(requests.length===3||requests.length===4){
    delta('遅い')
    await delay(1600)
    delta('以前の差分')
  }
  return {finalText:'再開できたよ。',emotion:'gentle'}
},30000)
const {browser,url}=await setup(undefined,endpoint)
try{
  const ctx=await browser.newContext({reducedMotion:'reduce',viewport:{width:412,height:820}})
  const p=await ctx.newPage()
  observe(p,url)
  await p.goto(url)
  await ready(p)
  await type(p,'<img src=x onerror=alert(1)>')
  await p.waitForSelector('#bubble[data-status=streaming]')
  await input(p,'次の下書き')
  await idle(p)
  assert.equal(await lastReply(p),'途切れた')
  assert.equal(await count(p,'#bubble img,.user img'),0)
  assert.doesNotMatch(await p.textContent('body'),/onerror=alert/)
  await p.click('#touch')
  assert.ok(await p.isVisible('#retry'))
  assert.equal(await lastReply(p),'途切れた')
  assert.equal(requests.length,1)
  assert.doesNotMatch(await p.innerText('body'),/do-not-emit/)
  await shot(p,'interrupted')
  await p.click('#retry')
  await p.waitForSelector('#bubble[data-status=complete]')
  assert.equal(requests[0].turnId,requests[1].turnId)
  assert.notEqual(requests[0].attemptId,requests[1].attemptId)
  assert.deepEqual(requests[1].history,[])
  assert.equal(await storedCount(p,'user_message'),1)
  assert.equal(await lastReply(p),'再開できたよ。')
  assert.equal(await p.inputValue('#draft'),'次の下書き')
  await give(p,'straw_hat')
  await type(p,'ゆっくり')
  await p.waitForSelector('#bubble[data-status=streaming]')
  await p.reload()
  await ready(p)
  assert.equal((await saved(p)).timeline.at(-1).status,'interrupted')
  assert.ok(await p.isVisible('#greeting'))
  assert.ok(await p.isHidden('#retry'))
  assert.doesNotMatch(await p.textContent('body'),/ゆっくり|遅い|以前の差分/)
  await hat(p,true)
  assert.equal(requests.length,3)
  await give(p,'flower')
  assert.ok(await p.isHidden('#retry'))
  await type(p,'消す前のことば')
  await p.waitForSelector('#bubble[data-status=streaming]')
  const other=await ctx.newPage()
  await other.goto(url)
  await ready(other)
  // もう一方のタブの生成中に開いても、中断扱いにしたり重複再送を許したりしない。
  assert.equal((await saved(other)).timeline.at(-1).status,'streaming')
  assert.ok(await other.isHidden('#retry'))
  assert.ok(await other.isVisible('#greeting'))
  assert.doesNotMatch(await other.textContent('body'),/消す前のことば|遅い/)
  await other.click('#menu')
  await other.click('#clear')
  await other.click('#erase')
  await p.waitForSelector('#greeting')
  await sleep(1800)
  await p.reload()
  await ready(p)
  assert.equal(await count(p,'article'),0)
  assert.equal((await saved(p)).timeline.length,0)
  assert.doesNotMatch(await p.textContent('body'),/以前の差分|消す前のことば/)
  await hat(p,true)
  await send(p,'新しい会話')
  assert.equal(requests[4].characterState.headSlot,'straw_hat')
  assert.deepEqual(requests[4].history,[])
  await type(p,'上限の確認')
  await p.waitForSelector('#bubble[data-status=failed]')
  await idle(p)
  assert.match(await p.locator('.problem').innerText(),/上限/)
  assert.equal(requests.length,5)
  await give(p,'onigiri')
  console.log('AC-05/14/18/23 中断・再送・タブ間削除・遅延無効化・上限後贈呈 OK')
  await ctx.close()

  const q=await browser.newPage({reducedMotion:'reduce'})
  observe(q,url)
  await q.route('**/hat-flower.webp',route=>route.abort())
  await q.route('**/hat-joy.webp',route=>route.abort())
  await q.route('**/*.glb',route=>route.abort())
  await q.goto(url)
  await shown(q,'fallback')
  await give(q,'straw_hat')
  // 表情だけが欠けても帽子と一言を維持し、次の同じタッチ時には再取得する。
  const failed=q.waitForEvent('requestfailed',r=>r.url().endsWith('/hat-joy.webp'))
  await q.click('#touch')
  await failed
  await q.waitForSelector('#scene[data-motion=idle]')
  assert.match(await q.getAttribute('#scene img','src'),/hat-idle/)
  assert.match(await lastReply(q),/うれしい/)
  await q.unroute('**/hat-joy.webp')
  for(const motion of ['pout','sad','play','joy']){
    await q.click('#touch')
    await q.waitForSelector('#scene img[src$="hat-'+motion+'.webp"]')
  }
  await q.click('#gift')
  assert.ok(await q.isDisabled('[data-item=flower]'))
  await q.keyboard.press('Escape')
  await hat(q,true)
  assert.equal(await storedCount(q,'gift_event'),1)
  await q.unroute('**/hat-flower.webp')
  await give(q,'flower')
  await q.close()
  console.log('AC-12 縮退画像の失敗を贈呈にせず再取得可能 OK')

  const write=await browser.newPage({reducedMotion:'reduce'})
  observe(write,url)
  await write.goto(url)
  await ready(write)
  await write.evaluate(()=>{
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value,...rest){
      if(value?.characterState?.headSlot==='straw_hat') throw new DOMException('Full','QuotaExceededError')
      return put.call(this,value,...rest)
    }
  })
  await give(write,'straw_hat')
  await hat(write,true)
  assert.match(await write.innerText('#notice'),/保存できません/)
  await write.click('#menu')
  await write.click('#clear')
  await write.click('#erase')
  await write.waitForSelector('#greeting')
  assert.match(await write.innerText('#notice'),/保存先の消去を確認できません/)
  await write.reload()
  await ready(write)
  await hat(write,false)
  assert.equal(await storedCount(write,'gift_event'),0)
  console.log('AC-13 トランザクション中断で両方を巻き戻し、画面内は維持 OK')
  await write.close()
  assert.deepEqual(errors,[])
}finally{
  await browser.close()
  ledger.close()
}

// 目的はN-07の既定値の確認。応答を止めた状態から30秒で抜け、再送と贈呈ができること。
const limit=new Ledger(':memory:')
let interrupted=false, stalled=true
const timeout=await setup(undefined,chat(limit,async(_r,_messages,signal)=>{
  if(stalled){
    stalled=false
    signal.addEventListener('abort',()=>{interrupted=true},{once:true})
    await delay(60000,null,{signal})
  }
  return {finalText:'もう一度おはなしできたよ。',emotion:'gentle'}
}))
try{
  const p=await timeout.browser.newPage({reducedMotion:'reduce'})
  observe(p,timeout.url)
  await p.goto(timeout.url)
  await ready(p)
  await type(p,'切断から復旧')
  const started=performance.now()
  await p.waitForSelector('.problem',{timeout:33000})
  const elapsed=Math.round(performance.now()-started)
  assert.ok(elapsed>=29000&&elapsed<33000,elapsed+' ms')
  assert.match(await p.innerText('.problem'),/時間/)
  await p.waitForTimeout(150)
  assert.equal(interrupted,true)
  await p.click('#retry')
  await p.waitForSelector('#bubble[data-status=complete]')
  assert.equal(await storedCount(p,'user_message'),1)
  await give(p,'onigiri')
  await idle(p)
  assert.deepEqual(errors,[])
  console.log('N-07 実時間の自動中断・上流への停止・復帰 OK',elapsed,'ms')
}finally{
  await timeout.browser.close()
  limit.close()
}
