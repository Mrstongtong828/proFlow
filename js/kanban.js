/* =========================================================
   ProFlow · 看板模块（真实持久化 + 拖拽改状态）
   ---------------------------------------------------------
   - 加载：GET /api/tasks            按 status 分四列
   - 拖拽落位：PATCH /api/tasks/:id { status }  实时保存
   四列状态：待办 / 进行中 / 待评审 / 已完成
   （状态↔done 由后端联动：拖到「已完成」自动勾选完成）
   ========================================================= */
(function () {
  'use strict';
  if (!window.Auth || !Auth.token()) return;

  var board = document.querySelector('.kanban');
  if (!board) return;

  var STATUSES = ['待办', '进行中', '待评审', '已完成'];
  var PRIORITY_BADGE = { '紧急': 'b-red', '重要': 'b-amber', '沟通': 'b-blue', '日常': 'b-green', '挑战': 'b-purple' };
  var tasks = [];
  var dragged = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function api(p, o) { return Auth.authFetch(p, o); }
  function colOf(status) { return board.querySelector('.kanban__col[data-status="' + status + '"]'); }
  function normStatus(s) { return STATUSES.indexOf(s) >= 0 ? s : '待办'; }

  function cardHtml(t) {
    var badge = t.project ? '<span class="badge-pill b-blue">' + esc(t.project) + '</span>'
      : (PRIORITY_BADGE[t.priority] ? '<span class="badge-pill ' + PRIORITY_BADGE[t.priority] + '">' + esc(t.priority) + '</span>' : '');
    var meta = t.status === '已完成' ? '✅ 已完成' : (t.due ? '🗓 ' + esc(t.due) : '—');
    var av = t.assignee_name
      ? '<span class="avatar" title="' + esc(t.assignee_name) + '"' +
        (t.assignee_color ? ' style="background:' + esc(t.assignee_color) + '"' : '') + '>' +
        esc(t.assignee_name.charAt(0)) + '</span>' : '';
    return '<div class="kard" draggable="true" data-id="' + t.id + '">' +
      badge +
      '<div class="kard__title">' + esc(t.title) + '</div>' +
      '<div class="kard__meta"><span>' + meta + '</span><div class="avatars">' + av + '</div></div>' +
    '</div>';
  }

  function render() {
    STATUSES.forEach(function (s) {
      var col = colOf(s);
      if (!col) return;
      var drop = col.querySelector('.kanban__drop');
      var list = tasks.filter(function (t) { return normStatus(t.status) === s; });
      drop.innerHTML = list.map(cardHtml).join('');
    });
    bindCards();
    updateCounts();
  }

  function updateCounts() {
    STATUSES.forEach(function (s) {
      var col = colOf(s);
      if (!col) return;
      var n = col.querySelectorAll('.kard').length;
      var c = col.querySelector('.count');
      if (c) c.textContent = n;
    });
  }

  /* ---------- 拖拽：卡片 + 列 ---------- */
  function bindCards() {
    board.querySelectorAll('.kard').forEach(function (card) {
      card.addEventListener('dragstart', function () { dragged = card; card.classList.add('dragging'); });
      card.addEventListener('dragend', onDrop);
    });
  }
  // 落位：算出卡片当前所在列的状态，若与原状态不同则持久化
  function onDrop() {
    var card = dragged;
    if (card) card.classList.remove('dragging');
    dragged = null;
    if (!card) return;
    var col = card.closest('.kanban__col');
    if (!col) return;
    var newStatus = col.dataset.status;
    var id = parseInt(card.dataset.id, 10);
    var t = tasks.find(function (x) { return x.id === id; });
    updateCounts();
    if (!t || normStatus(t.status) === newStatus) return;   // 没换列
    var prev = t.status;
    t.status = newStatus;
    api('/api/tasks/' + id, { method: 'PATCH', body: JSON.stringify({ status: newStatus }) }).then(function (res) {
      if (res && res.ok) {
        Object.assign(t, res.task);
        render();   // 重渲染同步「✅ 已完成」等展示
        if (typeof toast === 'function') toast('已移动到「' + newStatus + '」');
      } else {
        t.status = prev; render();
        if (typeof toast === 'function') toast((res && res.error) || '保存失败，已回退');
      }
    }).catch(function () { t.status = prev; render(); });
  }

  // 列允许放置（dragover 必须 preventDefault 才能 drop），并把卡片插入该列
  board.querySelectorAll('.kanban__col').forEach(function (col) {
    col.addEventListener('dragover', function (e) {
      e.preventDefault();
      var drop = col.querySelector('.kanban__drop') || col;
      if (dragged && dragged.parentNode !== drop) drop.appendChild(dragged);
    });
  });

  /* ---------- 初次加载 ---------- */
  api('/api/tasks').then(function (res) {
    if (res && res.ok) { tasks = res.tasks; render(); }
    else throw new Error();
  }).catch(function () {
    var first = board.querySelector('.kanban__drop');
    if (first) first.innerHTML = '<div class="text-3 fs-13" style="padding:10px">连不上后端，请先启动 proflow-api</div>';
  });
})();
