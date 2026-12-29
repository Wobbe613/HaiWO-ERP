import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import {pack,unpack} from './move.mjs'
import {createRegistry} from '../server/src/shop-registry.js'
import {seal,open} from '../server/src/codespace.js'

test('migrate live WAL, shop DB, credentials and reject damaged archives',async t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'hw-move-'))
  const old=process.env.HAIWO_KEY_FILE
  t.after(()=>{
    if(old)process.env.HAIWO_KEY_FILE=old
    else delete process.env.HAIWO_KEY_FILE
    fs.rmSync(root,{recursive:true,force:true})
  })
  const src=join(root,'src'),dest=join(root,'import'),out=join(root,'transfer.haiwo')
  fs.mkdirSync(join(src,'shops','demo'),{recursive:true})
  const central=new DatabaseSync(join(src,'local-inventory.db'))
  const registry=createRegistry(central,{}, {seal:v=>'mock:'+v})
  const {id}=registry.create({platform:'ozon',name:'Demo',clientId:'42',apiKey:'test-api'})
  central.exec("CREATE TABLE ym_stores (id TEXT,secret TEXT); INSERT INTO ym_stores VALUES ('demo','mock:other')")
  central.close()
  const db=new DatabaseSync(join(src,'erp.db'))
  db.exec('PRAGMA journal_mode=WAL;CREATE TABLE orders (b BLOB);INSERT INTO orders VALUES(randomblob(1500000))')
  const branch=new DatabaseSync(join(src,'shops/demo/erp.db'))
  branch.exec('create table products(id integer); insert into products values(9)')
  branch.close()
  const key=await pack(src,out,{wb:{token:'test-wb'}},v=>v.slice(5))
  db.close()
  process.env.HAIWO_KEY_FILE=join(root,'shop.key')
  fs.writeFileSync(process.env.HAIWO_KEY_FILE,randomBytes(32))
  assert.throws(()=>unpack(out,randomBytes(32),dest))
  unpack(out,key,dest)
  const imported=new DatabaseSync(join(dest,'local-inventory.db'))
  const target=createRegistry(imported,{}, {seal,unseal:open})
  assert.equal(target.credentials(id).apiKey,'test-api')
  assert.equal(target.credentials('wb').token,'test-wb')
  assert.equal(open(imported.prepare('select secret from ym_stores').get().secret),'other')
  imported.close()
  for(const [file,sql,n] of [['erp.db','select length(b) n from orders',1500000],['shops/demo/erp.db','select id n from products',9]]){
    const check=new DatabaseSync(join(dest,file))
    assert.equal(check.prepare(sql).get().n,n)
    check.close()
  }
  fs.truncateSync(out,fs.statSync(out).size-1)
  assert.throws(()=>unpack(out,key,join(root,'broken')))
})
