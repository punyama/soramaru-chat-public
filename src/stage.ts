import { lengths, type Emotion, type Motion, type Reaction } from './pose.ts'
import {wardrobe,type Look} from './catalog.ts'
import type { Action } from './state.ts'
import type { studio } from './studio.ts'

const moves:Record<Action, Motion>={straw_hat:'gift_hat',hat_off:'hat_off',flower:'gift_flower',onigiri:'gift_onigiri'}
type Studio=Awaited<ReturnType<typeof studio>>
type Prop='idle'|'flower'|'onigiri'|Reaction
const sceneLabel={
  idle:'',flower:'お花を持った',onigiri:'おにぎりを持った',
  joy:'よろこぶ',pout:'ぷんぷん顔の',sad:'しょんぼりした',play:'ウインクする'
}

export class Stage {
  private root:HTMLElement
  private canvas:HTMLCanvasElement
  private still:HTMLImageElement
  private pictures=new Map<string,HTMLImageElement>()
  private current?:Studio
  private motion:Motion='idle'
  private mood:Emotion='gentle'
  private hat=false
  private started=0
  private last=0
  private clock=0
  private handle=0
  private reduced=matchMedia('(prefers-reduced-motion: reduce)')
  low=false
  quiet=false
  private get stillMotion(){return this.quiet||this.reduced.matches}
  private observer:ResizeObserver
  private generation=0
  private dpr=Math.min(2,devicePixelRatio)
  private slow=0
  private budget=0
  private assets:string
  private requested:Look={}
  private rest:Motion='idle'
  private outfitId=0
  private applied=''
  onReady=()=>{}

  constructor(root:HTMLElement){
    this.root=root
    try{
      this.low=localStorage.getItem('soramaru/light')==='1'
      this.quiet=localStorage.getItem('soramaru/quiet')==='1'
    }catch{}
    this.preferences()
    this.assets=document.body.dataset.assets!
    this.canvas=root.querySelector('canvas')!
    this.still=root.querySelector('img')!
    this.observer=new ResizeObserver(this.resize)
    this.observer.observe(root)
    this.reduced.addEventListener('change',this.restart)
    document.addEventListener('visibilitychange',this.restart)
    this.canvas.addEventListener('webglcontextlost',this.lost)
    this.canvas.addEventListener('webglcontextrestored',this.load)
    for(const side of ['plain','hat']) for(const prop of ['idle','flower','onigiri']){
      const name=side+'-'+prop
      const img=name==='plain-idle'?this.still:new Image()
      img.addEventListener('load',()=>this.onReady())
      img.addEventListener('error',()=>this.onReady())
      if(img!==this.still) img.src=this.assets+name+'.webp'
      this.pictures.set(name,img)
    }
  }

  preferences(key?:'low'|'quiet'){
    if(key){
      this[key]=!this[key]
      try{localStorage.setItem('soramaru/'+(key==='low'?'light':'quiet'),this[key]?'1':'0')}catch{}
    }
    document.body.toggleAttribute('data-quiet',this.quiet)
    this.root.toggleAttribute('data-light',this.low)
    this.dpr=Math.min(this.low?1:2,devicePixelRatio)
    this.budget=this.slow=0
    if(this.current)this.current.detail.value=this.low?0:1
    this.resize()
  }

  load=async()=>{
    const mine=++this.generation
    let next:Studio|undefined
    try{
      const [{studio},data]=await Promise.all([
        import('./studio.ts'),
        fetch(this.assets+'friend.glb',{signal:AbortSignal.timeout(12000)}).then(r=>{
          if(!r.ok)throw Error('Model missing')
          return r.arrayBuffer()
        })
      ])
      if(mine!==this.generation)return
      next=await studio(this.canvas,data)
      if(mine!==this.generation){next.dispose();return}
      this.current=next
      if(this.low)next.detail.value=0
      if(!this.started&&!this.stillMotion){
        this.motion='greeting'
        this.started=performance.now()
        this.describe()
      }
      this.resize()
      if(!this.current||this.current.renderer.getContext().isContextLost())throw Error('Render failed')
      this.root.dataset.display='ready'
      this.applied=''
      void this.apply()
      performance.mark('scene-ready')
      this.onReady()
    }catch{
      if(mine===this.generation) this.fallback()
    }
  }

  private lost=(event:Event)=>{
    event.preventDefault()
    this.fallback()
  }

  private fallback(){
    this.generation++
    cancelAnimationFrame(this.handle)
    this.current?.dispose()
    this.current=undefined
    this.root.dataset.display='fallback'
    this.describe()
    this.onReady()
  }

  private resize=()=>{
    if(!this.current)return
    const size=Math.max(1,Math.round(this.canvas.getBoundingClientRect().width*this.dpr))
    if(this.canvas.width!==size)this.current.resize(size)
    this.restart()
  }

  private restart=()=>{
    cancelAnimationFrame(this.handle)
    this.last=0
    if(!document.hidden&&this.current) this.frame(performance.now())
  }

