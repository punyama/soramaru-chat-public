import {conflict,rooms,slots,slotNames,wardrobe,type Look,type Room} from './catalog.ts'
import type {Stage} from './stage.ts'

// このタブの本人の外観だけ。所有権、成長、訪問先の表示は保存しない。
const key='room-preview'
type Style={room:Room,look:Look}
export function remember(style?:Style){
  try{
    if(!style){sessionStorage.removeItem(key);sessionStorage.removeItem('preview-ready');return}
    const data=JSON.stringify({room:style.room,look:style.look})
    if(sessionStorage.getItem(key)!==data){
      sessionStorage.setItem(key,data)
      if(sessionStorage.getItem('preview-ready'))void prepare(style.look).catch(()=>{})
    }
  }catch{/* 保存不可の環境では開いている間だけ使う */}
}
export async function roomWorker(){
  let timer=0
  try{
    return await Promise.race([
      navigator.serviceWorker.register('/sw.js',{scope:'/'}).then(()=>navigator.serviceWorker.ready),
      new Promise<never>((_,reject)=>{timer=window.setTimeout(()=>reject(Error('PUSH_OFF')),8000)})
    ])
  }finally{clearTimeout(timer)}
}

export async function prepare(look:Look){
  const ready=await roomWorker()
  const channel=new MessageChannel()
  const ok=await new Promise<boolean>(resolve=>{
    const timer=window.setTimeout(()=>resolve(false),20000)
    channel.port1.onmessage=e=>{clearTimeout(timer);resolve(e.data===true)}
    ready.active?.postMessage({op:'prepare',items:Object.values(look)},[channel.port2])
  })
  channel.port1.close()
  if(!ok)throw Error('PREVIEW')
  sessionStorage.setItem('preview-ready','yes')
}

export async function preview(scene:Stage){
  const look:Look={}
  try{
    const saved=JSON.parse(sessionStorage.getItem(key)??'null')
    if(saved&&Object.hasOwn(rooms,saved.room))document.body.dataset.room=saved.room
    for(const slot of slots){
      const k=saved?.look?.[slot]
      if(typeof k==='string'&&Object.hasOwn(wardrobe,k)&&wardrobe[k].slot===slot)look[slot]=k
    }
  }catch{/* 外観の記録がなくても試着できる */}
  const routes=document.getElementById('routes')!
  const about=document.getElementById('about') as HTMLDialogElement
  const description=document.getElementById('storage-text')!
  document.getElementById('privacy')!.textContent='接続がお休み中です。端末だけでお返事します。'
  description.textContent='この画面の試着・お話は保存されません。再接続するとサーバーの状態に戻ります。'
  const cached=document.body.dataset.trial==='true'
  const paths=cached?await Promise.all((await caches.keys()).filter(s=>s.startsWith('soramaru-preview-')).map(async s=>(await (await caches.open(s)).keys()).map(k=>k.url))):[]
  const choices=new Map<string,HTMLSelectElement>()
  for(const slot of slots){
    const label=document.createElement('label'),select=document.createElement('select')
    label.className='field-label'
    label.textContent=slotNames[slot]
    select.add(new Option('なし',''))
    for(const [name,item] of Object.entries(wardrobe)){
      if(item.slot!==slot)continue
      const path=new URL(document.body.dataset.assets+'wear-'+name+'.glb',location.href)
      if(cached&&name!=='straw_hat'&&!paths.some(list=>list.includes(path.href)))continue
      select.add(new Option(item.name,name))
    }
    select.value=look[slot]??''
    if(!select.value){delete look[slot];select.value=''}
    choices.set(slot,select)
    label.append(select);routes.append(label)
  }
  const wear=document.createElement('button'),retry=document.createElement('button')
  wear.className='primary';wear.textContent='試着する'
  retry.className='route';retry.textContent='再接続する'
  retry.onclick=()=>location.reload()
  wear.onclick=()=>{
    const next:Look={}
    for(const slot of slots){
      const value=choices.get(slot)!.value
      if(value)next[slot]=value
    }
    if(conflict(next)){description.textContent='ケープと首の飾りは一緒に使えないよ。';return}
    void scene.dress(next)
    about.close()
  }
  routes.append(wear,retry);routes.hidden=false
  void scene.dress(look)
}
