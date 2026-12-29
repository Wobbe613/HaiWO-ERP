<script setup>
import {computed,ref,watch} from 'vue';
import {num,csv,timeline} from '../ym-report.js';
import {analyze,breakdown,heatmap,change} from '../ym-analysis.js';
const props=defineProps(['rows','history','dates','compare','scope']);
const emit=defineEmits(['drill']);
const kind=ref('shop'),q=ref(''),measure=ref('total');
const tabs={shop:'店铺对比',sku:'商品表现',date:'每日明细',hour:'时段分析'};
const lastDates=computed(()=>timeline(props.dates.length,Date.parse(props.dates[0])-86400000));
const prior=computed(()=>props.compare?props.history.filter(o=>lastDates.value.includes(o.date)):[]);
const a=computed(()=>analyze(props.rows)),b=computed(()=>analyze(prior.value));
const changes=computed(()=>{
 const n=a.value,p=b.value;
 return [
 ['非取消订单',num(n.valid),num(p.valid),change(n.valid,p.valid)],
 ['成交件数',num(n.units),num(p.units),change(n.units,p.units)],
 ['付款额',n.amount,p.amount,n.currency===p.currency?change(n.amountValue,p.amountValue):'—'],
 ['客单价',n.average,p.average,n.currency===p.currency&&n.amountValue!=null&&p.amountValue!=null?change(n.amountValue/n.valid,p.amountValue/p.valid):'—'],
 ['取消率',n.rate,p.rate,n.cancelPct==null||p.cancelPct==null?'—':(n.cancelPct>p.cancelPct?'+':'')+(n.cancelPct-p.cancelPct).toFixed(1)+' 个百分点']
 ]
});
const stores=computed(()=>breakdown(props.rows,prior.value,'shop'));
const skus=computed(()=>breakdown(props.rows,prior.value,'sku'));
const risk=computed(()=>[...stores.value].sort((x,y)=>y.cancelled-x.cancelled)[0]);
const falling=computed(()=>[...skus.value].sort((x,y)=>x.delta-y.delta)[0]);
const gaining=computed(()=>skus.value.filter(x=>x.delta>0).sort((x,y)=>y.delta-x.delta)[0]);
const searchRows=computed(()=>{
 const data=kind.value==='shop'?stores.value:kind.value==='sku'?skus.value:breakdown(props.rows,[],kind.value);
 return data.filter(r=>r.name.toLowerCase().includes(q.value.trim().toLowerCase()))
});
watch(a,v=>{if(measure.value==='amountValue'&&(!v.currency||v.missing))measure.value='total'});
watch(kind,()=>q.value='');
const matrix=computed(()=>heatmap(props.rows));
const max=computed(()=>Math.max(1,...matrix.value.flat()));
const weeks=['周一','周二','周三','周四','周五','周六','周日'];
const peak=computed(()=>breakdown(props.rows,[],'hour').sort((a,b)=>b.total-a.total)[0]);
const trend=computed(()=>{
 const days=new Map(breakdown(props.rows,[],'date').map(d=>[d.key,d]));
 return props.dates.map(date=>({date,n:days.get(date)?.[measure.value]??0}))
});
const cap=computed(()=>Math.max(1,...trend.value.map(t=>t.n)));
const withPrior=computed(()=>props.compare&&['sku','shop'].includes(kind.value));
function drill(r,cancel=false){
 emit('drill',kind.value==='shop'?r.key:props.scope,kind.value==='sku'?r.key:'',cancel?'CANCELLED':'')
}
function save(){
 const fields={name:tabs[kind.value],total:'订单',valid:'非取消单',units:'非取消件数',share:'件数占比',...(withPrior.value?{prior:'上期件数',delta:'增减件数',growth:'环比'}:{}),amount:kind.value==='sku'?'单SKU订单付款额':'非取消付款额',average:kind.value==='sku'?'单SKU订单客单价':'客单价',processing:'备货',pending:'运输与待提货',delivered:'送达',cancelled:'取消',rate:'取消率',cancelledAmount:kind.value==='sku'?'单SKU取消单金额':'取消单金额'};
 const link=document.createElement('a');
 link.href=URL.createObjectURL(new Blob([csv([Object.values(fields),...searchRows.value.map(r=>Object.keys(fields).map(k=>r[k]))])],{type:'text/csv;charset=utf-8'}));
 link.download='Yandex-'+tabs[kind.value]+'-'+props.dates[0]+'_'+props.dates.at(-1)+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000)
}
</script>
<template>
<section class="panel">
 <div class="tools"><h3>{{compare?'同期对比':'经营指标'}}</h3><span v-if="compare">上期 {{lastDates[0]}} 至 {{lastDates.at(-1)}} · 同一批启用店铺</span><span v-else>选择前 7 天或前 14 天可对比上期</span></div>
 <div class="metrics"><div v-for="([name,v,old,d],i) in changes" :key="name">{{name}}<strong>{{v}}</strong><template v-if="compare"><span :class="{'good':i===4?d.startsWith('-'):d.startsWith('+'),'bad':i===4?d.startsWith('+'):d.startsWith('-')}">{{d}}</span> · 上期 {{old}}</template></div></div>
 <div class="insights">
 <span>每单 {{a.perOrder}} 件</span><span>运输或待提货 {{a.pending}} 单</span>
 <span v-if="a.cancelled">取消单金额 {{a.cancelledAmount}}</span>
 <button v-if="risk?.cancelled" @click="emit('drill',risk.key,'','CANCELLED')">{{risk.name}} 取消 {{risk.cancelled}} 单 · 查看 →</button>
 <button v-if="compare&&gaining" @click="emit('drill',scope,gaining.key)">增量最大 {{gaining.key}} +{{gaining.delta}} 件 →</button>
 <button v-if="compare&&falling?.delta<0" @click="emit('drill',scope,falling.key)">降幅最大（件数） {{falling.key}} {{falling.delta}} 件 →</button>
 </div>
