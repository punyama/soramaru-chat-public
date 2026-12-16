// 目的は奥行きと装着位置の確認。製品GLBと描画関数で同じポーズを各方向から撮影し、頭から見た帽子の姿勢を照合。
import assert from 'node:assert/strict'
import { readFile,mkdir,writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { out,browserOptions } from './driver.mjs'

assert.ok(out,'EVIDENCE_DIR で証跡の出力先を指定してください。')
const folder=join(out,'angles')
await mkdir(folder,{recursive:true})
const model=await readFile('.generated/friend.glb')
const js=await build({stdin:{contents:"export {studio} from './src/studio.ts';export {Raycaster} from 'three'",resolveDir:process.cwd()},bundle:true,format:'iife',globalName:'Scene',write:false})
const browser=await chromium.launch(browserOptions)
try{
  const p=await browser.newPage()
  const errors=[]
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  await p.addScriptTag({content:js.outputFiles[0].text})
  const report=await p.evaluate(async base64=>{
    const bytes=Uint8Array.from(atob(base64),ch=>ch.charCodeAt(0))
    const canvas=document.createElement('canvas')
    const view=await Scene.studio(canvas,bytes.buffer,true)
    window.view=view
    view.resize(720)
    const {animal,pose}=view,get=n=>animal.getObjectByName(n)
    const sizes={}
    for(const name of ['Belly','Plush','WingL','WingR','FootL','FootR','Crown','Brim']){
      const g=get(name).geometry
      g.computeBoundingBox()
      sizes[name]=g.boundingBox.max.clone().sub(g.boundingBox.min).toArray()
    }
    const transforms=[]
    for(const [motion,time] of [['idle',0],['greeting',.8],['listen',.4],['gift_hat',1.1],['joy',.56],['play',1],['gift_onigiri',1.3]]){
      pose(motion,true,time,time)
      animal.updateMatrixWorld()
      const head=get('Head').matrixWorld
      const hat=head.clone().invert().multiply(get('StrawHat').matrixWorld)
      transforms.push({motion,head:head.toArray(),hat:hat.elements})
    }
    // 帽子の軸に沿って上から実際のつばを探し、リボンの先が裏へ突き抜けないことを確認する。
    const down=animal.position.clone().set(0,-1,0).transformDirection(get('StrawHat').matrixWorld)
    const probe=new Scene.Raycaster(undefined,down),bow=[]
    for(const part of get('Bow').children){
      let gap=Infinity
      for(let i=0;i<part.geometry.getAttribute('position').count;i++){
        part.getVertexPosition(i,probe.ray.origin).applyMatrix4(part.matrixWorld).addScaledVector(down,-1)
        const hit=probe.intersectObject(get('Brim'),false)[0]
        if(hit)gap=Math.min(gap,hit.distance-1)
      }
      bow.push({part:part.name,gap})
    }
    // 途中の一瞬だけ帽子や羽が画面外へ切れるケースも、配信用の正面カメラで調べる。
    const vertices=[],limits=[]
    animal.traverse(o=>{if(o.isMesh&&o.name)vertices.push(o)})
    const point=animal.position.clone()
    for(const clip of view.clips)for(const worn of [false,true]){
      if((clip.name==='gift_hat'&&!worn)||(clip.name==='hat_off'&&worn))continue
      const bounds={motion:clip.name,worn,margin:1,node:'',second:0}
      const frames=Math.ceil(clip.duration*30)
      for(let n=0;n<=frames;n++){
        const second=n/frames*clip.duration
        pose(clip.name,worn,second,second)
        animal.updateMatrixWorld()
        for(const obj of vertices){
          const positions=obj.geometry.getAttribute('position')
          for(let i=0;i<positions.count;i++){
            obj.getVertexPosition(i,point).applyMatrix4(obj.matrixWorld)
            const margin=Math.min(view.camera.right-Math.abs(point.x),view.camera.top-point.y,point.y-view.camera.bottom)
            if(margin<bounds.margin)Object.assign(bounds,{margin,node:obj.name,second})
          }
        }
      }
      limits.push(bounds)
    }
    return {sizes,transforms,limits,bow}
  },model.toString('base64'))
  for(const size of Object.values(report.sizes))assert.ok(size.every(v=>v>.01))
  assert.equal(report.bow.length,5)
  for(const item of report.bow)assert.ok(Number.isFinite(item.gap)&&item.gap>0,JSON.stringify(item))
  const base=report.transforms[0]
  for(const sample of report.transforms.slice(1)){
    assert.notDeepEqual(sample.head,base.head)
    assert.ok(sample.hat.every((v,i)=>Math.abs(v-base.hat[i])<1e-5))
  }
  for(const [motion,time] of [['idle',0],['greeting',.8],['listen',.4],['gift_hat',1.1],['gift_onigiri',1.3],['gift_flower',1],['joy',.5]]){
    for(const hat of motion==='gift_hat'?[true]:[false,true]){
      for(const [angle,side] of [[-.44,'left'],[0,'front'],[.44,'right']]){
        const png=await p.evaluate(({motion,time,angle,hat})=>{
          const {animal,pose,draw,renderer}=window.view
          animal.rotation.y=angle
          pose(motion,hat,time,time)
          draw()
          return renderer.domElement.toDataURL().split(',')[1]
        },{motion,time,angle,hat})
        await writeFile(join(folder,[motion,hat?'hat':'plain',side].join('-')+'.png'),Buffer.from(png,'base64'))
      }
    }
  }
  await p.evaluate(()=>window.view.dispose())
  assert.deepEqual(errors,[])
  await writeFile(join(folder,'meshes.json'),JSON.stringify(report,null,2))
  const closest=report.limits.sort((a,b)=>a.margin-b.margin)[0]
  assert.ok(closest.margin>0,JSON.stringify(closest))
  console.log(report.sizes,'7姿勢で装着位置を照合。30fps相当で最小の余白',closest)
}finally{await browser.close()}
