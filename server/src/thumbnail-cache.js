import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

// Only fetch WB product thumbnails, never arbitrary URLs or redirects.
const pattern=/^basket-\d{1,3}\.wbbasket\.ru\/vol\d{1,9}\/part\d{1,12}\/\d{1,16}\/images\/(?:c246x328|square|c516x688|tm)\/\d{1,3}\.webp$/;
const day=86400000;
const maxImage=2*1024*1024;
export function thumbnailCache(dir,request=fetch){
  const db=new DatabaseSync(dir===':memory:'?dir:path.join(dir,'wb-thumbnails.sqlite'));
  db.exec('CREATE TABLE IF NOT EXISTS thumbnails (key TEXT PRIMARY KEY, body BLOB NOT NULL, saved INTEGER NOT NULL)');
  const get=db.prepare('SELECT body,saved FROM thumbnails WHERE key=?');
  const write=db.prepare('INSERT OR REPLACE INTO thumbnails VALUES(?,?,?)');
  const pending=new Map();
  const waiting=[];
  let active=0;
  async function download(key){
    if(active>=8)await new Promise(resolve=>waiting.push(resolve));
    else active++;
    try {
      const response=await request('https://'+key,{redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!response.ok || !/^image\/webp\b/i.test(response.headers.get('content-type')||'') ||
         Number(response.headers.get('content-length'))>maxImage){
        await response.body?.cancel();
        throw Error('Thumbnail unavailable');
      }
      const chunks=[];
      let length=0;
      for await(const chunk of response.body){
        length+=chunk.length;
        if(length>maxImage)throw Error('Thumbnail too large');
        chunks.push(chunk);
      }
      const body=Buffer.concat(chunks);
      if(body.toString('ascii',0,4)!=='RIFF'||body.toString('ascii',8,12)!=='WEBP') throw Error('Invalid thumbnail');
      try{
        write.run(key,body,Date.now());
        if(db.prepare('SELECT SUM(length(body)) AS bytes FROM thumbnails').get().bytes>96*1024*1024){
          db.exec('DELETE FROM thumbnails WHERE key IN (SELECT key FROM thumbnails ORDER BY saved LIMIT 100)');
        }
      }catch{ /* a full cache must not prevent the original from loading */ }
      return body;
    }finally{
      if(waiting.length)waiting.shift()();else active--;
    }
  }
  async function load(key){
    if(typeof key!=='string' || !pattern.test(key))return null;
    const cached=get.get(key);
    if(cached && Date.now()-cached.saved<day)return Buffer.from(cached.body);
    if(!pending.has(key) && pending.size<256)
      pending.set(key,download(key).finally(()=>pending.delete(key)));
    const job=pending.get(key);
    if(cached){
      job?.catch(()=>{});
      return Buffer.from(cached.body);
    }
    return job||null;
  }
  return {load,close:()=>db.close()};
}
export function mountThumbnails(app,dir){
  const cache=thumbnailCache(dir);
  app.get('/api/wb-thumbnail',async(req,res)=>{
    if(req.get('Sec-Fetch-Site')==='cross-site')return res.sendStatus(403);
    try{
      const body=await cache.load(req.query.key);
      if(!body)return res.sendStatus(404);
      res.set({'Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff'}).type('image/webp').send(body);
    }catch{res.sendStatus(502);}
  });
}
