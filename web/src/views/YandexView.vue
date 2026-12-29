<script setup>
import {boardDays} from '../workspace.js';
import BoardToolbar from '../components/BoardToolbar.vue';
import AppIcon from '../components/AppIcon.vue';
import {computed,ref,watch,shallowRef,onBeforeUnmount} from 'vue';
import {useRoute,useRouter} from 'vue-router';
import {platformShops,ymScope,central,loadShops,shopLoadError} from '../shops.js';
import {inventory,refreshInventory,pending,loaded,inventoryError} from '../inventory.js';
import {remote} from '../team.js';
import YmTools from '../components/YmTools.vue';
import YmAnalysis from '../components/YmAnalysis.vue';
import {ElMessage} from 'element-plus';
import {day,timeline,summary,sales,num,money,csv} from '../ym-report.js';
const route=useRoute(),router=useRouter();
const mode=computed(()=>route.path.slice(8)||'home');
const products=computed(()=>mode.value==='products');
const all=computed(()=>ymScope.value==='all');
const stores=computed(()=>platformShops.value.filter(s=>all.value||s.id===ymScope.value));
const analysis=computed(()=>mode.value==='analysis');
const complete=ref(analysis.value);
const range=ref(analysis.value?7:mode.value==='home'?boardDays.value:30),now=ref(Date.now()),page=ref(1),query=ref(''),status=ref(''),model=ref(''),linkFilter=ref(''),exact=ref('');
const selected=ref(null),item=ref(null),detail=ref(null),busy=ref(false),syncing=ref(false),loading=ref(true);
const labels={PROCESSING:'备货中',DELIVERY:'运输中',PICKUP:'待提货',DELIVERED:'已送达',CANCELLED:'已取消',UNPAID:'待付款',PLACING:'下单中',PUBLISHED:'已发布',NOT_PUBLISHED:'未发布',NO_STOCKS:'平台无库存',READY_FOR_PUBLICATION:'待发布',DISABLED_BY_PARTNER:'卖家已停用',REJECTED:'审核未通过',CHECKING:'审核中',DISABLED_BY_MARKET:'平台已停用'};
const label=v=>labels[v]||v||'—';
const stamp=v=>v?new Date(v).toLocaleString('zh-CN',{hour12:false}):'尚未同步';
const cache=shallowRef({}),failures=ref([]);
let generation=0;
async function read(force=false){
 const id=++generation;
 const next={},failed=[];
 now.value=Date.now();
 await Promise.all(platformShops.value.map(async s=>{
   const version=s.orderStatus?.lastSuccessAt;
   const old=cache.value[s.id];
   if(!force&&old&&old.version===version){next[s.id]=old;return}
   try{next[s.id]={...await central('yandex/'+s.id),version}}
   catch{failed.push(s.id);if(old)next[s.id]=old}
 }));
 if(id===generation){cache.value=next;failures.value=failed;loading.value=false}
}
watch(()=>platformShops.value.map(s=>s.id+s.orderStatus?.lastSuccessAt).join('|'),()=>read(),{immediate:true});
onBeforeUnmount(()=>generation++);
async function refreshBoard(){
 syncing.value=true;
 try{await loadShops();await read(true);await refreshInventory()}
 catch(e){ElMessage.error(e.message)}finally{syncing.value=false}
}
async function sync(){
 syncing.value=true;
 try{
  if(!all.value&&!remote&&stores.value.length)await central('yandex/'+stores.value[0].id+'/sync',{method:'POST',body:'{}'});
  await loadShops();await read(true);await refreshInventory()
 }catch(e){ElMessage.error(e.message)}finally{syncing.value=false}
}
const issues=computed(()=>stores.value.flatMap(s=>failures.value.includes(s.id)?[s.name+' 数据读取失败']:s.issue?[s.name+' · '+s.issue]:!s.orderStatus?.lastSuccessAt?[s.name+' 等待同步']:[]));
const dates=computed(()=>{
 if(range.value)return timeline(range.value,now.value-(complete.value?86400000:0));
 const start=stores.value.flatMap(s=>(cache.value[s.id]?.orders||[]).map(o=>day(o.created_at))).sort()[0]||day(now.value);
 return timeline(1+Math.max(0,(Date.parse(day(now.value))-Date.parse(start))/86400000),now.value)
});
const links=computed(()=>new Map(inventory.value.flatMap(i=>i.links.map(l=>[l.shopId+':'+l.sku,i]))));
const ready=computed(()=>loaded.value&&!inventoryError.value);
const linked=(id,sku)=>ready.value&&links.value.get(id+':'+sku);
const historyRows=computed(()=>stores.value.flatMap(s=>(cache.value[s.id]?.orders||[]).map(o=>({...o,shopId:s.id,shop:s.name,date:day(o.created_at)}))));
const orders=computed(()=>historyRows.value.filter(o=>o.date>=dates.value[0]&&o.date<=dates.value.at(-1)).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)));
const byShop=computed(()=>sales(orders.value,true));
const offers=computed(()=>stores.value.flatMap(s=>(cache.value[s.id]?.offers||[]).map(o=>({...o,shopId:s.id,shop:s.name,local:linked(s.id,o.sku),units:byShop.value.get(s.id+':'+o.sku)||0}))).sort((a,b)=>b.units-a.units));
const need=r=>products.value?!r.local:r.model==='FBS'&&r.items.some(i=>!linked(r.shopId,i.sku));
const source=computed(()=>products.value?offers.value:orders.value);
const statuses=computed(()=>[...new Set(source.value.map(o=>o.status).filter(Boolean))]);
const list=computed(()=>source.value.filter(r=>{
 if(status.value&&status.value!==r.status||model.value&&model.value!==r.model)return false;
 if(linkFilter.value&&(!ready.value||(!products.value&&r.model!=='FBS')||need(r)!==(linkFilter.value==='no')))return false;
 if(exact.value&&!r.items?.some(i=>i.sku===exact.value))return false;
 const words=products.value?[r.sku,r.name,r.local?.sku]:[r.order_id,r.warehouse_code,...r.items.flatMap(i=>[i.sku,i.name,linked(r.shopId,i.sku)?.sku])];
 return [r.shop,...words].join(' ').toLowerCase().includes(query.value.trim().toLowerCase())
}));
const report=computed(()=>summary(mode.value==='orders'?list.value:orders.value));
const cards=computed(()=>{
 const a=report.value;
 if(products.value)return [['店铺商品数',list.value.length],['有销量',list.value.filter(r=>r.units).length],['非取消件数',list.value.reduce((n,r)=>n+r.units,0)],['已关联',ready.value?list.value.filter(r=>r.local).length:'—'],['未关联',ready.value?list.value.filter(need).length:'—'],['平台无库存',list.value.filter(r=>r.status==='NO_STOCKS').length]];
 return [['下单总数',a.total],['非取消付款额',a.amount],['非取消件数',a.units],['备货中',a.processing],['已送达',a.delivered],['取消单 / 取消率',a.cancelled+' / '+a.rate]]
});
const ranks=computed(()=>stores.value.map(s=>({...s,...summary(orders.value.filter(o=>o.shopId===s.id)),catalog:offers.value.filter(o=>o.shopId===s.id).length})).sort((a,b)=>b.total-a.total));
const top=computed(()=>[...sales(orders.value)].sort((a,b)=>b[1]-a[1]).slice(0,7));
const trend=computed(()=>dates.value.map(date=>({date,...summary(orders.value.filter(o=>o.date===date))})));
const max=computed(()=>Math.max(1,...trend.value.map(d=>d.total)));
const waiting=computed(()=>pending.value.filter(p=>stores.value.some(s=>s.id===p.shopId)&&!p.warehouseId).length);
function reset(){query.value=status.value=model.value=linkFilter.value=exact.value='';page.value=1}
watch(mode,(m,last)=>{
 if(m==='analysis'){range.value=7;complete.value=true}
 else if(m!=='orders'||last!=='analysis'){complete.value=false;range.value=m==='home'?boardDays.value:30}
},{flush:'sync'});
watch([ymScope,mode],()=>{reset();detail.value=selected.value=item.value=null},{flush:'sync'});
watch([query,status,model,range,linkFilter,exact],()=>page.value=1);
watch(()=>list.value.length,n=>page.value=Math.min(page.value,Math.ceil(n/40)||1));
async function drill(id,sku='',state=''){
 ymScope.value=id;
 await router.push('/yandex/orders');reset();exact.value=sku;status.value=state;
}
function choose(row){
 selected.value=row;item.value=inventory.value.find(i=>i.sku.toUpperCase()===row.sku.toUpperCase())||null;
}
async function link(){
 const i=item.value,r=selected.value;
 busy.value=true;
 try{
  await central('inventory/'+i.id,{method:'PUT',body:JSON.stringify({revision:i.revision,links:[...i.links,{shopId:r.shopId,sku:r.sku}]})});
  selected.value=null;await refreshInventory();ElMessage.success('已关联，历史订单不会补扣');
 }catch(e){ElMessage.error(e.message);await refreshInventory();selected.value=null}
 finally{busy.value=false}
}
function downloadDaily(){
 const rows=[['日期（莫斯科）','下单总数','非取消件数','非取消付款额','缺金额或币种','备货中','已送达','取消单','取消率'],
   ...trend.value.map(r=>[r.date,r.total,r.units,r.amount,r.missing,r.processing,r.delivered,r.cancelled,r.rate])];
 saveCsv(rows);
}
function download(){
 const rows=products.value?[['店铺','SKU','商品','状态','平台标价','非取消件数','本地SKU','共享可用'],...list.value.map(r=>[r.shop,r.sku,r.name,label(r.status),r.price,r.units,r.local?.sku,r.local?.available])]:
 [['店铺','订单号','下单时间','状态','模式','仓库编号','商品及数量','付款额（含取消）','币种'],...list.value.map(o=>[o.shop,o.order_id,o.created_at,label(o.status),o.model,o.warehouse_code,o.items.map(i=>i.sku+' × '+i.quantity).join(' / '),o.payment,o.currency])];
 saveCsv(rows);
}
function saveCsv(rows){
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv(rows)],{type:'text/csv;charset=utf-8'}));a.download='Yandex-'+mode.value+'-'+dates.value[0]+'_'+dates.value.at(-1)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)
}
</script>
<template>
<div class="page ym" v-loading="loading">
<BoardToolbar v-if="mode==='home'" :days="range" :busy="syncing||loading" :disabled="!stores.length||!!issues.length"
 @period="range=$event;if($event)boardDays=$event;complete=false;now=Date.now()" @refresh="refreshBoard" @download="downloadDaily"/>
