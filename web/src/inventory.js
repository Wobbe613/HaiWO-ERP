import {ref,computed} from 'vue';
import {central} from './shops.js';
import {ElNotification} from 'element-plus';

export const inventory = ref([]);
export const holds = ref([]);
export const warehouses=ref([]);
export const pending=ref([]);
export const routes=ref([]);
export const warehouseName=id=>warehouses.value.find(w=>w.id===id)?.name || '海外仓';
export const binRows=items=>items.flatMap(item=>item.bins.map(bin=>({
  ...item,...bin,name:item.name,warehouse:warehouseName(bin.warehouseId),key:item.id+':'+bin.warehouseId
})));
export const inventoryError = ref('');
export const ordersMin = ref(null);
export const loaded = ref(false);

// Shared physical units must be counted once even if several variants use them.
const linkedItems = computed(()=>{
  const index = new Map();
  for (const item of inventory.value)
    for (const link of item.links) index.set(link.shopId + ':' + link.sku,item);
  return index;
});
export function fbsAvailable(shopId, ids) {
  if (!loaded.value || inventoryError.value || !ids?.length) return null;
  const matched = new Set(ids.map(id=>linkedItems.value.get(shopId+':'+id)));
  if (matched.has(undefined)) return null;
  return [...matched].reduce((sum,item)=>sum+item.available,0);
}
export const isLow = row => row.available <= row.threshold;
export const warnings = computed(()=>binRows(inventory.value).filter(isLow));
export const totalAvailable = computed(()=>inventory.value.reduce((sum,item)=>sum+item.available,0));
let seq = 0;
export async function refreshInventory() {
  const id = ++seq;
  try {
    const data=await central('inventory');
    if(id!==seq)return;
    const prior = new Map(binRows(inventory.value).map(row=>[row.key,row]));
    holds.value=data.holds||[];
    warehouses.value=data.warehouses;
    const previous=new Set(pending.value.map(r=>r.id+':'+r.warehouseId));
    const added=data.pending.filter(r=>!previous.has(r.id+':'+r.warehouseId));
    if(loaded.value && added.length) ElNotification({title:'FBS 新待办 · '+added.length+' 项',type:'warning',duration:9000,
      message:added.some(r=>r.warehouseId==null)?'有订单尚未扣库存，请在 FBS 自管仓审核发货仓。':'请在收到可售退货后，到 FBS 自管仓验收。'});
    pending.value=data.pending;
    routes.value=data.routes;
    const fresh = binRows(data.rows).filter(r=>{
      const last=prior.get(r.key);
      return isLow(r) && (!last || !isLow(last) || (last.available>0 && r.available<=0));
    });
    if(loaded.value && fresh.length) {
      ElNotification({title:'FBS 库存预警 · '+fresh.length+' 项',type:'warning',duration:8500,
        message:fresh.slice(0,3).map(item=>item.warehouse+' · '+item.sku+' 可用 '+item.available+' 件').join('，')});
    }
    inventory.value=data.rows;
    ordersMin.value=data.ordersMin;
    loaded.value=true;
    inventoryError.value='';
  } catch(e) {
    if(id===seq) inventoryError.value='库存数据暂时无法刷新，请检查本地服务';
  }
}

