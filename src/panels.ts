import {prepare} from './offline.ts'
import {ads} from './ads.ts'
import {points,shop} from './shop.ts'
import {lottery} from './draw.ts'
import {social,account} from './social.ts'
import type {Query} from './life.ts'
import {concern,settings as notificationSettings} from './notifications.ts'
import {help,notebook} from './desk.ts'
import {basic,books,conflict,jobs,professions,rooms,slotNames,slots,wardrobe,type Look,type Slot} from './catalog.ts'
import {abilities,abilityKeys,stars,pointsFor,labels,minute,rules,type Ability,type Domain} from './rules.ts'
import {Life,explain} from './life.ts'
import type {Motion} from './pose.ts'
import type {Stage} from './stage.ts'
import type {knowledge} from '../server/companion.ts'

const {bond,learning,growth}=rules

export type Action=()=>unknown
type Content=Node|string|false|undefined
export function node<K extends keyof HTMLElementTagNameMap>(tag:K,css:string,...content:Content[]){
  const el=document.createElement(tag)
  el.className=css
  for(const part of content)if(part!==undefined&&part!==false)el.append(part)
  return el
}
export const text=(value:string)=>node('p','',value)
export const note=(value:string)=>node('small','detail',value)
export const title=(value:string)=>node('h3','',value)
export const row=(...items:Content[])=>node('div','options',...items)
export const card=(...items:Content[])=>node('section','block',...items)
export const find=<T extends HTMLElement=HTMLElement>(key:string)=>document.getElementById(key) as T
export function field(label:string,value='',max=160,multi=false){
  const control=multi?node('textarea',''):node('input','')
  control.value=value;control.maxLength=max;control.autocomplete='off'
  control.setAttribute('aria-label',label)
  return {el:node('label','field-label',label,control),control}
}
export function select(label:string,items:Record<string,string>,value?:string){
  const control=node('select','')
  for(const [key,name] of Object.entries(items))control.add(new Option(name,key))
  if(value!==undefined)control.value=value
  return {el:node('label','field-label',label,control),control}
}
export const date=(n:number)=>new Date(n).toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
export const icon=(key:string)=>{
  const img=node('img','mini')
  img.alt='';img.loading='lazy'
  img.src=document.body.dataset.assets+'card-'+key+'.webp'
  return img
}
export const bookIcon=(key:string)=>node('span','cover '+books[key].primary,node('span','',({animals:'森',math:'1 2',english:'A b',words:'あ',feelings:'♡',help:'✓',travel:'Go'} as Record<string,string>)[key]))
const assetNames=(look:Look)=>Object.values(look).map(k=>wardrobe[k].name).join('・')||'いつもの姿'

export class Panels{
  life:Life
  scene:Stage
  visit:(id:string)=>Promise<boolean>
  ask:(body:Query)=>Promise<void>
  private say:(message:string,motion:Motion)=>void
  dialog=find<HTMLDialogElement>('panels')
  main=find('panel-main')
  private preview=false
  private frame=0
  private running=false
  get c(){return this.life.view.child}
  get me(){return this.life.view.account}
  constructor(life:Life,scene:Stage,say:(message:string,motion:Motion)=>void,visit:Panels['visit'],ask:Panels['ask']){
    this.visit=visit;this.ask=ask
    this.life=life;this.scene=scene;this.say=say
    const entries=[['成長のきろく',this.growth],['本棚',this.bookshelf],['着せ替え',()=>this.wardrobe()],['役割を選ぶ',this.roles],['お手伝い',()=>help(this)],['私のノート',()=>notebook(this)],['この子の相談',()=>concern(this)],['友だちと遊ぶ',()=>social(this)],['設定',this.settings]] as const
    const routes=find('routes'),more=find('gift-more')
    routes.hidden=more.hidden=find('growth').hidden=false
    for(const [label,action] of entries)routes.append(this.button(label,action,'route'))
    if(life.view.mock){
      routes.append(this.button('模擬のお店',()=>shop(this),'route'))
      find('notice').hidden=false
      find('notice').textContent='ローカル模擬決済用　実際の請求はありません'
    }
    more.append(this.button('着せ替え',()=>this.wardrobe(),'route'),this.button('お洋服のガチャ',()=>lottery(this),'route'),this.button('お洋服を贈る',()=>this.wardrobe(undefined,true),'route'),this.button('本を贈る',this.bookshelf,'route'))
    const nav:Record<string,Action>={growth:this.growth,points:()=>points(this),ad:()=>ads(this),friends:()=>social(this),
      notices:()=>concern(this),'demo-chat':this.demo}
    for(const [key,action] of Object.entries(nav)){
      find(key).hidden=false
      find(key).onclick=()=>void this.run(action)
    }
    find('storage-text').textContent='吹き出しは今のひとことだけ。育成と装備はサーバーに保存します。共有の端末では、使い終わったら会話を消してね。'
    this.dialog.addEventListener('close',()=>{
      this.frame++
      this.restore()
      this.main.replaceChildren()
      this.status('')
      this.changed()
    })
    life.changed=this.changed
    this.changed()
    const fromNotification=()=>{
      const match=/^#concern=([a-f0-9-]{36})$/.exec(location.hash)
      if(!match||document.body.dataset.visit)return
      history.replaceState(null,'',location.pathname)
      void this.run(()=>concern(this,match[1]))
    }
    window.addEventListener('hashchange',fromNotification)
    fromNotification()
    if(!this.me.linked&&this.life.view.identity&&new URLSearchParams(location.search).get('mode')==='signIn')account(this)
    const refresh=()=>{
      if(!document.hidden&&document.body.dataset.operation==='idle')void life.act('state').catch(()=>{})
    }
    window.setInterval(refresh,60_000)
    document.addEventListener('visibilitychange',refresh)
  }

