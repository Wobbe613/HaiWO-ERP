const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}})
const cookie=(name,value,ttl)=>'__Host-'+name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+ttl
const redirect=(location,c)=>new Response(null,{status:302,headers:{location,'Set-Cookie':c,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}})
const enc=new TextEncoder()
const widths={inventory:6,orders:6,products:6,purchases:5,finance:5}
const schema=[
 'CREATE TABLE IF NOT EXISTS snapshots (id TEXT PRIMARY KEY, total INTEGER, owner TEXT, published INTEGER)',
 'CREATE TABLE IF NOT EXISTS entries (snapshot TEXT, seq INTEGER, kind TEXT, cells TEXT, PRIMARY KEY(snapshot,seq))',
 'CREATE INDEX IF NOT EXISTS by_kind ON entries(snapshot,kind,seq)',
 'CREATE TABLE IF NOT EXISTS current (slot INTEGER PRIMARY KEY, id TEXT)'
]
export async function data(db,req,user){
  const u=new URL(req.url),p=u.searchParams
  if(req.method==='GET'){
    const kind=p.get('kind'),after=Number(p.get('after')||-1)
    if(!Object.hasOwn(widths,kind)||(!user.admin&&kind==='finance'))return json({},403)
    if(!await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='current'").first())return json({rows:[]})
    const active=await db.prepare('SELECT id,published FROM current JOIN snapshots USING(id) WHERE slot=1').first()
    if(!active)return json({rows:[]})
    const {results}=await db.prepare('SELECT seq,cells FROM entries WHERE snapshot=? AND kind=? AND seq>? ORDER BY seq LIMIT 51').bind(active.id,kind,after).all()
    return json({time:active.published,rows:results.slice(0,50).map(r=>JSON.parse(r.cells)),next:results.length>50?results[49].seq:null})
  }
  if(!user.admin||req.method!=='POST')return json({},403)
  const {id,rows,total,start,action}=await req.json()
  if(action==='begin'){
    if(!Number.isInteger(total)||total<1||total>30000)return json({},400)
    const key=crypto.randomUUID()
    await db.batch([...schema.map(s=>db.prepare(s)),db.prepare('INSERT INTO snapshots VALUES(?,?,?,NULL)').bind(key,total,user.id)])
    return json({id:key})
  }
  const draft=await db.prepare('SELECT total FROM snapshots WHERE id=? AND owner=? AND published IS NULL').bind(id,user.id).first()
  if(!draft)return json({},409)
  if(action==='publish'){
    const n=await db.prepare('SELECT count(*) n FROM entries WHERE snapshot=?').bind(id).first('n')
    if(n!==draft.total)return json({},409)
    await db.batch([db.prepare('UPDATE snapshots SET published=? WHERE id=?').bind(Date.now(),id),db.prepare('INSERT OR REPLACE INTO current VALUES(1,?)').bind(id)])
    return json({ok:true})
  }
  if(!Array.isArray(rows)||!rows.length||rows.length>40||!Number.isInteger(start)||start<0||start+rows.length>draft.total)return json({},400)
  const commands=[]
  for(const [kind,cells] of rows){
    const text=JSON.stringify(cells)
    if(!Object.hasOwn(widths,kind)||!Array.isArray(cells)||cells.length!==widths[kind]||text.length>4096||cells.some(c=>c!==null&&!['string','number'].includes(typeof c)))return json({},400)
    commands.push(db.prepare('INSERT INTO entries VALUES(?,?,?,?)').bind(id,start+commands.length,kind,text))
  }
  await db.batch(commands)
  return json({ok:true})
}
export async function handle(req,e){
  const u=new URL(req.url),path=u.pathname
  if(!e.ADMIN_ID||!e.CLIENT_ID||!e.CLIENT_SECRET||!(e.SESSION_SECRET?.length>=32)||u.origin!==e.ORIGIN)return json({error:'请先配置登录及站点地址'},503)
  const get=k=>req.headers.get('Cookie')?.split(/; */).find(x=>x.startsWith('__Host-'+k+'='))?.split('=')[1]
  const role=id=>id===e.ADMIN_ID?'admin':(e.MEMBER_IDS||'').split(',').map(x=>x.trim()).includes(id)?'member':null
  const key=await crypto.subtle.importKey('raw',enc.encode(e.SESSION_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])
  if(path==='/login'){
    const state=crypto.randomUUID()
    return redirect('https://github.com/login/oauth/authorize?'+new URLSearchParams({client_id:e.CLIENT_ID,state,redirect_uri:e.ORIGIN+'/callback'}),cookie('state',state,600))
  }
  if(path==='/callback'){
    if(!get('state')||get('state')!==u.searchParams.get('state')||!u.searchParams.get('code'))return json({},403)
    const token=await fetch('https://github.com/login/oauth/access_token',{method:'POST',headers:{Accept:'application/json'},body:new URLSearchParams({client_id:e.CLIENT_ID,client_secret:e.CLIENT_SECRET,code:u.searchParams.get('code'),redirect_uri:e.ORIGIN+'/callback'})}).then(r=>r.json())
    if(!token.access_token)return json({},403)
    const profile=await fetch('https://api.github.com/user',{headers:{Authorization:'Bearer '+token.access_token,'User-Agent':'HaiWO'}}).then(r=>r.json())
    const id=String(profile.id)
    if(!/^\d+$/.test(id)||!role(id))return json({error:'账号未获授权'},403)
    const msg=id+'.'+(Date.now()+28800000)
    const sig=await crypto.subtle.sign('HMAC',key,enc.encode(msg))
    const response=redirect('/',cookie('session',msg+'.'+btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/=+$/,''),28800))
    response.headers.append('Set-Cookie',cookie('state','',0))
    return response
  }
  if(req.method!=='GET'&&req.headers.get('Origin')!==u.origin)return json({},403)
  if(path==='/logout'&&req.method==='POST')return redirect('/login',cookie('session','',0))
  const [id,exp,sig]=(get('session')||'').split('.')
  if(!/^\d+$/.test(id)||!role(id)||!(Number(exp)>Date.now())||!(/^[A-Za-z0-9+/]{43}$/).test(sig)||!await crypto.subtle.verify('HMAC',key,Uint8Array.from(atob(sig),c=>c.charCodeAt(0)),enc.encode(id+'.'+exp)))
    return path.startsWith('/api/')?json({},401):redirect('/login',cookie('session','',0))
  const user={id,admin:role(id)==='admin'}
  if(path==='/api/me')return json(user)
  if(path==='/api/data')return data(e.DB,req,user)
  const asset=await e.ASSETS.fetch(req)
  const res=new Response(asset.body,asset)
  res.headers.set('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
  res.headers.set('Cache-Control','no-store')
  return res
}
export default {async fetch(req,e){try{return await handle(req,e)}catch{return json({error:'操作失败，请检查配置或额度'},500)}}}
