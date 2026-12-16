import {day,hour,rules,jstDay,relations,type Relation} from '../src/rules.ts'
import {basic,jobs,rooms,slots,type Look,type Room} from '../src/catalog.ts'
import {check,choice,fields,hash,id,input,token,uuid,type Tx} from './database.ts'
import {endVisit,save,settle,type Companion} from './growth.ts'
import {confirm} from './assistant.ts'
import {linked,type Account,type Actor} from './session.ts'
import type {Grant} from './companion.ts'

export type Pair={from:string,to:string}
export type Relationship=Pair&{since:number,version:string,category?:Relation,affinity?:number,
  lastFrom?:number,lastTo?:number,awarded?:number,proposal?:{id:string,by:string,category:Relation}}
type Invitation={id:string,from:string,createdAt:number,expiresAt:number,status:'open'|'used'|'cancelled',usedBy?:string}
type Snapshot={child:string,room:Room,look:Look,job?:string,intro:string,rig:string}
export type Mode='room_swap'|'companion_visit'
export type Visit=Pair&{id:string,relationship:string,mode:Mode,status:'pending'|'active'|'closed',
  proposedAt:number,startedAt?:number,expiresAt:number,endedAt?:number,a:Snapshot,b?:Snapshot,version:number}
export const pairKey=(a:string,b:string)=>[a,b].sort().join('/')
export const other=(pair:Pair,owner:string)=>pair.from===owner?pair.to:pair.from
export const member=(pair:Pair,owner:string)=>pair.from===owner||pair.to===owner
export async function pairs<T extends Pair>(tx:Tx,kind:'friend'|'visit'|'card'|'letter',owner:string,peer?:string,tag?:string){
  return [...await tx.list<T>(kind,{owner,peer,tag}),...await tx.list<T>(kind,{owner:peer,peer:owner,tag})]
}
export async function related(tx:Tx,a:string,b:string,version?:string){
  const pair=await tx.get<Relationship>('friend',pairKey(a,b))
  return pair&&(!version||version===pair.version)?pair:undefined
}
export async function requireFriend(tx:Tx,a:string,b:string){
  const r=await related(tx,a,b)
  check(r,'NOT_FOUND',404)
  return r
}
export async function nameOf(tx:Tx,owner:string){
  return (await tx.get<Account>('account',owner))?.name??'退会した方'
}
export async function unblocked(tx:Tx,a:string,b:string){
  return a!==b&&!await tx.get('block',a+'/'+b)&&!await tx.get('block',b+'/'+a)
}
export async function friends(tx:Tx,a:Account,now:number){
  linked(a)
  const contacts=[]
  for(const r of await pairs<Relationship>(tx,'friend',a.id)){
    const peer=other(r,a.id)
    contacts.push({id:peer,name:await nameOf(tx,peer),since:r.since,category:r.category??'friend',affinity:r.affinity??0,proposal:r.proposal})
  }
  const invitations=(await tx.list<Invitation>('invitation',{owner:a.id,tag:'open',since:now}))
  const blocked=await tx.list<{to:string,name:string}>('block',{owner:a.id})
  return {contacts,invitations,blocked}
}
async function invite(tx:Tx,actor:Actor,op:string,body:Record<string,unknown>,now:number){
  const a=actor.account
  if(op==='invite'){
    fields(body,'')
    const code=token(),key=await hash('invite/'+code)
    const expiresAt=now+rules.social.inviteExpiresHours*hour
    const row:Invitation={id:key,from:a.id,createdAt:now,expiresAt,status:'open'}
    tx.put('invitation',key,a.id,row,{tag:'open',at:expiresAt,create:true})
    return {code,expiresAt}
  }
  if(op==='cancelInvite'){
    fields(body,'key')
    const key=input(body.key,64)
    const row=await tx.need<Invitation>('invitation',key)
    check(row.from===a.id&&row.status==='open','NOT_FOUND',404)
    row.status='cancelled';tx.put('invitation',key,a.id,row,{tag:row.status,at:now})
    return {cancelled:true}
  }
  fields(body,'code proof')
  const code=input(body.code,80)
  check(/^[a-f0-9]{64}$/.test(code),'INVITE',404)
  const key=await hash('invite/'+code),inv=await tx.get<Invitation>('invitation',key)
  check(inv&&inv.status==='open'&&inv.expiresAt>now&&await unblocked(tx,a.id,inv.from),'INVITE',404)
  const from=await tx.get<Account>('account',inv.from)
  check(from?.identity,'INVITE',404)
  const pair=pairKey(a.id,from.id)
  const cut=await tx.get<{removedAt:number}>('tombstone','block/'+pair)
  check(!cut||inv.createdAt>cut.removedAt,'INVITE',404)
  check(!await tx.get('friend',pair),'FRIENDS',409)
  const review={id:key,name:from.name,expiresAt:inv.expiresAt}
  const proof=await confirm(tx,actor.c,'join',review,body.proof)
  if(proof)return {review,proof}
  await checkCapacity(tx,a.id,from.id,'friend')
  inv.status='used';inv.usedBy=a.id
  tx.put('invitation',key,from.id,inv,{peer:a.id,tag:'used',at:now})
  tx.put('friend',pair,from.id,{from:from.id,to:a.id,since:now,version:id(),category:'friend',affinity:0},{peer:a.id,at:now,create:true})
  return {joined:true}
}

