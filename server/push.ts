import {buildPushPayload,type PushSubscription} from '@block65/webcrypto-web-push'
import {check,fields,hash,input,type Tx} from './database.ts'
import type {Actor} from './session.ts'
import type {Companion} from './growth.ts'
import {day,minute,rules} from '../src/rules.ts'

export type Delivery={eventId:string,ttl:number,subscription:PushSubscription}
export type Sender={publicKey:string,send:(d:Delivery)=>Promise<number>}
export type Device={key:string,session:string,owner:string,child:string,subscription:PushSubscription}
export type Outbox={key:string,device:string,eventId:string,owner:string,child:string,tries:number,at:number,
  state:'waiting'|'sending'|'sent'|'expired'|'cancelled'|'failed'|'unknown',status?:number}

export function sender(config:{VAPID_SUBJECT?:string,VAPID_PUBLIC_KEY?:string,VAPID_PRIVATE_KEY?:string},request:typeof fetch=fetch):Sender|undefined{
  const {VAPID_PUBLIC_KEY:publicKey,VAPID_PRIVATE_KEY:privateKey,VAPID_SUBJECT:subject}=config
  if(!publicKey||!privateKey||!subject||!/^mailto:[^\s@]+@[^\s@]+$|^https:\/\/[^\s]+$/.test(subject)||
    !/^[\w-]{87}$/.test(publicKey)||!/^[\w-]{43}$/.test(privateKey))return
  return {publicKey,async send({eventId,ttl,subscription}){
    const payload=await buildPushPayload({data:{eventId},options:{ttl,topic:eventId.replaceAll('-',''),urgency:'normal'}},subscription,{publicKey,privateKey,subject})
    const res=await request(subscription.endpoint,{...payload,signal:AbortSignal.timeout(6000),redirect:'error'})
    await res.body?.cancel().catch(()=>{})
    return res.status
  }}
}
function subscription(value:unknown,now:number):PushSubscription{
  fields(value,'endpoint keys expirationTime')
  const endpoint=input(value.endpoint,2048),{keys,expirationTime}=value
  fields(keys,'p256dh auth')
  let url:URL
  try{url=new URL(endpoint)}catch{check(false,'PUSH_ENDPOINT')}
  const validHost=/^(?:fcm\.googleapis\.com|(?:[\w-]+\.)?push\.apple\.com|(?:[\w-]+\.)?push\.services\.mozilla\.com|(?:[\w-]+\.)?notify\.windows\.com)$/
  check(url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&!url.hash&&validHost.test(url.hostname)&&url.pathname.length>2,'PUSH_ENDPOINT')
  const p256dh=input(keys.p256dh,90),auth=input(keys.auth,24)
  check(/^B[\w-]{86}$/.test(p256dh)&&/^[\w-]{22}$/.test(auth),'PUSH_KEYS')
  check(expirationTime===null||typeof expirationTime==='number'&&Number.isSafeInteger(expirationTime)&&expirationTime>now,'PUSH_EXPIRED')
  return {endpoint:url.href,keys:{p256dh,auth},expirationTime}
}
export async function subscribe(tx:Tx,actor:Actor,value:unknown,now:number){
  const sub=subscription(value,now),key=await hash(sub.endpoint),child=actor.c.id
  const owner=actor.account.id
  const current=await tx.get<Device>('subscription',key)
  check(!current||current.owner===owner,'PUSH_OTHER_ACCOUNT',409)
  const devices=await tx.list<Device>('subscription',{owner:child})
  for(const old of devices)if(old.session===actor.key&&old.key!==key)tx.remove('subscription',old.key)
  check(devices.filter(d=>d.session!==actor.key&&d.key!==key).length<6,'DEVICE_LIMIT')
  const entry:Device={key,owner,child,session:actor.key,subscription:sub}
  tx.put('subscription',key,child,entry,{peer:actor.key,at:sub.expirationTime??now+365*day})
}
export async function unsubscribe(tx:Tx,c:Companion,session?:string){
  const devices=await tx.list<Device>('subscription',{owner:c.id,peer:session})
  for(const d of devices)tx.remove('subscription',d.key)
}
export function storeDispatch(tx:Tx,row:Outbox){
  tx.put('outbox',row.key,row.child,row,{tag:'push/'+row.state,at:row.at,peer:row.eventId})
}
export async function enqueue(tx:Tx,c:Companion,eventId:string,at:number){
  for(const d of await tx.list<Device>('subscription',{owner:c.id,limit:6})){
    const key='push/'+eventId+'/'+d.key
    if(!await tx.get('outbox',key))storeDispatch(tx,{key,device:d.key,eventId,owner:c.owner,child:c.id,tries:0,at,state:'waiting'})
  }
}
export function ttl(at:number,end:number){return Math.floor(Math.min(rules.notifications.maxPushTTLMinutes*minute,end-at)/1000)}
