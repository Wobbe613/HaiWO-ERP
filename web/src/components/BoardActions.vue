<script setup>
import {computed,ref,watch} from 'vue';
import AppIcon from './AppIcon.vue';
import {workspace,workspacePath} from '../workspace.js';
import {currentShop,platformShops,ymScope,shopLoadError,loadShops} from '../shops.js';
import {warnings,pending,warehouseName,inventoryError,loaded,refreshInventory} from '../inventory.js';
import {actionsFor} from '../utils/operations.js';

const scope=computed(()=>workspace.value==='yandex'
  ? platformShops.value.filter(s=>ymScope.value==='all'||s.id===ymScope.value)
  : [currentShop.value].filter(s=>s?.enabled&&s.platform===workspace.value));
const selected=ref('');
watch(()=>[workspace.value,ymScope.value,currentShop.value?.id].join('/'),()=>selected.value='');
const unknown=computed(()=>!loaded.value||!!inventoryError.value||shopLoadError.value);
const missing=computed(()=>scope.value.filter(s=>!s.configured));
const issues=computed(()=>scope.value.filter(s=>s.issue||s.orderStatus?.lastError));
const state=computed(()=>{
 if(shopLoadError.value)return '店铺读取失败';
 if(!scope.value.length)return '未选择启用店铺';
 if(missing.value.length)return '待绑定店铺 '+missing.value.length+' 家';
 if(issues.value.length)return '同步异常 '+issues.value.length+' 家';
 if(scope.value.some(s=>s.orderStatus?.running))return '正在同步订单';
 const times=scope.value.map(s=>Date.parse(s.orderStatus?.lastSuccessAt));
 if(times.some(t=>!Number.isFinite(t)))return '等待首次同步';
 const date=new Date(Math.min(...times));
 return (times.length>1?'最早同步 ':'订单同步 ')+date.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
});
const groups=computed(()=>{
 const {dispatch,returns,low}=actionsFor(scope.value,pending.value,warnings.value);
 return [
  {key:'dispatch',name:'发货仓审核',icon:'truck',items:dispatch},
  {key:'returns',name:'退货验收',icon:'box',items:returns},
  {key:'low',name:'共享仓预警',icon:'bell',items:low.map(r=>({
    title:r.sku,label:warehouseName(r.warehouseId)+' · '+r.name,detail:'预警值 '+r.threshold,value:'可用 '+r.available
  }))}
 ];
});
const active=computed(()=>groups.value.find(g=>g.key===selected.value));
function retry(){refreshInventory();loadShops().catch(()=>{});}
</script>
<template>
<section class="work" aria-label="运营待办">
 <div class="summary">
  <div class="lead">
   <strong>运营待办</strong>
   <router-link :to="workspacePath('/shops')" :class="{warn:shopLoadError||issues.length||missing.length||!scope.length}">{{state}} ›</router-link>
  </div>
  <button v-for="g in groups" :key="g.key" :class="g.key" :aria-expanded="selected===g.key" :disabled="unknown"
    @click="selected=selected===g.key?'':g.key">
    <i><AppIcon :name="g.icon" :size="17"/></i>{{g.name}}
    <b>{{unknown?'—':g.items.length}}</b><AppIcon name="chevron" :size="13"/>
  </button>
 </div>
 <div v-if="inventoryError||shopLoadError" class="details">待办数据读取失败 <button @click="retry">重试</button></div>
 <div v-else-if="active&&!unknown" class="details">
  <div class="line">
   <strong>{{active.name}} · {{active.items.length}} 项</strong>
   <span>{{selected==='low'?'全部店铺 · 不含实物和占用均为零的仓位':'当前店铺范围 · 按订单商品行统计'}} · 不受看板日期影响</span>
   <router-link :to="{path:workspacePath('/stocks'),query:selected==='low'?{filter:'low'}:{}}">打开 FBS 自管仓 →</router-link>
  </div>
  <p v-if="!active.items.length">{{selected!=='low'&&(!scope.length||missing.length)?'请先绑定店铺并同步订单。':'当前没有待处理记录。'}}</p>
  <div v-for="(row,i) in active.items.slice(0,5)" :key="i" class="line">
   <strong>{{row.title}}</strong><span>{{row.label}}</span><span>{{row.detail}}</span><b>{{row.value}}</b>
  </div>
  <p v-if="active.items.length>5">仅显示前 5 项，全部记录请前往自管仓。</p>
 </div>
</section>
</template>
<style scoped>
.work{background:white;border:1px solid var(--line);border-radius:14px;margin-bottom:14px;font-size:12px;color:#443856;overflow:hidden}
.summary{display:grid;grid-template-columns:1.1fr repeat(3,1fr);align-items:center;padding:10px;gap:8px}
.lead{padding-left:10px;display:grid;gap:4px}
.lead strong{font-size:14px}
.lead a{color:#267862;font-size:11px}
.lead a.warn{color:#a9600b}
.summary button{display:flex;align-items:center;gap:9px;padding:10px 12px;min-width:0;border:1px solid transparent;border-radius:10px;color:inherit;background:#f8f8fc;font-size:12px;cursor:pointer}
.summary button:hover,.summary button[aria-expanded=true]{border-color:#cdb0fa;background:#faf6ff}
.summary button[aria-expanded=true]>svg{transform:rotate(90deg)}
.summary i{display:grid;place-items:center;width:32px;height:32px;border-radius:9px;background:#ede4ff;color:#773bd2}
.returns i{background:#e0eefc;color:#2869bc}
.low i{background:#fff0d7;color:#ad6306}
.summary b{font-size:21px;margin-left:auto;font-variant-numeric:tabular-nums}
.details{padding:4px 20px 12px;color:#6b617a}
.line{display:flex;gap:14px;padding:9px 0;align-items:center;flex-wrap:wrap;overflow-wrap:anywhere}
.line+.line{border-top:1px solid var(--line)}
.line a,.line b{margin-left:auto;color:#7133b9}
.line strong{min-width:135px;color:#382a48}
@media(max-width:1080px){.summary{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:560px){.summary{grid-template-columns:1fr}.lead{display:flex;align-items:center;justify-content:space-between;padding:4px}.line{gap:7px}}
</style>
