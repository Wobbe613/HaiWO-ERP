<script setup>
import { computed, reactive, watch } from 'vue';
import { shops, central, activeId } from '../shops.js';
import AppIcon from './AppIcon.vue';

const props = defineProps({ modelValue: { type: Array, default: () => [] } });
const emit = defineEmits(['update:modelValue']);
const available = computed(() => shops.value.filter(s => s.enabled && s.configured));
const shopFor = id => shops.value.find(s => s.id === id);
const idLabel = id => shopFor(id)?.platform==='yandex'?'Yandex 商家 SKU':shopFor(id)?.platform === 'ozon' ? 'Ozon SKU' : 'WB chrtId';
const label = s => (s.platform === 'wb' ? 'WB' : s.platform==='yandex'?'Yandex':'Ozon') + ' · ' + s.name;
const detail = row => [row.name, row.code, row.size].filter(Boolean).join(' · ');
const state = reactive([]);
const known = reactive(new Map());
const key = (shopId, sku) => JSON.stringify([shopId, sku]);
const nameFor = link => known.get(key(link.shopId, link.sku));
const duplicate = (i, id, sku) => !!sku && props.modelValue.some((link, n) =>
  n !== i && link.shopId === id && link.sku === sku);

function update(i, shopId, sku = '') {
  emit('update:modelValue', props.modelValue.map((link, n) => i === n ? { shopId, sku } : link));
}
function add() {
  emit('update:modelValue', [...props.modelValue, { shopId: available.value.some(s=>s.id===activeId.value) ? activeId.value : '', sku: '' }]);
}
function remove(i) {
  state.splice(i, 1);
  emit('update:modelValue', props.modelValue.filter((_, n) => i !== n));
}
async function search(i, shopId, q = '') {
  const row = state[i];
  if (!row || row.shopId !== shopId || !shopId) return;
  const seq = ++row.seq;
  row.loading = true;
  row.failed = false;
  row.results = [];
  try {
    const data = await central('shops/' + encodeURIComponent(shopId) + '/catalog?q=' + encodeURIComponent(q.trim()));
    if (row.seq !== seq || state[i] !== row) return;
    row.results = data.rows;
    for (const item of data.rows) known.set(key(shopId, item.sku), detail(item));
  } catch {
    if (row.seq === seq) row.failed = true;
  } finally {
    if (row.seq === seq) row.loading = false;
  }
}
watch(() => props.modelValue.map(link => [link.shopId, link.sku]), links => {
  state.length = links.length;
  links.forEach(([shopId, sku], i) => {
    if (state[i] && state[i].shopId === shopId) return;
    state[i] = { shopId, manual: false, loading: false, failed: false, results: [], seq: 0 };
    if (shopId && sku && !known.has(key(shopId, sku))) search(i, shopId, sku);
  });
}, { immediate: true });
</script>

<template>
  <div class="links-editor">
    <p v-if="!available.length">可以先录入本地库存。需要关联商品时，请先在店铺管理中绑定并启用店铺。</p>
    <p v-else>同一件货可关联多个店铺和规格，留空则仅管理本地库存。</p>
    <div v-for="(link, i) in modelValue" :key="i + ':' + link.shopId" class="mapping">
      <el-select :model-value="link.shopId" filterable placeholder="选择店铺" aria-label="选择店铺"
        @change="id => update(i, id)">
        <el-option v-if="link.shopId && !available.some(s => s.id === link.shopId)" disabled
          :value="link.shopId" :label="(shopFor(link.shopId)?.name || '原店铺') + '（不可用）'" />
        <el-option v-for="s in available" :key="s.id" :value="s.id" :label="label(s)" />
      </el-select>
      <el-input v-if="state[i].manual" :model-value="link.sku" :placeholder="'输入 ' + idLabel(link.shopId)"
        :aria-label="idLabel(link.shopId)" :inputmode="shopFor(link.shopId)?.platform==='yandex'?'text':'numeric'" clearable
        @update:model-value="v => update(i, link.shopId, v.trim())" />
      <el-select v-else :model-value="link.sku" :disabled="!link.shopId" filterable remote clearable
        :loading="state[i].loading" :remote-method="q => search(i, link.shopId, q)"
        :no-data-text="state[i].failed ? '目录暂不可用，请手输 ID' : '暂无匹配商品，可手输 ID'"
        placeholder="搜索商品名、货号或 ID" aria-label="搜索店铺商品"
        @visible-change="open => open && search(i, link.shopId)" @change="v => update(i, link.shopId, v || '')">
        <el-option v-for="item in state[i].results" :key="item.sku" :value="item.sku" :label="item.sku"
          :disabled="duplicate(i, link.shopId, item.sku)">
          <span class="sku-result" :title="detail(item)">{{ item.sku }} · {{ detail(item) }}</span>
        </el-option>
      </el-select>
      <el-button link type="primary" :disabled="!link.shopId" @click="state[i].manual = !state[i].manual">
        {{ state[i].manual ? '搜索' : '手输 ID' }}
      </el-button>
      <el-button link type="danger" aria-label="移除关联" @click="remove(i)">移除</el-button>
      <small v-if="shopFor(link.shopId)?.platform!=='yandex' && link.sku && !/^\d+$/.test(link.sku)" class="warn">请填写数字 {{ idLabel(link.shopId) }}</small>
      <small v-else-if="duplicate(i, link.shopId, link.sku)" class="warn">同一家店的同一规格只能关联一次。</small>
      <small v-else-if="nameFor(link)">{{ nameFor(link) }}</small>
      <small v-else-if="state[i].failed">商品目录暂不可用，可手输 {{ idLabel(link.shopId) }}。</small>
    </div>
    <el-button v-if="available.length" link type="primary" @click="add">
      <AppIcon name="plus" :size="14" />添加店铺商品
    </el-button>
  </div>
</template>

<style scoped>
.links-editor { width: 100%; min-width: 0; }
p, small { font-size: 12px; color: var(--secondary); line-height: 1.6; margin: 0; overflow-wrap: anywhere; }
.mapping { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto auto; gap: 5px 8px; align-items: center; margin: 10px 0; }
.mapping .el-button { margin: 0; }
.sku-result { display: block; max-width: min(480px, 68vw); overflow: hidden; text-overflow: ellipsis; }
small { grid-column: 1 / -1; }
.warn { color: var(--el-color-danger); }
@media (max-width: 560px) {
  .mapping { grid-template-columns: minmax(0, 1fr) auto auto; }
  .mapping > :first-child { grid-column: 1 / -1; }
}
</style>
