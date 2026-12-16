// 目的はAC-21の連続動作。実際のGLBと通常のモーションで、接地と手元を目視確認できる画像を残す。
import assert from 'node:assert/strict'
import { setup,observe,ready,shown,shot,idle,hat,give,type,sleep,errors,saved,input,lastReply } from './driver.mjs'

const {browser,url}=await setup()
try{
  const p=await browser.newPage({viewport:{width:480,height:940},reducedMotion:'no-preference'})
  observe(p,url)
  const requests=[]
  p.on('request',r=>{if(r.method()==='POST'||/-(joy|pout|sad|play)\.webp/.test(r.url()))requests.push(r.url())})
  // 画像の読み込み中にも始まる初回の挨拶を、画面の準備と同時に待つ。
  await p.goto(url,{waitUntil:'domcontentloaded'})
  async function capture(action,name,delay){
    await p.waitForSelector('#scene[data-motion='+action+']')
    await sleep(delay)
    assert.equal(await p.getAttribute('#scene','data-motion'),action)
    await shot(p,'pose-'+name)
  }
  await Promise.all([ready(p),shown(p,'ready'),capture('greeting','greeting',710)])
  await capture('idle','idle',240)
  // 目的は4表情と自動復帰。実GLBでも1クリックにつき1動作で、下書き以外の保存も通信も発生しない。
  await input(p,'書きかけだよ')
  const before=await saved(p)
  assert.equal(before.draft.text,'書きかけだよ')
  await p.mouse.click(4,190)
  assert.equal(await p.getAttribute('#scene','data-motion'),'idle')
  for(const [motion,word,delay] of [['joy','うれしい',495],['pout','ぷんぷん',675],['sad','おふね',960],['play','踊ろう',840]]){
    await p.click('#touch')
    await capture(motion,motion,delay)
    assert.ok((await lastReply(p)).includes(word))
    assert.equal(await p.textContent('#announcement'),'そらまる。'+await lastReply(p))
    await p.waitForSelector('#scene[data-motion=idle]',{timeout:3000})
    assert.equal(await p.inputValue('#draft'),before.draft.text)
    assert.deepEqual(await saved(p),before)
  }
  await p.focus('#touch')
  await p.keyboard.press('Enter')
  assert.equal(await p.getAttribute('#scene','data-motion'),'joy')
  await p.keyboard.press('Space')
  assert.equal(await p.getAttribute('#scene','data-motion'),'pout')
  await give(p,'straw_hat',async()=>{
    assert.ok(await p.isDisabled('#touch'))
    await p.evaluate(()=>document.getElementById('touch').click())
    await capture('gift_hat','hat-start',275)
    await capture('gift_hat','hat',620)
  })
  await p.click('#touch')
  await capture('sad','hat-sad',925)
  await p.click('#touch')
  await capture('play','hat-play',835)
  await hat(p,true)
  await type(p,'お散歩してきたよ')
  assert.ok(await p.isDisabled('#touch'))
  await p.evaluate(()=>document.getElementById('touch').click())
  await capture('listen','listen',160)
  await capture('reply','reply',365)
  await idle(p)
  await hat(p,true)
  await p.click('#touch')
  await capture('joy','hat-joy',475)
  await p.click('#touch')
  await capture('pout','hat-pout',800)
  await give(p,'flower',async()=>{
    await capture('gift_flower','flower',985)
    await hat(p,true)
  })
  await give(p,'onigiri',async()=>{
    await capture('gift_onigiri','hold',420)
    await capture('gift_onigiri','bite',570)
    await capture('gift_onigiri','after',355)
    await hat(p,true)
  })
  await give(p,'straw_hat',async()=>capture('hat_off','off',200))
  await hat(p,false)
  await capture('idle','rest',180)
  await shown(p,'ready')
  assert.equal((await saved(p)).timeline.length,6)
  assert.deepEqual(requests,[])
  assert.deepEqual(errors,[])
  console.log('AC-21 実画面の12動作・連打・キーボード・装備を確認。画像を目視で照合してください。')
}finally{await browser.close()}
