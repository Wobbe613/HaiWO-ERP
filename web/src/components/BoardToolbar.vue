<script setup>
import AppIcon from './AppIcon.vue';
import { workspace, workspaceLabel } from '../workspace.js';
defineProps({days:Number,busy:Boolean,disabled:Boolean});
defineEmits(['period','refresh','download']);
</script>
<template>
  <section class="board-toolbar panel" aria-label="经营看板筛选">
    <strong>{{ workspaceLabel }} · 经营看板</strong>
    <div class="controls">
      <div class="periods" role="group" aria-label="快捷日期">
        <button v-for="n in [1,7,14,28,30]" :key="n" :aria-pressed="days===n" @click="$emit('period',n)">
          {{ n===1?'今天':n===28?'近 4 周':'近 '+n+' 天' }}
        </button>
        <button v-if="workspace==='yandex'" :aria-pressed="days===0" @click="$emit('period',0)">全部已同步</button>
      </div>
      <slot/>
      <el-button type="primary" :loading="busy" @click="$emit('refresh')"><AppIcon name="sync" :size="14"/>刷新看板</el-button>
      <el-button :disabled="disabled||busy" @click="$emit('download')"><AppIcon name="download" :size="14"/>导出</el-button>
    </div>
  </section>
</template>
<style scoped>
.board-toolbar,.controls,.periods{display:flex;align-items:center;flex-wrap:wrap;gap:10px}
.board-toolbar{justify-content:space-between;padding:14px 16px;margin-bottom:14px;font-size:14px}
.controls{min-width:0}
.periods{gap:2px;background:#f6f4fa;border-radius:9px;padding:3px}
.periods button{background:none;color:#716580;border:none;border-radius:7px;font-size:12px;padding:8px;cursor:pointer}
.periods button:hover,.periods button[aria-pressed=true]{color:#7934d6;background:white;box-shadow:0 1px 4px #33125314}
.controls .el-button{margin:0}
.controls svg{margin-right:5px}
.controls :deep(.el-date-editor--daterange){width:246px;max-width:100%;flex-grow:0}
.controls :deep(.el-range-input){font-size:11px}
</style>
