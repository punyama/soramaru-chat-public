import { fixedReply,localReply } from './conversation.ts'
import { prompt, type Message } from './prompts.ts'
import { readChat } from './stream.ts'
import type { Answer, RequestBody } from './state.ts'

type Options={expectedInputs:{type:string,languages:string[]}[],expectedOutputs:{type:string,languages:string[]}[]}
type Assistant={
  availability:(o:Options)=>Promise<string>
  create:(o:Options&{initialPrompts:Message[],signal:AbortSignal})=>Promise<{
    promptStreaming:(input:string,o:{signal:AbortSignal})=>ReadableStream<string>
    destroy:()=>void
  }>
}
const model=(globalThis as typeof globalThis & {LanguageModel?:Assistant}).LanguageModel

const opts:Options={expectedInputs:[{type:'text',languages:['ja']}],expectedOutputs:[{type:'text',languages:['ja']}]}
let probing=false

// availability 自体には中止引数がない。保留中は二重に照会せず、入力内容も渡さない。
async function available(ai:Assistant){
  if(probing)return false
  probing=true
  const probe=async()=>{
    try{return await ai.availability(opts)==='available'}
    catch{return false}
    finally{probing=false}
  }
  let timer:ReturnType<typeof setTimeout>|undefined
  try{
    return await Promise.race([probe(),new Promise<boolean>(resolve=>{
      timer=setTimeout(()=>resolve(false),1000)
    })])
  }finally{clearTimeout(timer)}
}

function wait(ms:number,signal:AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve,reject)=>{
    const stop=()=>{clearTimeout(timer); reject(signal.reason)}
    const timer=setTimeout(()=>{signal.removeEventListener('abort',stop); resolve()},ms)
    signal.addEventListener('abort',stop,{once:true})
  })
}

export async function respond(r:RequestBody,server:boolean,signal:AbortSignal,delta:(s:string)=>void):Promise<Answer>{
  signal.throwIfAborted()
  if(server) {
    const res=await fetch('/api/chat',{method:'POST',body:JSON.stringify(r),headers:{'Content-Type':'application/json'},signal,mode:'same-origin',referrerPolicy:'origin',cache:'no-store',redirect:'error'})
    return readChat(res,r,delta)
  }
  const fixed=fixedReply(r)
  if(!fixed&&model&&typeof AbortSignal.any==='function'&&await available(model)){
    signal.throwIfAborted()
    const start=new AbortController()
    const active=AbortSignal.any([signal,start.signal])
    const limit=setTimeout(()=>start.abort(),3000)
    let text=''
    let session:Awaited<ReturnType<Assistant['create']>>|undefined
    const generate=async()=>{
      const ai=await model.create({...opts,signal:active,initialPrompts:prompt(r).messages.slice(0,-1)})
      if(active.aborted){ai.destroy();return}
      session=ai
      const reader=ai.promptStreaming(r.message,{signal:active}).getReader()
      while(true){
        const {done,value}=await reader.read()
        active.throwIfAborted()
        if(done)break
        if(typeof value!=='string'||!value||(!text&&!value.trim()))continue
        if(!text)clearTimeout(limit)
        const next=Array.from(value).slice(0,512-Array.from(text).length).join('')
        text+=next
        delta(next)
        if(Array.from(text).length>=512)break
      }
      return text.trim()
    }
    try{
      const stop=new Promise<undefined>(resolve=>active.addEventListener('abort',()=>resolve(undefined),{once:true}))
      const finalText=await Promise.race([generate(),stop])
      signal.throwIfAborted()
      if(finalText)return {finalText,emotion:'gentle'}
    }catch{
      signal.throwIfAborted()
      if(text) throw Error('PROVIDER_UNAVAILABLE')
    }finally{
      clearTimeout(limit)
      session?.destroy()
    }
  }
  const answer=fixed??localReply(r)
  await wait(410,signal)
  const letters=Array.from(answer.finalText)
  for(let i=0;i<letters.length;i+=2){
    delta(letters.slice(i,i+2).join(''))
    await wait(60,signal)
  }
  return answer
}
