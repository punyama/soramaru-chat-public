import {check,type Database} from './database.ts'
import {save,settle,type Companion} from './growth.ts'

type Outage={from:number,until:number,affected:number,recordedAt:number}

// 運用者が復旧時、リクエストの受付を再開する前に実行する。利用者向けのAPIは持たない。
export async function outage(db:Database,from:number,until:number,now=Date.now()){
  check(Number.isSafeInteger(from)&&Number.isSafeInteger(until)&&from>0&&from<until&&until<=now,'INTERVAL')
  return db.atomic(async tx=>{
    const key='outage/'+from+'/'+until
    const past=await tx.get<Outage>('audit',key)
    if(past)return past
    const audits=await tx.list<Outage>('audit',{tag:'outage',since:from})
    check(!audits.some(a=>a.from<until),'OVERLAP')
    const active=await tx.list<Companion>('companion',{tag:'active'})
    for(const c of active){
      check(c.lastSettledAt<=from,'ALREADY_SETTLED')
      settle(tx,c,from)
      let start=from
      if(c.visit&&c.visit.until<=until){
        start=c.visit.until
        settle(tx,c,start)
      }
      if(c.sleepSince===undefined&&!c.visit)c.absence.excludedMs+=until-start
      settle(tx,c,until)
      c.version++
      save(tx,c)
    }
    const event={from,until,affected:active.length,recordedAt:now}
    tx.put('audit',key,'system',event,{tag:'outage',at:until,create:true})
    return event
  })
}
