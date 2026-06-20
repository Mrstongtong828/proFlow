/* =========================================================
   ProFlow · 共享认证助手（全站通用）
   ---------------------------------------------------------
   - token / 当前用户存于 localStorage，跨页面保持登录
   - authFetch：自动带上 Bearer Token；遇 401 自动登出回登录页
   - requireAuth：受保护页面在加载时校验，未登录则跳转 login.html
   - 登录成功后用真实用户名/头像替换侧栏与顶栏里写死的「吴彤彤」
   依赖后端 proflow-api 的 /api/auth/*。
   ========================================================= */
window.Auth = (function () {
  'use strict';
  // 运行环境自适应：本地(file:// 或 127.0.0.1/localhost) → 直连本地 proflow-api；
  // 部署到 Vercel 等云端 → 走同源 /api（serverless 函数）。
  var IS_LOCAL = location.protocol === 'file:' || /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  var API = IS_LOCAL ? 'http://127.0.0.1:8787' : '';
  window.PROFLOW_IS_LOCAL = IS_LOCAL;
  var TOKEN_KEY = 'proflow_token';
  var USER_KEY = 'proflow_user';

  function token() { return localStorage.getItem(TOKEN_KEY) || ''; }
  function user() {
    try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); }
    catch (e) { return null; }
  }
  function save(t, u) {
    localStorage.setItem(TOKEN_KEY, t);
    localStorage.setItem(USER_KEY, JSON.stringify(u));
  }
  function clear() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }

  function json(path, opts) {
    return fetch(API + path, opts).then(function (r) { return r.json(); });
  }

  /* ---------- 认证动作 ---------- */
  function login(email, password) {
    return json('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: password })
    }).then(function (res) {
      if (res.ok) save(res.token, res.user);
      return res;
    });
  }
  function register(name, email, password, inviteCode) {
    return json('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name, email: email, password: password, inviteCode: inviteCode || '' })
    }).then(function (res) {
      if (res.ok) save(res.token, res.user);
      return res;
    });
  }
  function logout() {
    var t = token();
    var done = function () { clear(); location.href = 'login.html'; };
    if (!t) return done();
    fetch(API + '/api/auth/logout', {
      method: 'POST', headers: { 'Authorization': 'Bearer ' + t }
    }).then(done, done);
  }

  /* ---------- 带认证的 fetch（受保护接口都走它） ---------- */
  function authFetch(path, opts) {
    opts = opts || {};
    var headers = Object.assign(
      { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token() },
      opts.headers || {}
    );
    return fetch(API + path, Object.assign({}, opts, { headers: headers }))
      .then(function (r) {
        if (r.status === 401) { clear(); location.href = 'login.html'; throw new Error('未登录'); }
        return r.json();
      });
  }

  /* ---------- 页面守卫：未登录直接踢回登录页 ---------- */
  function requireAuth() {
    if (!token()) { location.replace('login.html'); return false; }
    return true;
  }

  /* ---------- 把布局里写死的身份替换成当前登录用户 ---------- */
  function applyIdentity() {
    var u = user();
    if (!u) return;
    var initial = (u.name || '?').trim().charAt(0);
    // 所有头像（侧栏 + 顶栏）
    document.querySelectorAll('.avatar').forEach(function (el) {
      el.textContent = initial;
      if (u.color) { el.style.background = u.color; el.style.color = '#fff'; }
    });
    // 侧栏底部用户名 / 角色
    var info = document.querySelector('.sidebar__user .info');
    if (info) {
      info.innerHTML = '<b>' + esc(u.name) + '</b><br><span>' + esc(u.role || '成员') + '</span>';
    }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /* ---------- 注入「退出登录」按钮到顶栏 ---------- */
  function injectLogout() {
    var actions = document.querySelector('.topbar__actions');
    if (!actions || document.getElementById('logoutBtn')) return;
    var btn = document.createElement('button');
    btn.id = 'logoutBtn';
    btn.className = 'icon-btn';
    btn.title = '退出登录';
    btn.setAttribute('aria-label', '退出登录');
    btn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>';
    btn.addEventListener('click', logout);
    actions.appendChild(btn);
  }

  // 布局由 app.js 在 DOMContentLoaded 时注入；稍后再套用身份，确保元素已存在
  document.addEventListener('DOMContentLoaded', function () {
    // 让 app.js 先注入侧栏/顶栏，再叠加身份信息
    setTimeout(function () { applyIdentity(); injectLogout(); }, 0);
  });

  return {
    API: API,
    token: token, user: user,
    login: login, register: register, logout: logout,
    authFetch: authFetch, requireAuth: requireAuth,
    applyIdentity: applyIdentity
  };
})();
