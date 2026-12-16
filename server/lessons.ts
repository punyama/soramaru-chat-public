import {books} from '../src/catalog.ts'
import {rules,type Domain} from '../src/rules.ts'

export interface Lesson {
  lessonId:string,book:string,contentVersion:string,equivalenceKey:string,primary:Domain,secondary:Domain,
  minutes:number,word:string,detail:string,example:string,practice:string,source:string,checked:string,
  conversation:string,answer?:string
}
export const library:Record<string,Lesson[]>={}
export const byId:Record<string,Lesson>={}
function add(book:string,word:string,detail:string,example:string,practice:string,
  {source='独自教材',answer,equivalenceKey,conversation}:{source?:string,answer?:string,equivalenceKey?:string,conversation?:string}={}){
  const list=library[book]??=[],lessonId=book+'-'+(list.length+1)
  const {primary,secondary}=books[book]
  const lesson:Lesson={lessonId,book,contentVersion:'1.0',equivalenceKey:equivalenceKey??book+'/'+word,
    primary,secondary,minutes:rules.learning.lessonDurationMinutes,word,detail,example,practice,source,checked:['animals','english','travel','math'].includes(book)?'2026-12-16':'2026-12-15',
    conversation:conversation??(detail+'　たとえば「'+example+'」。いっしょにやってみる？'),...(answer?{answer}:{})}
  list.push(lesson);byId[lessonId]=lesson
}
const nature=[
  ['african-penguin','ケープペンギンの海辺','南アフリカの岩の多い海辺で暮らすよ。','岩の上で海を眺める姿','海辺にどんな音がするか想像しよう。'],
  ['african-penguin','ケープペンギンのごはん','海の中で魚やイカを捕まえるよ。','イワシを追って泳ぐ姿','お魚を追う動きを言葉にしてみよう。'],
  ['giraffe','キリンの背','陸の動物の中で一番背が高いよ。','高い所から見渡す景色','キリンの目線なら何が見えるかな？'],
  ['giraffe','キリンの首','長い首を支える首の骨は、人と同じ七つだよ。','長さが違っても同じ数','人とキリンの似たところを伝えてみよう。'],
  ['elephant','ゾウの耳','アフリカのゾウはアジアゾウよりも大きな耳を持つよ。','広げた大きな耳','二つの耳の違いを紹介しよう。'],
  ['elephant','アジアゾウの鼻','鼻の先に指のような出っ張りが一つあるよ。','鼻先をよく見る観察','どの部分を見たら違いがわかるかな？'],
  ['koala','コアラの葉','ユーカリの葉を食べるよ。','葉をもぐもぐする姿','コアラ用のごはんを絵で描くなら？'],
  ['koala','コアラの休憩','木の枝の分かれ目で体を休めるよ。','枝に腰かける姿','眠るコアラにそっと一言かけるなら？'],
  ['giant-panda','パンダの仲間','ジャイアントパンダはクマの仲間だよ。','白黒の毛を持つクマ','友だちに仲間を当てるクイズを出そう。'],
  ['giant-panda','パンダのにおい','木や岩ににおいを残して仲間に伝えるよ。','においで残す小さな目印','声を使わずに伝える方法を考えよう。'],
  ['tiger','トラのしま','しま模様で、隠れたときに体の輪郭が目立ちにくくなるよ。','草の陰で静かに待つ姿','見つかりにくい理由を話してみよう。'],
  ['tiger','ベンガルトラのすみか','インドなどの森や湿地で暮らすよ。','水のある森の景色','森を守るためにできそうなことは？'],
  ['zebra','シマウマの模様','一頭ずつ、しまの並び方が違うよ。','細いしまや太いしま','二頭を見分ける手がかりを考えよう。'],
  ['zebra','シマウマの種類','シマウマには三つの種があるよ。','その一つがヤマシマウマ','名前からどんな景色が思い浮かぶ？'],
  ['flamingo','フラミンゴの色','食べ物に含まれる色素で羽が桃色に色づくよ。','小さな甲殻類や藻の色素','桃色になる仕組みを説明しよう。'],
  ['flamingo','フラミンゴの群れ','仲間と群れで飛ぶことが多いよ。','空に続く桃色の列','列の後ろの仲間を気づかう一言は？']
]
for(const [slug,word,fact,example,practice] of nature)
  add('animals',word,fact,example,practice,{source:'https://animals.sandiegozoo.org/animals/'+slug,conversation:word+'のお話だよ。'+fact})

