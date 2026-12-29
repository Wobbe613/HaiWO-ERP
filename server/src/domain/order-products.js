import {ozonCatalog} from './ozon-workspace.js';
import {safePhoto,wbThumbnail} from './wb-catalog.js';

export function orderProductResolver(cards,ozon=[]){
  const ozonBySku=new Map(ozon.filter(row=>row.sku).map(row=>[String(row.sku),row]));
  const catalog=new Map(cards.map(row=>[String(row.nm_id),row]));
  return (products,platform)=> (Array.isArray(products)?products:[]).map(item=>{
    const raw=item && typeof item==='object'?item:{};
    if(platform!=='wb'){
      const record=platform==='ozon' ? ozonBySku.get(String(raw.sku)) : null;
      return {...raw,display_sku:raw.offer_id || record?.offer_id || raw.sku || '',platform_code:raw.sku || '',
        name:raw.name || record?.name || '', image_url:raw.image_url || record?.image_url || null};
    }
    const code=String(raw.nmId ?? raw.nmID ?? raw.nm_id ?? '');
    const record=catalog.get(code),card=record?.card || {};
    return {...raw,nmId:code,platform_code:code,
      display_sku:card.vendorCode || raw.offer_id || raw.supplierArticle || '',
      name:record?.alias || card.title || raw.name || '',
      image_url:wbThumbnail(card) || safePhoto(raw.image_url),
      barcode:raw.barcode || raw.sku || '',size:raw.size || raw.techSize || '',
    };
  });
}

export function createOrderProductResolver(db,platform){
  if(platform==='ozon')return orderProductResolver([],ozonCatalog(db,{archived:true}));
  const records=db.prepare('SELECT c.nm_id,c.card_json,n.alias FROM wb_catalog c LEFT JOIN wb_product_notes n USING(nm_id)').all();
  return orderProductResolver(records.map(row=>{let card={};try{card=JSON.parse(row.card_json);}catch{}return {...row,card};}),platform==='wb'?[]:ozonCatalog(db,{archived:true}));
}
