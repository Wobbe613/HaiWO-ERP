import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {DatabaseSync, backup} from 'node:sqlite'
import {randomBytes, createCipheriv, createDecipheriv} from 'node:crypto'
import {gzipSync, gunzipSync} from 'node:zlib'
import {createRegistry, unprotect} from '../server/src/shop-registry.js'
import {seal, open} from '../server/src/codespace.js'

const {join}=path
const inventory='local-inventory.db'
const valid=/^(erp\.db|local-inventory\.db|wb-thumbnails\.sqlite|shops\/[\w-]+\/erp\.db)$/
const chunk=1024*1024
function check(ok,message='文件不完整或格式错误'){ if(!ok) throw Error(message) }
function inspect(file,write=false){
  const db=new DatabaseSync(file,{readOnly:!write})
  try{
    db.exec('PRAGMA trusted_schema=OFF')
    check(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok','数据库校验失败')
    check(db.prepare("select count(*) n from sqlite_master where type='table'").get().n>0)
    const summary={}
    for(const t of ['orders','sales','finance','products','purchase_orders','local_inventory','local_balances','local_shop_registry','ym_stores']){
      if(has(db,t)) summary[t]=db.prepare('select count(*) n from '+t).get().n
    }
    console.log(path.basename(file),summary)
    if(write) return db
  } finally { if(!write) db.close() }
}
function has(db,t){return !!db.prepare("select 1 from sqlite_master where type='table' and name=?").get(t)}
const fields=[['local_shop_registry','secret_blob'],['ym_stores','secret']]
function credentials(file,decode){
  const db=new DatabaseSync(file,{readOnly:true})
  try{
    const rows=[]
    for(const [table,col] of fields) if(has(db,table)){
      for(const r of db.prepare('select id,'+col+' blob from '+table+' where '+col+' is not null').all()){
        if(r.blob) rows.push([table,r.id,decode(r.blob)])
      }
    }
    return rows
  } finally { db.close() }
}
function writeAll(fd,b){
  let n=0
  while(n<b.length)n+=fs.writeSync(fd,b,n,b.length-n)
}
function read(fd,n){
  const buf=Buffer.alloc(n)
  for(let i=0;i<n;){
    const count=fs.readSync(fd,buf,i,n-i,null)
    check(count>0)
    i+=count
  }
  return buf
}
// Each compressed block is authenticated, including its position and final marker.
function frame(key,index,buf,decode=false){
  const nonce=Buffer.alloc(12)
  nonce.writeUInt32BE(index,8)
  if(!decode){
    const cipher=createCipheriv('aes-256-gcm',key,nonce)
    const data=Buffer.concat([cipher.update(gzipSync(buf)),cipher.final(),cipher.getAuthTag()])
    const size=Buffer.alloc(4)
    size.writeUInt32BE(data.length)
    return Buffer.concat([size,data])
  }
  const cipher=createDecipheriv('aes-256-gcm',key,nonce)
  cipher.setAuthTag(buf.subarray(-16))
  return gunzipSync(Buffer.concat([cipher.update(buf.subarray(0,-16)),cipher.final()]),{maxOutputLength:chunk})
}

export async function pack(src,out,defaults,decode=unprotect){
  const files=['erp.db',inventory]
  check(files.every(f=>fs.existsSync(join(src,f))),'请放在原 ERP 的 start.bat 旁，检查 server/data 下两个主数据库是否存在')
  if(fs.existsSync(join(src,'wb-thumbnails.sqlite'))) files.push('wb-thumbnails.sqlite')
  if(fs.existsSync(join(src,'shops'))) for(const id of fs.readdirSync(join(src,'shops'))){
    const name='shops/'+id+'/erp.db'
    if(fs.existsSync(join(src,name))){check(valid.test(name)); files.push(name)}
  }
  const tmp=fs.mkdtempSync(join(os.tmpdir(),'hw-snapshot-'))
  const key=randomBytes(32)
  let fd,index=0
  const put=b=>{check(b.length<=chunk);writeAll(fd,frame(key,index++,b))}
  const json=o=>put(Buffer.from(JSON.stringify(o)))
  try{
    fd=fs.openSync(out,'wx',0o600)
    for(const f of files){
      const db=new DatabaseSync(join(src,f),{readOnly:true})
      const copy=join(tmp,'snapshot.db')
      try{await backup(db,copy,{rate:512})}finally{db.close()}
      inspect(copy)
      if(f===inventory)json({credentials:credentials(copy,decode),defaults})
      const size=fs.statSync(copy).size
      json({file:f,size})
      const input=fs.openSync(copy,'r')
      try{for(let left=size;left>0;left-=chunk)put(read(input,Math.min(left,chunk)))}
      finally{fs.closeSync(input)}
      for(const suffix of ['','-shm','-wal'])fs.rmSync(copy+suffix,{force:true})
    }
    json({end:true})
    fs.fsyncSync(fd)
    return key
  }catch(e){
    if(fd!==undefined){fs.closeSync(fd);fd=undefined;fs.rmSync(out,{force:true})}
    throw e
  }finally{
    if(fd!==undefined)fs.closeSync(fd)
    fs.rmSync(tmp,{recursive:true,force:true})
  }
}

export function unpack(input,key,stage){
  const fd=fs.openSync(input,'r')
  let index=0,meta
  const get=()=>{
    const size=read(fd,4).readUInt32BE()
    check(size>16 && size<chunk*2)
    return frame(key,index++,read(fd,size),true)
  }
  const seen=new Set()
  try{
    while(true){
      const obj=JSON.parse(get())
      if(obj.end)break
      if(obj.credentials){check(!meta);meta=obj;continue}
      const {file,size}=obj
      check(valid.test(file)&&!seen.has(file)&&Number.isSafeInteger(size)&&size>0)
      seen.add(file)
      const dest=join(stage,file)
      fs.mkdirSync(path.dirname(dest),{recursive:true})
      const output=fs.openSync(dest,'wx',0o600)
      try{for(let left=size;left>0;left-=chunk){
        const b=get()
        check(b.length===Math.min(left,chunk))
        writeAll(output,b)
      }}finally{fs.closeSync(output)}
      inspect(dest)
    }
    check(!fs.readSync(fd,Buffer.alloc(1))&&meta&&seen.has(inventory)&&seen.has('erp.db'))
  }finally{fs.closeSync(fd)}
  const db=inspect(join(stage,inventory),true)
  try{
    const registry=createRegistry(db,{}, {seal,unseal:open})
    for(const [table,id,value] of meta.credentials){
      const [,col]=fields.find(([name])=>name===table)
      const encrypted=seal(value)
      check(open(encrypted)===value)
      check(db.prepare('update '+table+' set '+col+'=? where id=?').run(encrypted,id).changes===1)
    }
    for(const [id,patch] of Object.entries(meta.defaults)){
      if(!registry.get(id).configured)registry.update(id,patch)
    }
    for(const shop of registry.list())if(shop.enabled&&shop.configured)registry.credentials(shop.id)
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  }finally{db.close()}
  console.log('加密店铺凭证校验通过，数量',credentials(join(stage,inventory),open).length)
}
