import * as T from 'three'

// 毛の位置を固定し、呼吸や首振りのたびに模様がちらつくのを防ぐ。
function randomSource(){
  let state=4321
  return ()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296)
}

function pileMap(tips:boolean){
  const canvas=document.createElement('canvas')
  const size=tips?96:256
  canvas.width=canvas.height=size
  const c=canvas.getContext('2d')!,random=randomSource()
  c.fillStyle=tips?'black':'#808080'
  c.fillRect(0,0,size,size)
  c.lineCap='round'
  for(let i=0;i<(tips?76:12500);i++){
    const width=tips?1.65:i<1600?3.2:i<5500?1.5:.82
    const x=random()*size, y=tips?size:random()*size
    const h=tips?18+random()**1.7*76:width*(3+random()*11)
    const lean=tips?(random()-.5)*27:h*(.42*Math.sin(x*.098+y*.074)+.22*Math.cos(x*.049-y*.098)+(random()-.5)*.96)
    c.lineWidth=width
    c.strokeStyle=tips||random()>.5?'white':'black'
    c.globalAlpha=tips?.4+random()*.57:.13+random()*.45
    c.beginPath()
    c.moveTo(x,y)
    c.quadraticCurveTo(x+lean*.23,y-h*.48,x+lean,y-h)
    if(!tips&&y<h){
      c.moveTo(x,y+size)
      c.quadraticCurveTo(x+lean*.23,y+size-h*.48,x+lean,y+size-h)
    }
    c.stroke()
  }
  const texture=new T.CanvasTexture(canvas)
  if(tips)texture.channel=1
  else texture.wrapS=texture.wrapT=T.RepeatWrapping
  return texture
}

// 面積に応じて各三角形に毛束の根を置く。元のUVと法線で顔の配色・照明・動きに追従する。
function tufts(source:T.BufferGeometry,short:boolean){
  const {position,normal,uv}=source.attributes, indices=source.index!
  const lean=source.morphAttributes.position?.[0],tilted:number[]=[]
  const roots:number[]=[],normals:number[]=[],colors:number[]=[],corners:number[]=[],faces:number[]=[]
  const random=randomSource(), a=new T.Vector3(), b=a.clone(), c=a.clone()
  for(let i=0;i<indices.count;i+=3){
    const x=indices.getX(i),y=indices.getX(i+1),z=indices.getX(i+2)
    a.fromBufferAttribute(position,x)
    b.fromBufferAttribute(position,y).sub(a)
    c.fromBufferAttribute(position,z).sub(a)
    const count=Math.floor(b.cross(c).length()*(short?1200:410)+random())
    for(let j=0;j<count;j++){
      const u=Math.sqrt(random()),v=random()
      const mix=(s:T.BufferAttribute|T.InterleavedBufferAttribute,k:number)=>
        (1-u)*s.getComponent(x,k)+u*(1-v)*s.getComponent(y,k)+u*v*s.getComponent(z,k)
      const start=roots.length/3
      for(let corner=0;corner<4;corner++){
        for(let k=0;k<3;k++){
          roots.push(mix(position,k))
          if(lean)tilted.push(mix(lean,k))
          normals.push(mix(normal,k))
        }
        colors.push(mix(uv,0),mix(uv,1))
        corners.push(corner%2,corner>>1)
      }
      faces.push(start,start+1,start+2,start+2,start+1,start+3)
    }
  }
  const geometry=new T.BufferGeometry()
  geometry.setIndex(faces)
  for(const [name,list,size] of [['position',roots,3],['normal',normals,3],['uv',colors,2],['uv1',corners,2]] as const)
    geometry.setAttribute(name,new T.Float32BufferAttribute(list,size))
  geometry.morphTargetsRelative=source.morphTargetsRelative
  if(lean)geometry.morphAttributes.position=[new T.Float32BufferAttribute(tilted,3)]
  return geometry
}

