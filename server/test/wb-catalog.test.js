import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {collectWbCards,installWbCatalog,saveWbCatalog,catalogRow,filterCatalog,safePhoto} from '../src/domain/wb-catalog.js';
const card=(id,extra={})=>({nmID:id,title:'商品'+id,vendorCode:'ART-'+id,updatedAt:'2026-10-31T00:00:00Z',sizes:[{chrtID:id*10,skus:['barcode-'+id]}],...extra});
test('catalog pagination carries both cursor fields and never commits an incomplete response',async()=>{
  let calls=0;
  const cards=await collectWbCards(async body=>{calls++;if(calls===1)return {cards:Array.from({length:100},(_,i)=>card(i+1)),cursor:{total:100,updatedAt:'2026-10-30T00:00:00Z',nmID:100}};
    assert.deepEqual(body.settings.cursor,{limit:100,updatedAt:'2026-10-30T00:00:00Z',nmID:100});return {cards:[card(101)],cursor:{total:1}};});
  assert.equal(cards.length,101);
  await assert.rejects(collectWbCards(async()=>({cards:[card(1)],cursor:{total:2}})),/不完整/);
  await assert.rejects(collectWbCards(async()=>({cards:[card(1),card(1)],cursor:{total:2}})),/重复/);
});
test('catalog refresh archives missing cards, retains local notes and old prices on a price failure, and rolls back on write failure',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE kv(k TEXT PRIMARY KEY,v TEXT); CREATE TABLE products(platform TEXT,title TEXT); INSERT INTO products VALUES(\'ozon\',\'untouched\')');
    installWbCatalog(db);
    saveWbCatalog(db,[card(1),card(2)],[{nmID:1,sizes:[{discountedPrice:10}],currencyIsoCode4217:'RUB'}]);
    db.prepare("INSERT INTO wb_product_notes(nm_id,alias,note,cost_amount,cost_currency,updated_at) VALUES('1','中文名称','备注',0,'CNY','now')").run();
    saveWbCatalog(db,[card(1,{title:'New title'})],null);
    assert.equal(db.prepare('SELECT active FROM wb_catalog WHERE nm_id=2').get().active,0);
    assert.equal(db.prepare('SELECT alias FROM wb_product_notes').get().alias,'中文名称');
    assert.equal(JSON.parse(db.prepare('SELECT price_json FROM wb_catalog WHERE nm_id=1').get().price_json).sizes[0].discountedPrice,10);
    const before=db.prepare('SELECT * FROM wb_catalog').all();
    db.exec("CREATE TRIGGER reject_catalog BEFORE INSERT ON wb_catalog WHEN NEW.nm_id='3' BEGIN SELECT RAISE(ABORT,'failed write'); END");
    assert.throws(()=>saveWbCatalog(db,[card(3)]));
    assert.deepEqual(db.prepare('SELECT * FROM wb_catalog').all(),before);
    assert.equal(db.prepare('SELECT title FROM products').get().title,'untouched');
  }finally{db.close();}
});
test('product records distinguish unknown stock and price from zero, and search includes aliases and barcodes',()=>{
  const record={nm_id:'1',active:1,card_json:JSON.stringify(card(1)),price_json:JSON.stringify({sizes:[{discountedPrice:null}]}),alias:'鹦鹉玩具'};
  const unknown=catalogRow(record);
  assert.equal(unknown.price_min,null);assert.equal(unknown.stock_reported,false);
  const known=catalogRow({...record,price_json:JSON.stringify({sizes:[{discountedPrice:0}],currencyIsoCode4217:'RUB'})},{rows:1,wb_qty:0,seller_qty:3},{qty:5});
  assert.equal(known.price_min,0);assert.equal(known.sold_30d,5);
  assert.equal(filterCatalog([known],{q:'鹦鹉'}).length,1);
  assert.equal(filterCatalog([known],{q:'barcode-1'}).length,1);
  assert.equal(filterCatalog([unknown,known],{stock:'unreported'}).length,1);
  assert.equal(filterCatalog([unknown,known],{stock:'low'},10).length,1);
  assert.equal(safePhoto('https://basket-48.wbbasket.ru/test.webp'),'https://basket-48.wbbasket.ru/test.webp');
  assert.equal(safePhoto('javascript:alert(1)'),null);
});
