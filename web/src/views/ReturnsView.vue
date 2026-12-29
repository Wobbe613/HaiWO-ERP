<script setup>
import { onMounted, ref } from 'vue'; import { api } from '../api.js';
const rows=ref([]); const loading=ref(false); async function load(){loading.value=true;try{rows.value=(await api.returns({})).rows;}finally{loading.value=false;}} onMounted(load);
</script>
<template><div class="page"><div class="panel"><div class="panel-title"><div><h3>退货与售后</h3><div class="muted">平台退货接口逐步接入；当前展示已落地的售后记录。</div></div><el-button type="primary" plain @click="load">刷新</el-button></div><el-empty v-if="!loading&&!rows.length" description="暂无退货记录"/><el-table v-else :data="rows" v-loading="loading" stripe><el-table-column prop="platform" label="平台" width="100"/><el-table-column prop="return_id" label="退货单号"/><el-table-column prop="order_id" label="订单号"/><el-table-column prop="sku" label="SKU"/><el-table-column prop="status" label="状态"/><el-table-column prop="reason" label="原因"/><el-table-column prop="amount" label="金额"/></el-table></div></div></template>
