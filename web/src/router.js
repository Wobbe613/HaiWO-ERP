import { createRouter, createWebHistory, RouterView } from 'vue-router';
import { workspace } from './workspace.js';

export const router = createRouter({
  history: createWebHistory(),
  routes: [{path:'/:workspace(yandex)',component:RouterView,children:[
    {path:'',component:()=>import('./views/YandexView.vue'),meta:{title:'经营看板'}},
    ...['promotions','snapshots','replenishment','purchase-orders','analytics/profit','finance','reconciliation','sync','settings'].map(path=>({path,component:()=>import('./views/YandexView.vue'),meta:{title:'Yandex Market'}})),
    {path:'analysis',component:()=>import('./views/YandexView.vue'),meta:{title:'销售分析'}},
    {path:'orders',component:()=>import('./views/YandexView.vue'),meta:{title:'订单管理'}},
    {path:'products',component:()=>import('./views/YandexView.vue'),meta:{title:'商品中心'}},
    {path:'shops',component:()=>import('./views/ShopsView.vue'),meta:{title:'店铺管理'}},
    {path:'stocks',component:()=>import('./views/InventoryView.vue'),meta:{title:'FBS 自管仓'}}
  ]},{ path: '/:workspace(wb|ozon)', component: RouterView, children: [
    { path: '', name: 'dashboard', component: () => import('./views/DashboardView.vue'), meta: { title: '实时经营大盘' } },
    { path: 'orders', name: 'orders', component: () => import('./views/OrdersView.vue'), meta: { title: '订单管理' } },
    { path: 'orders/kanban', name: 'order-kanban', component: () => import('./views/OrderKanbanView.vue'), meta: { title: '履约看板' } },
    { path: 'returns', name: 'returns', component: () => import('./views/ReturnsView.vue'), meta: { title: '退货与售后' } },
    { path: 'promotions', name: 'promotions', component: () => import('./views/PromotionsView.vue'), meta: { title: '促销活动' } },
    { path: 'products', name: 'products', component: () => import('./views/ProductsView.vue'), meta: { title: '商品中心' } },
    { path: 'prices', name: 'prices', component: () => import('./views/PricesView.vue'), meta: { title: '价格与折扣' } },
    { path: 'shops', name: 'shops', component: () => import('./views/ShopsView.vue'), meta: { title: '店铺管理' } },
    { path: 'stocks', name: 'stocks', component: () => import('./views/InventoryView.vue'), meta: { title: 'FBS 自管仓' } },
    { path: 'snapshots', name: 'snapshots', component: () => import('./views/StocksView.vue'), meta: { title: '平台仓库存' } },
    { path: 'replenishment', name: 'replenishment', component: () => import('./views/ReplenishmentView.vue'), meta: { title: '补货建议' } },
    { path: 'purchase-orders', name: 'purchase-orders', component: () => import('./views/PurchaseOrdersView.vue'), meta: { title: '采购单' } },
    { path: 'analytics/sales', name: 'sales-analytics', component: () => import('./views/SalesAnalyticsView.vue'), meta: { title: '销售分析' } },
    { path: 'analytics/profit', name: 'profit', component: () => import('./views/MonthlyFinanceView.vue'), meta: { title: '财务分析' } },
    { path: 'finance', name: 'finance', component: () => import('./views/PlatformFinanceView.vue'), meta: { title: 'WB 财务明细' } },
    { path: 'alerts', name: 'alerts', component: () => import('./views/AlertsView.vue'), meta: { title: '待办与异常' } },
    { path: 'reconciliation', name: 'reconciliation', component: () => import('./views/ReconciliationView.vue'), meta: { title: '数据对账与汇率' } },
    { path: 'sync', name: 'sync', component: () => import('./views/SyncView.vue'), meta: { title: '采集与接口健康' } },
    { path: 'settings', name: 'settings', component: () => import('./views/SettingsView.vue'), meta: { title: '店铺与系统设置' } },
  ] }, { path: '/:legacy(.*)*', redirect: to => '/wb' + (to.path === '/' ? '' : to.path) }],
});
router.beforeEach(to => { workspace.value = ['ozon','yandex'].includes(to.params.workspace)?to.params.workspace:'wb'; });
