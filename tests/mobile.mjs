// AC11・16・24。会話と本人確認を同じCookieで行い、可視領域の変化、服の読込失敗、別タブを検査。
import assert from 'node:assert/strict'
import {chromium,webkit} from 'playwright'
import {account,testRoom} from './room-browser.mjs'
import {errors,geometry,observe,ready,shot,shown} from './driver.mjs'

for(const type of [chromium,webkit]){
  const room=await testRoom({type})
  const vendor=type.name()
  const context=await room.browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce',locale:'ja-JP'})
  const p=await context.newPage()
  observe(p,room.url,true)
  const scene=()=>p.waitForSelector('#scene[data-display=ready]')
  const close=async()=>{await p.locator('#panels .close').click();await p.waitForSelector('#panels',{state:'hidden'})}
  const route=async name=>{
    await p.tap('#menu')
    await p.locator('#routes').getByRole('button',{name,exact:true}).tap()
    await p.waitForSelector('#panels[open]')
  }
  async function screen(label){
    await shot(p,'mobile-'+vendor+'-'+label)
    const result=await p.evaluate(()=>{
      const v=visualViewport
      const area=document.querySelector('#panels[open]')??document.body
      const r=area.getBoundingClientRect(),main=area.querySelector('#panel-main')??area
      const small=[...area.querySelectorAll('button,input,select,textarea')].filter(el=>{
        const b=el.getBoundingClientRect()
        return b.width&&b.height&&(b.width<43.99||b.height<43.99)&&el.id!=='draft'
      }).map(el=>el.id||el.textContent)
      return {small,overflow:main.scrollWidth-main.clientWidth,out:Math.max(0,v.offsetTop-r.top,r.bottom-v.offsetTop-v.height,r.right-innerWidth,-r.left)}
    })
    assert.deepEqual(result.small,[],label)
    assert.ok(result.overflow<=1&&result.out<=1,label+' '+JSON.stringify(result))
  }
  async function keyboard(open){
    // Safari等でレイアウトを変えず visualViewport だけが狭くなった場合を模擬する。
    await p.evaluate(open=>{
      const v=visualViewport
      if(open){
        Object.defineProperty(v,'height',{configurable:true,value:360})
        Object.defineProperty(v,'offsetTop',{configurable:true,value:90})
      }else{delete v.height;delete v.offsetTop}
      v.dispatchEvent(new Event('resize'))
      v.dispatchEvent(new Event('scroll'))
    },open)
  }
  try{
    await p.goto(room.url);await ready(p);await p.waitForSelector('#growth');await scene()
    const client=await account(p.context(),room.url)
    const before=client.child
    const session=type===chromium?await p.context().newCDPSession(p):null
    await session?.send('Emulation.setSafeAreaInsetsOverride',{insets:{top:47,bottom:34}})
    const message='明日のお散歩について相談があります。'.repeat(21)
    await p.fill('#draft',message)
    await keyboard(true)
    await screen('typing');await geometry(p)
    await keyboard(false)
    await p.fill('#draft','つづきはあとで')
    await route('友だちと遊ぶ')
    await p.getByRole('button',{name:'アカウントをつなぐ'}).tap()
    await p.getByLabel('友だちに見える名前').fill('朝焼けの丘を歩くペンギン')
    await keyboard(true)
    await screen('name')
    assert.ok(await p.getByLabel('友だちに見える名前').evaluate(el=>{
      const r=el.getBoundingClientRect(),main=document.querySelector('#panel-main').getBoundingClientRect()
      return r.top>=main.top-1&&r.bottom<=main.bottom+1
    }))
    await keyboard(false);await close()
    await p.setViewportSize({width:320,height:568})
    await route('本棚');await screen('books');await close()
    await route('着せ替え');await screen('wear')
    await p.setViewportSize({width:844,height:390})
    await session?.send('Emulation.setSafeAreaInsetsOverride',{insets:{top:0,left:47,right:47,bottom:21}})
    await screen('rotate')
    const missing='**/wear-wreath.glb'
    await p.route(missing,r=>r.abort())
    await p.locator('[data-wear=wreath]').tap()
    await p.waitForSelector('[data-dress-error]')
    await p.getByText(/このお洋服を読み込めません/).waitFor()
    await screen('missing')
    await p.unroute(missing)
    await p.locator('[data-wear=wreath]').tap()
    await p.waitForSelector('#scene[data-outfit~=wreath]')
    await p.getByRole('button',{name:'この姿にする'}).tap()
    await p.waitForSelector('#room #scene[data-outfit~=wreath]')
    assert.doesNotMatch(await p.innerText('#notice'),/表示を休んで/)
    assert.equal(await p.inputValue('#draft'),'つづきはあとで')
    await p.evaluate(()=>{Date.now=()=>Date.UTC(2099,10,1)})
    const q=await p.context().newPage()
    observe(q,room.url,true)
    await q.addInitScript(()=>{Date.now=()=>Date.UTC(2001,0,1)})
    await q.goto(room.url);await ready(q);await shown(q,'ready')
    await q.waitForSelector('#scene[data-outfit~=wreath]')
    await q.click('#menu');await q.locator('#routes').getByRole('button',{name:'着せ替え'}).click()
    await q.locator('[data-wear=straw_hat]').click()
    await q.getByRole('button',{name:'この姿にする'}).click()
    await q.waitForSelector('#room #scene[data-hat=straw_hat]')
    await p.bringToFront()
    await p.waitForSelector('#room #scene[data-hat=straw_hat]')
    await client.act('state')
    assert.equal(client.child.look.head,'straw_hat')
    assert.equal(client.child.bond,before.bond)
    assert.deepEqual(client.child.xp,before.xp)
    assert.equal(client.child.remainingMs,before.remainingMs)
    assert.deepEqual(errors,[])
    console.log(vendor,'可視領域・縦横・長文・試着復旧・タブ同期・時計差 OK')
  }finally{await room.finish()}
}
