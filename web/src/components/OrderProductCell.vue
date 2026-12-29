<script setup>
import ProductImage from '../components/ProductImage.vue';
defineProps({products:{type:Array,default:()=>[]},platform:String});
</script>
<template>
 <div class="order-products" @click.stop>
  <div v-for="(product,index) in products" :key="index" class="order-product">
   <ProductImage v-if="product.image_url" :src="product.image_url" fit="cover" class="order-photo" :preview-src-list="[product.image_url]" preview-teleported><template #error><span class="photo-empty">暂无图片</span></template></ProductImage>
   <span v-else class="order-photo photo-empty">暂无图片</span>
   <div class="product-info">
    <strong class="product-title" :title="product.name">{{ product.name || '商品资料待同步' }}</strong>
    <div class="product-sku">SKU：{{ product.display_sku || '未返回商家货号' }}</div>
    <div>{{ platform==='wb'?'WB 编码':'Ozon SKU' }}：{{ product.platform_code || '未返回' }}</div>
    <div class="product-extra">{{ product.size?'规格：'+product.size+' · ':'' }}数量：{{ product.quantity ?? 1 }} 件</div>
   </div>
  </div>
  <span v-if="!products.length" class="product-extra">未返回商品明细</span>
 </div>
</template>
<style scoped>
.order-product{display:flex;align-items:center;gap:12px;padding:10px 0}.order-product+.order-product{border-top:1px solid #eee8f4}.order-photo{width:52px;height:68px;flex-shrink:0;border:1px solid #eee8f4;border-radius:6px;background:#faf8fd}.photo-empty{display:grid;place-items:center;color:#b1a4bd;font-size:10px}.product-info{min-width:0;line-height:1.8;font-size:11px;color:#8c7d9b;user-select:text}.product-title{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:#30243f;line-height:1.5;margin-bottom:5px;font-size:12px}.product-sku{color:#8b3df0;overflow-wrap:anywhere}.product-extra{font-size:10px;color:#a699b0}
</style>
