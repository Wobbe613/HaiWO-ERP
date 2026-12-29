<script setup>
import {computed,ref,watch,onMounted} from 'vue';
import {shops,central} from '../shops.js';
import {inventory,warehouses,warehouseName,pending,holds,routes,isLow} from '../inventory.js';
import CountSheet from './CountSheet.vue';

const props=defineProps(['warehouse','scoped','options']);
const showEmpty=defineModel("showEmpty");
const overview=defineModel('overview'),query=defineModel('query'),shopFilter=defineModel('shopFilter');
const emit=defineEmits(['move','edit','match','link','create']);
const sheet=ref(null),review=ref(false),onlyGaps=ref(true),reviewShop=ref(''),page=ref(1);
const names=computed(()=>new Map(shops.value.map(s=>[s.id,s.name])));
const shop=id=>names.value.get(id)||id;
const detailed=ref(false);
const warehouseOrder=['昆仑','申嘉','运盟','售后仓','大橙子','汉成'];
const rank=w=>{const idx=warehouseOrder.indexOf(w.name);return idx<0?999:idx};
const columns=computed(()=>props.options.filter(w=>!props.warehouse||w.id===props.warehouse).sort((a,b)=>rank(a)-rank(b)));
function compactTotals(){
 const sum=w=>rows.value.reduce((n,r)=>n+(w?r.bins[w.id]?.available??0:r.available),0).toLocaleString('zh-CN');
 return ['合计',rows.value.length+' 款','','',...columns.value.map(sum),sum()];
}
const ordered=computed(()=>[...rows.value].sort((a,b)=>a.item.id-b.item.id));
const rows=computed(()=>{
  const q=query.value.trim().toLowerCase(), data=new Map();
  for(const r of props.scoped){
    if(![r.sku,r.name,...r.links.flatMap(l=>[shop(l.shopId),l.sku])].some(v=>v.toLowerCase().includes(q)))continue;
    if(!data.has(r.id))data.set(r.id,{item:r,bins:{},onHand:0,reserved:0,available:0,byShop:new Map(),unassigned:0});
    const t=data.get(r.id);
    t.bins[r.warehouseId]=r;
    for(const key of ['onHand','reserved','available'])t[key]+=r[key];
  }
  for(const h of holds.value){
    const t=data.get(h.itemId);
    if(t?.bins[h.warehouseId])t.byShop.set(h.shopId,(t.byShop.get(h.shopId)||0)+h.qty);
  }
  for(const p of pending.value){
    const t=data.get(p.itemId);
    if(t&&p.warehouseId==null)t.unassigned+=p.shipped??p.qty;
  }
  return [...data.values()].sort((a,b)=>b.unassigned-a.unassigned||a.available-b.available);
});
function totals(){
 const sum=(key,id)=>rows.value.reduce((n,r)=>n+((id==null?r:r.bins[id])?.[key]||0),0).toLocaleString('zh-CN');
 return ['筛选合计 · '+rows.value.length+' 款',sum('onHand'),sum('available'),...columns.value.map(w=>sum('onHand',w.id)+' / '+sum('available',w.id))];
}
watch([showEmpty,query,shopFilter,()=>props.warehouse],()=>page.value=1);
watch(rows,r=>page.value=Math.min(page.value,Math.max(1,Math.ceil(r.length/50))));
const report=ref([]),unavailable=ref([]),failure=ref(''),loading=ref(false);
let seq=0;
async function inspect(){
  const id=++seq;
  loading.value=true;
  try{
    const result=await central('inventory/coverage');
    if(id!==seq)return;
    report.value=result.rows;unavailable.value=result.unavailable;failure.value='';
  }catch(e){if(id===seq)failure.value=e.message}
  finally{if(id===seq)loading.value=false}
}
onMounted(inspect);
watch(()=>JSON.stringify(routes.value),inspect);
const audit=computed(()=>{
  const linked=new Map();
  for(const item of inventory.value)if(item.auto)for(const l of item.links)linked.set(l.shopId+':'+l.sku,item);
  // Older order lines can lack an offer code even when the variant is identical.
  const groups=new Map();
  for(const r of report.value){
    const key=JSON.stringify([r.shopId,r.source,r.code,r.sku||['missing',r.offer]]);
    const group=groups.get(key);
    if(group){group.orders+=r.orders;group.offer||=r.offer}
    else groups.set(key,{...r,item:linked.get(r.shopId+':'+r.sku)});
  }
  return [...groups.values()].sort((a,b)=>b.orders-a.orders);
});
const gaps=computed(()=>audit.value.filter(r=>!r.item||!r.warehouseId));
const filtered=computed(()=>(onlyGaps.value?gaps.value:audit.value).filter(r=>!reviewShop.value||reviewShop.value===r.shopId));
const selected=ref(null),itemId=ref(null);
function choose(r){
  selected.value=r;
  itemId.value=inventory.value.find(i=>i.sku===r.offer)?.id??null;
}
function connect(){
  const {shopId,sku}=selected.value;
  const item=inventory.value.find(i=>i.id===itemId.value);
  selected.value=null;review.value=false;
  emit('link',{shopId,sku,item});
}
function move(row,w){
  emit('move',{...row.item,warehouseId:w.id,warehouse:w.name});
}
</script>
<template>
<section class="panel control">
  <div class="toolbar">
    <el-radio-group v-model="overview" aria-label="库存视图">
      <el-radio-button :value="true">跨仓总览</el-radio-button>
      <el-radio-button :value="false">分仓流水与调整</el-radio-button>
    </el-radio-group>
    <el-checkbox v-model="showEmpty">显示零库存商品和空仓</el-checkbox>
    <el-button @click="review=true;inspect()">订单匹配检查</el-button>
    <el-button @click="sheet.open(warehouse)" :disabled="!inventory.length">批量盘点</el-button>
    <el-button v-if="overview" type="primary" @click="emit('create')">新增实物商品</el-button>
  </div>
  <div v-if="!overview||detailed ? failure||gaps.length||unavailable.length : false" class="attention">
    <span v-if="failure">检查失败 · {{failure}}</span>
    <span v-else>近 30 天 FBS 订单组合 · {{gaps.filter(r=>!r.item).length}} 组未关联规格，不扣库存 · {{gaps.filter(r=>r.item).length}} 组已关联，未设固定匹配。{{unavailable.length?'部分店铺暂不可查。':''}}</span>
    <el-button link type="warning" @click="review=true;inspect()">查看明细 →</el-button>
  </div>
  <template v-if="overview">
    <div class="toolbar filters">
      <el-input v-model="query" clearable placeholder="搜索商品、SKU、店铺或规格 ID" style="max-width:310px"/>
      <el-select v-model="shopFilter" clearable placeholder="全部店铺" style="width:170px">
        <el-option v-for="s in shops" :key="s.id" :value="s.id" :label="s.name"/>
      </el-select>
      <el-switch v-model="detailed" active-text="显示占用明细"/>
      <small>共 {{rows.length}} 款 · 按可用数量统计</small>
    </div>
    <el-table v-if="!detailed" class="stock-compact" show-summary :summary-method="compactTotals" :data="ordered.slice((page-1)*50,page*50)" empty-text="暂无匹配库存">
       <el-table-column label="产品类型" min-width="124"><template #default="{row}">{{row.item.name.split(' · ')[1]||'—'}}</template></el-table-column>
       <el-table-column label="内部型号" min-width="114"><template #default="{row}">{{row.item.name.split(' · ')[0]}}</template></el-table-column>
       <el-table-column label="OZON 货号 / SKU" min-width="147"><template #default="{row}"><el-button link type="primary" @click="emit('edit',row.item)">{{row.item.sku}}</el-button></template></el-table-column>
       <el-table-column label="产品状态" width="92"><template #default="{row}"><span :class="row.available>0?'sellable':'risk'">{{row.available>0?'可售':'缺货'}}</span></template></el-table-column>
       <el-table-column v-for="w in columns" :key="w.id" :label="w.name" min-width="86" align="right">
        <template #default="{row}"><button class="balance" @click="move(row,w)" :title="w.name+' · 实物 '+(row.bins[w.id]?.onHand??0)+' 件 · 占用 '+(row.bins[w.id]?.reserved??0)+' 件'">{{row.bins[w.id]?.available||'—'}}</button></template>
       </el-table-column>
       <el-table-column label="合计可用" prop="available" min-width="105" fixed="right" align="right"><template #default="{row}"><strong>{{row.available.toLocaleString('zh-CN')}}</strong></template></el-table-column>
    </el-table>
    <el-table v-else show-summary :summary-method="totals" :data="rows.slice((page-1)*50,page*50)" max-height="530" empty-text="暂无匹配库存，请检查筛选条件或新增实物商品">
      <el-table-column label="实物 SKU / 店铺占用" fixed width="200">
        <template #default="{row}">
          <el-button link type="primary" @click="emit('edit',row.item)">{{row.item.sku}}</el-button>
          <small>{{row.item.name}}</small>
          <small v-for="id in new Set(row.item.links.map(l=>l.shopId))" :key="id">{{shop(id)}} · 占用 {{row.byShop.get(id)||0}}</small>
          <small v-if="!row.item.links.length" class="risk">未关联店铺</small>
        </template>
      </el-table-column>
      <el-table-column label="总库存" width="108" align="right">
        <template #default="{row}"><b>{{row.onHand.toLocaleString('zh-CN')}}</b><small>占用 {{row.reserved}}</small></template>
      </el-table-column>
      <el-table-column label="合计可用" width="126" align="right">
        <template #default="{row}">
          <b :class="{risk:row.available<=0}">{{row.available}}</b>
          
          <small class="risk" v-if="row.unassigned">全仓待扣 {{row.unassigned}}</small>
        </template>
      </el-table-column>
      <el-table-column v-for="w in columns" :key="w.id" :label="w.name" min-width="103" align="center">
        <template #default="{row}">
          <button class="cell-btn" :title="w.name+' · '+row.item.sku+' 出入库'" @click="move(row,w)">
            <template v-if="row.bins[w.id]">
              <b :class="{risk:isLow(row.bins[w.id])}">{{row.bins[w.id].available}}</b>
              <small>{{row.bins[w.id].onHand}} / {{row.bins[w.id].reserved}}</small>
              <small class="risk" v-if="isLow(row.bins[w.id])">{{row.bins[w.id].available<=0?'缺货':'偏低'}}</small>
            </template>
            <span v-else>—</span>
          </button>
        </template>
      </el-table-column>
    </el-table>
    <el-pagination v-if="rows.length>50" v-model:current-page="page" :page-size="50" layout="prev,pager,next" :total="rows.length"/>
    <small v-if="detailed">底部各仓合计为总库存 / 可用。各仓大字为可用，下方为实物 / 占用。点击数字调整库存，点击「—」为该仓录入库存。合计未扣待分仓订单，跨仓发货前请核实对应仓余量。</small>
  </template>
