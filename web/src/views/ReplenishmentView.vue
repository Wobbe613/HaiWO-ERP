<script setup>
import ProductImage from '../components/ProductImage.vue';
import {ref,computed,onMounted,onBeforeUnmount,watch} from 'vue';
import {api} from '../api.js';
import {workspace} from '../workspace.js';
import {useWsStore} from '../stores/ws.js';
import AppIcon from '../components/AppIcon.vue';
const ws=useWsStore(),data=ref(null),loading=ref(false),error=ref('');
const q=ref(''),filter=ref('all'),page=ref(1);
let controller,timer,disposed=false;
const rows=computed(()=>(data.value?.rows || []).filter(r=>{
 const query=q.value.trim().toLowerCase();
 return (!query || [r.name,r.alias,r.offer_id,r.pid].some(v=>String(v || '').toLowerCase().includes(query)))
  && (filter.value!=='restock' || r.suggested_qty>0) && (filter.value!=='risk' || r.risk_warning) && (filter.value!=='unknown' || r.available==null);
}));
const pageRows=computed(()=>rows.value.slice((page.value-1)*100,page.value*100));
const number=v=>v==null?'—':Number(v).toLocaleString('zh-CN',{maximumFractionDigits:1});
const coverage=r=>r.coverage_days==null?(r.risk==='no_orders'?'暂无去化速度':'—'):number(r.coverage_days)+' 天';
const riskLabel=r=>({slow:'滞销风险 · 超过90天',no_orders:'滞销风险 · 近7天无订单',stock_unknown:'库存待确认',orders_unknown:'订单数据待确认',no_demand:'暂无订单需求',normal:'90天以内'})[r.risk];
const syncErrors=computed(()=>(data.value?.jobs || []).filter(j=>j.lastError));
async function load(){
 controller?.abort();const request=new AbortController();controller=request;loading.value=true;error.value='';
 try{const result=await api.replenishment({signal:request.signal});if(!disposed && !request.signal.aborted)data.value=result;}
 catch(e){if(!disposed && !request.signal.aborted)error.value=e.message;}
 finally{if(controller===request)loading.value=false;}
}
watch([q,filter],()=>{page.value=1;});
watch(()=>ws.changeTick,()=>{clearTimeout(timer);timer=setTimeout(load,1000);});
onMounted(load);onBeforeUnmount(()=>{disposed=true;controller?.abort();clearTimeout(timer);});
</script>
<template>
 <div class="page replenishment-page">
  <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon/>
  <el-alert v-for="job in syncErrors" :key="job.name" :title="'最近同步失败，以下按已缓存数据估算：'+job.lastError" type="warning" :closable="false" show-icon/>
  <el-alert v-if="data?.invalid_orders" title="部分订单的商品或数量信息不完整，受影响平台的备货建议暂不计算，请先检查订单同步。" type="warning" :closable="false" show-icon/>
  <el-alert v-if="data?.orders_complete===false" title="最近 7 个完整自然日的订单尚未完整覆盖，暂不计算备货量和售完天数，请先检查订单同步。" type="warning" :closable="false" show-icon/>
  <div class="card-row plan-summary">
   <div class="stat-card"><div class="label">需补货 SKU</div><div class="value">{{ data?.summary?.needs_restock ?? '—' }}</div><div class="sub">按五周最低备货量计算</div></div>
   <div class="stat-card"><div class="label">最低补货合计</div><div class="value">{{ number(data?.summary?.suggested_qty) }}<small>件</small></div><div class="sub">已扣除已知库存与台账在途 · 库存未知的不计入</div></div>
   <div class="stat-card"><div class="label">滞销风险 SKU</div><div class="value risk-total">{{ data?.summary?.risk_count ?? '—' }}</div><div class="sub">预计售完超过 90 天，或有库存但近期无订单</div></div>
  </div>
  <section class="panel plan-panel">
   <div class="plan-heading"><div><h3>五周最低备货建议</h3><p>最低备货量 = 每周有效订单件数 × 5（35 天头程）</p><span v-if="data?.range">订单周期：{{ data.range.start }} — {{ data.range.end }} · 莫斯科时间 · 最近 7 个完整自然日</span></div><el-button @click="load" :loading="loading">刷新建议</el-button></div>
   <div class="plan-filters"><el-input v-model="q" placeholder="搜索商品、商家货号或平台编码" clearable/><el-select v-model="filter" aria-label="补货建议筛选"><el-option value="all" label="全部 SKU"/><el-option value="restock" label="需要补货"/><el-option value="risk" label="滞销风险"/><el-option value="unknown" label="库存待确认"/></el-select><span>共 {{ rows.length }} 个 SKU · 每页 100 个</span></div>
   <el-table :data="pageRows" row-key="pid" v-loading="loading" :max-height="650" empty-text="没有匹配的 SKU，可调整筛选或同步商品与订单">
    <el-table-column label="产品信息" min-width="220"><template #default="{row}"><div class="plan-product"><ProductImage :src="row.image_url || ''" fit="cover"><template #error><div class="plan-photo-empty"><AppIcon name="box" :size="20"/></div></template></ProductImage><div><strong>{{ row.alias || row.name || row.offer_id || '待补充商品资料' }}</strong><span>{{ row.offer_id || '未返回商家货号' }}</span><small>{{ workspace==='wb'?'WB':'Ozon SKU' }} {{ row.pid }}</small></div></div></template></el-table-column>
    <el-table-column label="每周订单" width="80" align="right"><template #default="{row}"><strong>{{ number(row.weekly_units) }} 件</strong><div class="plan-cell-note">{{ number(row.weekly_orders) }} 单</div></template></el-table-column>
    <el-table-column label="五周最低备货" width="95" align="right"><template #default="{row}"><strong class="plan-target">{{ number(row.minimum_qty) }}</strong><div class="plan-cell-note">件 · 周订单 × 5</div></template></el-table-column>
    <el-table-column label="当前库存" width="85" align="right"><template #default="{row}">{{ number(row.available) }}<div class="plan-cell-note">{{ row.available==null?'未返回记录':workspace==='wb'?'FBW 可售':'已返回库存' }}</div></template></el-table-column>
    <el-table-column label="台账在途" width="75" align="right"><template #default="{row}">{{ number(row.inbound) }}</template></el-table-column>
    <el-table-column label="最低需补" width="90" align="right"><template #default="{row}"><strong :class="{'plan-shortage':row.suggested_qty>0}">{{ number(row.suggested_qty) }}</strong><div v-if="row.suggested_qty==null" class="plan-cell-note">数据待确认</div></template></el-table-column>
    <el-table-column label="预计售完" width="100" align="right"><template #default="{row}"><span :class="{'plan-risk':row.risk_warning}">{{ coverage(row) }}</span></template></el-table-column>
    <el-table-column label="风险提示" min-width="150"><template #default="{row}"><el-tag :type="row.risk_warning?'warning':row.risk==='normal'?'success':'info'">{{ riskLabel(row) }}</el-tag></template></el-table-column>
   </el-table>
   <div class="plan-pagination"><span>所有 SKU 均保留展示；缺少库存记录时不直接按 0 件计算。</span><el-pagination v-model:current-page="page" :page-size="100" :total="rows.length" layout="prev,pager,next" hide-on-single-page/></div>
   <p class="plan-footnote">按已采集的下单记录统计商品件数，排除取消、退货与拒绝订单，不用成交销量替代订单需求。最低需补 = max(0，五周最低备货 − 当前库存 − 台账在途)，仅作为 35 天的最低量。</p>
   <p class="plan-footnote">预计售完天数 = 当前库存 ÷（每周订单件数 ÷ 7），不含在途；超过 90 天提示滞销风险。有库存但近 7 天没有有效订单时单独提示风险，不虚构预计天数。只计算平台仓订单及库存，不含 FBS；台账在途只计已发运、在途或部分入库采购单的未收数量，草稿不抵扣。</p>
   <p v-if="data?.unmatched_inbound" class="plan-footnote plan-risk">有 {{ data.unmatched_inbound }} 条在途记录未能匹配 SKU，未用于抵扣补货量，请核对采购货号。</p>
  </section>
 </div>
