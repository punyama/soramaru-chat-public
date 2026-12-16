// PC版SQLiteのみ。入力は読取り専用とし、すべての検査を終えた出力だけを新規保存する。
import {DatabaseSync,backup} from 'node:sqlite'
import {constants,copyFileSync,mkdtempSync,rmSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {check,Fault} from '../server/database.ts'
import {outage} from '../server/recovery.ts'
import {openDatabase} from '../server/sqlite.ts'

process.umask(0o077)
const columns='space,kind,id,owner,peer,tag,at,data'
function inspect(db,name='main'){
  check(db.prepare('PRAGMA '+name+'.integrity_check').get()?.integrity_check==='ok','INTEGRITY')
}
function attach(db,path,alias){
  db.prepare('ATTACH DATABASE ? AS '+alias).run(pathToFileURL(path).href+'?mode=ro')
  inspect(db,alias)
}
function fingerprint(db,name){
  const h=createHash('sha256')
  const schema=db.prepare('PRAGMA '+name+'.user_version').get().user_version
  check(schema===1,'SCHEMA_VERSION')
  h.update('growth/'+schema+'\n')
  for(const sql of ['SELECT space,rev FROM '+name+'.growth_revision ORDER BY space',
    'SELECT '+columns+' FROM '+name+'.growth_record ORDER BY space,kind,id']){
    for(const row of db.prepare(sql).iterate())h.update(JSON.stringify(row)+'\n')
  }
  return h.digest('hex')
}
async function snapshot(path,temp){
  const source=new DatabaseSync(path,{readOnly:true})
  try{await backup(source,temp)}finally{source.close()}
}
function changes(db,old,latest){
  attach(db,old,'base');attach(db,latest,'latest')
  db.exec('BEGIN')
  const before=fingerprint(db,'base'),after=fingerprint(db,'latest')
  check(db.prepare("SELECT 1 FROM base.growth_record WHERE kind='audit' AND id='lineage'").get()&&
    !db.prepare("SELECT space,data FROM base.growth_record WHERE kind='audit' AND id='lineage' EXCEPT SELECT space,data FROM latest.growth_record WHERE kind='audit' AND id='lineage'").get(),'WRONG_DATABASE')
  check(!db.prepare('SELECT 1 FROM base.growth_revision b LEFT JOIN latest.growth_revision l USING(space) WHERE l.rev IS NULL OR l.rev<b.rev').get(),'OLD_REVISION')
  check(before===after||db.prepare('SELECT 1 FROM latest.growth_revision l LEFT JOIN base.growth_revision b USING(space) WHERE b.rev IS NULL OR l.rev>b.rev').get(),'REVISION_MISMATCH')
  // 取消・削除済みの本文を差分側へ複写しない。削除は行のキーだけで表す。
  db.exec(`CREATE TABLE removed AS SELECT space,kind,id FROM base.growth_record EXCEPT SELECT space,kind,id FROM latest.growth_record;
    CREATE TABLE updated AS SELECT ${columns} FROM latest.growth_record EXCEPT SELECT ${columns} FROM base.growth_record;
    CREATE TABLE revisions AS SELECT space,rev FROM latest.growth_revision;
    CREATE TABLE manifest (before TEXT, after TEXT);`)
  db.prepare('INSERT INTO manifest VALUES (?,?)').run(before,after)
  db.exec('COMMIT')
}
function restore(db,delta){
  attach(db,delta,'patch')
  db.exec('PRAGMA secure_delete=ON; BEGIN')
  const manifest=db.prepare('SELECT before,after FROM patch.manifest').get()
  check(fingerprint(db,'main')===manifest?.before,'WRONG_SNAPSHOT')
  db.exec(`DELETE FROM growth_record WHERE (space,kind,id) IN (SELECT space,kind,id FROM patch.removed);
    INSERT OR REPLACE INTO growth_record (${columns}) SELECT ${columns} FROM patch.updated;
    DELETE FROM growth_revision;
    INSERT INTO growth_revision (space,rev) SELECT space,rev FROM patch.revisions;`)
  check(fingerprint(db,'main')===manifest.after,'INCOMPLETE_DELTA')
  db.exec('COMMIT')
}

async function run([op,...args]){
  const target=args.pop()
  const size={backup:1,changes:2,restore:2,outage:4}
  check(target&&Object.hasOwn(size,op)&&args.length===size[op],'ARGUMENTS')
  const dir=mkdtempSync(join(dirname(target),'.growth-')),temp=join(dir,'staging.sqlite')
  try{
    if(op!=='changes')await snapshot(args[0],temp)
    if(op==='outage'){
      const [,space,start,end]=args
      check(['personal','standard','mock','emulator'].includes(space)&&[start,end].every(t=>/(?:Z|[+-]\d\d:\d\d)$/.test(t)),'ARGUMENTS')
      const db=openDatabase(temp,space)
      try{
        await db.database.atomic(async tx=>check(await tx.get('audit','lineage'),'WRONG_DATABASE'))
        await outage(db.database,Date.parse(start),Date.parse(end))
      }finally{db.close()}
    }
    const db=new DatabaseSync(temp)
    try{
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA journal_mode=DELETE')
      if(op==='changes')changes(db,...args)
      else if(op==='restore')restore(db,args[1])
      inspect(db)
      if(op!=='changes')fingerprint(db,'main')
    }finally{db.close()}
    copyFileSync(temp,target,constants.COPYFILE_EXCL)
    console.info('INFO',op,'検査完了。新規ファイルに保存しました。')
  }finally{rmSync(dir,{force:true,recursive:true})}
}

try{await run(process.argv.slice(2))}
catch(error){
  console.error('ERROR recovery',error instanceof Fault?error.message:error.code??'FAILED')
  process.exitCode=1
}
