import test from 'node:test';
import assert from 'node:assert/strict';
import {thumbnailCache} from '../src/thumbnail-cache.js';

const key='basket-46.wbbasket.ru/vol1/part2/3/images/c246x328/1.webp';
test('thumbnail cache accepts only WB thumbnail paths and deduplicates concurrent requests',async t=>{
  let count=0;
  const cache=thumbnailCache(':memory:',async(url,opts)=>{
    count++;
    assert.equal(url,'https://'+key);
    assert.equal(opts.redirect,'error');
    return new Response('RIFF0000WEBP1234',{headers:{'Content-Type':'image/webp'}});
  });
  t.after(cache.close);
  for(const bad of [undefined,'https://'+key,key+'?x',key.replace('.ru/','.ru.example/'),key.replace('vol1','..')])
    assert.equal(await cache.load(bad),null);
  const [a,b]=await Promise.all([cache.load(key),cache.load(key)]);
  assert.equal(a.toString(),'RIFF0000WEBP1234');
  assert.deepEqual(b,a);
  assert.deepEqual(await cache.load(key),a);
  assert.equal(count,1);
});
test('a failed or invalid thumbnail is never cached',async t=>{
  let count=0;
  const cache=thumbnailCache(':memory:',async()=>new Response('error',{status:++count===1?404:200,headers:{'Content-Type':'image/webp'}}));
  t.after(cache.close);
  await assert.rejects(cache.load(key));
  await assert.rejects(cache.load(key));
  assert.equal(count,2);
});
