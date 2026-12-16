// 端末の準備は本人が選択。ネット切断時も本人の見た目と一時試着を使え、確定データと私信を混ぜない。
import assert from 'node:assert/strict'
import {account,records,testRoom} from './room-browser.mjs'
import {errors,observe,ready,send,shot,shown} from './driver.mjs'

const room=await testRoom(),p=await room.page()
const click=name=>p.getByRole('button',{name,exact:true}).first().click()
const reopen=async()=>{
  await p.reload();await ready(p);await shown(p,'ready')
  await p.waitForSelector('#scene[data-outfit~=vest]')
}
try{
  const a=await account(p.context(),room.url)
  await a.act('outfit',{look:{head:'wreath',body:'vest'}})
  await a.act('room',{room:'peach'})
  await reopen()
  await send(p,'秘密のあいことば')
  await p.click('#menu');await click('設定')
  // 有効化待ちが終わらなくても設定画面が操作可能に戻り、再試行できる。
  await p.evaluate(()=>Object.defineProperty(navigator.serviceWorker,'ready',{configurable:true,value:new Promise(()=>{})}))
  await click('試着の準備をする')
  await p.getByText(/試着の準備ができませんでした/).waitFor({timeout:12000})
  await p.evaluate(()=>{delete navigator.serviceWorker.ready})
  await click('試着の準備をする')
  await p.getByText('このタブでオフライン試着ができます。').waitFor()
  const data=await p.evaluate(async()=>{
    const paths=[]
    for(const name of await caches.keys()){
      for(const request of await (await caches.open(name)).keys())paths.push(new URL(request.url).pathname)
    }
    return {paths,style:JSON.parse(sessionStorage.getItem('room-preview'))}
  })
  assert.ok(data.paths.includes('/')&&!data.paths.some(path=>path.startsWith('/api')||path.includes('sign')||path.includes('beret.glb')))
  assert.deepEqual(data.style,{room:'peach',look:{head:'wreath',body:'vest'}})
  const database=()=>room.db.atomic(tx=>tx.list('companion',{}))
  const before=await database(),local=await records(p)
  const calls=[]
  p.on('request',r=>{if(r.method()==='POST')calls.push(r.url())})
  await p.context().setOffline(true)
  await reopen()
  assert.equal(await p.getAttribute('body','data-room'),'peach')
  assert.ok(await p.isDisabled('#gift'))
  assert.ok(await p.isHidden('#growth'))
  await p.click('#menu')
  await p.getByLabel('あたま').selectOption('straw_hat')
  await shot(p,'offline-clothes')
  await click('試着する')
  await p.waitForSelector('#scene[data-hat=straw_hat]')
  await send(p,'オフラインのおはなし')
  await p.waitForSelector('#scene[data-hat=straw_hat]')
  await shot(p,'offline-result')
  assert.deepEqual(calls,[])
  assert.deepEqual(await database(),before)
  assert.deepEqual(await records(p),local)
  await p.context().setOffline(false)
  await p.click('#menu');await click('再接続する')
  await p.waitForSelector('#growth');await p.waitForSelector('#scene[data-outfit~=wreath]')
  assert.equal(await p.getAttribute('#scene','data-hat'),'none')
  assert.doesNotMatch(await p.locator('body').innerText(),/秘密のあいことば|オフラインのおはなし/)
  // Cookieが一切返らない初回利用。旧DBに触れず再読込・ゲスト増殖を止める。
  const denied=await room.browser.newPage({reducedMotion:'reduce'})
  observe(denied,room.url,true)
  const posts=[]
  denied.on('request',r=>{if(r.method()==='POST')posts.push(r.postDataJSON().op)})
  await denied.addInitScript(()=>{
    const request=window.fetch
    window.fetch=(url,init)=>request(url,{...init,credentials:'omit'})
  })
  await denied.goto(room.url);await ready(denied)
  await denied.getByText('接続がお休み中です。お話と試着はこの画面だけで楽しめます。').waitFor()
  assert.ok(await denied.isHidden('#growth'))
  assert.deepEqual(await denied.evaluate(()=>indexedDB.databases()),[])
  assert.deepEqual(posts,['boot','state'])
  // 試着の準備済み端末だけ、旧画面と衣装を新版の公開ファイルへ入れ替える。
  const upgrade=await room.page()
  const old='soramaru-preview-previous'
  await upgrade.evaluate(async old=>{
    const cache=await caches.open(old)
    await cache.put('/',new Response('以前の画面'))
    await cache.put('/old/wear-vest.glb',new Response('以前の服'))
    await navigator.serviceWorker.register('/sw.js')
    await navigator.serviceWorker.ready
  },old)
  await upgrade.waitForFunction(async old=>!!navigator.serviceWorker.controller&&!(await caches.has(old)),old)
  await upgrade.context().setOffline(true)
  await upgrade.reload();await ready(upgrade);await shown(upgrade,'ready')
  assert.equal(await upgrade.title(),'そらまるとおはなし')
  const installed=await upgrade.evaluate(async()=>{
    const manifest=await (await fetch(document.querySelector('link[rel=manifest]').href)).json()
    const vest=await caches.match(document.body.dataset.assets+'wear-vest.glb')
    return {name:manifest.name,header:await vest?.blob().then(b=>b.slice(0,4).text())}
  })
  assert.deepEqual(installed,{name:'そらまるとおはなし',header:'glTF'})
  assert.deepEqual(errors,[])
  console.log('実SWでオフライン再読込・試着・一時会話・再接続、APIのキャッシュと確定操作なし OK')
}finally{await room.finish()}
