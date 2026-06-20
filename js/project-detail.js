/* =========================================================
   ProFlow · 项目详情模块（真实持久化）
   ---------------------------------------------------------
   - ?id= 取项目：GET /api/projects/:id  → 项目 + 任务 + 绑定仓库
   - 任务可勾选完成：PATCH /api/tasks/:id
   - 动态：GET /api/activity 过滤出本项目相关记录
   - 编辑：PATCH /api/projects/:id（名称/简介/状态）
   ========================================================= */
(function () {
  'use strict';
  if (!window.Auth || !Auth.token()) return;

  var pid = parseInt(new URLSearchParams(location.search).get('id'), 10);
  var STATUS_BADGE = { '进行中': 'b-blue', '已完成': 'b-green', '已归档': 'b-gray' };
  var PRIORITY_BADGE = { '紧急': 'b-red', '重要': 'b-amber', '沟通': 'b-blue', '日常': 'b-green', '挑战': 'b-purple' };
  var CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6L9 17l-5-5"/></svg>';
  var me = Auth.user() || {};
  var project = null, tasks = [];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function api(p, o) { return Auth.authFetch(p, o); }
  function $(id) { return document.getElementById(id); }
  function rel(iso) {
    if (!iso) return '';
    var d = new Date(iso.replace(' ', 'T')), diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
    if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
    if (diff < 172800) return '昨天';
    return Math.floor(diff / 86400) + ' 天前';
  }

  function renderHeader() {
    var c = project.color || '#6366f1';
    $('pdCover').style.background = 'linear-gradient(90deg,' + c + ',' + c + 'cc)';
    $('pdCrumb').textContent = project.name;
    document.title = project.name + ' · ProFlow';
    $('pdTitle').textContent = project.name;
    $('pdDesc').textContent = project.description || '暂无简介';
    var st = $('pdStatus');
    st.className = 'badge-pill ' + (STATUS_BADGE[project.status] || 'b-gray');
    st.textContent = project.status || '进行中';
    $('pdProg').textContent = (project.progress || 0) + '%';
    $('pdProgBar').style.width = (project.progress || 0) + '%';
    $('pdOwner').textContent = project.owner_name || '—';
    $('pdCount').textContent = (project.task_total || 0) + ' 个';
    // 协作成员头像：本项目任务里去重的被指派者
    var seen = {}, avs = [];
    tasks.forEach(function (t) {
      if (t.assignee_id && !seen[t.assignee_id]) {
        seen[t.assignee_id] = 1;
        avs.push('<span class="avatar" title="' + esc(t.assignee_name || '') + '"' +
          (t.assignee_color ? ' style="background:' + esc(t.assignee_color) + '"' : '') + '>' +
          esc((t.assignee_name || '?').charAt(0)) + '</span>');
      }
    });
    $('pdMembers').innerHTML = avs.join('') || '<span class="text-3 fs-13">暂无</span>';
  }

  function renderTasks() {
    var box = $('pdTasks');
    if (!tasks.length) {
      box.innerHTML = '<div class="text-3" style="text-align:center;padding:24px">本项目还没有任务，去<a href="tasks.html">任务清单</a>发布吧 ✦</div>';
    } else {
      box.innerHTML = tasks.map(function (t) {
        var badge = PRIORITY_BADGE[t.priority] ? '<span class="badge-pill ' + PRIORITY_BADGE[t.priority] + '">' + esc(t.priority) + '</span>' : '';
        return '<div class="task-row' + (t.done ? ' done' : '') + '" data-id="' + t.id + '">' +
          '<div class="checkbox js-toggle">' + CHECK + '</div>' +
          '<span class="task-title">' + esc(t.title) + '</span>' + badge +
          '<span class="text-3 fs-13" style="margin-left:auto">' + esc(t.status || '') + '</span></div>';
      }).join('');
    }
    var done = tasks.filter(function (t) { return t.done; }).length;
    $('taskProgress').textContent = done + ' / ' + tasks.length + ' 已完成';
  }

  function renderOverview() {
    $('pdOverview').textContent = project.description || '该项目暂无概述。可点右上角「编辑」补充。';
    $('pdMeta').innerHTML =
      '<div><span class="text-3">状态</span><div class="fw-700">' + esc(project.status || '进行中') + '</div></div>' +
      '<div><span class="text-3">创建于</span><div class="fw-700">' + esc((project.created_at || '').slice(0, 10)) + '</div></div>' +
      '<div><span class="text-3">最近更新</span><div class="fw-700">' + esc((project.updated_at || '').slice(0, 10)) + '</div></div>';
  }

  function renderRepos(binds) {
    var box = $('pdRepos');
    if (!binds || !binds.length) {
      box.innerHTML = '<div class="text-3" style="text-align:center;padding:24px">尚未绑定 GitHub 仓库。可在 <a href="github.html">GitHub 仓库</a> 页把此项目绑定到仓库。</div>';
      return;
    }
    box.innerHTML = binds.map(function (b) {
      var full = b.owner + '/' + b.repo;
      return '<div class="list-item"><span style="font-size:22px">⎇</span>' +
        '<div style="flex:1"><b>' + esc(full) + '</b><br>' +
        '<span class="text-3 fs-13">已绑定到本项目</span></div>' +
        '<a class="btn btn--sm" href="https://github.com/' + esc(full) + '" target="_blank" rel="noopener">打开</a></div>';
    }).join('');
  }

  function loadTimeline() {
    api('/api/activity?limit=100').then(function (res) {
      var box = $('pdTimeline');
      if (!res || !res.ok) { box.innerHTML = ''; return; }
      var taskIds = {}; tasks.forEach(function (t) { taskIds[t.id] = 1; });
      var items = res.activity.filter(function (a) {
        return (a.entity_type === 'project' && a.entity_id === pid) ||
               (a.entity_type === 'task' && taskIds[a.entity_id]);
      }).slice(0, 12);
      if (!items.length) { box.innerHTML = '<div class="text-3 fs-13" style="padding:8px">暂无动态</div>'; return; }
      var cls = { complete: 'green', create: '', update: 'amber', delete: 'red' };
      box.innerHTML = items.map(function (a) {
        return '<div class="timeline__item ' + (cls[a.action] || '') + '">' +
          '<b>' + esc(a.user_name || '某成员') + '</b> ' + esc(a.summary || '') +
          '<br><span class="timeline__time">' + rel(a.created_at) + '</span></div>';
      }).join('');
    }).catch(function () {});
  }

  /* ---------- 任务勾选（事件委托） ---------- */
  document.addEventListener('click', function (e) {
    var row = e.target.closest('#pdTasks .task-row');
    if (!row || !e.target.closest('.js-toggle')) return;
    var id = parseInt(row.dataset.id, 10);
    var t = tasks.find(function (x) { return x.id === id; });
    if (!t) return;
    api('/api/tasks/' + id, { method: 'PATCH', body: JSON.stringify({ done: !t.done }) }).then(function (res) {
      if (res && res.ok) {
        Object.assign(t, res.task);
        // 重算项目进度
        var done = tasks.filter(function (x) { return x.done; }).length;
        project.progress = tasks.length ? Math.round(done / tasks.length * 100) : 0;
        project.task_done = done;
        renderTasks(); renderHeader(); loadTimeline();
      } else if (typeof toast === 'function') toast((res && res.error) || '更新失败');
    });
  });

  /* ---------- 编辑项目（小模态框） ---------- */
  function editModal() {
    if ($('pdEditModal')) return;
    var html =
      '<div class="modal-mask" id="pdEditModal"><div class="modal">' +
        '<div class="modal__head"><h3>编辑项目</h3><button class="icon-btn" id="pdmClose">✕</button></div>' +
        '<div class="modal__body">' +
          '<div class="field"><label>名称</label><input type="text" id="pdmName" maxlength="60"></div>' +
          '<div class="field"><label>简介</label><input type="text" id="pdmDesc" maxlength="120"></div>' +
          '<div class="field"><label>状态</label><select id="pdmStatus">' +
            '<option>进行中</option><option>已完成</option><option>已归档</option></select></div>' +
        '</div>' +
        '<div class="modal__foot"><button class="btn" id="pdmCancel">取消</button>' +
          '<button class="btn btn--primary" id="pdmSave">保存</button></div>' +
      '</div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    $('pdmClose').onclick = $('pdmCancel').onclick = function () { $('pdEditModal').classList.remove('show'); };
    $('pdmSave').onclick = function () {
      var payload = {
        name: $('pdmName').value.trim(),
        description: $('pdmDesc').value.trim(),
        status: $('pdmStatus').value
      };
      if (!payload.name) { if (typeof toast === 'function') toast('名称不能为空'); return; }
      api('/api/projects/' + pid, { method: 'PATCH', body: JSON.stringify(payload) }).then(function (res) {
        if (res && res.ok) {
          Object.assign(project, res.project);
          $('pdEditModal').classList.remove('show');
          renderHeader(); renderOverview();
          if (typeof toast === 'function') toast('已保存 ✓');
        } else if (typeof toast === 'function') toast((res && res.error) || '保存失败');
      });
    };
  }
  var editBtn = $('pdEdit');
  if (editBtn) editBtn.onclick = function () {
    editModal();
    $('pdmName').value = project.name || '';
    $('pdmDesc').value = project.description || '';
    $('pdmStatus').value = project.status || '进行中';
    $('pdEditModal').classList.add('show');
  };

  /* ---------- 初次加载 ---------- */
  if (!pid) { $('pdTitle').textContent = '缺少项目 id'; return; }
  api('/api/projects/' + pid).then(function (res) {
    if (res && res.ok) {
      project = res.project; tasks = res.tasks || [];
      renderHeader(); renderTasks(); renderOverview(); renderRepos(res.binds); loadTimeline();
    } else {
      $('pdTitle').textContent = (res && res.error) || '项目不存在';
    }
  }).catch(function () { $('pdTitle').textContent = '连不上后端'; });
})();
