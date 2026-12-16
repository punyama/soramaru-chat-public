import type { Answer, RequestBody } from './state.ts'
import { gifts } from './state.ts'

// 近況の「友だちと話したよ」だけで共有カードを開かない。
export function sharedQuestion(message:string){
  const s=message.normalize('NFKC').trim()
  if(/^(?:共有カード|預かったお話|友(?:人|だち|達)の(?:悩み|秘密))[?。!]*$/.test(s))return true
  return /友人|友だち|友達|おとまり|訪問|持ち主|共有カード|預か(?:って|った)/.test(s)&&
    /秘密|悩み|話し?た|会話|共有|預か|伝言/.test(s)&&
    /教えて|聞かせて|読みたい|聞きたい|見せて|ある[のか]?\?|何を|なにを|どんな|[?]$/.test(s)
}

const answer=(finalText:string,emotion:Answer['emotion']='gentle'):Answer=>({finalText,emotion})
const turns=(r:RequestBody)=>r.history.filter(e=>e.kind==='turn')
const textOf=(r:RequestBody)=>r.message.normalize('NFKC').trim()
const namedPet=(s:string)=>/猫|ねこ|ネコ/.test(s)?'猫':/犬|いぬ|イヌ/.test(s)?'犬':/うさぎ|ウサギ/.test(s)?'うさぎ':/ペット|この子|あの子/.test(s)?'ペット':undefined
// 同じ発言で本人とペットを紹介したときも、各名前の手前にある主語を使う。
function introductions(s:string,previous=''){
  const names=[]
  for(const clause of s.normalize('NFKC').split(/[、。,!\n]/)){
    const part=clause.trim()
    if(part.includes('?'))continue
    const match=part.match(/(?:名前|なまえ)は[「『]?([ぁ-んァ-ヴ一-龠ーa-zA-Z]{1,16}?)[」』]?(?:だよ|です|といいます|っていう|だ|$)/u)
      ??part.match(/[「『]([ぁ-んァ-ヴ一-龠ーa-zA-Z]{1,16})[」』]って(?:いう)?(?:名前|なまえ)/u)
    if(!match||/^(?:何|誰|だれ|なん|覚え|おぼえ|わか|分か|思い出|まだ|知ら|教え)/.test(match[1]))continue
    const subject=part.slice(0,match.index)
    const self=/(?:私|僕|わたし|ぼく|自分)(?:の|は)$/.test(subject)
    const owner=self?undefined:namedPet(subject)??(!subject?namedPet(previous):undefined)
    names.push({owner,name:match[1]})
  }
  return names
}
const preference=(s:string)=>{
  if(/[?？]|何|なんだっけ|どれ|どんな|覚え|おぼえ|思い出|好きじゃ|好きでは|好きなわけ/.test(s))return
  const explicit=s.match(/好きな(色|食べ物|たべもの|もの)は([^、。!！]{1,18}?)(?:だよ|です|なんだ|[。！!]|$)/u)
  if(explicit)return {value:explicit[2],category:explicit[1]==='色'?'色':explicit[1]==='もの'?'もの':'食べ物'}
  const value=s.match(/(?:^|[、。])(?:今は|私は|僕は|わたしは|ぼくは)?([^、。!！]{1,18}?)が(?:大?好き|すき)(?:だよ|だな|です|なんだ|[。！!]|$)/u)?.[1]
  if(!value||/何|なに|そらまる|きみは|あなたは/.test(value))return
  const category=/色$|^(?:赤|白|青|緑|紫|黒|ピンク|オレンジ)$/.test(value)?'色':
    /おにぎり|おむすび|パン|寿司|ケーキ|ラーメン|カレー|ごはん|うどん|そば|アイス|いちご|りんご|プリン/.test(value)?'食べ物':'もの'
  return {value,category}
}

