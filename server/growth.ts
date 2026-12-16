import {basic,books,jobs,professions,qualifies,type Look,type Room} from '../src/catalog.ts'
import {day,hour,minute,labels,rules,totals,ability,pointsFor,abilityKeys,jstDay,type Ability,type Domain,type Scores} from '../src/rules.ts'
import {check,choice,hash,id,type Tx} from './database.ts'
import {byId,library,type Lesson} from './lessons.ts'

const {bond:B,learning:L,growth:G,concerns:C}=rules
const budget=L.offlineBudgetHours*hour
type RewardKind='read'|'review'|'observe'|'practice'|'mastery'|'chat'|'concern'|'bond'|'loss'
type Delta=Partial<Record<Domain|'bond'|'mastery',number>>
export type Entry={kind:RewardKind,reason:string,delta:Delta,occurredAt:number,settledAt:number,rulesVersion:string}
interface Stamp {kind:RewardKind,at:number,ref?:string,count:number}
interface Page {index:number,ms:number,cycle:number}
interface Episode {start:number,base:number,loss:number,tears:boolean,excludedMs:number}
function traits(){
  const random=crypto.getRandomValues(new Uint8Array(abilityKeys.length))
  return Object.fromEntries(abilityKeys.map((key,i)=>[key,random[i]&31])) as Record<Ability,number>
}
export interface Companion {
  traits:Record<Ability,number>
  id:string,owner:string,previousOwner?:string,version:number,rulesVersion:string,createdAt:number,lastSettledAt:number,lastOwnerInteractionAt:number,
  remindersOn:boolean,sleepSince?:number,visit?:{id:string,until:number},absence:Episode,bond:number,archivedAt?:number,
  mood:'calm'|'happy'|'thinking'|'lonely',xp:Scores,practice:Scores,mastery:Record<string,number>,job:string,
  remainingMs:number,activeMs:number,observeMs:number,reading?:string,queue:string[],pages:Record<string,Page>,
  learned:Record<string,{lessonId:string,at:number}>,discovery?:{count:number,lessonId:string},stamps:Stamp[],recent:Entry[],
  look:Look,presets:Record<string,Look>,room:Room,owned:string[],migrationId?:string
}
function episode(start:number,base:number):Episode{return {start,base,loss:0,tears:false,excludedMs:0}}
export function createCompanion(owner:string,now:number):Companion{
  return {id:id(),owner,traits:traits(),version:1,rulesVersion:rules.rulesVersion,createdAt:now,lastSettledAt:now,lastOwnerInteractionAt:now,
    remindersOn:true,absence:episode(now,B.initial),bond:B.initial,mood:'calm',xp:totals(),practice:totals(),mastery:{beginner:0},job:'beginner',
    remainingMs:budget,activeMs:0,observeMs:0,queue:[],pages:{},learned:{},stamps:[],recent:[],look:{},presets:{},room:'sunny',owned:[...basic]}
}
export function save(tx:Tx,c:Companion,create=false){
  tx.put('companion',c.id,c.owner,c,{at:c.lastSettledAt,tag:c.archivedAt===undefined?'active':'archived',create})
}
export function subjects(c:Companion){
  const counts=totals()
  for(const l of learnedLessons(c))counts[ability(l.primary)]++
  return counts
}
function unlock(c:Companion){
  const units=subjects(c)
  for(const [key,job] of Object.entries(professions))
    if(c.mastery[key]===undefined&&qualifies(job,c.xp,c.practice,units[job.subject!]))c.mastery[key]=0
}
function count(c:Companion,kind:RewardKind,at:number,ref?:string){
  const daily=['practice','review','bond'].includes(kind)
  return c.stamps.reduce((n,s)=>n+(s.kind===kind&&(daily?jstDay(s.at)===jstDay(at):s.at>at-day)&&s.at<=at&&(ref===undefined||ref===s.ref)?s.count:0),0)
}
// 発生時刻の規則を記録し、後の改訂で過去の報酬を作り直さない。
function record(tx:Tx,c:Companion,source:string,kind:RewardKind,reason:string,delta:Delta,occurredAt:number,settledAt:number,ref?:string){
  for(const [key,n] of Object.entries(delta)){
    if(key==='bond'){c.bond+=n;continue}
    if(key==='mastery'){c.mastery[c.job]+=n;continue}
    const d=key as Domain
    delta[d]=Math.min(n,G.maxDomainXP-pointsFor(c.xp,ability(d)))
    c.xp[d]+=delta[d]
  }
  const entry:Entry={kind,reason,delta,occurredAt,settledAt,rulesVersion:c.rulesVersion}
  tx.put('reward',c.id+':'+source+':'+kind,c.owner,{...entry,source,companionId:c.id},{tag:kind,at:occurredAt,create:true})
  c.recent.push(entry)
  c.recent.sort((a,b)=>a.occurredAt-b.occurredAt)
  c.recent=c.recent.slice(-36)
  if(!['read','observe','loss'].includes(kind))
    c.stamps.push({kind,at:occurredAt,ref,count:kind==='bond'?delta.bond!:1})
  unlock(c)
}

