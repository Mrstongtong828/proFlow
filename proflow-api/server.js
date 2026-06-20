/* ============================================================
   ProFlow · 团队任务后端 API（Node + node:sqlite，零依赖）
   ------------------------------------------------------------
   第 2 步升级：从「单机任务持久化」走向「多用户团队系统」。
     · 用户系统     —— 注册 / 登录，scrypt 加盐哈希（node:crypto，零依赖）
     · 会话认证     —— Bearer Token 会话，受保护接口需登录
     · 任务归属     —— 单一共享工作区；任务有「发布者」与「指派对象」
                       「发布任务」语义 = 指派给指定成员

   接口总览：
     GET    /health                健康检查
     —— 认证 ——
     POST   /api/auth/register     注册 { name, email, password } → { user, token }
     POST   /api/auth/login        登录 { email, password }       → { user, token }
     POST   /api/auth/logout       登出（销毁当前会话）
     GET    /api/auth/me           当前登录用户
     —— 成员 ——（需登录）
     GET    /api/users             成员列表（用于「指派给」下拉）
     —— 任务 ——（需登录；共享工作区，全员可见）
     GET    /api/tasks             任务列表（?mine=1 仅看指派给我的）
     POST   /api/tasks             发布任务 { title, ..., assignee_id }
     PATCH  /api/tasks/:id         更新任务（发布者或被指派者可改）
     DELETE /api/tasks/:id         删除任务（仅发布者）
   ============================================================ */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

/* ---------- 配置 ---------- */
const PORT = parseInt(process.env.PROFLOW_API_PORT || '8787', 10);
const HOST = '127.0.0.1';
const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'proflow.db');
const SESSION_DAYS = 30;                       // 会话有效期（天）

/* ---------- 笔记：Obsidian 仓库配置 ---------- */
// 优先环境变量 PROFLOW_VAULT，其次 vault.config.json
function loadVaultPath() {
  if (process.env.PROFLOW_VAULT) return process.env.PROFLOW_VAULT;
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'vault.config.json'), 'utf8'));
    return cfg.vaultPath || '';
  } catch { return ''; }
}
// VAULT 运行时可切换（前端「一键连接」会改它），故用 let。
let VAULT = loadVaultPath();
function vaultOk(p) { try { return !!p && fs.existsSync(p) && fs.statSync(p).isDirectory(); } catch { return false; } }
let VAULT_OK = vaultOk(VAULT);
// 这些点目录是 Obsidian / 工具的内部数据，不对外暴露
const HIDDEN_DIRS = new Set(['.obsidian', '.git', '.trash', '.claudian', 'node_modules', '.smart-env']);
// 可作为图片/附件直接内联展示的扩展名 → MIME
const ASSET_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
};

/* ---------- 切换当前连接的 Obsidian 仓库（持久化到 vault.config.json） ---------- */
function setVault(newPath) {
  if (!vaultOk(newPath)) return { ok: false, error: '路径不存在或不是文件夹：' + newPath };
  VAULT = newPath;
  VAULT_OK = true;
  try {
    fs.writeFileSync(path.join(__dirname, 'vault.config.json'),
      JSON.stringify({ vaultPath: newPath, _note: '当前连接的 Obsidian 仓库（由前端「连接」按钮写入）' }, null, 2), 'utf8');
  } catch (e) { /* 持久化失败不阻断本次切换 */ }
  return { ok: true, vault: VAULT, name: path.basename(VAULT) };
}

/* ---------- 枚举本机 Obsidian 登记过的仓库（读 obsidian.json） ---------- */
function detectObsidianVaults() {
  const out = [];
  const appdata = process.env.APPDATA;
  if (!appdata) return out;
  const jsonPath = path.join(appdata, 'obsidian', 'obsidian.json');
  try {
    const cfg = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    const vaults = cfg.vaults || {};
    for (const k of Object.keys(vaults)) {
      const p = vaults[k].path;
      if (p) out.push({ path: p, name: path.basename(p), exists: vaultOk(p) });
    }
  } catch { /* 没装 Obsidian 桌面端 / 读不到，返回空 */ }
  return out;
}

/* ---------- 把 ![[文件名]] 这类引用解析为仓库内真实图片路径 ----------
   Obsidian 允许只写文件名（如 ![[Pasted image.png]]），实际文件可能在 附件/ 子目录。
   这里先按相对路径直接命中，命中不到再做「全库按文件名查找」回退。 */
let _assetIndex = null, _assetIndexAt = 0;
function buildAssetIndex() {
  const map = {};   // 小写文件名 -> 相对路径
  if (!VAULT_OK) return map;
  (function walk(dir, prefix) {
    let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.') || HIDDEN_DIRS.has(e.name)) continue;
      const rel = prefix ? prefix + '/' + e.name : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), rel);
      else if (ASSET_MIME[path.extname(e.name).toLowerCase()]) {
        const key = e.name.toLowerCase();
        if (!(key in map)) map[key] = rel;   // 同名取第一个
      }
    }
  })(VAULT, '');
  return map;
}
function resolveAsset(ref) {
  if (typeof ref !== 'string' || !ref.trim() || !VAULT_OK) return null;
  let rel = ref.replace(/\\/g, '/').replace(/^\/+/, '').split('#')[0].split('|')[0].trim();
  if (!rel) return null;
  if (!ASSET_MIME[path.extname(rel).toLowerCase()]) return null;   // 只服务图片类
  const segs = rel.split('/');
  for (const s of segs) { if (s === '..' || s === '.' || s.startsWith('.') || HIDDEN_DIRS.has(s)) return null; }
  // 1) 直接按相对路径命中
  let abs = path.resolve(VAULT, rel);
  const root = path.resolve(VAULT) + path.sep;
  if (abs.startsWith(root) && fs.existsSync(abs)) return { abs, rel };
  // 2) 全库按文件名回退（带 1 秒缓存，避免频繁全盘扫描）
  const now = Date.now();
  if (!_assetIndex || now - _assetIndexAt > 1000) { _assetIndex = buildAssetIndex(); _assetIndexAt = now; }
  const hit = _assetIndex[path.basename(rel).toLowerCase()];
  if (hit) { abs = path.resolve(VAULT, hit); if (abs.startsWith(root) && fs.existsSync(abs)) return { abs, rel: hit }; }
  return null;
}

/* ---------- GitHub 联动：个人访问令牌（PAT）配置 ---------- */
// 路线：PAT + 轮询（零依赖，本机可真实跑通，跳过 OAuth/Webhook）。
// 令牌来源优先级：环境变量 PROFLOW_GH_TOKEN > github.config.json。
// 运行时可通过 POST /api/github/token 写入 github.config.json 并热更新。
const GH_API = 'https://api.github.com';
const GH_CONFIG_PATH = path.join(__dirname, 'github.config.json');
function loadGhToken() {
  if (process.env.PROFLOW_GH_TOKEN) return process.env.PROFLOW_GH_TOKEN.trim();
  try {
    const cfg = JSON.parse(fs.readFileSync(GH_CONFIG_PATH, 'utf8'));
    return (cfg.token || '').trim();
  } catch { return ''; }
}
let GH_TOKEN = loadGhToken();
function saveGhToken(token) {
  fs.writeFileSync(GH_CONFIG_PATH, JSON.stringify({ token: token }, null, 2), 'utf8');
  GH_TOKEN = (token || '').trim();
}

