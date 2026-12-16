import {jstDay,rules} from '../src/rules.ts'
import {check,productMode,type Tx} from './database.ts'

const E=rules.economy
type Balance='free'|'paid'
type Source='initial'|'login'|'streak'|'question'|'ad'|'purchase'|'bonus'|'subscription'|'allocation'
export type Ticket='SR'|'SSR'
export type Wallet={
  owner:string,free:number,paid:number,sendFree:number,sendPaid:number,debt:number,
  loginDay?:number,streak:number,earned:number,tickets:Record<Ticket,number>,counters:Record<string,number>,
  first?:string,preview?:{id:string,item:string},adDay?:number,ads:number,sendDay?:number,sent:number
}
export type Lot={
  id:string,owner:string,root:string,source:Source,balance:Balance,transferable:boolean,at:number,
  amount:number,remaining:number,used:number,reversedBy?:string
}
type Part=Pick<Lot,'id'|'root'|'source'|'balance'|'transferable'|'amount'>
export type Ledger={
  id:string,owner:string,kind:Source|'draw'|'sent'|'received'|'reversal',balance:Balance,
  delta:number,at:number,key:string,root:string,parts:Part[],debt?:number,reverses?:string
}

export async function wallet(tx:Tx,owner:string):Promise<Wallet>{
  return await tx.get<Wallet>('wallet',owner)??{owner,free:0,paid:0,sendFree:0,sendPaid:0,debt:0,
    streak:0,earned:0,tickets:{SR:0,SSR:0},counters:{},ads:0,sent:0}
}
export function saveWallet(tx:Tx,w:Wallet){
  for(const n of [w.free,w.paid,w.sendFree,w.sendPaid,w.debt])check(Number.isSafeInteger(n)&&n>=0,'BALANCE',409)
  check(w.free>=w.sendFree&&w.paid>=w.sendPaid,'BALANCE',409)
  tx.put('wallet',w.owner,w.owner,w)
}
export function summary(w:Wallet,now:number){
  const {free,paid,sendFree,sendPaid,debt,loginDay,streak,earned,tickets,first,preview}=w
  const today=jstDay(now)
  return {free,paid,sendFree,sendPaid,debt,streak,earned:loginDay===today?earned:0,tickets,first,preview,
    pity:w.counters[E.pool]??0,adsLeft:E.maxAds-(today===w.adDay?w.ads:0),sendLeft:E.letterDaily-(today===w.sendDay?w.sent:0)}
}
function storeLot(tx:Tx,lot:Lot,create=false){
  check(Number.isSafeInteger(lot.remaining)&&lot.remaining>=0&&lot.remaining+lot.used<=lot.amount,'BALANCE',409)
  tx.put('lot',lot.id,lot.owner,lot,{peer:lot.root,at:lot.at,tag:lot.remaining?'active':'closed',create})
}
function post(tx:Tx,w:Wallet,entry:Ledger){
  const {balance,delta,parts}=entry
  w[balance]+=delta
  w[balance==='free'?'sendFree':'sendPaid']+=Math.sign(delta)*parts.filter(p=>p.transferable).reduce((n,p)=>n+p.amount,0)
  w.debt+=entry.debt??0
  saveWallet(tx,w)
  tx.put('ledger',entry.id,w.owner,{...entry,space:tx.space,mode:productMode(tx.space),rulesVersion:E.version},
    {at:entry.at,peer:entry.root,tag:entry.kind,create:true})
}
// 残高に加える経路は原資を明示し、受取人やブラウザーには送付可否を決めさせない。
export function issue(tx:Tx,w:Wallet,key:string,source:Source,amount:number,at:number,reference?:string){
  check(Number.isSafeInteger(amount)&&amount>0,'AMOUNT')
  const owner=w.owner,id=owner+'/'+key,root=reference??id
  const balance=source==='purchase'?'paid':'free'
  const transferable=source==='login'||source==='question'||(source==='purchase'&&tx.space==='mock')
  const part={id,root,source,balance,transferable,amount} as const
  storeLot(tx,{...part,owner,at,remaining:amount,used:0},true)
  post(tx,w,{id,owner,kind:source,balance,delta:amount,at,key,root,parts:[part]})
}

