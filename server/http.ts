import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname,join } from 'node:path'
import {api,type Runtime} from './service.ts'
import {identityPage} from './identity.ts'
import { chat } from './chat.ts'

const types:Record<string,string>={
  '.webmanifest':'application/manifest+json','.png':'image/png','.js':'text/javascript','.css':'text/css','.webp':'image/webp','.svg':'image/svg+xml',
  '.glb':'model/gltf-binary','.woff2':'font/woff2','.txt':'text/plain; charset=utf-8'
}

export function serve(root:string,endpoint?:ReturnType<typeof chat>,runtime?:Runtime){
  return createServer({requestTimeout:10000,headersTimeout:8000},async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Frame-Options','DENY')
    res.setHeader('Cache-Control','no-store')
    const host=req.headers.host,port=req.socket.localPort
    const url=req.url?.split('?')[0]??''
    if(host!=='127.0.0.1:'+port&&host!=='localhost:'+port){res.writeHead(403).end();return}
    try{
      if(runtime&&url.startsWith('/api/')&&url!=='/api/chat'){
        const chunks:Buffer[]=[],max=url==='/api/payments/webhook'?256*1024:16*1024
        let size=0
        for await(const chunk of req.iterator({destroyOnReturn:false})){
          if((size+=chunk.length)>max){res.writeHead(413).end();return}
          chunks.push(chunk)
        }
        const headers=new Headers()
        for(const [key,value] of Object.entries(req.headers))if(typeof value==='string')headers.set(key,value)
        const media=async(file:string)=>new Response(await readFile(join(root,file)))
        const reply=await api({...runtime,media},new Request('http://'+host+url,{method:req.method,headers,
          body:req.method==='GET'||req.method==='HEAD'?undefined:new Uint8Array(Buffer.concat(chunks))}))
        res.writeHead(reply.status,Object.fromEntries(reply.headers))
        res.end(new Uint8Array(await reply.arrayBuffer()))
        return
      }
      if(url==='/api/chat'&&endpoint) {await endpoint(req,res);return}
      if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405).end();return}
      if(url==='/'){
        let page=await readFile(join(root,'index.html'),'utf8')
        if(runtime)page=identityPage(page.replace('<body ','<body data-life="on" '),runtime.identity)
        res.setHeader('Content-Type','text/html; charset=utf-8')
        res.end(endpoint?page.replace('data-engine="browser"','data-engine="server"'):page)
        return
      }
      const type=types[extname(url)]
      if(!type||!/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.[a-z0-9]+$/.test(url)){
        res.writeHead(404).end()
        return
      }
      const file=await readFile(join(root,url))
      res.writeHead(200,{'Content-Type':type,'Content-Length':file.length,'Cache-Control':'public, max-age=0, must-revalidate'})
      res.end(file)
    }catch(e){
      const missing=(e as NodeJS.ErrnoException)?.code==='ENOENT'
      if(!missing) console.error('ERROR HTTP handler')
      if(!res.headersSent) res.writeHead(missing?404:500)
      res.end()
    }
  })
}
