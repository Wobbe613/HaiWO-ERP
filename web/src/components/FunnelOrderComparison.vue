<script setup>
import { computed, ref, watch } from 'vue';
import { api } from '../api.js';
import { workspace } from '../workspace.js';
import { dailyMetrics, summarizeDays, formatOrderAmounts } from '../utils/dashboard.js';
import { moscowTime } from '../utils/moscow.js';

const props = defineProps({ report: { type: Object, required: true } });
const orders = ref(null);
const failed = ref(false);
const isWb = workspace.value === 'wb';
const official = computed(() => {
  const summary = props.report.summary;
  return isWb ? { units: summary?.orderCount, amount: summary?.orderSum }
    : { units: summary?.ordered_units, amount: summary?.revenue };
});
const amount = computed(() => {
  const total = orders.value;
  if (!total || total.orderAmountMissing || total.orderCurrencies.length !== 1) return null;
  const item = total.orderCurrencies[0];
  return item.currency === props.report.currency ? item.amount : null;
});
const signed = value => value.toLocaleString('zh-CN', { signDisplay: 'exceptZero', maximumFractionDigits: 2 });

watch(() => [props.report.range.start, props.report.range.end, props.report.synced_at].join('|'), (_, __, onCleanup) => {
  const { start, end } = props.report.range;
  const request = new AbortController();
  orders.value = null;
  failed.value = false;
  async function refresh() {
    try {
      const result = await api.dashboard({ start, end }, { signal: request.signal });
      if (request.signal.aborted) return;
      const job = result.jobs.find(row => row.name === (isWb ? 'wb:orders' : 'ozon:postings'));
      orders.value = {
        ...summarizeDays(dailyMetrics(result.trend, workspace.value)),
        updated: job?.lastSuccessAt || (isWb && result.wb_order_coverage?.completedAt),
        stale: Boolean(job?.lastError)
      };
      failed.value = false;
    } catch {
      if (!request.signal.aborted) failed.value = true;
    }
  }
  refresh();
  const timer = setInterval(refresh, 60000);
  onCleanup(() => { request.abort(); clearInterval(timer); });
}, { immediate: true });
</script>

<template>
  <div v-if="failed" class="comparison">暂时无法读取同期大盘。</div>
  <div v-else-if="orders" class="comparison">
    <span>同期大盘 <strong>{{ orders.orderedUnits }} 件 · {{ formatOrderAmounts(orders.orderCurrencies, orders.orderAmountMissing) }}</strong></span>
    <span v-if="orders.stale">订单同步异常，当前为缓存数据</span>
    <span v-else-if="report.range.skipDeleted">大盘包含已删除商品</span>
    <span v-else-if="official.units != null">大盘减官方分析 <strong>{{ signed(orders.orderedUnits - official.units) }} 件<template v-if="amount != null && official.amount != null"> · {{ signed(amount - official.amount) }} {{ report.currency }}</template></strong></span>
    <span v-if="orders.updated">订单更新 {{ moscowTime(orders.updated) }}（莫斯科）</span>
  </div>
</template>

<style scoped>
.comparison { display:flex; flex-wrap:wrap; gap:8px 22px; margin:0 0 16px; color:#735e81; font-size:12px; }
.comparison strong { margin-left:5px; color:#4c365d; font-variant-numeric:tabular-nums; }
</style>
