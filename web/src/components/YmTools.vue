<script setup>
import {computed,ref,onMounted,onBeforeUnmount,watch} from 'vue';
import {ElMessage} from 'element-plus';
import {central,loadShops,platformShops} from '../shops.js';
import {remote} from '../team.js';
import {inventory,loaded,inventoryError} from '../inventory.js';
import {num,timeline,csv} from '../ym-report.js';
import {replenish,reconcile,round,statements,sum,group,openPO} from '../ym-data.js';
const props=defineProps(['mode','stores','orders','offers','issues']);
const emit=defineEmits(['choose']);
const mode=props.mode,profit=mode==='analytics/profit',finance=profit||['finance','reconciliation'].includes(mode);
const info=ref(null),error=ref(''),busy=ref(false),query=ref(''),filter=ref(''),period=ref(mode==='replenishment'?14:30),page=ref(1);
const draft=ref({}),form=ref({}),dialog=ref(false),discount=ref(10);
const sections={
 snapshots:['平台库存快照','按店铺和平台仓显示，FBS 店铺的可售数可能指向同一批货，不能跨店相加。空白表示平台未提供。'],
 promotions:['促销活动与价格试算','平台活动按账户读取。试算仅使用商品原币标价，不向平台报名或改价。'],
 replenishment:['FBS 补货测算','按所选店铺最近完整自然日的非取消件数计算。建议量 = 日均销量 ×（采购周期 + 安全天数）向上取整 − 共享可用 − 未完成采购。未计 WB、Ozon 需求。'],
 'purchase-orders':['Yandex 采购台账','全部 Yandex 店铺共用，金额为人民币。到货后请在 FBS 自管仓登记实收数量，采购状态不会自动改变库存。'],
 'analytics/profit':['订单收支分析','按下单日和原币分组。收支小计 = 付款 − 退款 + 补贴净额 − 已列佣金。未扣采购成本及其他账外费用，不代表净利润或实际打款。'],
 finance:['订单资金流水','按下单日汇总每单资金变动，明细中列出转账日期和费用类型。平台统计可能延迟。'],
 reconciliation:['订单与资金核对','按店铺和订单号匹配。差额 = 统计付款 − 订单付款，退款另列。人民币参考额按收支小计折算，汇率由系统设置手动维护。'],
 sync:['同步中心','订单及商品每 2 分钟同步，平台库存、促销和财务统计每小时更新。同步失败时保留上次数据。'],
 settings:['Yandex 运营参数','以下参数由全部 Yandex 店铺共用。计算结果仅用于 ERP，不会修改平台库存和价格。']
};
const fields={shop:'店铺',sku:'SKU',order:'订单号',date:'下单日',status:'状态',currency:'原币',paid:'统计付款',refund:'退款',fees:'已列佣金',subsidy:'补贴净额',balance:'收支小计',feeDetail:'费用构成',movements:'转账明细',available:'可用',fit:'平台良品',hold:'平台冻结',warehouse:'平台仓',local:'实物 SKU',shared:'共享可用',updated:'平台更新时间',price:'平台标价',test:'试算价',units:'非取消件数',daily:'日均销量',incoming:'在采',cover:'可售天数',suggest:'建议补货',supplier:'供应商',cost:'单价 ¥',qty:'数量',total:'合计 ¥',note:'备注',count:'统计订单',amount:'订单付款',diff:'差额',cny:'参考额 ¥',result:'核对结果',orders:'订单同步',stock:'平台库存',money:'资金统计',issue:'异常 / 进度',id:'采购单号',created:'创建时间',links:'关联状态'};
const cols={
 snapshots:'shop sku warehouse available hold fit local shared updated',promotions:'shop sku price test status',
 replenishment:'sku shop units daily available cover incoming suggest links','purchase-orders':'id sku supplier qty cost total status created note',
 'analytics/profit':'shop currency count paid refund subsidy fees balance',finance:'shop order date sku currency paid refund subsidy fees balance status feeDetail movements',
 reconciliation:'shop order result currency amount paid diff refund cny',sync:'shop orders stock money issue',settings:''
};
if(mode==='snapshots')fields.available='平台可售';
if(mode==='replenishment')fields.available='共享可用';
const columns=cols[mode].split(' ').filter(Boolean);
const date=t=>t?new Date(t).toLocaleString('zh-CN',{hour12:false}):'—';
const map=computed(()=>new Map(props.stores.map(s=>[s.id,s])));
const selected=computed(()=>info.value?.shops.filter(s=>map.value.has(s.id))||[]);
const promos=computed(()=>info.value?.promos.filter(p=>selected.value.some(s=>s.business===p.business))||[]);
const promosList=computed(()=>promos.value.flatMap(p=>p.rows.map(r=>({...r,business:p.business}))));
const dates=computed(()=>timeline(period.value));
const within=d=>d>=dates.value[0]&&d<=dates.value.at(-1);
const stats=computed(()=>selected.value.flatMap(s=>s.money.rows.filter(o=>within(o.date)).map(o=>({...o,shopId:s.id,shop:map.value.get(s.id).name,balance:round(o.paid-o.refund+o.subsidy-o.fees)}))).sort((a,b)=>b.date.localeCompare(a.date)));
const warnings=computed(()=>{
 const msgs=[...props.issues];
 for(const s of selected.value){
  const data=finance?s.money:mode==='snapshots'?s.stock:null;
  if(data&&(!data.stamp||data.issue))msgs.push(map.value.get(s.id).name+' · '+(data.issue||'等待首次同步'));
 }
 if(mode==='promotions'||mode==='sync')for(const p of promos.value)if(p.issue)msgs.push('账户 '+p.business+' 活动读取失败。请核对价格或促销只读权限（pricing:read-only / promotion:read-only）。');
 return msgs.join('；');
});
const rows=computed(()=>{
 const a=info.value;if(!a)return [];
 if(mode==='sync')return selected.value.map(s=>{
   const shop=map.value.get(s.id);
   return {shop:shop.name,id:s.id,orders:date(shop.orderStatus?.lastSuccessAt),stock:date(s.stock.stamp)+' · '+s.stock.rows.length+' 条',money:date(s.money.stamp)+' · '+s.money.rows.length+' 单',issue:[shop.issue,s.money.issue,s.stock.issue].filter(Boolean).join(' / ')||(s.running||shop.orderStatus?.running?'同步中':s.money.stamp&&s.stock.stamp?'完成':'待同步')};
 });
 if(mode==='purchase-orders')return a.purchases.map(p=>({...p,total:round(p.cost*p.qty),created:date(p.date)}));
 if(mode==='promotions')return props.offers.map(r=>({...r,test:r.price==null?null:round(r.price*(1-discount.value/100))}));
 if(mode==='snapshots'){
  const local=new Map(props.offers.map(o=>[o.shopId+':'+o.sku,o.local]));
  return selected.value.flatMap(s=>s.stock.rows.map(r=>{
   const l=local.get(s.id+':'+r.sku);
   return {...r,shop:map.value.get(s.id).name,updated:date(r.updated),local:l?.sku,shared:l?.available};
  })).sort((a,b)=>(b.available||0)-(a.available||0));
 }
 if(mode==='replenishment')return replenish(props.orders,props.offers,a,period.value).map(r=>({...r,links:r.local?'已关联':'待关联'}));
 if(profit)return statements(stats.value);
 if(mode==='finance')return stats.value;
 if(mode==='reconciliation')return reconcile(props.orders.filter(o=>within(o.date)),stats.value,a.rate);
 return [];
});
const category=({reconciliation:'result',finance:'status','purchase-orders':'status',replenishment:'links',snapshots:'warehouse',promotions:'status'})[mode];
const choices=computed(()=>[...new Set(rows.value.map(r=>r[category]).filter(Boolean))]);
const list=computed(()=>rows.value.filter(r=>(!filter.value||r[category]===filter.value)&&columns.map(k=>r[k]).join(' ').toLowerCase().includes(query.value.trim().toLowerCase())));
const summary=computed(()=>{
 const r=list.value;
 if(profit||mode==='finance')return group(r,x=>x.currency).flatMap(g=>['paid','refund','fees','balance'].map(k=>[fields[k]+' · '+g[0].currency,num(sum(g,k))]));
 if(mode==='snapshots')return [['店铺商品记录',r.length],['平台可售大于零',r.filter(x=>x.available>0).length],['存在冻结',r.filter(x=>x.hold>0).length],['未返回可售量',r.filter(x=>x.available==null).length]];
 if(mode==='replenishment')return [['有销量款 / 未关联规格',r.length],['建议补货款数',r.filter(x=>x.suggest>0).length],['建议补货件数',sum(r,'suggest')],['待关联',r.filter(x=>!x.local).length]];
 if(mode==='purchase-orders')return [['采购单',r.length],['在采件数',sum(r.filter(openPO),'qty')],['在采金额 ¥',num(sum(r.filter(openPO),'total'))],['已到货件数',sum(r.filter(x=>x.status==='已到货'),'qty')]];
 if(mode==='reconciliation')return ['一致','金额不同','有退款','缺统计记录','缺订单记录','已取消'].map(k=>[k,r.filter(x=>x.result===k).length]);
 return []
});
let timer,seq=0;
async function read(reset=false){
 const token=++seq;
 try{
  const v=await central('ym-tools');
  if(token!==seq)return;
  if(reset||!info.value)draft.value={days:v.days,safety:v.safety,rate:v.rate,rev:v.rev};
  info.value=v;error.value='';
 }catch(e){error.value=e.message}
}
onMounted(()=>{read();timer=setInterval(()=>{if(!document.hidden&&!busy.value&&!dialog.value&&mode!=='settings')read()},15000)});
onBeforeUnmount(()=>{seq++;clearInterval(timer)});
watch([query,filter,period],()=>page.value=1);
watch(()=>list.value.length,n=>page.value=Math.min(page.value,Math.ceil(n/50)||1));
async function submit(data){
 if(busy.value)return;
 busy.value=true;seq++;
 try{
  const v=await central('ym-tools/record',{method:'POST',body:JSON.stringify({rev:info.value.rev,...data})});
  Object.assign(info.value,v);dialog.value=false;
  draft.value={days:v.days,safety:v.safety,rate:v.rate,rev:v.rev};
  ElMessage.success('已保存到共享 ERP')
 }catch(e){ElMessage.error(e.message);await read()}finally{busy.value=false}
}
async function sync(id){
 busy.value=true;
 try{
  if(id)await central('yandex/'+id+'/sync',{method:'POST',body:'{}'});
  await central('ym-tools/refresh',{method:'POST',body:JSON.stringify({id})});await loadShops();await read()
 }catch(e){ElMessage.error(e.message)}finally{busy.value=false}
}
function purchase(r){
 form.value={type:'purchase',sku:r?.sku||'',supplier:'',qty:r?.suggest||1,cost:0,note:'',rev:info.value.rev};dialog.value=true;
}
function download(){
 const link=document.createElement('a');
 link.download='Yandex-'+sections[mode][0]+'.csv';
 link.href=URL.createObjectURL(new Blob([csv([columns.map(k=>fields[k]),...list.value.map(r=>columns.map(k=>r[k]))])],{type:'text/csv;charset=utf-8'}));
 link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000)
}
const sort=ref(null);
const ordered=computed(()=>{
 const {prop,order}=sort.value||{};
 return !order?list.value:[...list.value].sort((a,b)=>(order==='ascending'?1:-1)*(typeof a[prop]==='number'&&typeof b[prop]==='number'?a[prop]-b[prop]:String(a[prop]??'').localeCompare(String(b[prop]??''),'zh-CN',{numeric:true})));
});
</script>
<template>
<div class="yt" v-loading="!info&&!error">
<section class="panel">
 <div class="tools"><h3>{{sections[mode][0]}}</h3>
 <el-radio-group v-if="finance||mode==='replenishment'" v-model="period"><el-radio-button v-for="n in (finance?[1,7,14,30]:[7,14,28])" :key="n" :value="n">{{mode==='replenishment'?'前':'近'}} {{n}} 天</el-radio-button></el-radio-group>
 <span v-if="finance">{{dates[0]}} 至 {{dates.at(-1)}} · 莫斯科时间</span>
 <i/><el-button v-if="mode==='purchase-orders'" type="primary" :disabled="!info" @click="purchase()">新增采购单</el-button>
 <el-button v-if="mode==='sync'&&!remote" type="primary" :loading="busy||info?.bulk" @click="sync()">更新全部库存、促销与财务</el-button>
 <el-button v-if="mode!=='settings'" @click="read();loadShops()">刷新数据</el-button>
 </div>
 <p>{{sections[mode][1]}}</p>
 <p v-if="mode==='replenishment'&&info">采购周期 {{info.days}} 天 · 安全库存 {{info.safety}} 天 · 截至昨日。未关联的店铺商品不计算建议量。</p>
 <p v-if="mode==='reconciliation'&&info">参考汇率　{{info.rate?'1 CNY = '+info.rate+' RUB':'未设置，暂不折算卢布'}} <el-button link type="primary" @click="$router.push('/yandex/settings')">设置汇率</el-button></p>
 <el-alert v-if="error||warnings" :title="error||warnings" type="warning" :closable="false"/>
 <p v-if="info?.bulk">正在逐店同步平台数据，当前展示上次结果。</p>
 <div v-if="summary.length" class="kpis"><div v-for="[name,n] in summary" :key="name">{{name}}<b>{{n}}</b></div></div>
