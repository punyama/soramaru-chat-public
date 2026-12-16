import {jobs} from '../src/catalog.ts'
import {minute} from '../src/rules.ts'
import {check,choice,fields,hash,id,input,uuid,type Tx} from './database.ts'
import {learnedLessons,type Companion} from './growth.ts'
import {minutes,validZone,when} from './time.ts'

export type MemoKind='memory'|'task'|'reminder'
export type Memo={id:string,kind:MemoKind,companionId:string,content:string,createdAt:number,updatedAt:number,
  source:'input',active:boolean,at?:number,zone?:string,local?:string}
type Confirmation={target:string,companionId:string,digest:string,expiresAt:number}
export async function confirm(tx:Tx,c:Companion,target:string,content:object,proof?:unknown){
  const now=c.lastSettledAt,digest=await hash(c.id+'/'+target+'/'+JSON.stringify(content))
  if(proof===undefined){
    const key=id(),expiresAt=now+10*minute
    tx.put('confirmation',key,c.id,{key,target,companionId:c.id,digest,expiresAt},{at:expiresAt,create:true})
    return key
  }
  const key=uuid(proof),row=await tx.get<Confirmation>('confirmation',key)
  check(row&&row.companionId===c.id&&row.target===target&&row.digest===digest&&row.expiresAt>now,'REVIEW_AGAIN',409)
  tx.remove('confirmation',key)
}

