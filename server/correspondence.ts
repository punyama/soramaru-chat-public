import {hour,rules} from '../src/rules.ts'
import {check,choice,fields,hash,input,uuid,type Tx} from './database.ts'
import {confirm} from './assistant.ts'
import {split,transfer,wallet} from './wallet.ts'
import {linked,type Actor} from './session.ts'
import {member,nameOf,other,pairs,related,requireFriend,validVisit,type Pair} from './social.ts'

type Envelope=Pair&{id:string,relationship:string,fromName:string,toName:string,approvedContentHash:string,approvedAt:number}
export type Card=Envelope&{category:string,version:number,expiresAt:number,visitId?:string,relayAllowed:false,
  status:'active'|'revoked'|'expired',revokedAt?:number}
export type Letter=Envelope&{purpose:string,points?:number,status:'queued'|'delivered'|'failed'|'canceled',
  confirmedAt:number,queuedAt:number,deliveredAt?:number,firstOpenedAt?:number,recalledAt?:number,hiddenAt?:number,
  removedByAuthor?:boolean,readReceipt:false}
const bodyKey=(kind:'card'|'letter',key:string)=>kind+'/'+key
function saveCard(tx:Tx,c:Card,create=false){
  tx.put('card',c.id,c.from,c,{peer:c.to,tag:c.status,at:c.expiresAt,create})
}
function saveLetter(tx:Tx,l:Letter,create=false){
  tx.put('letter',l.id,l.from,l,{peer:l.to,tag:l.status,at:l.queuedAt,create})
}
function purge(tx:Tx,kind:'letter'|'card',row:Envelope,now:number){
  const key=bodyKey(kind,row.id)
  tx.remove('body',key)
  tx.put('tombstone',key,row.from,{kind,id:row.id,removedAt:now},{at:now,peer:row.to})
}
export function revoke(tx:Tx,c:Card,now:number,expired=false){
  if(c.status!=='active')return
  c.status=expired?'expired':'revoked';c.revokedAt=Math.min(now,c.expiresAt);c.version++
  purge(tx,'card',c,now);saveCard(tx,c)
}
async function content(tx:Tx,kind:'letter'|'card',row:Envelope){
  const key=bodyKey(kind,row.id)
  if(await tx.get('tombstone',key))return
  const value=await tx.get<{body:string}>('body',key)
  if(value&&await hash(value.body)===row.approvedContentHash)return value.body
}
export async function canRead(tx:Tx,c:Card,recipient:string,now:number,visitId?:string){
  if(c.status!=='active'||c.to!==recipient||now>=c.expiresAt||now<c.approvedAt)return false
  if(c.visitId&&(c.visitId!==visitId||!await validVisit(tx,c.visitId,recipient,now,c.from)))return false
  return !!await related(tx,c.from,c.to,c.relationship)
}
export async function shareBody(tx:Tx,c:Card,recipient:string,now:number,visitId?:string){
  if(await canRead(tx,c,recipient,now,visitId))return content(tx,'card',c)
}
async function approve(tx:Tx,actor:Actor,op:string,data:Record<string,unknown>,now:number){
  const card=op==='share'
  fields(data,card?'id peer body category duration visitId proof':'id peer body purpose points proof')
  const from=actor.account.id,to=uuid(data.peer),key=uuid(data.id),r=await requireFriend(tx,from,to)
  const fromName=actor.account.name,toName=await nameOf(tx,to),body=input(data.body,card?rules.social.maxCardLength:rules.social.maxLetterLength)
  const approvedContentHash=await hash(body)
  const envelope={id:key,from,to,relationship:r.version,fromName,toName,approvedContentHash,approvedAt:now}
  let duration:number|undefined,visitId:string|undefined
  if(card){
    duration=data.duration===undefined?rules.social.shareCardDefaultExpiresHours:Number(choice(data.duration,rules.social.shareCardHours.map(String)))
    if(data.visitId!==undefined){
      visitId=uuid(data.visitId)
      check(await validVisit(tx,visitId,from,now,to),'VISIT_ENDED',409)
    }
  }
  const purpose=card?choice(data.category,['近況','悩み','思い出']):choice(data.purpose,['お手紙','ありがとう','ごめんね','好きな気持ち','お誘い'])
  const points=card||data.points===undefined?0:data.points
  check(typeof points==='number','AMOUNT')
  const breakdown=card?undefined:split(await wallet(tx,from),points,now)
  const review={key,points,breakdown,from,fromName,to,toName,purpose,body,visitId,duration,relationship:r.version,destination:card?'本人だけの共有カード':'アプリ内の受信箱'}
  const kind=card?'card':'letter'
  check(!await tx.get(kind,key)&&!await tx.get('tombstone',bodyKey(kind,key)),'ALREADY_SENT',409)
  const proof=await confirm(tx,actor.c,op,review,data.proof)
  if(proof)return {proof,review}
  tx.put('body',bodyKey(kind,key),from,{body},{peer:to,at:now,create:true})
  if(card){
    const expiresAt=now+duration!*hour
    saveCard(tx,{...envelope,status:'active',category:purpose,expiresAt,visitId,version:1,relayAllowed:false},true)
    return {cardId:key,expiresAt}
  }
  // ポイント付きだけは両者の台帳と配信を同時に確定。未開封でも撤回は本文だけ。
  if(points)await transfer(tx,from,to,key,points,now)
  saveLetter(tx,{...envelope,purpose,points,status:points?'delivered':'queued',deliveredAt:points?now:undefined,confirmedAt:now,queuedAt:now,readReceipt:false},true)
  return {letterId:key}
}

