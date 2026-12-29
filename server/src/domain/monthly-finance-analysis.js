import { FINANCE_SCALE as SCALE,financeDecimal as dec,financeMoney as money,financeNumber as num } from './finance-money.js';

export function wbFulfillment(warehouse,method='') {
  const value=String(method).toUpperCase();
  if (/\bFBS\b/.test(value))return 'fbs';
  if (/\b(?:FBW|FBO)\b/.test(value))return 'fbw';
  const name=String(warehouse || '').trim().toLowerCase();
  if (/склад (?:поставщика|продавца)/.test(name))return 'fbs';
  if (['склад wb','wb warehouse'].includes(name))return 'fbw';
  return 'unknown';
}

export function monthlyFinanceAnalysis(input) {
  const info=input.analysis_details;
  if (!info)return null;
  const rate=dec(input.exchange_rate),skuGroups=new Map(),modeGroups=new Map(),detailGroups=new Map();
  const fields=['units','returns','seller','refund','delivery','fines','storage','product_cost','inbound_shipping','overseas_handling','ads','reviews'];
  const models=new Map((info.cost_models || []).map(row=>[row.sku,row]));
  const bucket=(map,key)=>{
    if(!map.has(key))map.set(key,Object.fromEntries(fields.map(field=>[field,0n])));
    return map.get(key);
  };
  function direct(sku,mode,field,value) {
    bucket(skuGroups,sku)[field]+=value;bucket(modeGroups,mode)[field]+=value;bucket(detailGroups,sku+'|'+mode)[field]+=value;
  }
  for(const row of input.records) {
    const sku=row.sku || '__unallocated',mode=['fbs','fbw'].includes(row.fulfillment)?row.fulfillment:'unknown';
    if(row.kind==='sale'){direct(sku,mode,'units',dec(row.N));direct(sku,mode,'seller',dec(row.AH));}
    if(row.kind==='return'){direct(sku,mode,'returns',dec(row.N));direct(sku,mode,'refund',dec(row.AH));}
    for(const [kind,field,column] of [['delivery','delivery','AK'],['fine','fines','AO'],['storage','storage','BH']])if(row.kind===kind)direct(sku,mode,field,dec(row[column]));
  }
  const allocated={product_cost:0n,inbound_shipping:0n,overseas_handling:0n};
  for(const row of info.cost_allocations || []) {
    if(!row.sku || !['fbs','fbw','unknown'].includes(row.fulfillment))throw new Error('成本分摊缺少 SKU 或履约类型');
    for(const field of Object.keys(allocated)) {
      const value=dec(row[field]);allocated[field]+=value;direct(row.sku,row.fulfillment,field,value);
    }
  }
  for(const field of Object.keys(allocated)) {
    const expected=dec(input.costs_cny[field]);
    if(money(expected)!==money(allocated[field]))throw new Error('单品分摊成本与月度总成本不一致');
    if(expected!==allocated[field])direct('__unallocated','unknown',field,expected-allocated[field]);
  }
  for(const [field,values,expected] of [['ads',info.cash_ads_by_sku,input.cash_ads_rub],['reviews',info.reviews_by_sku,input.costs_cny.reviews]]) {
    let sum=0n;
    for(const [sku,value] of Object.entries(values || {})){const amount=dec(value);bucket(skuGroups,sku)[field]+=amount;sum+=amount;}
    if(sum!==dec(expected))throw new Error('单品广告或测评费用与月度总费用不一致');
  }
  const raw=group=>{
    const payable=group.seller-group.refund-group.delivery-group.fines-group.storage;
    const contribution=payable*rate/SCALE-group.product_cost-group.inbound_shipping-group.overseas_handling;
    return {payable,contribution,profit:contribution-group.ads*rate/SCALE-group.reviews};
  };
  const view=group=>{
    const value=raw(group);
    return {sales_count:num(group.units),returns_count:num(group.returns),seller_sale_rub:money(group.seller),refund_rub:money(group.refund),
      delivery_rub:money(group.delivery),fines_rub:money(group.fines),storage_rub:money(group.storage),payable_rub:money(value.payable),
      product_cost_cny:money(group.product_cost),inbound_shipping_cny:money(group.inbound_shipping),overseas_handling_cny:money(group.overseas_handling),
      direct_cost_cny:money(group.product_cost+group.inbound_shipping+group.overseas_handling),
      cash_ads_rub:money(group.ads),reviews_cny:money(group.reviews),contribution_cny:money(value.contribution),profit_cny:money(value.profit)};
  };
  const modeLabel=mode=>({fbs:'FBS',fbw:'FBW（FBO）',unknown:'未明确归属'}[mode]);
  const bySku=[...skuGroups].map(([sku,group])=>({sku,name:models.get(sku)?.name || (sku==='__unallocated'?'未归属费用':sku),nm_id:models.get(sku)?.nm_id || '',...view(group),
    modes:[...detailGroups].filter(([key])=>key.startsWith(sku+'|')).map(([key,item])=>({fulfillment:key.split('|')[1],label:modeLabel(key.split('|')[1]),...view(item)}))}));
  bySku.sort((a,b)=>b.sales_count-a.sales_count || a.sku.localeCompare(b.sku));
  return {by_sku:bySku,by_fulfillment:['fbs','fbw','unknown'].filter(key=>modeGroups.has(key)).map(key=>({fulfillment:key,label:modeLabel(key),...view(modeGroups.get(key))})),
    shared_costs:{cash_ads_rub:money(dec(input.cash_ads_rub)),reviews_cny:money(dec(input.costs_cny.reviews)),total_cny:money(dec(input.cash_ads_rub)*rate/SCALE+dec(input.costs_cny.reviews))},
    cost_models:info.cost_models,allocation_note:'广告与测评按 SKU 归属，未拆分到 FBS / FBW；履约贡献扣除平台费用及商品成本，共用费用单独列示。分项各自保留两位小数，利润合计按原始精度计算。'};
}
