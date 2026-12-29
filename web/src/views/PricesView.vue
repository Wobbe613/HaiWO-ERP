<script setup>
import { onMounted, ref } from 'vue';
import { api } from '../api.js';

const rows = ref([]);
const loading = ref(false);
const q = ref('');
const editing = ref(null);
const form = ref({ price: 0, discount: 0, min_price: null });
const fmtMoney = (value, currency = 'RUB') => value == null
  ? '—'
  : `${currency} ${Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;

async function load() {
  loading.value = true;
  try { rows.value = (await api.prices({ q: q.value })).rows; }
  finally { loading.value = false; }
}

function edit(row) {
  editing.value = row;
  form.value = {
    price: Number(row.planned_price ?? row.finished_price ?? row.price ?? 0),
    discount: Number(row.discount || 0),
    min_price: null,
  };
}

async function save() {
  await api.savePrice(editing.value.platform, editing.value.sku || editing.value.offer_id, form.value);
  editing.value = null;
  await load();
}

onMounted(load);
</script>

<template>
  <div class="page">
    <div class="panel">
      <div class="panel-title">
        <div>
          <h3>价格与折扣</h3>
          <div class="muted">当前展示平台销售缓存；修改仅保存为本地草稿，平台下发接口按权限逐步接入。</div>
        </div>
        <div class="toolbar">
          <el-input v-model="q" placeholder="搜索 SKU / 商品" clearable style="width:220px" @keyup.enter="load" />
          <el-button type="primary" @click="load">查询</el-button>
        </div>
      </div>
      <el-table :data="rows" v-loading="loading" stripe>
        <el-table-column prop="platform" label="平台" width="100" />
        <el-table-column prop="name" label="商品" min-width="240" />
        <el-table-column prop="sku" label="SKU" width="150" />
        <el-table-column label="当前价（原币）" width="140">
          <template #default="{ row }">{{ fmtMoney(row.finished_price ?? row.price, row.currency || 'RUB') }}</template>
        </el-table-column>
        <el-table-column label="本地计划价（原币）" width="160">
          <template #default="{ row }">{{ row.planned_price == null ? '—' : fmtMoney(row.planned_price, row.currency || 'RUB') }}</template>
        </el-table-column>
        <el-table-column label="状态" width="130">
          <template #default="{ row }">
            <el-tag size="small" :type="row.rule_status === 'draft' ? 'warning' : 'info'">
              {{ row.rule_status === 'draft' ? '本地草稿' : '未设置' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="100">
          <template #default="{ row }"><el-button link type="primary" @click="edit(row)">编辑</el-button></template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="editing" title="保存价格草稿" width="420px">
      <el-form label-width="90px">
        <el-form-item label="计划价格"><el-input-number v-model="form.price" :min="0" :precision="2" /></el-form-item>
        <el-form-item label="折扣 %"><el-input-number v-model="form.discount" :min="0" :max="100" :precision="2" /></el-form-item>
        <el-form-item label="最低价"><el-input-number v-model="form.min_price" :min="0" :precision="2" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editing = null">取消</el-button>
        <el-button type="primary" @click="save">保存本地草稿</el-button>
      </template>
    </el-dialog>
  </div>
</template>