function profile(c:Companion,body:Record<string,unknown>):Snapshot{
  check(typeof body.showLook==='boolean'&&typeof body.showJob==='boolean')
  return {child:c.id,room:c.room,look:body.showLook?{...c.look}:{},
    job:body.showJob?c.job:undefined,intro:input(body.intro,80,0),rig:'plush-v4'}
}
function putVisit(tx:Tx,v:Visit,create=false){
  tx.put('visit',v.id,v.from,v,{peer:v.to,tag:v.status,at:v.expiresAt,create})
}
async function childOf(tx:Tx,owner:string,ref:string,actor?:Actor){
  const c=actor?.c.id===ref?actor.c:await tx.get<Companion>('companion',ref)
  if(!c||c.owner!==owner||c.archivedAt!==undefined)return
  return c
}
export async function closeVisit(tx:Tx,v:Visit,now:number,actor?:Actor){
  if(v.status==='closed')return
  const end=Math.min(v.expiresAt,now)
  if(v.status==='active'){
    for(const [owner,ref] of [[v.from,v.a.child],[v.to,v.b!.child]]){
      const c=await childOf(tx,owner,ref,actor)
      if(c?.visit?.id!==v.id)continue
      settle(tx,c,now)
      endVisit(c,v.id)
      save(tx,c)
    }
  }
  v.status='closed';v.endedAt=end;v.version++
  v.a={...v.a,intro:'',look:{}};delete v.b
  putVisit(tx,v)
}
export async function validVisit(tx:Tx,key:string,owner:string,now:number,peer?:string){
  const v=await tx.get<Visit>('visit',key)
  if(!v||v.status!=='active'||!v.b||!member(v,owner)||now>=v.expiresAt||now<v.startedAt!||
    (peer&&other(v,owner)!==peer)||!await related(tx,v.from,v.to,v.relationship))return
  return v
}
export async function pruneLooks(tx:Tx,c:Companion){
  for(const v of await pairs<Visit>(tx,'visit',c.owner)){
    if(v.status==='closed')continue
    const shared=v.from===c.owner?v.a:v.b
    if(shared?.child!==c.id)continue
    let changed=false
    for(const slot of slots)if(shared.look[slot]&&!c.owned.includes(shared.look[slot]!)){
      delete shared.look[slot];changed=true
    }
    if(changed){v.version++;putVisit(tx,v)}
  }
}
export async function visitView(tx:Tx,actor:Actor,now:number){
  const pointer=actor.c.visit
  if(!pointer)return
  const a=actor.account.id,v=await validVisit(tx,pointer.id,a,now)
  if(!v)return
  const peer=other(v,a),s=v.from===a?v.b!:v.a
  // 表示許可のスナップショットだけを投影。相手の会話・進度・記憶にはアクセスしない。
  const look:Look={}
  const paid=Object.values(s.look).some(k=>!basic.includes(k))?
    (await tx.list<Grant>('entitlement',{owner:peer,tag:'active'})).filter(r=>r.revokedAt===undefined).map(r=>r.item):[]
  for(const slot of slots){
    const key=s.look[slot]
    if(key&&(basic.includes(key)||paid.includes(key)))look[slot]=key
  }
  return {id:v.id,mode:v.mode,peer,name:await nameOf(tx,peer),startsAt:v.startedAt!,expiresAt:v.expiresAt,
    profile:{room:Object.hasOwn(rooms,s.room)?s.room:'sunny',job:s.job&&Object.hasOwn(jobs,s.job)?s.job:undefined,
      intro:s.intro,rig:s.rig,look},version:v.version}
}
export async function visits(tx:Tx,actor:Actor,now:number){
  const a=actor.account.id,offers=[]
  for(const v of await pairs<Visit>(tx,'visit',a,undefined,'pending')){
    if(v.expiresAt<=now||!await related(tx,v.from,v.to,v.relationship))continue
    const peer=other(v,a)
    offers.push({id:v.id,mode:v.mode,fromMe:v.from===a,peer,name:await nameOf(tx,peer),expiresAt:v.expiresAt})
  }
  return {offers,active:await visitView(tx,actor,now)}
}
async function stay(tx:Tx,actor:Actor,op:string,body:Record<string,unknown>,now:number){
  const a=actor.account.id,c=actor.c
  if(op==='offerVisit'){
    fields(body,'peer mode intro showLook showJob')
    const peer=uuid(body.peer),r=await requireFriend(tx,a,peer)
    const mode=choice(body.mode,['room_swap','companion_visit'] as const)
    check(!c.visit,'VISITING',409)
    for(const old of await pairs<Visit>(tx,'visit',a,peer,'pending'))check(old.expiresAt<=now,'OFFERED',409)
    const v:Visit={id:id(),relationship:r.version,mode,status:'pending',from:a,to:peer,
      proposedAt:now,expiresAt:now+day,a:profile(c,body),version:1}
    putVisit(tx,v,true)
    return {visitId:v.id}
  }
  const v=await tx.need<Visit>('visit',uuid(body.visitId))
  check(member(v,a)&&v.status!=='closed'&&now<v.expiresAt,'NOT_FOUND',404)
  if(op==='endVisit'){
    fields(body,'visitId')
    await closeVisit(tx,v,now,actor)
    return {closed:true}
  }
  fields(body,'visitId intro showLook showJob')
  check(v.to===a&&v.status==='pending'&&await related(tx,a,v.from,v.relationship),'NOT_FOUND',404)
  const peer=await childOf(tx,v.from,v.a.child)
  check(peer,'NOT_FOUND',404)
  settle(tx,peer,now)
  check(!peer.visit&&!c.visit,'VISITING',409)
  v.startedAt=now;v.expiresAt=now+rules.social.visitDurationHours*hour
  v.b=profile(c,body);v.status='active';v.version++
  c.visit=peer.visit={id:v.id,until:v.expiresAt}
  c.mood=peer.mood='calm'
  save(tx,peer);putVisit(tx,v)
  return {visitId:v.id}
}
export async function disconnect(tx:Tx,actor:Actor,peer:string,now:number,block=false){
  const a=actor.account.id
  const r=await requireFriend(tx,a,peer)
  tx.remove('friend',pairKey(a,peer))
  if(block){
    tx.put('block',a+'/'+peer,a,{from:a,to:peer,name:await nameOf(tx,peer)},{peer,at:now})
    // 招待コードは宛先が未確定。解除後もこの組み合わせだけ、以前のコードを無効にする。
    tx.put('tombstone','block/'+pairKey(a,peer),a,{kind:'block',id:pairKey(a,peer),removedAt:now},{peer,at:now})
  }
  for(const visit of await pairs<Visit>(tx,'visit',a,peer))if(visit.status!=='closed')await closeVisit(tx,visit,now,actor)
  tx.put('tombstone',r.version,a,{kind:'friend',id:r.version,removedAt:now},{peer,at:now})
}
export async function social(tx:Tx,actor:Actor,op:string,body:Record<string,unknown>,now:number){
  linked(actor.account)
  if(op==='relation'||op==='answerRelation')return relationship(tx,actor,op,body)
  if(op==='unblock'){
    fields(body,'peer')
    tx.remove('block',actor.account.id+'/'+uuid(body.peer))
    return {unblocked:true}
  }
  if(['offerVisit','endVisit','acceptVisit'].includes(op))return stay(tx,actor,op,body,now)
  return invite(tx,actor,op,body,now)
}

