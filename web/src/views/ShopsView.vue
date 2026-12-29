<script setup>
import {remote} from '../team.js';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import AppIcon from '../components/AppIcon.vue';
import { shops, loadShops, saveShop, selectShop, activeId } from '../shops.js';

import {workspace} from '../workspace.js';
const filters = { all: '全部店铺', wb: 'WB', ozon: 'Ozon', yandex:'Yandex', issue: '需处理', paused:'已暂停' };
const processing=ref(null);
const filter = ref('all');
const search = ref('');
const refreshing = ref(false);
const stale = ref(false);
const busy = ref(false);
const visible = ref(false);
const editing = ref(null);
const form = ref({});
const error = ref('');
const changeKey = ref(false);
const platformName = key => key === 'wb' ? 'WB' : key==='yandex'?'Yandex Market':'Ozon';
const hasIssue = row => row.enabled && (!row.configured || row.issue || row.orderStatus?.lastError);
const matches = (row, key) => key === 'all' || row.platform === key || (key === 'issue' && hasIssue(row)) || (key==='paused'&&!row.enabled);
const rows = computed(() => {
  const q = search.value.trim().toLowerCase();
  return shops.value.filter(row => matches(row, filter.value)
    && [row.name, row.platform, row.clientId].some(v => String(v ?? '').toLowerCase().includes(q)));
});

function status(row) {
  if (!row.enabled) return '已暂停';
  if (row.issue) return '需处理';
  if (!row.configured) return '未配置';
  if(row.orderStatus?.lastError==='平台限流')return '平台限流';
  if (row.orderStatus?.lastError) return row.orderStatus.running?'正在重试':'同步异常';
  if (row.orderStatus?.running) return '订单同步中';
  if (!row.ready) return '启动中';
  return row.orderStatus?.lastSuccessAt ? '订单已同步' : '等待首次同步';
}
function syncTime(row) {
  const date = row.orderStatus?.lastSuccessAt;
  return date ? new Date(date).toLocaleString('zh-CN', { hour12: false }) : '暂无记录';
}

async function refresh() {
  if (busy.value || refreshing.value) return;
  refreshing.value = true;
  try { await loadShops(); stale.value = false; }
  catch { stale.value = true; }
  finally { refreshing.value = false; }
}
let timer;
onMounted(() => {
  refresh();
  timer = setInterval(() => { if (!document.hidden && !visible.value) refresh(); }, 15000);
});
onBeforeUnmount(() => clearInterval(timer));

function open(shop = null) {
  editing.value = shop;
  form.value = {
    platform: shop?.platform || (['wb','ozon','yandex'].includes(filter.value)?filter.value:workspace.value),
    name: shop?.name || '', clientId: shop?.clientId || '', secret: '',
  };
  changeKey.value = !!shop && !shop.configured;
  error.value = '';
  visible.value = true;
}
function clearKey() {
  form.value.secret = '';
  error.value = '';
}
function payload() {
  const shop = editing.value;
  const { platform, name, clientId, secret } = form.value;
  const normalized = name.trim().replace(/ +/g, ' ');
  if (!normalized || [...normalized].length > 64 || /[\x00-\x1f\x7f]/.test(name))
    throw new Error('请输入 1 至 64 个字符的店铺名称，去掉换行和制表符。');
  const data = shop ? {} : { platform };
  if (normalized !== shop?.name) data.name = normalized;
  if ((!shop || !shop.clientId) && platform === 'ozon') {
    const id = clientId.trim();
    if (!/^\d{1,32}$/.test(id) || /^0+$/.test(id)) throw new Error('Client-Id 应为 1 至 32 位正整数。');
    data.clientId = id;
  }
  if(!shop&&platform==='yandex'){
    data.campaign=clientId.trim();
    if(!/^[1-9]\d*$/.test(data.campaign))throw Error('请填写 Campaign ID');
  }
  if (!shop || changeKey.value) {
    const label = platform === 'wb' ? 'WB Token' : platformName(platform)+' API Key';
    if (!/^[!-~]{1,16384}$/.test(secret.trim())) throw new Error(`请填写有效的 ${label}，并去掉空格和换行。`);
    data[platform === 'wb' ? 'token' : 'apiKey'] = secret.trim();
  }
  return data;
}

