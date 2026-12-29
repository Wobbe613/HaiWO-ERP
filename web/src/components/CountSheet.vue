<script setup>
import {computed,ref,watch} from 'vue';
import {ElMessage} from 'element-plus';
import {inventory,warehouses,warehouseName,refreshInventory} from '../inventory.js';
import {central} from '../shops.js';
import {previewCounts} from '../count-sheet.js';
const visible=ref(false),wh=ref(null),text=ref(''),note=ref(''),preview=ref(null);
const busy=ref(false),error=ref(''),confirm=ref(false);
function open(id){
  wh.value=id;text.value='';note.value='';preview.value=null;
  error.value='';confirm.value=false;visible.value=true;
}
defineExpose({open});
watch([wh,text],()=>{preview.value=null;error.value='';confirm.value=false});
const changes=computed(()=>preview.value?.rows.filter(r=>r.old!==r.quantity)??[]);
const deficit=computed(()=>changes.value.some(r=>r.available<0));
async function save(){
  if(busy.value||!preview.value||preview.value.errors.length||!changes.value.length||!confirm.value)return;
  busy.value=true;
  try{
    const lines=preview.value.rows.map(({id,revision,quantity})=>({id,revision,quantity}));
    const result=await central('inventory/stocktake',{method:'POST',body:JSON.stringify({warehouseId:wh.value,note:note.value,lines})});
    visible.value=false;
    ElMessage.success('已盘点 '+warehouseName(wh.value)+' · 更新 '+result.changed+' 项');
  }catch(e){error.value=e.message+'，请核对流水后重新预览';preview.value=null;confirm.value=false}
  finally{await refreshInventory();busy.value=false}
}
</script>
<template>
<el-dialog v-model="visible" title="批量盘点 · 单仓对账" width="min(780px,96vw)" :close-on-click-modal="false" :show-close="!busy" :close-on-press-escape="!busy">
  <el-select v-model="wh" placeholder="请选择实际盘点的海外仓" :disabled="busy">
    <el-option v-for="w in warehouses" :key="w.id" :value="w.id" :label="w.name"/>
  </el-select>
  <p>从 Excel 复制两列，不含表头。第一列为本地 SKU，第二列为仓库实物总数（含已占用）。同一批货只填一次，未列出的商品保持原数。</p>
  <el-input v-model="text" type="textarea" :rows="4" :disabled="busy" placeholder="在这里粘贴两列数据，用 Tab 分隔"/>
  <el-input style="margin:12px 0" v-model="note" maxlength="200" :disabled="busy" placeholder="盘点备注，例如海外仓对账单号"/>
  <el-alert v-if="error" :title="error" type="error" :closable="false"/>
  <template v-if="preview">
    <el-alert v-if="preview.errors.length" :title="preview.errors.slice(0,4).join('；')+'（共 '+preview.errors.length+' 处错误，整批未写入）'" type="error" :closable="false"/>
    <template v-else>
      <el-table :data="preview.rows" max-height="275">
        <el-table-column label="本地 SKU" prop="sku" min-width="135"/>
        <el-table-column label="账面实物"><template #default="{row}">{{row.old??'未建仓'}}</template></el-table-column>
        <el-table-column label="盘点实物" prop="quantity"/>
        <el-table-column label="差异"><template #default="{row}">{{row.delta>0?'+':''}}{{row.delta}}</template></el-table-column>
        <el-table-column label="保留占用" prop="reserved"/>
        <el-table-column label="调整后可用" prop="available"/>
      </el-table>
      <el-alert v-if="deficit" title="部分实物少于订单占用，保存后将出现缺货，请先核实订单。" type="warning" :closable="false"/>
      <el-checkbox v-if="changes.length" v-model="confirm" :disabled="busy">确认按盘点数覆盖「{{warehouseName(wh)}}」的 {{changes.length}} 项实物库存</el-checkbox>
      <p v-else>账面数与盘点数一致。</p>
    </template>
  </template>
  <template #footer>
    <el-button @click="visible=false" :disabled="busy">取消</el-button>
    <el-button v-if="!preview||preview.errors.length" type="primary" :disabled="!wh||!text.trim()||busy" @click="preview=previewCounts(text,inventory,wh);error=''">预览差异</el-button>
    <el-button v-else type="primary" :loading="busy" :disabled="!confirm||!changes.length" @click="save">确认盘点</el-button>
  </template>
</el-dialog>
</template>
