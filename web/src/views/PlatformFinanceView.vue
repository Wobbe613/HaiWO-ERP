<script setup>
import { workspace } from '../workspace.js';
import FinanceView from './FinanceView.vue';
import OzonFinanceView from './OzonFinanceView.vue';
</script>
<template><FinanceView v-if="workspace === 'wb'" /><OzonFinanceView v-else /></template>