function startBook(c:Companion,book:string){
  const page=c.pages[book]
  if(!page||page.index>=library[book].length)c.pages[book]={index:0,ms:0,cycle:(page?.cycle??0)+1}
  c.reading=book
}
export function nextBook(c:Companion){
  const book=c.queue.shift()
  if(book)startBook(c,book)
  else delete c.reading
}
export function chooseBook(c:Companion,key:unknown,mode:unknown){
  const book=choice(key,Object.keys(books))
  check(c.owned.includes(book),'UNOWNED',403)
  if(mode==='queue'){
    check(c.queue.length<L.maxQueuedBooks,'QUEUE_FULL',409)
    check(!c.queue.includes(book)&&book!==c.reading,'ALREADY_READING',409)
    c.queue.push(book)
  }else if(mode==='read'){
    check(c.reading!==book,'ALREADY_READING',409)
    c.queue=c.queue.filter(b=>b!==book)
    startBook(c,book)
  }else if(mode==='remove'){
    check(c.queue.includes(book),'NOT_QUEUED')
    c.queue=c.queue.filter(b=>b!==book)
  }else{
    check(mode==='pause'&&c.reading===book)
    nextBook(c)
  }
}
function finish(tx:Tx,c:Companion,lesson:Lesson,page:Page,at:number,now:number){
  const {primary,secondary,book,equivalenceKey,lessonId}=lesson
  if(!c.learned[equivalenceKey]){
    c.learned[equivalenceKey]={lessonId,at}
    c.discovery={count:(c.discovery?.count??0)+1,lessonId:c.discovery?.lessonId??lessonId}
    record(tx,c,'learn/'+equivalenceKey,'read',lesson.word+' を覚えた',
      {[primary]:L.firstCompletionPrimaryXP,[secondary]:L.firstCompletionSecondaryXP},at,now)
  }else if(count(c,'review',at,book)<L.maxReviewRewardsPerBookPerDay){
    record(tx,c,'review/'+lessonId+'/'+page.cycle,'review',lesson.word+' を読み返した',{[primary]:L.reviewPrimaryXP},at,now,book)
  }
  page.index++;page.ms=0
  if(page.index===library[book].length)nextBook(c)
}
// 0.95 + 0.10×値/31。単元ごとに必要実時間を一度だけミリ秒へ切り上げる。
export function durationMs(c:Companion,lesson:Lesson){
  return Math.ceil(lesson.minutes*minute*620/(589+2*c.traits[ability(lesson.primary)]))
}
function study(tx:Tx,c:Companion,now:number){
  let at=c.lastSettledAt
  const end=at+Math.min(c.remainingMs,now-at)
  c.remainingMs-=end-at
  c.activeMs+=end-at
  while(at<end){
    if(c.reading){
      const page=c.pages[c.reading],lesson=library[c.reading][page.index]
      const duration=durationMs(c,lesson),step=Math.min(end-at,duration-page.ms)
      page.ms+=step;at+=step
      if(page.ms===duration)finish(tx,c,lesson,page,at,now)
    }else{
      const duration=L.observationIntervalMinutes*minute,step=Math.min(end-at,duration-c.observeMs)
      c.observeMs+=step;at+=step
      if(c.observeMs===duration){
        record(tx,c,'observe/'+at,'observe','お部屋を観察した',{nature:L.observationNatureXP},at,now)
        c.observeMs=0
      }
    }
  }
}
function elapsed(c:Companion,now:number){return Math.max(0,now-c.absence.start-c.absence.excludedMs)}
function absence(tx:Tx,c:Companion,now:number){
  const a=c.absence,duration=elapsed(c,now)
  const blocks=Math.max(0,Math.floor((duration/hour-B.absenceGraceHours)/B.decayIntervalHours))
  const loss=Math.min(B.maxLossPerAbsence,Math.max(0,a.base-B.absenceFloor),blocks*B.decayPerInterval)
  while(a.loss<loss){
    const step=Math.min(loss-a.loss,B.decayPerInterval)
    a.loss+=step
    const at=a.start+a.excludedMs+hour*(B.absenceGraceHours+Math.ceil(a.loss/B.decayPerInterval)*B.decayIntervalHours)
    record(tx,c,'absence/'+a.start+'/'+a.loss,'loss','お留守番',{bond:-step},at,now)
  }
  if(duration>B.lonelyAfterHours*hour)c.mood='lonely'
  else if(c.reading)c.mood='thinking'
  else if(now-c.lastOwnerInteractionAt>minute)c.mood='calm'
}
export function migrateGrowth(tx:Tx,c:Companion,now:number){
  if(!c.traits){
    // 初回の変換と同じトランザクションで、旧版の育成データだけを保全する。
    tx.put('migration','growth-v1/'+c.id,c.id,{from:c.rulesVersion,to:rules.rulesVersion,at:now,before:c},{at:now,create:true})
    const visitStart=c.visit?c.visit.until-rules.social.visitDurationHours*hour:Infinity
    const stoppedFrom=Math.max(c.absence.start,Math.min(c.sleepSince??Infinity,visitStart))
    c.absence.excludedMs=Math.max(c.absence.excludedMs,c.lastSettledAt-stoppedFrom)
    c.traits=traits()
    for(const [key,page] of Object.entries(c.pages)){
      const lesson=library[key]?.[page.index]
      if(lesson)page.ms=Math.floor(page.ms*durationMs(c,lesson)/(lesson.minutes*minute))
    }
    c.rulesVersion=rules.rulesVersion
    unlock(c)
  }
}
// 失効・停止の操作は、変更前の権利で境界時刻まで精算してから適用する。
export function settle(tx:Tx,c:Companion,now:number){
  check(c.archivedAt===undefined,'ARCHIVED',409)
  migrateGrowth(tx,c,now)
  if(now<c.lastSettledAt){
    tx.put('audit',id(),c.owner,{type:'clock_reversed',at:now,last:c.lastSettledAt},{at:now})
    return
  }
  // 各精算区間で休止と訪問の和集合を一度だけ除く。訪問中も読書は続く。
  if(c.sleepSince!==undefined)c.absence.excludedMs+=now-c.lastSettledAt
  else{
    study(tx,c,now)
    if(c.visit)c.absence.excludedMs+=Math.max(0,Math.min(now,c.visit.until)-c.lastSettledAt)
  }
  if(c.visit&&now>=c.visit.until)delete c.visit
  if(c.sleepSince===undefined&&!c.visit)absence(tx,c,now)
  c.lastSettledAt=now
  c.stamps=c.stamps.filter(s=>s.at>now-day)
}
export function setSleep(c:Companion,on:unknown){
  check(typeof on==='boolean'&&on!==(c.sleepSince!==undefined),'SLEEP_UNCHANGED',409)
  if(on)c.sleepSince=c.lastSettledAt
  else delete c.sleepSince
  c.mood='calm'
}
export function endVisit(c:Companion,visitId:string){
  if(c.visit?.id!==visitId)return
  delete c.visit
}
export function welcome(c:Companion){
  const tears=c.sleepSince===undefined&&!c.visit&&!c.absence.tears&&elapsed(c,c.lastSettledAt)>=B.tearAfterHours*hour
  if(tears)c.absence.tears=true
  const discovery=c.discovery
  delete c.discovery
  return {tears,discovery}
}
export function interact(tx:Tx,c:Companion,source:string,gain:boolean,amount:number=B.eligibleInteractionGain){
  const now=c.lastSettledAt
  if(gain){
    const plus=Math.min(amount,B.maximum-c.bond,B.maxGainPerDay-count(c,'bond',now))
    if(plus>0)record(tx,c,source,'bond','一緒に過ごした',{bond:plus},now,now)
  }
  c.lastOwnerInteractionAt=now
  if(c.sleepSince===undefined)c.remainingMs=budget
  c.absence=episode(now,c.bond)
  c.mood='happy'
}
export async function chatReward(tx:Tx,c:Companion,turnId:string,message:string,domain:Domain){
  const now=c.lastSettledAt,ref=await hash(c.id+message.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,''))
  const unique=!count(c,'chat',now,ref),source='chat/'+turnId
  if(unique&&count(c,'chat',now)<G.maxRewardedChatTurnsPerRolling24Hours)
    record(tx,c,source,'chat',labels[domain]+'のお話',{[domain]:G.chatPrimaryXP},now,now,ref)
  if(unique)interact(tx,c,source,true)
}
export function practiceReward(tx:Tx,c:Companion,occurrence:string,d:Domain){
  const now=c.lastSettledAt,source='practice/'+occurrence
  if(count(c,'practice',now,ability(d))<G.maxRewardedPracticesPerAbilityPerDay){
    c.practice[d]++
    record(tx,c,source,'practice',labels[d]+'を練習した',{[d]:G.practiceXP},now,now,ability(d))
    if(jobs[c.job].practice[jobs[c.job].subject?ability(d):d]&&c.mastery[c.job]<G.maxJobMastery&&count(c,'mastery',now)<G.maxMasteryGainPerRolling24Hours)
      record(tx,c,source,'mastery',jobs[c.job].name+'の経験',{mastery:G.masteryPerPractice},now,now,c.job)
  }
  interact(tx,c,source,true)
}
export function concernReward(tx:Tx,c:Companion,concernId:string,d:Domain){
  const now=c.lastSettledAt,source='concern/'+concernId
  record(tx,c,source,'concern','相談にこたえた',{[d]:C.answerXP},now,now)
  interact(tx,c,source,true,C.answerBond)
}
export function learnedLessons(c:Companion){return Object.values(c.learned).map(x=>byId[x.lessonId])}
