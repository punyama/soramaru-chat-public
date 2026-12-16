import {spawnSync} from 'node:child_process'
import {rules} from '../src/rules.ts'

// 自作リグの同じポーズを短い無音動画2本にし、配信時には再エンコードしない。
export async function makeAd(page){
  const fps=15,count=rules.economy.adDuration*fps/2
  for(const part of [0,1]){
    const frames=await page.evaluate(({part,count})=>Art.film(part,count),{part,count})
    const input=Buffer.concat(frames.map(s=>Buffer.from(s,'base64')))
    const prefix='.generated/ad-'+part
    const result=spawnSync('ffmpeg',['-nostdin','-loglevel','error','-y','-threads','2','-f','image2pipe',
      '-framerate',String(fps),'-vcodec','png','-i','pipe:0','-pix_fmt','yuv420p','-threads','2','-c:v','libx264',
      '-preset','fast','-crf','20','-movflags','+faststart',prefix+'.mp4','-pix_fmt','yuv420p','-threads','2','-c:v','libvpx-vp9',
      '-speed','5','-crf','30','-b:v','0',prefix+'.webm'],{input,timeout:90_000})
    if(result.error||result.status!==0)throw Error('デモ動画を作成できません。ffmpegとエンコーダーを確認してください。'+(result.error?.message??result.stderr.toString().slice(0,150)))
  }
}
