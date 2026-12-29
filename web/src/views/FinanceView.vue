<script setup>
import { workspacePath } from '../workspace.js';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api } from '../api.js';
import AppIcon from '../components/AppIcon.vue';
import { useWsStore } from '../stores/ws.js';
import WbGrossProfit from '../components/WbGrossProfit.vue';
import { moscowToday, moscowTime } from '../utils/moscow.js';
const props = defineProps({ analysis: Boolean });
const ws = useWsStore();

function recentDates(days) {
  const end = moscowToday();
  return [new Date(Date.parse(end) - (days - 1) * 86400000).toISOString().slice(0, 10), end];
}
const dateRange = ref(recentDates(92));
const page = ref(1);
const pageSize = ref(20);
const fulfillment=ref(''),search=ref('');
const data = ref(null);
const loading = ref(false);
const error = ref('');
let controller;
let disposed = false;

const summaries = computed(() => data.value?.summary || []);
const fields = [
  { key: 'goods_settlement', label: '商品应结额', note: '销售减退货，已扣平台佣金', icon: 'wallet', tone: 'purple' },
  { key: 'delivery', label: '物流费用', note: '平台报表物流费用', icon: 'truck', tone: 'blue' },
  { key: 'storage', label: '仓储费用', note: '平台报表仓储费用', icon: 'warehouse', tone: 'mint' },
  { key: 'other', label: '其它扣费', note: '罚款、扣款与验收费', icon: 'clipboard', tone: 'amber' },
];
const unknownRows = computed(() => summaries.value.reduce((sum, row) => sum + Number(row.unclassified_rows || 0), 0));
const resultRange = computed(() => data.value?.range ? `${data.value.range.start} — ${data.value.range.end}` : '尚未读取财务明细');
const count = value => value == null ? '—' : Number(value).toLocaleString('zh-CN');
const money = value => value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const time = moscowTime;
const periodName = value => value === 'daily' ? '日结明细' : value === 'weekly' ? '周结明细' : value || '平台报表';
function metricValue(row, key) {
  if (key !== 'other') return row[key];
  const values = [row.penalty, row.deduction, row.acceptance];
  return values.some(value => value == null || !Number.isFinite(Number(value))) ? null : values.reduce((sum, value) => sum + Number(value), 0);
}
function disabledDate(date) {
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return day > moscowToday();
}
function validDates() {
  if (!Array.isArray(dateRange.value) || dateRange.value.length !== 2) return '请选择开始和结束日期';
  const [start, end] = dateRange.value;
  const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
  return !Number.isFinite(days) || days < 1 || days > 92 ? '请选择 1 至 92 天的日期范围' : '';
}
async function load() {
  const validation = validDates();
  if (validation) { error.value = validation; return; }
  if (disposed) return;
  controller?.abort();
  const request = new AbortController();
  controller = request;
  loading.value = true;
  error.value = '';
  try {
    const [start, end] = dateRange.value;
    const result = await api.finance({ start, end, page: page.value, pageSize: pageSize.value,fulfillment:fulfillment.value,q:search.value }, { signal: request.signal });
    if (disposed || request.signal.aborted) return;
    data.value = result;
  } catch (e) {
    if (!disposed && !request.signal.aborted) error.value = e.message || '暂时无法读取 WB 财务明细';
  } finally {
    if (controller === request) loading.value = false;
  }
}
function query() { page.value = 1; load(); }
function inspectOrder(id) {
  search.value = id;
  query();
}
function preset(days) { dateRange.value = recentDates(days); query(); }
watch(() => ws.lastSync, message => { if (message?.job === 'wb:finance' && message.ok) load(); });
onMounted(load);
onBeforeUnmount(() => { disposed = true; controller?.abort(); });
</script>

