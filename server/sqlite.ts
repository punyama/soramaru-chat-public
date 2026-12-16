import { DatabaseSync } from 'node:sqlite'
import { readFileSync,readdirSync } from 'node:fs'
import { Database,type Space,type Storage } from './database.ts'

// マイグレーションもSQL一括更新も、単一の同期接続でロールバック可能にする。
export function openDatabase(file:string,space:Space='personal'){
  const db=new DatabaseSync(file,{timeout:2500})
  const batch:Storage['batch']=async changes=>{
    db.exec('BEGIN IMMEDIATE')
    try {
      for(const {sql,args} of changes)db.prepare(sql).run(...args)
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  const dir=new URL('../drizzle/',import.meta.url)
  const scripts=readdirSync(dir).filter(name=>name.endsWith('.sql')).sort()
  try{
    db.exec('PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; BEGIN IMMEDIATE')
    const current=Number(db.prepare('PRAGMA user_version').get()?.user_version)
    if(current>scripts.length||!scripts.length)throw Error('SCHEMA_VERSION')
    for(const name of scripts.slice(current))db.exec(readFileSync(new URL(name,dir),'utf8'))
    db.exec('PRAGMA user_version='+scripts.length+'; COMMIT')
  }catch(e){db.close();throw e}
  const sql:Storage={batch,async rows(query,args){return db.prepare(query).all(...args) as Awaited<ReturnType<Storage['rows']>>}}
  return {database:new Database(sql,space),close:()=>db.close()}
}
