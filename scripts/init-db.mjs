/* 初始化 / 重置 ProFlow 云端数据库（建表 + 种子）
   用法：
     1) 先在 .env 里填好 TURSO_DATABASE_URL / TURSO_AUTH_TOKEN / SEED_PASSWORD
        （不填 TURSO_* 则初始化本地 file:./data/proflow-cloud.db）
     2) node scripts/init-db.mjs
   说明：建表幂等；种子仅在 users 表为空时写入。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

// 轻量加载 .env（无需 dotenv 依赖）
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const db = require('../lib/db.js');
(async () => {
  try {
    await db.ensureReady();
    const u = await db.get('SELECT COUNT(*) c FROM users');
    const t = await db.get('SELECT COUNT(*) c FROM tasks');
    const p = await db.get('SELECT COUNT(*) c FROM projects');
    console.log('✅ 数据库就绪：用户 ' + u.c + ' · 项目 ' + p.c + ' · 任务 ' + t.c);
    console.log('   目标：' + (process.env.TURSO_DATABASE_URL || 'file:./data/proflow-cloud.db'));
    if (!process.env.SEED_PASSWORD) console.log('⚠️  未设置 SEED_PASSWORD，种子账号用了默认密码 proflow123，请尽快修改！');
    process.exit(0);
  } catch (e) {
    console.error('❌ 初始化失败：', e.message);
    process.exit(1);
  }
})();
