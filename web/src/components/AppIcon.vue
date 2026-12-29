<script setup>
defineProps({ name: { type: String, default: 'grid' }, size: { type: [Number, String], default: 18 } });
const paths = {
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4',
  box: 'm12 3 9 5-9 5-9-5 9-5Z M3 8v10l9 5 9-5V8 M12 13v10 M7.5 5.5l9 5',
  tag: 'M20 13 11 22 2 13V3h10l8 8a1.4 1.4 0 0 1 0 2Z M7 8h.01',
  orders: 'M6 3h12v19l-3-2-3 2-3-2-3 2V3Z M9 7h6 M9 11h6 M9 15h4',
  columns: 'M3 4h18v16H3z M9 4v16 M15 4v16 M3 9h18',
  return: 'M8 4 3 9l5 5 M3 9h12a6 6 0 0 1 0 12h-4',
  warehouse: 'm3 9 9-6 9 6v12H3V9Z M7 21V11h10v10 M7 15h10 M7 18h10',
  truck: 'M3 5h11v12H3z M14 9h4l3 4v4h-7 M7 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4 M17 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
  clipboard: 'M9 4H5v18h14V4h-4 M9 2h6v5H9z M8 12h8 M8 16h5',
  chart: 'M3 3v18h19 M7 16l5-6 4 3 5-8',
  wallet: 'M21 8H4a2 2 0 0 1 0-4h14v4 M3 6v14h18V8 M16 12h5v5h-5z',
  exchange: 'M3 7h17 M16 3l4 4-4 4 M21 17H4 M8 13l-4 4 4 4',
  sync: 'M20 8a8 8 0 0 0-14-3L3 8 M3 3v5h5 M4 16a8 8 0 0 0 14 3l3-3 M16 16h5v5',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3Z',
  chevron: 'm9 5 7 7-7 7',
  collapse: 'M3 4h18v16H3z M8 4v16 M16 9l-3 3 3 3',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  calendar: 'M3 5h18v16H3z M7 2v6 M17 2v6 M3 10h18 M7 14h2 M12 14h2 M7 17h2',
  arrow: 'M5 12h14 M14 7l5 5-5 5',
  check: 'm5 12 4 4L19 6',
  plus: 'M12 5v14 M5 12h14',
  info: 'M12 11v6 M12 7h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  warning: 'm12 3 10 18H2L12 3Z M12 9v5 M12 17h.01',
};
</script>
<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="paths[name] || paths.grid" /></svg>
</template>
