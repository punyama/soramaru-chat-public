import {readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {isAbsolute,join,normalize} from 'node:path'

// WSLでドライブが外れたときに、同じ名前の空のDBを作らない。
export function chatHome(path=process.env.CHAT_HOME??join(homedir(),'.local/share/soramaru-chat-public')){
  if(!isAbsolute(path))throw Error('DATA_DIRECTORY_UNAVAILABLE')
  const home=normalize(path)
  const drive=home.match(/^\/mnt\/[a-z](?=\/|$)/)?.[0]
  if(drive&&!readFileSync('/proc/mounts','utf8').includes(' '+drive+' '))throw Error('DATA_DIRECTORY_UNAVAILABLE')
  return home
}
