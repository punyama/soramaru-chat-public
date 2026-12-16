// 目的 公式エミュレーターと実ブラウザーで登録を往復。前提は隔離したdemoプロジェクト。子・履歴・所持を失わない。
import assert from 'node:assert/strict'
import {rules} from '../src/rules.ts'
import {identitySettings} from '../server/identity.ts'
import {testRoom,account} from './room-browser.mjs'
import {ready,shot} from './driver.mjs'

assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099')
const config=identitySettings({FIREBASE_AUTH_EMULATOR_HOST:process.env.FIREBASE_AUTH_EMULATOR_HOST},true)
const em='http://127.0.0.1:9099'
const room=await testRoom({space:'emulator',options:{identity:config,clock:Date.now}})
const api=em+'/emulator/v1/projects/demo-soramaru/'
const click=(p,name)=>p.getByRole('button',{name,exact:true}).first().click()
const codes=async path=>{
  const r=await fetch(api+path,{redirect:'error',signal:AbortSignal.timeout(2500)})
  assert.equal(r.status,200)
  return r.json()
}
const email='sample-email@example.test'
const phone='+16505550134'
async function registration(method,conflict=false){
  const page=await room.browser.newPage({viewport:{width:390,height:844},locale:'ja-JP',reducedMotion:'reduce'})
  const context=page.context()
  context.setDefaultTimeout(10000)
  const allowed=[em,new URL(room.url).origin]
  await context.route('**/*',route=>{
    const r=route.request(),url=new URL(r.url())
    if(allowed.includes(url.origin)||(method==='Google'&&r.resourceType()==='script'&&url.origin==='https://apis.google.com'))return route.continue()
    return route.abort()
  })
  const failures=[]
  page.on('response',r=>{if(r.status()>=400)failures.push([r.status(),new URL(r.url()).pathname])})
  page.on('pageerror',e=>failures.push(['page',e.name]))
  try{
    const c=await account(context,room.url)
    const old=c.user,child=c.child.id
    const read=()=>room.db.atomic(tx=>tx.need('companion',child))
    const packet={turnId:crypto.randomUUID(),conversationId:crypto.randomUUID(),message:'この部屋だけで聞いてね'}
    await c.act('gift',{item:'straw_hat'})
    await c.act('reading',{book:'words',mode:'read'})
    await c.act('turn',packet);await c.act('talked',{...packet,reply:'うん、ここで聞くよ'})
    if(!conflict){
      await c.act('draw',{pool:rules.economy.pool,kind:'ten'})
      await c.act('noticeSettings',{zone:'Asia/Tokyo',start:'09:10',end:'19:45',weekly:2})
    }
    const funds=owner=>room.db.atomic(tx=>tx.need('wallet',owner))
    const before=await read(),balance=await funds(old)
    await page.goto(room.url);await ready(page);await page.waitForSelector('#growth')
    await page.click('#menu');await page.locator('#routes').getByText('設定',{exact:true}).click()
    await click(page,'この子を引き継ぐ')
    await page.getByLabel('友だちに見える名前').fill('テスト')
    await click(page,method+'で続ける')
    const linked=page.waitForResponse(r=>r.url()===room.url+'api/life'&&r.request().postDataJSON().op==='link',{timeout:30000})
    linked.catch(()=>{})
    if(method==='メール'){
      await page.getByLabel('メールアドレス').fill(email)
      await click(page,'確認リンクを送る');await page.getByText(/送信しました。メール/).waitFor()
      const code=(await codes('oobCodes')).oobCodes.findLast(x=>x.email===email)
      assert.equal(code.requestType,'EMAIL_SIGNIN')
      const link=new URL(code.oobLink)
      assert.equal(new URL(link.searchParams.get('continueUrl')).origin,allowed[1])
      await page.goto(room.url+link.search)
      await page.getByLabel('メールアドレス').fill(email)
      await click(page,'メールを確認して続ける')
    }else if(method==='電話番号'){
      await page.getByLabel('電話番号（国番号から）').fill(phone)
      await click(page,'SMSでコードを受け取る')
      const field=page.getByLabel('6桁の確認コード')
      await field.waitFor()
      const verification=(await codes('verificationCodes')).verificationCodes.findLast(x=>x.phoneNumber===phone)
      const wrong=verification.code==='111111'?'222222':'111111'
      await field.fill(wrong);await click(page,'コードを確認')
      await page.getByText(/本人確認に失敗/).waitFor()
      await field.fill(verification.code);await click(page,'コードを確認')
    }else{
      const event=page.waitForEvent('popup')
      await click(page,'Google にログイン')
      const popup=await event
      assert.equal(new URL(popup.url()).origin,em)
      await popup.click('#add-account-button')
      await popup.fill('#email-input','sample-google@example.test')
      await popup.fill('#display-name-input','サンプル')
      await popup.click('#sign-in')
    }
    const result=await linked
    assert.equal(result.status(),200)
    if(conflict){
      await page.getByText('どの子と過ごしますか？').waitFor()
      await shot(page,'auth-conflict')
      await click(page,'アカウントの子を使う')
    }
    await page.waitForLoadState('domcontentloaded')
    await page.waitForFunction(()=>!document.querySelector('#panels').open&&!document.querySelector('#growth').hidden)
    const after=await account(context,room.url)
    if(conflict){
      assert.notEqual(after.user,old)
      const stored=await after.act('archives')
      assert.ok(stored.children.some(x=>x.id===child))
      await after.act('restoreChild',{child})
    }else assert.equal(after.user,old)
    assert.equal(after.child.id,child)
    const afterData=await read()
    if(!conflict){
      assert.deepEqual(await funds(after.user),balance)
      const prefs=await room.db.atomic(tx=>tx.need('preferences',child))
      assert.equal(prefs.start,'09:10')
      assert.equal(prefs.weekly,2)
      assert.equal((await room.db.atomic(tx=>tx.list('entitlement',{owner:old}))).length,10)
    }else{
      assert.equal((await funds(after.user)).free,rules.economy.initial.demo-1000)
      assert.deepEqual(await funds(old),balance)
    }
    for(const f of ['look','traits','bond','xp','mastery','reading',...conflict?[]:['owned']])assert.deepEqual(afterData[f],before[f])
    if(conflict)assert.ok(before.owned.every(k=>afterData.owned.includes(k)))
    assert.equal((await room.db.atomic(tx=>tx.list('history',{owner:child}))).length,1)
    const boot=await context.request.post(room.url+'api/life',{headers:{origin:allowed[1]},data:{op:'boot'}})
    const view=(await boot.json()).view
    assert.ok(view.account.linked)
    assert.equal(view.account.provider,{'メール':'password','電話番号':'phone',Google:'google.com'}[method])
    assert.equal('traits' in view.child,false)
    // EmulatorはEnterprise reCAPTCHAの設定参照が未対応。誤コードだけ400となり、同じ送信先の正しいコードで成功する。
    assert.deepEqual(failures,method==='電話番号'?[
      [501,'/identitytoolkit.googleapis.com/v2/recaptchaConfig'],[400,'/identitytoolkit.googleapis.com/v1/accounts:signInWithPhoneNumber']
    ]:[])
    console.log('確認',method,conflict?'衝突と保管からの交代':'同じ子と履歴・装備')
  }catch(e){
    console.error('認証画面',method,failures,await page.locator('#panel-status').textContent().catch(()=>''))
    throw e
  }finally{await context.close()}
}
try{
  for(const method of ['メール','電話番号','Google'])await registration(method)
  await registration('メール',true)
}finally{await room.finish()}
