/* =========================================================
   ProFlow · 数据统计模块（真实聚合，纯 CSS/SVG 渲染）
   ---------------------------------------------------------
   GET /api/stats → 统计卡 / 各状态柱状图 / 状态占比环形图 / 各项目进度
   ========================================================= */
(function () {
  'use strict';
  if (!window.Auth || !Auth.token()) return;

  var STATUSES = ['待办', '进行中', '待评审', '已完成'];
  var COLORS = {
    '待办': 'var(--text-3)', '进行中': 'var(--brand)',
    '待评审': 'var(--amber)', '已完成': 'var(--green)'
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function $(id) { return document.getElementById(id); }
  function set(id, v) { var el = $(id); if (el) el.textContent = v; }

  Auth.authFetch('/api/stats').then(function (res) {
    if (!res || !res.ok) throw new Error();
    var t = res.tasks, total = t.total || 0, done = t.done || 0;
    var rate = total ? Math.round(done / total * 100) : 0;
    set('stDone', done);
    set('stInProgress', t.in_progress || 0);
    set('stRate', rate + '%');
    set('stProjects', (res.projects && res.projects.total) || 0);

    var by = t.by_status || {};
    var counts = STATUSES.map(function (s) { return { s: s, n: by[s] || 0 }; });
    var max = Math.max(1, Math.max.apply(null, counts.map(function (c) { return c.n; })));

    // 柱状图
    var bars = $('stBars');
    if (bars) bars.innerHTML = counts.map(function (c) {
      var h = Math.round(c.n / max * 100);
      return '<div class="bar-col">' +
        '<div class="bar" style="height:' + Math.max(h, 3) + '%;background:' + COLORS[c.s] + '" title="' + c.n + ' 个"></div>' +
        '<div class="bar-lbl">' + c.s + '<br>' + c.n + '</div></div>';
    }).join('');

    // 环形图（conic-gradient）
    set('stDonutTotal', total);
    var donut = $('stDonut'), legend = $('stLegend');
    if (total === 0) {
      if (donut) donut.style.background = 'var(--line)';
      if (legend) legend.innerHTML = '<div class="text-3 fs-13" style="text-align:center">暂无任务</div>';
    } else {
      var acc = 0, segs = [];
      counts.forEach(function (c) {
        if (c.n === 0) return;
        var from = acc / total * 100, to = (acc + c.n) / total * 100;
        segs.push(COLORS[c.s] + ' ' + from.toFixed(1) + '% ' + to.toFixed(1) + '%');
        acc += c.n;
      });
      if (donut) donut.style.background = 'conic-gradient(' + segs.join(',') + ')';
      if (legend) legend.innerHTML = counts.map(function (c) {
        var pct = total ? Math.round(c.n / total * 100) : 0;
        return '<div class="flex justify-between"><span class="flex items-center gap-8">' +
          '<span style="width:10px;height:10px;border-radius:3px;background:' + COLORS[c.s] + '"></span>' + c.s +
          '</span><b>' + pct + '%</b></div>';
      }).join('');
    }

    // 各项目完成进度
    var box = $('stProjList');
    if (box) {
      var projs = (res.by_project || []).filter(function (p) { return p.total > 0; })
        .sort(function (a, b) { return b.total - a.total; });
      if (!projs.length) {
        box.innerHTML = '<div class="text-3 fs-13" style="text-align:center;padding:14px">还没有带任务的项目</div>';
      } else {
        box.innerHTML = projs.map(function (p) {
          var cls = p.progress >= 100 ? 'progress green' : p.progress >= 60 ? 'progress' : 'progress amber';
          return '<div><div class="flex justify-between" style="margin-bottom:6px">' +
            '<span>' + esc(p.name) + '</span>' +
            '<span class="text-3 fs-13">' + p.done + ' / ' + p.total + ' 任务 · ' + p.progress + '%</span></div>' +
            '<div class="' + cls + '"><span style="width:' + p.progress + '%"></span></div></div>';
        }).join('');
      }
    }
  }).catch(function () {
    set('stDone', '—');
    var box = $('stProjList');
    if (box) box.innerHTML = '<div class="text-3" style="text-align:center;padding:18px">连不上后端，请先启动 proflow-api</div>';
  });
})();
