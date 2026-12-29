<script setup>
import { ref, onMounted } from 'vue';
import { api } from '../api.js';
const data=ref(null),error=ref(''),loading=ref(false),page=ref(1);
const end=new Date().toISOString().slice(0,10);
const dates=ref([new Date(Date.parse(end)-29*86400000).toISOString().slice(0,10),end]);
async function load(){loading.value=true;error.value='';try{data.value=await api.finance({start:dates.value[0],end:dates.value[1],page:page.value,pageSize:30});}catch(e){error.value=e.message;}finally{loading.value=false;}}
onMounted(load);
</script>
<template><div class="page"><div class="panel toolbar"><el-date-picker v-model="dates" type="daterange" value-format="YYYY-MM-DD" :clearable="false" @change="page=1;load()"/><el-button @click="load" :loading="loading">刷新 Ozon 财务</el-button></div><el-alert :title="error || 'Ozon 已采集计提流水，金额不代表账户余额或可提现金额。'" :type="error?'error':'info'" :closable="false"/><div class="panel"><h3>Ozon 财务流水</h3><el-table :data="data?.rows || []" v-loading="loading" empty-text="所选期间暂无 Ozon 已采集财务流水"><el-table-column prop="date" label="日期" min-width="160"/><el-table-column prop="txn_id" label="流水编号" min-width="160"/><el-table-column prop="type" label="项目" min-width="200"/><el-table-column prop="amount" label="金额" align="right"/><el-table-column prop="currency" label="币种"/><el-table-column prop="comment" label="说明" min-width="150"/></el-table><el-pagination v-model:current-page="page" :total="data?.total || 0" :page-size="30" layout="prev,pager,next,total" @current-change="load"/></div></div></template>
