<script setup>
import {computed,ref} from 'vue';
const props=defineProps({report:{type:Object,required:true}});
const q=ref('');
const analysis=computed(()=>props.report.analysis);
const rows=computed(()=>(analysis.value?.by_sku || []).filter(row=>`${row.sku} ${row.name} ${row.nm_id}`.toLowerCase().includes(q.value.trim().toLowerCase())));
const money=value=>value==null?'—':Number(value).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const tone=value=>Number(value)<0?'loss':'gain';
const costs=row=>row.direct_cost_cny;
</script>
<template>
  <el-empty v-if="!analysis" description="该月份尚未补齐单品与履约归属" />
  <div v-else class="finance-analysis">
    <section class="panel">
      <div class="analysis-heading"><h3>FBS / FBW 履约对比</h3><span>WB 平台仓称为 FBW（对应 FBO）</span></div>
      <div class="mode-compact"><article v-for="row in analysis.by_fulfillment" :key="row.fulfillment"><strong>{{ row.label }}</strong><p>销售 {{ row.sales_count }} 件 · 退货 {{ row.returns_count }} 件</p><small>平台应付净额 · RUB</small><b>{{ money(row.payable_rub) }}</b><small>履约贡献 · CNY</small><b :class="tone(row.contribution_cny)">{{ money(row.contribution_cny) }}</b></article></div>
      <el-table :data="analysis.by_fulfillment" size="small" class="mode-table">
        <el-table-column prop="label" label="履约模式" min-width="130" />
        <el-table-column prop="sales_count" label="销售件数" width="90" align="right" />
        <el-table-column prop="returns_count" label="退货件数" width="90" align="right" />
        <el-table-column label="商品结算款 · RUB" min-width="155" align="right"><template #default="{row}">{{ money(row.seller_sale_rub) }}</template></el-table-column>
        <el-table-column label="平台应付净额 · RUB" min-width="160" align="right"><template #default="{row}">{{ money(row.payable_rub) }}</template></el-table-column>
        <el-table-column label="商品及履约成本 · CNY" min-width="160" align="right"><template #default="{row}">{{ money(costs(row)) }}</template></el-table-column>
        <el-table-column label="履约贡献 · CNY" min-width="150" align="right"><template #default="{row}"><strong :class="tone(row.contribution_cny)">{{ money(row.contribution_cny) }}</strong></template></el-table-column>
      </el-table>
      <p class="analysis-note">{{ analysis.allocation_note }}</p>
      <div class="shared-costs"><span>共用现金广告费 <strong>{{ money(analysis.shared_costs.cash_ads_rub) }} RUB</strong></span><span>共用测评费 <strong>{{ money(analysis.shared_costs.reviews_cny) }} CNY</strong></span><span>扣除共用费用后，月度净利润（暂算） <strong :class="tone(report.profit_cny)">{{ money(report.profit_cny) }} CNY</strong></span></div>
    </section>
    <section class="panel sku-analysis-panel">
      <div class="analysis-heading"><div><h3>单品利润</h3><p>猫玩具蓝色、绿色分别核算；无销量但发生广告费的 SKU 同样列示。</p></div><el-input v-model="q" placeholder="搜索 SKU、品名或 WB 编码" clearable style="width:260px" /></div>
      <el-table :data="rows" size="small" row-key="sku" :max-height="620">
        <el-table-column type="expand" width="42"><template #default="{row}"><div class="sku-mode-detail"><h4>{{ row.name }} · 按履约模式查看</h4><el-table :data="row.modes" size="small"><el-table-column prop="label" label="模式" min-width="110"/><el-table-column prop="sales_count" label="销售件数" width="85"/><el-table-column label="平台净额 · RUB" min-width="135" align="right"><template #default="{row:mode}">{{ money(mode.payable_rub) }}</template></el-table-column><el-table-column label="商品及履约成本 · CNY" min-width="170" align="right"><template #default="{row:mode}">{{ money(costs(mode)) }}</template></el-table-column><el-table-column label="贡献（未分摊广告/测评）· CNY" min-width="220" align="right"><template #default="{row:mode}"><strong :class="tone(mode.contribution_cny)">{{ money(mode.contribution_cny) }}</strong></template></el-table-column></el-table><p class="analysis-note">此 SKU 现金广告费 {{ money(row.cash_ads_rub) }} RUB，测评费 {{ money(row.reviews_cny) }} CNY，计入单品净利润；账单未提供其 FBS / FBW 分拆金额。</p></div></template></el-table-column>
        <el-table-column label="商品 / SKU" min-width="220" fixed="left"><template #default="{row}"><strong>{{ row.name }}</strong><div class="sku-sub">{{ row.sku==='__unallocated'?'账单未标明 SKU':row.sku.toUpperCase() }}</div><div v-if="row.nm_id" class="sku-sub">WB {{ row.nm_id }}</div></template></el-table-column>
        <el-table-column prop="sales_count" label="销量" width="75" align="right" />
        <el-table-column prop="returns_count" label="退货" width="75" align="right" />
        <el-table-column label="平台净额 · RUB" min-width="140" align="right"><template #default="{row}">{{ money(row.payable_rub) }}</template></el-table-column>
        <el-table-column label="广告 · RUB" min-width="120" align="right"><template #default="{row}">{{ money(row.cash_ads_rub) }}</template></el-table-column>
        <el-table-column label="采购成本 · CNY" min-width="130" align="right"><template #default="{row}">{{ money(row.product_cost_cny) }}</template></el-table-column>
        <el-table-column label="头程 · CNY" min-width="115" align="right"><template #default="{row}">{{ money(row.inbound_shipping_cny) }}</template></el-table-column>
        <el-table-column label="操作费 · CNY" min-width="120" align="right"><template #default="{row}">{{ money(row.overseas_handling_cny) }}</template></el-table-column>
        <el-table-column label="测评 · CNY" min-width="115" align="right"><template #default="{row}">{{ money(row.reviews_cny) }}</template></el-table-column>
        <el-table-column label="净利润（暂算）· CNY" min-width="165" align="right" fixed="right"><template #default="{row}"><strong :class="tone(row.profit_cny)">{{ money(row.profit_cny) }}</strong></template></el-table-column>
      </el-table>
    </section>
    <section class="panel"><div class="analysis-heading"><h3>已知单件成本</h3><span>来自本期核算表 · 金额为 CNY</span></div><el-table :data="analysis.cost_models" size="small"><el-table-column prop="name" label="商品" min-width="180"/><el-table-column prop="sku" label="SKU" min-width="190"/><el-table-column label="采购成本 / 件" align="right"><template #default="{row}">{{ money(row.product_cost_cny) }}</template></el-table-column><el-table-column label="头程 / 件" align="right"><template #default="{row}">{{ money(row.inbound_shipping_cny) }}</template></el-table-column><el-table-column label="FBS 操作费 / 件" align="right"><template #default="{row}">{{ money(row.fbs_handling_cny) }}</template></el-table-column></el-table><p class="analysis-note">FBW 的平台物流、罚款等按账单实扣；采购和头程按已售件数分摊，未计表外费用。</p></section>
  </div>
