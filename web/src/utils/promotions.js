export function promotionPhase(p,now=Date.now()) {
  return now<Date.parse(p.startDateTime)?'即将开始':now>Date.parse(p.endDateTime)?'已结束':'进行中';
}
export function rankPromotions(promotions,now=Date.now()) {
  const phaseRank={'进行中':0,'即将开始':1,'已结束':2};
  return [...promotions].sort((a,b)=>phaseRank[promotionPhase(a,now)]-phaseRank[promotionPhase(b,now)] || (b.joined_count ?? -1)-(a.joined_count ?? -1) || String(b.startDateTime).localeCompare(String(a.startDateTime)));
}
export function promotionDisplayName(p) {
  const replacements=[['11.11','双十一'],['максимум заказов','订单冲刺'],['дополнительный бустинг','额外加推'],['хиты','热销商品'],['большой выбор','丰富选择'],['выгодные предложения','超值优惠'],['(автоматические скидки)','（自动促销）']];
  let name=p.name || '';
  for(const [from,to] of replacements)name=name.replace(from,to);
  return name==='Новинки'?'新品活动':name;
}
export function storeParticipationLabel(p) {
  if(p?.details_missing)return '历史统计未返回';
  return ({joined:'店铺已参加',not_joined:'后台参与数为 0',no_items:'未返回适用商品',unknown:'店铺状态待确认'})[p?.store_state] || '店铺状态待确认';
}
export function itemParticipationLabel(row,promo) {
  if(promo?.threshold_state==='error')return '上次记录 · 当前待确认';
  if(row.in_action===true)return '该商品已参与';
  if(row.in_action===false)return '该商品未参与（后台明细）';
  return promo?.store_state==='joined'?'店铺已参加 · 单品待确认':'单品参与状态待确认';
}
