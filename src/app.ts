import {sharedQuestion} from './conversation.ts'
import { type Action,type Gift, type RequestBody, type Status, chars, clearChat, give, id, MAX_MESSAGE, recordReply, retryOf, startTurn, validMessage } from './state.ts'
import { holdAttempt, Journal } from './store.ts'
import { lengths, reactions,type Motion } from './pose.ts'
import { Stage } from './stage.ts'
import {jobs} from './catalog.ts'
import { Life,explain,type Query,type Source } from './life.ts'
import { respond } from './respond.ts'
import { errors, publicCode, type Code } from './stream.ts'

const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T
const button=(id:string)=>el<HTMLButtonElement>(id)
const draft=el<HTMLTextAreaElement>('draft')
const send=button('send'), gift=button('gift'), touch=button('touch')
const cards=[...document.querySelectorAll<HTMLButtonElement>('[data-item]')]
const server=document.body.dataset.engine==='server'
const bubble=el('bubble'), speech=el('speech')
const remarks={
  joy:'えへへ、なでなで。\nうれしいな！',
  pout:'むむっ、ぷんぷん！\n怒ったふりだよ。',
  sad:'あっ、雲のおふねが\n行っちゃった…。',
  play:'くすぐったいよ〜！\nいっしょに踊ろう♪'
}
let visibleEntry:string|undefined, remark='', nextReaction=0
const journal=new Journal(refresh)
const scene=new Stage(el('scene'))
const connected=document.body.dataset.life==='on'
let life:Life|undefined
let ready=false, touched=false, composing=false, composedAt=-1000
let conversationId='', replyTimer=0, notified=false
type Chat={kind:'chatting',control:AbortController,request?:RequestBody,partial:string}
type Giving={kind:'gifting',watchdog:number,committed:boolean}
let current:Chat|Giving|undefined
const wearing=()=>connected&&!life?el('scene').dataset.hat==='straw_hat':visiting&&life?.view.stay?.mode==='companion_visit'?life.view.stay.profile.look.head==='straw_hat':journal.state.characterState.headSlot==='straw_hat'
const actionOf=(card:HTMLButtonElement):Action=>card.dataset.item==='straw_hat'&&wearing()?'hat_off':card.dataset.item as Gift
const say=(id:string,text='')=>{
  const target=el(id)
  if(target.textContent!==text)target.textContent=text
  target.hidden=!text
}

