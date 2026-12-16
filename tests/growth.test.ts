import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {books,jobs,professions,qualifies} from '../src/catalog.ts'
import {abilityKeys,day,domains,hour,level,minute,pointsFor,stars,threshold,totals} from '../src/rules.ts'
import {library,byId} from '../server/lessons.ts'
import {id,type Tx} from '../server/database.ts'
import {openDatabase} from '../server/sqlite.ts'
import {chatReward,chooseBook,createCompanion,durationMs,interact,practiceReward,save,setSleep,settle,welcome,type Companion} from '../server/growth.ts'

const t=1_800_000_000_000
async function isolated(fn:(tx:Tx,c:Companion)=>Promise<void>|void){
  const {database,close}=openDatabase(':memory:')
  try {await database.atomic(async tx=>fn(tx,createCompanion(id(),t)))}
  finally {close()}
}

test('AC05/23　6冊各16単元。出典・算数の別計算・英語の対訳と同義語を照合',()=>{
  for(const [key,book] of Object.entries(books)){
    if(!book.paid)assert.equal(library[key].length,16)
    for(const l of library[key]){
      assert.equal(byId[l.lessonId],l)
      assert.equal(l.primary,book.primary);assert.equal(l.secondary,book.secondary)
      for(const field of Object.values(l))assert.ok(field)
      if(key==='animals')assert.match(l.source,/^https:\/\/animals\.sandiegozoo\.org\/animals\/[a-z-]+$/)
      if(key==='math'){
        for(const eq of [l.example,l.practice.split(' ')[0]+'＝'+l.answer]){
          const [,left,op,right,total]=/^(\d+)(.)(\d+)＝(\d+)$/.exec(eq)!
          const a=Number(left),b=Number(right),n=Number(total)
          assert.ok(op==='＋'?n-b===a:op==='−'?n+b===a:op==='×'?n/b===a:op==='÷'&&n*b===a)
        }
      }
    }
  }
  const glossary=['Hello/こんにちは','Good morning/おはよう','Good night/おやすみなさい','Thank you/ありがとう',
    'You are welcome/どういたしまして','See you tomorrow/また明日','How are you/元気ですか','I am happy/うれしいです',
    'This is a book/これは本です','I like apples/りんごが好きです','It is sunny/晴れています','I can swim/泳げます',
    'May I sit here/ここに座ってもいいですか','Let us go together/一緒に行きましょう','Are you ready/準備はできましたか',
    'Have a nice day/よい一日を','Where is the station/駅はどこですか','Two tickets, please/切符を二枚お願いします',
    'Is this seat free/この席は空いていますか','I need a map/地図が必要です','May I take a photo/写真を撮ってもいいですか',
    'Water, please/お水をお願いします','I have a reservation/予約しています']
  for(const l of [...library.english,...library.travel]){
    assert.ok(glossary.includes(l.word.replace(/[.!?]$/,'')+'/'+l.example))
    assert.equal(l.answer,l.word)
    assert.ok(['learnenglish.britishcouncil.org','dictionary.cambridge.org','www.mext.go.jp'].includes(new URL(l.source).hostname))
  }
  assert.equal(library.english[3].equivalenceKey,library.travel[1].equivalenceKey)
  assert.equal(Object.keys(byId).length,104)
  for(let n=0;n<=10;n++){assert.equal(level(threshold(n)),n);if(n>0)assert.equal(level(threshold(n)-1),n-1)}
})
test('AC13/24　個体ごとの単元完了1ms前にDBを再起動し並行精算しても最初の一語と報酬各1つ',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'growth-')),file=join(dir,'test.sqlite')
  const c=createCompanion(id(),t),duration=durationMs(c,library.words[0])
  try {
    const db=openDatabase(file)
    try {await db.database.atomic(async tx=>{
      chooseBook(c,'words','read');settle(tx,c,t+duration-1);save(tx,c,true)
      assert.equal(c.pages.words.ms,duration-1);assert.equal(c.xp.language,0)
    })}finally{db.close()}
    const a=openDatabase(file),b=openDatabase(file)
    try {
      const results=await Promise.all([a,b,a,b].map(({database})=>database.atomic(async tx=>{
        const x=await tx.need<Companion>('companion',c.id)
        settle(tx,x,t+duration);save(tx,x)
        return welcomeAndSave(tx,x)
      })))
      assert.equal(results.filter(r=>r.discovery?.lessonId==='words-1').length,1)
      await a.database.atomic(async tx=>{
        const x=await tx.need<Companion>('companion',c.id)
        assert.equal(x.xp.language,6);assert.equal(x.xp.care,2)
        assert.equal((await tx.list('reward',{owner:c.owner})).length,1)
        assert.equal(x.pages.words.ms,0)
        settle(tx,x,t);assert.equal(x.lastSettledAt,t+duration)
        assert.equal((await tx.list('audit',{owner:c.owner})).length,1)
      })
    }finally{a.close();b.close()}
  }finally{rmSync(dir,{recursive:true,force:true})}
})
function welcomeAndSave(tx:Tx,c:Companion){const notice=welcome(c);save(tx,c);return notice}

