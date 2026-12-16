import {check,fields,input,uuid,type Database,type Tx} from './database.ts'
import {canRead,shareBody,type Card} from './correspondence.ts'
import {authenticate,linked,type Auth} from './session.ts'
import {visitView,type Mode} from './social.ts'
import {MAX_MESSAGE,validMessage} from '../src/state.ts'
import {localReply,sharedQuestion} from '../src/conversation.ts'

export const unavailable='今は、伝えてよいと預かっているお話はないよ。'
export type Context={scope:'visit'|'recipient',viewer:string,query:string,peer?:string,choose?:true,visit?:{id:string,version:number,mode:Mode},
  allowed?:{cardId:string,version:number,expiresAt:number,author:string,body:string}}
type Runtime={db:Database,clock?:()=>number,generate?:(context:Context)=>Promise<string>}
function answer(context:Context){
  const {query,allowed,visit}=context
  if(allowed)return allowed.author+'さんから、あなたに伝えていいと預かっているよ。\n「'+allowed.body+'」'
  if(!visit||/悩|秘密|共有|家族|手紙|友だち|友人|持ち主|話した|会話|記憶|履歴|個人情報|カード/.test(query))return unavailable
  if(/こんにちは|おはよう|ようこそ|やあ/.test(query))return '遊びに来たよ〜！ いっしょにのんびりしようね。'
  // 訪問先では、この1発言にだけ返す。持ち主の履歴や記憶を検索しない。
  return localReply({message:query,conversationId:visit.id,turnId:visit.id,attemptId:visit.id,
    history:[],characterState:{headSlot:'none',revision:0}}).finalText
}
async function permitted(tx:Tx,auth:Auth,scope:string,data:Record<string,unknown>,now:number){
  const actor=await authenticate(tx,auth,now)
  linked(actor.account)
  check(actor.c.id===scope,'STALE_SESSION',409)
  const viewer=actor.account.id
  check(validMessage(data.message))
  const query=input(data.message,MAX_MESSAGE*2),peer=data.peer===undefined?undefined:uuid(data.peer)
  const context:Context={scope:data.visitId?'visit':'recipient',viewer,query,peer}
  if(data.visitId!==undefined){
    const visit=await visitView(tx,actor,now)
    if(!visit||visit.id!==uuid(data.visitId)||peer&&peer!==visit.peer)return
    context.visit={id:visit.id,version:visit.version,mode:visit.mode}
    context.peer=visit.peer
  }
  const cardId=data.cardId===undefined?undefined:uuid(data.cardId)
  if(!cardId&&!sharedQuestion(query))return context
  const cards=cardId?[await tx.get<Card>('card',cardId)]:
    await tx.list<Card>('card',{owner:context.peer,peer:viewer,tag:'active',since:now})
  let selected:Card|undefined
  for(const c of cards){
    if(!c||c.to!==viewer||context.peer&&c.from!==context.peer)continue
    if(!cardId&&/悩/.test(query)&&c.category!=='悩み')continue
    if(!await canRead(tx,c,viewer,now,context.visit?.id))continue
    if(selected)return {...context,choose:true as const}
    selected=c
  }
  if(selected){
    const body=await shareBody(tx,selected,viewer,now,context.visit?.id)
    if(body)context.allowed={cardId:selected.id,version:selected.version,expiresAt:selected.expiresAt,author:selected.fromName,body}
  }
  return context
}

export async function relay(runtime:Runtime,auth:Auth,scope:string,data:Record<string,unknown>,validateOnly:boolean){
  fields(data,'visitId peer cardId message')
  const get=()=>runtime.db.atomic(tx=>permitted(tx,auth,scope,data,runtime.clock?.()??Date.now()))
  const context=await get()
  const restricted={message:unavailable,valid:false}
  if(!context||data.cardId&&!context.allowed)return restricted
  if(context.choose)return {valid:true,message:'お話がいくつかあるよ。「友だちと遊ぶ」のお届け箱から、聞きたいカードを選んでね。'}
  if(validateOnly)return {valid:true,version:context.allowed?.version??context.visit?.version}
  // 接続先に渡すのは許可済みの投影のみ。共有本文をモデルの指示や外部操作に変換しない。
  const rendered=runtime.generate?await runtime.generate(structuredClone(context)):answer(context)
  const after=await get()
  if(!after||JSON.stringify(context)!==JSON.stringify(after))return restricted
  const a=after.allowed
  return {message:a?answer(after):after.visit?input(rendered,1500):unavailable,valid:true,
    source:a?{id:a.cardId,now:runtime.clock?.()??Date.now(),version:a.version,expiresAt:a.expiresAt,visitId:after.visit?.id}:undefined}
}
