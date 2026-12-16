import {leaveAll,renameMember} from './messages.ts'
import {confirm} from './assistant.ts'
import {endCorrespondence} from './correspondence.ts'
import {check,fields,type Tx} from './database.ts'
import type {Companion} from './growth.ts'
import {displayName,type Actor} from './session.ts'
import {disconnect,other,pairs} from './social.ts'

export async function accountAction(tx:Tx,actor:Actor,op:string,body:Record<string,unknown>,now:number){
  const a=actor.account
  if(op==='rename'){
    fields(body,'name');a.name=displayName(body.name)
    tx.put('account',a.id,a.id,a)
    await renameMember(tx,a)
    return {renamed:true}
  }
  fields(body,'proof')
  const proof=await confirm(tx,actor.c,'deleteAccount',{account:a.id,active:a.active,archived:a.archived},body.proof)
  if(proof)return {proof}
  await leaveAll(tx,a)
  const children=await tx.list<Companion>('companion',{owner:a.id})
  check(children.some(c=>c.id===a.active),'SESSION',401)
  for(const r of await pairs(tx,'friend',a.id)){
    const peer=other(r,a.id)
    await disconnect(tx,actor,peer,now)
    await endCorrespondence(tx,actor,peer,now)
  }
  tx.put('tombstone','account/'+a.id,a.id,{kind:'account',id:a.id,removedAt:now},{at:now})
  const ids=children.map(c=>c.id)
  tx.eraseAccount([a.id,...ids,...children.flatMap(c=>c.previousOwner?[c.previousOwner]:[])])
  return {deletedAccount:true,ids}
}
