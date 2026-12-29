<script setup>
import {computed,ref} from 'vue';
import {ElMessage} from 'element-plus';
import {central,shops} from '../shops.js';
import {inventory,pending,refreshInventory,warehouseName,warehouses} from '../inventory.js';

const modal=ref(''),rows=ref([]),selected=ref([]),busy=ref(false),error=ref(''),query=ref('');
const current=ref(null),destination=ref(null);
const shop=id=>shops.value.find(s=>s.id===id)?.name||id;
const visible=computed({get:()=>!!modal.value,set:v=>{if(!v)modal.value=''}});
const changing=computed(()=>modal.value==='change');
const shown=computed(()=>rows.value.filter(r=>[shop(r.shopId),r.orderId,r.localSku,warehouseName(r.warehouseId)]
  .some(s=>s.toLowerCase().includes(query.value.trim().toLowerCase()))));
const targets=computed(()=>{
  const bins=inventory.value.find(i=>i.id===current.value?.itemId)?.bins||[];
  return warehouses.value.filter(w=>w.id!==current.value?.warehouseId).map(w=>({
    ...w,available:bins.find(b=>b.warehouseId===w.id)?.available??0
  })).sort((a,b)=>b.available-a.available);
});
function batch(){
  rows.value=pending.value.filter(o=>!o.warehouseId&&o.suggested&&!o.review).slice(0,500).map(o=>({...o}));
  selected.value=rows.value.map(r=>r.id);
  error.value='';modal.value='batch';
}
async function corrections(){
  error.value='';current.value=null;destination.value=null;query.value='';rows.value=[];
  modal.value='change';busy.value=true;
  try{rows.value=(await central('inventory/assignments')).rows}
  catch(e){error.value=e.message}finally{busy.value=false}
}
defineExpose({batch,corrections});
async function commit(){
  if(busy.value)return;
  const item=current.value;
  const lines=rows.value.filter(r=>selected.value.includes(r.id));
  const change=changing.value;
  if(change?(!item||!destination.value):!lines.length)return;
  busy.value=true;
  try{
    const path=change?'assignments/'+item.id:'approve';
    const result=await central('inventory/'+path,{method:'POST',body:JSON.stringify(change?{...item,destination:destination.value}:{lines})});
    ElMessage.success(change?'已转移订单占用，实物总数不变':'已确认 '+result.approved+' 条发货明细');
    modal.value='';
  }catch(e){error.value=e.message+'。请关闭后重新打开核对。'}
  finally{await refreshInventory();busy.value=false}
}
</script>
<template>
<el-dialog v-model="visible" :title="changing?'已确认订单 · 修改发货仓':'批量审核发货仓'" width="min(910px,96vw)" destroy-on-close
  :close-on-click-modal="false" :show-close="!busy" :close-on-press-escape="!busy">
  <el-alert v-if="error" :title="error" type="error" :closable="false"/>
  <template v-if="changing">
    <p>仅可修改尚在占用库存的订单。请先核实实际发货情况，改仓只在 ERP 转移占用，不会通知仓库。</p>
    <el-input v-model="query" clearable placeholder="搜索店铺、订单号、本地 SKU 或当前发货仓" style="margin-bottom:12px"/>
    <el-table v-loading="busy" :data="shown" max-height="300" empty-text="暂无符合条件的占用订单">
      <el-table-column label="店铺 / 订单" min-width="205"><template #default="{row}">{{shop(row.shopId)}}<br>{{row.orderId}}</template></el-table-column>
      <el-table-column label="实物 SKU" prop="localSku" min-width="120"/>
      <el-table-column label="占用" prop="qty" width="75"/>
      <el-table-column label="当前仓" min-width="115"><template #default="{row}">{{warehouseName(row.warehouseId)}}</template></el-table-column>
      <el-table-column width="90"><template #default="{row}"><el-button link type="primary" :disabled="busy" @click="current=row;destination=null">{{current?.id===row.id?'已选择':'改仓'}}</el-button></template></el-table-column>
    </el-table>
    <template v-if="current">
      <p>{{shop(current.shopId)}} · {{current.orderId}} · {{current.localSku}} · {{current.qty}} 件，从「{{warehouseName(current.warehouseId)}}」改至</p>
      <el-select v-model="destination" placeholder="请选择库存足够的目标仓" :disabled="busy">
        <el-option v-for="w in targets" :key="w.id" :value="w.id" :label="w.name+' · 可用 '+w.available" :disabled="w.available<current.qty"/>
      </el-select>
    </template>
  </template>
  <template v-else>
    <p>只列出已预选且库存充足的待发明细，每批最多 500 条。取消勾选可留待单独处理。确认后占用库存，不会向平台发货。</p>
    <el-table :data="rows" max-height="400" row-key="id">
      <el-table-column width="56">
        <template #header><el-checkbox aria-label="全选" :disabled="busy" :model-value="selected.length===rows.length" :indeterminate="!!selected.length&&selected.length<rows.length" @change="v=>selected=v?rows.map(r=>r.id):[]"/></template>
        <template #default="{row}"><el-checkbox :model-value="selected.includes(row.id)" @change="v=>selected=v?[...selected,row.id]:selected.filter(id=>id!==row.id)" :disabled="busy" :aria-label="row.orderId"/></template>
      </el-table-column>
      <el-table-column label="店铺 / 订单" min-width="205"><template #default="{row}">{{shop(row.shopId)}}<br>{{row.orderId}}</template></el-table-column>
      <el-table-column label="商品 / 数量" min-width="126"><template #default="{row}">{{row.localSku}} · {{row.qty}} 件</template></el-table-column>
      <el-table-column label="平台发货仓" min-width="158"><template #default="{row}">{{row.source||row.sourceCode||'未提供'}}</template></el-table-column>
      <el-table-column label="确认发货仓" min-width="136"><template #default="{row}"><b>{{warehouseName(row.suggested)}}</b><br>{{row.reason}}</template></el-table-column>
    </el-table>
  </template>
  <template #footer>
    <el-button :disabled="busy" @click="visible=false">关闭</el-button>
    <el-button type="primary" :loading="busy" :disabled="!!error||(changing?!destination:!selected.length)" @click="commit">{{changing?'确认改仓':'确认所选 '+selected.length+' 条'}}</el-button>
  </template>
</el-dialog>
</template>
<style scoped>
p{font-size:13px;color:var(--secondary);line-height:1.7;overflow-wrap:anywhere}b{color:var(--accent)}
</style>
