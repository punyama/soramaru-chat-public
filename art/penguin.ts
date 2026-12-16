import * as T from 'three'
import { cord, ellipsoid, form, group, material, mesh, painted, pi, surface } from './shapes.ts'
import { flower, rice, strawHat } from './gifts.ts'

const pivot=.55, radius=.437, depth=.401
// 額から胸へ連続する布に左右の白いふくらみを描く。経度の継ぎ目は背中。
function face() {
  return painted(2048,768,c=>{
    c.scale(2048,768)
    c.fillStyle='#766a6e'
    c.fillRect(0,0,1,1)
    for(const sign of [-1,1]){
      c.save()
      c.translate(.5,0)
      c.scale(sign,1)
      c.fillStyle='#fff7f6'
      c.shadowColor='#fff7f6'
      c.shadowBlur=4
      c.beginPath()
      c.moveTo(-.001,.37)
      c.bezierCurveTo(.031,.37,.005,.191,.074,.191)
      c.bezierCurveTo(.116,.191,.155,.322,.149,.448)
      c.bezierCurveTo(.143,.534,.122,.6,.118,.646)
      c.lineTo(-.001,.646)
      c.fill()
      c.shadowBlur=0
      c.translate(.096,.393)
      c.scale(.032,.063)
      const blush=c.createRadialGradient(0,0,.12,0,0,1)
      blush.addColorStop(0,'#ffccc6')
      blush.addColorStop(.48,'#ffc9c4c9')
      blush.addColorStop(1,'#ffc9c400')
      c.fillStyle=blush
      c.fillRect(-1,-1,2,2)
      c.fillStyle='#e79991'
      for(const x of [-.168,.168]){
        c.beginPath()
        c.ellipse(x,0,.051,.26,sign*.51,0,2*pi)
        c.fill()
      }
      c.restore()
    }
    c.translate(.5,.359)
    c.scale(.043,.066)
    const shadow=c.createRadialGradient(0,0,.24,0,0,1)
    shadow.addColorStop(0,'#a5633363')
    shadow.addColorStop(1,'#a5633300')
    c.fillStyle=shadow
    c.fillRect(-1,-1,2,2)
  })
}

export function penguin() {
  const scene = new T.Scene()
  scene.name='Soramaru'
  const body=group(scene,'Body')
  const ivory=material('Wings','#f3e8e4')
  const tummy=form([
    [.004,0,0],[.007,.176,.185,.02],[.019,.315,.283,.016],[.054,.382,.34,.02],
    [.13,.433,.391,.023],[.232,.456,.414,.022],[.33,.458,.418,.018],[.43,.446,.397,.022],
    [.51,.417,.37,.021],[.588,.352,.302],[.647,.248,.22],[.688,.126,.104],[.7,0,0]
  ],56)
  // 首を傾けたとき肩口の布もわずかに引かれる。
  const shoulders=tummy.getAttribute('position').clone()
  for(let i=0;i<shoulders.count;i++){
    const x=shoulders.getX(i),y=shoulders.getY(i)
    shoulders.setY(i,y+.23*x*Math.exp(-(((y-.51)/.18)**2)))
  }
  tummy.morphAttributes.position=[shoulders]
  mesh(body,'Belly',tummy,material('Ivory','#efe3dc')).morphTargetDictionary={Lean:0}
  const head=group(body,'Head',[0,pivot,0])
  const hood=surface(60,30,(u,v)=>{
    const a=(u-.5)*2*pi,b=(v-.5)*(pi-.0002),r=radius*Math.cos(b)
    return [Math.sin(a)*r,pivot+radius*Math.sin(b),Math.cos(a)*depth*Math.cos(b)]
  },true)
  hood.translate(0,-pivot,0)
  mesh(head,'Plush',hood,material('Fleece','#ffffff',face()))
  const feet=material('Feet','#ffda80'), coffee=material('Eyes','#492f25')
  const eyes=group(head,'OpenEyes',[0,.111,0])
  const happy=group(head,'HappyEyes',[0,.111,0])
  const tear=group(head,'Tear',[-.181,.052,.376])
  mesh(tear,'Drop',form([
    [-.043,0,0],[-.037,.015,.008],[-.019,.021,.011],[.006,.014,.011],[.033,0,0]
  ],16),material('Water','#89c9dd'))
  ellipsoid(tear,'Glimmer',[-.006,-.009,.012],[.005,.009,.003],material('Shine','#fffef6'),10)
  const z=(x:number,y:number)=>depth*Math.sqrt(1-(x*x+y*y)/(radius*radius))
  for(const [side,label] of [[-1,'L'],[1,'R']] as const){
    const foot=mesh(scene,'Foot'+label,form([
      [0,.068,.072],[.007,.082,.084],[.032,.093,.1,.002],[.067,.083,.089],[.096,.052,.057,-.012],[.111,0,0,-.024]
    ],20),feet,[side*.208,0,.313])
    foot.scale.y=.88
    foot.rotation.y=side*.16
    const arm=mesh(body,'Wing'+label,form([
      [-.064,0,0],[-.054,.042,.036],[-.012,.087,.068],[.087,.109,.086],
      [.172,.109,.093],[.243,.092,.08],[.287,.064,.056],[.308,.03,.029],[.312,0,0]
    ],20),ivory)
    group(arm,'Grip'+label,[0,.265,.041])
    const eye=group(eyes,'Eye'+label,[side*.153,0,z(.153,.111)+.001])
    eye.rotation.set(-.25,side*.36,0,'YXZ')
    ellipsoid(eye,'Pupil'+label,[0,0,0],[.023,.026,.006],coffee,16)
    const smile=group(happy,'Smile'+label,[side*.153,0,z(.153,.111)+.004])
    smile.rotation.copy(eye.rotation)
    cord(smile,'Stitch'+label,[[-.034,-.009,-.001],[-.024,.008,0],[0,.017,0],[.022,.009,0],[.034,-.009,-.001]],.008,coffee)
    for(const x of [-.034,.034])ellipsoid(smile,'End'+label+(x<0?'A':'B'),[x,-.009,-.001],[.008,.008,.008],coffee,8)
    const brow=group(head,'Brow'+label,[side*.153,.162,z(.153,.162)+.004])
    cord(brow,'Arch'+label,[[-.037,-.005,-.002],[0,.005,0],[.037,-.005,-.002]],.006,coffee)
  }
  const beak=group(head,'Beak',[0,.106,z(0,.106)])
  const seam=painted(64,64,c=>{
    const g=c.createLinearGradient(0,0,0,64)
    for(const [i,color] of ['#fff1a3','#ffdb7f','#efc06c','#ffda7d','#f6c670'].entries())
      g.addColorStop([0,.46,.51,.55,1][i],color)
    c.fillStyle=g
    c.fillRect(0,0,64,64)
  })
  ellipsoid(beak,'Peep',[0,0,.005],[.067,.039,.04],material('Butter','#ffffff',seam),20)
  const mount=group(head,'HeadMount')
  mount.rotation.x=-.318
  mount.translateY(.212)
  strawHat(mount)
  const hands=group(body,'HoldMount')
  flower(hands)
  rice(hands)
  return scene
}
