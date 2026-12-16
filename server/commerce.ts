import {products} from '../src/catalog.ts'
import {reserve,settleBill,snapshot,type Bill} from './billing.ts'
import {hour} from '../src/rules.ts'
import {check,choice,fields,hash,id,uuid,type Database,type Tx} from './database.ts'
import {refreshRights,type Grant} from './companion.ts'
import {save,settle,type Companion} from './growth.ts'
import {linked,type Actor,type Account} from './session.ts'
import {pruneLooks} from './social.ts'

// ブラウザーは商品だけを指定する。合計額・明細・決済セッションは発注時に確定する。
type PaymentState='pending'|'paid'|'expired'|'cancelled'|'failed'|'refunded'|'revoked'
type Details={space:'mock',orderId:string,paymentId:string,owner:string,product:string,amount:number,currency:'jpy'}
export type Order=Details&{status:PaymentState,createdAt:number,expiresAt:number,bill?:Bill,lines:{id:string,item:string}[],
  paidAt?:number,revokedAt?:number,providerAt?:number}
export type Payment=Details&{status:PaymentState,providerAt:number}
export type Notice={id:string,type:string,livemode:false,created:number,data:{object:Payment}}
export type Payments={
  sign:(notice:Notice,now:number)=>{bytes:Uint8Array,signature:string}
  verify:(bytes:Uint8Array,header:string,now:number)=>Promise<unknown>
}
type Environment={db:Database,hosted?:boolean,clock?:()=>number,payments?:Payments}
const nowOf=(env:Environment)=>env.clock?.()??Date.now()
export const enabled=(env:Environment)=>env.db.space==='mock'&&!env.hosted&&!!env.payments
export const eventNames:Record<PaymentState,string>={
  pending:'checkout.session.completed',paid:'checkout.session.async_payment_succeeded',failed:'checkout.session.async_payment_failed',
  cancelled:'payment_intent.canceled',expired:'checkout.session.expired',refunded:'charge.refunded',revoked:'charge.dispute.funds_withdrawn'
}
function putOrder(tx:Tx,o:Order,create=false){
  tx.put('order',o.orderId,o.owner,o,{at:o.createdAt,tag:o.status,create})
}
export function putPayment(tx:Tx,p:Payment,create=false){
  tx.put('payment',p.paymentId,p.owner,p,{at:p.providerAt,tag:'resource',create})
}
export async function orders(tx:Tx,actor:Actor){
  linked(actor.account)
  return tx.list<Order>('order',{owner:actor.account.id})
}
export async function begin(tx:Tx,actor:Actor,data:Record<string,unknown>,now:number){
  linked(actor.account)
  check(tx.space==='mock','PRODUCT_OFF',409)
  const product=choice(data.product,[...Object.keys(products),'points','monthly'])
  fields(data,product==='points'?'product quoteId':'product')
  const orderId=id(),paymentId=id()
  const current=(await orders(tx,actor)).find(o=>o.product===product&&o.status==='pending')
  if(current){
    const payment=await tx.need<Payment>('payment',current.paymentId)
    check(payment.status==='pending','PAYMENT_FINAL',409)
    if(now<current.expiresAt){
      check(product!=='points'||current.bill?.id===uuid(data.quoteId),'ORDER_PENDING',409)
      return {orderId:current.orderId}
    }
    payment.status='expired';payment.providerAt=now;putPayment(tx,payment)
    if(current.bill)await settleBill(tx,current,payment,now)
    current.status='expired';current.providerAt=now;putOrder(tx,current)
  }
  const bill=product==='points'||product==='monthly'?await reserve(tx,actor,data,orderId,now):undefined
  const {price:amount,items}=bill?{price:bill.price,items:[]}:products[product]
  check(Number.isSafeInteger(amount)&&amount>0,'PRODUCT_OFF',409)
  if(!bill){
    check(items.length&&new Set(items).size===items.length,'PRODUCT_OFF',409)
    check(!items.every(k=>actor.c.owned.includes(k)),'ALREADY_OWNED',409)
  }
  const details:Details={orderId,paymentId,space:'mock',owner:actor.account.id,product,amount,currency:'jpy'}
  const order:Order={...details,status:'pending',createdAt:now,expiresAt:bill?.product==='points'?bill.expiresAt:now+hour,bill,lines:items.map(item=>({id:id(),item}))}
  putOrder(tx,order,true)
  putPayment(tx,{...details,status:'pending',providerAt:now},true)
  return {orderId}
}

