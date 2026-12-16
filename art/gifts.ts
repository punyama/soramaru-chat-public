import * as T from 'three'
import { cord, ellipsoid, form, group, material, mesh, painted, pi, surface } from './shapes.ts'

export function strawHat(head:T.Object3D) {
  const hat = group(head,'StrawHat')
  const straw=material('Weave','#fffffc',painted(1440,240,c=>{
    c.fillStyle='#ba813e'
    c.fillRect(0,0,1440,240)
    // 前後の列を半目ずらし、交互に潜り込む編み目の明暗を描く。
    for(let row=-1;row<=12;row++)for(let col=-1;col<=60;col++){
      c.save()
      c.translate(col*24+(row%2)*12,row*20+10)
      c.rotate(row%2?.38:-.38)
      const g=c.createLinearGradient(0,-12,0,12)
      g.addColorStop(0,'#cf9859')
      g.addColorStop(.22,'#fff4d9')
      g.addColorStop(.58,'#ffe4b2')
      g.addColorStop(.88,'#ebb77b')
      g.addColorStop(1,'#a86932')
      c.fillStyle=g
      c.beginPath()
      c.ellipse(0,0,16.7,11,0,0,2*pi)
      c.fill()
      c.strokeStyle='#a05d317d'
      c.stroke()
      for(let n=-3;n<=3;n++){
        c.strokeStyle=n%2?'#b6783c75':'#fff8d864'
        c.lineWidth=.7
        c.beginPath()
        c.moveTo(-10,n*2.5+1)
        c.quadraticCurveTo(0,n*2.5-3,10,n*2.5)
        c.stroke()
      }
      c.restore()
    }
  }))
  mesh(hat,'Crown',surface(56,19,(u,v)=>{
    const a=2*pi*u,t=pi*v/2,r=.404*Math.cos(t)
    return [Math.sin(a)*r,.328*Math.sin(t),Math.cos(a)*r*.946]
  }),straw)
  const brim=surface(60,14,(u,v)=>{
    const a=2*pi*u,t=2*pi*v,r=.437+.065*Math.cos(t)
    const y=.033*Math.sin(t)-.012*Math.cos(t)-.026*Math.sin(a)**2+.004*Math.sin(3*a+.4)
    return [Math.sin(a)*r,y,Math.cos(a)*r*.948]
  })
  mesh(hat,'Brim',brim,straw)
  const ribbon=material('Lavender','#e0b7ed',painted(256,128,c=>{
    c.fillStyle='#f9f6fa'
    c.fillRect(0,0,256,128)
    c.fillStyle='#9a72a846'
    for(let i=0;i<256;i+=3)c.fillRect(i,0,1,128)
    for(let i=0;i<128;i+=4)c.fillRect(0,i,256,1)
  }))
  mesh(hat,'Ribbon',form([[.014,.402,.381],[.023,.41,.387],[.054,.405,.383],
    [.082,.398,.375],[.089,.394,.372],[.09,.387,.365]],48),ribbon)
  const bow=group(hat,'Bow',[.24,.089,.354])
  bow.rotation.set(.065,.63,-.185,'YXZ')
  for(const side of [-1,1]){
    // ループの中央を絞り、端は裏側へ折り返す。
    const loop=surface(20,12,(u,v)=>{
      const a=-2*pi*u*side, end=1-Math.pow(v,10), w=.021+.031*Math.sin(1.72*v)
      const fold=Math.cos(3*a)*.016*(1-v*.74)-.018*Math.exp(-((Math.sin(a)+.65)**2)*31)*v
      return [side*(.008+.159*v),w*Math.sin(a)*(.73+.27*end)+.006*v,
        (.014+.027*v)*Math.cos(a)*end+fold+.006*Math.sin(pi*v)-.017*v]
    })
    mesh(bow,'Loop'+side,loop,ribbon)
    const tail=surface(8,7,(u,v)=>{
      const a=2*pi*u, x=v*(.209+.016*side),w=.012+.004*v
      return [x+Math.sin(a)*w*.45,-.02+v*(.006+.011*side)-Math.sin(a)*w,
        -.025+v*(.024-.013*side)+.006*Math.cos(a)+.013*Math.sin(v*pi)]
    })
    mesh(bow,'Tail'+side,tail,ribbon)
  }
  mesh(bow,'Knot',form([[-.034,0,0],[-.032,.021,.026],[-.029,.026,.031],[0,.025,.034],[.029,.026,.031],
    [.032,.021,.028],[.034,0,0]],14),ribbon,[0,0,.011])
  return hat
}

export function flower(parent:T.Object3D) {
  const g = group(parent,'Flower')
  const leaf=material('SpringGreen','#79b961'), stem=material('Stem','#639957')
  cord(g,'Stem',[[-.034,-.121,0],[-.008,-.057,0],[.012,.032,-.005],[.025,.112,0]],.01,stem)
  for (const sign of [-1,1]){
    const petal=ellipsoid(g,'Leaf'+sign,[sign*.058,sign*.022-.019,0],[.067,.032,.016],leaf)
    petal.rotation.z=sign*.44
  }
  const top = group(g,'Blossom',[.025,.116,.012])
  const pink = material('Rose','#ff94aa'), peach = material('Peach','#ffb2bc')
  for (let i=0;i<8;i++) {
    const a = i*pi/4
    ellipsoid(top,'Petal'+i,[Math.sin(a)*.081,Math.cos(a)*.081,0],[.038,.061,.025],i%2?pink:peach).rotation.z=-a
  }
  ellipsoid(top,'Pollen',[0,0,.021],[.055,.055,.035],material('PollenGold','#ffbf45'),24)
  top.rotation.z=-.17
  return g
}

export function rice(parent:T.Object3D) {
  const g=group(parent,'Onigiri'), white=material('Rice','#fffdf4')
  mesh(g,'Rice',form([[-.119,0,0],[-.115,.113,.062],[-.098,.143,.08],[-.062,.147,.087],[.035,.098,.08],[.125,.041,.044],[.139,0,0]],32),white)
  const nori=material('Nori','#304643')
  const strip = new T.BoxGeometry(.109,.113,.028,8,4,1)
  const p=strip.getAttribute('position')
  for(let k=0;k<p.count;k++) {
    const x=p.getX(k), y=p.getY(k)
    p.setZ(k,p.getZ(k)-x*x*2-Math.pow(y-.005,2)*3)
  }
  strip.computeVertexNormals()
  mesh(g,'Seaweed',strip,nori,[0,-.055,.082])
  const seed = material('Sesame','#cfac76')
  for (const [i,[x,y,z]] of [[-.057,.041,.067],[.018,.087,.065],[.064,.018,.07],[-.009,.026,.084],[-.024,.072,.069]].entries()){
    ellipsoid(g,'Sesame'+i,[x,y,z],[.004,.009,.003],seed,8).rotation.z=i*.9
  }
  return g
}
