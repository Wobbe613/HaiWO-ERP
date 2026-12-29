import {client,notifyEdit,remote} from '../team.js';
import {activeId,loadShops} from '../shops.js';
import {refreshInventory} from '../inventory.js';
import { defineStore } from 'pinia';
import { ref } from 'vue';

export const useWsStore = defineStore('ws', () => {
  const connected = ref(false);
  const fbwTick = ref(0);
  const changeTick = ref(0);   // data_changed 计数，页面监听它刷新
  const lastSync = ref(null);  // 最近一次 sync 事件
  const lastEventAt = ref(null);
  let ws = null;
  let retryTimer = null;

  function wsUrl() {
    // dev 模式走 3100；生产同源
    if (location.port === '5173') return 'ws://127.0.0.1:3100';
    return (location.protocol==='https:'?'wss://':'ws://')+location.host;
  }

  function connect() {
    try { ws && ws.close(); } catch { /* ignore */ }
    ws = new WebSocket(wsUrl());
    ws.onopen = () => { connected.value = true; refreshInventory(); loadShops().catch(()=>{}); };
    ws.onclose = () => {
      connected.value = false;
      retryTimer = setTimeout(connect, 4000);
    };
    ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.scope === 'inventory') { refreshInventory(); return; }
        if (msg.type === 'shops' || /:(orders|postings)$/.test(msg.job || '')) loadShops().catch(()=>{});
        const source = msg.shopId || msg.platform || msg.job?.split(':')[0];
        if (source && source !== activeId.value && source !== 'rates') return;
        if(msg.job==='wb:stocks') fbwTick.value++;
        if(msg.type==='office-edit'){if(msg.client!==client)notifyEdit();return;}
        lastEventAt.value = new Date().toISOString();
        if (msg.type === 'data_changed') changeTick.value++;
        if (msg.type === 'sync') lastSync.value = msg;
      } catch { /* ignore */ }
    };
  }

  connect();

  return { connected, fbwTick, changeTick, lastSync, lastEventAt };
});