</section>
<CountSheet ref="sheet"/>
<el-dialog v-model="review" title="订单匹配检查 · 近 30 天 FBS" width="min(1020px,96vw)">
  <p>用本机已同步的订单（含取消单）检查当前配置。单数按组合统计，检查不会补扣历史订单。匹配仅用于预选，待审核确认后才占用或扣减。</p>
  <div class="toolbar filters">
    <el-select v-model="reviewShop" clearable placeholder="全部店铺" style="width:170px">
      <el-option v-for="s in shops" :key="s.id" :value="s.id" :label="s.name"/>
    </el-select>
    <el-checkbox v-model="onlyGaps">只看未配齐</el-checkbox>
    <el-button @click="inspect">重新检查</el-button>
  </div>
  <el-alert v-if="failure||unavailable.length" type="warning" :closable="false" :title="failure||('暂不可查：'+unavailable.map(shop).join('、'))"/>
  <el-table v-loading="loading" :data="filtered" max-height="440" empty-text="当前范围没有匹配记录">
    <el-table-column label="店铺" min-width="110"><template #default="{row}">{{shop(row.shopId)}}</template></el-table-column>
    <el-table-column label="货号 / 规格 ID" min-width="135"><template #default="{row}">{{row.offer||'—'}}<small>{{row.sku||'规格缺失'}}</small></template></el-table-column>
    <el-table-column label="平台发货仓" min-width="185"><template #default="{row}">{{row.source||'—'}}<small>{{row.code}}</small></template></el-table-column>
    <el-table-column label="单数" prop="orders" width="65" align="right"/>
    <el-table-column label="本地 SKU" min-width="130"><template #default="{row}">
      <span v-if="row.item">{{row.item.sku}}</span>
      <el-button v-else-if="row.sku && (row.shopId.startsWith('ym-')||/^[1-9]\d*$/.test(row.sku))" link type="primary" @click="choose(row)">关联规格</el-button>
      <span v-else>请核查订单</span>
    </template></el-table-column>
    <el-table-column label="实际发货仓" min-width="120"><template #default="{row}">
      <span v-if="row.warehouseId">{{warehouseName(row.warehouseId)}}</span>
      <el-button v-else-if="row.code||row.source" link type="primary" @click="review=false;emit('match',row)">匹配仓库</el-button>
      <span v-else>审核时选择</span>
    </template></el-table-column>
  </el-table>
