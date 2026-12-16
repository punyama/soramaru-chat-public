import type { Emotion } from './pose.ts'

export const MAX_MESSAGE = 1500
export const gifts = {straw_hat:'麦わら帽子', flower:'お花', onigiri:'おにぎり'} as const
export type Gift = keyof typeof gifts
export type Action = Gift|'hat_off'
export type Head = 'none'|'straw_hat'
export type Status = 'pending'|'streaming'|'complete'|'failed'|'interrupted'
export type Entry = {
  entryId:string, sequence:number, createdAt:number, turnId:string, text:string, status:Status
} & (
  {kind:'user_message'} |
  {kind:'assistant_message', attemptId:string, hatRevision:number, error?:string} |
  {kind:'gift_event', giftId:Gift, eventId:string, action:'give'|'remove'}
)
export type Hat = {headSlot:Head, revision:number, updatedAt:number}
export type State = {
  schemaVersion:1, conversationId:string, version:number, updatedAt:number,
  timeline:Entry[], characterState:Hat,
  draft:{conversationId:string, text:string, updatedAt:number}
}
export type Context = {kind:'turn',user:string,reply:string}|{kind:'gift',giftId:Gift,action:'give'|'remove'}
export type RequestBody = {
  conversationId:string, turnId:string, attemptId:string, message:string, history:Context[],
  characterState:Pick<Hat,'headSlot'|'revision'>
}
export type Answer = {finalText:string, emotion:Emotion}
export const id=()=>crypto.randomUUID()
export const validId=(s:unknown):s is string=>typeof s==='string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(s)
export const validNumber=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0
export const chars=(s:string)=>Array.from(s).length
export const validMessage=(s:unknown):s is string=>typeof s==='string' && !!s.trim() && s.length<=MAX_MESSAGE*2 && chars(s)<=MAX_MESSAGE
export const validGift=(s:unknown):s is Gift=>typeof s==='string'&&Object.hasOwn(gifts,s)
export const validHead=(s:unknown):s is Head=>s==='none'||s==='straw_hat'
export const validAction=(gift:Gift,action:unknown)=>action==='give'||(gift==='straw_hat'&&action==='remove')
export const validEmotion=(s:unknown):Emotion=>s==='neutral'||s==='happy'?s:'gentle'

export function fresh():State {
  const conversationId=id(), updatedAt=Date.now()
  return {schemaVersion:1, conversationId, updatedAt, version:0,timeline:[],
    characterState:{headSlot:'none', revision:0, updatedAt}, draft:{conversationId, text:'', updatedAt}}
}

export function keepRecent(entries:Entry[]){
  while(entries.length>200) {
    const turn=entries.find(e=>e.kind!=='user_message'&&e.status==='complete')?.turnId ?? entries[0].turnId
    if (turn===entries.at(-1)?.turnId) {
      entries.splice(0,entries[1]?.turnId===entries[0].turnId?2:1)
    } else {
      entries.splice(entries.findIndex(e=>e.turnId===turn),entries.filter(e=>e.turnId===turn).length)
    }
  }
}

function append(s:State, turnId:string) {
  return {entryId:id(),sequence:(s.timeline.at(-1)?.sequence??0)+1,turnId,createdAt:Date.now(),status:'complete' as const}
}

export function retryOf(s:State) {
  const entry=s.timeline.at(-1)
  if(entry?.kind!=='assistant_message'||!['failed','interrupted'].includes(entry.status)) return
  if(entry.hatRevision!==s.characterState.revision) return
  return entry
}

export function contextOf(entries:Entry[]):Context[]{
  const history:Context[]=[]
  let turns=0, items=0
  for(let i=entries.length-1;i>=0;i--) {
    const e=entries[i], prev=entries[i-1]
    if(e.status!=='complete') continue
    if(e.kind==='gift_event' && items++<3) history.unshift({kind:'gift',giftId:e.giftId,action:e.action})
    if(e.kind==='assistant_message' && prev?.kind==='user_message' && prev.turnId===e.turnId && turns++<12)
      history.unshift({kind:'turn',user:prev.text,reply:e.text})
  }
  return history
}

export function startTurn(s:State, text:string, retryId?:string, attemptId=id()):RequestBody|undefined {
  let message=text.trim()
  if(retryId){
    const last=retryOf(s)
    if(!last||last.turnId!==retryId) return
    message=s.timeline.at(-2)!.text
    s.timeline.pop()
  }else{
    if(!validMessage(text)) return
    s.draft={conversationId:s.conversationId,text:'',updatedAt:Date.now()}
  }
  const turnId=retryId??id(), {revision,headSlot}=s.characterState
  if(!retryId) s.timeline.push({...append(s,turnId),kind:'user_message',text:message})
  s.timeline.push({...append(s,turnId),kind:'assistant_message',attemptId,hatRevision:revision,text:'',status:'pending'})
  keepRecent(s.timeline)
  return {conversationId:s.conversationId,turnId,attemptId,message,history:contextOf(s.timeline.slice(0,-2)),characterState:{revision,headSlot}}
}

export function recordReply(s:State,req:RequestBody,text:string,status:Status,error?:string) {
  if(s.conversationId!==req.conversationId) return false
  const e=s.timeline.find(e=>e.kind==='assistant_message'&&e.attemptId===req.attemptId)
  if(e?.kind!=='assistant_message'||(e.status!=='pending'&&e.status!=='streaming')) return false
  e.text=text
  e.status=status
  e.error=error
  return true
}

const thanks: Record<Action,string[]> = {
  straw_hat:['わあ、ありがとう！\nさっそく\nかぶってみたよ！','つばの下が涼しいね。すてきな帽子をありがとう。','ありがとう。晴れた日に、一緒にお散歩したくなるね。'],
  hat_off:['帽子をはずしたよ。頭がすうっとするね。','ふう、頭の上を風が通るね。'],
  flower:['わあ、やさしい色のお花だね。そっと抱っこしよう。','ありがとう。花びらがふわふわしてるよ。','お花を見てると、春みたいな気分になるね。'],
  onigiri:['いただきます。おにぎり、ひとくちずつ大事に食べるね。','もぐもぐ。おいしいおにぎりをありがとう！','おにぎりだあ。いっしょに、ひとやすみしようね。']
}
export function give(s:State,action:Action,revision:number) {
  const hat=s.characterState
  if(!Object.hasOwn(thanks,action)||hat.revision!==revision) return false
  const remove=action==='hat_off', item=remove?'straw_hat':action
  if(item==='straw_hat'){
    if(remove!==(hat.headSlot==='straw_hat')) return false
    s.characterState={headSlot:remove?'none':'straw_hat',revision:revision+1,updatedAt:Date.now()}
  }
  const prev=s.timeline.findLast(e=>e.kind==='gift_event'&&e.giftId===item&&e.action===(remove?'remove':'give'))
  const texts=thanks[action]
  const text=texts[(texts.indexOf(prev?.text??'')+1)%texts.length]
  const eventId=id()
  s.timeline.push({...append(s,eventId),kind:'gift_event',giftId:item,eventId,action:remove?'remove':'give',text})
  keepRecent(s.timeline)
  return true
}

export function clearChat(s:State){
  const reset=fresh()
  s.conversationId=reset.conversationId
  s.draft=reset.draft
  s.timeline=[]
  return true
}
