import type {Provider} from './identity.ts'
import type {Device} from './push.ts'
import {day,hour} from '../src/rules.ts'
import {createCompanion,migrateGrowth,save,settle,type Companion} from './growth.ts'
import {check,choice,fields,hash,id,input,throttle,token,type Tx} from './database.ts'

export type Account={id:string,active:string,createdAt:number,name:string,identity?:string,provider?:Provider,archived:string[],research?:boolean,support?:string}
type Session={key:string,owner:string,expiresAt:number}
export type Actor={account:Account,c:Companion,key:string,cookie?:string}
export type Auth={cookie:string,secure:boolean,hosted:boolean,identity?:string,external?:{id:string,provider:Provider}}
const maxAge=365*day
function cookieName(auth:Auth,tx:Tx){
  return (auth.secure?'__Host-':'')+'room_'+tx.space
}
export async function rotate(tx:Tx,actor:Actor,auth:Auth,now:number){
  const raw=token(),key=await hash(raw),owner=actor.account.id,expiresAt=now+maxAge
  tx.put('session',key,owner,{key,owner,expiresAt},{at:expiresAt,create:true})
  if(actor.key){
    // 同じ端末・同じ子の購読だけを新しいセッションへ移す。別の子には自動で許可しない。
    for(const d of await tx.list<Device>('subscription',{peer:actor.key})){
      if(d.child!==actor.c.id)tx.remove('subscription',d.key)
      else tx.put('subscription',d.key,d.child,{...d,session:key,owner},{peer:key,at:d.subscription.expirationTime??expiresAt})
    }
    tx.remove('session',actor.key)
  }
  actor.key=key
  actor.cookie=cookieName(auth,tx)+'='+raw+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+maxAge/1000+(auth.secure?'; Secure':'')
}
export async function authenticate(tx:Tx,auth:Auth,now:number,create=false):Promise<Actor>{
  const prefix=cookieName(auth,tx)+'='
  const raw=auth.cookie.split(/;\s*/).find(p=>p.startsWith(prefix))?.slice(prefix.length)
  const s=raw&&/^[0-9a-f]{64}$/.test(raw)?await tx.get<Session>('session',await hash(raw)):undefined
  if(s&&s.expiresAt>now){
    const a=await tx.get<Account>('account',s.owner)
    if(a&&(!auth.hosted||!a.identity||a.provider||a.identity===auth.identity)){
      const c=await tx.need<Companion>('companion',a.active)
      check(c.owner===a.id&&c.archivedAt===undefined,'SESSION',401)
      const actor:Actor={account:a,c,key:s.key}
      if(create&&s.expiresAt-now<30*day)await rotate(tx,actor,auth,now)
      return actor
    }
  }
  check(create,'SESSION',401)
  const owner=id(),c=createCompanion(owner,now)
  const account:Account={id:owner,active:c.id,createdAt:now,name:'おともだち',archived:[]}
  const actor:Actor={account,c,key:''}
  tx.put('account',owner,owner,account,{create:true})
  save(tx,c,true)
  await rotate(tx,actor,auth,now)
  return actor
}
export function linked(a:Account){
  check(a.identity,'LINK_REQUIRED',403)
}
export function displayName(value:unknown){
  const name=input(value,18)
  check(!/[\r\n\p{Cf}<>]/u.test(name))
  return name
}
async function credential(auth:Auth,key:unknown){
  if(auth.external){check(key===undefined);return auth.external.id}
  if(auth.hosted){
    check(auth.identity&&key===undefined,'SIGN_IN',403)
    return auth.identity
  }
  check(typeof key==='string'&&/^[0-9a-f]{64}$/.test(key)&&!/^([a-f0-9])\1+$/.test(key),'INVALID_KEY')
  return hash('pc-v1/'+key)
}
export async function link(tx:Tx,actor:Actor,auth:Auth,body:unknown,now:number,
  beforeArchive:(tx:Tx,a:Account,c:Companion,now:number)=>Promise<void>){
  fields(body,'key name mode keep target')
  const a=actor.account,guest=actor.c
  check(!a.identity,'ALREADY_LINKED',409)
  choice(body.mode,['register','recover'])
  const identity=await credential(auth,body.key)
  const known=await tx.get<{owner:string}>('identity',identity)
  if(!known){
    check(body.mode==='register','INVALID_KEY',403)
    a.name=displayName(body.name);a.identity=identity;a.provider=auth.external?.provider
    tx.put('identity',identity,a.id,{owner:a.id},{create:true})
  }else{
    check(body.mode==='recover'||auth.hosted||auth.external,'USE_RECOVERY',409)
    const target=await tx.need<Account>('account',known.owner)
    check(target.identity===identity,'INVALID_KEY',403)
    const existing=await tx.need<Companion>('companion',target.active)
    check(existing.owner===target.id&&existing.archivedAt===undefined,'STALE',409)
    if(body.keep===undefined)return {select:{name:target.name,id:existing.id,job:existing.job,createdAt:existing.createdAt}}
    check(body.target===target.active,'STALE',409)
    const keepGuest=choice(body.keep,['device','account'])==='device'
    // 復元回数の生涯上限を設けず、短時間の大量移行だけを制限する。
    await throttle(tx,'merge/'+target.id,target.id,now,hour,10)
    settle(tx,existing,now)
    if(keepGuest)await beforeArchive(tx,target,existing,now)
    tx.put('migration','link/'+guest.id,guest.id,{from:a.id,to:target.id,active:keepGuest?guest.id:existing.id,
      archived:keepGuest?existing.id:guest.id,at:now,look:guest.look,presets:guest.presets},{at:now,create:true})
    guest.previousOwner=a.id;guest.owner=target.id
    const archived=keepGuest?existing:guest,active=keepGuest?guest:existing
    archived.archivedAt=now;target.archived.push(archived.id)
    target.active=active.id
    // 旧ゲストの記録は子単位で保全。アカウントの所持権と経験値は合算しない。
    save(tx,archived)
    tx.remove('account',a.id)
    actor.account=target;actor.c=active
  }
  if(!known)tx.put('migration','register/'+guest.id,guest.id,{owner:a.id,active:guest.id,at:now},{at:now,create:true})
  tx.put('account',actor.account.id,actor.account.id,actor.account)
  await rotate(tx,actor,auth,now)
  return {linked:true}
}

export async function archives(tx:Tx,a:Account){
  linked(a)
  const children=await tx.list<Companion>('companion',{owner:a.id,tag:'archived'})
  return {children:children.map(({id,createdAt,job,archivedAt})=>({id,createdAt,job,archivedAt}))}
}
export async function restoreChild(tx:Tx,actor:Actor,body:Record<string,unknown>,now:number){
  const {account:a,c}=actor
  linked(a);fields(body,'child')
  const key=choice(body.child,a.archived)
  check(!c.visit,'END_VISIT',409)
  const stored=await tx.need<Companion>('companion',key)
  check(stored.owner===a.id&&stored.archivedAt!==undefined&&!stored.visit,'NOT_FOUND',404)
  c.archivedAt=now
  save(tx,c)
  if(stored.archivedAt>now)check(false,'CLOCK',409)
  migrateGrowth(tx,stored,now)
  stored.absence.excludedMs+=now-stored.archivedAt
  stored.lastSettledAt=now
  delete stored.archivedAt
  settle(tx,stored,now)
  a.active=key;a.archived=a.archived.map(k=>k===key?c.id:k)
  tx.put('account',a.id,a.id,a)
  actor.c=stored
  return {switched:true}
}
