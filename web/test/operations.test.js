import test from 'node:test';
import assert from 'node:assert/strict';
import {actionsFor} from '../src/utils/operations.js';

test('shop tasks distinguish pending dispatch from partially accepted returns',()=>{
  const tasks=[
    {shopId:'wb',warehouseId:null,qty:8,shipped:3},
    {shopId:'ozon',warehouseId:2,qty:7,received:5},
    {shopId:'ym-1',warehouseId:null,qty:4}
  ];
  const scope=ids=>actionsFor(ids.map(id=>({id,name:id})),tasks,[]);
  assert.equal(scope(['wb']).dispatch[0].value,'3 件');
  assert.equal(scope(['wb']).returns.length,0);
  assert.equal(scope(['ozon']).returns[0].value,'2 件');
  assert.equal(scope(['ym-1','ym-2']).dispatch[0].value,'4 件');
  assert.equal(scope([]).dispatch.length,0);
});
test('shared alerts sort by gap and omit empty unused bins',()=>{
  const warnings=[{onHand:1,available:1,threshold:2},{onHand:0,reserved:3,available:-3,threshold:4},{onHand:0,reserved:0,available:0,threshold:20}];
  assert.deepEqual(actionsFor([],[],warnings).low.map(x=>x.gap),[7,1]);
});