<template>
  <div class="page finance-page">
    <section class="panel finance-toolbar" aria-label="WB 财务筛选">
      <div class="source-label"><el-tag class="tag-wb" size="small">WB</el-tag><span>已发布结算明细</span></div>
      <div class="finance-filters">
        <el-select v-model="fulfillment" aria-label="财务履约筛选" style="width:145px" @change="query"><el-option label="全部履约" value=""/><el-option label="FBS" value="fbs"/><el-option label="FBW（FBO）" value="fbw"/><el-option label="未明确归属" value="unknown"/></el-select>
        <el-input v-model="search" placeholder="SKU / WB 编码 / 订单号" style="width:210px" clearable @keyup.enter="query" @clear="query" />
        <div class="date-presets" role="group" aria-label="财务快捷日期"><button :disabled="loading" @click="preset(7)">近 7 天</button><button :disabled="loading" @click="preset(30)">近 30 天</button><button :disabled="loading" @click="preset(92)">近 92 天</button></div>
        <el-date-picker v-model="dateRange" type="daterange" value-format="YYYY-MM-DD" format="YYYY/MM/DD" range-separator="—" start-placeholder="开始日期" end-placeholder="结束日期" :clearable="false" :disabled="loading" :disabled-date="disabledDate" aria-label="财务日期范围" />
        <el-button type="primary" :loading="loading" @click="query"><AppIcon name="chart" :size="14" />查询明细</el-button>
      </div>
    </section>

    <div class="finance-notice"><AppIcon name="info" :size="16" /><p>按 WB 已发布的日结报告计算，日期采用莫斯科时间。应结额已扣佣金和收单费。切换 SKU、履约或订单筛选时，毛利仅统计匹配的账单行。</p></div>
    <div v-if="error" class="finance-error" role="alert"><AppIcon name="warning" :size="16" /><span>{{ error }}{{ data ? '。下方保留上次成功读取的数据。' : '' }}</span><button @click="load">重试</button></div>
    <div v-if="unknownRows" class="finance-warning" role="status"><AppIcon name="info" :size="16" /><span>所选期间有 {{ count(unknownRows) }} 条未分类记录，不能将当前分类金额视作完整结算总额。可在下方查看原始业务类型。</span></div>

    <div class="finance-caption"><span>{{ resultRange }}</span><span>原币展示 · 分币种汇总</span></div>
    <div v-if="loading && !data" class="panel"><el-skeleton :rows="3" animated /></div>
    <WbGrossProfit v-if="data?.profit" :data="data" :initial="props.analysis ? 'month' : 'order'" @detail="inspectOrder" />
    <section v-if="!props.analysis" class="finance-metrics" aria-label="WB 财务分类汇总">
      <article v-for="field in fields" :key="field.key" class="stat-card">
        <div class="finance-metric-top"><span class="label">{{ field.label }}</span><span class="metric-icon" :class="field.tone"><AppIcon :name="field.icon" :size="16" /></span></div>
        <div v-if="summaries.length" class="currency-values"><div v-for="row in summaries" :key="row.currency || 'unknown'" class="currency-value"><strong>{{ money(metricValue(row, field.key)) }}</strong><small>{{ row.currency || '币种未知' }}</small></div></div>
        <div v-else class="currency-values"><div class="currency-value"><strong>—</strong></div></div>
        <div class="sub">{{ field.note }}</div>
      </article>
      <article class="stat-card"><div class="finance-metric-top"><span class="label">结算记录</span><span class="metric-icon purple"><AppIcon name="orders" :size="16" /></span></div><div class="currency-values"><div class="currency-value"><strong>{{ count(data?.total) }}</strong><small>条</small></div></div><div class="sub"><span v-for="(row, index) in summaries" :key="row.currency || index">{{ index ? ' · ' : '' }}{{ row.currency || '币种未知' }} {{ count(row.rows) }} 条</span><span v-if="!summaries.length">所选期间的已采集记录</span></div></article>
    </section>

    <section v-if="!props.analysis" class="panel coverage-panel" aria-label="WB 财务采集覆盖">
      <div class="coverage-heading"><AppIcon name="sync" :size="15" /><strong>采集覆盖</strong><router-link :to="workspacePath('/sync')">查看同步任务<AppIcon name="arrow" :size="13" /></router-link></div>
      <div v-if="data?.coverage" class="coverage-details"><span>最近完整采集<strong>{{ time(data.coverage.completedAt) }}</strong></span><span>采集请求范围<strong>{{ data.coverage.dateFrom?.slice(0, 10) || '—' }} — {{ data.coverage.dateTo?.slice(0, 10) || '—' }}</strong></span><span>报表周期<strong>{{ periodName(data.coverage.period) }}</strong></span><span>该次采集<strong>{{ count(data.coverage.records) }} 条</strong></span></div>
      <p v-else class="muted coverage-empty">尚无完整采集记录。请在同步管理查看 wb:finance；WB 报表尚未发布的日期不会出现明细。</p>
    </section>

    <section v-if="!props.analysis || search" class="panel finance-detail-panel">
      <div class="panel-title"><div><h3>WB 结算明细</h3><p class="muted">本行毛利变动按结算明细逐笔列示，整单金额见上方每单汇总。</p></div><span class="finance-row-count">{{ count(data?.total) }} 条记录</span></div>
      <el-table :data="data?.rows || []" v-loading="loading" row-key="txn_id" table-layout="fixed" :max-height="560" style="width:100%" empty-text="所选期间暂无已发布且已采集的 WB 结算明细">
        <el-table-column label="记录日期" min-width="130" fixed="left"><template #default="{ row }"><span class="finance-date">{{ row.date?.slice(0, 10) || '—' }}</span></template></el-table-column>
        <el-table-column prop="operation" label="业务类型" min-width="155" show-overflow-tooltip />
        <el-table-column prop="sku" label="SKU" min-width="155" show-overflow-tooltip />
        <el-table-column prop="order_id" label="订单号 / 业务标识" min-width="180" show-overflow-tooltip />
        <el-table-column label="毛利变动 ₽" min-width="115" align="right"><template #default="{row}"><strong>{{ money(row.gross) }}</strong></template></el-table-column>
        <el-table-column label="商品成本 ₽" min-width="110" align="right"><template #default="{row}">{{ money(row.product_cost) }}</template></el-table-column>
        <el-table-column label="头程运费 ₽" min-width="110" align="right"><template #default="{row}">{{ money(row.freight) }}</template></el-table-column>
        <el-table-column prop="reason" label="费用说明" min-width="175" show-overflow-tooltip />
        <el-table-column prop="doc_type" label="单据类型" min-width="125" show-overflow-tooltip />
        <el-table-column prop="report_id" label="报表编号" min-width="135" show-overflow-tooltip />
        <el-table-column prop="row_id" label="明细编号" min-width="150" show-overflow-tooltip />
        <el-table-column prop="product_name" label="商品" min-width="200" show-overflow-tooltip />

        <el-table-column label="履约" min-width="105"><template #default="{row}">{{ {fbs:'FBS',fbw:'FBW（FBO）'}[row.fulfillment] || '未明确' }}</template></el-table-column>
        <el-table-column prop="nm_id" label="WB 商品编号" min-width="140" show-overflow-tooltip />
        <el-table-column label="数量" min-width="80" align="right"><template #default="{ row }">{{ count(row.quantity) }}</template></el-table-column>
        <el-table-column label="币种" min-width="80"><template #default="{ row }">{{ row.currency || '未知' }}</template></el-table-column>
        <el-table-column label="商品应结额" min-width="150" align="right"><template #default="{ row }"><strong class="settlement-value">{{ money(row.goods_settlement) }}</strong></template></el-table-column>
        <el-table-column v-for="field in [{key:'delivery',label:'物流'}, {key:'storage',label:'仓储'}, {key:'penalty',label:'罚款'}, {key:'deduction',label:'其它扣款'}, {key:'acceptance',label:'验收费'}, {key:'additional_payment',label:'补调扣款'}, {key:'points',label:'积分扣款'}, {key:'points_commission',label:'积分佣金'}, {key:'payment_schedule',label:'付款周期费用'}]" :key="field.key" :label="field.label" min-width="125" align="right"><template #default="{ row }">{{ money(row[field.key]) }}</template></el-table-column>
      </el-table>
      <div v-if="data && data.total > 0" class="finance-pagination"><el-pagination v-model:current-page="page" v-model:page-size="pageSize" :total="data.total" :page-sizes="[20, 50, 100]" :disabled="loading" layout="total, sizes, prev, pager, next" @current-change="load" @size-change="page = 1; load()" /></div>
      <div class="finance-table-note">商品与头程成本仅在销售行计入一次。WB 的配送与逆向物流按各自的结算日期列入毛利变动。</div>
    </section>
  </div>
