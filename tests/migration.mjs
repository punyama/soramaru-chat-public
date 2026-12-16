// AC01/43 旧配信版と同じオリジンを引き継ぎ、原本を保全し一度だけ移行する。
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {testRoom,records} from './room-browser.mjs'
import {errors,give,hat,ready,send,shot,input,saved} from './driver.mjs'

const previous=process.env.PREVIOUS_DIST??(existsSync('.sites-runtime/previous/index.html')?'.sites-runtime/previous':'dist')
const room=await testRoom({previous})
try{
  const p=await room.page()
  await send(p,'以前の散歩の話だよ')
  await give(p,'straw_hat')
  await input(p,'明日の遠足に持っていくもの')
  await p.waitForFunction(()=>document.activeElement.id==='draft')
  const original=await saved(p)
  assert.equal(original.draft.text,'明日の遠足に持っていくもの')
  assert.equal(original.timeline.length,3)
  await p.evaluate(()=>new Promise(resolve=>{
    const req=indexedDB.open('soramaru-chat')
    req.onsuccess=()=>{
      const tx=req.result.transaction('history','readwrite'),table=tx.objectStore('history')
      const row=table.get('current')
      row.onsuccess=()=>table.put({...row.result,xp:900,owned:['cape']},'current')
      tx.oncomplete=()=>{req.result.close();resolve()}
    }
  }))
  const sent=[]
  p.on('request',r=>{if(r.method()==='POST')sent.push(r.postData())})
  room.upgrade()
  await p.reload();await ready(p);await hat(p,true)
  assert.equal(await p.inputValue('#draft'),original.draft.text)
  assert.equal(await p.locator('#words').innerText(),'')
  assert.equal(await p.locator('#greeting').isVisible(),true)
  assert.doesNotMatch(await p.innerText('body'),/以前の散歩/)
  assert.doesNotMatch(sent.join(' '),/以前の散歩|明日の遠足|cape/)
  const rec=await records(p)
  assert.deepEqual(rec['before-growth'],{...original,xp:900,owned:['cape']})
  assert.equal(rec.migration.status,'completed');assert.equal(rec.migration.unverified,true)
  assert.deepEqual(rec[rec.migration.key].timeline,original.timeline)
  const all=await room.db.atomic(tx=>tx.list('companion',{}))
  assert.equal(all.length,1);assert.equal(all[0].xp.nature,0);assert.ok(!all[0].owned.includes('cape'))
  await give(p,'straw_hat');await hat(p,false)
  await p.reload();await ready(p);await hat(p,false)
  assert.equal((await room.db.atomic(tx=>tx.list('migration',{}))).length,1)
  await shot(p,'migration')
  await p.click('#menu');await p.click('#clear');await p.click('#erase')
  await p.waitForSelector('#confirm',{state:'hidden'})
  const erased=await records(p)
  assert.equal(erased.current,undefined);assert.equal(erased['before-growth'],undefined)
  assert.equal(erased[rec.migration.key].timeline.length,0)
  await p.context().clearCookies()
  await p.reload();await ready(p)
  assert.equal(await p.inputValue('#draft'),'')
  assert.deepEqual(errors,[])
  console.log('旧配信物 '+previous+' → 育成版　帽子・会話・下書き・再試行・改変・消去 OK')
}finally{await room.finish()}
