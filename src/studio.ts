import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { rig } from './pose.ts'

import {clothes} from './clothes.ts'
import { plush } from './plush.ts'

export async function studio(canvas:HTMLCanvasElement, data:ArrayBuffer, capture=false) {
  const model=await new GLTFLoader().parseAsync(data,'')
  const animal=model.scene
  const basePose=rig(animal,!capture),wear=clothes(animal)
  const pose=(...args:Parameters<typeof basePose>)=>{
    const [action,hatOn,age,clock,reduced,emotion]=args
    basePose(action,hatOn,age,clock,reduced,emotion,wear.hand,wear.shirt)
    wear.pose(action,age,clock,!!reduced)
  }
  for(const name of ['Plush','Crown']) {
    const node=animal.getObjectByName(name)
    if(!(node instanceof T.Mesh)||!node.material.map) throw Error('Missing texture')
  }
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:capture,preserveDrawingBuffer:capture,powerPreference:'low-power'})
  renderer.setClearColor(0x000000,0)
  const camera=new T.OrthographicCamera(-.635,.635,1.165,-.105,.1,12)
  camera.position.set(0,0,5)
  const scene=new T.Scene(), fur=plush()
  scene.add(animal)
  const materials = new Map<T.MeshStandardMaterial,T.MeshLambertMaterial>()
  const soft:T.Mesh[]=[]
  animal.traverse(node=>{
    if(!(node instanceof T.Mesh)) return
    const original=node.material as T.MeshStandardMaterial
    if (!materials.has(original)){
      const mat=new T.MeshLambertMaterial({name:original.name,map:original.map,color:original.color})
      materials.set(original,mat)
      original.dispose()
    }
    node.material=materials.get(original)
    if(['Fleece','Wings','Ivory','Feet','Butter'].includes(original.name))soft.push(node)
  })
  for(const mesh of soft){
    if(!(mesh.material instanceof T.MeshLambertMaterial))throw Error('Invalid fabric')
    fur.dress(mesh,mesh.material,mesh.material.name)
  }
  const light=new T.DirectionalLight(0xfff1e7,1.42)
  light.position.set(-3,4,3)
  const bounce=new T.DirectionalLight(0xffecf6,.57)
  bounce.position.set(4,1,2)
  scene.add(new T.HemisphereLight(0xfffcff,0xf8dfd4,2.05),light,bounce)
  const plane = document.createElement('canvas')
  plane.width=512
  plane.height=128
  const ctx=plane.getContext('2d')!
  const contact=(x:number,y:number,w:number,h:number,alpha:number)=>{
    ctx.save()
    ctx.translate(x,y)
    ctx.scale(w,h)
    const g=ctx.createRadialGradient(0,0,0,0,0,1)
    g.addColorStop(0,'#6c412e')
    g.addColorStop(.58,'#764935b0')
    g.addColorStop(1,'#70433600')
    ctx.globalAlpha=alpha
    ctx.fillStyle=g
    ctx.fillRect(-1,-1,2,2)
    ctx.restore()
  }
  contact(292,55,214,43,.31)
  contact(256,64,186,24,.58)
  contact(256,62,150,12,.70)
  for(const side of [-1,1])contact(256+84*side,66,53,12,.62)
  const shadowMap=new T.CanvasTexture(plane)
  shadowMap.colorSpace=T.SRGBColorSpace
  const shadow = new T.Mesh(new T.PlaneGeometry(1.27,.248),new T.MeshBasicMaterial({
    map:shadowMap,transparent:true,depthWrite:false
  }))
  shadow.position.set(0,.006,-.54)
  shadow.renderOrder=-1
  scene.add(shadow)
  const body=animal.getObjectByName('Body')!,hat=animal.getObjectByName('StrawHat')!
  const arms=['L','R'].map(label=>animal.getObjectByName('Wing'+label)!)
  const resize=(size:number)=>{
    renderer.setSize(size,size,false)
  }
  const draw=()=>{
    arms[0].localToWorld(fur.left.set(0,.16,0))
    arms[1].localToWorld(fur.right.set(0,.16,0))
    fur.shade.value=hat.scale.x
    shadow.material.opacity=1-body.position.y*5
    renderer.render(scene,camera)
  }
  const dispose=()=>{
    wear.dispose()
    scene.traverse(node=>{ if(node instanceof T.Mesh) node.geometry.dispose() })
    for (const mat of materials.values()) {
      mat.map?.dispose()
      if (typeof ImageBitmap!=='undefined' && mat.map?.image instanceof ImageBitmap) mat.map.image.close()
      mat.dispose()
    }
    fur.dispose()
    shadowMap.dispose()
    shadow.material.dispose()
    renderer.dispose()
  }
  return {pose,wear,draw,resize,dispose,animal,shadow,detail:fur.detail,camera,renderer,clips:model.animations}
}
