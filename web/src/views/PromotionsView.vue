<script setup>
import {ref,computed,onMounted,onBeforeUnmount,watch} from 'vue';
import {ElMessage} from 'element-plus';
import {api} from '../api.js';
import {workspace} from '../workspace.js';
import {useWsStore} from '../stores/ws.js';
import {csvCell} from '../utils/dashboard.js';
import AppIcon from '../components/AppIcon.vue';
import OzonPromotions from './OzonPromotionsView.vue';
import {promotionPhase,rankPromotions,promotionDisplayName,storeParticipationLabel,itemParticipationLabel} from '../utils/promotions.js';
const ws=useWsStore(),data=ref(null),detail=ref(null),loading=ref(false),detailLoading=ref(false),syncing=ref(false),error=ref(''),detailError=ref('');
const selected=ref(''),q=ref(''),show=ref('all'),page=ref(1);
const activityQuery=ref(''),activityPhase=ref(''),joinedOnly=ref(false);
let controller,detailController,timer,disposed=false;
const phase=promotionPhase;
const allActivities=computed(()=>rankPromotions(data.value?.promotions || []));
const activities=computed(()=>allActivities.value.filter(p=>{
 const text=activityQuery.value.trim().toLowerCase();
 return (!text || [p.name,promotionDisplayName(p),p.id].some(v=>String(v).toLowerCase().includes(text))) && (!activityPhase.value || phase(p)===activityPhase.value) && (!joinedOnly.value || p.store_state==='joined');
}));
const promotion=computed(()=>detail.value?.promotion);
const rows=computed(()=>{
  const query=q.value.trim().toLowerCase();
  return (detail.value?.rows || []).filter(r=>(!query || [r.nm_id,r.vendor_code,r.title,r.alias].some(v=>String(v).toLowerCase().includes(query)))
    && (show.value!=='reported'||r.reported) && (show.value!=='joined'||r.in_action===true) && (show.value!=='available'||r.in_action===false));
});
const pageRows=computed(()=>rows.value.slice((page.value-1)*100,page.value*100));
const money=v=>v==null?'—':Number(v).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const range=(r,value)=>value?.min==null?'—':`${r.currency || ''} ${money(value.min)}${value.min!==value.max?' – '+money(value.max):''}`;
const percent=v=>v==null?'—':v+'%';
const time=v=>v?new Date(v).toLocaleString('zh-CN',{hour12:false}):'尚未同步';
const participation=r=>itemParticipationLabel(r,promotion.value);
const count=v=>v==null?'—':Number(v).toLocaleString('zh-CN');
function selectActivity(row){selected.value=String(row.id);loadDetail(true);}
async function load(){
  if(workspace.value!=='wb')return;
  controller?.abort();const request=new AbortController();controller=request;loading.value=true;error.value='';
  try {
    const result=await api.wbPromotions({signal:request.signal});if(disposed||request.signal.aborted)return;data.value=result;
    if(!result.promotions.some(p=>String(p.id)===selected.value)){
      const first=rankPromotions(result.promotions)[0];
      selected.value=first?String(first.id):'';
    }
    if(selected.value)await loadDetail();else detail.value=null;
  }catch(e){if(!request.signal.aborted)error.value=e.message;}finally{if(controller===request)loading.value=false;}
}
async function loadDetail(reset=false){
  detailController?.abort();const request=new AbortController();detailController=request;detailLoading.value=true;detailError.value='';
  if(reset){detail.value=null;page.value=1;q.value='';}
  try {
    const result=await api.wbPromotionDetail(selected.value,{signal:request.signal});if(disposed||request.signal.aborted)return;
    detail.value=result;
    if(reset)show.value='all';
    page.value=Math.min(page.value,Math.max(1,Math.ceil(rows.value.length/100)));
  }catch(e){if(!request.signal.aborted)detailError.value=e.message;}finally{if(detailController===request)detailLoading.value=false;}
}
async function sync(){
  syncing.value=true;
  try {const result=await api.runJob('wb:promotions');await load();
    if(result.skipped)ElMessage.info('活动正在同步，请稍候刷新');
    else if(data.value?.coverage?.failedActivities)ElMessage.warning('活动和后台价格已更新，部分活动门槛读取失败，请查看活动提示');
    else ElMessage.success('后台价格与活动门槛已同步');
  }catch(e){ElMessage.error(e.message);await load();}finally{syncing.value=false;}
}
function exportRows(){
  const lines=[['活动编号','活动名称','WB编码','商家货号','商品','参与状态','后台原价最低','后台原价最高','商家折扣%','后台折后最低','后台折后最高','后台币种','活动门槛价','门槛币种','活动要求折扣%','活动接口当前价格','活动接口当前折扣%'],...rows.value.map(r=>[selected.value,promotion.value?.name,r.nm_id,r.vendor_code,r.alias || r.title,participation(r),r.original.min,r.original.max,r.discount,r.discounted.min,r.discounted.max,r.currency,r.threshold,r.threshold_currency,r.required_discount,r.calendar_price,r.calendar_discount])];
  const url=URL.createObjectURL(new Blob(['\uFEFF'+lines.map(row=>row.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8;'}));
  const a=document.createElement('a');a.href=url;a.download=`Haiwo_WB促销_${selected.value}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
watch([q,show],()=>{page.value=1;});
watch(()=>ws.changeTick,()=>{clearTimeout(timer);timer=setTimeout(load,1200);});
onMounted(load);onBeforeUnmount(()=>{disposed=true;controller?.abort();detailController?.abort();clearTimeout(timer);});
</script>
<template>
  <OzonPromotions v-if="workspace==='ozon'"/>
  <div v-else class="page promotions-page">
    <el-alert v-if="workspace!=='wb'" title="当前促销活动功能已接入 WB，请切换至 WB 工作区。" type="info" :closable="false"/>
    <template v-else>
      <div class="promotion-toolbar"><div><strong>活动价格对照</strong><p>同步 WB 后台价格、活动门槛和参与状态；每 30 分钟自动更新。</p></div><div><el-button @click="load" :loading="loading">刷新列表</el-button><el-button @click="exportRows" :disabled="!rows.length || detailLoading"><AppIcon name="download" :size="14"/>导出筛选结果</el-button><el-button type="primary" @click="sync" :loading="syncing || data?.job?.running"><AppIcon name="sync" :size="14"/>同步价格与活动</el-button></div></div>
      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon/>
      <el-alert v-if="data?.job?.lastError" :title="'最近同步失败，以下保留上次成功的数据：'+data.job.lastError" type="warning" :closable="false" show-icon/>
      <el-alert v-else-if="data?.coverage?.failedActivities" :title="`${data.coverage.failedActivities} 个活动门槛读取失败，选择活动可查看具体原因；其余价格与活动已更新。`" type="warning" :closable="false" show-icon/>
      <section class="panel activity-overview">
        <div class="activity-overview-heading"><div><h3>活动总览</h3><p>普通活动、自动促销分别列出，点击活动查看商品与价格；表格内可滚动查看其他活动。</p></div><span>范围内 {{ data?.promotions?.length || 0 }} 个活动</span></div>
        <div class="activity-filters"><el-input v-model="activityQuery" placeholder="搜索活动，例如：双十一" clearable/><el-select v-model="activityPhase" placeholder="全部活动阶段" clearable><el-option v-for="v in ['进行中','即将开始','已结束']" :key="v" :value="v" :label="v"/></el-select><el-checkbox v-model="joinedOnly">只看店铺已参加</el-checkbox><span>当前显示 {{ activities.length }} 个</span></div>
        <el-table :data="activities" row-key="id" :max-height="330" v-loading="loading && !data" @row-click="selectActivity" :row-class-name="({row})=>String(row.id)===selected?'selected-promotion':''" empty-text="没有匹配活动，可调整筛选或重新同步">
          <el-table-column label="活动名称 / 编号" min-width="300"><template #default="{row}"><strong class="activity-title">{{ promotionDisplayName(row) }}</strong><div class="cell-note">WB 原名：{{ row.name }} · {{ row.id }}</div></template></el-table-column>
          <el-table-column label="阶段" width="90"><template #default="{row}">{{ phase(row) }}</template></el-table-column>
          <el-table-column label="类型" width="90"><template #default="{row}">{{ row.type==='auto'?'自动促销':'普通活动' }}</template></el-table-column>
          <el-table-column label="WB已参与" width="100" align="right"><template #default="{row}"><strong :class="{'joined-count':row.joined_count>0}">{{ count(row.joined_count) }}</strong></template></el-table-column>
          <el-table-column label="可选未参与" width="110" align="right"><template #default="{row}">{{ count(row.not_joined_count) }}</template></el-table-column>
          <el-table-column label="店铺活动状态" min-width="140"><template #default="{row}"><el-tag :type="row.store_state==='joined'?'success':'info'">{{ storeParticipationLabel(row) }}</el-tag></template></el-table-column>
          <el-table-column label="操作" width="75"><template #default="{row}"><el-button link type="primary" @click.stop="selectActivity(row)">{{ String(row.id)===selected?'当前':'查看' }}</el-button></template></el-table-column>
        </el-table>
        <p class="activity-overview-note">参与数量直接来自 WB 活动级统计；点击活动切换下方商品价格表。</p>
      </section>
      <el-alert v-if="detailError" :title="detailError" type="error" :closable="false" show-icon/>
      <el-alert v-if="promotion?.threshold_state==='unsupported'" title="自动促销的单品名单和门槛未通过此接口提供。下方“单品待确认”不表示未参与，店铺是否参加及数量以上方 WB 统计为准。" type="info" :closable="false" show-icon/>
      <el-alert v-else-if="promotion?.threshold_state==='error'" :title="'本活动门槛本次读取失败：'+promotion.threshold_error+'。如存在旧门槛，仅供对照；最后成功时间：'+time(promotion.threshold_at)" type="warning" :closable="false" show-icon/>
      <section class="panel promotion-products" v-if="selected">
        <div class="promotion-product-filters"><el-input v-model="q" placeholder="搜索商品、别名、商家货号或 WB 编码" clearable/><el-select v-model="show" :disabled="promotion?.threshold_state==='unsupported'"><el-option label="仅单品状态已确认" value="reported"/><el-option label="已确认参与商品" value="joined"/><el-option label="已确认未参与商品" value="available"/><el-option label="全部 WB 商品" value="all"/></el-select><span>共 {{ rows.length }} 个商品 · 每页 100 个</span></div>
        <el-table :data="pageRows" v-loading="detailLoading" row-key="nm_id" :max-height="650" empty-text="WB 未返回匹配商品；可切换“全部 WB 商品”查看后台价格。">
          <el-table-column label="WB 商品" min-width="260"><template #default="{row}"><strong class="promo-product-name">{{ row.alias || row.title }}</strong><div class="cell-note">{{ row.vendor_code }} · WB {{ row.nm_id }}</div></template></el-table-column>
          <el-table-column label="后台原价" min-width="125" align="right"><template #default="{row}">{{ range(row,row.original) }}</template></el-table-column>
          <el-table-column label="商家折扣" width="100" align="right"><template #default="{row}">{{ percent(row.discount) }}</template></el-table-column>
          <el-table-column label="后台折后价" min-width="130" align="right"><template #default="{row}"><strong>{{ range(row,row.discounted) }}</strong></template></el-table-column>
          <el-table-column label="活动门槛价" min-width="135" align="right"><template #default="{row}"><strong class="threshold-price">{{ row.threshold==null?'—':(row.threshold_currency || '')+' '+money(row.threshold) }}</strong></template></el-table-column>
          <el-table-column label="活动要求折扣" width="120" align="right"><template #default="{row}">{{ percent(row.required_discount) }}</template></el-table-column>
          <el-table-column label="单品参与状态" min-width="210"><template #default="{row}"><el-tag :type="row.in_action===true?'success':row.in_action===false?'warning':'info'">{{ participation(row) }}</el-tag></template></el-table-column>
        </el-table>
        <div class="promotion-pagination"><span>{{ promotion?.threshold_state==='unsupported'?'活动资料同步：':'门槛最后成功同步：' }}{{ time(promotion?.threshold_state==='unsupported'?promotion?.synced_at:promotion?.threshold_at) }}{{ promotion?.threshold_state==='unsupported'?'（此活动不提供门槛明细）':'' }}</span><el-pagination v-model:current-page="page" :page-size="100" :total="rows.length" layout="total,prev,pager,next"/></div>
        <p class="promotion-footnote">后台原价、商家折扣和折后价来自 WB 价格接口；门槛价与活动要求折扣按 WB 活动接口返回值分别展示。店铺参与统计与单品参与状态分开。未返回单品名单时标记“待确认”，不会当作未参与；不从总参与数推断每个商品。未返回门槛显示“—”，不代表 0 元；同步仅更新 Haiwo 展示，不会报名或修改后台价格。</p>
      </section>
    </template>
  </div>
</template>
<style scoped>
.activity-overview-heading{display:flex;align-items:center;justify-content:space-between;gap:16px}.activity-overview-heading h3{margin-bottom:7px}.activity-overview-heading p,.activity-overview-heading>span{font-size:11px;color:#9c8ba8;line-height:1.8;margin:0}.activity-filters{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:18px 0}.activity-filters .el-input{width:260px}.activity-filters .el-select{width:155px}.activity-filters>span{margin-left:auto;font-size:10px;color:#a393af}.activity-title{font-size:12px;color:#493451}.activity-overview :deep(.selected-promotion td.el-table__cell){background:#f5efff}.activity-overview :deep(.el-table__row){cursor:pointer}.joined-count{color:#229b77}.activity-overview-note{font-size:10px;color:#aa98b3;line-height:1.8;margin:14px 0 0}

.promotion-toolbar{display:flex;justify-content:space-between;gap:18px;align-items:center;margin-bottom:20px}.promotion-toolbar strong{font-size:16px}.promotion-toolbar p{font-size:11px;color:#9688a2;margin:8px 0 0}.promotion-toolbar>div:last-child{display:flex;gap:8px;flex-wrap:wrap}.promotion-toolbar .el-button+.el-button{margin-left:0}.promotion-toolbar svg{margin-right:5px}.promotions-page>.el-alert{margin-bottom:16px}.promotion-product-filters{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:20px}.promotion-product-filters .el-input{width:310px}.promotion-product-filters .el-select{width:190px}.promotion-product-filters>span{margin-left:auto;color:#a293ad;font-size:11px}.promo-product-name{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:12px;font-weight:600;color:#4a365b}.cell-note{font-size:10px;color:#a193ac;margin-top:6px}.threshold-price{color:#8b3df0}.promotion-pagination{display:flex;justify-content:space-between;gap:18px;flex-wrap:wrap;align-items:center;margin-top:20px}.promotion-pagination>span{color:#ac9bb8;font-size:10px}.promotion-footnote{font-size:10px;color:#ab9ab6;line-height:1.9;margin:20px 0 0}@media(max-width:1000px){.promotion-toolbar{align-items:flex-start;flex-direction:column}.promotion-product-filters .el-input{width:100%}.promotion-product-filters>span{margin-left:0}}
</style>
