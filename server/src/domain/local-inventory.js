// The warehouse ledger never reads marketplace stock snapshots. A link identifies
// a sellable variant in one shop, and several links may draw on the same item.
function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function text(value, label, max = 120, optional = false) {
  if (optional && value == null) return '';
  if (typeof value !== 'string') fail(label + '格式有误');
  const s = value.trim();
  if ((!s && !optional) || s.length > max || /[\u0000-\u001f]/.test(s)) fail(label + '格式有误');
  return s;
}

function key(value, label) {
  if (Number.isSafeInteger(value) && value > 0) return String(value);
  return text(value, label);
}

function units(value, label, min = 0) {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  if (!Number.isSafeInteger(value) || value < min || value > 1e9) {
    fail(label + '须为 ' + min + ' 至 10 亿之间的整数');
  }
  return value;
}

function validate(body) {
  if (!body || typeof body !== 'object') fail('请填写商品资料');
  const { auto = false, links = [] } = body;
  if (typeof auto !== 'boolean' || !Array.isArray(links)) fail('请检查订单占用设置和关联店铺');
  const seen = new Set();
  const mappings = links.map(link => {
    const shopId = key(link?.shopId, '店铺编号');
    const sku = key(link?.sku, '平台 SKU');
    const id = JSON.stringify([shopId, sku]);
    if (seen.has(id)) fail('同一店铺的 SKU 不能重复关联');
    seen.add(id);
    return { shopId, sku };
  });
  if (auto && !mappings.length) fail('开启自动占用前，请先关联店铺 SKU');
  return { sku: key(body.sku, '本地 SKU'), name: text(body.name, '商品名称', 200),
    threshold: units(body.threshold ?? 10, '预警值'), auto, links: mappings };
}

function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}[T ]\d\d:\d\d/.test(value)) return NaN;
  // The statistics feed uses Moscow wall time when it omits the offset.
  return Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(value) ? value : value + '+03:00');
}

function orderState(order) {
  const status = String(order.status || '').trim().toLowerCase();
  if (/^(awaiting|pending|requested).*cancel|cancel.*(pending|requested|approval|in_progress|rejected)/.test(status)) return 'held';
  if (/^(returned|return|returndefective|return_completed|returned_to_seller)$/.test(status)) return 'returned';
  if (/return/.test(status)) return 'held';
  if (order.canceled_at || /cancel|reject|refus|not_accepted/.test(status)) return 'cancelled';
  if (order.delivered_at || /^(sold|delivered|completed|buyout|sale|processed)$/.test(status)) return 'fulfilled';
  return 'held';
}

// Aggregate repeated Ozon lines before reconciling. Never substitute a WB card
// number for chrtId: different sizes on one card may have different balances.
function lineQuantities(order, platform) {
  let lines;
  try { lines = JSON.parse(order.products_json); } catch { return null; }
  if (!Array.isArray(lines) || !lines.length) return null;
  const qty = new Map();
  for (const line of lines) {
    const value = platform === 'wb' ? line?.chrtId ?? line?.chrtID : line?.sku;
    if (typeof value !== 'string' && !Number.isSafeInteger(value)) continue;
    const sku = String(value).trim();
    const amount = line.quantity ?? line.qty ?? (platform === 'wb' ? 1 : undefined);
    if (!sku || !/^\d+$/.test(String(amount)) || !Number.isSafeInteger(Number(amount))
      || Number(amount) <= 0 || Number(amount) > 1e9) return null;
    qty.set(sku, (qty.get(sku) || 0) + Number(amount));
    if (qty.get(sku) > 1e9) return null;
  }
  return qty;
}

