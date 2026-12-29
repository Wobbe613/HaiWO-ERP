<script setup>
import { computed, ref, watch } from 'vue';

const props = defineProps({ data: Object, initial: String });
const emit = defineEmits(['detail']);
const dimension = ref(props.initial || 'month');
const page = ref(1);
const options = [
  { value: 'order', label: '每单' }, { value: 'day', label: '每日' },
  { value: 'week', label: '每周' }, { value: 'month', label: '每月' },
  { value: 'costs', label: 'SKU 成本' }
];
const costFields = [
  ['product_cny','采购 ¥'], ['freight_cny','头程 ¥'], ['product_rub','采购 ₽'], ['freight_rub','头程 ₽'],
  ['price_rub','参考售价 ₽'], ['commission_pct','FBW 佣金 %'], ['commission_rub','佣金 ₽'],
  ['delivery_rub','派送 ₽'], ['storage_rub','仓储 ₽'], ['acquiring_rub','收单 ₽'],
  ['redemption_rub','12% 预估项 ₽'], ['loss_rub','退货损件 ₽']
];
const totals = computed(() => props.data.profit.total);
const rows = computed(() => props.data.profit[dimension.value] || []);
const visibleRows = computed(() => rows.value.slice((page.value - 1) * 50, page.value * 50));
const money = value => value == null ? '—' : value.toLocaleString('zh-CN', { minimumFractionDigits:2, maximumFractionDigits:2 });
const period = row => row.start === row.end ? row.start : row.start + ' 至 ' + row.end;
const profitFields = [
  ['goods_settlement','商品应结额'], ['product_cost','商品成本'], ['freight','头程运费'], ['delivery','WB 物流'],
  ['fees','其他费用'], ['payable','平台应付'], ['storage','仓储'], ['penalty','罚款'], ['deduction','其他扣款'],
  ['points','积分扣款'], ['points_commission','积分佣金'], ['acceptance','验收费'],
  ['additional_payment','补调扣款'], ['payment_schedule','付款周期费用']
];
watch([dimension, () => props.data.range.start, () => props.data.range.end], () => { page.value = 1; });
</script>

