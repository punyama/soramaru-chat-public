import {day,minute,relations,rules,type Relation} from '../src/rules.ts'
import {check,fields,id,uuid,type Tx} from './database.ts'
import {linked,type Actor} from './session.ts'
import {other,pairs,type Relationship} from './social.ts'
import {issue,reverse,wallet} from './wallet.ts'
import type {Order,Payment} from './commerce.ts'

const E=rules.economy,P=E.purchase
type Quote={product:'points',id:string,owner:string,base:number,price:number,percent:number,bonus:number,
  issuedAt:number,expiresAt:number,version:string,orderId?:string}
type Period={product:'monthly',id:string,period:number,price:number,points:number,duration:number,version:string}
export type Bill=Quote|Period
type Contract={id:string,owner:string,period:number,orderId:string,status:Payment['status'],start?:number,end?:number,stop?:boolean}
type Recipient={user:string,category:Relation,affinity:number,relationship:string}
type Allocation={owner:string,base:number,version:string,at:number,entries:ReturnType<typeof allocate>,issuedAt?:number,reversedAt?:number}

export function purchasePercent(bond:number){
  return P.tiers.find(([level])=>bond>=level)![1]
}
export async function quote(tx:Tx,actor:Actor,body:Record<string,unknown>,now:number){
  linked(actor.account);fields(body,'')
  const owner=actor.account.id,percent=purchasePercent(actor.c.bond)
  const value:Quote={product:'points',id:id(),owner,base:P.base,price:P.price,percent,bonus:Math.floor(P.base*(percent-100)/100),
    issuedAt:now,expiresAt:now+P.quoteMinutes*minute,version:E.version}
  tx.put('quote',value.id,owner,value,{tag:'open',at:value.expiresAt,create:true})
  return {quote:value}
}
function store(tx:Tx,c:Contract){
  tx.put('contract',c.owner,c.owner,c,{tag:c.status,at:c.end})
}
export async function contract(tx:Tx,owner:string,now:number){
  const c=await tx.get<Contract>('contract',owner)
  if(!c)return
  const phase=c.status!=='paid'?c.status:now>=c.end!?'ended':c.stop?'ending':'active'
  return {...c,phase}
}
export async function stopRenewal(tx:Tx,actor:Actor,body:Record<string,unknown>,now:number){
  linked(actor.account);fields(body,'orderId')
  const c=await tx.need<Contract>('contract',actor.account.id)
  check(c.orderId===uuid(body.orderId)&&c.status==='paid'&&now<c.end!,'PAYMENT_FINAL',409)
  c.stop=true;store(tx,c)
  return {end:c.end}
}

export async function reserve(tx:Tx,actor:Actor,body:Record<string,unknown>,orderId:string,now:number):Promise<Bill>{
  const owner=actor.account.id
  if(body.product==='points'){
    fields(body,'product quoteId')
    const q=await tx.need<Quote>('quote',uuid(body.quoteId))
    check(q.owner===owner,'NOT_FOUND',404)
    check(now>=q.issuedAt&&now<q.expiresAt&&!q.orderId,'QUOTE_EXPIRED',409)
    q.orderId=orderId
    tx.put('quote',q.id,owner,q,{tag:'ordered',at:q.expiresAt})
    return q
  }
  fields(body,'product')
  const current=await contract(tx,owner,now)
  check(current?.phase!=='active'&&current?.phase!=='ending','PERIOD_ACTIVE',409)
  const renew=current&&!current.stop&&(current.phase==='ended'||current.phase==='failed')
  const ref=renew?current.id:id(),period=renew?current.period+(current.phase==='ended'?1:0):1
  store(tx,{owner,id:ref,period,orderId,status:'pending'})
  return {product:'monthly',id:ref,period,price:E.monthly.price,points:E.monthly.points,duration:E.monthly.days*day,version:E.version}
}