// 訪問とカードの応答は画面だけで処理し、通常会話の下書き・履歴・再送に渡さない。
let visiting:string|undefined,source:Source|undefined,personalDraft='',checking=false,expiry=0,visitEnd=0
let ephemeral:AbortController|undefined
function forgetSource(){
  if(!source)return
  clearTimeout(expiry)
  source=undefined
  // 再確認を止める時点で本文も破棄。次の操作が失敗しても残さない。
  remark=''
  el('announcement').textContent=''
  renderBubble()
}
function leave(){
  const wasVisiting=visiting
  if(!wasVisiting&&!source&&!ephemeral)return
  ephemeral?.abort()
  forgetSource()
  clearTimeout(visitEnd);clearTimeout(replyTimer)
  visiting=undefined
  delete document.body.dataset.visit
  el('visit-bar').hidden=true;el('visit-name').textContent=''
  gift.setAttribute('aria-label','プレゼント')
  gift.setAttribute('aria-haspopup','dialog')
  gift.querySelector('span')!.textContent='プレゼント'
  if(wasVisiting){draft.value=personalDraft;personalDraft='';resizeInput()}
  resetBubble()
  if(wasVisiting)life!.changed()
  scene.play('idle',wearing())
  renderBubble();controls()
}
function showVisit(){
  if(!visiting)return
  const s=life!.view.stay
  if(!s||s.id!==visiting||s.expiresAt<=life!.now){leave();return}
  const room=s.mode==='room_swap'
  document.body.dataset.room=room?s.profile.room:life!.view.child.room
  document.body.dataset.visit=s.mode
  el('visit-name').textContent=s.name+'さん'+(room?'のお部屋':'の子とおとまり')
  const look=room?life!.view.child.look:s.profile.look
  void scene.dress(look)
  clearTimeout(visitEnd)
  visitEnd=window.setTimeout(leave,s.expiresAt-life!.now)
}
async function visit(id:string){
  if(!life||current)return false
  await life.act('state')
  if(life.view.stay?.id!==id)throw Error('VISIT_ENDED')
  const dialog=el<HTMLDialogElement>('panels')
  if(!dialog.open||document.hidden)return false
  dialog.close()
  personalDraft=draft.value
  draft.value='';resizeInput()
  visiting=id
  el('visit-bar').hidden=false
  gift.setAttribute('aria-label','訪問中だけお花を贈る')
  gift.removeAttribute('aria-haspopup')
  gift.querySelector('span')!.textContent='お花を贈る'
  showVisit()
  showLine('会えてうれしいな。\nここでのお話は、ここだけだよ。','greeting')
  return true
}
button('home').onclick=leave
async function ask(body:Query){
  if(!life||current||document.hidden||visiting!==body.visitId)return
  const active:Chat={kind:'chatting',control:new AbortController(),partial:''}
  const {control}=active
  forgetSource()
  ephemeral=control;current=active
  resetBubble();renderBubble();controls()
  scene.play('listen',wearing())
  const timer=window.setTimeout(()=>control.abort(),8000)
  try{
    const result=await life.relay(body,control.signal)
    if(control.signal.aborted||current!==active||document.hidden)return
    current=undefined
    if(!result.valid&&visiting){leave();return}
    showLine(result.message||unavailable,'reply')
    if(result.source){
      source=result.source
      expiry=window.setTimeout(leave,Math.max(0,source.expiresAt-source.now))
    }
  }catch{
    if(!control.signal.aborted)say('notice','お話を確認できませんでした。もう一度試してね。')
    leave()
  }finally{
    clearTimeout(timer)
    if(current===active){current=undefined;scene.play('idle',wearing())}
    ephemeral=undefined;controls()
  }
}
async function recheck(){
  if(checking||document.hidden||!life||(!visiting&&!source))return
  checking=true
  const before=source,key=visiting
  try{
    if(key)await life.act('state')
    if(before&&before===source){
      const check=await life.relay({message:'共有',visitId:before.visitId,cardId:before.id},AbortSignal.timeout(4000),true)
      if(source===before&&(!check.valid||check.version!==before.version))leave()
    }
  }catch{
    if(key&&key===visiting||before&&before===source)leave()
  }finally{checking=false}
}
const unavailable='今は、伝えてよいと預かっているお話はないよ。'

const findRoutes=()=>document.querySelectorAll<HTMLButtonElement>('#routes button')
function controls(){
  const chatting=current?.kind==='chatting',gifting=current?.kind==='gifting'
  const count=chars(draft.value)
  document.body.dataset.operation=current?.kind??'idle'
  touch.disabled=!ready||!!current
  gift.disabled=!ready||!!current||(connected&&!life)
  for(const control of document.querySelectorAll<HTMLButtonElement>('#top-actions button:not(#menu)'))control.disabled=!ready||!!current
  if(connected){
    for(const control of findRoutes())control.disabled=!!current
    const missing='お洋服の表示を休んでいます。持ち物はそのままです。'
    if(el('scene').dataset.dressError==='true')say('notice',missing)
    else if(el('notice').textContent===missing)say('notice')
  }
  send.disabled=!ready||gifting||(!chatting&&(!validMessage(draft.value)||composing))
  send.setAttribute('aria-label',chatting?'停止':'送信')
  send.title=chatting?'停止':'送信'
  button('clear').disabled=!ready||!!current||(connected&&!life)
  draft.setAttribute('aria-invalid',String(count>MAX_MESSAGE))
  say('count',count>=1400?count+' / '+MAX_MESSAGE:'')
  if(count>MAX_MESSAGE)say('feedback','1,500文字までです。')
  else say('feedback')
  for(const card of cards){
    const action=actionOf(card)
    card.disabled=!ready||!!current||!scene.available(action)
    if(card.dataset.item==='straw_hat'){
      card.querySelector('span')!.textContent=wearing()?'帽子をはずす':'麦わら帽子'
      card.querySelector('small')!.hidden=!wearing()
    }
  }
  say('gift-info',cards.some(c=>c.disabled)?scene.missing()?'表示できない品があります。閉じてもう一度お試しください。':'プレゼントを準備しています。':'')
}

