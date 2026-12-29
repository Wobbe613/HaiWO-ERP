import { createHash } from 'node:crypto';
import { FINANCE_SCALE as SCALE,financeDecimal as decimal,financeMoney as money,financeNumber as number } from './finance-money.js';
import { monthlyFinanceAnalysis } from './monthly-finance-analysis.js';
function requirePlatform(platform) {
  if (!['wb','ozon'].includes(platform)) throw new Error('请选择财务核算所属平台');
}
export function installMonthlyFinance(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS monthly_financial_reports (
    id INTEGER PRIMARY KEY, platform TEXT NOT NULL, month TEXT NOT NULL,
    payload_json TEXT NOT NULL, content_hash TEXT NOT NULL, created_at TEXT NOT NULL,
    UNIQUE(platform,month)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS monthly_financial_report_versions (
    id INTEGER PRIMARY KEY, report_id INTEGER NOT NULL, payload_json TEXT NOT NULL,
    content_hash TEXT NOT NULL, saved_at TEXT NOT NULL
  )`);
}

export function calculateMonthlyFinance(input) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month || '')) throw new Error('核算月份无效');
  if (!Array.isArray(input.records) || !input.records.length) throw new Error('缺少原始财务记录');
  const recordIds = new Set();
  const fields = ['N','P','AH','AK','AO','BH','BP','BQ','BR'];
  const byKind = {};
  const recordNumbers = [];
  for (const record of input.records) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(record.date || '') || record.date.slice(0,7)!==input.month
      || new Date(record.date).toISOString().slice(0,10)!==record.date) throw new Error('账单记录不属于所选核算月份');
    if (!['sale','return','delivery','fine','storage','handling','pvz','loyalty'].includes(record.kind)) throw new Error('未知财务记录类型');
    const key = `${record.file}|${record.row}`;
    if (!record.file || !record.row || recordIds.has(key)) throw new Error('账单来源行重复或缺失');
    recordIds.add(key);
    const values = Object.fromEntries(fields.map(field => [field,decimal(record[field] ?? 0)]));
    const sum = byKind[record.kind] ||= Object.fromEntries(fields.map(field=>[field,0n]));
    for (const field of fields) sum[field]+=values[field];
    recordNumbers.push({...record,...Object.fromEntries(fields.map(field=>[field,number(values[field])]))});
  }
  const amount = (kind,field) => byKind[kind]?.[field] || 0n;
  const rate = decimal(input.exchange_rate);
  if (rate<=0n) throw new Error('核算汇率须大于零');
  const cashAds = decimal(input.cash_ads_rub);
  const costs = Object.fromEntries(['overseas_handling','inbound_shipping','product_cost','reviews'].map(key=>[key,decimal(input.costs_cny?.[key])]));
  // Seller settlement already includes platform selling commissions. The raw
  // compensation/loyalty columns are disclosures, not another deduction/addition.
  const sellerSales = amount('sale','AH');
  const refund = amount('return','AH');
  const delivery = amount('delivery','AK');
  const fine = amount('fine','AO');
  const storage = amount('storage','BH');
  const payable = sellerSales-refund-delivery-fine-storage;
  const rubAfterAds = payable-cashAds;
  const cnyAfterAds = rubAfterAds*rate/SCALE;
  const totalCosts = Object.values(costs).reduce((sum,value)=>sum+value,0n);
  const profit = cnyAfterAds-totalCosts;
  const lines = [
    ['商品结算款（扣退款前）','RUB',sellerSales,'已含平台销售佣金等销售端费用'],
    ['减：退款','RUB',-refund,'按账单退货记录扣减'],
    ['减：WB 配送费用','RUB',-delivery,'包含所选月份账单内的配送费用'],
    ['减：罚款','RUB',-fine,'按本期原始账单扣减'],
    ['减：WB 仓储费','RUB',-storage,'平台仓储费用'],
    ['平台应付净额','RUB',payable,'应付账款，非银行实际到账金额','subtotal'],
    ['减：现金广告费','RUB',-cashAds,'赠送推广金单独披露，不计入现金支出'],
    ['扣广告后的货款余额','RUB',rubAfterAds,'按本期固定汇率换算','subtotal'],
    ['折合人民币','CNY',cnyAfterAds,`固定汇率：1 RUB = ${input.exchange_rate} CNY`,'subtotal'],
    ['减：海外仓操作费','CNY',-costs.overseas_handling,'按已结算商品分摊'],
    ['减：头程费用','CNY',-costs.inbound_shipping,'按核算表单件费用分摊，含补计项目'],
    ['减：采购成本','CNY',-costs.product_cost,'按核算表单件成本分摊，含补计项目'],
    ['减：测评费用','CNY',-costs.reviews,'仅计实际付费项目'],
    ['净利润（暂算）','CNY',profit,'未计表外税费、人工、租金等','profit'],
  ].map(([label,currency,value,note,tone])=>({label,currency,amount:money(value),note,tone:tone || 'detail'}));
  return {
    month:input.month,status:'provisional',exchange_rate:input.exchange_rate,
    sales_count:number(amount('sale','N')),returns_count:number(amount('return','N')),
    source_records:input.records.length,seller_sale_rub:money(sellerSales),refund_rub:money(refund),
    payable_rub:money(payable),cash_ads_rub:money(cashAds),profit_cny:money(profit),
    after_ads_cny:money(cnyAfterAds),promo_bonus_rub:money(decimal(input.promo_bonus_rub)),
    costs_cny:Object.fromEntries(Object.entries(costs).map(([key,value])=>[key,money(value)])),
    lines,records:recordNumbers,sources:input.sources || [],notes:input.notes || [],analysis:monthlyFinanceAnalysis(input),
  };
}

export function saveMonthlyFinance(db,platform,input) {
  requirePlatform(platform);
  if (input.platform!==platform) throw new Error('核算数据与所选平台不一致');
  const calculated = calculateMonthlyFinance(input);
  const payload = JSON.stringify(input);
  const hash = createHash('sha256').update(payload).digest('hex');
  const existing = db.prepare('SELECT * FROM monthly_financial_reports WHERE platform=? AND month=?').get(platform,input.month);
  if (existing) {
    if (existing.content_hash!==hash) throw new Error('该平台该月份已有另一份核算，请先核对差异');
    return {...calculated,id:existing.id,platform,created_at:existing.created_at,inserted:false};
  }
  const createdAt = new Date().toISOString();
  const result=db.prepare('INSERT INTO monthly_financial_reports(platform,month,payload_json,content_hash,created_at) VALUES(?,?,?,?,?)')
    .run(platform,input.month,payload,hash,createdAt);
  return {...calculated,id:Number(result.lastInsertRowid),platform,created_at:createdAt,inserted:true};
}

export function listMonthlyFinance(db,platform) {
  requirePlatform(platform);
  return db.prepare('SELECT * FROM monthly_financial_reports WHERE platform=? ORDER BY month DESC').all(platform).map(row=>{
    const {records,lines,notes,sources,analysis,...summary}=calculateMonthlyFinance(JSON.parse(row.payload_json));
    return {...summary,id:row.id,platform,created_at:row.created_at};
  });
}
export function getMonthlyFinance(db,platform,month) {
  requirePlatform(platform);
  const row=db.prepare('SELECT * FROM monthly_financial_reports WHERE platform=? AND month=?').get(platform,month);
  return row ? {...calculateMonthlyFinance(JSON.parse(row.payload_json)),id:row.id,platform,created_at:row.created_at} : null;
}

export function enrichMonthlyFinance(db,platform,input,expectedHash) {
  requirePlatform(platform);
  if(input.platform!==platform)throw new Error('核算数据与所选平台不一致');
  const existing=db.prepare('SELECT * FROM monthly_financial_reports WHERE platform=? AND month=?').get(platform,input.month);
  if(!existing)throw new Error('待完善的月度核算不存在');
  const value=calculateMonthlyFinance(input),previous=calculateMonthlyFinance(JSON.parse(existing.payload_json));
  if(!value.analysis || value.profit_cny!==previous.profit_cny || value.payable_rub!==previous.payable_rub || value.source_records!==previous.source_records)throw new Error('分析补充改变了原核算结果，请先核对');
  const payload=JSON.stringify(input),hash=createHash('sha256').update(payload).digest('hex');
  if(hash===existing.content_hash)return {changed:false,report:value};
  if(existing.content_hash!==expectedHash)throw new Error('核算记录已更新，请重新读取');
  db.prepare('INSERT INTO monthly_financial_report_versions(report_id,payload_json,content_hash,saved_at) VALUES(?,?,?,?)').run(existing.id,existing.payload_json,existing.content_hash,new Date().toISOString());
  db.prepare('UPDATE monthly_financial_reports SET payload_json=?,content_hash=? WHERE id=?').run(payload,hash,existing.id);
  return {changed:true,report:value};
}
