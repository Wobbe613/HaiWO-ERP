const $=s=>document.querySelector(s)
const labels={
 inventory:'库存 SKU 商品 在库 预留 可用 预警线',
 orders:'订单 店铺 单号 状态 下单时间 价格 币种',
 products:'商品 店铺 货号 名称 品牌 分类 状态',
 purchases:'采购 来源 采购单号 状态 预计到货 创建时间',
 finance:'财务 店铺 流水号 日期 类型 金额'
}
async function api(path,payload){
 const r=await fetch('/api/'+path,payload?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}:{})
 if(!r.ok)throw Error(r.status===401?'登录已过期，请刷新页面':'请求失败，请检查权限、文件格式和免费额度')
 return r.json()
}
let kind='inventory',pages=[-1],ticket=0,version
function row(parent,cells,tag){
 const tr=document.createElement('tr')
 for(const value of cells){
   const cell=document.createElement(tag)
   cell.textContent=value??'—'
   tr.append(cell)
 }
 $(parent).append(tr)
}
async function show(){
 const seq=++ticket
 $('#prev').disabled=$('#next').disabled=true
 $('tbody').replaceChildren()
 $('thead').replaceChildren()
 const [name,...columns]=labels[kind].split(' ')
 $('h1').textContent=name
 $('#date').textContent='正在加载…'
 for(const b of $('nav').children)b.setAttribute('aria-current',String(b.dataset.kind===kind))
 row('thead',columns,'th')
 try{
   const result=await api('data?kind='+kind+'&after='+pages.at(-1))
   if(seq!==ticket)return
   if(version!==result.time&&pages.length>1){pages=[-1];return show()}
   version=result.time
   $('#date').textContent=version?'发布于 '+new Date(version).toLocaleString()+' · 快照数据，非实时同步'+(result.rows.length?'':' · 暂无记录'):'尚未导入数据，请联系管理员'
   for(const cells of result.rows)row('tbody',cells,'td')
   $('#page').textContent='第 '+pages.length+' 页'
   $('#prev').disabled=pages.length===1
   $('#next').disabled=result.next==null
   $('#next').onclick=()=>{pages.push(result.next);show()}
 }catch(e){if(seq===ticket)$('#date').textContent=e.message}
}
$('#prev').onclick=()=>{pages.pop();show()}
$('#send').onclick=async()=>{
 const msg=$('#message')
 $('#send').disabled=true
 try{
   const file=$('input').files[0]
   if(!file||file.size>30*1024*1024)throw Error('请选择 30 MB 以内的导出文件')
   const grouped=JSON.parse(await file.text())
   const rows=[],counts=[]
   for(const k of Object.keys(labels)){
     if(!Array.isArray(grouped[k]))throw Error('缺少数据表')
     counts.push(labels[k].split(' ')[0]+' '+grouped[k].length)
     for(const cells of grouped[k])rows.push([k,cells])
   }
   if(rows.length<1||rows.length>30000)throw Error('仅支持合计 1 至 30000 行')
   if(!confirm(counts.join(' · ')+'。确定发布给团队？'))return
   const {id}=await api('data',{action:'begin',total:rows.length})
   for(let start=0;start<rows.length;start+=40){
     msg.textContent='上传中 '+start+' / '+rows.length
     await api('data',{id,start,rows:rows.slice(start,start+40)})
   }
   await api('data',{action:'publish',id})
   msg.textContent='已发布 '+rows.length+' 条'
   pages=[-1];await show()
 }catch(e){msg.textContent=e.message}
 finally{$('#send').disabled=false}
}
try{
 const {admin}=await api('me')
 $('details').hidden=!admin
 for(const [k,label] of Object.entries(labels)){
   if(!admin&&k==='finance')continue
   const b=document.createElement('button')
   b.textContent=label.split(' ')[0]
   b.dataset.kind=k
   b.onclick=()=>{kind=k;pages=[-1];show()}
   $('nav').append(b)
 }
 await show()
}catch(e){$('#date').textContent=e.message}
