import { DatabaseSync } from 'node:sqlite'

const dayMs=86_400_000
export const jst=(time:number)=>new Date(time+9*3600000).toISOString().slice(0,10)

export class Ledger {
  private db:DatabaseSync
  private maxRequests:number
  private maxTokens:number

  private perAccount:number
  private parallel:number
  constructor(file:string,maxRequests=100,maxTokens=200000,perAccount=maxRequests,parallel=1){
    this.perAccount=perAccount
    this.parallel=parallel
    this.maxRequests=maxRequests
    this.maxTokens=maxTokens
    this.db=new DatabaseSync(file,{timeout:1500})
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS daily(day TEXT PRIMARY KEY, requests INTEGER NOT NULL, tokens INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS attempts(
        id TEXT PRIMARY KEY, day TEXT NOT NULL, started INTEGER NOT NULL,
        status TEXT NOT NULL, estimate INTEGER NOT NULL, actual INTEGER
      ) STRICT;
      UPDATE attempts SET status='interrupted' WHERE status='running';
    `)
    const columns=this.db.prepare('PRAGMA table_info(attempts)').all()
    if(!columns.some(x=>x.name==='owner'))this.atomic(()=>{
      this.db.exec(`ALTER TABLE attempts ADD COLUMN owner TEXT NOT NULL DEFAULT 'pc';
        ALTER TABLE attempts ADD COLUMN conversation TEXT NOT NULL DEFAULT 'original';
        CREATE INDEX attempts_owner ON attempts(owner,day,status)`)
    })
  }

  private atomic<T>(f:()=>T){
    this.db.exec('BEGIN IMMEDIATE')
    try{
      const result=f()
      this.db.exec('COMMIT')
      return result
    }catch(e){
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  reserve(id:string,tokens:number,time=Date.now(),owner='pc',conversation='original'){
    const db=this.db, day=jst(time)
    return this.atomic(()=>{
      db.prepare('DELETE FROM attempts WHERE started<=? AND status!=?').run(time-dayMs,'running')
      db.prepare('DELETE FROM daily WHERE day<?').run(jst(time-29*dayMs))
      if(db.prepare('SELECT 1 FROM attempts WHERE id=?').get(id))return 'DUPLICATE'
      if(db.prepare("SELECT 1 FROM attempts WHERE owner=? AND conversation=? AND status='running'").get(owner,conversation))return 'BUSY'
      if(Number(db.prepare("SELECT COUNT(*) AS n FROM attempts WHERE status='running'").get()?.n)>=this.parallel)return 'BUSY'
      if(Number(db.prepare('SELECT COUNT(*) AS n FROM attempts WHERE owner=? AND day=?').get(owner,day)?.n)>=this.perAccount)return 'LIMIT_REACHED'
      const row=db.prepare('SELECT requests,tokens FROM daily WHERE day=?').get(day)
      if(Number(row?.requests??0)>=this.maxRequests||Number(row?.tokens??0)+tokens>this.maxTokens) return 'LIMIT_REACHED'
      db.prepare(`INSERT INTO daily VALUES (?,1,?) ON CONFLICT(day) DO UPDATE SET requests=requests+1,tokens=tokens+excluded.tokens`).run(day,tokens)
      db.prepare("INSERT INTO attempts VALUES (?,?,?,'running',?,NULL,?,?)").run(id,day,time,tokens,owner,conversation)
      return 'OK'
    })
  }

  settle(id:string,status:'complete'|'failed'|'interrupted',actual?:number){
    this.atomic(()=>{
      const result=this.db.prepare("UPDATE attempts SET status=?,actual=? WHERE id=? AND status='running' RETURNING day,estimate").get(status,actual??null,id)
      if(result&&actual!==undefined)
        this.db.prepare('UPDATE daily SET tokens=tokens+? WHERE day=?').run(actual-Number(result.estimate),result.day)
    })
  }

  close(){this.db.close()}
}