// 统一封装 GitHub REST 调用：自动带令牌与必需请求头，返回 { status, ok, body, rate }。
// 未配置令牌时返回 { noToken:true }，由路由转成友好提示。
async function gh(apiPath, opts) {
  if (!GH_TOKEN) return { noToken: true };
  opts = opts || {};
  let r;
  try {
    r = await fetch(GH_API + apiPath, {
      method: opts.method || 'GET',
      headers: Object.assign({
        'Authorization': 'Bearer ' + GH_TOKEN,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'ProFlow-API',
      }, opts.headers || {}),
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e) {
    return { networkError: e.message };
  }
  let body = null;
  try { body = await r.json(); } catch { body = null; }
  return {
    status: r.status,
    ok: r.ok,
    body,
    rate: {
      remaining: r.headers.get('x-ratelimit-remaining'),
      limit: r.headers.get('x-ratelimit-limit'),
    },
  };
}

/* ---------- 初始化数据库 ---------- */
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT    NOT NULL,
    email         TEXT    NOT NULL UNIQUE,
    pass_salt     TEXT    NOT NULL,
    pass_hash     TEXT    NOT NULL,
    role          TEXT    DEFAULT '成员',
    color         TEXT    DEFAULT '',
    created_at    TEXT    DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT    PRIMARY KEY,
    user_id    INTEGER NOT NULL,
    created_at TEXT    DEFAULT (datetime('now','localtime')),
    expires_at TEXT    NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    title      TEXT    NOT NULL,
    project    TEXT    DEFAULT '',
    priority   TEXT    DEFAULT '',
    due        TEXT    DEFAULT '',
    category   TEXT    DEFAULT '进行中',
    done       INTEGER DEFAULT 0,
    created_at TEXT    DEFAULT (datetime('now','localtime')),
    updated_at TEXT    DEFAULT (datetime('now','localtime'))
  );
`);

/* ---------- 迁移：给老的 tasks 表补上归属字段 ---------- */
// 第 1 步建的 tasks 表没有 creator_id / assignee_id，这里按需 ALTER 补列，
// 保留已有任务不丢失（SQLite 支持 ADD COLUMN）。
function ensureColumn(table, col, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    return true;
  }
  return false;
}
ensureColumn('tasks', 'creator_id',  'creator_id  INTEGER');
ensureColumn('tasks', 'assignee_id', 'assignee_id INTEGER');

/* ---------- GitHub 联动：项目 ↔ 仓库绑定表 ---------- */
// 当前项目以「名称」标识（前端项目卡片是写死的字符串），故按项目名绑定。
// 一个项目可绑定多个仓库（微服务团队适用），同一仓库不重复绑到同一项目。
db.exec(`
  CREATE TABLE IF NOT EXISTS project_repo_bind (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    project    TEXT    NOT NULL,
    owner      TEXT    NOT NULL,
    repo       TEXT    NOT NULL,
    created_by INTEGER,
    created_at TEXT    DEFAULT (datetime('now','localtime')),
    UNIQUE(project, owner, repo)
  );
`);

/* ---------- 资料中心：外部资源收录表 ---------- */
// kind: tencent_doc(腾讯文档) | ima(IMA知识库) | local(本地文件/夹) | link(普通链接)
// 单一共享工作区：全员可见；URL 类资源不读内容，只做收录 + 打开 + 内嵌预览。
db.exec(`
  CREATE TABLE IF NOT EXISTS resources (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    kind       TEXT    NOT NULL DEFAULT 'link',
    title      TEXT    NOT NULL,
    url        TEXT    NOT NULL DEFAULT '',
    project    TEXT    DEFAULT '',
    note       TEXT    DEFAULT '',
    created_by INTEGER,
    created_at TEXT    DEFAULT (datetime('now','localtime'))
  );
`);

/* ---------- MVP：项目实体 + 活动日志 ---------- */
// 项目（Project）：tasks 此前只把 project 当文本标签，这里升级为独立实体。
// 进度不落库，按下属任务完成率实时聚合（见 PROJECT_SELECT）。
db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,
    description TEXT    DEFAULT '',
    status      TEXT    DEFAULT '进行中',     -- 进行中 / 已完成 / 已归档
    color       TEXT    DEFAULT '',
    owner_id    INTEGER,
    created_at  TEXT    DEFAULT (datetime('now','localtime')),
    updated_at  TEXT    DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS activity (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER,
    action      TEXT,                          -- create / update / complete / delete
    entity_type TEXT,                          -- task / project
    entity_id   INTEGER,
    summary     TEXT,                          -- 「发布了任务《X》」
    created_at  TEXT    DEFAULT (datetime('now','localtime'))
  );
`);
// 给 tasks 补「项目外键」与「看板状态」两列（保留原 project 文本列做显示冗余）
ensureColumn('tasks', 'project_id', 'project_id INTEGER');
ensureColumn('tasks', 'status',     "status TEXT DEFAULT '待办'");

/* ---------- 密码哈希（scrypt 加盐，零依赖） ---------- */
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

/* ---------- 头像配色（与 team.html 一致的调色板） ---------- */
const AVATAR_COLORS = ['#6366f1', '#ec4899', '#14b8a6', '#f59e0b', '#8b5cf6', '#ef4444', '#0ea5e9'];
function pickColor() { return AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)]; }

/* ---------- 种子数据：首次启动建演示成员 + 把老任务归到负责人 ---------- */
function seedIfEmpty() {
  const { c } = db.prepare('SELECT COUNT(*) AS c FROM users').get();
  if (c === 0) {
    // 演示成员（密码统一 proflow123，方便课堂演示登录）
    const seedUsers = [
      ['吴彤彤', '2974289698@qq.com',     '项目负责人', ''],
      ['王同学', 'wang@example.com',       '前端开发',   AVATAR_COLORS[0]],
      ['陈晨',   'chen@example.com',       'UI 设计师',  AVATAR_COLORS[1]],
      ['李老师', 'teacher@example.com',    '毕设导师',   AVATAR_COLORS[2]],
    ];
    const ins = db.prepare(
      'INSERT INTO users (name, email, pass_salt, pass_hash, role, color) VALUES (?,?,?,?,?,?)'
    );
    for (const [name, email, role, color] of seedUsers) {
      const { salt, hash } = hashPassword('proflow123');
      ins.run(name, email, salt, hash, role, color);
    }
    console.log('已写入 ' + seedUsers.length + ' 名演示成员（初始密码均为 proflow123）');
  }

  // 老任务（第 1 步留下的）若无归属，统一挂到 1 号成员（负责人），并补种子任务
  const owner = db.prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1').get();
  if (owner) {
    db.prepare('UPDATE tasks SET creator_id = ?, assignee_id = ? WHERE creator_id IS NULL')
      .run(owner.id, owner.id);
  }

  const { t } = db.prepare('SELECT COUNT(*) AS t FROM tasks').get();
  if (t === 0 && owner) {
    const seed = [
      ['编写数据图表组件文档',   '毕设平台', '紧急', '今天', '高优先级', 0],
      ['提交《网页设计》课程作业', '学习',    '重要', '6/24', '高优先级', 0],
      ['完成作品集首页响应式适配', '作品集',  '紧急', '明天', '高优先级', 0],
      ['和导师沟通毕设进度',      '沟通',    '沟通', '6/25', '进行中', 0],
      ['整理本周学习笔记',        '日常',    '',     '本周', '进行中', 0],
    ];
    const ins = db.prepare(
      'INSERT INTO tasks (title, project, priority, due, category, done, creator_id, assignee_id) VALUES (?,?,?,?,?,?,?,?)'
    );
    for (const row of seed) ins.run(...row, owner.id, owner.id);
    console.log('已写入 ' + seed.length + ' 条演示任务作为种子数据');
  }
}
seedIfEmpty();