<el-alert v-if="shopLoadError"  title="店铺列表读取失败，请刷新" type="error" :closable="false"/>
<section v-if="!platformShops.length" class="panel"><h3>接入 Yandex Market</h3><p>请在主机绑定或恢复店铺，使用 Campaign ID 和 API-Key。</p><el-button type="primary" @click="router.push('/yandex/shops')">{{remote?'店铺管理':'绑定店铺'}}</el-button></section>
<YmTools v-else-if="!['home','orders','analysis','products'].includes(mode)" :key="mode+ymScope" :mode="mode" :stores="stores" :orders="historyRows" :offers="offers" :issues="issues" @choose="choose"/>
<template v-else>
<div class="bar">
 <el-radio-group v-if="mode!=='home'" v-model="range"  @change="complete=analysis&&[1,7,14].includes(range)"><el-radio-button v-for="n in [1,7,14,30]" :key="n" :value="n">{{n===1?(analysis||complete?'昨天':'今天'):(analysis&&n<30||complete&&range===n?'前 ':'近 ')+n+' 天'}}</el-radio-button><el-radio-button :value="0">全部已同步</el-radio-button></el-radio-group>
 <el-button v-if="complete&&!analysis" link type="primary" @click="complete=false">改为含今天</el-button>
 <span :title="range===0?'仅含平台当前返回的订单，首日可能不完整':complete?'截至昨日':'含今天'">{{dates[0]}} 至 {{dates.at(-1)}} · 莫斯科时间</span><i/>
 <span v-if="all">{{stores.length}} 家启用 · 每 2 分钟同步</span><span v-else>{{stores[0]?.clientId}} · {{stamp(stores[0]?.orderStatus?.lastSuccessAt)}}</span>
 <el-button v-if="!all" @click="ymScope='all'">查看全部店铺</el-button>
 <el-button v-if="mode!=='home'||(!all&&!remote)" :loading="syncing" @click="sync">{{all||remote?'刷新数据':'立即同步'}}</el-button>
 <el-button type="primary" @click="router.push('/yandex/stocks')">发货仓审核{{waiting?' · '+waiting:''}}</el-button>
