<script setup>
import {computed,ref} from 'vue';
import {ElMessage} from 'element-plus';
import DispatchReview from './DispatchReview.vue';
import {central,activeId} from '../shops.js';
import {inventory,warehouses,warehouseName,pending,routes,refreshInventory} from '../inventory.js';
const props=defineProps(['modelValue','shops','options']);
const emit=defineEmits(['update:modelValue']);
const shop=id=>props.shops.find(s=>s.id===id)?.name || id;
const assigning=computed(()=>pending.value.filter(r=>r.warehouseId==null));
const receipts=computed(()=>pending.value.length-assigning.value.length);
const reviewer=ref(null);
const normal=computed(()=>assigning.value.filter(r=>r.suggested&&!r.review));
const exceptions=computed(()=>assigning.value.length-normal.value.length);
const onlyIssues=ref(false);
const visibleRows=computed(()=>onlyIssues.value && exceptions.value ? assigning.value.filter(o=>o.review):pending.value);
const preselect=r=>r.warehouseId?'退货待验收':r.state==='returned'?'退货核对':r.state==='fulfilled'?'已成交待扣':r.review?'需核对':'待审核';
const busy=ref(false),error=ref(''),mode=ref(''),form=ref({}),task=ref(null);
const titles={warehouse:'管理海外仓',route:'默认发货仓设置',assign:'审核发货仓',receive:'确认退货验收'};
const assignment=computed(()=>{
  if(mode.value!=='assign'||!task.value)return [];
  const bins=inventory.value.find(i=>i.id===task.value.itemId)?.bins||[];
  const qty=task.value.shipped??task.value.qty;
  return warehouses.value.map(w=>{
    const bin=bins.find(b=>b.warehouseId===w.id);
    const after=(bin?.available??0)-qty;
    return {...w,after,label:w.name+' · '+(bin?'可用 '+bin.available:'未录入')+' → 本单后 '+after};
  }).sort((a,b)=>b.after-a.after);
});
const chosen=computed(()=>assignment.value.find(w=>w.id===form.value.warehouseId));
const visible=computed({get:()=>!!mode.value,set:v=>{if(!v)mode.value=''}});
function open(kind,row=null){
  task.value=row;
  mode.value=kind;
  error.value='';
  const waiting=[...new Set(assigning.value.map(o=>o.shopId))];
  const preferred=waiting.length===1?waiting[0]:activeId.value;
  const defaultShop=props.shops.find(s=>s.enabled&&s.id===preferred)||props.shops.find(s=>s.enabled);
  form.value=kind==='warehouse'?{name:''}:kind==='route'?{shopId:defaultShop?.id,source:'',shopDefault:true}:
    {warehouseId:kind==='assign'?row.suggested:undefined,revision:kind==='assign'?row.revision:undefined,
     stamp:row.stamp,qty:row.qty,state:row.state,previousWarehouseId:row.warehouseId,
     received:row.received,quantity:row.qty-row.received,close:false};
}
function matchSource(row){
  open('route');
  form.value={shopId:row.shopId,source:row.code||row.source,shopDefault:false};
}
defineExpose({matchSource});
async function save(path,data,message){
  if(busy.value)return;
  busy.value=true;error.value='';
  try{
    const result=await central('inventory/'+path,{method:'POST',body:JSON.stringify(data)});
    await refreshInventory();
    ElMessage.success(message);
    if(mode.value==='route'||mode.value==='warehouse')open(mode.value);
    else mode.value='';
  }catch(e){error.value=e.message;await refreshInventory();}
  finally{busy.value=false;}
}
function submit(){
  if(mode.value==='warehouse')return save('warehouses',form.value,'仓库已保存');
  if(mode.value==='route')return save('routes',form.value,'已更新预选规则，订单仍需审核');
  return save('tasks/'+task.value.id,form.value,mode.value==='assign'?'已指定发货仓':'退货验收已记录');
}
</script>
<template>
<section class="panel wh">
  <div class="wh-toolbar">
    <strong>FBS 海外仓</strong>
    <el-select style="width:200px" clearable placeholder="全部海外仓" aria-label="筛选海外仓" :model-value="modelValue" @change="v=>emit('update:modelValue',v||null)">
      <el-option v-for="w in options" :key="w.id" :value="w.id" :label="w.name"/>
    </el-select>
    <el-button @click="open('warehouse')">管理海外仓</el-button>
    <el-button @click="open('route')">默认发货仓</el-button>
    <el-button @click="reviewer.corrections()">已确认改仓</el-button>
    <span :class="{attention:pending.length}">待审核 {{assigning.length}}　待验收 {{receipts}}</span>
  </div>
  <div class="wh-toolbar review-actions">
    <p>预选顺序为平台仓匹配、同名仓、店铺默认仓、唯一足量仓。审核前不扣库存。</p>
    <el-checkbox v-if="exceptions" v-model="onlyIssues">只看需核对 {{exceptions}}</el-checkbox>
    <el-button v-if="normal.length>1" type="primary" @click="reviewer.batch()">批量审核 {{normal.length}}</el-button>
  </div>
  <el-table v-if="pending.length" :data="visibleRows" row-key="id" max-height="360">
    <el-table-column label="全部仓待办" width="116"><template #default="{row}"><el-tag :type="row.warehouseId?'info':row.review?'warning':'primary'">{{preselect(row)}}</el-tag></template></el-table-column>
    <el-table-column label="店铺 / 订单" min-width="168"><template #default="{row}">{{shop(row.shopId)}}<br>{{row.orderId}}</template></el-table-column>
    <el-table-column label="商品 / 数量" min-width="155"><template #default="{row}">{{row.localSku}} · {{row.warehouseId?row.qty-row.received:row.shipped??row.qty}} 件</template></el-table-column>
    <el-table-column label="平台仓 / 原发货仓" min-width="160"><template #default="{row}">{{row.warehouseId?warehouseName(row.warehouseId):[row.source,row.sourceCode].filter(Boolean).join(' · ')||'平台未提供'}}</template></el-table-column>
    <el-table-column label="预选海外仓" min-width="158"><template #default="{row}">
      <template v-if="!row.warehouseId">
        <b :class="{attention:row.review}">{{row.suggested?warehouseName(row.suggested):'请手动选仓'}}</b>
        <small>{{row.reason}}<template v-if="row.suggested"> · 可用 {{row.available}}</template></small>
        <small v-if="row.left<0" class="attention">含前序待审，缺 {{-row.left}} 件</small>
      </template><span v-else>到货后验收</span>
    </template></el-table-column>
    <el-table-column width="146" align="right" fixed="right"><template #default="{row}">
      <el-button v-if="row.warehouseId" link type="primary" @click="open('receive',row)">验收退货</el-button>
      <el-button v-else-if="row.review" link type="warning" @click="open('assign',row)">核对并指定</el-button>
      <template v-else>
        <el-button link @click="open('assign',row)">改仓</el-button>
        <el-button size="small" type="primary" :disabled="busy" @click="save('approve',{lines:[row]},'已确认发货仓 · '+warehouseName(row.suggested))">确认指定</el-button>
      </template>
    </template></el-table-column>
  </el-table>
  <el-alert v-if="error&&!mode" :title="error" type="error" @close="error=''"/>