/* ---------- MVP 迁移：把 tasks 里的项目文本升级为 projects 行 ---------- */
// 幂等：只在 projects 为空时从历史任务的 project 文本建项目，并回填 project_id；
// 看板 status 也从历史的 done/category 推断一次（仅对尚未赋值的行）。
function migrateProjectsAndStatus() {
  const owner = db.prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1').get();
  const { c } = db.prepare('SELECT COUNT(*) AS c FROM projects').get();
  if (c === 0) {
    const names = db.prepare("SELECT DISTINCT project FROM tasks WHERE project IS NOT NULL AND project <> ''").all();
    const insP = db.prepare('INSERT INTO projects (name, owner_id, color) VALUES (?,?,?)');
    for (const row of names) insP.run(row.project, owner ? owner.id : null, pickColor());
    if (names.length) console.log('已从历史任务迁移 ' + names.length + ' 个项目');
  }
  // 回填 tasks.project_id（按同名项目匹配），仅处理尚未关联的行
  const projs = db.prepare('SELECT id, name FROM projects').all();
  const upd = db.prepare('UPDATE tasks SET project_id = ? WHERE project = ? AND (project_id IS NULL OR project_id = 0)');
  for (const p of projs) upd.run(p.id, p.name);
  // 回填看板状态：已完成 → 已完成；其余 → 进行中。仅处理空状态的历史行。
  db.prepare("UPDATE tasks SET status = '已完成' WHERE done = 1 AND (status IS NULL OR status = '' OR status = '待办')").run();
  db.prepare("UPDATE tasks SET status = '进行中' WHERE done = 0 AND (status IS NULL OR status = '')").run();
}
migrateProjectsAndStatus();

/* ---------- 数据访问 ---------- */
const Q = {
  userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
  userById:    db.prepare('SELECT * FROM users WHERE id = ?'),
  userList:    db.prepare('SELECT id, name, email, role, color FROM users ORDER BY id ASC'),
  insertUser:  db.prepare('INSERT INTO users (name, email, pass_salt, pass_hash, role, color) VALUES (?,?,?,?,?,?)'),

  insertSession: db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)'),
  sessionByToken: db.prepare('SELECT * FROM sessions WHERE token = ?'),
  delSession:  db.prepare('DELETE FROM sessions WHERE token = ?'),
  delExpired:  db.prepare("DELETE FROM sessions WHERE expires_at < datetime('now','localtime')"),

  taskGet:  db.prepare('SELECT * FROM tasks WHERE id = ?'),
  taskDel:  db.prepare('DELETE FROM tasks WHERE id = ?'),
  taskInsert: db.prepare(
    'INSERT INTO tasks (title, project, project_id, priority, due, category, status, creator_id, assignee_id) VALUES (?,?,?,?,?,?,?,?,?)'
  ),

  projGet:    db.prepare('SELECT * FROM projects WHERE id = ?'),
  projByName: db.prepare('SELECT * FROM projects WHERE name = ?'),
  projInsert: db.prepare('INSERT INTO projects (name, description, status, color, owner_id) VALUES (?,?,?,?,?)'),
  projDel:    db.prepare('DELETE FROM projects WHERE id = ?'),
  // 删除项目时把下属任务的关联清空（不级联删任务）
  taskUnlinkProject: db.prepare('UPDATE tasks SET project_id = NULL WHERE project_id = ?'),

  actInsert:  db.prepare('INSERT INTO activity (user_id, action, entity_type, entity_id, summary) VALUES (?,?,?,?,?)'),

  bindList:   db.prepare('SELECT * FROM project_repo_bind ORDER BY id ASC'),
  bindByProj: db.prepare('SELECT * FROM project_repo_bind WHERE project = ? ORDER BY id ASC'),
  bindGet:    db.prepare('SELECT * FROM project_repo_bind WHERE id = ?'),
  bindInsert: db.prepare('INSERT INTO project_repo_bind (project, owner, repo, created_by) VALUES (?,?,?,?)'),
  bindDel:    db.prepare('DELETE FROM project_repo_bind WHERE id = ?'),

  resInsert:  db.prepare('INSERT INTO resources (kind, title, url, project, note, created_by) VALUES (?,?,?,?,?,?)'),
  resGet:     db.prepare('SELECT * FROM resources WHERE id = ?'),
  resDel:     db.prepare('DELETE FROM resources WHERE id = ?'),
};

// 资料列表：联表带出添加人姓名
const RES_SELECT = `
  SELECT r.*, u.name AS creator_name
  FROM resources r
  LEFT JOIN users u ON u.id = r.created_by
`;
const Q_resList = db.prepare(RES_SELECT + ' ORDER BY r.id DESC');
const Q_resFull = db.prepare(RES_SELECT + ' WHERE r.id = ?');

// 按 URL 自动识别资源类型（前端也可显式指定 kind 覆盖）
function classifyResource(url) {
  const u = (url || '').toLowerCase();
  if (/docs\.qq\.com|doc\.weixin\.qq\.com/.test(u)) return 'tencent_doc';
  if (/ima\.qq\.com|imacopilot:|ima\.copilot:/.test(u)) return 'ima';
  if (/^[a-z]:\\|^file:|^\\\\/.test(u)) return 'local';
  return 'link';
}

// 任务列表：联表带出发布者 / 被指派者姓名，方便前端直接展示
const TASK_SELECT = `
  SELECT t.*,
         cu.name AS creator_name,
         au.name AS assignee_name,
         au.color AS assignee_color
  FROM tasks t
  LEFT JOIN users cu ON cu.id = t.creator_id
  LEFT JOIN users au ON au.id = t.assignee_id
`;
const Q_listAll  = db.prepare(TASK_SELECT + ' ORDER BY t.done ASC, t.id ASC');
const Q_listMine = db.prepare(TASK_SELECT + ' WHERE t.assignee_id = ? ORDER BY t.done ASC, t.id ASC');
const Q_taskFull = db.prepare(TASK_SELECT + ' WHERE t.id = ?');

// 对外整形：done 转布尔
function shapeTask(t) { return { ...t, done: !!t.done }; }
// 用户对外：绝不返回 salt/hash
function shapeUser(u) {
  return { id: u.id, name: u.name, email: u.email, role: u.role, color: u.color };
}