</div>
<el-alert v-if="issues.length" :title="issues.join('；')+'。当前汇总可能含旧数据或不完整。'" type="warning" :closable="false"/>
<section v-if="mode==='home'" class="ym-metrics" aria-label="经营核心指标">
 <article v-for="([title,value],i) in cards" :key="title" class="stat-card">
  <div class="label">{{title}}<AppIcon :name="['orders','wallet','box','warehouse','truck','chart'][i]" :size="16"/></div>
  <div class="value">{{value}}</div>
  <div class="sub">{{['含取消订单','原币 · 未扣退货和费用','按商品数量统计','等待发货','已完成配送','占全部下单数'][i]}}</div>
 </article>
</section>
<div v-else class="stats"><div v-for="[title,value] in cards" :key="title">{{title}}<strong>{{value}}</strong></div></div>
<p><span v-if="range===0">仅含当前同步窗口内的订单，首日可能不完整。</span>{{products?'商品为当前目录和订单中的 SKU，销量按所选时段统计。共享可用量按实物 SKU 查看，请勿跨店累加。':'按下单时间统计，付款额和件数排除取消单。付款额按原币展示，未扣退货及费用，不代表结算收入。'}}{{!products&&report.missing?'缺金额或币种 '+report.missing+' 单，未计入付款额。':''}}</p>
<YmAnalysis v-if="analysis" :rows="orders" :history="historyRows" :dates="dates" :compare="complete" :scope="ymScope" @drill="drill"/>
<template v-else-if="mode==='home'">
<div class="grid">
<section class="panel">
 <div class="bar"><h3>每日订单</h3><i/><span class="legend">非取消 {{report.valid}}</span><span class="legend cancel">已取消 {{report.cancelled}}</span></div>
 <div v-if="report.total" class="trend">
 <el-tooltip v-for="(d,k) in trend" :key="d.date" :content="d.date+'　共 '+d.total+' 单 · 取消 '+d.cancelled+' 单 · '+d.amount" placement="top">
 <div class="column"><small v-if="d.total">{{d.total}}</small><b :style="{height:155*d.cancelled/max+'px'}"/><b :style="{height:155*d.valid/max+'px'}"/><em v-if="!(k%Math.ceil(dates.length/7))">{{d.date.slice(5)}}</em></div>
 </el-tooltip></div><div v-else class="empty">所选时段暂无订单</div>