function resetBubble(){
  visibleEntry=undefined
  remark=''
  nextReaction=0
  el('announcement').textContent=''
}

// このタブで始めた一言だけを表示する。保存済みの本文から吹き出しを復元しない。
function renderBubble(){
  const s=journal.state
  const last=s.timeline.at(-1)
  const line=last?.entryId===visibleEntry&&last?.kind!=='user_message'?last:undefined
  if(!line&&visibleEntry){
    visibleEntry=undefined
    el('announcement').textContent=''
  }
  const status=remark?'reaction':!line?'greeting':line.kind==='gift_event'?'present':line.status
  const problem=line?.kind==='assistant_message'&&(status==='interrupted'||status==='failed')
  const changed=bubble.dataset.status!==status
  if(changed)bubble.dataset.status=status
  el('greeting').hidden=status!=='greeting'
  say('mood',status==='greeting'?'うれしい':status==='pending'?'聞いているよ':
    status==='present'&&line?.kind==='gift_event'&&line.action==='give'?'だいよろこび':'')
  say('words',status==='pending'?'うん、うん。\nきみのペースで\n聞かせてね。':remark||line?.text)
  say('problem',problem?errors[line.error?publicCode(line.error):'INTERRUPTED']:'')
  const retry=button('retry'), wasHidden=retry.hidden
  retry.hidden=!!current||!problem||retryOf(s)!==line
  if(problem&&(changed||wasHidden&&!retry.hidden))speech.scrollTop=speech.scrollHeight
  else if(changed&&status!=='streaming'&&status!=='complete')speech.scrollTop=0
}

function showLine(message:string,motion:Motion){
  if(!ready||current)return
  clearTimeout(replyTimer)
  forgetSource()
  visibleEntry=undefined;remark=message
  renderBubble()
  speech.scrollTop=0
  say('announcement','そらまる。'+message)
  scene.play(motion,wearing())
  replyTimer=window.setTimeout(()=>{if(!current)scene.play('idle',wearing())},lengths[motion]*1000)
}

// タッチはこの画面だけの演出。再送が必要なときは案内とボタンを残す。
touch.onclick=()=>{
  if(!ready||current)return
  clearTimeout(replyTimer)
  forgetSource()
  const action=reactions[nextReaction]
  nextReaction=(nextReaction+1)%reactions.length
  scene.play(action,wearing())
  if(button('retry').hidden){
    visibleEntry=undefined
    remark=remarks[action]
    renderBubble()
    speech.scrollTop=0
    say('announcement','そらまる。'+remark)
  }
  replyTimer=window.setTimeout(()=>scene.play('idle',wearing()),lengths[action]*1000)
}

button('retry').onclick=()=>{
  const last=retryOf(journal.state)
  if(last&&last.entryId===visibleEntry)void submit(last.turnId)
}

function refresh(remote=false){
  const s=journal.state
  if(journal.memory&&!notified){
    notified=true
    say('notice','保存できません。今開いている間は使えます。')
  }else if(journal.recovered&&!notified){
    notified=true
    say('notice','一部の記録を読み込めませんでした。おはなしは続けられます。')
  }
  if(conversationId&&conversationId!==s.conversationId) {
    if(current?.kind==='chatting')current.control.abort()
    if(current?.kind==='gifting')clearTimeout(current.watchdog)
    current=undefined
    clearTimeout(replyTimer)
    draft.value='';personalDraft=''
    forgetSource();resetBubble()
    scene.play('idle',wearing())
    resizeInput()
    if(remote)say('announcement','別のタブで会話が消去されました。')
  }
  conversationId=s.conversationId
  if(current?.kind!=='gifting'||current.committed)scene.restore(wearing())
  renderBubble()
  controls()
}

