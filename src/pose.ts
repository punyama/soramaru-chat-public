import type { Mesh, Object3D } from 'three'

export const reactions=['joy','pout','sad','play'] as const
export type Reaction=typeof reactions[number]
export const lengths = { idle: 5.2, greeting: 2.2, listen: 1.1, reply: 1.2, gift_hat: 2.45, gift_flower: 2.6, gift_onigiri: 2.8, hat_off: .76, joy: 1.7, pout: 1.8, sad: 2.1, play: 1.9, reading: 3.2, sit: 4, lonely: 3, reunion: 1.8 }
export type Motion = keyof typeof lengths
export type Emotion = 'neutral' | 'gentle' | 'happy'

function ramp(t:number, start:number, end:number) {
  const x = Math.min(1,Math.max(0,(t-start)/(end-start)))
  return x*x*(3-2*x)
}

export function rig(scene:Object3D,live=false) {
  const get = (name:string) => {
    const obj=scene.getObjectByName(name)
    if (!obj) throw new Error('Missing node '+name)
    return obj
  }
  const body=get('Body'), eyes=get('OpenEyes'), happy=get('HappyEyes')
  const head=get('Head'), hat=get('StrawHat'), grip=get('HoldMount')
  const wings=['L','R'].map(s=>get('Wing'+s))
  const belly=get('Belly') as Mesh
  const feet=[get('FootL'),get('FootR')]
  const beak=get('Beak'),tear=get('Tear'),right=get('EyeR'),smileL=get('SmileL')
  const brows=[get('BrowL'),get('BrowR')]
  const flower=get('Flower'), rice=get('Onigiri')
  const scale=(node:Object3D,s:number)=>{
    // 非表示の小物の描画を省き、書き出し用のスケール曲線は保持する。
    if(live)node.visible=s>0
    node.scale.setScalar(Math.max(.00001,s))
  }
  let last:Motion='idle', fromJump=0
  const joints=[head,...wings]
  const previous=joints.map(node=>({at:node.position.clone(),angle:node.quaternion.clone()}))

  return (action:Motion, hatOn:boolean, age:number, clock:number, reduced=false, emotion:Emotion='gentle',hand='',shirt=false)=>{
    const end=lengths[action], t=reduced?end*.5:age
    const window=(a:number,b:number,c:number,d:number)=>ramp(t,a,b)*(1-ramp(t,c,d))
    const breathe=reduced?0:Math.sin(clock*2*Math.PI/5.2)
    // 返答の早着や連続タップでも、動き始めに腕と頭を直前の姿勢につなぐ。
    if(last!==action){
      fromJump=body.position.y
      joints.forEach((node,i)=>{
        previous[i].at.copy(node.position)
        previous[i].angle.copy(node.quaternion)
      })
      last=action
    }
    const fade=live&&!reduced?1-ramp(t,0,.19):0
    const listen=action==='listen'?ramp(t,0,.32):0
    const reply=action==='reply'?window(0,.34,.54,1.16):0
    const greeting=action==='greeting'?window(0,.46,1.55,end):0
    const taking=action==='gift_onigiri'||action==='gift_flower'
    const hug=taking?window(0,.5,end-.52,end):0
    const bite=action==='gift_onigiri'&&!reduced?window(.64,1.18,1.74,2.25):0
    const present=action==='gift_hat'?window(.05,.54,1.2,1.95):0
    const accent=window(0,.25,end-.35,end)
    const joy=action==='joy'?accent:0, pout=action==='pout'?accent:0
    const reading=Number(action==='reading')
    const sitting=Number(action==='sit')
    const sad=action==='sad'?window(0,.5,1.65,end):action==='reunion'?window(0,.4,end-.46,end):action==='lonely'?.46:0, play=action==='play'?accent:0
    const delight=taking||action==='gift_hat'?window(.53,.78,1.56,1.84):emotion==='happy'?reply:joy
    const sway=play*Math.sin(8*t+.65), shake=pout*Math.sin(17*t)
    const hop=(center:number,half:number)=>Math.max(0,1-((t-center)/half)**2)
    const jump=reduced?0:fromJump*fade+joy*(hatOn?.44:1)*(.105*hop(.54,.255)+.066*hop(1.07,.216))
    const squat=action==='joy'&&!reduced?window(0,.19,.22,.33)+window(.72,.81,.84,.92)+window(1.21,1.3,1.32,1.46):0
    const twinkle=reduced?0:(clock+2.3)%7.7
    const blink=Math.max(0,1-Math.abs(twinkle-4)/.104,1-Math.abs(twinkle-.82)/.094)
    const on=action==='gift_hat'&&hatOn&&!reduced?ramp(t,.14,.53):
      action==='hat_off'&&!hatOn&&!reduced?1-ramp(t,.06,.56):Number(hatOn)
    const lift=action==='gift_hat'&&!reduced?1-ramp(t,0,.72):action==='hat_off'&&!reduced?ramp(t,0,.6):0
    const snack=action==='gift_onigiri'&&!reduced?1-.33*ramp(t,1.21,1.42)-.67*ramp(t,1.72,2.02):1
    const holdingPose=!taking&&(!!hand||reading)
    const closeGrip=holdingPose&&hand!=='reading'&&!reading
    const hugFront=holdingPose?.95:listen+hug+.42*sad
    // 離地の高さを足と胴で共有し、着地時だけ少し沈ませる。
    body.position.y=jump
    for(const foot of feet)foot.position.y=jump
    const sink=.06*squat+.048*pout+.039*sad+.06*sitting
    body.scale.set(1-.004*breathe+.55*sink,1+.009*breathe-.021*listen+.013*delight-sink,1-.003*breathe+.4*sink)
    body.rotation.set(.02*hug-.018*delight+.034*sad,
      .012*breathe+.016*listen+.082*shake-.053*sad+.067*sway,
      .006*breathe+.012*reply-.018*shake+.025*sad+.041*sway)
    head.rotation.set(.14*reading+.038*listen+.088*reply+.032*bite-.021*delight+.14*sad,
      .032+(reduced?0:reading*.091*Math.sin(clock*1.96))+.021*greeting+.018*breathe+.05*shake,.023+.16*greeting+.315*listen+.10*present+.032*delight-.041*pout-.093*sad+.12*sway,'ZXY')
    const wink=play>.5
    scale(eyes,delight>.55?0:1)
    if(delight<=.55)eyes.scale.y=Math.max(.001,(1-delight)*(1-.96*blink*(1-pout-sad-play))*(1-.42*pout+.1*sad))
    scale(right,wink?0:1)
    scale(happy,delight>.55||wink?1:0)
    scale(smileL,wink?0:1)
    beak.scale.set(1-.24*pout-.15*sad,1+.26*joy+.14*pout+.18*play,1+.22*pout)
    scale(tear,action==='lonely'||(action==='reunion'&&reduced)?0:sad*ramp(t,.36,.85))
    tear.position.y=.05-.046*ramp(t,.75,1.8)
    for(const [i,arm] of wings.entries()){
      const side=i===0?-1:1
      scale(brows[i],pout+sad)
      brows[i].rotation.set(-.39,side*.37,side*(.48*pout-.52*sad),'YXZ')
      const wave=side===1?greeting*(1-.069*Math.cos(10*t)):0
      const flap=joy*(reduced?1:.87+.13*Math.sin(12*t+1))+play*(.56+side*.412*Math.sin(8*t+.65))
      const raised=holdingPose?0:wave+flap+present
      const reach=holdingPose?(closeGrip?3.85:3.58):2.61+1.46*hugFront-.125*side*listen+.65*bite-2.04*raised-.42*pout
      const spread=Math.max(0,Math.sin(reach)-.62)
      arm.position.set(side*(.32-.032*hugFront-.046*listen+.008*raised-.075*spread),
        .477-.023*raised+(.048*side-.048)*listen-.017*hug+.049*bite,.153+.126*hugFront+.029*raised+.019*bite)
      // 襟の厚みと手に取る物の幅に応じて、肩と羽先を前へ出す。
      if(shirt)arm.position.z+=.037+.054*listen+.011*hug
      if(holdingPose)arm.position.set(side*(closeGrip?.245:.29),closeGrip?.429:.453,closeGrip?.374:.351)
      arm.rotation.set(holdingPose?.86:.37+.284*hugFront+.083*hug+.04*bite,.02*side,-side*reach,'ZXY')
    }
    if(fade)joints.forEach((node,i)=>{
      node.position.lerp(previous[i].at,fade)
      node.quaternion.slerp(previous[i].angle,fade)
    })
    belly.morphTargetInfluences![0]=head.rotation.z*2.25
    scale(hat,on)
    hat.position.y=.119*lift
    hat.rotation.z=.085*lift-.025
    grip.position.set(0,.315+.199*bite-.073*(1-hug),.522-.04*bite+.033*(1-hug))
    if(holdingPose)grip.position.set(0,.255+.004*reading,.537)
    grip.rotation.z=-.025*hug
    scale(flower,action==='gift_flower'?hug:0)
    scale(rice,action==='gift_onigiri'?hug*snack:0)
  }
}