</section>
<section class="panel">
 <div class="bar"><h3>热销 SKU</h3><i/>非取消件数</div>
 <button class="rank" v-for="([sku,n],k) in top" :key="sku" @click="drill(ymScope,sku)"><span>{{k+1}}</span><strong :title="sku">{{sku}}</strong><u><b :style="{width:100*n/top[0][1]+'%'}"/></u>{{n}}</button>
 <div v-if="!top.length" class="empty">暂无销量</div>
</section>
</div>
<section class="panel">
 <div class="bar"><h3>店铺表现</h3><i/>点击店名查看订单 · 同步时间按本机显示</div>
 <el-table :data="ranks">
 <el-table-column label="店铺 / 编号" min-width="185"><template #default="{row}"><el-button link type="primary" @click="drill(row.id)">{{row.name}}</el-button><div>{{row.clientId}}</div></template></el-table-column>
 <el-table-column prop="catalog" label="商品" sortable width="92"/>
 <el-table-column prop="total" label="订单" sortable width="92"/>
 <el-table-column prop="amount" label="非取消付款额" min-width="140"/>
 <el-table-column prop="units" label="非取消件数" min-width="106"/>
 <el-table-column label="备货中" width="90"><template #default="{row}"><el-button link type="primary" @click="drill(row.id,'','PROCESSING')">{{row.processing}}</el-button></template></el-table-column>
 <el-table-column prop="delivered" label="已送达" width="85"/>
 <el-table-column prop="rate" label="取消率" width="90"/>
 <el-table-column label="订单同步" min-width="160"><template #default="{row}"><span :class="row.issue?'warn':'ok'">{{row.issue?'同步异常':stamp(row.orderStatus?.lastSuccessAt)}}</span></template></el-table-column>
 </el-table>