async function submit(retry?:string){
  const text=draft.value
  if(!ready||current||(!retry&&(!validMessage(text)||composing))) return
  clearTimeout(replyTimer)
  forgetSource()
  if(!retry&&life&&(visiting||sharedQuestion(text))){
    draft.value='';resizeInput()
    if(!visiting)saveDraft()
    if(!life.view.account.linked){showLine(unavailable,'reply');controls();return}
    return ask({message:text,visitId:visiting})
  }
  const active:Chat={kind:'chatting',control:new AbortController(),partial:''}
  current=active
  controls()
  scene.play('listen')
  if(!retry){draft.value='';resizeInput()}
  const {control}=active
  const timeout=window.setTimeout(()=>control.abort(Error('TIMEOUT')),30000)
  let lastWrite=0
  let success=false
  const attempt=id()
  let release:(()=>void)|undefined
  el('announcement').textContent=''
  try{
    release=await holdAttempt(attempt)
    if(current!==active)return
    const ok=await journal.update(s=>{
      active.request=startTurn(s,text,retry,attempt)
      if(active.request){
        remark=''
        visibleEntry=s.timeline.at(-1)?.entryId
      }
      return !!active.request
    })
    const req=active.request
    if(!ok||!req||current!==active) return
    const signal=control.signal
    signal.throwIfAborted()
    const stop=new Promise<never>((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
    const generate=()=>respond(req,server&&(!connected||!!life),signal,chunk=>{
      if(signal.aborted||current!==active) return
      if(!active.partial) scene.play('reply')
      active.partial+=chunk
      if(!lastWrite||performance.now()-lastWrite>=75) {
        lastWrite=performance.now()
        const part=active.partial
        void journal.update(s=>recordReply(s,req,part,'streaming'),false)
      }
    })
    const reply=await Promise.race([stop,life?life.talk(req,signal,generate):generate()])
    if(current!==active||signal.aborted) return
    success=await journal.update(s=>recordReply(s,req,reply.finalText,'complete'))
    if(!success||current!==active||!visibleEntry)return
    say('announcement','そらまる。'+reply.finalText)
    const job=life&&jobs[life.view.child.job]
    const motion=job?.skill?(job.gesture==='happy'?'greeting':job.gesture==='neutral'?'listen':'reply'):'reply'
    if(!active.partial||job?.skill)scene.play(motion,wearing(),job?.skill?job.gesture:reply.emotion)
    replyTimer=window.setTimeout(()=>{if(!current)scene.play('idle',wearing())},motion==='greeting'?1900:1050)
  }catch(e){
    if(current!==active||!active.request)return
    const code:Code=control.signal.aborted?publicCode(control.signal.reason?.message):publicCode(e instanceof Error?e.message:'')
    const status:Status=active.partial||control.signal.aborted||code==='TIMEOUT'?'interrupted':'failed'
    await journal.update(s=>recordReply(s,active.request!,active.partial,status,code))
    if(current===active&&visibleEntry)say('announcement',errors[code])
  }finally{
    release?.()
    clearTimeout(timeout)
    if(current===active){
      current=undefined
      if(!success)scene.play('idle',wearing())
      refresh()
    }
  }
}

function finishGift(active:Giving){
  if(active!==current)return
  clearTimeout(active.watchdog)
  current=undefined
  scene.play('idle',wearing())
  refresh()
  if(!active.committed)say('feedback','プレゼントを表示できませんでした。もう一度お試しください。')
  if(!document.querySelector('dialog[open]')&&document.activeElement===document.body)gift.focus({preventScroll:true})
}

async function present(card:HTMLButtonElement){
  if(current||!ready||card.disabled||!el<HTMLDialogElement>('gifts').open)return
  forgetSource()
  const action=actionOf(card), revision=journal.state.characterState.revision
  el<HTMLDialogElement>('gifts').close()
  clearTimeout(replyTimer)
  const active:Giving={kind:'gifting',watchdog:0,committed:false}
  current=active
  controls()
  active.watchdog=window.setTimeout(()=>finishGift(active),5000)
  try{
    if(life)await life.gift(action)
    if(active!==current){await life?.syncHat();return}
    const duration=scene.present(action)
    const started=performance.now()
    const ok=await journal.update(s=>{
      if(current!==active||!give(s,action,revision))return false
      remark=''
      visibleEntry=s.timeline.at(-1)?.entryId
      return true
    })
    if(!ok||current!==active){finishGift(active);return}
    active.committed=true
    if(visibleEntry)say('announcement',el('words').textContent??'')
    window.setTimeout(()=>finishGift(active),Math.max(0,duration-performance.now()+started))
  }catch(e){
    finishGift(active)
    if(life){say('notice',explain(e));await life.syncHat()}
  }
}

function open(id:string){
  // ダイアログから戻った読み上げカーソルに前の返答を重ねない。
  el('announcement').textContent=''
  el<HTMLDialogElement>(id).showModal()
}
const confirmDialog=el<HTMLDialogElement>('confirm')
confirmDialog.addEventListener('cancel',e=>{if(button('erase').disabled)e.preventDefault()})
for(const dialog of document.querySelectorAll('dialog')){
  dialog.addEventListener('click',e=>{
    if(dialog===confirmDialog&&button('erase').disabled)return
    if(e.target===dialog||(e.target as HTMLElement).closest('.close'))dialog.close()
  })
  dialog.addEventListener('close',()=>{
    if(!document.querySelector('dialog[open]')&&!current&&document.activeElement===document.body)
      button(dialog.id==='gifts'?'gift':'menu').focus({preventScroll:true})
  })
}
button('menu').onclick=()=>open('about')
button('clear').onclick=()=>{
  if(current||!ready)return
  el<HTMLDialogElement>('about').close()
  open('confirm')
}
button('erase').onclick=async()=>{
  if(current||!ready)return
  button('cancel').disabled=button('erase').disabled=true
  say('erase','消しています…')
  try{
    if(life)await life.act('clearHistory')
    const ok=await journal.update(clearChat)
    if(ok&&!journal.memory)say('announcement','会話と下書きを消しました。')
    else say('notice','保存先の消去を確認できません。共有端末ではブラウザのサイトデータも消してください。')
  }catch{say('notice','サーバーに接続できず消去を確認できません。接続後にもう一度お試しください。')}finally{
    button('cancel').disabled=button('erase').disabled=false
    say('erase','消す')
    confirmDialog.close()
  }
}
gift.onclick=()=>{
  if(current||!ready||(connected&&!life))return
  if(visiting){
    showLine('お花ありがとう！\nここにいる間のお楽しみだね。','gift_flower')
    return
  }
  scene.retryImages()
  controls()
  open('gifts')
}
for(const card of cards)card.onclick=()=>void present(card)
scene.onReady=controls

function resizeInput(){
  draft.style.height='auto'
  draft.style.height=draft.scrollHeight+'px'
}
function viewport(){
  const v=window.visualViewport
  if(v&&Math.abs(v.scale-1)<.02) {
    // 端末の回転直後はresize通知より先にdvhが変わることがある。
    document.documentElement.style.setProperty('--vh',v.height<innerHeight-1?Math.round(v.height)+'px':'100dvh')
    document.documentElement.style.setProperty('--view-top',Math.round(v.offsetTop)+'px')
    document.body.style.marginTop='var(--view-top)'
    const input=document.activeElement
    if(input?.matches('#panel-main :is(input,select,textarea)')){
      const r=input.getBoundingClientRect(),area=el('panel-main').getBoundingClientRect()
      if(r.bottom>area.bottom||r.top<area.top)input.scrollIntoView({block:'nearest'})
    }
  }
  resizeInput()
}
let fieldWidth=0
new ResizeObserver(([change])=>{
  if(change.contentRect.width!==fieldWidth){fieldWidth=change.contentRect.width;resizeInput()}
}).observe(draft)
window.visualViewport?.addEventListener('resize',viewport)
window.visualViewport?.addEventListener('scroll',viewport)
window.addEventListener('resize',viewport)
window.addEventListener('pageshow',event=>{
  viewport()
  // 戻る・進むでページ自体が復元されても、前の返事は再掲しない。
  if(event.persisted){resetBubble();renderBubble()}
  if(ready)void journal.refresh()
})
document.addEventListener('visibilitychange',()=>{if(ready&&!document.hidden)void journal.refresh()})
window.addEventListener('focus',()=>{if(ready)void journal.refresh()})
window.addEventListener('pagehide',e=>{
  if(current?.kind==='chatting') current.control.abort(Error('INTERRUPTED'))
  if(!e.persisted){scene.close();journal.close();life?.close()}
})
function saveDraft(){
  if(visiting)return
  const text=draft.value
  void journal.update(s=>{
    s.draft={conversationId:s.conversationId,text,updatedAt:Date.now()}
    return true
  },false)
}
draft.addEventListener('input',()=>{
  touched=true
  resizeInput()
  controls()
  if(ready)saveDraft()
})
draft.addEventListener('compositionstart',()=>{composing=true;controls()})
draft.addEventListener('compositionend',()=>{composing=false;composedAt=performance.now();controls()})
draft.addEventListener('keydown',e=>{
  if(e.key!=='Enter'||e.shiftKey||matchMedia('(pointer: coarse)').matches||navigator.maxTouchPoints>0) return
  if(e.isComposing||e.keyCode===229||composing) return
  e.preventDefault()
  if(performance.now()-composedAt<100||e.repeat||current)return
  void submit()
})
el('composer').addEventListener('submit',e=>{
  e.preventDefault()
  if(current?.kind==='chatting') current.control.abort(Error('INTERRUPTED'))
  else void submit()
})
send.addEventListener('click',e=>{if(e.detail>1)e.preventDefault()})
if(server)el('privacy').textContent='返事を作るため、今回の文章と直近の会話、帽子の状態をこのPCのローカルAIへ送ります。外部の会話サービスは使いません。'
viewport()
controls()
performance.mark('input-ready')
if(connected){
  life=new Life(journal,text=>say('notice',text))
  try{
    if(document.body.dataset.trial)throw Error('OFFLINE')
    await life.start()
    el('confirm-text').textContent='この子のサーバー上の会話と、この端末の会話・下書きを消します。元には戻せません。育成と装備はそのままです。'
    el('privacy').textContent='育成のため、今回の文章をサーバーで判定します。'+
      (server?'直近の会話はこのPCのローカルAIが参照します。':'返答はこの端末のAIや定型文で作ります。')+
      '会話はサーバーに90日間、下書きは端末に保存します。'
  }catch{
    life.close();life=undefined
    await journal.open('offline')
    notified=true
    say('notice','接続がお休み中です。お話と試着はこの画面だけで楽しめます。')
  }
}else await journal.open()
if(!touched)draft.value=journal.state.draft.text
else saveDraft()
ready=true
refresh()
viewport()
performance.mark('chat-ready')
// 初回シェーダーのコンパイルで保存領域の準備タイムアウトを起こさない。
void scene.load()
if(connected&&!life){
  const {preview}=await import('./offline.ts')
  void preview(scene).catch(()=>say('notice','お話だけが使えます。接続後に開き直してね。'))
}
if(life){
  const {Panels}=await import('./panels.ts')
  const panels=new Panels(life,scene,showLine,visit,ask)
  let reading=life.view.child.reading
  life.changed=()=>{
    const c=panels.c
    panels.changed();showVisit()
    if(reading&&!c.owned.includes(reading)&&!visiting&&!source){
      showLine('ここまで覚えたことは、\nずっと大切にするね。','idle')
    }
    reading=c.reading
  }
  window.setInterval(recheck,3000)
  window.addEventListener('focus',recheck)
  window.addEventListener('offline',leave)
  window.addEventListener('pagehide',leave)
  document.addEventListener('visibilitychange',()=>{if(document.hidden)leave()})
  void panels.welcome().catch(e=>say('notice',explain(e)))
}
