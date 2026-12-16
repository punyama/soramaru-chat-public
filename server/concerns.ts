import {books,jobs} from '../src/catalog.ts'
import {day,minute,rules,hour,type Domain} from '../src/rules.ts'
import {check,fields,hash,input,uuid,type Tx} from './database.ts'
import {concernReward,type Companion} from './growth.ts'
import {enqueue,subscribe,unsubscribe,type Sender} from './push.ts'
import {instants,minutes,timeOfDay,validZone,wall} from './time.ts'
import {issue,wallet} from './wallet.ts'
import type {Actor} from './session.ts'

const N=rules.notifications,C=rules.concerns,week=7*day
type Status='scheduled'|'available'|'answered'|'dismissed'|'expired'
const interval=C.slotHours*hour
const prompts={
  gratitude:'お友だちに、ありがとうって伝えたいな。どんな言葉がいいかな？',
  flower:'お花を渡すとき、どんなひとことを添えたら喜んでくれるかな？',
  happy:'本で「幸せ」を覚えたよ。どんなときに使うとぴったりかな？',
  english:'お礼を英語で伝えてみたいな。いっしょに練習してくれる？',
  organize:'お部屋の本を並べたいんだ。何から始めるといいかな？',
  numbers:'3人で、みかんを6つ分けるよ。どうやって分けようかな？',
  nature:'動物の絵本を開こうと思うんだ。どんな動物から見てみたい？',
  care:'元気のないお友だちのそばで、どんなふうに過ごすといいかな？',
  language:'朝のあいさつを少し変えたいな。どんな言葉がいいかな？'
}
type Scenario=keyof typeof prompts
const suggestions:Record<Scenario,[string,string,string,string]>={
  gratitude:['いつもありがとう','一緒にいてくれてうれしい','とっても助かったよ','また一緒に遊ぼうね'],
  flower:['きみに似合う色なんだ','いっしょに飾ろう','おつかれさま','いつもありがとう'],
  happy:['いい夢をみたとき','大好きな人に会えたとき','おいしいものを食べたとき','お日さまがぽかぽかのとき'],
  english:['Thank you!','Thanks!','Thank you so much!','Thanks a lot!'],
  organize:['色でまとめよう','背の順にしよう','仲間に分けよう','好きな本を手前にしよう'],
  numbers:['1つずつ順番に','ふたつずつお皿に','3つの山に分けよう','みんなで数えてみよう'],
  nature:['キリン','ペンギン','パンダ','コアラ'],
  care:['そっと待つ','話を聞く','お散歩に誘う','手紙を渡す'],
  language:['おはよう、元気？','いい朝だね','よく眠れた？','今日もよろしくね']
}
function domain(s:Scenario):Domain{
  return s==='gratitude'||s==='flower'?'care':s==='happy'?'language':s
}
export type Concern={id:string,owner:string,child:string,scenario:Scenario,status:Status,opensAt:number,
  choice?:number,answer?:string,thanks?:string,rewarded?:boolean,resolvedAt?:number,reason?:string}
export type Preferences={child:string,zone:string,start:string,end:string,weekly:number,enabled:boolean,
  next?:string,scheduledAt?:number,attempted:{id:string,at:number}[],lastWelcome?:number}