async function checkCapacity(tx:Tx,a:string,b:string,kind:Relation){
  check(a!==b,'SELF',409)
  for(const user of [a,b]){
    const links=await pairs<Relationship>(tx,'friend',user)
    check(links.filter(r=>(r.category??'friend')===kind).length<relations[kind].limit,'RELATION_LIMIT',409)
  }
}
function saveRelation(tx:Tx,r:Relationship){
  tx.put('friend',pairKey(r.from,r.to),r.from,r,{peer:r.to,at:r.since})
}
async function relationship(tx:Tx,actor:Actor,op:string,body:Record<string,unknown>){
  const me=actor.account.id,peer=uuid(body.peer)
  const r=await requireFriend(tx,me,peer)
  if(op==='relation'){
    fields(body,'peer category')
    const category=choice(body.category,Object.keys(relations) as Relation[])
    check(!r.proposal&&category!==(r.category??'friend'),'STALE',409)
    await checkCapacity(tx,me,peer,category)
    r.proposal={by:me,category,id:id()}
  }else{
    fields(body,'peer proposal accept')
    const change=r.proposal
    check(change&&change.id===uuid(body.proposal)&&typeof body.accept==='boolean','STALE',409)
    if(body.accept){
      check(change.by===peer,'NOT_FOUND',404)
      await checkCapacity(tx,me,peer,change.category)
      r.category=change.category
    }
    delete r.proposal
  }
  saveRelation(tx,r)
  return {updated:true}
}
// メッセージの内容や決済額を評価しない。両者が同じ日本日付に送信した日のみ増加する。
export function exchanged(tx:Tx,r:Relationship,who:string,now:number){
  const today=jstDay(now),field=who===r.from?'lastFrom':'lastTo'
  if((r[field]??-1)>=today)return
  r[field]=today
  if(r.lastFrom===today&&r.lastTo===today&&(r.awarded??-1)<today){
    r.affinity=Math.min(rules.social.affinityMax,(r.affinity??0)+rules.social.affinityGain)
    r.awarded=today
  }
  saveRelation(tx,r)
}
