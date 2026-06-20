/* ============================================================
   ProFlow · 全站共用脚本
   1) 登录守卫：未登录统一踢回 login.html（全站生效，无需逐页改）
   2) 动态注入侧边栏 + 顶栏（保证 17 个页面风格统一，含当前用户身份）
   3) 全站通用交互：移动端菜单、搜索过滤、任务勾选、开关、
      标签页、模态框、数字滚动、进度条动画、看板拖拽、退出登录
   ============================================================ */

/* ---------- 登录守卫（全站统一入口） ---------- */
// login.html 不加载本脚本，所以这里只会在受保护的内页执行。
// 尽早同步执行：没有会话 token 立即跳转，避免泄露内页内容。
(function authGuard() {
  if (!localStorage.getItem('proflow_token')) {
    location.replace('login.html');
  }
})();
// 环境自适应：本地直连 proflow-api；云端走同源 /api（与 auth.js 同口径）
var PROFLOW_IS_LOCAL = location.protocol === 'file:' || /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
var PROFLOW_API = PROFLOW_IS_LOCAL ? 'http://127.0.0.1:8787' : '';
function currentUser() {
  try { return JSON.parse(localStorage.getItem('proflow_user') || 'null') || {}; }
  catch (e) { return {}; }
}
function appEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}

/* ---------- 图标库（内联 SVG） ---------- */
const ICONS = {
  dashboard: '<path d="M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z"/>',
  projects:  '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
  tasks:     '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  kanban:    '<rect x="3" y="3" width="6" height="14" rx="1"/><rect x="10" y="3" width="6" height="9" rx="1"/><rect x="17" y="3" width="4" height="18" rx="1"/>',
  calendar:  '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  gantt:     '<path d="M3 5h11M3 12h7M3 19h14"/><path d="M16 3v4M11 10v4M19 17v4"/>',
  goals:     '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  notes:     '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h4"/>',
  files:     '<path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M13 2v7h7"/>',
  stats:     '<path d="M3 3v18h18"/><path d="M7 15l3-4 3 2 5-6"/>',
  activity:  '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  team:      '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  settings:  '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  help:      '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  profile:   '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>',
  about:     '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  github:    '<path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"/>',
  search:    '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  bell:      '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
  plus:      '<path d="M12 5v14M5 12h14"/>',
  check:     '<path d="M20 6L9 17l-5-5"/>',
  menu:      '<path d="M3 12h18M3 6h18M3 18h18"/>',
  close:     '<path d="M18 6L6 18M6 6l12 12"/>',
  clock:     '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  flag:      '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>',
  logout:    '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
};
function icon(name, cls) {
  return `<svg class="${cls||''}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]||''}</svg>`;
}

/* ---------- 导航结构 ---------- */
const NAV = [
  { title: '工作区', items: [
    { id: 'dashboard', name: '仪表盘',   href: 'index.html',     icon: 'dashboard' },
    { id: 'projects',  name: '我的项目', href: 'projects.html',  icon: 'projects' },
    { id: 'github',    name: 'GitHub 仓库', href: 'github.html',  icon: 'github' },
    { id: 'tasks',     name: '任务清单', href: 'tasks.html',     icon: 'tasks' },
    { id: 'kanban',    name: '看板',     href: 'kanban.html',    icon: 'kanban' },
    { id: 'focus',     name: '专注计时', href: 'focus.html',     icon: 'clock' },
    { id: 'calendar',  name: '日历',     href: 'calendar.html',  icon: 'calendar' },
    { id: 'gantt',     name: '进度甘特', href: 'gantt.html',     icon: 'gantt' },
  ]},
  { title: '规划', items: [
    { id: 'goals',    name: '目标 OKR', href: 'goals.html',    icon: 'goals' },
    { id: 'notes',    name: '笔记',     href: 'notes.html',    icon: 'notes' },
    { id: 'files',    name: '文件资料', href: 'files.html',    icon: 'files' },
    { id: 'stats',    name: '数据统计', href: 'statistics.html', icon: 'stats' },
    { id: 'activity', name: '动态',     href: 'activity.html', icon: 'activity' },
    { id: 'team',     name: '协作成员', href: 'team.html',     icon: 'team' },
  ]},
  { title: '其他', items: [
    { id: 'settings', name: '设置',     href: 'settings.html', icon: 'settings' },
    { id: 'profile',  name: '个人信息', href: 'profile.html',  icon: 'profile' },
    { id: 'help',     name: '帮助中心', href: 'help.html',     icon: 'help' },
    { id: 'about',    name: '关于本站', href: 'about.html',    icon: 'about' },
  ]},
];

// 云端部署：笔记是本地功能（读本机 Obsidian 仓库），从导航中隐藏
if (!PROFLOW_IS_LOCAL) {
  NAV.forEach(function (g) { g.items = g.items.filter(function (it) { return it.id !== 'notes'; }); });
}

