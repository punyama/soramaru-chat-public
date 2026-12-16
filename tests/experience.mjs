// 目的 公開と同じブラウザーUIで保存・再起動と誤課金防止を確認。実データを含まない専用のプロファイルだけを使う。
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright'
import {demoReplies} from '../src/demo.ts'
import {save} from '../server/growth.ts'
import {account,testRoom} from './room-browser.mjs'
import {browserOptions,errors,geometry,observe,ready,send,shot,shown} from './driver.mjs'

const dir=await mkdtemp(join(tmpdir(),'soramaru-client-'))
const room=await testRoom({options:{clock:Date.now}})
let context,p
const open=async()=>{
  context=await chromium.launchPersistentContext(dir,{...browserOptions,locale:'ja-JP',hasTouch:true,viewport:{width:390,height:844}})
  p=await context.newPage()
  observe(p,room.url,true)
  await p.goto(room.url);await ready(p);await shown(p,'ready');await p.waitForSelector('#points')
  return account(context,room.url)
}
const close=async()=>{await p.locator('#panels .close').click();await p.waitForSelector('#panels',{state:'hidden'})}
const click=name=>p.getByRole('button',{name,exact:true}).first().click()
const display=async(width,height,scale=100)=>{
  await p.setViewportSize({width,height})
  await p.evaluate(scale=>{document.documentElement.style.fontSize=scale+'%'},scale)
  await p.evaluate(()=>document.fonts.ready)
  await geometry(p)
  const ok=await p.evaluate(()=>{
    const buttons=Array.from(document.querySelectorAll('#top-actions button'))
    return buttons.length===7&&buttons.every(b=>{
      const a=b.getBoundingClientRect()
      return a.width>=44&&a.height>=44&&a.left>=0&&a.right<=innerWidth+1&&
        b.contains(document.elementFromPoint(a.left+a.width/2,a.top+a.height/2))&&!!(b.getAttribute('aria-label')||b.textContent.trim())&&
        buttons.every(other=>{
          const r=other.getBoundingClientRect()
          return b===other||a.right<=r.left+.1||a.left>=r.right-.1||a.bottom<=r.top+.1||a.top>=r.bottom-.1
        })
    })
  })
  await shot(p,'top-'+width+'-'+scale)
  assert.ok(ok,'操作ボタンの重なり・サイズ・名前 '+width+' '+scale)
}
try{
  const a=await open()
  const key=a.child.id
  for(const [w,h,zoom] of [[360,720],[390,844],[768,1024],[1440,900],[360,720,150],[390,844,200],[390,844]])await display(w,h,zoom)
  const answer=await send(p,'ほっとする時間が好きです')
  const list=()=>room.db.atomic(tx=>tx.list('history',{owner:key}))
  const [record]=await list()
  assert.equal(record.reply.text,answer);assert.equal(record.user.role,'user')
  await context.close()
  const b=await open()
  assert.equal(a.user,b.user);assert.equal(key,b.child.id)
  assert.ok(!(await p.locator('body').innerText()).includes('ほっとする時間が好きです'))
  const packet=(await room.db.atomic(tx=>tx.need('wallet',a.user)))
  assert.equal(packet.free,9999999)
  await p.focus('#demo-chat');await p.keyboard.press('Enter')
  await p.getByLabel('チャットに送る言葉').fill('きょうは何をしよう？')
  const actions=[]
  p.on('request',r=>{if(r.method()==='POST')actions.push(r.url().split('/').pop()==='life'?r.postDataJSON().op:'other')})
  await p.locator('#panels').getByRole('button',{name:'送信'}).click()
  await p.locator('#panel-main [role=status]').filter({hasText:/^そらまる\s.+/}).waitFor()
  assert.ok(demoReplies.includes((await p.locator('#panel-main [role=status]').innerText()).slice(5)))
  assert.deepEqual(actions.filter(k=>k!=='state'),['demoChat'])
  assert.equal((await list()).length,1)
  assert.equal((await room.db.atomic(tx=>tx.need('wallet',a.user))).free,packet.free)
  await shot(p,'demo-chat');await close()
  await p.click('#menu');await click('設定')
  await p.getByRole('button',{name:/低負荷表示/}).click()
  await p.getByRole('button',{name:/動きを減らす/}).click()
  await close();await p.reload();await ready(p)
  await p.waitForSelector('body[data-quiet] #scene[data-light][data-display=ready]')
  assert.ok(await p.locator('#scene canvas').evaluate(c=>c.width<=Math.ceil(c.clientWidth)+1))
  await p.click('#ad');await click('動画を見る');await p.waitForSelector('video')
  await click('途中でやめる')
  await p.waitForSelector('#panels:not([open])',{state:'attached'})
  assert.equal(await p.textContent('#free'),'9,999,999P')
  await p.click('#ad');await click('動画を見る')
  await p.waitForFunction(()=>document.querySelector('video')?.currentTime>1)
  await shot(p,'ad')
  await p.locator('#words').filter({hasText:'20P'}).waitFor({timeout:18000})
  assert.equal(await p.textContent('#free'),'10,000,019P')
  await p.click('#gift');await click('お洋服のガチャ');await click('候補を見る')
  await click('引き直す');await shot(p,'welcome-draw');await click('この衣装ではじめる')
  await click('ガチャに戻る')
  await p.route('**/api/life',async route=>{
    if(route.request().postDataJSON().op!=='draw')return route.continue()
    assert.equal((await route.fetch()).status(),200)
    await route.abort()
  })
  await click('10回　1000P')
  await p.getByText('前回の結果を確かめる').waitFor()
  await p.unroute('**/api/life')
  await p.reload();await ready(p);await p.click('#gift');await click('お洋服のガチャ')
  await click('前回の結果を確かめる')
  await p.getByText('お迎えしたお洋服').waitFor()
  assert.equal(await p.locator('#panel-main .tile').count(),10)
  assert.equal(await p.textContent('#free'),'9,999,019P')
  await shot(p,'draw')
  await click('着せ替えで試す');await click('この姿にする')
  await p.waitForSelector('#room #scene[data-outfit]:not([data-outfit=""])')
  // 消去中に閉じると次の下書きまで消える。通信の完了前は取消しや背面への入力を許可しない。
  const resume=Promise.withResolvers()
  const clearing=r=>r.url().endsWith('/api/life')&&r.postDataJSON()?.op==='clearHistory'
  await p.route('**/api/life',async route=>{
    if(clearing(route.request()))await resume.promise
    await route.continue()
  })
  await p.click('#menu');await p.click('#clear')
  try{
    await Promise.all([p.waitForRequest(clearing),p.click('#erase')])
    await p.keyboard.press('Escape')
    assert.ok(await p.isVisible('#confirm'))
    assert.ok(await p.isDisabled('#cancel'))
  }finally{resume.resolve()}
  await p.waitForSelector('#confirm',{state:'hidden'})
  assert.equal((await list()).length,0)
  await p.fill('#draft','消した後に書いた言葉')
  assert.ok(await p.isEnabled('#send'))
  await context.close()
  console.log('Chromium 再起動、吹き出しだけ、実DB保存削除、画面4幅、拡大、キーボード、動画中断・完了、抽選応答消失から復帰 OK')
  const standard=await testRoom({space:'standard'})
  try{
    p=await standard.page()
    const user=await account(p.context(),standard.url)
    assert.equal(await p.textContent('#free'),'5,000P')
    await p.click('#demo-chat');await p.getByText('お仕事に就くと開きます').waitFor();await close()
    await standard.db.atomic(async tx=>{
      const c=await tx.need('companion',user.child.id)
      c.mastery.florist=0;c.mastery.librarian=0;save(tx,c)
    })
    await p.reload();await ready(p)
    await p.click('#growth')
    assert.equal(await p.locator('.stars').count(),5)
    assert.doesNotMatch(await p.locator('#panel-main').innerText(),/XP|個体値/)
    await shot(p,'five-stars');await click('役割と条件')
    for(const job of ['おはな屋さん','ちいさな司書さん']){
      const card=p.locator('section').filter({hasText:job})
      await card.getByRole('button',{name:'この役割にする'}).click()
      await p.getByText(job+'になったよ。',{exact:false}).waitFor()
      if(job==='おはな屋さん'){
        await card.getByRole('button',{name:'おすすめコーデ'}).click();await click('この姿にする')
        await p.waitForSelector('#room #scene[data-outfit~=wreath]')
        await p.click('#growth');await click('役割と条件')
      }
    }
    await close();await p.waitForSelector('#room #scene[data-outfit~=wreath]')
    assert.match(await send(p,'今のお仕事は？'),/ちいさな司書さん/)
    await p.click('#demo-chat');await p.getByText('定型返答のデモです').waitFor()
    console.log('通常モード 5000P、職業解放と本人の衣装選択、転職、前後の体験表示 OK')
  }finally{await standard.finish()}
  assert.deepEqual(errors,[])
}catch(e){
  if(p&&!p.isClosed())await shot(p,'experience-failure')
  throw e
}finally{
  await context?.close()
  await room.finish()
  await rm(dir,{recursive:true,force:true})
}