</template>
<style scoped>
.replenishment-page>.el-alert{margin-bottom:16px}.plan-summary .value small{font-size:11px;font-weight:400;color:#a293ae;margin-left:8px}.plan-summary .value.risk-total{color:#d49a39}.plan-heading{display:flex;align-items:center;justify-content:space-between;gap:18px}.plan-heading h3{margin:0 0 10px}.plan-heading p{font-size:12px;color:#8c789e;margin:0 0 8px}.plan-heading>div>span{font-size:10px;color:#a899b4}.plan-filters{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:23px 0 18px}.plan-filters .el-input{width:300px}.plan-filters .el-select{width:150px}.plan-filters>span{margin-left:auto;font-size:10px;color:#a293ad}.plan-product{display:flex;align-items:center;gap:12px;padding:8px 0}.plan-product .el-image{width:48px;height:64px;flex-shrink:0;border:1px solid #eee8f4;border-radius:7px;background:#faf8fe}.plan-photo-empty{height:100%;display:grid;place-items:center;color:#baa9cd}.plan-product>div{min-width:0}.plan-product strong{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:#493457;font-size:11px;line-height:1.8;font-weight:600}.plan-product span{display:block;font-size:10px;color:#8b3df0;margin-top:5px}.plan-product small{display:block;font-size:9px;color:#aa9ab5}.plan-cell-note{font-size:9px;color:#a899b2;line-height:1.8;margin-top:5px}.plan-target{color:#8b3df0}.plan-shortage{color:#d57b3a}.plan-risk{color:#b9832b}.plan-pagination{display:flex;align-items:center;justify-content:space-between;margin-top:20px;gap:16px;flex-wrap:wrap}.plan-pagination>span{font-size:10px;color:#aa9bb5}.plan-footnote{font-size:10px;color:#aa9ab5;line-height:1.9;margin:14px 0 0}@media(max-width:900px){.plan-filters .el-input{width:100%}.plan-summary{grid-template-columns:1fr}.plan-filters>span{margin-left:0}}
</style>
