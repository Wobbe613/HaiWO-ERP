<script setup>
import {remote,notice,refreshKey,updateView} from './team.js';
import { ymScope, activeId, currentShop, platformShops, selectShop, loadShops,shops,shopLoadError } from './shops.js';
import { warnings as allWarnings, pending, refreshInventory, inventoryError } from './inventory.js';
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useWsStore } from './stores/ws.js';
import AppIcon from './components/AppIcon.vue';
import { workspace, workspaceLabel, workspacePath } from './workspace.js';
const warnings=computed(()=>allWarnings.value.filter(r=>r.onHand||r.reserved));
const pagePath = computed(() => '/' + route.path.split('/').slice(2).join('/'));
const router = useRouter();
const platforms = [
  {id:'wb', name:'WB', mark:'WB'},
  {id:'ozon', name:'Ozon', mark:'OZ'},
  {id:'yandex', name:'Yandex', mark:'YM'}
];
function otherPath(key) {
  const page = pagePath.value;
  const mapped = key==='yandex' && page==='/analytics/sales' ? '/analysis'
    : key!=='yandex' && page==='/analysis' ? '/analytics/sales' : page;
  const root = '/'+key;
  if (mapped==='/') return root;
  const target=router.resolve(root+mapped);
  return target.matched.length && !target.matched.at(-1).redirect ? target.path : root;
}
const route = useRoute();
const ws = useWsStore();
const globalPage = computed(()=>['/shops','/stocks'].includes(pagePath.value));
const shopTitle=computed(()=>workspace.value==='yandex'?(platformShops.value.find(s=>s.id===ymScope.value)?.name||'Yandex 全部店铺'):currentShop.value?.name||workspaceLabel.value);
const switchShop = id => selectShop(platformShops.value.find(s=>s.id===id),true);
let timer;
onMounted(()=>{
  const refresh=()=>{if(!document.hidden){refreshInventory();loadShops().catch(()=>{});}};
  refresh(); timer=setInterval(refresh,30000);
});
onBeforeUnmount(()=>clearInterval(timer));
const collapsed = ref(false);
try { collapsed.value = localStorage.getItem('erp:sidebar-collapsed') === 'true'; } catch { /* Optional preference. */ }
watch(collapsed, value => { try { localStorage.setItem('erp:sidebar-collapsed', String(value)); } catch { /* Optional preference. */ } });
const groups = computed(() => workspace.value==='yandex'?[{label:'工作台',items:[{path:'/',label:'经营看板',icon:'grid'}]},
 {label:'商品与订单',items:[{path:'/products',label:'商品中心',icon:'box'},{path:'/orders',label:'订单管理',icon:'orders'},{path:'/promotions',label:'促销活动',icon:'tag'}]},
 {label:'库存与采购',items:[{path:'/snapshots',label:'平台仓库存',icon:'sync'},{path:'/stocks',label:'FBS 自管仓',icon:'warehouse'},{path:'/replenishment',label:'补货建议',icon:'truck'},{path:'/purchase-orders',label:'采购管理',icon:'clipboard'}]},
 {label:'财务与分析',items:[{path:'/analysis',label:'销售分析',icon:'chart'},{path:'/analytics/profit',label:'财务分析',icon:'wallet'},{path:'/finance',label:'财务明细',icon:'wallet'},{path:'/reconciliation',label:'数据对账与汇率',icon:'exchange'}]},
 {label:'系统管理',items:[{path:'/sync',label:'数据同步',icon:'sync'},{path:'/shops',label:'店铺管理',icon:'grid'},{path:'/settings',label:'系统设置',icon:'settings'}]}]:[
  { label: '工作台', items: [
    { path: '/', label: '经营看板', icon: 'grid', desc: '订单、销售与库存，一处掌握经营动态' },
  ] },
  { label: '商品与订单', items: [
    { path: '/products', label: '商品中心', icon: 'box', desc: '统一管理平台商品与 SKU 主数据' },
    { path: '/orders', label: '订单管理', icon: 'orders', desc: '查看本店订单，跟进每一笔履约' },
    { path: '/promotions', label: '促销活动', icon: 'tag', desc: '同步当前平台后台价格，对照活动价格门槛与参与状态' },
  ] },
  { label: '库存与采购', items: [
    { path: '/snapshots', label: workspace.value==='wb'?'FBW 平台仓':'FBO 历史库存', icon:'sync', desc:workspace.value==='wb'?'自动同步本店 WB 平台仓库存，单独核对可售量和低库存商品':'仅供查看原有 Ozon 平台仓记录' },
    { path: '/stocks', label: 'FBS 自管仓', icon: 'warehouse', desc: '各店共用海外仓，实物数量按仓录入。可用数量 = 实物数量 − 订单占用' },
    { path: '/replenishment', label: '补货建议', icon: 'truck', desc: workspace.value==='wb'?'依据本店 FBW 订单和平台可售库存估算，不含 FBS 自管仓':'依据单店 FBO 订单和历史平台库存估算，不含 FBS 自管仓' },
    { path: '/purchase-orders', label: '采购管理', icon: 'clipboard', desc: '按 SKU 记录采购、金额、发货进度与物流包装信息' },
  ] },
  { label: '财务与分析', items: [
    { path: '/analytics/sales', label: '销售分析', icon: 'chart', desc: '查看销售漏斗、商品转化表现与前后周期对比' },
    { path: '/analytics/profit', label: workspace.value === 'wb' ? '财务分析' : '利润核算', icon: 'wallet', desc: workspace.value === 'wb' ? '按月核对财务账单、成本与净利润' : '结合成本与费用查看估算利润' },
    { path: '/finance', label: '财务明细', icon: 'wallet', desc: '查看本店的财务明细与来源说明' },
    { path: '/reconciliation', label: '数据对账与汇率', icon: 'exchange', desc: '核对数据覆盖、原币金额与参考汇率' },
  ] },
  { label: '系统管理', items: [
    { path: '/sync', label: '数据同步', icon: 'sync', desc: '查看平台采集状态与最近执行记录' },
    { path: '/shops', label:'店铺管理', icon:'grid', desc:'绑定 WB、Ozon 和 Yandex 店铺，查看各店订单同步状态' },
    { path: '/settings', label: '系统设置', icon: 'settings', desc: '管理运营参数与平台接入能力' },
  ] },
]);
const current = computed(() => groups.value.flatMap(group => group.items).find(item => item.path === pagePath.value));
watch(() => [pagePath.value, workspace.value], () => { document.title = `${workspaceLabel.value} · ${current.value?.label || '经营工作台'} · Haiwo ERP`; }, { immediate: true });
</script>
<template>
  <div class="app-shell" :class="{ 'sidebar-collapsed': collapsed }">
    <aside class="app-aside" aria-label="主导航">
      <router-link :to="workspacePath('/')" class="brand-block" title="Haiwo 跨境经营 ERP">
        <div class="brand-mark">H<i></i></div>
        <div class="brand-copy"><strong>Haiwo <em>ERP</em></strong><small>跨境店铺经营工作台</small></div>
      </router-link>
      <nav class="workspace-switch" aria-label="平台工作区">
        <router-link v-for="p in platforms" :key="p.id" :to="otherPath(p.id)"
          :title="p.name+' 工作区'" :aria-label="p.name+' 工作区'"
          :class="[p.id,{active:workspace===p.id}]">
          <b>{{p.mark}}</b><span>{{p.name}} 工作区</span>
        </router-link>
      </nav>
      <nav class="side-nav">
        <section v-for="group in groups" :key="group.label" class="nav-group">
          <div class="nav-label">{{ group.label }}</div>
          <router-link v-for="item in group.items.filter(item => !item.platform || item.platform === workspace)" :key="item.path" :to="workspacePath(item.path)" class="nav-item"
            :class="{ 'is-active': pagePath === item.path }" :aria-current="pagePath === item.path ? 'page' : undefined" :title="item.label">
            <AppIcon :name="item.icon" /><span>{{ item.label }}<b v-if="item.path==='/stocks' && warnings.length" class="stock-count" title="有实物或占用的分仓预警">{{warnings.length}}</b></span><AppIcon v-if="pagePath === item.path" name="chevron" class="nav-chevron" :size="14" />
          </router-link>
        </section>
      </nav>
      <div class="aside-footer">
        <div class="workspace-mark">H</div><div class="workspace-copy"><strong>当前平台工作区</strong><small>{{ workspaceLabel }}</small></div>
        <button class="icon-button collapse-button" :aria-label="collapsed ? '展开导航' : '收起导航'" :title="collapsed ? '展开导航' : '收起导航'" @click="collapsed = !collapsed"><AppIcon name="collapse" /></button>
      </div>
    </aside>
    <div class="app-content">
      <header class="app-header">
        <div class="breadcrumb"><span>{{ globalPage?'全部店铺':workspaceLabel }}</span><AppIcon name="chevron" :size="13" /><strong>{{ current?.label || route.meta.title }}</strong></div>
        <div class="header-meta"><form v-if="remote" method="post" action="/office/logout"><button style="color:var(--accent);border:0;background:none;cursor:pointer">退出共享</button></form><span class="connection-state" :class="{ offline: !ws.connected }"><i></i>{{ ws.connected ? '本地服务已连接' : '正在重新连接' }}</span><span class="header-divider"></span><router-link v-if="warnings.length || pending.length || inventoryError" class="stock-link" title="预警数不含零实物且无占用的记录" :to="workspacePath('/stocks')">{{inventoryError ? "库存待刷新" : pending.length ? "FBS 待办 "+pending.length : "FBS 预警 "+warnings.length}}</router-link>
