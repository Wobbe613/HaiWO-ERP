<script setup>
import {useRoute} from 'vue-router';
import {ref,computed,watch,onMounted} from 'vue';
import {ElMessage} from 'element-plus';
import {shops,central,loadShops} from '../shops.js';
import {inventory,inventoryError,ordersMin,isLow,binRows,warehouses,refreshInventory,loaded} from '../inventory.js';
import {workspacePath} from '../workspace.js';
import WarehousePanel from '../components/WarehousePanel.vue';
import StockControl from '../components/StockControl.vue';
const lowOnly=useRoute().query.filter==='low';
const panel=ref(null), overview=ref(!lowOnly);
function linkOrder({item,shopId,sku}) {
  open(item?'edit':'create',item);
  form.value.links.push({shopId,sku});
}
import SkuLinks from '../components/SkuLinks.vue';
import AppIcon from '../components/AppIcon.vue';

const query=ref(''), filter=ref(lowOnly?'low':'all'), shopFilter=ref(''), page=ref(1);
const busy=ref(false), error=ref(''), mode=ref(''), target=ref(null), form=ref({}), history=ref([]);
const warehouse=ref(null),showEmpty=ref(false);
const visibleWarehouses=computed(()=>warehouses.value.filter(w=>showEmpty.value||inventory.value.some(i=>i.bins.some(b=>b.warehouseId===w.id&&(b.onHand||b.reserved)))));
watch(visibleWarehouses,ws=>{if(warehouse.value&&!ws.some(w=>w.id===warehouse.value))warehouse.value=null});
const scoped=computed(()=>binRows(inventory.value).filter(r=>
  (showEmpty.value||r.onHand||r.reserved) && (!warehouse.value || r.warehouseId===warehouse.value) && (!shopFilter.value || r.links.some(l=>l.shopId===shopFilter.value))));