</template>

<style scoped>
.finance-toolbar { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:15px 18px; margin-bottom:15px; }
.source-label { display:flex; align-items:center; gap:9px; color:#8e809b; font-size:11px; white-space:nowrap; }
.finance-filters { display:flex; flex-wrap:wrap; align-items:center; justify-content:flex-end; gap:10px; }
.finance-filters .el-button svg { margin-right:6px; }
.finance-filters :deep(.el-date-editor--daterange) { width:260px; flex-grow:0; }
.finance-filters :deep(.el-range-input) { font-size:11px; }
.date-presets { display:flex; gap:4px; }
.date-presets button { border:0; border-radius:5px; padding:7px 8px; font-size:10px; background:#f7f3fc; color:#9a80af; }
.date-presets button:disabled { opacity:.5; cursor:default; }
.finance-notice, .finance-error, .finance-warning { display:flex; align-items:flex-start; gap:9px; font-size:11px; line-height:1.8; padding:12px 15px; border-radius:8px; margin-bottom:16px; }
.finance-notice { color:#9582a7; background:#f2eef9; border:1px solid #e9e2f3; }
.finance-notice svg, .finance-error svg, .finance-warning svg { margin-top:2px; }
.finance-notice p { margin:0; }
.finance-error { color:#b75e7b; background:#fff0f4; border:1px solid #f2d8e1; }
.finance-warning { color:#a27d3b; background:#fff8eb; border:1px solid #eee1c5; }
.finance-error span { flex:1; }
.finance-error button { border:0; background:transparent; color:inherit; font-size:11px; }
.finance-caption { display:flex; justify-content:space-between; gap:12px; font-size:10px; color:#a494b3; margin-bottom:12px; }
.finance-metrics { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:14px; margin-bottom:20px; }
.finance-metrics .stat-card { min-width:0; padding:18px; }
.finance-metric-top { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.metric-icon { display:grid; place-items:center; width:27px; height:27px; border-radius:8px; }
.purple { color:#9956dd; background:#f5eefe; }
.blue { color:#6a95d9; background:#edf4ff; }
.mint { color:#4ba98d; background:#edf8f4; }
.amber { color:#d2a04a; background:#fff7e8; }
.currency-values { margin-top:12px; }
.currency-value { display:flex; flex-wrap:wrap; align-items:baseline; gap:6px; margin-top:7px; font-variant-numeric:tabular-nums; }
.currency-value strong { font-size:24px; font-weight:650; color:#574168; letter-spacing:-.5px; overflow-wrap:anywhere; }
.currency-value small { font-size:10px; color:#a997b8; }
.finance-metrics .sub { color:#a08faf; font-size:10px; line-height:1.8; margin-top:10px; }
.coverage-panel { padding:18px 21px; }
.coverage-heading { display:flex; align-items:center; gap:8px; color:#9a7db1; font-size:11px; }
.coverage-heading strong { color:#73617f; font-size:12px; font-weight:600; }
.coverage-heading a { display:inline-flex; align-items:center; gap:5px; margin-left:auto; color:#a38cb6; font-size:10px; }
.coverage-details { display:flex; flex-wrap:wrap; gap:18px 30px; padding-top:15px; }
.coverage-details > span { font-size:10px; color:#ae9cbb; }
.coverage-details strong { display:block; font-size:11px; color:#7e6b8d; margin-top:6px; font-weight:500; }
.coverage-empty { margin:12px 0 0; font-size:11px; }
.finance-detail-panel { padding:21px 0 0; overflow:hidden; }
.finance-detail-panel .panel-title { padding:0 22px; }
.finance-detail-panel .panel-title p { margin:7px 0 0; }
.finance-row-count { color:#af9ebd; font-size:10px; }
.finance-date { color:#9962ca; font-size:11px; font-weight:600; }
.settlement-value { font-weight:600; color:#78548e; font-variant-numeric:tabular-nums; }
.finance-pagination { display:flex; justify-content:flex-end; overflow:auto; padding:16px 20px; }
.finance-table-note { padding:13px 20px; border-top:1px solid #f1ebf6; color:#aa98b9; line-height:1.8; font-size:10px; }
@media (max-width:1300px) { .finance-metrics { grid-template-columns:repeat(3,minmax(0,1fr)); } .finance-toolbar { flex-wrap:wrap; } }
@media (max-width:760px) { .finance-metrics { grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; } .finance-metrics .stat-card { padding:14px; } .currency-value strong { font-size:21px; } .finance-filters { justify-content:flex-start; } .finance-filters :deep(.el-date-editor--daterange) { width:245px; } .finance-caption { flex-wrap:wrap; } .finance-toolbar { padding:14px; } .coverage-panel { padding:16px; } .finance-pagination { justify-content:flex-start; } }
</style>
