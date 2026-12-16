import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../server/http.ts'

export const out=process.env.EVIDENCE_DIR
export const browserOptions={args:['--enable-unsafe-swiftshader']}
export const errors=[]
export async function setup(type=chromium,endpoint) {
  const server=serve('dist',endpoint)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port+'/'
  const browser=await type.launch(type===chromium?browserOptions:{}).catch(e=>{server.close();throw e})
  browser.on('disconnected',()=>server.close())
  return {browser,url}
}

export function observe(page,url,life=false){
  page.setDefaultTimeout(12000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{
    if(!r.url().startsWith(url)&&!r.url().startsWith('blob:')&&!r.url().startsWith('data:'))errors.push('unexpected connection '+r.url().slice(0,60))
    if(r.method()==='POST'&&!r.url().endsWith('/api/chat')&&!(life&&['/api/life','/api/relay','/api/ad-film'].some(path=>r.url()===new URL(path,url).href)))errors.push('unexpected POST')
  })
}
export async function shot(page,name){
  if(!out)return
  await mkdir(out,{recursive:true})
  await page.screenshot({path:join(out,name+'.png'),scale:'css'})
}
export const ready=page=>page.waitForFunction(()=>performance.getEntriesByName('chat-ready').length>0)
export const idle=page=>page.waitForSelector('body[data-operation="idle"]')
export const shown=(page,kind)=>page.waitForSelector('#scene[data-display="'+kind+'"]',{state:'attached'})
export const hat=(page,worn)=>page.waitForSelector('#scene[data-hat="'+(worn?'straw_hat':'none')+'"]',{state:'attached'})
export const count=(page,selector)=>page.locator(selector).count()
export const lastReply=page=>page.textContent('#words')
// 非表示の履歴は画面に反映せず、同一オリジンの保存値を直接照合する。
export const saved=page=>page.evaluate(()=>new Promise((resolve,reject)=>{
  const db=indexedDB.open('soramaru-chat',1)
  db.onerror=()=>reject(db.error)
  db.onsuccess=()=>{
    const read=db.result.transaction('history').objectStore('history').get('current')
    read.onerror=()=>reject(read.error)
    read.onsuccess=()=>resolve(read.result)
    db.result.close()
  }
}))
export const storedCount=async(page,kind)=>(await saved(page)).timeline.filter(e=>e.kind===kind).length
export const sleep=ms=>new Promise(r=>setTimeout(r,ms))
export const input=async(page,text)=>{await page.locator('#draft').fill(text)}
export const type=async(page,text)=>{
  await idle(page)
  await input(page,text)
  await page.click('#send')
}
export async function send(page,text){
  await type(page,text)
  await idle(page)
  assert.equal(await page.getAttribute('#bubble','data-status'),'complete')
  assert.equal(await count(page,'article,.reply,.user,#entries,#latest'),0)
  return lastReply(page)
}
export async function give(page,item,whileOpen){
  await idle(page)
  await page.click('#gift')
  const card=page.locator('[data-item='+item+']')
  const previous=await lastReply(page)
  await card.click()
  await page.waitForFunction(old=>document.getElementById('bubble').dataset.status==='present'&&document.getElementById('words').textContent!==old,previous)
  if(whileOpen) await whileOpen()
  await idle(page)
  assert.equal(await count(page,'#bubble[data-status=present]'),1)
  assert.equal(await count(page,'article,.present'),0)
}
export async function geometry(page){
  const d=await page.evaluate(()=>{
    const rect=id=>document.getElementById(id).getBoundingClientRect()
    const counter=rect('count')
    const shown=(!counter.height||(counter.left>=0&&counter.top>=rect('draft').bottom&&counter.bottom<=innerHeight+1))&&['draft','send','gift'].every(id=>{
      const r=rect(id)
      return r.left>=0&&r.right<=innerWidth+1&&r.height>0&&r.bottom<=innerHeight+1
    })
    const targets=['send',document.body.dataset.visit?'home':'menu','gift','touch'].every(id=>rect(id).width>=44&&rect(id).height>=44)
    const b=rect('bubble'), s=rect('scene')
    const overlap=document.querySelector('header').getBoundingClientRect().bottom-b.top
    const legible=b.left>=0&&b.right<=innerWidth+1&&b.bottom<=document.querySelector('footer').getBoundingClientRect().top+1&&
      rect('speech').height>0&&b.left+b.width/2>s.left+s.width/2&&(b.left>=s.right-1||b.bottom<s.top+.12*s.height)
    return {shown,targets,overlap,legible,counter:counter.toJSON(),b:b.toJSON(),s:s.toJSON(),width:document.documentElement.scrollWidth,screen:innerWidth,box:rect('draft').toJSON(),height:innerHeight}
  })
  assert.ok(d.targets&&d.shown&&d.legible&&d.overlap<=1&&d.width<=d.screen,JSON.stringify(d))
}
