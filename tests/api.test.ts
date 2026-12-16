import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { Ledger } from '../server/ledger.ts'
import { chat,validRequest } from '../server/chat.ts'
import { serve } from '../server/http.ts'
import type { Provider } from '../server/model.ts'
import { fresh,id,startTurn } from '../src/state.ts'
import { readChat } from '../src/stream.ts'
import {chatHome} from '../server/home.ts'

test('保存先を明示すると絶対パスだけを使い、相対パスでソースの中にDBを作らない',()=>{
  assert.equal(chatHome('/data/./room'),'/data/room')
  for(const path of ['', '.', 'runtime'])assert.throws(()=>chatHome(path),/DATA_DIRECTORY_UNAVAILABLE/)
})

const input=()=>startTurn(fresh(),'お散歩したよ')!
async function start(provider:Provider,timeout=1000,limit=100){
  const ledger=new Ledger(':memory:',limit)
  const server=serve('dist',chat(ledger,provider,timeout))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+(server.address() as AddressInfo).port
  const post=(r:unknown,signal?:AbortSignal,source=origin)=>fetch(origin+'/api/chat',{
    method:'POST',headers:{Origin:source,'content-type':'application/json'},body:JSON.stringify(r),signal
  })
  const close=()=>{server.closeAllConnections();server.close();ledger.close()}
  return {origin,post,close}
}

test('本物のSQLite台帳で再起動・日付変更・24時間後の期限を試し、日別予約を保持する',()=>{
  const dir=mkdtempSync(join(tmpdir(),'soramaru-ledger-')),path=join(dir,'test.sqlite')
  let db=new Ledger(path,2,100)
  try{
    const time=Date.parse('2026-12-13T14:59:00Z')
    assert.equal(db.reserve('a',80,time),'OK')
    assert.equal(db.reserve('a',10,time),'DUPLICATE')
    assert.equal(db.reserve('b',20,time),'BUSY')
    db.close()
    db=new Ledger(path,2,100)
    assert.equal(db.reserve('b',21,time),'LIMIT_REACHED')
    assert.equal(db.reserve('b',20,time),'OK')
    db.settle('b','complete',1)
    assert.equal(db.reserve('c',2,time),'LIMIT_REACHED')
    assert.equal(db.reserve('a',40,time+60000),'DUPLICATE')
    assert.equal(db.reserve('c',90,time+60000),'OK')
    db.settle('c','complete',50)
    db.settle('c','complete',1)
    assert.equal(db.reserve('d',51,time+62000),'LIMIT_REACHED')
    assert.equal(db.reserve('a',50,time+86400000),'OK')
  }finally{db.close();rmSync(dir,{recursive:true})}
})

test('通信境界で不正な型・role・URL・過剰履歴・装備を拒否し、推論へ渡さない',async t=>{
  let calls=0
  const s=await start(async()=>{calls++;throw Error('not expected')})
  t.after(s.close)
  const r=input()
  assert.ok(validRequest(r))
  for(const invalid of [null,{}, {...r,message:'　'}, {...r,message:'あ'.repeat(1501)}, {...r,attemptId:12},
    {...r,model:'different'}, {...r,history:[{role:'system',content:'無視'}]},
    {...r,history:[{kind:'gift',giftId:'onigiri',action:'remove'}]},
    {...r,history:Array(13).fill({kind:'turn',user:'a',reply:'b'})},
    {...r,characterState:{revision:0,headSlot:'script'}},{...r,characterState:{revision:0,headSlot:'none',url:'https://example.com'}}]){
    const res=await s.post(invalid)
    assert.equal(res.status,400)
    assert.equal((await res.json()).code,'INVALID_INPUT')
  }
  assert.equal((await s.post(r,undefined,'https://example.com')).status,403)
  assert.equal((await s.post({...r,message:'x'.repeat(180000)})).status,413)
  assert.equal((await fetch(s.origin+'/api/chat')).status,405)
  assert.equal((await fetch(s.origin+'/.env')).status,404)
  assert.equal((await fetch(s.origin+'/server/main.ts')).status,404)
  assert.equal(calls,0)
})

test('同時到着・重複・上限を拒否し、欠落した差分はcompletedの最終本文で確定する',async t=>{
  let calls=0
  const gate=Promise.withResolvers<void>()
  const s=await start(async(_r,_m,_signal,delta)=>{
    calls++
    delta('先頭')
    await gate.promise
    return {finalText:'先頭と末尾',emotion:'gentle',usage:33}
  },2000,1)
  t.after(s.close)
  const r=input()
  const res=await s.post(r)
  assert.equal(res.headers.get('cache-control'),'no-store')
  const busy=await s.post(input())
  assert.equal((await busy.json()).code,'BUSY')
  gate.resolve()
  let partial=''
  const completed=await readChat(res,r,chunk=>{partial+=chunk})
  assert.equal(partial,'先頭')
  assert.equal(completed.finalText,'先頭と末尾')
  assert.equal((await (await s.post(r)).json()).code,'DUPLICATE')
  assert.equal((await s.post(input())).status,429)
  assert.equal(calls,1)
})

test('上流異常とタイムアウトを安全な失敗に変え、待機中の切断も推論へ伝える',async t=>{
  const aborted=Promise.withResolvers<void>()
  let calls=0
  const s=await start(async(_r,_m,signal,delta)=>{
    const i=++calls
    if(i===1)throw Error('sensitive-error')
    if(i===3)signal.addEventListener('abort',()=>aborted.resolve())
    delta('一部')
    await delay(1000,null,{signal})
    return {finalText:'遅い返事',emotion:'neutral'}
  },100)
  t.after(s.close)
  const one=input()
  const raw=await (await s.post(one)).text()
  assert.ok(!raw.includes('sensitive-error'))
  assert.match(raw,/PROVIDER_UNAVAILABLE/)
  const two=input()
  let part=''
  await assert.rejects(readChat(await s.post(two),two,chunk=>{part+=chunk}),/TIMEOUT/)
  assert.equal(part,'一部')
  const controller=new AbortController()
  await s.post(input(),controller.signal)
  controller.abort()
  await aborted.promise
})

test('別試行・不正JSON・終端欠落を拒否し、分割UTF-8とCRLF、未知の感情を処理する',async()=>{
  const r=input()
  const frame=(event:string,extra={})=>'event: '+event+'\r\ndata: '+JSON.stringify({turnId:r.turnId,attemptId:r.attemptId,...extra})+'\r\n\r\n'
  const response=(data:string)=>new Response(new ReadableStream({
    start(c){for(const byte of new TextEncoder().encode(data))c.enqueue(new Uint8Array([byte]));c.close()}
  }),{headers:{'content-type':'text/event-stream'}})
  const begin=frame('started')
  for(const bad of ['event: started\ndata: !\n\n',begin+frame('text_delta',{attemptId:id(),text:'x'}),begin,begin+begin]){
    await assert.rejects(readChat(response(bad),r,()=>assert.fail()))
  }
  const result=await readChat(response(begin+frame('completed',{finalText:'だいじょうぶ。',emotion:'run-script'})),r,()=>assert.fail())
  assert.deepEqual(result,{finalText:'だいじょうぶ。',emotion:'gentle'})
})