async function permitted(tx:Tx,l:Letter){
  return !l.recalledAt&&!!await related(tx,l.from,l.to,l.relationship)
}
function cancel(tx:Tx,l:Letter,now:number){
  if(l.status==='canceled')return
  l.status='canceled';l.recalledAt=now;purge(tx,'letter',l,now);saveLetter(tx,l)
}
export async function deliver(tx:Tx,l:Letter,now:number){
  if(l.status!=='queued'||l.queuedAt>now)return
  if(!await permitted(tx,l)){cancel(tx,l,now);return}
  if(!await content(tx,'letter',l)){l.status='failed';saveLetter(tx,l);return}
  l.status='delivered';l.deliveredAt=now
  saveLetter(tx,l)
}
export async function endCorrespondence(tx:Tx,actor:Actor,peer:string,now:number){
  const a=actor.account.id
  for(const c of await pairs<Card>(tx,'card',a,peer,'active'))revoke(tx,c,now)
  for(const l of await pairs<Letter>(tx,'letter',a,peer)){
    if(!l.firstOpenedAt)cancel(tx,l,now)
    else {l.hiddenAt=now;purge(tx,'letter',l,now);saveLetter(tx,l)}
  }
}
export async function mail(tx:Tx,actor:Actor,now:number){
  linked(actor.account)
  const me=actor.account.id
  const cards=[],letters=[]
  for(const c of await pairs<Card>(tx,'card',me,undefined,'active')){
    if(!await canRead(tx,c,c.to,now,c.visitId))continue
    cards.push({id:c.id,peer:other(c,me),own:c.from===me,name:me===c.from?c.toName:c.fromName,
      category:c.category,expiresAt:c.expiresAt,visitId:c.visitId,version:c.version})
  }
  for(const l of await pairs<Letter>(tx,'letter',me)){
    const own=l.from===me
    if(!own&&l.status==='queued')await deliver(tx,l,now)
    if(own?l.removedByAuthor:l.status!=='delivered'||l.hiddenAt!==undefined)continue
    if(!await related(tx,l.from,l.to,l.relationship))continue
    letters.push({id:l.id,peer:other(l,me),own,name:own?l.toName:l.fromName,purpose:l.purpose,
      at:l.queuedAt,status:l.status,points:l.points??0})
  }
  return {cards,letters}
}

export async function correspondence(tx:Tx,actor:Actor,op:string,body:Record<string,unknown>,now:number){
  linked(actor.account)
  if(op==='share'||op==='letter')return approve(tx,actor,op,body,now)
  const me=actor.account.id
  fields(body,'id')
  const key=uuid(body.id)
  if(op==='revoke'||op==='myCard'){
    const c=await tx.need<Card>('card',key)
    check(c.from===me,'NOT_FOUND',404)
    if(op==='revoke'){revoke(tx,c,now);return {revoked:true}}
    check(await canRead(tx,c,c.to,now,c.visitId),'NOT_FOUND',404)
    return {body:await content(tx,'card',c),version:c.version}
  }
  const l=await tx.need<Letter>('letter',key)
  check(member(l,me)&&await related(tx,l.from,l.to,l.relationship),'NOT_FOUND',404)
  if(op==='recall'){
    check(l.from===me,'NOT_FOUND',404)
    check(!l.firstOpenedAt,'RECALL_UNAVAILABLE',409)
    cancel(tx,l,now)
    return {recalled:true}
  }
  if(op==='hideLetter'){
    if(l.from===me)l.removedByAuthor=true
    else {check(l.status==='delivered','NOT_FOUND',404);l.hiddenAt=now}
    if(l.hiddenAt&&l.removedByAuthor)purge(tx,'letter',l,now)
    saveLetter(tx,l);return {hidden:true}
  }
  check(op==='openLetter'&&await permitted(tx,l),'NOT_FOUND',404)
  if(me===l.to){
    check(l.status==='delivered'&&!l.hiddenAt,'NOT_FOUND',404)
    if(l.firstOpenedAt===undefined){l.firstOpenedAt=now;saveLetter(tx,l)}
  }else check(!l.removedByAuthor,'NOT_FOUND',404)
  const value=await content(tx,'letter',l)
  check(value,'NOT_FOUND',404)
  return {body:value,fromName:l.fromName,purpose:l.purpose}
}

export async function expireVisitCards(tx:Tx,visit:Pair&{id:string},now:number){
  for(const c of await pairs<Card>(tx,'card',visit.from,visit.to,'active'))
    if(c.visitId===visit.id)revoke(tx,c,now,true)
}
