// 公開用Workerそのものをworkerdで実行し、実SQL・認証の差し替え・複数接続を検査する。
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {readFile,readdir} from 'node:fs/promises'
import {minute,rules} from '../src/rules.ts'
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {chromium} from 'playwright'
import {browserOptions,errors,geometry,observe,ready,shot,shown} from './driver.mjs'

const site='.sites-runtime/deploy'
// 配信設定がないビルドに以前の設定が残らず、画面には常に配信されないことを確認する。
const config='/.openai/hosting.json'
for(const root of [site,site+'/dist'])assert.equal(existsSync(root+config),existsSync('.'+config))
assert.equal(existsSync(site+'/dist/client'+config),false)
const origin='https://room.example.test'
const launch=bindings=>new Miniflare(convertV4MiniflareOptions({bindings,modules:true,scriptPath:site+'/dist/server/index.js',host:'127.0.0.1',compatibilityDate:'2026-05-01',
  d1Databases:['DB'],assets:{directory:site+'/dist/client',binding:'ASSETS',run_worker_first:true,routerConfig:{has_user_worker:true}}}))
const mf=launch({})
const req=(data,headers={},path='/api/life')=>mf.dispatchFetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',origin,...headers},body:JSON.stringify(data)})
function person(tag){
  let view,cookie=''
  const headers=()=>({cookie,'oai-authenticated-user-id':'demo-'+tag,'oai-authenticated-user-email':tag+'@example.invalid'})
  function packet(op,body){return op==='boot'?{op}:{op,body,scope:view.child.id,actionId:crypto.randomUUID(),version:view.child.version}}
  async function send(data,status=200){
    const res=await req(data,headers())
    const answer=await res.json()
    assert.equal(res.status,status,JSON.stringify([data.op,res.status,answer.error]))
    assert.match(res.headers.get('cache-control'),/no-store/)
    if(status!==200)return
    if(res.headers.has('set-cookie')){
      const h=res.headers.get('set-cookie')
      assert.match(h,/^__Host-room_personal=.+; HttpOnly; SameSite=Lax; Path=\/; .+Secure/)
      cookie=h.split(';')[0]
    }
    view=answer.view
    assert.ok(!view.mock&&view.account.signedIn&&view.account.hosted)
    return answer.result
  }
  return {headers,packet,send,act:(op,body={},status)=>send(packet(op,body),status),get view(){return view}}
}
let browser
try{
  const db=await mf.getD1Database('DB')
  for(const sql of (await readdir(site+'/drizzle')).filter(x=>x.endsWith('.sql')).sort()){
    const text=await readFile(site+'/drizzle/'+sql,'utf8')
    await db.batch(text.split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)))
  }
  const home=await mf.dispatchFetch(origin+'/')
  assert.match(await home.text(),/data-life="on".*data-engine="browser"/)
  const licenses=await (await mf.dispatchFetch(origin+'/licenses.txt')).text()
  for(const attribution of ['Block65 Pte Ltd','Sindre Sorhus'])assert.ok(licenses.includes(attribution))
  assert.equal((await req({op:'boot'},{origin:'https://unrelated.example'})).status,403)
  assert.equal((await req({}, {},'/api/payments/webhook')).status,404)
  const a=person('blue'),b=person('green'),c=person('pink')
  await Promise.all([a.act('boot'),b.act('boot'),c.act('boot')])
  for(const [user,name] of [[a,'あお'],[b,'みどり'],[c,'もも']])await user.act('link',{mode:'register',name})
  await a.act('beginOrder',{product:'holiday'},404)
  const other=await req(a.packet('state',{}),{...c.headers(),cookie:a.headers().cookie})
  assert.equal(other.status,401)
  const gift=a.packet('gift',{item:'straw_hat'})
  await Promise.all([a.send(gift),a.send(gift),a.send(gift)])
  await a.act('state')
  assert.equal(a.view.child.bond,62)
  assert.equal(a.view.child.look.head,'straw_hat')
  assert.equal((await db.prepare("SELECT count(*) n FROM growth_record WHERE kind='reward' AND tag='bond'").first()).n,1)
  // この使い捨てD1だけで精算前の1単元分を作り、同時に3回開いても初回報酬は1件。
  await a.act('reading',{book:'words',mode:'read'})
  const started=Date.now()-130*minute-2000
  await db.prepare("UPDATE growth_record SET data=json_set(data,'$.lastSettledAt',?) WHERE space='personal' AND kind='companion' AND id=?")
    .bind(started,a.view.child.id).run()
  await Promise.all(Array.from({length:3},()=>a.act('state')))
  assert.equal(a.view.child.xp.language,rules.learning.firstCompletionPrimaryXP)
  assert.equal(a.view.child.pages.words.index,1)
  assert.equal((await db.prepare("SELECT count(*) n FROM growth_record WHERE kind='reward' AND tag='read'").first()).n,1)
  // D1の一括処理は条件更新0件でも後続の残高変更を確定しない。
  const trigger="CREATE TRIGGER ignore_once BEFORE UPDATE ON growth_revision BEGIN SELECT RAISE(IGNORE); END"
  await db.prepare(trigger).run()
  const draw=a.packet('draw',{pool:rules.economy.pool,kind:'ten'})
  try{
    const failed=await req(draw,a.headers())
    assert.equal(failed.status,500)
    assert.deepEqual(await failed.json(),{error:'SERVER_ERROR'})
    assert.equal((await db.prepare("SELECT count(*) n FROM growth_record WHERE kind='draw'").first()).n,0)
  }finally{await db.prepare('DROP TRIGGER ignore_once').run()}
  const drawn=await Promise.all([a.send(draw),a.send(draw),a.send(draw)])
  assert.equal(drawn.filter(d=>d.replayed).length,2)
  assert.equal(a.view.wallet.free,rules.economy.initial.demo-rules.economy.ten)
  assert.equal((await db.prepare("SELECT count(*) n FROM growth_record WHERE kind='entitlement'").first()).n,10)
  const ad=await a.act('startAd')
  const clip=await req({scope:a.view.child.id,session:ad.session,part:0,format:'mp4'},a.headers(),'/api/ad-film')
  assert.equal(clip.status,200);assert.match(clip.headers.get('content-type'),/^video\/mp4/)
  assert.ok((await clip.arrayBuffer()).byteLength>1000)
  await a.act('closeAd',{session:ad.session})
  const {group}=await a.act('createGroup',{name:'うみ'})
  await b.act('joinGroup',{code:(await a.act('inviteGroup',{group})).code})
  await b.act('post',{group,text:'白い雲'})
  assert.equal((await a.act('messages',{group})).items[0].text,'白い雲')
  await c.act('messages',{group},404)
  await b.act('leaveGroup',{group})
  await b.act('messages',{group},404)
  const {code}=await a.act('invite')
  const {proof}=await b.act('join',{code})
  await b.act('join',{code,proof})
  const payload={id:crypto.randomUUID(),peer:b.view.account.id,category:'近況',body:'日曜の遠足'}
  const confirm=await a.act('share',payload)
  await a.act('share',{...payload,proof:confirm.proof})
  const read=async user=>(await req({scope:user.view.child.id,body:{cardId:payload.id,message:'共有カード'}},user.headers(),'/api/relay')).json()
  assert.match((await read(b)).message,/日曜の遠足/)
  assert.doesNotMatch(JSON.stringify(await read(c)),/日曜の遠足/)
  await a.act('revoke',{id:payload.id})
  assert.equal((await read(b)).valid,false)
  const reopened=person('blue')
  await reopened.act('boot')
  const select=await reopened.act('link',{mode:'register',name:'あお'})
  assert.equal(select.select.id,a.view.child.id)
  await reopened.act('link',{mode:'register',name:'あお',keep:'account',target:select.select.id})
  assert.equal(reopened.view.child.look.head,'straw_hat')
  const wrk=await mf.getWorker()
  await wrk.scheduled({scheduledTime:Date.now(),cron:'* * * * *'})
  browser=await chromium.launch(browserOptions)
  const url=(await mf.ready).href
  const p=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce',hasTouch:true})
  observe(p,url,true)
  await p.goto(url);await ready(p);await shown(p,'ready')
  await p.waitForSelector('#growth')
  await geometry(p);await shot(p,'hosted-top')
  await p.click('#menu')
  assert.equal(await p.getByText('模擬のお店').count(),0)
  await p.getByRole('button',{name:'友だちと遊ぶ'}).click()
  await p.getByRole('button',{name:'アカウントをつなぐ'}).click()
  assert.equal(await p.getByRole('link',{name:'ChatGPT でサインイン'}).getAttribute('href'),'/signin-with-chatgpt?return_to=%2F')
  await shot(p,'hosted-signin')
  assert.deepEqual(errors,[])
  for(const unsafe of [{FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:9099'},{PAYMENT_MODE:'mock'},{PRODUCT_MODE:'standard',AD_MODE:'mock'},{FIREBASE_PROJECT_ID:'invalid'}]){
    const isolated=launch(unsafe)
    try{
      const response=await isolated.dispatchFetch(origin+'/api/life',{method:'POST'})
      assert.equal(response.status,503)
      assert.deepEqual(await response.json(),{error:'UNAVAILABLE'})
    }finally{await isolated.dispose()}
  }
  console.log('workerd/D1　設定混入拒否・条件更新0件のロールバック・抽選・動画・コミュニティ・スキーマ適用・贈呈と読書の並行確定・セッション・署名なし注文拒否・ACL・再連携・画面 OK')
}finally{
  await browser?.close()
  await mf.dispose()
}
