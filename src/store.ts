import { fresh, validAction, validGift, validHead, validId, validMessage, validNumber } from './state.ts'
import type { Entry, State } from './state.ts'

function readable(e:Entry){
  if(!e||!validId(e.entryId)||!validId(e.turnId)||!validNumber(e.sequence)||!validNumber(e.createdAt)||typeof e.text!=='string') return false
  switch (e.kind){
    case 'user_message': return e.status==='complete'&&validMessage(e.text)
    case 'assistant_message': return validId(e.attemptId)&&validNumber(e.hatRevision)&&e.text.length<=4096&&
      ['pending','streaming','complete','failed','interrupted'].includes(e.status)&&
      (e.status!=='complete'||!!e.text.trim())&&(e.error===undefined||typeof e.error==='string')
    case 'gift_event': return e.status==='complete'&&validId(e.eventId)&&validGift(e.giftId)&&validAction(e.giftId,e.action)&&e.text.length<=512
    default:return false
  }
}

export function recover(s:State) {
  if(!s||s.schemaVersion!==1||!validId(s.conversationId)||!validNumber(s.version)||!validNumber(s.updatedAt)||
    !validHead(s.characterState?.headSlot)||!validNumber(s.characterState.revision)||!validNumber(s.characterState.updatedAt)||
    !Array.isArray(s.timeline)||s.timeline.length>400) throw Error('Unsupported state')
  const invalid:unknown[]=[]
  if(s.draft?.conversationId!==s.conversationId||typeof s.draft?.text!=='string'||!validNumber(s.draft.updatedAt)){
    invalid.push(s.draft)
    s.draft={conversationId:s.conversationId,text:'',updatedAt:Date.now()}
  }
  const rows:Entry[]=[], seen=new Set<string>()
  for(let i=0;i<s.timeline.length;i++){
    const e=s.timeline[i], answer=s.timeline[i+1]
    if(!readable(e)||seen.has(e.turnId)||e.sequence<=(rows.at(-1)?.sequence??0)){
      invalid.push(e)
      continue
    }
    if(e.kind==='gift_event') rows.push(e)
    else if(e.kind==='user_message'&&readable(answer)&&answer.kind==='assistant_message'&&
      answer.turnId===e.turnId&&answer.sequence>e.sequence) {
      rows.push(e,answer)
      i++
    }else{
      invalid.push(e)
      continue
    }
    seen.add(e.turnId)
  }
  s.timeline=rows
  return invalid
}

type Change=(s:State)=>boolean
const database='soramaru-chat'
const objectStore='history'
const turnLock=(attempt:string)=>database+':'+attempt

// タブの破棄時はブラウザーが解放する。生成同士の排他には使わず、試行の生存だけを示す。
export function holdAttempt(attempt:string){
  if(!navigator.locks) return
  return new Promise<(()=>void)|undefined>(acquired=>{
    void navigator.locks.request(turnLock(attempt),()=>new Promise<void>(release=>acquired(release)))
      .catch(()=>acquired(undefined))
  })
}

export class Journal {
  state=fresh()
  memory=false
  recovered=false
  migration?:{key:string,migrationId:string,hat:'straw_hat'|'none',unverified:boolean,status:'pending'|'completed'|'cleared'}
  private key='current'
  private db?:IDBDatabase
  private channel?:BroadcastChannel
  private queue=Promise.resolve()
  private onChange:(remote:boolean)=>void

  constructor(onChange:(remote:boolean)=>void) {
    this.onChange=onChange
  }

  private fallback(){
    this.db?.close()
    this.db=undefined
    this.channel?.close()
    this.memory=true
  }

  private backup(){
    return new Promise<void>((resolve,reject)=>{
      const tx=this.db!.transaction(objectStore,'readwrite'),table=tx.objectStore(objectStore)
      tx.onabort=()=>reject()
      tx.oncomplete=()=>resolve()
      const find=table.get('migration')
      find.onsuccess=()=>{
        if(find.result){
          if(find.result.key===this.key)this.migration=find.result
          return
        }
        const read=table.get('current')
        read.onsuccess=()=>{
          const old=read.result
          if(old===undefined)return
          // 旧レコードと帽子を直す前に、同じトランザクションでローカル原本を保全する。
          table.add(old,'before-growth')
          const hat=old?.characterState?.headSlot==='straw_hat'?'straw_hat':'none'
          this.migration={key:this.key,migrationId:crypto.randomUUID(),hat,status:'pending',
            unverified:!!old&&['xp','bond','growth','inventory','orders','owned'].some(k=>Object.hasOwn(old,k))}
          table.add(this.migration,'migration')
          if(old&&typeof old==='object'){
            const base=fresh()
            const record:State={...base,conversationId:old.conversationId,version:old.version,updatedAt:old.updatedAt,
              schemaVersion:old.schemaVersion,timeline:old.timeline,draft:old.draft,characterState:{headSlot:hat,
                revision:validNumber(old.characterState?.revision)?old.characterState.revision:0,updatedAt:Date.now()}}
            table.add(record,this.key)
          }
        }
      }
    })
  }

