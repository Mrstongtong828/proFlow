/* =========================================================
   ProFlow · 仪表盘模块（真实聚合数据）
   ---------------------------------------------------------
   - GET /api/stats     统计卡 + 团队任务量 + 总完成率
   - GET /api/projects  进行中的项目（带进度条）
   - GET /api/tasks     我的待办（可勾选完成）
   - GET /api/activity  最近动态时间线
   ========================================================= */
(function () {
  'use strict';
  if (!window.Auth || !Auth.token()) return;

  var me = Auth.user() || {};
  var PRIORITY_BADGE = { '紧急': 'b-red', '重要': 'b-amber', '沟通': 'b-blue', '日常': 'b-green', '挑战': 'b-purple' };
  var CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6L9 17l-5-5"/></svg>';
  var myTasks = [];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function api(p, o) { return Auth.authFetch(p, o); }
  function $(id) { return document.getElementById(id); }
  function set(id, v) { var el = $(id); if (el) el.textContent = v; }
  function rel(iso) {
    if (!iso) return '';
    var d = new Date(iso.replace(' ', 'T')), diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
    if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
    if (diff < 172800) return '昨天';
    return Math.floor(diff / 86400) + ' 天前';
  }

  /* ---------- 问候语 ---------- */
  (function greet() {
    var h = new Date().getHours();
    var g = h < 6 ? '凌晨好' : h < 11 ? '早上好' : h < 13 ? '中午好' : h < 18 ? '下午好' : '晚上好';
    set('dashGreet', g + '，' + (me.name || '同学') + ' 👋');
  })();

  /* ---------- 统计卡 + 团队任务量 ---------- */
  api('/api/stats').then(function (res) {
    if (!res || !res.ok) return;
    var s = res.stats || res;   // 兼容直接返回
    var t = s.tasks || res.tasks, p = s.projects || res.projects;
    var total = t.total || 0, done = t.done || 0;
    var rate = total ? Math.round(done / total * 100) : 0;
    set('dashActiveProjects', p.active || 0);
    set('dashDoneTasks', done);
    set('dashDoneRate', '完成率 ' + rate + '%');
    set('dashTodo', total - done);
    set('dashOverall', rate + '%');
    set('dashSub', '共有 ' + (total - done) + ' 项待办，已完成 ' + done + ' / ' + total + ' 项任务，加油！');

    var members = (res.members || []).filter(function (m) { return m.assigned > 0; });
    var box = $('dashMembers');
    if (box) {
      if (!members.length) box.innerHTML = '<div class="text-3 fs-13" style="padding:12px">暂无任务分配</div>';
      else box.innerHTML = members.map(function (m) {
        var pct = m.assigned ? Math.round(m.done / m.assigned * 100) : 0;
        return '<div class="list-item">' +
          '<span class="avatar"' + (m.color ? ' style="background:' + esc(m.color) + '"' : '') + '>' + esc((m.name || '?').charAt(0)) + '</span>' +
          '<div style="flex:1"><b>' + esc(m.name) + '</b><br>' +
          '<span class="text-3 fs-13">' + m.done + ' / ' + m.assigned + ' 已完成</span></div>' +
          '<span class="badge-pill ' + (pct >= 100 ? 'b-green' : pct >= 50 ? 'b-blue' : 'b-amber') + '">' + pct + '%</span></div>';
      }).join('');
    }
  }).catch(function () { set('dashSub', '连不上后端，请先启动 proflow-api'); });

  /* ---------- 进行中的项目 ---------- */
  api('/api/projects').then(function (res) {
    var box = $('dashProjects');
    if (!box) return;
    if (!res || !res.ok) return;
    var list = res.projects.filter(function (p) { return p.status === '进行中'; }).slice(0, 4);
    if (!list.length) list = res.projects.slice(0, 4);
    if (!list.length) { box.innerHTML = '<div class="text-3" style="padding:18px;text-align:center">还没有项目，去<a href="projects.html">新建一个</a>吧</div>'; return; }
    box.innerHTML = list.map(function (p) {
      var prog = p.progress || 0;
      var cls = prog >= 100 ? 'progress green' : prog >= 60 ? 'progress' : 'progress amber';
      return '<a href="project-detail.html?id=' + p.id + '" style="display:block">' +
        '<div class="flex justify-between" style="margin-bottom:8px">' +
          '<b>' + esc(p.name) + '</b><span class="text-3 fs-13">' + prog + '%</span></div>' +
        '<div class="' + cls + '"><span style="width:' + prog + '%"></span></div>' +
        '<div class="flex justify-between mt-8 text-3 fs-13">' +
          '<span>' + (p.task_total || 0) + ' 个任务 · ' + (p.task_done || 0) + ' 完成</span>' +
          '<span>' + esc(p.owner_name || '') + '</span></div></a>';
    }).join('');
  }).catch(function () {});

  /* ---------- 我的待办 ---------- */
  function renderTasks() {
    var box = $('dashTasks');
    if (!box) return;
    var pending = myTasks.filter(function (t) { return !t.done; }).slice(0, 6);
    if (!pending.length) {
      box.innerHTML = '<div class="text-3" style="text-align:center;padding:22px">🎉 待办都清空了！</div>';
    } else {
      box.innerHTML = pending.map(function (t) {
        var badge = PRIORITY_BADGE[t.priority] ? '<span class="badge-pill ' + PRIORITY_BADGE[t.priority] + '">' + esc(t.priority) + '</span>' : '';
        var proj = t.project ? '<span class="tag">' + esc(t.project) + '</span>' : '';
        return '<div class="task-row" data-id="' + t.id + '">' +
          '<div class="checkbox js-toggle">' + CHECK + '</div>' +
          '<span class="task-title js-toggle">' + esc(t.title) + '</span>' + proj + badge + '</div>';
      }).join('');
    }
    var total = myTasks.length, done = myTasks.filter(function (t) { return t.done; }).length;
    set('taskProgress', done + ' / ' + total + ' 已完成');
  }
  api('/api/tasks?mine=1').then(function (res) {
    if (res && res.ok) { myTasks = res.tasks; renderTasks(); }
  }).catch(function () {});

  document.addEventListener('click', function (e) {
    var row = e.target.closest('#dashTasks .task-row');
    if (!row || !e.target.closest('.js-toggle')) return;
    var id = parseInt(row.dataset.id, 10);
    var t = myTasks.find(function (x) { return x.id === id; });
    if (!t) return;
    api('/api/tasks/' + id, { method: 'PATCH', body: JSON.stringify({ done: !t.done }) }).then(function (res) {
      if (res && res.ok) { Object.assign(t, res.task); renderTasks(); }
    });
  });

  /* ---------- 最近动态 ---------- */
  api('/api/activity?limit=6').then(function (res) {
    var box = $('dashTimeline');
    if (!box || !res || !res.ok) return;
    if (!res.activity.length) { box.innerHTML = '<div class="text-3 fs-13" style="padding:8px">暂无动态</div>'; return; }
    var cls = { complete: 'green', create: '', update: 'amber', delete: 'red' };
    box.innerHTML = res.activity.map(function (a) {
      return '<div class="timeline__item ' + (cls[a.action] || '') + '">' +
        '<b>' + esc(a.user_name || '某成员') + '</b> ' + esc(a.summary || '') +
        '<br><span class="timeline__time">' + rel(a.created_at) + '</span></div>';
    }).join('');
  }).catch(function () {});
})();
