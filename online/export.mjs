import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import fs from 'node:fs'
const data=process.argv[2]||'server/data'
const file='HaiWO-view.json'
function read(name,fn){
  const db=new DatabaseSync(join(data,name),{readOnly:true})
  try { db.exec('PRAGMA trusted_schema=OFF'); fn(db) } finally { db.close() }
}
const groups={inventory:[],orders:[],products:[],purchases:[],finance:[]}
const stores=[]
read('local-inventory.db',db=>{
  groups.inventory=db.prepare('SELECT sku,name,onHand,reserved,onHand-reserved available,threshold FROM local_inventory ORDER BY sku').all().map(Object.values)
  stores.push(...db.prepare("SELECT id,name,platform FROM local_shop_registry WHERE platform IN ('wb','ozon')").all())
})
for(const {id,name,platform} of stores){
  if(!/^[\w-]+$/.test(id))throw Error('店铺编号异常')
  const legacy=id===platform
  read(legacy?'erp.db':join('shops',id,'erp.db'),db=>{
    function append(group,sql,...args){
      for(const row of db.prepare(sql).iterate(...args))groups[group].push([name,...Object.values(row)])
    }
    append('orders','SELECT order_id,status,created_at,price,currency FROM orders WHERE platform=? ORDER BY created_at DESC',platform)
    append('products','SELECT offer_id,title,brand,category,status FROM products WHERE platform=?',platform)
    append('finance','SELECT txn_id,date,type,amount FROM finance WHERE platform=? ORDER BY date DESC',platform)
    if(!legacy||platform==='wb'){
      for(const row of db.prepare('SELECT po_number,status,expected_at,created_at FROM purchase_orders ORDER BY created_at DESC').iterate())
        groups.purchases.push([legacy?'主库':name,...Object.values(row)])
    }
  })
}
fs.writeFileSync(file,JSON.stringify(groups),{flag:'wx',mode:0o600})
for(const [group,rows] of Object.entries(groups))console.log(group,rows.length)
console.log('仅将 HaiWO-view.json 导入自己的海沃网站。包含经营信息，请勿提交到 GitHub。')
