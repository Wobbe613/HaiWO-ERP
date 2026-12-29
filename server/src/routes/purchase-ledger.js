import { Router } from 'express';
import { purchaseStatuses,purchaseLedgerRows,createPurchaseLine,updatePurchaseLine,setPurchaseLineDeleted } from '../domain/purchase-ledger.js';

export function createPurchaseLedgerRouter({db,writeAudit}){
const purchaseLedger=Router();
purchaseLedger.use((req,res,next)=>['wb','ozon'].includes(req.query.platform)?next():res.status(400).json({error:'请选择采购记录所属工作区'}));
purchaseLedger.get('/',(req,res)=>res.json({rows:purchaseLedgerRows(db,req.query.platform,req.query.deleted==='1'),statuses:purchaseStatuses}));
for(const [method,path,deleted] of [['delete','/:id',true],['post','/:id/restore',false]]){
  purchaseLedger[method](path,(req,res)=>{
    try{
      const row=setPurchaseLineDeleted(db,req.params.id,req.body || {},req.query.platform,deleted);
      writeAudit(deleted?'purchase_line.delete':'purchase_line.restore','purchase_item',String(row.id),{platform:row.platform,sku:row.sku,po_number:row.po_number});
      res.json({row});
    }catch(e){res.status(e.status || 500).json({error:e.status?e.message:'采购记录操作失败，请刷新后重试'});}
  });
}
purchaseLedger.post('/',(req,res)=>{
  try{
    const row=createPurchaseLine(db,req.body || {},req.query.platform);
    writeAudit('purchase_line.create','purchase_item',String(row.id),{platform:row.platform,sku:row.sku});
    res.status(201).json({row});
  }catch(e){res.status(e.status || 500).json({error:e.status?e.message:'采购记录保存失败，请刷新后重试'});}
});
purchaseLedger.put('/:id',(req,res)=>{
  try{
    const row=updatePurchaseLine(db,req.params.id,req.body || {},req.query.platform);
    writeAudit('purchase_line.update','purchase_item',String(row.id),{platform:row.platform,sku:row.sku});
    res.json({row});
  }catch(e){res.status(e.status || 500).json({error:e.status?e.message:'采购记录保存失败，请刷新后重试'});}
});
return purchaseLedger;
}
