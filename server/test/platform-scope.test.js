import test from 'node:test';
import assert from 'node:assert/strict';
import { scopePlatformData } from '../src/domain/platform-scope.js';
test('workspace responses remove other-platform data and recompute totals without altering originals',()=>{
  const data={stockSummary:[{platform:'wb',total_qty:3},{platform:'ozon',total_qty:500}],
    jobs:[{name:'wb:stocks'},{name:'ozon:stocks'}],creds:{wb:{hasToken:true},ozon:{hasApiKey:true}},
    trend:[{date:'2026-10-31',wb_order_count:2,ozon_order_count:99}],
    today:{wb:{order_count:2,units:3,reporting_amount:20},ozon:{order_count:99,units:500,reporting_amount:999},currencies:[{platform:'wb'},{platform:'ozon'}]}};
  for(const platform of ['wb','ozon']){
    const result=scopePlatformData(data,platform,'/dashboard');
    assert.equal(result.stockSummary.length,1);
    assert.equal(result.stockSummary[0].platform,platform);
    assert.equal(result.jobs.length,1);
    assert.deepEqual(Object.keys(result.creds),[platform]);
    assert.equal(result.today.total_order_count,data.today[platform].order_count);
    assert.ok(!Object.hasOwn(result.trend[0],(platform==='wb'?'ozon':'wb')+'_order_count'));
  }
  assert.equal(data.stockSummary.length,2);
  assert.deepEqual(scopePlatformData({error:'bad range'},'wb','/dashboard'),{error:'bad range',platform:'wb'});
});
