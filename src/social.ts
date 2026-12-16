import {communities,friendActions} from './messages.ts'
import {rules} from './rules.ts'
import {jobs,rooms} from './catalog.ts'
import {card,date,field,node,note,row,select,text,title,type Panels} from './panels.ts'
import {compose,inbox,who} from './mail.ts'
import type {friends,visits,Mode} from '../server/social.ts'

const modes={room_swap:'お部屋交換',companion_visit:'おとまり'}
type Contact={id:string,name:string}

function secret(p:Panels,label:string,key:string){
  const code=field(label,key,64,true)
  code.control.readOnly=true;code.control.spellcheck=false
  return node('div','',code.el,p.button('コピーする',async()=>{
    code.control.select()
    try{await navigator.clipboard.writeText(key);p.status('コピーしました。')}
    catch{p.status('選択した文字をコピーしてください。')}
  }))
}

function sign(action:'in'|'out'){
  const a=node('a','',action==='in'?'ChatGPT でサインイン':'ChatGPT からサインアウト')
  a.href='/sign'+action+'-with-chatgpt?return_to=%2F';a.target='_top'
  return a
}
export function account(p:Panels){
  const active=p.screen('アカウント',p.settings)
  const me=p.me,name=field('友だちに見える名前',me.name,18)
  const back=()=>account(p)
  const go=async(body:Record<string,string>)=>{
    const {select}=await p.life.act('link',body)
    if(!select){location.reload();return}
    if(!p.dialog.open)return
    const existing=select as {id:string,name:string,createdAt:number,job:string}
    p.screen('どの子と過ごしますか？',back)
    const keep=(key:string)=>async()=>{
      await p.life.act('link',{...body,keep:key,target:existing.id})
      location.reload()
    }
    p.main.append(note('選ばなかった子も保管します。経験値や所持品は合算しません。どちらを選んでも、登録済みの財布・衣装・抽選の保証を使います。ゲスト側の取得記録は別に保存し、使えなくなります。'),
      card(title(existing.name+'さんの子'),text(jobs[existing.job].name+'　'+date(existing.createdAt)),p.button('アカウントの子を使う',keep('account'),'primary')),
      card(title('この端末で育てた子'),text(jobs[p.c.job].name),p.button('端末の子を使う',keep('device'))))
  }
  const remove=async()=>{
    const {proof}=await p.life.act('deleteAccount')
    if(!active()||!proof)return
    p.screen('アカウントを削除しますか？',back)
    p.main.append(card(title('取り消せません'),text('保管中の子を含む育成、持ち物、記憶、予定、友人関係、共有と手紙を削除します。取引・取消の最小限の記録は残ります。ほかの端末にある会話はその端末で消してください。'),
      row(p.button('やめる',back),p.button('すべて削除する',async()=>{
        await p.life.act('deleteAccount',{proof});location.reload()
      },'warn'))))
  }
  if(me.linked){
    if(me.archived)p.main.append(p.button('保管中の子に会う',async()=>{
      const {children}=await p.life.act('archives')
      if(!active())return
      p.screen('保管中の子',back)
      p.main.append(note('今の子を保管して交代します。財布やガチャの保証は合算しません。'))
      for(const child of children as {id:string,job:string,createdAt:number}[]){
        p.main.append(card(title(jobs[child.job].name),note(date(child.createdAt)+' に出会った子'),p.button('この子と過ごす',async()=>{
          await p.life.act('restoreChild',{child:child.id});location.reload()
        })))
      }
    }))
    p.main.append(card(title(who(me.name,me.id)),note('連携済み　保管中の子 '+me.archived+'体'),name.el,
      row(p.button('表示名を変更',async()=>{await p.life.act('rename',{name:name.control.value});back()}),p.button('友だちと遊ぶ',()=>social(p),'primary'))),
      card(note('ログアウト後に戻るには'+(me.hosted||me.provider?'同じアカウント':'復元キー')+'が必要です。'),
        p.button('この端末でログアウト',async()=>{
          await p.life.act('logout')
          if(me.hosted&&!me.provider)sign('out').click()
          else location.reload()
        })))
  }else{
    p.main.append(card(title('ゲストで利用中'),text('育てた子や持ち物はサーバーに保存します。連携すると、同じサービスでほかの端末からも会えます。下書きは端末だけに残ります。登録前にCookieを消したり、端末を失くしたり、最長1年の利用期限が切れると復元できない場合があります。端末の設定で保存期間が短くなることもあります。')))
    const use=(method:string)=>async()=>{
      const {signIn}=await import('./identity.ts')
      if(active())signIn(p,method,back,idToken=>go({mode:'register',idToken,name:name.control.value}))
    }
    const config=p.life.view.identity
    if(config){
      p.main.append(card(title('この子を引き継ぐ'),name.el,config.emulator&&note('ローカル認証試験中。実際のメール・SMSは送信しません。'),
        row(...['Google','メール','電話番号'].map(method=>p.button(method+'で続ける',use(method))))))
      if(new URLSearchParams(location.search).get('mode')==='signIn')void use('メール')().catch(()=>p.status('メールリンクを開けませんでした。'))
    }else p.main.append(note('Google・メール・電話番号での引継ぎは未設定です。'))
    if(me.hosted&&!me.signedIn)p.main.append(card(sign('in'),note('戻ったら、もう一度この画面で連携を確定してね。')))
    else if(me.hosted)p.main.append(card(!config&&name.el,p.button('このアカウントとつなぐ',()=>go({mode:'register',name:name.control.value}),'primary'),sign('out')))
    else{
      const recovery=field('保管した復元キー','',64)
      recovery.control.setAttribute('type','password');recovery.control.spellcheck=false
      p.main.append(card(!config&&name.el,p.button('復元キーを作る',()=>{
        const key=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('')
        p.screen('復元キーを保管',back)
        p.main.append(card(title('誰にも教えないでね'),text('このキーを持つ人はあなたとして操作できます。招待コードとは別です。再表示はできません。パスワード管理アプリなどに保管してね。'),
          secret(p,'復元キー',key),row(p.button('保管したのでつなぐ',()=>go({mode:'register',key,name:name.control.value}),'primary'))))
      },'primary')),card(title('ほかの端末で育てた子がいる場合'),recovery.el,p.button('復元する子を確認',()=>go({mode:'recover',key:recovery.control.value.trim()}))))
    }
  }
  p.main.append(row(p.button(me.linked?'アカウントを削除':'ゲストのデータを削除',remove,'warn')))
}

