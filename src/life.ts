import {rules} from './rules.ts'
import {remember} from './offline.ts'
import {id,type Answer,type RequestBody} from './state.ts'
import type {Journal} from './store.ts'
import type {View,Effect} from '../server/service.ts'

const explains:Record<string,string>={
  RELATION_LIMIT:'どちらかの関係の枠がいっぱいです。',GROUP_LIMIT:'参加できる数の上限に達しました。',
  AD_OFF:'今は動画を用意できません。',AD_LIMIT:'今日の動画はここまでです。',AD_CLOSED:'視聴が終了しました。残高を確認してね。',AD_INCOMPLETE:'視聴の確認ができませんでした。',
  CATALOG:'品ぞろえが変わりました。画面を開き直してね。',NO_TICKET:'このチケットはもう使いました。',PREVIEW:'もう一度候補を確かめてね。',WELCOME_CLOSED:'お迎えの衣装は受け取り済みです。',INSUFFICIENT:'使えるポイントが足りません。',DAILY_LIMIT:'今日送れる上限に達しました。',AMOUNT:'ポイントの数を確認してね。',
  CODE_EXPIRED:'期限または試行上限に達しました。新しいコードを受け取ってください。',IDENTITY:'本人確認に失敗しました。もう一度認証してね。',IDENTITY_UNAVAILABLE:'認証サービスに接続できません。時間をおいて試してね。',
  QUOTE_EXPIRED:'もう一度お見積りを確認してね。',PERIOD_ACTIVE:'この期間の特典は確定済みです。',ORDER_PENDING:'確認待ちの注文があるよ。注文履歴を見てね。',
  PAYMENT_FINAL:'すでに処理されています。注文履歴を確認してね。',ALREADY_OWNED:'この品はすでに持っています。',PRODUCT_OFF:'取り扱いをお休みしています。',
  INVITE:'招待コードを使えません。期限と宛先を確認してね。',FRIENDS:'すでに友だちです。',VISITING:'どちらかの子がおとまり中だよ。',OFFERED:'すでにお誘いを送っているよ。',
  VISIT_ENDED:'この訪問は終わっています。',ALREADY_SENT:'送信済みの可能性があります。お届け箱を確認してね。',RECALL_UNAVAILABLE:'このお手紙は撤回できません。',LOCAL_ERASE:'アカウントを削除しました。端末のサイトデータも消してください。',
  STALE:'別の画面で変更されました。最新の状態を確認してね。',LOCKED:'条件を満たすと使えるよ。',UNOWNED:'まだ持っていない品があるよ。',
  QUEUE_FULL:'次に読む本は'+rules.learning.maxQueuedBooks+'冊までだよ。',ALREADY_READING:'もう本棚で選んであるよ。',INCOMPATIBLE:'この組み合わせは一緒に着られないよ。',
  LINK_REQUIRED:'先にアカウントをつなげてね。',INVALID_KEY:'復元キーをもう一度確かめてね。',USE_RECOVERY:'このキーは復元から使ってね。',
  SIGN_IN:'サインインしてから、もう一度試してね。',NOT_FOUND:'見つからないか、期限が過ぎたよ。',RATE_LIMIT:'少し待ってからもう一度試してね。',
  WINDOW:'同じ日の中で'+rules.notifications.minimumWindowMinutes+'分以上を選んでね。',CONCERN_CLOSED:'相談の期限が過ぎたか、すでにお話ししました。',PUSH_OFF:'配信の設定を確認できませんでした。',
  REVIEW_AGAIN:'内容が変わったか確認期限が過ぎました。もう一度確認してね。',ZONE:'地域名を確認してね。例　Asia/Tokyo',
  CLOCK:'日付と時刻を確認してね。',CLOCK_AMBIGUOUS:'夏時間の切り替えにあたります。別の時刻を選んでね。',DATE_RANGE:'これから366日以内の時刻を選んでね。',
  TABLE:'1行に名前、件数、1件の分数を入れてね。例　読書 3 10',SCHEDULE:'1行に予定と所要分数を入れてね。例　準備 15',
  ENGLISH:'英語の名詞を入れてね。',EXPRESSION:'2つの数の式を入れてね。例　12 ÷ 4',MAX_NOTES:'同じ種類は40件まで。不要な分を消してね。',
  INVALID:'入力内容をもう一度確かめてね。',PRACTICE_CLOSED:'この練習はもう終わっているよ。',END_VISIT:'おとまりを終えてから試してね。'
}
export function explain(e:unknown){
  return e instanceof Error&&explains[e.message]||'つながりませんでした。画面を開き直して、状態を確認してね。'
}