</section>
<section class="panel" v-if="mode==='settings'&&info">
 <h3>补货与换算</h3>
 <el-form label-position="top">
 <el-form-item label="采购周期（天）"><el-input-number v-model="draft.days" :precision="0" :min="1" :max="180"/></el-form-item>
 <el-form-item label="安全库存（天）"><el-input-number v-model="draft.safety" :precision="0" :min="0" :max="90"/></el-form-item>
 <el-form-item label="1 元人民币兑卢布（留空不折算）"><el-input-number v-model="draft.rate" :precision="6" :min="0.000001" :max="10000" :controls="false"/></el-form-item>
 <el-button v-if="!remote" type="primary" :loading="busy" @click="submit({...draft,type:'settings'})">保存共享参数</el-button><span v-else>由主机管理员维护</span>
 <el-button @click="read(true)">重新读取</el-button>
 </el-form>
</section>
<section v-if="mode==='promotions'" class="panel">
 <h3>平台活动 · {{promosList.length}}</h3>
 <el-table v-if="promosList.length" :data="promosList" max-height="320">
 <el-table-column prop="business" label="账户"/><el-table-column prop="name" label="活动名称" min-width="220"/><el-table-column prop="mechanics" label="类型"/><el-table-column prop="start" label="开始"/><el-table-column prop="end" label="结束"/>
 </el-table>
 <p v-else>{{promos.some(p=>p.issue)?'尚未取得活动列表，以下可独立试算折扣。':'当前没有已同步活动。'}}</p>