/* 当前页标题映射（顶栏副标题用） */
const PAGE_SUB = {
  dashboard: '今日工作总览',
  projects:  '管理你的全部项目',
  github:    'GitHub 仓库联动 · PR / Issue / 里程碑',
  tasks:     '待办与已完成事项',
  kanban:    '可视化任务流转',
  focus:     '番茄钟 · 专注学习计时',
  calendar:  '日程与截止日期',
  gantt:     '项目进度与排期',
  goals:     '目标与关键结果',
  notes:     '想法与会议记录',
  files:     '文档与素材资源',
  stats:     '效率数据分析',
  activity:  '最近操作记录',
  team:      '协作伙伴',
  settings:  '账户与偏好',
  profile:   '我的资料与联系方式',
  help:      '使用指南与常见问题',
  about:     '关于 ProFlow',
};

/* ---------- 注入侧边栏 ---------- */
function buildSidebar(active) {
  const u = currentUser();
  const initial = appEsc((u.name || '用').trim().charAt(0));
  let groups = NAV.map(g => `
    <div class="nav-group">
      <div class="nav-group__title">${g.title}</div>
      ${g.items.map(it => `
        <a class="nav-link ${it.id===active?'active':''}" href="${it.href}">
          ${icon(it.icon)}<span>${it.name}</span>
          ${it.badge?`<span class="badge">${it.badge}</span>`:''}
        </a>`).join('')}
    </div>`).join('');

  return `
    <aside class="sidebar" id="sidebar">
      <div class="sidebar__brand">
        <div class="sidebar__logo">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 5l8 4 8-4M4 12l8 4 8-4M4 19l8 4 8-4"/></svg>
        </div>
        <div class="sidebar__name">ProFlow<small>个人项目管理</small></div>
      </div>
      <nav class="sidebar__nav">${groups}</nav>
      <div class="sidebar__foot">
        <a class="sidebar__user" href="profile.html">
          <div class="avatar"${u.color ? ` style="background:${u.color};color:#fff"` : ''}>${initial}</div>
          <div class="info"><b>${appEsc(u.name || '用户')}</b><br><span>${appEsc(u.role || '成员')}</span></div>
        </a>
      </div>
    </aside>`;
}