type Inbox={through:number,paused:boolean,pending:string[]}
type Events={preferences:Preferences,inbox:Inbox,events:Concern[]}
export const thanks='聞かせてくれてありがとう。うれしいな'
export type Notifications={push?:Sender,random?:()=>number,thank?:(scenario:Scenario)=>string}
function initial(c:Companion):Preferences{
  return {child:c.id,zone:N.zone,start:N.localWindowStart,end:N.localWindowEnd,weekly:N.maxPushPerRolling7Days,
    attempted:[],enabled:N.defaultEnabled}
}
export function availableAt(history:number[],weekly:number,from:number){
  const times=history.filter(t=>t>from-week).sort((a,b)=>b-a)
  return Math.max(from,(times[N.maxPushPerRolling24Hours-1]??-Infinity)+day,(times[weekly-1]??-Infinity)+week)
}
export function inWindow(p:Preferences,at:number){
  const clock=timeOfDay(at,p.zone)
  return clock>=minutes(p.start)&&clock<minutes(p.end)
}
export function windowEnd(p:Preferences,at:number){
  const today=Math.floor(wall(at,p.zone)/day)*day
  const end=instants(today+minutes(p.end)*minute,p.zone).find(n=>n>at)
  if(!end)return at
  // 夏時間の境界を越えて一度時間外になる場合も、最初の区切りまでにする。
  for(let n=Math.floor(at/minute)*minute+minute;n<Math.min(end,at+N.maxPushTTLMinutes*minute);n+=minute)
    if(!inWindow(p,n))return n
  return end
}
function choose(c:Companion,random:()=>number){
  const scenarios:Scenario[]=['flower','organize','gratitude','care','nature','numbers','english','language']
  if(c.reading)scenarios.push(books[c.reading].primary)
  for(const d of Object.keys(jobs[c.job].practice))scenarios.push(d as Scenario)
  if(Object.hasOwn(c.learned,'words/幸せ'))scenarios.push('happy')
  return scenarios[Math.floor(random()*scenarios.length)]
}
function storeEvent(tx:Tx,event:Concern,create=false){
  tx.put('concern',event.id,event.owner,event,{tag:event.status,at:event.opensAt,create})
}
export function storePreferences(tx:Tx,p:Preferences){
  tx.put('preferences',p.child,p.child,p,{at:p.scheduledAt,tag:p.enabled&&p.scheduledAt!==undefined?'due':'paused'})
}
function saveInbox(tx:Tx,c:Companion,{preferences:p,inbox,events}:Events){
  inbox.pending=events.map(e=>e.id)
  tx.put('inbox',c.owner,c.owner,inbox)
  p.next=inbox.pending.at(-1)
  p.scheduledAt=inbox.paused?undefined:inbox.through+interval
  storePreferences(tx,p)
}
// JST 1,5,9,13,17,21時はUTCの4時間境界。既存のPushリンクと同じ形式で利用者・枠を一意にする。
async function slotId(owner:string,at:number){
  const s=await hash(owner+'/'+at)
  return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20,32)].join('-')
}
export async function advance(tx:Tx,c:Companion,now:number,config:Notifications):Promise<Events>{
  const saved=await tx.get<Preferences>('preferences',c.id),p=saved??initial(c)
  const previous=await tx.get<Inbox>('inbox',c.owner)
  const asleep=c.sleepSince!==undefined
  const inbox=previous??{through:Math.ceil(c.createdAt/interval)*interval-interval,paused:asleep,pending:[]}
  const events:Concern[]=[]
  if(!previous&&saved?.next){
    // 旧版で既に届いた相談は残し、未配信のランダム予約だけを固定枠へ置換する。
    const e=await tx.get<Concern>('concern',saved.next)
    if(e&&e.owner===c.owner){
      if(e.status==='available')events.push(e)
      if(e.status==='scheduled')storeEvent(tx,{...e,status:'expired',resolvedAt:now,reason:'new-schedule'})
    }
    inbox.through=Math.max(inbox.through,Math.floor(now/interval)*interval)
  }
  for(const key of inbox.pending){
    const e=await tx.need<Concern>('concern',key)
    check(e.owner===c.owner&&e.status==='available','INBOX',409)
    events.push(e)
  }
  const latest=Math.floor(now/interval)*interval
  const changed=!saved||!previous||latest>inbox.through||inbox.paused!==asleep||p.next!==events.at(-1)?.id||
    p.scheduledAt!==(asleep?undefined:latest+interval)
  const result={preferences:p,inbox,events}
  if(!changed)return result
  const first=Math.max(inbox.through+interval,latest-(C.maxOpenEvents-1)*interval)
  if(!inbox.paused&&!asleep){
    for(let opensAt=first;opensAt<=latest;opensAt+=interval){
      const id=await slotId(c.owner,opensAt)
      const e:Concern={id,owner:c.owner,child:c.id,scenario:choose(c,config.random??Math.random),status:'available',opensAt}
      storeEvent(tx,e,true)
      events.push(e)
      if(events.length>C.maxOpenEvents){
        const expired=events.shift()!
        storeEvent(tx,{...expired,status:'expired',resolvedAt:opensAt,reason:'overflow'})
      }
      if(opensAt===latest&&config.push&&p.enabled&&inWindow(p,opensAt)&&now<opensAt+N.maxPushTTLMinutes*minute)
        await enqueue(tx,c,id,opensAt)
    }
  }
  inbox.paused=asleep
  inbox.through=Math.max(inbox.through,latest)
  saveInbox(tx,c,result)
  return result
}
export function noticeState({preferences:p,events}:Events,config:Notifications){
  const queue=events.map(e=>({id:e.id,question:prompts[e.scenario],choices:suggestions[e.scenario],opensAt:e.opensAt}))
  return {zone:p.zone,start:p.start,end:p.end,weekly:p.weekly,enabled:p.enabled,publicKey:config.push?.publicKey,
    scheduledAt:p.scheduledAt,queue,current:queue[0]}
}
export async function respondConcern(tx:Tx,actor:Actor,op:string,body:Record<string,unknown>,now:number,config:Notifications){
  const c=actor.c
  const result=await advance(tx,c,now,config)
  const {preferences:p,events}=result
  if(op==='noticeSettings'){
    fields(body,'zone start end weekly')
    const zone=validZone(body.zone),start=input(body.start,5),end=input(body.end,5)
    check(minutes(end)-minutes(start)>=N.minimumWindowMinutes,'WINDOW')
    check(typeof body.weekly==='number'&&Number.isInteger(body.weekly)&&body.weekly>=1&&body.weekly<=N.maxPushPerRolling7Days)
    Object.assign(p,{zone,start,end,weekly:body.weekly})
  }else if(op==='pushOn'){
    fields(body,'subscription')
    check(config.push,'PUSH_OFF',503)
    await subscribe(tx,actor,body.subscription,now)
    p.enabled=true
  }else if(op==='pushOff'){
    fields(body,'')
    p.enabled=false
    await unsubscribe(tx,c)
  }else{
    fields(body,op==='answerConcern'?'eventId choice':'eventId')
    const key=uuid(body.eventId),e=events.find(x=>x.id===key)
    check(e&&e.status==='available'&&e.owner===actor.account.id,'CONCERN_CLOSED',409)
    e.resolvedAt=now
    if(op==='answerConcern'){
      const n=body.choice
      check(typeof n==='number'&&Number.isInteger(n)&&n>=1&&n<=4)
      e.choice=n;e.answer=suggestions[e.scenario][n-1];e.status='answered'
      try{e.thanks=config.thank?input(config.thank(e.scenario),120):'ありがとう！「'+e.answer+'」って、すてきだね。'}catch{e.thanks=thanks}
      concernReward(tx,c,e.id,domain(e.scenario))
      issue(tx,await wallet(tx,e.owner),'question/'+e.opensAt,'question',rules.economy.question,now)
      e.rewarded=true
    }else{e.status='dismissed';e.reason='dismissed'}
    storeEvent(tx,e)
    events.splice(events.indexOf(e),1)
    saveInbox(tx,c,result)
    return {thanks:e.thanks,answered:e.status==='answered'}
  }
  storePreferences(tx,p)
  return {updated:true}
}
