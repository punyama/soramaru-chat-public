import {contract,quote,stopRenewal} from './billing.ts'
import {begin,dispatchPayments,enabled,orders,receive,simulate,type Payments} from './commerce.ts'
import {check,Fault,fields,hash,throttle,input,uuid,productMode,type Database,type Tx} from './database.ts'
import {advance,noticeState,respondConcern,storePreferences,type Notifications} from './concerns.ts'
import {community,groups,messages,post,roster} from './messages.ts'
import {accountAction} from './account.ts'
import {unsubscribe} from './push.ts'
import {assistant,notebook} from './assistant.ts'
import {adAction,adMode,callback,film,type Ads} from './ads.ts'
import {draw,drawHistory} from './draw.ts'
import {login,summary,wallet,type Ledger} from './wallet.ts'
import {demoReply} from '../src/demo.ts'
import {validMessage} from '../src/state.ts'
import {minute} from '../src/rules.ts'
import {save,settle} from './growth.ts'
import {authAttempt,verifiedIdentity,type IdentitySettingsView} from './identity.ts'
import {archives,restoreChild,authenticate,link,type Actor,type Auth} from './session.ts'
import {disconnect,friends,social,visits,visitView} from './social.ts'
import {correspondence,endCorrespondence,mail,expireVisitCards} from './correspondence.ts'
import {relay,type Context} from './visit-chat.ts'
import {personal,ownState,knowledge,refreshRights} from './companion.ts'

