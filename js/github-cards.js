/* =========================================================
   ProFlow · 「我的项目」卡片 GitHub 装饰层
   ---------------------------------------------------------
   读取 /api/github/binds，按项目名匹配 projects.html 里的卡片，
   给已绑定仓库的卡片加上：左上角 GitHub 标识 + 底部仓库信息条
   （待评审 PR / Issue 数 / 当前里程碑 / 最近提交）。
   未登录或后端不可用时静默跳过，不影响原页面。
   ========================================================= */
(function () {
  'use strict';
  if (!window.Auth || !Auth.token()) return;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function timeAgo(iso) {
    if (!iso) return '—';
    var d = (Date.now() - new Date(iso).getTime()) / 1000;
    if (d < 3600) return Math.floor(d / 60) + ' 分钟前';
    if (d < 86400) return Math.floor(d / 3600) + ' 小时前';
    if (d < 86400 * 30) return Math.floor(d / 86400) + ' 天前';
    return new Date(iso).toLocaleDateString('zh-CN');
  }

  // 建立 项目名 -> [bind...] 映射
  Auth.authFetch('/api/github/binds').then(function (res) {
    if (!res || !res.ok || !res.binds.length) return;
    var byProject = {};
    res.binds.forEach(function (b) { (byProject[b.project] = byProject[b.project] || []).push(b); });

    document.querySelectorAll('.proj-card').forEach(function (card) {
      var h = card.querySelector('h3');
      if (!h) return;
      var binds = byProject[h.textContent.trim()];
      if (!binds || !binds.length) return;
      decorate(card, binds);
    });
  }).catch(function () {});

  function decorate(card, binds) {
    // 左上角 GitHub 已绑定标识
    card.style.position = card.style.position || 'relative';
    var flag = document.createElement('span');
    flag.title = '已绑定 GitHub 仓库';
    flag.style.cssText = 'position:absolute;top:12px;left:12px;width:22px;height:22px;display:flex;align-items:center;justify-content:center;background:#1a1d29;color:#fff;border-radius:6px;font-size:12px';
    flag.textContent = '';
    flag.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 .5a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.3-1.8-1.3-1.8-1.1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1.1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.8-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0C17 4.6 18 4.9 18 4.9c.6 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 12 .5Z"/></svg>';
    card.appendChild(flag);

    // 底部仓库信息条
    var bar = document.createElement('div');
    bar.style.cssText = 'margin-top:12px;padding-top:10px;border-top:1px solid var(--border,#eee);font-size:12px;color:var(--text-3,#9ca3af);line-height:1.6';
    var full = binds[0].owner + '/' + binds[0].repo;
    bar.innerHTML = '<span>📦 ' + esc(full) + (binds.length > 1 ? ' 等 ' + binds.length + ' 个仓库' : '') + '</span><br><span class="gh-line">⏳ 同步中…</span>';
    card.appendChild(bar);

    var line = bar.querySelector('.gh-line');
    Auth.authFetch('/api/github/repo?owner=' + encodeURIComponent(binds[0].owner) + '&repo=' + encodeURIComponent(binds[0].repo))
      .then(function (res) {
        if (!res || !res.ok) { line.textContent = '⚠ ' + ((res && res.error) || '同步失败'); return; }
        var r = res.repo, ms = r.milestones && r.milestones[0], lc = r.last_commit;
        line.innerHTML =
          '🔀 待评审 ' + r.open_pr + ' · 🟡 Issue ' + r.open_issues +
          (ms ? ' · 🏁 ' + esc(ms.title) : '') +
          (lc ? ' · ⏱ ' + timeAgo(lc.date) : '');
      }).catch(function () { line.textContent = '⚠ 同步失败'; });
  }
})();