const missing=computed(()=>inventory.value.filter(item=>warehouse.value && !item.bins.some(b=>b.warehouseId===warehouse.value)));
function openExisting(id){
  const item=missing.value.find(r=>r.id===id);
  if(item)open('move',{...item,warehouseId:warehouse.value});
}
const total=key=>scoped.value.reduce((n,r)=>n+r[key],0);
const byId=computed(()=>new Map(shops.value.map(s=>[s.id,s])));
const linked=computed(()=>new Set(inventory.value.flatMap(r=>r.links.map(l=>l.shopId))));
const watched=computed(()=>shops.value.filter(s=>linked.value.has(s.id)));
const findShop=id=>byId.value.get(id)?.name || id;
const time=v=>v?new Date(v).toLocaleString('zh-CN',{hour12:false}):'暂无记录';
const fmt=n=>Number(n).toLocaleString('zh-CN');
const signed=n=>n>0?'+'+n:String(n);
const actions={create:'期初',edit:'编辑',in:'入库',out:'出库',count:'盘点',reserve:'订单占用',release:'释放',fulfill:'订单出库',restock:'退货入库'};
const titles={create:'新增实物商品',edit:'编辑商品与关联',move:'调整实物库存',history:'库存流水'};
const clock=ref(Date.now());
watch(shops,()=>{clock.value=Date.now()});
function status(s){
  if(!s.enabled)return '已暂停';
  if(s.issue)return s.issue;
  if(s.orderStatus?.lastError)return '同步异常';
  if(!s.orderStatus?.lastSuccessAt)return '等待首次同步';
  if(clock.value-Date.parse(s.orderStatus.lastSuccessAt)>Math.max(3,ordersMin.value*2)*60000)return '订单可能滞后';
  return '';
}
const affected=computed(()=>watched.value.filter(status));
const rows=computed(()=>{
  const q=query.value.trim().toLowerCase();
  return scoped.value.filter(item=>{
    if(filter.value==='low' && !isLow(item) || filter.value==='unlinked' && item.links.length)return false;
    return !q || [item.name,item.sku,...item.links.flatMap(l=>[l.sku,findShop(l.shopId)])]
      .some(v=>v.toLowerCase().includes(q));
  }).sort((a,b)=>Number(isLow(b))-Number(isLow(a))||a.available-b.available);
});
watch([filter,query,shopFilter,warehouse],()=>page.value=1);
watch(rows,r=>page.value=Math.min(page.value,Math.max(1,Math.ceil(r.length/50))));
const display=computed(()=>rows.value.slice((page.value-1)*50,page.value*50));
const visible=computed({get:()=>!!mode.value,set:v=>{if(!v)mode.value='';}});
const changing=computed(()=>mode.value==='move');
const bin=computed(()=>target.value?.bins.find(b=>b.warehouseId===form.value.warehouseId)||{onHand:0,reserved:0,available:0});
const after=computed(()=>form.value.type==='count'?form.value.quantity:bin.value.onHand+(form.value.type==='in'?1:-1)*form.value.quantity);
async function refresh(){
  try{await Promise.all([loadShops(),refreshInventory()]);}catch{ElMessage.warning('暂时无法获取店铺状态')}
}
onMounted(refresh);
function open(kind,row=null) {
  error.value='';target.value=row;
  form.value=kind==='move'?{type:'in',quantity:1,note:'',warehouseId:row.warehouseId}:row?
    {sku:row.sku,name:row.name,threshold:row.threshold,links:row.links.map(l=>({...l}))}:
    {sku:'',name:'',warehouseId:warehouse.value||warehouses.value[0]?.id,onHand:undefined,threshold:10,links:[]};
  mode.value=kind;
  if(kind==='history'){
    history.value=[];
    central('inventory/'+row.id+'/history?warehouseId='+row.warehouseId).then(data=>{if(target.value===row) history.value=data.rows;}).catch(e=>error.value=e.message);
  }
}
async function submit(){
  if(busy.value)return;
  const item=target.value, data={...form.value};
  if(item)data.revision=item.revision;
  if(!changing.value){
    if(!data.sku.trim() || !data.name.trim()){error.value='请填写本地 SKU 和商品名称';return}
    if(data.links.some(l=>!l.shopId || (byId.value.get(l.shopId)?.platform==='yandex'?!l.sku?.trim():!/^[1-9]\d*$/.test(l.sku)))){error.value='请补全每行店铺和规格 ID，或移除空行';return}
    if((!item && !Number.isInteger(data.onHand)) || !Number.isInteger(data.threshold)){error.value='请填写实物数量和预警值';return}
    data.auto=!!data.links.length;
  }
  error.value='';busy.value=true;
  try {
    const path='inventory'+(item?'/'+item.id:'')+(changing.value?'/moves':'');
    await central(path,{method:mode.value==='edit'?'PUT':'POST',body:JSON.stringify(data)});
    mode.value='';ElMessage.success('库存已保存');await refreshInventory();
  }catch(e){error.value=e.message;await refreshInventory()}
  finally{busy.value=false}
}
function note(entry){
  if(!['reserve','release','fulfill','restock'].includes(entry.type))return entry.note;
  const parts=entry.note.split(' · ');parts[1]=findShop(parts[1]);return parts.join(' · ');
}
</script>
<template>
<div class="page warehouse" v-loading="!loaded&&!inventoryError">
 <el-alert v-if="inventoryError" :title="inventoryError" type="error" :closable="false"/>
 <WarehousePanel :options="visibleWarehouses" ref="panel" v-model="warehouse" :shops="shops"/>
 <div class="metrics">
  <div v-for="stat in [['总库存',total('onHand'),'实物总数 · 含订单占用'],['订单占用',total('reserved'),'已关联的卖家仓订单'],['当前可用',total('available'),'跨店共享，按仓分别计数'],['库存预警',scoped.filter(isLow).length,showEmpty?'含空仓记录 · 可用量 ≤ 预警值':'不含空仓记录 · 可用量 ≤ 预警值']]" :key="stat[0]" class="panel metric">
   <b>{{stat[0]}}</b><strong>{{loaded?fmt(stat[1]):'—'}}<small>{{stat[0]==='库存预警'?' 项':' 件'}}</small></strong><small>{{stat[2]}}</small>
  </div>
 </div>
 <StockControl v-model:show-empty="showEmpty" :options="visibleWarehouses" v-model:overview="overview" :warehouse="warehouse" :scoped="scoped" v-model:query="query" v-model:shop-filter="shopFilter"
   @match="panel.matchSource($event)" @link="linkOrder" @move="open('move',$event)" @edit="open('edit',$event)" @create="open('create')"/>
 <section v-show="!overview" class="panel ledger">
  <div class="bar">
   <div class="tabs"><button v-for="(label,k) in {all:'全部商品',low:'库存预警',unlinked:'未关联'}" :key="k" :class="{selected:filter===k}" @click="filter=k">{{label}}</button></div>
   <el-select v-if="missing.length" filterable :model-value="null" placeholder="给本仓添加已有 SKU" style="width:210px" @change="openExisting"><el-option v-for="item in missing" :key="item.id" :value="item.id" :label="item.sku+' · '+item.name"/></el-select>
   <el-button type="primary" @click="open('create')"><AppIcon name="plus" :size="14"/>新增实物商品</el-button>
  </div>
  <p>同款分仓存放时，选中海外仓后添加已有 SKU，或在“出入库”里切换仓库。按店铺筛选仅显示关联商品，数量仍为各店共用。</p>
  <div class="bar search">
    <el-input v-model="query" clearable placeholder="搜索商品名称、本地 SKU、店铺或规格 ID" style="max-width:360px"/>
    <el-select v-model="shopFilter" clearable filterable placeholder="全部店铺" style="width:172px">
      <el-option v-for="s in watched" :key="s.id" :value="s.id" :label="s.name"/>
    </el-select>
    <el-button @click="refresh">刷新</el-button>
    <span class="subtle">共 {{rows.length}} 条分仓记录</span>
  </div>
  <p v-if="!display.length && inventory.length">没有符合当前筛选的分仓记录。</p>
  <el-table v-if="inventory.length" :data="display" row-key="key" max-height="560">
    <el-table-column label="海外仓" prop="warehouse" min-width="116"/>
    <el-table-column label="实物商品" min-width="162"><template #default="{row}"><b>{{row.name}}</b><small>{{row.sku}}</small></template></el-table-column>
    <el-table-column label="店铺与规格" min-width="192"><template #default="{row}">
      <span v-if="!row.links.length" class="subtle">未关联</span>
      <div v-for="l in row.links.slice(0,2)" :key="l.shopId+l.sku" class="mapping">{{findShop(l.shopId)}} · {{l.sku}}</div>
      <el-button v-if="row.links.length>2" link type="primary" @click="open('edit',row)">查看全部 {{row.links.length}} 项</el-button>
    </template></el-table-column>
    <el-table-column label="实物" prop="onHand" align="right" width="77"/>
    <el-table-column label="占用" prop="reserved" align="right" width="77"/>
    <el-table-column label="可用" width="93" align="right"><template #default="{row}"><strong :class="isLow(row)?'warn':'healthy'">{{fmt(row.available)}}</strong><small v-if="isLow(row)" class="warn">{{row.available<0?'超出库存':row.available===0?'缺货':'偏低'}}</small></template></el-table-column>
    <el-table-column label="预警值" prop="threshold" width="81" align="right"/>
    <el-table-column label="操作" width="190" align="right" fixed="right"><template #default="{row}">
      <el-button link type="primary" @click="open('move',row)">出入库</el-button>
      <el-button link type="primary" @click="open('edit',row)">编辑关联</el-button>
      <el-button link @click="open('history',row)">流水</el-button>
    </template></el-table-column>
  </el-table>
  <div v-else-if="loaded" class="empty">
   <AppIcon name="warehouse" :size="34"/><h3>先录入 FBS 卖家仓的实物库存</h3>
   <p>每种规格只建一次，手动关联各店规格。同款在其他仓的数量请用“出入库”选择对应仓库录入。</p>
   <el-button @click="$router.push(workspacePath('/shops'))">管理店铺</el-button>
   <el-button type="primary" @click="open('create')">录入第一件商品</el-button>
  </div>
  <el-pagination v-if="rows.length>50" v-model:current-page="page" :page-size="50" layout="prev,pager,next" :total="rows.length"/>
 </section>
 <el-alert v-if="affected.length" type="warning" :closable="false" show-icon
    :title="'占用数量可能滞后 · '+affected.slice(0,4).map(s=>s.name+' '+status(s)).join('，')+(affected.length>4?' 等 '+affected.length+' 家店':'')"/>
 <section class="panel sources">
  <div class="bar"><h3>订单采集状态</h3><router-link :to="workspacePath('/shops')">管理店铺 →</router-link></div>
  <p>每 {{ordersMin ? Math.round(ordersMin*60) : '—'}} 秒尝试采集 WB 和 Ozon 订单，Yandex 每 120 秒同步，收到后立即更新。仅关联后的卖家仓（FBS）新订单在审核发货仓后占用，取消释放，成交后扣实物。平台仓订单不扣本地货，退货到仓后请在待办中验收并指定实际收货仓，切勿重复手动入库。</p>
  <div v-for="s in watched" :key="s.id" class="stamp"><b>{{s.name}}</b><span :class="{warn:!!status(s)}">{{status(s)||'已同步'}}</span><span>最近成功 {{time(s.orderStatus?.lastSuccessAt)}}</span></div>
  <router-link v-if="$route.params.workspace!=='yandex'" :to="workspacePath('/snapshots')">{{ $route.params.workspace==='wb'?'查看 FBW 平台仓 →':'查看 FBO 历史库存 →' }}</router-link>
 </section>
 <el-dialog v-model="visible" destroy-on-close :title="titles[mode]" width="min(680px,95vw)" :close-on-click-modal="false" :show-close="!busy" :close-on-press-escape="!busy">
  <el-alert v-if="error" :title="error" type="error" :closable="false" style="margin-bottom:14px"/>
  <template v-if="mode==='history'">
   <b>{{target.warehouse}} · {{target.name}} · {{target.sku}}　最近 100 笔</b>
   <el-table :data="history" max-height="420"><el-table-column label="变动" min-width="145"><template #default="{row}">{{actions[row.type]}}<small>{{time(row.at)}}</small></template></el-table-column><el-table-column label="实物 / 占用" width="121"><template #default="{row}">{{signed(row.delta)}} / {{signed(row.reservedDelta)}}<small>结余 {{row.onHand}} / {{row.reserved}}</small></template></el-table-column><el-table-column label="来源 / 备注" min-width="174"><template #default="{row}">{{note(row)}}</template></el-table-column></el-table>
  </template>
  <el-form v-else-if="changing" label-position="top">
   <el-form-item label="操作仓库"><el-select v-model="form.warehouseId" aria-label="操作仓库"><el-option v-for="w in warehouses" :key="w.id" :label="w.name" :value="w.id"/></el-select></el-form-item>
   <p>{{target.name}} · {{target.sku}}　实物 {{bin.onHand}}　占用 {{bin.reserved}}　可用 {{bin.available}}</p>
   <el-form-item label="操作"><el-radio-group v-model="form.type"><el-radio-button value="in">入库</el-radio-button><el-radio-button value="out">手动出库</el-radio-button><el-radio-button value="count">盘点校准</el-radio-button></el-radio-group></el-form-item>
   <el-form-item :label="form.type==='count'?'盘点后实物总数（含占用）':'本次数量'"><el-input-number v-model="form.quantity" :min="form.type==='count'?0:1" :precision="0"/></el-form-item>
   <el-form-item label="备注"><el-input v-model="form.note" placeholder="例如采购到货、退货验收、盘亏" maxlength="500"/></el-form-item>
   <p>操作后实物 {{after}} 件，可用 {{after-bin.reserved}} 件。已占用的线上订单请勿重复手动出库。</p>
  </el-form>
  <el-form v-else-if="mode" label-position="top">
   <el-form-item v-if="mode==='create'" label="期初库存所在仓库" required><el-select v-model="form.warehouseId" aria-label="操作仓库"><el-option v-for="w in warehouses" :key="w.id" :label="w.name" :value="w.id"/></el-select></el-form-item>
   <div class="pair">
    <el-form-item label="本地 SKU" required><el-input v-model="form.sku" maxlength="120" placeholder="例如 HW-001-BLK"/></el-form-item>
    <el-form-item label="商品名称及规格" required><el-input v-model="form.name" maxlength="200" placeholder="例如 黑色收纳盒 · 大号"/></el-form-item>
    <el-form-item v-if="mode==='create'" label="期初 FBS 实物数量（不含平台仓）" required><el-input-number v-model="form.onHand" :min="0" :precision="0" placeholder="盘点数量"/></el-form-item>
    <el-form-item label="每仓低库存预警值" required><el-input-number v-model="form.threshold" :min="0" :precision="0"/></el-form-item>
   </div>
   <h3>关联店铺 SKU</h3><SkuLinks v-model="form.links"/>
   <p v-if="form.links.length" class="rule">保存后新订单进入待审，确认发货仓后占用库存。关联前的订单不会补扣，请在期初数量中扣除已分给旧订单的货。</p>
  </el-form>
  <template #footer v-if="mode!=='history'"><el-button :disabled="busy" @click="visible=false">取消</el-button><el-button type="primary" :loading="busy" @click="submit">{{changing?'确认调整':'保存商品'}}</el-button></template>
 </el-dialog>
