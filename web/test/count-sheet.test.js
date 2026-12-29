import test from 'node:test';
import assert from 'node:assert/strict';
import {previewCounts} from '../src/count-sheet.js';
test('sheet validates Excel input, zero, missing bin, duplicate, invalid and unknown rows',()=>{
  const items=[{id:1,sku:'001',revision:7,bins:[{warehouseId:2,onHand:5,reserved:4}]}];
  const r=previewCounts('001\t0\r\n',items,2).rows[0];
  assert.deepEqual([r.delta,r.available,r.revision],[-5,-4,7]);
  assert.equal(previewCounts('001\t3',items,1).rows[0].old,undefined);
  assert.equal(previewCounts('001\t5\n001\t3\nx\t0\n001\t\n001\t-1\n001\t4.3',items,2).errors.length,5);
});
