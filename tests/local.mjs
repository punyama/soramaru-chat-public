// 目的は実モデルを通る正常系と再起動時の上限。隔離した台帳で合成会話し、本文が運用ログに残らないことも確認する。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, symlink, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import {chatHome} from '../server/home.ts'
import { browserOptions, observe, ready, shown, idle, send, type, give, hat, errors, shot } from './driver.mjs'

const home=chatHome()
const work=await mkdtemp(join(tmpdir(),'soramaru-qa-'))
const port=process.env.TEST_PORT??'4173'
const url='http://127.0.0.1:'+port+'/'
let logs='', proc, browser
async function launch(loading=false){
  const env={...process.env,CHAT_HOME:work,PORT:port,LLM_PROVIDER:'local',DAILY_REQUESTS:'5'}
  proc=spawn(process.execPath,['server/main.ts'],{env,stdio:['ignore','pipe','pipe']})
  const result=Promise.withResolvers()
  proc.once('error',result.reject)
  proc.once('exit',()=>result.reject(Error('起動失敗')))
  proc.stderr.on('data',chunk=>logs+=chunk)
  proc.stdout.on('data',chunk=>{
    logs+=chunk
    if(chunk.includes(loading?'モデルを準備しています':url))result.resolve(chunk.toString())
  })
  const stop=setTimeout(()=>result.reject(Error('起動タイムアウト')),100000)
  try{assert.match(await result.promise,loading?/準備しています/:/ローカルLLM/)} finally{clearTimeout(stop)}
}
async function stop(){
  if(!proc||proc.exitCode!==null||proc.signalCode!==null)return
  const done=once(proc,'exit')
  proc.kill('SIGTERM')
  const [code]=await done
  assert.equal(code,0)
}
try{
  await mkdir(join(work,'runtime'))
  await symlink(join(home,'models'),join(work,'models'))
  await symlink(join(home,'runtime','llama-b13171'),join(work,'runtime','llama-b13171'))
  await launch(true)
  await stop()
  assert.ok(!logs.includes(url))
  await launch()
  browser=await chromium.launch(browserOptions)
  const p=await browser.newPage({reducedMotion:'reduce',viewport:{width:420,height:860}})
  observe(p,url,true)
  p.setDefaultTimeout(35500)
  const requests=[]
  p.on('request',r=>{if(r.method()==='POST'&&r.url()===url+'api/chat')requests.push(r.postDataJSON())})
  await p.goto(url)
  await ready(p)
  await shown(p,'ready')
  assert.equal(await p.getAttribute('body','data-engine'),'server')
  assert.match(await send(p,'帽子はかぶってる？'),/かぶっていない/)
  await give(p,'straw_hat')
  const talk=['公園へ散歩に行ってきたよ','桜が満開だったよ','薄いピンク色だったの']
  const replies=[]
  for(const message of talk){
    const reply=await send(p,message)
    assert.match(reply,/[ぁ-んァ-ン]/)
    replies.push(reply)
    await hat(p,true)
  }
  assert.equal(requests[3].history.filter(h=>h.kind==='turn').length,3)
  assert.ok(requests[3].history.some(h=>h.giftId==='straw_hat'))
  assert.ok(requests.every((r,i)=>r.characterState.headSlot===(i?'straw_hat':'none')))
  assert.match(replies.join(' '),/桜|ピンク|花|散歩|色/)
  await give(p,'flower')
  await give(p,'onigiri')
  await p.reload()
  await ready(p)
  await hat(p,true)
  await p.click('#menu')
  await p.click('#clear')
  await p.click('#erase')
  // 再読込直後の挨拶は消去前にもある。サーバーと端末の消去完了を待つ。
  await p.waitForSelector('#confirm',{state:'hidden'})
  await p.waitForSelector('#greeting')
  assert.match(await send(p,'今の帽子は？'),/麦わら帽子/)
  assert.deepEqual(requests[4].history,[])
  await shot(p,'local')
  await stop()
  await launch()
  await type(p,'上限テスト')
  await idle(p)
  await p.waitForSelector('.problem')
  assert.match(await p.innerText('.problem'),/上限/)
  await give(p,'straw_hat')
  await hat(p,false)
  await stop()
  const db=await readFile(join(work,'runtime/usage.sqlite'))
  for(const phrase of [...talk,...replies,'上限テスト']){
    assert.ok(!logs.includes(phrase)&&!db.includes(phrase))
  }
  assert.doesNotMatch(logs,/ERROR|Exception| at .*\.ts:/)
  assert.deepEqual(errors,[])
  console.log('PC版実LLM 3往復・装着・花・おにぎり・消去・再起動後の上限・ログ OK')
}finally{
  await browser?.close()
  await stop()
  await rm(work,{recursive:true,force:true})
}
