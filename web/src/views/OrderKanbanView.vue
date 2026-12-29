<script setup>
import { workspacePath } from '../workspace.js';
import { onMounted, ref } from 'vue';
import { api } from '../api.js';

const rows = ref([]);
const loading = ref(false);
const fmtMoney = (value, currency = 'RUB') => value == null
  ? '—'
  : `${currency} ${Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;

async function load() {
  loading.value = true;
  try { rows.value = (await api.orderKanban()).columns; }
  finally { loading.value = false; }
}

onMounted(load);
</script>

<template>
  <div class="page">
    <div class="card-row">
      <div v-for="row in rows.slice(0, 4)" :key="row.status + row.fulfillment + row.currency" class="stat-card">
        <div class="label">{{ row.fulfillment?.toUpperCase() || '订单' }} · {{ row.status || '未知状态' }}</div>
        <div class="value">{{ row.count }}</div>
        <div class="sub">{{ fmtMoney(row.amount, row.currency) }}</div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-title">
        <div>
          <h3>履约看板</h3>
          <div class="muted">按平台、履约、状态和原币统计已采集订单；金额是订单原额，不等于成交收入或平台结算</div>
        </div>
        <el-button type="primary" plain @click="load">刷新</el-button>
      </div>
      <el-table :data="rows" v-loading="loading">
        <el-table-column prop="platform" label="平台" />
        <el-table-column prop="fulfillment" label="履约方式" />
        <el-table-column prop="status" label="状态" />
        <el-table-column prop="currency" label="原币" />
        <el-table-column prop="order_bucket" label="口径" />
        <el-table-column prop="count" label="订单数" />
        <el-table-column label="订单原额">
          <template #default="{ row }">{{ fmtMoney(row.amount, row.currency) }}</template>
        </el-table-column>
        <el-table-column label="操作">
          <template #default><router-link :to="workspacePath('/orders')">查看统一订单</router-link></template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>
