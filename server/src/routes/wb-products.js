import { Router } from 'express';
import { db,kvGet,writeAudit } from '../db.js';
import { installWbCatalog,catalogRow,filterCatalog,safePhoto } from '../domain/wb-catalog.js';
installWbCatalog(db);
export const wbProducts=Router();
wbProducts.use((req,res,next)=>req.query.platform && req.query.platform!=='wb'?res.status(403).json({error:'请在 WB 工作区查看商品'}):next());
function records() {
  const stocks=new Map(db.prepare(`SELECT nm_id,count(*) rows,SUM(CASE WHEN warehouse_type='wb_warehouse' THEN qty_available ELSE 0 END) wb_qty,
    MAX(updated_at) at
    FROM platform_stocks WHERE platform='wb' GROUP BY nm_id`).all().map(row=>[row.nm_id,row]));
  const sales=new Map(db.prepare(`SELECT nm_id,SUM(CASE WHEN is_cancel=0 AND is_return=0 THEN qty ELSE 0 END) qty,
    SUM(CASE WHEN is_return=1 THEN qty ELSE 0 END) returns FROM sales WHERE platform='wb' AND substr(date,1,10)>=date('now','-29 day') GROUP BY nm_id`).all().map(row=>[row.nm_id,row]));
  return db.prepare(`SELECT c.*,n.alias,n.cost_amount,n.cost_currency,n.note FROM wb_catalog c LEFT JOIN wb_product_notes n ON n.nm_id=c.nm_id WHERE c.active=1`).all().map(row=>catalogRow(row,stocks.get(row.nm_id),sales.get(row.nm_id)));
}
wbProducts.get('/',(req,res)=>{
  const rows=records();const threshold=Number(kvGet('stock_threshold_wb') ?? kvGet('stock_threshold') ?? 10);
  const filtered=filterCatalog(rows,req.query,threshold);
  const page=Math.max(1,Math.floor(Number(req.query.page)||1)),pageSize=Math.min(100,Math.max(1,Math.floor(Number(req.query.pageSize)||20)));
  let coverage=null;try{coverage=JSON.parse(kvGet('wb_catalog_sync'));}catch{}
  res.json({platform:'wb',rows:req.query.export==='1'?filtered:filtered.slice((page-1)*pageSize,page*pageSize),total:filtered.length,page,pageSize,threshold,coverage,price_error:kvGet('wb_catalog_price_error') || null,
    stock_sync:db.prepare("SELECT MAX(finished_at) at FROM sync_runs WHERE job='wb:stocks' AND ok=1").get().at,
    summary:{total:rows.length,stocked:rows.filter(row=>row.wb_qty>0).length,unreported:rows.filter(row=>!row.stock_reported).length,missing_photo:rows.filter(row=>!row.image_url).length},
    facets:{categories:[...new Set(rows.map(row=>row.category).filter(Boolean))].sort(),brands:[...new Set(rows.map(row=>row.brand).filter(Boolean))].sort()},
  });
});
wbProducts.get('/:nmId',(req,res)=>{
  const row=records().find(row=>row.nm_id===req.params.nmId);
  if(!row) return res.status(404).json({error:'未找到当前 WB 商品卡片，请先同步商品'});
  const record=db.prepare('SELECT card_json,price_json FROM wb_catalog WHERE nm_id=?').get(row.nm_id);
  const card=JSON.parse(record.card_json),price=record.price_json?JSON.parse(record.price_json):null;
  res.json({...row,description:card.description || '',photos:(card.photos || []).map(photo=>safePhoto(photo.big || photo.c516x688)).filter(Boolean),dimensions:card.dimensions || {},characteristics:card.characteristics || [],
    variants:(card.sizes || []).map(size=>({...size,pricing:price?.sizes?.find(item=>String(item.sizeID)===String(size.chrtID)) || null})),
    warehouses:db.prepare("SELECT warehouse,warehouse_type,qty_available,updated_at FROM platform_stocks WHERE platform='wb' AND nm_id=? ORDER BY warehouse_type,warehouse").all(row.nm_id)});
});
wbProducts.put('/:nmId/local',(req,res)=>{
  const {alias='',note='',cost_amount=null,cost_currency='CNY'}=req.body || {};
  if(typeof alias!=='string' || alias.length>100 || typeof note!=='string' || note.length>2000 || !['CNY','RUB'].includes(cost_currency)
    || cost_amount!==null && (typeof cost_amount!=='number' || !Number.isFinite(cost_amount) || cost_amount<0 || cost_amount>1e9)) return res.status(400).json({error:'备注、别名或成本格式不正确'});
  if(!db.prepare('SELECT 1 FROM wb_catalog WHERE nm_id=? AND active=1').get(req.params.nmId)) return res.status(404).json({error:'WB 商品不存在'});
  db.prepare(`INSERT INTO wb_product_notes(nm_id,alias,note,cost_amount,cost_currency,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(nm_id) DO UPDATE SET alias=excluded.alias,note=excluded.note,cost_amount=excluded.cost_amount,cost_currency=excluded.cost_currency,updated_at=excluded.updated_at`).run(req.params.nmId,alias.trim(),note.trim(),cost_amount,cost_currency,new Date().toISOString());
  writeAudit('wb_product.local_update','wb_product',req.params.nmId,{alias,cost_amount,cost_currency});
  res.json({ok:true,platform:'wb'});
});