  changed=()=>{
    const c=this.c
    const {free,paid}=this.life.view.wallet
    find('free').textContent=free.toLocaleString('ja-JP')+'P'
    find('paid').textContent=paid.toLocaleString('ja-JP')+'P'
    find('growth').setAttribute('aria-label','そらまるステータス　'+jobs[c.job].name+'　なかよし'+c.bond)
    const unread=this.life.view.due||!!this.life.view.notifications.current
    for(const key of ['growth','notices'])find(key).toggleAttribute('data-unread',unread)
    find('notices').setAttribute('aria-label','お知らせ　相談'+this.life.view.notifications.queue.length+'件')
    if(this.preview||document.body.dataset.visit)return
    document.body.dataset.room=c.room
    const rest=c.sleepSince!==undefined?'sit':c.mood==='lonely'?'lonely':c.reading&&c.remainingMs>0?'reading':'idle'
    void this.scene.dress(c.look,rest)
  }

  async welcome(){
    const {tears,word,discovery}=await this.life.act('welcome')
    const count=(discovery as {count:number}|undefined)?.count
    if(this.dialog.open||document.body.dataset.operation!=='idle'||find('bubble').dataset.status!=='greeting')return
    if(count)this.say((count>1?count+'つの発見があったよ。\n':'')+'「'+word+'」という言葉を新しく覚えたよ〜！\nいっしょにお話ししよう。',tears?'reunion':'reply')
    else if(tears)this.say('来てくれてうれしいよ。\nまたお話しできるね。','reunion')
  }

