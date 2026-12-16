// 全職業の推奨装備・追加装備を本番リグで描き、持ち替えとGPU解放を検査する。
import assert from 'node:assert/strict'
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {build} from 'esbuild'
import {chromium} from 'playwright'
import {jobs,wardrobe,conflict} from '../src/catalog.ts'
import {browserOptions,out} from './driver.mjs'

const sets=[...Object.values(jobs).map(j=>[j.name,j.look]),
  ['ミントの物語',{hand:'mint_book',neck:'peach_bow',body:'sky_vest'}],
  ['さくらんぼ',{body:'cherry_check',neck:'sea_ribbon',head:'violet_beret'}],
  ['朝焼けのケープ',{body:'dawn_cape'}],['銀河のケープ',{body:'galaxy_cape'}],
  ['花冠とシャツ',{head:'wreath',neck:'ribbon',body:'bib',hand:'leaf'}],
  ['ベレーとケープ',{head:'beret',body:'cape',hand:'book'}],
  ['麦わらとベスト',{head:'straw_hat',neck:'bow',body:'vest',hand:'diary'}]]
const views=[['あいさつ','greeting',.64],['聞く','listen',.86],['読書','reading',1.31],['喜ぶ','joy',.76],['座る','sit',1.32],
  ['お花','gift_flower',1.04],['おにぎり','gift_onigiri',1.12]]
const all=new Set(sets.flatMap(([,look])=>Object.values(look)))
assert.deepEqual([...all].sort(),Object.keys(wardrobe).sort())
for(const [,look] of sets)assert.ok(!conflict(look))
const artifact=await build({entryPoints:['src/studio.ts'],bundle:true,format:'iife',globalName:'Scene',write:false})
const browser=await chromium.launch(browserOptions)
try{
  const p=await browser.newPage()
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  await p.addScriptTag({content:artifact.outputFiles[0].text})
  const file=async key=>(await readFile('.generated/'+key+'.glb')).toString('base64')
  await p.evaluate(async data=>{
    window.data={}
    window.bytes=raw=>Uint8Array.from(atob(raw),c=>c.charCodeAt(0)).buffer
    const canvas=document.createElement('canvas')
    const v=window.v=await Scene.studio(canvas,bytes(data),true)
    v.resize(396)
    v.pose('idle',false,0,0)
    v.draw()
    window.baseline={...v.renderer.info.memory}
    window.load=async key=>bytes(window.data[key])
  },await file('friend'))
  for(const key of [...all,'reading']){
    if(key==='straw_hat')continue
    await p.evaluate(([k,blob])=>{window.data[k]=blob},[key,await file('wear-'+key)])
  }
  if(out)await mkdir(out,{recursive:true})
  for(let i=0;i<sets.length;i+=4){
    const part=sets.slice(i,i+4)
    const {png,count}=await p.evaluate(async ({part,views})=>{
      const sheet=document.createElement('canvas')
      const w=234,caption=50,side=160,h=240
      sheet.width=side+views.length*w;sheet.height=caption+part.length*h
      const ctx=sheet.getContext('2d')
      ctx.fillStyle='#fff8f1';ctx.fillRect(0,0,sheet.width,sheet.height)
      ctx.fillStyle='#623d52';ctx.font='bold 18px sans-serif'
      ctx.textAlign='center'
      for(const [n,[label]] of views.entries())ctx.fillText(label,side+(n+.5)*w,33)
      let count=0
      const get=k=>v.animal.getObjectByName('Wear_'+k)
      for(const [index,[name,look]] of part.entries()){
        const top=caption+index*h
        ctx.fillText(name,side/2,top+h/2,side-16)
        for(const [n,[,action,t]] of views.entries()){
          const actual=action==='reading'?{...look,hand:'reading'}:look
          if(!await v.wear.change(actual,load))throw Error('装備を切り替えられません')
          v.pose(action,look.head==='straw_hat',t,t)
          v.draw()
          for(const k of Object.keys(window.data)){
            if(!!get(k)!==Object.values(actual).includes(k))throw Error('取り外し不整合 '+k)
          }
          if(actual.hand&&get(actual.hand).visible===action.startsWith('gift_'))throw Error('手持ちの表示状態が不正')
          const jersey=actual.body&&get(actual.body).getObjectByName('Jersey')
          if(jersey&&jersey.morphTargetInfluences[0]!==v.animal.getObjectByName('Belly').morphTargetInfluences[0])throw Error('体の変形に未追従')
          const image=v.renderer.domElement
          ctx.drawImage(image,side+n*w,top,w,w)
          count++
        }
      }
      return {png:sheet.toDataURL().split(',')[1],count}
    },{part,views})
    if(out)await writeFile(join(out,'outfits-'+(i/4+1)+'.png'),Buffer.from(png,'base64'))
    assert.equal(count,views.length*part.length)
  }
  const memory=await p.evaluate(async()=>{
    let resolve
    const delay=new Promise(r=>{resolve=r})
    const before=v.wear.change({body:'bib'},()=>delay)
    const current=v.wear.change({head:'wreath'},load)
    resolve(await load('bib'))
    if(await before||!await current)throw Error('古い装備が反映されました')
    await v.wear.change({},load)
    v.pose('idle',false,0,0);v.draw()
    const result={before:baseline,after:{...v.renderer.info.memory}}
    v.dispose()
    return result
  })
  assert.deepEqual(memory.after,memory.before)
  assert.deepEqual(errors,[])
  console.log(sets.length,'組 ×',views.length,'ポーズ。全品・持ち替え・描画後のメモリーを確認',memory)
}finally{await browser.close()}
