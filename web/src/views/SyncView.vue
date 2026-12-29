<script setup>
import { ref, onMounted, onBeforeUnmount } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';
import { useWsStore } from '../stores/ws.js';

const ws = useWsStore();
const data = ref(null);
const running = ref('');
let timer = null;

async function load() {
  try { data.value = await api.sync(); } catch (e) { ElMessage.error(e.message); }
}

async function run(job) {
  running.value = job;
  try {
    const r = await api.runJob(job);
    if (r.ok) ElMessage.success(`${job} 完成，${r.records} 条`);
    else ElMessage.warning(`${job}：${r.error || '被跳过'}`);
    load();
  } catch (e) { ElMessage.error(`${job}：${e.message}`); load(); }
  running.value = '';
}

onMounted(() => { load(); timer = setInterval(load, 20000); });
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <div class="page">
    <el-alert v-if="data?.creds?.wb?.note" type="warning" :closable="false" show-icon
              :title="'Wildberries：' + data.creds.wb.note" style="margin-bottom:10px" />
    <el-alert v-if="data?.creds?.ozon?.note" type="warning" :closable="false" show-icon
              :title="'Ozon：' + data.creds.ozon.note" style="margin-bottom:10px" />

    <div class="panel">
      <h3>采集任务</h3>
      <el-table :data="data?.jobs || []" size="small" border>
        <el-table-column prop="name" label="任务" min-width="140" />
        <el-table-column label="频率" width="110">
          <template #default="{ row }">{{ Number.isInteger(row.intervalMinutes) ? row.intervalMinutes+' 分钟' : Math.round(row.intervalMinutes*60)+' 秒' }}</template>
        </el-table-column>
        <el-table-column label="上次运行" width="170">
          <template #default="{ row }">{{ (row.lastRunAt || '').replace('T', ' ').slice(0, 19) || '未运行' }}</template>
        </el-table-column>
        <el-table-column label="下次预计" width="170">
          <template #default="{ row }">{{ (row.nextRunAt || '').replace('T', ' ').slice(0, 19) || '-' }}</template>
        </el-table-column>
        <el-table-column prop="lastRecords" label="记录数" width="80" align="center" />
        <el-table-column label="状态/错误" min-width="280">
          <template #default="{ row }">
            <span v-if="row.running" style="color:#409eff">运行中…</span>
            <span v-else-if="row.lastError" style="color:#f56c6c;word-break:break-all">{{ row.lastError }}</span>
            <span v-else style="color:#67c23a">正常</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="110" align="center">
          <template #default="{ row }">
            <el-button size="small" :loading="running === row.name" @click="run(row.name)">立即运行</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div class="panel">
      <h3>最近执行记录</h3>
      <el-table :data="data?.runs || []" size="small" border max-height="480">
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ (row.finished_at || '').replace('T', ' ').slice(0, 19) }}</template>
        </el-table-column>
        <el-table-column prop="job" label="任务" min-width="130" />
        <el-table-column label="结果" width="80" align="center">
          <template #default="{ row }">
            <el-tag size="small" :type="row.ok ? 'success' : 'danger'">{{ row.ok ? '成功' : '失败' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="records" label="记录" width="70" align="center" />
        <el-table-column prop="error" label="错误" min-width="300" show-overflow-tooltip />
      </el-table>
    </div>
  </div>
</template>
