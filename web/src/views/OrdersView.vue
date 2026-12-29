<script setup>
import {remote} from '../team.js';
import { moscowTime } from '../utils/moscow.js';
import { ref, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api } from '../api.js';
import OrderProductCell from '../components/OrderProductCell.vue';
import { workspace } from '../workspace.js';
import { orderStatusOptions, orderStatusLabel as statusLabel } from '../utils/order-status.js';

const fmtMoney = (value, currency = 'RUB') => value == null ? '-' : `${currency} ${Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;

const rows = ref([]);
const total = ref(0);
const loading = ref(false);
const filters = ref({ platform: '', fulfillment: '', status: '', q: '', page: 1, pageSize: 100 });

const detail = ref(null);
const detailLoading = ref(false);
const drawer = ref(false);

async function load() {
  loading.value = true;
  try {
    const data = await api.orders({ ...filters.value });
    rows.value = data.rows;
    total.value = data.total;
  } catch (e) { ElMessage.error(e.message); }
  loading.value = false;
}

async function openDetail(row) {
  drawer.value = true;
  detailLoading.value = true;
  detail.value = null;
  try { detail.value = await api.orderDetail(row.platform, row.order_id); }
  catch (e) { ElMessage.error(e.message); }
  detailLoading.value = false;
}

const canShip = (d) => d && d.platform === 'ozon' && d.fulfillment === 'fbs'
  && !['delivered', 'cancelled'].includes(d.status);

async function ship() {
  const d = detail.value;
  try {
    await ElMessageBox.confirm(
      `确认将 Ozon 订单 ${d.order_id} 标记发货？该操作会真实提交到 Ozon。`,
      '发货确认', { type: 'warning', confirmButtonText: '确认发货', cancelButtonText: '取消' });
  } catch { return; }
  try {
    await api.shipOzon(d.order_id);
    ElMessage.success('已提交发货');
    drawer.value = false;
    load();
  } catch (e) { ElMessage.error(e.message); }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <div class="panel" style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
      
      <el-select v-model="filters.fulfillment" placeholder="履约类型" clearable style="width:130px" @change="filters.page = 1; load()">
        <el-option label="FBO" value="fbo" />
        <el-option label="FBS" value="fbs" />
      </el-select>
      <el-select v-model="filters.status" placeholder="全部订单状态" aria-label="订单状态" clearable style="width:150px"
                 @change="filters.page = 1; load()">
        <el-option label="全部状态" value="" />
        <el-option v-for="item in orderStatusOptions" :key="item.value" :label="item.label" :value="item.value" />
        <template v-if="workspace === 'ozon'">
          <el-option label="待备货" value="awaiting_packaging" />
          <el-option label="待发货" value="awaiting_deliver" />
          <el-option label="已发货" value="shipped" />
          <el-option label="配送中" value="delivering" />
        </template>
      </el-select>
      <el-input v-model="filters.q" placeholder="搜索单号、商品、SKU 或 WB 编码" clearable style="width:300px"
                @keyup.enter="filters.page = 1; load()" @clear="filters.page = 1; load()" />
      <el-button type="primary" @click="filters.page = 1; load()">查询</el-button>
    </div>

    <div class="panel">
      <el-table :data="rows" v-loading="loading" size="small" @row-click="openDetail"
                style="cursor:pointer" :border="true">
        <el-table-column label="商品信息" min-width="350" fixed="left"><template #default="{row}"><OrderProductCell :products="row.products" :platform="row.platform"/></template></el-table-column>
        <el-table-column label="平台" width="70">
          <template #default="{ row }">
            <el-tag size="small" :class="row.platform === 'wb' ? 'tag-wb' : 'tag-ozon'">
              {{ row.platform === 'wb' ? 'WB' : 'Ozon' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="order_id" label="单号" width="220" show-overflow-tooltip />
        <el-table-column prop="status" label="状态" width="95"><template #default="{row}">{{ statusLabel(row.status) }}</template></el-table-column>
        <el-table-column prop="fulfillment" label="类型" width="70">
          <template #default="{ row }">{{ (row.fulfillment || '').toUpperCase() }}</template>
        </el-table-column>
        <el-table-column prop="warehouse" label="仓库" min-width="110" show-overflow-tooltip />
        <el-table-column label="下单时间（莫斯科）" width="185">
          <template #default="{ row }">{{ moscowTime(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="金额" width="140" align="right">
          <template #default="{ row }">{{ fmtMoney(row.price, row.currency || row.source_currency) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="70" fixed="right"><template #default="{row}"><el-button link type="primary" @click.stop="openDetail(row)">详情</el-button></template></el-table-column>
      </el-table>
      <div style="display:flex;justify-content:flex-end;margin-top:12px">
        <el-pagination v-model:current-page="filters.page" :page-size="filters.pageSize"
                       :total="total" layout="total, prev, pager, next" @current-change="load" />
      </div>
    </div>

    <el-drawer v-model="drawer" title="订单详情" size="min(900px,96vw)">
      <div v-loading="detailLoading">
        <template v-if="detail">
          <el-descriptions :column="2" border size="small">
            <el-descriptions-item label="平台">{{ detail.platform === 'wb' ? 'Wildberries' : 'Ozon' }}</el-descriptions-item>
            <el-descriptions-item label="履约">{{ (detail.fulfillment || '').toUpperCase() }}</el-descriptions-item>
            <el-descriptions-item label="单号">{{ detail.order_id }}</el-descriptions-item>
            <el-descriptions-item label="状态">{{ statusLabel(detail.status) }}</el-descriptions-item>
            <el-descriptions-item label="仓库">{{ detail.warehouse || '-' }}</el-descriptions-item>
            <el-descriptions-item label="金额">{{ fmtMoney(detail.price, detail.currency || detail.source_currency) }}</el-descriptions-item>
            <el-descriptions-item label="下单（莫斯科）">{{ moscowTime(detail.created_at) }}</el-descriptions-item>
            <el-descriptions-item label="发货（莫斯科）">{{ moscowTime(detail.shipped_at) }}</el-descriptions-item>
          </el-descriptions>

          <h4 style="margin:16px 0 8px">商品行</h4>
          <el-table :data="detail.products || []" size="small" border>
            <el-table-column label="商品信息" min-width="350"><template #default="{row}"><OrderProductCell :products="[row]" :platform="detail.platform"/></template></el-table-column>
            <el-table-column label="价格" width="100" align="right">
              <template #default="{ row }">{{ fmtMoney(row.line_total ?? row.price, row.currency || detail.currency || detail.source_currency || 'RUB') }}</template>
            </el-table-column>
            <el-table-column prop="quantity" label="数量" width="70" align="center" />
          </el-table>

          <div style="margin-top:16px;display:flex;gap:10px">
            <el-button v-if="!remote && canShip(detail)" type="primary" @click="ship">发货（ship）</el-button>
          </div>

          <el-collapse style="margin-top:16px">
            <el-collapse-item title="原始数据 (JSON)">
              <pre class="mono" style="max-height:300px;overflow:auto">{{ JSON.stringify(detail.raw, null, 2) }}</pre>
            </el-collapse-item>
          </el-collapse>
        </template>
      </div>
    </el-drawer>
  </div>
</template>