/* ---------- 项目：带聚合的列表查询（进度 = 已完成任务 / 总任务，实时算） ---------- */
const PROJECT_SELECT = `
  SELECT p.*,
         ou.name AS owner_name,
         (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id)                       AS task_total,
         (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.done = 1)         AS task_done,
         (SELECT COUNT(DISTINCT t.assignee_id) FROM tasks t WHERE t.project_id = p.id)   AS member_count
  FROM projects p
  LEFT JOIN users ou ON ou.id = p.owner_id
`;
const Q_projList = db.prepare(PROJECT_SELECT + ' ORDER BY p.id DESC');
const Q_projFull = db.prepare(PROJECT_SELECT + ' WHERE p.id = ?');
function shapeProject(p) {
  const total = p.task_total || 0, done = p.task_done || 0;
  return { ...p, progress: total ? Math.round(done / total * 100) : 0 };
}

/* ---------- 活动日志：列表 + 写入助手 ---------- */
const Q_actList = db.prepare(`
  SELECT a.*, u.name AS user_name, u.color AS user_color
  FROM activity a
  LEFT JOIN users u ON u.id = a.user_id
  ORDER BY a.id DESC LIMIT ?
`);
// 落一条活动；失败不阻断主流程（日志非关键路径）
function logActivity(userId, action, entityType, entityId, summary) {
  try { Q.actInsert.run(userId, action, entityType, entityId, summary); } catch (e) { /* ignore */ }
}

/* ---------- 会话 ---------- */
function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  // 存本地时间字符串，与 datetime('now','localtime') 比较口径一致
  const pad = n => String(n).padStart(2, '0');
  const exp = `${expires.getFullYear()}-${pad(expires.getMonth() + 1)}-${pad(expires.getDate())} ` +
              `${pad(expires.getHours())}:${pad(expires.getMinutes())}:${pad(expires.getSeconds())}`;
  Q.insertSession.run(token, userId, exp);
  return token;
}
// 取 token → 返回当前用户行（无效返回 null）。
// 优先 Authorization 头；回退到 ?token= 查询参数（供 <img> 等无法带头的请求，如图片资源）。
function authUser(req) {
  let token = null;
  const h = req.headers['authorization'] || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  if (m) token = m[1];
  else {
    try { token = new URL(req.url, 'http://' + HOST).searchParams.get('token'); } catch { token = null; }
  }
  if (!token) return null;
  const s = Q.sessionByToken.get(token);
  if (!s) return null;
  if (new Date(s.expires_at.replace(' ', 'T')) < new Date()) { Q.delSession.run(token); return null; }
  return Q.userById.get(s.user_id) || null;
}

/* ---------- HTTP 辅助 ---------- */
function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');   // 仅监听 127.0.0.1，本机使用
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}
function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('请求体不是合法 JSON')); }
    });
  });
}
function isEmail(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s); }

/* ---------- 笔记：仓库内安全文件操作 ---------- */
// 把前端传来的相对路径安全解析为仓库内的绝对路径。
// 任何越界（..、绝对路径逃逸、点目录、非 .md）都会被拒绝 → 返回 null。
function resolveNote(relPath, opts) {
  opts = opts || {};
  if (!VAULT_OK) return null;
  if (typeof relPath !== 'string' || !relPath.trim()) return null;
  // 统一分隔符，去掉首尾斜杠
  let rel = relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!rel) return null;
  // 必须是 .md
  if (!/\.md$/i.test(rel)) {
    if (opts.allowMissingExt) rel += '.md'; else return null;
  }
  const segs = rel.split('/');
  // 拒绝任何 . / .. / 隐藏目录段
  for (const s of segs) {
    if (s === '' || s === '.' || s === '..') return null;
    if (s.startsWith('.') || HIDDEN_DIRS.has(s)) return null;
  }
  const abs = path.resolve(VAULT, rel);
  // 最终防线：解析结果必须落在仓库目录内
  const root = path.resolve(VAULT) + path.sep;
  if (abs !== path.resolve(VAULT) && !abs.startsWith(root)) return null;
  return { abs, rel };
}

// 递归列出仓库里的所有 .md（跳过隐藏 / 内部目录）
function listNotes() {
  const out = [];
  if (!VAULT_OK) return out;
  function walk(dir, prefix) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.') || HIDDEN_DIRS.has(e.name)) continue;
      const full = path.join(dir, e.name);
      const rel = prefix ? prefix + '/' + e.name : e.name;
      if (e.isDirectory()) {
        walk(full, rel);
      } else if (e.isFile() && /\.md$/i.test(e.name)) {
        let st; try { st = fs.statSync(full); } catch { continue; }
        out.push({
          path: rel.replace(/\\/g, '/'),
          title: e.name.replace(/\.md$/i, ''),
          folder: prefix ? prefix.replace(/\\/g, '/') : '',
          size: st.size,
          mtime: st.mtime.toISOString(),
        });
      }
    }
  }
  walk(VAULT, '');
  // 按修改时间倒序，最近编辑的在前
  out.sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
  return out;
}

