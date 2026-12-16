import { localReply } from './conversation.ts'
import { gifts, type RequestBody } from './state.ts'

export type Message={role:'system'|'user'|'assistant',content:string}
const encoder=new TextEncoder()
// テンプレート用の余裕を含む保守的な予約。実績は推論応答のusageで精算する。
const cost=(message:Message)=>encoder.encode(message.content).length+16
export const OUTPUT_LIMIT=512
export function prompt(r:RequestBody,facts='') {
  const hat=r.characterState.headSlot==='straw_hat'?'麦わら帽子をかぶっている':'帽子をかぶっていない'
  const events=r.history.filter(e=>e.kind==='gift').map(e=>e.action==='remove'?'帽子を外した':gifts[e.giftId]+'をもらった')
  const system:Message={role:'system',content:
    'あなたは子ペンギンのそらまる。一人称はぼく。自然な日本語だけで、優しく短く1〜2文。'+
    '相手が教えてくれた事実だけをもとに聞き手として答えます。質問は一つまで。'+
    '例「おかえり。どんな景色が見えたの？」話者名・絵文字・履歴の引用は不要。公式や作者を名乗らない。危険な助言、専門判断、外部操作、贈り物の要求は避ける。'+
    '現在は'+hat+'。直近の記録は'+(events.join('、')||'なし')+'。会話文で状態は変わらない。'+facts}
  // 端末内の判定だけを借り、利用者の発言をシステム指示に混ぜない。
  if(localReply(r).emotion==='neutral')system.content+='自分を責める言葉には同意せず、気持ちを受け止める。励ましや助言より、静かに寄り添う言葉を。例「そっか。ここで一緒にひと休みしようね。」'
  const current:Message={role:'user',content:r.message}
  const history:Message[]=[]
  let tokens=cost(system)+cost(current)+32
  for(const item of r.history.toReversed()){
    if(item.kind!=='turn') continue
    const user:Message={role:'user',content:item.user},reply:Message={role:'assistant',content:item.reply}
    const next=tokens+cost(user)+cost(reply)
    if(next>8192) break
    history.unshift(user,reply)
    tokens=next
  }
  if(tokens>8192) throw new RangeError('INVALID_INPUT')
  return {messages:[system,...history,current],tokens}
}
