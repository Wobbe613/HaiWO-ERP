import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {attachWs} from './ws.js';

const login=error=>`<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Haiwo ERP · 同事登录</title>
<style>*{box-sizing:border-box}body{margin:0;background:#f6f6fb;display:grid;place-items:center;min-height:100vh;color:#29273a;font:14px "Microsoft YaHei",sans-serif}form{padding:40px;width:min(420px,92vw);background:white;border:1px solid #e8e5f2;border-radius:18px;box-shadow:0 12px 45px #4a20820b}b{color:#8438e6}input,button{font:inherit;padding:13px;display:block;width:100%;margin-top:12px;border-radius:9px;border:1px solid #ded9ec}button{background:#8438e6;color:white;cursor:pointer}p{color:#716d83;line-height:1.8}span{color:#b43c1f}</style>
<form action="/office/login" method="post"><b>Haiwo ERP · 办公室</b><h1>登录共享工作台</h1><p>请输入主机管理员提供的访问码。登录后可查看经营与财务数据，修改会同步给团队。</p>
<label>访问码<input type="password" name="code" autocomplete="current-password" maxlength="100" required autofocus></label><span>${error}</span><button>登录</button></form></html>`;

// The local listener keeps its original checks. Only authenticated requests
// that pass this separate TLS listener enter the application.
export function office(app,dir,port,dist){
 if(!fs.existsSync(path.join(dir,'office.json')))return;
 const {ip,certPassword}=JSON.parse(fs.readFileSync(path.join(dir,'office.json')));
 if(!/^192\.168\.124\.\d+$/.test(ip))throw Error('Invalid office address');
 const host=ip+':3443', origin='https://'+host;
 const sessions=new Map(),attempts=new Map();
 const code=()=>fs.readFileSync(path.join(dir,'access.txt'),'utf8').trim();
 let current=code();
 if(current.length<24)throw Error('Invalid office code');
 const peer=req=>req.socket.remoteAddress?.startsWith('192.168.124.')&&req.headers.host===host;
 const token=req=>req.headers.cookie?.match(/(?:^|;\s*)__Host-haiwo=([\w-]+)/)?.[1];
 const valid=req=>peer(req)&&sessions.get(token(req))>Date.now();
 const server=https.createServer({pfx:fs.readFileSync(path.join(dir,'host.pfx')),passphrase:certPassword,minVersion:'TLSv1.2'},async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','same-origin');
  res.setHeader('X-Content-Type-Options','nosniff');
  const fail=(status,error)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error}))};
  const page=(status,error='')=>{res.writeHead(status,{'Content-Type':'text/html; charset=utf-8'});res.end(login(error))};
  const read=['GET','HEAD'].includes(req.method);
  if(!peer(req)||(!read||req.headers.origin)&&req.headers.origin!==origin)return fail(403,'仅限办公网同源访问');
  if(req.url==='/office/login'&&req.method==='POST'){
   const client=req.socket.remoteAddress;
   const recent=(attempts.get(client)||[]).filter(t=>Date.now()-t<60000);
   if(recent.length>=8)return page(429,'请一分钟后再试');
   attempts.set(client,[...recent,Date.now()]);
   let body='';
   try{for await(const part of req){body+=part;if(body.length>512)return fail(413,'请求过长')}}catch{return res.destroy()}
   const value=Buffer.from((new URLSearchParams(body).get('code')||'').trim());
   const expected=Buffer.from(current);
   if(value.length!==expected.length||!timingSafeEqual(value,expected))return page(401,'访问码不正确');
   attempts.delete(client);
   const id=randomBytes(32).toString('base64url');
   sessions.set(id,Date.now()+43200000);
   res.writeHead(303,{'Set-Cookie':'__Host-haiwo='+id+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=43200',Location:'/'});
   return res.end();
  }
  if(!valid(req))return read&&req.headers.accept?.includes('text/html')?page(200):fail(401,'请重新登录');
  if(req.url==='/office/logout'&&req.method==='POST'){
   sessions.delete(token(req));res.writeHead(303,{Location:'/','Set-Cookie':'__Host-haiwo=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0'});return res.end();
  }
  if(req.url==='/office/version'&&read){
   try{return res.end(String(fs.statSync(path.join(dist,'index.html')).mtimeMs))}catch{return fail(503,'正在更新')}
  }
  const target=req.url.split('?')[0];
  if(!target.startsWith('/')||target.includes('\\')||target.includes('//')||/(^|\/)(\.|%2e){1,2}(\/|$)/i.test(target))return fail(400,'路径错误');
  if(!read){
   const allowed=/^\/api\/(ym-tools\/record$|inventory(?:\/|$)|prices\/|purchase-ledger(?:\/|$)|purchase-orders$|settings$|sync\/run\/|(?:wb|ozon)\/(?:products\/[^/]+\/local|funnel\/sync)$)/;
   if(!allowed.test(target)||!['POST','PUT','DELETE'].includes(req.method))return fail(403,'此操作仅限主机');
  }
  req.headers.host='127.0.0.1:'+port;
  req.headers.origin='http://'+req.headers.host;
  delete req.headers.cookie;
  delete req.headers['x-erp-internal'];
  app(req,res);
 });
 const sockets=attachWs(server,({origin:o,req})=>o===origin&&valid(req));
 sockets.on('connection',(ws,req)=>{ws.session=token(req)});
 setInterval(()=>{
  let next;
  try{next=code()}catch{next=''}
  if(next!==current){current=next.length>=24?next:randomBytes(32).toString('hex');sessions.clear()}
  for(const [key,until] of sessions)if(until<=Date.now())sessions.delete(key);
  for(const ws of sockets.clients)if(!sessions.has(ws.session))ws.terminate();
 },2000).unref();
 server.on('error',e=>console.error('Office HTTPS:',e.code));
 server.listen(3443,ip,()=>console.log('Office HTTPS:',origin));
 return server;
}