// 各受取人で最後に一度だけ切り捨てる。区分案は比較試験専用で、APIから選択できない。
export function allocate(base:number,owner:string,people:Recipient[],group?:string,mode:'individual'|'category'='individual'){
  const seen=new Set([owner]),counts=new Map<Relation,number>()
  check(Number.isSafeInteger(base)&&base>0&&base<=Number.MAX_SAFE_INTEGER/20000)
  for(const {user,category,affinity} of people){
    check(!seen.has(user)&&Object.hasOwn(relations,category)&&Number.isInteger(affinity)&&affinity>=0&&affinity<=rules.social.affinityMax,'ALLOCATION',409)
    seen.add(user)
    const count=1+(counts.get(category)??0)
    check(count<=relations[category].limit,'RELATION_LIMIT',409)
    counts.set(category,count)
  }
  const entries:{user:string,category:Relation|'group',rate:number,affinity?:number,relationship?:string,amount:number}[]=people.map(person=>{
    const rate=relations[person.category].rate,divisor=mode==='category'?counts.get(person.category)!:1
    const amount=Math.floor(base*rate*(100+person.affinity)/(20000*divisor))
    return {...person,rate,amount}
  })
  if(group){
    check(!seen.has(group),'ALLOCATION',409)
    entries.push({user:group,category:'group',rate:E.groupRate,amount:Math.floor(base*E.groupRate/100)})
  }
  return entries
}

// 模擬決済台帳で支払いが成立した瞬間の関係だけを保存。通知が遅れても再計算しない。
export async function snapshot(tx:Tx,actor:Actor,o:Order,now:number){
  if(o.bill?.product!=='points')return
  const {id:owner,support}=actor.account
  const links=await pairs<Relationship>(tx,'friend',owner)
  const targets=links.map(r=>({user:other(r,owner),category:r.category??'friend',affinity:r.affinity??0,relationship:r.version}))
  const member=support&&await tx.get<{banned?:boolean}>('membership',support+'/'+owner)
  const entries=allocate(o.bill.base,owner,targets,member&&!member.banned?support:undefined)
  const value:Allocation={owner,base:o.bill.base,version:E.version,at:now,entries}
  tx.put('allocation',o.orderId,owner,value,{at:now,tag:'pending',create:true})
}
export async function settleBill(tx:Tx,o:Order,p:Payment,now:number){
  const bill=o.bill!,root=o.orderId
  const paid=p.status==='paid',revoke=p.status==='refunded'||p.status==='revoked'
  if(bill.product==='points'){
    if(!paid&&!revoke)return
    const allocation=await tx.need<Allocation>('allocation',root)
    check(allocation.owner===o.owner&&allocation.base===bill.base,'PAYMENT_MISMATCH',409)
    if(paid){
      const w=await wallet(tx,o.owner)
      issue(tx,w,'purchase/'+root,'purchase',bill.base,now,root)
      if(bill.bonus)issue(tx,w,'bonus/'+root,'bonus',bill.bonus,now,root)
      for(const entry of allocation.entries)if(entry.amount)
        issue(tx,await wallet(tx,entry.user),'allocation/'+root,'allocation',entry.amount,now,root)
      allocation.issuedAt=now
    }else allocation.reversedAt=now
    tx.put('allocation',root,o.owner,allocation,{at:allocation.at,tag:paid?'issued':'reversed'})
  }else{
    const c=await tx.need<Contract>('contract',o.owner)
    if(paid){
      check(c.orderId===root&&c.id===bill.id&&c.period===bill.period,'PAYMENT_MISMATCH',409)
      c.start=p.providerAt;c.end=c.start+bill.duration
      issue(tx,await wallet(tx,o.owner),['period',c.id,c.period,'monthly'].join('/'),'subscription',bill.points,now,root)
    }
    if(c.orderId===root){c.status=p.status;store(tx,c)}
  }
  if(paid)o.paidAt=p.providerAt
  if(revoke){await reverse(tx,root,now);o.revokedAt=p.providerAt}
}