/* ---------- 路由 ---------- */
const server = http.createServer(async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const url = new URL(req.url, 'http://' + HOST);
  const parts = url.pathname.split('/').filter(Boolean);   // ['api','tasks','3']

  try {
    /* ===== 健康检查 ===== */
    if (req.method === 'GET' && url.pathname === '/health') {
      return sendJson(res, 200, { ok: true, service: 'proflow-api', db: DB_PATH });
    }

    /* ===== 认证 /api/auth/* ===== */
    if (parts[0] === 'api' && parts[1] === 'auth') {
      const action = parts[2];

      if (req.method === 'POST' && action === 'register') {
        const b = await readBody(req);
        const name = (b.name || '').toString().trim();
        const email = (b.email || '').toString().trim().toLowerCase();
        const password = (b.password || '').toString();
        if (!name) return sendJson(res, 400, { ok: false, error: '请填写姓名' });
        if (!isEmail(email)) return sendJson(res, 400, { ok: false, error: '邮箱格式不正确' });
        if (password.length < 6) return sendJson(res, 400, { ok: false, error: '密码至少 6 位' });
        if (Q.userByEmail.get(email)) return sendJson(res, 409, { ok: false, error: '该邮箱已注册' });

        const { salt, hash } = hashPassword(password);
        const r = Q.insertUser.run(name, email, salt, hash, '成员', pickColor());
        const user = Q.userById.get(Number(r.lastInsertRowid));
        const token = createSession(user.id);
        return sendJson(res, 201, { ok: true, user: shapeUser(user), token });
      }

      if (req.method === 'POST' && action === 'login') {
        const b = await readBody(req);
        const email = (b.email || '').toString().trim().toLowerCase();
        const password = (b.password || '').toString();
        const user = Q.userByEmail.get(email);
        if (!user || !verifyPassword(password, user.pass_salt, user.pass_hash)) {
          return sendJson(res, 401, { ok: false, error: '邮箱或密码错误' });
        }
        const token = createSession(user.id);
        return sendJson(res, 200, { ok: true, user: shapeUser(user), token });
      }

      if (req.method === 'POST' && action === 'logout') {
        const h = req.headers['authorization'] || '';
        const m = h.match(/^Bearer\s+(.+)$/i);
        if (m) Q.delSession.run(m[1]);
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'GET' && action === 'me') {
        const me = authUser(req);
        if (!me) return sendJson(res, 401, { ok: false, error: '未登录' });
        return sendJson(res, 200, { ok: true, user: shapeUser(me) });
      }

      return sendJson(res, 404, { ok: false, error: 'Not found' });
    }

    /* ===== 以下接口均需登录 ===== */
    const me = authUser(req);
    const needAuth = parts[0] === 'api' && (parts[1] === 'users' || parts[1] === 'tasks' || parts[1] === 'notes' || parts[1] === 'github' || parts[1] === 'resources' || parts[1] === 'projects' || parts[1] === 'stats' || parts[1] === 'activity');
    if (needAuth && !me) return sendJson(res, 401, { ok: false, error: '请先登录' });

    /* ===== 成员列表 /api/users ===== */
    if (parts[0] === 'api' && parts[1] === 'users' && req.method === 'GET' && !parts[2]) {
      return sendJson(res, 200, { ok: true, users: Q.userList.all() });
    }

    /* ===== 任务 /api/tasks ===== */
    if (parts[0] === 'api' && parts[1] === 'tasks') {
      const id = parts[2] ? parseInt(parts[2], 10) : null;

      if (req.method === 'GET' && !id) {
        const rows = url.searchParams.get('mine')
          ? Q_listMine.all(me.id)
          : Q_listAll.all();
        return sendJson(res, 200, { ok: true, tasks: rows.map(shapeTask) });
      }

      if (req.method === 'POST' && !id) {
        const b = await readBody(req);
        const title = (b.title || '').toString().trim();
        if (!title) return sendJson(res, 400, { ok: false, error: '标题不能为空' });
        // 指派对象：默认指派给自己；若指定成员需存在
        let assignee = me.id;
        if (b.assignee_id != null && b.assignee_id !== '') {
          const aid = parseInt(b.assignee_id, 10);
          if (!Q.userById.get(aid)) return sendJson(res, 400, { ok: false, error: '指派的成员不存在' });
          assignee = aid;
        }
        // 项目关联：优先 project_id；否则按 project 文本名匹配已有项目（兼容旧前端）
        let projectId = null, projectName = (b.project || '').toString().trim();
        if (b.project_id != null && b.project_id !== '') {
          const p = Q.projGet.get(parseInt(b.project_id, 10));
          if (!p) return sendJson(res, 400, { ok: false, error: '关联的项目不存在' });
          projectId = p.id; projectName = p.name;
        } else if (projectName) {
          const p = Q.projByName.get(projectName);
          if (p) projectId = p.id;
        }
        const status = (b.status || '待办').toString().trim();
        const r = Q.taskInsert.run(
          title, projectName, projectId,
          (b.priority || '').toString().trim(),
          (b.due || '').toString().trim(),
          (b.category || '进行中').toString().trim(),
          status, me.id, assignee
        );
        const task = shapeTask(Q_taskFull.get(Number(r.lastInsertRowid)));
        logActivity(me.id, 'create', 'task', task.id,
          '发布了任务《' + title + '》' + (task.assignee_id !== me.id && task.assignee_name ? '，指派给 ' + task.assignee_name : ''));
        return sendJson(res, 201, { ok: true, task });
      }

      if (req.method === 'PATCH' && id) {
        const cur = Q.taskGet.get(id);
        if (!cur) return sendJson(res, 404, { ok: false, error: '任务不存在' });
        // 权限：发布者或被指派者可改
        if (cur.creator_id !== me.id && cur.assignee_id !== me.id) {
          return sendJson(res, 403, { ok: false, error: '只有发布者或被指派者能修改此任务' });
        }
        const b = await readBody(req);
        const allowed = ['title', 'project', 'priority', 'due', 'category', 'done', 'assignee_id', 'status'];
        const sets = [], vals = [];
        for (const k of allowed) {
          if (k in b) {
            if (k === 'assignee_id') {
              const aid = parseInt(b[k], 10);
              if (!Q.userById.get(aid)) return sendJson(res, 400, { ok: false, error: '指派的成员不存在' });
              sets.push('assignee_id = ?'); vals.push(aid);
            } else if (k === 'done') {
              const dn = b[k] ? 1 : 0;
              sets.push('done = ?'); vals.push(dn);
              // 勾选完成 ↔ 看板状态联动
              if (dn === 1) sets.push("status = '已完成'");
              else if (cur.status === '已完成') sets.push("status = '进行中'");
            } else if (k === 'status') {
              const st = (b[k] || '').toString().trim();
              sets.push('status = ?'); vals.push(st);
              // 看板拖到「已完成」↔ done 联动
              sets.push('done = ?'); vals.push(st === '已完成' ? 1 : 0);
            } else {
              sets.push(`${k} = ?`); vals.push(b[k]);
            }
          }
        }
        // 重新关联项目：project_id 改了，project 文本名也同步更新
        if ('project_id' in b) {
          if (b.project_id === null || b.project_id === '') {
            sets.push('project_id = ?', "project = ''"); vals.push(null);
          } else {
            const p = Q.projGet.get(parseInt(b.project_id, 10));
            if (!p) return sendJson(res, 400, { ok: false, error: '关联的项目不存在' });
            sets.push('project_id = ?', 'project = ?'); vals.push(p.id, p.name);
          }
        }
        if (sets.length) {
          sets.push("updated_at = datetime('now','localtime')");
          db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
        }
        const task = shapeTask(Q_taskFull.get(id));
        // 活动埋点：刚变为完成记「完成」，否则记「更新」
        const becameDone = (('done' in b && b.done) || ('status' in b && (b.status || '').trim() === '已完成')) && cur.done !== 1;
        if (becameDone) logActivity(me.id, 'complete', 'task', id, '完成了任务《' + task.title + '》');
        else logActivity(me.id, 'update', 'task', id, '更新了任务《' + task.title + '》');
        return sendJson(res, 200, { ok: true, task });
      }

      if (req.method === 'DELETE' && id) {
        const cur = Q.taskGet.get(id);
        if (!cur) return sendJson(res, 404, { ok: false, error: '任务不存在' });
        if (cur.creator_id !== me.id) {
          return sendJson(res, 403, { ok: false, error: '只有发布者能删除此任务' });
        }
        Q.taskDel.run(id);
        logActivity(me.id, 'delete', 'task', id, '删除了任务《' + cur.title + '》');
        return sendJson(res, 200, { ok: true, id });
      }
    }

    /* ===== 项目 /api/projects（独立项目实体 + 进度聚合） ===== */
    if (parts[0] === 'api' && parts[1] === 'projects') {
      const id = parts[2] ? parseInt(parts[2], 10) : null;

      // 列表（带任务数/完成数/进度/成员数聚合）
      if (req.method === 'GET' && !id) {
        return sendJson(res, 200, { ok: true, projects: Q_projList.all().map(shapeProject) });
      }

      // 单项目详情 + 其任务 + 绑定的 GitHub 仓库
      if (req.method === 'GET' && id) {
        const p = Q_projFull.get(id);
        if (!p) return sendJson(res, 404, { ok: false, error: '项目不存在' });
        const tasks = db.prepare(TASK_SELECT + ' WHERE t.project_id = ? ORDER BY t.done ASC, t.id ASC')
          .all(id).map(shapeTask);
        const binds = Q.bindByProj.all(p.name);
        return sendJson(res, 200, { ok: true, project: shapeProject(p), tasks, binds });
      }

      // 新建项目
      if (req.method === 'POST' && !id) {
        const b = await readBody(req);
        const name = (b.name || '').toString().trim();
        if (!name) return sendJson(res, 400, { ok: false, error: '项目名称不能为空' });
        const r = Q.projInsert.run(
          name,
          (b.description || '').toString().trim(),
          (b.status || '进行中').toString().trim(),
          (b.color || pickColor()).toString().trim(),
          me.id
        );
        const project = shapeProject(Q_projFull.get(Number(r.lastInsertRowid)));
        logActivity(me.id, 'create', 'project', project.id, '创建了项目「' + name + '」');
        return sendJson(res, 201, { ok: true, project });
      }

      // 更新项目（共享工作区：任意成员可改基本信息）
      if (req.method === 'PATCH' && id) {
        const cur = Q.projGet.get(id);
        if (!cur) return sendJson(res, 404, { ok: false, error: '项目不存在' });
        const b = await readBody(req);
        const allowed = ['name', 'description', 'status', 'color'];
        const sets = [], vals = [];
        for (const k of allowed) { if (k in b) { sets.push(`${k} = ?`); vals.push((b[k] || '').toString()); } }
        if (sets.length) {
          sets.push("updated_at = datetime('now','localtime')");
          db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
          // 改了项目名 → 同步下属任务的 project 文本冗余列
          if ('name' in b) db.prepare('UPDATE tasks SET project = ? WHERE project_id = ?')
            .run((b.name || '').toString().trim(), id);
        }
        const project = shapeProject(Q_projFull.get(id));
        logActivity(me.id, 'update', 'project', id, '更新了项目「' + project.name + '」');
        return sendJson(res, 200, { ok: true, project });
      }

      // 删除项目（仅负责人；下属任务解除关联，不删任务）
      if (req.method === 'DELETE' && id) {
        const cur = Q.projGet.get(id);
        if (!cur) return sendJson(res, 404, { ok: false, error: '项目不存在' });
        if (cur.owner_id !== me.id) return sendJson(res, 403, { ok: false, error: '只有项目负责人能删除项目' });
        Q.taskUnlinkProject.run(id);
        Q.projDel.run(id);
        logActivity(me.id, 'delete', 'project', id, '删除了项目「' + cur.name + '」');
        return sendJson(res, 200, { ok: true, id });
      }
    }

    /* ===== 统计 /api/stats（纯聚合查询，无独立表） ===== */
    if (parts[0] === 'api' && parts[1] === 'stats' && req.method === 'GET' && !parts[2]) {
      const tt  = db.prepare('SELECT COUNT(*) c FROM tasks').get().c;
      const td  = db.prepare('SELECT COUNT(*) c FROM tasks WHERE done = 1').get().c;
      const tip = db.prepare("SELECT COUNT(*) c FROM tasks WHERE done = 0 AND status = '进行中'").get().c;
      const byStatus = {};
      db.prepare('SELECT status, COUNT(*) c FROM tasks GROUP BY status').all()
        .forEach(r => { byStatus[r.status || '待办'] = r.c; });
      const pt = db.prepare('SELECT COUNT(*) c FROM projects').get().c;
      const pa = db.prepare("SELECT COUNT(*) c FROM projects WHERE status = '进行中'").get().c;
      const members = db.prepare(`
        SELECT u.id, u.name, u.color,
               COUNT(t.id) AS assigned,
               SUM(CASE WHEN t.done = 1 THEN 1 ELSE 0 END) AS done
        FROM users u LEFT JOIN tasks t ON t.assignee_id = u.id
        GROUP BY u.id ORDER BY assigned DESC
      `).all().map(m => ({ ...m, done: m.done || 0 }));
      const byProject = Q_projList.all().map(shapeProject)
        .map(p => ({ name: p.name, total: p.task_total, done: p.task_done, progress: p.progress }));
      return sendJson(res, 200, {
        ok: true,
        tasks: { total: tt, done: td, in_progress: tip, by_status: byStatus },
        projects: { total: pt, active: pa },
        members,
        by_project: byProject,
      });
    }

    /* ===== 活动动态 /api/activity（最近操作记录） ===== */
    if (parts[0] === 'api' && parts[1] === 'activity' && req.method === 'GET' && !parts[2]) {
      let limit = parseInt(url.searchParams.get('limit') || '50', 10);
      if (!(limit > 0 && limit <= 200)) limit = 50;
      return sendJson(res, 200, { ok: true, activity: Q_actList.all(limit) });
    }

    /* ===== 笔记 /api/notes（连接 Obsidian 仓库的真实 .md 文件） ===== */
    if (parts[0] === 'api' && parts[1] === 'notes') {

      /* --- 以下「仓库管理」接口在未连接仓库时也要可用，故放在 VAULT_OK 守卫之前 --- */

      // 实时连接状态：是否已连接、仓库名/路径、笔记数（前端状态徽章轮询用）
      if (req.method === 'GET' && parts[2] === 'status') {
        if (!VAULT_OK) return sendJson(res, 200, { ok: true, connected: false });
        let count = 0; try { count = listNotes().length; } catch { count = 0; }
        return sendJson(res, 200, { ok: true, connected: true, vault: VAULT, name: path.basename(VAULT), count });
      }

      // 枚举本机 Obsidian 登记过的仓库 + 当前连接
      if (req.method === 'GET' && parts[2] === 'vaults') {
        return sendJson(res, 200, {
          ok: true,
          current: VAULT_OK ? VAULT : '',
          detected: detectObsidianVaults(),
        });
      }

      // 一键连接 / 切换仓库：POST /api/notes/vault { path }
      if (req.method === 'POST' && parts[2] === 'vault') {
        const b = await readBody(req);
        const p = (b.path || '').toString().trim();
        if (!p) return sendJson(res, 400, { ok: false, error: '请提供仓库路径' });
        const r = setVault(p);
        return sendJson(res, r.ok ? 200 : 400, r.ok
          ? { ok: true, vault: r.vault, name: r.name, count: (function () { try { return listNotes().length; } catch { return 0; } })() }
          : { ok: false, error: r.error });
      }

      // 仓库信息（GET /api/notes/vault）
      if (req.method === 'GET' && parts[2] === 'vault') {
        if (!VAULT_OK) return sendJson(res, 200, { ok: true, connected: false });
        return sendJson(res, 200, { ok: true, connected: true, vault: VAULT, name: path.basename(VAULT) });
      }

      /* --- 以下接口都需要已连接仓库 --- */
      if (!VAULT_OK) {
        return sendJson(res, 503, { ok: false, error: '尚未连接 Obsidian 仓库，请先在笔记页点「连接 Obsidian」选择仓库' });
      }

      // 图片资源：GET /api/notes/asset?path=相对路径或文件名&token=...
      // 供 Markdown 里的 ![[img]] / ![](rel) 内联展示（<img> 无法带 Authorization 头，故用 ?token=）。
      if (req.method === 'GET' && parts[2] === 'asset') {
        const a = resolveAsset(url.searchParams.get('path'));
        if (!a) { res.writeHead(404); return res.end('asset not found'); }
        const mime = ASSET_MIME[path.extname(a.abs).toLowerCase()] || 'application/octet-stream';
        try {
          const buf = fs.readFileSync(a.abs);
          res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
          return res.end(buf);
        } catch { res.writeHead(404); return res.end('asset read error'); }
      }

      // 列表：GET /api/notes
      if (req.method === 'GET' && !parts[2]) {
        return sendJson(res, 200, { ok: true, vault: path.basename(VAULT), notes: listNotes() });
      }

      // 读单篇：GET /api/notes/file?path=相对路径
      if (req.method === 'GET' && parts[2] === 'file') {
        const r = resolveNote(url.searchParams.get('path'));
        if (!r) return sendJson(res, 400, { ok: false, error: '非法或越界的笔记路径' });
        if (!fs.existsSync(r.abs)) return sendJson(res, 404, { ok: false, error: '笔记不存在' });
        const content = fs.readFileSync(r.abs, 'utf8');
        const st = fs.statSync(r.abs);
        return sendJson(res, 200, { ok: true, path: r.rel, content, mtime: st.mtime.toISOString() });
      }

      // 新建：POST /api/notes { path, content }（已存在则拒绝）
      if (req.method === 'POST' && !parts[2]) {
        const b = await readBody(req);
        const r = resolveNote(b.path, { allowMissingExt: true });
        if (!r) return sendJson(res, 400, { ok: false, error: '非法或越界的笔记路径' });
        if (fs.existsSync(r.abs)) return sendJson(res, 409, { ok: false, error: '同名笔记已存在' });
        fs.mkdirSync(path.dirname(r.abs), { recursive: true });
        fs.writeFileSync(r.abs, (b.content || '').toString(), 'utf8');
        const st = fs.statSync(r.abs);
        return sendJson(res, 201, { ok: true, path: r.rel, mtime: st.mtime.toISOString() });
      }

      // 保存/覆盖：PUT /api/notes/file { path, content }
      if (req.method === 'PUT' && parts[2] === 'file') {
        const b = await readBody(req);
        const r = resolveNote(b.path);
        if (!r) return sendJson(res, 400, { ok: false, error: '非法或越界的笔记路径' });
        if (typeof b.content !== 'string') return sendJson(res, 400, { ok: false, error: '缺少内容' });
        fs.mkdirSync(path.dirname(r.abs), { recursive: true });
        fs.writeFileSync(r.abs, b.content, 'utf8');
        const st = fs.statSync(r.abs);
        return sendJson(res, 200, { ok: true, path: r.rel, mtime: st.mtime.toISOString() });
      }

      // 重命名 / 移动：POST /api/notes/rename { from, to }
      if (req.method === 'POST' && parts[2] === 'rename') {
        const b = await readBody(req);
        const from = resolveNote(b.from);
        const to = resolveNote(b.to, { allowMissingExt: true });
        if (!from || !to) return sendJson(res, 400, { ok: false, error: '非法或越界的笔记路径' });
        if (!fs.existsSync(from.abs)) return sendJson(res, 404, { ok: false, error: '源笔记不存在' });
        if (from.abs === to.abs) return sendJson(res, 200, { ok: true, path: to.rel });
        if (fs.existsSync(to.abs)) return sendJson(res, 409, { ok: false, error: '目标名称已存在' });
        fs.mkdirSync(path.dirname(to.abs), { recursive: true });
        fs.renameSync(from.abs, to.abs);
        return sendJson(res, 200, { ok: true, path: to.rel, from: from.rel });
      }

      // 删除：DELETE /api/notes/file?path=相对路径
      if (req.method === 'DELETE' && parts[2] === 'file') {
        const r = resolveNote(url.searchParams.get('path'));
        if (!r) return sendJson(res, 400, { ok: false, error: '非法或越界的笔记路径' });
        if (!fs.existsSync(r.abs)) return sendJson(res, 404, { ok: false, error: '笔记不存在' });
        fs.unlinkSync(r.abs);
        return sendJson(res, 200, { ok: true, path: r.rel });
      }
    }

    /* ===== 资料中心 /api/resources（腾讯文档 / IMA / 本地 / 链接 收录） ===== */
    if (parts[0] === 'api' && parts[1] === 'resources') {
      const id = parts[2] ? parseInt(parts[2], 10) : null;

      // 列表：GET /api/resources
      if (req.method === 'GET' && !id) {
        return sendJson(res, 200, { ok: true, resources: Q_resList.all() });
      }

      // 新增：POST /api/resources { title, url, kind?, project?, note? }
      if (req.method === 'POST' && !id) {
        const b = await readBody(req);
        const url0 = (b.url || '').toString().trim();
        let title = (b.title || '').toString().trim();
        if (!url0 && !title) return sendJson(res, 400, { ok: false, error: '请填写链接或标题' });
        if (!title) title = url0;   // 没填标题就用链接兜底
        const kind = (b.kind && ['tencent_doc', 'ima', 'local', 'link'].includes(b.kind))
          ? b.kind : classifyResource(url0);
        const r = Q.resInsert.run(
          kind, title, url0,
          (b.project || '').toString().trim(),
          (b.note || '').toString().trim(),
          me.id
        );
        return sendJson(res, 201, { ok: true, resource: Q_resFull.get(Number(r.lastInsertRowid)) });
      }

      // 删除：DELETE /api/resources/:id（共享工作区，任意成员可删收录的链接）
      if (req.method === 'DELETE' && id) {
        if (!Q.resGet.get(id)) return sendJson(res, 404, { ok: false, error: '资源不存在' });
        Q.resDel.run(id);
        return sendJson(res, 200, { ok: true, id });
      }
    }

    /* ===== GitHub 联动 /api/github（PAT + 轮询，零依赖 fetch） ===== */
    if (parts[0] === 'api' && parts[1] === 'github') {
      const action = parts[2];

      // 连接状态：是否已配置令牌、令牌对应的 GitHub 账号、剩余调用额度
      if (req.method === 'GET' && action === 'status') {
        if (!GH_TOKEN) return sendJson(res, 200, { ok: true, configured: false });
        const r = await gh('/user');
        if (r.networkError) return sendJson(res, 200, { ok: true, configured: true, online: false, error: r.networkError });
        if (!r.ok) return sendJson(res, 200, { ok: true, configured: true, online: false, error: '令牌无效或已过期（HTTP ' + r.status + '）' });
        return sendJson(res, 200, {
          ok: true, configured: true, online: true,
          login: r.body.login, name: r.body.name, avatar: r.body.avatar_url,
          html_url: r.body.html_url, rate: r.rate,
        });
      }

      // 保存 / 更新令牌（写入 github.config.json 并热更新）。保存前先验证有效性。
      if (req.method === 'POST' && action === 'token') {
        const b = await readBody(req);
        const tk = (b.token || '').toString().trim();
        if (!tk) { saveGhToken(''); return sendJson(res, 200, { ok: true, configured: false, cleared: true }); }
        // 临时切换令牌验证，失败则回滚
        const prev = GH_TOKEN; GH_TOKEN = tk;
        const r = await gh('/user');
        if (!r.ok) { GH_TOKEN = prev; return sendJson(res, 400, { ok: false, error: '令牌验证失败：' + (r.networkError || ('HTTP ' + r.status)) }); }
        saveGhToken(tk);
        return sendJson(res, 200, { ok: true, configured: true, login: r.body.login, avatar: r.body.avatar_url });
      }

      // 我有权限的仓库列表（owner + 协作 + 组织），按最近推送排序
      if (req.method === 'GET' && action === 'repos') {
        const r = await gh('/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member');
        if (r.noToken) return sendJson(res, 400, { ok: false, error: '尚未配置 GitHub 令牌' });
        if (!r.ok) return sendJson(res, 502, { ok: false, error: '拉取仓库失败：' + (r.networkError || ('HTTP ' + r.status)) });
        const repos = (r.body || []).map(x => ({
          full_name: x.full_name, owner: x.owner.login, name: x.name,
          description: x.description || '', private: x.private,
          default_branch: x.default_branch, open_issues_count: x.open_issues_count,
          pushed_at: x.pushed_at, html_url: x.html_url, language: x.language,
        }));
        return sendJson(res, 200, { ok: true, repos, rate: r.rate });
      }

      // 单仓库摘要：未合并 PR 数、纯 Issue 数、当前里程碑、最近一次提交、分支数
      // GET /api/github/repo?owner=xxx&repo=yyy
      if (req.method === 'GET' && action === 'repo') {
        const owner = url.searchParams.get('owner');
        const repo = url.searchParams.get('repo');
        if (!owner || !repo) return sendJson(res, 400, { ok: false, error: '缺少 owner / repo 参数' });
        const seg = '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo);
        const [meta, pulls, miles, commits] = await Promise.all([
          gh(seg),
          gh(seg + '/pulls?state=open&per_page=100'),
          gh(seg + '/milestones?state=open&sort=due_on&direction=asc&per_page=10'),
          gh(seg + '/commits?per_page=1'),
        ]);
        if (meta.noToken) return sendJson(res, 400, { ok: false, error: '尚未配置 GitHub 令牌' });
        if (!meta.ok) return sendJson(res, 502, { ok: false, error: '拉取仓库摘要失败：' + (meta.networkError || ('HTTP ' + meta.status)) });
        const openPR = Array.isArray(pulls.body) ? pulls.body.length : 0;
        // GitHub 的 open_issues_count 把 PR 也算进去了，这里扣掉 PR 得到纯 Issue 数
        const openIssues = Math.max(0, (meta.body.open_issues_count || 0) - openPR);
        const lastCommit = Array.isArray(commits.body) && commits.body[0] ? {
          sha: commits.body[0].sha.slice(0, 7),
          message: (commits.body[0].commit.message || '').split('\n')[0],
          author: commits.body[0].commit.author && commits.body[0].commit.author.name,
          date: commits.body[0].commit.author && commits.body[0].commit.author.date,
          html_url: commits.body[0].html_url,
        } : null;
        const milestones = Array.isArray(miles.body) ? miles.body.map(m => ({
          title: m.title, due_on: m.due_on, open: m.open_issues, closed: m.closed_issues,
          progress: (m.open_issues + m.closed_issues) ? Math.round(m.closed_issues / (m.open_issues + m.closed_issues) * 100) : 0,
          html_url: m.html_url,
        })) : [];
        return sendJson(res, 200, {
          ok: true,
          repo: {
            full_name: meta.body.full_name, html_url: meta.body.html_url,
            default_branch: meta.body.default_branch, description: meta.body.description || '',
            stars: meta.body.stargazers_count, forks: meta.body.forks_count,
            open_pr: openPR, open_issues: openIssues, milestones, last_commit: lastCommit,
          },
          rate: meta.rate,
        });
      }

      // 绑定列表：GET /api/github/binds[?project=xxx]
      if (req.method === 'GET' && action === 'binds') {
        const proj = url.searchParams.get('project');
        const rows = proj ? Q.bindByProj.all(proj) : Q.bindList.all();
        return sendJson(res, 200, { ok: true, binds: rows });
      }

      // 新建绑定：POST /api/github/bind { project, owner, repo }
      if (req.method === 'POST' && action === 'bind') {
        const b = await readBody(req);
        const project = (b.project || '').toString().trim();
        const owner = (b.owner || '').toString().trim();
        const repo = (b.repo || '').toString().trim();
        if (!project || !owner || !repo) return sendJson(res, 400, { ok: false, error: '缺少 project / owner / repo' });
        try {
          const r = Q.bindInsert.run(project, owner, repo, me.id);
          return sendJson(res, 201, { ok: true, bind: Q.bindGet.get(Number(r.lastInsertRowid)) });
        } catch (e) {
          if (/UNIQUE/i.test(e.message)) return sendJson(res, 409, { ok: false, error: '该仓库已绑定到此项目' });
          throw e;
        }
      }

      // 解绑：DELETE /api/github/bind/:id
      if (req.method === 'DELETE' && action === 'bind' && parts[3]) {
        const id = parseInt(parts[3], 10);
        if (!Q.bindGet.get(id)) return sendJson(res, 404, { ok: false, error: '绑定不存在' });
        Q.bindDel.run(id);
        return sendJson(res, 200, { ok: true, id });
      }

      return sendJson(res, 404, { ok: false, error: 'Not found' });
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (e) {
    sendJson(res, 500, { ok: false, error: e.message });
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log('端口 ' + PORT + ' 已被占用，可能已有 API 在运行，本实例退出。');
    process.exit(0);
  }
  console.error(e); process.exit(1);
});

// 启动时清理过期会话
Q.delExpired.run();

server.listen(PORT, HOST, () => {
  console.log('======================================================');
  console.log(' ProFlow · 团队任务 API 已启动');
  console.log(' 地址:     http://' + HOST + ':' + PORT);
  console.log(' 数据库:   ' + DB_PATH);
  console.log(' 健康检查: http://' + HOST + ':' + PORT + '/health');
  console.log(' 演示账号: 2974289698@qq.com / proflow123');
  console.log(' 笔记仓库: ' + (VAULT_OK ? VAULT : '（未配置 / 找不到，笔记功能不可用）'));
  console.log(' GitHub:   ' + (GH_TOKEN ? '已配置令牌（PAT），联动可用' : '（未配置 PAT，可在「GitHub 仓库管理」页填入）'));
  console.log('======================================================');
  console.log(' 关闭服务: Ctrl+C');
});
