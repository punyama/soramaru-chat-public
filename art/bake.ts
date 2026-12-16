import {wardrobe,wearableAssets} from '../src/catalog.ts'
import {garmentData} from './wardrobe.ts'
import { exportModel } from './export.ts'
import { studio } from '../src/studio.ts'
import { lengths, reactions } from '../src/pose.ts'

function base64(bytes:Uint8Array) {
  let str=''
  for (let i=0;i<bytes.length;i+=16384) str+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return btoa(str)
}

export async function bake() {
  const data=await exportModel()
  const canvas=document.createElement('canvas')
  const view=await studio(canvas,data,true)
  const {pose,animal,camera,draw,resize,shadow,clips}=view
  if(clips.length!==Object.keys(lengths).length) throw Error('Missing clip')
  const files:Record<string,string>={'friend.glb':base64(new Uint8Array(data))}
  const save=(name:string)=>{
    draw()
    const url=canvas.toDataURL('image/webp',.94)
    if(!url.startsWith('data:image/webp')) throw Error('WebP unavailable')
    files[name+'.webp']=url.split(',')[1]
  }
  resize(768)
  for (const hat of [false,true]) {
    for (const kind of ['idle','gift_flower','gift_onigiri'] as const){
      pose(kind,hat,kind==='idle'?0:.52,0)
      save((hat?'hat-':'plain-')+kind.replace('gift_',''))
    }
    for(const reaction of reactions){
      pose(reaction,hat,0,0,true)
      save((hat?'hat-':'plain-')+reaction)
    }
  }
  pose('idle',false,0,0)
  for(const size of [192,512]){
    resize(size);draw()
    files['icon-'+size+'.png']=canvas.toDataURL('image/png').split(',')[1]
  }
  resize(768)
  for(const angle of [-.17,.17]){
    animal.rotation.y=angle
    save(angle<0?'compare-left':'compare-right')
  }
  animal.rotation.y=0
  resize(256)
  for(const key of wearableAssets){
    const bytes=await garmentData(key),slot=key==='reading'?'hand':wardrobe[key].slot
    files['wear-'+key+'.glb']=base64(new Uint8Array(bytes))
    await view.wear.change({[slot]:key},async()=>bytes)
    pose(key==='reading'?'reading':'idle',false,1,0)
    save('card-'+key)
  }
  await view.wear.change({},async()=>{throw Error('Unexpected asset')})
  pose('idle',false,0,0)
  shadow.visible=false
  resize(256)
  for(const [id,name,span,elevation] of [
    ['straw_hat','StrawHat',1.18,.285],['flower','Flower',.41,.1],['onigiri','Onigiri',.38,.22]
  ] as const) {
    const prop=animal.getObjectByName(name)!
    view.animal.parent!.add(prop)
    prop.position.set(0,name==='StrawHat'?-.106:name==='Flower'?-.06:0,0)
    prop.scale.setScalar(1)
    prop.rotation.set(elevation,-.2,name==='Flower'?-.25:.07)
    animal.visible=false
    camera.left=camera.bottom=-span/2
    camera.right=camera.top=span/2
    camera.updateProjectionMatrix()
    save('card-'+id)
    prop.visible=false
  }
  view.dispose()
  return files
}

export async function film(part:number,count:number){
  const actor=document.createElement('canvas')
  const v=await studio(actor,await exportModel(),true)
  const frame=document.createElement('canvas')
  frame.width=480;frame.height=270
  const ctx=frame.getContext('2d')!,images:string[]=[]
  v.resize(248)
  await v.wear.change(part?{body:'galaxy_cape'}:{head:'violet_beret',body:'sky_vest'},garmentData)
  const sky=ctx.createLinearGradient(0,0,0,270)
  sky.addColorStop(0,part?'#393366':'#b4e2f1')
  sky.addColorStop(1,part?'#a08bc0':'#fff5db')
  for(let i=0;i<count;i++){
    const t=4*i/count
    ctx.fillStyle=sky;ctx.fillRect(0,0,480,270)
    ctx.fillStyle='#fff9d8'
    for(let j=0;j<24;j++){
      const x=(j*173+12*t)%500-10,y=j*j*11%249
      const r=2+Math.sin(3*t+j)
      ctx.beginPath();ctx.ellipse(x,y,r*1.4,r,0,0,Math.PI*2);ctx.fill()
    }
    ctx.fillStyle=part?'#7565a0':'#fffbf1'
    ctx.beginPath();ctx.ellipse(218,278,348,71,0,0,2*Math.PI);ctx.fill()
    ctx.fillStyle=part?'#fff8e7':'#664675';ctx.textAlign='center'
    ctx.font='bold 16px sans-serif';ctx.fillText('そらまるの衣装だより',114,84,210)
    ctx.font='bold 26px sans-serif';ctx.fillText(part?'銀河のケープ':'そら色のベスト',114,132,200)
    ctx.font='bold 15px sans-serif';ctx.fillText(part?'星がそっと、きらり。':'おひさまとおさんぽ。',114,168,205)
    const motion=part?'joy':'greeting',age=t-(part?.75:.45)
    if(age<0||age>lengths[motion])v.pose('idle',false,t,t)
    else v.pose(motion,false,age,t)
    v.draw();ctx.drawImage(actor,222,9,248,248)
    images.push(frame.toDataURL().split(',')[1])
  }
  v.dispose()
  return images
}
