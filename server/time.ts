import {check,input} from './database.ts'
import {day,minute} from '../src/rules.ts'

const formatters=new Map<string,Intl.DateTimeFormat>()
function formatter(zone:string){
  let fmt=formatters.get(zone)
  if(!fmt){
    try {
      fmt=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
    }catch{check(false,'ZONE')}
    if(formatters.size>=32)formatters.clear()
    formatters.set(zone,fmt)
  }
  return fmt
}
export function validZone(value:unknown){
  const zone=input(value,64)
  check(/^[A-Za-z_+-]+(?:\/[a-zA-Z_+0-9-]+){0,2}$/.test(zone),'ZONE')
  formatter(zone)
  return zone
}
export function minutes(s:unknown){
  check(typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s),'CLOCK')
  return Number(s.slice(0,2))*60+Number(s.slice(3))
}
export function wall(utc:number,zone:string){
  const x=Object.fromEntries(formatter(zone).formatToParts(utc).map(p=>[p.type,Number(p.value)]))
  return Date.UTC(x.year,x.month-1,x.day,x.hour,x.minute)
}
// UTCの前日・当日・翌日から候補になるオフセットを取り、夏時間の欠落・重複を逆変換で判定。
export function instants(local:number,zone:string){
  const options=new Set<number>()
  for(const probe of [local-day,local,local+day]){
    const at=local+probe-wall(probe,zone)
    if(wall(at,zone)===local)options.add(at)
  }
  return [...options].sort((a,b)=>a-b)
}
export function when(value:unknown,zone:string,now:number){
  const local=input(value,16)
  check(/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(local),'CLOCK')
  const ms=Date.parse(local+'Z')
  check(Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,16)===local,'CLOCK')
  const times=instants(ms,zone)
  check(times.length===1,'CLOCK_AMBIGUOUS')
  check(times[0]>now&&times[0]<=now+366*day,'DATE_RANGE')
  return {at:times[0],zone,local}
}
export function timeOfDay(utc:number,zone:string){return (wall(utc,zone)%day)/minute}
