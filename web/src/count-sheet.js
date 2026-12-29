export function previewCounts(text,items,warehouseId){
  const index=new Map(items.map(r=>[r.sku,r])),seen=new Set(),errors=[],rows=[];
  for(const [i,line] of text.split(/\r?\n/).entries()){
    if(!line.trim())continue;
    const cells=line.split('\t').map(v=>v.trim());
    const [sku,qty]=cells, item=index.get(sku);
    const error=msg=>errors.push('第 '+(i+1)+' 行 · '+msg);
    if(cells.length!==2||!sku||!/^\d+$/.test(qty)||Number(qty)>1e9){error('请填两列：本地 SKU 和非负整数');continue}
    if(!item){error('找不到本地 SKU '+sku+'，请检查大小写或先新增商品');continue}
    if(seen.has(item.id)){error(sku+' 重复，请先按实物汇总');continue}
    seen.add(item.id);
    const bin=item.bins.find(b=>b.warehouseId===warehouseId);
    const quantity=Number(qty),reserved=bin?.reserved??0;
    rows.push({id:item.id,revision:item.revision,sku,name:item.name,old:bin?.onHand,
      quantity,delta:quantity-(bin?.onHand??0),reserved,available:quantity-reserved});
  }
  if(rows.length>2000)errors.push('每次最多提交 2000 行');
  return {rows,errors};
}