  private restore(){
    if(!this.preview)return
    find('room').prepend(find('scene'))
    this.preview=false
    this.changed()
  }
  status(message:string){
    const box=find('panel-status')
    box.hidden=!message;box.textContent=message
  }
  async run(action:Action){
    if(this.running)return
    this.running=true
    this.dialog.setAttribute('aria-busy','true')
    this.status('')
    try{await action()}
    catch(e){
      if(this.dialog.open)this.status(explain(e))
      else {find('notice').hidden=false;find('notice').textContent=explain(e)}
    }finally{
      this.running=false
      this.dialog.removeAttribute('aria-busy')
    }
  }
  button(label:string,action:Action,css='chip',disabled=false){
    const b=node('button',css,label)
    b.type='button';b.disabled=disabled
    b.onclick=()=>void this.run(action)
    return b
  }
  screen(name:string,back?:Action){
    this.restore()
    for(const k of ['about','gifts'])find<HTMLDialogElement>(k).close()
    const go=find<HTMLButtonElement>('panel-back')
    go.hidden=!back
    go.onclick=()=>{if(back)void this.run(back)}
    find('panel-title').textContent=name
    this.main.replaceChildren()
    this.main.className=''
    if(!this.dialog.open)this.dialog.showModal()
    this.main.scrollTop=0
    find('panel-title').focus({preventScroll:true})
    const f=++this.frame
    return ()=>f===this.frame&&this.dialog.open
  }
  reply(message:string,motion:Motion='reply'){
    this.dialog.close()
    this.say(message,motion)
  }
  settings=()=>{
    const active=this.screen('設定')
    const asleep=this.c.sleepSince!==undefined
    this.main.append(card(title('画面の表示'),row(
      this.button('低負荷表示　'+(this.scene.low?'オン':'オフ'),()=>{this.scene.preferences('low');this.settings()}),
      this.button('動きを減らす　'+(this.scene.quiet?'オン':'オフ'),()=>{this.scene.preferences('quiet');this.settings()})),
      note('端末で動きを減らす設定をしているときは、その設定を優先します。')))
    if(this.life.view.debug)this.main.append(this.button('開発用の個体値を確認',async()=>{
      const {traits}=await this.life.act('debugTraits')
      if(active())this.status(JSON.stringify(traits))
    }))
    this.main.append(row(this.button(this.me.linked?'アカウント':'この子を引き継ぐ',()=>account(this)),this.button('相談の時間と通知',()=>notificationSettings(this)),this.button('私のノート',()=>notebook(this))),card(title('おやすみモード'),text(asleep?'読書・親密さの時計・相談通知を止めているよ。お話はいつでもできるよ。':
      '読書、親密さの低下、相談のお知らせを一緒に止めます。再開後は停止したところから続きます。'),
      this.button(asleep?'育成を再開する':'おやすみにする',async()=>{
        await this.life.act('sleep',{on:!asleep});this.settings();this.status(asleep?'続きから始めよう。':'ゆっくり休もうね。')
      },'primary')),
      card(title('お部屋の色'),row(...Object.entries(rooms).map(([room,name])=>
        this.button(name,async()=>{await this.life.act('room',{room});this.settings()},this.c.room===room?'current':'chip')))),
      card(title('保存先'),text('親密さ、学習、持ち物はサーバーへ。会話はサーバーに90日間とこの端末、下書きはこの端末だけに保存します。'),
        note(this.me.linked?'アカウント連携済みです。':'ゲストで利用中です。端末のデータを消すと復元できない場合があります。'),
        row(this.button('会話と下書きを消す',()=>{this.dialog.close();find('clear').click()}),this.button('データとアカウントの削除',()=>account(this)))),
      card(title('対話の研究への協力'),note('初期はオフ。自分の部屋での会話だけが対象です。手紙や友だちの情報は含みません。現在は同意の記録のみで、収集・学習は行いません。'),
        this.button(this.life.view.research?'同意を撤回する':'研究利用に同意する',async()=>{
          await this.life.act('research',{allow:!this.life.view.research});this.settings()
        })))
    if(!this.life.view.mock&&'serviceWorker' in navigator&&'caches' in window)this.main.append(card(
      title('オフライン試着'),note('今の服とお部屋をこの端末で開けるようにします。接続中に着た服と麦わら帽子を試せます。会話や友だちの情報は含みません。'),
      this.button('試着の準備をする',async()=>{
        this.status('お部屋と服を準備しています…')
        try{await prepare(this.c.look);if(active())this.status('このタブでオフライン試着ができます。')}
        catch{if(active())this.status('試着の準備ができませんでした。接続と空き容量を確認してね。')}
      })))
  }
  demo=()=>{
    const active=this.screen('チャット体験')
    if(!this.life.view.chatUnlocked){
      this.main.append(card(title('お仕事に就くと開きます'),text('本を読んだり、一緒に練習したりして、やってみたいお仕事を選ぼう。'),
        this.button('役割と条件',this.roles,'primary')))
      return
    }
    const message=field('チャットに送る言葉','',400,true),sent=text(''),reply=text('')
    reply.setAttribute('role','status')
    const submit=this.button('送信',async()=>{
      const value=message.control.value.trim()
      if(!value){message.control.focus();return}
      sent.textContent='あなた　'+value
      submit.disabled=true;message.control.readOnly=true
      reply.textContent='そらまるが考えています…'
      try{
        const [result]=await Promise.all([this.life.act('demoChat',{message:value}),new Promise(r=>setTimeout(r,450))])
        if(!active())return
        reply.textContent='そらまる　'+result.reply
        message.control.value=''
      }catch(e){reply.textContent='返事を受け取れませんでした。';throw e}
      finally{submit.disabled=false;message.control.readOnly=false}
    },'primary')
    this.main.append(card(title('定型返答のデモです'),note('10種類の短いお返事から1つをお届けします。後から別の回答は届きません。本格的なAIは準備中です。ポイントは使いません。')),
      card(sent,reply,message.el,submit))
    message.control.focus()
  }

