import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { replaceWbStockSnapshot } from '../src/domain/wb-stock-snapshot.js';

function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE stocks(platform TEXT,nm_id TEXT,offer_id TEXT,name TEXT,brand TEXT,subject TEXT,qty_full INTEGER,qty_available INTEGER, warehouse_type TEXT DEFAULT 'wb_warehouse');
    INSERT INTO stocks(platform,nm_id,offer_id,name,brand,subject,qty_full,qty_available) VALUES('wb','old',NULL,'Old',NULL,NULL,4430,4430),('wb','kept',NULL,'Known','Brand',NULL,400,400),('ozon','oz',NULL,'Ozon',NULL,NULL,50,50)`);
  const write = row => db.prepare('INSERT INTO stocks(platform,nm_id,offer_id,name,brand,subject,qty_full,qty_available) VALUES(?,?,?,?,?,?,?,?)').run(row.platform,row.nm_id,row.offer_id,row.name,row.brand,row.subject,row.qty_full,row.qty_available);
  return {db,write};
}
const stock = qty => ({platform:'wb',warehouse_type:'wb_warehouse',nm_id:'kept',qty_full:qty,qty_available:qty});
test('a complete snapshot removes vanished stock, retains metadata, never accumulates, and leaves Ozon unchanged', () => {
  const {db,write}=setup();
  try {
    const ozon=db.prepare("SELECT * FROM stocks WHERE platform='ozon'").all();
    replaceWbStockSnapshot(db,[stock(348)],write);
    replaceWbStockSnapshot(db,[stock(348)],write);
    assert.equal(db.prepare("SELECT SUM(qty_available) qty FROM stocks WHERE platform='wb'").get().qty,348);
    assert.equal(db.prepare("SELECT count(*) n FROM stocks WHERE platform='wb'").get().n,1);
    assert.equal(db.prepare("SELECT name FROM stocks WHERE platform='wb'").get().name,'Known');
    assert.deepEqual(db.prepare("SELECT * FROM stocks WHERE platform='ozon'").all(),ozon);
    replaceWbStockSnapshot(db,[],write);
    assert.equal(db.prepare("SELECT count(*) n FROM stocks WHERE platform='wb'").get().n,0);
  } finally {db.close();}
});
test('invalid data and database failures retain every last successful stock row', () => {
  const {db,write}=setup();
  try {
    const before=db.prepare('SELECT * FROM stocks').all();
    assert.throws(()=>replaceWbStockSnapshot(db,[{...stock(2),platform:'ozon'}],write));
    assert.throws(()=>replaceWbStockSnapshot(db,[stock(-1)],write));
    assert.throws(()=>replaceWbStockSnapshot(db,[stock(2),stock(3)],row=>{if(row.qty_available===3) throw new Error('write failed');write(row);}));
    assert.deepEqual(db.prepare('SELECT * FROM stocks').all(),before);
  } finally {db.close();}
});