/* ---------- 注入顶栏 ---------- */
function buildTopbar(active, title) {
  const u = currentUser();
  const initial = appEsc((u.name || '用').trim().charAt(0));
  return `
    <header class="topbar">
      <button class="icon-btn menu-toggle" id="menuToggle" aria-label="菜单">${icon('menu')}</button>
      <div class="topbar__title">${title||'ProFlow'}<small>${PAGE_SUB[active]||''}</small></div>
      <div class="search">
        ${icon('search')}
        <input type="text" id="globalSearch" placeholder="搜索项目、任务、笔记…">
      </div>
      <div class="topbar__actions">
        <button class="icon-btn" title="新建" onclick="openModal('quickAddModal')">${icon('plus')}</button>
        <button class="icon-btn" title="通知">${icon('bell')}<span class="dot"></span></button>
        <a class="avatar" href="profile.html" style="width:38px;height:38px;text-decoration:none${u.color ? `;background:${u.color};color:#fff` : ''}">${initial}</a>
        <button class="icon-btn" id="logoutBtn" title="退出登录" aria-label="退出登录">${icon('logout')}</button>
      </div>
    </header>`;
}

/* ---------- 全局快速新建模态框 ---------- */
function buildQuickModal() {
  return `
  <div class="modal-mask" id="quickAddModal">
    <div class="modal">
      <div class="modal__head">
        <h3>快速新建</h3>
        <button class="icon-btn" onclick="closeModal('quickAddModal')">${icon('close')}</button>
      </div>
      <div class="modal__body">
        <div class="field"><label>类型</label>
          <select><option>任务</option><option>项目</option><option>笔记</option><option>目标</option></select>
        </div>
        <div class="field"><label>标题</label><input type="text" placeholder="输入标题…"></div>
        <div class="field"><label>截止日期</label><input type="date"></div>
      </div>
      <div class="modal__foot">
        <button class="btn" onclick="closeModal('quickAddModal')">取消</button>
        <button class="btn btn--primary" onclick="fakeSave('quickAddModal')">创建</button>
      </div>
    </div>
  </div>`;
}

/* ---------- 初始化布局 ---------- */
function initLayout() {
  const body = document.body;
  const active = body.dataset.page || 'dashboard';
  const title  = body.dataset.title || 'ProFlow';

  const slot = document.getElementById('app');
  if (slot) {
    slot.insertAdjacentHTML('beforebegin', buildSidebar(active));
    slot.insertAdjacentHTML('afterbegin', buildTopbar(active, title));
    body.insertAdjacentHTML('beforeend', buildQuickModal());
  }
  initInteractions();
}

/* ---------- 通用交互 ---------- */
function initInteractions() {
  // 移动端菜单
  document.addEventListener('click', e => {
    if (e.target.closest('#menuToggle')) {
      document.getElementById('sidebar').classList.toggle('open');
    }
  });

  // 退出登录：通知后端销毁会话（fire-and-forget），清本地 token 回登录页
  document.addEventListener('click', e => {
    if (!e.target.closest('#logoutBtn')) return;
    const t = localStorage.getItem('proflow_token');
    if (t) { try { fetch(PROFLOW_API + '/api/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + t } }); } catch (_) {} }
    localStorage.removeItem('proflow_token');
    localStorage.removeItem('proflow_user');
    location.href = 'login.html';
  });

  // 任务勾选
  document.querySelectorAll('.task-row').forEach(row => {
    row.addEventListener('click', e => {
      if (e.target.closest('a,button')) return;
      row.classList.toggle('done');
      updateTaskCount();
    });
  });

  // 开关
  document.querySelectorAll('.switch').forEach(sw => {
    sw.addEventListener('click', () => sw.classList.toggle('on'));
  });

  // 标签页
  document.querySelectorAll('.tabs').forEach(tabs => {
    tabs.querySelectorAll('.tab').forEach(tab => {
      tab.addEventListener('click', () => {
        tabs.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        const target = tab.dataset.tab;
        if (target) {
          document.querySelectorAll('[data-pane]').forEach(p =>
            p.style.display = p.dataset.pane === target ? '' : 'none');
        }
      });
    });
  });

  // 顶栏搜索（实时过滤带 data-search 的列表）
  const search = document.getElementById('globalSearch');
  if (search) {
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      document.querySelectorAll('[data-search]').forEach(el => {
        el.style.display = el.dataset.search.toLowerCase().includes(q) ? '' : 'none';
      });
    });
  }

  animateNumbers();
  animateProgress();
  initKanban();
  revealOnLoad();
}

/* 数字滚动 */
function animateNumbers() {
  document.querySelectorAll('[data-count]').forEach(el => {
    const target = parseFloat(el.dataset.count);
    const suffix = el.dataset.suffix || '';
    let cur = 0; const step = target / 40;
    const tick = () => {
      cur += step;
      if (cur >= target) { el.textContent = target + suffix; }
      else { el.textContent = Math.floor(cur) + suffix; requestAnimationFrame(tick); }
    };
    tick();
  });
}

/* 进度条动画 */
function animateProgress() {
  setTimeout(() => {
    document.querySelectorAll('.progress > span[data-w]').forEach(s => {
      s.style.width = s.dataset.w + '%';
    });
    document.querySelectorAll('.bars .bar[data-h]').forEach(b => {
      b.style.height = b.dataset.h + '%';
    });
  }, 100);
}

/* 任务计数 */
function updateTaskCount() {
  const total = document.querySelectorAll('.task-row').length;
  const done  = document.querySelectorAll('.task-row.done').length;
  const el = document.getElementById('taskProgress');
  if (el) el.textContent = `${done} / ${total} 已完成`;
  const bar = document.getElementById('taskProgressBar');
  if (bar && total) bar.style.width = Math.round(done/total*100) + '%';
}

/* 看板拖拽 */
function initKanban() {
  let dragged = null;
  document.querySelectorAll('.kard').forEach(card => {
    card.setAttribute('draggable', 'true');
    card.addEventListener('dragstart', () => { dragged = card; card.classList.add('dragging'); });
    card.addEventListener('dragend',   () => { dragged = null; card.classList.remove('dragging'); updateKanbanCounts(); });
  });
  document.querySelectorAll('.kanban__col').forEach(col => {
    col.addEventListener('dragover', e => {
      e.preventDefault();
      const dropzone = col.querySelector('.kanban__drop') || col;
      if (dragged) dropzone.appendChild(dragged);
    });
  });
}
function updateKanbanCounts() {
  document.querySelectorAll('.kanban__col').forEach(col => {
    const c = col.querySelectorAll('.kard').length;
    const badge = col.querySelector('.count');
    if (badge) badge.textContent = c;
  });
}

/* 进场动画 */
function revealOnLoad() {
  document.querySelectorAll('.reveal').forEach((el, i) => {
    el.style.animationDelay = (i * 0.05) + 's';
  });
}

/* 模态框 */
function openModal(id)  { const m = document.getElementById(id); if (m) m.classList.add('show'); }
function closeModal(id) { const m = document.getElementById(id); if (m) m.classList.remove('show'); }
function fakeSave(id)   { closeModal(id); toast('已创建（演示数据）'); }

/* 轻提示 */
function toast(msg) {
  const t = document.createElement('div');
  t.textContent = msg;
  t.style.cssText = 'position:fixed;bottom:28px;left:50%;transform:translateX(-50%);background:#1a1d29;color:#fff;padding:12px 22px;border-radius:12px;font-size:14px;font-weight:600;z-index:200;box-shadow:0 8px 24px rgba(0,0,0,.25);animation:reveal .3s ease';
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2200);
}

/* 点击遮罩关闭模态框 */
document.addEventListener('click', e => {
  if (e.target.classList.contains('modal-mask')) e.target.classList.remove('show');
});

document.addEventListener('DOMContentLoaded', initLayout);

/* ---------- 加载 Hermes 助手浮窗（全站） ---------- */
document.addEventListener('DOMContentLoaded', () => {
  const s = document.createElement('script');
  s.src = 'js/hermes-assistant.js';
  s.defer = true;
  document.body.appendChild(s);
});
