import {jstDay,minute,rules} from '../src/rules.ts'
import {check,throttle,choice,fields,hash,id,input,productMode,token,uuid,type Database,type Tx} from './database.ts'
import {authenticate,type Auth,type Actor} from './session.ts'
import {issue,wallet} from './wallet.ts'

const E=rules.economy
type Ad={id:string,owner:string,child:string,provider:'mock'|'google',start:number,expires:number,
  stage:number,challenge?:string,playedFrom?:number,state:'watching'|'closed'|'granted',grantedAt?:number}
type Confirmation={session:string,transaction:string}
export type Ads={
  adsOff?:boolean,
  media?:(file:string)=>Promise<Response>,
  // Web SSVの契約で確認した真正性・広告枠・セッション対応がすべて成立した場合だけ接続する。
  google?:{unit:string,verify:(req:Request)=>Promise<Confirmation>}
}
type Context=Ads&{db:Database,clock?:()=>number}
export function adMode(env:Context){
  if(env.adsOff)return 'off'
  if(env.google&&env.db.space==='test')return 'google'
  return productMode(env.db.space)==='demo'&&env.db.space!=='test'?'mock':'off'
}
function store(tx:Tx,ad:Ad,create=false){
  tx.put('ad',ad.id,ad.owner,ad,{at:ad.expires,tag:ad.state,create})
}
async function limit(tx:Tx,owner:string,now:number){
  const w=await wallet(tx,owner)
  if(w.adDay!==jstDay(now)){w.adDay=jstDay(now);w.ads=0}
  check(w.ads<E.maxAds,'AD_LIMIT',409)
  return w
}
async function grant(tx:Tx,ad:Ad,transaction:string,now:number){
  const key=ad.provider+'/'+await hash(transaction)
  const previous=await tx.get<{session:string}>('ad',key)
  if(previous){check(previous.session===ad.id,'AD_MISMATCH',409);return}
  check(ad.state==='watching'&&ad.expires>now,'AD_CLOSED',409)
  const w=await limit(tx,ad.owner,now)
  w.ads++
  issue(tx,w,'ad/'+ad.id,'ad',E.ad,now)
  ad.state='granted';ad.grantedAt=now
  delete ad.challenge
  store(tx,ad)
  tx.put('ad',key,ad.owner,{session:ad.id,at:now},{tag:'transaction',at:now,create:true})
}
async function validatePlayback(ad:Ad,proof:unknown,now:number){
  check(ad.stage>0&&ad.playedFrom!==undefined&&now-ad.playedFrom>=E.adDuration*500-100&&
    typeof proof==='string'&&proof.length===64&&ad.challenge===await hash(ad.id+'/'+proof),'AD_INCOMPLETE',409)
}
async function active(tx:Tx,actor:Actor,session:unknown,now:number){
  const ad=await tx.need<Ad>('ad',uuid(session))
  check(ad.owner===actor.account.id&&ad.child===actor.c.id,'NOT_FOUND',404)
  check(ad.state==='watching'&&now<ad.expires,'AD_CLOSED',409)
  return ad
}
export async function adAction(tx:Tx,actor:Actor,op:string,body:Record<string,unknown>,now:number,env:Context){
  const provider=adMode(env)
  check(provider!=='off','AD_OFF',404)
  if(op==='startAd'){
    fields(body,'')
    const owner=actor.account.id
    await throttle(tx,'video/'+owner,owner,now,minute,8)
    await limit(tx,owner,now)
    const ad:Ad={id:id(),owner,child:actor.c.id,provider,stage:0,start:now,expires:now+E.adExpires*1000,state:'watching'}
    store(tx,ad,true)
    return {session:ad.id,provider,unit:provider==='google'?env.google!.unit:undefined}
  }
  fields(body,op==='finishDemoAd'?'session proof':'session')
  const ad=await active(tx,actor,body.session,now)
  if(op==='closeAd'){ad.state='closed';delete ad.challenge;store(tx,ad);return {closed:true}}
  check(provider==='mock'&&ad.provider==='mock'&&ad.stage===2,'AD_INCOMPLETE',409)
  await validatePlayback(ad,body.proof,now)
  await grant(tx,ad,'mock/'+ad.id,now)
  return {granted:E.ad}
}
// 模擬専用。各映像を順に受け取った証跡とサーバーの経過時間を照合する。実広告の視聴証明には使わない。
export async function film(env:Context,auth:Auth,data:unknown){
  fields(data,'scope session part format proof')
  check(adMode(env)==='mock'&&env.media,'AD_OFF',404)
  const part=data.part,format=choice(data.format,['webm','mp4'] as const)
  check(part===0||part===1)
  const proof=token()
  await env.db.atomic(async tx=>{
    const now=env.clock?.()??Date.now()
    const actor=await authenticate(tx,auth,now)
    check(actor.c.id===uuid(data.scope),'STALE_SESSION',409)
    const ad=await active(tx,actor,data.session,now)
    check(ad.provider==='mock'&&ad.stage===part,'AD_INCOMPLETE',409)
    if(part===1)await validatePlayback(ad,data.proof,now)
    ad.challenge=await hash(ad.id+'/'+proof)
    ad.playedFrom=now;ad.stage++
    store(tx,ad)
  })
  const response=await env.media('ad-'+part+'.'+format)
  check(response.ok&&response.body,'AD_OFF',503)
  return new Response(response.body,{headers:{'Content-Type':'video/'+format,'Cache-Control':'private, no-store',
    'X-Content-Type-Options':'nosniff','X-Playback':proof}})
}

export async function callback(env:Context,req:Request){
  check(adMode(env)==='google'&&env.google,'NOT_FOUND',404)
  check(req.method==='GET','METHOD',405)
  const result=await env.google.verify(req)
  await env.db.atomic(async tx=>{
    const ad=await tx.need<Ad>('ad',uuid(result.session))
    check(ad.provider==='google','AD_MISMATCH',409)
    await grant(tx,ad,input(result.transaction,256),env.clock?.()??Date.now())
  })
  return new Response(null,{status:204,headers:{'Cache-Control':'no-store'}})
}
