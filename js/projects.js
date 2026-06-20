/* =========================================================
   ProFlow · 项目列表模块（真实持久化）
   ---------------------------------------------------------
   - 加载：GET  /api/projects        带进度/任务数/成员数聚合
   - 新建：POST /api/projects         自带轻量模态框
   - 过滤：按状态 tab（全部/进行中/已完成/已归档）
   - 卡片点击进入 project-detail.html?id=
   所有请求经 Auth.authFetch 自动带 Bearer Token。
   ========================================================= */
(function () {
  'use strict';
  if (!window.Auth || !Auth.token()) return;

  var grid = document.getElementById('projGrid');
  if (!grid) return;

  var projects = [];
  var filter = '';                 // '' | 进行中 | 已完成 | 已归档

  var STATUS_BADGE = { '进行中': 'b-blue', '已完成': 'b-green', '已归档': 'b-gray' };
  var EMOJIS = ['📁', '📊', '📱', '🎨', '📚', '💻', '🚀', '🧩', '📦', '🎯'];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function api(p, o) { return Auth.authFetch(p, o); }
  // 用项目 id 稳定挑一个 emoji / 渐变，保证同项目每次一致
  function emojiOf(p) { return EMOJIS[(p.id || 0) % EMOJIS.length]; }
  function coverOf(p) {
    var c = p.color || '#6366f1';
    return 'linear-gradient(90deg,' + c + ',' + c + 'cc)';
  }

  function summary() {
    var total = projects.length;
    var active = projects.filter(function (p) { return p.status === '进行中'; }).length;
    var done = projects.filter(function (p) { return p.status === '已完成'; }).length;
    var el = document.getElementById('projSummary');
    if (el) el.textContent = '共 ' + total + ' 个项目 · ' + active + ' 个进行中 · ' + done + ' 个已完成';
  }

  function cardHtml(p) {
    var prog = p.progress || 0;
    var progClass = prog >= 100 ? 'progress green' : (prog >= 60 ? 'progress' : 'progress amber');
    var badge = STATUS_BADGE[p.status] || 'b-gray';
    var owner = p.owner_name ? '<span class="avatar" title="负责人 ' + esc(p.owner_name) + '"' +
      (p.color ? ' style="background:' + esc(p.color) + '"' : '') + '>' + esc(p.owner_name.charAt(0)) + '</span>' : '';
    return '<a href="project-detail.html?id=' + p.id + '" class="card proj-card reveal" data-search="' + esc(p.name) + '">' +
      '<div class="cover" style="background:' + coverOf(p) + '"></div>' +
      '<div class="flex justify-between items-center mb-16">' +
        '<span style="font-size:26px">' + emojiOf(p) + '</span>' +
        '<span class="badge-pill ' + badge + '">' + esc(p.status || '进行中') + '</span>' +
      '</div>' +
      '<h3 style="font-size:16px">' + esc(p.name) + '</h3>' +
      '<p class="text-2 fs-13" style="margin:6px 0 16px">' + (esc(p.description) || '暂无描述') + '</p>' +
      '<div class="' + progClass + '"><span style="width:' + prog + '%"></span></div>' +
      '<div class="flex justify-between mt-16 text-3 fs-13">' +
        '<span>' + prog + '% · ' + (p.task_total || 0) + ' 任务</span>' +
        '<div class="avatars">' + owner + '</div>' +
      '</div>' +
    '</a>';
  }

  function render() {
    var list = filter ? projects.filter(function (p) { return p.status === filter; }) : projects;
    if (!list.length) {
      grid.innerHTML = '<div class="card" style="grid-column:1/-1"><div class="card__body text-3" ' +
        'style="text-align:center;padding:34px">' +
        (filter ? '没有「' + esc(filter) + '」状态的项目' : '还没有项目，点右上角「＋ 新建项目」开始吧 ✦') +
        '</div></div>';
      return;
    }
    grid.innerHTML = list.map(cardHtml).join('');
  }

  /* ---------- 状态过滤 tab ---------- */
  var tabs = document.getElementById('projTabs');
  if (tabs) {
    tabs.addEventListener('click', function (e) {
      var tab = e.target.closest('.tab');
      if (!tab) return;
      tabs.querySelectorAll('.tab').forEach(function (t) { t.classList.remove('active'); });
      tab.classList.add('active');
      filter = tab.dataset.status || '';
      render();
    });
  }

  /* ---------- 新建项目：自带模态框 ---------- */
  function injectModal() {
    if (document.getElementById('projModal')) return;
    var html =
      '<div class="modal-mask" id="projModal">' +
        '<div class="modal">' +
          '<div class="modal__head"><h3>新建项目</h3>' +
            '<button class="icon-btn" id="projModalClose">✕</button></div>' +
          '<div class="modal__body">' +
            '<div class="field"><label>项目名称</label>' +
              '<input type="text" id="projName" placeholder="如：毕业设计平台" maxlength="60"></div>' +
            '<div class="field"><label>项目简介</label>' +
              '<input type="text" id="projDesc" placeholder="一句话描述这个项目…" maxlength="120"></div>' +
            '<div class="field"><label>状态</label>' +
              '<select id="projStatus"><option>进行中</option><option>已完成</option><option>已归档</option></select></div>' +
            '<div class="field"><label>主题色</label>' +
              '<input type="color" id="projColor" value="#6366f1" style="width:60px;height:36px;padding:2px"></div>' +
          '</div>' +
          '<div class="modal__foot">' +
            '<button class="btn" id="projCancel">取消</button>' +
            '<button class="btn btn--primary" id="projSave">创建</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.insertAdjacentHTML('beforeend', html);
    document.getElementById('projModalClose').onclick = close;
    document.getElementById('projCancel').onclick = close;
    document.getElementById('projSave').onclick = save;
    document.getElementById('projModal').addEventListener('click', function (e) {
      if (e.target.id === 'projModal') close();
    });
  }
  function open() { injectModal(); document.getElementById('projModal').classList.add('show'); document.getElementById('projName').focus(); }
  function close() { var m = document.getElementById('projModal'); if (m) m.classList.remove('show'); }
  function save() {
    var name = document.getElementById('projName').value.trim();
    if (!name) { if (typeof toast === 'function') toast('请填写项目名称'); return; }
    var payload = {
      name: name,
      description: document.getElementById('projDesc').value.trim(),
      status: document.getElementById('projStatus').value,
      color: document.getElementById('projColor').value
    };
    api('/api/projects', { method: 'POST', body: JSON.stringify(payload) }).then(function (res) {
      if (res && res.ok) {
        projects.unshift(res.project);
        close();
        summary(); render();
        if (typeof toast === 'function') toast('已创建项目「' + name + '」✓');
      } else if (typeof toast === 'function') {
        toast('创建失败：' + ((res && res.error) || ''));
      }
    });
  }
  var btn = document.getElementById('newProjBtn');
  if (btn) btn.onclick = open;

  /* ---------- 初次加载 ---------- */
  api('/api/projects').then(function (res) {
    if (res && res.ok) { projects = res.projects; summary(); render(); }
    else throw new Error();
  }).catch(function () {
    grid.innerHTML = '<div class="card" style="grid-column:1/-1"><div class="card__body" ' +
      'style="text-align:center;color:var(--text-2);padding:28px">' +
      '<p style="font-size:30px">🔌</p><p><b>连不上后端</b></p>' +
      '<p class="fs-13 text-3 mt-8">请先启动 proflow-api：<code>node proflow-api/server.js</code></p></div></div>';
  });
})();
