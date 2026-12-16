import {hour,minute,rules} from '../src/rules.ts'
import {check,throttle,choice,fields,hash,id,input,token,uuid,type Tx} from './database.ts'
import {linked,type Account} from './session.ts'
import {exchanged,requireFriend,unblocked,type Pair} from './social.ts'
import {wallet} from './wallet.ts'

const S=rules.social
type Group={id:string,name:string,admin:string,invite?:string}
type Member={group:string,user:string,name:string,at:number,banned?:boolean}
type Message={id:string,thread:string,from:string,name:string,to:string,at:number,text:string,deleted?:boolean}
type Invite={group:string,expires:number}
type Data=Record<string,unknown>
const key=(group:string,user:string)=>group+'/'+user
const memberships=(tx:Tx,user:string)=>tx.list<Member>('membership',{owner:user,tag:'member'})
const members=(tx:Tx,group:string)=>tx.list<Member>('membership',{peer:group,tag:'member'})
function store(tx:Tx,m:Member,tag='member'){
  tx.put('membership',key(m.group,m.user),m.user,m,{peer:m.group,tag,at:m.at})
}
function save(tx:Tx,g:Group){
  tx.put('group',g.id,g.id,g)
}
async function allowed(tx:Tx,user:string,group:string){
  const m=await tx.get<Member>('membership',key(group,user))
  check(m&&!m.banned,'NOT_FOUND',404)
  return tx.need<Group>('group',group)
}
export async function groups(tx:Tx,a:Account){
  linked(a)
  const groups=[]
  for(const m of await memberships(tx,a.id)){
    const g=await tx.need<Group>('group',m.group)
    groups.push({id:g.id,name:g.name,admin:g.admin===a.id,support:a.support===g.id,points:(await wallet(tx,g.id)).free})
  }
  return {groups}
}
export async function roster(tx:Tx,a:Account,body:Data){
  linked(a);fields(body,'group')
  const g=await allowed(tx,a.id,uuid(body.group))
  return {members:(await members(tx,g.id)).map(m=>({id:m.user,name:m.name,admin:m.user===g.admin}))}
}
export async function renameMember(tx:Tx,a:Account){
  for(const m of await memberships(tx,a.id))store(tx,{...m,name:a.name})
}
function invalidate(tx:Tx,g:Group){
  if(g.invite)tx.remove('groupInvite',g.invite)
  delete g.invite
}
async function leave(tx:Tx,a:Account,g:Group,ban=false){
  const ref=key(g.id,a.id)
  if(ban)store(tx,{...await tx.need<Member>('membership',ref),name:'',banned:true},'banned')
  else tx.remove('membership',ref)
  if(a.support===g.id){
    delete a.support
    tx.put('account',a.id,a.id,a)
  }
  if(g.admin===a.id){
    invalidate(tx,g)
    const [oldest]=await members(tx,g.id)
    if(oldest){g.admin=oldest.user;save(tx,g)}
    else tx.remove('group',g.id)
  }
}
export async function leaveAll(tx:Tx,a:Account){
  for(const m of await memberships(tx,a.id))await leave(tx,a,await tx.need<Group>('group',m.group))
}
export async function community(tx:Tx,a:Account,op:string,body:Data,now:number){
  linked(a)
  if(op==='createGroup'||op==='joinGroup'){
    check((await memberships(tx,a.id)).length<S.maxGroups,'GROUP_LIMIT',409)
    let g:Group
    if(op==='createGroup'){
      fields(body,'name')
      const name=input(body.name,32)
      check(!/[\r\n\t]/.test(name))
      g={id:id(),admin:a.id,name}
    }else{
      fields(body,'code')
      const ref=await hash('group/'+input(body.code,64,64))
      const inv=await tx.get<Invite>('groupInvite',ref)
      check(inv&&inv.expires>now,'INVITE',404)
      g=await tx.need<Group>('group',inv.group)
      check(g.invite===ref&&await unblocked(tx,g.admin,a.id)&&!await tx.get('membership',key(g.id,a.id)),'INVITE',404)
      check((await members(tx,g.id)).length<S.maxMembers,'GROUP_LIMIT',409)
      invalidate(tx,g)
    }
    save(tx,g)
    store(tx,{user:a.id,group:g.id,name:a.name,at:now})
    return {group:g.id}
  }
  const g=await allowed(tx,a.id,uuid(body.group))
  if(op==='leaveGroup'){
    fields(body,'group')
    await leave(tx,a,g)
  }else if(op==='supportGroup'){
    fields(body,'group support')
    check(typeof body.support==='boolean')
    if(body.support)a.support=g.id
    else if(a.support===g.id)delete a.support
    tx.put('account',a.id,a.id,a)
  }else{
    check(g.admin===a.id,'NOT_FOUND',404)
    if(op==='banMember'){
      fields(body,'group user')
      const user=uuid(body.user)
      check(user!==a.id)
      await allowed(tx,user,g.id)
      await leave(tx,await tx.need<Account>('account',user),g,true)
    }else{
      fields(body,'group')
      invalidate(tx,g)
      if(op==='inviteGroup'){
        const code=token(),expires=now+S.inviteExpiresHours*hour
        g.invite=await hash('group/'+code)
        tx.put('groupInvite',g.invite,g.id,{group:g.id,expires},{at:expires,create:true})
        save(tx,g)
        return {code,expires}
      }
      check(op==='cancelGroupInvite')
      save(tx,g)
    }
  }
  return {updated:true}
}

