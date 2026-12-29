<script setup>
import { ref,computed,onMounted,onBeforeUnmount } from 'vue';
import { api } from '../api.js';
import { workspace } from '../workspace.js';
import FinanceView from './FinanceView.vue';
import ProfitEstimateView from './ProfitView.vue';
import MonthlyFinanceAnalysis from '../components/MonthlyFinanceAnalysis.vue';

const tab=ref('gross'),reports=ref([]),month=ref(''),report=ref(null),loading=ref(false),error=ref('');
const recordKind=ref('sale'),recordFulfillment=ref(''),query=ref(''),page=ref(1);
let controller,disposed=false;
const labels={sale:'销售',return:'退货',delivery:'配送',fine:'罚款',storage:'仓储',handling:'移库与处理补偿',pvz:'自提点补偿',loyalty:'忠诚计划补偿'};
const filtered=computed(()=>(report.value?.records || []).filter(row=>(!recordKind.value || row.kind===recordKind.value)&&(!recordFulfillment.value || (row.fulfillment || 'unknown')===recordFulfillment.value)&&(!query.value || `${row.sku} ${row.srid}`.toLowerCase().includes(query.value.trim().toLowerCase()))));
const recordRows=computed(()=>filtered.value.slice((page.value-1)*100,page.value*100));
const money=value=>value==null?'—':Number(value).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const monthLabel=value=>value?`${value.slice(0,4)} 年 ${Number(value.slice(5))} 月`:'';
async function loadReport() {
  controller?.abort(); const request=new AbortController();controller=request;
  loading.value=true;error.value='';report.value=null;page.value=1;
  try {
    const data=await api.monthlyFinanceDetail(month.value,{signal:request.signal});
    if (!disposed && !request.signal.aborted) report.value=data.report;
  } catch(e) { if (!request.signal.aborted && !disposed) error.value=e.message || '读取月度核算失败'; }
  finally { if(controller===request)loading.value=false; }
}
async function load() {
  if(workspace.value!=='wb')return;
  loading.value=true;error.value='';
  try {
    const data=await api.monthlyFinance();if(disposed)return;
    reports.value=data.rows;
    if(!reports.value.length){report.value=null;return;}
    if(!reports.value.some(row=>row.month===month.value))month.value=reports.value[0].month;
    await loadReport();
  } catch(e) { if(!disposed)error.value=e.message || '读取月度核算失败'; }
  finally { if(!disposed)loading.value=false; }
}
onMounted(load);
onBeforeUnmount(()=>{disposed=true;controller?.abort();});
</script>

