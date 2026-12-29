<script setup>
import ProductImage from '../components/ProductImage.vue';
import FunnelOrderComparison from '../components/FunnelOrderComparison.vue';
import { useFunnel, shift } from '../utils/use-funnel.js';
import { moscowTime } from '../utils/moscow.js';
import {ref,computed,onBeforeUnmount,watch} from 'vue';
import * as echarts from 'echarts/core';
import {LineChart} from 'echarts/charts';import {GridComponent,TooltipComponent,LegendComponent} from 'echarts/components';import {CanvasRenderer} from 'echarts/renderers';
import {csvCell} from '../utils/dashboard.js';
import {funnelSelectionKey} from '../utils/funnel-range.js';
echarts.use([LineChart,GridComponent,TooltipComponent,LegendComponent,CanvasRenderer]);
const compare=ref(true),metric=ref('ordered_units'),q=ref(''),page=ref(1),chartEl=ref(null);
let chart,observer;
const {dates,pastDates,data,error,loading,params,quick,changeDates,sync} =
  useFunnel('ozon',draw,()=>{ page.value=1; chart?.clear(); });
const metrics=computed(()=>data.value?.metrics || []),selectedMetric=computed(()=>metrics.value.find(m=>m.key===metric.value));
const rows=computed(()=>(data.value?.rows || []).filter(r=>[r.title,r.vendorCode,r.id].some(s=>String(s || '').toLowerCase().includes(q.value.trim().toLowerCase()))));
const pageRows=computed(()=>rows.value.slice((page.value-1)*100,page.value*100));
const fmt=(v,m)=>v==null?'—':Number(v).toLocaleString('zh-CN',{maximumFractionDigits:m?.money?2:1})+(m?.percent?'%':'');
const delta=(a,b,percent=false)=>a==null || b==null?'':percent?((a-b)>0?'+':'')+Number((a-b).toFixed(1))+' 个百分点':b===0?(a===0?'0%':'上期为0'):((a-b)>0?'+':'')+Math.round((a-b)/b*100)+'%';
function draw(){
 if(!chartEl.value)return;if(!chart){chart=echarts.init(chartEl.value);observer=new ResizeObserver(()=>chart.resize());observer.observe(chartEl.value);}
 const current=data.value?.currentDays || [],past=data.value?.pastDays || [],m=selectedMetric.value;
 const length=data.value?.range.days || 7,labels=Array.from({length},(_,i)=>shift(data.value?.range.start || dates.value[0],i));
 const series=[{name:'当前周期',type:'line',smooth:true,data:labels.map(date=>current.find(d=>d.date===date)?.values[metric.value] ?? null),showSymbol:true,lineStyle:{color:'#9747ff',width:2},itemStyle:{color:'#9747ff'}}];
 if(compare.value)series.push({name:'对比周期',type:'line',smooth:true,data:labels.map((_,i)=>past.find(d=>d.date===shift(pastDates.value[0],i))?.values[metric.value] ?? null),lineStyle:{color:'#be93f7',type:'dotted',width:2},itemStyle:{color:'#be93f7'}});
 chart.setOption({animation:false,tooltip:{trigger:'axis',valueFormatter:v=>fmt(v,m)},legend:{bottom:0},grid:{top:22,left:50,right:24,bottom:65},xAxis:{type:'category',data:labels.map(d=>d.slice(5)),boundaryGap:false},yAxis:{type:'value',axisLabel:{formatter:v=>v+(m?.percent?'%':'')}},series},true);
}
function exportRows(){if(!data.value || loading.value)return;const all=[['统计开始','统计结束','对比开始','对比结束','Ozon SKU','SKU','商品','漏斗数据状态',...metrics.value.map(m=>m.label)],...rows.value.map(r=>[data.value.range.start,data.value.range.end,data.value.range.pastStart,data.value.range.pastEnd,r.id,r.vendorCode,r.title,r.funnel_reported?'已返回':'该周期未返回漏斗数据',...metrics.value.map(m=>r.selected[m.key])])];const url=URL.createObjectURL(new Blob(['\uFEFF'+all.map(row=>row.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download=`Haiwo_Ozon销售漏斗_${data.value.range.start}_${data.value.range.end}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
watch([metric,compare],draw);watch(q,()=>page.value=1);onBeforeUnmount(()=>{observer?.disconnect();chart?.dispose();});
</script>
<template>
 <div class="page funnel-page">
  <section class="panel funnel-filters"><div><span>统计周期（莫斯科）</span><el-date-picker v-model="dates" type="daterange" :clearable="false" value-format="YYYY-MM-DD" @change="changeDates"/><el-button @click="quick(1)">今天</el-button><el-button @click="quick(7)">近7天</el-button><el-button @click="quick(30)">近30天</el-button></div><div><span>对比周期</span><span>{{ pastDates[0] }} — {{ pastDates[1] }}（自动对比前一等长周期）</span><el-button type="primary" @click="sync" :disabled="data?.state.running">{{ data?.state.running?'正在同步':'同步漏斗' }}</el-button></div></section>
  <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon/>
  <el-alert v-if="data?.state.error" :title="'漏斗同步未完成：'+data.state.error+'；已成功采集的数据继续展示。'" type="warning" :closable="false" show-icon/>
  <div class="funnel-source">Ozon 官方分析 · {{ data?.currency || '原币' }}<span v-if="data?.synced_at"> · 近7天每10分钟自动采集 · 上次读取（莫斯科） {{ moscowTime(data.synced_at) }}</span><span v-if="data?.state.running"> · {{ data.state.note || '等待同步' }}</span></div>
  <FunnelOrderComparison v-if="data?.range" :report="data" />
  <el-alert v-if="data?.limited" title="Ozon 当前仅返回下单件数和下单金额；曝光、浏览、加购等指标未返回，显示为 —。" type="info" :closable="false" show-icon/><section class="panel"><div class="funnel-heading"><h3>销售漏斗阶段</h3><el-switch v-model="compare" active-text="显示对比周期"/></div><div class="funnel-chart-layout"><nav><button v-for="m in metrics" :key="m.key" :class="{active:metric===m.key}" @click="metric=m.key"><span>{{ m.label }}</span><strong>{{ fmt(data?.summary?.[m.key],m) }}</strong><small v-if="compare">{{ delta(data?.summary?.[m.key],data?.pastSummary?.[m.key],m.percent) }}</small></button></nav><div class="funnel-graph"><div ref="chartEl" class="funnel-chart"></div><p v-if="!data?.currentDays.length">{{ data?.state.running?'每日曲线正在分批采集，请稍候，汇总与商品明细可先查看。':'该周期的每日曲线尚未采集，可点击同步漏斗。' }}</p><small>实线：当前周期 · 虚线：对比周期；曲线分批更新，未采集日期保留为空。</small></div></div></section>
  <section class="panel"><div class="funnel-heading"><div><h3>商品销售漏斗</h3><p v-if="data">本表统计：{{ data.range.start }} — {{ data.range.end }}（{{ data.range.days }} 天累计，莫斯科时间）</p><p v-if="data">对比 {{ data.range.pastStart }} — {{ data.range.pastEnd }} · 累计下单 {{ fmt(data.summary?.ordered_units) }} 件 · 金额为 {{ data.currency || '原币' }}</p><p v-else>正在读取所选周期数据，暂不显示上一周期明细。</p></div><el-button @click="exportRows" :disabled="loading || !data?.has_data || !rows.length">导出表格</el-button></div><div class="funnel-table-tools"><el-input v-model="q" placeholder="搜索商品、SKU 或 Ozon SKU" clearable/><span>共 {{ rows.length }} 个 SKU · 每页100个 · {{ data?.reported_count || 0 }} 个已返回漏斗数据（含历史 SKU）</span></div>
   <el-table :key="data ? funnelSelectionKey(params()) : 'loading'" :data="[{id:'total',title:data ? data.range.days+'天累计合计' : '正在读取所选周期',selected:data?.summary || {},past:data?.pastSummary || {},share:data?.has_data?100:null},...pageRows]" row-key="id" :max-height="700" v-loading="loading && !data">
    <el-table-column label="商品" min-width="290" fixed="left"><template #default="{row}"><div class="funnel-product"><ProductImage v-if="row.id!=='total'" :src="row.image_url || ''" fit="cover"/><div><strong>{{ row.title }}</strong><span v-if="row.id!=='total'">{{ row.vendorCode }} · Ozon {{ row.id }}</span><small v-if="row.funnel_reported===false" class="unreported-funnel">该周期未返回漏斗数据</small></div></div></template></el-table-column>
    <el-table-column v-for="m in metrics" :key="m.key" :label="m.label+(m.money?' · '+(data?.currency || ''):'')" :min-width="m.money?150:120" align="right"><template #default="{row}"><strong>{{ fmt(row.selected[m.key],m) }}</strong><small v-if="compare" class="funnel-delta" :class="{rise:row.selected[m.key]>row.past[m.key],fall:row.selected[m.key]<row.past[m.key]}">{{ delta(row.selected[m.key],row.past[m.key],m.percent) }}</small></template></el-table-column>
   </el-table><el-pagination v-model:current-page="page" :page-size="100" :total="rows.length" layout="prev,pager,next" hide-on-single-page class="funnel-pagination"/>
   <p class="funnel-note">按 Ozon 官方分析的下单日期汇总，金额为卢布下单金额，不是结算回款；每个 SKU 累计整个所选周期，对比前一个等长周期。完整商品目录保留展示，未返回的指标或商品不当作零值。曝光、浏览与加购受 Ozon 接口权限和订阅限制。可查询近90天内最多31天的周期；首次同步受平台频率限制，数据就绪后自动更新。</p>
  </section>
 </div>
</template>
<style scoped>
.funnel-filters>div{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.funnel-filters>div+div{margin-top:14px}.funnel-filters .el-date-editor{max-width:300px;flex-grow:0}.funnel-filters span{font-size:12px;color:#947fa2}.funnel-page>.el-alert{margin-bottom:15px}.funnel-source{font-size:10px;color:#a18dad;margin:8px 0 18px}.funnel-heading{display:flex;align-items:center;justify-content:space-between;gap:20px;margin-bottom:20px}.funnel-heading h3{margin:0}.funnel-heading p{font-size:11px;color:#9e8bab;margin:10px 0 0}.funnel-chart-layout{display:grid;grid-template-columns:220px minmax(0,1fr);gap:24px}.funnel-chart-layout nav{max-height:390px;overflow:auto}.funnel-chart-layout button{display:flex;align-items:center;flex-wrap:wrap;gap:8px;width:100%;border:0;background:transparent;padding:12px;text-align:left;border-radius:8px;color:#755c85;cursor:pointer}.funnel-chart-layout button.active{background:#f3ecff;color:#8b3df0}.funnel-chart-layout button strong{margin-left:auto}.funnel-chart-layout button small{font-size:10px;width:100%;color:#a28caf}.funnel-chart{height:355px}.funnel-graph p{font-size:12px;color:#aa93b9;text-align:center}.funnel-graph>small{display:block;text-align:center;color:#ae9aba;font-size:10px}.funnel-product{display:flex;gap:12px;align-items:center;padding:8px 0}.funnel-product .el-image{width:48px;height:64px;flex-shrink:0;background:#f8f4fc;border-radius:6px}.funnel-product strong{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:12px;color:#4c365d}.funnel-product span{display:block;font-size:10px;color:#9b7cb0;margin-top:6px}.funnel-delta{display:block;font-size:10px;color:#a291af;margin-top:6px}.funnel-delta.rise{color:#259e79}.funnel-delta.fall{color:#d67b83}.funnel-table-tools{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:18px}.funnel-table-tools .el-input{width:320px}.funnel-table-tools>span{font-size:10px;color:#a48daf}.funnel-pagination{margin-top:18px}.funnel-note{font-size:10px;line-height:1.9;color:#ac98b7;margin:20px 0 0}@media(max-width:900px){.funnel-chart-layout{grid-template-columns:170px minmax(0,1fr)}.funnel-heading{align-items:flex-start}.funnel-table-tools .el-input{width:250px}}
.unreported-funnel{display:block;font-size:10px;color:#ac93ba;margin-top:5px}</style>

