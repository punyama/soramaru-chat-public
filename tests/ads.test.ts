import test from 'node:test'
import assert from 'node:assert/strict'
import {id,Fault} from '../server/database.ts'
import {rules,day} from '../src/rules.ts'
import {rewarded} from '../src/ads.ts'
import {fixture,origin} from './room.ts'
import {api} from '../server/service.ts'

const E=rules.economy
// 目的 模擬映像とSSVを分離。実配信先は使用せず、最後まで配信されたセッションだけ日次上限内で1回確定する。
test('AC-22　閉じる、時間経過のみ、他端末、不正な証跡、再訪、5件上限を区別する',async t=>{
  const {client,time,db,request}=fixture(t,{media:async file=>new Response(file)})
  const a=await client(),b=await client()
  const play=async(session:unknown,part:number,proof?:string,status=200,user=a)=>{
    const r=await request({scope:user.child.id,session,part,proof,format:'webm'},{cookie:user.cookie},'/api/ad-film')
    assert.equal(r.status,status)
    if(status===200)assert.equal(await r.text(),'ad-'+part+'.webm')
    return r.headers.get('x-playback')??undefined
  }
  const start=async()=>String((await a.act('startAd')).session)
  const expired=await start(),base=a.view.wallet.free
  time.now+=E.adExpires*1000
  await play(expired,0,undefined,409)
  const closed=await start()
  await a.act('closeAd',{session:closed})
  await play(closed,0,undefined,409)
  const stopped=await start()
  await play(stopped,0,undefined,404,b)
  const first=await play(stopped,0)
  time.now+=E.adDuration*1000
  await a.act('finishDemoAd',{session:stopped,proof:first},409)
  await a.act('closeAd',{session:stopped})
  assert.equal(a.view.wallet.free,base)
  for(let i=1;i<=5;i++){
    const session=await start(),proof=await play(session,0)
    await play(session,1,proof,409)
    time.now+=E.adDuration*500
    const final=await play(session,1,proof)
    time.now+=E.adDuration*500
    await a.act('finishDemoAd',{session,proof},409)
    const packet=a.packet('finishDemoAd',{session,proof:final})
    const all=await Promise.all([a.send(packet),a.send(packet),a.send(packet)])
    assert.equal(all.filter(e=>e.replayed).length,2)
    await a.act('finishDemoAd',{session,proof:final},409)
    await a.act('boot')
    assert.equal(a.view.wallet.free,base+i*20);assert.equal(a.view.wallet.sendFree,0)
    assert.equal(a.view.wallet.adsLeft,5-i)
  }
  await a.act('startAd',{},409)
  assert.equal((await db.atomic(tx=>tx.list('ledger',{owner:a.user,tag:'ad'}))).length,5)
  time.now+=day;await a.act('state')
  assert.equal(a.view.wallet.adsLeft,5)
  assert.equal((await request({},{},'/api/ads/ssv')).status,404)
})
test('SEC-09　テスト用の検証境界だけがSSVを確定。無効な通知、同じ取引の別セッション、確定後の再送',async t=>{
  const {runtime,client}=fixture(t,{},'test')
  const a=await client()
  assert.equal(a.view.ads,'off')
  await a.act('startAd',{},404)
  let session='',ok=false
  const transaction=id()
  runtime.google={unit:'/example',verify:async()=>{
    if(!ok)throw new Fault('INVALID_SSV',401)
    return {session,transaction}
  }}
  session=String((await a.act('startAd')).session)
  await a.act('finishDemoAd',{session,proof:'other'},409)
  const callback=async()=> (await api(runtime,new Request(origin+'/api/ads/ssv'))).status
  assert.equal(await callback(),401)
  const base=a.view.wallet.free
  ok=true
  assert.deepEqual(await Promise.all([callback(),callback()]),[204,204])
  session=String((await a.act('startAd')).session)
  assert.equal(await callback(),409)
  await a.act('state')
  assert.equal(a.view.wallet.free,base+20)
})
test('ECO-08　広告枠の非対応・在庫なし・途中終了・報酬表示。ブラウザーは残高確定を行わない',async()=>{
  for(const mode of ['unsupported','empty','closed','offered']){
    const events=new Map<string,(e:{slot:typeof slot,isEmpty:boolean,makeRewardedVisible:()=>boolean})=>void>()
    const slot={addService(){}}
    let destroyed=false
    const mock={
      cmd:{push:(fn:()=>void)=>fn()},enums:{OutOfPageFormat:{REWARDED:1}},
      defineOutOfPageSlot:()=>mode==='unsupported'?null:slot,
      pubads:()=>({addEventListener:(name:string,fn:Parameters<typeof events.set>[1])=>events.set(name,fn),
        removeEventListener:(name:string)=>events.delete(name)}),
      enableServices(){},destroySlots:()=>{destroyed=true},display(){
        const event={slot,isEmpty:mode==='empty',makeRewardedVisible:()=>true}
        events.get('slotRenderEnded')!(event)
        if(mode==='empty')return
        events.get('rewardedSlotReady')!(event)
        if(mode==='offered')events.get('rewardedSlotGranted')!(event)
        events.get('rewardedSlotClosed')!(event)
      }
    }
    const result=rewarded('/example',mock,new AbortController().signal)
    if(mode==='empty'||mode==='unsupported')await assert.rejects(result,/AD_OFF/)
    else assert.equal(await result,mode==='offered')
    assert.equal(destroyed,mode!=='unsupported')
    assert.equal(events.size,0)
  }
})