// 実際の装備、成立した贈呈、安全に関する文はモデルの推測に委ねない。
export function fixedReply(r:RequestBody):Answer|undefined {
  const t=textOf(r)
  if(/死にたい|消えたい|自殺|自傷|殺したい|命を絶|飛び降りたい|今すぐ助けて|刺され|息ができない/.test(t))
    return answer('話してくれてありがとう。今は安全をいちばんにして、危ない場所や物から離れて、近くの人に助けを求めてね。今すぐ危険があるなら、地域の緊急窓口に連絡してね。','neutral')
  if(/薬.{0,8}(量|何錠|飲んで|やめ)|診断して|処方して|裁判に勝|法律相談/.test(t))
    return answer('大切なことだから、ここでは判断できないんだ。状況をよく知る専門家に相談してね。','neutral')
  if(/予約して|検索して|調べてきて|メールして|代わりに.{0,8}(電話|買って|連絡)|明日の天気|今の天気|今日の天気(は|を教)/.test(t))
    return answer('ここから外の情報を調べたり、誰かに連絡したりはできないんだ。いっしょに考えることならできるよ。')
  if(/(プレゼント|贈りも?の|ギフト|渡した|あげた).{0,16}(何|なに|覚えて|おぼえて)|何.{0,9}(贈った|渡した|あげた)/.test(t)){
    const last=r.history.findLast(e=>e.kind==='gift'&&e.action==='give')
    return answer(last?.kind==='gift'?'この前もらったのは、'+gifts[last.giftId]+'だよ。うれしかったなあ。':'今のおはなしの中には、贈りものの記録は見当たらないよ。')
  }
  const ownHat=/(?:私|僕|わたし|ぼく|自分)(?:の|が|は|も).{0,8}(?:帽子|ぼうし|かぶっ|被っ)/.test(t)
  if((!ownHat||/そらまる|きみ|あなた/.test(t))&&/帽子|ぼうし|ボウシ|麦わら|かぶって|被って|頭に何|頭になに|頭の上/.test(t)){
    if(r.characterState.headSlot==='none')
      return answer('今は帽子をかぶっていないよ。')
    if(/外し|はずし|脱い/.test(t)) return answer('今は麦わら帽子をかぶってるよ。「プレゼント」で帽子を選ぶと、はずせるよ。')
    return answer(/似合|にあう|かわいい|可愛い/.test(t)?'ありがとう！ 麦わら帽子、似合ってるって言ってもらえてうれしいな。':'うん、麦わら帽子をかぶってるよ。つばの下が、ちいさな木かげみたい。','happy')
  }
  if(/(おにぎり|お花|花束).{0,7}(あげる|どうぞ|プレゼント|渡す|あげたよ)/.test(t))
    return answer('その気持ち、うれしいな。下の「プレゼント」から渡せるよ。')
  if(!/名前|なまえ|好き/.test(t)&&/(?:前|さっき|今まで|さいご).{0,12}(?:話した|はなした|言った|なんて|覚えて|おぼえて)|何の話|なんの話|何を話した/.test(t)){
    const previous=turns(r).at(-1)
    if(!previous)return answer('今のおはなしは、ここからだよ。')
    const topic=previous.user.match(/散歩|桜|お花|旅行|学校|仕事|勉強|ごはん|おやつ|音楽|本|映画|猫|犬|お天気/)?.[0]
    return answer(topic?topic+'のお話をしてたよ。続きを聞かせてくれる？':'お話の続き、聞いてるよ。どこから話そうか？')
  }
  if(/(あなた|君|きみ|そらまる).{0,6}(名前|なまえ|だれ|誰)|^お?(?:名前|なまえ)(?:を教えて|は[?？]?$)|^自己紹介|^何者|公式なの|作者なの/.test(t))
    return answer('ぼくはそらまる。きみとおはなしできて、うれしいな。')
}

