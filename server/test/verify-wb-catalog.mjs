// Read-only checks against a running Haiwo service; the invalid PUT never writes.
import assert from 'node:assert/strict';
const base='http://127.0.0.1:3100';
const get=async path=>{const response=await fetch(base+path);assert.equal(response.status,200,path);return response.json();};
const catalog=await get('/api/wb/products?platform=wb&export=1');
assert.ok(catalog.total>0 && catalog.coverage.completedAt);
assert.equal(catalog.rows.length,catalog.total);
assert.equal(new Set(catalog.rows.map(row=>row.nm_id)).size,catalog.total);
assert.ok(catalog.rows.every(row=>row.platform==='wb'));
const pages=[];
for(let page=1;page<=Math.ceil(catalog.total/20);page++) pages.push(...(await get('/api/wb/products?platform=wb&pageSize=20&page='+page)).rows);
assert.deepEqual(pages.map(row=>row.nm_id),catalog.rows.map(row=>row.nm_id));
const first=catalog.rows[0];
const result=await get('/api/wb/products?platform=wb&q='+encodeURIComponent(first.nm_id));
assert.ok(result.rows.some(row=>row.nm_id===first.nm_id));
const detail=await get('/api/wb/products/'+first.nm_id+'?platform=wb');
assert.equal(detail.nm_id,first.nm_id);assert.ok(Array.isArray(detail.variants)&&Array.isArray(detail.photos));
assert.equal((await fetch(base+'/api/wb/products?platform=ozon')).status,403);
assert.equal((await fetch(base+'/api/wb/products/'+first.nm_id+'/local?platform=wb',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({cost_amount:-1})})).status,400);
const dashboard=await get('/api/dashboard?platform=wb');
const reported=catalog.rows.reduce((sum,row)=>sum+row.wb_qty+row.seller_qty,0);
// The catalog may not include legacy/deleted stock-only items; it must never exceed total WB inventory.
assert.ok(reported<=(dashboard.stockSummary[0]?.total_qty || 0));
console.log('PASS: catalog pagination/search/detail/export, WB-only access, invalid local edits, and inventory bounds.');
