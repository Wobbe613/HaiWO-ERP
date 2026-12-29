import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze,breakdown,heatmap} from '../src/ym-analysis.js';
const one={date:'2026-12-21',created_at:'2026-12-20T22:00:00Z',payment:120,currency:'CNY',status:'PROCESSING',items:[{sku:'X',quantity:2}],shop:'ABC',shopId:'ym-1'};
const cancelled={...one,payment:80,status:'CANCELLED'};
const multi={...one,items:[...one.items,{sku:'Y',quantity:2}]};
test('excludes cancelled payments and aggregates units without duplicating mixed carts',()=>{
 const rows=[one,cancelled,multi],a=analyze(rows);
 assert.equal(a.units,6);assert.equal(a.amountValue,240);assert.equal(a.cancelledAmount,'80 CNY');
 const [x,y]=breakdown(rows,[one],'sku');
 assert.equal(x.units,4);assert.equal(x.delta,2);assert.equal(x.amountValue,120);assert.equal(y.amountValue,null);
 assert.equal(heatmap(rows)[0][1],3)
});
test('keeps lost sales and separates currencies',()=>{
 assert.equal(breakdown([],[one],'shop')[0].delta,-2);
 assert.equal(analyze([one,{...one,currency:'RUB'}]).amountValue,null)
})
