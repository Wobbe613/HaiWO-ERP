import {pack} from './move.mjs'
import {join} from 'node:path'
import fs from 'node:fs'
process.env.HAIWO_ENV_FILE=join(process.cwd(),'server','.env')
const {config}=await import('../server/src/config.js')
const defaults={}
if(config.wb.token)defaults.wb={token:config.wb.token}
if(config.ozon.apiKey)defaults.ozon={clientId:config.ozon.clientId,apiKey:config.ozon.apiKey}
try{
  if(fs.existsSync('transfer.haiwo'))throw Error('已有 transfer.haiwo，请先移走旧文件。')
  const key=await pack(join('server','data'),'transfer.haiwo',defaults)
  console.log('导出完成。只上传 transfer.haiwo 到自己的 Codespace。')
  console.log('请私下保存以下迁移码，不要截图、发到聊天或与文件一起上传：')
  console.log(key.toString('base64url'))
}catch(e){
  console.error('导出未完成，请确认使用原 Windows 用户，关闭 ERP，检查磁盘空间和数据库。',e.code||e.message)
  process.exitCode=1
}