</el-dialog>
<el-dialog :model-value="!!selected" @close="selected=null" title="选择共用库存的实物商品" width="min(475px,94vw)">
  <template v-if="selected">
    <p>{{shop(selected.shopId)}} · {{selected.offer}} · {{selected.sku}}</p>
    <el-select v-model="itemId" filterable clearable placeholder="选择已有本地 SKU">
      <el-option v-for="i in inventory" :key="i.id" :value="i.id" :label="i.sku+' · '+i.name"/>
    </el-select>
    <p>同货号可能有不同规格，请核对后再保存。新订单审核确认后才占用。</p>
    <el-button @click="itemId=null;connect()">新建商品并关联</el-button>
    <el-button type="primary" :disabled="!itemId" @click="connect">核对关联</el-button>
  </template>
</el-dialog>
</template>
<style scoped>
.stock-compact{font-variant-numeric:tabular-nums}.stock-compact :deep(td.el-table__cell){padding:6px 0}.stock-compact strong{color:#6334b5}.sellable{color:#00846b}.balance{background:none;border:0;cursor:pointer;color:inherit;font:inherit;text-align:right;width:100%;padding:3px 0}.balance:hover{color:#783bd5;text-decoration:underline}
.control :deep(.el-table__footer td){font-weight:700;color:#6334b5;background:#f5f1ff}
.control{min-width:0}.toolbar,.attention{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.toolbar .el-button{margin:0}.toolbar .el-radio-group{margin-right:auto}
.attention{justify-content:space-between;margin-top:14px;background:#fff7e8;color:#925610;border-radius:9px;padding:9px 14px;font-size:12px}
.filters{margin:16px 0}.filters small{margin-left:auto}small,p{display:block;color:var(--secondary);font-size:12px;line-height:1.7}.control>small{margin-top:12px}
b{font-size:19px;color:#138366;font-variant-numeric:tabular-nums}.risk{color:#c54a29}
.cell-btn{cursor:pointer;width:100%;border:0;border-radius:9px;background:transparent;color:#aaa4be;min-height:58px}.cell-btn:hover{background:#f4effe;color:var(--accent)}
</style>
