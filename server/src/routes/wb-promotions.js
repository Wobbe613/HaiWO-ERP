import {Router} from 'express';
import {db,kvGet} from '../db.js';
import {jobStatus} from '../sync/scheduler.js';
import {installWbPromotions,promotionPriceRow,promotionParticipation} from '../domain/wb-promotions.js';
installWbPromotions(db);
export const wbPromotions=Router();
wbPromotions.use((req,res,next)=>req.query.platform && req.query.platform!=='wb'?res.status(403).json({error:'请在 WB 工作区查看促销活动'}):next());
const json=value=>{try{return JSON.parse(value);}catch{return null;}};
function promotions(){return db.prepare(`SELECT p.*,s.state,s.last_success,s.last_error FROM wb_promotions p LEFT JOIN wb_promotion_status s ON s.promotion_id=p.id WHERE p.active=1`).all().map(row=>({...json(row.raw_json),...promotionParticipation(json(row.raw_json)),platform:'wb',id:row.id,threshold_state:row.state || 'pending',threshold_at:row.last_success,threshold_error:row.last_error,synced_at:row.updated_at}));}
wbPromotions.get('/',(_req,res)=>res.json({platform:'wb',promotions:promotions(),coverage:json(kvGet('wb_promotions_sync')),job:jobStatus().find(row=>row.name==='wb:promotions') || null}));
wbPromotions.get('/:id',(req,res)=>{
  const promo=promotions().find(row=>row.id===req.params.id);
  if(!promo)return res.status(404).json({error:'活动不在当前已同步范围，请先同步活动'});
  const items=new Map(db.prepare('SELECT nm_id,raw_json FROM wb_promotion_items WHERE promotion_id=?').all(promo.id).map(row=>[row.nm_id,json(row.raw_json)]));
  const prices=new Map(db.prepare('SELECT * FROM wb_promotion_prices').all().map(row=>[row.nm_id,{...json(row.raw_json),synced_at:row.updated_at}]));
  const cards=new Map(db.prepare(`SELECT c.nm_id,c.card_json,n.alias FROM wb_catalog c LEFT JOIN wb_product_notes n ON n.nm_id=c.nm_id WHERE c.active=1`).all().map(row=>[row.nm_id,{...json(row.card_json),alias:row.alias || ''}]));
  const ids=new Set([...cards.keys(),...prices.keys(),...items.keys()]);
  const rows=[...ids].map(id=>({...promotionPriceRow(id,cards.get(id),prices.get(id),items.get(id),promo.threshold_state),alias:cards.get(id)?.alias || '',price_at:prices.get(id)?.synced_at || null}));
  rows.sort((a,b)=>Number(b.reported)-Number(a.reported) || Number(b.in_action)-Number(a.in_action) || a.vendor_code.localeCompare(b.vendor_code));
  res.json({platform:'wb',promotion:promo,rows,reported_count:rows.filter(row=>row.reported).length,price_at:json(kvGet('wb_promotions_sync'))?.completedAt || null});
});
