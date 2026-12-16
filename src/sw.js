// 通知は合図だけ。会話・予定・共有物の本文や応答を端末キャッシュに置かない。
self.addEventListener('push',event=>{
  let eventId=''
  try {
    const value=event.data.json().eventId
    if(typeof value==='string'&&/^[0-9a-f-]{36}$/.test(value))eventId=value
  }catch{}
  event.waitUntil(self.registration.showNotification('そらまるから、おはなしがあるよ',{
    tag:'room-'+eventId,renotify:false,data:{eventId},icon:'/icon-192.png'
  }))
})
self.addEventListener('notificationclick',event=>{
  event.notification.close()
  const id=event.notification.data?.eventId
  const path=id&&/^[0-9a-f-]{36}$/.test(id)?'/#concern='+id:'/'
  event.waitUntil(self.clients.openWindow(path))
})


// 保存対象はビルド時に列挙した公開ファイルのみ。API、配信されたHTML、認証、手紙等は対象外。
const prefix='soramaru-preview-',cacheName=prefix+trial.id
const wear=path=>path.includes('/wear-')
const file=path=>new Request(path,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)})
const leaf=path=>path.slice(path.lastIndexOf('/')+1)
async function savePreview(items){
  const cache=await caches.open(cacheName)
  const saved=new Set((await cache.keys()).map(r=>new URL(r.url).pathname))
  const assets=trial.paths.filter(path=>!saved.has(path)&&(!wear(path)||items.has(leaf(path))))
  await cache.addAll(assets.map(file))
  await cache.put('/',new Response(trial.html,{headers:{'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer'}}))
}
async function usePreview(){
  if(!await caches.match('/',{cacheName}))return
  for(const name of await caches.keys())if(name.startsWith(prefix)&&name!==cacheName)await caches.delete(name)
  await self.clients.claim()
}

// 準備済みの端末だけ、新版の公開ファイルをそろえてから交代する。失敗時は旧版が引き続き動く。
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    for(const name of await caches.keys()){
      if(!name.startsWith(prefix)||name===cacheName||!await caches.match('/',{cacheName:name}))continue
      const old=await caches.open(name)
      const paths=(await old.keys()).map(r=>new URL(r.url).pathname)
      await savePreview(new Set(paths.filter(wear).map(leaf)))
      break
    }
    await self.skipWaiting()
  })())
})
self.addEventListener('activate',event=>event.waitUntil(usePreview()))
self.addEventListener('message',event=>{
  const port=event.ports[0]
  if(!port||event.data?.op!=='prepare'||!Array.isArray(event.data.items))return
  const items=new Set(event.data.items.map(k=>'wear-'+k+'.glb'))
  event.waitUntil(savePreview(items).then(usePreview).then(()=>port.postMessage(true),()=>port.postMessage(false)))
})
self.addEventListener('fetch',event=>{
  const req=event.request,url=new URL(req.url)
  const path=url.pathname
  if(req.method!=='GET'||url.origin!==self.location.origin)return
  if(url.search&&!(path==='/app.webmanifest'&&/^\?art-[a-f0-9]{12}$/.test(url.search)))return
  if(req.mode==='navigate'&&path==='/'){
    event.respondWith(fetch(req).catch(async e=>{
      const saved=await caches.match('/',{cacheName})
      if(!saved)throw e
      return saved
    }))
  }else if(trial.paths.includes(path)){
    event.respondWith((async()=>{
      const saved=await caches.match(path,{cacheName})
      return saved||fetch(req)
    })())
  }
})
