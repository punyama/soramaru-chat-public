import {check,Fault,hash,throttle,type Database} from './database.ts'
import {minute,day} from '../src/rules.ts'
import {authenticate,type Auth} from './session.ts'

export type IdentitySettings={FIREBASE_PROJECT_ID?:string,FIREBASE_WEB_API_KEY?:string,FIREBASE_AUTH_EMULATOR_HOST?:string}
export type Provider='google.com'|'password'|'phone'
export function identitySettings(env:IdentitySettings,emulator=false){
  if(env.FIREBASE_AUTH_EMULATOR_HOST){
    check(emulator&&env.FIREBASE_AUTH_EMULATOR_HOST==='127.0.0.1:9099'&&!env.FIREBASE_PROJECT_ID&&!env.FIREBASE_WEB_API_KEY,'UNSAFE_EMULATOR',503)
    return {projectId:'demo-soramaru',apiKey:'demo-api-key',authDomain:'demo-soramaru.firebaseapp.com',emulator:true}
  }
  const {FIREBASE_PROJECT_ID:projectId,FIREBASE_WEB_API_KEY:apiKey}=env
  if(!projectId&&!apiKey)return
  check(projectId&&/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)&&!projectId.startsWith('demo-')&&
    apiKey&&/^[\w-]{20,100}$/.test(apiKey),'IDENTITY_CONFIG',503)
  return {projectId,apiKey,authDomain:projectId+'.firebaseapp.com',emulator:false}
}
export type IdentitySettingsView=NonNullable<ReturnType<typeof identitySettings>>

function part(data:string){
  try{
    const bytes=Uint8Array.from(atob(data.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))
    const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
    if(value&&typeof value==='object')return value
  }catch{}
  throw new Fault('IDENTITY',401)
}

// JWTの自己申告だけでは結び付けない。署名検証は発行元の accounts:lookup に委ねる。
export async function verifiedIdentity(config:IdentitySettingsView,raw:string,now:number,request:typeof fetch=fetch){
  check(raw.length<=8192&&/^Bearer [\w-]+\.[\w-]+\.[\w-]*$/.test(raw),'IDENTITY',401)
  const idToken=raw.slice(7),[head,payload,signature]=idToken.split('.')
  const header=part(head),claims=part(payload),provider=claims.firebase?.sign_in_provider
  const t=Math.floor(now/1000)
  check((config.emulator?header.alg==='none'&&!signature:header.alg==='RS256'&&header.kid&&signature)&&
    claims.aud===config.projectId&&claims.iss==='https://securetoken.google.com/'+config.projectId&&
    typeof claims.sub==='string'&&claims.sub.length>0&&claims.sub.length<=128&&!claims.firebase?.tenant&&
    Number.isSafeInteger(claims.exp)&&claims.exp>t&&Number.isSafeInteger(claims.iat)&&claims.iat<=t+30&&
    Number.isSafeInteger(claims.auth_time)&&claims.auth_time<=t+30&&claims.auth_time>=t-600&&
    ['google.com','password','phone'].includes(provider),'IDENTITY',401)
  const base=config.emulator?'http://127.0.0.1:9099/identitytoolkit.googleapis.com':'https://identitytoolkit.googleapis.com'
  let user
  try{
    const res=await request(base+'/v1/accounts:lookup?key='+config.apiKey,{method:'POST',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken}),signal:AbortSignal.timeout(5000)})
    if(!res.ok){
      await res.body?.cancel()
      console.warn('WARN identity verification',res.status)
      throw new Fault('IDENTITY',res.status===429?429:res.status>=500?503:401)
    }
    user=(await res.json() as {users?:{localId:string,disabled?:boolean,emailVerified?:boolean,email?:string,phoneNumber?:string}[]}).users?.[0]
  }catch(e){
    if(e instanceof Fault)throw e
    console.warn('WARN identity service unavailable')
    throw new Fault('IDENTITY_UNAVAILABLE',503)
  }
  check(user&&!user.disabled&&user.localId===claims.sub&&
    (provider==='phone'?user.phoneNumber&&user.phoneNumber===claims.phone_number:
      user.email&&user.emailVerified&&claims.email_verified===true&&claims.email===user.email),'IDENTITY',401)
  return {id:await hash('firebase/'+config.projectId+'/'+user.localId),provider:provider as Provider}
}

// 失敗した本人確認も回数に含める。プロバイダー側の再送・課金制限とは別に適用する。
export async function authAttempt(db:Database,auth:Auth,network:string,now:number,channel:string){
  const ip=await hash('rate/'+network+'/'+Math.floor(now/day))
  await db.atomic(async tx=>{
    const {account:a}=await authenticate(tx,auth,now)
    check(!a.identity,'ALREADY_LINKED',409)
    const send=channel!=='verify'
    await throttle(tx,'auth/'+a.id+'/'+channel,a.id,now,minute,send?1:6)
    await throttle(tx,'auth-net/'+ip+'/'+channel,'system',now,day,send?30:150)
    if(send)await throttle(tx,'auth-day/'+a.id+'/'+channel,a.id,now,day,5)
  })
}

// 接続設定がない版は元の同一オリジン制約を維持する。
export function identityPage(html:string,config?:IdentitySettingsView){
  if(!config)return html
  const test='http://127.0.0.1:9099'
  const frames=config.emulator?test:'https://'+config.authDomain+' https://www.google.com https://recaptcha.google.com'
  const connect=config.emulator?test:'https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.google.com'
  const scripts=config.emulator?'':' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/'
  return html.replace("connect-src 'self' blob:;","connect-src 'self' blob: "+connect+"; frame-src "+frames+";")
    .replace("script-src 'self';","script-src 'self' https://apis.google.com"+scripts+";")
}
