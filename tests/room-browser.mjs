import assert from 'node:assert/strict'
import {token} from '../server/database.ts'
import {once} from 'node:events'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {chromium} from 'playwright'
import {serve} from '../server/http.ts'
import {openDatabase} from '../server/sqlite.ts'
import {browserOptions,observe,ready} from './driver.mjs'

// 実環境に時計やテストアカウントを切り替える経路を作らない。
export async function testRoom({type=chromium,previous,options={},space='personal'}={}){
  const dir=await mkdtemp(join(tmpdir(),'growth-browser-'))
  const {database:db,close}=openDatabase(join(dir,'room.sqlite'),space)
  const time={now:Date.UTC(2026,11,15,1)}
  const runtime={db,clock:()=>time.now,...options}
  const before=previous&&serve(previous).listeners('request')[0]
  const after=serve('dist',undefined,runtime).listeners('request')[0]
  let upgraded=!previous
  const http=createServer((req,res)=>(upgraded?after:before)(req,res))
  http.listen(0,'127.0.0.1')
  await once(http,'listening')
  const url='http://127.0.0.1:'+http.address().port+'/'
  const browser=await type.launch(type===chromium?browserOptions:{})
  async function page(view={width:390,height:844},opts={}){
    const p=await browser.newPage({viewport:view,hasTouch:view.width<600,reducedMotion:'reduce',locale:'ja-JP',...opts})
    observe(p,url,true)
    await p.goto(url)
    await ready(p)
    return p
  }
  async function finish(){
    await browser.close();http.close();close();await rm(dir,{recursive:true,force:true})
  }
  return {db,time,url,browser,page,runtime,upgrade:()=>{upgraded=true},finish}
}
// ブラウザーとCookieを共有したまま、測定対象外の準備だけを同じHTTP APIで行う。
export async function account(context,url,name){
  let view
  const act=async(op,body={})=>{
    const data=op==='boot'?{op}:{op,body,scope:view.child.id,version:view.child.version,actionId:crypto.randomUUID()}
    const response=await context.request.post(url+'api/life',{headers:{Origin:new URL(url).origin},data})
    const payload=await response.json()
    assert.equal(response.status(),200,op+' '+(payload.error||''))
    view=payload.view
    return payload.result
  }
  await act('boot')
  if(name)await act('link',{mode:'register',name,key:token()})
  return {act,get user(){return view.account.id},get child(){return view.child}}
}
export async function records(p){
  return p.evaluate(()=>new Promise((resolve,reject)=>{
    const db=indexedDB.open('soramaru-chat',1)
    db.onerror=()=>reject(db.error)
    db.onsuccess=()=>{
      const table=db.result.transaction('history').objectStore('history')
      const keys=table.getAllKeys(),values=table.getAll()
      table.transaction.oncomplete=()=>resolve(Object.fromEntries(keys.result.map((k,i)=>[k,values.result[i]])))
      db.result.close()
    }
  }))
}
