/* =========================================================
   ProFlow · 云端 API（Vercel Serverless 函数 · libSQL/Turso）
   ---------------------------------------------------------
   proflow-api/server.js 的「云端孪生」：同样的路由与权限语义，
   但数据库改用 libSQL 异步客户端（见 ../lib/db.js）。
   仅含可上云的 MVP 能力：
     auth / users / projects / tasks / stats / activity /
     resources / github
   笔记(/api/notes) 与 Hermes 为本地功能 → 返回 501。
   ========================================================= */
const crypto = require('crypto');
const db = require('../lib/db');

const SESSION_DAYS = 30;
const GH_API = 'https://api.github.com';

/* ---------- HTTP 辅助 ---------- */
function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');     // 同源部署；保留以便分离域名调试
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}
function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  // Vercel 通常已把 JSON body 解析到 req.body；否则手动读流
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  if (typeof req.body === 'string' && req.body) {
    try { return Promise.resolve(JSON.parse(req.body)); } catch { return Promise.resolve({}); }
  }
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
    req.on('end', () => { if (!raw) return resolve({}); try { resolve(JSON.parse(raw)); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}
function isEmail(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s); }

/* ---------- 整形 ---------- */
function shapeUser(u) { return { id: u.id, name: u.name, email: u.email, role: u.role, color: u.color }; }
function shapeTask(t) { return { ...t, done: !!t.done }; }
function shapeProject(p) {
  const total = p.task_total || 0, done = p.task_done || 0;
  return { ...p, progress: total ? Math.round(done / total * 100) : 0 };
}

const TASK_SELECT = `
  SELECT t.*, cu.name AS creator_name, au.name AS assignee_name, au.color AS assignee_color
  FROM tasks t
  LEFT JOIN users cu ON cu.id = t.creator_id
  LEFT JOIN users au ON au.id = t.assignee_id`;
const PROJECT_SELECT = `
  SELECT p.*, ou.name AS owner_name,
    (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS task_total,
    (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.done = 1) AS task_done,
    (SELECT COUNT(DISTINCT t.assignee_id) FROM tasks t WHERE t.project_id = p.id) AS member_count
  FROM projects p
  LEFT JOIN users ou ON ou.id = p.owner_id`;
const RES_SELECT = `
  SELECT r.*, u.name AS creator_name FROM resources r LEFT JOIN users u ON u.id = r.created_by`;

/* ---------- 会话 / 认证 ---------- */
async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  const pad = n => String(n).padStart(2, '0');
  const exp = `${expires.getUTCFullYear()}-${pad(expires.getUTCMonth() + 1)}-${pad(expires.getUTCDate())} ` +
    `${pad(expires.getUTCHours())}:${pad(expires.getUTCMinutes())}:${pad(expires.getUTCSeconds())}`;
  await db.run('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)', [token, userId, exp]);
  return token;
}
async function authUser(req, url) {
  let token = null;
  const h = req.headers['authorization'] || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  if (m) token = m[1];
  else token = url.searchParams.get('token');
  if (!token) return null;
  const s = await db.get('SELECT * FROM sessions WHERE token = ?', [token]);
  if (!s) return null;
  if (new Date(s.expires_at.replace(' ', 'T') + 'Z') < new Date()) {
    await db.run('DELETE FROM sessions WHERE token = ?', [token]); return null;
  }
  return db.get('SELECT * FROM users WHERE id = ?', [s.user_id]);
}
async function logActivity(userId, action, type, id, summary) {
  try { await db.run('INSERT INTO activity (user_id,action,entity_type,entity_id,summary) VALUES (?,?,?,?,?)',
    [userId, action, type, id, summary]); } catch { /* 非关键 */ }
}

