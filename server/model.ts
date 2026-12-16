import { spawn } from 'node:child_process'
import { request } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { fixedReply } from '../src/conversation.ts'
import { OUTPUT_LIMIT, type Message } from '../src/prompts.ts'
import { events } from '../src/stream.ts'
import type { Answer, RequestBody } from '../src/state.ts'

export type Provider=(r:RequestBody,messages:Message[],signal:AbortSignal,delta:(t:string)=>void)=>Promise<Answer&{usage?:number}>

function call(socketPath:string,path:string,signal:AbortSignal,body?:string) {
  return new Promise<ReadableStream<Uint8Array>>((resolve,reject)=>{
    const req=request({socketPath,path,signal,method:body?'POST':'GET',headers:{'content-type':'application/json'},agent:false},res=>{
      if(res.statusCode!==200){
        res.resume()
        reject(Error('PROVIDER_UNAVAILABLE'))
      }else resolve(Readable.toWeb(res) as ReadableStream<Uint8Array>)
    })
    req.on('error',reject)
    req.end(body)
  })
}

export function modelFiles(home:string) {
  return {
    executable:join(home,'runtime/llama-b13171/llama-server'),
    weights:join(home,'models/Qwen3-4B-Instruct-2507-Q4_K_M.gguf')
  }
}

export async function loadModel(home:string,shutdown?:AbortSignal){
  shutdown?.throwIfAborted()
  const dir=mkdtempSync(join(tmpdir(),'soramaru-'))
  const sock=join(dir,'model.sock')
  const {executable,weights}=modelFiles(home)
  const child=spawn(executable,[
    '--host',sock,'-m',weights,'--alias','local','--offline','--no-webui','--no-slots',
    '--log-disable','--parallel','1','--threads','4','--threads-batch','4','--threads-http','2',
    '--ctx-size','9216','--cache-ram','0','--reasoning','off','--chat-template-kwargs','{"enable_thinking":false}'
  ],{stdio:'ignore',env:{PATH:process.env.PATH,LANG:'C.UTF-8'}})
  let dead=false
  const stop=()=>{if(!dead&&!child.killed)child.kill('SIGTERM')}
  const cleanup=()=>{
    dead=true
    shutdown?.removeEventListener('abort',stop)
    process.removeListener('exit',stop)
    rmSync(dir,{recursive:true,force:true})
  }
  shutdown?.addEventListener('abort',stop,{once:true})
  child.once('error',cleanup)
  child.once('exit',cleanup)
  process.once('exit',stop)
  try{
    const until=Date.now()+90000
    while(true) {
      shutdown?.throwIfAborted()
      if(dead||Date.now()>until) throw Error('CONFIGURATION_ERROR')
      try{
        const health=await call(sock,'/health',AbortSignal.timeout(1200))
        await health.cancel()
        break
      }catch{await delay(250)}
    }
  }catch(e){stop();throw e}
  const generate:Provider=async(r,messages,signal,delta)=>{
    const fixed=fixedReply(r)
    if(fixed){
      await delay(380,undefined,{signal})
      const letters=Array.from(fixed.finalText)
      for(let i=0;i<letters.length;i+=2){
        delta(letters.slice(i,i+2).join(''))
        await delay(50,undefined,{signal})
      }
      return {...fixed,usage:0}
    }
    const body=await call(sock,'/v1/chat/completions',signal,JSON.stringify({
      model:'local',messages,stream:true,stream_options:{include_usage:true},temperature:.15,seed:41,
      max_tokens:OUTPUT_LIMIT,repeat_penalty:1.03,chat_template_kwargs:{enable_thinking:false}
    }))
    let text='',prefix='',usage:number|undefined,finished=false
    for await (const {data} of events(body)) {
      if(data==='[DONE]'){
        if(!text.trim()||!finished) break
        return {finalText:text.trim(),emotion:'gentle',usage}
      }
      const parsed=JSON.parse(data)
      const choice=parsed.choices?.[0]
      if(Number.isSafeInteger(parsed.usage?.total_tokens)&&parsed.usage.total_tokens>0)usage=parsed.usage.total_tokens
      if(choice?.finish_reason==='stop'||choice?.finish_reason==='length') finished=true
      const part=choice?.delta?.content
      if(part||finished){
        if(part&&typeof part!=='string') throw Error('PROVIDER_UNAVAILABLE')
        prefix+=(part??'').replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu,'')
        if(!text&&!finished&&prefix.length<9&&/^(?:コ|子|ペ|ア|ぼ|\s)/u.test(prefix)) continue
        const next=text?prefix:prefix.trimStart().replace(/^(?:そらまる|子ペンギン|ペンギン|アシスタント|ぼく)\s*[:：]\s*/u,'')
        if(text.length+next.length>4096) throw Error('PROVIDER_UNAVAILABLE')
        prefix=''
        if(next){text+=next; delta(next)}
      }
    }
    throw Error('PROVIDER_UNAVAILABLE')
  }
  return {generate,stop}
}