export type Runtime=Notifications&Ads&{db:Database,identity?:IdentitySettingsView,devAdmin?:string,payments?:Payments,clock?:()=>number,hosted?:boolean,generate?:(context:Context)=>Promise<string>}
export type Effect=Record<string,unknown>
type Receipt={fingerprint:string,result:Effect}
const chatUnlocked=(mode:string,actor:Actor)=>mode==='demo'||Object.keys(actor.c.mastery).some(k=>k!=='beginner')
export function view(runtime:Runtime,actor:Actor,auth:Auth,balance:ReturnType<typeof summary>,due:boolean,notifications:ReturnType<typeof noticeState>,stay?:Awaited<ReturnType<typeof visitView>>,mock=false){
  const {account:a,c}=actor
  const mode=productMode(runtime.db.space)
  return {ads:adMode(runtime),wallet:balance,due,notifications,stay,mock,mode,identity:runtime.identity,chatUnlocked:chatUnlocked(mode,actor),
    debug:!!a.identity&&!runtime.hosted&&runtime.devAdmin===a.id,research:a.research??false,child:ownState(c),account:{id:a.id,name:a.name,linked:!!a.identity,archived:a.archived.length,
    hosted:auth.hosted,signedIn:!!auth.identity,provider:a.provider}}
}
export type View=ReturnType<typeof view>
async function apply(tx:Tx,actor:Actor,auth:Auth,op:string,body:Effect,actionId:string,now:number,runtime:Runtime):Promise<Effect>{
  if(['post','report','removeMessage'].includes(op))return post(tx,actor.account,op,body,now)
  if(['createGroup','joinGroup','inviteGroup','cancelGroupInvite','leaveGroup','banMember','supportGroup'].includes(op))
    return community(tx,actor.account,op,body,now)
  if(op==='demoChat'){
    fields(body,'message')
    check(chatUnlocked(productMode(tx.space),actor),'LOCKED',403)
    check(validMessage(body.message))
    return {reply:demoReply()}
  }
  if(['startAd','closeAd','finishDemoAd'].includes(op))return adAction(tx,actor,op,body,now,runtime)
  if(['previewDraw','takeWelcome','draw'].includes(op))return draw(tx,actor,op,body,actionId,now)
  if(enabled(runtime)){
    if(op==='quote')return quote(tx,actor,body,now)
    if(op==='stopRenewal')return stopRenewal(tx,actor,body,now)
    if(op==='beginOrder')return begin(tx,actor,body,now)
    if(op==='mockCheckout')return simulate(tx,actor,body,now)
  }
  if(op==='deleteAccount'||op==='rename')return accountAction(tx,actor,op,body,now)
  if(op==='research'){
    fields(body,'allow');check(typeof body.allow==='boolean')
    actor.account.research=body.allow
    tx.put('account',actor.account.id,actor.account.id,actor.account)
    tx.put('consent',actionId,actor.account.id,{scope:'own-top-only',allow:body.allow,at:now},{at:now,create:true})
    return {updated:true}
  }
  if(op==='debugTraits'){
    fields(body,'')
    check(!runtime.hosted&&actor.account.identity&&runtime.devAdmin===actor.account.id,'NOT_FOUND',404)
    return {traits:actor.c.traits}
  }
  if(op==='restoreChild'){
    const result=await restoreChild(tx,actor,body,now)
    await refreshRights(tx,actor.c)
    return result
  }
  if(op==='link'){
    const result=await link(tx,actor,auth,body,now,async(_tx,_a,c)=>check(!c.visit,'END_VISIT',409))
    if(result.linked)await refreshRights(tx,actor.c)
    return result
  }
  if(op==='logout'){
    fields(body,'')
    check(actor.account.identity,'LINK_REQUIRED',403)
    await unsubscribe(tx,actor.c,actor.key)
    tx.remove('session',actor.key)
    return {loggedOut:true}
  }
  if(['removeFriend','block'].includes(op)){
    fields(body,'peer')
    const peer=uuid(body.peer)
    await disconnect(tx,actor,peer,now,op==='block')
    await endCorrespondence(tx,actor,peer,now)
    return {ended:true}
  }
  if(['invite','cancelInvite','join','relation','answerRelation','unblock','offerVisit','acceptVisit','endVisit'].includes(op)){
    const result=await social(tx,actor,op,body,now)
    if(op==='endVisit')await expireVisitCards(tx,await tx.need('visit',uuid(body.visitId)),now)
    return result
  }
  if(['share','letter','revoke','recall','hideLetter','myCard','openLetter'].includes(op))
    return correspondence(tx,actor,op,body,now)
  if(['noticeSettings','pushOn','pushOff','answerConcern','dismissConcern'].includes(op))return respondConcern(tx,actor,op,body,now,runtime)
  if(op==='sleep')await advance(tx,actor.c,now,runtime)
  if(['memo','forget','help','reminderMode'].includes(op))return assistant(tx,actor.c,op,body)
  return personal(tx,actor.c,op,body,actionId)
}
export async function command(runtime:Runtime,auth:Auth,data:unknown){
  fields(data,'op body actionId scope version')
  const op=input(data.op,32),body=data.body===undefined?{}:data.body
  check(body&&typeof body==='object'&&!Array.isArray(body))
  return runtime.db.atomic(async tx=>{
    const now=runtime.clock?.()??Date.now()
    const actor=await authenticate(tx,auth,now,op==='boot')
    const owner=actor.account.id,c=actor.c
    check(op==='boot'||uuid(data.scope)===c.id,'STALE_SESSION',409)
    settle(tx,c,now)
    const funds=await login(tx,owner,now)
    let result:Effect={}
    if(op==='messages')result=await messages(tx,actor.account,body as Effect)
    else if(op==='roster')result=await roster(tx,actor.account,body as Effect)
    else if(['boot','state','notices','groups','knowledge','notebook','openConcern','friends','visits','mail','orders','archives','drawHistory'].includes(op)){
      fields(body,op==='openConcern'?'eventId':'')
      if(op==='boot'&&actor.cookie)result.confirmSession=true
      if(op==='notices'){
        const recent=await tx.list<Ledger>('ledger',{owner,desc:true,limit:12})
        result={rewards:recent.filter(e=>e.delta>0&&e.kind!=='initial').slice(0,5)
          .map(({kind,delta,at,balance})=>({kind,delta,at,balance}))}
      }
      if(op==='drawHistory')result=await drawHistory(tx,owner)
      if(op==='archives')result=await archives(tx,actor.account)
      if(op==='orders'){
        check(enabled(runtime),'NOT_FOUND',404)
        result={orders:await orders(tx,actor),contract:await contract(tx,owner,now)}
      }
      if(op==='groups')result=await groups(tx,actor.account)
      if(op==='friends')result=await friends(tx,actor.account,now)
      if(op==='visits')result=await visits(tx,actor,now)
      if(op==='mail')result=await mail(tx,actor,now)
      if(op==='notebook')result={notes:await notebook(tx,c)}
      if(op==='knowledge')result={lessons:await knowledge(tx,c)}
    }else{
      const actionId=uuid(data.actionId),key=owner+'/'+actionId
      const fingerprint=await hash(owner+'/'+JSON.stringify(data))
      const previous=await tx.get<Receipt>('receipt',key)
      if(previous){
        check(previous.fingerprint===fingerprint,'ACTION_CONFLICT',409)
        result={...previous.result,replayed:true}
      }else{
        check(Number.isSafeInteger(data.version)&&data.version===c.version,'STALE',409)
        await throttle(tx,owner,owner,now,minute,150)
        result=await apply(tx,actor,auth,op,body as Effect,actionId,now,runtime)
        if(result.deletedAccount||result.loggedOut){
          const events=await advance(tx,c,now,{})
          return {cookie:undefined,response:{now,view:view(runtime,actor,auth,summary(funds,now),false,noticeState(events,{})),result}}
        }
        // 結果の再利用範囲は本人の非機密操作だけ。共有データや認証情報は保持しない。
        const repeatable=['demoChat','finishDemoAd','startAd','closeAd','draw','previewDraw','takeWelcome','quote','stopRenewal','beginOrder','mockCheckout','gift','migrate','outfit','preset','reading','room','job','practiceStart','practiceDone','sleep','talked','answerConcern','dismissConcern','letter','share','recall','acceptVisit','offerVisit','endVisit']
        const receipt={fingerprint,result:repeatable.includes(op)&&!result.proof&&!result.review?result:{accepted:true}}
        tx.put('receipt',key,owner,receipt,{at:now,tag:op,create:true})
        if(!['demoChat','turn','welcome','practiceStart','logout','help'].includes(op)&&!result.select&&!result.proof)actor.c.version++
      }
    }
    save(tx,actor.c)
    const events=await advance(tx,actor.c,now,runtime)
    if(op==='welcome'&&!result.replayed){
      events.preferences.lastWelcome=now
      storePreferences(tx,events.preferences)
    }
    const notifications=noticeState(events,runtime)
    if(op==='openConcern'){
      const eventId=uuid((body as Effect).eventId)
      result={available:notifications.queue.some(e=>e.id===eventId)}
    }
    const due=actor.c.remindersOn&&(await tx.list('reminder',{owner:actor.c.id,tag:'active',until:now,limit:1})).length>0
    const latest=actor.account.id===owner?await wallet(tx,owner):await login(tx,actor.account.id,now)
    return {cookie:actor.cookie,response:{now,view:view(runtime,actor,auth,summary(latest,now),due,notifications,await visitView(tx,actor,now),enabled(runtime)),result}}
  })
}
export async function getAuth(req:Request,hosted=false):Promise<Auth>{
  const user=hosted&&req.headers.get('oai-authenticated-user-id')
  const identity=user&&req.headers.get('oai-authenticated-user-email')?await hash('site-v1/'+user):undefined
  return {secure:new URL(req.url).protocol==='https:',cookie:req.headers.get('cookie')??'',hosted,identity}
}
export async function bytes(req:Request,maximum:number){
  check(Number(req.headers.get('content-length')??0)<=maximum,'TOO_LARGE',413)
  const reader=req.body?.getReader()
  check(reader)
  const buffer=new Uint8Array(maximum)
  let length=0
  for(;;){
    const {done,value}=await reader.read()
    if(done)break
    if(length+value.length>maximum){await reader.cancel();throw new Fault('TOO_LARGE',413)}
    buffer.set(value,length);length+=value.length
  }
  return buffer.subarray(0,length)
}
const privateHeaders={'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff'}
export async function api(runtime:Runtime,req:Request){
  try {
    const url=new URL(req.url)
    if(url.pathname==='/api/ads/ssv')return await callback(runtime,req)
    if(url.pathname==='/api/payments/webhook'&&enabled(runtime)){
      check(req.method==='POST','METHOD',405)
      const result=await receive(runtime,await bytes(req,256*1024),req.headers.get('stripe-signature')??'')
      return Response.json(result,{headers:privateHeaders})
    }
    check(['/api/life','/api/relay','/api/ad-film'].includes(url.pathname),'NOT_FOUND',404)
    check(req.method==='POST','METHOD',405)
    check(req.headers.get('origin')===url.origin&&(!req.headers.has('sec-fetch-site')||req.headers.get('sec-fetch-site')==='same-origin'),'ORIGIN',403)
    check(req.headers.get('content-type')?.split(';')[0]==='application/json','CONTENT_TYPE',415)
    const raw=await bytes(req,16*1024)
    let data:unknown
    try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))}
    catch{throw new Fault('INVALID')}
    const auth=await getAuth(req,runtime.hosted)
    if(runtime.identity?.emulator)check(runtime.db.space==='emulator'&&!runtime.hosted&&url.hostname==='127.0.0.1','UNSAFE_EMULATOR',503)
    const network=runtime.hosted?req.headers.get('cf-connecting-ip')??'hosted':'local'
    const op=(data as Effect|null)?.op
    const authorization=req.headers.get('authorization')
    if(authorization||op==='authSend'){
      check(url.pathname==='/api/life'&&runtime.identity&&(op==='link'||op==='authSend'),'IDENTITY',401)
      const now=runtime.clock?.()??Date.now()
      if(op==='authSend'){
        fields(data,'op channel')
        check(data.channel==='email'||data.channel==='phone')
        await authAttempt(runtime.db,auth,network,now,data.channel)
        return Response.json({ready:true},{headers:privateHeaders})
      }
      await authAttempt(runtime.db,auth,network,now,'verify')
      auth.external=await verifiedIdentity(runtime.identity,authorization!,now)
    }
    if(url.pathname==='/api/ad-film')return await film(runtime,auth,data)
    if(url.pathname==='/api/relay'){
      fields(data,'scope body validateOnly')
      fields(data.body,'visitId peer cardId message')
      const result=await relay(runtime,auth,uuid(data.scope),data.body,data.validateOnly===true)
      return Response.json(result,{headers:privateHeaders})
    }
    const {cookie,response}=await command(runtime,auth,data)
    if(response.result.queued)await dispatchPayments(runtime).catch(()=>console.warn('WARN mock notification pending'))
    const headers=new Headers(privateHeaders)
    if(cookie)headers.set('Set-Cookie',cookie)
    return Response.json(response,{headers})
  }catch(error){
    const known=error instanceof Fault
    if(!known)console.error('ERROR life request failed',error instanceof Error?error.name:'unknown')
    return Response.json({error:known?error.message:'SERVER_ERROR'},{status:known?error.status:500,headers:privateHeaders})
  }
}
