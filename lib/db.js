/* =========================================================
   ProFlow · 云端数据层（libSQL / Turso）
   ---------------------------------------------------------
   - 本地：不配 TURSO_* 时落到 file:./data/proflow-cloud.db
   - 云端：配 TURSO_DATABASE_URL + TURSO_AUTH_TOKEN → Turso
   - 提供 all/get/run 三个 await 辅助（行对象按列名取值）
   - ensureReady()：幂等建表 + 首次种子（冷启动跑一次）
   说明：这是 proflow-api/server.js 的「云端孪生」，只含可上云的
        MVP 能力（auth/users/projects/tasks/stats/activity/
        resources/github）。笔记 + Hermes 为本地功能，不在此列。
   ========================================================= */
const { createClient } = require('@libsql/client');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

/* ---------- 客户端（惰性单例） ---------- */
let _client = null;
function client() {
  if (_client) return _client;
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (url) {
    _client = createClient(authToken ? { url, authToken } : { url });
  } else {
    // 本地回退：file: 库，方便不连 Turso 也能测云端后端
    const dir = path.join(__dirname, '..', 'data');
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
    _client = createClient({ url: 'file:' + path.join(dir, 'proflow-cloud.db') });
  }
  return _client;
}

/* ---------- await 辅助 ---------- */
async function all(sql, args = []) {
  const r = await client().execute({ sql, args });
  return r.rows;
}
async function get(sql, args = []) {
  const r = await client().execute({ sql, args });
  return r.rows[0] || null;
}
async function run(sql, args = []) {
  const r = await client().execute({ sql, args });
  return {
    lastInsertRowid: r.lastInsertRowid != null ? Number(r.lastInsertRowid) : null,
    rowsAffected: r.rowsAffected,
  };
}

/* ---------- 密码哈希（与本地版一致：scrypt 加盐） ---------- */
function hashPassword(password, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}
function verifyPassword(password, salt, expected) {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex'), b = Buffer.from(expected, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const AVATAR_COLORS = ['#6366f1', '#ec4899', '#14b8a6', '#f59e0b', '#8b5cf6', '#ef4444', '#0ea5e9'];
function pickColor() { return AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)]; }

/* ---------- 幂等建表 + 首次种子 ---------- */
let _ready = null;
function ensureReady() { if (!_ready) _ready = init().catch(e => { _ready = null; throw e; }); return _ready; }

async function init() {
  await client().executeMultiple(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      pass_salt TEXT NOT NULL,
      pass_hash TEXT NOT NULL,
      role TEXT DEFAULT '成员',
      color TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      status TEXT DEFAULT '进行中',
      color TEXT DEFAULT '',
      owner_id INTEGER,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      project TEXT DEFAULT '',
      project_id INTEGER,
      priority TEXT DEFAULT '',
      due TEXT DEFAULT '',
      category TEXT DEFAULT '进行中',
      status TEXT DEFAULT '待办',
      done INTEGER DEFAULT 0,
      creator_id INTEGER,
      assignee_id INTEGER,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      action TEXT,
      entity_type TEXT,
      entity_id INTEGER,
      summary TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS resources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL DEFAULT 'link',
      title TEXT NOT NULL,
      url TEXT NOT NULL DEFAULT '',
      project TEXT DEFAULT '',
      note TEXT DEFAULT '',
      created_by INTEGER,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS project_repo_bind (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project TEXT NOT NULL,
      owner TEXT NOT NULL,
      repo TEXT NOT NULL,
      created_by INTEGER,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(project, owner, repo)
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);
  await seed();
}

async function seed() {
  const c = await get('SELECT COUNT(*) AS c FROM users');
  if (c && c.c > 0) return;
  const pwd = process.env.SEED_PASSWORD || 'proflow123';
  const seedUsers = [
    ['吴彤彤', '2974289698@qq.com', '项目负责人', ''],
    ['王同学', 'wang@example.com', '前端开发', AVATAR_COLORS[0]],
    ['陈晨', 'chen@example.com', 'UI 设计师', AVATAR_COLORS[1]],
    ['李老师', 'teacher@example.com', '毕设导师', AVATAR_COLORS[2]],
  ];
  for (const [name, email, role, color] of seedUsers) {
    const { salt, hash } = hashPassword(pwd);
    await run('INSERT INTO users (name,email,pass_salt,pass_hash,role,color) VALUES (?,?,?,?,?,?)',
      [name, email, salt, hash, role, color]);
  }
  const owner = await get('SELECT id FROM users ORDER BY id ASC LIMIT 1');
  if (!owner) return;
  // 种子项目 + 任务（让团队一进来就有内容可看）
  const seedProjects = [
    ['毕设平台', '基于图表库的可交互数据可视化系统', '进行中', AVATAR_COLORS[3]],
    ['作品集', '响应式重做个人作品集首页与展示页', '进行中', AVATAR_COLORS[0]],
    ['学习', '课程作业与日常学习任务', '进行中', AVATAR_COLORS[2]],
  ];
  const projIds = {};
  for (const [name, desc, status, color] of seedProjects) {
    const r = await run('INSERT INTO projects (name,description,status,color,owner_id) VALUES (?,?,?,?,?)',
      [name, desc, status, color, owner.id]);
    projIds[name] = r.lastInsertRowid;
  }
  const seedTasks = [
    ['编写数据图表组件文档', '毕设平台', '紧急', '今天', '高优先级', '进行中', 0],
    ['提交《网页设计》课程作业', '学习', '重要', '6/24', '高优先级', '待办', 0],
    ['完成作品集首页响应式适配', '作品集', '紧急', '明天', '高优先级', '进行中', 0],
    ['和导师沟通毕设进度', '毕设平台', '沟通', '6/25', '进行中', '待评审', 0],
    ['整理本周学习笔记', '学习', '', '本周', '进行中', '已完成', 1],
  ];
  for (const [title, proj, priority, due, category, status, done] of seedTasks) {
    await run(
      'INSERT INTO tasks (title,project,project_id,priority,due,category,status,done,creator_id,assignee_id) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [title, proj, projIds[proj] || null, priority, due, category, status, done, owner.id, owner.id]
    );
  }
}

/* ---------- settings 键值（云端存 GitHub PAT 等，替代本地 json 文件） ---------- */
async function getSetting(key) {
  const r = await get('SELECT value FROM settings WHERE key = ?', [key]);
  return r ? r.value : '';
}
async function setSetting(key, value) {
  await run('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value || '']);
}

module.exports = {
  client, all, get, run,
  hashPassword, verifyPassword, pickColor, AVATAR_COLORS,
  ensureReady, getSetting, setSetting,
};