  private frame=(ms:number)=>{
    const view=this.current
    if(!view||document.hidden) return
    if(this.last&&ms-this.last<(this.low?48:14)){
      this.handle=requestAnimationFrame(this.frame)
      return
    }
    try {
      const step=this.last?ms-this.last:0
      this.clock+=Math.min(.048,step/1000)
      this.last=ms
      const age=(ms-this.started)/1000
      if(this.motion==='greeting'&&(age>=lengths.greeting||this.stillMotion)){
        this.motion='idle'
        this.describe()
      }
      const movement=this.motion==='idle'?this.rest:this.motion
      view.pose(movement,this.hat,age,this.clock,this.stillMotion,this.mood)
      view.draw()
      if(this.stillMotion) return
      this.slow=!this.low&&step>25?this.slow+2:Math.max(0,this.slow-1)
      if(this.slow>16&&this.budget<7) {
        this.slow=0
        this.budget++
        if(this.budget===1)view.detail.value=0
        const floor=Math.min(1,360/this.canvas.getBoundingClientRect().width)
        // 高負荷が続くときだけ画素数を半減し、贈呈中の再割り当てを減らす。
        this.dpr=Math.max(floor,this.dpr*Math.SQRT1_2)
        this.resize()
        return
      }
      this.handle=requestAnimationFrame(this.frame)
    }catch{this.fallback()}
  }

  private target(hat:boolean,prop:Prop){
    return this.pictures.get((hat?'hat-':'plain-')+prop)!
  }

  private describe(){
    const prop=this.motion==='gift_flower'?'flower':this.motion==='gift_onigiri'?'onigiri':
      this.motion==='greeting'||this.motion==='listen'||this.motion==='reply'||this.motion==='gift_hat'||this.motion==='hat_off'||this.motion==='reading'||this.motion==='sit'||this.motion==='lonely'||this.motion==='reunion'?'idle':this.motion
    // 3Dが使えない場合だけ、その時の表情を取得。遅着しても現在の姿を優先する。
    const name=(this.hat?'hat-':'plain-')+prop
    let image=this.pictures.get(name)
    if(!image&&!this.current){
      image=new Image()
      this.pictures.set(name,image)
      image.onload=()=>this.describe()
      image.onerror=()=>this.pictures.delete(name)
      image.src=this.assets+name+'.webp'
    }
    if(!image||!image.naturalWidth)image=this.target(this.hat,'idle')
    const label=(this.hat?'麦わら帽子をかぶった':'')+sceneLabel[prop]+'子ペンギンのそらまる'
    const extra=this.current?Object.values(this.requested).filter(k=>k!=='straw_hat').map(k=>wardrobe[k]?.name??'読書中'):[]
    this.root.setAttribute('aria-label',[label,...extra].join('、'))
    this.root.dataset.hat=this.hat?'straw_hat':'none'
    this.root.dataset.motion=this.motion==='idle'?this.rest:this.motion
    if(image!==this.still){
      image.alt=''
      this.still.replaceWith(image)
      this.still=image
    }
  }

  dress(look:Look,rest:Motion='idle'){
    this.rest=rest
    this.requested=rest==='reading'?{...look,hand:'reading'}:{...look}
    this.restore(look.head==='straw_hat')
    this.restart()
    return this.apply()
  }

  private async apply(){
    const view=this.current
    if(!view)return false
    const key=JSON.stringify(this.requested)
    if(this.applied===key)return true
    this.applied=''
    const id=++this.outfitId
    const load=async(item:string)=>{
      const res=await fetch(this.assets+'wear-'+item+'.glb',{signal:AbortSignal.timeout(8000)})
      if(!res.ok)throw Error('Clothes unavailable')
      return res.arrayBuffer()
    }
    try{
      const done=await view.wear.change(this.requested,load)
      if(!done||id!==this.outfitId||this.current!==view)return false
      this.applied=key
      this.root.dataset.outfit=Object.values(this.requested).join(' ')
      delete this.root.dataset.dressError
      this.describe();this.restart();this.onReady()
      return true
    }catch{
      if(id===this.outfitId&&this.current===view){
        await view.wear.change({},load)
        this.applied='';this.root.dataset.outfit=''
        this.root.dataset.dressError='true'
        this.restart();this.onReady()
      }
      return false
    }
  }

  missing(){
    return [...this.pictures.values()].some(img=>img.complete&&!img.naturalWidth)
  }

  retryImages(){
    if(this.current)return
    for(const img of this.pictures.values())if(img.complete&&!img.naturalWidth)img.setAttribute('src',img.src)
  }

  available(action:Action){
    if(this.current)return true
    const img=this.target(action==='straw_hat'||(this.hat&&action!=='hat_off'),action==='flower'||action==='onigiri'?action:'idle')
    return img.complete&&img.naturalWidth>0
  }

  play(motion:Motion,hat=this.hat,mood:Emotion='gentle'){
    this.motion=motion
    this.mood=mood
    this.started=performance.now()
    this.hat=hat
    this.describe()
    this.restart()
  }

  present(action:Action) {
    if(!this.available(action))throw Error('Missing image')
    const move=moves[action]
    this.play(move,action==='straw_hat'||(this.hat&&action!=='hat_off'))
    if(!this.current&&(!this.still.complete||!this.still.naturalWidth))throw Error('No presentation')
    return (this.stillMotion?Math.min(1.45,lengths[move]):lengths[move])*1000
  }

  restore(hat:boolean){
    if(hat!==this.hat) this.play('idle',hat)
    else this.describe()
  }

  close(){
    this.generation++
    this.observer.disconnect()
    document.removeEventListener('visibilitychange',this.restart)
    this.reduced.removeEventListener('change',this.restart)
    this.canvas.removeEventListener('webglcontextlost',this.lost)
    this.canvas.removeEventListener('webglcontextrestored',this.load)
    cancelAnimationFrame(this.handle)
    this.current?.dispose()
  }
}
