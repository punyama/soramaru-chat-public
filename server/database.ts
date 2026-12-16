// 全利用者のデータをメモリーへ展開せず、必要な種別・当事者だけを取得する。
export type Space='personal'|'standard'|'emulator'|'mock'|'test'|'live'
export const productMode=(space:Space)=>space==='standard'||space==='live'?'standard':'demo'
export type Kind='group'|'membership'|'groupInvite'|'message'|'report'|'inbox'|'wallet'|'ledger'|'lot'|'draw'|'ad'|'quote'|'contract'|'allocation'|'history'|'consent'|'account'|'identity'|'session'|'recovery'|'companion'|'receipt'|'migration'|'reward'|
  'confirmation'|'practice'|'turn'|'reference'|'memory'|'task'|'reminder'|'concern'|'preferences'|'subscription'|'outbox'|
  'invitation'|'friend'|'block'|'visit'|'card'|'body'|'letter'|'order'|'payment'|'entitlement'|'audit'|'tombstone'|'limit'
type Param=number|string
type Statement={sql:string,args:Param[]}
type Row={id:string,owner:string,peer:string,tag:string,at:number,data:string}
type Filter={owner?:string,peer?:string,tag?:string,until?:number,since?:number,limit?:number,desc?:boolean,before?:{at:number,id:string}}
export interface Storage {
  rows(sql:string,args:Param[]):Promise<Row[]>
  batch(changes:Statement[]):Promise<void>
}
export class Fault extends Error {
  status:number
  constructor(message:string,status=400){super(message);this.status=status}
}
export function check(ok:unknown,code='INVALID',status=400):asserts ok {
  if(!ok)throw new Fault(code,status)
}
export const id=()=>crypto.randomUUID() as string
export function token(){
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('')
}
export async function hash(text:string){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
}
export function input(s:unknown,max=1000,min=1){
  check(typeof s==='string'&&s.length<=max&&s.trim().length>=min&&!/(?![\t\n\r])\p{Cc}/u.test(s))
  return s.trim()
}
export function uuid(s:unknown){
  check(typeof s==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(s))
  return s
}
export function fields(o:unknown,keys:string):asserts o is Record<string,unknown>{
  const allowed=new Set(keys?keys.split(' '):[])
  check(!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.has(k)))
}
export function choice<T extends string>(s:unknown,values:readonly T[]):T{
  check(typeof s==='string'&&values.includes(s as T))
  return s as T
}
type Pending={kind:Kind,id:string,row?:Row,create?:boolean}
export class Tx {
  readonly space:Space
  private sql:Storage
  private writes=new Map<string,Pending>()
  private erased:string[]=[]
  private erasedHistory?:string
  clearHistory(child:string){this.erasedHistory=child}
  eraseAccount(ids:string[]){this.erased=ids}
  constructor(sql:Storage,space:Space){this.sql=sql;this.space=space}
  async get<T>(kind:Kind,key:string):Promise<T|undefined>{
    const change=this.writes.get(kind+':'+key)
    const row=change?change.row:(await this.sql.rows('SELECT data FROM growth_record WHERE space=? AND kind=? AND id=?',[this.space,kind,key]))[0]
    return row?JSON.parse(row.data):undefined
  }
  async need<T>(kind:Kind,key:string){
    const x=await this.get<T>(kind,key)
    check(x!==undefined,'NOT_FOUND',404)
    return x
  }
  async list<T>(kind:Kind,filter:Filter):Promise<T[]>{
    const args:Param[]=[this.space,kind]
    let query='SELECT id,owner,peer,tag,at,data FROM growth_record WHERE space=? AND kind=?'
    const cols=['owner','peer','tag'] as const
    for(const k of cols)if(filter[k]!==undefined){query+=' AND '+k+'=?';args.push(filter[k]!)}
    if(filter.until!==undefined){query+=' AND at<=?';args.push(filter.until)}
    if(filter.since!==undefined){query+=' AND at>?';args.push(filter.since)}
    if(filter.before){
      query+=' AND (at,id)<(?,?)'
      args.push(filter.before.at,filter.before.id)
    }
    query+=filter.desc?' ORDER BY at DESC,id DESC':' ORDER BY at,id'
    if(filter.limit){query+=' LIMIT ?';args.push(filter.limit+this.writes.size)}
    const rows=new Map((await this.sql.rows(query,args)).map(row=>[row.id,row]))
    for(const p of this.writes.values()){
      if(kind!==p.kind)continue
      const r=p.row
      if(r&&(!filter.before||r.at<filter.before.at||r.at===filter.before.at&&r.id<filter.before.id)&&cols.every(k=>filter[k]===undefined||filter[k]===r[k])&&r.at<=(filter.until??Infinity)&&r.at>(filter.since??-Infinity))rows.set(r.id,r)
      else rows.delete(p.id)
    }
    const result=[...rows.values()].sort((a,b)=>a.at-b.at||(a.id===b.id?0:a.id<b.id?-1:1))
    if(filter.desc)result.reverse()
    return result.slice(0,filter.limit).map(r=>JSON.parse(r.data))
  }
  put(kind:Kind,id:string,owner:string,value:object,index:{peer?:string,tag?:string,at?:number,create?:boolean}={}){
    const key=kind+':'+id
    if(index.create&&this.writes.get(key)?.row)throw new Fault('DUPLICATE',409)
    const {peer='',tag='',at=0}=index
    const row={id,owner,peer,tag,at,data:JSON.stringify(value)}
    this.writes.set(key,{kind,id,row,create:this.writes.get(key)?.create||index.create})
  }
  remove(kind:Kind,id:string){this.writes.set(kind+':'+id,{kind,id})}
  async commit(rev:number){
    if(!this.writes.size)return false
    const changes:Statement[]=[
      {sql:'INSERT OR IGNORE INTO growth_revision(space,rev) VALUES(?,0)',args:[this.space]},
      {sql:'UPDATE growth_revision SET rev=CASE WHEN rev=? THEN rev+1 ELSE -1 END WHERE space=?',args:[rev,this.space]},
      // 更新0件も取りこぼさず、後続の付与や権利変更を含めてCHECK違反で取り消す。
      {sql:'INSERT INTO growth_revision(space,rev) SELECT ?,-1 WHERE NOT EXISTS (SELECT 1 FROM growth_revision WHERE space=? AND rev=?)',args:[this.space,this.space,rev+1]}
    ]
    // 同じ環境名の別DBを復旧差分の基点として使わない。
    if(!rev)changes.push({sql:"INSERT INTO growth_record (space,kind,id,owner,peer,tag,at,data) VALUES (?,'audit','lineage','system','','lineage',0,?)",
      args:[this.space,JSON.stringify({id:id()})]})
    for(const {kind,id,row,create} of this.writes.values()){
      if(row)changes.push({
        sql:'INSERT INTO growth_record (space,kind,id,owner,peer,tag,at,data) VALUES (?,?,?,?,?,?,?,?)'+
          (create?'':' ON CONFLICT(space,kind,id) DO UPDATE SET owner=excluded.owner,peer=excluded.peer,tag=excluded.tag,at=excluded.at,data=excluded.data'),
        args:[this.space,kind,id,row.owner,row.peer,row.tag,row.at,row.data]
      })
      else changes.push({sql:'DELETE FROM growth_record WHERE space=? AND kind=? AND id=?',args:[this.space,kind,id]})
    }
    if(this.erasedHistory)changes.push({sql:"DELETE FROM growth_record WHERE space=? AND kind IN ('history','reference') AND owner=?",
      args:[this.space,this.erasedHistory]})
    // D1のSQLパラメーター上限内で、退会する全世代を同じbatchに含める。
    for(let start=0;start<this.erased.length;start+=90){
      const ids=this.erased.slice(start,start+90)
      const slots=ids.map(()=>'?').join(',')
      // 退会は交友関係の終了・取消記録と同じ取引。本文を持たない削除証跡と取引台帳は残す。
      for(const column of ['owner','peer']){
        changes.push({sql:"DELETE FROM growth_record WHERE space=? AND kind NOT IN ('tombstone','order','payment','wallet','ledger','lot','allocation','contract') AND "+column+" IN ("+slots+")",
          args:[this.space,...ids]})
      }
    }
    await this.sql.batch(changes)
    return true
  }
}

