import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { installMonthlyFinance,calculateMonthlyFinance,saveMonthlyFinance } from '../src/domain/monthly-finance.js';

const inputPath=process.argv[2];
if (!inputPath) throw new Error('请提供经过核对的月度核算数据文件');
const input=JSON.parse(fs.readFileSync(inputPath,'utf8'));
const calculated=calculateMonthlyFinance(input);
if (Number(input.expected_profit_cny)!==calculated.profit_cny) throw new Error('计算结果与已核对利润不一致，未写入');
if (process.argv.includes('--check')) {
  console.log(JSON.stringify({checked:true,month:input.month,records:calculated.source_records,profit_cny:calculated.profit_cny}));
  process.exit(0);
}
const root=fileURLToPath(new URL('../../',import.meta.url));
const db=new DatabaseSync(path.join(root,'server/data/erp.db'));
db.exec('PRAGMA busy_timeout=10000');
try {
  const backupDir=path.join(root,'backups/monthly-finance-20261106');
  fs.mkdirSync(backupDir,{recursive:true});
  const backupFile=path.join(backupDir,'erp-before-monthly-finance.db');
  if (!fs.existsSync(backupFile)) db.exec(`VACUUM INTO '${backupFile.replaceAll("'","''")}'`);
  const cacheCounts=()=>['orders','sales','stocks','finance'].map(table=>db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n);
  const before=cacheCounts();
  db.exec('BEGIN IMMEDIATE');
  try {
    installMonthlyFinance(db);
    const report=saveMonthlyFinance(db,input.platform,input);
    if (report.inserted) db.prepare('INSERT INTO audit_logs(action,entity_type,entity_id,detail_json,created_at) VALUES(?,?,?,?,?)')
      .run('monthly_finance.import','monthly_financial_report',String(report.id),JSON.stringify({platform:input.platform,month:input.month,records:report.source_records,profit_cny:report.profit_cny,sources:input.sources.map(s=>s.name)}),new Date().toISOString());
    if (JSON.stringify(before)!==JSON.stringify(cacheCounts())) throw new Error('平台缓存数量发生意外变化');
    db.exec('COMMIT');
    console.log(JSON.stringify({id:report.id,month:report.month,platform:report.platform,inserted:report.inserted,records:report.source_records,profit_cny:report.profit_cny,backup:backupFile}));
  } catch(e) { db.exec('ROLLBACK');throw e; }
} finally {db.close();}
