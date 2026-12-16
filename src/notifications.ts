import {rules} from './rules.ts'
import type {Ledger} from '../server/wallet.ts'
import {roomWorker} from './offline.ts'
import {card,date,field,note,row,select,text,title,type Panels} from './panels.ts'

export async function concern(p:Panels,eventId?:string){
  const active=p.screen('お知らせ')
  let rewards:Pick<Ledger,'kind'|'delta'|'at'|'balance'>[]=[]
  if(eventId){
    const result=await p.life.act('openConcern',{eventId})
    if(!active())return
    if(!result.available){
      p.main.append(card(title('このお話は開けないよ'),text('期限が過ぎたか、すでにお話ししたか、別のアカウント宛てです。')))
      return
    }
  }else rewards=(await p.life.act('notices')).rewards as typeof rewards
  if(!active())return
  const {notifications:{queue},wallet:w}=p.life.view
  const visible=eventId?queue.filter(q=>q.id===eventId):queue
  if(visible.length)p.main.append(note('どれを選んでも大丈夫。お礼は無償'+rules.economy.question+'Pと経験です。'))
  for(const current of visible){
    const choose=(choice:number)=>async()=>{
      const value=await p.life.act('answerConcern',{eventId:current.id,choice})
      if(active())p.reply(String(value.thanks)+' ＋'+rules.economy.question+'P','joy')
    }
    p.main.append(card(note(date(current.opensAt)+' の相談'),title(current.question),
      ...current.choices.map((body,i)=>p.button((i+1)+'　'+body,choose(i+1),'route answer')),
      p.button('見送る',async()=>{
        await p.life.act('dismissConcern',{eventId:current.id})
        if(active())p.reply('またゆっくりお話ししようね。')
      })))
  }
  if(!visible.length)p.main.append(card(title('今はのんびり過ごしているよ'),text('相談が届くとここでお話しできます。通知は使わなくても大丈夫。')))
  p.main.append(card(title('連続'+w.streak+'日目　今日のお礼 ＋'+w.earned+'P'),
    note('初日分は最初のポイントに含まれます。7日ごとにSR以上、30日ごとにSSRのチケットを贈ります。'),
    note('日本時間の1・5・9・13・17・21時に届き、未回答は新しい3件まで残ります。おやすみ中は届きません。')))
  p.main.append(p.button('相談の時間と通知',()=>settings(p)))
  if(!eventId){
    const label:Partial<Record<Ledger['kind'],string>>={question:'相談のお礼',login:'ログイン',streak:'連続ボーナス',ad:'動画のお礼',
      bonus:'なかよしボーナス',purchase:'ポイント購入',subscription:'期間プラン',allocation:'交流ボーナス',received:'お手紙'}
    if(rewards.length)p.main.append(card(title('最近受け取ったポイント'),
      ...rewards.map(r=>note(date(r.at)+'　'+label[r.kind]+'　'+(r.balance==='free'?'無償':'有償')+' ＋'+r.delta+'P'))))
    p.main.append(card(title('運営からのお知らせ'),text('お迎えの衣装はプレゼントから選べます。決めるまでは無料で引き直せます。'),
      note('友だちやお手紙は、設定でアカウントをつないでから使えます。チャットは定型の体験版です。')))
  }
}

function permission(){
  if(!isSecureContext||!('serviceWorker' in navigator)||!('Notification' in window)||!('PushManager' in window))return 'unavailable'
  return Notification.permission
}
export function settings(p:Panels){
  p.screen('相談の時間と通知',()=>concern(p))
  const {zone,start,end,weekly,publicKey,enabled}=p.life.view.notifications
  const begin=field('開始',start),finish=field('終了',end),location=field('タイムゾーン',zone,64)
  for(const k of [begin,finish])k.control.setAttribute('type','time')
  const n=rules.notifications,limits=Array.from({length:n.maxPushPerRolling7Days},(_,i)=>[i+1,(i+1)+'件'])
  const freq=select('7日間の上限',Object.fromEntries(limits),String(weekly))
  p.main.append(card(title('端末に通知してよい時間'),note(`相談は日本時間で届きます。指定した地域の時間外は通知をお休みします。24時間に最大${n.maxPushPerRolling24Hours}件。時間帯は同じ日の中で${n.minimumWindowMinutes}分以上を選んでね。`),
    row(begin.el,finish.el),location.el,freq.el,
    p.button('時間と頻度を保存',async()=>{
      await p.life.act('noticeSettings',{zone:location.control.value,start:begin.control.value,end:finish.control.value,weekly:Number(freq.control.value)})
      settings(p);p.status('相談の時間と頻度を保存しました。')
    },'primary')))
  const permissionState=permission()
  const description=permissionState==='unavailable'?'この環境では通知を使えません。':
    permissionState==='denied'?'ブラウザーの設定で通知がオフになっています。':
    !publicKey?'サーバーの配信設定がありません。':enabled?'相談の通知はオンです。':'通知はオフです。'
  const turnOn=p.button(enabled?'この端末も登録する':'通知を受け取る',async()=>{
    if(!publicKey)return
    const response=await Notification.requestPermission()
    if(response!=='granted'){settings(p);p.status('通知をオンにせずに続けられます。');return}
    const registration=await roomWorker()
    const bytes=Uint8Array.from(atob(publicKey.replaceAll('-','+').replaceAll('_','/')+'='),c=>c.charCodeAt(0))
    const subscription=await registration.pushManager.getSubscription()??await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes})
    await p.life.act('pushOn',{subscription:subscription.toJSON()})
    settings(p);p.status('登録しました。時刻や到着は端末と通信の状態によります。')
  },'primary',permissionState==='denied'||permissionState==='unavailable'||!publicKey)
  p.main.append(card(title('端末への通知'),text(description+' お部屋で同じ相談を読めます。'),
    note('iPhone・iPadでは、共有ボタンからホーム画面に追加して、そのアイコンから開いてね。'),
    note('ロック画面は短いお知らせだけ。'+n.pauseAfterDays+'日以上交流がない間は休止し、予定のリマインドは別に管理します。'),
    row(turnOn,enabled&&p.button('全端末の通知を停止',async()=>{
      await p.life.act('pushOff')
      if('serviceWorker' in navigator)try{
        const reg=await navigator.serviceWorker.getRegistration('/')
        await (await reg?.pushManager.getSubscription())?.unsubscribe()
      }catch{ /* サーバーの停止は確定済み。 */ }
      settings(p);p.status('全端末への相談通知を止めました。')
    }))))
}
