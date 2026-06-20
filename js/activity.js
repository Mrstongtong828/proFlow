/* =========================================================
   ProFlow · 动态模块（真实操作记录）
   ---------------------------------------------------------
   GET /api/activity?limit=100 → 时间线
   过滤：全部 / 我的（user_id===我）/ 协作（其他成员）
   ========================================================= */
(function () {
  'use strict';
  if (!window.Auth || !Auth.token()) return;

  var box = document.getElementById('actTimeline');
  if (!box) return;
  var me = Auth.user() || {};
  var items = [];
  var filter = 'all';
  var CLS = { complete: 'green', create: '', update: 'amber', delete: 'red' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function rel(iso) {
    if (!iso) return '';
    var d = new Date(iso.replace(' ', 'T')), diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
    if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
    if (diff < 172800) return '昨天 ' + iso.slice(11, 16);
    if (diff < 604800) return Math.floor(diff / 86400) + ' 天前';
    return iso.slice(0, 10);
  }

  function visible() {
    if (filter === 'mine') return items.filter(function (a) { return a.user_id === me.id; });
    if (filter === 'others') return items.filter(function (a) { return a.user_id !== me.id; });
    return items;
  }

  function render() {
    var list = visible();
    if (!list.length) {
      box.innerHTML = '<div class="text-3" style="text-align:center;padding:30px">暂无动态记录</div>';
      return;
    }
    box.innerHTML = list.map(function (a) {
      return '<div class="timeline__item ' + (CLS[a.action] || '') + '">' +
        '<b>' + esc(a.user_name || '某成员') + '</b> ' + esc(a.summary || '') +
        '<br><span class="timeline__time">' + rel(a.created_at) + '</span></div>';
    }).join('');
  }

  var tabs = document.getElementById('actTabs');
  if (tabs) tabs.addEventListener('click', function (e) {
    var tab = e.target.closest('.tab');
    if (!tab) return;
    tabs.querySelectorAll('.tab').forEach(function (t) { t.classList.remove('active'); });
    tab.classList.add('active');
    filter = tab.dataset.filter || 'all';
    render();
  });

  Auth.authFetch('/api/activity?limit=100').then(function (res) {
    if (res && res.ok) { items = res.activity; render(); }
    else throw new Error();
  }).catch(function () {
    box.innerHTML = '<div class="text-3" style="text-align:center;padding:30px">连不上后端，请先启动 proflow-api</div>';
  });
})();