</section>
</template>
<section v-else class="panel">
<div class="bar">
 <h3>{{products?'商品与关联':'订单明细'}} · {{list.length}}</h3>
 <el-select v-model="status" clearable placeholder="全部状态" style="width:135px"><el-option v-for="s in statuses" :key="s" :value="s" :label="label(s)"/></el-select>
 <el-select v-if="!products" v-model="model" clearable placeholder="履约模式" style="width:115px"><el-option v-for="m in new Set(orders.map(o=>o.model))" :key="m" :value="m"/></el-select>
 <el-select v-model="linkFilter" clearable :disabled="!ready" placeholder="库存关联" style="width:125px"><el-option label="已关联" value="yes"/><el-option label="未关联" value="no"/></el-select>
 <el-input v-model="query" clearable placeholder="店铺、SKU、商品或订单号" style="width:230px"/>
 <el-tag v-if="exact" closable @close="exact=''">{{exact}}</el-tag>
 <el-button link type="primary" @click="reset">清空筛选</el-button><i/>
 <el-button @click="download" :disabled="!list.length">导出 CSV</el-button>
</div>
<el-table :key="mode" :data="list.slice((page-1)*40,page*40)" max-height="620" empty-text="暂无匹配记录，请切换店铺、日期或清空筛选">
 <el-table-column prop="shop" label="店铺" min-width="145" show-overflow-tooltip/>
 <template v-if="products">
 <el-table-column prop="sku" label="商家 SKU" min-width="175"/>
 <el-table-column prop="name" label="商品名称" min-width="180" show-overflow-tooltip><template #default="{row}">{{row.name||'—'}}</template></el-table-column>
 <el-table-column label="平台状态" min-width="125"><template #default="{row}"><span :class="{warn:row.status==='NO_STOCKS'}">{{label(row.status)}}</span></template></el-table-column>
 <el-table-column label="平台标价（原币）" min-width="135"><template #default="{row}">{{row.price??'—'}}</template></el-table-column>
 <el-table-column prop="units" label="非取消件数" min-width="110"/>
 <el-table-column label="共享库存" min-width="160"><template #default="{row}"><span v-if="!ready">库存未加载</span><span v-else-if="row.local">{{row.local.sku}} · 可用 {{row.local.available}}</span><el-button v-else link type="primary" @click="choose(row)">关联库存</el-button></template></el-table-column>
 </template>
 <template v-else>
 <el-table-column label="订单号 / 本机时间" min-width="166"><template #default="{row}"><el-button link type="primary" @click="detail=row">{{row.order_id}}</el-button><div>{{stamp(row.created_at)}}</div></template></el-table-column>
 <el-table-column label="SKU / 数量" min-width="215"><template #default="{row}"><div v-for="i in row.items">{{i.sku}} × {{i.quantity}} <small class="warn" v-if="ready&&row.model==='FBS'&&!linked(row.shopId,i.sku)">未关联</small></div></template></el-table-column>
 <el-table-column label="模式 / 仓库" min-width="120"><template #default="{row}">{{row.model}} · {{row.warehouse_code||'—'}}</template></el-table-column>
 <el-table-column label="订单状态" min-width="105"><template #default="{row}"><el-tag :type="({CANCELLED:'info',DELIVERED:'success',PROCESSING:'warning'})[row.status]||'primary'">{{label(row.status)}}</el-tag></template></el-table-column>
 <el-table-column label="付款额" min-width="130"><template #default="{row}">{{money(row)}}</template></el-table-column>
 <el-table-column width="74"><template #default="{row}"><el-button link type="primary" @click="detail=row">详情</el-button></template></el-table-column>
 </template>
</el-table>
<el-pagination v-if="list.length>40" :total="list.length" :page-size="40" v-model:current-page="page" layout="prev,pager,next,jumper"/>
</section>
</template>
<el-drawer :model-value="!!detail" @close="detail=null" title="订单详情" size="min(520px,95vw)">
 <template v-if="detail"><h2>{{detail.shop}} · {{detail.order_id}}</h2>
 <p>{{label(detail.status)}}　{{detail.model}}　付款额 {{money(detail)}}</p>
 <p>下单 {{stamp(detail.created_at)}}<br>更新 {{stamp(detail.updated_at)}}<br>平台仓库 {{detail.warehouse_code||'未提供'}}</p>
 <section class="panel" v-for="i in detail.items"><h3>{{i.sku}} × {{i.quantity}}</h3><p>{{i.name}}</p>
 <span v-if="!ready">库存未加载</span>
 <span v-else-if="linked(detail.shopId,i.sku)">实物 SKU {{linked(detail.shopId,i.sku).sku}} · 共享可用 {{linked(detail.shopId,i.sku).available}}</span>
 <el-button v-else-if="detail.model==='FBS'" @click="choose({...i,shopId:detail.shopId,shop:detail.shop})">关联库存</el-button>
 </section></template>