  growth=()=>{
    this.screen('そらまるステータス')
    const c=this.c,job=jobs[c.job],level=c.mastery[c.job]
    const stage=c.job!=='beginner'?level>=10?'たよれる相棒':'おしごと':c.learnedCount||c.reading?'おべんきょう':'であい'
    const mood={calm:'おだやか',happy:'うれしい',thinking:'考え中',lonely:'ちょっぴり寂しい'}[c.mood]
    this.main.append(node('section','summary',node('div','',note(stage),title(job.name),note(c.sleepSince!==undefined?'おやすみ中':mood)),
      node('span','score','なかよし ♥ '+c.bond+' / '+bond.maximum)))
    if(this.life.view.due)this.main.prepend(this.button('お知らせがあります。予定を見る',()=>notebook(this),'primary'))
    if(this.life.view.notifications.current)this.main.prepend(this.button('相談が届いたよ',()=>concern(this),'primary'))
    const chart=card()
    const hints={care:'相手の気持ちに気づく力',language:'気持ちをことばで伝える力',nature:'いろいろなことを知る力',
      numbers:'新しい答えや工夫を見つける力',organize:'覚えたことを役立てる力'}
    for(const d of abilityKeys){
      const n=stars(pointsFor(c.xp,d))
      const score=node('span','stars','★'.repeat(n)+'☆'.repeat(5-n))
      score.setAttribute('role','img');score.setAttribute('aria-label','星5つのうち'+n+'つ')
      chart.append(node('div','stat',node('div','',node('strong','',abilities[d]),note(hints[d])),score))
    }
    const unlocked=Object.keys(professions).find(k=>Object.hasOwn(c.mastery,k)&&k!==c.job)
    const next=unlocked&&c.job==='beginner'?'「'+jobs[unlocked].name+'」を試そう':job.skill?job.topic+'を一緒に試そう':
      c.learnedCount?'覚えたことを一緒に練習しよう':c.reading?'「'+books[c.reading].name+'」を読んでいるよ':'本棚から最初の一冊を選ぼう'
    this.main.append(chart,card(title('最近覚えたこと'),text(c.latestWord??'これから、どんな発見があるかな？'),title('次にできそうなこと'),text(next)),
      row(this.button('本棚',this.bookshelf),this.button('覚えたこと '+c.learnedCount,this.memories),this.button('役割と条件',this.roles)),
      this.button('成長をくわしく見る',this.timeline))
    if(job.skill)this.main.append(this.button('お手伝いを頼む',()=>help(this),'primary'))
  }

  timeline=()=>{
    this.screen('成長のきろく',this.growth)
    this.main.append(note('しばらく会えなくても、覚えたことや持ち物はそのまま。なかよしの気持ちは、一緒に過ごすと戻ってくるよ。'))
    if(!this.c.recent.length)this.main.append(note('一緒にお話ししたり、本を読んだりすると記録が増えていくよ。'))
    for(const event of this.c.recent.toReversed()){
      const desc=Object.keys(event.delta).map(d=>d==='bond'?'なかよし':d==='mastery'?'お仕事':labels[d as Domain]).join('・')
      this.main.append(node('div','log',node('div','',event.reason,note(date(event.occurredAt))),node('strong','',desc)))
    }
  }

  roles=()=>{
    this.screen('役割を選ぶ',this.growth)
    const c=this.c
    this.main.append(note('力を育てて、関連する本と練習の条件を満たすと選べます。8つのお仕事はすべて無料で目指せます。衣装は別に選べます。'))
    for(const [job,j] of Object.entries(jobs)){
      const open=Object.hasOwn(c.mastery,job)
      if(!j.subject&&!open)continue
      const checks:HTMLElement[]=[]
      if(j.subject){
        const condition=(label:string,value:number,goal:number)=>checks.push(node('span',value>=goal?'met':'',label+' '+value+'/'+goal))
        for(const [d,n] of Object.entries(j.levels))condition(abilities[d as Ability]+'の星',stars(pointsFor(c.xp,d as Ability)),n)
        condition(abilities[j.subject]+'の単元',c.subjects[j.subject],growth.requiredLessons)
        condition('実践',pointsFor(c.practice,j.subject),j.practice[j.subject]!)
      }
      this.main.append(card(title(j.name),text(j.topic+'。'+j.style+'よ。'),node('div','conditions',...checks),
        open&&note('熟練度 '+c.mastery[job]+' / '+growth.maxJobMastery),
        row(this.button(job===c.job?'いまの役割':open?'この役割にする':'未解放',async()=>{
          await this.life.act('job',{job});this.roles();this.status(j.name+'になったよ。お洋服はそのままです。')
        },open?'primary':'chip',!open||job===c.job),this.button('おすすめコーデ',()=>this.wardrobe(j.look))),
        job===c.job&&!!j.skill&&this.button('お手伝いを頼む',()=>help(this),'primary'),note(assetNames(j.look))))
    }
  }

