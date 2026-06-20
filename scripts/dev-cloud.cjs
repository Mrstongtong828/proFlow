/* 本地运行「云端后端」（无需 vercel CLI / 不连 Turso）
   把 api/[...path].js 这个 serverless 函数挂到本地 http 服务，
   数据落到 file:./data/proflow-cloud.db，方便本地验证云端逻辑。
   用法： node scripts/dev-cloud.cjs   （默认端口 8788） */
const http = require('http');
const path = require('path');
const fs = require('fs');

// 轻量加载 .env（若存在）
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const handler = require('../api/[...path].js');
const PORT = parseInt(process.env.DEV_CLOUD_PORT || '8788', 10);

http.createServer((req, res) => handler(req, res)).listen(PORT, '127.0.0.1', () => {
  console.log('云端后端(本地模拟) 已启动: http://127.0.0.1:' + PORT);
  console.log('数据库: ' + (process.env.TURSO_DATABASE_URL || 'file:./data/proflow-cloud.db'));
});
