<script setup>
import {loaded,inventory,warnings,totalAvailable} from '../inventory.js';
import { moscowToday, moscowTime } from '../utils/moscow.js';
import { workspace, workspaceLabel, workspacePath } from '../workspace.js';
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { ElMessage } from 'element-plus';
import * as echarts from 'echarts/core';
import { LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { api } from '../api.js';
import { useWsStore } from '../stores/ws.js';
import AppIcon from '../components/AppIcon.vue';
import { moneyOptions, chartAmount, tooltipMoney } from '../utils/chart-money.js';
import { platformsFor, dailyMetrics, fulfillmentOrders, summarizeDays, dailyCsv, cnyToRubRate, cnyToRubSpotBuyRate, formatOrderAmounts, wbOrderCoverageContains } from '../utils/dashboard.js';
echarts.use([LineChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer]);

const ws = useWsStore();
const dash = ref(null);
const loading = ref(false);
const error = ref('');
const platform = ref(workspace.value);
const metric = ref('orderedUnits');
const period = ref('14');
const chartElement = ref(null);
const dateRange = ref(presetDates(14));
let validDateRange = [...dateRange.value];
let chart, resizeObserver, pollTimer, debounceTimer, controller;
let disposed = false;

function presetDates(days) {
  const end = moscowToday();
  return [new Date(Date.parse(end) - (days - 1) * 86400000).toISOString().slice(0, 10), end];
}
function setPeriod(value) {
  period.value = value;
  dateRange.value = presetDates(Number(value));
  validDateRange = [...dateRange.value];
  load();
}
function changeDates() {
  if (!dateRange.value?.length) return;
  const days = (Date.parse(dateRange.value[1]) - Date.parse(dateRange.value[0])) / 86400000 + 1;
  if (!Number.isFinite(days) || days < 1 || days > 92) {
    ElMessage.warning('请选择 1 至 92 天的日期范围');
    dateRange.value = [...validDateRange];
    return;
  }
  validDateRange = [...dateRange.value];
  period.value = 'custom';
  load();
}
async function load() {
  if (disposed) return;
  if (period.value !== 'custom' && dateRange.value[1] !== moscowToday()) {
    dateRange.value = presetDates(Number(period.value));
    validDateRange = [...dateRange.value];
  }
  controller?.abort();
  const request = new AbortController();
  controller = request;
  loading.value = true;
  error.value = '';
  try {
    const [start, end] = dateRange.value || presetDates(14);
    const data = await api.dashboard({ start, end }, { signal: request.signal });
    if (disposed || request.signal.aborted) return;
    dash.value = data;
    await nextTick();
    renderChart();
  } catch (e) {
    if (!disposed && !request.signal.aborted) error.value = e.message || '暂时无法读取经营数据';
  } finally {
    if (controller === request) loading.value = false;
  }
}
const selectedPlatforms = computed(() => platformsFor(platform.value));
const metricOptions = computed(() => {
  const trend = dash.value?.trend || [];
  return [
    { value: 'orderedUnits', label: '下单件数' },
    { value: 'orders', label: '订单数' },
    ...moneyOptions(trend, selectedPlatforms.value, 'order'),
    ...moneyOptions(trend, selectedPlatforms.value, 'sales'),
    { value: 'units', label: '成交件数' },
  ];
});
watch(metricOptions, options => {
  if (!options.some(item => item.value === metric.value)) {
    const kind = metric.value.split(':')[0];
    metric.value = options.find(item => item.value.startsWith(kind + ':'))?.value || 'orderedUnits';
  }
});
const rows = computed(() => dailyMetrics(dash.value?.trend || [], platform.value));
const dailyRows = computed(() => [...rows.value].reverse());
const summary = computed(() => summarizeDays(rows.value));



const recentOrders = computed(() => (dash.value?.recentOrders || []).filter(row => selectedPlatforms.value.includes(row.platform)).slice(0, 6));
const failedJobs = computed(() => (dash.value?.jobs || []).filter(job => selectedPlatforms.value.some(key => job.name.startsWith(key + ':')) && job.lastError));
const failedNames = computed(() => [...new Set(failedJobs.value.map(job => job.name.startsWith('wb:') ? 'Wildberries' : 'Ozon'))].join('、'));
const missingCredentials = computed(() => selectedPlatforms.value.filter(key => {
  const creds = dash.value?.creds?.[key];
  return creds && (key === 'wb' ? !creds.hasToken : !creds.hasClientId || !creds.hasApiKey);
}).map(key => key === 'wb' ? 'Wildberries' : 'Ozon').join('、'));
const rangeLabel = computed(() => dash.value?.range ? `${dash.value.range.start} — ${dash.value.range.end}` : '正在读取日期范围');
const platformLabel = workspaceLabel;
const analyticsLink = computed(() => {
  const range = dash.value?.range;
  const path = workspacePath('/analytics/sales');
  return range?.days <= 31 ? { path, query: { start: range.start, end: range.end, rolling: period.value === 'custom' ? undefined : '1' } } : path;
});
const exchangeRate = computed(() => cnyToRubRate(dash.value?.rate));
const spotBuyRate = computed(() => cnyToRubSpotBuyRate(dash.value?.rate));
const rateIsStale = computed(() => Boolean(dash.value?.rate_status?.stale));
const orderAmountLabel = computed(() => formatOrderAmounts(summary.value.orderCurrencies, summary.value.orderAmountMissing));
const wbParticipates = computed(() => selectedPlatforms.value.includes('wb'));
const wbOrderCovered = computed(() => wbOrderCoverageContains(dash.value?.wb_order_coverage, dash.value?.range));
const orderAmountTitle = '下单金额（原币）';
const orderAmountNote = computed(() => summary.value.orderAmountMissing ? '金额缺失，暂不汇总'
  : !wbParticipates.value ? '商品单价 × 下单件数'
    : wbOrderCovered.value ? 'WB 实时订单商家价' : '含历史统计订单');
const orderSourceNotice = computed(() => !wbParticipates.value
  ? 'Ozon 按包裹统计订单数，按商品数量统计下单件数。已成交商品按原下单日归集。'
  : wbOrderCovered.value ? '下单件数和金额含后续取消的订单。成交件数和实付额按成交日统计。'
    : '所选日期含 WB 历史统计订单，部分金额使用历史折后价。');
const orderSourceFootnote = computed(() => wbParticipates.value
  ? '实时订单按 WB 商家价汇总。销售分析使用官方漏斗，金额可能有取整差异，数据更新时间也可能不同。'
  : '下单件数和金额含后续取消的订单。销售分析使用 Ozon 官方分析数据。');
const warehouseOrderLabel = computed(() => workspace.value === 'wb' ? 'FBW' : 'FBO');
const fmt = value => value == null ? '—' : Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
const shortTime = value => value ? moscowTime(value).slice(5, 16) : '尚无记录';
const platformName = value => value === 'wb' ? 'Wildberries' : 'Ozon';
function dailyTableSummary({ columns }) {
  const values = ['期间合计', fmt(summary.value.orders), fmt(summary.value.orderedUnits), fmt(summary.value.warehouseOrders), fmt(summary.value.sellerOrders), ...(summary.value.otherOrders ? [fmt(summary.value.otherOrders)] : []), orderAmountLabel.value, fmt(summary.value.units), fmt(summary.value.saleRub), ''];
  return columns.map((_, index) => values[index]);
}
function disabledDate(date) {
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return day > moscowToday();
}
const statusLabel = value => ({ new: '新订单', sold: '已成交', delivered: '已送达', cancelled: '已取消', canceled: '已取消', shipped: '已发货', awaiting_packaging: '待备货', awaiting_deliver: '待发货', delivering: '配送中' }[value] || value || '待确认');
const statusType = value => /cancel|return/.test(value || '') ? 'danger' : /deliver|sold|shipped/.test(value || '') ? 'success' : 'info';
function sourceState(key) {
  const jobs = (dash.value?.jobs || []).filter(job => job.name.startsWith(key + ':'));
  const lastSuccess = (dash.value?.last_sync || []).find(row => row.platform === key)?.last_success;
  const failure = jobs.some(job => job.lastError);
  return { text: failure ? '同步异常' : jobs.some(job => job.running) ? '正在同步' : lastSuccess ? '已采集' : '等待采集', state: failure ? 'warning' : lastSuccess ? 'success' : 'pending', lastSuccess };
}
function renderChart() {
  if (!chartElement.value || !dash.value || disposed) return;
  if (!chart) chart = echarts.init(chartElement.value);
  const key = metric.value;
  const moneyMetric = key.includes(':');
  const colors = { wb: '#9b4dff', ozon: '#5796ed' };
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  chart.setOption({
    animation: !reduceMotion,
    animationDuration: 450,
    textStyle: { fontFamily: 'Segoe UI, Microsoft YaHei, sans-serif' },
    tooltip: { trigger: 'axis', backgroundColor: '#fff', borderColor: '#eee8f6', textStyle: { color: '#5e526e', fontSize: 12 }, extraCssText: 'box-shadow:0 4px 20px #35204d12;border-radius:10px;', formatter: params=>{
      const row=dash.value.trend[params[0]?.dataIndex];if(!row)return '';
      return [row.date,...selectedPlatforms.value.map(p=>{
        const value = tooltipMoney(row, p, wbOrderCovered.value, dash.value.jobs);
        const fulfillment=fulfillmentOrders(row,p);
        const breakdown=`${p==='wb'?'FBW':'FBO'}：${fmt(fulfillment.warehouseOrders)} 单 · FBS：${fmt(fulfillment.sellerOrders)} 单${fulfillment.otherOrders?' · 未识别：'+fmt(fulfillment.otherOrders)+' 单':''}`;
        return `${platformName(p)}<br/>订单数：${fmt(value.orders)} 单<br/>${breakdown}<br/>下单件数：${fmt(row[p+'_order_units'])} 件<br/>下单金额：${value.order}${value.club ? '<br/>Club 5% 估算：' + value.club : ''}<br/>成交销售额：${value.sales}<br/>成交件数：${fmt(row[p+'_units'])} 件`;
      })].join('<br/>');
    } },
    legend: { top: 0, right: 0, itemWidth: 14, itemHeight: 8, icon: 'roundRect', textStyle: { color: '#93889f', fontSize: 11 } },
    grid: { left: 12, right: 14, top: 44, bottom: 8, containLabel: true },
    xAxis: { type: 'category', boundaryGap: false, data: rows.value.map(row => row.date.slice(5)), axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: '#a499ae', fontSize: 10, margin: 16, hideOverlap: true } },
    yAxis: { type: 'value', name: moneyMetric ? key.split(':')[1] : '', minInterval: ['orders','orderedUnits','units'].includes(key) ? 1 : undefined, axisLabel: { color: '#a499ae', fontSize: 10 }, splitLine: { lineStyle: { color: '#f0edf5', type: 'dashed' } } },
    series: selectedPlatforms.value.map(p => ({
      name: platformName(p), type: 'line', smooth: .32, showSymbol: true, symbol: 'circle', symbolSize: 6, connectNulls: false,
      lineStyle: { width: 2.5, color: colors[p] }, itemStyle: { color: '#fff', borderColor: colors[p], borderWidth: 2 },
      areaStyle: { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: p === 'wb' ? '#a65aff22' : '#5796ed16' }, { offset: 1, color: '#ffffff00' }]) },
      data: (dash.value.trend || []).map(row => moneyMetric ? chartAmount(row, p, key) : row[p + ({ orders: '_order_count', orderedUnits: '_order_units', units: '_units' })[key]]),
    })),
  }, { notMerge: true });
}
function exportCsv() {
  const blob = new Blob([dailyCsv(dailyRows.value, workspace.value)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `经营日报_${platformLabel.value}_${dash.value.range.start}_${dash.value.range.end}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
watch([platform, metric], () => nextTick(renderChart));
watch(() => [ws.changeTick, ws.lastSync], () => {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(load, 1200);
});
onMounted(() => {
  load();
  pollTimer = setInterval(load, 60000);
  resizeObserver = new ResizeObserver(() => chart?.resize());
  if (chartElement.value) resizeObserver.observe(chartElement.value);
});
onBeforeUnmount(() => {
  disposed = true;
  controller?.abort();
  clearInterval(pollTimer);
  clearTimeout(debounceTimer);
  resizeObserver?.disconnect();
  chart?.dispose();
});
</script>

<template>
  <div class="page dashboard-page">
    <section class="dashboard-filters panel" aria-label="经营看板筛选">
      <strong>{{ workspaceLabel }} · 独立经营看板</strong>
      <div class="date-controls">
        <div class="period-options" role="group" aria-label="快捷日期"><button v-for="days in [7, 14, 28, 30]" :key="days" :class="{ selected: period === String(days) }" :aria-pressed="period === String(days)" @click="setPeriod(String(days))">{{ days === 28 ? '近 4 周' : `近 ${days} 天` }}</button></div>
        <el-date-picker v-model="dateRange" type="daterange" value-format="YYYY-MM-DD" format="YYYY/MM/DD" range-separator="—" start-placeholder="开始日期" end-placeholder="结束日期" :clearable="false" :disabled-date="disabledDate" @change="changeDates" aria-label="经营日期范围" />
        <el-button type="primary" :loading="loading" @click="load"><AppIcon name="sync" :size="14" />刷新看板</el-button>
        <el-button :disabled="!dash || loading || !!error" @click="exportCsv"><AppIcon name="download" :size="14" />导出</el-button>
      </div>
    </section>

    <div v-if="error" class="data-notice is-error" role="alert"><AppIcon name="warning" :size="16" /><span>读取失败：{{ error }}{{ dash ? '。以下保留上次成功读取的数据。' : '' }}</span><button @click="load">重试<AppIcon name="arrow" :size="14" /></button></div>
    <div v-else-if="failedJobs.length || missingCredentials" class="data-notice is-warning" role="status"><AppIcon name="info" :size="16" /><span><strong>{{ failedNames || missingCredentials }}{{ failedJobs.length ? ' 同步异常' : ' 尚未配置凭证' }}</strong>，当前展示已缓存记录；数值为 0 不代表平台没有订单。</span><router-link :to="workspacePath('/sync')">查看原因<AppIcon name="arrow" :size="14" /></router-link></div>
    <div v-else class="data-notice" :class="{ 'is-warning': dash && wbParticipates && !wbOrderCovered }" role="status"><AppIcon name="info" :size="16" /><span>{{ orderSourceNotice }}</span></div>

    <div class="section-caption"><span><i></i>{{ platformLabel }}<span class="caption-divider">/</span>{{ rangeLabel }} · 莫斯科时间</span><span>{{ loading ? '正在更新…' : dash ? `看板更新于 ${shortTime(dash.at)}` : '等待加载' }}</span></div>
    <div v-if="!dash && loading" class="panel"><el-skeleton :rows="4" animated /></div>
    <section v-else class="metric-grid" aria-label="经营核心指标">
      <article class="stat-card"><div class="metric-top"><span class="label">下单件数</span><span class="metric-icon purple"><AppIcon name="orders" :size="16" /></span></div><div class="value">{{ dash ? fmt(summary.orderedUnits) : '—' }}<small>件</small></div><div class="order-models"><span>共 <strong>{{ fmt(summary.orders) }}</strong> 单</span><span>{{ warehouseOrderLabel }} <strong>{{ dash ? fmt(summary.warehouseOrders) : '—' }}</strong></span><span>FBS <strong>{{ dash ? fmt(summary.sellerOrders) : '—' }}</strong></span></div><div v-if="summary.otherOrders" class="sub">未识别模式 {{ fmt(summary.otherOrders) }} 单</div></article>
      <article class="stat-card order-amount-card"><div class="metric-top"><span class="label">{{ orderAmountTitle }}</span><span class="metric-icon purple"><AppIcon name="wallet" :size="16" /></span></div><div class="value order-amount-value">{{ orderAmountLabel }}</div><div class="sub">{{ orderAmountNote }}</div></article>
      <article class="stat-card"><div class="metric-top"><span class="label">成交件数</span><span class="metric-icon blue"><AppIcon name="box" :size="16" /></span></div><div class="value">{{ dash ? fmt(summary.units) : '—' }}<small>件</small></div><div class="sub">所选期间 · 不含取消与退货</div></article>
      <article class="stat-card accent-card"><div class="metric-top"><span class="label">成交销售额 · RUB</span><span class="metric-icon purple"><AppIcon name="wallet" :size="16" /></span></div><div class="value">{{ fmt(summary.saleRub) }}</div><div class="sub">{{ !summary.salesRows ? '所选期间暂无成交记录' : summary.saleRub == null ? '成交卢布金额缺失，暂不汇总' : workspace === 'wb' ? '按成交日统计 · 不含取消与退货' : '按下单日统计 · 不含取消与退货' }}</div></article>
      <article class="stat-card"><div class="metric-top"><span class="label">可售库存 · 分仓</span><span class="metric-icon mint"><AppIcon name="warehouse" :size="16" /></span></div><div class="warehouse-values"><router-link :to="workspacePath('/snapshots')"><small>{{workspace==='wb'?'FBW · 本店':'FBO · 历史'}}</small><strong>{{fmt(dash?.stockSummary?.[0]?.total_qty)}}</strong></router-link><router-link :to="workspacePath('/stocks')"><small>FBS · 共享仓</small><strong>{{loaded && inventory.length ? fmt(totalAvailable) : '—'}}</strong></router-link></div></article>
      <article class="stat-card"><div class="metric-top"><span class="label">FBS 低库存预警</span><span class="metric-icon amber"><AppIcon name="bell" :size="16" /></span></div><div class="value">{{ loaded ? fmt(warnings.length) : '—' }}<small>项</small></div><div class="sub">共享仓 · 可用量不高于预警值</div></article>
      <article class="stat-card rate-card" :class="{ 'rate-stale': rateIsStale }" title="来源：中国银行中行折算价。1 元人民币对应的卢布参考值，仅供经营比较，实际结汇以银行成交报价为准。"><div class="metric-top"><span class="label">中行折算价换算</span><span class="metric-icon purple"><AppIcon name="exchange" :size="16" /></span></div><div class="value rate-value">{{ exchangeRate == null ? '—' : exchangeRate.toFixed(4) }}<small>卢布</small></div><div class="sub">1 元人民币 · 参考折算<br /><span v-if="rateIsStale" class="rate-age-warning">牌价已过期 · </span>发布 {{ shortTime(dash?.rate?.published_at) }}</div></article>
      <article class="stat-card rate-card" :class="{ 'rate-stale': rateIsStale }" title="来源：中国银行现汇买入价。以每 100 卢布的人民币现汇买入报价倒数换算为每 1 元人民币对应卢布，仅供比较，并非银行卖出卢布的成交报价。"><div class="metric-top"><span class="label">中行现汇买入价换算</span><span class="metric-icon purple"><AppIcon name="exchange" :size="16" /></span></div><div class="value rate-value">{{ spotBuyRate == null ? '—' : spotBuyRate.toFixed(4) }}<small>卢布</small></div><div class="sub">1 元人民币 · 买入价折算<br /><span v-if="rateIsStale" class="rate-age-warning">牌价已过期 · </span>{{ spotBuyRate == null ? '暂无现汇买入报价' : `发布 ${shortTime(dash?.rate?.published_at)}` }}</div></article>
    </section>

    <section class="panel trend-panel">
      <div class="panel-title"><div><h3>每日经营趋势<span class="title-tag">{{ dash?.range?.days || '—' }} 天</span></h3><p class="muted">{{ platformLabel }} · {{ metricOptions.find(item => item.value === metric)?.label }}</p></div><div class="chart-switch" role="group" aria-label="趋势指标"><button v-for="item in metricOptions" :key="item.value" :class="{ selected: metric === item.value }" :aria-pressed="metric === item.value" @click="metric = item.value">{{ item.label }}</button></div></div>
      <div ref="chartElement" class="trend-chart" role="img" :aria-label="`${platformLabel}每日${metricOptions.find(item => item.value === metric)?.label}趋势，可在下方经营日报查看数值`"></div>
      <div class="chart-footer"><span><span class="tiny-dot purple-dot"></span>{{ workspace === 'wb' ? '下单与成交分别按各自发生日统计' : '下单和已成交商品均按下单日统计' }}</span><router-link :to="analyticsLink">{{ dash?.range?.days > 31 ? '销售分析（最多 31 天）' : '同期销售分析' }}<AppIcon name="arrow" :size="13" /></router-link></div>
    </section>

    <section class="panel daily-panel">
      <div class="panel-title"><div><h3>经营日报</h3><p class="muted">与上方筛选一致 · 最近日期优先</p></div><span class="row-count">{{ rows.length }} 天</span></div>
      <el-table :data="dailyRows" :max-height="370" v-loading="loading" empty-text="暂无经营记录" table-layout="fixed" show-summary :summary-method="dailyTableSummary">
        <el-table-column label="日期" min-width="135"><template #default="{ row }"><span class="date-cell">{{ row.date }}</span></template></el-table-column>
        <el-table-column prop="orders" label="订单数" min-width="95" align="right" />
        <el-table-column prop="orderedUnits" label="下单件数" min-width="100" align="right" />
        <el-table-column prop="warehouseOrders" :label="`${warehouseOrderLabel} 订单`" min-width="95" align="right" />
        <el-table-column prop="sellerOrders" label="FBS 订单" min-width="95" align="right" />
        <el-table-column v-if="summary.otherOrders" prop="otherOrders" label="未识别模式" min-width="105" align="right" />
        <el-table-column :label="orderAmountTitle" min-width="195" align="right"><template #default="{ row }"><span class="amount-cell">{{ formatOrderAmounts(row.orderCurrencies, row.orderAmountMissing) }}</span></template></el-table-column>
        <el-table-column prop="units" label="成交件数" min-width="95" align="right" />
        <el-table-column label="成交销售额（RUB）" min-width="180" align="right"><template #default="{ row }"><strong class="amount-cell">{{ fmt(row.saleRub) }}</strong></template></el-table-column>
        <el-table-column label="记录状态" min-width="155" align="right"><template #default="{ row }"><span class="record-status" :class="{ 'has-records': row.orders || row.salesRows }">{{ row.orders || row.salesRows ? '有缓存记录' : '未采集到记录' }}</span></template></el-table-column>
      </el-table>
      <div class="table-footnote">{{ orderSourceFootnote }}结算金额见财务明细，中行汇率仅供参考。</div>
    </section>

    <div class="overview-bottom">
      <section class="panel recent-panel"><div class="panel-title"><h3>最近订单<span class="title-tag">缓存</span></h3><router-link :to="workspacePath('/orders')" class="text-link">全部订单<AppIcon name="arrow" :size="13" /></router-link></div><el-table :data="recentOrders" empty-text="当前平台暂无已采集订单"><el-table-column label="平台" width="83"><template #default="{ row }"><el-tag size="small" :class="row.platform === 'wb' ? 'tag-wb' : 'tag-ozon'">{{ row.platform === 'wb' ? 'WB' : 'Ozon' }}</el-tag></template></el-table-column><el-table-column prop="order_id" label="订单号" min-width="150" show-overflow-tooltip /><el-table-column label="下单时间（莫斯科）" min-width="160"><template #default="{ row }">{{ shortTime(row.created_at) }}</template></el-table-column><el-table-column label="状态" width="94"><template #default="{ row }"><el-tag size="small" :type="statusType(row.status)">{{ statusLabel(row.status) }}</el-tag></template></el-table-column></el-table><div class="table-footnote">所选平台最近 6 条缓存订单；不随日期筛选。</div></section>
      <section class="panel source-panel"><div class="panel-title"><h3>平台数据状态</h3><router-link :to="workspacePath('/sync')" class="text-link">同步详情<AppIcon name="arrow" :size="13" /></router-link></div><div v-for="key in selectedPlatforms" :key="key" class="source-row"><span class="source-logo" :class="key">{{ key === 'wb' ? 'WB' : 'OZ' }}</span><div class="source-info"><strong>{{ platformName(key) }}</strong><small>最近成功 {{ shortTime(sourceState(key).lastSuccess) }}</small></div><span class="source-status" :class="sourceState(key).state"><i></i>{{ sourceState(key).text }}</span></div><div class="source-note"><AppIcon name="info" :size="14" /><span>本地服务连接与平台同步状态分别显示，历史记录可能尚未覆盖完整经营期间。</span></div><router-link :to="workspacePath('/stocks')" class="stock-shortcut"><AppIcon name="warehouse" :size="16" /><span>查看 FBS 库存与预警</span><AppIcon name="arrow" :size="14" /></router-link></section>
    </div>
  </div>
</template>

<style scoped>
.order-models { display:flex;flex-wrap:wrap;gap:7px 14px;margin-top:9px;color:#8c809b;font-size:11px; }
.order-models strong { margin-left:4px;color:#7544b5;font-size:13px;font-weight:600; }
.warehouse-values { display:flex;gap:24px;margin:14px 0 10px; }
.warehouse-values small {display:block;font-size:10px;color:#9d8cb0;margin-bottom:4px;}
.warehouse-values strong {display:block;font-size:25px;line-height:1.2;color:#30213f;}
.dashboard-filters { display:flex; align-items:center; flex-wrap:wrap; gap:16px; justify-content:space-between; padding:14px 16px; margin-bottom:14px; }
.platform-tabs { display:flex; align-items:center; gap:4px; }
.platform-tabs button { border:0; background:transparent; color:#8f849f; border-radius:7px; padding:9px 13px; font-size:11px; white-space:nowrap; }
.platform-tabs button.selected { background:#f3eafd; color:#8b3df0; font-weight:600; }
.platform-tabs button:hover { color:#8b3df0; }
.date-controls { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.date-controls .el-button { margin-left:0; }
.date-controls .el-button svg { margin-right:6px; }
.date-controls :deep(.el-date-editor--daterange) { width:246px; flex-grow:0; }
.date-controls :deep(.el-range-input) { font-size:11px; }
.date-controls :deep(.el-range-separator) { color:#b7afc3; padding:0; }
.period-options { display:flex; flex-wrap:wrap; gap:2px; }
.period-options button { border:0; background:transparent; color:#a095ad; font-size:10px; padding:7px 8px; border-radius:5px; white-space:nowrap; }
.period-options button.selected { color:#8b3df0; background:#f6effe; }
.data-notice { display:flex; align-items:center; gap:9px; color:#9b8aaa; background:#f2eff9; border:1px solid #eae4f4; border-radius:8px; padding:10px 14px; font-size:10px; line-height:1.7; margin-bottom:22px; }
.data-notice > span { flex:1; }
.data-notice strong { font-weight:600; }
.data-notice.is-warning { background:#fff9ee; border-color:#f1e4c9; color:#a27b39; }
.data-notice.is-error { background:#fff0f3; border-color:#f7dce4; color:#ba627b; }
.data-notice a, .data-notice button { display:inline-flex; gap:6px; align-items:center; color:inherit; white-space:nowrap; border:0; background:transparent; padding:0; font-size:10px; }
.section-caption { display:flex; justify-content:space-between; gap:10px; font-size:10px; color:#a499b0; margin-bottom:12px; }
.section-caption > span:first-child { color:#81728f; display:flex; align-items:center; gap:8px; }
.section-caption i { width:5px; height:5px; border-radius:50%; background:#a459ed; }
.caption-divider { margin:0 1px; color:#d8d1e0; }
.metric-grid { display:grid; grid-template-columns:repeat(8,minmax(0,1fr)); gap:14px; margin-bottom:22px; }
.metric-grid .stat-card { min-width:0; padding:17px 18px; min-height:136px; }
.metric-top { display:flex; justify-content:space-between; align-items:center; gap:4px; }
.metric-icon { display:grid; place-items:center; width:27px; height:27px; border-radius:8px; }
.purple { color:#9956dd; background:#f5eefe; }
.blue { color:#6a95d9; background:#edf4ff; }
.mint { color:#4ba98d; background:#edf8f4; }
.amber { color:#d2a04a; background:#fff7e8; }
.metric-grid .label { font-size:11px; white-space:nowrap; }
.metric-grid .value { font-size:26px; margin-top:9px; white-space:nowrap; }
.metric-grid .value small { font-size:10px; color:#b4a6c2; font-weight:400; margin-left:5px; letter-spacing:0; }
.metric-grid .sub { font-size:10px; color:#8c809b; white-space:normal; }
.metric-grid .order-amount-value { font-size:20px; white-space:normal; overflow-wrap:anywhere; line-height:1.35; }
.metric-grid .accent-card { border-color:#e6d7fb; background:linear-gradient(115deg,#fff,#fcf9ff); }
.accent-card .value, .rate-value { color:#8b3df0; }
.rate-stale .rate-value, .rate-age-warning { color:#bf8d34; }
.trend-panel { padding:23px 24px 0; }
.trend-panel .panel-title { margin-bottom:6px; }
.panel-title p { margin:7px 0 0; }
.title-tag { display:inline-block; font-size:9px; font-weight:400; color:#a192b1; background:#f6f3fa; padding:3px 7px; border-radius:4px; margin-left:9px; vertical-align:middle; }
.chart-switch { display:flex; padding:3px; background:#f7f5fa; border:1px solid #eee9f3; border-radius:7px; }
.chart-switch button { border:0; color:#aa9ab7; background:transparent; border-radius:5px; padding:7px 11px; font-size:10px; }
.chart-switch button.selected { background:white; color:#8b3df0; box-shadow:0 1px 3px #36204c0a; }
.trend-chart { height:290px; width:100%; }
.chart-footer { display:flex; justify-content:space-between; align-items:center; gap:12px; border-top:1px solid #f2eef7; padding:14px 0; font-size:10px; color:#aca0b7; }
.chart-footer > span, .chart-footer a { display:flex; align-items:center; gap:6px; }
.tiny-dot { width:5px; height:5px; border-radius:50%; }
.purple-dot { background:#b17bdf; }
.chart-footer a { color:#9874bc; }
.daily-panel { padding:21px 0 0; overflow:hidden; }
.daily-panel > .panel-title { padding:0 22px; }
.row-count { font-size:10px; color:#b3a6c1; }
.date-cell { color:#9b5dd5; font-weight:600; font-size:11px; }
.amount-cell { font-weight:500; color:#64516f; font-variant-numeric:tabular-nums; }
.record-status { font-size:10px; color:#b4a9c0; }
.record-status.has-records { color:#6da58e; }
.table-footnote { font-size:10px; color:#aa9bb8; line-height:1.8; padding:13px 20px; border-top:1px solid #f3eff7; }
.daily-panel :deep(.el-table__footer-wrapper td) { background:#faf7ff; color:#8d75a6; font-weight:600; padding-top:12px; padding-bottom:12px; }
.overview-bottom { display:grid; grid-template-columns:minmax(0,1.65fr) minmax(0,1fr); gap:20px; }
.overview-bottom > .panel { margin-bottom:0; }
.recent-panel { padding:22px 0 0; overflow:hidden; }
.recent-panel .panel-title { padding:0 22px; }
.text-link { display:inline-flex; align-items:center; gap:6px; font-size:10px; color:#9d83b7; }
.source-row { display:flex; gap:11px; align-items:center; padding:17px 0; border-bottom:1px solid #f0ecf5; }
.source-logo { display:grid; place-items:center; width:36px; height:36px; flex-shrink:0; border-radius:10px; font-size:10px; font-weight:700; }
.source-logo.wb { color:#b05dc3; background:#f9eefa; }
.source-logo.ozon { color:#547fde; background:#edf3fd; }
.source-info { flex:1; min-width:0; }
.source-info strong { display:block; font-size:12px; font-weight:600; color:#655572; }
.source-info small { display:block; font-size:9px; color:#b1a3bd; margin-top:6px; }
.source-status { display:flex; align-items:center; gap:5px; white-space:nowrap; font-size:9px; color:#ac9aba; }
.source-status i { width:5px; height:5px; background:currentColor; border-radius:50%; }
.source-status.success { color:#69aa93; }
.source-status.warning { color:#cca053; }
.source-note { display:flex; gap:7px; margin:20px 0; color:#af9fc0; font-size:10px; line-height:1.9; }
.source-note svg { margin-top:3px; }
.stock-shortcut { display:flex; align-items:center; gap:9px; padding:13px 14px; background:#faf7fe; border:1px solid #eee6f7; border-radius:8px; color:#a083ba; font-size:11px; }
.stock-shortcut span { flex:1; }
@media (max-width:1750px) { .metric-grid { grid-template-columns:repeat(4,minmax(0,1fr)); } .metric-grid .stat-card { min-height:121px; } .trend-chart { height:275px; } }
@media (max-width:1150px) { .metric-grid { grid-template-columns:repeat(3,minmax(0,1fr)); } .dashboard-filters { gap:12px; } .date-controls { flex:1; justify-content:flex-end; } .overview-bottom { grid-template-columns:1fr; } }
@media (max-width:760px) { .date-controls { justify-content:flex-start; } .dashboard-filters { padding:11px; } .metric-grid { grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; } .metric-grid .stat-card { padding:13px; } .metric-grid .value { font-size:23px; } .metric-grid .label { font-size:9px; } .metric-icon { width:22px; height:22px; } .section-caption { flex-wrap:wrap; } .data-notice { align-items:flex-start; flex-wrap:wrap; padding:10px; } .data-notice > span { min-width:140px; } .data-notice a { margin-left:25px; } .chart-switch button { padding:6px 8px; font-size:9px; } .trend-panel { padding:17px 14px 0; } .trend-chart { height:240px; } .chart-footer > span { display:none; } .chart-footer { justify-content:flex-end; } .source-panel { padding:17px; } }
</style>