  wardrobe(initial?:Look,gift=false,back?:Action){
    const active=this.screen(gift?'お洋服を贈る':'着せ替え',back??(initial?this.roles:undefined))
    this.preview=true
    let look:Look={...(initial??this.c.look)},slot:Slot='head'
    let selected:string|undefined
    const left=node('div','preview'),right=node('div','closet'),tools=row(),summary=note(''),items=node('div','items')
    this.main.className='fitting'
    this.main.append(left,right)
    const scene=find('scene')
    left.append(scene,summary,tools)
    const tabs=row()
    const save=select('保存する場所',Object.fromEntries(Array.from({length:rules.outfits},(_,i)=>[String(i+1),'コーデ '+(i+1)])))
    const choices=node('div','')
    right.append(tabs,items)
    if(!gift)right.append(card(title('お気に入り'),save.el,row(this.button('この姿を保存',async()=>{
      await this.life.act('preset',{slot:save.control.value,look})
      presets();this.status('コーデを保存したよ。')
    })),choices))
    const presets=()=>{
      choices.replaceChildren()
      for(const [slot,preset] of Object.entries(this.c.presets))
        choices.append(text(slot+'　'+assetNames(preset)),row(this.button('試着する',()=>{look={...preset};render()}),
          this.button('保存を解除',async()=>{await this.life.act('preset',{slot,look:null});presets()})))
    }
    const render=()=>{
      const unavailable=Object.values(look).filter(k=>!this.c.owned.includes(k))
      const clash=conflict(look)
      summary.textContent=clash?'ケープと首の飾りは一緒に使えないよ。':unavailable.length?'取得が必要　'+unavailable.map(k=>wardrobe[k].name).join('・'):assetNames(look)
      tabs.replaceChildren(...slots.map(k=>this.button(slotNames[k],()=>{if(gift&&slot!==k){look={...this.c.look};selected=undefined}slot=k;render()},k===slot?'current':'chip')))
      items.replaceChildren()
      const item=look[slot]
      for(const [key,garment] of Object.entries(wardrobe)){
        if(garment.slot!==slot)continue
        const b=this.button('',()=>{
          if(gift){look={...this.c.look};selected=key}
          look[slot]=key;render()
        },'tile')
        b.dataset.wear=key
        b.setAttribute('aria-pressed',String(item===key))
        b.append(icon(key),node('span','',garment.name),!this.c.owned.includes(key)?note('試着のみ'):note(item===key?'選択中':'所持'))
        items.append(b)
      }
      if(!gift)items.append(this.button('ここを外す',()=>{delete look[slot];render()},'tile off',!item))
      const apply=this.button('この姿にする',async()=>{
        await this.life.act('outfit',{look})
        if(active())this.reply('えへへ、どうかな？','joy')
      },gift?'chip':'primary',!!clash||!!unavailable.length||(gift&&!selected))
      if(gift){
        const hat=selected==='straw_hat'
        tools.replaceChildren(this.button(hat?'贈ってかぶせる':'これを贈る',async()=>{
          if(!item)return
          await this.life.act('gift',{item})
          if(active())this.reply(hat?'ありがとう！\nとっても似合うかな？':'「'+wardrobe[item].name+'」ありがとう！\n大切にするね。','joy')
        },'primary',!selected||!!unavailable.length),apply)
      }else tools.replaceChildren(apply,this.button('元に戻す',()=>{look={...this.c.look};render()}))
      if(clash)return
      void this.scene.dress(look).then(shown=>{
        if(!shown&&active()&&scene.dataset.dressError)this.status('このお洋服を読み込めません。持ち物はそのままです。')
      })
    }
    presets();render()
  }