</div>
</template>
<style scoped>
.warehouse{display:grid;gap:18px;grid-template-columns:minmax(0,1fr)}.warehouse .panel{margin:0}.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}
.metric{display:flex;flex-direction:column;gap:8px}.metric strong{font-size:28px;line-height:1.2;font-variant-numeric:tabular-nums}.metric:nth-child(3) strong,.empty svg,.sources a{color:var(--accent)}.metric:last-child strong,.warn{color:#c54a29!important}
small,.subtle,.warehouse p,.stamp{color:var(--secondary);font-size:12px;line-height:1.75}.ledger small{display:block}.healthy{color:#138366}.ledger strong{font-size:17px}
.bar,.stamp{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.bar h3,.warehouse h3{margin:0;font-size:15px}.search{margin:18px 0;justify-content:flex-start}.search .subtle{margin-left:auto}
.tabs{display:inline-flex;background:#f5f3fa;padding:4px;border-radius:10px}.tabs button{border:0;background:none;color:#69637b;padding:7px 13px;cursor:pointer;border-radius:7px}.tabs .selected{color:var(--accent);background:white;box-shadow:0 1px 4px #3c24451c;font-weight:600}
.empty{text-align:center;padding:45px 8px;border-top:1px solid var(--line)}.empty h3{margin-top:14px}.empty p{margin:8px 0 19px}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 16px}.rule{background:#f6f1ff;padding:10px;border-radius:8px}.stamp{border-top:1px solid var(--line);padding:9px 0}.stamp b{color:var(--ink)}.sources a{font-size:12px}.mapping{font-size:12px;overflow-wrap:anywhere}.el-pagination{margin-top:16px}
@media(max-width:930px){.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:540px){.pair{grid-template-columns:1fr}.metric strong{font-size:22px}}
</style>

