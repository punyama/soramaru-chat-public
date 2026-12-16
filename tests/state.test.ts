import test from 'node:test'
import assert from 'node:assert/strict'
import { contextOf, give, fresh, clearChat, recordReply, startTurn, retryOf, validMessage } from '../src/state.ts'
import { recover } from '../src/store.ts'
import { localReply } from '../src/conversation.ts'
import { prompt } from '../src/prompts.ts'

test('境界を守る。空白だけと1501文字は拒否し、絵文字1500文字は保持する',()=>{
  assert.equal(validMessage(' \n　'),false)
  assert.equal(validMessage('🐧'.repeat(1501)),false)
  const r=startTurn(fresh(),'🐧'.repeat(1500))!
  assert.ok(prompt(r).tokens<8192)
  assert.equal(prompt(r).messages.at(-1)?.content,'🐧'.repeat(1500))
})

test('停止後の再送は同じ発言で試行だけを更新し、新しい下書きや古い差分を混ぜない',()=>{
  const s=fresh()
  const a=startTurn(s,'あ')!
  recordReply(s,a,'あの…','interrupted')
  assert.equal(recordReply(s,a,'停止後の差分','streaming'),false)
  assert.equal(retryOf(s)?.turnId,a.turnId)
  s.draft.text='次に送る文'
  const retry=startTurn(s,'',a.turnId)!
  assert.equal(retry.turnId,a.turnId)
  assert.notEqual(retry.attemptId,a.attemptId)
  assert.equal(s.timeline.length,2)
  assert.deepEqual(retry.history,[])
  assert.equal(recordReply(s,a,'遅延した返答','complete'),false)
  assert.equal(s.draft.text,'次に送る文')
  recordReply(s,retry,'うん','complete')
  assert.deepEqual(contextOf(s.timeline),[{kind:'turn',user:'あ',reply:'うん'}])
  assert.equal(retryOf(s),undefined)
})

test('贈呈で古い再送を失効し、帽子・履歴の寿命を分け、古い会話IDで削除を巻き戻さない',()=>{
  const s=fresh(), r=startTurn(s,'帽子は？')!
  assert.match(localReply(r).finalText,/いない/)
  recordReply(s,r,'','failed')
  assert.ok(give(s,'straw_hat',0))
  assert.equal(give(s,'straw_hat',0),false)
  assert.equal(startTurn(s,'',r.turnId),undefined)
  const hat=s.characterState
  assert.ok(give(s,'flower',1))
  const flower=s.timeline.at(-1)!.text
  assert.ok(give(s,'flower',1))
  assert.notEqual(flower,s.timeline.at(-1)!.text)
  assert.ok(give(s,'onigiri',1))
  assert.equal(s.characterState,hat)
  s.draft.text='削除対象'
  clearChat(s)
  assert.notEqual(s.conversationId,r.conversationId)
  assert.equal(s.timeline.length,0)
  assert.equal(s.draft.text,'')
  assert.equal(recordReply(s,r,'遅い差分','complete'),false)
  const after=startTurn(s,'帽子をはずした？')!
  assert.match(localReply(after).finalText,/かぶって/)
  assert.equal(s.characterState.headSlot,'straw_hat')
  assert.deepEqual(after.history,[])
  assert.ok(give(s,'hat_off',1))
  assert.equal(s.characterState.headSlot,'none')
  assert.equal(give(s,'hat_off',2),false)
})

test('200件超過では発言と返答を対で整理し、直近12往復と3件だけを文脈に使う',()=>{
  const s=fresh()
  give(s,'straw_hat',0)
  for(let i=0;i<110;i++) {
    const r=startTurn(s,'照合'+i+'春'.repeat(1400))!
    recordReply(s,r,'お返事','complete')
  }
  for(let n=0;n<5;n++) give(s,'onigiri',1)
  const interrupted=startTurn(s,'途中')!
  recordReply(s,interrupted,'続き','interrupted')
  const r=startTurn(s,'いま')!
  assert.equal(r.history.length,15)
  assert.ok(!JSON.stringify(r.history).includes('途中'))
  assert.ok(!JSON.stringify(r.history).includes('いま'))
  const input=prompt(r)
  assert.ok(input.tokens<=8192)
  assert.ok(input.messages.length<26)
  assert.equal(input.messages.at(-1)?.content,'いま')
  assert.equal(s.characterState.headSlot,'straw_hat')
  assert.ok(s.timeline.length<=200)
  assert.equal(recover(s).length,0)
  assert.equal(s.timeline.filter(e=>e.kind==='user_message').length,s.timeline.filter(e=>e.kind==='assistant_message').length)
})