<template>
  <ProfitEstimateView v-if="workspace!=='wb'" />
  <div v-else class="page monthly-finance">
    <el-tabs v-model="tab">
      <el-tab-pane label="销售毛利润" name="gross" />
      <el-tab-pane label="历史月度核算" name="monthly" />
      <el-tab-pane label="历史单品与履约" name="analysis" />

    </el-tabs>
    <FinanceView v-if="tab==='gross'" analysis />
    <div v-else v-loading="loading">
      <div class="panel report-toolbar">
        <div><strong>WB 月度财务核算</strong><p>按原始财务账单核对收入、费用与成本</p></div>
        <div class="report-controls"><el-select v-model="month" aria-label="核算月份" placeholder="选择核算月份" style="width:170px" :disabled="!reports.length" @change="loadReport"><el-option v-for="item in reports" :key="item.month" :label="monthLabel(item.month)" :value="item.month" /></el-select><el-button @click="load">刷新</el-button></div>
      </div>
      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
      <el-empty v-else-if="!report&&!loading" description="暂无已录入的月度核算记录" />
      <template v-if="report">
        <div class="report-caption"><span>{{ monthLabel(report.month) }} · 销售 {{ report.sales_count }} 笔 / 退货 {{ report.returns_count }} 笔 · {{ report.source_records }} 条账单记录</span><el-tag type="warning" size="small">暂算</el-tag></div>
        <MonthlyFinanceAnalysis v-if="tab==='analysis'" :report="report" />
        <template v-if="tab==='monthly'">
        <section class="report-cards" aria-label="月度财务核心指标">
          <article class="stat-card"><div class="label">商品结算款 · RUB</div><div class="value">{{ money(report.seller_sale_rub) }}</div><div class="sub">已扣销售端佣金 · 扣退款前</div></article>
          <article class="stat-card"><div class="label">平台应付净额 · RUB</div><div class="value">{{ money(report.payable_rub) }}</div><div class="sub">已扣退款、配送、罚款与仓储</div></article>
          <article class="stat-card"><div class="label">现金广告费 · RUB</div><div class="value">{{ money(report.cash_ads_rub) }}</div><div class="sub">另有 {{ money(report.promo_bonus_rub) }} 赠送推广金</div></article>
          <article class="stat-card profit-card"><div class="label">净利润（暂算）· CNY</div><div class="value" :class="{loss:report.profit_cny<0}">{{ money(report.profit_cny) }}</div><div class="sub">扣除表内已知费用与成本</div></article>
        </section>
        <section class="panel calculation-panel">
          <div class="calculation-title"><h3>利润核算明细</h3><span>本期固定汇率：1 RUB = {{ report.exchange_rate }} CNY</span></div>
          <el-table :data="report.lines" :row-class-name="({row})=>'finance-'+row.tone" size="small">
            <el-table-column prop="label" label="核算项目" min-width="220" />
            <el-table-column prop="currency" label="币种" width="85" />
            <el-table-column label="金额" width="170" align="right"><template #default="{row}"><strong>{{ money(row.amount) }}</strong></template></el-table-column>
            <el-table-column prop="note" label="核算说明" min-width="300" />
          </el-table>
        </section>
        <section class="panel notes-panel"><h3>本期核对说明</h3><ul><li v-for="(note,index) in report.notes" :key="index">{{ note }}</li></ul></section>
        <section class="panel records-panel">
          <div class="calculation-title"><h3>核算关联明细</h3><span>按结算记录日期归入当月 · 金额为 RUB</span></div>
          <div class="record-filters"><el-select v-model="recordKind" aria-label="财务记录类型" style="width:180px" @change="page=1"><el-option label="全部记录" value="" /><el-option v-for="(label,key) in labels" :key="key" :label="label" :value="key" /></el-select><el-select v-model="recordFulfillment" aria-label="账单履约类型" style="width:160px" @change="page=1"><el-option label="全部履约" value=""/><el-option label="FBS" value="fbs"/><el-option label="FBW（FBO）" value="fbw"/><el-option label="未明确归属" value="unknown"/></el-select><el-input v-model="query" placeholder="搜索 SKU 或订单号" clearable style="width:260px" @input="page=1" /><span>共 {{ filtered.length }} 条</span></div>
          <el-table :data="recordRows" size="small" :max-height="470">
            <el-table-column prop="date" label="日期" width="110" />
            <el-table-column prop="sku" label="SKU" min-width="160" />
            <el-table-column label="履约" width="110"><template #default="{row}">{{ {fbs:'FBS',fbw:'FBW（FBO）'}[row.fulfillment] || '未明确' }}</template></el-table-column>
            <el-table-column label="类型" width="135"><template #default="{row}">{{ labels[row.kind] }}</template></el-table-column>
            <el-table-column prop="N" label="数量" width="70" align="right" />
            <el-table-column label="商品应结额" width="130" align="right"><template #default="{row}">{{ money(row.kind==='return'?-row.AH:row.AH) }}</template></el-table-column>
            <el-table-column label="配送费" width="110" align="right"><template #default="{row}">{{ money(row.AK) }}</template></el-table-column>
            <el-table-column label="罚款" width="100" align="right"><template #default="{row}">{{ money(row.AO) }}</template></el-table-column>
            <el-table-column label="来源" min-width="230" show-overflow-tooltip><template #default="{row}">{{ row.file }} · {{ row.row }}</template></el-table-column>
          </el-table>
          <el-pagination v-model:current-page="page" :page-size="100" :total="filtered.length" layout="total, prev, pager, next" />
        </section>
        <section class="panel source-panel"><h3>核算来源</h3><div v-for="source in report.sources" :key="source.name" class="source-file"><span>{{ source.name }}</span><small>{{ source.role==='ledger'?'原始财务账单':'成本、广告与测评核算表' }}</small></div><p class="saved-note">录入于 {{ new Date(report.created_at).toLocaleString('zh-CN',{hour12:false}) }} · {{ monthLabel(report.month) }}固定核算记录</p></section>
        </template>
      </template>
    </div>
  </div>
</template>

<style scoped>
.monthly-finance :deep(.el-tabs__header){margin-bottom:18px;}
.report-toolbar,.report-controls,.report-caption,.calculation-title,.record-filters{display:flex;align-items:center;gap:12px;}
.report-toolbar{justify-content:space-between;}.report-toolbar p{font-size:12px;color:#968aa3;margin:8px 0 0;}
.report-caption{justify-content:space-between;margin:18px 0;color:#8e819e;font-size:12px;}
.report-cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-bottom:22px;}
.report-cards .stat-card{min-width:0;padding:21px 20px;}.report-cards .value{font-size:27px;margin:13px 0 9px;}
.report-cards .label{font-size:12px;}.report-cards .sub{font-size:11px;line-height:1.6;color:#978aa5;}
.profit-card{background:linear-gradient(120deg,#fff,#faf5ff);border-color:#e4d2fc;}.profit-card .value{color:#8b3df0;}.profit-card .value.loss{color:#d94a4a;}
.calculation-title{justify-content:space-between;margin-bottom:18px;}.calculation-title h3,.notes-panel h3,.source-panel h3{margin:0;font-size:15px;}.calculation-title>span{font-size:11px;color:#968aa3;}
.calculation-panel :deep(.finance-subtotal){background:#faf8fd;font-weight:600;}.calculation-panel :deep(.finance-profit){background:#f4ebff;color:#8031d9;font-weight:700;}
.notes-panel ul{padding-left:18px;margin-bottom:0;color:#82728f;font-size:12px;line-height:2;}.record-filters{margin-bottom:16px;flex-wrap:wrap;}.record-filters>span{font-size:12px;color:#968aa3;margin-left:auto;}
.records-panel .el-pagination{justify-content:flex-end;margin-top:16px;}.source-file{display:flex;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid #f1edf5;font-size:12px;}.source-file small,.saved-note{font-size:11px;color:#a294af;}.saved-note{margin-bottom:0;}
@media(max-width:1100px){.report-cards{grid-template-columns:repeat(2,minmax(0,1fr));}.report-toolbar,.calculation-title{align-items:flex-start;flex-wrap:wrap;}}
@media(max-width:650px){.report-cards .value{font-size:22px;}.report-cards .stat-card{padding:15px;}.report-caption{align-items:flex-start;}.source-file{flex-direction:column;}}
</style>
