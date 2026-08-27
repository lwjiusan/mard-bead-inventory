import fs from 'node:fs';
import vm from 'node:vm';

const requiredFiles = [
  'public/index.html',
  'src/index.js',
  'src/security.js',
  'src/email.js',
  'src/mard-codes.js',
  'migrations/0001_initial.sql',
  'wrangler.jsonc',
  'DEPLOY_WITH_CODEX.md',
];

for (const file of requiredFiles) {
  if (!fs.existsSync(file)) throw new Error(`缺少文件：${file}`);
}

const html = fs.readFileSync('public/index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
if (!scripts.length) throw new Error('页面中没有找到JavaScript');
for (const script of scripts) new vm.Script(script, {filename:'public/index.html'});

const htmlIds = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
const duplicateIds = htmlIds.filter((id, index) => htmlIds.indexOf(id) !== index);
if (duplicateIds.length) throw new Error(`页面存在重复ID：${[...new Set(duplicateIds)].join(',')}`);
const referencedIds = [...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map(match => match[1]);
const missingIds = [...new Set(referencedIds.filter(id => !htmlIds.includes(id)))];
if (missingIds.length) throw new Error(`JavaScript引用了不存在的页面元素：${missingIds.join(',')}`);

for (const text of ['52×52','78×78','104×104','我的拼豆库存','批量入库','确认制作并扣除库存']) {
  if (!html.includes(text)) throw new Error(`页面缺少功能：${text}`);
}

const worker = fs.readFileSync('src/index.js', 'utf8');
for (const route of ['/api/auth/register','/api/auth/login','/api/inventory/batch-add','/api/projects/commit','/api/projects/undo']) {
  if (!worker.includes(route)) throw new Error(`Worker缺少接口：${route}`);
}

await import(new URL('../src/security.js', import.meta.url));
await import(new URL('../src/email.js', import.meta.url));
await import(new URL('../src/index.js', import.meta.url));
console.log('项目结构、页面脚本和Worker模块校验通过');
