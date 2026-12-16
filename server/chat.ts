import type { IncomingMessage, ServerResponse } from 'node:http'
import { validAction,validGift,validHead,validId,validMessage,validNumber,type RequestBody } from '../src/state.ts'
import { publicCode,type Code } from '../src/stream.ts'
import { OUTPUT_LIMIT,prompt } from '../src/prompts.ts'
import type { Ledger } from './ledger.ts'
import {authenticate} from './session.ts'
import {verifyTurn} from './companion.ts'
import {jobs,wardrobe} from '../src/catalog.ts'
import {check} from './database.ts'
import type {Runtime} from './service.ts'
import type { Provider } from './model.ts'

function fields(o:unknown,keys:string){
  return !!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(' ')===keys
}

export function validRequest(r:RequestBody){
  if(!fields(r,'attemptId characterState conversationId history message turnId')||
    !validId(r.attemptId)||!validId(r.turnId)||!validId(r.conversationId)||!validMessage(r.message)||
    !fields(r.characterState,'headSlot revision')||!validHead(r.characterState.headSlot)||
    !validNumber(r.characterState.revision)||!Array.isArray(r.history)||r.history.length>15) return false
  let pairs=0,gifts=0
  return r.history.every(h=>{
    if(h?.kind==='turn') return fields(h,'kind reply user')&&++pairs<=12&&validMessage(h.user)&&
      typeof h.reply==='string'&&h.reply.trim().length>0&&h.reply.length<=4096
    return h?.kind==='gift'&&fields(h,'action giftId kind')&&++gifts<=3&&validGift(h.giftId)&&validAction(h.giftId,h.action)
  })
}

const maxBytes=160*1024
async function readRequest(req:IncomingMessage){
  const chunks:Buffer[]=[]
  let size=0
  for await(const chunk of req.iterator({destroyOnReturn:false})){
    size+=chunk.length
    if(size>maxBytes) throw Error('INVALID_INPUT')
    chunks.push(chunk)
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))
}

export function chat(ledger?:Ledger,provider?:Provider,timeoutMs=30000,runtime?:Runtime) {
  let broken=false
  return async(req:IncomingMessage,res:ServerResponse)=>{
    const fail=(status:number,code:Code)=>{
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
      res.end(JSON.stringify({code,retryable:!['INVALID_INPUT','CONFIGURATION_ERROR','LIMIT_REACHED'].includes(code)}))
      console.warn('WARN chat',status,code)
    }
    if(req.method!=='POST') return fail(405,'INVALID_INPUT')
    if(req.headers.origin!=='http://'+req.headers.host||req.headers['sec-fetch-site']==='cross-site')return fail(403,'INVALID_INPUT')
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))return fail(415,'INVALID_INPUT')
    if(Number(req.headers['content-length']??0)>maxBytes)return fail(413,'INVALID_INPUT')
    const r:RequestBody=await readRequest(req).catch(()=>null)
    if(!validRequest(r))return fail(400,'INVALID_INPUT')
    if(res.destroyed) return
    if(!provider||!ledger||broken)return fail(503,'CONFIGURATION_ERROR')
    let owner='pc',facts=''
    if(runtime){
      try{
        const result=await runtime.db.atomic(async tx=>{
          const {account,c}=await authenticate(tx,{cookie:req.headers.cookie??'',secure:false,hosted:false},Date.now())
          const {row}=await verifyTurn(tx,c,r.turnId,r.conversationId,r.message)
          check(row&&row.done===undefined,'TURN')
          const job=jobs[c.job],clothes=Object.values(c.look).map(key=>wardrobe[key].name).join('、')
          return {id:account.id,hat:c.look.head==='straw_hat',facts:'現在の役割は'+job.name+'。'+job.style+'。装備は'+(clothes||'なし')+'。一緒に読んだ教材や共有された秘密を想像で作らない。'}
        })
        owner=result.id;facts=result.facts
        r.characterState.headSlot=result.hat?'straw_hat':'none'
      }catch{return fail(403,'INVALID_INPUT')}
    }
    const {attemptId,turnId}=r
    const {messages,tokens}=prompt(r,facts)
    try{
      const result=ledger.reserve(attemptId,tokens+OUTPUT_LIMIT,Date.now(),owner,r.conversationId)
      if(result!=='OK')return fail(result==='LIMIT_REACHED'?429:409,result)
    }catch{return fail(503,'CONFIGURATION_ERROR')}
    const event=(name:string,data:object={})=>{
      if(!res.destroyed)res.write('event: '+name+'\ndata: '+JSON.stringify({turnId,attemptId,...data})+'\n\n')
    }
    const control=new AbortController()
    const timer=setTimeout(()=>control.abort(Error('TIMEOUT')),timeoutMs)
    const signal=control.signal
    res.on('close',()=>{if(!res.writableEnded)control.abort(Error('INTERRUPTED'))})
    const abort=new Promise<never>((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
    let finished=false
    try{
      res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no'})
      event('started')
      const answer=await Promise.race([
        provider(r,messages,signal,text=>{if(!signal.aborted&&!finished) event('text_delta',{text})}),abort
      ])
      finished=true
      try{ledger.settle(attemptId,'complete',answer.usage)}
      catch{broken=true;console.error('ERROR ledger settlement')}
      event('completed',{finalText:answer.finalText,emotion:answer.emotion})
    }catch(e){
      finished=true
      const code=publicCode(signal.aborted?signal.reason?.message:e instanceof Error?e.message:'')
      try{ledger.settle(attemptId,signal.aborted?'interrupted':'failed')}
      catch{broken=true;console.error('ERROR ledger interruption')}
      event('failed',{code,retryable:true})
      console.warn('WARN stream',code)
    }finally{
      clearTimeout(timer)
      res.end()
    }
  }
}
