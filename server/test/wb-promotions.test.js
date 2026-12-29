import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {collectPromotionPages,installWbPromotions,saveWbPromotions,promotionPriceRow,promotionParticipation,mergePromotionDetails} from '../src/domain/wb-promotions.js';
const promotion=(id=1,type='regular')=>({id,type,name:'WB活动'+id,startDateTime:'2026-10-21T00:00:00Z',endDateTime:'2026-11-12T00:00:00Z'});
const item={id:100,inAction:true,price:9998,discount:30,planPrice:9213,planDiscount:30,currencyCode:'RUB'};
const price={nmID:100,currencyIsoCode4217:'RUB',discount:30,sizes:[{price:9998,discountedPrice:6998.6,clubDiscountedPrice:6648.67}]};
const snapshot=()=>({promotions:[promotion()],prices:[price],results:[{id:1,state:'ready',rows:[item]}],dateFrom:'2026-10-24',dateTo:'2026-11-30'});
test('a calendar-only ended promotion remains visible with unknown counts without blocking live promotions',()=>{
  const live=promotion(),ended={...promotion(2,'auto'),endDateTime:'2026-10-20T00:00:00Z'};
  const merged=mergePromotionDetails([live,ended],[{...live,inPromoActionTotal:23,notInPromoActionTotal:0}],Date.parse('2026-10-31T00:00:00Z'));
  assert.equal(merged.length,2);assert.equal(merged[1].details_missing,true);
  assert.equal(promotionParticipation(merged[1]).joined_count,null);
  assert.equal(promotionParticipation(merged[0]).store_state,'joined');
  assert.throws(()=>mergePromotionDetails([live,ended],[],Date.parse('2026-10-31T00:00:00Z')),/未返回完整/);
});
test('promotion pagination reads every page and rejects malformed or duplicate rows',async()=>{
  let calls=0;
  const rows=await collectPromotionPages(async ({offset})=>{calls++;if(offset===0)return {data:{promotions:Array.from({length:1000},(_,i)=>({id:i+1}))}};assert.equal(offset,1000);return {data:{promotions:[{id:1001}]}};},'promotions');
  assert.equal(calls,2);assert.equal(rows.length,1001);
  await assert.rejects(collectPromotionPages(async()=>({data:{promotions:[{id:1},{id:1}]}}),'promotions'),/重复/);
  await assert.rejects(collectPromotionPages(async()=>({data:{}}),'nomenclatures'),/缺少/);
});
test('WB gate values remain distinct from backend original, discounted and Club prices, and membership is never inferred',()=>{
  const row=promotionPriceRow(100,{title:'Product'},price,item,'ready');
  assert.equal(row.original.min,9998);assert.equal(row.discounted.min,6998.6);assert.equal(row.club.min,6648.67);
  assert.equal(row.threshold,9213);assert.equal(row.required_discount,30);assert.equal(row.in_action,true);
  assert.equal(promotionPriceRow(100,null,price,{...item,inAction:false,planPrice:0,planDiscount:0},'ready').threshold,0);
  const absent=promotionPriceRow(100,null,null,null,'ready');assert.equal(absent.threshold,null);assert.equal(absent.discounted.min,null);assert.equal(absent.in_action,null);
  const auto=promotionPriceRow(100,null,price,item,'unsupported');assert.equal(auto.threshold,null);assert.equal(auto.in_action,null);assert.equal(auto.reported,false);
  const stale=promotionPriceRow(100,null,price,{...item,inAction:false},'error');assert.equal(stale.in_action,null);assert.equal(stale.reported,false);
});
test('shop-level participation includes automatic promotions without guessing per-product membership',()=>{
  assert.deepEqual(promotionParticipation({type:'auto',inPromoActionTotal:23,notInPromoActionTotal:0}),{joined_count:23,not_joined_count:0,store_state:'joined'});
  assert.equal(promotionParticipation({inPromoActionTotal:0,notInPromoActionTotal:2}).store_state,'not_joined');
  assert.equal(promotionParticipation({}).store_state,'unknown');
  assert.equal(promotionParticipation({inPromoActionTotal:null,notInPromoActionTotal:0}).store_state,'unknown');
  assert.equal(promotionParticipation({inPromoActionTotal:false,notInPromoActionTotal:2}).store_state,'unknown');
  assert.equal(promotionParticipation({inPromoActionTotal:0,notInPromoActionTotal:0}).store_state,'no_items');
});
test('complete sync replaces gates; partial activity failure retains dated prior gates; DB failure rolls back prices, gates and metadata',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec("CREATE TABLE kv(k TEXT PRIMARY KEY,v TEXT);CREATE TABLE products(platform TEXT,title TEXT);INSERT INTO products VALUES('ozon','keep')");installWbPromotions(db);
    saveWbPromotions(db,snapshot(),'2026-10-31T00:00:00Z');
    saveWbPromotions(db,{...snapshot(),results:[{id:1,state:'error',error:'network'}]},'2026-10-31T01:00:00Z');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM wb_promotion_items').get().n,1);
    const status=db.prepare('SELECT * FROM wb_promotion_status').get();assert.equal(status.state,'error');assert.equal(status.last_success,'2026-10-31T00:00:00Z');
    assert.equal(JSON.parse(db.prepare("SELECT v FROM kv WHERE k='wb_promotions_sync'").get().v).failedActivities,1);
    const before=db.prepare('SELECT * FROM wb_promotion_items').all(),meta=db.prepare('SELECT v FROM kv').get().v;
    db.exec("CREATE TRIGGER reject_gate BEFORE INSERT ON wb_promotion_items BEGIN SELECT RAISE(ABORT,'failed'); END");
    assert.throws(()=>saveWbPromotions(db,snapshot()));
    assert.deepEqual(db.prepare('SELECT * FROM wb_promotion_items').all(),before);assert.equal(db.prepare('SELECT v FROM kv').get().v,meta);
    assert.equal(db.prepare("SELECT title FROM products WHERE platform='ozon'").get().title,'keep');
    assert.throws(()=>saveWbPromotions(db,{...snapshot(),results:[]}));
  }finally{db.close();}
});
