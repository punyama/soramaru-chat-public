import Stripe from 'stripe'
import {Fault,token} from './database.ts'
import type {Payments} from './commerce.ts'

// 外部接続は作らず、PCの起動中だけ有効な鍵を使う。再起動後も未送信行から再署名できる。
export function mockPayment():Payments{
  const secret=token()
  return {
    sign(notice,now){
      const payload=JSON.stringify(notice)
      const signature=Stripe.webhooks.generateTestHeaderString({payload,secret,timestamp:Math.floor(now/1000)})
      return {bytes:new TextEncoder().encode(payload),signature}
    },
    async verify(bytes,header,now){
      try{
        const t=header.match(/^t=(\d+),v1=[\da-f]{64}$/)
        if(!t||Math.abs(Math.floor(now/1000)-Number(t[1]))>300)throw Error()
        return await Stripe.webhooks.constructEventAsync(bytes,header,secret,300,undefined,now)
      }catch{throw new Fault('BAD_SIGNATURE',400)}
    }
  }
}