function visit(p:Panels,peer:Contact,mode:Mode,visitId?:string){
  const back=()=>social(p)
  const active=p.screen(modes[mode],back)
  const intro=field('公開するひとこと（任意）','',80)
  const look=select('今の服を見せる',{no:'見せない',yes:'見せる'})
  const job=select('今の役割を見せる',{no:'見せない',yes:jobs[p.c.job].name+'を見せる'})
  p.main.append(card(title(who(peer.name,peer.id)+' と'+rules.social.visitDurationHours+'時間'),text(mode==='room_swap'?'自分の子が、友だちの部屋で過ごします。':'友だちの子が自宅へ。あなたの子も相手の部屋へ遊びに行きます。'),
    note('ふたりが承諾してから始まり、どちらからも途中で終了できます。いつでも自分の子に戻れます。'),
    text('共有する部屋　'+rooms[p.c.room]),look.el,job.el,intro.el,note('会話、記憶、学習、持ち物、予定は共有されません。'),
    p.button(visitId?'承諾してはじめる':'この内容で誘う',async()=>{
      await p.life.act(visitId?'acceptVisit':'offerVisit',{...visitId?{visitId}:{peer:peer.id,mode},
        intro:intro.control.value,showLook:look.control.value==='yes',showJob:job.control.value==='yes'})
      if(active())await back()
    },'primary')))
}