export function createInventory(db) {
  db.exec('SAVEPOINT inventory_schema');
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS local_inventory (
        id INTEGER PRIMARY KEY, sku TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
        onHand INTEGER NOT NULL, reserved INTEGER NOT NULL DEFAULT 0 CHECK(reserved>=0),
        threshold INTEGER NOT NULL, auto INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1, updatedAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS local_inventory_archive (
        itemId INTEGER PRIMARY KEY REFERENCES local_inventory(id), archivedAt TEXT NOT NULL, reason TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS local_inventory_links (
        shopId TEXT NOT NULL, sku TEXT NOT NULL, itemId INTEGER NOT NULL REFERENCES local_inventory(id),
        since INTEGER, PRIMARY KEY(shopId,sku)
      );
      CREATE INDEX IF NOT EXISTS local_links_item ON local_inventory_links(itemId);
      CREATE TABLE IF NOT EXISTS local_inventory_history (
        id INTEGER PRIMARY KEY, itemId INTEGER NOT NULL REFERENCES local_inventory(id), at TEXT NOT NULL,
        type TEXT NOT NULL, delta INTEGER NOT NULL, reservedDelta INTEGER NOT NULL, note TEXT NOT NULL,
        onHand INTEGER NOT NULL, reserved INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS local_history_item ON local_inventory_history(itemId,id);
      CREATE TABLE IF NOT EXISTS local_inventory_orders (
        shopId TEXT NOT NULL, platform TEXT NOT NULL, orderId TEXT NOT NULL, sku TEXT NOT NULL,
        itemId INTEGER NOT NULL REFERENCES local_inventory(id), qty INTEGER NOT NULL, state TEXT NOT NULL,
        stamp INTEGER NOT NULL, PRIMARY KEY(shopId,platform,orderId,sku)
      );
      CREATE INDEX IF NOT EXISTS local_open_orders ON local_inventory_orders(itemId,shopId,sku) WHERE state='held';
    `);
    db.exec(`
      CREATE TABLE IF NOT EXISTS local_warehouses (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
      INSERT OR IGNORE INTO local_warehouses(id,name) VALUES(1,'默认海外仓');
      CREATE TABLE IF NOT EXISTS local_balances (
        itemId INTEGER NOT NULL REFERENCES local_inventory(id), warehouseId INTEGER NOT NULL REFERENCES local_warehouses(id),
        onHand INTEGER NOT NULL, reserved INTEGER NOT NULL CHECK(reserved>=0), PRIMARY KEY(itemId,warehouseId));
      INSERT INTO local_balances
        SELECT id,1,onHand,reserved FROM local_inventory i WHERE NOT EXISTS(SELECT 1 FROM local_balances b WHERE i.id=b.itemId);
    `);
    for(const table of ['local_inventory_orders','local_inventory_history']){
      if(!db.prepare('PRAGMA table_info('+table+')').all().some(c=>c.name==='warehouseId'))
        db.exec('ALTER TABLE '+table+' ADD COLUMN warehouseId INTEGER DEFAULT 1');
    }
    db.exec(`CREATE TABLE IF NOT EXISTS local_routes(
      shopId TEXT NOT NULL, source TEXT NOT NULL COLLATE NOCASE, warehouseId INTEGER NOT NULL REFERENCES local_warehouses(id),
      PRIMARY KEY(shopId,source))`);
    if(!db.prepare('PRAGMA table_info(local_inventory_orders)').all().some(c=>c.name==='source')) {
      db.exec(`ALTER TABLE local_inventory_orders ADD COLUMN source TEXT NOT NULL DEFAULT '';
        ALTER TABLE local_inventory_orders ADD COLUMN sourceCode TEXT NOT NULL DEFAULT '';
        ALTER TABLE local_inventory_orders ADD COLUMN received INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE local_inventory_orders ADD COLUMN shipped INTEGER;
        UPDATE local_inventory_orders SET state='legacy_return' WHERE state='returned';`);
    }
    db.exec('RELEASE inventory_schema');
  } catch (error) {
    db.exec('ROLLBACK TO inventory_schema; RELEASE inventory_schema');
    throw error;
  }

  function atomic(fn) {
    db.exec('SAVEPOINT local_inventory_write');
    try {
      const result = fn();
      db.exec('RELEASE local_inventory_write');
      return result;
    } catch (error) {
      db.exec('ROLLBACK TO local_inventory_write; RELEASE local_inventory_write');
      if (error.errcode === 2067 || error.errcode === 1555) fail('本地 SKU 或店铺 SKU 已被关联', 409);
      if ([5, 6, 517].includes(error.errcode)) fail('库存正在更新，请刷新后重试', 409);
      throw error;
    }
  }

  function inputWarehouse(value){
    if(value==null && warehouses().length>1) fail('请先选择操作仓库');
    return warehouseId(value??1);
  }
  const warehouses=()=>db.prepare('SELECT id,name FROM local_warehouses ORDER BY id').all();
  function warehouseId(value){
    const id=units(value,'仓库编号',1);
    if(!db.prepare('SELECT 1 FROM local_warehouses WHERE id=?').get(id)) fail('仓库不存在',404);
    return id;
  }
  function saveWarehouse(body){
    return atomic(()=>{
      const name=text(body?.name,'仓库名称',60);
      if(db.prepare('SELECT 1 FROM local_warehouses WHERE name=? AND id<>?').get(name,body.id??0))
        fail('已有同名仓库',409);
      if(body.id!=null) db.prepare('UPDATE local_warehouses SET name=? WHERE id=?').run(name,warehouseId(body.id));
      else db.prepare('INSERT INTO local_warehouses(name) VALUES(?)').run(name);
      return warehouses();
    });
  }
  const balances=db.prepare('SELECT warehouseId,onHand,reserved,onHand-reserved AS available FROM local_balances WHERE itemId=? ORDER BY warehouseId');
  const adjustBin=db.prepare(`UPDATE local_balances SET onHand=onHand+?,reserved=reserved+? WHERE itemId=? AND warehouseId=?`);
  function changeBin(id,wh,delta,hold){
    db.prepare('INSERT OR IGNORE INTO local_balances VALUES(?,?,0,0)').run(id,wh);
    adjustBin.run(delta,hold,id,wh);
  }
  const byId = db.prepare('SELECT *,onHand-reserved AS available FROM local_inventory WHERE id=? AND id NOT IN (SELECT itemId FROM local_inventory_archive)');
  const linksFor = db.prepare('SELECT shopId,sku,since FROM local_inventory_links WHERE itemId=? ORDER BY rowid');
  const writeHistory = db.prepare('INSERT INTO local_inventory_history(itemId,at,type,delta,reservedDelta,note,onHand,reserved,warehouseId) ' +
    'SELECT i.id,i.updatedAt,?,?,?,?,b.onHand,b.reserved,b.warehouseId FROM local_inventory i JOIN local_balances b ON b.itemId=i.id WHERE i.id=? AND b.warehouseId=?');
  const adjust = db.prepare('UPDATE local_inventory SET onHand=onHand+?,reserved=reserved+?,revision=revision+1,updatedAt=? WHERE id=?');
  function change(id, type, delta, reservedDelta, note,wh) {
    changeBin(id,wh,delta,reservedDelta);
    adjust.run(delta, reservedDelta, new Date().toISOString(), id);
    writeHistory.run(type, delta, reservedDelta, note, id,wh);
  }
  function current(id) {
    const row = byId.get(units(id, '商品编号', 1));
    if (!row) fail('未找到库存商品', 404);
    return row;
  }
  function checked(id, body) {
    const row = current(id);
    if (row.revision !== body?.revision) fail('库存已变动，请刷新后再试', 409);
    return row;
  }
  function dto(row, links = linksFor.all(row.id), bins=balances.all(row.id)) {
    return { ...row, bins:bins.map(b=>({...b})), auto: Boolean(row.auto), links: links.map(({ shopId, sku }) => ({ shopId, sku })) };
  }
  function list() {
    // The shop pool calls this on every poll. Avoid a separate query per item.
    const byItem = new Map(), byBin=new Map();
    for (const {itemId,...bin} of db.prepare('SELECT *,onHand-reserved AS available FROM local_balances ORDER BY warehouseId').iterate()){
      if(!byBin.has(itemId)) byBin.set(itemId,[]);
      byBin.get(itemId).push(bin);
    }
    for (const link of db.prepare('SELECT itemId,shopId,sku FROM local_inventory_links ORDER BY rowid').iterate()) {
      if (!byItem.has(link.itemId)) byItem.set(link.itemId, []);
      byItem.get(link.itemId).push(link);
    }
    return db.prepare('SELECT *,onHand-reserved AS available FROM local_inventory WHERE id NOT IN (SELECT itemId FROM local_inventory_archive) ORDER BY id DESC').all()
      .map(row => dto(row, byItem.get(row.id) || [],byBin.get(row.id)||[]));
  }
  function history(id,wh=null) {
    if(wh!=null) wh=warehouseId(wh);
    return db.prepare('SELECT warehouseId,at,type,delta,reservedDelta,note,onHand,reserved FROM local_inventory_history ' +
      'WHERE itemId=? AND (? IS NULL OR warehouseId=?) ORDER BY id DESC LIMIT 100').all(current(id).id,wh,wh);
  }

  function saveLinks(itemId, item, now) {
    const held = db.prepare("SELECT 1 FROM local_inventory_orders WHERE itemId=? AND shopId=? AND sku=? AND state='held'");
    const oldLinks = linksFor.all(itemId);
    for (const old of oldLinks) {
      const keep = item.links.some(l => l.shopId === old.shopId && l.sku === old.sku);
      if (keep && item.auto) continue;
      if (held.get(itemId, old.shopId, old.sku)) fail('该关联仍有订单占用，结单后才能解绑或关闭自动占用', 409);
    }
    db.prepare('DELETE FROM local_inventory_links WHERE itemId=?').run(itemId);
    const insert = db.prepare('INSERT INTO local_inventory_links(shopId,sku,itemId,since) VALUES (?,?,?,?)');
    for (const {shopId, sku} of item.links) {
      const old = oldLinks.find(l => l.shopId === shopId && l.sku === sku);
      insert.run(shopId, sku, itemId, item.auto ? old?.since ?? now : null);
    }
  }

  function create(body) {
    const item = validate(body);
    if(db.prepare('SELECT 1 FROM local_inventory i JOIN local_inventory_archive a ON i.id=a.itemId WHERE i.sku=?').get(item.sku))fail('该 SKU 已归档，请先联系主机管理员恢复',409);
    const initial = units(body.onHand, '初始实物库存');
    return atomic(() => {
      const now = new Date();
      const id = db.prepare('INSERT INTO local_inventory(sku,name,onHand,threshold,auto,updatedAt) VALUES(?,?,?,?,?,?)')
        .run(item.sku, item.name, initial, item.threshold, Number(item.auto), now.toISOString()).lastInsertRowid;
      saveLinks(id, item, now.getTime());
      const wh=inputWarehouse(body.warehouseId);
      changeBin(id,wh,initial,0);
      writeHistory.run('create', initial, 0, '期初盘点', id,wh);
      return dto(current(id));
    });
  }
  function edit(id, body) {
    return atomic(() => {
      const row = checked(id, body);
      const item = validate({ ...dto(row), ...body });
      const now = new Date();
      db.prepare('UPDATE local_inventory SET sku=?,name=?,threshold=?,auto=?,revision=revision+1,updatedAt=? WHERE id=?')
        .run(item.sku, item.name, item.threshold, Number(item.auto), now.toISOString(), row.id);
      saveLinks(row.id, item, now.getTime());
      writeHistory.run('edit', 0, 0, '更新商品或店铺关联', row.id,balances.get(row.id).warehouseId);
      return dto(current(row.id));
    });
  }
  // Each count sheet represents one physical warehouse. Any stale line cancels the sheet.
  function stocktake(body) {
    return atomic(()=>{
      const wh=warehouseId(body?.warehouseId);
      const lines=body.lines;
      if(!Array.isArray(lines)||!lines.length||lines.length>2000) fail('每次请提交 1 至 2000 行盘点数据');
      const seen=new Set();
      const note='批量盘点 · '+new Date().toISOString()+' '+text(body.note,'备注',200,true);
      let changed=0;
      for(const line of lines){
        const id=units(line?.id,'商品编号',1);
        if(seen.has(id)) fail('重复盘点同一商品');
        const item=checked(id,line);
        seen.add(item.id);
        const quantity=units(line.quantity,item.sku+' 实物数');
        const bin=balances.all(item.id).find(b=>b.warehouseId===wh);
        if(bin?.onHand===quantity) continue;
        change(item.id,'count',quantity-(bin?.onHand??0),0,note,wh);
        changed++;
      }
      return {changed};
    });
  }
  const holds=()=>db.prepare(`SELECT itemId,warehouseId,shopId,sum(qty) AS qty
    FROM local_inventory_orders WHERE state='held' AND warehouseId IS NOT NULL
    GROUP BY itemId,warehouseId,shopId`).all();

  function move(id, body) {
    return atomic(() => {
      const row = checked(id, body);
      const type = body.type;
      if (!['in', 'out', 'count'].includes(type)) fail('请选择入库、出库或盘点');
      const qty = units(body.quantity, '数量', type === 'count' ? 0 : 1);
      const wh=inputWarehouse(body.warehouseId);
      const bin=balances.all(id).find(b=>b.warehouseId===wh) || {available:0,onHand:0};
      if (type === 'out' && qty > bin.available) fail('出库数量不能超过可用库存', 409);
      const delta = type === 'count' ? qty - bin.onHand : type === 'out' ? -qty : qty;
      change(row.id, type, delta, 0, text(body.note, '备注', 500, true),wh);
      return dto(current(row.id));
    });
  }

  const findOrder = db.prepare('SELECT rowid AS id,* FROM local_inventory_orders WHERE shopId=? AND platform=? AND orderId=?');
  const saveOrder = db.prepare(`INSERT INTO local_inventory_orders(shopId,platform,orderId,sku,itemId,qty,state,stamp,warehouseId,source,sourceCode,shipped)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(shopId,platform,orderId,sku) DO UPDATE SET qty=excluded.qty,state=excluded.state,
    stamp=excluded.stamp,warehouseId=excluded.warehouseId,source=excluded.source,sourceCode=excluded.sourceCode,shipped=excluded.shipped`);
  const routes=()=>db.prepare('SELECT * FROM local_routes ORDER BY shopId,source').all();
  const openAssignments=()=>db.prepare(`SELECT o.rowid AS id,o.*,i.sku AS localSku,i.name,i.revision
    FROM local_inventory_orders o JOIN local_inventory i ON o.itemId=i.id
    WHERE o.state='held' AND o.warehouseId IS NOT NULL AND o.qty>0 ORDER BY o.rowid DESC`).all();
  const pendingRows=()=>db.prepare(`SELECT o.rowid AS id,o.*,i.sku AS localSku,i.name,i.revision
    FROM local_inventory_orders o JOIN local_inventory i ON o.itemId=i.id
    WHERE (o.warehouseId IS NULL AND o.qty>0 AND o.state IN ('held','fulfilled')) OR o.state='returned'
    ORDER BY o.rowid`).all();
  const reference=o=>[o.platform,o.shopId,o.orderId,o.sku].join(' · ');
  const binding=db.prepare('SELECT warehouseId FROM local_routes WHERE shopId=? AND source=?');
  const byName=db.prepare('SELECT id FROM local_warehouses WHERE name=?');
  // An empty source is a per-shop fallback. It is never treated as an approval.
  function configured(shopId,source,code) {
    const mapped=(code && binding.get(shopId,code)) || (source && binding.get(shopId,source));
    if(mapped)return {suggested:mapped.warehouseId,reason:'平台仓匹配'};
    const same=source && byName.get(source);
    if(same)return {suggested:same.id,reason:'同名仓'};
    const fallback=binding.get(shopId,'');
    if(fallback)return {suggested:fallback.warehouseId,reason:'店铺默认'};
    return null;
  }
  const match=(shopId,source,code)=>configured(shopId,source,code)?.suggested??null;
  function pending(){
    const bins=new Map(), remaining=new Map();
    return pendingRows().map(o=>{
      if(o.warehouseId!=null)return o;
      if(!bins.has(o.itemId))bins.set(o.itemId,balances.all(o.itemId));
      const stock=bins.get(o.itemId);
      const qty=o.shipped??o.qty;
      let rule=configured(o.shopId,o.source,o.sourceCode);
      if(!rule){
        const enough=stock.filter(b=>b.available>=qty);
        if(enough.length!==1)return {...o,suggested:null,reason:enough.length?'多个仓可发':'无足量库存',review:true};
        rule={suggested:enough[0].warehouseId,reason:'唯一足量仓'};
      }
      const available=stock.find(b=>b.warehouseId===rule.suggested)?.available??0;
      const key=o.itemId+':'+rule.suggested;
      const left=(remaining.get(key)??available)-qty;
      remaining.set(key,left);
      return {...o,...rule,available,left,review:o.state!=='held'||left<0};
    });
  }
  function assign(o,wh){
    if(o.warehouseId!=null || !['held','fulfilled','returned'].includes(o.state)) fail('该笔订单已处理',409);
    db.prepare('UPDATE local_inventory_orders SET warehouseId=? WHERE rowid=?').run(wh,o.id);
    if(o.state==='held') change(o.itemId,'reserve',0,o.qty,reference(o),wh);
    else change(o.itemId,'fulfill',-(o.shipped??o.qty),0,reference(o),wh);
  }
  function saveRoute(shopId,body){
    return atomic(()=>{
      const source=body.shopDefault===true?'':text(body.source,'平台仓名称或编号',200);
      if(body.remove===true){
        db.prepare('DELETE FROM local_routes WHERE shopId=? AND source=?').run(shopId,source);
        return {matched:0};
      }
      const wh=warehouseId(body.warehouseId);
      db.prepare(`INSERT INTO local_routes VALUES(?,?,?) ON CONFLICT(shopId,source)
        DO UPDATE SET warehouseId=excluded.warehouseId`).run(shopId,source,wh);
      return {ok:true};
    });
  }
  function verifyLine(o,line){
    if(!o||['shopId','orderId','itemId','sku','state','stamp','qty','revision','source','sourceCode','warehouseId']
      .some(k=>o[k]!==line[k]))fail('订单或库存已变化，请刷新后重新审核',409);
  }
  function approve(body){
    return atomic(()=>{
      if(!Array.isArray(body?.lines)||!body.lines.length||body.lines.length>500)fail('一次请选择 1 至 500 条明细');
      const tasks=new Map(pending().map(o=>[o.id,o]));
      for(const line of body.lines){
        const o=tasks.get(line?.id);
        verifyLine(o,line);
        if(o.warehouseId!=null||o.review||!o.suggested||o.suggested!==line.suggested||o.reason!==line.reason)
          fail('预选仓或可用库存已变化，请重新审核',409);
        tasks.delete(o.id);
        assign(o,o.suggested);
      }
      return {approved:body.lines.length};
    });
  }
  function reassign(id,body){
    return atomic(()=>{
      const o=openAssignments().find(r=>r.id===id);
      verifyLine(o,body);
      const next=warehouseId(body.destination);
      if(next===o.warehouseId)fail('请选择其他发货仓');
      const dest=balances.all(o.itemId).find(b=>b.warehouseId===next);
      if(!dest||dest.available<o.qty)fail('目标仓库存不足，无法转移占用',409);
      db.prepare('UPDATE local_inventory_orders SET warehouseId=? WHERE rowid=?').run(next,id);
      const note=reference(o)+' · 改仓';
      change(o.itemId,'release',0,-o.qty,note,o.warehouseId);
      change(o.itemId,'reserve',0,o.qty,note,next);
      return {ok:true};
    });
  }
  function resolve(id,body){
    return atomic(()=>{
      const o=db.prepare('SELECT rowid AS id,* FROM local_inventory_orders WHERE rowid=?').get(units(id,'任务编号',1));
      if(!o || !body || o.stamp!==body.stamp || o.state!==body.state || o.qty!==body.qty ||
        o.warehouseId!==body.previousWarehouseId || o.received!==body.received)
        fail('订单已变动或已处理，请刷新',409);
      const wh=warehouseId(body.warehouseId);
      if(o.warehouseId==null) {
        if(body.revision!=null)checked(o.itemId,body);
        assign(o,wh);
      } else {
        if(o.state!=='returned') fail('该退货已处理',409);
        const qty=units(body.quantity,'可售退货数量');
        if(qty>o.qty-o.received || (!qty && body.close!==true)) fail('请确认可售退货数量');
        const state=body.close===true || qty+o.received===o.qty?'received':'returned';
        db.prepare('UPDATE local_inventory_orders SET state=?,received=received+? WHERE rowid=?').run(state,qty,o.id);
        change(o.itemId,'restock',qty,0,reference(o)+(body.close?' · 剩余不入库':''),wh);
      }
      return {ok:true};
    });
  }

  function reconcile(shopId, platform, rows) {
    shopId = key(shopId, '店铺编号');
    if (!['wb', 'ozon','yandex'].includes(platform) || !Array.isArray(rows)) fail('请检查订单来源');
    return atomic(() => {
      const mappings = db.prepare('SELECT sku,itemId,since FROM local_inventory_links WHERE shopId=? AND since IS NOT NULL AND itemId NOT IN (SELECT itemId FROM local_inventory_archive)').all(shopId);
      if (!mappings.length) return 0;
      const links = new Map(mappings.map(l => [l.sku, l]));
      const earliest = Math.min(...mappings.map(l => l.since));
      let changes = 0;
      for (const order of rows) {
        if (!order || (order.platform != null && order.platform !== platform) || !order.order_id) continue;
        const created = timestamp(order.created_at);
        const historic = !Number.isFinite(created) || created < earliest;
        const stamp = timestamp(order.updated_at) || created || 0;
        const orderId = String(order.order_id).trim();
        if (!orderId) continue;
        const state = orderState(order);
        if (historic && state === 'held') continue;
        const previous = new Map(findOrder.all(shopId, platform, orderId).map(r => [r.sku, r]));
        const lines = lineQuantities(order, platform) || new Map();
        // Missing order lines in a partial feed never imply a cancellation.
        if (state !== 'held') {
          const validFinalLines = lines.size > 0;
          for (const [sku, row] of previous) {
            if(lines.has(sku)) continue;
            if(row.state==='fulfilled' && state==='returned' && !validFinalLines && platform==='wb') {
              lines.set(sku,row.qty); continue;
            }
            if(row.state!=='held' || (state==='returned' && validFinalLines)) continue;
            // On a complete final posting, an omitted line was not delivered.
            // If the feed has no valid details, fall back to the existing hold.
            lines.set(sku, validFinalLines && state === 'fulfilled' ? 0 : row.qty);
          }
        }
        for (const [sku, qty] of lines) {
          const link = links.get(sku);
          const old = previous.get(sku);
          if (order.fulfillment && order.fulfillment!=='fbs') continue;
          if (!old && (order.fulfillment!=='fbs' || !link || historic || created<link.since)) continue;
          if (old && (stamp<old.stamp || !(old.state==='held' || (old.state==='fulfilled' && state==='returned')))) continue;
          if (!qty && !old) continue;
          const itemId=old?.itemId ?? link.itemId;
          const source=String(order.warehouse || old?.source || '').trim();
          const code=String(order.warehouse_code ?? old?.sourceCode ?? '').trim();
          // Only an explicit review can turn a suggestion into a recorded assignment.
          const wh=old?.warehouseId ?? null;
          const prevHeld=old?.state==='held' && old.warehouseId!=null ? old.qty : 0;
          const shipped=state==='returned' ? (old?.shipped ?? old?.qty ?? qty) : state==='fulfilled' ? qty : null;
          const amount=state==='returned' ? Math.min(shipped,qty) : qty;
          if(state==='returned' && !amount) continue;
          if(old && old.qty===amount && old.state===state && old.stamp===stamp &&
            old.warehouseId===wh && old.source===source && old.sourceCode===code) continue;
          saveOrder.run(shopId,platform,orderId,sku,itemId,amount,state,stamp,wh,source,code,shipped);
          if(wh==null) {
            if(state!=='cancelled' || old) changes++;
            continue;
          }
          const reservedDelta=(state==='held'?amount:0)-prevHeld;
          const soldAlready=old?.state==='fulfilled' && old.warehouseId!=null;
          const delta=(state==='fulfilled'||state==='returned') && !soldAlready ? -shipped : 0;
          if(!delta && !reservedDelta) {
            if(state==='returned') changes++;
            continue;
          }
          const type=delta?'fulfill':reservedDelta>0?'reserve':'release';
          change(itemId,type,delta,reservedDelta,reference({platform,shopId,orderId,sku}),wh);
          changes++;
        }
      }
      return changes;
    });
  }
  const since = db.prepare('SELECT MIN(since) AS start FROM local_inventory_links WHERE shopId=? AND itemId NOT IN (SELECT itemId FROM local_inventory_archive)');
  const hasHolds = db.prepare("SELECT 1 FROM local_inventory_orders WHERE shopId=? AND state='held' LIMIT 1");
  return {list, create, edit, move, history, reconcile, warehouses,saveWarehouse,routes,saveRoute,pending,resolve,
    stocktake,holds,match,approve,reassign,openAssignments,
    since: shopId=>since.get(shopId).start, hasHolds:shopId=>Boolean(hasHolds.get(shopId))};
}
