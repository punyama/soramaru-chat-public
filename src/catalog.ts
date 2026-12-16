import {level,type Domain,type Scores,type Ability,stars,pointsFor,rules} from './rules.ts'

export const slots=['head','neck','body','hand'] as const
export type Slot=typeof slots[number]
export type Look=Partial<Record<Slot,string>>
export const slotNames={head:'あたま',neck:'くびもと',body:'お洋服',hand:'手もち'}
export const rooms={sunny:'窓辺のひだまり',lilac:'すみれの午後',peach:'桃色の夕暮れ'}
export type Room=keyof typeof rooms
export type Rarity=keyof typeof rules.economy.rates
type Garment={variant?:string,rarity?:Rarity,name:string,slot:Slot,tone:string,paid?:boolean,incompatible?:string[]}
export const wardrobe:Record<string,Garment>={
  straw_hat:{name:'麦わら帽子',slot:'head',tone:'#e3ac5b'},
  wreath:{name:'お花のかんむり',slot:'head',tone:'#d880a4'},
  ribbon:{name:'ラベンダーのリボン',slot:'neck',tone:'#ab7fc2'},
  bow:{name:'すみれの蝶ネクタイ',slot:'neck',tone:'#9271b6'},
  bib:{name:'ミルク色のシャツ',slot:'body',tone:'#ead1aa'},
  vest:{name:'木の葉のベスト',slot:'body',tone:'#8fa989'},
  check:{name:'チェックのお洋服',slot:'body',tone:'#cd8b78'},
  cardigan:{name:'ふわふわカーディガン',slot:'body',tone:'#dba1aa'},
  apron:{name:'たんぽぽエプロン',slot:'body',tone:'#ddb456'},
  book:{name:'ちいさな本',slot:'hand',tone:'#9e83be'},
  leaf:{name:'若葉',slot:'hand',tone:'#87ac72'},
  notebook:{name:'方眼ノート',slot:'hand',tone:'#6f9fbc'},
  diary:{name:'おでかけ手帳',slot:'hand',tone:'#bb7f70'},
  cape:{name:'星あかりのケープ',slot:'body',tone:'#8572b2',paid:true,incompatible:['ribbon','bow']},
  beret:{name:'木いちごのベレー',slot:'head',tone:'#bd6b82',paid:true},
  mint_book:{name:'ミントの物語',slot:'hand',tone:'#58aea2',variant:'book',rarity:'N'},
  peach_bow:{name:'桃色の蝶ネクタイ',slot:'neck',tone:'#e2958d',variant:'bow',rarity:'N'},
  sky_vest:{name:'そら色のベスト',slot:'body',tone:'#70a9d8',variant:'vest',rarity:'R'},
  cherry_check:{name:'さくらんぼチェック',slot:'body',tone:'#d55678',variant:'check',rarity:'R'},
  sea_ribbon:{name:'波音のリボン',slot:'neck',tone:'#62b4c3',variant:'ribbon',rarity:'SR'},
  violet_beret:{name:'すみれ色のベレー',slot:'head',tone:'#896db8',variant:'beret',rarity:'SR'},
  dawn_cape:{name:'朝焼けのケープ',slot:'body',tone:'#ef9770',variant:'cape',rarity:'SSR',incompatible:['ribbon','bow']},
  galaxy_cape:{name:'銀河のケープ',slot:'body',tone:'#385085',variant:'cape',rarity:'SSR',incompatible:['ribbon','bow']}
}
// 麦わら帽子は本体に組み込み、開いた本は読書中だけ読み込む。
export const wearableAssets=[...Object.keys(wardrobe).filter(k=>k!=='straw_hat'),'reading']
export function conflict(look:Look){
  const items=Object.values(look)
  return items.find(k=>wardrobe[k]?.incompatible?.some(b=>items.some(w=>(wardrobe[w].variant??w)===b)))
}
export type Book={name:string,primary:Domain,secondary:Domain,paid?:boolean}
export const books:Record<string,Book>={
  animals:{name:'動物の絵本',primary:'nature',secondary:'care'},
  math:{name:'算数の本',primary:'numbers',secondary:'organize'},
  english:{name:'英語の本',primary:'english',secondary:'language'},
  words:{name:'ことばの絵本',primary:'language',secondary:'care'},
  feelings:{name:'気持ちのおはなし',primary:'care',secondary:'language'},
  help:{name:'おてつだいの本',primary:'organize',secondary:'numbers'},
  travel:{name:'旅の英語絵本',primary:'english',secondary:'organize',paid:true}
}
export const inventory:Record<string,Book|Garment>={...wardrobe,...books}
export const pool=Object.keys(wardrobe).filter(k=>!!wardrobe[k].rarity)
export const basic=Object.keys(inventory).filter(k=>!inventory[k].paid&&!wardrobe[k]?.rarity)
export const products:Record<string,{name:string,price:number,items:string[]}>={
  night:{name:'星あかりのケープ',price:300,items:['cape']},
  journey:{name:'旅の英語絵本',price:200,items:['travel']},
  holiday:{name:'おでかけセット',price:450,items:['beret','travel','diary']}
}
export type Skill='words'|'nature'|'numbers'|'english'|'listen'|'plan'|'email'|'table'|'schedule'
type Job={name:string,subject?:Ability,levels:Partial<Scores>,practice:Partial<Scores>,look:Look,skill?:Skill,topic:string,style:string,gesture:'gentle'|'happy'|'neutral'}
function profession(name:string,subject:Ability,secondary:Ability,look:Look,skill:Skill,topic:string,style:string,gesture:Job['gesture']):Job{
  return {name,subject,levels:{[subject]:3,[secondary]:2},practice:{[subject]:2},look,skill,topic,style,gesture}
}
export const professions:Record<string,Job>={
  librarian:profession('ちいさな司書さん','nature','language',{hand:'book',neck:'bow'},'nature','本と動物の豆知識','本棚で見つけたことを紹介する','gentle'),
  teacher:profession('やさしい先生','language','care',{hand:'notebook',body:'vest'},'english','短い英語とことばの練習','例を挙げて教える','happy'),
  florist:profession('おはな屋さん','care','nature',{head:'wreath',body:'apron'},'listen','お花と贈り物に込める気持ち','相手を思い浮かべて聞く','gentle'),
  cook:profession('ごはん係さん','organize','nature',{body:'apron',neck:'bow'},'plan','ごはん作りと準備の順番','小さな手順に分ける','happy'),
  guide:profession('旅の案内さん','nature','language',{head:'straw_hat',hand:'diary'},'plan','お出かけの持ち物と行き先','旅の準備を順に伝える','happy'),
  designer:profession('きらきらデザイナー','numbers','language',{body:'check',hand:'notebook'},'words','色とことばの組み合わせ','好きな雰囲気に合わせて提案する','happy'),
  programmer:profession('こつこつプログラマー','numbers','organize',{body:'vest',hand:'notebook'},'numbers','計算と問題を解く順番','一つずつ計算を確かめる','neutral'),
  secretary:profession('てきぱき秘書さん','organize','care',{neck:'ribbon',hand:'diary'},'schedule','手紙と予定の整理','時間の流れに合わせて整理する','gentle')
}
export const jobs:Record<string,Job>={
  ...professions,
  beginner:{name:'みならい',levels:{},practice:{},look:{},topic:'読みたい本や、今日のこと',style:'ゆっくり聞く',gesture:'gentle'},
  // 旧版で獲得した役割と技能はその子だけ引き続き選べる。
  word_friend:{name:'ことばの友だち',levels:{language:3,care:2},practice:{language:2},look:{neck:'ribbon',hand:'book'},skill:'words',topic:'気持ちを伝える短い手紙',style:'気持ちに合う言い換えをひとつ提案する',gesture:'gentle'},
  animal_guide:{name:'どうぶつ案内役',levels:{nature:3,care:2},practice:{nature:2},look:{hand:'leaf',body:'vest'},skill:'nature',topic:'覚えた動物とミニクイズ',style:'学んだ動物の特徴を一つずつ比べる',gesture:'happy'},
  number_partner:{name:'算数の相棒',levels:{numbers:3,language:2},practice:{numbers:2},look:{hand:'notebook',body:'check'},skill:'numbers',topic:'足し算や分け方',style:'式と手順を順番に伝える',gesture:'neutral'},
  english_guide:{name:'英語の案内役',levels:{english:3,language:2},practice:{english:2},look:{neck:'bow'},skill:'english',topic:'ひとこと英会話',style:'短い英語の例と日本語を並べる',gesture:'happy'},
  listener:{name:'おはなし聞き役',levels:{care:3,language:2},practice:{care:2},look:{body:'cardigan'},skill:'listen',topic:'感謝やごめんねの伝え方',style:'相手の言葉を受け止め、気持ちを整理する',gesture:'gentle'},
  planner:{name:'段取り係',levels:{organize:3,numbers:2},practice:{organize:2},look:{body:'apron',hand:'diary'},skill:'plan',topic:'やることや持ち物の整理',style:'最初にすることから順に伝える',gesture:'neutral'},
  language_secretary:{name:'ことばの秘書',levels:{english:5,organize:4,care:3},practice:{english:6,organize:4},look:{neck:'bow',body:'vest',hand:'diary'},skill:'email',topic:'英文の草案とおでかけの準備',style:'相手との距離に合わせた英文の候補を添える',gesture:'happy'},
  numbers_secretary:{name:'数の秘書',levels:{numbers:5,organize:4,language:3},practice:{numbers:6,organize:4},look:{neck:'ribbon',body:'check',hand:'notebook'},skill:'table',topic:'数の比較・合計と時間の見積もり',style:'結果を先に、次に根拠を簡潔に伝える',gesture:'neutral'},
  daily_secretary:{name:'くらしの秘書',levels:{organize:5,care:4,language:3},practice:{organize:6,care:4},look:{body:'apron',neck:'ribbon',hand:'diary'},skill:'schedule',topic:'予定の案とお知らせの下書き',style:'時間順に無理のない予定を提案する',gesture:'gentle'}
}
export function qualifies(job:Job,xp:Scores,practice:Scores,units=0){
  if(job.subject)return units>=rules.growth.requiredLessons&&
    Object.entries(job.levels).every(([d,n])=>stars(pointsFor(xp,d as Ability))>=n)&&
    pointsFor(practice,job.subject)>=job.practice[job.subject]!
  return Object.entries(job.levels).every(([d,n])=>level(xp[d as Domain])>=n)&&
    Object.entries(job.practice).every(([d,n])=>practice[d as Domain]>=n)
}

export const rigVersion='plush-v4'
type Point=[number,number,number]
type Fit={rig:string,node:string,at:Point,rotation:Point,scale:number,binding:'rigid'|'lean'|'page',hide:string[]}
export function fit(key:string):Fit{
  key=wardrobe[key]?.variant??key
  const base:Fit={rig:rigVersion,node:'Body',at:[0,0,0],rotation:[0,0,0],scale:1,binding:'rigid',hide:[]}
  if(key==='reading')return {...base,node:'HoldMount',rotation:[-.18,0,0],scale:.92,binding:'page'}
  if(key==='straw_hat')return {...base,node:'HeadMount'}
  if(key==='wreath')return {...base,node:'Head',at:[0,.32,0],rotation:[-.21,.05,-.07]}
  if(key==='beret')return {...base,node:'Head',at:[-.036,.324,0],rotation:[-.16,-.05,.15]}
  switch(wardrobe[key].slot){
    case 'body':return {...base,binding:'lean'}
    case 'neck':return {...base,at:[0,.403,.471],rotation:[-.14,0,-.04],scale:.8}
    case 'hand':return {...base,node:'HoldMount',scale:key==='leaf'?1.1:1,rotation:[-.13,.02,-.13]}
    default:return base
  }
}
