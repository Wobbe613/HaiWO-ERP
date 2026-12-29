import test from 'node:test';
import assert from 'node:assert/strict';
import {rankPromotions,promotionDisplayName,itemParticipationLabel,storeParticipationLabel} from '../src/utils/promotions.js';
const now=Date.parse('2026-10-31T09:00:00Z');
const promo=(id,type,count,extra={})=>({id,type,name:'11.11',joined_count:count,startDateTime:'2026-10-21T00:00:00Z',endDateTime:'2026-11-12T00:00:00Z',...extra});
test('the main ongoing automatic Double Eleven activity is preferred over the small regular activity and the source array is not mutated',()=>{
  const rows=[promo('regular','regular',2),promo('auto','auto',23),promo('future','auto',30,{startDateTime:'2026-11-07T00:00:00Z'}),promo('past','auto',40,{endDateTime:'2026-10-20T00:00:00Z'})];
  assert.deepEqual(rankPromotions(rows,now).map(row=>row.id),['auto','regular','future','past']);
  assert.deepEqual(rows.map(row=>row.id),['regular','auto','future','past']);
});
test('unknown membership is never shown as not participating, even when the shop has joined',()=>{
  const joined={store_state:'joined',threshold_state:'unsupported'};
  assert.equal(storeParticipationLabel(joined),'店铺已参加');
  assert.equal(itemParticipationLabel({in_action:null},joined),'店铺已参加 · 单品待确认');
  assert.equal(itemParticipationLabel({in_action:false},{threshold_state:'error'}),'上次记录 · 当前待确认');
  assert.equal(itemParticipationLabel({in_action:false},{threshold_state:'ready'}),'该商品未参与（后台明细）');
  assert.equal(itemParticipationLabel({in_action:true},{threshold_state:'ready'}),'该商品已参与');
});
test('Double Eleven variants have distinguishable Chinese helper labels while retaining original backend names',()=>{
  const row={name:'11.11: выгодные предложения (автоматические скидки)'};
  assert.equal(promotionDisplayName(row),'双十一: 超值优惠 （自动促销）');
  assert.equal(row.name,'11.11: выгодные предложения (автоматические скидки)');
});
