import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import type {TestContext} from 'node:test'
import {id,token,type Space} from '../server/database.ts'
import {api,type Runtime,type View,type Effect} from '../server/service.ts'
import {openDatabase} from '../server/sqlite.ts'

export const origin='https://room.example.test'
export function fixture(t:TestContext,options:Partial<Runtime>={},space:Space='personal'){
  const dir=mkdtempSync(join(tmpdir(),'room-')),file=join(dir,'life.sqlite')
  const {database:db,close}=openDatabase(file,space)
  t.after(()=>{close();rmSync(dir,{recursive:true,force:true})})
  const time={now:Date.UTC(2026,11,15,1)}
  const runtime:Runtime={db,clock:()=>time.now,...options}
  async function request(data:unknown,headers:Record<string,string>={},route='/api/life'){
    return api(runtime,new Request(origin+route,{method:'POST',headers:{'content-type':'application/json',origin,...headers},body:JSON.stringify(data)}))
  }
  class Client {
    cookie=''
    headers:Record<string,string>={}
    view!:View
    get child(){return this.view.child}
    get user(){return this.view.account.id}
    packet(op:string,body:Effect={},actionId=id()){
      return op==='boot'?{op}:{op,body,scope:this.child.id,version:this.child.version,actionId}
    }
    async send(data:unknown,status=200){
      const response=await request(data,{cookie:this.cookie,...this.headers})
      const payload=await response.json() as {error:string,view:View,result:Effect}
      assert.equal(response.status,status,JSON.stringify({op:(data as Effect).op,error:payload.error,status:response.status}))
      assert.match(response.headers.get('Cache-Control')!,/no-store/)
      if(!response.ok)return {error:payload.error} as Effect
      this.cookie=response.headers.get('set-cookie')?.split(';')[0]??this.cookie
      this.view=payload.view
      return payload.result
    }
    async act(op:string,body:Effect={},status=200){return this.send(this.packet(op,body),status)}
    async relay(body:Effect,status=200,validateOnly=false){
      const response=await request({scope:this.child.id,body,validateOnly},{cookie:this.cookie,...this.headers},'/api/relay')
      assert.equal(response.status,status)
      return await response.json() as {valid:boolean,message:string,source?:{id:string,version:number}}
    }
    async register(name:string){
      const key=token()
      await this.act('link',{mode:'register',name,key})
      return key
    }
  }
  async function client(name?:string){
    const c=new Client()
    await c.act('boot')
    if(name)await c.register(name)
    return c
  }
  return {db,time,client,request,runtime,file}
}
export type Client=Awaited<ReturnType<ReturnType<typeof fixture>['client']>>

export async function connect(a:Client,b:Client){
  const {code}=await a.act('invite')
  const {proof}=await b.act('join',{code})
  await b.act('join',{code,proof})
}
export async function offer(a:Client,b:Client,mode='companion_visit'){
  const {visitId}=await a.act('offerVisit',{peer:b.user,mode,intro:'お茶が好きです',showJob:true,showLook:true})
  return String(visitId)
}
export async function accept(b:Client,visitId:string){
  return b.act('acceptVisit',{visitId,showLook:false,showJob:false,intro:''})
}
export async function share(a:Client,b:Client,message:string,visitId?:string){
  const key=id()
  const data={id:key,peer:b.user,category:'悩み',duration:'24',body:message,visitId}
  const {proof}=await a.act('share',data)
  await a.act('share',{...data,proof})
  return key
}
