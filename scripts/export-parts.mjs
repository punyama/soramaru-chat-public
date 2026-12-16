// 編集用だけの書き出し。実行時には本体と選んだ衣装だけを読み、分割した編集用の贈り物は公開しない。
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { wearableAssets,fit } from '../src/catalog.ts'
import { lengths,reactions } from '../src/pose.ts'
import { fingerprint } from './bake.mjs'
import {chatHome} from '../server/home.ts'

const home=chatHome()
const version=await fingerprint()
assert.equal(await readFile('.generated/version','utf8'),version,'先に npm run build を実行してください')
const output=join(home,'assets',version)
await mkdir(output,{recursive:true})

function glb(data){
  assert.equal(data.toString('ascii',0,4),'glTF')
  assert.equal(data.readUInt32LE(4),2)
  assert.equal(data.readUInt32LE(8),data.length)
  const end=20+data.readUInt32LE(12)
  const json=JSON.parse(data.subarray(20,end).toString())
  assert.ok(json.meshes.length>0&&json.buffers.length===1&&!json.buffers[0].uri)
  return {json,bin:data.subarray(end+8)}
}

async function save(name,data){
  const path=join(output,name)
  try{await writeFile(path,data,{flag:'wx'})}
  catch(e){
    if(e.code!=='EEXIST'||!(await readFile(path)).equals(data))throw e
  }
  assert.ok((await readFile(path)).equals(data))
  console.log(name,data.length)
}

const model=await readFile('.generated/friend.glb')
const {json,bin}=glb(model)
assert.deepEqual(json.animations.map(a=>a.name),Object.keys(lengths))
for(const n of ['HeadMount','GripL','GripR','HoldMount'])assert.ok(json.nodes.some(node=>node.name===n))
await save('friend.glb',model)
for(const key of wearableAssets){
  const name='wear-'+key+'.glb',data=await readFile('.generated/'+name)
  const part=glb(data).json,target=fit(key)
  assert.ok(json.nodes.some(n=>n.name===target.node))
  assert.equal(part.nodes.find(n=>n.name==='Wear')?.extras?.rig,target.rig)
  await save(name,data)
}
for(const name of ['Fleece','Butter','Weave','Lavender']){
  const texture=json.materials.find(m=>m.name===name).pbrMetallicRoughness.baseColorTexture
  const image=json.images[json.textures[texture.index].source]
  const view=json.bufferViews[image.bufferView]
  const bytes=bin.subarray(view.byteOffset,view.byteOffset+view.byteLength)
  assert.equal(image.mimeType,'image/png')
  assert.equal(bytes.readUInt32BE(0),0x89504e47)
  await save(name+'.png',bytes)
}
for(const prefix of ['plain','hat','card','compare']){
  const suffixes=prefix==='compare'?['left','right']:[prefix==='card'?'straw_hat':'idle','flower','onigiri']
  if(prefix==='card')suffixes.push(...wearableAssets)
  if(prefix==='plain'||prefix==='hat')suffixes.push(...reactions)
  for(const suffix of suffixes){
    const name=prefix+'-'+suffix+'.webp'
    const data=await readFile('.generated/'+name)
    assert.equal(data.toString('ascii',8,12),'WEBP')
    await save(name,data)
  }
}

const code=await build({bundle:true,format:'iife',globalName:'Parts',write:false,stdin:{resolveDir:process.cwd(),contents:`
  import { Group } from 'three'
  import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
  import { strawHat, flower, rice } from './art/gifts.ts'
  export async function get(kind){
    const root=new Group()
    const make={StrawHat:strawHat,Flower:flower,Onigiri:rice}
    make[kind](root)
    const data=await new GLTFExporter().parseAsync(root,{binary:true})
    return await new Promise((resolve,reject)=>{
      const reader=new FileReader()
      reader.onload=()=>resolve(reader.result.split(',')[1])
      reader.onerror=reject
      reader.readAsDataURL(new Blob([data]))
    })
  }`}})
const browser=await chromium.launch()
try{
  const page=await browser.newPage()
  await page.addScriptTag({content:code.outputFiles[0].text})
  for(const name of ['StrawHat','Flower','Onigiri']){
    const data=Buffer.from(await page.evaluate(name=>Parts.get(name),name),'base64')
    const {json}=glb(data)
    assert.ok(json.nodes.some(n=>n.name===name&&!n.scale))
    await save(name+'.glb',data)
  }
}finally{await browser.close()}
console.log('編集用データを確認しました',output)
