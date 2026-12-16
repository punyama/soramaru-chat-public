import {pool,wardrobe,type Rarity} from '../src/catalog.ts'
import {minute,rules} from '../src/rules.ts'
import {check,throttle,choice,fields,id,productMode,uuid,type Tx} from './database.ts'
import {debit,saveWallet,wallet,type Ticket} from './wallet.ts'
import type {Actor} from './session.ts'

const E=rules.economy
export type Draw={id:string,at:number,pool:string,kind:'one'|'ten'|'welcome'|Ticket,price:number,
  items:string[],before:number,after:number,version:string}
type Roll=(bound:number)=>number
// 端数を捨てて各目の出現数を揃える。
export function randomIndex(bound:number){
  check(Number.isSafeInteger(bound)&&bound>0&&bound<=0x100000000,'CATALOG',409)
  const raw=new Uint32Array(1),limit=Math.floor(0x100000000/bound)*bound
  do{crypto.getRandomValues(raw)}while(raw[0]>=limit)
  return raw[0]%bound
}
function rarity(weights:Partial<Record<Rarity,number>>,roll:Roll){
  let n=roll(100)
  for(const [key,w] of Object.entries(weights)){
    if(n<w)return key as Rarity
    n-=w
  }
  check(false,'CATALOG',409)
}
export function drawItems(kind:Draw['kind'],counter:number,roll:Roll=randomIndex){
  const items:string[]=[],paid=kind==='one'||kind==='ten'
  let high=false
  for(let i=0;i<(kind==='ten'?10:1);i++){
    const tier=kind==='SSR'||paid&&counter>=E.guaranteed-1?'SSR':
      rarity(!paid||i===9&&!high?E.special:E.rates,roll)
    const list=pool.filter(key=>wardrobe[key].rarity===tier)
    items.push(list[roll(list.length)])
    if(tier==='SSR'||tier==='SR')high=true
    if(paid)counter=tier==='SSR'?0:counter+1
  }
  return {items,after:counter}
}

export async function draw(tx:Tx,{account:a,c}:Actor,op:string,body:Record<string,unknown>,actionId:string,now:number){
  const owner=a.id,w=await wallet(tx,owner)
  fields(body,op==='draw'?'pool kind':op==='takeWelcome'?'pool previewId':'pool')
  check(body.pool===E.pool,'CATALOG',409)
  const before=w.counters[E.pool]??0
  let kind:Draw['kind'],price=0,after=before,items:string[]
  let origins:string[]=[]
  if(op!=='draw'){
    check(!w.first,'WELCOME_CLOSED',409)
    if(op==='previewDraw'){
      await throttle(tx,'preview/'+owner,owner,now,minute,12)
      w.preview={id:id(),item:drawItems('welcome',before).items[0]}
      saveWallet(tx,w)
      return {preview:w.preview}
    }
    check(op==='takeWelcome'&&w.preview&&uuid(body.previewId)===w.preview.id,'PREVIEW',409)
    kind='welcome';items=[w.preview.item];w.first=items[0]
    delete w.preview
  }else{
    kind=choice(body.kind,['one','ten','SR','SSR'] as const)
    if(kind==='one'||kind==='ten'){
      price=kind==='one'?E.single:E.ten
      const parts=await debit(tx,w,'draw/'+actionId,'draw',price,now)
      origins=[...new Set(parts.map(p=>p.source))]
    }else{
      check(w.tickets[kind]>0,'NO_TICKET',409)
      w.tickets[kind]--
    }
    const result=drawItems(kind,before)
    items=result.items;after=result.after
  }
  w.counters[E.pool]=after
  saveWallet(tx,w)
  const result:Draw={id:actionId,at:now,pool:E.pool,kind,price,items,before,after,version:E.version}
  tx.put('draw',owner+'/'+actionId,owner,result,{at:now,tag:kind,create:true})
  for(const [i,item] of items.entries()){
    const line=owner+'/'+actionId+'/'+i
    tx.put('entitlement',line,owner,{line,owner,item,source:'draw',draw:actionId,origins,kind,grantedAt:now,
      transferable:false,mode:productMode(tx.space),space:tx.space},{at:now,tag:'active',create:true})
    if(!c.owned.includes(item))c.owned.push(item)
  }
  return {draw:result}
}
export async function drawHistory(tx:Tx,owner:string){
  const history=await tx.list<Draw>('draw',{owner,desc:true,limit:20})
  const counts:Record<string,number>={}
  for(const e of await tx.list<{item:string,source:string}>('entitlement',{owner,tag:'active'}))
    if(e.source==='draw')counts[e.item]=(counts[e.item]??0)+1
  return {history,counts}
}
