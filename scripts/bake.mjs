import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { build } from 'esbuild'
import {makeAd} from './ad.mjs'
import { chromium } from 'playwright'

export async function fingerprint(){
  const hash=createHash('sha256')
  for (const name of [...(await readdir('art')).sort().map(f=>'art/'+f),'src/studio.ts','src/catalog.ts','src/clothes.ts','src/plush.ts','src/pose.ts','src/mark.svg','scripts/bake.mjs','scripts/ad.mjs','package-lock.json']){
    hash.update(await readFile(name))
  }
  return hash.digest('hex').slice(0,12)
}

export async function generate(){
  const version=await fingerprint()
  const js=await build({entryPoints:['art/bake.ts'],bundle:true,format:'iife',globalName:'Art',write:false})
  const browser=await chromium.launch({args:['--enable-unsafe-swiftshader']})
  try{
    const page=await browser.newPage()
    const errors=[]
    page.on('console',m=>{if(m.type()==='error') errors.push(m.text())})
    await page.addScriptTag({content:js.outputFiles[0].text})
    const files=await page.evaluate(()=>Art.bake())
    if(errors.length) throw Error(errors.join('\n'))
    await mkdir('.generated',{recursive:true})
    for(const [name,encoded] of Object.entries(files)){
      const data=Buffer.from(encoded,'base64')
      if (data.length<300) throw Error('Empty asset '+name)
      await writeFile('.generated/'+name,data)
      console.log(name,data.length)
    }
    await makeAd(page)
    await writeFile('.generated/version',version)
  }finally{
    await browser.close()
  }
  return version
}
if(import.meta.main) await generate()
