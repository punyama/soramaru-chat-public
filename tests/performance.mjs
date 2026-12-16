// 目的はN-01〜05とN-08の代替測定。ビルド済みの公開版を無人の新規プロファイルで測り、実機の数値と区別する。
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {account,records,testRoom} from './room-browser.mjs'
import {accept,connect,offer} from './room.ts'
import { devices } from 'playwright'
import { setup,observe,ready,shown,give,send,hat,sleep,errors,out,shot,saved } from './driver.mjs'

const stability=process.argv.includes('--stability')
const growth=process.argv.includes('--growth')
const room=growth?await testRoom({options:{clock:Date.now}}):await setup()
const {browser,url}=room
const suffix=growth?'-growth':''
const result={browser:browser.version(),profile:'iPhone 13 CSS viewport, Chromium / SwiftShader',cold:[],frames:{},samples:[]}
const save=async()=>{
  if(out)await writeFile(join(out,(stability?'stability':'performance')+suffix+'.json'),JSON.stringify(result,null,2)+'\n')
}
try{
  for(let i=0;i<(stability?1:5);i++){
    const p=await browser.newPage({...devices['iPhone 13'],reducedMotion:'no-preference'})
    observe(p,url,growth)
    const session=await p.context().newCDPSession(p)
    await session.send('Network.enable')
    await session.send('Network.setCacheDisabled',{cacheDisabled:true})
    await session.send('Network.emulateNetworkConditions',{offline:false,latency:100,downloadThroughput:1250000,uploadThroughput:625000})
    await p.addInitScript(()=>{
      // 同一シーンの1回のレンダリングで1度だけ呼ばれるclearを記録する。
      const clear=WebGL2RenderingContext.prototype.clear
      const probe=window.probe={frames:[],reactions:[],widths:new Set()}
      WebGL2RenderingContext.prototype.clear=function(...args){
        if(this.canvas.closest('#scene')){
          probe.frames.push(performance.now())
          probe.widths.add(this.canvas.width)
        }
        return clear.apply(this,args)
      }
      document.addEventListener('click',e=>{
        const touch=e.target.closest('#touch')
        if(!touch&&!e.target.closest('#send,[data-item]'))return
        const start=performance.now()
        const listener=new MutationObserver(()=>{
          if(!touch&&document.body.dataset.operation==='idle')return
          probe.reactions.push(performance.now()-start)
          listener.disconnect()
        })
        listener.observe(touch?document.getElementById('scene'):document.body,{attributes:true,attributeFilter:[touch?'data-motion':'data-operation']})
      },true)
    })
    await p.goto(url,{waitUntil:'domcontentloaded'})
    await ready(p)
    await p.waitForFunction(()=>['ready','fallback'].includes(document.querySelector('#scene').dataset.display))
    await p.waitForLoadState('load')
    await sleep(350)
    const metrics=await p.evaluate(()=>{
      const when=s=>Math.round(performance.getEntriesByName(s)[0]?.startTime)||null
      const bytes=performance.getEntriesByType('resource').reduce((sum,r)=>sum+r.transferSize,0)
      return {input:when('input-ready'),chat:when('chat-ready'),scene:when('scene-ready'),bytes:bytes+performance.getEntriesByType('navigation')[0].transferSize}
    })
    result.cold.push(metrics)
    console.log('cold',i+1,metrics)
    await save()
    if(!stability&&i<4){await p.close();continue}
    await shown(p,'ready')
    if(growth)await p.waitForSelector('#growth')
    async function collect(name){
      const frames=await p.evaluate(()=>window.probe.frames.splice(0))
      if(!name)return
      assert.ok(frames.length>2)
      const values=frames.slice(1).map((t,i)=>t-frames[i]).sort((a,b)=>a-b)
      const data={fps:+(1000*values.length/(frames.at(-1)-frames[0])).toFixed(2),p95Ms:+values[Math.ceil(values.length*.95)-1].toFixed(2),n:values.length,within33ms:Math.round(1000*values.filter(n=>n<=33.3).length/values.length)/10}
      result.frames[name]=data
      console.log(name,data)
      await save()
    }
    await collect()
    if(stability) {
      await session.send('Performance.enable')
      // ブラウザー全体のノード数と、吹き出しから外した古い本文が残っている数を分けて測る。
      await p.evaluate(()=>{
        let removed=[],total=0
        const replaced=new MutationObserver(changes=>{
          for(const c of changes)for(const node of c.removedNodes)if(node.nodeType===Node.TEXT_NODE){
            removed.push(new WeakRef(node))
            total++
          }
        })
        for(const id of ['words','announcement'])replaced.observe(document.getElementById(id),{childList:true})
        window.probe.replacements=()=>{
          removed=removed.filter(ref=>ref.deref())
          return {replaced:total,retained:removed.length,elements:document.body.querySelectorAll('*').length}
        }
      })
      const start=performance.now()
      const samples=['今日はお散歩したよ','桜を見つけたよ','きれいなピンク色だったよ','今日はよく頑張ったよ','ひと休みしようかな']
      for(let minute=0;minute<=15;minute++){
        if(minute){
          await send(p,samples[(minute-1)%samples.length])
          await give(p,['straw_hat','flower','onigiri','straw_hat','flower'][(minute-1)%5])
          await p.tap('#touch')
          assert.equal(await p.getAttribute('#scene','data-motion'),['joy','pout','sad','play'][(minute-1)%4])
          await sleep(Math.max(0,minute*60000-(performance.now()-start)))
        }
        await shown(p,'ready')
        await session.send('HeapProfiler.collectGarbage')
        const {metrics}=await session.send('Performance.getMetrics')
        const data=Object.fromEntries(metrics.filter(m=>['JSHeapUsedSize','Nodes','JSEventListeners','Documents','Frames'].includes(m.name)).map(m=>[m.name,m.value]))
        const sample={seconds:Math.round((performance.now()-start)/1000),...data,...await p.evaluate(()=>({
          ...window.probe.replacements(),draws:window.probe.frames.splice(0).length,articles:document.querySelectorAll('article').length,canvas:document.querySelector('canvas').width
        }))}
        // 会話や贈呈の完了後、開いたままのタブに試行ロックが蓄積しないこと。
        sample.held=await p.evaluate(async()=>(await navigator.locks.query()).held.length)
        assert.equal(sample.held,0)
        const state=growth?Object.entries(await records(p)).find(([key])=>/^room\/[0-9a-f-]+$/.test(key))?.[1]:await saved(p)
        sample.history=state?.timeline.length??0
        assert.equal(sample.history,minute*3)
        assert.equal(sample.articles,0)
        if(minute)assert.ok(sample.replaced>0)
        assert.equal(await p.locator('#bubble').count(),1)
        assert.ok(sample.draws>0)
        result.samples.push(sample)
        console.log('sample',JSON.stringify(sample))
        await save()
      }
      assert.ok(performance.now()-start>=900000)
      await shot(p,'stability'+suffix)
    }else{
      await sleep(60000)
      await collect('idle')
      await send(p,'今日はのんびりしよう')
      for(const [item,name] of [['straw_hat','hat'],['flower','flower'],['onigiri','onigiri'],['straw_hat','hat_off']]){
        await collect()
        await give(p,item)
        await collect(name)
      }
      for(const mood of ['joy','pout','sad','play']){
        await collect()
        await p.tap('#touch')
        assert.equal(await p.getAttribute('#scene','data-motion'),mood)
        await p.waitForSelector('#scene[data-motion=idle]')
        await collect(mood)
      }
      result.msToState=await p.evaluate(()=>window.probe.reactions)
      console.log('click -> DOM',result.msToState)
      assert.equal(result.msToState.length,9)
      await give(p,'straw_hat')
      await hat(p,true)
      await p.evaluate(()=>{
        window.context= document.querySelector('#scene canvas').getContext('webgl2').getExtension('WEBGL_lose_context')
        window.context.loseContext()
      })
      await shown(p,'fallback')
      await give(p,'flower',async()=>{
        assert.match(await p.getAttribute('#scene img','src'),/hat-flower/)
      })
      await p.evaluate(()=>window.context.restoreContext())
      await shown(p,'ready')
      await hat(p,true)
      result.restored=true
      if(growth){
        const peer=await browser.newContext()
        const a=await account(p.context(),url,'あお'),b=await account(peer,url,'もも')
        await a.act('outfit',{look:{head:'wreath',neck:'ribbon',body:'vest',hand:'leaf'}})
        await b.act('outfit',{look:{head:'straw_hat',neck:'bow',body:'apron',hand:'diary'}})
        await connect(a,b)
        await accept(a,await offer(b,a))
        await p.reload()
        await ready(p);await shown(p,'ready')
        const click=name=>p.getByRole('button',{name,exact:true}).first().click()
        for(const [name,item] of [['dressed','leaf'],['visit','diary']]){
          if(name==='visit'){
            await p.click('#menu');await click('友だちと遊ぶ');await click('会いに行く')
            await p.waitForSelector('body[data-visit=companion_visit]')
          }
          await p.waitForSelector('#scene[data-outfit~='+item+']')
          await shot(p,'growth-perf-'+name)
          await collect()
          await sleep(60000)
          await collect(name)
        }
        await peer.close()
      }
      await p.emulateMedia({reducedMotion:'reduce'})
      await sleep(450)
      await collect()
      await sleep(450)
      assert.equal(await p.evaluate(()=>window.probe.frames.length),0)
      result.reduced=true
      console.log('WebGL context loss / restore & reduced motion OK')
    }
    result.screen=await p.evaluate(()=>({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,canvas:[...window.probe.widths]}))
    await p.close()
  }
  assert.deepEqual(errors,[])
  assert.ok(result.cold.every(r=>r.input&&r.chat&&r.scene))
  await save()
}finally{if(growth)await room.finish();else await browser.close()}
