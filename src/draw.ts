import {pool,wardrobe,type Look} from './catalog.ts'
import {rules} from './rules.ts'
import {card,date,icon,node,note,row,text,title,type Panels} from './panels.ts'
import type {Draw,drawHistory} from '../server/draw.ts'

const E=rules.economy
const tile=(item:string)=>node('div','tile',icon(item),note(wardrobe[item].rarity!),node('span','',wardrobe[item].name))
const name=(d:Draw)=>d.kind==='welcome'?'お迎え':d.price?d.items.length+'回　−'+d.price+'P':d.kind+'チケット'

export async function lottery(p:Panels){
  const active=p.screen('お洋服のガチャ')
  const back=()=>lottery(p)
  const {wallet:w,mode}=p.life.view
  const use=(op:string,body={})=>async()=>{
    try{
      const response=await p.life.act(op,body)
      if(!active())return
      if(!response.draw)return back()
      const d=response.draw as Draw
      p.screen('お迎えしたお洋服',back)
      const b=p.button('着せ替えで試す',()=>{
        const item=d.items[0],look:Look={[wardrobe[item].slot]:item}
        p.wardrobe(look,false,back)
      },'primary')
      p.main.append(card(title(name(d)),node('div','items',...d.items.map(tile)),row(b,p.button('ガチャに戻る',back))),
        note('持ち物に加わりました。着替えを確定するまで、今の姿はそのままです。'))
    }catch(e){if(active())await back();throw e}
  }
  const history=p.button('獲得履歴・持っている数',async()=>{
    const {history,counts}=await p.life.act('drawHistory') as Awaited<ReturnType<typeof drawHistory>>
    if(!active())return
    p.screen('獲得履歴',back)
    p.main.append(card(title('ガチャで集めたお洋服'),...Object.entries(counts).map(([k,n])=>text(wardrobe[k].name+' × '+n))),
      note('新しい結果から20件まで表示します。'))
    for(const d of history)p.main.append(card(title(name(d)),note(date(d.at)),text(d.items.map(k=>wardrobe[k].name).join('・'))))
  })
  p.main.append(card(title('つかえるポイント　'+(w.free+w.paid).toLocaleString('ja-JP')+'P'),
    note((mode==='demo'?'デモ用です。':'')+'同じ衣装は数が増えます。換金・譲渡はできません。'),history))
  if(p.life.pendingDraw){
    p.main.append(card(title('前回の結果を確認します'),text('通信が途切れた場合、前回の操作を同じ番号でもう一度送ります。二重に消費しません。'),
      p.button('前回の結果を確かめる',use('retryDraw'),'primary')))
    return
  }
  if(!w.first){
    const candidate=w.preview
    p.main.append(card(title('はじめてのお迎え　無料'),
      note('SR 80%・SSR 20%の専用抽選。引き直しは無料、決定後は1着だけ受け取れます。'),
      candidate&&tile(candidate.item),
      row(p.button(candidate?'引き直す':'候補を見る',use('previewDraw',{pool:E.pool})),
        candidate&&p.button('この衣装ではじめる',use('takeWelcome',{pool:E.pool,previewId:candidate.id}),'primary'))))
  }
  const spin=(kind:string)=>use('draw',{kind,pool:E.pool})
  const rates=node('details','',node('summary','','排出対象と確率をみる'))
  for(const [r,rate] of Object.entries(E.rates)){
    const items=pool.filter(k=>wardrobe[k].rarity===r)
    rates.append(title(r+'　'+rate+'%（各'+rate/items.length+'%）'),node('div','items',...items.map(tile)))
  }
  rates.append(note('同じレア度の中は均等です。お迎え・SR以上保証枠はSR 80%・SSR 20%、SSR確定時はSSRのみ。品ぞろえ '+E.pool))
  p.main.append(card(title('お空のコレクション'),rates,
    note('SSRが出ていない回数　'+w.pity+'回。'+E.guaranteed+'回目で必ずSSRが出ます。SSRが出たら最初から。'),
    note('10回のうち、最初の9回にSR以上がなければ最後にSR以上を保証。SSR確定が優先です。'),
    row(p.button('1回　'+E.single+'P',spin('one'),'primary',w.free+w.paid<E.single),
      p.button('10回　'+E.ten+'P',spin('ten'),'primary',w.free+w.paid<E.ten))),
    card(title('チケットを使う'),note('ポイントも保証の回数も変わりません。'),
      row(...(['SR','SSR'] as const).map(k=>p.button(k+(k==='SR'?'以上':'確定')+'　'+w.tickets[k]+'枚',spin(k),'chip',!w.tickets[k])))))
}
