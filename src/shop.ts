import {books,inventory,products} from './catalog.ts'
import {bookIcon,card,date,icon,node,note,row,text,title,type Panels} from './panels.ts'
import {account} from './social.ts'
import {rules,relations,day} from './rules.ts'
import type {Bill,contract,quote} from '../server/billing.ts'
import type {Order} from '../server/commerce.ts'

const statuses={pending:'未払い',paid:'支払確認済み',failed:'決済失敗',cancelled:'取消済み',expired:'期限切れ',refunded:'模擬返金済み',revoked:'使用権の失効'}
const caution='PCだけの模擬決済です。実際の支払い・返金はありません。育成や持ち物も通常版と別です。'
const names=(items:string[])=>items.map(k=>inventory[k].name).join('、')

const E=rules.economy
const subscription={pending:'確認待ち',active:'有効',ending:'解約予約済み',ended:'期間終了',...Object.fromEntries(Object.entries(statuses).filter(([k])=>k!=='pending'))} as Record<string,string>
const productName=(o:Order)=>o.bill?.product==='points'?'ポイント購入':o.bill?'期間プラン':products[o.product].name
const details=(b:Bill)=>b.product==='points'?'有償 '+b.base+'P ＋ 無償 '+b.bonus+'P（なかよし倍率 '+(b.percent/100).toFixed(2)+'倍）':
  '第'+b.period+'期間　'+b.duration/day+'日間・無償 '+b.points+'P（送付不可）'
const distribution='支払確定時の友だちへ、基準Pのうち'+Object.values(relations).map(v=>v.name+'最大'+v.rate+'%').join('、')+
  '。親密度0でその半分、100で満額。応援中の共同ウォレットへは'+E.groupRate+'%。運営が別に発行する無償Pで、再送付はできません。受取人には付与分が見え、購入額を推測できる場合があります。'

