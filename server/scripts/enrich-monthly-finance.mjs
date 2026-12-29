import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { installMonthlyFinance,calculateMonthlyFinance,enrichMonthlyFinance } from '../src/domain/monthly-finance.js';
const input=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const value=calculateMonthlyFinance(input);
if(value.profit_cny!==Number(input.expected_profit_cny))throw new Error('核算结果变化，未写入');
if(process.argv.includes('--check')){console.log(JSON.stringify({profit_cny:value.profit_cny,modes:value.analysis.by_fulfillment,sku:value.analysis.by_sku.map(r=>({sku:r.sku,sales:r.sales_count,profit:r.profit_cny}))}));process.exit(0);}
const root=fileURLToPath(new URL('../../',import.meta.url));
const db=new DatabaseSync(path.join(root,'server/data/erp.db'));db.exec('PRAGMA busy_timeout=10000');
try{
 const dir=path.join(root,'backups/finance-breakdown-20261106');fs.mkdirSync(dir,{recursive:true});const backup=path.join(dir,'erp-before-breakdown.db');
 if(!fs.existsSync(backup))db.exec(`VACUUM INTO '${backup.replaceAll("'","''")}'`);
 db.exec('BEGIN IMMEDIATE');
 try{
  installMonthlyFinance(db);
  const before=db.prepare('SELECT content_hash FROM monthly_financial_reports WHERE platform=? AND month=?').get(input.platform,input.month);
  const result=enrichMonthlyFinance(db,input.platform,input,before.content_hash);
  if(result.changed)db.prepare('INSERT INTO audit_logs(action,entity_type,entity_id,detail_json,created_at) VALUES(?,?,?,?,?)').run('monthly_finance.enrich','monthly_financial_report',input.platform+':'+input.month,JSON.stringify({sku:result.report.analysis.by_sku.length,profit_cny:result.report.profit_cny}),new Date().toISOString());
  db.exec('COMMIT');console.log(JSON.stringify({changed:result.changed,month:input.month,profit_cny:result.report.profit_cny,versions:db.prepare('SELECT COUNT(*) n FROM monthly_financial_report_versions').get().n}));
 }catch(e){db.exec('ROLLBACK');throw e;}
}finally{db.close();}
