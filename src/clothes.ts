import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {fit,type Look} from './catalog.ts'
import type {Motion} from './pose.ts'

type Part={object:T.Object3D,jersey?:T.Mesh,left?:T.Object3D,right?:T.Object3D}
function release(part:Part){
  part.object.removeFromParent()
  const materials=new Set<T.MeshLambertMaterial>()
  part.object.traverse(n=>{
    if(n instanceof T.Mesh){
      n.geometry.dispose()
      materials.add(n.material)
    }
  })
  for(const mat of materials){
    if(typeof ImageBitmap!=='undefined'&&mat.map?.image instanceof ImageBitmap)mat.map.image.close()
    mat.map?.dispose();mat.dispose()
  }
}
async function make(key:string,bytes:ArrayBuffer){
  const item=await new GLTFLoader().parseAsync(bytes,'')
  const object=item.scene.getObjectByName('Wear'),target=fit(key)
  if(!object||object.userData.rig!==target.rig)throw Error('Rig mismatch')
  object.traverse(n=>{
    if(!(n instanceof T.Mesh))return
    const m=n.material
    n.material=new T.MeshLambertMaterial({map:m.map,side:m.side,color:m.color,vertexColors:m.vertexColors})
    m.dispose()
  })
  object.name='Wear_'+key
  object.position.set(...target.at);object.rotation.set(...target.rotation)
  object.scale.setScalar(target.scale)
  return {object,jersey:object.getObjectByName('Jersey') as T.Mesh|undefined,
    left:object.getObjectByName('LeftPage'),right:object.getObjectByName('RightPage')}
}

export function clothes(animal:T.Object3D){
  const belly=animal.getObjectByName('Belly') as T.Mesh
  const worn=new Map<string,Part>()
  let version=0,hand='',shirt=false
  async function change(look:Look,read:(key:string)=>Promise<ArrayBuffer>){
    const keys=Object.values(look).filter(k=>k!=='straw_hat')
    const pending=new Map<string,Part>(),mine=++version
    try{
      for(const key of keys){
        if(worn.has(key))continue
        const part=await make(key,await read(key))
        pending.set(key,part)
        if(mine!==version)return false
        if(!animal.getObjectByName(fit(key).node))throw Error('Missing mount')
      }
      for(const [key,part] of worn)if(!keys.includes(key)){
        release(part);worn.delete(key)
      }
      for(const [key,part] of pending){
        animal.getObjectByName(fit(key).node)!.add(part.object)
        worn.set(key,part)
      }
      hand=look.hand??'';shirt=!!look.body
      pending.clear()
      return true
    }finally{
      for(const part of pending.values())release(part)
    }
  }
  function pose(action:Motion,age:number,clock:number,reduced:boolean){
    const taking=action==='gift_flower'||action==='gift_onigiri'
    for(const [key,item] of worn){
      if(item.jersey)item.jersey.morphTargetInfluences![0]=belly.morphTargetInfluences![0]
      if(fit(key).node==='HoldMount')item.object.visible=!taking
      if(item.left&&item.right){
        const fold=reduced?.45:.45+.86*(1-Math.min(1,age/.84))**2+.043*Math.sin(clock*2.6)
        item.left.rotation.y=-fold;item.right.rotation.y=fold
      }
    }
  }
  function dispose(){version++;for(const item of worn.values())release(item);worn.clear()}
  return {change,pose,dispose,get hand(){return hand},get shirt(){return shirt}}
}