</section>
<section v-if="info&&mode!=='settings'" class="panel">
 <div class="tools">
  <template v-if="mode==='promotions'">降价比例 % <el-input-number v-model="discount" :min="0" :max="100" :precision="1"/></template>
  <el-input v-model="query" clearable placeholder="搜索当前明细" style="width:230px"/>
  <el-select v-if="category" v-model="filter" clearable :placeholder="fields[category]" style="width:165px"><el-option v-for="c in choices" :key="c" :value="c"/></el-select>
  <span>{{list.length}} 条</span><i/>
  <el-button v-if="mode==='replenishment'" @click="$router.push('/yandex/purchase-orders')">采购台账</el-button>
  <el-button v-if="profit" @click="$router.push('/yandex/finance')">查看财务明细</el-button>
  <el-button @click="download" :disabled="!list.length">导出 CSV</el-button>
 </div>
 <el-table :data="ordered.slice((page-1)*50,page*50)" max-height="590" @sort-change="v=>{sort=v;page=1}" empty-text="当前范围暂无记录">
 <el-table-column v-for="(k,i) in columns" :key="k" :fixed="i===0" :prop="k" :label="fields[k]" :min-width="['sku','shop','feeDetail','movements','updated','orders','warehouse','created','stock','money','issue'].includes(k)?195:125" sortable="custom" show-overflow-tooltip>
  <template #default="{row}">
   <el-select v-if="mode==='purchase-orders'&&k==='status'" :model-value="row.status" :disabled="busy" @change="status=>submit({type:'stage',id:row.id,status})"><el-option v-for="s in ['待采购','已下单','运输中','已到货','已取消']" :key="s" :value="s"/></el-select>
   <span v-else :class="{highlight:k==='suggest'&&row[k]>0||k==='balance',warn:k==='diff'&&row[k]}">{{k==='status'?({DELIVERED:'已送达',CANCELLED:'已取消',PROCESSING:'备货中',DELIVERY:'运输中',PICKUP:'待提货',NO_STOCKS:'无库存',PUBLISHED:'已发布',RETURNED:'已退货',PARTIALLY_RETURNED:'部分退货'}[row[k]]||row[k]||'—'):row[k]??'—'}}</span>
  </template>
 </el-table-column>
 <el-table-column v-if="mode==='replenishment'||mode==='sync'&&!remote" label="操作" fixed="right" width="116">
 <template #default="{row}">
  <el-button v-if="mode==='sync'" link type="primary" :disabled="busy||info.bulk" @click="sync(row.id)">同步本店</el-button>
  <el-button v-else-if="row.local" link type="primary" :disabled="!row.suggest" @click="purchase(row)">创建采购单</el-button>
  <el-button v-else link type="primary" :disabled="!row.offer||!loaded||!!inventoryError" @click="emit('choose',row.offer)">关联库存</el-button>
 </template></el-table-column>
 </el-table>
 <el-pagination v-if="list.length>50" :total="list.length" :page-size="50" v-model:current-page="page" layout="prev,pager,next,jumper"/>
