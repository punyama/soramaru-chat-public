import {rules} from './rules.ts'
import {id} from './state.ts'
import {card,date,field,node,note,row,select,text,title,type Panels,type Action} from './panels.ts'
import type {mail} from '../server/correspondence.ts'

export const who=(name:string,key:string)=>name+' ･ '+key.slice(0,8)
const starts:Record<string,string>={'お手紙':'こんにちは。今日は、','ありがとう':'ありがとう。','ごめんね':'ごめんね。','好きな気持ち':'少し、私の気持ちを伝えてもいいかな。','お誘い':'今度、よかったら一緒にお出かけしませんか。'}
const categories={'近況':'近況','悩み':'悩み','思い出':'思い出'}
const phases={queued:'配信待ち',delivered:'お届け済み',failed:'届きませんでした',canceled:'取り消し済み'}
type Review={points:number,breakdown?:{free:number,paid:number},from:string,fromName:string,to:string,toName:string,purpose:string,body:string,destination:string,duration?:number,visitId?:string}

export function compose(p:Panels,c:{id:string,name:string},share:boolean,back:Action){
  const key=id(),op=share?'share':'letter'
  const {shareCardHours,shareCardDefaultExpiresHours,maxCardLength,maxLetterLength}=rules.social
  const message=field(share?'共有する文章':'お手紙の本文','',share?maxCardLength:maxLetterLength,true)
  const points=field('添えるポイント（任意）','0',4)
  points.control.inputMode='numeric'
  const w=p.life.view.wallet
  const reason=select(share?'種類':'目的',share?categories:Object.fromEntries(Object.keys(starts).map(k=>[k,k])))
  const choices=Object.fromEntries(shareCardHours.map(h=>[h,h>24&&h%24===0?h/24+'日間':h+'時間']))
  const duration=select('共有する期間',choices,String(shareCardDefaultExpiresHours))
  const stay=p.life.view.stay,restricted=share&&stay?.peer===c.id
  const limit=select('伝えていい場所',{stay:'今回の訪問中だけ',direct:'いつでも（指定の期間内）'})
  const form=()=>{
    const active=p.screen(share?'共有カード':'お手紙を書く',back)
    const assist=p.button('書き出しを手伝って',()=>{
      const v=message.control,prefix=starts[reason.control.value]
      if(!v.value.startsWith(prefix)&&prefix.length+v.value.length<=v.maxLength)v.value=prefix+v.value
      v.focus()
    })
    const check=async()=>{
      const amount=points.control.value.trim()||'0'
      if(!share&&!/^\d{1,4}$/.test(amount))throw Error('AMOUNT')
      const data={id:key,peer:c.id,body:message.control.value,
        ...share?{category:reason.control.value,duration:duration.control.value,visitId:restricted&&limit.control.value==='stay'?stay!.id:undefined}
          :{purpose:reason.control.value,points:Number(amount)}}
      const {proof,review:r}=await p.life.act(op,data) as {proof:string,review:Review}
      if(!active()||!proof)return
      const visible=p.screen(share?'共有の確認':'お届けの確認',form)
      p.main.append(card(title('宛先　'+who(r.toName,r.to)),text('差出人　'+who(r.fromName,r.from)),text('届け先　'+r.destination),
        r.duration!==undefined&&note('確定から'+r.duration+'時間まで'+(r.visitId?'（今回の訪問中だけ）':'')+'。再共有は許可しません。'),
        title(r.purpose),node('p','stationery',r.body),
        r.breakdown&&text('添付 '+r.points+'P（無償 '+r.breakdown.free+'P・有償 '+r.breakdown.paid+'P）'),
        r.points>0?note('お届け後、本文を撤回してもポイントは戻りません。'):undefined,note(share?'後から取り消せます。すでに読んだ内容までは消せません。':'未開封なら撤回できます。既読通知は送りません。'),
        row(p.button('書き直す',form),p.button(share?'この内容だけ共有する':'このお手紙を届ける',async()=>{
          await p.life.act(op,{...data,proof})
          if(!visible())return
          await inbox(p,back)
          p.status(share?'あなたが確認した文章だけを預けました。':'お手紙を預かりました。お届け状況はここで確認できます。')
        },'primary'))))
    }
    p.main.append(card(title(who(c.name,c.id)+' へ'),reason.el,!share&&assist,message.el,
      !share&&points.el,!share&&note('手紙は無料です。送れるのは無償 '+w.sendFree+'P、有償 '+w.sendPaid+'P。無償から使います。初回・広告・特典の分は送れません。'),
      !share&&note('1通'+rules.economy.letterMax+'Pまで。今日の送付上限の残り '+w.sendLeft+'P。'),
      share&&duration.el,restricted&&limit.el,note(share?'本人に伝えてよい範囲だけを書いてね。第三者の個人情報は控えてね。':'相手が返事をしなくても親密さは変わりません。'),
      p.button('確認画面へ',check,'primary')))
  }
  form()
}

