<script setup>
import ProductImage from '../components/ProductImage.vue';
import {ref,computed,onMounted,onBeforeUnmount,watch} from 'vue';
import {ElMessage,ElMessageBox} from 'element-plus';
import {workspace} from '../workspace.js';
import {api} from '../api.js';
import {csvCell} from '../utils/dashboard.js';
import AppIcon from '../components/AppIcon.vue';
const rows=ref([]),products=ref([]),statuses=ref([]),loading=ref(false),saving=ref(false),error=ref(''),productError=ref('');
const q=ref(''),progress=ref(''),dates=ref([]),page=ref(1),drawer=ref(false),form=ref({}),manualAmount=ref(false),editing=ref(null),pending=ref(null);
const originalSku=ref('');
const trash=ref(false);
let controller,disposed=false;
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
const blank=()=>({platform:workspace.value,progress:'draft',product_id:'',sku:'',name:'',image_url:'',purchase_date:today(),factory_ship_date:'',supplier_url:'',purchase_note:'',qty:1,carton_count:0,unit_cost:0,total_amount:null,currency:'CNY',received_qty:0,warehouse:'',domestic_warehouse:'',tracking_no:'',pack_info:''});
const columns=[
 {key:'sku',label:'SKU',width:145},{key:'purchase_date',label:'采购日期',width:120,type:'date'},
 {key:'factory_ship_date',label:'厂家发货日期',width:130,type:'date'},
 {key:'supplier_url',label:'厂家链接',width:150,type:'url'},
 {key:'purchase_note',label:'采购备注',width:180},
 {key:'qty',label:'数量',width:85,type:'number'},{key:'carton_count',label:'外箱数',width:85,type:'number'},
 {key:'unit_cost',label:'单价',width:105,type:'money'},{key:'total_amount',label:'总金额',width:125,type:'money'},
 {key:'platform',label:'平台',width:85,readonly:true},{key:'warehouse',label:'仓库',width:120},
 {key:'domestic_warehouse',label:'国内仓',width:105},{key:'tracking_no',label:'运单号',width:180},
 {key:'pack_info',label:'实际尺寸和重量',width:240},
];
const filtered=computed(()=>rows.value.filter(row=>{
 const text=q.value.trim().toLowerCase();
 return (!text || [row.sku,row.name,row.purchase_note,row.tracking_no,row.warehouse,row.domestic_warehouse,row.po_number,row.pack_info].some(v=>String(v || '').toLowerCase().includes(text)))
  && (!progress.value || row.progress===progress.value)
  && (!dates.value?.length || row.purchase_date && row.purchase_date>=dates.value[0] && row.purchase_date<=dates.value[1]);
}));
const pageRows=computed(()=>filtered.value.slice((page.value-1)*100,page.value*100));
const totals=computed(()=>Object.entries(filtered.value.filter(r=>!r.deleted_at && r.progress!=='cancelled').reduce((out,row)=>{out[row.currency]=(out[row.currency] || 0)+row.amount;return out;},{})));
const autoAmount=computed(()=>Math.round((Number(form.value.qty || 0)*Number(form.value.unit_cost || 0)+Number.EPSILON)*100)/100);
const fmt=(v,digits=0)=>v==null?'—':Number(v).toLocaleString('zh-CN',{minimumFractionDigits:digits,maximumFractionDigits:digits});
const symbol=currency=>({CNY:'¥',RUB:'₽',USD:'$'})[currency] || currency+' ';
const money=(row,value)=>symbol(row.currency)+fmt(value,2);
const state=value=>statuses.value.find(s=>s.value===value) || {label:value || '待采购',type:'info'};
const options=computed(()=>products.value.map(p=>({...p,label:[p.offer_id || p.pid,p.alias || p.name].filter(Boolean).join(' · ')})));
async function load(){
 controller?.abort();const request=new AbortController();controller=request;loading.value=true;error.value='';
 try{const result=await api.purchaseLedger({signal:request.signal},trash.value);if(disposed || request.signal.aborted)return;rows.value=result.rows;statuses.value=result.statuses;page.value=Math.min(page.value,Math.max(1,Math.ceil(filtered.value.length/100)));}
 catch(e){if(!disposed && !request.signal.aborted)error.value=e.message;}
 finally{if(controller===request)loading.value=false;}
}
async function loadProducts(){try{const result=await api.stocks();if(!disposed)products.value=result.rows;}catch(e){if(!disposed)productError.value='商品档案暂未加载，可手填 SKU 和名称。';}}
function open(row=null,copy=false){
 editing.value=null;
 form.value=row?{...blank(),...row,...(copy?{id:undefined,revision:undefined,progress:'draft',received_qty:0,purchase_date:today(),factory_ship_date:'',tracking_no:''}:{})}:blank();
 originalSku.value=row?.sku || '';
 manualAmount.value=form.value.total_amount!=null;drawer.value=true;
}
function pickProduct(id){
 const product=products.value.find(p=>p.pid===id);if(!product)return;
 Object.assign(form.value,{product_id:product.pid,sku:product.offer_id || product.pid,name:product.alias || product.name || '',image_url:product.image_url || ''});
}
function changeProgress(value){
 if(value==='completed')form.value.received_qty=form.value.qty;
}
function changeRowProgress(row,value){
 if(value==='partially_received'){open(row);form.value.progress=value;return;}
 patch(row,{progress:value});
}
function linkedProduct(sku){
 const matches=products.value.filter(p=>(p.offer_id || p.pid)===sku || p.pid===sku);
 return matches.length===1?matches[0].pid:'';
}
function toggleAmount(value){form.value.total_amount=value?(form.value.total_amount ?? autoAmount.value):null;}
async function save(){
 if(manualAmount.value && form.value.total_amount==null){ElMessage.error('请填写实际总金额');return;}
 saving.value=true;
 try{
  const body={...form.value,product_id:form.value.sku===originalSku.value?form.value.product_id:linkedProduct(form.value.sku),total_amount:manualAmount.value?form.value.total_amount:null};
  if(body.id)await api.updatePurchaseLine(body.id,body);else await api.createPurchaseLine(body);
  drawer.value=false;ElMessage.success('采购记录已保存');await load();
 }catch(e){ElMessage.error(e.message);}
 finally{saving.value=false;}
}
function editCell(row,column){
 if(trash.value || pending.value || drawer.value)return;
 const field=column.property,definition=columns.find(c=>c.key===field);
 if(field!=='name' && (!definition || definition.readonly))return;
 editing.value={id:row.id,field,value:field==='total_amount'?(row.total_amount ?? row.amount):(row[field] ?? ''),type:definition?.type || 'text'};
}
async function patch(row,changes){
 if(pending.value)return;
 pending.value=row.id;
 try{const result=await api.updatePurchaseLine(row.id,{...changes,revision:row.revision});Object.assign(row,result.row);editing.value=null;ElMessage.success('已保存');}
 catch(e){ElMessage.error(e.message);editing.value=null;await load();}
 finally{pending.value=null;}
}
async function commitCell(row){
 const edit=editing.value;if(!edit || edit.id!==row.id || pending.value)return;
 let value=edit.value;
 if(edit.type==='number' || edit.type==='money')value=value===''?(edit.field==='total_amount'?null:''):Number(value);
 if(value===row[edit.field]){editing.value=null;return;}
 await patch(row,{[edit.field]:value,...(edit.field==='sku'?{product_id:linkedProduct(value)}:{})});
}
function search(){page.value=1;}
function resetFilters(){q.value='';progress.value='';dates.value=[];page.value=1;}
async function changeDeleted(row,restore=false){
 if(pending.value || saving.value)return;
 editing.value=null;pending.value=row.id;
 try{
  await ElMessageBox.confirm(`${restore?'恢复':'删除'}采购记录：${row.name || row.sku}（SKU：${row.sku}），数量 ${fmt(row.qty)}，${money(row,row.amount)}。${restore?'恢复后将重新计入采购统计；在途数量也会重新计入补货建议。':'删除后移入回收站，不再计入采购合计和在途补货量，可以恢复。'}`,
   restore?'恢复采购记录':'确认删除采购记录',{confirmButtonText:restore?'恢复记录':'删除记录',cancelButtonText:'取消',type:restore?'info':'warning',closeOnClickModal:false});
  if(restore)await api.restorePurchaseLine(row.id,row.revision);else await api.deletePurchaseLine(row.id,row.revision);
  ElMessage.success(restore?'采购记录已恢复':'已移入回收站');
  await load();
 }catch(e){if(e!=='cancel' && e!=='close'){ElMessage.error(e.message || '操作失败');await load();}}
 finally{pending.value=null;}
}
watch(trash,()=>{rows.value=[];editing.value=null;resetFilters();load();});
function exportRows(){
 const headers=['进度','产品图片','产品名字及型号',...columns.map(c=>c.label),'币种','已入库数量','金额方式'];
 const lines=[headers,...filtered.value.map(row=>[state(row.progress).label,row.image_url,row.name,...columns.map(c=>c.key==='total_amount'?row.amount:c.key==='platform'?(row.platform==='wb'?'WB':'OZON'):row[c.key]),row.currency,row.received_qty,row.amount_is_manual?'手填':'自动计算'])];
 const url=URL.createObjectURL(new Blob(['\uFEFF'+lines.map(line=>line.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8;'}));
 const a=document.createElement('a');a.href=url;a.download=`Haiwo_${workspace.value.toUpperCase()}${trash.value?'采购回收站':'采购表'}_${today()}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
watch(()=>form.value.qty,value=>{if(form.value.progress==='completed')form.value.received_qty=value;});
onMounted(()=>{load();loadProducts();});onBeforeUnmount(()=>{disposed=true;controller?.abort();});
</script>
<template>
 <div class="page purchase-page">
  <div class="purchase-intro"><div><strong>{{ workspace==='wb'?'WB':'Ozon' }} 采购明细表</strong><p>一行一个 SKU · 双击单元格修改，回车或移开焦点保存 · 向右滚动查看物流与包装</p></div><div class="purchase-actions"><el-button @click="load" :loading="loading">刷新</el-button><el-button @click="exportRows" :disabled="!filtered.length"><AppIcon name="download" :size="14"/>导出表格</el-button><el-button :disabled="pending!==null || loading" @click="trash=!trash">{{ trash?'返回采购表':'回收站' }}</el-button><el-button v-if="!trash" type="primary" @click="open()"><AppIcon name="plus" :size="14"/>新增采购</el-button></div></div>
  <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon/>
  <el-alert v-if="trash" title="回收站：已删除的采购记录不计入采购合计和在途补货量，可逐条恢复。" type="info" :closable="false" show-icon style="margin-bottom:16px"/>
  <section class="panel purchase-panel">
   <div class="purchase-filters"><el-input v-model="q" placeholder="搜索产品、SKU、运单号或仓库" clearable @input="search"/><el-select v-model="progress" placeholder="全部进度" clearable @change="search"><el-option v-for="s in statuses" :key="s.value" :label="s.label" :value="s.value"/></el-select><el-date-picker v-model="dates" type="daterange" value-format="YYYY-MM-DD" start-placeholder="采购开始日期" end-placeholder="结束日期" @change="search"/><el-button @click="resetFilters">重置筛选</el-button><span>共 {{ filtered.length }} 条 · 每页 100 条</span></div>
   <el-table :data="pageRows" row-key="id" v-loading="loading" border :height="560" size="small" @cell-dblclick="editCell" :row-class-name="({row})=>row.progress==='cancelled'?'ledger-cancelled':''" :empty-text="trash?'回收站暂无采购记录':'暂无匹配采购记录，可重置筛选或新增采购'">
    <el-table-column prop="progress" label="进度" width="125" fixed="left"><template #default="{row}"><el-select :model-value="row.progress" @change="value=>changeRowProgress(row,value)" :disabled="trash || pending!==null" class="progress-select" :class="'progress-'+state(row.progress).type"><el-option v-for="s in statuses.filter(s=>!s.legacy || s.value===row.progress)" :key="s.value" :label="s.label" :value="s.value"/></el-select></template></el-table-column>
    <el-table-column prop="image_url" label="产品图片" width="85"><template #default="{row}"><ProductImage :src="row.image_url || ''" fit="cover" class="purchase-thumb" :preview-src-list="row.image_url?[row.image_url]:[]" preview-teleported><template #error><div class="purchase-photo-empty"><AppIcon name="box" :size="20"/></div></template></ProductImage></template></el-table-column>
    <el-table-column prop="name" label="产品名字及型号" min-width="190"><template #default="{row}"><input v-if="editing?.id===row.id && editing.field==='name'" v-model="editing.value" class="ledger-cell-editor" autofocus @blur="commitCell(row)" @keydown.enter.prevent="commitCell(row)" @keydown.esc="editing=null"/><span v-else class="ledger-text purchase-name" title="双击修改产品名字及型号">{{ row.name || row.sku }}</span></template></el-table-column>
    <el-table-column v-for="column in columns" :key="column.key" :prop="column.key" :label="column.label" :width="column.width" :align="['qty','carton_count','unit_cost','total_amount'].includes(column.key)?'right':'left'">
     <template #default="{row}">
      <input v-if="editing?.id===row.id && editing.field===column.key" v-model="editing.value" :type="column.type==='date'?'date':['number','money'].includes(column.type)?'number':'text'" :step="column.type==='money'?'0.01':'1'" class="ledger-cell-editor" autofocus @blur="commitCell(row)" @keydown.enter.prevent="commitCell(row)" @keydown.esc="editing=null"/>
      <template v-else-if="column.key==='unit_cost'">{{ money(row,row.unit_cost) }}</template>
      <template v-else-if="column.key==='total_amount'"><strong>{{ money(row,row.amount) }}</strong><div class="amount-mode">{{ row.amount_is_manual?'手填金额':'自动计算' }}</div></template>
      <el-tag v-else-if="column.key==='platform'" :class="row.platform==='wb'?'tag-wb':'tag-ozon'">{{ row.platform==='wb'?'WB':'OZON' }}</el-tag>
      <a v-else-if="column.key==='supplier_url' && row.supplier_url" :href="row.supplier_url" target="_blank" rel="noopener noreferrer" class="supplier-link" :title="row.supplier_url">查看厂家链接 ↗</a>
      <span v-else class="ledger-text" :class="{'sku-text':column.key==='sku'}" :title="String(row[column.key] ?? '双击填写')">{{ row[column.key] ?? '—' }}</span>
     </template>
    </el-table-column>
    <el-table-column label="操作" width="160" fixed="right"><template #default="{row}"><el-button v-if="trash" link type="primary" :disabled="pending!==null" @click="changeDeleted(row,true)">恢复</el-button><template v-else><el-button link type="primary" :disabled="pending!==null" @click="open(row)">编辑</el-button><el-button link type="primary" :disabled="pending!==null" @click="open(row,true)">复制</el-button><el-button link type="danger" :disabled="pending!==null" @click="changeDeleted(row)">删除</el-button></template><div v-if="trash" class="amount-mode">删除于 {{ row.deleted_at?.slice(0,10) }}</div></template></el-table-column>
   </el-table>
   <div class="purchase-footer"><span>共 {{ filtered.length }} 条采购记录<span v-for="[currency,amount] in totals" :key="currency" class="currency-total">{{ currency }} 合计 {{ symbol(currency) }}{{ fmt(amount,2) }}</span><small>合计不含已取消记录，不同币种分别统计。</small></span><el-pagination v-model:current-page="page" :page-size="100" :total="filtered.length" layout="prev,pager,next" hide-on-single-page/></div>
   <p class="purchase-footnote">厂家已发货不等于头程在途；头程在途与部分入库的未收数量会抵扣补货建议。完成表示目的仓已入库，仅记录本地台账，不直接修改平台库存。</p>
  </section>
  <el-drawer v-model="drawer" :title="form.id?'编辑采购记录':'新增采购记录'" size="min(900px,96vw)" :close-on-click-modal="false" :close-on-press-escape="!saving">
   <el-alert v-if="productError" :title="productError" type="info" :closable="false"/>
   <el-form label-position="top" class="purchase-form" @submit.prevent="save">
    <h3>产品与采购</h3>
    <div class="form-grid">
     <el-form-item label="选择已有商品" class="span-two"><div class="product-picker"><ProductImage :src="form.image_url || ''" fit="cover"><template #error><div class="purchase-photo-empty"><AppIcon name="box" :size="22"/></div></template></ProductImage><el-select v-model="form.product_id" filterable clearable placeholder="可选：选择商品，带入图片、名称和 SKU" @change="pickProduct"><el-option v-for="p in options" :key="p.pid" :value="p.pid" :label="p.label"/></el-select></div></el-form-item>
     <el-form-item label="产品名字及型号"><el-input v-model="form.name" maxlength="500" placeholder="例如：鹦鹉攀爬架 A208"/></el-form-item>
     <el-form-item label="SKU / 商家货号" required><el-input v-model="form.sku" maxlength="120" placeholder="例如：PARROTTOY-A208"/></el-form-item>
     <el-form-item label="进度"><el-select v-model="form.progress" @change="changeProgress"><el-option v-for="s in statuses.filter(s=>!s.legacy || s.value===form.progress)" :key="s.value" :value="s.value" :label="s.value==='completed'?'完成（目的仓已入库）':s.label"/></el-select></el-form-item>
     <el-form-item label="采购日期"><el-date-picker v-model="form.purchase_date" value-format="YYYY-MM-DD" placeholder="选择采购日期"/></el-form-item>
     <el-form-item label="厂家发货日期"><el-date-picker v-model="form.factory_ship_date" value-format="YYYY-MM-DD" placeholder="选择厂家发货日期"/></el-form-item>
     <el-form-item label="厂家链接"><el-input v-model="form.supplier_url" placeholder="粘贴 1688 等厂家链接" maxlength="2000"/></el-form-item>
     <el-form-item label="产品图片链接" class="span-two"><el-input v-model="form.image_url" placeholder="选择商品后自动带入，也可粘贴图片链接" maxlength="2000"/></el-form-item>
     <el-form-item label="采购备注" class="span-two"><el-input v-model="form.purchase_note" type="textarea" :rows="2" maxlength="2000" placeholder="颜色、规格、套装、与厂家沟通事项等"/></el-form-item>
    </div>
    <h3>数量与金额</h3>
    <div class="form-grid three-columns">
     <el-form-item label="数量" required><el-input-number v-model="form.qty" :min="1" :max="10000000" :precision="0" controls-position="right"/></el-form-item>
     <el-form-item label="外箱数"><el-input-number v-model="form.carton_count" :min="0" :max="10000000" :precision="0" controls-position="right"/></el-form-item>
     <el-form-item label="单价" required><el-input-number v-model="form.unit_cost" :min="0" :max="1000000000" :precision="2" controls-position="right"/></el-form-item>
     <el-form-item label="币种"><el-select v-model="form.currency"><el-option label="人民币 CNY" value="CNY"/><el-option label="卢布 RUB" value="RUB"/><el-option label="美元 USD" value="USD"/></el-select></el-form-item>
     <el-form-item label="总金额" class="span-two"><div class="amount-edit"><el-input-number v-if="manualAmount" v-model="form.total_amount" :min="0" :max="1000000000000" :precision="2" controls-position="right"/><strong v-else>{{ money(form,autoAmount) }}</strong><el-checkbox v-model="manualAmount" @change="toggleAmount">手填实际总金额</el-checkbox></div></el-form-item>
    </div>
    <p class="form-note">总金额默认按数量 × 单价计算；有优惠、运费或实际成交差额时，可勾选手填。</p>
    <h3>物流与包装</h3>
    <div class="form-grid">
     <el-form-item label="目的仓库"><el-input v-model="form.warehouse" placeholder="例如：俄罗斯仓、贝加尔仓" maxlength="120"/></el-form-item>
     <el-form-item label="国内仓"><el-input v-model="form.domestic_warehouse" placeholder="例如：佛山、义乌" maxlength="120"/></el-form-item>
     <el-form-item label="运单号" class="span-two"><el-input v-model="form.tracking_no" placeholder="可填写多个运单号" maxlength="500"/></el-form-item>
     <el-form-item label="已入库数量（目的仓）"><el-input-number v-model="form.received_qty" :min="0" :max="form.qty || 0" :precision="0" :disabled="form.progress==='completed'" controls-position="right"/><small v-if="form.progress==='completed'" class="form-note">完成时自动按采购数量记录。</small></el-form-item>
     <el-form-item label="当前平台"><el-tag :class="workspace==='wb'?'tag-wb':'tag-ozon'">{{ workspace==='wb'?'WB':'OZON' }}</el-tag></el-form-item>
     <el-form-item label="实际尺寸和重量" class="span-two"><el-input v-model="form.pack_info" type="textarea" :rows="3" maxlength="2000" placeholder="例如：20 个/箱，箱规 60×40×50 cm，重 21.5 kg"/></el-form-item>
    </div>
   </el-form>
   <template #footer><div class="drawer-actions"><el-button @click="drawer=false" :disabled="saving">取消</el-button><el-button type="primary" @click="save" :loading="saving">保存采购记录</el-button></div></template>
  </el-drawer>
 </div>
</template>
<style scoped>
.purchase-intro{display:flex;align-items:center;justify-content:space-between;gap:18px;margin-bottom:20px}.purchase-intro strong{font-size:16px}.purchase-intro p{font-size:11px;color:#9c8ca9;margin:8px 0 0}.purchase-actions{display:flex;gap:8px;flex-wrap:wrap}.purchase-actions .el-button+.el-button{margin-left:0}.purchase-actions svg{margin-right:5px}.purchase-page>.el-alert{margin-bottom:15px}.purchase-filters{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:20px}.purchase-filters .el-input{width:290px}.purchase-filters .el-select{width:150px}.purchase-filters .el-date-editor{width:240px;flex-grow:0}.purchase-filters>span{margin-left:auto;font-size:10px;color:#a194ac}.purchase-thumb{width:48px;height:62px;display:block;margin:8px auto;border:1px solid #eee8f5;border-radius:6px;background:#faf8fd}.purchase-photo-empty{height:100%;display:grid;place-items:center;color:#c0b0cf}.purchase-name{font-weight:600;color:#4c375a}.ledger-text{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;white-space:pre-wrap;word-break:break-word;font-size:11px;min-height:22px;line-height:1.8}.sku-text{color:#8b3df0;user-select:text}.supplier-link{color:#8b3df0;font-size:10px;text-decoration:underline;word-break:break-all}.amount-mode{font-size:9px;color:#ad9fb7;margin-top:5px}.ledger-cell-editor{width:100%;box-sizing:border-box;border:1px solid #a673ef;border-radius:4px;padding:7px 5px;font:inherit;background:#fff;color:#493557;outline:2px solid #f1e9ff}.progress-select{width:105px}.progress-select :deep(.el-select__wrapper){min-height:28px;padding:4px 6px;box-shadow:none;background:#f5f1fa;font-size:10px}.progress-primary :deep(.el-select__selected-item){color:#338dbd}.progress-primary :deep(.el-select__wrapper){background:#edf7ff}.progress-warning :deep(.el-select__wrapper){background:#fff9e9}.progress-warning :deep(.el-select__selected-item){color:#b18324}.progress-success :deep(.el-select__wrapper){background:#eff9f3}.progress-success :deep(.el-select__selected-item){color:#358d65}.purchase-panel :deep(.ledger-cancelled td.el-table__cell){background:#f2f0f4;color:#aa9bb5}.purchase-panel :deep(.ledger-cancelled .ledger-text){text-decoration:line-through}.purchase-footer{display:flex;justify-content:space-between;align-items:center;gap:15px;flex-wrap:wrap;margin-top:20px;font-size:11px;color:#9d8aa8}.currency-total{margin-left:22px;color:#6b507b}.purchase-footer small{display:block;font-size:9px;color:#b1a2ba;margin-top:8px}.purchase-footnote{font-size:10px;color:#ae9cb9;line-height:1.8;margin:18px 0 0}.purchase-form h3{font-size:14px;margin:8px 0 20px;padding-bottom:12px;border-bottom:1px solid #eee8f4;color:#4b375b}.purchase-form h3:not(:first-child){margin-top:28px}.form-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 20px}.form-grid.three-columns{grid-template-columns:repeat(3,1fr)}.span-two{grid-column:span 2}.form-grid .el-form-item{min-width:0;margin-bottom:19px}.form-grid :deep(.el-form-item__label){font-size:12px;color:#8a7798}.form-grid .el-select,.form-grid .el-date-editor,.form-grid .el-input-number{width:100%}.product-picker{display:flex;align-items:center;gap:16px;width:100%}.product-picker .el-image{width:55px;height:72px;border:1px solid #eee8f5;border-radius:7px;background:#faf8fd;flex-shrink:0}.amount-edit{display:flex;gap:20px;align-items:center;flex-wrap:wrap}.amount-edit .el-input-number{width:180px}.amount-edit strong{font-size:20px;color:#8b3df0}.form-note{font-size:10px;color:#a18eac;line-height:1.8;margin:0 0 12px}.drawer-actions{display:flex;justify-content:flex-end;gap:10px}@media(max-width:1000px){.purchase-intro{align-items:flex-start;flex-direction:column}.purchase-filters .el-input{width:100%}.form-grid.three-columns{grid-template-columns:1fr 1fr}}
</style>