export async function social(p:Panels){
  if(!p.me.linked){
    p.screen('友だちと遊ぶ')
    p.main.append(card(title('友だちだけのお誘い'),text('つなげたアカウント同士で、招待コードを使って遊べるよ。電話帳やメールアドレスは使いません。'),
      p.button('アカウントをつなぐ',()=>account(p),'primary')))
    return
  }
  const active=p.screen('友だちと遊ぶ'),back=()=>social(p)
  const {contacts,invitations,blocked}=await p.life.act('friends') as Awaited<ReturnType<typeof friends>>
  const {offers,active:now}=await p.life.act('visits') as Awaited<ReturnType<typeof visits>>
  if(!active())return
  const update=(op:string,body:Record<string,unknown>)=>async()=>{
    await p.life.act(op,body)
    if(p.dialog.open)await back()
  }
  p.main.append(row(p.button('お届け箱',()=>inbox(p,back),'primary'),p.button('招待する・受ける',()=>invite(p)),p.button('コミュニティ',()=>communities(p,back)),p.button('更新',back)))
  if(now){
    const {profile,mode,id}=now
    p.main.append(card(title(who(now.name,now.peer)+' と'+modes[mode]+'中'),note(date(now.expiresAt)+' まで　'+rooms[profile.room]+(profile.job?'　'+jobs[profile.job].name:'')),
      profile.intro&&text(profile.intro),row(p.button('会いに行く',()=>p.visit(id),'primary'),p.button('ふたりの訪問を終了',update('endVisit',{visitId:id}),'warn'))))
  }
  for(const {id,name,peer,mode,expiresAt,fromMe} of offers){
    p.main.append(card(title(who(name,peer)+(fromMe?' をお誘い中':' からのお誘い')),text(modes[mode]+'　'+date(expiresAt)+' まで'),
      row(!fromMe&&p.button('内容を確認',()=>visit(p,{id:peer,name},mode,id),'primary',!!now),
        p.button(fromMe?'誘いを取り消す':'今回は断る',update('endVisit',{visitId:id})))))
  }
  if(!contacts.length)p.main.append(card(title('はじめての招待'),text('招待コードを発行して、友だちひとりだけに伝えてね。')))
  for(const c of contacts){
    const peer=c.id
    const disconnect=(block:boolean)=>()=>{
      const label=block?'ブロック':'友だちを解除'
      p.screen(label,back)
      p.main.append(card(title(who(c.name,peer)),text('訪問、共有と手紙の配信を終了します。再び友だちになっても、前の共有は復活しません。'),
        row(p.button('やめる',back),p.button(label+'する',update(block?'block':'removeFriend',{peer}),'warn'))))
    }
    p.main.append(card(title(who(c.name,peer)),note(date(c.since)+' から友だち'),friendActions(p,c,back),
      row(p.button('共有カードを作る',()=>compose(p,c,true,back)),p.button('お手紙を書く',()=>compose(p,c,false,back))),
      !now&&!offers.some(o=>o.peer===peer)&&row(...(['room_swap','companion_visit'] as const).map(mode=>p.button(modes[mode]+'に誘う',()=>visit(p,c,mode)))),
      row(p.button('友だちを解除',disconnect(false)),p.button('ブロック',disconnect(true),'warn'))))
  }
  for(const i of invitations)p.main.append(card(title('招待中　'+date(i.createdAt)),note(date(i.expiresAt)+' まで'),p.button('招待を取り消す',update('cancelInvite',{key:i.id}))))
  for(const b of blocked)p.main.append(card(title(who(b.name,b.to)),p.button('ブロックを解除',update('unblock',{peer:b.to}))))
  p.main.append(note('自分の表示名　'+who(p.me.name,p.me.id)),p.button('アカウントの管理',()=>account(p)))
}
function invite(p:Panels){
  const back=()=>social(p),active=p.screen('招待する・受ける',back)
  const received=field('受け取った招待コード','',64,true)
  received.control.spellcheck=false
  p.main.append(card(title('ひとりを招待'),note(rules.social.inviteExpiresHours/24+'日間で1回だけ使えます。招待の一覧から取り消せます。'),
    p.button('招待コードを作る',async()=>{
      const {code,expiresAt}=await p.life.act('invite')
      if(!active()||!code)return
      p.screen('招待コード',back)
      p.main.append(card(secret(p,'招待コード',String(code)),text(date(Number(expiresAt))+' まで。友だちひとりにだけ伝えてね。'),p.button('友だちの画面へ',back)))
    })),card(title('招待を受ける'),received.el,p.button('相手を確認',async()=>{
      const code=received.control.value.trim()
      const {proof,review}=await p.life.act('join',{code}) as {proof:string,review:{name:string,expiresAt:number}}
      if(!active()||!proof)return
      const open=p.screen('招待の確認',back)
      p.main.append(card(title(review.name+'さん'),text('信頼できる人から直接届いた招待ですか？ あなたの表示名を相手に伝えます。'),
        note(date(review.expiresAt)+' まで'),row(p.button('やめる',back),p.button('友だちになる',async()=>{
          await p.life.act('join',{code,proof})
          if(open())await back()
        },'primary'))))
    },'primary')))
}