// 外部送信を含めない。競合した場合だけ取得からやり直し、途中の返答は返さない。
export class Database {
  readonly space:Space
  private sql:Storage
  constructor(sql:Storage,space:Space='personal'){
    this.space=space;this.sql=sql
  }
  private async revision(){
    const rows=await this.sql.rows('SELECT rev AS at FROM growth_revision WHERE space=?',[this.space])
    return rows[0]?.at??0
  }
  async atomic<T>(operation:(tx:Tx)=>Promise<T>):Promise<T>{
    for(let n=0;n<10;n++){
      const rev=await this.revision(),tx=new Tx(this.sql,this.space)
      try{
        const result=await operation(tx)
        if(await tx.commit(rev)||await this.revision()===rev)return result
      }catch(error){
        if(await this.revision()===rev)throw error
      }
      if(n>=2)await new Promise(resolve=>setTimeout(resolve,Math.min(160,4*2**n)*Math.random()))
    }
    throw new Fault('CONFLICT',409)
  }
}

export async function throttle(tx:Tx,key:string,owner:string,now:number,period:number,cap:number){
  const last=await tx.get<{start:number,n:number}>('limit',key)
  const value=last&&last.start>now-period?last:{start:now,n:0}
  check(++value.n<=cap,'RATE_LIMIT',429)
  tx.put('limit',key,owner,value,{at:now+period})
}
