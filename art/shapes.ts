import * as T from 'three'

export type Point = [number, number, number]
type Ring = [height: number, width: number, depth: number, front?: number, side?: number]
export const pi = Math.PI

export function group(parent: T.Object3D, name: string, at: Point = [0, 0, 0]) {
  const g = new T.Group()
  g.name = name
  g.position.set(...at)
  parent.add(g)
  return g
}

export function material(name: string, color: string, map: T.Texture | null = null) {
  const m = new T.MeshStandardMaterial({ color, map, roughness: 0.97, metalness: 0 })
  m.name = name
  return m
}

export function mesh(parent: T.Object3D, name: string, geometry: T.BufferGeometry, mat: T.Material, at: Point = [0,0,0]) {
  const m = new T.Mesh(geometry, mat)
  m.name = name
  m.position.set(...at)
  parent.add(m)
  return m
}

// 各断面の幅・奥行き・中心を個別に補間し、縫い目の両端を同じ法線にそろえる。
export function surface(uCount: number, vCount: number, point: (u:number,v:number) => Point, mapHeight = false) {
  const positions: number[] = [], uv: number[] = [], indices: number[] = []
  const stride = uCount + 1
  for (let j=0; j<=vCount; j++) {
    for (let i=0; i<=uCount; i++) {
      const u = i/uCount, v = j/vCount, p = point(u,v)
      positions.push(...p)
      uv.push(u, mapHeight ? p[1] : v)
      if (i && j) {
        const a = (j-1)*stride+i-1
        indices.push(a, a+1, a+stride, a+stride, a+1, a+stride+1)
      }
    }
  }
  const geo = new T.BufferGeometry()
  geo.setIndex(indices)
  geo.setAttribute('position', new T.Float32BufferAttribute(positions,3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv,2))
  geo.computeVertexNormals()
  const n = geo.getAttribute('normal')
  for (let j=0; j<=vCount; j++) {
    const a = j*stride, b = a+uCount
    const v = new T.Vector3().fromBufferAttribute(n,a).add(new T.Vector3().fromBufferAttribute(n,b)).normalize()
    for (const index of [a,b]) n.setXYZ(index, v.x,v.y,v.z)
  }
  return geo
}

export function form(rings: Ring[], segments = 32, mapHeight = false) {
  const radii = new T.CatmullRomCurve3(rings.map(([y,w,d])=>new T.Vector3(w,y,d)),false,'catmullrom',0.4)
  const centers = new T.CatmullRomCurve3(rings.map(([y,,,z=0,x=0])=>new T.Vector3(x,y,z)),false,'catmullrom',0.4)
  return surface(segments, (rings.length-1)*2, (u,v)=>{
    const a = (u-.5)*2*pi, {x,y,z} = radii.getPoint(v), c = centers.getPoint(v)
    return [c.x + Math.sin(a)*Math.max(x,.0001), y, c.z + Math.cos(a)*Math.max(z,.0001)]
  },mapHeight)
}

export function ellipsoid(parent: T.Object3D, name: string, at: Point, radius: Point, m: T.Material, n=16) {
  const g = new T.SphereGeometry(1,n,Math.ceil(n*.65))
  g.scale(...radius)
  return mesh(parent, name, g, m, at)
}

export function cord(parent:T.Object3D, name:string, points:Point[], width:number, mat:T.Material, n=12) {
  const curve = new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)))
  return mesh(parent,name,new T.TubeGeometry(curve,n,width,7,false),mat)
}

export function painted(w:number,h:number, paint:(c:CanvasRenderingContext2D)=>void) {
  const canvas = document.createElement('canvas')
  canvas.width=w
  canvas.height=h
  paint(canvas.getContext('2d')!)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  return map
}
