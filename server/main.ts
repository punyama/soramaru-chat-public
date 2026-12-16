import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { chat } from './chat.ts'
import { serve } from './http.ts'
import {identitySettings} from './identity.ts'
import {jobs} from './jobs.ts'
import {sender} from './push.ts'
import {openDatabase} from './sqlite.ts'
import type {Runtime} from './service.ts'
import { Ledger } from './ledger.ts'
import { loadModel,modelFiles } from './model.ts'
import {chatHome} from './home.ts'

function numberSetting(key:string,defaultValue:number,limit:number){
  const raw=process.env[key]
  const n=raw===undefined?defaultValue:Number(raw)
  if(!Number.isSafeInteger(n)||n<=0||n>limit)throw Error('CONFIGURATION_ERROR')
  return n
}

process.umask(0o077)
const home=chatHome()
const mode=process.env.LLM_PROVIDER??'auto'
const paymentMode=process.env.PAYMENT_MODE??'off'
if(!['off','mock'].includes(paymentMode))throw Error('PAYMENT_MODE_NOT_SUPPORTED')
const mock=paymentMode==='mock'
const product=process.env.PRODUCT_MODE??'demo'
const ads=process.env.AD_MODE??(product==='standard'?'off':'mock')
if(!['mock','off'].includes(ads)||product==='standard'&&ads!=='off')throw Error('AD_MODE_NOT_SUPPORTED')
const identity=identitySettings(process.env,true)
if(!['demo','standard'].includes(product)||mock&&identity?.emulator||product==='standard'&&(mock||identity?.emulator))throw Error('MODE_CONFLICT')
const space=mock?'mock':identity?.emulator?'emulator':product==='standard'?'standard':'personal'
const local=!mock&&!identity?.emulator&&mode!=='browser'&&(mode!=='auto'||Object.values(modelFiles(home)).every(file=>existsSync(file)))
let ledger:Ledger|undefined, engine:Awaited<ReturnType<typeof loadModel>>|undefined
const lock=createServer(s=>s.destroy())
const shutdown=new AbortController()
let server:ReturnType<typeof serve>|undefined, endpoint:ReturnType<typeof chat>|undefined
function close(){
  if(shutdown.signal.aborted)return
  shutdown.abort()
  server?.close()
  server?.closeAllConnections()
  if(lock.listening)lock.close()
}
process.once('SIGTERM',close)
process.once('SIGINT',close)
// 切断を記録する処理が済むまで台帳を開いておく。
process.once('exit',()=>ledger?.close())
let port:number
try{port=numberSetting('PORT',mock?4172:4171,65535)}
catch{console.error('ERROR PORT は1〜65535の整数を指定してください');process.exit(1)}

mkdirSync(join(home,'runtime'),{recursive:true})
const storage=openDatabase(join(home,'runtime/growth'+(space==='personal'?'':'-'+space)+'.sqlite'),space)
const runtime:Runtime={db:storage.database,identity,adsOff:ads==='off',
  devAdmin:process.env.NODE_ENV==='development'?process.env.DEV_ADMIN_ACCOUNT:undefined,
  push:mock||identity?.emulator?undefined:sender(process.env)}
if(mock){
  runtime.payments=(await import('./mock-payment.ts')).mockPayment()
  console.info('INFO ローカル模擬決済専用。実際の支払いは発生しません。')
}
process.once('exit',()=>storage.close())
if(local){
  try{
    if(!['auto','local'].includes(mode)) throw Error('CONFIGURATION_ERROR')
    if(process.env.LLM_MODEL&&process.env.LLM_MODEL!=='Qwen3-4B-Instruct-2507')throw Error('CONFIGURATION_ERROR')
    const attempts=numberSetting('DAILY_REQUESTS',100,1000000)
    const tokens=numberSetting('DAILY_TOKENS',200000,1e9)
    const timeout=numberSetting('TIMEOUT_MS',30000,30000)
    // 異なるポートで同一PC版を重ねて起動し、実行中の予約を中断扱いにしない。
    lock.listen('\0soramaru-'+process.getuid?.())
    await once(lock,'listening')
    ledger=new Ledger(join(home,'runtime/usage.sqlite'),attempts,tokens,numberSetting('ACCOUNT_DAILY_REQUESTS',attempts,1000000))
    console.info('INFO ローカルモデルを準備しています')
    engine=await loadModel(home,shutdown.signal)
    endpoint=chat(ledger,engine.generate,timeout,runtime)
  }catch{
    if(!shutdown.signal.aborted)console.error('ERROR CONFIGURATION_ERROR モデル、台帳、設定値、二重起動を確認してください')
    endpoint=chat()
  }
}
if(!shutdown.signal.aborted){
  server=serve('dist',endpoint,runtime)
  server.on('error',()=>{console.error('ERROR HTTP 起動失敗');process.exitCode=1;close()})
  server.listen(port,'127.0.0.1',()=>{
    let active=false
    const run=async()=>{
      if(active||shutdown.signal.aborted)return
      active=true
      try{await jobs(runtime)}
      catch(e){console.error('ERROR background jobs',e instanceof Error?e.name:'unknown')}
      finally{active=false}
    }
    const timer=setInterval(run,60_000)
    timer.unref()
    shutdown.signal.addEventListener('abort',()=>clearInterval(timer),{once:true})
    void run()
    console.info('INFO http://127.0.0.1:'+port+'/ '+(local?engine?'ローカルLLM':'会話設定エラー':'ブラウザー内会話'))
  })
}
