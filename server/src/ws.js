import { parentPort } from 'node:worker_threads';
let localWatcher;
export const watchLocal = callback => { localWatcher = callback; };
import { WebSocketServer } from 'ws';

const servers=new Set();

export function attachWs(httpServer,verifyClient) {
  const local=({origin,req}) => !origin || origin === 'http://' + req.headers.host || ['http://127.0.0.1:5173','http://localhost:5173'].includes(origin);
  const wss=new WebSocketServer({server:httpServer,verifyClient:verifyClient||local,maxPayload:65536});
  servers.add(wss);
  wss.on('close',()=>servers.delete(wss));
  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'hello', at: new Date().toISOString() }));
  });
  return wss;
}

/** 向所有已连接的看板客户端推送事件 */
export function broadcast(obj) {
  if (parentPort) {
    const {type,job,ok,at,scope,platform,records} = obj;
    parentPort.postMessage({type,job,ok,at,scope,platform,records,rateLimited:/429|限流/.test(obj.error||'')});
    return;
  }
  if (obj.type === 'sync' && !obj.shopId) localWatcher?.(obj);
  if (!servers.size) return;
  const msg = JSON.stringify(obj);
  for(const wss of servers)for (const client of wss.clients) {
    if (client.readyState === 1) client.send(msg);
  }
}
