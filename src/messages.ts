import {explain} from './life.ts'
import {who} from './mail.ts'
import {card,date,field,node,note,row,select,text,title,type Action,type Panels} from './panels.ts'
import {relations,rules} from './rules.ts'
import type {groups,messages,roster} from '../server/messages.ts'
import type {friends} from '../server/social.ts'

type Friend=Awaited<ReturnType<typeof friends>>['contacts'][number]
type Group=Awaited<ReturnType<typeof groups>>['groups'][number]
type Target={peer:string}|{group:string}
const S=rules.social

function report(p:Panels,target:Target,back:Action,message?:string){
  const active=p.screen('通報',back)
  const reason=select('理由',{spam:'迷惑行為',harassment:'嫌がらせ',privacy:'個人情報',other:'その他'})
  p.main.append(card(title(message?'この投稿を通報':'この友だちを通報'),reason.el,
    note('運営の確認用に対象と理由を記録します。相手には通知しません。'),
    row(p.button('やめる',back),p.button('通報を送る',async()=>{
      await p.life.act('report',{...target,message,reason:reason.control.value})
      if(active()){await back();p.status('通報を受け付けました。')}
    },'warn'))))
}
export function friendActions(p:Panels,c:Friend,back:Action){
  const peer=c.id,label=who(c.name,peer)
  const answer=(accept:boolean)=>async()=>{
    await p.life.act('answerRelation',{peer,proposal:c.proposal?.id,accept})
    if(p.dialog.open)await back()
  }
  const change=()=>{
    const active=p.screen('関係の変更',back)
    const options=Object.entries(relations).filter(([k])=>k!==c.category)
    const category=select('新しい関係',Object.fromEntries(options.map(([k,v])=>[k,v.name+'（'+v.limit+'人まで・最大'+v.rate+'%）'])))
    p.main.append(card(title(label),text('今の関係　'+relations[c.category].name),category.el,
      note('相手が承諾したときだけ変更します。模擬購入時は基準Pに対して、関係の率の半分〜全額が相手のボーナスになります。'),
      note('親密度はこのボーナス用の目安です。日本時間でお互いにメッセージを送った日に1回＋'+S.affinityGain+'、上限は'+S.affinityMax+'です。'),
      p.button('変更を提案する',async()=>{
        await p.life.act('relation',{peer,category:category.control.value})
        if(active())await back()
      },'primary')))
  }
  return node('div','',note(relations[c.category].name+'　親密度 '+c.affinity+' / '+S.affinityMax),
    row(p.button('メッセージ',()=>conversation(p,{peer},label,back),'primary'),!c.proposal&&p.button('関係を変更',change),
      p.button('友だちを通報',()=>report(p,{peer},back))),
    c.proposal&&text(relations[c.proposal.category].name+'への変更'+(c.proposal.by===peer?'の提案が届きました':'を提案中')),
    c.proposal&&row(c.proposal.by===peer&&p.button('変更を承諾する',answer(true),'primary'),
      p.button(c.proposal.by===peer?'変更を断る':'提案を取り消す',answer(false))))
}

async function conversation(p:Panels,target:Target,label:string,back:Action){
  const active=p.screen(label,back)
  const draft=field('メッセージ本文','',S.maxMessageLength,true)
  const list=node('div',''),notice=note('')
  notice.setAttribute('role','status')
  let cursor:string|undefined,previous='',request=0
  const refresh=async(before?:string)=>{
    const count=++request
    try{
      const data=await p.life.act('messages',{...target,before}) as Awaited<ReturnType<typeof messages>>
      if(!active()||request!==count)return
      cursor=before
      const updated=JSON.stringify(data)
      if(previous===updated)return
      previous=updated
      notice.textContent=before?'過去の投稿を表示中':data.items.length?'新しい順に表示中':'まだメッセージはありません。'
      list.replaceChildren()
      if(before)list.append(p.button('最新へ戻る',()=>refresh()))
      for(const m of data.items){
        const remove=async()=>{
          if(!window.confirm('このメッセージを削除しますか？'))return
          await p.life.act('removeMessage',{...target,message:m.id})
          if(active())await refresh(cursor)
        }
        list.append(card(note((m.from===p.me.id?'あなた':who(m.name,m.from))+'　'+date(m.at)),text(m.text),
          row(m.canDelete&&p.button('投稿を削除',remove,'warn'),
            m.from!==p.me.id&&p.button('投稿を通報',()=>report(p,target,()=>conversation(p,target,label,back),m.id)))))
      }
      if(data.next)list.append(p.button('前の投稿を見る',async()=>{await refresh(data.next);if(active())p.main.scrollTop=0}))
    }catch(e){
      if(!active()||request!==count)return
      previous='';list.replaceChildren();notice.textContent=explain(e)
      if(e instanceof Error&&e.message==='NOT_FOUND'){p.main.replaceChildren(notice,p.button('一覧に戻る',back));return}
    }
  }
  p.main.append(card(note(('peer' in target?'ふたりだけ。友だちを解除すると読めなくなります。':'参加者全員が、参加前の投稿も読めます。')+
    ' 個人情報は書かないでね。1通'+S.maxMessageLength+'文字、1分に'+S.maxPostsPerMinute+'件まで。'),draft.el,
    row(p.button('送信する',async()=>{
      const value=draft.control.value
      await p.life.act('post',{...target,text:value})
      if(!active())return
      if(draft.control.value===value)draft.control.value=''
      await refresh()
    },'primary'),p.button('更新する',()=>refresh()))),notice,list)
  await refresh()
  // 閲覧中の1ページだけを再確認。画面移動で終了し、入力中の本文には触れない。
  const poll=async()=>{
    if(!active()||!list.isConnected)return
    if(!document.hidden)await refresh(cursor)
    if(active())window.setTimeout(poll,15000)
  }
  if(active())window.setTimeout(poll,15000)
}