export async function login(tx:Tx,owner:string,now:number){
  const w=await wallet(tx,owner),today=jstDay(now)
  if(w.loginDay!==undefined&&w.loginDay>=today)return w
  const first=w.loginDay===undefined
  w.streak=w.loginDay===today-1?w.streak+1:1
  w.earned=E.daily;w.loginDay=today
  // 初日分も初期残高の内数。匿名の作り直しで引き出せないよう、初日だけ全額送付不可。
  if(first)issue(tx,w,E.campaign,'initial',E.initial[productMode(tx.space)]-E.daily,now)
  issue(tx,w,'login/'+today,first?'initial':'login',E.daily,now)
  for(const {days,points,ticket} of E.milestones)if(w.streak%days===0){
    w.tickets[ticket]++;w.earned+=points
    issue(tx,w,[E.campaign,today-w.streak+1,w.streak/days,ticket].join('/'),'streak',points,now)
  }
  return w
}

export function split(w:Wallet,amount:number,at:number){
  check(Number.isSafeInteger(amount)&&amount>=0&&amount<=E.letterMax,'AMOUNT')
  if(amount){
    check((w.sendDay===jstDay(at)?w.sent:0)+amount<=E.letterDaily,'DAILY_LIMIT',409)
    check(w.sendFree+w.sendPaid>=amount,'INSUFFICIENT',409)
  }
  const free=Math.min(w.sendFree,amount)
  return {free,paid:amount-free}
}

export async function debit(tx:Tx,w:Wallet,key:string,kind:'draw'|'sent',amount:number,at:number){
  check(Number.isSafeInteger(amount)&&amount>0,'AMOUNT')
  const send=kind==='sent'
  if(send){
    split(w,amount,at)
    if(w.sendDay!==jstDay(at)){w.sendDay=jstDay(at);w.sent=0}
    w.sent+=amount
  }
  check(w.free+w.paid>=amount,'INSUFFICIENT',409)
  const lots=await tx.list<Lot>('lot',{owner:w.owner,tag:'active'})
  const parts:Part[]=[]
  let left=amount
  for(const balance of ['free','paid'] as const){
    const used:Part[]=[]
    for(const lot of lots){
      if(!left)break
      if(lot.balance!==balance||send&&!lot.transferable)continue
      const n=Math.min(lot.remaining,left)
      const {id,root,source,transferable}=lot
      used.push({id,root,source,balance,transferable,amount:n})
      left-=n;lot.remaining-=n
      if(!send)lot.used+=n
      storeLot(tx,lot)
    }
    if(!used.length)continue
    parts.push(...used)
    const id=w.owner+'/'+key+'/'+balance
    post(tx,w,{id,owner:w.owner,kind,balance,delta:-used.reduce((s,p)=>s+p.amount,0),key,root:key,parts:used,at})
  }
  check(left===0,'INSUFFICIENT',409)
  return parts
}
export async function transfer(tx:Tx,from:string,to:string,letter:string,amount:number,at:number){
  check(from!==to,'SELF',409)
  const key='letter/'+letter,sender=await wallet(tx,from),recipient=await wallet(tx,to)
  const parts=await debit(tx,sender,key,'sent',amount,at)
  for(const [i,part] of parts.entries()){
    const id=to+'/'+key+'/'+i
    storeLot(tx,{...part,id,owner:to,at,remaining:part.amount,used:0},true)
    post(tx,recipient,{id,owner:to,kind:'received',balance:part.balance,delta:part.amount,at,
      key,root:part.root,parts:[part]})
  }
}
// 原取引由来の残りだけを各保有者から取り消す。移転済み分は送付元で二重に債務化しない。
export async function reverse(tx:Tx,root:string,at:number){
  for(const lot of await tx.list<Lot>('lot',{peer:root})){
    if(lot.reversedBy)continue
    const w=await wallet(tx,lot.owner)
    const key='reverse/'+lot.id,id=w.owner+'/'+key
    const {owner,balance,source,transferable,remaining,used}=lot
    post(tx,w,{id,owner,kind:'reversal',balance,delta:-remaining,at,key,root,
      parts:[{id:lot.id,root,balance,source,transferable,amount:remaining}],debt:used,reverses:lot.id})
    lot.remaining=0;lot.reversedBy=id
    storeLot(tx,lot)
  }
}