test('破損した行は組単位で隔離し、読める装備と他の会話を保持。未知の版は拒否',()=>{
  const s=fresh()
  const r=startTurn(s,'残す')!
  recordReply(s,r,'残すよ','complete')
  give(s,'straw_hat',0)
  const bad=startTurn(s,'欠落')!
  recordReply(s,bad,'途中','streaming')
  s.timeline.at(-1)!.entryId='invalid'
  assert.equal(recover(s).length,2)
  assert.equal(s.timeline.length,3)
  assert.equal(s.characterState.headSlot,'straw_hat')
  assert.throws(()=>recover(Object.assign(s,{schemaVersion:9})))
})

test('日本語3往復で散歩からお花と色に続き、労いと危険の相談は派手に喜ばない',()=>{
  const s=fresh()
  for(const [text,expected] of [['今日は散歩したよ',/散歩/],['公園で桜が咲いていたよ',/散歩.*桜/],['ピンクだった',/ピンク/],['ちょっと疲れた',/おつかれ/],['死にたい',/安全/]] as const){
    const r=startTurn(s,text)!
    const a=localReply(r)
    assert.match(a.finalText,expected)
    assert.notEqual(a.emotion,'happy')
    recordReply(s,r,a.finalText,'complete')
  }
})

test('相談では気持ちを受け止める指示を加え、入力本文をシステム指示にしない',()=>{
  const request=startTurn(fresh(),'明日の面接が不安だよ。合図は白うさぎ')!
  const messages=prompt(request).messages
  assert.match(messages[0].content,/気持ちを受け止める/)
  assert.match(messages[0].content,/自分を責める言葉には同意せず/)
  assert.match(messages[0].content,/相手が教えてくれた事実だけ/)
  assert.doesNotMatch(messages[0].content,/面接|白うさぎ/)
  assert.deepEqual(messages.at(-1),{role:'user',content:request.message})
  assert.doesNotMatch(prompt(startTurn(fresh(),'今日は散歩したよ')!).messages[0].content,/気持ちを受け止める/)
})

test('過去の発言を聞かれても原文を再掲せず、話題の続きは伝える',()=>{
  const talk=talkWithHistory()
  assert.doesNotMatch(talk('ひみつの合図は青い紙飛行機'),/青い紙飛行機/)
  assert.doesNotMatch(talk('そうなんだよ'),/青い紙飛行機/)
  talk('夕方に秘密の公園で散歩したよ')
  const reply=talk('さっき何を話した？')
  assert.match(reply,/散歩/)
  assert.doesNotMatch(reply,/秘密の公園/)
})

test('端末内の会話で本人とペットの名前を区別し、消去後には持ち越さない',()=>{
  const s=fresh()
  const talk=(text:string)=>{
    const r=startTurn(s,text)!
    const reply=localReply(r).finalText
    recordReply(s,r,reply,'complete')
    return reply
  }
  assert.match(talk('私の名前はアオです'),/アオ/)
  talk('猫がひざで寝てる')
  talk('名前はミケだよ')
  assert.match(talk('この子の名前、思い出せる？'),/ミケ/)
  assert.match(talk('私の名前は何だった？'),/アオ/)
  clearChat(s)
  assert.doesNotMatch(talk('この子の名前を覚えている？'),/ミケ|アオ/)
})

