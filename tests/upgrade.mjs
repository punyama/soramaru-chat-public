// 目的は版6からの実DB移行。両版の配信物と使い捨てのローカルD1で、元の個体・本人・装備と初回付与が一度だけ保全されることを調べる。
import assert from 'node:assert/strict'
import {readFile,readdir} from 'node:fs/promises'
import {convertV4MiniflareOptions,Miniflare} from 'miniflare'
import {rules} from '../src/rules.ts'

const previous=process.env.PREVIOUS_SITE,current='.sites-runtime/deploy'
assert.ok(previous,'PREVIOUS_SITE に版6の展開先を指定してください')
const options=site=>convertV4MiniflareOptions({
  modules:true,scriptPath:site+'/dist/server/index.js',host:'127.0.0.1',compatibilityDate:'2026-05-01',d1Databases:['DB']
})
const mf=new Miniflare(options(previous))
const origin='https://room.example.test'
const headers={origin,'Content-Type':'application/json','oai-authenticated-user-id':'upgrade','oai-authenticated-user-email':'upgrade@example.invalid'}
let view
async function act(op,body={}){
  const data=op==='boot'?{op}:{op,scope:view.child.id,version:view.child.version,actionId:crypto.randomUUID(),body}
  const res=await mf.dispatchFetch(origin+'/api/life',{method:'POST',headers,body:JSON.stringify(data)})
  assert.equal(res.status,200,op)
  if(res.headers.has('set-cookie'))headers.cookie=res.headers.get('set-cookie').split(';')[0]
  view=(await res.json()).view
}
try{
  let db=await mf.getD1Database('DB')
  for(const file of (await readdir(previous+'/drizzle')).filter(x=>x.endsWith('.sql')).sort()){
    const script=await readFile(previous+'/drizzle/'+file,'utf8')
    assert.equal(await readFile(current+'/drizzle/'+file,'utf8'),script)
    await db.batch(script.split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)))
  }
  const record=async(kind,key)=>JSON.parse((await db.prepare("SELECT data FROM growth_record WHERE space='personal' AND kind=? AND id=?").bind(kind,key).first()).data)
  await act('boot')
  await act('link',{mode:'register',name:'あお'})
  await act('gift',{item:'straw_hat'})
  await act('reading',{book:'animals',mode:'read'})
  const {id}=view.child
  // 旧Workerで読書を精算し、時間を止めた実際のv1形式を使う。
  await db.prepare("UPDATE growth_record SET data=json_set(data,'$.lastSettledAt',?) WHERE space='personal' AND kind='companion' AND id=?")
    .bind(Date.now()-60*60*1000,id).run()
  await act('sleep',{on:true})
  const before=await record('companion',id)
  assert.equal(before.rulesVersion,'growth-v1')
  assert.ok(before.pages.animals.ms>0)
  await mf.setOptions(options(current))
  db=await mf.getD1Database('DB')
  await act('boot')
  const after=await record('companion',id)
  assert.deepEqual((await record('migration','growth-v1/'+id)).before,before)
  assert.equal(after.rulesVersion,rules.rulesVersion)
  assert.equal(view.account.id,before.owner)
  assert.equal(view.account.linked,true)
  assert.equal(view.child.id,id)
  assert.equal(view.child.look.head,'straw_hat')
  assert.equal(after.sleepSince,before.sleepSince)
  assert.equal(after.pages.animals.index,before.pages.animals.index)
  assert.ok(Math.abs(after.pages.animals.ms/before.pages.animals.ms-1)<0.06)
  assert.ok(!('traits' in view.child))
  await act('sleep',{on:false})
  await act('boot')
  assert.deepEqual((await record('companion',id)).traits,after.traits)
  assert.equal(view.wallet.free,rules.economy.initial.demo)
  assert.equal((await db.prepare("SELECT count(*) n FROM growth_record WHERE kind='ledger'").first()).n,2)
  console.log('ローカルD1 版6→候補版　セッション・着帽・読書・おやすみ・移行前原本の一致・初回付与1回 OK')
}finally{await mf.dispose()}
