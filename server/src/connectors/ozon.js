// Ozon Seller API connector（api-seller.ozon.ru）
// 鉴权：Client-Id（纯数字）+ Api-Key（UUID）两个请求头
import { config } from '../config.js';
import { requestJson } from './http.js';

function checkCreds() {
  if (!/^\d+$/.test(config.ozon.clientId) || !config.ozon.apiKey) {
    const e = new Error('Ozon 凭证未配置或格式不对：Client-Id 必须是纯数字（后台 Настройки → API-ключи），Api-Key 是 UUID');
    e.status = 0;
    throw e;
  }
}

async function post(path, body, options={}) {
  checkCreds();
  return requestJson(config.ozon.baseUrl + path, {
    method: body==null?'GET':'POST',
    headers: {
      'Client-Id': config.ozon.clientId,
      'Api-Key': config.ozon.apiKey,
      'Content-Type': 'application/json',
    },
    body:body ?? undefined,
    platform: 'ozon',
    ...options,
  });
}

async function fetchPostings(model, path, since, to) {
  const postings = [];
  const cursors = new Set();
  const seen = new Set();
  let cursor = '';
  for (let page = 0; page < 50; page++) {
    const data = await post(path, {
      dir: 'ASC', filter: { since, to }, limit: 100, cursor,
      with: { analytics_data: true, financial_data: true },
    });
    const batch = data?.postings ?? data?.result?.postings;
    if (!Array.isArray(batch)) throw new Error(`Ozon ${model} 订单响应缺少明细`);
    for (const posting of batch) {
      if (!posting.posting_number || seen.has(posting.posting_number)) {
        throw new Error(`Ozon ${model} 订单号缺失或分页重复`);
      }
      seen.add(posting.posting_number);
      postings.push(posting);
    }
    if (!(data.has_next ?? data.result?.has_next)) return postings;
    cursor = data.cursor ?? data.result?.cursor;
    if (!batch.length || !cursor || cursors.has(cursor)) throw new Error(`Ozon ${model} 订单分页未完成`);
    cursors.add(cursor);
  }
  throw new Error(`Ozon ${model} 订单分页超过限制`);
}

export const fetchFbsPostings = (since, to) => fetchPostings('FBS', '/v4/posting/fbs/list', since, to);
export const fetchFboPostings = (since, to) => fetchPostings('FBO', '/v3/posting/fbo/list', since, to);

/** 全量商品库存：v4 游标分页接口 */
export async function fetchStocks() {
  const items = [];
  let cursor = '';
  for (let page = 0; page < 100; page++) {
    const data = await post('/v4/product/info/stocks', {
      filter: { visibility: 'ALL' },
      limit: 1000,
      cursor,
    });
    const batch = data?.items ?? data?.result?.items;
    if(!Array.isArray(batch))throw new Error('Ozon 库存响应缺少明细，保留上次快照');
    items.push(...batch);
    const next=data?.cursor ?? data?.result?.cursor;
    if (!batch.length || !next) return items;
    if(next===cursor)throw new Error('Ozon 库存分页游标未前进');
    cursor = next;
  }
  throw new Error('Ozon 库存分页超过限制，未保存不完整快照');
}

export async function fetchCatalog(){
 const items=[];let last='';
 for(let page=0;page<100;page++){
  const data=await post('/v3/product/list',{filter:{visibility:'ALL'},last_id:last,limit:1000});
  const result=data?.result;if(!Array.isArray(result?.items))throw new Error('Ozon 商品目录响应不完整');items.push(...result.items);
  if(!result.items.length || !result.last_id || items.length>=Number(result.total))return items;
  if(result.last_id===last)throw new Error('Ozon 商品目录分页未前进');last=result.last_id;
 }
 throw new Error('Ozon 商品目录分页超过限制');
}
export async function fetchProductCards(ids){
 const cards=[];for(let i=0;i<ids.length;i+=1000){const d=await post('/v3/product/info/list',{product_id:ids.slice(i,i+1000)});if(!Array.isArray(d?.items))throw new Error('Ozon 商品资料响应不完整');cards.push(...d.items);}
 if(cards.length!==ids.length)throw new Error('Ozon 商品资料未完整返回');return cards;
}
export async function fetchPrices(){
 const items=[];let cursor='';for(let page=0;page<100;page++){
  const d=await post('/v5/product/info/prices',{filter:{visibility:'ALL'},limit:1000,cursor});if(!Array.isArray(d?.items))throw new Error('Ozon 价格响应不完整');items.push(...d.items);
  if(!d.items.length || !d.cursor || items.length>=Number(d.total))return items;
  if(cursor===d.cursor)throw new Error('Ozon 价格分页未前进');cursor=d.cursor;
 }throw new Error('Ozon 价格分页超过限制');
}
export async function fetchActions(){const d=await post('/v1/actions',null);if(!Array.isArray(d?.result))throw new Error('Ozon 活动列表响应不完整');return d.result;}
export async function fetchActionProducts(id,type){
 if(!['products','candidates'].includes(type))throw new Error('无效的活动查询');
 const products=[];let last='0';for(let page=0;page<1000;page++){
  const d=await post('/v2/actions/'+type,{action_id:Number(id),limit:100,last_id:last});const result=d?.result || d;
  if(!Array.isArray(result.products))throw new Error('Ozon 活动商品响应不完整');products.push(...result.products);
  if(!result.products.length || !result.last_id || products.length>=Number(result.total))return products;
  if(String(result.last_id)===last)throw new Error('Ozon 活动商品分页未前进');last=String(result.last_id);
 }throw new Error('Ozon 活动商品分页超过限制');
}
export const fetchAnalyticsPage=body=>post('/v1/analytics/data',body,{minRequestGapMs:61000});

/**
 * 财务应计流水（新接口）。
 * 旧 /v3/finance/transaction/list|totals 已被 Ozon 于 2026-07-06 停用（平台侧下线），
 * 替代为按天查询的 /v1/finance/accrual/by-day，last_id 游标分页。
 */
export async function fetchFinanceAccruals(fromISO, toISO) {
  const accruals = [];
  const startDay = String(fromISO).slice(0, 10);
  const endDay = String(toISO).slice(0, 10);
  for (let d = new Date(`${startDay}T00:00:00Z`); d <= new Date(`${endDay}T00:00:00Z`); d = new Date(d.getTime() + 86400e3)) {
    const date = d.toISOString().slice(0, 10);
    let lastId = '';
    for (let page = 0; page < 200; page++) {
      const data = await post('/v1/finance/accrual/by-day', { date, last_id: lastId });
      const batch = data?.accruals ?? [];
      accruals.push(...batch);
      lastId = data?.last_id ?? '';
      if (!batch.length || !lastId) break;
    }
  }
  return accruals;
}

/** 费用类型字典（静态，可长期缓存） */
export async function fetchFinanceAccrualTypes() {
  return post('/v1/finance/accrual/types', {});
}

/** FBS 发货（写操作！仅在用户在 UI 确认后调用） */
export async function shipFbsPosting(postingNumber, trackingNumbers) {
  return post('/v2/posting/fbs/ship', {
    packages: [],
    products: [],
    posting_number: postingNumber,
    tracking_numbers: trackingNumbers || [],
    with: { additional_data: true },
  });
}
