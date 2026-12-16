import {identityPage,identitySettings,type IdentitySettings} from './identity.ts'
import {Database,type Storage} from './database.ts'
import {jobs} from './jobs.ts'
import {sender} from './push.ts'
import {api,type Runtime} from './service.ts'
import {minute} from '../src/rules.ts'

declare const ROOM_HTML:string
type Statement={bind(...args:(string|number)[]):Statement,all():Promise<{results:Awaited<ReturnType<Storage['rows']>>}>}
type Bindings=IdentitySettings&{
  PRODUCT_MODE?:string,PAYMENT_MODE?:string,AD_MODE?:string
  DB?:{prepare:(sql:string)=>Statement,batch:(commands:Statement[])=>Promise<unknown>}
  ASSETS?:{fetch:(request:Request)=>Promise<Response>}
  VAPID_PUBLIC_KEY?:string,VAPID_PRIVATE_KEY?:string,VAPID_SUBJECT?:string
}
type Context={waitUntil:(p:Promise<unknown>)=>void}

function runtime(env:Bindings):Runtime{
  const db=env.DB!
  const storage:Storage={
    async rows(sql,args){return (await db.prepare(sql).bind(...args).all()).results},
    async batch(changes){await db.batch(changes.map(c=>db.prepare(c.sql).bind(...c.args)))}
  }
  return {db:new Database(storage,env.PRODUCT_MODE==='standard'?'standard':'personal'),hosted:true,adsOff:env.AD_MODE==='off',media:file=>env.ASSETS!.fetch(new Request('https://assets.local/'+file)),identity:identitySettings(env),push:sender(env)}
}

// 定期起動がない環境でも、アクセス再開時に期限切れ・送信待ちを少量ずつ処理する。
async function drain(r:Runtime){
  const due=await r.db.atomic(async tx=>{
    const now=Date.now(),last=await tx.get<{at:number}>('audit','jobs')
    if(last&&last.at+minute>now)return false
    tx.put('audit','jobs','system',{at:now},{tag:'jobs',at:now})
    return true
  })
  if(due)await jobs(r)
}

function valid(env:Bindings){
  if(env.FIREBASE_AUTH_EMULATOR_HOST||!['demo','standard'].includes(env.PRODUCT_MODE??'demo')||
    (env.PAYMENT_MODE??'off')!=='off'||!['mock','off'].includes(env.AD_MODE??'off')||
    env.PRODUCT_MODE==='standard'&&env.AD_MODE==='mock')return false
  try{identitySettings(env);return true}catch{return false}
}
export default {
  async fetch(req:Request,env:Bindings,ctx:Context){
    if(!valid(env))return Response.json({error:'UNAVAILABLE'},{status:503,headers:{'Cache-Control':'no-store'}})
    const path=new URL(req.url).pathname
    if(path.startsWith('/api/')){
      if(!env.DB)return Response.json({error:'UNAVAILABLE'},{status:503,headers:{'Cache-Control':'no-store'}})
      const r=runtime(env)
      const result=await api(r,req)
      if(result.ok&&path==='/api/life')ctx.waitUntil(drain(r).catch(()=>console.error('ERROR background jobs')))
      return result
    }
    if(req.method!=='GET'&&req.method!=='HEAD')return new Response(null,{status:405})
    if(path==='/'||path==='/index.html')return new Response(req.method==='HEAD'?null:identityPage(ROOM_HTML,identitySettings(env)),{headers:{
      'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'
    }})
    return env.ASSETS?.fetch(req)??new Response(null,{status:404})
  },
  async scheduled(_event:unknown,env:Bindings){
    if(!env.DB||!valid(env))throw Error('WORKER_UNAVAILABLE')
    await drain(runtime(env))
  }
}
