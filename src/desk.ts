import {card,date,field,node,note,row,select,text,title,type Panels} from './panels.ts'
import {jobs,type Skill} from './catalog.ts'
import type {Memo,MemoKind} from '../server/assistant.ts'
import {rules} from './rules.ts'

const kinds={memory:'私だけの記憶',task:'やること',reminder:'リマインド'}
const samples:Record<Skill,[string,string]>={
  words:['伝えたいこと','お手伝いありがとう'],nature:['気になる動物','キリン'],numbers:['計算する式','12 ÷ 3'],
  english:['好きなものを英語で','apples'],listen:['伝えたい気持ち','待たせてしまったね'],plan:['やる順に1行ずつ','遠足の準備\nお昼の用意'],
  email:['英文メールの用件','meeting'],table:['作業名・件数・1件の分数を1行ずつ','読書 3 10\n掃除 2 15'],schedule:['予定と所要時間（分）を1行ずつ','朝ごはん 20\n読書 15']
}
export function help(p:Panels){
  const job=jobs[p.c.job],skill=job.skill
  p.screen('いっしょに考える')
  p.main.append(title(job.name),text(job.topic+'。'+job.style+'よ。'))
  if(!skill){
    p.main.append(card(text('本を読んで練習すると、いろいろな役割を選べるようになるよ。いつものお話やメモは今から使えるよ。'),
      row(p.button('役割と条件',p.roles),p.button('私のノート',()=>notebook(p),'primary'))))
    return
  }
  const [label,sample]=samples[skill]
  const entry=skill==='email'?select(label,{meeting:'会議の相談',travel:'旅行の相談'}):field(label,sample,600,skill!=='numbers'&&skill!=='english')
  const tone=select('相手との距離',{friendly:'親しい相手',formal:'丁寧な表現'})
  const start=field('始める時刻','09:00')
  start.control.setAttribute('type','time')
  const output=node('div','')
  p.main.append(card(entry.el,skill==='schedule'&&start.el,['words','listen','email'].includes(skill)&&tone.el,
    p.button('案をつくる',async()=>{
      const r=await p.life.act('help',{text:entry.control.value,start:start.control.value,tone:tone.control.value})
      const proposal=field('編集できる下書き',String(r.proposal),800,true)
      proposal.control.classList.add('proposal')
      output.replaceChildren(card(proposal.el,note('内容を見直してから使ってね。外部への送信はしません。'),
        row(p.button('ノートに残す',()=>edit(p,'task',undefined,proposal.control.value)),
          p.button('予定を作る',()=>edit(p,'reminder',undefined,proposal.control.value),'primary'))))
      output.scrollIntoView({block:'nearest'})
    },'primary')),output)
  p.main.append(p.button('別の役割にする',p.roles))
}
export async function notebook(p:Panels){
  const active=p.screen('私のノート')
  const notes=(await p.life.act('notebook')).notes as Memo[]
  if(!active())return
  p.main.append(note('ここに書いたことは、本人だけが見られます。会話から自動で保存しません。'),
    row(...(Object.keys(kinds) as MemoKind[]).map(k=>p.button('＋ '+kinds[k],()=>edit(p,k)))),
    card(title('アプリ内リマインド'),text(p.c.remindersOn?'予定の時刻になると、お部屋でお知らせします。':'お知らせを休んでいます。予定は残っています。'),
      p.button(p.c.remindersOn?'お知らせを休む':'お知らせを再開',async()=>{await p.life.act('reminderMode',{enabled:!p.c.remindersOn});await notebook(p)})))
  for(const m of notes.toSorted((a,b)=>Number(b.active)-Number(a.active)||(a.at??Infinity)-(b.at??Infinity)||b.updatedAt-a.updatedAt)){
    const due=m.active&&m.at&&m.at<=p.life.now&&p.c.remindersOn
    p.main.append(card(title((due?'時間です　':'')+kinds[m.kind]+(!m.active?'（停止中）':'')),text(m.content),note(m.at?m.local!.replace('T',' ')+'　'+m.zone:'本人入力　'+date(m.updatedAt)),
      row(p.button('変更',()=>edit(p,m.kind,m)),m.active&&p.button('停止',()=>review(p,m.kind,m,m.content,m.local,m.zone,false)),
        p.button('削除',()=>{
          p.screen('削除の確認',()=>notebook(p))
          p.main.append(card(title(kinds[m.kind]),text(m.content),p.button('この記録を削除する',async()=>{
            await p.life.act('forget',{key:m.id,kind:m.kind});await notebook(p)
          },'warn')))
        },'warn')),m.kind==='memory'&&m.active&&p.button('この子と振り返る',()=>p.reply('覚えておいてくれた言葉だね。\n「'+m.content+'」'))))
  }
}
function edit(p:Panels,kind:MemoKind,m?:Memo,draft?:string){
  p.screen(kinds[kind],()=>notebook(p))
  const value=field('内容',draft??m?.content??'',800,true),time=field('日時'),zone=field('タイムゾーン',m?.zone??rules.notifications.zone,64)
  time.control.setAttribute('type','datetime-local')
  time.control.value=m?.local??''
  p.main.append(card(value.el,kind==='reminder'&&time.el,kind==='reminder'&&zone.el,
    note('この画面ではまだ保存しません。'),
    p.button('保存内容を確認',()=>review(p,kind,m,value.control.value,time.control.value,zone.control.value,true),'primary')))
}
async function review(p:Panels,kind:MemoKind,m:Memo|undefined,content:string,local?:string,zone?:string,active=true){
  const data={kind,key:m?.id,content,active,...(kind==='reminder'?{local,zone}:{})}
  const {proof,proposal}=await p.life.act('memo',data)
  if(!p.dialog.open)return
  const result=proposal as Memo
  const back=()=>edit(p,kind,result.local?{...m,...result,id:m?.id} as Memo:m,content)
  p.screen('保存内容の確認',back)
  p.main.append(card(title(kinds[kind]),text(result.content),!!result.at&&text(result.local!.replace('T',' ')+'　'+result.zone),
    note('この子の持ち主だけが確認できます。'),row(p.button('書き直す',back),p.button(active?'確定して保存':'停止する',async()=>{
      await p.life.act('memo',{...data,proof});await notebook(p);p.status(active?'保存しました。':'停止しました。')
    },'primary'))))
}