const operations={
  '＋':{name:'あわせて',explain:'二つの数を足すよ。',calc:(a:number,b:number)=>a+b},
  '−':{name:'のこり',explain:'初めの数から使った分を引くよ。',calc:(a:number,b:number)=>a-b},
  '×':{name:'いくつぶん',explain:'同じ数をくり返し足すよ。',calc:(a:number,b:number)=>a*b},
  '÷':{name:'わけっこ',explain:'同じ数ずつに分けるよ。',calc:(a:number,b:number)=>a/b}
}
for(const op of Object.keys(operations) as (keyof typeof operations)[]){
  const {calc,name,explain}=operations[op]
  for(const [i,b] of [2,3,4,5].entries()){
    const a=op==='÷'?(i+2)*b:i+4,question=a+op+b,extra=op==='÷'?b:1
    const example=(a+extra)+op+b+'＝'+calc(a+extra,b)
    add('math',name+' '+(i+1),explain,example,question+' はいくつ？',
      {answer:String(calc(a,b)),source:'整数演算で検算',equivalenceKey:'arithmetic/'+question,conversation:explain+example+' だよ。'})
  }
}

function phrases(book:string,lines:string[][]){
  // 自作した短文の文型・語義を確かめた資料。例文の引用元とは区別する。
  const dictionary='https://dictionary.cambridge.org/dictionary/english-japanese/'
  for(const [english,meaning,scene] of lines){
    const source=english.startsWith('May I ')?'https://learnenglish.britishcouncil.org/free-resources/grammar/english-grammar-reference/permission':
      english==='I have a reservation.'?dictionary+'reservation':
      english==='Good night.'?dictionary+'good-night':
      english==='Good morning!'?dictionary+'good-morning':
      english.includes('please')?'https://learnenglish.britishcouncil.org/free-resources/grammar/english-grammar-reference/requests-offers-invitations':
      'https://www.mext.go.jp/a_menu/shotou/gaikokugo/jissen/1307738.htm'
    add(book,english,scene+'に使う英語だよ。',meaning,'「'+meaning+'」を英語で言ってみよう。',
      {source,equivalenceKey:'en/'+english,answer:english,conversation:english+'　「'+meaning+'」だよ。一緒に使ってみよう。'})
  }
}
phrases('english',[
  ['Hello!','こんにちは','あいさつ'],['Good morning!','おはよう','朝のあいさつ'],['Good night.','おやすみなさい','眠る前'],
  ['Thank you.','ありがとう','お礼'],['You are welcome.','どういたしまして','お礼への返事'],['See you tomorrow.','また明日','別れ際'],
  ['How are you?','元気ですか','調子を聞くとき'],['I am happy.','うれしいです','気持ちを伝えるとき'],
  ['This is a book.','これは本です','本を紹介するとき'],['I like apples.','りんごが好きです','好きなものを話すとき'],
  ['It is sunny.','晴れています','天気の話'],['I can swim.','泳げます','できることの紹介'],
  ['May I sit here?','ここに座ってもいいですか','許可を求めるとき'],['Let us go together.','一緒に行きましょう','お誘い'],
  ['Are you ready?','準備はできましたか','出発前'],['Have a nice day!','よい一日を','見送り']
])
phrases('travel',[
  ['Where is the station?','駅はどこですか','道を聞くとき'],['Thank you.','ありがとう','旅先でのお礼'],
  ['Two tickets, please.','切符を二枚お願いします','切符売り場'],['Is this seat free?','この席は空いていますか','車内'],
  ['I need a map.','地図が必要です','案内所'],['May I take a photo?','写真を撮ってもいいですか','撮影前'],
  ['Water, please.','お水をお願いします','食事のとき'],['I have a reservation.','予約しています','宿の受付']
])

