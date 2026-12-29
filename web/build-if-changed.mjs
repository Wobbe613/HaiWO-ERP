import {createHash} from 'node:crypto';
import {existsSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';

process.chdir(import.meta.dirname);
const hash = createHash('sha256');
function include(file) {
  hash.update(file).update('\0').update(readFileSync(file)).update('\0');
}
function walk(dir) {
  for (const entry of readdirSync(dir, {withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (entry.isFile()) include(file);
  }
}
walk('src');
if (existsSync('public')) walk('public');
for (const file of ['index.html','package.json','package-lock.json','vite.config.js']) include(file);
const stamp='dist/.source-version';
const version=hash.digest('hex');
if (!existsSync('dist/index.html') || !existsSync(stamp) || readFileSync(stamp,'utf8')!==version) {
  execFileSync(process.execPath,['node_modules/vite/bin/vite.js','build'],{stdio:'inherit'});
  writeFileSync(stamp,version);
} else {
  console.log('前端与本地源码一致，跳过构建。');
}
