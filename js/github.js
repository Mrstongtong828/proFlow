/* =========================================================
   ProFlow · GitHub 联动模块前端（PAT + 轮询，零依赖）
   ---------------------------------------------------------
   · 连接：POST /api/github/token 保存并验证个人访问令牌（PAT）
   · 状态：GET  /api/github/status
   · 仓库：GET  /api/github/repos
   · 摘要：GET  /api/github/repo?owner=&repo=
   · 绑定：GET/POST/DELETE /api/github/bind(s)
   所有请求经 Auth.authFetch 自动带 Bearer Token。
   ========================================================= */
(function () {
  'use strict';
  if (!window.Auth || !Auth.requireAuth()) return;

  // 与 projects.html 卡片标题一致的项目名（绑定按项目名归集）
  var PROJECTS = [
    '个人作品集网站改版',
    '毕业设计：数据可视化平台',
    'UI 组件库整理',
    '英语六级备考计划',
    '开源项目贡献',
    '2026 上半年读书计划',
  ];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function api(path, opts) { return Auth.authFetch(path, opts); }
  function say(msg) { if (typeof toast === 'function') toast(msg); }
  function timeAgo(iso) {
    if (!iso) return '—';
    var d = (Date.now() - new Date(iso).getTime()) / 1000;
    if (d < 60) return '刚刚';
    if (d < 3600) return Math.floor(d / 60) + ' 分钟前';
    if (d < 86400) return Math.floor(d / 3600) + ' 小时前';
    if (d < 86400 * 30) return Math.floor(d / 86400) + ' 天前';
    return new Date(iso).toLocaleDateString('zh-CN');
  }

  var statusBody = document.getElementById('ghStatusBody');
  var reposCard = document.getElementById('ghReposCard');
  var reposEl = document.getElementById('ghRepos');
  var reposCount = document.getElementById('ghReposCount');
  var bindsEl = document.getElementById('ghBinds');

  /* ---------- ① 连接状态 ---------- */
  function loadStatus() {
    statusBody.innerHTML = '<p class="text-3 fs-13">正在检查连接状态…</p>';
    api('/api/github/status').then(function (res) {
      if (res.ok && res.configured && res.online) {
        renderConnected(res);
        reposCard.style.display = '';
        loadRepos();
      } else if (res.ok && res.configured && !res.online) {
        renderForm('令牌已配置但无法连接：' + (res.error || '未知错误') + '。可重新填入有效令牌。');
      } else {
        renderForm('');
      }
      loadBinds();
    }).catch(function () {
      statusBody.innerHTML = '<div class="gh-empty"><p style="font-size:30px">🔌</p>' +
        '<p><b>连不上 ProFlow 后端</b></p><p class="fs-13 text-3 mt-8">请先启动 proflow-api（双击 <code>proflow-api/start.bat</code>）。</p></div>';
    });
  }

  function renderConnected(info) {
    var rate = info.rate || {};
    statusBody.innerHTML =
      '<div class="gh-status">' +
        (info.avatar ? '<img src="' + esc(info.avatar) + '" alt="">' : '') +
        '<div style="flex:1">' +
          '<div style="font-weight:700;font-size:15px">已连接 GitHub：@' + esc(info.login) +
            (info.name ? ' <span class="text-3 fs-13">（' + esc(info.name) + '）</span>' : '') + '</div>' +
          '<div class="text-3 fs-13" style="margin-top:4px">本小时剩余 API 额度：' +
            esc(rate.remaining || '?') + ' / ' + esc(rate.limit || '?') + '</div>' +
        '</div>' +
        '<button class="btn" id="ghChangeToken">更换令牌</button>' +
      '</div>';
    document.getElementById('ghChangeToken').addEventListener('click', function () { renderForm(''); });
  }

  function renderForm(note) {
    statusBody.innerHTML =
      (note ? '<p class="badge-pill b-amber" style="display:inline-block;margin-bottom:12px">' + esc(note) + '</p>' : '') +
      '<p class="fs-13 text-2" style="margin-bottom:10px">前往 GitHub → <b>Settings → Developer settings → Personal access tokens</b> 生成令牌' +
        '（建议勾选 <code>repo</code> 读取权限），粘贴到下方保存。令牌仅存于本机后端，不会进版本库。</p>' +
      '<div class="field"><label>个人访问令牌（PAT）</label>' +
        '<input type="password" id="ghTokenInput" placeholder="ghp_xxx 或 github_pat_xxx" autocomplete="off"></div>' +
      '<button class="btn btn--primary" id="ghSaveToken">保存并验证</button>';
    document.getElementById('ghSaveToken').addEventListener('click', function () {
      var btn = this;
      var tk = document.getElementById('ghTokenInput').value.trim();
      if (!tk) { say('请粘贴令牌'); return; }
      btn.disabled = true; btn.textContent = '验证中…';
      api('/api/github/token', { method: 'POST', body: JSON.stringify({ token: tk }) }).then(function (res) {
        btn.disabled = false; btn.textContent = '保存并验证';
        if (res.ok && res.configured) { say('已连接 @' + res.login + ' ✓'); loadStatus(); }
        else { say(res.error || '令牌无效'); }
      }).catch(function () { btn.disabled = false; btn.textContent = '保存并验证'; say('请求失败'); });
    });
  }

  /* ---------- ② 我的仓库 ---------- */
  function loadRepos() {
    reposEl.innerHTML = '<p class="text-3 fs-13" style="padding:8px">正在拉取仓库…</p>';
    api('/api/github/repos').then(function (res) {
      if (!res.ok) { reposEl.innerHTML = '<p class="text-3 fs-13" style="padding:8px">' + esc(res.error || '拉取失败') + '</p>'; return; }
      reposCount.textContent = '（共 ' + res.repos.length + ' 个）';
      if (!res.repos.length) { reposEl.innerHTML = '<div class="gh-empty">该令牌下没有可访问的仓库。</div>'; return; }
      reposEl.innerHTML = res.repos.map(repoCard).join('');
      reposEl.querySelectorAll('.js-bind').forEach(function (b) {
        b.addEventListener('click', function () { openBind(b.dataset.owner, b.dataset.repo); });
      });
    }).catch(function () { reposEl.innerHTML = '<p class="text-3 fs-13" style="padding:8px">请求失败</p>'; });
  }

  function repoCard(r) {
    return '<div class="card gh-repo reveal">' +
      '<div class="name">' + (r.private ? '🔒' : '📦') + ' ' + esc(r.full_name) + '</div>' +
      '<div class="desc">' + esc(r.description || '（无描述）') + '</div>' +
      '<div class="meta">' +
        (r.language ? '<span><span class="gh-dot" style="background:#6366f1"></span>' + esc(r.language) + '</span>' : '') +
        '<span>🟡 Issue ' + (r.open_issues_count || 0) + '</span>' +
        '<span>🌿 ' + esc(r.default_branch) + '</span>' +
        '<span>⏱ ' + timeAgo(r.pushed_at) + '</span>' +
      '</div>' +
      '<div class="flex" style="gap:8px;margin-top:6px">' +
        '<button class="btn btn--primary js-bind" style="padding:6px 12px" data-owner="' + esc(r.owner) + '" data-repo="' + esc(r.name) + '">绑定到项目</button>' +
        '<a class="btn" style="padding:6px 12px" href="' + esc(r.html_url) + '" target="_blank" rel="noopener">打开 →</a>' +
      '</div>' +
    '</div>';
  }

  /* ---------- 绑定模态框 ---------- */
  var pendingBind = null;
  function openBind(owner, repo) {
    pendingBind = { owner: owner, repo: repo };
    document.getElementById('ghBindRepo').value = owner + '/' + repo;
    var sel = document.getElementById('ghBindProject');
    sel.innerHTML = PROJECTS.map(function (p) { return '<option>' + esc(p) + '</option>'; }).join('');
    openModal('ghBindModal');
  }
  document.getElementById('ghBindConfirm').addEventListener('click', function () {
    if (!pendingBind) return;
    var project = document.getElementById('ghBindProject').value;
    api('/api/github/bind', {
      method: 'POST',
      body: JSON.stringify({ project: project, owner: pendingBind.owner, repo: pendingBind.repo })
    }).then(function (res) {
      closeModal('ghBindModal');
      if (res.ok) { say('已绑定到「' + project + '」✓'); loadBinds(); }
      else { say(res.error || '绑定失败'); }
    });
  });

  /* ---------- ③ 已绑定列表（带仓库摘要） ---------- */
  function loadBinds() {
    api('/api/github/binds').then(function (res) {
      if (!res.ok || !res.binds.length) {
        bindsEl.innerHTML = '<div class="gh-empty">还没有绑定任何仓库。在上方仓库卡片点「绑定到项目」即可。</div>';
        return;
      }
      bindsEl.innerHTML = res.binds.map(bindRow).join('');
      bindsEl.querySelectorAll('.js-unbind').forEach(function (b) {
        b.addEventListener('click', function () {
          if (!confirm('确定解绑 ' + b.dataset.full + '？')) return;
          api('/api/github/bind/' + b.dataset.id, { method: 'DELETE' }).then(function (r) {
            if (r.ok) { say('已解绑'); loadBinds(); } else { say(r.error || '解绑失败'); }
          });
        });
      });
      // 逐个拉取仓库摘要填充
      res.binds.forEach(function (bd) { fillSummary(bd); });
    });
  }

  function bindRow(bd) {
    var full = bd.owner + '/' + bd.repo;
    return '<div class="gh-bindrow">' +
      '<div style="flex:1">' +
        '<div><span class="gh-chip">' + esc(bd.project) + '</span> ⇄ ' +
          '<a class="gh-mono" href="https://github.com/' + esc(full) + '" target="_blank" rel="noopener">📦 ' + esc(full) + '</a></div>' +
        '<div class="gh-summary" id="ghsum-' + bd.id + '"><span class="text-3">加载摘要…</span></div>' +
      '</div>' +
      '<button class="btn js-unbind" style="padding:6px 12px" data-id="' + bd.id + '" data-full="' + esc(full) + '">解绑</button>' +
    '</div>';
  }

  function fillSummary(bd) {
    var box = document.getElementById('ghsum-' + bd.id);
    if (!box) return;
    api('/api/github/repo?owner=' + encodeURIComponent(bd.owner) + '&repo=' + encodeURIComponent(bd.repo)).then(function (res) {
      if (!res.ok) { box.innerHTML = '<span class="badge-pill b-red">' + esc(res.error || '拉取失败') + '</span>'; return; }
      var r = res.repo;
      var ms = r.milestones && r.milestones[0];
      var lc = r.last_commit;
      box.innerHTML =
        '<span>🔀 待评审 PR <b>' + r.open_pr + '</b></span>' +
        '<span>🟡 Issue <b>' + r.open_issues + '</b></span>' +
        '<span>🌿 ' + esc(r.default_branch) + '</span>' +
        (ms ? '<span>🏁 ' + esc(ms.title) + ' <b>' + ms.progress + '%</b></span>' : '<span class="text-3">无进行中里程碑</span>') +
        (lc ? '<span title="' + esc(lc.message) + '">⏱ 最近提交 ' + timeAgo(lc.date) + ' · <span class="gh-mono">' + esc(lc.sha) + '</span></span>' : '');
    }).catch(function () { box.innerHTML = '<span class="text-3">摘要加载失败</span>'; });
  }

  /* ---------- 刷新 ---------- */
  var refresh = document.getElementById('ghRefresh');
  if (refresh) refresh.addEventListener('click', loadStatus);

  loadStatus();
})();