</el-drawer>
<el-dialog :model-value="!!selected" title="关联已有实物商品" width="min(500px,95vw)" @close="selected=null" :close-on-click-modal="false">
 <p>{{selected?.shop}} · {{selected?.sku}}　{{selected?.name}}</p>
 <el-select v-model="item" value-key="id" filterable placeholder="选择本地 SKU"><el-option v-for="i in inventory" :key="i.id" :label="i.sku+' · '+i.name" :value="i"/></el-select>
 <p>请核对颜色和版本。仅关联后新建的 FBS 订单进入审核，历史订单不会补扣。</p>
 <template #footer><el-button @click="selected=null">取消</el-button><el-button type="primary" :disabled="!item" :loading="busy" @click="link">确认关联</el-button></template>
</el-dialog>
</div>
</template>
<style scoped>
.ym-metrics{display:grid;gap:14px;grid-template-columns:repeat(6,minmax(0,1fr))}
.ym-metrics .stat-card{min-width:0;padding:17px}
.ym-metrics .label{display:flex;justify-content:space-between;align-items:center;font-size:11px}
.ym-metrics svg{color:#8944d9}
.ym-metrics .value{font-size:24px;overflow-wrap:anywhere;white-space:normal}
.ym-metrics .sub{font-size:11px;white-space:normal}
@media(max-width:1450px){.ym-metrics{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:760px){.ym-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}

.ym{color:var(--ink);font-size:13px}.bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;color:var(--secondary);margin-bottom:16px}.bar i{flex:1}.bar h3{margin:0}.bar :deep(.el-button+.el-button){margin-left:0}
.stats,.grid{display:grid;gap:14px;grid-template-columns:1fr 1.55fr repeat(4,1fr)}.stats>div{padding:18px;background:white;border:1px solid var(--line);border-radius:12px;color:var(--secondary)}.stats strong{display:block;font-size:clamp(17px,1.3vw,25px);margin-top:10px;color:var(--ink);overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.stats>div:nth-child(2) strong{color:#753bdb}.stats>div:nth-child(4) strong,.warn{color:#b45309}.ok{color:#008469}
.grid{grid-template-columns:minmax(0,1.75fr) minmax(310px,1fr)}
p{color:var(--secondary);line-height:1.7;margin:12px 0 18px}.legend:before{content:'';display:inline-block;margin-right:5px;width:9px;height:9px;border-radius:3px;background:#8754ec}.cancel:before{background:#ffbe59}
.trend,.empty{height:194px;margin:0 5px 22px;display:flex;align-items:end;background:repeating-linear-gradient(to top,#efecf6 0 1px,transparent 1px 48px)}
.empty{align-items:center;justify-content:center;color:var(--secondary);background:none}
.column{height:100%;position:relative;flex:1;display:flex;flex-direction:column;align-items:center;justify-content:end;min-width:0}.column:hover{background:#f5f1ff}.column b{width:65%;max-width:46px;background:#8754ec}.column b:first-of-type{background:#ffbe59;border-radius:4px 4px 0 0}.column em{position:absolute;font-style:normal;bottom:-22px;white-space:nowrap}.column em,small{font-size:11px;color:var(--secondary)}
.rank{display:grid;align-items:center;grid-template-columns:18px 1fr 25% 32px;width:100%;border:0;background:white;color:var(--ink);padding:8px 0;cursor:pointer;text-align:right;gap:10px}.rank:hover{color:#8043dd;background:#f9f7ff}.rank strong{text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.rank span{color:var(--secondary)}.rank u,.rank b{display:block;border-radius:3px;height:6px;background:#f2eefb}.rank b{background:#9566f2}.el-pagination{margin-top:16px}.el-alert{margin-bottom:14px}
@media(max-width:1350px){.stats{grid-template-columns:repeat(3,1fr)}}@media(max-width:1050px){.grid{grid-template-columns:1fr}.column small{display:none}}@media(max-width:720px){.stats{grid-template-columns:repeat(2,1fr)}}
</style>
