/* ============================================================
   ProFlow · Hermes 本地桥接服务 (zero-dependency Node)
   ------------------------------------------------------------
   浏览器不能直接调用本地 CLI，这个服务在中间转一道：
     ProFlow 网页 --HTTP--> 本服务 --spawn--> hermes -z "<prompt>"
   多轮对话用 hermes 的 --continue <session> 维持上下文。
   ============================================================ */

const http = require('http');
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');

/* ---------- 配置（可用环境变量覆盖） ---------- */
const PORT = parseInt(process.env.HERMES_BRIDGE_PORT || '8765', 10);
const HOST = '127.0.0.1';                       // 仅本机，安全
const TIMEOUT_MS = parseInt(process.env.HERMES_TIMEOUT_MS || '180000', 10);

// 默认 hermes 路径（本机已检测到的），允许用 HERMES_BIN 覆盖
const DEFAULT_BIN = path.join(
  os.homedir(),
  'AppData', 'Local', 'hermes', 'hermes-agent', 'venv', 'Scripts', 'hermes.exe'
);
const HERMES_BIN = process.env.HERMES_BIN || DEFAULT_BIN;

/* ---------- 工具函数 ---------- */
// 会话名只允许字母数字下划线，防注入
function safeSession(s) {
  const v = String(s || 'proflow_default').replace(/[^a-zA-Z0-9_]/g, '_');
  return v.slice(0, 64) || 'proflow_default';
}

// 按会话串行化，避免同一会话并发写坏上下文
const sessionLocks = new Map();
function withSessionLock(session, fn) {
  const prev = sessionLocks.get(session) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  sessionLocks.set(session, next);
  next.finally(() => { if (sessionLocks.get(session) === next) sessionLocks.delete(session); });
  return next;
}

// 调用 hermes 一次性模式
function runHermes(message, session) {
  return new Promise((resolve, reject) => {
    const args = ['-z', message, '--continue', session, '--cli'];
    const child = spawn(HERMES_BIN, args, { shell: false });

    let out = '', err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Hermes 响应超时（' + (TIMEOUT_MS / 1000) + 's）'));
    }, TIMEOUT_MS);

    child.stdout.on('data', d => { out += d.toString(); });
    child.stderr.on('data', d => { err += d.toString(); });
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(out.trim());
      else reject(new Error('Hermes 退出码 ' + code + '：' + (err.trim() || out.trim()).slice(0, 500)));
    });
  });
}

/* ---------- CORS ---------- */
function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');   // 仅监听 127.0.0.1，本机使用
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

/* ---------- HTTP 服务 ---------- */
const server = http.createServer((req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  // 健康检查
  if (req.method === 'GET' && req.url === '/health') {
    return sendJson(res, 200, {
      ok: true,
      service: 'hermes-bridge',
      hermesFound: fs.existsSync(HERMES_BIN),
      hermesBin: HERMES_BIN,
    });
  }

  // 聊天
  if (req.method === 'POST' && req.url === '/api/chat') {
    let raw = '';
    req.on('data', c => {
      raw += c;
      if (raw.length > 1e6) req.destroy();   // 防超大请求
    });
    req.on('end', () => {
      let body;
      try { body = JSON.parse(raw || '{}'); }
      catch { return sendJson(res, 400, { ok: false, error: '请求体不是合法 JSON' }); }

      const message = (body.message || '').toString().trim();
      const session = safeSession(body.session);
      if (!message) return sendJson(res, 400, { ok: false, error: '消息不能为空' });
      if (!fs.existsSync(HERMES_BIN)) {
        return sendJson(res, 500, { ok: false, error: '找不到 hermes 可执行文件：' + HERMES_BIN });
      }

      withSessionLock(session, () => runHermes(message, session))
        .then(reply => sendJson(res, 200, { ok: true, reply, session }))
        .catch(e => sendJson(res, 500, { ok: false, error: e.message }));
    });
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
});

// 防重复启动：端口被占用说明已有实例在跑，优雅退出（自启 + 手动启动不冲突）
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log('端口 ' + PORT + ' 已被占用，可能已有桥接服务在运行，本实例退出。');
    process.exit(0);
  }
  console.error(e);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log('======================================================');
  console.log(' ProFlow · Hermes 桥接服务已启动');
  console.log(' 地址:   http://' + HOST + ':' + PORT);
  console.log(' Hermes: ' + HERMES_BIN);
  console.log(' 存在:   ' + (fs.existsSync(HERMES_BIN) ? '✓' : '✗ 未找到，请设置 HERMES_BIN'));
  console.log(' 健康检查: http://' + HOST + ':' + PORT + '/health');
  console.log('======================================================');
  console.log(' 关闭服务: Ctrl+C');
});
