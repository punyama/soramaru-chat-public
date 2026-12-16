import {rules} from './rules.ts'
import {card,node,note,text,title,type Panels} from './panels.ts'

type Slot={addService:(s:PubAds)=>void}
type AdEvent={slot:Slot,makeRewardedVisible?:()=>boolean,isEmpty?:boolean}
type Listener=(e:AdEvent)=>void
type PubAds={addEventListener:(key:string,fn:Listener)=>void,removeEventListener:(key:string,fn:Listener)=>void}
type GPT={cmd:{push:(f:()=>void)=>void},enums:{OutOfPageFormat:{REWARDED:number}},
  defineOutOfPageSlot:(unit:string,type:number)=>Slot|null,pubads:()=>PubAds,
  display:(slot:Slot)=>void,destroySlots:(slots:Slot[])=>void,enableServices:()=>void}

// 広告主側の検証はサーバーだけで行う。GPTのイベントは表示を終了するために使う。
export function rewarded(unit:string,gpt:GPT,signal:AbortSignal){
  return new Promise<boolean>((resolve,reject)=>{
    let done=false,earned=false,slot:Slot|null=null
    const handlers:Record<string,Listener>={
      rewardedSlotReady:e=>{if(e.slot===slot&&!e.makeRewardedVisible?.())finish(false)},
      rewardedSlotGranted:e=>{if(e.slot===slot)earned=true},
      rewardedSlotClosed:e=>{if(e.slot===slot)finish(true)},
      slotRenderEnded:e=>{if(e.slot===slot&&e.isEmpty)finish(false)}
    }
    function finish(ok:boolean){
      if(done)return
      done=true
      if(slot){
        for(const [key,fn] of Object.entries(handlers))gpt.pubads().removeEventListener(key,fn)
        gpt.destroySlots([slot])
      }
      if(ok)resolve(earned)
      else reject(Error('AD_OFF'))
    }
    if(signal.aborted)return finish(false)
    signal.addEventListener('abort',()=>finish(false),{once:true})
    gpt.cmd.push(()=>{
      if(done)return
      try{
        slot=gpt.defineOutOfPageSlot(unit,gpt.enums.OutOfPageFormat.REWARDED)
        if(!slot)return finish(false)
        const service=gpt.pubads()
        slot.addService(service)
        for(const [key,fn] of Object.entries(handlers))service.addEventListener(key,fn)
        gpt.enableServices()
        gpt.display(slot)
      }catch{finish(false)}
    })
  })
}

async function demo(p:Panels,video:HTMLVideoElement,session:string,signal:AbortSignal){
  const format=video.canPlayType('video/webm; codecs="vp9"')?'webm':video.canPlayType('video/mp4')?'mp4':undefined
  if(!format)throw Error('AD_OFF')
  let proof:string|undefined
  for(const part of [0,1]){
    const res=await fetch('/api/ad-film',{method:'POST',headers:{'Content-Type':'application/json'},signal,
      mode:'same-origin',cache:'no-store',redirect:'error',body:JSON.stringify({scope:p.c.id,session,part,proof,format})})
    proof=res.headers.get('X-Playback')??undefined
    if(!res.ok||!proof)throw Error('AD_OFF')
    const src=URL.createObjectURL(await res.blob())
    try{
      signal.throwIfAborted()
      video.src=src
      await new Promise<void>((resolve,reject)=>{
        const stop=()=>reject(Error('AD_INCOMPLETE'))
        signal.addEventListener('abort',stop,{once:true})
        video.onended=()=>{signal.removeEventListener('abort',stop);resolve()}
        video.onerror=stop
        video.play().catch(stop)
      })
    }finally{
      video.pause();video.removeAttribute('src');video.onended=video.onerror=null
      URL.revokeObjectURL(src)
    }
  }
  signal.throwIfAborted()
  await p.life.act('finishDemoAd',{session,proof})
}

export function ads(p:Panels){
  const active=p.screen('動画のお礼')
  const {ads:mode,wallet:{adsLeft}}=p.life.view,E=rules.economy
  if(mode==='off'){p.main.append(note('今は動画をお休みしています。'));return}
  const mock=mode==='mock'
  const start=p.button('動画を見る',async()=>{
    const controller=new AbortController()
    const stop=()=>controller.abort()
    const timer=setTimeout(stop,E.adExpires*1000)
    p.dialog.addEventListener('close',stop,{once:true})
    const video=node('video','ad-film')
    video.playsInline=true;video.muted=true
    video.setAttribute('aria-label','そらまるの衣装だより。そら色のベストと銀河のケープを紹介します。')
    let session=''
    try{
      const result=await p.life.act('startAd')
      session=String(result.session)
      if(!active())return
      const cancel=node('button','chip','途中でやめる')
      cancel.onclick=()=>{stop();p.dialog.close()}
      p.main.replaceChildren(card(mock?video:note('広告を用意しています。'),note('最後まで見ると無償'+E.ad+'P。音は出ません。'),cancel))
      if(mock)await demo(p,video,session,controller.signal)
      else{
        const gpt=(window as Window&{googletag?:GPT}).googletag
        if(!gpt)throw Error('AD_OFF')
        const offered=await rewarded(String(result.unit),gpt,controller.signal)
        if(!offered)throw Error('AD_INCOMPLETE')
        await p.life.act('state')
        if(p.life.view.wallet.adsLeft>=adsLeft){
          if(active())p.main.replaceChildren(note('確認中です。確定後に残高へ反映します。'))
          session=''
          return
        }
      }
      session=''
      if(active())p.reply('最後まで見てくれて、ありがとう！ 無償'+E.ad+'Pが届いたよ。','joy')
    }catch{
      if(active())p.main.replaceChildren(card(title('視聴を確認できませんでした'),note('通信や動画の再生設定を確認してね。確定分は次に開いたときも残ります。')))
    }finally{
      clearTimeout(timer)
      p.dialog.removeEventListener('close',stop)
      if(session)await p.life.act('closeAd',{session}).catch(()=>{})
    }
  },'primary',adsLeft===0)
  p.main.append(card(title(mock?'デモ動画　そらまるの衣装だより':'リワード動画'),
    text((mock?'自作の動画（約'+E.adDuration+'秒）です。広告収入は発生しません。':'')+'最後まで見ると、無償'+E.ad+'Pがもらえます。'),
    note('視聴は自由です。途中で閉じるとポイントは付きません。1日'+E.maxAds+'回まで。今日の残り '+adsLeft+'回。'),
    note('このポイントと交換した品は自分専用です。'),start))
}