  bookshelf=()=>{
    this.screen('本棚',this.growth)
    const c=this.c,budget=Math.ceil(c.remainingMs/minute)
    this.main.append(card(title(c.sleepSince!==undefined?'おやすみ中':!c.remainingMs?'学習をひと休み':c.reading?'読書中　'+books[c.reading].name:'お部屋を観察中'),
      note('留守中の学習　残り '+Math.floor(budget/60)+'時間'+budget%60+'分'),
      c.reading?text('いまの単元　'+c.shelf[c.reading].word):note(`本を選んでいない間は、${learning.observationIntervalMinutes/60}時間ごとに自然の経験が${learning.observationNatureXP}増えるよ。`),
      note('次に読む本　'+(c.queue.map(b=>books[b].name).join(' → ')||'なし')+'（最大'+learning.maxQueuedBooks+'冊）'),
      row(this.button('覚えたこと '+c.learnedCount,this.memories,'primary'),this.button('役割を選ぶ',this.roles))))
    this.main.append(note('1単元は約'+learning.lessonDurationMinutes/60+'時間。途中で切り替えても、続きから読めるよ。'))
    for(const [book,b] of Object.entries(books)){
      if(!c.owned.includes(book))continue
      const page=c.pages[book],shelf=c.shelf[book],reading=book===c.reading,queued=c.queue.includes(book)
      const action=(mode:string)=>async()=>{
        await this.life.act('reading',{book,mode})
        if(mode==='read')this.reply('「'+b.name+'」だね。\nページを開いてみよう。','reading')
        else this.bookshelf()
      }
      const finished=page?.index===shelf.length
      this.main.append(card(node('div','bookline',bookIcon(book),node('div','',title(b.name),note(labels[b.primary]+' ＋ '+labels[b.secondary]+(basic.includes(book)?'　無料':'　所持')))),
        text((page?.index??0)+' / '+shelf.length+' 単元　'+(finished?'読み終わったよ':Math.floor((page?.ms??0)/minute)+'分 読んだよ')),
        row(reading?this.button('ひと休み',action('pause')):
          this.button(finished?'もう一度読む':page?'続きから読む':'贈って読む',action('read'),'primary'),
          !reading&&(queued?this.button('予約を外す',action('remove')):this.button('次に読む',action('queue'),'chip',c.queue.length>=learning.maxQueuedBooks)))))
    }
  }

  memories=async()=>{
    const active=this.screen('覚えたこと',this.bookshelf)
    const learned=(await this.life.act('knowledge')).lessons as Awaited<ReturnType<typeof knowledge>>
    if(!active())return
    if(!learned.length)this.main.append(card(title('これから楽しみだね'),text('本を開いて約'+learning.lessonDurationMinutes/60+'時間たつと、ここで読んだことを見たり、一緒に練習できたりするよ。'),this.button('本を選ぶ',this.bookshelf,'primary')))
    for(const lesson of learned.toReversed()){
      const {lessonId,book,word,detail,example,source,checked,referenced}=lesson
      const link=node('a','','出典　San Diego Zoo')
      link.href=source;link.rel='noopener noreferrer';link.target='_blank'
      const start=this.button('一緒に練習する',async()=>{
        const {practiceOccurrenceId,question}=await this.life.act('practiceStart',{lessonId})
        if(!active())return
        this.screen('一緒に練習',this.memories)
        const response=field('あなたの答え','',rules.maxAnswerLength,true)
        this.main.append(card(title(word),text(String(question)),response.el,this.button('答えを見せる',async()=>{
          const {feedback}=await this.life.act('practiceDone',{practiceOccurrenceId,answer:response.control.value})
          this.main.replaceChildren(card(title('いっしょにできたね'),text(String(feedback)),row(this.button('覚えたことへ',this.memories),this.button('成長を見る',this.growth,'primary'))))
        },'primary')))
      })
      this.main.append(card(note(books[book].name+'　'+date(lesson.at)),title(word),text(detail),text('例　'+example),
        note(referenced?'お話で使ったよ　'+date(referenced):'一緒にお話ししてみよう。'),
        node('small','detail',source.startsWith('https://')?link:source,'　確認 '+checked),
        this.c.owned.includes(book)?start:note('練習にはこの本が必要です。覚えたことは残ります。')))
    }
  }
}
