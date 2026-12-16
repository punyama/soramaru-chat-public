import {initializeApp} from '@firebase/app'
import {initializeAuth,inMemoryPersistence,browserPopupRedirectResolver,connectAuthEmulator,GoogleAuthProvider,
  isSignInWithEmailLink,sendSignInLinkToEmail,signInWithEmailLink,signInWithPhoneNumber,signInWithPopup,signOut,
  RecaptchaVerifier,type Auth,type UserCredential} from '@firebase/auth'
import {card,field,node,note,row,type Panels} from './panels.ts'
import {minute} from './rules.ts'

let auth:Auth|undefined
function client(p:Panels){
  if(auth)return auth
  const config=p.life.view.identity!
  const app=initializeApp({projectId:config.projectId,authDomain:config.authDomain,apiKey:config.apiKey})
  const value=initializeAuth(app,{persistence:inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver})
  if(config.emulator){
    if(location.hostname!=='127.0.0.1'||p.me.hosted)throw Error('IDENTITY')
    connectAuthEmulator(value,'http://127.0.0.1:9099',{disableWarnings:true})
    value.settings.appVerificationDisabledForTesting=true
  }
  value.languageCode='ja'
  auth=value
  return auth
}
async function allow(channel:'email'|'phone'){
  const result=await fetch('/api/life',{method:'POST',mode:'same-origin',referrerPolicy:'origin',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'authSend',channel}),signal:AbortSignal.timeout(7000)})
  if(!result.ok)throw Error(result.status===429?'RATE_LIMIT':'IDENTITY')
}
export function signIn(p:Panels,method:string,back:()=>void,link:(token:string)=>Promise<void>){
  const active=p.screen(method+'で引き継ぐ',back)
  const a=client(p)
  const finish=async(login:Promise<UserCredential>)=>{
    try{
      const {user}=await login
      const token=await user.getIdToken()
      await signOut(a)
      if(active())await link(token)
    }catch(e){
      if(a.currentUser)await signOut(a)
      throw e instanceof Error&&!('code' in e)?e:Error('IDENTITY')
    }
  }
  const intro=note('この端末の子と結び付けます。すでに登録している場合は、どの子と過ごすか選べます。')
  if(method==='Google'){
    p.main.append(card(intro,note('本人確認のためにログインします。Gmailの本文や連絡先は読みません。'),
      p.button('Google にログイン',()=>finish(signInWithPopup(a,new GoogleAuthProvider())),'primary')))
  }else if(method==='メール'){
    const email=field('メールアドレス','',254)
    email.control.setAttribute('type','email')
    const url=location.href,confirm=isSignInWithEmailLink(a,url)
    if(confirm)history.replaceState(null,'',location.pathname)
    p.main.append(card(intro,email.el,note(confirm?'リンクを受け取ったメールアドレスを入力してください。':'この端末で届いたリンクを開いてください。再送は1分後から。'),
      p.button(confirm?'メールを確認して続ける':'確認リンクを送る',async()=>{
        const address=email.control.value.trim()
        if(!address||!email.control.checkValidity())throw Error('INVALID')
        if(confirm)return finish(signInWithEmailLink(a,address,url))
        await allow('email')
        await sendSignInLinkToEmail(a,address,{url:location.origin+'/',handleCodeInApp:true}).catch(e=>{console.warn('WARN auth email',e.code);throw Error('IDENTITY')})
        if(active())p.status('送信しました。メール内のリンクを開いてね。')
      },'primary')))
  }else{
    const phone=field('電話番号（国番号から）','',16)
    phone.control.setAttribute('type','tel')
    phone.control.placeholder='+8190XXXXXXXX'
    const captcha=node('div','')
    const verify=node('div','')
    p.main.append(card(intro,note('本人確認のため電話番号がGoogleに送信されます。SMSの受信料がかかる場合があります。再送は1分後から。'),
      phone.el,captcha,p.button('SMSでコードを受け取る',async()=>{
        const number=phone.control.value.trim()
        if(!/^\+[1-9]\d{7,14}$/.test(number))throw Error('INVALID')
        await allow('phone')
        const checker=new RecaptchaVerifier(a,captcha,{size:'invisible'})
        let confirmation
        try{confirmation=await signInWithPhoneNumber(a,number,checker)}
        catch{throw Error('IDENTITY')}finally{checker.clear()}
        if(!active())return
        const code=field('6桁の確認コード','',6)
        code.control.autocomplete='one-time-code'
        code.control.inputMode='numeric'
        const until=Date.now()+5*minute
        let tries=0
        verify.replaceChildren(note('5分以内に入力してね。試せるのは5回まで。'),code.el,row(p.button('コードを確認',async()=>{
          if(Date.now()>=until||tries>=5)throw Error('CODE_EXPIRED')
          if(!/^\d{6}$/.test(code.control.value))throw Error('INVALID')
          tries++
          await finish(confirmation.confirm(code.control.value))
        },'primary')))
        code.control.focus()
      }),verify))
  }
}