async function members(p:Panels,g:Group,back:Action){
  const active=p.screen('メンバー',back),group=g.id
  const result=await p.life.act('roster',{group}) as Awaited<ReturnType<typeof roster>>
  if(!active())return
  p.main.append(title(g.name+'　'+result.members.length+'人'))
  for(const m of result.members){
    p.main.append(card(title(who(m.name,m.id)),note(m.admin?'管理者':'メンバー'),
      g.admin&&!m.admin&&p.button('除名する',async()=>{
        if(!window.confirm(who(m.name,m.id)+' を除名しますか？ このコミュニティには再参加できません。'))return
        await p.life.act('banMember',{group,user:m.id})
        if(active())await members(p,g,back)
      },'warn')))
  }
}
export async function communities(p:Panels,parent:Action){
  const back=()=>communities(p,parent),active=p.screen('コミュニティ',parent)
  const result=await p.life.act('groups') as Awaited<ReturnType<typeof groups>>
  if(!active())return
  const run=(op:string,body:()=>Record<string,unknown>)=>async()=>{
    await p.life.act(op,body())
    if(active())await back()
  }
  p.main.append(note('参加者だけの会話です。参加前の投稿も読めます。表示名はメンバーに伝わり、退出後も投稿が残ります。'))
  for(const g of result.groups){
    const group=g.id
    const invite=async()=>{
      const {code,expires}=await p.life.act('inviteGroup',{group})
      if(!active()||!code)return
      p.screen('コミュニティへ招待',back)
      const invitation=field('参加コード',String(code),64,true)
      invitation.control.readOnly=true;invitation.control.spellcheck=false
      p.main.append(card(title(g.name),invitation.el,note(date(Number(expires))+' まで。1人だけに伝えてね。'),
        p.button('コードをコピー',async()=>{
          invitation.control.select()
          try{await navigator.clipboard.writeText(String(code));p.status('コピーしました。')}
          catch{p.status('選択したコードをコピーしてね。')}
        }),p.button('一覧へ',back)))
    }
    const leave=async()=>{
      if(window.confirm(g.name+'を退出しますか？'+(g.admin?' 最も早く参加した人が管理者になります。最後の1人なら解散します。':'')))
        await run('leaveGroup',()=>({group}))()
    }
    p.main.append(card(title(g.name),note((g.admin?'管理者':'メンバー')+'　共同ウォレット '+g.points.toLocaleString('ja-JP')+'P'+(g.support?'　応援中':'')),
      row(p.button('みんなの会話',()=>conversation(p,{group},g.name,back),'primary'),p.button('メンバーを見る',()=>members(p,g,back))),
      g.admin&&note('参加コードは1人用。新しいコードを作ると前のコードは無効になります。'),
      g.admin&&row(p.button('参加コードを作る',invite),p.button('招待を無効にする',run('cancelGroupInvite',()=>({group})))),
      note('応援できるのは1つ。模擬購入の基準Pの'+rules.economy.groupRate+'%が共同ウォレットに加わります。個人への分配はありません。'),
      row(p.button(g.support?'応援をやめる':'ここを応援する',run('supportGroup',()=>({group,support:!g.support}))),p.button('退出する',leave,'warn'))))
  }
  const name=field('コミュニティ名','',32),join=field('受け取った参加コード','',64,true)
  join.control.spellcheck=false
  p.main.append(note('参加は'+S.maxGroups+'つまで。1つのコミュニティは'+S.maxMembers+'人までです。'),
    card(title('仲間と集まる'),join.el,p.button('コードで参加する',run('joinGroup',()=>({code:join.control.value.trim()})))),
    card(name.el,p.button('コミュニティを作る',run('createGroup',()=>({name:name.control.value})))))
}
