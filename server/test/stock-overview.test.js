import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { installWbCatalog, saveWbCatalog } from '../src/domain/wb-catalog.js';
import { stockOverview } from '../src/domain/stock-overview.js';

function fixture(){
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE stocks(platform,nm_id,sku,offer_id,name,brand,warehouse_type,warehouse,qty_available,updated_at);
    CREATE TABLE products(platform,external_id,title,brand,offer_id,image_url);
    CREATE TABLE kv(k PRIMARY KEY,v);
    INSERT INTO stocks VALUES('wb','101',NULL,NULL,NULL,NULL,'wb_warehouse','WB',0,'2026-10-31'),
      ('wb','101',NULL,NULL,NULL,NULL,'seller_warehouse','seller A',3,'2026-10-31'),
      ('wb','101',NULL,NULL,NULL,NULL,'seller_warehouse','seller B',5,'2026-10-31'),
      ('wb','102',NULL,NULL,NULL,NULL,'seller_warehouse','seller A',38,'2026-10-31'),
      ('wb','103',NULL,'unknown-product',NULL,NULL,'seller_warehouse','seller A',2,'2026-10-31'),
      ('ozon',NULL,'101','ozon-only',NULL,NULL,'warehouse','Ozon',70,'2026-10-31');
    INSERT INTO products VALUES('ozon','101','Ozon product','Ozon brand','ozon-only','https://example.com/ozon.jpg');`);
  installWbCatalog(db);
  saveWbCatalog(db,[{nmID:101,title:'WB parrot toy',vendorCode:'PARROT-A',photos:[{square:'https://basket-1.wbbasket.ru/toy.jpg'}],sizes:[{skus:['barcode-101']},{skus:['barcode-102']}]},
    {nmID:102,title:'Coffee grinder',vendorCode:'COFFEE'},
    {nmID:104,title:'Catalog-only product',vendorCode:'OTHER-SKU'}]);
  db.prepare('INSERT INTO wb_product_notes(nm_id,alias,updated_at) VALUES(?,?,?)').run('101','鹦鹉玩具','2026-10-31');
  return db;
}

test('WB stock gets product identity and photos without multiplying quantities for variants or warehouses',()=>{
  const db=fixture();try{
    const rows=stockOverview(db,{platform:'wb'});
    assert.equal(rows.length,4);
    const toy=rows.find(row=>row.pid==='101');
    assert.equal(toy.name,'WB parrot toy');assert.equal(toy.alias,'鹦鹉玩具');assert.equal(toy.offer_id,'PARROT-A');
    assert.equal(toy.image_url,'https://basket-1.wbbasket.ru/toy.jpg');
    assert.equal(toy.total_qty,8);assert.equal(toy.wb_warehouse_qty,0);assert.equal(toy.seller_warehouse_qty,8);
    assert.equal(toy.wb_warehouse_reported,true);
    assert.equal(rows.find(row=>row.pid==='102').wb_warehouse_reported,false);
    assert.equal(rows.find(row=>row.pid==='103').offer_id,'unknown-product');
  }finally{db.close();}
});

test('search matches joined titles, local aliases, vendor codes and barcodes before returning rows',()=>{
  const db=fixture();try{
    for(const q of ['鹦鹉','parrot-a','WB parrot','barcode-102','101']){
      assert.deepEqual(stockOverview(db,{platform:'wb',q}).map(row=>row.pid),['101']);
    }
    assert.equal(stockOverview(db,{platform:'wb',q:'missing'}).length,0);
    assert.equal(stockOverview(db,{platform:'wb',q:'coffee',lowOnly:'1'},10).length,0);
  }finally{db.close();}
});

test('matching WB and Ozon identifiers never share product metadata or stock',()=>{
  const db=fixture();try{
    const [ozon]=stockOverview(db,{platform:'ozon'});
    assert.equal(ozon.name,'Ozon product');assert.equal(ozon.offer_id,'ozon-only');assert.equal(ozon.alias,'');
    assert.equal(ozon.total_qty,70);assert.equal(ozon.image_url,'https://example.com/ozon.jpg');
    assert.equal(stockOverview(db,{platform:'wb'}).reduce((sum,row)=>sum+row.total_qty,0),48);
  }finally{db.close();}
});

test('all active WB products remain visible when inventory is absent, with unknown quantities instead of zero',()=>{
  const db=fixture();try{
    const rows=stockOverview(db,{platform:'wb'});
    const unknown=rows.find(row=>row.pid==='104');
    assert.equal(unknown.offer_id,'OTHER-SKU');assert.equal(unknown.stock_reported,false);
    assert.equal(unknown.total_qty,null);assert.equal(unknown.wb_warehouse_qty,null);assert.equal(unknown.seller_warehouse_qty,null);
    assert.equal(unknown.wb_warehouse_reported,false);assert.equal(unknown.seller_warehouse_reported,false);
    assert.equal(stockOverview(db,{platform:'wb',q:'OTHER-SKU'}).length,1);
    assert.equal(stockOverview(db,{platform:'wb',lowOnly:'1'},10).some(row=>row.pid==='104'),false);
    assert.equal(stockOverview(db,{platform:'ozon'}).length,1);
    db.prepare("UPDATE wb_catalog SET active=0 WHERE nm_id='104'").run();
    assert.equal(stockOverview(db,{platform:'wb'}).some(row=>row.pid==='104'),false);
  }finally{db.close();}
});
