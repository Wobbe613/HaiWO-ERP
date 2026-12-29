import test from 'node:test'
import assert from 'node:assert/strict'
import {getPlatformProxy} from 'wrangler'
import {handle} from './worker.mjs'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {createRegistry} from '../server/src/shop-registry.js'
import {createInventory} from '../server/src/domain/local-inventory.js'

test('export uses the ERP schema and excludes credentials',t=>{
 const dir=mkdtempSync(join(tmpdir(),'hw-view-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const db=new DatabaseSync(join(dir,'local-inventory.db'))
 createInventory(db)
 createRegistry(db,{},{seal:()=> 'SECRET_NOT_FOR_EXPORT'}).update('wb',{token:'test'})
 db.close()
 execFileSync(process.execPath,['../server/src/db.js'],{env:{...process.env,ERP_DATA_DIR:dir}})
 execFileSync(process.execPath,[resolve('export.mjs'),dir],{cwd:dir})
 const file=readFileSync(join(dir,'HaiWO-view.json'),'utf8')
 assert(!file.includes('SECRET_NOT_FOR_EXPORT'))
 assert.equal(Object.keys(JSON.parse(file)).length,5)
})
test('OAuth state, identity allowlist, origin, finance permissions and atomic publication',async t=>{
 const mf=await getPlatformProxy({persist:false})
 t.after(()=>mf.dispose())
 const ORIGIN='https://erp.example'
 const env={DB:mf.env.DB,ORIGIN,CLIENT_ID:'mock',CLIENT_SECRET:'mock',ADMIN_ID:'42',MEMBER_IDS:'43',SESSION_SECRET:crypto.randomUUID()}
 let account=42
 t.mock.method(globalThis,'fetch',async(url,...args)=>String(url).includes('github.com')?Response.json(String(url).includes('access_token')?{access_token:'test'}:{id:account}):original(url,...args))
 function request(path,cookie='',body,origin=ORIGIN){
   return handle(new Request(ORIGIN+path,{headers:{cookie,origin},method:body?'POST':'GET',body:body&&JSON.stringify(body)}),env)
 }
 async function login(id){
   account=id
   const r=await request('/login')
   return request('/callback?code=test&state='+new URL(r.headers.get('location')).searchParams.get('state'),r.headers.get('set-cookie').split(';')[0])
 }
 assert.equal((await request('/api/me')).status,401)
 assert.equal((await request('/callback?code=x')).status,403)
 assert.equal((await login(100)).status,403)
 const admin=(await login(42)).headers.get('set-cookie').split(';')[0]
 const member=(await login(43)).headers.get('set-cookie').split(';')[0]
 const write=body=>request('/api/data',admin,body)
 assert.equal((await request('/api/data',member,{})).status,403)
 assert.equal((await request('/api/data?kind=finance',member)).status,403)
 assert.equal((await request('/api/data',admin,{},'https://other.example')).status,403)
 const {id}=await (await write({action:'begin',total:1})).json()
 const read=async()=> (await request('/api/data?kind=inventory',member)).json()
 assert.equal((await write({action:'publish',id})).status,409)
 assert.equal((await write({id,start:0,rows:[['inventory',['SKU','name',9,2,7,4]]]})).status,200)
 assert.deepEqual((await read()).rows,[])
 assert.equal((await write({action:'publish',id})).status,200)
 assert.equal((await read()).rows[0][4],7)
 const second=await (await write({action:'begin',total:2})).json()
 assert.equal((await write({action:'publish',id:second.id})).status,409)
 assert.equal((await read()).rows[0][4],7)
 env.MEMBER_IDS=''
 assert.equal((await request('/api/me',member)).status,401)
})
const original=globalThis.fetch