<el-select v-if="!globalPage&&workspace==='yandex'" v-model="ymScope" class="shop-select" style="width:200px" filterable><el-option value="all" :label="'全部店铺 · '+platformShops.length"/><el-option v-for="s in platformShops" :key="s.id" :label="s.name" :value="s.id"/></el-select>
<el-select v-else-if="!globalPage" class="shop-select" style="width:180px" filterable :model-value="currentShop?.id" placeholder="选择店铺" @change="switchShop"><el-option v-for="s in platformShops" :key="s.id" :label="s.name" :value="s.id"/></el-select>
<router-link class="shop-manage" :to="workspacePath('/shops')">店铺管理</router-link></div>
      </header>
      <main class="app-main" id="main-content"><el-alert v-if="notice" :closable="false" type="warning"><span>{{notice}}</span><el-button link type="primary" @click="updateView">立即刷新</el-button></el-alert>
        <div class="page-heading"><div><div class="eyebrow">{{ pagePath === '/' ? '经营概览 / OVERVIEW' : 'Haiwo 工作空间' }}</div><h1>{{ globalPage ? (pagePath==='/stocks'?'多店共享':'全部店铺') : shopTitle }} · {{ current?.label || route.meta.title }}</h1><p>{{ current?.desc }}</p></div><router-link v-if="workspace!=='yandex' && pagePath !== '/sync' && !globalPage" :to="workspacePath('/sync')" class="heading-link"><AppIcon name="sync" :size="15" />同步管理<AppIcon name="chevron" :size="13" /></router-link></div>
        <el-alert v-if="workspace==='ozon' && ['/products','/replenishment'].includes(pagePath)" title="Ozon 平台仓为历史快照。FBS 可用量以自管仓为准。" type="warning" :closable="false" style="margin-bottom:14px"/>
        <router-view v-if="globalPage || currentShop?.enabled || workspace==='yandex'" :key="globalPage ? pagePath : activeId+refreshKey" />
        <section v-else-if="shops.length || shopLoadError" class="panel">
          <el-empty :description="shopLoadError?'店铺列表暂时无法加载':'这个平台的店铺均已暂停'">
            <el-button type="primary" @click="$router.push(workspacePath('/shops'))">前往店铺管理</el-button>
          </el-empty>
        </section>
        <el-skeleton v-else animated :rows="5"/>
        <footer class="page-footer"><span>Haiwo ERP · 让经营有据可依</span><span>{{ globalPage ? (pagePath==='/stocks'?'多店共享':'全部店铺') : shopTitle }}</span></footer>
      </main>
    </div>
  </div>
</template>
<style scoped>.stock-count,.stock-link{color:#bc4627;background:#fff2e7;border-radius:12px;font-size:12px;padding:3px 8px;margin-left:6px}.shop-manage{color:var(--accent);white-space:nowrap}.stock-link{white-space:nowrap}@media(max-width:760px){.connection-state,.header-divider,.breadcrumb,.stock-link{display:none}.header-meta{width:100%;justify-content:space-between}}</style>
