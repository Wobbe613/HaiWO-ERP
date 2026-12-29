import fs from 'node:fs'
import {join} from 'node:path'
import {unpack} from './move.mjs'
import {DatabaseSync} from 'node:sqlite'
const state=process.env.HAIWO_STATE||'/workspaces/.haiwo-erp'
const pending=join(state,'pending')
const keyFile=join(state,'shop.key')
process.env.HAIWO_KEY_FILE=keyFile
process.umask(0o077)
if(process.env.CODESPACES!=='true'||!fs.existsSync(keyFile))throw Error('请在已运行海沃 ERP 的原 Codespace 操作')
if(fs.existsSync(pending))throw Error('有待切换数据，请先重启原 Codespace')
const stage=fs.mkdtempSync(join(state,'incoming-'))
try{
  const code=fs.readFileSync(0,'utf8').trim()
  if(!/^[\w-]{43}$/.test(code))throw Error('迁移码格式错误')
  unpack('transfer.haiwo',Buffer.from(code,'base64url'),stage)
  const db=new DatabaseSync(join(state,'data','local-inventory.db'),{readOnly:true})
  try{
    for(const t of ['local_shop_registry','local_inventory','local_balances','ym_stores']){
      if(db.prepare("select 1 from sqlite_master where type='table' and name=?").get(t))
        console.log('现有云端',t,db.prepare('select count(*) n from '+t).get().n)
    }
  } finally{ db.close() }
  const tty=fs.openSync('/dev/tty','r')
  console.log('下次启动将备份云端原数据并切换到导入数据，不合并。确认请输入 YES：')
  const answerBuffer=Buffer.alloc(64)
  const answer=answerBuffer.toString('utf8',0,fs.readSync(tty,answerBuffer))
  fs.closeSync(tty)
  if(answer.trim()!=='YES')throw Error('已取消')
  fs.renameSync(stage,pending)
  console.log('已准备好，请停止并重新打开同一个 Codespace。请勿删除实例。')
}catch(e){
  fs.rmSync(stage,{recursive:true,force:true})
  console.error('未切换数据，请检查迁移码、文件和可用空间。',e.code||e.message)
  process.exitCode=1
}