</section>
<el-dialog v-model="dialog" title="新增 Yandex 采购单" width="min(510px,95vw)" :close-on-click-modal="false">
<el-form label-position="top">
 <el-form-item label="实物 SKU"><el-select v-model="form.sku" filterable><el-option v-for="i in inventory" :key="i.id" :value="i.sku" :label="i.sku+' · '+i.name"/></el-select></el-form-item>
 <el-form-item label="供应商"><el-input v-model="form.supplier" maxlength="100"/></el-form-item>
 <el-form-item label="采购数量 / 单价（人民币）"><el-input-number v-model="form.qty" :min="1" :precision="0"/><el-input-number v-model="form.cost" :min="0" :precision="2"/></el-form-item>
 <el-form-item label="备注 / 物流单号"><el-input v-model="form.note" maxlength="300"/></el-form-item>
 合计 ¥ {{num((form.qty||0)*(form.cost||0))}}
</el-form>
<template #footer><el-button @click="dialog=false">取消</el-button><el-button type="primary" :loading="busy" :disabled="!form.sku||!form.supplier?.trim()||!form.qty||form.cost==null" @click="submit(form)">保存采购单</el-button></template>
</el-dialog>
</div>
</template>
<style scoped>
.yt{min-height:250px}.tools{display:flex;align-items:center;gap:12px;flex-wrap:wrap;color:var(--secondary);font-size:12px;margin-bottom:14px}.tools h3{margin:0}.tools i{flex:1}
p{color:var(--secondary);line-height:1.7;font-size:13px}.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-top:18px}.kpis div{padding:16px;background:#f8f7fc;border-radius:10px;font-size:12px;color:var(--secondary)}.kpis b{font-size:22px;display:block;color:var(--ink);margin-top:8px}.highlight{font-weight:650;color:#743adb}.warn{color:#bd4d22}.el-pagination{margin-top:14px}
</style>