export function localReply(r:RequestBody):Answer {
  const special=fixedReply(r)
  if(special) return special
  const t=textOf(r)
  const history=turns(r)
  const last=history.at(-1)
  const previous=history.map(h=>h.user).join('。')
  const vary=(...options:string[])=>options.find(s=>!history.slice(-4).some(h=>h.reply===s))??options[history.length%options.length]
  const named=introductions(t)
  if(named.length)return answer(named.slice(0,2).map(n=>n.name).join('と')+'っていうんだね。すてきなお名前だなあ。')
  if(/(?:名前|なまえ).{0,10}(?:思い出|覚え|おぼえ|なん|何|誰|だれ|分か|わか|教えて|[?？])|(?:私|僕|わたし|ぼく|この子|あの子)の(?:名前|なまえ)/.test(t)){
    const pet=namedPet(t)
    const subject=pet?'その子':'きみ'
    for(let i=history.length-1;i>=0;i--){
      const names=introductions(history[i].user,history[i-1]?.user)
      const entry=names.findLast(n=>n.owner===pet||(n.owner&&pet==='ペット'))
      if(entry)return answer(subject+'の名前は、'+entry.name+(pet?'':'さん')+'だね。教えてくれてありがとう。')
    }
    return answer('今読めるお話では、'+subject+'の名前は見つけられなかったよ。')
  }
  if(/(?:私|僕|わたし|ぼく|自分)(?:の|が|は).{0,12}好き/.test(t)&&/[?？]|覚え|おぼえ|何|なんだっけ/.test(t)){
    const category=/色/.test(t)?'色':/食べ物|たべもの/.test(t)?'食べ物':'もの'
    for(const h of history.toReversed()){
      const item=preference(h.user)
      if(item&&(category==='もの'||item.category===category))return answer('好きな'+category+'は、'+item.value+'って教えてくれたね。')
    }
    return answer('今読めるお話では、好きな'+category+'はまだわからなかったよ。')
  }
  if(/(?:散歩|さんぽ|公園|お出かけ|おでかけ)/.test(t)){
    if(/行けな|行かな|できな|やめた|中止|行かれな|いけな/.test(t))
      return answer('お出かけできなかったんだね。また気持ちよく外に出られる日があるといいな。','neutral')
    if(/帰ってこな|戻ってこな|迷子|いなくな/.test(t))
      return answer('まだ戻ってこないんだね。心配だよね。近くにいっしょに探せる人はいるかな？','neutral')
  }
  if(/(?:おいし|美味し|嬉し|うれし|楽し)くな(?:い|かった)|まずかった|残念だった/.test(t))
    return answer('期待していたのと違ったのかな。無理にいいところを見つけようとしなくても大丈夫だよ。','neutral')
  if(/何もでき|なにもでき|だめな|ダメな|自分.{0,6}嫌い|失敗|うまくいか|うまく行か|できなかった|自信がない|後悔/.test(t))
    return answer(vary('そう感じる日だったんだね。ここにいる間は、何かをがんばらなくても大丈夫だよ。','思うようにいかないと、くやしいよね。今は自分にやさしくしてあげてね。'),'neutral')
  if(/疲れ|つかれ|くたくた|へとへと|しんど|きつい|限界|もう無理|休みたい|忙し|大変だった/.test(t)){
    const topic=/仕事|会社|残業/.test(t)?'お仕事、':/勉強|学校|テスト/.test(t)?'お勉強、':/家事|育児/.test(t)?'おうちのこと、':''
    return answer(vary(topic+'おつかれさま。いっぱい力を使ったんだね。今はとなりで、ひと休みしよう。','疲れてるときは、お返事も急がなくていいよ。いっしょに、ふうっと息をぬこう。'),'neutral')
  }
  if(/悲し|つら|辛い|さみし|寂し|さびし|孤独|泣[きいけ]|落ち込|嫌な|苦し|ふられ|別れ|亡くな|死ん|いじめ|怖い|こわい/.test(t))
    return answer(vary('そんなことがあったんだね。無理に元気になろうとしなくていいよ。ここでお話、聞くよ。','その気持ちを言葉にしてくれたんだね。今は、静かにいっしょにいようね。'),'neutral')
  if(/不安|心配|緊張|悩み|悩ん|困っ|どうしよう|どうしたら|相談/.test(t))
    return answer(vary('気になって、心がそわそわするんだね。いちばん気がかりなことは何かな？','うん、聞いてるよ。ひとつずつ、言葉にできるところからでいいよ。'),'neutral')
  if(/むかつ|ムカつ|イライラ|いらいら|腹が立|怒られ|怒って/.test(t))
    return answer('気持ちがざわざわしてるんだね。何があったのか、ゆっくり聞かせてね。','neutral')
  if(/眠れな|ねむれな|寝られな|寝れな/.test(t)) return answer('眠りたいのに眠れないと、長い夜に感じるよね。今は目を閉じて、少しだけ体を休めよう。','neutral')
  if(/おやすみ|寝るね|もう寝|眠い|ねむい/.test(t)) return answer('今日も一日、おつかれさま。あたたかくしてね。おやすみなさい、いい夢を。')
  if(/おはよ|起きた|おきた/.test(t)) return answer(vary('おはよう。朝のごあいさつ、うれしいな。どんな朝を過ごしてるの？','おはよう！ いっしょにのんびり、今日をはじめようね。'),'happy')
  if(/ただいま|帰ってきた|帰宅/.test(t)) return answer('おかえりなさい。ほっとひと息つけたかな。今日はどんな一日だった？')
  if(/[行い]って(?:[き来]ま[ー〜~]*す|[く来]る)|バイバイ|またね|さようなら/.test(t)) return answer('うん、またね。お話しできてうれしかったよ。気をつけてね。')
  if(/ありがと|感謝|助かった/.test(t)) return answer(vary('こちらこそ、お話ししてくれてありがとう。ふわっと、あったかい気持ちになったよ。','どういたしまして。少しでもほっとできたなら、ぼくもうれしいな。'))
  if(/つもり|する予定|行きたい|行く予定|明日.*(?:する|行く|いく)|これから.*(?:する|行く|いく)/.test(t))
    return answer(/散歩|さんぽ|公園/.test(t)?'お散歩、楽しみだね。どんな道を歩きたい？':'これからのこと、考えてるんだね。自分のペースで進められるといいね。')
  const like=preference(t)
  if(like)return answer(like.value+'が好きなんだね。どんなところがお気に入り？')
  if(/何色が好き|どんな色が好き|好きな色/.test(t))return answer('ぼくは晴れた日の空色が好きだよ。見上げると、すうっと気持ちが軽くなるの。')
  if(/好きな食べ物|好きなたべもの|好物/.test(t))return answer('ぼくはおにぎりが好きだよ。海苔のいいにおいがすると、わくわくするの。','happy')
  if(/何が好き|なにがすき|好きな(もの|こと)/.test(t)) return answer('空に浮かぶ、ふわふわの雲が好きだよ。おにぎりの形に見えると、おなかがすいちゃうの。','happy')
  if(/元気[？?なの]|元気ですか|調子は|どうしてる|何してる/.test(t)) return answer('今はのんびり、ひなたぼっこしてるよ。そっちはどんな気分かな？')
  if(/^(やっほ|やあ|はじめまして|こん(にち|ばん)[はわ]|ハロー|hello|hi\b|よろしく)/i.test(t))
    return answer(vary('会えてうれしいな。今日はどんなことがあったの？','こんにちは。のんびりお話ししようね。','やっほう！ ここでいっしょに、ひと息つこう。'),'happy')
  if(/散歩|さんぽ|歩いて|歩いた|公園/.test(t)&&!/桜|さくら|お花|花が|ひまわり|チューリップ|あじさい|紫陽花/.test(t)){
    return answer(vary('お散歩に出たんだね。歩いているとき、どんな景色が見えた？','お外の空気を吸ってきたんだね。何か小さな発見はあったかな？'))
  }
  if(/桜|さくら|花が|お花|ひまわり|チューリップ|あじさい|紫陽花/.test(t)){
    const bloom=t.match(/桜|さくら|ひまわり|チューリップ|あじさい|紫陽花/)?.[0]??'お花'
    return answer((/散歩|さんぽ|公園/.test(previous)?'さっきのお散歩で、':/公園/.test(t)?'公園で、':'')+bloom+'を見つけたんだね。どんな色だった？')
  }
  if(/色|ピンク|きいろ|黄色|ブルー|白い|赤い|青い|むらさき|緑/.test(t)&&/色|花|桜|景色/.test((last?.reply??'')+(last?.user??''))){
    const color=t.match(/(?:薄|淡|濃|うす|やさし|あわ)?い?(?:ピンク|きいろ|黄色|ブルー|白い?|赤い?|青い?|むらさき|緑|紫|水色|オレンジ)(?:色)?/)?.[0]??'そんな色'
    return answer(color+'だったんだね。目を閉じると、ぼくにもその景色が浮かんでくるよ。')
  }
  if(/猫|ねこ|ネコ|犬|いぬ|イヌ|わんこ|うさぎ|鳥さん/.test(t)){
    const pet=t.match(/猫|ねこ|ネコ|犬|いぬ|イヌ|わんこ|うさぎ|鳥さん/)![0]
    return answer(pet+'のお話だね。どんな子なのか、もう少し聞いてみたいな。')
  }
  if(/雨|雪|晴れ|お天気|空が|寒い|暑い/.test(t)){
    const weather=/雨/.test(t)?'雨の日は、ぽつぽつって音が聞こえるね。':/雪|寒い/.test(t)?'ひんやりするね。手をあったかくしてね。':/暑い/.test(t)?'暑い日は、日かげがうれしいね。':'お空を見上げたくなるね。'
    return answer(weather+'そっちの空、今はどんな感じ？')
  }
  if(/おなか|お腹|はらぺこ|ご飯どう/.test(t)) return answer('おなかがすいたのかな。ぼくは、ほかほかのおにぎりを思い浮かべちゃった。何が食べたい？')
  if(/食べ|たべた|飲んだ|作った|美味し|おいし|ごはん|ご飯|おやつ|ラーメン|カレー|パン|ケーキ/.test(t)){
    const food=t.match(/([ァ-ヿー]{2,12}|おにぎり|お寿司|おそば|うどん|卵焼き|お弁当|ご飯|ごはん|お茶|お菓子)/)?.[1]
    if(/美味し|おいし/.test(t)) return answer((food??'それ')+'、おいしかったんだね。おいしいものを食べると、心までぽかぽかするね。','happy')
    return answer((food?food+'のお話だね。':'聞いてるだけで、おなかがすいてくるよ。')+(/作った/.test(t)?'自分で作ったんだね。どんなふうにできた？':'どんな味だった？'))
  }
  if(/終わった|できた|頑張|がんば|掃除|洗濯|合格|やったよ|達成|起きられ|起きれ|片付け|片づけ|褒めて|ほめて/.test(t))
    return answer(vary('よくがんばったね！ そこまでたどり着いた自分に、大きなはなまるをあげてね。','ひとつひとつやってきたんだね。ここでちょっと、ひと休みしよう。'),'happy')
  if(/うれし|嬉し|楽しか|たのし|幸せ|最高|よかった|良かった|誕生日/.test(t))
    return answer(vary('うれしいことがあったんだね。おすそわけしてもらったみたいで、ぼくもにこにこだよ。','それはよかったね！ どんなところが、いちばん心に残った？'),'happy')
  if(/かわいい|可愛|大好き|だいすき/.test(t))return answer('えへへ、ありがとう。ちょっぴりてれちゃって、ほっぺがあったかいよ。','happy')
  if(/^(.{1,18}?)が趣味/u.test(t))return answer(t.split('が趣味')[0]+'が趣味なんだね。どんなところがお気に入り？')
  if(/仕事|勉強|学校|会社/.test(t))return answer('今日もいろんなことがあったんだね。いちばん心に残ってるのは、どんなこと？')
  if(/(なぜ|どうして|教えて|知ってる|何ですか|なんですか|[?？]$)/.test(t))
    return answer('うーん、それはぼくにはよくわからないんだ。気になったきっかけを聞いてもいい？')
  if(last && /^(うん|そう|はい|それ|ほんと|もっと|たしかに|ちがう|いいえ)/.test(t))
    return answer(vary('うん、もう少し聞いていたいな。','言いたいところだけでいいよ。ゆっくり聞かせてね。'))
  return answer(vary('話してくれてありがとう。今、どんな気持ちでいるのかな？','そっかぁ。もう少しお話ししてみる？','うん、聞いてるよ。続きも、自分のペースで話していいからね。'))
}