<template>
  <section class="panel gross-panel">
    <div class="gross-heading">
      <div><h3>销售毛利润 · RUB</h3>
        <p v-if="data.profit.day.length">结算记录 {{ data.profit.day.at(-1).key }} 至 {{ data.profit.day[0].key }} · 莫斯科时间</p>
      </div>
      <el-radio-group v-model="dimension" aria-label="毛利统计方式">
        <el-radio-button v-for="item in options" :key="item.value" :value="item.value">{{ item.label }}</el-radio-button>
      </el-radio-group>
    </div>
    <div v-if="totals" class="gross-overview">
      <div><small>销售毛利</small><strong :class="{loss:totals.gross < 0}">{{ money(totals.gross) }}</strong><span>销售 {{ totals.sold }} 件 · 退货 {{ totals.returned }} 件</span></div>
      <div><small>商品成本 + 头程</small><strong>{{ totals.product_cost == null || totals.freight == null ? '—' : money(totals.product_cost + totals.freight) }}</strong><span>{{ money(totals.product_cost) }} + {{ money(totals.freight) }}</span></div>
      <div><small>平台应付</small><strong>{{ money(totals.payable) }}</strong><span>WB 物流 {{ money(totals.delivery) }}</span></div>
      <div><small>扣其他费用后毛利</small><strong :class="{loss:totals.after_fees < 0}">{{ money(totals.after_fees) }}</strong><span>其他费用 {{ money(totals.fees) }}</span></div>
    </div>
    <el-alert v-if="data.profit.missingSkus.length" type="warning" :closable="false"
      :title="'以下销售缺少可核算的成本或数量，相关合计留空：' + data.profit.missingSkus.join('、')" />
    <el-alert v-if="data.profit.excluded" type="warning" :closable="false" :title="data.profit.excluded + ' 条非 RUB 或币种未知的记录未参与计算'" />
    <template v-if="dimension === 'costs'">
      <p>店铺成本表 · {{ data.costs.length }} 个 SKU。按截图的卢布单价回算所有结算期，缺少采购价的商品标为待补。售价和平台预估费用仅供核对。</p>
      <el-table :data="data.costs" max-height="520" row-key="nm_id" size="small">
        <el-table-column prop="sku" label="SKU" fixed width="175" />
        <el-table-column label="到仓成本 ₽" fixed width="120" align="right"><template #default="{row}"><strong>{{ row.product_rub == null ? '待补采购价' : money(row.product_rub + row.freight_rub) }}</strong></template></el-table-column>
        <el-table-column v-for="[key,label] in costFields" :key="key" :label="label" width="115" align="right">
          <template #default="{row}">{{ row[key] == null ? '待补' : row[key].toLocaleString('zh-CN',{maximumFractionDigits:4}) }}</template>
        </el-table-column>
        <el-table-column prop="nm_id" label="WB 商品编号" width="130" />
      </el-table>
    </template>
    <template v-else>
      <p>销售毛利 = 销售减退款后的商品应结额 − 商品成本 − 头程 − WB 正逆向物流（含取消件）。毛利率以商品应结额为分母。</p>
      <p v-if="dimension==='order'">按订单号合并所选期间内的账单行，跨期订单可扩大日期范围查看。未匹配订单的费用单独汇总。点击订单号查看明细。</p>
      <p v-else>按结算日入账，周一至周日为一周。首尾周期只计算筛选范围内已发布的记录。</p>
      <el-table :data="visibleRows" :key="dimension" max-height="510" size="small" empty-text="所选范围暂无可核算的日结记录">
        <el-table-column :label="dimension==='order'?'订单号 / SKU':'结算期间'" fixed width="212">
          <template #default="{row}">
            <template v-if="dimension==='order'">
              <button v-if="row.key" class="order-link" :title="row.key" @click="emit('detail',row.key)">{{ row.key }}</button>
              <strong v-else>未归属订单的费用</strong>
              <div>{{ row.sku ? row.sku + ' · ' : '' }}{{ row.end }}</div>
            </template>
            <template v-else>{{ dimension==='month' ? row.key : dimension==='week' ? row.key + ' 起' : row.key }}
              <div v-if="dimension!=='day'" class="period">{{ period(row) }}</div>
            </template>
          </template>
        </el-table-column>
        <el-table-column label="销售 / 退货" width="95" align="right"><template #default="{row}">{{ row.sold }} / {{ row.returned }}</template></el-table-column>
        <el-table-column label="销售毛利" width="120" align="right"><template #default="{row}"><strong :class="{loss:row.gross<0}">{{ money(row.gross) }}</strong></template></el-table-column>
        <el-table-column label="毛利率" width="95" align="right"><template #default="{row}">{{ row.margin == null ? '—' : money(row.margin)+'%' }}</template></el-table-column>
        <el-table-column label="其他费用后" width="120" align="right"><template #default="{row}"><strong :class="{loss:row.after_fees<0}">{{ money(row.after_fees) }}</strong></template></el-table-column>
        <el-table-column v-for="[key,label] in profitFields" :key="key" :label="label" width="116" align="right">
          <template #default="{row}">{{ money(row[key]) }}</template>
        </el-table-column>
      </el-table>
      <el-pagination v-model:current-page="page" :page-size="50" :total="rows.length" layout="total, prev, pager, next" hide-on-single-page />
      <p>退货扣减应结额，待确认可二次销售后再冲回成本。其他费用包括仓储、罚款、积分和账单内的推广等扣款。表外广告、海外仓操作、税费和人工另计。</p>
    </template>
  </section>
</template>

<style scoped>
.gross-panel {padding:20px;margin-bottom:18px;font-variant-numeric:tabular-nums}
.gross-heading {display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px}
.gross-heading h3 {margin:0}
.gross-panel p,.period {color:#796d84;font-size:12px;line-height:1.6;margin:7px 0}
.period {font-size:11px;margin:0}
.gross-overview {display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:14px;padding:16px;background:#f9f6fd;border-radius:10px;margin:12px 0}
.gross-overview div {display:grid;gap:6px}
.gross-overview strong {font-size:21px;color:#573169}
.gross-overview span,.gross-overview small {font-size:12px;color:#746481}
.gross-panel .loss {color:#bc384e}
.order-link {background:none;border:0;padding:0;color:#7241be;cursor:pointer;display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.el-pagination {margin-top:12px;justify-content:flex-end}
</style>
