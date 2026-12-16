import {cp,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import './build.mjs'

// 配信対象のアセットだけをWorker用に複製する。PCの配信ディレクトリは維持する。
const site='.sites-runtime/deploy',out=site+'/dist'
await rm(site,{recursive:true,force:true})
await mkdir(out,{recursive:true})
const file='.openai/hosting.json'
const config=await readFile(file,'utf8').catch(error=>{
  if(error.code==='ENOENT')return null
  throw error
})
if(config!==null){
  let manifest
  try{manifest=JSON.parse(config)}catch{throw Error('配信設定のJSONを確認してください')}
  assert.ok(typeof manifest?.project_id==='string'&&manifest.project_id.trim()&&manifest.d1==='DB'&&!manifest.static&&!manifest.r2,
    '配信先のプロジェクトIDとDB設定を確認してください')
  for(const root of [site,out]){
    await mkdir(root+'/.openai')
    await writeFile(root+'/'+file,JSON.stringify({project_id:manifest.project_id,d1:'DB',r2:null}))
  }
}
await cp('drizzle',site+'/drizzle',{recursive:true})
await cp('dist',out+'/client',{recursive:true})
const index=out+'/client/index.html'
const html=(await readFile(index,'utf8')).replace('<body ','<body data-life="on" ')
assert.match(html,/data-life="on".*data-engine="browser"/)
await writeFile(index,html)
const {metafile}=await build({entryPoints:['server/worker.ts'],bundle:true,format:'esm',target:'es2022',
  minify:true,metafile:true,platform:'browser',outfile:out+'/server/index.js',define:{ROOM_HTML:JSON.stringify(html)}})
for(const key of Object.keys(metafile.inputs))assert.doesNotMatch(key,/server\/(?:mock-payment|main|model|sqlite)\.ts|node_modules\/(?:stripe|miniflare)\//)
console.log(config===null?'配信設定なしでローカル検証用に構築しました':'配信用のWorker、画面、D1定義を準備しました',site)
