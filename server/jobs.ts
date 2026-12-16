import {dispatchPayments} from './commerce.ts'
import {day,minute,rules} from '../src/rules.ts'
import {advance,availableAt,inWindow,storePreferences,windowEnd,type Concern,type Preferences} from './concerns.ts'
import {save,settle,type Companion} from './growth.ts'
import {storeDispatch,ttl,type Device,type Outbox} from './push.ts'
import type {Account} from './session.ts'
import {deliver,expireVisitCards,revoke,type Card,type Letter} from './correspondence.ts'
import {closeVisit,type Visit} from './social.ts'
import type {Runtime} from './service.ts'

const clock=(r:Runtime)=>r.clock?.()??Date.now()
const N=rules.notifications
async function publishDue(runtime:Runtime){
  const {db}=runtime
  const pending=await db.atomic(tx=>tx.list<Preferences>('preferences',{until:clock(runtime),tag:'due',limit:16}))
  for(const pref of pending)await db.atomic(async tx=>{
    const c=await tx.get<Companion>('companion',pref.child)
    if(!c){tx.remove('preferences',pref.child);return}
    if(c.archivedAt!==undefined){
      const p=await tx.get<Preferences>('preferences',pref.child)
      if(p){delete p.scheduledAt;storePreferences(tx,p)}
      return
    }
    const now=clock(runtime)
    settle(tx,c,now)
    await advance(tx,c,now,runtime)
    save(tx,c)
  })
}
async function claim(runtime:Runtime,key:string){
  return runtime.db.atomic(async tx=>{
    const row=await tx.get<Outbox>('outbox',key),now=clock(runtime)
    if(!row||row.state!=='waiting'||row.at>now)return
    const finish=(state:Outbox['state'])=>{storeDispatch(tx,{...row,state,at:now});return undefined}
    const p=await tx.get<Preferences>('preferences',row.child)
    if(!p?.enabled||p.next!==row.eventId||!runtime.push)return finish('cancelled')
    const e=await tx.get<Concern>('concern',row.eventId)
    if(!e||e.owner!==row.owner||e.child!==row.child||e.status!=='available'||now<e.opensAt||now>=e.opensAt+N.maxPushTTLMinutes*minute)return finish('expired')
    const c=await tx.get<Companion>('companion',e.child)
    if(!c||c.owner!==row.owner||c.sleepSince!==undefined||c.archivedAt!==undefined||!inWindow(p,now)||
      Math.max(c.lastOwnerInteractionAt,p.lastWelcome??0)<=now-N.pauseAfterDays*day)return finish('cancelled')
    const account=await tx.get<Account>('account',row.owner),d=await tx.get<Device>('subscription',row.device)
    if(!d||account?.active!==c.id||d.owner!==c.owner||d.child!==c.id)return finish('cancelled')
    const session=await tx.get<{expiresAt:number,owner:string}>('session',d.session)
    if(!session||session.owner!==row.owner||session.expiresAt<=now||(d.subscription.expirationTime??Infinity)<=now){
      tx.remove('subscription',d.key)
      return finish('expired')
    }
    const seconds=ttl(now,Math.min(windowEnd(p,now),e.opensAt+N.maxPushTTLMinutes*minute))
    if(seconds<1||row.tries>=3)return finish('expired')
    const others=p.attempted.filter(a=>a.id!==e.id).map(a=>a.at)
    if(availableAt(others,p.weekly,now)>now)return finish('cancelled')
    if(!p.attempted.some(a=>a.id===e.id)){
      p.attempted=p.attempted.filter(a=>a.at>now-7*day)
      p.attempted.push({id:e.id,at:now})
      storePreferences(tx,p)
    }
    storeDispatch(tx,{...row,state:'sending',tries:row.tries+1,at:now})
    return {eventId:e.id,ttl:seconds,subscription:d.subscription}
  })
}

async function dispatch(runtime:Runtime){
  const {db,push}=runtime
  if(!push)return
  const pending=await db.atomic(tx=>tx.list<Outbox>('outbox',{tag:'push/waiting',until:clock(runtime),limit:8}))
  for(const item of pending){
    const request=await claim(runtime,item.key)
    if(!request)continue
    let status=0
    try{status=await push.send(request)}
    catch{console.warn('WARN push delivery uncertain')}
    await db.atomic(async tx=>{
      const row=await tx.get<Outbox>('outbox',item.key)
      if(row?.state!=='sending')return
      const now=clock(runtime)
      row.at=now;row.status=status
      if(status>=200&&status<300)row.state='sent'
      else if(status===404||status===410){
        row.state='expired'
        const d=await tx.get<Device>('subscription',item.device)
        if(d?.child===item.child)tx.remove('subscription',item.device)
      }else if(row.tries<3&&(status===429||status>=500)){
        row.state='waiting';row.at=now+minute*2**(row.tries-1)
      }else row.state=status?'failed':'unknown'
      if(status>=400)console.warn('WARN push response',status,row.tries)
      storeDispatch(tx,row)
    })
  }
}

async function cleanup(runtime:Runtime){
  const now=clock(runtime)
  await runtime.db.atomic(async tx=>{
    // 確認中の本文は保存しない。応答不明の外部送信を無条件に再送しない。
    for(const r of await tx.list<Outbox>('outbox',{tag:'push/sending',until:now-10*minute,limit:8}))
      storeDispatch(tx,{...r,state:'unknown',at:now})
    for(const h of await tx.list<{key:string}>('history',{until:now,limit:32})){
      tx.remove('history',h.key);tx.remove('reference',h.key)
    }
    for(const s of await tx.list<{key:string}>('session',{until:now,limit:8})){
      for(const d of await tx.list<Device>('subscription',{peer:s.key}))tx.remove('subscription',d.key)
      tx.remove('session',s.key)
    }
    for(const q of await tx.list<{id:string}>('quote',{tag:'open',until:now,limit:8}))tx.remove('quote',q.id)
    for(const s of await tx.list<{key:string}>('confirmation',{until:now,limit:8}))tx.remove('confirmation',s.key)
  })
}
async function socialJobs(runtime:Runtime){
  const now=clock(runtime)
  await runtime.db.atomic(async tx=>{
    for(const l of await tx.list<Letter>('letter',{tag:'queued',until:now,limit:6}))await deliver(tx,l,now)
  })
  await runtime.db.atomic(async tx=>{
    for(const card of await tx.list<Card>('card',{tag:'active',until:now,limit:10}))revoke(tx,card,now,true)
    for(const tag of ['pending','active']){
      for(const visit of await tx.list<Visit>('visit',{tag,until:now,limit:3})){
        await closeVisit(tx,visit,now)
        await expireVisitCards(tx,visit,now)
      }
    }
  })
}
export async function jobs(runtime:Runtime){
  await dispatchPayments(runtime)
  await socialJobs(runtime)
  await publishDue(runtime)
  await dispatch(runtime)
  await cleanup(runtime)
}
