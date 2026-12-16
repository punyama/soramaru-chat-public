import {basic,conflict,inventory,jobs,rooms,slots,wardrobe,type Look,type Room} from '../src/catalog.ts'
import {day,rules,type Domain} from '../src/rules.ts'
import {arithmetic} from './assistant.ts'
import {validMessage,type Answer} from '../src/state.ts'
import {check,choice,fields,hash,id,input,uuid,type Tx} from './database.ts'
import {byId,library} from './lessons.ts'
import {chatReward,chooseBook,interact,learnedLessons,nextBook,practiceReward,setSleep,welcome,subjects,type Companion} from './growth.ts'

export type Grant={line:string,owner:string,item:string,source:'order'|'adjustment'|'growth'|'draw',grantedAt:number,revokedAt?:number}
type Practice={id:string,companionId:string,lessonId:string,expiresAt:number,done?:number}
export type Turn={fingerprint:string,domain:Domain,lessonId?:string,done?:number}
export async function refreshRights(tx:Tx,c:Companion){
  const granted=await tx.list<Grant>('entitlement',{owner:c.owner,tag:'active'})
  c.owned=[...new Set([...basic,...granted.filter(g=>g.revokedAt===undefined).map(g=>g.item)])]
  for(const look of [c.look,...Object.values(c.presets)])
    for(const slot of slots)if(look[slot]&&!c.owned.includes(look[slot]!))delete look[slot]
  c.queue=c.queue.filter(b=>c.owned.includes(b))
  if(c.reading&&!c.owned.includes(c.reading))nextBook(c)
}
function authorizeLook(c:Companion,value:unknown){
  fields(value,slots.join(' '))
  const look:Look={}
  for(const slot of slots){
    if(!Object.hasOwn(value,slot))continue
    const key=choice(value[slot],Object.keys(wardrobe))
    check(wardrobe[key].slot===slot,'WRONG_SLOT')
    check(c.owned.includes(key),'UNOWNED',403)
    look[slot]=key
  }
  check(!conflict(look),'INCOMPATIBLE',409)
  return look
}
function topic(message:string):Domain{
  if(/算数|計算|数え|分ける|足し算|\d\s*[-+*/÷×]/.test(message))return 'numbers'
  if(/英語|英文|[a-z]{3,}/i.test(message))return 'english'
  if(/予定|段取り|やること|準備|持ち物|計画|整理/.test(message))return 'organize'
  if(/動物|自然|キリン|ペンギン|犬|猫|パンダ|トラ|ゾウ|コアラ|お花|草木|フラミンゴ/.test(message))return 'nature'
  if(/ありがとう|気持ち|心配|悲し|しんど|寂し|疲れ|不安|大丈夫|ごめん|助け/.test(message))return 'care'
  return 'language'
}
function matchLesson(c:Companion,text:string){
  const terms=learnedLessons(c).reverse()
  const specific=terms.find(l=>text.toLowerCase().includes(l.word.toLowerCase().replace(/[.!?]$/,'')))
  if(specific)return specific
  const animal=text.match(/ペンギン|キリン|パンダ|トラ|ゾウ|コアラ|シマウマ|フラミンゴ/)?.[0]
  if(animal&&/どこ|なに|何|特徴|教えて|知って|覚え|絵本/.test(text)){
    const relevant=terms.filter(l=>l.word.includes(animal))
    return relevant.find(l=>/ごはん|食べ/.test(text)&&/ごはん|葉/.test(l.word))??relevant.at(-1)
  }
  if(/何を覚え|読んだ本|覚えたこと|覚えた言葉|勉強したこと/.test(text))return terms[0]
}
function dialogue(c:Companion,message:string):{domain:Domain,lessonId?:string,answer?:Answer}{
  const text=message.normalize('NFKC'),domain=topic(text),job=jobs[c.job]
  const say=(finalText:string):Answer=>({finalText,emotion:job.gesture})
  if(/死にたい|消えたい|自殺|自傷|殺したい|命を絶|飛び降りたい|今すぐ助けて|刺され|息ができない|診断|処方/.test(text))return {domain}
  if(/今の服|何を着|なにを着|お洋服|花冠|かんむり|リボン|ベレー/.test(text)||
    (c.look.head&&c.look.head!=='straw_hat'&&/帽子|かぶって/.test(text))){
    const items=Object.values(c.look).map(key=>wardrobe[key].name)
    return {domain,answer:say(items.length?'今は「'+items.join('・')+'」を身につけているよ。':'今日はいつもの、ふわふわの姿だよ。')}
  }
  if(/役割|お仕事|職業|得意なこと|何ができる|なにができる/.test(text))
    return {domain,answer:say('今は「'+job.name+'」だよ。'+job.topic+'のこと、いっしょに考えてみよう。')}
  if(/何を読んで|いま読む本|今の本/.test(text))
    return {domain,answer:say(c.reading?'今は「'+inventory[c.reading].name+'」を読んでいるよ。':'いまは読書をひと休みしているよ。')}
  const sum=arithmetic(text.replace(/(?:は|って)?(?:いくつ|なに|何|=|\?)*$/,''))
  if(sum)return {domain:'numbers',answer:say(c.job==='numbers_secretary'?sum.split('\n').reverse().join('\n'):sum)}
  const l=matchLesson(c,text)
  if(l&&(/何|なに|覚え|本|読|教え|知って|どん|って|英語|どういう|\?/.test(text)||text===l.word))
    return {domain:l.primary,lessonId:l.lessonId,answer:say((c.job==='animal_guide'&&l.primary==='nature'?'ミニクイズのヒントだよ。':'')+l.conversation)}
  if(/本で|本から|本を読|単元|覚えた言葉|覚えたこと|学習済み/.test(text))
    return {domain,answer:say('そのお話を読んだ記録はまだ見つからないよ。どんなお話かな？')}
  return {domain}
}
export async function verifyTurn(tx:Tx,c:Companion,turnId:string,conversationId:string,message:string){
  const row=await tx.get<Turn>('turn',c.id+'/'+turnId)
  const fingerprint=await hash(c.id+'/'+conversationId+'/'+message)
  if(row)check(row.fingerprint===fingerprint,'TURN_CONFLICT',409)
  return {row,fingerprint}
}
async function turn(tx:Tx,c:Companion,op:string,body:unknown){
  fields(body,op==='turn'?'turnId conversationId message':'turnId conversationId message reply')
  const turnId=uuid(body.turnId),conversationId=uuid(body.conversationId),message=body.message
  check(validMessage(message))
  const {row,fingerprint}=await verifyTurn(tx,c,turnId,conversationId,message)
  const key=c.id+'/'+turnId,now=c.lastSettledAt
  const expiresAt=now+rules.historyDays*day
  if(op==='turn'){
    const {answer,domain,lessonId}=dialogue(c,message)
    check(!row?.done,'TURN_COMPLETE',409)
    tx.put('turn',key,c.id,{fingerprint,domain,lessonId},{at:now})
    if(!row)tx.put('history',key,c.id,{key,scope:'top',conversationId,turnId,lessonId,user:{role:'user',text:message,at:now}},{at:expiresAt,create:true})
    return {answer}
  }
  check(row,'UNKNOWN_TURN',409)
  if(row.done===undefined){
    const history=await tx.get<{key:string,user:{at:number}}>('history',key)
    check(history&&history.user.at+rules.historyDays*day>now,'HISTORY_CLEARED',409)
    if(body.reply!==undefined){
      const text=input(body.reply,4096)
      tx.put('history',key,c.id,{...history,reply:{role:'assistant',text,at:now}},{at:history.user.at+rules.historyDays*day})
    }
    await chatReward(tx,c,turnId,message,row.domain)
    tx.put('turn',key,c.id,{...row,done:now},{at:now})
    if(row.lessonId)tx.put('reference',key,c.id,{lessonId:row.lessonId,at:now},{at:now,create:true})
  }
  return {completed:true}
}

