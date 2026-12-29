<script setup>
import ProductImage from '../components/ProductImage.vue';
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { workspace, workspacePath } from '../workspace.js';
import { useWsStore } from '../stores/ws.js';
import { currentShop, activeId, loadShops } from '../shops.js';
import { api } from '../api.js';
import AppIcon from '../components/AppIcon.vue';

const ws=useWsStore(), wb=computed(()=>workspace.value==='wb');
const enabled=computed(()=>currentShop.value?.enabled && (!wb.value || currentShop.value.configured));
const snapshot=ref(null), loading=ref(false), syncing=ref(false), error=ref('');
const q=ref(''),limit=ref('all'),page=ref(1);
const qty=r=>wb.value ? (r.wb_warehouse_reported?r.wb_warehouse_qty:null) : (r.fbo_reported?r.fbo_qty:null);
const fmt=n=>n==null?'—':n.toLocaleString('zh-CN');
const time=v=>v?new Date(v).toLocaleString('zh-CN',{hour12:false}):'等待首次同步';
const pending=computed(()=>snapshot.value?.sync?.running);
const seconds=computed(()=>Math.round((snapshot.value?.sync?.intervalMinutes||1)*60));
const allRows=computed(()=>{
  const data=snapshot.value;
  return (data?.rows||[]).map(r=>({...r,key:r.pid,qty:qty(r),
    low:qty(r)!=null && qty(r)<=data.threshold,threshold:data.threshold,at:data.lastSuccessAt||r.updated_at}))
    .sort((a,b)=>(a.qty??Infinity)-(b.qty??Infinity));
});
const known=computed(()=>allRows.value.filter(r=>r.qty!=null));
const total=computed(()=>known.value.length?known.value.reduce((n,r)=>n+r.qty,0):null);
const rows=computed(()=>{
  const term=q.value.trim().toLowerCase();
  return allRows.value.filter(r=>(limit.value==='all'||(limit.value==='low'?r.low:r.qty==null)) &&
    (!term || [r.name,r.alias,r.offer_id,r.pid,r.brand,...r.barcodes].some(v=>String(v||'').toLowerCase().includes(term))));
});
const pageRows=computed(()=>rows.value.slice((page.value-1)*50,page.value*50));
watch([q,limit],()=>page.value=1);
watch(rows,list=>{page.value=Math.min(page.value,Math.max(1,Math.ceil(list.length/50)))});
const issue=computed(()=>{
  const d=snapshot.value;
  if(error.value || d?.sync?.lastError)return d?.lastSuccessAt?'本店更新失败，暂用上次数据':error.value||'尚未取得本店库存数据';
  if(wb.value && d && !d.lastSuccessAt)return '等待本店首次同步';
  if(wb.value && d && Date.now()-Date.parse(d.lastSuccessAt)>seconds.value*3000)return '同步延迟，请检查数据同步页';
  return '';
});
let seq=0, timer, debounce;
async function load(){
  const key=++seq, shop=activeId.value;
  if(!enabled.value){snapshot.value=null;loading.value=false;return;}
  loading.value=true;
  try{
    const data=await api.stocks();
    if(key===seq && shop===activeId.value){snapshot.value=data;error.value='';}
  }catch{if(key===seq)error.value='本店库存读取失败，请刷新重试';}
  finally{if(key===seq)loading.value=false;}
}
async function reload(){
  try{await loadShops();await load();}catch{error.value='读取店铺失败，请刷新重试';}
}
async function sync(){
  if(syncing.value || !enabled.value)return;
  syncing.value=true;
  try{
    const result=await api.runJob('wb:stocks');
    if(result.skipped)ElMessage.info('正在同步，完成后自动刷新');
    else ElMessage.success('本店 FBW 平台库存已更新');
    await load();
  }catch{ElMessage.warning('本店同步失败，请在数据同步中查看详情');}
  finally{syncing.value=false;}
}
function refreshSoon(){clearTimeout(debounce);debounce=setTimeout(load,300);}
watch(()=>ws.fbwTick,refreshSoon);
watch(()=>currentShop.value?.ready,refreshSoon);
onMounted(async()=>{
  timer=setInterval(()=>{if(!document.hidden)load();},30000);
  await reload();
});
onBeforeUnmount(()=>{seq++;clearInterval(timer);clearTimeout(debounce);});
</script>
<template>
<div class="page stocks-page">
  <div class="sync-bar panel">
    <div><b>{{wb?'FBW · WB 平台仓':'FBO · Ozon 历史快照'}}</b>
      <p>{{wb?'每 '+seconds+' 秒读取一次。WB 约每 30 分钟更新报表，最近读取时间仅代表 ERP 取数时间。':'仅供查询，不自动同步。'}} FBS 数量在<router-link :to="workspacePath('/stocks')">自管库存</router-link>中维护。</p>
    </div>
    <el-button v-if="wb" type="primary" :loading="syncing||pending" :disabled="!enabled" @click="sync"><AppIcon name="sync" :size="15"/>同步本店 FBW</el-button>
  </div>
  <el-alert v-if="issue" :title="issue" type="warning" :closable="false" show-icon/>
  <section class="panel">
    <div class="figures">
      <div><span>{{issue?'已返回可售（含缓存）':'可售合计'}}</span><strong>{{fmt(total)}} <small>件</small></strong></div>
      <div><span>已返回商品</span><strong>{{known.length}}</strong></div>
      <div><span>低库存</span><strong class="low">{{allRows.filter(r=>r.low).length}}</strong></div>
      <div><span>未返回数量</span><strong>{{allRows.length-known.length}}</strong></div>
    </div>
    <div class="bar">
      <el-input v-model="q" clearable placeholder="搜索商品、货号、条码" style="max-width:320px"/>
      <el-select v-model="limit" style="width:135px"><el-option label="全部状态" value="all"/><el-option label="低库存" value="low"/><el-option label="未返回" value="none"/></el-select>
      <el-button :loading="loading" @click="reload">刷新列表</el-button>
    </div>
    <el-table :data="pageRows" row-key="key" v-loading="loading&&!allRows.length" max-height="570" :empty-text="enabled?'暂无匹配的商品':'请先绑定并启用店铺'">
      <el-table-column label="商品 / 货号" min-width="254">
        <template #default="{row}"><div class="product">
          <ProductImage v-if="row.image_url" :src="row.image_url" fit="cover" lazy/>
          <div><b>{{row.alias||row.name||row.offer_id||'待补充商品'}}</b><small>{{row.offer_id||'—'}} · {{row.pid}}</small></div>
        </div></template>
      </el-table-column>
      <el-table-column :label="wb?'FBW 可售':'FBO 可售'" width="110" align="right">
        <template #default="{row}"><b :class="{low:row.low}">{{fmt(row.qty)}}</b><small v-if="row.low" class="low">预警值 {{row.threshold}}</small></template>
      </el-table-column>
      <el-table-column label="分仓明细" min-width="160" show-overflow-tooltip><template #default="{row}">{{row.warehouse_detail||'—'}}</template></el-table-column>
      <el-table-column label="最近读取" min-width="169"><template #default="{row}">{{row.at?time(row.at):'—'}}</template></el-table-column>
    </el-table>
    <el-pagination v-if="rows.length>50" v-model:current-page="page" :page-size="50" :total="rows.length" layout="total,prev,pager,next"/>
    <p>共 {{rows.length}} 条 · “—”表示平台未返回记录，合计与预警只统计有数量的商品。单店预警值在系统设置中调整。</p>
    <div v-if="wb" class="stamps"><span>{{currentShop?.name}} · {{snapshot?.sync?.lastError || error ? "更新失败" : time(snapshot?.lastSuccessAt)}}</span></div>
  </section>
</div>
</template>
<style scoped>
.sync-bar,.bar,.product,.stamps{display:flex;align-items:center;gap:12px}.bar,.stamps,.sync-bar{flex-wrap:wrap}.sync-bar{justify-content:space-between}.sync-bar b{font-size:16px}.sync-bar svg{margin-right:6px}.stocks-page p,.stocks-page small,.stamps,.figures span{font-size:12px;color:var(--secondary);line-height:1.65}.sync-bar p{margin:5px 0 0}.sync-bar a{color:var(--accent);margin:0 4px}.stocks-page>.el-alert{margin-bottom:16px}
.figures{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:22px}.figures strong{font-size:25px;display:block;margin-top:6px}.figures>div{padding-left:16px;border-left:3px solid #e6d9fa}.low{color:#bd542d!important}.bar{margin-bottom:16px}.product .el-image{height:54px;width:43px;flex:none;border-radius:6px}.product small,td small{display:block}.stamps{border-top:1px solid var(--line);padding-top:13px}.el-pagination{margin-top:12px}
@media(max-width:730px){.figures{grid-template-columns:repeat(2,1fr)}}
</style>