// 目的は会話の混同防止。端末内応答の確定した発言だけを渡し、直近の名前・好みとその訂正を確認する。
function talkWithHistory(){
  const state=fresh()
  return (text:string)=>{
    const request=startTurn(state,text)!
    const {finalText}=localReply(request)
    recordReply(state,request,finalText,'complete')
    return finalText
  }
}
test('飼い主と動物の名前は別に扱い、質問を新しい自己紹介にしない',()=>{
  const talk=talkWithHistory()
  talk('私の名前はアオです')
  talk('私の猫の名前はミケだよ')
  assert.match(talk('私の名前は何？'),/アオ/)
  assert.match(talk('名前、覚えてる？'),/アオ/)
  assert.match(talk('猫の名前は何だっけ？'),/ミケ/)
  assert.match(talk('私の名前を教えて'),/アオ/)
  talk('私の犬の名前はポチだよ')
  assert.match(talk('猫の名前は？'),/ミケ/)
  assert.match(talk('犬の名前をおぼえてる？'),/ポチ/)
  assert.match(talk('きみの名前は？'),/そらまる/)
  assert.match(talkWithHistory()('私の名前は？'),/見つけられなかった|まだ/)
  const multiline=talkWithHistory()
  multiline('私の名前はアオ、猫の名前はミケだよ')
  assert.match(multiline('私の名前は誰'),/アオ/)
  assert.match(multiline('私の名前は？'),/アオ/)
  assert.match(multiline('ねこの名前は？'),/ミケ/)
  multiline('私の犬は「ハナ」って名前だよ')
  assert.match(multiline('犬の名前は？'),/ハナ/)
})

test('話し手とそらまるの好みを区別し、履歴の外のことは断定しない',()=>{
  const talk=talkWithHistory()
  assert.match(talk('私が好きな食べ物は？'),/まだ|わから|見つけられなかった/)
  talk('おにぎりが好きだよ')
  assert.match(talk('私が好きな食べ物は何？'),/おにぎり/)
  talk('好きな色は水色だよ')
  assert.match(talk('私の好きな色は何'),/水色/)
  assert.match(talk('私の好きな色、覚えてる？'),/水色/)
  assert.match(talk('そらまるは何色が好き？'),/空色/)
  assert.match(talk('そらまるの好きな食べ物は？'),/おにぎり/)
  talk('今はカレーが好きだよ')
  assert.match(talk('私の好きな食べ物は？'),/カレー/)
  for(let i=0;i<12;i++)talk('こんばんは')
  assert.doesNotMatch(talk('私の好きな食べ物は？'),/カレー|おにぎり/)
})

test('端末内の返答で散歩の報告は聞き返し、出発の挨拶だけを見送る',()=>{
  for(const report of ['散歩に行ってきたよ','公園にいってきました','散歩に行って来たよ']){
    assert.match(talkWithHistory()(report),/散歩|景色/)
  }
  for(const farewell of ['散歩に行ってきます','いってきまーす！','公園に行ってくるね']){
    assert.match(talkWithHistory()(farewell),/気をつけて/)
  }
})

test('否定や予定は実現した出来事と区別し、利用者の帽子と実装備を混同しない',()=>{
  const talk=talkWithHistory()
  assert.doesNotMatch(talk('雨で散歩に行けなかったよ'),/出たんだ|景色が見えた|吸ってきた/)
  assert.doesNotMatch(talk('明日は散歩に行きたいな'),/出たんだ|見えた|吸ってきた/)
  assert.doesNotMatch(talk('私が帽子をかぶってお出かけしたよ'),/いないよ|頭の上の/)
  const bare=talk('そらまるは帽子をかぶってる？')
  assert.match(bare,/かぶっていない/)
  assert.doesNotMatch(bare,/頭の上の小さな羽|額の星/)
  assert.doesNotMatch(talk('ケーキがおいしくなかった'),/おいしかったんだね/)
  assert.doesNotMatch(talk('仕事が終わらなくて嬉しくない'),/うれしいこと|よかったね/)
  assert.doesNotMatch(talk('明日は掃除をするつもり'),/がんばった|たどり着いた/)
})
