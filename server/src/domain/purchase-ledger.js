import { randomUUID } from 'node:crypto';

export const purchaseStatuses=[
  {value:'draft',label:'待采购',type:'info'},
  {value:'ordered',label:'已采购',type:'warning'},
  {value:'factory_shipped',label:'厂家已发货',type:'primary'},
  {value:'in_transit',label:'头程在途',type:'primary'},
  {value:'partially_received',label:'部分入库',type:'warning'},
  {value:'completed',label:'完成',type:'success'},
  {value:'cancelled',label:'已取消',type:'info'},
  {value:'shipped',label:'头程已发运（旧记录）',type:'primary',legacy:true},
];
const columns={progress:'TEXT',product_id:'TEXT',image_url:'TEXT',purchase_date:'TEXT',factory_ship_date:'TEXT',supplier_url:'TEXT',
  purchase_note:'TEXT',carton_count:'INTEGER DEFAULT 0',total_amount:'REAL',currency:"TEXT NOT NULL DEFAULT 'CNY'",
  warehouse:'TEXT',domestic_warehouse:'TEXT',tracking_no:'TEXT',pack_info:'TEXT',revision:'INTEGER NOT NULL DEFAULT 1',updated_at:'TEXT',deleted_at:'TEXT'};
export function installPurchaseLedger(db){
  const existing=new Set(db.prepare('PRAGMA table_info(purchase_items)').all().map(row=>row.name));
  db.exec('SAVEPOINT install_purchase_ledger');
  try{
    for(const [column,type] of Object.entries(columns))if(!existing.has(column))db.exec(`ALTER TABLE purchase_items ADD COLUMN ${column} ${type}`);
    db.exec('RELEASE SAVEPOINT install_purchase_ledger');
  }catch(e){db.exec('ROLLBACK TO SAVEPOINT install_purchase_ledger');db.exec('RELEASE SAVEPOINT install_purchase_ledger');throw e;}
}
function fail(message,status=400){throw Object.assign(new Error(message),{status});}
const text=(value,label,max=2000)=>{
  if(value==null)return '';
  if(typeof value!=='string' || value.length>max)fail(label+'格式不正确或过长');return value.trim();
};
function date(value,label){
  const result=text(value,label,10);if(!result)return '';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(result) || !Number.isFinite(Date.parse(result)) || new Date(result).toISOString().slice(0,10)!==result)fail(label+'不是有效日期');
  return result;
}
function numeric(value,label,max,integer=false){
  if(!['number','string'].includes(typeof value) || String(value).trim()==='')fail('请填写'+label);
  const n=Number(value);if(!Number.isFinite(n) || n<0 || n>max || integer&&!Number.isSafeInteger(n))fail(label+'必须是有效的非负'+(integer?'整数':'金额'));
  return n;
}
function url(value,label){
  const result=text(value,label,2000);if(!result)return '';
  try{const parsed=new URL(result);if(!['https:','http:'].includes(parsed.protocol) || parsed.username || parsed.password)throw new Error();}
  catch{fail(label+'须为 http 或 https 链接');}return result;
}
export function validatePurchaseLine(input,platform){
  if(!['wb','ozon'].includes(platform) || input.platform && input.platform!==platform)fail('采购记录必须属于当前平台');
  const progress=text(input.progress || 'draft','采购进度',40);
  if(!purchaseStatuses.some(status=>status.value===progress))fail('请选择有效的采购进度');
  const qty=numeric(input.qty,'数量',10000000,true);if(!qty)fail('数量必须大于 0');
  const unit_cost=numeric(input.unit_cost===undefined?0:input.unit_cost,'单价',1000000000);
  if(Math.abs(unit_cost*100-Math.round(unit_cost*100))>0.00001)fail('单价最多保留两位小数');
  const received_qty=progress==='completed'?qty:numeric(input.received_qty ?? 0,'已入库数量',10000000,true);
  if(received_qty>qty)fail('已入库数量不能大于采购数量');
  if(progress==='partially_received' && !(received_qty>0 && received_qty<qty))fail('部分入库时，已入库数量须大于 0 且小于采购数量');
  if(received_qty>0 && !['partially_received','completed','cancelled'].includes(progress))fail('已有入库数量，请选择部分入库或完成');
  const purchase_date=date(input.purchase_date,'采购日期'),factory_ship_date=date(input.factory_ship_date,'厂家发货日期');
  if(purchase_date && factory_ship_date && factory_ship_date<purchase_date)fail('厂家发货日期不能早于采购日期');
  const sku=text(input.sku,'SKU',120);if(!sku)fail('请填写 SKU 或商家货号');
  const currency=input.currency || 'CNY';if(!['CNY','RUB','USD'].includes(currency))fail('请选择有效币种');
  const total_amount=input.total_amount==null || input.total_amount===''?null:numeric(input.total_amount,'总金额',1000000000000);
  if(total_amount!=null && Math.abs(total_amount*100-Math.round(total_amount*100))>0.01)fail('总金额最多保留两位小数');
  if(qty*unit_cost>1000000000000)fail('采购金额过大，请检查数量或单价');
  return {platform,progress,product_id:text(input.product_id,'平台商品编码',120),sku,name:text(input.name,'产品名字及型号',500),
    image_url:url(input.image_url,'产品图片'),purchase_date,factory_ship_date,supplier_url:url(input.supplier_url,'厂家链接'),
    purchase_note:text(input.purchase_note,'采购备注'),qty,received_qty,carton_count:numeric(input.carton_count ?? 0,'外箱数',10000000,true),
    unit_cost,total_amount,currency,warehouse:text(input.warehouse,'仓库',120),domestic_warehouse:text(input.domestic_warehouse,'国内仓',120),
    tracking_no:text(input.tracking_no,'运单号',500),pack_info:text(input.pack_info,'实际尺寸和重量')};
}
const roundMoney=value=>Math.round((value+Number.EPSILON)*100)/100;
export function purchaseLedgerRows(db,platform,deleted=false){
  return db.prepare(`SELECT i.*,p.po_number,p.status order_status,p.note order_note,p.created_at order_created_at
    FROM purchase_items i JOIN purchase_orders p ON p.id=i.purchase_order_id WHERE i.platform=? AND i.deleted_at IS ${deleted?'NOT ':''}NULL ORDER BY i.id DESC`).all(platform)
    .map(row=>({...row,progress:row.progress || row.order_status,purchase_note:row.purchase_note ?? row.order_note ?? '',
      amount:row.total_amount ?? roundMoney(row.qty*row.unit_cost),amount_is_manual:row.total_amount!=null}));
}
export function setPurchaseLineDeleted(db,id,input,platform,deleted,now=new Date().toISOString()){
  const row=purchaseLedgerRows(db,platform,!deleted).find(row=>row.id===Number(id));
  if(!row)fail('当前平台未找到该采购记录，请刷新列表',404);
  if(!Number.isSafeInteger(input.revision) || input.revision!==row.revision)fail('该记录已更新，请刷新后再操作',409);
  const result=db.prepare(`UPDATE purchase_items SET deleted_at=?,revision=revision+1,updated_at=? WHERE id=? AND platform=? AND revision=? AND deleted_at IS ${deleted?'':'NOT '}NULL`)
    .run(deleted?now:null,now,row.id,platform,input.revision);
  if(result.changes!==1)fail('该记录已更新，请刷新后再操作',409);
  return purchaseLedgerRows(db,platform,deleted).find(item=>item.id===row.id);
}
const fields=['platform','progress','product_id','sku','name','image_url','purchase_date','factory_ship_date','supplier_url','purchase_note',
  'qty','received_qty','carton_count','unit_cost','total_amount','currency','warehouse','domestic_warehouse','tracking_no','pack_info'];