export async function shop(p:Panels){
  if(!p.life.view.mock)return
  const active=p.screen('模擬のお店')
  p.main.append(card(title('試してみよう'),text(caution),note('購入で親密さや習得度は増えません。品物は友だちに譲渡できません。')))
  if(!p.me.linked){
    p.main.append(p.button('試験用アカウントをつなぐ',()=>account(p),'primary'))
    return
  }
  const list=async()=>await p.life.act('orders') as {orders:Order[],contract?:Awaited<ReturnType<typeof contract>>}
  const {orders,contract:c}=await list()
  if(!active())return
  const back=()=>shop(p)
  const review=(o:Order,refund=false)=>{
    const visible=p.screen(refund?'模擬返金の確認':'模擬注文の確認',back)
    const finish=(action:string)=>async()=>{
      await p.life.act('mockCheckout',{orderId:o.orderId,action})
      if(!visible())return
      await back()
      p.status('模擬の注文履歴で結果を確認できます。')
    }
    const late=p.life.now>=o.expiresAt
    p.main.append(card(title(productName(o)),text(o.bill?details(o.bill):names(o.lines.map(l=>l.item))),title('合計 '+o.amount+' 円（JPY）'),
      note('注文 '+o.orderId.slice(0,8)+'　'+date(o.createdAt)),text(caution),
      !refund&&o.bill?.product==='points'&&note(distribution),
      refund?note(o.bill?'元の購入分と特典、配賦、送付先の残りが取り消されます。消費分は未回収として記録します。':'この注文だけの品は使えなくなります。覚えたことは残ります。'):
        note('確認期限　'+date(o.expiresAt)+(o.bill?'。決済通知の確認後に付与します。':'。購入後、着せ替えや読書を選べます。')),
      refund?row(p.button('やめる',back),p.button('この注文を模擬返金',finish('refunded'),'warn')):
        row(p.button('注文を取り消す',finish('cancelled')),o.bill&&p.button('支払失敗を試す',finish('failed')),p.button(late?'期限を再確認':'模擬決済を確定',finish('paid'),'primary'))))
  }
  const start=async(product:string,quoteId?:string,open=active)=>{
    const {orderId}=await p.life.act('beginOrder',{product,quoteId})
    const current=(await list()).orders.find(o=>o.orderId===orderId)
    if(open()&&current)review(current)
  }
  const price=async()=>{
    const {quote:q}=await p.life.act('quote') as Awaited<ReturnType<typeof quote>>
    if(!active())return
    const shown=p.screen('ポイントのお見積り',back)
    p.main.append(card(title(details(q)),text('合計 '+q.price+' 円（JPY）'),note(date(q.expiresAt)+' まで。倍率はこの見積りで固定されます。'),
      text(caution),note(distribution),row(p.button('やめる',back),p.button('見積りで注文へ',()=>start('points',q.id,shown),'primary'))))
  }
  const unpaid=orders.find(o=>o.product==='points'&&o.status==='pending'&&o.expiresAt>p.life.now)
  const current=c?.phase==='active'||c?.phase==='ending'
  p.main.append(card(title('ポイント　'+E.purchase.price+' 円'),text('基準 '+E.purchase.base+'P ＋ なかよしボーナス'),
    unpaid?p.button('見積り済みの注文へ',()=>review(unpaid)):p.button('ポイントを見積もる',price,'primary')),
    card(title('期間プラン　'+E.monthly.price+' 円'),text(E.monthly.days+'日ごとに無償 '+E.monthly.points+'P'),
      note('送付・配賦の対象外です。期間終了後に手動で更新できます。自動請求はありません。'),
      c&&text('契約　'+subscription[c.phase]+(c.end?'　'+date(c.end)+' まで':'')),
      c?.phase==='active'&&p.button('期間末で解約',async()=>{
        await p.life.act('stopRenewal',{orderId:c.orderId})
        if(active())await back()
      }),!current&&p.button(c?.phase==='ended'&&!c.stop?'期間を更新する':'期間プランの注文へ',()=>start('monthly'))),
    title('買い切りのお品物'))
  for(const [product,s] of Object.entries(products)){
    const owned=s.items.every(k=>p.c.owned.includes(k))
    const pending=orders.find(o=>o.product===product&&o.status==='pending'&&o.expiresAt>p.life.now)
    const begin=async()=>{
      if(pending)return review(pending)
      await start(product)
    }
    const shared=s.items.filter(k=>p.c.owned.includes(k))
    const sample=s.items[0]
    p.main.append(card(node('div','bookline',books[sample]?bookIcon(sample):icon(sample),
      node('div','',title(s.name+'　'+s.price+' 円'),s.items.length>1?note(names(s.items)):note(books[sample]?'英語と段取りを学べる全8単元':'くびもとの飾りを外して着るお洋服'))),
      !!shared.length&&note('すでに所持　'+names(shared)+'。重複しても効果は増えません。'),
      row(p.button(owned?'所持中':pending?'確認に戻る':'注文内容を見る',begin,'primary',owned),
        s.items.some(k=>!books[k])&&p.button('試着',()=>p.wardrobe(s.items.includes('cape')?{body:'cape'}:{head:'beret',hand:'diary'})))))
  }
  p.main.append(row(p.button('着せ替えへ',()=>p.wardrobe()),p.button('本棚へ',p.bookshelf)),title('模擬の注文履歴'),p.button('注文を再確認',back))
  if(!orders.length)p.main.append(note('まだ注文はありません。'))
  for(const o of orders.toReversed()){
    const pending=o.status==='pending'
    p.main.append(card(title(productName(o)+'　'+o.amount+' 円'),text(statuses[o.status]),o.bill&&note(details(o.bill)),
      note(date(o.createdAt)+'　注文 '+o.orderId.slice(0,8)),pending&&p.button('注文を確認',()=>review(o)),o.status==='paid'&&p.button('模擬返金へ',()=>review(o,true))))
  }
}

export function points(p:Panels){
  p.screen('ポイントの内訳')
  const {wallet:w,mock,mode}=p.life.view
  p.main.append(card(title((mode==='demo'?'デモ用　':'')+(w.free+w.paid).toLocaleString('ja-JP')+'P'),
    text('無償　'+w.free.toLocaleString('ja-JP')+'P\n有償　'+w.paid.toLocaleString('ja-JP')+'P'),
    note('今日のログイン　＋'+w.earned+'P（連続'+w.streak+'日目）。初日分は初期残高に含まれます。'),
    w.debt>0&&note('取消分のうち、使用済みで未回収の分　'+w.debt+'P')),
    card(title('ポイントの購入'),text(mock?caution:'現在、販売はお休みしています。実際の支払いは発生しません。'),
      mock&&p.button('模擬のお店',()=>shop(p),'primary')))
}
