import { validEmotion, type Answer, type RequestBody } from './state.ts'

export const errors={
  INVALID_INPUT:'1〜1,500文字で入力してください。',
  BUSY:'別の返事を準備中です。少し待ってから再送してください。',
  LIMIT_REACHED:'今日のおはなしの上限に達しました。プレゼントは引き続き使えます。',
  PROVIDER_UNAVAILABLE:'返事を受け取れませんでした。もう一度送れます。',
  TIMEOUT:'時間がかかったので中断しました。もう一度送れます。',
  CONFIGURATION_ERROR:'会話の起動設定を確認してください。プレゼントは使えます。',
  DUPLICATE:'この送信は処理済みです。もう一度送れます。',
  INTERRUPTED:'返事を途中で止めました。'
} as const
export type Code=keyof typeof errors
export const publicCode=(s:unknown):Code=>typeof s==='string'&&Object.hasOwn(errors,s)?s as Code:'PROVIDER_UNAVAILABLE'

// UTF-8の文字・改行の途中でフレームが分割されても次のチャンクでつなぐ。
export async function* events(body:ReadableStream<Uint8Array>){
  const reader=body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true})
  let buf=''
  try{
    while(true){
      const {value,done}=await reader.read()
      if(done) return
      buf+=decoder.decode(value,{stream:true})
      const groups=buf.split(/\r?\n\r?\n/)
      buf=groups.pop()!
      if(buf.length>65536) throw Error('BAD_STREAM')
      for(const group of groups) {
        const lines=group.split(/\r?\n/)
        const data=lines.filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n')
        if(data) yield {event:lines.find(l=>l.startsWith('event:'))?.slice(6).trim(),data}
      }
    }
  }finally{
    await reader.cancel().catch(()=>{})
  }
}

export async function readChat(res:Response,r:RequestBody,delta:(text:string)=>void):Promise<Answer>{
  if(!res.ok) {
    const info=await res.json().catch(()=>null)
    throw Error(publicCode(info?.code))
  }
  if(!res.body||!res.headers.get('content-type')?.startsWith('text/event-stream')) throw Error('BAD_STREAM')
  let started=false, length=0
  for await (const {event,data} of events(res.body)) {
    const e=JSON.parse(data)
    if(e?.turnId!==r.turnId||e.attemptId!==r.attemptId) throw Error('BAD_STREAM')
    if(event==='started'&&!started){started=true; continue}
    if(!started) throw Error('BAD_STREAM')
    if(event==='failed') throw Error(publicCode(e.code))
    if(event==='text_delta'&&typeof e.text==='string'&&(length+=e.text.length)<=4096) delta(e.text)
    else if(event==='completed'&&typeof e.finalText==='string'&&e.finalText.trim()&&e.finalText.length<=4096)
      return {finalText:e.finalText,emotion:validEmotion(e.emotion)}
    else throw Error('BAD_STREAM')
  }
  throw Error('PROVIDER_UNAVAILABLE')
}