function same(a:Details,b:Details){
  return a.orderId===b.orderId&&a.paymentId===b.paymentId&&a.space===b.space&&a.owner===b.owner&&
    a.amount===b.amount&&a.currency===b.currency&&a.product===b.product
}
async function changeRights(tx:Tx,order:Order,payment:Payment,now:number){
  const grant=payment.status==='paid'
  const account=await tx.get<Account>('account',order.owner)
  let c:Companion|undefined
  if(account){
    c=await tx.need<Companion>('companion',account.active)
    check(c.owner===order.owner,'PAYMENT_MISMATCH',409)
    // 権利を切り替える直前まで、当時の使用権で未精算の学習を確定する。
    settle(tx,c,now)
  }
  for(const line of order.lines){
    const value=await tx.get<Grant>('entitlement',line.id)
    if(grant&&!value&&c){
      const g:Grant={line:line.id,owner:order.owner,item:line.item,source:'order',grantedAt:now}
      tx.put('entitlement',line.id,order.owner,g,{tag:'active',at:now,create:true})
    }else if(!grant&&value&&value.revokedAt===undefined){
      check(value.source==='order'&&value.owner===order.owner&&value.item===line.item,'PAYMENT_MISMATCH',409)
      tx.put('entitlement',line.id,order.owner,{...value,revokedAt:now},{tag:'revoked',at:now})
    }
  }
  if(c){
    await refreshRights(tx,c)
    if(!grant)await pruneLooks(tx,c)
    c.version++;save(tx,c)
  }
  if(grant)order.paidAt=now
  else order.revokedAt=now
}

export async function receive(env:Environment,raw:Uint8Array,signature:string){
  check(enabled(env),'NOT_FOUND',404)
  const event=await env.payments!.verify(raw,signature,nowOf(env))
  fields(event,'id type livemode created data')
  fields(event.data,'object')
  fields(event.data.object,'space orderId paymentId owner product amount currency status providerAt')
  const notice=event as Notice,p=notice.data.object
  const key='event/'+uuid(notice.id)
  check(notice.livemode===false&&p.space==='mock'&&p.currency==='jpy'&&Number.isSafeInteger(p.amount)&&p.amount>0&&
    Number.isSafeInteger(p.providerAt)&&Number.isSafeInteger(notice.created)&&Object.hasOwn(eventNames,p.status)&&
    (eventNames[p.status]===notice.type||p.status==='paid'&&notice.type==='checkout.session.completed'),'PAYMENT_MISMATCH',400)
  const fingerprint=await hash(JSON.stringify(event))
  return env.db.atomic(async tx=>{
    const existing=await tx.get<{fingerprint:string}>('payment',key)
    if(existing){
      check(existing.fingerprint===fingerprint,'EVENT_CONFLICT',409)
      return {received:true}
    }
    const now=nowOf(env)
    const order=await tx.need<Order>('order',uuid(p.orderId))
    // 順序や通知された成否には依存せず、別の決済台帳から今の状態を読み直す。
    const current=await tx.need<Payment>('payment',uuid(p.paymentId))
    check(same(p,order)&&same(p,current)&&Object.hasOwn(eventNames,current.status),'PAYMENT_MISMATCH',409)
    const changed=order.status!==current.status
    const revoke=current.status==='refunded'||current.status==='revoked'
    if(changed&&(order.status==='pending'||order.status==='paid'&&revoke)){
      if(order.bill)await settleBill(tx,order,current,now)
      else if(current.status==='paid'||revoke)await changeRights(tx,order,current,now)
      order.status=current.status;order.providerAt=current.providerAt
      putOrder(tx,order)
    }
    tx.put('payment',key,order.owner,{fingerprint,orderId:order.orderId,paymentId:p.paymentId,type:notice.type,
      id:notice.id,receivedAt:now,providerAt:p.providerAt},{at:now,tag:'verified',create:true})
    tx.remove('outbox',key)
    return {received:true}
  })
}

// 模擬決済側の状態と送る通知だけを確定する。この処理では所持品に触れない。
export async function simulate(tx:Tx,actor:Actor,data:Record<string,unknown>,now:number){
  fields(data,'orderId action')
  linked(actor.account)
  const order=await tx.need<Order>('order',uuid(data.orderId))
  check(tx.space==='mock'&&order.owner===actor.account.id,'NOT_FOUND',404)
  const payment=await tx.need<Payment>('payment',order.paymentId)
  check(same(payment,order),'PAYMENT_MISMATCH',409)
  const action=choice(data.action,['paid','cancelled','failed','refunded','revoked'] as const)
  const revoke=action==='refunded'||action==='revoked'
  check(payment.status===(revoke?'paid':'pending'),'PAYMENT_FINAL',409)
  const status=!revoke&&now>=order.expiresAt?'expired':action
  if(status==='paid')await snapshot(tx,actor,order,now)
  payment.status=status;payment.providerAt=now
  putPayment(tx,payment)
  const event:Notice={id:id(),type:eventNames[status],livemode:false,created:Math.floor(now/1000),data:{object:payment}}
  tx.put('outbox','event/'+event.id,order.owner,event,{tag:'mock',at:now,create:true})
  return {queued:true}
}

export async function dispatchPayments(env:Environment){
  if(!enabled(env))return
  const notices=await env.db.atomic(tx=>tx.list<Notice>('outbox',{tag:'mock',limit:8}))
  for(const notice of notices){
    const {bytes,signature}=env.payments!.sign(notice,nowOf(env))
    await receive(env,bytes,signature)
  }
}