export function plush(){
  const pile=pileMap(false), tips=pileMap(true), detail={value:1}
  const left=new T.Vector3(),right=new T.Vector3(),shade={value:0}
  const fibers:T.Material[]=[]
  function dress(mesh:T.Mesh,material:T.MeshLambertMaterial,name:string){
    const head=name==='Fleece', belly=name==='Ivory', short=name==='Feet'||name==='Butter'
    const attach=(m:T.MeshLambertMaterial,edge:boolean)=>{
      m.customProgramCacheKey=()=>name+edge
      m.onBeforeCompile=s=>{
        Object.assign(s.uniforms,{pile:{value:pile},detail,shade,left:{value:left},right:{value:right}})
        const vars='varying vec3 point; varying vec3 site;\n'
        s.vertexShader=vars+s.vertexShader.replace('#include <begin_vertex>',`
          #include <begin_vertex>
          point=position;
          ${short?'':`point.x=mix(position.x,(uv.x-.5)*${name==='Wings'?'.65':'2.59'},.55);`}
        `).replace('#include <project_vertex>',`
          site=(modelMatrix * vec4(transformed,1.)).xyz;
          #include <project_vertex>
        `)
        if(edge)s.vertexShader=s.vertexShader.replace('#include <project_vertex>',`
          #include <project_vertex>
          vec3 n=normalize(transformedNormal);
          float f=smoothstep(-.06,.08,n.z)*(1.-smoothstep(.25,.58,n.z));
          float random=fract(dot(position,vec3(457.1,312.7,179.17)));
          float size=${short?'.52':'1.'} * f;
          vec2 axis=vec2(n.y,-n.x);
          mvPosition.xy+=size*(axis*((uv1.x-.5)*.036+(random-.5)*.019*uv1.y) + n.xy*(uv1.y-.25)*(.014+.017*random));
          gl_Position=projectionMatrix*mvPosition;
        `)
        s.fragmentShader=vars+`
          uniform sampler2D pile;
          uniform float detail, shade;
          uniform vec3 left, right;
        `+s.fragmentShader.replace('#include <opaque_fragment>',`
          vec2 st=vec2(point.x/(.82+abs(point.y-${belly?'.49':'0.'})*.72),point.y);
          st.x+=.012*(texture2D(pile,st*.49).g-.5);
          float fur=texture2D(pile,st*vec2(4.6,3.25)).g-.5;
          float wisp=detail>0.?texture2D(pile,st*mat2(8.1,2.8,-3.6,6.2)+.34).g-.5:0.;
          float sheen=pow(1.-clamp(normal.z,0.,1.),1.97);
          float windowLight=clamp(.44-.36*normal.x+.29*normal.y,.08,1.);
          float light=1.;
          ${head||belly?`
            float d=min(distance(site,left),distance(site,right));
            light*=.5+.5*smoothstep(.09,.186,d);
          `:''}
          ${head?`
            light*=1.-shade*.43*smoothstep(.14,.35,point.y);
            light*=.945+.055*smoothstep(.455,.58,site.y);
          `:''}
          ${belly||short?`
            light*=.55+.45*smoothstep(-.018,.17,site.y);
            if(site.y<.003+.014*fur)discard;
          `:''}
          ${name==='Wings'?'light*=.88+.12*smoothstep(-.04,.11,point.y);':''}
          float sun=pow(clamp(-.8*normal.x+.6*normal.y,0.,1.),6.);
          outgoingLight+=(sheen*windowLight*${head?'1.':'.64'}+.54*sun)*vec3(.88,.79,.76);
          outgoingLight*=light*(1.+(fur*.49+wisp*.28)*${head?'(1.66-1.32*diffuseColor.g)':'.66'});
          ${(belly||name==='Wings')&&!edge?'gl_FragDepth=gl_FragCoord.z+.0027*fur;':''}
          #include <opaque_fragment>
        `)
        if(head)s.fragmentShader=s.fragmentShader.replace('#include <map_fragment>',`
          vec2 fiber=vec2(texture2D(pile,vMapUv*vec2(17.,5.)).g,texture2D(pile,vMapUv*vec2(34.,7.3)).g)-.5;
          float cheek=smoothstep(.018,.039,distance(abs(vMapUv-vec2(.5,.607)),vec2(.096,0.)));
          diffuseColor*=texture2D(map,vMapUv+fiber*vec2(.0036,.012)*cheek);
          diffuseColor.rgb*=mix(vec3(1.),vec3(.94,.89,.89),smoothstep(.45,.82,diffuseColor.g)*(1.-smoothstep(.45,.57,site.y)));
        `)
      }
    }
    attach(material,false)
    const rim=new T.MeshLambertMaterial({color:material.color,map:material.map,alphaMap:tips,opacity:.69,transparent:true,depthWrite:false})
    attach(rim,true)
    fibers.push(rim)
    const fuzz=new T.Mesh(tufts(mesh.geometry,short),rim)
    fuzz.morphTargetInfluences=mesh.morphTargetInfluences
    mesh.add(fuzz)
  }
  const dispose=()=>{
    pile.dispose()
    tips.dispose()
    for(const m of fibers)m.dispose()
  }
  return {dress,detail,shade,left,right,dispose}
}