</section>
<div class="plots">
 <section class="panel">
 <div class="tools"><h3>每日走势</h3><el-radio-group v-model="measure" size="small"><el-radio-button value="total">订单</el-radio-button><el-radio-button value="units">件数</el-radio-button><el-radio-button v-if="a.currency&&!a.missing" value="amountValue">付款额 · {{a.currency}}</el-radio-button><el-radio-button value="cancelled">取消</el-radio-button></el-radio-group></div>
 <div class="bars"><el-tooltip v-for="(t,i) in trend" :key="t.date" :content="t.date+' · '+num(t.n)" placement="top">
 <div><small v-if="dates.length<=7">{{num(t.n)}}</small><b :style="{height:145*t.n/cap+'px',background:measure==='cancelled'?'#f19b47':''}"/><em v-if="i%Math.ceil(dates.length/6)===0">{{t.date.slice(5)}}</em></div>
 </el-tooltip></div>
 </section>
 <section class="panel">
 <div class="tools"><h3>下单时段 · 莫斯科时间</h3><span v-if="peak">高峰 {{peak.name}} 起一小时 · {{peak.total}} 单</span></div>
 <div class="heat"><span/><small v-for="h in 24">{{(h-1)%3===0?h-1:''}}</small>
 <template v-for="(line,d) in matrix" :key="d"><span>{{weeks[d]}}</span><el-tooltip v-for="(n,h) in line" :key="h" :content="weeks[d]+' '+h+':00–'+h+':59 · '+n+' 单'"><b :style="{background:n?'rgba(115,64,223,'+(.16+.84*n/max)+')':'#f2f1f8'}"/></el-tooltip></template></div>
 <div class="caption">颜色越深，累计下单越多（含取消）</div>
 </section>