  async migrated(){
    if(!this.migration||!this.db)return
    this.migration.status='completed'
    const tx=this.db.transaction(objectStore,'readwrite')
    const store=tx.objectStore(objectStore)
    const read=store.get('migration')
    read.onsuccess=()=>{if(read.result?.status==='pending')store.put(this.migration,'migration')}
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject()})
  }

  async open(childId?:string,migrate=true,space='mock'){
    if(childId==='offline'){this.memory=true;return}
    if(childId)this.key='room/'+childId
    let timer:number|undefined
    try{
      const ready=new Promise<void>((resolve,reject)=>{
        const req=indexedDB.open(migrate?database:database+'-'+space,1)
        req.onupgradeneeded=()=>{
          if(this.memory) req.transaction?.abort()
          else req.result.createObjectStore(objectStore)
        }
        req.onerror=req.onblocked=()=>reject()
        req.onsuccess=()=>{
          if(this.memory){ req.result.close(); return }
          this.db=req.result
          this.db.onversionchange=this.db.onclose=()=>{this.fallback(); this.onChange(false)}
          const backup=childId&&migrate?this.backup():Promise.resolve()
          backup.then(()=>this.transaction(undefined,true)).then(()=>resolve(),reject)
        }
      })
      const timeout=new Promise<never>((_,reject)=>{timer=window.setTimeout(reject,1000)})
      await Promise.race([ready,timeout])
      await this.resume(true)
      if(typeof BroadcastChannel!=='undefined'){
        this.channel=new BroadcastChannel(this.key==='current'?database:database+'/'+this.key)
        this.channel.onmessage=()=>void this.refresh()
      }
    }catch{
      this.fallback()
    }finally{
      clearTimeout(timer)
    }
  }

  async refresh(){
    await this.enqueue()
    await this.resume(false)
  }

  private async resume(initial:boolean){
    if(this.memory)return
    const waiting=new Set<string>()
    for(const e of this.state.timeline){
      if(e.kind==='assistant_message'&&(e.status==='pending'||e.status==='streaming')) waiting.add(e.attemptId)
    }
    if(!waiting.size)return
    const locks=await navigator.locks?.query().catch(()=>undefined)
    if(!locks&&!initial)return
    const active=new Set(locks?.held?.map(lock=>lock.name))
    for(const attempt of waiting)if(active.has(turnLock(attempt)))waiting.delete(attempt)
    if(!waiting.size)return
    // 照会中に始まった別の試行や、すでに確定した返答には触れない。
    await this.update(s=>{
      let changed=false
      for(const e of s.timeline){
        if(e.kind==='assistant_message'&&waiting.has(e.attemptId)&&(e.status==='pending'||e.status==='streaming')){
          e.status='interrupted'
          changed=true
        }
      }
      return changed
    })
  }

  update(change:Change,announce=true){
    return this.enqueue(change,announce)
  }

  private enqueue(change?:Change,announce=false){
    const expected=this.state.conversationId
    const next=this.queue.then(async()=>{
      const prev=this.state
      const guarded=change?(s:State)=>s.conversationId===expected&&change(s):undefined
      let changed=false
      if(!this.memory) {
        try{ changed=await this.transaction(guarded,false) }
        catch{ this.fallback() }
      }
      if(this.memory&&!changed&&guarded&&guarded(this.state)){
        this.state.version++
        this.state.updatedAt=Date.now()
        changed=true
      }
      if(changed&&announce&&!this.memory) this.channel?.postMessage(this.state.version)
      if(changed||this.memory||prev.version!==this.state.version||prev.conversationId!==this.state.conversationId) this.onChange(!changed)
      return changed
    })
    this.queue=next.then(()=>{},()=>{})
    return next
  }

  private transaction(change?:Change,initial=false):Promise<boolean>{
    return new Promise((resolve,reject)=>{
      const tx=this.db!.transaction(objectStore,'readwrite')
      const table=tx.objectStore(objectStore)
      const req=table.get(this.key),quarantine=this.key==='current'?'quarantine':this.key+'/quarantine'
      let next:State, changed=false, applied=false
      const timer=window.setTimeout(()=>{try{tx.abort()}catch{/* 完了イベントを待つ */}},1000)
      tx.onabort=()=>{
        clearTimeout(timer)
        if(applied&&!initial){
          this.fallback()
          this.state=next
          resolve(changed)
        }else reject()
      }
      tx.oncomplete=()=>{
        clearTimeout(timer)
        if(!this.memory) this.state=next
        resolve(changed)
      }
      req.onsuccess=()=>{
        try{
          if(this.memory||(!initial&&req.result===undefined)){tx.abort();return}
          next=req.result??this.state
          const bad=recover(next)
          const repair=bad.length>0
          if(repair){
            this.recovered=true
            table.put(bad,quarantine)
          }
          const oldId=next.conversationId
          changed=change?.(next)??false
          applied=true
          if(changed||repair||req.result===undefined){
            next.updatedAt=Date.now()
            next.version++
            if(next.conversationId!==oldId){
              table.delete(quarantine)
              if(this.migration){
                this.migration.status='cleared'
                for(const k of ['current','before-growth','quarantine'])table.delete(k)
                table.put(this.migration,'migration')
              }
            }
            table.put(next,this.key)
          }
        }catch{tx.abort()}
      }
    })
  }

  async forget(ids:string[]){
    await this.queue
    if(!this.db)throw Error('LOCAL_ERASE')
    const tx=this.db.transaction(objectStore,'readwrite'),table=tx.objectStore(objectStore)
    const keys=ids.map(id=>'room/'+id)
    for(const key of keys){
      table.delete(key);table.delete(key+'/quarantine')
    }
    const saved=table.get('migration')
    saved.onsuccess=()=>{
      if(!keys.includes(saved.result?.key))return
      for(const k of ['current','before-growth','quarantine','migration'])table.delete(k)
    }
    await new Promise<void>((resolve,reject)=>{
      tx.oncomplete=()=>resolve()
      tx.onabort=()=>reject(Error('LOCAL_ERASE'))
    })
  }

  close(){
    this.db?.close()
    this.channel?.close()
  }
}