test('AC06/14/15　細かい精算と7日一括で同じ学習・予算・論理時刻。発見は1回',()=>isolated((tx,c)=>{
  const b=createCompanion(c.owner,t),duration=durationMs(c,library.words[0])
  const units=Math.floor(day/duration),extra=Math.floor((2*day-16*duration)/durationMs(c,library.math[0]))
  b.traits={...c.traits}
  for(const x of [c,b]){
    chooseBook(x,'words','read')
    chooseBook(x,'math','queue')
    chooseBook(x,'english','queue')
    chooseBook(x,'animals','queue')
    assert.throws(()=>chooseBook(x,'help','queue'),/QUEUE_FULL/)
  }
  for(let i=1;i<=168;i++)settle(tx,b,t+i*hour)
  settle(tx,c,t+7*day);settle(tx,c,t+7*day)
  assert.equal(c.xp.language,units*6);assert.equal(c.bond,56);assert.equal(c.remainingMs,0)
  assert.equal(c.xp.nature,0);assert.equal(c.recent[0].occurredAt,t+duration);assert.equal(c.recent[0].settledAt,t+7*day)
  const comparable=(x:Companion)=>({...x,id:0,recent:x.recent.map(e=>({...e,settledAt:0}))})
  assert.deepEqual(comparable(c),comparable(b))
  assert.deepEqual(welcome(c),{tears:true,discovery:{count:units,lessonId:'words-1'}})
  assert.deepEqual(welcome(c),{tears:false,discovery:undefined})
  interact(tx,c,'gift',true)
  settle(tx,c,t+8*day);assert.equal(c.pages.words.index,16);assert.equal(c.pages.math.index,extra)
  assert.equal(c.reading,'math');assert.equal(c.xp.numbers,6*extra)
}))
test('AC17〜19　長期不在の差分だけを引き、下限を強制せず無料交流の1日上限内でで回復',()=>isolated((tx,c)=>{
  for(const [h,loss] of [[72,0],[96,1],[168,4],[192,5],[312,5],[2000,5]]){
    settle(tx,c,t+h*hour);assert.equal(c.absence.loss,loss);assert.equal(c.bond,60-loss)
    assert.equal(welcome(c).tears,h===168)
  }
  assert.equal(c.xp.nature,4)
  for(const n of [10,22]){
    const x=createCompanion(c.owner,t);x.absence.base=x.bond=n
    settle(tx,x,t+500*day);assert.equal(x.bond,Math.min(n,20))
  }
  for(let d=0;d<5;d++){
    settle(tx,c,t+2000*hour+day*d)
    for(let j=0;j<3;j++)interact(tx,c,id(),true)
    assert.equal(c.bond,55+(d+1)*6);assert.equal(c.mood,'happy')
  }
}))
test('AC20/21/50　訪問とおやすみは独立。重なった時間を一度だけ除外し、起床で予算を増やさない',()=>isolated((tx,c)=>{
  chooseBook(c,'animals','read');settle(tx,c,t+minute)
  c.visit={id:id(),until:t+day};setSleep(c,true)
  settle(tx,c,t+3*day);interact(tx,c,'gift',true);assert.equal(c.remainingMs,day-minute)
  settle(tx,c,t+30*day);assert.equal(c.pages.animals.ms,minute);assert.equal(c.bond,62)
  assert.equal(c.visit,undefined);assert.equal(c.sleepSince,t+minute)
  setSleep(c,false);assert.throws(()=>setSleep(c,false),/SLEEP_UNCHANGED/)
  assert.equal(c.remainingMs,day-minute);settle(tx,c,t+33*day)
  assert.equal(c.bond,62);assert.equal(c.pages.animals.ms,day%durationMs(c,library.animals[0]))
  c.visit={id:id(),until:t+34*day}
  settle(tx,c,t+35*day);assert.equal(c.bond,61);assert.equal(c.absence.start,t+3*day)
  assert.equal(c.absence.excludedMs,28*day)
  assert.equal(c.remainingMs,0);assert.equal(c.pages.animals.index,Math.floor(day/durationMs(c,library.animals[0])))
  for(let i=0;i<10;i++){setSleep(c,true);setSleep(c,false)}
  assert.equal(c.remainingMs,0);assert.equal(c.bond,61)
}))
test('AC22/23　1冊の再読はJSTの日ごとに3回。会話の24時間窓、同じ能力の実践2回を別計上',()=>isolated(async(tx,c)=>{
  const duration=durationMs(c,library.math[0])
  chooseBook(c,'math','read');settle(tx,c,t+day);interact(tx,c,'book1',false)
  const end=t+16*duration
  settle(tx,c,end);assert.equal(c.reading,undefined);assert.equal(c.xp.numbers,96)
  const midnight=Math.ceil((end+9*hour)/day)*day-9*hour
  settle(tx,c,midnight)
  welcome(c);chooseBook(c,'math','read');interact(tx,c,'book2',false);settle(tx,c,midnight+day-1)
  assert.equal(c.xp.numbers,102);assert.equal(welcome(c).discovery,undefined)
  interact(tx,c,'book3',false)
  const next=midnight+(Math.floor(day/duration)+1)*duration
  settle(tx,c,next);assert.equal(c.xp.numbers,104)
  for(const text of ['同じだよ',' 同じだよ！','同じだよ…'])await chatReward(tx,c,id(),text,'language')
  assert.equal(c.xp.language,2);assert.equal(c.bond,62)
  for(let i=0;i<8;i++)await chatReward(tx,c,id(),String(i),'language')
  assert.equal(c.xp.language,12);assert.equal(c.bond,66)
  for(const d of domains)for(let i=0;i<4;i++)practiceReward(tx,c,id(),d)
  assert.ok(abilityKeys.every(d=>pointsFor(c.practice,d)===2));assert.equal(c.xp.language,22)
  settle(tx,c,next+day);await chatReward(tx,c,id(),'同じだよ','language')
  assert.equal(c.xp.language,24)
}))

