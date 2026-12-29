import test from 'node:test';
import assert from 'node:assert/strict';
import {orderProductResolver} from '../src/domain/order-products.js';

test('live WB orders resolve by nmID, show merchant SKU separately from barcode and use catalog photos',()=>{
 const resolve=orderProductResolver([{nm_id:'1453783195',alias:'鹦鹉架 A208',card:{vendorCode:'PARROTTOY-A208',title:'Russian title',photos:[{square:'https://basket-1.wbbasket.ru/photo.jpg'}]}}]);
 const raw={nmId:1453783195,chrtId:2173005052,sku:'2055052539402',quantity:1,price:2879};
 const result=resolve([raw],'wb')[0];
 assert.equal(result.display_sku,'PARROTTOY-A208');assert.equal(result.platform_code,'1453783195');
 assert.equal(result.name,'鹦鹉架 A208');assert.equal(result.barcode,'2055052539402');assert.equal(result.price,2879);
 assert.equal(result.image_url,'https://basket-1.wbbasket.ru/photo.jpg');assert.equal(raw.display_sku,undefined);
 const missing=resolve([{nmId:'999',sku:'barcode',quantity:2}],'wb')[0];
 assert.equal(missing.platform_code,'999');assert.equal(missing.display_sku,'');assert.equal(missing.name,'');
 assert.equal(missing.image_url,null);assert.equal(missing.quantity,2);
 assert.deepEqual(resolve(null,'wb'),[]);
 const ozon=resolve([{sku:'1453783195',offer_id:'OZON-ONLY',name:'Ozon product'}],'ozon')[0];
 assert.equal(ozon.display_sku,'OZON-ONLY');assert.equal(ozon.name,'Ozon product');assert.equal(ozon.image_url,null);
});

test('prefer available WB portrait sizes, skip invalid URLs and isolate Ozon photos by SKU',()=>{
 const portrait='https://basket-46.wbbasket.ru/vol1/part2/3/images/c246x328/1.webp';
 const square=portrait.replace('c246x328','square');
 const oz='https://ir-21.ozonstatic.cn/s3/product.jpg';
 const resolve=orderProductResolver([
   {nm_id:'11',card:{photos:[{square,c246x328:portrait}]}},
   {nm_id:'12',card:{photos:[{c246x328:'javascript:bad()',square}]}},
   {nm_id:'13',card:{photos:[{}, {big:portrait}]}},
 ],[{sku:'11',image_url:oz,name:'Ozon',offer_id:'item'}]);
 assert.deepEqual(resolve([11,12,13,14].map(nmId=>({nmId})),'wb').map(p=>p.image_url),[portrait,square,portrait,null]);
 const items=resolve([{sku:11},{sku:12}],'ozon');
 assert.equal(items[0].image_url,oz);
 assert.equal(items[0].display_sku,'item');
 assert.equal(items[1].image_url,null);
});
