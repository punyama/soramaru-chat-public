import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
import {wardrobe,rigVersion} from '../src/catalog.ts'
import {cord,ellipsoid,form,group,mesh,painted,pi,surface,type Point} from './shapes.ts'

const cloth=(color:string)=>new T.MeshLambertMaterial({color})
const ivory='#fff0d7',honey='#f7c167'
function pillow(parent:T.Object3D,p:Point,r:Point,color:string,sides=12){
  return ellipsoid(parent,'Trim',p,r,cloth(color),sides)
}
function thread(parent:T.Object3D,path:Point[],size:number,color:string){
  return cord(parent,'Thread',path,size,cloth(color))
}
// 小さな刺繍・花びらは読み込み時のドローコールを増やさないよう色付きの1メッシュに焼く。
function joinParts(g:T.Group){
  const geometries:T.BufferGeometry[]=[]
  g.updateMatrixWorld(true)
  for(const child of g.children){
    if(!(child instanceof T.Mesh))throw Error('Static parts only')
    const geo=child.geometry as T.BufferGeometry
    const color=(child.material as T.MeshLambertMaterial).color
    const colors=new T.BufferAttribute(new Float32Array(geo.getAttribute('position').count*3),3)
    for(let i=0;i<colors.count;i++)colors.setXYZ(i,color.r,color.g,color.b)
    geo.setAttribute('color',colors)
    geo.applyMatrix4(child.matrix)
    geometries.push(geo)
  }
  const merged=mergeGeometries(geometries)
  if(!merged)throw Error('Parts could not be merged')
  g.clear()
  mesh(g,'Embroidery',merged,new T.MeshLambertMaterial({vertexColors:true}))
}
function flower(g:T.Group,x:number,y:number,z:number,r:number,tone:string){
  for(let i=0;i<5;i++){
    const a=2*pi*i/5
    pillow(g,[x+r*.58*Math.sin(a),y+r*.58*Math.cos(a),z],[r*.38,r*.51,r*.25],tone,8).rotation.z=-a
  }
  pillow(g,[x,y,z+r*.18],[r*.35,r*.35,r*.26],honey,9)
}
function crown(g:T.Group){
  const ring=new T.TorusGeometry(.327,.018,8,44)
  ring.rotateX(pi/2);ring.scale(1,1,.94)
  mesh(g,'Stem',ring,cloth('#8eaa78'))
  for(let i=0;i<16;i++){
    const a=2*pi*i/16,x=.332*Math.sin(a),z=.312*Math.cos(a)
    const leaf=pillow(g,[x,.013,z],[.091,.029,.043],i%2?'#a6c17f':'#819d6b',9)
    leaf.rotation.set(.12,a,.36,'YXZ')
    const bloom=group(new T.Group(),'Bloom')
    flower(bloom,0,0,0,i%2?.063:.076,[ivory,'#efa3ac','#f6c3df','#dac0e6'][i%4])
    bloom.rotation.set(-.72,a,a,'YXZ')
    bloom.position.set(1.07*x,.041,1.07*z)
    bloom.updateMatrixWorld(true)
    // attach が親の配列から花びらを取り除くため、並びを先に写す。
    for(const petal of bloom.children.slice())g.attach(petal)
  }
}
function bow(g:T.Group,long:boolean,tone:string){
  for(const side of [-1,1]){
    const lobe=mesh(g,'Bow',form([[-.07,.028,.02],[-.055,.064,.035],[0,.091,.046],[.061,.077,.034],[.08,.049,.02],[.083,0,0]],20),cloth(tone),[side*.101,.002,0])
    lobe.rotation.z=side*-.17
    thread(g,[[side*.031,0,.035],[side*.077,.009,.046],[side*.11,.022,.045]],.004,'#eedaf1')
    if(long){
      const tail=pillow(g,[side*.07,-.081,-.009],[.044,.108,.017],tone)
      tail.rotation.z=side*.46
      thread(g,[[side*.084,-.149,.002],[side*.108,-.137,.009],[side*.134,-.125,.001]],.005,ivory)
    }
  }
  pillow(g,[0,.004,.022],[.047,.057,.048],long?'#be9cd7':'#af8acf')
  if(long)flower(g,0,.004,.072,.032,ivory)
}
function garment(key:string,tone:string){
  const far=key==='cape',width=768,height=256
  const map=painted(width,height,c=>{
    c.fillStyle=tone;c.fillRect(0,0,width,height)
    const stripe=(x:number,y:number,w:number,h:number,color:string)=>{c.fillStyle=color;c.fillRect(x,y,w,h)}
    if(key==='check'){
      for(let x=0;x<width;x+=36)stripe(x,0,17,height,'#fff2cc61')
      for(let y=0;y<height;y+=48)stripe(0,y,width,22,'#fff2cc61')
    }
    if(key==='cardigan'||key==='vest'){
      for(let x=0;x<width;x+=8){
        c.strokeStyle='#fff4ed45';c.lineWidth=1.3;c.beginPath()
        for(let y=0;y<height+8;y+=9){c.moveTo(x,y);c.lineTo(x+4,y+4);c.lineTo(x+8,y)}
        c.stroke()
      }
    }
    if(key==='bib'){
      for(let x=0;x<width;x+=23)for(let y=13;y<height;y+=29){
        c.beginPath();c.arc(x+(y%2)*10,y,3,0,pi*2);c.fillStyle='#fff7e9';c.fill()
      }
    }
    if(far){
      for(let x=0;x<width;x+=34)for(let y=17;y<height;y+=54){
        c.save();c.translate(x+(y%4===1?0:16),y)
        c.scale(.72,1)
        c.beginPath()
        for(let i=0;i<8;i++){
          const a=i*pi/4,r=i%2?2:9
          c.lineTo(Math.sin(a)*r,Math.cos(a)*r)
        }
        c.fillStyle='#fae5a6';c.fill();c.restore()
      }
    }
    if(['vest','cardigan','bib','check'].includes(key)){
      stripe(379,0,10,height,'#fff3e3c7')
      for(const side of [-1,1]){
        c.fillStyle=key==='vest'?'#d7e5ba':ivory
        c.beginPath();c.ellipse(384+side*36,13,37,51,side*.18,0,pi*2);c.fill()
        if(key==='vest'||key==='cardigan'){
          const x=384+77*side
          c.fillStyle='#4a312113';c.beginPath();c.roundRect(x-27,116,54,66,[5,5,24,24]);c.fill()
          stripe(x-27,116,54,8,'#fff1c9b8')
          for(let j=-24;j<=24;j+=9)stripe(x+j,130,4,2,'#fff4cc')
        }
      }
      for(const y of [111,151,191]){
        c.beginPath();c.ellipse(384,y,5.3,8,0,0,pi*2);c.fillStyle='#966248';c.fill()
        stripe(382,y-3,4,2,'#fff4e7')
      }
    }
    if(key==='apron'){
      c.fillStyle='#fff2d4';c.beginPath();c.roundRect(345,117,78,77,[7,7,34,34]);c.fill()
      stripe(348,126,72,5,'#db9f50')
      c.fillStyle=tone
      for(let i=0;i<6;i++){
        const a=i*pi/3
        c.beginPath();c.ellipse(384+8*Math.sin(a),156+12*Math.cos(a),5,7,0,0,pi*2);c.fill()
      }
    }
    stripe(0,0,width,21,far?'#e8d7ff':'#fff0da');stripe(0,221,width,6,'#ffedce')
    const shadow=c.createLinearGradient(0,0,0,height)
    for(const [at,col] of [[0,'#87523220'],[.08,'#fff4df40'],[.118,'#42281935'],[.22,'#44241903'],[.53,'#fff8ee13'],[.85,'#40251123'],[.91,'#ffecd325'],[1,'#44210958']] as const)shadow.addColorStop(at,col)
    c.fillStyle=shadow;c.fillRect(0,0,width,height)
    const shade=c.createLinearGradient(0,0,width,0)
    for(const [at,col] of [[0,'#612a0e0d'],[.25,'#3d170a3f'],[.46,'#fff7f11d'],[.63,'#52251519'],[.75,'#3d1d144f'],[1,'#612a0e0d']] as const)shade.addColorStop(at,col)
    c.fillStyle=shade;c.fillRect(0,0,width,height)
    for(let x=0;x<width;x+=12)stripe(x,208,7,2,'#ffefd7')
    // 固定の布目にして、同じ設定なら毎回同じ配布物にする。
    let seed=117
    const random=()=>{seed=seed*16807%2147483647;return seed/2147483647}
    for(let i=0;i<40000;i++)stripe(random()*width,random()*height,2,1,i%2?'#fff8ea20':'#53274812')
  })
  // 前身頃を丸く下げ、肩の後ろと裾は体の断面へ巻き込む。
  const shape=surface(64,26,(u,v)=>{
    const angle=(u-.5)*2*pi,front=Math.cos(angle),side=Math.sin(angle)
    const bottom=(far?.21:.076)+.06*side*side
    const neck=(far?.523:.516)-.082*Math.max(0,front)**6-.078*side**4
    const edge=.036*Math.exp(-v*52)+.031*Math.exp(-(1-v)*54)
    const y=bottom+(neck-bottom)*v
    const depth=.442-.91*(y-.294)**2-.030*Math.max(0,(.167-y)/.09)**2-edge
    const width=.477-1.07*(y-.295)**2-.025*Math.max(0,(.167-y)/.09)**2-edge
    return [side*width,y,front*depth+.021]
  })
  const position=shape.getAttribute('position'),lean=position.clone()
  for(let i=0;i<position.count;i++){
    const x=position.getX(i),y=position.getY(i)
    lean.setY(i,y+.204*x*Math.exp(-(((y-.51)/.18)**2)))
  }
  shape.morphAttributes.position=[lean]
  const shirt=new T.Mesh(shape,new T.MeshLambertMaterial({map,side:T.DoubleSide}))
  shirt.name='Jersey'
  shirt.morphTargetDictionary={Lean:0}
  return shirt
}

