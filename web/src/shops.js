import { ref, computed } from 'vue';
import { workspace } from './workspace.js';

export const ymScope=ref('all');
try {
  ymScope.value=sessionStorage.getItem('ym:enter')||'all';
  sessionStorage.removeItem('ym:enter');
} catch {}
export const shops = ref([]);
export const shopLoadError=ref(false);
function initial() {
  const result = { wb: 'wb', ozon: 'ozon', yandex:null };
  try {
    for (const platform of Object.keys(result))
      result[platform] = sessionStorage.getItem('erp:shop:' + platform) || result[platform];
  } catch {}
  return result;
}
const selected = ref(initial());
export const activeId = computed(() => selected.value[workspace.value]);
export const currentShop = computed(() => shops.value.find(s => s.id === activeId.value));
export const platformShops = computed(() => shops.value.filter(s => s.platform === workspace.value && s.enabled));
let sequence = 0;
export async function central(path, options={}) {
  const response = await fetch('/api/' + path, {
    cache: 'no-store', headers: {'Content-Type':'application/json'}, ...options
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || '服务暂时不可用，请刷新后重试');
  return data;
}
export async function loadShops() {
  const seq = ++sequence;
  let result;
  try{result=await central('shops')}
  catch(e){if(seq===sequence)shopLoadError.value=true;throw e}
  if (seq !== sequence) return;
  shopLoadError.value=false;
  shops.value = result.shops;
  if(!result.shops.some(s=>s.platform==='yandex'&&s.enabled&&s.id===ymScope.value)) ymScope.value='all';
  for (const p of ['wb','ozon','yandex']) {
    if (!shops.value.some(s => s.id === selected.value[p] && s.platform === p && s.enabled)) {
      const options=shops.value.filter(s=>s.platform===p&&s.enabled);
      const next=options.find(s=>s.configured&&s.ready&&!s.issue) || options.find(s=>s.configured) || options[0];
      selected.value[p]=next?.id||null;
      try {
        if(next) sessionStorage.setItem('erp:shop:'+p,next.id);
        else sessionStorage.removeItem('erp:shop:'+p);
      } catch {}
    }
  }
}
export async function saveShop(id, body) {
  const result = await central(id ? 'shops/' + encodeURIComponent(id) : 'shops', {
    method: id ? 'PATCH' : 'POST', body: JSON.stringify(body)
  });
  await loadShops();
  return result;
}
export function selectShop(shop, keepPage=false) {
  if (!shop?.enabled) return;
  if(shop.platform==='yandex')try{sessionStorage.setItem('ym:enter',shop.id)}catch{}
  try { sessionStorage.setItem('erp:shop:' + shop.platform, shop.id); } catch {}
  // Keep current requests bound to the original shop until navigation completes.
  // Reset outstanding requests, editing state and websocket on a shop switch.
  location.assign(keepPage && workspace.value === shop.platform ? location.pathname : '/' + shop.platform);
}

