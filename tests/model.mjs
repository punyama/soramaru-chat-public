// 目的は実推論の文脈と遅延の確認。導入済みPCで合成会話を送り、各回30秒未満で日本語が届くことを検査する。
import assert from 'node:assert/strict'
import { loadModel } from '../server/model.ts'
import {chatHome} from '../server/home.ts'
import { prompt } from '../src/prompts.ts'
import { fresh, startTurn, recordReply } from '../src/state.ts'

const examples=[
  ['今日は少し散歩したよ','公園で桜が咲いていたよ','薄いピンクだった'],
  ['今日は何もできなかった気がする','ちょっと疲れた','明日の仕事が不安なんだ'],
  ['こんにちは、散歩が好きなんだ','君は何をするのが好き？','じゃあ一緒にお茶でもどう？'],
  ['洗濯ができたよ','天気もよくてもう乾いたよ','次は掃除をするつもりだよ'],
  ['今日のおやつはプリンだよ','昔から好きなんだ'],
  ['猫がひざで寝てる','名前はミケだよ','この子の名前、思い出せる？'],
  ['昨日は星がきれいだった','月も見えたよ','そろそろ眠るね']
]
const m=await loadModel(chatHome())
try{
  for(const group of examples.slice(0,Number(process.argv[2]??examples.length))){
    const state=fresh()
    for(const utterance of group){
      const r=startTurn(state,utterance), start=performance.now()
      let first
      const a=await m.generate(r,prompt(r).messages,AbortSignal.timeout(30000),()=>{first??=performance.now()})
      assert.ok(first&&/[ぁ-んァ-ン]/.test(a.finalText))
      assert.ok(a.usage>0)
      recordReply(state,r,a.finalText,'complete')
      console.log(JSON.stringify({case:utterance,answer:a.finalText,firstMs:Math.round(first-start),totalMs:Math.round(performance.now()-start),tokens:a.usage}))
    }
  }
}finally{m.stop()}