function book(g:T.Group,key:string,tone:string){
  const slab=(p:Point,w:number,h:number,d:number,color:string)=>mesh(g,'Page',new T.BoxGeometry(w,h,d,2),cloth(color),p)
  const x=key==='reading'?.118:0
  slab([x,0,0],.208,.248,.045,'#fff3cf')
  for(const z of [-.033,.033])slab([x,0,z],.232,.264,.017,tone)
  for(const y of [-.107,.107])slab([x,y,.043],.207,.006,.003,'#ffe1a5')
  for(const z of [-.008,.006])slab([x,.124,z],.205,.002,.003,'#e9c88c')
  pillow(g,[x-.107,0,0],[.018,.135,.042],tone)
  if(key==='notebook'){
    for(let i=0;i<6;i++)pillow(g,[-.113,-.095+i*.038,0],[.022,.006,.046],ivory)
    slab([.014,.028,.045],.144,.076,.003,ivory)
    for(const y of [.023,.047])slab([.012,y,.047],.101,.005,.003,tone)
  }else{
    flower(g,x,.018,.045,.053,key==='diary'?'#f9c276':ivory)
    slab([x,-.067,.046],.107,.009,.004,ivory)
    slab([x+.046,-.129,0],.024,.056,.009,'#e59991')
  }
}
export async function garmentData(key:string){
  const scene=new T.Scene(),root=group(scene,'Wear')
  root.userData.rig=rigVersion
  const item=wardrobe[key],tone=item?.tone??'#a2749f'
  key=item?.variant??key
  if(item?.slot==='body')root.add(garment(key,tone))
  else if(key==='reading'){
    for(const side of ['LeftPage','RightPage']){
      const page=group(root,side)
      book(page,key,tone);joinParts(page)
      if(side==='LeftPage')page.scale.x=-1
    }
  }else{
    if(key==='wreath')crown(root)
    else if(key==='beret'){
      mesh(root,'Beret',form([[-.019,.28,.258],[0,.342,.309],[.038,.364,.345],[.085,.351,.332,.01,-.02],[.137,.282,.267,0,-.038],[.168,.16,.138,0,-.042],[.173,0,0,0,-.041]],36),cloth(tone))
      pillow(root,[-.044,.178,0],[.032,.04,.03],'#8d4053')
      flower(root,.177,.044,.299,.056,ivory)
    }else if(item.slot==='neck')bow(root,key==='ribbon',tone)
    else if(key==='leaf'){
      pillow(root,[.062,.045,0],[.073,.154,.027],tone).rotation.z=-.68
      pillow(root,[-.039,.012,0],[.049,.103,.018],'#b0c880').rotation.z=.65
      thread(root,[[-.041,-.148,0],[-.015,-.052,.022],[.047,.031,.03],[.136,.134,.01]],.009,'#688451')
    }else book(root,key,tone)
    joinParts(root)
  }
  return new GLTFExporter().parseAsync(scene,{binary:true,trs:true}) as Promise<ArrayBuffer>
}