</div>
<section class="panel">
 <div class="tools">
 <el-radio-group v-model="kind"><el-radio-button v-for="(v,k) in tabs" :key="k" :value="k">{{v}}</el-radio-button></el-radio-group>
 <el-input v-model="q" clearable placeholder="筛选明细" style="width:180px"/><el-button :disabled="!searchRows.length" @click="save">导出分析 CSV</el-button>
 </div>
 <p v-if="kind==='sku'">跨店按相同商家 SKU 汇总。多款合单按款统计件数和涉及订单数，金额和客单价只计单一 SKU 订单。点击 SKU 查看涉及订单。</p>
 <p v-else>件数、付款额和客单价剔除取消单。取消单金额单列，不能作为实际退款或损失。点击表头可排序。</p>
 <el-table :data="searchRows" :key="kind" max-height="550" empty-text="暂无匹配数据">
 <el-table-column prop="name" fixed :label="tabs[kind]" :width="kind==='sku'||kind==='shop'?200:130" show-overflow-tooltip>
 <template #default="{row}"><button v-if="kind==='shop'||kind==='sku'" @click="drill(row)">{{row.name}}</button><span v-else>{{row.name}}</span></template>
 </el-table-column>
 <el-table-column prop="total" sortable label="下单" width="86"/>
 <el-table-column prop="units" sortable label="件数" width="88"/>
 <el-table-column prop="share" label="件数占比" width="91"/>
 <template v-if="withPrior">
 <el-table-column prop="prior" sortable label="上期件数" width="110"/>
 <el-table-column prop="delta" sortable label="增减 / 环比" width="145"><template #default="{row}"><span :class="row.delta>0?'good':row.delta<0?'bad':''">{{row.delta>0?'+':''}}{{row.delta}} · {{row.growth}}</span></template></el-table-column>
 </template>
 <el-table-column prop="amountValue" sortable label="付款额" width="152"><template #default="{row}">{{row.amount}}</template></el-table-column>
 <el-table-column prop="average" label="客单价" width="132"/>
 <el-table-column prop="cancelled" label="取消单" sortable width="98"><template #default="{row}"><button v-if="row.cancelled&&['shop','sku'].includes(kind)" @click="drill(row,true)">{{row.cancelled}} →</button><span v-else>{{row.cancelled}}</span></template></el-table-column>
 <el-table-column prop="cancelPct" sortable label="取消率" width="102"><template #default="{row}">{{row.rate}}</template></el-table-column>
 <el-table-column prop="cancelledAmount" label="取消单金额" width="149"/>
 <el-table-column prop="processing" sortable label="备货" width="88"/>
 <el-table-column prop="pending" label="运输 / 待提" width="108"/>
 <el-table-column prop="delivered" label="已送达" width="95"/>
 </el-table>
</section>
</template>
<style scoped>
.tools,.insights{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;color:var(--secondary);font-size:12px}.tools{margin-bottom:18px}.tools h3{margin:0}
.metrics,.plots{display:grid;grid-template-columns:repeat(5,1fr);gap:14px}.metrics>div{padding:6px 14px;border-left:3px solid #eae1ff;color:var(--secondary);font-size:12px}.metrics strong{display:block;font-size:19px;color:var(--ink);margin:8px 0}.good{color:#008366}.bad{color:#c64e21}
.insights{justify-content:flex-start;gap:10px 22px;border-top:1px solid var(--line);padding-top:15px;margin-top:17px}
button{color:#753cd7;font:inherit;background:none;cursor:pointer;border:0;padding:0;text-align:left}button:hover{text-decoration:underline}
.plots{grid-template-columns:1fr 1fr}.heat{display:grid;grid-template-columns:34px repeat(24,1fr);gap:3px;font-size:11px;color:var(--secondary);align-items:center}.heat b{height:18px;border-radius:3px}.heat b:hover{outline:1px solid #7040c9}.caption,p{font-size:12px;color:var(--secondary);margin-top:13px}
.bars{display:flex;height:184px;align-items:end;margin:0 8px 24px;background:repeating-linear-gradient(to top,#eeebf6 0 1px,transparent 1px 45px)}.bars div{display:flex;flex-direction:column;align-items:center;justify-content:end;height:100%;position:relative;flex:1;min-width:0;font-size:11px;color:var(--secondary)}.bars b{background:#8a5ae7;width:62%;max-width:45px;border-radius:4px 4px 0 0}.bars div:hover{background:#f7f3ff}.bars em{position:absolute;bottom:-21px;font-style:normal;white-space:nowrap}
@media(max-width:1250px){.plots{grid-template-columns:1fr}.metrics{grid-template-columns:repeat(auto-fit,minmax(155px,1fr))}}
</style>
