<script setup>
import ProductImage from '../components/ProductImage.vue';
import {fbsAvailable} from '../inventory.js';
import {activeId} from '../shops.js';
const fbs=row=>row.variant_count===row.variant_ids?.length ? fbsAvailable(activeId.value,row.variant_ids) : null;
import { ref, onMounted, onBeforeUnmount, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';
import { csvCell } from '../utils/dashboard.js';
import { useWsStore } from '../stores/ws.js';
import AppIcon from '../components/AppIcon.vue';
const ws=useWsStore(),data=ref(null),loading=ref(false),error=ref(''),syncing=ref(false),exporting=ref(false);
const filters=ref({q:'',category:'',brand:'',stock:'',sort:'updated',page:1,pageSize:100});
const drawer=ref(false),detail=ref(null),detailLoading=ref(false),detailError=ref(''),saving=ref(false);
const form=ref({alias:'',cost_amount:null,cost_currency:'CNY',note:''});
let controller,detailController,timer,disposed=false;
const fmt=value=>value==null?'—':Number(value).toLocaleString('zh-CN',{maximumFractionDigits:2});
const time=value=>value?new Date(value).toLocaleString('zh-CN',{hour12:false}):'尚未同步';
const price=row=>row.price_min==null?'暂无价格':`${row.currency || ''} ${fmt(row.price_min)}${row.price_max!==row.price_min?'–'+fmt(row.price_max):''}`;
async function load(){
  controller?.abort();const request=new AbortController();controller=request;loading.value=true;error.value='';
  try{const result=await api.wbProducts(filters.value,{signal:request.signal});if(!disposed&&!request.signal.aborted)data.value=result;}
  catch(e){if(!disposed&&!request.signal.aborted)error.value=e.message;}
  finally{if(controller===request)loading.value=false;}
}
function search(){filters.value.page=1;load();}
function reset(){filters.value={q:'',category:'',brand:'',stock:'',sort:'updated',page:1,pageSize:100};load();}
async function sync(){syncing.value=true;try{const result=await api.runJob('wb:products');ElMessage.success(result.skipped?'WB 商品正在同步，请稍候刷新':'WB 商品卡片已同步');await load();}catch(e){ElMessage.error(e.message);}finally{syncing.value=false;}}
async function open(row){
  drawer.value=true;detail.value=null;detailError.value='';detailLoading.value=true;detailController?.abort();const request=new AbortController();detailController=request;
  try{const result=await api.wbProductDetail(row.nm_id,{signal:request.signal});if(disposed||request.signal.aborted)return;detail.value=result;form.value={alias:result.alias,cost_amount:result.cost_amount,cost_currency:result.cost_currency,note:result.note};}
  catch(e){if(!request.signal.aborted)detailError.value=e.message;}finally{if(detailController===request)detailLoading.value=false;}
}
async function save(){saving.value=true;try{await api.saveWbProductLocal(detail.value.nm_id,form.value);ElMessage.success('本地资料已保存');Object.assign(detail.value,form.value);await load();}catch(e){ElMessage.error(e.message);}finally{saving.value=false;}}
async function copy(text){try{await navigator.clipboard.writeText(String(text));ElMessage.success('已复制');}catch{ElMessage.info('可直接选中编号复制');}}
async function exportRows(){
  exporting.value=true;
  try{const result=await api.wbProducts({...filters.value,export:1});
    const lines=[['WB编码','商家货号','本地别名','WB标题','品牌','类目','FBW可售','FBS共享可用','FBW库存记录状态','近30天成交件数','最近商家价下限','最近商家价上限','价格币种','本地成本','成本币种','本地备注'],...result.rows.map(r=>[r.nm_id,r.vendor_code,r.alias,r.title,r.brand,r.category,r.stock_reported?r.wb_qty:null,fbs(r),r.stock_reported?'已返回库存记录':'未返回库存记录',r.sold_30d,r.price_min,r.price_max,r.currency,r.cost_amount,r.cost_currency,r.note])];
    const url=URL.createObjectURL(new Blob(['\uFEFF'+lines.map(row=>row.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8;'}));
    const a=document.createElement('a');a.href=url;a.download=`Haiwo_WB商品_${new Date().toISOString().slice(0,10)}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(e){ElMessage.error(e.message);}finally{exporting.value=false;}
}
watch(()=>ws.changeTick,()=>{clearTimeout(timer);timer=setTimeout(load,1000);});
onMounted(load);
onBeforeUnmount(()=>{disposed=true;controller?.abort();detailController?.abort();clearTimeout(timer);});
</script>

<template>
  <div class="page wb-products">
    <div class="catalog-intro"><div><strong>WB 商品档案</strong><p>图片、标题与规格来自 WB 商品卡片；库存按仓库分别显示。</p></div><div class="catalog-actions"><el-button @click="load" :loading="loading">刷新列表</el-button><el-button @click="exportRows" :loading="exporting" :disabled="!data?.total || loading"><AppIcon name="download" :size="14"/>导出筛选结果</el-button><el-button type="primary" @click="sync" :loading="syncing"><AppIcon name="sync" :size="14"/>同步 WB 商品</el-button></div></div>
    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon/>
    <el-alert v-else-if="!data?.coverage && !loading" title="还没有成功同步 WB 商品目录，请点击右上角“同步 WB 商品”。" type="info" :closable="false" show-icon/>
    <el-alert v-if="data?.price_error" :title="'商品卡片已保留，价格暂未更新：'+data.price_error" type="warning" :closable="false" show-icon/>
    <section class="panel catalog-list">
      <div class="catalog-filters">
        <el-input v-model="filters.q" placeholder="搜索标题、别名、商家货号、nmID 或条码" clearable @keyup.enter="search" @clear="search" class="catalog-search"/>
        <el-select v-model="filters.category" placeholder="全部类目" clearable @change="search"><el-option v-for="category in data?.facets?.categories || []" :key="category" :value="category" :label="category"/></el-select>
        <el-select v-model="filters.brand" placeholder="全部品牌" clearable :disabled="!data?.facets?.brands?.length" @change="search"><el-option v-for="brand in data?.facets?.brands || []" :key="brand" :value="brand" :label="brand"/></el-select>
        <el-select v-model="filters.stock" placeholder="FBW 库存状态" clearable @change="search"><el-option label="FBW 有库存" value="available"/><el-option label="低库存记录" value="low"/><el-option label="未返回库存记录" value="unreported"/></el-select>
        <el-button type="primary" @click="search">查询</el-button><el-button @click="reset">重置</el-button>
      </div>
      <div class="catalog-table-head"><span>共 {{ data?.total || 0 }} 个筛选结果</span><el-select v-model="filters.sort" @change="search" aria-label="商品排序"><el-option value="updated" label="最近更新优先"/><el-option value="stock_desc" label="FBW 库存从高到低"/><el-option value="sold_desc" label="近30天成交从高到低"/></el-select></div>
      <el-table :data="data?.rows || []" v-loading="loading" row-key="nm_id" :max-height="650" empty-text="没有匹配的 WB 商品，可调整筛选或同步商品目录" @row-click="open">
        <el-table-column label="商品 / 商家货号" min-width="320"><template #default="{row}"><div class="catalog-product"><ProductImage :src="row.image_url || ''" fit="cover" class="catalog-thumb"><template #error><div class="photo-empty"><AppIcon name="box" :size="22"/></div></template></ProductImage><div class="catalog-product-copy"><strong>{{ row.alias || row.title }}</strong><p v-if="row.alias">{{ row.title }}</p><div><span class="vendor-code">{{ row.vendor_code || '暂无商家货号' }}</span><button class="copy-id" @click.stop="copy(row.nm_id)" :title="'复制 WB 编码 '+row.nm_id">WB {{ row.nm_id }}</button></div><small>{{ row.category || '未返回类目' }} · {{ row.variant_count }} 个规格</small></div></div></template></el-table-column>
        <el-table-column label="FBW 可售" width="95" align="right"><template #default="{row}"><strong>{{ row.stock_reported ? fmt(row.wb_qty) : '—' }}</strong></template></el-table-column>
        <el-table-column label="FBS 共享" width="110" align="right"><template #default="{row}"><strong>{{ fmt(fbs(row)) }}</strong><div class="cell-note" v-if="fbs(row)==null">待核对关联</div></template></el-table-column>
        <el-table-column label="近30天成交" width="105" align="right"><template #default="{row}">{{ fmt(row.sold_30d) }} 件</template></el-table-column>
        <el-table-column label="最近同步商家价" width="160" align="right"><template #default="{row}"><strong>{{ price(row) }}</strong><div class="cell-note">{{ row.price_at ? time(row.price_at) : '等待价格同步' }}</div></template></el-table-column>
        <el-table-column label="操作" width="90" fixed="right"><template #default="{row}"><el-button link type="primary" @click.stop="open(row)">查看详情</el-button></template></el-table-column>
      </el-table>
      <div class="catalog-pagination"><span>每页 100 个商品 · 商品同步：{{ time(data?.coverage?.completedAt) }}<br/>库存同步：{{ time(data?.stock_sync) }}</span><el-pagination v-model:current-page="filters.page" :page-size="100" :total="data?.total || 0" layout="total,prev,pager,next" @current-change="load"/></div>
      <p class="catalog-footnote">FBW 从平台读取。FBS 来自自管仓，同一实物在本商品内只计一次，规格未全部关联时显示“—”。不同店铺的 FBS 数量不可相加。成交件数来自近 30 个自然日已采集成交记录，不含取消与退货。商品卡片已同步不代表已审核或正在销售。</p>
    </section>

    <el-drawer v-model="drawer" title="WB 商品详情" size="min(900px, 96vw)" destroy-on-close>
      <div v-loading="detailLoading" class="product-detail"><el-alert v-if="detailError" :title="detailError" type="error" :closable="false"/>
        <template v-if="detail"><div class="detail-hero"><ProductImage :src="detail.image_url || ''" class="detail-cover" fit="contain"><template #error>暂无图片</template></ProductImage><div><el-tag class="tag-wb">WB 商品卡片</el-tag><h2>{{ detail.alias || detail.title }}</h2><p>{{ detail.title }}</p><div class="detail-identifiers"><span>{{ detail.vendor_code }}</span><button @click="copy(detail.nm_id)">WB {{ detail.nm_id }} · 复制</button></div><p class="muted">{{ detail.brand || '未返回品牌' }} · {{ detail.category }}</p><strong>{{ price(detail) }}</strong><p class="muted">价格同步：{{ time(detail.price_at) }}</p></div></div>
          <el-tabs><el-tab-pane label="库存与规格"><el-alert title="上表显示 FBW 平台仓。下方各规格的 FBS 可用量来自本地共享库存。" type="info" :closable="false"/><el-table :data="detail.warehouses" empty-text="本次库存快照未返回该商品"><el-table-column label="仓库类型" width="130"><template #default="{row}">FBW 平台仓</template></el-table-column><el-table-column prop="warehouse" label="仓库" min-width="200"/><el-table-column prop="qty_available" label="FBW 可售" width="130"/><el-table-column label="更新时间" min-width="160"><template #default="{row}">{{ time(row.updated_at) }}</template></el-table-column></el-table><h3>规格与条码</h3><el-table :data="detail.variants"><el-table-column prop="chrtID" label="规格编码"/><el-table-column label="FBS 共享"><template #default="{row}">{{fmt(fbsAvailable(activeId,[row.chrtID??row.chrtId]))}}</template></el-table-column><el-table-column prop="techSize" label="商家尺码"/><el-table-column prop="wbSize" label="WB 尺码"/><el-table-column label="条码" min-width="180"><template #default="{row}">{{ row.skus?.join(' / ') || '未返回' }}</template></el-table-column><el-table-column label="商家折后价"><template #default="{row}">{{ row.pricing?.discountedPrice==null?'—':(detail.currency || '')+' '+fmt(row.pricing.discountedPrice) }}</template></el-table-column></el-table></el-tab-pane>
          <el-tab-pane label="图片与资料"><div class="photo-gallery"><ProductImage v-for="(photo,index) in detail.photos" :key="photo" :src="photo" fit="contain" :preview-src-list="detail.photos" :initial-index="index" preview-teleported/></div><h3>商品说明</h3><p class="product-description">{{ detail.description || '未返回商品说明' }}</p><h3>包装尺寸与重量</h3><p>{{ detail.dimensions.length ?? '—' }} × {{ detail.dimensions.width ?? '—' }} × {{ detail.dimensions.height ?? '—' }} cm · {{ detail.dimensions.weightBrutto ?? '—' }} kg</p><el-table :data="detail.characteristics"><el-table-column prop="name" label="属性"/><el-table-column label="值"><template #default="{row}">{{ Array.isArray(row.value)?row.value.join('、'):row.value }}</template></el-table-column></el-table></el-tab-pane>
          <el-tab-pane label="本地资料"><el-alert title="以下资料仅保存在 Haiwo，不修改 WB 商品卡片。本地成本暂不自动计入利润核算。" type="info" :closable="false"/><el-form label-position="top" class="local-product-form"><el-form-item label="本地商品别名"><el-input v-model="form.alias" maxlength="100" show-word-limit placeholder="例如：鹦鹉玩具 A208，便于中文搜索"/></el-form-item><el-form-item label="本地采购成本"><div class="cost-edit"><el-input-number v-model="form.cost_amount" :min="0" :max="1000000000" :precision="2" :value-on-clear="null" placeholder="未设置"/><el-select v-model="form.cost_currency"><el-option label="人民币 CNY" value="CNY"/><el-option label="卢布 RUB" value="RUB"/></el-select></div></el-form-item><el-form-item label="备注"><el-input v-model="form.note" type="textarea" :rows="5" maxlength="2000" show-word-limit/></el-form-item><el-button type="primary" :loading="saving" @click="save">保存本地资料</el-button></el-form></el-tab-pane></el-tabs>
        </template>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.catalog-intro{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:20px}.catalog-intro strong{font-size:16px}.catalog-intro p{font-size:11px;color:#948ba2;margin:8px 0 0}.catalog-actions{display:flex;gap:8px;flex-wrap:wrap}.catalog-actions .el-button+.el-button{margin-left:0}.catalog-actions svg{margin-right:5px}
.catalog-filters{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px}.catalog-filters .catalog-search{width:310px}.catalog-filters .el-select{width:150px}.catalog-table-head{display:flex;justify-content:space-between;align-items:center;margin:18px 0;color:#998ca6;font-size:11px}.catalog-table-head .el-select{width:190px}.catalog-product{display:flex;gap:14px;align-items:center;padding:4px 0;cursor:pointer}.catalog-thumb{width:60px;height:78px;border:1px solid #eeebf5;border-radius:8px;flex-shrink:0;background:#faf8fe}.photo-empty{height:100%;display:grid;place-items:center;color:#c3b5d7}.catalog-product-copy{min-width:0}.catalog-product-copy strong{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:#3d304c;font-size:12px;font-weight:600}.catalog-product-copy p{font-size:10px;color:#9c91a7;margin:3px 0;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}.catalog-product-copy small{display:block;color:#a59bb0;font-size:10px;margin-top:4px}.vendor-code{font-size:10px;color:#8c48d7;font-weight:600}.copy-id{font-size:10px;color:#a092ac;background:none;border:0;padding:0 0 0 8px;user-select:text}.cell-note{font-size:9px;color:#ac9db8;margin-top:5px}.catalog-pagination{display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;margin-top:22px}.catalog-pagination>span{font-size:10px;color:#a497af;line-height:1.8}.catalog-footnote{font-size:10px;color:#ab9bb8;line-height:1.8;margin:18px 0 0}.wb-products>.el-alert{margin-bottom:14px}
.detail-hero{display:flex;gap:24px;align-items:flex-start;margin-bottom:20px}.detail-cover{width:130px;height:170px;flex-shrink:0;border:1px solid #ece7f3;border-radius:10px}.detail-hero h2{font-size:18px;line-height:1.6;margin:10px 0}.detail-hero p{font-size:11px;color:#92869e;line-height:1.8}.detail-identifiers{display:flex;gap:16px;align-items:center;font-size:12px;color:#8b3df0;flex-wrap:wrap}.detail-identifiers button{border:0;background:#f4ecff;color:#8752b4;border-radius:5px;padding:5px 8px}.product-detail h3{margin:24px 0 14px;font-size:14px}.photo-gallery{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:20px}.photo-gallery .el-image{height:150px;background:#faf8fc;border-radius:8px;border:1px solid #eee8f4}.product-description{white-space:pre-wrap;line-height:1.9;font-size:12px;color:#85758f}.local-product-form{margin-top:24px}.cost-edit{display:flex;gap:12px}.cost-edit .el-select{width:160px}
@media(max-width:1000px){.catalog-intro{align-items:flex-start;flex-direction:column}.catalog-filters .catalog-search{width:100%}.catalog-pagination .el-pagination{max-width:100%;overflow:auto}.photo-gallery{grid-template-columns:repeat(2,1fr)}}
</style>