export async function inbox(p:Panels,back:Action){
  const active=p.screen('お届け箱',back)
  const {cards,letters}=await p.life.act('mail') as Awaited<ReturnType<typeof mail>>
  if(!active())return
  const refresh=()=>inbox(p,back)
  const act=(op:string,id:string)=>async()=>{
    await p.life.act(op,{id})
    if(p.dialog.open)await refresh()
  }
  p.main.append(row(p.button('受信を確認',refresh),p.button('友だちを選ぶ',back)),title('共有中のカード'))
  if(!cards.length)p.main.append(note('いま預かっているカードはありません。'))
  for(const c of cards){
    const read=async()=>{
      if(!c.own){
        if(c.visitId&&!await p.visit(c.visitId))return
        if(!c.visitId)p.dialog.close()
        await p.ask({message:'共有カードを聞かせて',cardId:c.id,peer:c.peer,visitId:c.visitId})
        return
      }
      const {body}=await p.life.act('myCard',{id:c.id})
      if(!active()||!body)return
      p.screen('共有した文章',refresh)
      p.main.append(card(title(who(c.name,c.peer)+' へ'),node('p','stationery',String(body)),p.button('共有を取り消す',act('revoke',c.id),'warn')))
    }
    p.main.append(card(title(who(c.name,c.peer)+(c.own?' へ':' から')),text(c.category+'　'+date(c.expiresAt)+' まで'+(c.visitId?'　訪問中だけ':'')),
      row(p.button(c.own?'本文を確認':'お話を聞く',read),c.own&&p.button('共有を取り消す',act('revoke',c.id),'warn'))))
  }
  p.main.append(title('お手紙'),note('既読通知はオフです。すでに開封された手紙は撤回できません。'))
  if(!letters.length)p.main.append(note('まだお手紙はありません。'))
  for(const l of letters.sort((a,b)=>b.at-a.at)){
    const read=async()=>{
      const result=await p.life.act('openLetter',{id:l.id})
      if(!active()||!result.body)return
      p.screen(l.own?'送ったお手紙':'届いたお手紙',refresh)
      p.main.append(card(title(l.own?who(l.name,l.peer)+' へ':result.fromName+'さんから預かったお手紙だよ'),
        note(l.purpose+'　'+date(l.at)+'　添付 '+l.points+'P'),node('p','stationery',String(result.body)),row(p.button('お届け箱へ',refresh),p.button('非表示にする',act('hideLetter',l.id)))))
    }
    p.main.append(card(title(who(l.name,l.peer)+(l.own?' へ':' から')),text(l.purpose+'　'+date(l.at)+'　添付 '+l.points+'P'),l.points>0&&note('本文の撤回でポイントは戻りません。'),l.own&&note(phases[l.status]),
      row(l.status!=='canceled'&&p.button('手紙を開く',read,'primary'),l.own&&['queued','delivered'].includes(l.status)&&p.button('未開封なら撤回',act('recall',l.id),'warn'),
        p.button('非表示にする',act('hideLetter',l.id)))))
  }
}
