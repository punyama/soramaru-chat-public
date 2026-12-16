// 目的は同じTOPでの実寸比較。隔離プロファイルと実GLBを使い、4場面の状態・復元・出力寸法を検査する。
import assert from 'node:assert/strict'
import { mkdir,writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { testRoom } from './room-browser.mjs'
import { setup,observe,errors,out,shown,hat,idle,input } from './driver.mjs'

const phase=process.argv[2]??'after'
assert.match(phase,/^[a-z0-9-]+$/)
assert.ok(out,'EVIDENCE_DIR で証跡の出力先を指定してください。')
const folder=join(out,phase)
await mkdir(folder,{recursive:true})
const growth=phase==='growth'
const room=growth?await testRoom():await setup()
const {browser,url}=room
const results=[]
try{
  for(const [width,height,dpr] of [[432,768,2],[390,844,1],[360,640,1],[1440,900,1]]){
    const p=await browser.newPage({viewport:{width,height},deviceScaleFactor:dpr,isMobile:width<600,hasTouch:width<600})
    observe(p,url,growth)
    // 描画時刻だけを制御し、会話、贈呈、再読込は製品と同じイベント経路を通す。
    const start=Date.now()
    await p.clock.install({time:new Date(start)})
    await p.clock.pauseAt(new Date(start+1000))
    const click=selector=>p.locator(selector).dispatchEvent('click')
    async function capture(state,motion,ms){
      await p.clock.fastForward(ms)
      await p.evaluate(()=>document.fonts.ready)
      await shown(p,'ready')
      assert.equal(await p.getAttribute('#scene','data-motion'),motion)
      const file=width+'x'+height+'-dpr'+dpr+'-'+state+'.png'
      const png=await p.screenshot({path:join(folder,file),scale:'device'})
      const pixels=[png.readUInt32BE(16),png.readUInt32BE(20)]
      assert.deepEqual(pixels,[width*dpr,height*dpr])
      const canvas=await p.locator('canvas').evaluate(c=>[c.width,c.height])
      const overflow=await p.locator('#speech').evaluate(s=>s.scrollHeight-s.clientHeight)
      assert.ok(overflow<=1,file+' 短い台詞にスクロールが必要 '+overflow+'px')
      results.push({file,motion,pixels,canvas,overflow})
      console.log(file,pixels,canvas)
    }
    await p.goto(url)
    await shown(p,'ready')
    await idle(p)
    await hat(p,false)
    if(growth)await p.waitForSelector('#growth')
    await capture('greeting',phase==='before'?'idle':'greeting',800)
    await click('#gift')
    await click('[data-item=straw_hat]')
    await p.waitForSelector('#scene[data-motion=gift_hat]')
    await capture('gift','gift_hat',1050)
    await p.clock.fastForward(2400)
    await idle(p)
    await p.reload()
    await shown(p,'ready')
    await hat(p,true)
    await p.clock.fastForward(3000)
    await capture('worn','idle',300)
    await click('#gift')
    await click('[data-item=straw_hat]')
    await hat(p,false)
    await p.clock.fastForward(1200)
    await idle(p)
    await input(p,'今日は、ちょっとだけお散歩したよ。')
    await click('#send')
    await p.waitForSelector('#bubble[data-status=pending]')
    await capture('listening','listen',360)
    await p.close()
  }
  assert.deepEqual(errors,[])
  await writeFile(join(folder,'sizes.json'),JSON.stringify({chromium:browser.version(),results},null,2))
}finally{if(growth)await room.finish();else await browser.close()}
