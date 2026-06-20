/* =========================================================
   ProFlow · 团队任务模块前端（认证 + 指派 + 真实持久化 CRUD）
   ---------------------------------------------------------
   第 2 步升级：单一共享工作区 + 「发布任务 = 指派给指定成员」。
   - 守卫：未登录由 Auth.requireAuth() 踢回 login.html
   - 加载：GET  /api/tasks[?mine=1]   渲染任务（带发布者 / 被指派者）
   - 成员：GET  /api/users            填充「指派给」下拉
   - 发布：POST /api/tasks            含 assignee_id
   - 完成：PATCH /api/tasks/:id       勾选 done
   - 删除：DELETE /api/tasks/:id      仅发布者可删（后端校验）
   所有请求经 Auth.authFetch 自动带 Bearer Token。
   ========================================================= */
(function () {
  'use strict';
  if (!window.Auth || !Auth.token()) return;   // 未登录，守卫已跳转

  var PRIORITY_BADGE = { '紧急': 'b-red', '重要': 'b-amber', '沟通': 'b-blue', '日常': 'b-green', '挑战': 'b-purple' };
  var CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6L9 17l-5-5"/></svg>';

  var groupsEl = document.getElementById('taskGroups');
  if (!groupsEl) return;

  var tasks = [];
  var users = [];
  var projects = [];
  var filter = 'all';                 // 'all' | 'mine'
  var me = Auth.user() || {};

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function api(path, opts) { return Auth.authFetch(path, opts); }

  // 把标题里的 [[笔记]] / [[笔记|别名]] 渲染成跳转笔记页的链接。
  // 入参已是 HTML 转义后的文本（[ ] 不会被转义，所以仍能识别）。
  function linkifyWiki(escaped) {
    return escaped.replace(/\[\[([^\]]+)\]\]/g, function (_, inner) {
      var parts = inner.split('|');
      var target = parts[0].trim();
      var label = (parts[1] || parts[0]).trim();
      return '<a class="task-wikilink" href="notes.html?open=' + encodeURIComponent(target) +
        '" title="打开笔记：' + target + '">🔗 ' + label + '</a>';
    });
  }

  /* ---------- 渲染任务行 ---------- */
  function rowHtml(t) {
    var badge = PRIORITY_BADGE[t.priority]
      ? '<span class="badge-pill ' + PRIORITY_BADGE[t.priority] + '">' + esc(t.priority) + '</span>' : '';
    var proj = t.project ? '<span class="tag">' + esc(t.project) + '</span>' : '';
    var due = t.due ? '<span class="text-3 fs-13">' + esc(t.due) + '</span>' : '';
    // 指派对象徽章：指派给我时高亮
    var aName = t.assignee_name || '未指派';
    var av = '<span class="av"' + (t.assignee_color ? ' style="background:' + esc(t.assignee_color) + '"' : '') + '>' +
      esc(aName.charAt(0)) + '</span>';
    var isMine = t.assignee_id === me.id;
    var assignee = '<span class="task-assignee" title="指派给 ' + esc(aName) +
      (t.creator_name ? '（由 ' + esc(t.creator_name) + ' 发布）' : '') + '">' +
      av + esc(aName) + '</span>';
    var mineTag = isMine ? '<span class="task-mine-tag">我的</span>' : '';
    return '<div class="task-row' + (t.done ? ' done' : '') + '" data-id="' + t.id + '" data-search="' + esc(t.title) + '">' +
      '<div class="checkbox js-toggle">' + CHECK_SVG + '</div>' +
      '<span class="task-title js-toggle">' + linkifyWiki(esc(t.title)) + '</span>' +
      proj + badge + due + assignee + mineTag +
      '<button class="task-del" title="删除任务（仅发布者）" aria-label="删除">&times;</button>' +
      '</div>';
  }

  function visibleTasks() {
    return filter === 'mine'
      ? tasks.filter(function (t) { return t.assignee_id === me.id; })
      : tasks;
  }

  function render() {
    var list = visibleTasks();
    var order = ['高优先级', '进行中'];
    var groups = {};
    list.forEach(function (t) { (groups[t.category] = groups[t.category] || []).push(t); });
    var cats = Object.keys(groups).sort(function (a, b) {
      var ia = order.indexOf(a), ib = order.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    var icons = { '高优先级': '📌', '进行中': '🗂' };
    if (!cats.length) {
      var empty = filter === 'mine'
        ? '还没有指派给你的任务 ✦'
        : '还没有任务，在上面发布第一条吧 ✦';
      groupsEl.innerHTML = '<div class="card"><div class="card__body text-3" style="text-align:center;padding:30px">' + empty + '</div></div>';
    } else {
      groupsEl.innerHTML = cats.map(function (cat) {
        return '<div class="card reveal mt-16">' +
          '<div class="card__head"><h3>' + (icons[cat] || '📋') + ' ' + esc(cat) +
          ' <span class="text-3 fs-13">(' + groups[cat].length + ')</span></h3></div>' +
          '<div class="card__body" style="padding:10px 14px">' +
          groups[cat].map(rowHtml).join('') + '</div></div>';
      }).join('');
    }
    updateProgress(list);
  }

  function updateProgress(list) {
    var total = list.length;
    var done = list.filter(function (t) { return t.done; }).length;
    var el = document.getElementById('taskProgress');
    if (el) el.textContent = done + ' / ' + total + ' 已完成';
    var bar = document.getElementById('taskProgressBar');
    if (bar) bar.style.width = (total ? Math.round(done / total * 100) : 0) + '%';
  }

  /* ---------- 过滤标签：全部 / 指派给我的 ---------- */
  var tabsEl = document.querySelector('.tabs');
  if (tabsEl) {
    tabsEl.addEventListener('click', function (e) {
      var tab = e.target.closest('.tab');
      if (!tab || !tab.dataset.filter) return;
      tabsEl.querySelectorAll('.tab').forEach(function (t) { t.classList.remove('active'); });
      tab.classList.add('active');
      filter = tab.dataset.filter;
      render();
    });
  }

  /* ---------- 交互：勾选 / 删除（事件委托） ---------- */
  groupsEl.addEventListener('click', function (e) {
    // 点击标题里的 [[笔记]] 链接：放行默认跳转，不触发勾选
    if (e.target.closest('.task-wikilink')) return;
    var row = e.target.closest('.task-row');
    if (!row) return;
    var id = parseInt(row.dataset.id, 10);
    var t = tasks.find(function (x) { return x.id === id; });
    if (!t) return;

    if (e.target.closest('.task-del')) {
      row.style.opacity = '.4';
      api('/api/tasks/' + id, { method: 'DELETE' }).then(function (res) {
        if (res.ok) { tasks = tasks.filter(function (x) { return x.id !== id; }); render(); }
        else { row.style.opacity = '1'; if (typeof toast === 'function') toast(res.error || '删除失败'); }
      });
    } else if (e.target.closest('.js-toggle')) {
      api('/api/tasks/' + id, { method: 'PATCH', body: JSON.stringify({ done: !t.done }) }).then(function (res) {
        if (res.ok) { Object.assign(t, res.task); render(); }
        else if (typeof toast === 'function') toast(res.error || '更新失败');
      });
    }
  });

  /* ---------- 发布任务（含指派） ---------- */
  var addForm = document.getElementById('addTaskForm');
  if (addForm) {
    addForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var title = document.getElementById('newTaskTitle').value.trim();
      if (!title) { if (typeof toast === 'function') toast('请输入任务标题'); return; }
      var priority = document.getElementById('newTaskPriority').value;
      var assigneeSel = document.getElementById('newTaskAssignee');
      var projSel = document.getElementById('newTaskProject');
      var payload = {
        title: title,
        project_id: projSel && projSel.value ? projSel.value : null,
        priority: priority,
        due: document.getElementById('newTaskDue').value.trim(),
        assignee_id: assigneeSel && assigneeSel.value ? assigneeSel.value : null,
        category: (priority === '紧急' || priority === '重要') ? '高优先级' : '进行中'
      };
      api('/api/tasks', { method: 'POST', body: JSON.stringify(payload) }).then(function (res) {
        if (res.ok) {
          tasks.push(res.task);
          tasks.sort(function (a, b) { return (a.done - b.done) || (a.id - b.id); });
          addForm.reset();
          render();
          if (typeof toast === 'function') {
            var who = res.task.assignee_id === me.id ? '自己' : (res.task.assignee_name || '成员');
            toast('已发布并指派给' + who + ' ✓');
          }
        } else if (typeof toast === 'function') {
          toast('发布失败：' + (res.error || ''));
        }
      });
    });
  }

  /* ---------- 填充「指派给」下拉 ---------- */
  function fillAssignees() {
    var sel = document.getElementById('newTaskAssignee');
    if (!sel) return;
    var opts = ['<option value="">指派给我自己</option>'];
    users.forEach(function (u) {
      if (u.id === me.id) return;   // 自己已是默认项
      opts.push('<option value="' + u.id + '">' + esc(u.name) + '（' + esc(u.role || '成员') + '）</option>');
    });
    sel.innerHTML = opts.join('');
  }

  /* ---------- 填充「所属项目」下拉 ---------- */
  function fillProjects() {
    var sel = document.getElementById('newTaskProject');
    if (!sel) return;
    var opts = ['<option value="">（无项目）</option>'];
    projects.forEach(function (p) {
      opts.push('<option value="' + p.id + '">' + esc(p.name) + '</option>');
    });
    sel.innerHTML = opts.join('');
  }

  /* ---------- 初次加载：先成员/项目后任务 ---------- */
  api('/api/users').then(function (res) {
    if (res && res.ok) { users = res.users; fillAssignees(); }
  }).catch(function () {});

  api('/api/projects').then(function (res) {
    if (res && res.ok) { projects = res.projects; fillProjects(); }
  }).catch(function () {});

  api('/api/tasks').then(function (res) {
    if (res && res.ok) { tasks = res.tasks; render(); }
  }).catch(function () {
    groupsEl.innerHTML =
      '<div class="card"><div class="card__body" style="text-align:center;color:var(--text-2);padding:28px">' +
      '<p style="font-size:30px">🔌</p><p><b>连不上任务后端</b></p>' +
      '<p class="fs-13 text-3 mt-8">请先启动 proflow-api：双击 <code>proflow-api/start.bat</code>，' +
      '或运行 <code>node proflow-api/server.js</code></p></div></div>';
  });
})();