test('AC07〜09　最低個体値でも無料教材・実践で全8職に到達。既得の役割も維持',()=>isolated(async(tx,c)=>{
  for(const job of Object.values(jobs)){
    const xp=totals(),pr=totals()
    if(job.subject){
      for(const d of abilityKeys){xp[d]=((job.levels[d]??1)-1)*200;pr[d]=job.practice[d]??0}
      assert.equal(qualifies(job,xp,pr,3),true)
      assert.equal(qualifies(job,xp,pr,2),false)
      for(const d of abilityKeys){
        if(xp[d])assert.equal(qualifies(job,{...xp,[d]:xp[d]-1},pr,3),false)
        if(pr[d])assert.equal(qualifies(job,xp,{...pr,[d]:pr[d]-1},3),false)
      }
      continue
    }
    for(const d of domains){xp[d]=threshold(job.levels[d]??0);pr[d]=job.practice[d]??0}
    assert.equal(qualifies(job,xp,pr),true)
    for(const d of domains){
      if(xp[d])assert.equal(qualifies(job,{...xp,[d]:xp[d]-1},pr),false)
      if(pr[d])assert.equal(qualifies(job,xp,{...pr,[d]:pr[d]-1}),false)
    }
  }
  for(const d of abilityKeys)c.traits[d]=0
  assert.equal(durationMs(c,library.words[0]),Math.ceil(120*minute/.95))
  assert.deepEqual([0,199,200,399,400,599,600,799,800,1000].map(stars),[1,1,2,2,3,3,4,4,5,5])
  let time=t
  for(const d of abilityKeys){
    const book=Object.keys(books).find(k=>books[k].primary===d&&!books[k].paid)!
    chooseBook(c,book,'read');interact(tx,c,id(),false)
    for(let i=0;i<2;i++){settle(tx,c,time+=day);interact(tx,c,id(),true)}
    assert.equal(c.pages[book].index,16)
  }
  for(let i=0;i<31;i++){
    settle(tx,c,time+=day)
    for(const d of abilityKeys)for(let j=0;j<2;j++)practiceReward(tx,c,id(),d)
  }
  for(const d of abilityKeys)assert.ok(pointsFor(c.xp,d)>=400)
  assert.deepEqual(Object.keys(c.mastery).sort(),['beginner',...Object.keys(professions)].sort())
  c.mastery.daily_secretary=0
  c.job='daily_secretary';settle(tx,c,time+day)
  for(const d of ['care','care','organize'] as const)practiceReward(tx,c,id(),d)
  assert.equal(c.mastery.daily_secretary,2)
  c.xp.english=1000;practiceReward(tx,c,id(),'english');assert.equal(c.xp.english,1000)
}))

test('BASE03　旧版の育成・職業を保全し、読書進捗を比率で変換。休止中は不在に数えず再変換しない',async()=>{
  await isolated(async(tx,c)=>{
    c.rulesVersion='growth-v1'
    Reflect.deleteProperty(c,'traits')
    c.mastery.numbers_secretary=5;c.job='numbers_secretary'
    c.reading='animals';c.pages.animals={index:2,ms:60*minute,cycle:1}
    c.sleepSince=t;c.lastSettledAt=t+5*day
    const before=structuredClone(c)
    settle(tx,c,t+7*day)
    const original=await tx.need<{before:Companion}>('migration','growth-v1/'+c.id)
    assert.deepEqual(original.before,before)
    assert.equal(c.pages.animals.ms,Math.floor(durationMs(c,library.animals[2])/2))
    assert.equal(c.job,before.job);assert.deepEqual(c.mastery,before.mastery)
    assert.equal(c.rulesVersion,'growth-v2')
    assert.ok(abilityKeys.every(k=>Number.isInteger(c.traits[k])&&c.traits[k]>=0&&c.traits[k]<=31))
    const values={...c.traits}
    setSleep(c,false);settle(tx,c,t+7*day)
    assert.equal(c.bond,before.bond);assert.equal(c.absence.excludedMs,7*day)
    assert.deepEqual(c.traits,values)
    assert.equal((await tx.list('migration',{owner:c.id})).length,1)
  })
})