export type Query={message:string,cardId?:string,visitId?:string,peer?:string}
export type Source={id:string,now:number,version:number,expiresAt:number,visitId?:string}
export class Life {
  view!:View
  now=0
  private started=false
  private channel?:BroadcastChannel
  private journal:Journal
  private queue=Promise.resolve()
  private notice:(text:string)=>void
  changed=()=>{}
  constructor(journal:Journal,notice:(text:string)=>void){
    this.journal=journal;this.notice=notice
  }
  private pending=''
  get pendingDraw(){
    try{return this.pending||sessionStorage.getItem('draw/'+this.view.child.id)||''}catch{return this.pending}
  }
  private rememberDraw(payload:string){
    this.pending=payload
    const key='draw/'+this.view.child.id
    try{if(payload)sessionStorage.setItem(key,payload);else sessionStorage.removeItem(key)}catch{}
  }
  private async send(op:string,body:Effect,sync:boolean,signal?:AbortSignal){
    const c=this.view?.child,read=['boot','state','notices','messages','groups','roster','knowledge','notebook','openConcern','friends','visits','orders','mail','myCard','archives','debugTraits','drawHistory'].includes(op)
    const {idToken,...safe}=body
    const headers:Record<string,string>={'Content-Type':'application/json'}
    if(op==='link'&&idToken)headers.Authorization='Bearer '+idToken
    let payload=JSON.stringify(op==='boot'?{op}:{op,body:safe,scope:c.id,version:c.version,actionId:id()})
    const drawing=['draw','takeWelcome','retryDraw'].includes(op)
    if(op==='retryDraw'){
      payload=this.pendingDraw
      const prior=JSON.parse(payload)
      if(!['draw','takeWelcome'].includes(prior.op)||prior.scope!==c.id)throw Error('INVALID')
    }else if(drawing)this.rememberDraw(payload)
    const active=new AbortController()
    const cancel=()=>active.abort()
    signal?.throwIfAborted()
    signal?.addEventListener('abort',cancel,{once:true})
    const timer=window.setTimeout(cancel,8000)
    try{
      const res=await fetch('/api/life',{method:'POST',headers,cache:'no-store',
        mode:'same-origin',referrerPolicy:'origin',redirect:'error',body:payload,signal:active.signal})
      const data=await res.json() as {error:string,now:number,view:View,result:Effect}
      if(drawing&&(res.ok||res.status<500))this.rememberDraw('')
      if(!res.ok){
        if(res.status===401&&data.error!=='IDENTITY'||data.error==='STALE_SESSION'){remember();if(this.started)location.reload()}
        if(data.error==='STALE'&&op!=='state')await this.send('state',{},true)
        throw Error(data.error)
      }
      if(data.result.deletedAccount||data.result.loggedOut||data.result.switched||data.result.linked||data.view?.mock)remember()
      else remember(data.view.child)
      if(data.result.deletedAccount){
        this.channel?.postMessage('account')
        await this.journal.forget(data.result.ids as string[])
        return data.result
      }
      this.view=data.view;this.now=data.now
      if(sync&&op!=='boot'&&c.id===this.view.child.id)await this.syncHat()
      this.changed()
      if(!read&&op!=='turn'&&op!=='welcome')this.channel?.postMessage(data.result.switched||data.result.linked||data.result.loggedOut?'account':'state')
      return data.result
    }finally{
      clearTimeout(timer);signal?.removeEventListener('abort',cancel)
    }
  }
  act(op:string,body:Effect={},sync=true,signal?:AbortSignal){
    const result=this.queue.then(()=>this.send(op,body,sync,signal))
    this.queue=result.then(()=>{},()=>{})
    return result
  }
  async start(){
    const open=async()=>{
      const {confirmSession}=await this.act('boot')
      // Cookieを保存できない端末で再読込を繰り返したり、旧データを一時ゲストへ移したりしない。
      if(confirmSession)await this.act('state',{},false)
      await this.journal.open(this.view.child.id,!this.view.mock&&!this.view.identity?.emulator&&this.view.mode==='demo',this.view.identity?.emulator?'emulator':this.view.mock?'mock':this.view.mode)
      const m=this.journal.migration
      if(m?.status==='pending'&&!this.journal.memory){
        try{
          await this.act('migrate',{migrationId:m.migrationId,hat:m.hat},false)
          await this.journal.migrated()
        }catch{this.notice('旧データを端末に保全しました。移行は次に開いたときに再確認します。')}
      }
      if(m?.unverified)this.notice('旧データの未確認の数値は端末で保全し、成長や購入には加えていません。')
      await this.syncHat()
    }
    if(navigator.locks)await navigator.locks.request('room/start',open)
    else await open()
    this.started=true
    if(typeof BroadcastChannel!=='undefined'){
      this.channel=new BroadcastChannel(this.view.mock?'soramaru-mock':'soramaru-growth')
      this.channel.onmessage=e=>{
        if(e.data==='account'){remember();location.reload()}
        else void this.act('state').catch(()=>{})
      }
    }
  }
  async relay(body:Query,signal:AbortSignal,validateOnly=false){
    const res=await fetch('/api/relay',{method:'POST',headers:{'Content-Type':'application/json'},mode:'same-origin',referrerPolicy:'origin',
      cache:'no-store',redirect:'error',body:JSON.stringify({scope:this.view.child.id,body,validateOnly}),signal})
    if(!res.ok)throw Error('RELAY')
    return await res.json() as {valid:boolean,version?:number,message?:string,source?:Source}
  }
  async syncHat(){
    const headSlot=this.view.child.look.head==='straw_hat'?'straw_hat':'none'
    if(this.journal.state.characterState.headSlot===headSlot)return
    await this.journal.update(s=>{
      if(s.characterState.headSlot===headSlot)return false
      s.characterState={headSlot,revision:s.characterState.revision+1,updatedAt:this.now}
      return true
    })
  }
  async gift(item:string){
    if(item==='hat_off'){
      const look={...this.view.child.look};delete look.head
      await this.act('outfit',{look},false)
    }else await this.act('gift',{item},false)
  }
  async talk(r:RequestBody,signal:AbortSignal,generate:()=>Promise<Answer>){
    const body={message:r.message,turnId:r.turnId,conversationId:r.conversationId}
    const context=await this.act('turn',body,true,signal)
    signal.throwIfAborted()
    const reply=context.answer as Answer|undefined??await generate()
    signal.throwIfAborted()
    await this.act('talked',{...body,reply:reply.finalText},true,signal).catch(e=>this.notice('会話の保存と成長を確認できませんでした。'+explain(e)))
    return reply
  }
  close(){this.channel?.close()}
}