export async function personal(tx:Tx,c:Companion,op:string,body:Record<string,unknown>,actionId:string){
  const now=c.lastSettledAt,source='action/'+actionId
  switch(op){
    case 'clearHistory':
      fields(body,'')
      tx.clearHistory(c.id)
      tx.put('tombstone','history/'+c.id,c.id,{kind:'history',removedAt:now},{at:now})
      return {cleared:true}
    case 'welcome':{
      fields(body,'')
      const result=welcome(c)
      return {...result,word:result.discovery?byId[result.discovery.lessonId].word:undefined}
    }
    case 'migrate':{
      fields(body,'migrationId hat')
      const migrationId=uuid(body.migrationId)
      check(body.hat==='straw_hat'||body.hat==='none')
      const existing=await tx.get<{companionId:string}>('migration',migrationId)
      check(!existing||existing.companionId===c.id,'MIGRATED_ELSEWHERE',409)
      check(!c.migrationId||c.migrationId===migrationId,'ALREADY_MIGRATED',409)
      if(!existing){
        if(body.hat==='straw_hat'&&!c.look.head&&c.owned.includes('straw_hat'))c.look.head='straw_hat'
        c.migrationId=migrationId
        tx.put('migration',migrationId,c.id,{companionId:c.id,status:'completed',at:now},{at:now,create:true})
      }
      return {migrated:true}
    }
    case 'outfit':
      fields(body,'look')
      c.look=authorizeLook(c,body.look)
      return {worn:true}
    case 'preset':{
      fields(body,'slot look')
      const k=choice(body.slot,Array.from({length:rules.outfits},(_,i)=>String(i+1)))
      if(body.look===null)delete c.presets[k]
      else c.presets[k]=authorizeLook(c,body.look)
      return {saved:true}
    }
    case 'room':
      fields(body,'room')
      c.room=choice(body.room,Object.keys(rooms)) as Room
      return {saved:true}
    case 'gift':{
      fields(body,'item')
      const item=choice(body.item,['flower','onigiri',...Object.keys(wardrobe)])
      if(Object.hasOwn(wardrobe,item)){
        check(c.owned.includes(item),'UNOWNED',403)
        // 従来の帽子のショートカットだけは贈呈と同時にかぶせる。衣装の確定はoutfitから行う。
        if(item==='straw_hat')c.look=authorizeLook(c,{...c.look,head:item})
      }
      interact(tx,c,source,['flower','onigiri','straw_hat'].includes(item))
      return {gift:item}
    }
    case 'reading':
      fields(body,'book mode')
      chooseBook(c,body.book,body.mode)
      if(body.mode==='read'||body.mode==='queue')interact(tx,c,source,false)
      return {book:c.reading}
    case 'job':{
      fields(body,'job')
      const key=choice(body.job,Object.keys(jobs))
      check(Object.hasOwn(c.mastery,key),'LOCKED',403)
      c.job=key
      return {job:key}
    }
    case 'sleep':fields(body,'on');setSleep(c,body.on);return {sleep:body.on}
    case 'turn':case 'talked':return turn(tx,c,op,body)
    case 'practiceStart':{
      fields(body,'lessonId')
      const lessonId=choice(body.lessonId,Object.keys(byId)),lesson=byId[lessonId]
      check(c.learned[lesson.equivalenceKey]&&c.owned.includes(lesson.book),'LOCKED',403)
      const occurrence:Practice={id:id(),companionId:c.id,lessonId,expiresAt:now+day}
      tx.put('practice',occurrence.id,c.id,occurrence,{at:occurrence.expiresAt,create:true})
      return {practiceOccurrenceId:occurrence.id,question:lesson.practice}
    }
    case 'practiceDone':{
      fields(body,'practiceOccurrenceId answer')
      const entry=await tx.need<Practice>('practice',uuid(body.practiceOccurrenceId))
      check(entry.companionId===c.id,'NOT_FOUND',404)
      check(entry.done===undefined&&entry.expiresAt>now,'PRACTICE_CLOSED',409)
      const lesson=byId[entry.lessonId],answer=input(body.answer,rules.maxAnswerLength)
      check(c.owned.includes(lesson.book),'UNOWNED',403)
      entry.done=now
      tx.put('practice',entry.id,c.id,entry,{at:entry.expiresAt})
      practiceReward(tx,c,entry.id,lesson.primary)
      const normalized=(s:string)=>s.normalize('NFKC').trim().toLowerCase().replace(/[.!?。]$/,'')
      const feedback=lesson.answer?(normalized(answer)===normalized(lesson.answer)?'ぴったりだね！':
        'いっしょに確かめよう。答えの例は「'+lesson.answer+'」だよ。'):'いっしょに練習できたね。'+lesson.detail
      return {feedback}
    }
    default:check(false,'NOT_FOUND',404)
  }
}
export async function knowledge(tx:Tx,c:Companion){
  const references=await tx.list<{lessonId:string,at:number}>('reference',{owner:c.id})
  const referenced=new Map(references.map(r=>[r.lessonId,r.at]))
  return learnedLessons(c).map(l=>({...l,at:c.learned[l.equivalenceKey].at,referenced:referenced.get(l.lessonId)}))
}
export function ownState(c:Companion){
  // 公開する項目を列挙し、新しい非公開データを加えてもレスポンスへ混ぜない。
  const {id,version,rulesVersion,createdAt,lastSettledAt,lastOwnerInteractionAt,remindersOn,sleepSince,bond,mood,xp,practice,mastery,
    job,remainingMs,activeMs,observeMs,reading,queue,pages,recent,look,presets,room,owned,absence,learned,migrationId,visit}=c
  const shelf=Object.fromEntries(Object.keys(library).map(book=>{
    const current=library[book][c.pages[book]?.index??0]
    return [book,{length:library[book].length,word:c.owned.includes(book)?current?.word:undefined}]
  }))
  const last=learnedLessons(c).at(-1)
  return {id,version,rulesVersion,createdAt,lastSettledAt,lastOwnerInteractionAt,remindersOn,sleepSince,bond,mood,xp,practice,mastery,
    job,remainingMs,activeMs,observeMs,reading,queue,pages,recent,look,presets,room,owned,subjects:subjects(c),latestWord:last?.word,learnedCount:Object.keys(learned).length,shelf,visiting:!!visit,loss:absence.loss,migrated:!!migrationId}
}
