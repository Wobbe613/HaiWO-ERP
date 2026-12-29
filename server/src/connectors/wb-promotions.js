import {config} from '../config.js';
import {requestJson} from './http.js';
import {collectPromotionPages,promotionArray,mergePromotionDetails} from '../domain/wb-promotions.js';
let pending=Promise.resolve(),lastAt=0;
function get(path,params) {
  const result=pending.then(async()=>{
    if(!config.wb.token)throw new Error('尚未配置 WB 令牌');
    const gap=Date.now()-lastAt;if(gap<1000)await new Promise(resolve=>setTimeout(resolve,1000-gap));
    lastAt=Date.now();
    return requestJson(config.wb.calendarUrl+path+'?'+params,{headers:{Authorization:config.wb.token},platform:'wb',minRequestGapMs:1000});
  });pending=result.catch(()=>{});return result;
}
export async function fetchWbPromotionCalendar() {
  const now=Date.now(),dateFrom=new Date(now-90*86400000).toISOString().replace(/\.\d{3}Z$/,'Z'),dateTo=new Date(now+90*86400000).toISOString().replace(/\.\d{3}Z$/,'Z');
  const list=await collectPromotionPages(page=>get('/api/v1/calendar/promotions',new URLSearchParams({startDateTime:dateFrom,endDateTime:dateTo,allPromo:'true',...page})),'promotions');
  const detailed=new Map();
  for(let i=0;i<list.length;i+=100) {
    const params=new URLSearchParams();for(const promo of list.slice(i,i+100))params.append('promotionIDs',promo.id);
    const rows=promotionArray(await get('/api/v1/calendar/promotions/details',params),'promotions');
    for(const row of rows)detailed.set(String(row.id),row);
  }
  const promotions=mergePromotionDetails(list,[...detailed.values()],now);
  const results=[];
  for(const promo of promotions) {
    if(promo.type==='auto'){results.push({id:promo.id,state:'unsupported',rows:[]});continue;}
    if(promo.details_missing){results.push({id:promo.id,state:'error',error:'WB 已结束活动未返回历史明细'});continue;}
    try {
      if(promo.type!=='regular')throw new Error('WB 返回了尚未支持的活动类型');
      const rows=[];
      for(const inAction of [true,false])rows.push(...await collectPromotionPages(page=>get('/api/v1/calendar/promotions/nomenclatures',new URLSearchParams({promotionID:promo.id,inAction,...page})),'nomenclatures'));
      results.push({id:promo.id,state:'ready',rows});
    }catch(error){results.push({id:promo.id,state:'error',error:error.message});}
  }
  return {promotions,results,dateFrom,dateTo};
}
