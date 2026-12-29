import test from 'node:test';import assert from 'node:assert/strict';
import {funnelRange,funnelValues,sumFunnel,collectFunnel,mergeFunnelCatalog,funnelReportMatches} from '../src/domain/wb-funnel.js';
test('funnel current and previous periods are equal length with inclusive Moscow dates',()=>{
 const r=funnelRange({},new Date('2026-11-01T22:00:00Z'));assert.equal(r.start,'2026-10-27');assert.equal(r.end,'2026-11-02');assert.equal(r.pastStart,'2026-10-20');assert.equal(r.pastEnd,'2026-10-26');
 for(const q of [{start:'2026-02-30'},{start:'2026-09-01'},{pastStart:'2026-10-19'}])assert.throws(()=>funnelRange(q,new Date('2026-11-02')));
});
test('real zero is retained, missing exposure and CTR stay unknown, conversion totals use counts rather than averaging percentages',()=>{
 const a=funnelValues({openCount:100,cartCount:10,orderCount:1,conversions:{addToCartPercent:10,cartToOrderPercent:10}}),b=funnelValues({openCount:10,cartCount:10,orderCount:0,conversions:{addToCartPercent:100,cartToOrderPercent:0}});
 assert.equal(b.orderCount,0);assert.equal(a.exposure,null);assert.equal(a.ctr,null);const total=sumFunnel([a,b]);assert.equal(total.cartRate,18);assert.equal(total.orderRate,5);assert.equal(total.orderSum,null);assert.equal(sumFunnel([]).orderCount,null);
});
test('pagination reads every page, rejects malformed snapshots, and retains raw official comparisons',async()=>{
 const row=id=>({product:{nmId:id},statistic:{selected:{orderCount:1,period:{start:ranges.start,end:ranges.end}},past:{orderCount:2,period:{start:ranges.pastStart,end:ranges.pastEnd}},comparison:{orderCountDynamic:-50}}});
 const ranges=funnelRange({},new Date('2026-11-02'));const offsets=[];
 const result=await collectFunnel(async body=>{offsets.push(body.offset);return {data:{products:body.offset===0?Array.from({length:1000},(_,i)=>row(i+1)):[row(1001)],currency:'RUB'}};},ranges);
 assert.equal(result.products.length,1001);assert.deepEqual(offsets,[0,1000]);assert.equal(result.products[0].statistic.comparison.orderCountDynamic,-50);
 await assert.rejects(()=>collectFunnel(async()=>({data:{products:[row(1),row(1)],currency:'RUB'}}),ranges));
 await assert.rejects(()=>collectFunnel(async()=>({data:{}}),ranges));
});
test('single-day data cannot be accepted as a seven-day report even if the cache key is correct',async()=>{
 const range=funnelRange({},new Date('2026-11-02'));
 const report={products:[{product:{nmId:1},statistic:{selected:{period:{start:'2026-11-01',end:'2026-11-01'},orderCount:3},past:{period:{start:'2026-10-31',end:'2026-10-31'},orderCount:6}}}]};
 assert.equal(funnelReportMatches(report,range),false);
 await assert.rejects(()=>collectFunnel(async()=>({data:{...report,currency:'RUB'}}),range),/日期/);
});
test('the full active catalog is visible without turning missing funnel records into zero or changing official totals',()=>{
 const reported=[{id:'1',selected:funnelValues({orderCount:5,openCount:20}),past:funnelValues({orderCount:2}),share:100},{id:'9',selected:funnelValues({orderCount:0}),past:funnelValues({orderCount:0})}];
 const catalog=[{id:'1',title:'A',active:true,image_url:'photo-A'},{id:'2',title:'B',active:true},{id:'3',title:'inactive',active:false}];
 const rows=mergeFunnelCatalog(reported,catalog);assert.equal(rows.length,3);assert.equal(rows.find(r=>r.id==='1').image_url,'photo-A');
 const missing=rows.find(r=>r.id==='2');assert.equal(missing.funnel_reported,false);assert.equal(missing.selected.orderCount,null);assert.equal(missing.past.openCount,null);assert.equal(missing.share,null);
 assert.equal(rows.find(r=>r.id==='9').selected.orderCount,0);assert.equal(rows.find(r=>r.id==='9').funnel_reported,true);
 assert.equal(sumFunnel(rows.filter(r=>r.funnel_reported).map(r=>r.selected)).orderCount,5);
 assert.equal(mergeFunnelCatalog([],catalog).length,2);assert.equal(reported.length,2);
});