function decimal(n:bigint,denominator:bigint){
  const negative=(n<0n)!==(denominator<0n)
  if(n<0n)n=-n
  if(denominator<0n)denominator=-denominator
  let result=String(n/denominator),remainder=n%denominator
  for(let i=0;remainder&&i<8;i++){
    remainder*=10n
    result+=(i===0?'.':'')+String(remainder/denominator)
    remainder%=denominator
  }
  if(remainder)return '約'+Number((Number(n)/Number(denominator)*(negative?-1:1)).toPrecision(8))
  return negative&&n?'-'+result:result
}
export function arithmetic(text:string){
  const match=/^(-?\d{1,7}(?:\.\d{1,3})?)\s*([+\-−*/×÷])\s*(-?\d{1,7}(?:\.\d{1,3})?)$/.exec(text.normalize('NFKC').trim())
  if(!match)return
  const [,first,op,second]=match,a=Number(first),b=Number(second)
  const A=BigInt(Math.round(a*1000)),B=BigInt(Math.round(b*1000))
  let result:string,how:string
  if(op==='+'){result=decimal(A+B,1000n);how='二つを合わせる'}
  else if(op==='-'||op==='−'){result=decimal(A-B,1000n);how='初めの数から引く'}
  else if(op==='×'||op==='*'){result=decimal(A*B,1000000n);how='一つぶんの数に個数をかける'}
  else {
    if(!b)return '0で割ることはできないよ。'
    result=decimal(A,B);how='同じ大きさに分ける'
  }
  return how+'計算だよ。\n'+a+' '+op+' '+b+' ＝ '+result
}
const list=(s:string)=>s.split(/[\n、]/).map(x=>x.trim()).filter(Boolean)
const time=(n:number)=>(n>=1440?'翌日 ':'')+String(Math.floor(n/60)%24).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
function table(s:string){
  const rows=s.normalize('NFKC').split('\n').map(line=>{
    const m=/^(.{1,40}?)[,\s]+(\d{1,5})[,\s]+(\d{1,5})$/.exec(line.trim())
    check(m,'TABLE')
    const [,name,n,each]=m
    return {name,n:Number(n),each:Number(each),sum:Number(n)*Number(each)}
  })
  check(rows.length<=20,'TABLE')
  const sorted=rows.toSorted((a,b)=>b.sum-a.sum)
  const total=rows.reduce((n,r)=>n+r.sum,0)
  return ['合計　'+total+' 分（'+Math.floor(total/60)+'時間'+total%60+'分）',
    ...rows.map(r=>r.name+'　'+r.n+'件 × '+r.each+'分 ＝ '+r.sum+'分'),
    rows.length>1?'最長と最短の差　'+sorted[0].name+' と '+sorted.at(-1)!.name+' で '+(sorted[0].sum-sorted.at(-1)!.sum)+'分':''].join('\n')
}
function schedule(s:string,start:unknown){
  let at=minutes(start)
  const rows=list(s.normalize('NFKC'))
  check(rows.length>0&&rows.length<=20,'SCHEDULE')
  return rows.map(line=>{
    const m=/^(.+?)[,\s]+(\d{1,3})分?$/.exec(line)
    check(m&&Number(m[2])>0,'SCHEDULE')
    const end=at+Number(m[2])
    check(end<2880,'SCHEDULE')
    const result=time(at)+'〜'+time(end)+'　'+m[1]
    at=end
    return result
  }).join('\n')
}
function practical(c:Companion,body:unknown){
  fields(body,'text start tone')
  const skill=jobs[c.job].skill
  check(skill,'LOCKED',403)
  const s=input(body.text,600)
  const polite=body.tone==='formal'
  switch(skill){
    case 'words':{
      const rewrite=s.replace(/ごめんね?/g,polite?'申し訳ありません':'ごめんなさい')
        .replace(/ありがとう(ございます)?/g,polite?'ありがとうございます':'助かったよ').replace(/お願い(します)?/g,polite?'お願いできますか':'お願いしてもいいかな')
      return '言い換えの案\n'+(rewrite===s?(polite?'お伝えしたいのは「'+s+'」ということです。':'ねえ、'+s+'って思ったんだ。'):rewrite)+
        '\n\n短い手紙\n'+(polite?'お元気ですか。':'こんにちは。')+'\n'+s+'\n'+(polite?'またお話しできたらうれしいです。':'またね。')+'\n\nことば遊び　「'+Array.from(s)[0]+'」で始まる言葉を三つ探そう。'
    }
    case 'nature':{
      const lessons=learnedLessons(c).filter(l=>l.primary==='nature')
      const first=lessons.find(l=>l.word.includes(s))??lessons.at(-1)
      if(!first)return '動物の絵本で一緒に読んだことからクイズを作るよ。'
      const other=lessons.find(l=>l.word.split('の')[0]!==first.word.split('の')[0])
      return first.word+'　'+first.detail+(other?'\n'+other.word+'　'+other.detail:'')+'\n\nどの動物のことかな？\n'+first.detail+'\nヒント　'+first.example+'\n答え　'+first.word.split('の')[0]
    }
    case 'numbers':{
      const answer=arithmetic(s)
      check(answer,'EXPRESSION')
      return answer
    }
    case 'english':{
      const known=learnedLessons(c).filter(l=>l.primary==='english').find(l=>l.word.toLowerCase().includes(s.toLowerCase())||l.example.includes(s))
      if(known)return known.conversation+'\n練習　'+known.practice
      check(/^[a-z][a-z ,'-]{0,59}$/i.test(s),'ENGLISH')
      return '好きなものの話\nI like '+s+'. （'+s+' が好きです）\nもっと強く言うなら I love '+s+'.\n会話の練習　Do you like '+s+'?\nYes, I do. / No, I don’t.'
    }
    case 'listen':
      return 'いま気になっているのは「'+s+'」なんだね。何がいちばん心に残ったかな？\n\nお礼の案\n'+s+'。'+(polite?'お心遣い、ありがとうございます。':'気にかけてくれてありがとう。')+
        '\n\n謝りたいときの案\n'+s+'。'+(polite?'申し訳ありません。次は先に相談します。':'ごめんね。次は先に相談するね。')
    case 'plan':{
      const tasks=list(s)
      check(tasks.length>0&&tasks.length<=20)
      const pack=/旅行|外出|遠足/.test(s)?'行き先・切符・水筒・充電器':/会議|打ち合わせ/.test(s)?'議題・参加者・資料・筆記用具':'使う道具・メモ・時間の余裕'
      return '用意するもの　'+pack+'\n'+tasks.map((k,i)=>(i+1)+'. '+k+'　準備 → 実行 → 確認').join('\n')
    }
    case 'email':{
      const topic=choice(s,['meeting','travel'])
      const meeting=topic==='meeting',activity=meeting?'our next meeting':'the trip'
      return 'Subject: '+(meeting?'Meeting arrangements':'Travel plans')+'\n'+(polite?'Dear [Name],':'Hi [Name],')+'\n'+
        (polite?'Would you be able to confirm the details of '+activity+'?':'Can we check the plans for '+activity+'?')+
        '\n'+(polite?'Thank you for your time.\nBest regards,':'Thanks!')+'\n[Your name]\n\n'+(polite?'丁寧に確認を依頼する表現':'親しい相手と一緒に確認する表現')+
        '\n準備　'+(meeting?'候補日時・参加者・議題・資料':'出発日時・行き先・予約番号・持ち物')
    }
    case 'table':return table(s)
    case 'schedule':return schedule(s,body.start)
  }
}
export async function notebook(tx:Tx,c:Companion){
  const kinds=['memory','task','reminder'] as const
  const result:Memo[]=[]
  for(const kind of kinds)result.push(...await tx.list<Memo>(kind,{owner:c.id}))
  return result
}
export async function assistant(tx:Tx,c:Companion,op:string,body:Record<string,unknown>){
  if(op==='help')return {proposal:practical(c,body)}
  if(op==='reminderMode'){
    fields(body,'enabled')
    check(typeof body.enabled==='boolean')
    c.remindersOn=body.enabled
    return {enabled:body.enabled}
  }
  const kind=choice(body.kind,['memory','task','reminder'] as const),now=c.lastSettledAt
  const old=body.key===undefined?undefined:await tx.need<Memo>(kind,uuid(body.key))
  check(!old||old.companionId===c.id,'NOT_FOUND',404)
  if(op==='forget'){
    fields(body,'kind key')
    check(old)
    tx.remove(kind,old.id)
    tx.put('tombstone',old.id,c.id,{kind,id:old.id,removedAt:now},{at:now})
    return {deleted:true}
  }
  fields(body,'kind key content active local zone proof')
  const content=input(body.content,800)
  const active=body.active??true
  check(typeof active==='boolean')
  const timing=kind==='reminder'?(old&&!active?{at:old.at,local:old.local,zone:old.zone}:when(body.local,validZone(body.zone),now)):{}
  const proposal={kind,key:old?.id,content,active,...timing}
  const proof=await confirm(tx,c,op,{...proposal,previous:old},body.proof)
  if(proof)return {proposal,proof}
  if(!old)check((await tx.list(kind,{owner:c.id,limit:40})).length<40,'MAX_NOTES')
  const entry:Memo={id:old?.id??id(),kind,content,active,companionId:c.id,source:'input',createdAt:old?.createdAt??now,updatedAt:now,...timing}
  tx.put(kind,entry.id,c.id,entry,{tag:active?'active':'off',at:entry.at??now,create:!old})
  return {saved:true}
}