</template>
<style scoped>
.analysis-heading{display:flex;justify-content:space-between;align-items:center;gap:14px;margin-bottom:17px;flex-wrap:wrap;}.analysis-heading h3{margin:0;font-size:15px;}.analysis-heading span,.analysis-heading p,.analysis-note{font-size:11px;color:#9685a5;line-height:1.9;}.analysis-heading p{margin:7px 0 0;}.analysis-note{margin:14px 0 0;}.shared-costs{display:flex;flex-wrap:wrap;gap:12px 26px;background:#faf7fe;padding:15px;margin-top:14px;border-radius:8px;font-size:12px;color:#8d7c9d;}.shared-costs strong{margin-left:6px;color:#5e4373;}.gain{color:#288c70;}.loss{color:#d8586f;}.sku-sub{color:#9e8cac;font-size:10px;margin-top:4px;}.sku-mode-detail{padding:8px 25px 20px;}.sku-mode-detail h4{font-size:13px;color:#6b4a84;}
.mode-compact{display:none;}@media(max-width:760px){.mode-table{display:none;}.mode-compact{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;}.mode-compact article{border:1px solid #ede4f7;border-radius:8px;padding:13px;min-width:0;}.mode-compact p{font-size:11px;color:#9b8ba9;}.mode-compact small{display:block;font-size:10px;color:#9b8ba9;margin:12px 0 5px;}.mode-compact b{font-size:17px;overflow-wrap:anywhere;}.mode-compact article:last-child:nth-child(odd){grid-column:1/-1;}}
</style>