async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const data = payload();
    if (Object.keys(data).length) {
      const result=await saveShop(editing.value?.id ?? null, data);
      stale.value = false;
      if(!editing.value){filter.value = 'all';search.value = ''}
      if(result.issue)ElMessage.warning(result.issue);
      else ElMessage.success(editing.value ? '已保存「'+result.name+'」的设置' : '已保存店铺，请查看首次订单同步结果');
    }
    visible.value = false;
    clearKey();
  } catch (e) {
    error.value = e.message || '保存失败，请检查本地服务后重试。';
  } finally { busy.value = false; }
}
async function toggle(shop) {
  if(busy.value)return;
  if (shop.enabled) {
    const next=shops.value.find(s=>s.id!==shop.id&&s.enabled&&s.platform===shop.platform);
    const change=shop.id!==activeId.value?'':next?'将切换至同平台的其他店铺。':'本平台将暂无启用的店铺。';
    const hold=shop.hasHolds?'还有未结订单，已占用的库存会保留，恢复同步后才会更新。':'';
    try {
      await ElMessageBox.confirm(`暂停「${shop.name}」的 ERP 同步？平台仍可接单，暂停期间新订单不会占用库存。历史数据和商品关联会保留。${hold}${change}`, '暂停店铺', {
        confirmButtonText: shop.hasHolds?'保留占用并暂停':'暂停同步', cancelButtonText: '取消', type: 'warning',
      });
    } catch { return; }
  }
  busy.value = true;
  processing.value=shop.id;
  const enabled = !shop.enabled;
  try {
    const saved=await saveShop(shop.id, { enabled,keepHolds:!!shop.hasHolds });
    stale.value = false;
    if(saved.issue)ElMessage.warning(saved.issue);
    else ElMessage.success(enabled ? '已恢复「'+shop.name+'」，请核对订单同步结果' : '已暂停「'+shop.name+'」的同步');
  } catch (e) { ElMessage.error(e.message || '操作失败，请刷新后重试。'); }
  finally { busy.value = false;processing.value=null; }
}
</script>