export function createPurchaseLine(db,input,platform,now=new Date().toISOString()){
  const row=validatePurchaseLine(input,platform),po_number='PO-'+now.slice(0,10).replaceAll('-','')+'-'+randomUUID().slice(0,8);
  db.exec('SAVEPOINT create_purchase_line');
  try{
    const parent=db.prepare('INSERT INTO purchase_orders(po_number,status,note,created_at,updated_at) VALUES(?,?,?,?,?)').run(po_number,row.progress,row.purchase_note,now,now);
    const result=db.prepare(`INSERT INTO purchase_items(purchase_order_id,${fields.join(',')},updated_at) VALUES(?,${fields.map(()=>'?').join(',')},?)`)
      .run(Number(parent.lastInsertRowid),...fields.map(field=>row[field]),now);
    db.exec('RELEASE SAVEPOINT create_purchase_line');
    return purchaseLedgerRows(db,platform).find(row=>row.id===Number(result.lastInsertRowid));
  }catch(e){db.exec('ROLLBACK TO SAVEPOINT create_purchase_line');db.exec('RELEASE SAVEPOINT create_purchase_line');throw e;}
}
export function updatePurchaseLine(db,id,input,platform,now=new Date().toISOString()){
  const previous=purchaseLedgerRows(db,platform).find(row=>row.id===Number(id));if(!previous)fail('当前平台未找到该采购记录',404);
  if(!Number.isSafeInteger(input.revision) || input.revision!==previous.revision)fail('该记录已更新，请刷新后再修改',409);
  const row=validatePurchaseLine({...previous,...input},platform);
  db.exec('SAVEPOINT update_purchase_line');
  try{
    const result=db.prepare(`UPDATE purchase_items SET ${fields.map(field=>field+'=?').join(',')},revision=revision+1,updated_at=? WHERE id=? AND platform=? AND revision=?`)
      .run(...fields.map(field=>row[field]),now,Number(id),platform,input.revision);
    if(result.changes!==1)fail('该记录已更新，请刷新后再修改',409);
    db.prepare('UPDATE purchase_orders SET updated_at=? WHERE id=?').run(now,previous.purchase_order_id);
    // Legacy multi-SKU purchase orders keep independent line progress.
    const count=db.prepare('SELECT count(*) n FROM purchase_items WHERE purchase_order_id=?').get(previous.purchase_order_id).n;
    if(count===1)db.prepare('UPDATE purchase_orders SET status=? WHERE id=?').run(row.progress,previous.purchase_order_id);
    db.exec('RELEASE SAVEPOINT update_purchase_line');
    return purchaseLedgerRows(db,platform).find(row=>row.id===Number(id));
  }catch(e){db.exec('ROLLBACK TO SAVEPOINT update_purchase_line');db.exec('RELEASE SAVEPOINT update_purchase_line');throw e;}
}
