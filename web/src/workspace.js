import { ref, computed } from 'vue';
export const workspace = ref('wb');
export const workspaceLabel = computed(() => workspace.value === 'wb' ? 'WB · Wildberries' : workspace.value==='yandex'?'Yandex Market':'Ozon');
export const workspacePath = path => `/${workspace.value}${path === '/' ? '' : path}`;
