// 极简任务调度：注册 job → 周期执行，防重入，失败记录到 sync_runs 并推送前端
import { logSyncRun, logSyncBatch } from '../db.js';
import { broadcast } from '../ws.js';

const jobs = new Map();
let started=false;
function schedule(name,job,delay){
  job.nextRunAt=new Date(Date.now()+delay).toISOString();
  const tick=()=>runJob(name).catch(()=>{});
  job.initial=setTimeout(tick,delay);
  job.timer=setInterval(tick,job.intervalMs);
}
export function setPlatformJobs(platform,enabled) {
  let i=0;
  for(const [name,job] of jobs){
    if(!name.startsWith(platform+':'))continue;
    clearTimeout(job.initial);
    clearInterval(job.timer);
    job.disabled=!enabled;
    job.generation=(job.generation||0)+1;
    job.lastError=null;
    job.nextRunAt=null;
    job.retry=false;
    if(started&&enabled)schedule(name,job,1500*i++);
  }
}

export function registerJob(name, fn, intervalMinutes) {
  if (jobs.has(name)) return;
  jobs.set(name, { fn, intervalMs: intervalMinutes * 60000, timer: null, running: false, lastRunAt: null, lastSuccessAt: null, nextRunAt: null, lastError: null, lastRecords: 0 });
}

export async function runJob(name) {
  const job = jobs.get(name);
  if (!job) throw new Error(`未知任务: ${name}`);
  if (job.disabled) throw new Error('店铺已暂停或未配置');
  const generation=job.generation;
  if (job.running) {
    if(job.activeGeneration!==generation)job.retry=true;
    return { skipped: true };
  }
  job.activeGeneration=generation;
  job.running = true;
  const startedAt = new Date().toISOString();
  try {
    const records = await job.fn();
    if(generation!==job.generation)return {skipped:true};
    job.lastRunAt = startedAt;
    job.lastError = null;
    job.lastRecords = records || 0;
    job.lastSuccessAt = new Date().toISOString();
    job.nextRunAt = new Date(Date.now() + job.intervalMs).toISOString();
    logSyncRun(name.split(':')[0], name, startedAt, true, records || 0, null);
    logSyncBatch(name.split(':')[0], name, startedAt, 'success', records || 0, null);
    broadcast({ type: 'sync', job: name, ok: true, records: records || 0, at: startedAt });
    return { ok: true, records: records || 0 };
  } catch (e) {
    job.lastRunAt = startedAt;
    if(generation!==job.generation)return {skipped:true};
    job.lastError = e.message;
    job.lastRecords = 0;
    job.nextRunAt = new Date(Date.now() + job.intervalMs).toISOString();
    logSyncRun(name.split(':')[0], name, startedAt, false, 0, e.message);
    logSyncBatch(name.split(':')[0], name, startedAt, 'error', 0, e.message);
    broadcast({ type: 'sync', job: name, ok: false, error: e.message, at: startedAt });
    // 调度循环里不抛出，避免中断；手动触发时把错误抛给路由
    throw e;
  } finally {
    job.running = false;
    if(job.retry&&!job.disabled){
      job.retry=false;
      queueMicrotask(()=>runJob(name).catch(()=>{}));
    }
  }
}

export function startAll({ initialStaggerMs = 1500 } = {}) {
  if(started)return;
  started=true;
  let i = 0;
  for (const [name, job] of jobs) {
    if(!job.disabled)schedule(name,job,initialStaggerMs*i++);
  }
}

export function jobStatus() {
  return [...jobs.entries()].filter(([,j])=>!j.disabled).map(([name, j]) => ({
    name,
    intervalMinutes: j.intervalMs / 60000,
    running: j.running,
    lastRunAt: j.lastRunAt,
    lastSuccessAt: j.lastSuccessAt,
    nextRunAt: j.nextRunAt,
    lastError: j.lastError,
    lastRecords: j.lastRecords,
  }));
}