</section>
<DispatchReview ref="reviewer"/>
<el-dialog v-model="visible" :title="titles[mode]" width="min(590px,95vw)" destroy-on-close :close-on-click-modal="false" :show-close="!busy" :close-on-press-escape="!busy">
  <el-alert v-if="error" :title="error" type="error" :closable="false"/>
  <el-form label-position="top" @submit.prevent="submit">
    <template v-if="mode==='warehouse'">
      <div v-for="w in warehouses" :key="w.id" class="wh-row">{{w.name}}<el-button link type="primary" @click="form={id:w.id,name:w.name}">改名</el-button></div>
      <el-form-item :label="form.id?'修改仓名':'新增海外仓'"><el-input v-model="form.name" placeholder="输入海外仓名称" maxlength="60" /></el-form-item>
      <p>同一海外仓只建一次。改名会影响同名仓预选，已绑定的仓库编号不受影响。</p>
    </template>
    <template v-else-if="mode==='route'">
      <div v-for="r in routes" :key="r.shopId+':'+r.source" class="wh-row">{{shop(r.shopId)}} · {{r.source||'店铺默认'}} → {{warehouseName(r.warehouseId)}}
        <div><el-button link type="primary" @click="form={...r,shopDefault:!r.source}">修改</el-button>
        <el-button link type="danger" :disabled="busy" @click="save('routes',{...r,shopDefault:!r.source,remove:true},'已取消预选规则')">移除</el-button></div>
      </div>
      <el-form-item label="店铺"><el-select v-model="form.shopId" @change="form.warehouseId=undefined;form.source=''"><el-option v-for="s in shops.filter(s=>s.enabled)" :key="s.id" :value="s.id" :label="s.name"/></el-select></el-form-item>
      <el-radio-group v-model="form.shopDefault"><el-radio :value="true">整店默认仓</el-radio><el-radio :value="false">指定平台仓</el-radio></el-radio-group>
      <el-form-item v-if="!form.shopDefault" label="平台发货仓编号或完整仓名"><el-input v-model="form.source" placeholder="填写订单中的仓库编号或名称"/></el-form-item>
      <p>指定平台仓优先于整店默认仓，编号优先于名称。保存只更新待审及后续订单的预选结果，不会扣库存或改动已确认订单。</p>
    </template>
    <template v-else-if="task">
      <b>{{shop(task.shopId)}} · {{task.orderId}}</b>
      <p>{{task.name}} · {{task.localSku}} · {{task.warehouseId?task.qty-task.received:task.shipped??task.qty}} 件</p>
      <p v-if="mode==='assign'">平台发货仓 {{task.source||task.sourceCode||'未提供'}}。仅处理本条，确认后{{task.state==='held'?'占用库存':'扣减实物'}}，不影响其他订单。余额未计入其他待分仓订单。</p>
      <template v-else>
        <el-form-item label="本次实际收到的可售数量"><el-input-number v-model="form.quantity" :min="0" :max="task.qty-task.received" :precision="0"/></el-form-item>
        <el-checkbox v-if="form.quantity<task.qty-task.received" v-model="form.close">剩余商品不可售，不入库并结束验收</el-checkbox>
        <p>请在收到货并检查后确认。未结束验收的剩余数量会保留在待办中。</p>
      </template>
    </template>
    <el-form-item v-if="mode!=='warehouse'" :label="mode==='receive'?'实际收货仓':'发货海外仓'">
      <el-select v-model="form.warehouseId" aria-label="选择海外仓" placeholder="请选择海外仓"><el-option v-for="w in mode==='assign'?assignment:warehouses" :key="w.id" :value="w.id" :label="w.label||w.name"/></el-select>
    </el-form-item>
    <el-alert v-if="chosen && chosen.after<0" type="warning" :closable="false" :title="'该仓可用不足，处理后缺 '+(-chosen.after)+' 件。请核对实际发货仓和库存。'"/>
    <p v-else-if="mode==='assign'&&task.left<0&&chosen?.id===task.suggested" class="attention">该仓不足以满足全部待审订单，确认后请核对其余明细。</p>
  </el-form>
  <template #footer><el-button :disabled="busy" @click="visible=false">关闭</el-button><el-button type="primary" :loading="busy" :disabled="mode!=='warehouse'&&!form.warehouseId" @click="submit">{{mode==='receive'?'确认验收':mode==='assign'?'确认指定':mode==='warehouse'?'保存仓库':'保存预选'}}</el-button></template>
</el-dialog>
</template>
<style scoped>
.review-actions p{margin-right:auto}.wh small{display:block;color:var(--secondary);font-size:12px}
.wh .attention{color:#b54d27;font-weight:600}
.wh-toolbar,.wh-row{display:flex;align-items:center;flex-wrap:wrap;gap:12px}.wh-toolbar .el-button{margin:0}.wh-toolbar span{margin-left:auto;font-size:13px}.attention{color:#b54d27;font-weight:600}.wh-row{justify-content:space-between;border-bottom:1px solid var(--line);padding:9px 0;margin-bottom:10px}p{font-size:13px;color:var(--secondary);line-height:1.65;margin:10px 0}
</style>
