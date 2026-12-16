import { createHash } from 'node:crypto'
import { cp,mkdir,readFile,readdir,rm,writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import {wearableAssets} from '../src/catalog.ts'
import { reactions } from '../src/pose.ts'
import { fingerprint,generate } from './bake.mjs'

const version=await fingerprint()
if((await readFile('.generated/version','utf8').catch(()=>''))!==version) await generate()
await rm('dist',{force:true,recursive:true})
const assets='art-'+version
await mkdir('dist/'+assets,{recursive:true})
// 制作用の原本、比較画像、作業用ファイルは公開しない。
const images=['card-straw_hat','card-flower','card-onigiri']
for(const side of ['plain','hat'])for(const prop of ['idle','flower','onigiri',...reactions])images.push(side+'-'+prop)
for(const key of wearableAssets)images.push('card-'+key)
for(const name of ['friend.glb',...wearableAssets.map(k=>'wear-'+k+'.glb'),...images.map(image=>image+'.webp')])
  await cp('.generated/'+name,'dist/'+assets+'/'+name)
for(const part of [0,1])for(const ext of ['mp4','webm']){
  const name='ad-'+part+'.'+ext
  await cp('.generated/'+name,'dist/'+name)
}
await cp('src/app.webmanifest','dist/app.webmanifest')
for(const name of ['icon-192.png','icon-512.png'])await cp('.generated/'+name,'dist/'+name)
await cp('src/mark.svg','dist/'+assets+'/mark.svg')
const fonts='node_modules/@fontsource/zen-maru-gothic/'
const css=(await readFile(fonts+'700.css','utf8'))
  .replaceAll('./files/','../'+fonts+'files/').replace(/, url\([^)]+\.woff\) format\('woff'\)/g,'')
await writeFile('.generated/fonts.css',css)
const options={
  bundle:true,minify:true,metafile:true,outdir:'dist',target:['safari16.4','chrome113'],
  entryNames:'[name]-[hash]',assetNames:'files/[name]-[hash]',legalComments:'none'
}
const js=await build({...options,entryPoints:['src/app.ts'],format:'esm',splitting:true})
const style=await build({...options,stdin:{contents:'@import "./.generated/fonts.css";@import "./src/ui.css";@import "./src/panels.css";',loader:'css',resolveDir:process.cwd()},loader:{'.webp':'file','.woff2':'file'}})
const entry=(result,ext)=>Object.keys(result.metafile.outputs).find(name=>name.endsWith(ext)&&result.metafile.outputs[name].entryPoint).slice(5)
const html=(await readFile('src/index.html','utf8')).replaceAll('ASSETS',assets)
  .replace('./STYLE','./'+entry(style,'.css')).replace('./SCRIPT','./'+entry(js,'.js'))
await writeFile('dist/index.html',html)
// オフライン用のHTMLには配信時のヘッダー・認証・個人データを埋め込まない。
const paths=(await readdir('dist',{recursive:true})).map(s=>'/'+s.replaceAll('\\','/'))
  .filter(s=>/\.(js|css|webp|glb|svg|png|webmanifest)$/.test(s)).sort()
const trial={id:createHash('sha256').update(html).digest('hex').slice(0,16),paths,
  html:html.replace('<body ','<body data-life="on" data-trial="true" ')}
await writeFile('dist/sw.js','const trial='+JSON.stringify(trial)+'\n'+await readFile('src/sw.js','utf8'))
const license=await Promise.all([
  'node_modules/three/LICENSE',fonts+'LICENSE','docs/licenses/firebase.txt',
  'node_modules/idb/LICENSE','node_modules/tslib/CopyrightNotice.txt','node_modules/tslib/LICENSE.txt',
  'node_modules/@block65/webcrypto-web-push/LICENSE.md','node_modules/uint8array-extras/license'
].map(p=>readFile(p,'utf8')))
await writeFile('dist/licenses.txt',license.join('\n\n'))
console.log('配信物を作成しました',assets)
