import * as T from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { lengths, rig, type Motion } from '../src/pose.ts'
import { penguin } from './penguin.ts'

// ライブ表示と同じポーズ関数を編集用クリップにも焼き込む。
export async function exportModel() {
  const scene=penguin(), pose=rig(scene)
  const nodes = ['Body','Belly','WingL','WingR','Head','StrawHat','OpenEyes','HappyEyes','SmileL','EyeR',
    'FootL','FootR','Beak','BrowL','BrowR','Tear','HoldMount','Flower','Onigiri']
  const clips=Object.entries(lengths).map(([action,seconds])=>{
    const count=Math.ceil(seconds*16)
    const times=Array.from({length:count+1},(_,i)=>i*seconds/count)
    const props=new Map<string,number[]>()
    const add=(key:string, values:number[])=>{
      if (!props.has(key)) props.set(key,[])
      props.get(key)!.push(...values)
    }
    for (const t of times){
      pose(action as Motion,action==='gift_hat',t,t)
      for(const name of nodes){
        const node=scene.getObjectByName(name)!
        if(name==='Belly'){
          add('Belly.morphTargetInfluences',(node as T.Mesh).morphTargetInfluences!)
          continue
        }
        add(name+'.position',node.position.toArray())
        add(name+'.scale',node.scale.toArray())
        add(name+'.quaternion',node.quaternion.toArray())
      }
    }
    const tracks = Array.from(props,([key,values])=>{
      if(key.endsWith('.quaternion')) return new T.QuaternionKeyframeTrack(key,times,values)
      if(key.endsWith('.morphTargetInfluences')) return new T.NumberKeyframeTrack(key,times,values)
      return new T.VectorKeyframeTrack(key,times,values)
    })
    return new T.AnimationClip(action,seconds,tracks).optimize()
  })
  pose('idle',false,0,0)
  return new GLTFExporter().parseAsync(scene,{binary:true,animations:clips,trs:true,onlyVisible:false}) as Promise<ArrayBuffer>
}
