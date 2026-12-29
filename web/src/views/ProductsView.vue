<script setup>
import {workspace} from '../workspace.js';
import WbProductsView from './WbProductsView.vue';
import OzonProductsView from './OzonProductsView.vue';
</script>
<template><WbProductsView v-if="workspace==='wb'"/><OzonProductsView v-else/></template>