<template>
  <div class="page">
    <section class="panel">
      <div class="panel-title">
        <div>
          <h3>我的店铺</h3>
          <div class="muted">{{ remote ? "共享模式 · 店铺设置由主机管理员维护。" : "编辑名称或密钥。暂停仅停止 ERP 同步，平台仍可接单。" }}</div>
        </div>
        <el-button type="primary" :disabled="busy" v-if="!remote" @click="open()">
          <AppIcon name="plus" :size="16" />绑定店铺
        </el-button>
      </div>
      <div class="toolbar">
        <div class="filters" aria-label="店铺筛选">
          <button v-for="(label, key) in filters" :key="key" :aria-pressed="filter === key" @click="filter = key">
            {{ label }} <b>{{ shops.filter(s => matches(s, key)).length }}</b>
          </button>
        </div>
        <el-input v-model="search" class="search" clearable placeholder="搜索店铺名称或 Client-Id" aria-label="搜索店铺" />
        <el-button :loading="refreshing" :disabled="busy" @click="refresh">刷新</el-button>
      </div>
      <el-alert v-if="stale" type="warning" :closable="false" show-icon title="未能更新店铺列表，请检查本地服务后刷新。" />
      <ul v-if="rows.length" class="shop-list">
        <li v-for="shop in rows" :key="shop.id" :class="{paused:!shop.enabled}">
          <div class="shop-info">
            <div class="shop-name">
              <el-tag :class="'tag-' + shop.platform">{{ platformName(shop.platform) }}</el-tag>
              <strong>{{ shop.name }}</strong>
              <el-tag v-if="shop.id === activeId && shop.enabled" size="small" type="primary">当前店铺</el-tag>
              <el-tag v-if="shop.hasHolds" size="small" type="warning">有未结订单</el-tag>
            </div>
            <small>{{ shop.legacy ? '原有工作区' : '本机绑定' }}<template v-if="shop.clientId"> · {{shop.platform==='yandex'?'Campaign ID':'Client-Id'}} {{ shop.clientId }}</template></small>
          </div>
          <div class="sync-state" :class="{ warn: hasIssue(shop), ok: shop.enabled && shop.ready && shop.configured && shop.orderStatus?.lastSuccessAt }">
            <span>{{ status(shop) }}</span>
            <small v-if="!shop.enabled">已保留历史数据及关联，{{shop.hasHolds?'未结订单占用暂时保留':'恢复后继续同步'}}</small>
            <small v-else-if="shop.issue">{{ shop.issue }}</small>
            <small v-else-if="!shop.configured">点击「编辑」完善店铺凭证</small>
            <small v-else-if="shop.orderStatus?.lastError==='平台限流'">平台限制请求频率，系统会自动重试</small>
            <small v-else-if="hasIssue(shop)">请检查网络和订单读取权限，再核对店铺密钥。</small>
            <small v-else>上次成功同步 {{ syncTime(shop) }}</small>
          </div>
          <div class="actions">
            <el-button link type="primary" :disabled="busy" v-if="!remote" @click="open(shop)">编辑</el-button>
            <el-button link :type="shop.enabled?'default':'success'" :loading="processing===shop.id" :disabled="busy" v-if="!remote" @click="toggle(shop)">{{ shop.enabled ? '暂停' : '恢复' }}</el-button>
            <el-button size="small" :disabled="busy || !shop.enabled || !shop.ready || !shop.configured" @click="selectShop(shop)">进入店铺</el-button>
          </div>
        </li>
      </ul>
      <el-empty v-else-if="!refreshing && !stale" :image-size="64"
        :description="!search && filter === 'issue' ? '暂无异常店铺' : !search && filter==='paused'?'没有暂停的店铺':'未找到匹配的店铺'">
        <el-button @click="filter='all';search=''">查看全部店铺</el-button>
      </el-empty>
    </section>

    <el-dialog v-model="visible" :title="editing ? '编辑店铺' : '绑定店铺'" width="min(460px, 94vw)"
      destroy-on-close :close-on-click-modal="false" :show-close="!busy" :close-on-press-escape="!busy" @closed="clearKey">
      <el-form label-position="top" :disabled="busy" autocomplete="off" @submit.prevent="submit">
        <el-form-item label="平台">
          <el-radio-group v-if="!editing" v-model="form.platform" @change="clearKey">
            <el-radio-button value="wb">WB · Wildberries</el-radio-button>
            <el-radio-button value="ozon">Ozon</el-radio-button><el-radio-button value="yandex">Yandex Market</el-radio-button>
          </el-radio-group>
          <el-tag v-else :class="'tag-' + form.platform">{{ platformName(form.platform) }}</el-tag>
        </el-form-item>
        <el-form-item label="店铺名称">
          <el-input v-model="form.name" placeholder="例如 莫斯科一店" autocomplete="off" maxlength="64" show-word-limit clearable />
        </el-form-item>
        <template v-if="form.platform">
          <el-form-item v-if="form.platform==='yandex'" label="Campaign ID · 店铺编号"><el-input v-model="form.clientId" :disabled="!!editing" placeholder="填写 Yandex 店铺数字编号"/></el-form-item>
          <el-form-item v-if="form.platform === 'ozon'" label="Client-Id">
            <el-input v-model="form.clientId" :disabled="!!editing?.clientId" inputmode="numeric" placeholder="填写 Ozon 后台的数字编号" />
          </el-form-item>
          <el-checkbox v-if="editing?.configured" v-model="changeKey" @change="clearKey">更新这家店的密钥</el-checkbox>
          <p v-if="editing && !changeKey" class="hint">只改名称无需重填密钥。{{editing.enabled?'':'保存后仍保持暂停。'}}</p>
          <template v-if="!editing || changeKey">
            <el-form-item :label="form.platform === 'wb' ? 'WB Token' : platformName(form.platform)+' API Key'">
              <el-input v-model="form.secret" type="password" show-password clearable autocomplete="new-password" placeholder="粘贴该店铺的 API 密钥" />
            </el-form-item>
            <p v-if="form.platform==='yandex'" class="hint">请使用有店铺、订单、商品读取权限的 API-Key。系统会核对店铺编号并自动识别 Business ID，密钥由主机 Windows 用户加密保存。</p>
            <p v-else class="hint">WB 需要统计和分析读取权限，Ozon 需要 FBS、FBO 订单读取权限。搜索商品还需商品读取权限。密钥使用本机 Windows 账户加密保存。</p>
            <p v-if="editing" class="hint">更换店铺请另行绑定，以免混入原店铺的历史数据。</p>
          </template>
        </template>
        <p v-if="editing?.legacy && changeKey" class="hint">新密钥加密保存后优先使用，原配置文件保持不变。</p>
        <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
      </el-form>
      <template #footer>
        <el-button :disabled="busy" @click="visible = false">取消</el-button>
        <el-button type="primary" :loading="busy" :disabled="!!editing && !changeKey && form.name.trim()===editing.name" @click="submit">{{ editing ? '保存修改' : '保存并绑定' }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.filters, .actions, .shop-name { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }
.filters { margin-right: auto; gap: 3px; }
.filters button { font-size: 12px; color: #706881; background: transparent; border: 0; padding: 8px 10px; border-radius: 7px; }
.filters button[aria-pressed="true"], .filters button:hover { background: #f5eefe; color: var(--accent); }
.filters b { margin-left: 4px; font-variant-numeric: tabular-nums; }
.search { flex: 0 1 240px; min-width: 140px; }
.shop-list { margin: 0; padding: 0; list-style: none; }
.shop-list li { padding: 18px 4px; border-top: 1px solid var(--line); display: grid; gap: 18px; align-items: center; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) auto; }
.shop-list li:last-child { padding-bottom: 2px; }
.actions .el-button { margin:0;min-height:32px;padding-inline:10px; }
.actions .el-button.is-link:hover { background:#f5f0ff; border-radius:7px; }
.paused .sync-state span { color:#936117; }
.filters button {cursor:pointer}
@media(min-width:781px) and (max-width:1100px){.shop-list li{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.actions{grid-column:1/-1}}
.shop-info, .sync-state { overflow-wrap: anywhere; }
.shop-list small { display: block; color: var(--secondary); margin-top: 6px; font-size: 11px; line-height: 1.6; }
.sync-state span { color: var(--secondary); font-size: 12px; }
.sync-state span::before { content: ''; background: currentColor; display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-right: 7px; vertical-align: 2px; }
.sync-state.ok span { color: #11836a; }
.sync-state.warn span { color: #c24759; }
.hint { color: #706881; font-size: 12px; margin: 4px 0 12px; line-height: 1.75; }
@media (max-width: 780px) {
  .shop-list li { grid-template-columns: 1fr; gap: 12px; }
  .filters { flex-basis: 100%; }
  .search { flex: 1; }
}
</style>