/* ---------- GitHub 代理 ---------- */
async function ghToken() { return (await db.getSetting('gh_token')) || ''; }
async function gh(apiPath, opts, tokenOverride) {
  const tk = tokenOverride != null ? tokenOverride : await ghToken();
  if (!tk) return { noToken: true };
  opts = opts || {};
  let r;
  try {
    r = await fetch(GH_API + apiPath, {
      method: opts.method || 'GET',
      headers: Object.assign({
        'Authorization': 'Bearer ' + tk, 'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'ProFlow-API',
      }, opts.headers || {}),
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e) { return { networkError: e.message }; }
  let body = null; try { body = await r.json(); } catch { body = null; }
  return { status: r.status, ok: r.ok, body, rate: { remaining: r.headers.get('x-ratelimit-remaining'), limit: r.headers.get('x-ratelimit-limit') } };
}
function classifyResource(url) {
  const u = (url || '').toLowerCase();
  if (/docs\.qq\.com|doc\.weixin\.qq\.com/.test(u)) return 'tencent_doc';
  if (/ima\.qq\.com|imacopilot:|ima\.copilot:/.test(u)) return 'ima';
  if (/^[a-z]:\\|^file:|^\\\\/.test(u)) return 'local';
  return 'link';
}

/* ===================== 主处理器 ===================== */
module.exports = async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }

  const url = new URL(req.url, 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean);   // ['api','tasks','3']

  try {
    await db.ensureReady();

    /* ===== 健康检查 ===== */
    if (req.method === 'GET' && (url.pathname === '/health' || url.pathname === '/api/health')) {
      return sendJson(res, 200, { ok: true, service: 'proflow-api-cloud' });
    }

    /* ===== 认证 ===== */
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
        // 邀请码：设了 INVITE_CODE 环境变量才校验（防止公网任意注册进共享工作区）
        if (process.env.INVITE_CODE && (b.inviteCode || '').toString().trim() !== process.env.INVITE_CODE)
          return sendJson(res, 403, { ok: false, error: '邀请码不正确，请向管理员索取' });
        if (await db.get('SELECT id FROM users WHERE email = ?', [email])) return sendJson(res, 409, { ok: false, error: '该邮箱已注册' });
        const { salt, hash } = db.hashPassword(password);
        const r = await db.run('INSERT INTO users (name,email,pass_salt,pass_hash,role,color) VALUES (?,?,?,?,?,?)',
          [name, email, salt, hash, '成员', db.pickColor()]);
        const user = await db.get('SELECT * FROM users WHERE id = ?', [r.lastInsertRowid]);
        const token = await createSession(user.id);
        return sendJson(res, 201, { ok: true, user: shapeUser(user), token });
      }
      if (req.method === 'POST' && action === 'login') {
        const b = await readBody(req);
        const email = (b.email || '').toString().trim().toLowerCase();
        const password = (b.password || '').toString();
        const user = await db.get('SELECT * FROM users WHERE email = ?', [email]);
        if (!user || !db.verifyPassword(password, user.pass_salt, user.pass_hash))
          return sendJson(res, 401, { ok: false, error: '邮箱或密码错误' });
        const token = await createSession(user.id);
        return sendJson(res, 200, { ok: true, user: shapeUser(user), token });
      }
      if (req.method === 'POST' && action === 'logout') {
        const h = req.headers['authorization'] || '';
        const m = h.match(/^Bearer\s+(.+)$/i);
        if (m) await db.run('DELETE FROM sessions WHERE token = ?', [m[1]]);
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'GET' && action === 'me') {
        const me = await authUser(req, url);
        if (!me) return sendJson(res, 401, { ok: false, error: '未登录' });
        return sendJson(res, 200, { ok: true, user: shapeUser(me) });
      }
      return sendJson(res, 404, { ok: false, error: 'Not found' });
    }

    /* ===== 本地专属功能：云端不支持 ===== */
    if (parts[0] === 'api' && parts[1] === 'notes') {
      return sendJson(res, 501, { ok: false, error: '笔记是本地功能（连接本机 Obsidian 仓库），云端不可用' });
    }

    /* ===== 以下均需登录 ===== */
    const me = await authUser(req, url);
    if (!me) return sendJson(res, 401, { ok: false, error: '请先登录' });

    /* ===== 成员 ===== */
    if (parts[0] === 'api' && parts[1] === 'users' && req.method === 'GET' && !parts[2]) {
      const users = await db.all('SELECT id,name,email,role,color FROM users ORDER BY id ASC');
      return sendJson(res, 200, { ok: true, users });
    }

    /* ===== 任务 ===== */
    if (parts[0] === 'api' && parts[1] === 'tasks') {
      const id = parts[2] ? parseInt(parts[2], 10) : null;

      if (req.method === 'GET' && !id) {
        const rows = url.searchParams.get('mine')
          ? await db.all(TASK_SELECT + ' WHERE t.assignee_id = ? ORDER BY t.done ASC, t.id ASC', [me.id])
          : await db.all(TASK_SELECT + ' ORDER BY t.done ASC, t.id ASC');
        return sendJson(res, 200, { ok: true, tasks: rows.map(shapeTask) });
      }
      if (req.method === 'POST' && !id) {
        const b = await readBody(req);
        const title = (b.title || '').toString().trim();
        if (!title) return sendJson(res, 400, { ok: false, error: '标题不能为空' });
        let assignee = me.id;
        if (b.assignee_id != null && b.assignee_id !== '') {
          const aid = parseInt(b.assignee_id, 10);
          if (!(await db.get('SELECT id FROM users WHERE id = ?', [aid]))) return sendJson(res, 400, { ok: false, error: '指派的成员不存在' });
          assignee = aid;
        }
        let projectId = null, projectName = (b.project || '').toString().trim();
        if (b.project_id != null && b.project_id !== '') {
          const p = await db.get('SELECT * FROM projects WHERE id = ?', [parseInt(b.project_id, 10)]);
          if (!p) return sendJson(res, 400, { ok: false, error: '关联的项目不存在' });
          projectId = p.id; projectName = p.name;
        } else if (projectName) {
          const p = await db.get('SELECT * FROM projects WHERE name = ?', [projectName]);
          if (p) projectId = p.id;
        }
        const status = (b.status || '待办').toString().trim();
        const r = await db.run(
          'INSERT INTO tasks (title,project,project_id,priority,due,category,status,creator_id,assignee_id) VALUES (?,?,?,?,?,?,?,?,?)',
          [title, projectName, projectId, (b.priority || '').toString().trim(), (b.due || '').toString().trim(),
           (b.category || '进行中').toString().trim(), status, me.id, assignee]);
        const task = shapeTask(await db.get(TASK_SELECT + ' WHERE t.id = ?', [r.lastInsertRowid]));
        await logActivity(me.id, 'create', 'task', task.id,
          '发布了任务《' + title + '》' + (task.assignee_id !== me.id && task.assignee_name ? '，指派给 ' + task.assignee_name : ''));
        return sendJson(res, 201, { ok: true, task });
      }
      if (req.method === 'PATCH' && id) {
        const cur = await db.get('SELECT * FROM tasks WHERE id = ?', [id]);
        if (!cur) return sendJson(res, 404, { ok: false, error: '任务不存在' });
        if (cur.creator_id !== me.id && cur.assignee_id !== me.id)
          return sendJson(res, 403, { ok: false, error: '只有发布者或被指派者能修改此任务' });
        const b = await readBody(req);
        const allowed = ['title', 'project', 'priority', 'due', 'category', 'done', 'assignee_id', 'status'];
        const sets = [], vals = [];
        for (const k of allowed) {
          if (k in b) {
            if (k === 'assignee_id') {
              const aid = parseInt(b[k], 10);
              if (!(await db.get('SELECT id FROM users WHERE id = ?', [aid]))) return sendJson(res, 400, { ok: false, error: '指派的成员不存在' });
              sets.push('assignee_id = ?'); vals.push(aid);
            } else if (k === 'done') {
              const dn = b[k] ? 1 : 0;
              sets.push('done = ?'); vals.push(dn);
              if (dn === 1) sets.push("status = '已完成'");
              else if (cur.status === '已完成') sets.push("status = '进行中'");
            } else if (k === 'status') {
              const st = (b[k] || '').toString().trim();
              sets.push('status = ?'); vals.push(st);
              sets.push('done = ?'); vals.push(st === '已完成' ? 1 : 0);
            } else { sets.push(`${k} = ?`); vals.push(b[k]); }
          }
        }
        if ('project_id' in b) {
          if (b.project_id === null || b.project_id === '') { sets.push('project_id = ?', "project = ''"); vals.push(null); }
          else {
            const p = await db.get('SELECT * FROM projects WHERE id = ?', [parseInt(b.project_id, 10)]);
            if (!p) return sendJson(res, 400, { ok: false, error: '关联的项目不存在' });
            sets.push('project_id = ?', 'project = ?'); vals.push(p.id, p.name);
          }
        }
        if (sets.length) {
          sets.push("updated_at = datetime('now')");
          await db.run(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
        }
        const task = shapeTask(await db.get(TASK_SELECT + ' WHERE t.id = ?', [id]));
        const becameDone = (('done' in b && b.done) || ('status' in b && (b.status || '').trim() === '已完成')) && cur.done !== 1;
        if (becameDone) await logActivity(me.id, 'complete', 'task', id, '完成了任务《' + task.title + '》');
        else await logActivity(me.id, 'update', 'task', id, '更新了任务《' + task.title + '》');
        return sendJson(res, 200, { ok: true, task });
      }
      if (req.method === 'DELETE' && id) {
        const cur = await db.get('SELECT * FROM tasks WHERE id = ?', [id]);
        if (!cur) return sendJson(res, 404, { ok: false, error: '任务不存在' });
        if (cur.creator_id !== me.id) return sendJson(res, 403, { ok: false, error: '只有发布者能删除此任务' });
        await db.run('DELETE FROM tasks WHERE id = ?', [id]);
        await logActivity(me.id, 'delete', 'task', id, '删除了任务《' + cur.title + '》');
        return sendJson(res, 200, { ok: true, id });
      }
    }

    /* ===== 项目 ===== */
    if (parts[0] === 'api' && parts[1] === 'projects') {
      const id = parts[2] ? parseInt(parts[2], 10) : null;
      if (req.method === 'GET' && !id) {
        const rows = await db.all(PROJECT_SELECT + ' ORDER BY p.id DESC');
        return sendJson(res, 200, { ok: true, projects: rows.map(shapeProject) });
      }
      if (req.method === 'GET' && id) {
        const p = await db.get(PROJECT_SELECT + ' WHERE p.id = ?', [id]);
        if (!p) return sendJson(res, 404, { ok: false, error: '项目不存在' });
        const tasks = (await db.all(TASK_SELECT + ' WHERE t.project_id = ? ORDER BY t.done ASC, t.id ASC', [id])).map(shapeTask);
        const binds = await db.all('SELECT * FROM project_repo_bind WHERE project = ? ORDER BY id ASC', [p.name]);
        return sendJson(res, 200, { ok: true, project: shapeProject(p), tasks, binds });
      }
      if (req.method === 'POST' && !id) {
        const b = await readBody(req);
        const name = (b.name || '').toString().trim();
        if (!name) return sendJson(res, 400, { ok: false, error: '项目名称不能为空' });
        const r = await db.run('INSERT INTO projects (name,description,status,color,owner_id) VALUES (?,?,?,?,?)',
          [name, (b.description || '').toString().trim(), (b.status || '进行中').toString().trim(), (b.color || db.pickColor()).toString().trim(), me.id]);
        const project = shapeProject(await db.get(PROJECT_SELECT + ' WHERE p.id = ?', [r.lastInsertRowid]));
        await logActivity(me.id, 'create', 'project', project.id, '创建了项目「' + name + '」');
        return sendJson(res, 201, { ok: true, project });
      }
      if (req.method === 'PATCH' && id) {
        const cur = await db.get('SELECT * FROM projects WHERE id = ?', [id]);
        if (!cur) return sendJson(res, 404, { ok: false, error: '项目不存在' });
        const b = await readBody(req);
        const allowed = ['name', 'description', 'status', 'color'];
        const sets = [], vals = [];
        for (const k of allowed) { if (k in b) { sets.push(`${k} = ?`); vals.push((b[k] || '').toString()); } }
        if (sets.length) {
          sets.push("updated_at = datetime('now')");
          await db.run(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
          if ('name' in b) await db.run('UPDATE tasks SET project = ? WHERE project_id = ?', [(b.name || '').toString().trim(), id]);
        }
        const project = shapeProject(await db.get(PROJECT_SELECT + ' WHERE p.id = ?', [id]));
        await logActivity(me.id, 'update', 'project', id, '更新了项目「' + project.name + '」');
        return sendJson(res, 200, { ok: true, project });
      }
      if (req.method === 'DELETE' && id) {
        const cur = await db.get('SELECT * FROM projects WHERE id = ?', [id]);
        if (!cur) return sendJson(res, 404, { ok: false, error: '项目不存在' });
        if (cur.owner_id !== me.id) return sendJson(res, 403, { ok: false, error: '只有项目负责人能删除项目' });
        await db.run('UPDATE tasks SET project_id = NULL WHERE project_id = ?', [id]);
        await db.run('DELETE FROM projects WHERE id = ?', [id]);
        await logActivity(me.id, 'delete', 'project', id, '删除了项目「' + cur.name + '」');
        return sendJson(res, 200, { ok: true, id });
      }
    }

    /* ===== 统计 ===== */
    if (parts[0] === 'api' && parts[1] === 'stats' && req.method === 'GET' && !parts[2]) {
      const tt = (await db.get('SELECT COUNT(*) c FROM tasks')).c;
      const td = (await db.get('SELECT COUNT(*) c FROM tasks WHERE done = 1')).c;
      const tip = (await db.get("SELECT COUNT(*) c FROM tasks WHERE done = 0 AND status = '进行中'")).c;
      const byStatus = {};
      (await db.all('SELECT status, COUNT(*) c FROM tasks GROUP BY status')).forEach(r => { byStatus[r.status || '待办'] = r.c; });
      const pt = (await db.get('SELECT COUNT(*) c FROM projects')).c;
      const pa = (await db.get("SELECT COUNT(*) c FROM projects WHERE status = '进行中'")).c;
      const members = (await db.all(`
        SELECT u.id,u.name,u.color, COUNT(t.id) AS assigned,
               SUM(CASE WHEN t.done = 1 THEN 1 ELSE 0 END) AS done
        FROM users u LEFT JOIN tasks t ON t.assignee_id = u.id
        GROUP BY u.id ORDER BY assigned DESC`)).map(m => ({ ...m, done: m.done || 0 }));
      const byProject = (await db.all(PROJECT_SELECT + ' ORDER BY p.id DESC')).map(shapeProject)
        .map(p => ({ name: p.name, total: p.task_total, done: p.task_done, progress: p.progress }));
      return sendJson(res, 200, {
        ok: true,
        tasks: { total: tt, done: td, in_progress: tip, by_status: byStatus },
        projects: { total: pt, active: pa }, members, by_project: byProject,
      });
    }

    /* ===== 活动 ===== */
    if (parts[0] === 'api' && parts[1] === 'activity' && req.method === 'GET' && !parts[2]) {
      let limit = parseInt(url.searchParams.get('limit') || '50', 10);
      if (!(limit > 0 && limit <= 200)) limit = 50;
      const activity = await db.all(`
        SELECT a.*, u.name AS user_name, u.color AS user_color
        FROM activity a LEFT JOIN users u ON u.id = a.user_id
        ORDER BY a.id DESC LIMIT ?`, [limit]);
      return sendJson(res, 200, { ok: true, activity });
    }

    /* ===== 资料中心 ===== */
    if (parts[0] === 'api' && parts[1] === 'resources') {
      const id = parts[2] ? parseInt(parts[2], 10) : null;
      if (req.method === 'GET' && !id) {
        return sendJson(res, 200, { ok: true, resources: await db.all(RES_SELECT + ' ORDER BY r.id DESC') });
      }
      if (req.method === 'POST' && !id) {
        const b = await readBody(req);
        const url0 = (b.url || '').toString().trim();
        let title = (b.title || '').toString().trim();
        if (!url0 && !title) return sendJson(res, 400, { ok: false, error: '请填写链接或标题' });
        if (!title) title = url0;
        const kind = (b.kind && ['tencent_doc', 'ima', 'local', 'link'].includes(b.kind)) ? b.kind : classifyResource(url0);
        const r = await db.run('INSERT INTO resources (kind,title,url,project,note,created_by) VALUES (?,?,?,?,?,?)',
          [kind, title, url0, (b.project || '').toString().trim(), (b.note || '').toString().trim(), me.id]);
        return sendJson(res, 201, { ok: true, resource: await db.get(RES_SELECT + ' WHERE r.id = ?', [r.lastInsertRowid]) });
      }
      if (req.method === 'DELETE' && id) {
        if (!(await db.get('SELECT id FROM resources WHERE id = ?', [id]))) return sendJson(res, 404, { ok: false, error: '资源不存在' });
        await db.run('DELETE FROM resources WHERE id = ?', [id]);
        return sendJson(res, 200, { ok: true, id });
      }
    }

    /* ===== GitHub 联动 ===== */
    if (parts[0] === 'api' && parts[1] === 'github') {
      const action = parts[2];
      if (req.method === 'GET' && action === 'status') {
        const tk = await ghToken();
        if (!tk) return sendJson(res, 200, { ok: true, configured: false });
        const r = await gh('/user');
        if (r.networkError) return sendJson(res, 200, { ok: true, configured: true, online: false, error: r.networkError });
        if (!r.ok) return sendJson(res, 200, { ok: true, configured: true, online: false, error: '令牌无效或已过期（HTTP ' + r.status + '）' });
        return sendJson(res, 200, { ok: true, configured: true, online: true, login: r.body.login, name: r.body.name, avatar: r.body.avatar_url, html_url: r.body.html_url, rate: r.rate });
      }
      if (req.method === 'POST' && action === 'token') {
        const b = await readBody(req);
        const tk = (b.token || '').toString().trim();
        if (!tk) { await db.setSetting('gh_token', ''); return sendJson(res, 200, { ok: true, configured: false, cleared: true }); }
        const r = await gh('/user', null, tk);
        if (!r.ok) return sendJson(res, 400, { ok: false, error: '令牌验证失败：' + (r.networkError || ('HTTP ' + r.status)) });
        await db.setSetting('gh_token', tk);
        return sendJson(res, 200, { ok: true, configured: true, login: r.body.login, avatar: r.body.avatar_url });
      }
      if (req.method === 'GET' && action === 'repos') {
        const r = await gh('/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member');
        if (r.noToken) return sendJson(res, 400, { ok: false, error: '尚未配置 GitHub 令牌' });
        if (!r.ok) return sendJson(res, 502, { ok: false, error: '拉取仓库失败：' + (r.networkError || ('HTTP ' + r.status)) });
        const repos = (r.body || []).map(x => ({
          full_name: x.full_name, owner: x.owner.login, name: x.name, description: x.description || '',
          private: x.private, default_branch: x.default_branch, open_issues_count: x.open_issues_count,
          pushed_at: x.pushed_at, html_url: x.html_url, language: x.language,
        }));
        return sendJson(res, 200, { ok: true, repos, rate: r.rate });
      }
      if (req.method === 'GET' && action === 'repo') {
        const owner = url.searchParams.get('owner'), repo = url.searchParams.get('repo');
        if (!owner || !repo) return sendJson(res, 400, { ok: false, error: '缺少 owner / repo 参数' });
        const seg = '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo);
        const [meta, pulls, miles, commits] = await Promise.all([
          gh(seg), gh(seg + '/pulls?state=open&per_page=100'),
          gh(seg + '/milestones?state=open&sort=due_on&direction=asc&per_page=10'),
          gh(seg + '/commits?per_page=1'),
        ]);
        if (meta.noToken) return sendJson(res, 400, { ok: false, error: '尚未配置 GitHub 令牌' });
        if (!meta.ok) return sendJson(res, 502, { ok: false, error: '拉取仓库摘要失败：' + (meta.networkError || ('HTTP ' + meta.status)) });
        const openPR = Array.isArray(pulls.body) ? pulls.body.length : 0;
        const openIssues = Math.max(0, (meta.body.open_issues_count || 0) - openPR);
        const lastCommit = Array.isArray(commits.body) && commits.body[0] ? {
          sha: commits.body[0].sha.slice(0, 7), message: (commits.body[0].commit.message || '').split('\n')[0],
          author: commits.body[0].commit.author && commits.body[0].commit.author.name,
          date: commits.body[0].commit.author && commits.body[0].commit.author.date, html_url: commits.body[0].html_url,
        } : null;
        const milestones = Array.isArray(miles.body) ? miles.body.map(m => ({
          title: m.title, due_on: m.due_on, open: m.open_issues, closed: m.closed_issues,
          progress: (m.open_issues + m.closed_issues) ? Math.round(m.closed_issues / (m.open_issues + m.closed_issues) * 100) : 0, html_url: m.html_url,
        })) : [];
        return sendJson(res, 200, {
          ok: true, repo: {
            full_name: meta.body.full_name, html_url: meta.body.html_url, default_branch: meta.body.default_branch,
            description: meta.body.description || '', stars: meta.body.stargazers_count, forks: meta.body.forks_count,
            open_pr: openPR, open_issues: openIssues, milestones, last_commit: lastCommit,
          }, rate: meta.rate,
        });
      }
      if (req.method === 'GET' && action === 'binds') {
        const proj = url.searchParams.get('project');
        const rows = proj ? await db.all('SELECT * FROM project_repo_bind WHERE project = ? ORDER BY id ASC', [proj])
          : await db.all('SELECT * FROM project_repo_bind ORDER BY id ASC');
        return sendJson(res, 200, { ok: true, binds: rows });
      }
      if (req.method === 'POST' && action === 'bind') {
        const b = await readBody(req);
        const project = (b.project || '').toString().trim(), owner = (b.owner || '').toString().trim(), repo = (b.repo || '').toString().trim();
        if (!project || !owner || !repo) return sendJson(res, 400, { ok: false, error: '缺少 project / owner / repo' });
        try {
          const r = await db.run('INSERT INTO project_repo_bind (project,owner,repo,created_by) VALUES (?,?,?,?)', [project, owner, repo, me.id]);
          return sendJson(res, 201, { ok: true, bind: await db.get('SELECT * FROM project_repo_bind WHERE id = ?', [r.lastInsertRowid]) });
        } catch (e) {
          if (/UNIQUE/i.test(e.message)) return sendJson(res, 409, { ok: false, error: '该仓库已绑定到此项目' });
          throw e;
        }
      }
      if (req.method === 'DELETE' && action === 'bind' && parts[3]) {
        const bid = parseInt(parts[3], 10);
        if (!(await db.get('SELECT id FROM project_repo_bind WHERE id = ?', [bid]))) return sendJson(res, 404, { ok: false, error: '绑定不存在' });
        await db.run('DELETE FROM project_repo_bind WHERE id = ?', [bid]);
        return sendJson(res, 200, { ok: true, id: bid });
      }
      return sendJson(res, 404, { ok: false, error: 'Not found' });
    }

    return sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (e) {
    return sendJson(res, 500, { ok: false, error: e.message });
  }
};
