// Read-only checks against a running Haiwo instance and its last WB snapshots.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
const db=new DatabaseSync(fileURLToPath(new URL('../data/erp.db',import.meta.url)),{readOnly:true});
const base='http://127.0.0.1:3100';
const get=async path=>{const r=await fetch(base+path);assert.equal(r.status,200,path);return r.json();};
try {
  const list=await get('/api/wb/promotions?platform=wb');assert.ok(list.coverage?.completedAt);
  for(const p of list.promotions) {
    if(Number(p.inPromoActionTotal)>0)assert.equal(p.store_state,'joined');
    if(p.inPromoActionTotal==null)assert.equal(p.joined_count,null);
    const d=await get('/api/wb/promotions/'+p.id+'?platform=wb');assert.ok(d.rows.every(row=>row.platform==='wb'));
    for(const row of d.rows) {
      if(p.type==='auto'){assert.equal(row.threshold,null);assert.equal(row.in_action,null);continue;}
      const raw=db.prepare('SELECT raw_json FROM wb_promotion_items WHERE promotion_id=? AND nm_id=?').get(p.id,row.nm_id);
      if(!raw){assert.equal(row.threshold,null);continue;}
      const source=JSON.parse(raw.raw_json);assert.equal(row.threshold,source.planPrice ?? null);assert.equal(row.required_discount,source.planDiscount ?? null);assert.equal(row.in_action,p.threshold_state==='ready'?source.inAction:null);
    }
  }
  assert.equal((await fetch(base+'/api/wb/promotions?platform=ozon')).status,403);
  console.log('PASS: promotion gate values and participation match WB snapshots; automatic gates stay unknown; platform isolation holds.');
}finally{db.close();}