async function thread(tx:Tx,user:string,body:Data){
  check((body.group===undefined)!==(body.peer===undefined))
  if(body.group!==undefined){
    const g=await allowed(tx,user,uuid(body.group))
    return {tag:'group/'+g.id,to:g.id,admin:user===g.admin}
  }
  const peer=uuid(body.peer),friend=await requireFriend(tx,user,peer)
  return {tag:'dm/'+friend.version,to:peer,friend,admin:false}
}
export async function messages(tx:Tx,a:Account,body:Data){
  linked(a);fields(body,'group peer before')
  const {tag,admin,friend}=await thread(tx,a.id,body)
  let before
  if(body.before!==undefined){
    const m=await tx.need<Message>('message',uuid(body.before))
    check(m.thread===tag,'NOT_FOUND',404)
    before={id:m.id,at:m.at}
  }
  const page=await tx.list<Message>('message',{tag,desc:true,limit:S.page+1,before})
  const next=page.length>S.page?page[S.page-1].id:undefined
  const blocked=new Set<string>()
  if(!friend){
    for(const b of await tx.list<Pair>('block',{owner:a.id}))blocked.add(b.to)
    for(const b of await tx.list<Pair>('block',{peer:a.id}))blocked.add(b.from)
  }
  const items=page.slice(0,S.page).flatMap(m=>blocked.has(m.from)||m.deleted?[]:
    [{id:m.id,from:m.from,name:m.name,text:m.text,at:m.at,canDelete:m.from===a.id||admin}])
  return {items,next}
}
export async function post(tx:Tx,a:Account,op:string,body:Data,now:number){
  linked(a)
  const {tag,to,admin,friend}=await thread(tx,a.id,body)
  if(op==='post'){
    fields(body,'group peer text')
    const text=input(body.text,S.maxMessageLength)
    await throttle(tx,'post/'+a.id,a.id,now,minute,S.maxPostsPerMinute)
    const m:Message={id:id(),thread:tag,from:a.id,to,name:a.name,at:now,text}
    tx.put('message',m.id,m.from,m,{peer:to,tag,at:now,create:true})
    if(friend)exchanged(tx,friend,a.id,now)
    return {id:m.id}
  }
  const m=body.message===undefined?undefined:await tx.need<Message>('message',uuid(body.message))
  if(m)check(m.thread===tag&&!m.deleted,'NOT_FOUND',404)
  if(op==='removeMessage'){
    fields(body,'group peer message')
    check(m&&(admin||m.from===a.id),'NOT_FOUND',404)
    tx.put('message',m.id,m.from,{...m,text:'',name:'',deleted:true},{peer:m.to,tag,at:m.at})
    return {removed:true}
  }
  fields(body,'group peer message reason')
  check(m?m.from!==a.id:friend,'NOT_FOUND',404)
  const reason=choice(body.reason,['spam','harassment','privacy','other'] as const)
  const target=m?.from??to
  const ref=[a.id,tag,m?.id??target].join('/')
  if(!await tx.get('report',ref))tx.put('report',ref,a.id,{target,thread:tag,message:m?.id,reason,at:now},{peer:target,tag:'open',at:now,create:true})
  return {reported:true}
}
