import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

test('pausing WB blocks its scheduled and manual sync without interrupting Ozon or accepting stale results',async t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'haiwo-scheduler-'));
  process.env.ERP_DATA_DIR=dir;
  const {registerJob,runJob,jobStatus,setPlatformJobs}=await import('../src/sync/scheduler.js');
  const {db}=await import('../src/db.js');
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
  let release;
  let visits=0;
  registerJob('wb:orders',()=>++visits===1?new Promise(resolve=>{release=resolve}):9,1);
  registerJob('ozon:postings',async()=>4,1);
  const first=runJob('wb:orders');
  setPlatformJobs('wb',false);
  assert.ok(!jobStatus().some(j=>j.name==='wb:orders'));
  await assert.rejects(runJob('wb:orders'),/暂停/);
  assert.equal((await runJob('ozon:postings')).records,4);
  setPlatformJobs('wb',true);
  release(8);
  assert.equal((await first).skipped,true);
  assert.equal((await runJob('wb:orders')).records,9);
  assert.equal(visits,2);
});

test('in-flight request is aborted on pause and cannot retry with old key',async t=>{
  const {requestJson,setRequestsEnabled}=await import('../src/connectors/http.js');
  const original=global.fetch;
  t.after(()=>{global.fetch=original});
  let calls=0;
  global.fetch=(url,{signal})=>{
    calls++;
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
  };
  setRequestsEnabled('wb',true);
  const request=requestJson('https://example.invalid',{platform:'wb',minRequestGapMs:0});
  setRequestsEnabled('wb',false);
  await assert.rejects(request,/暂停/);
  await assert.rejects(requestJson('https://example.invalid',{platform:'wb'}),/暂停/);
  assert.equal(calls,1);
});