const situations:Record<string,string[][]>={
  words:[
    ['幸せ','心が満たされて、うれしい気持ちだよ。','いっしょにお茶を飲めて幸せ。'],
    ['ありがとう','してくれたことにお礼を言う言葉だよ。','待ってくれてありがとう。'],
    ['ほっとする','緊張がほどけたときに使うよ。','家に着いてほっとした。'],
    ['わくわく','楽しみで心が弾む様子だよ。','明日の遠足にわくわくする。'],
    ['ただいま','帰ってきたことを知らせる言葉だよ。','ただいま、今日は晴れたね。'],
    ['おかえり','戻った人を迎える言葉だよ。','おかえり、ゆっくりしよう。'],
    ['すてき','心を引かれたときに使うよ。','その色の組み合わせがすてき。'],
    ['大切','心をこめて守りたい気持ちだよ。','このしおりを大切にするね。'],
    ['のんびり','急がずゆったり過ごす様子だよ。','窓辺でのんびりしよう。'],
    ['ぴったり','ちょうど合うときに使うよ。','この帽子は頭にぴったり。'],
    ['そっと','静かにやさしく動く様子だよ。','そっと毛布をかけた。'],
    ['ふわふわ','やわらかく軽い感じだよ。','ふわふわの雲みたい。'],
    ['もう一度','くり返したいときの一言だよ。','もう一度、読んでくれる？'],
    ['おすそわけ','もらったものをほかの人にも分けることだよ。','みかんをおすそわけするね。'],
    ['またね','次の出会いを楽しみにする言葉だよ。','またね、帰り道に気をつけて。'],
    ['おつかれさま','相手のがんばりをねぎらうよ。','長い一日、おつかれさま。']
  ],
  feelings:[
    ['耳をすます','まずは続きを待ってみよう。','うん、聞いているよ。'],
    ['確かめる','決めつけずに気持ちを聞こう。','ちょっと心配だったのかな？'],
    ['感謝する','うれしかった行動を言葉にしよう。','荷物を持ってくれて、助かったよ。'],
    ['断る','できる範囲を正直に伝えよう。','今日は休ませてね。'],
    ['謝る','自分のしたことを具体的に伝えよう。','話を途中でさえぎってごめんね。'],
    ['頼む','相手が選べるように聞いてみよう。','もしよければ、一緒に運んでくれる？'],
    ['見守る','静かな時間も大事にしよう。','話したいときに聞かせてね。'],
    ['喜びを分ける','うれしい出来事を一緒に喜ぼう。','できたんだね、おめでとう。'],
    ['緊張','今の自分の様子を伝えよう。','初めてで、どきどきしているよ。'],
    ['くやしさ','うまくいかない気持ちも話していいよ。','あと少しだったから、くやしいな。'],
    ['ひと休み','一息つく時間を提案しよう。','お茶にするのはどう？'],
    ['違いを知る','お互いの好みを尊重しよう。','青が好きなんだね。私は緑が好き。'],
    ['順番をゆずる','相手の希望を聞いてみよう。','先に試してみる？'],
    ['応援する','結果以外の工夫にも目を向けよう。','準備のやり方を考えたんだね。'],
    ['選択を尊重する','答えを急がせないようにしよう。','決めるのは明日でもいいよ。'],
    ['安心を伝える','そばにいることを短く伝えよう。','ここで一緒に待っているよ。']
  ],
  help:[
    ['小分け','大きな用事を小さく分けよう。','片付けを、本を戻す、机を拭く、に分ける。'],
    ['最初の一歩','すぐに始められる作業を探そう。','まずノートを開く。'],
    ['優先順','締切や大切さで先にすることを決めよう。','出発前に必要な準備を先にする。'],
    ['持ち物','行き先を思い浮かべて道具を書こう。','公園には水筒と帽子。'],
    ['個数','必要な数も添えよう。','三人ぶんのコップを三つ。'],
    ['順序','前に必要な作業を確かめよう。','洗う、干す、取り込むの順。'],
    ['時間の目安','一つずつ何分か考えよう。','支度は十分、移動は二十分。'],
    ['移動の余裕','予定の間に空きを作ろう。','次の用事まで十五分あける。'],
    ['逆算','終わる時刻から戻って考えよう。','十時の十分前は九時五十分。'],
    ['休憩','途中で一息つく予定も入れよう。','二つ終わったらお茶の時間。'],
    ['分担','手を借りたい部分を確かめよう。','私は並べるから、数えてくれる？'],
    ['まとめる','似た作業を同じ時間に集めよう。','返す本をまとめて図書館へ。'],
    ['予備案','別のやり方を一つ用意しよう。','雨なら部屋で絵を描く。'],
    ['前日準備','今できる準備を決めよう。','寝る前にかばんに入れる。'],
    ['見直し','忘れたものがないか最後に確かめよう。','一覧と中身を一つずつ照らす。'],
    ['振り返り','次に生かしたい工夫を探そう。','早く出たら景色を楽しめた。']
  ]
}
for(const [book,entries] of Object.entries(situations)){
  for(const [word,detail,example] of entries){
    const practice=book==='words'?'「'+word+'」を使って一文作ってみよう。':
      book==='feelings'?'「'+word+'」を意識して、相手への一言を作ろう。':
      '明日の用事で「'+word+'」を試す案を教えてね。'
    add(book,word,detail,example,practice)
  }
}
