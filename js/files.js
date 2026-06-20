/* =========================================================
   ProFlow · 资料中心（腾讯文档 / IMA / 本地 / 链接 收录）
   ---------------------------------------------------------
   - 守卫：未登录由 Auth.requireAuth() 踢回 login.html
   - 列表：GET    /api/resources
   - 收录：POST   /api/resources  { url, title?, project?, kind? }
   - 删除：DELETE /api/resources/:id
   说明：腾讯文档/IMA 不读内容，只做「收录 + 打开 + 内嵌预览」；
        IMA 还可经 imacopilot:// 协议一键拉起桌面应用。
   ========================================================= */
(function () {
  'use strict';
  if (!window.Auth || !Auth.token()) return;

  var grid = document.getElementById('resGrid');
  if (!grid) return;   // 仅在资料中心页运行

  var resources = [];
  var filterKind = '';      // '' | tencent_doc | ima | local | link
  var filterProject = '';   // '' | 项目名
  var searchKw = '';
  var groupBy = true;       // 是否按项目分组

  // 各类型的展示元信息
  var KINDS = {
    tencent_doc: { label: '腾讯文档', icon: '📄', open: '在浏览器打开', preview: true },
    ima:         { label: 'IMA 知识库', icon: '🧠', open: '打开链接', preview: false },
    local:       { label: '本地文件', icon: '📁', open: '打开位置', preview: false },
    link:        { label: '链接', icon: '🔗', open: '打开', preview: false },
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function api(path, opts) { return Auth.authFetch(path, opts); }

  /* ---------- 渲染 ---------- */
  function cardHtml(r) {
    var k = KINDS[r.kind] || KINDS.link;
    var proj = r.project ? '<span class="tag rc-proj" data-project="' + esc(r.project) + '" title="按此项目筛选" style="cursor:pointer">' + esc(r.project) + '</span>' : '';
    var by = r.creator_name ? '<span>· ' + esc(r.creator_name) + '</span>' : '';
    var urlBox = r.url ? '<div class="rc-url" title="' + esc(r.url) + '">' + esc(r.url) + '</div>' : '';

    // 操作按钮：按类型给不同动作
    var actions = [];
    if (r.kind === 'tencent_doc') {
      actions.push('<button class="btn btn--sm" data-act="preview">内嵌预览</button>');
      actions.push('<a class="btn btn--sm" href="' + esc(r.url) + '" target="_blank" rel="noreferrer">' + k.open + '</a>');
    } else if (r.kind === 'ima') {
      if (r.url) actions.push('<a class="btn btn--sm" href="' + esc(r.url) + '" target="_blank" rel="noreferrer">' + k.open + '</a>');
      actions.push('<button class="btn btn--sm" data-act="ima">在 IMA 中打开</button>');
    } else if (r.kind === 'local') {
      actions.push('<a class="btn btn--sm" href="' + esc(toFileUrl(r.url)) + '" target="_blank">' + k.open + '</a>');
      actions.push('<button class="btn btn--sm" data-act="copy">复制路径</button>');
    } else {
      actions.push('<a class="btn btn--sm" href="' + esc(r.url) + '" target="_blank" rel="noreferrer">' + k.open + '</a>');
    }

    return '<div class="card res-card k-' + esc(r.kind) + '" data-id="' + r.id + '">' +
      '<button class="res-del" title="移除收录" aria-label="删除">&times;</button>' +
      '<div class="rc-top"><div class="rc-ic">' + k.icon + '</div>' +
      '<div><div class="rc-kind">' + k.label + '</div><h3>' + esc(r.title) + '</h3></div></div>' +
      urlBox +
      '<div class="rc-meta">' + proj + by + '</div>' +
      '<div class="rc-actions">' + actions.join('') + '</div>' +
      '</div>';
  }

  // 本地路径 → file:// URL（供浏览器尝试打开；受浏览器安全策略限制，未必都能直接跳转）
  function toFileUrl(p) {
    if (/^file:/i.test(p)) return p;
    return 'file:///' + String(p).replace(/\\/g, '/');
  }

  function visible() {
    var kw = searchKw.toLowerCase();
    return resources.filter(function (r) {
      if (filterKind && r.kind !== filterKind) return false;
      if (filterProject && (r.project || '') !== filterProject) return false;
      if (kw && (r.title || '').toLowerCase().indexOf(kw) < 0 && (r.url || '').toLowerCase().indexOf(kw) < 0) return false;
      return true;
    });
  }

  function render() {
    var list = visible();
    if (!resources.length) {
      grid.innerHTML = '<div class="card res-empty">还没有收录任何资料，在上方粘贴一个腾讯文档 / IMA / 本地路径试试 ✦</div>';
    } else if (!list.length) {
      grid.innerHTML = '<div class="card res-empty">没有符合筛选条件的资料 🙅</div>';
    } else if (groupBy) {
      // 按项目分组，未归类的排最后
      var groups = {};
      list.forEach(function (r) { var p = r.project || '__none__'; (groups[p] = groups[p] || []).push(r); });
      var keys = Object.keys(groups).sort(function (a, b) {
        if (a === '__none__') return 1; if (b === '__none__') return -1; return a < b ? -1 : 1;
      });
      grid.innerHTML = keys.map(function (p) {
        var label = p === '__none__' ? '📂 未归类' : '📁 ' + esc(p);
        return '<div class="res-group-title">' + label + ' <span class="cnt">(' + groups[p].length + ')</span></div>' +
          '<div class="res-grid">' + groups[p].map(cardHtml).join('') + '</div>';
      }).join('');
    } else {
      grid.innerHTML = '<div class="res-grid">' + list.map(cardHtml).join('') + '</div>';
    }
    updateCounts();
  }

  // 用全部资源的项目去填充筛选下拉
  function refreshProjectFilter() {
    var sel = document.getElementById('projectFilter');
    if (!sel) return;
    var projs = [];
    resources.forEach(function (r) { if (r.project && projs.indexOf(r.project) < 0) projs.push(r.project); });
    projs.sort();
    var cur = filterProject;
    sel.innerHTML = '<option value="">全部项目</option>' +
      projs.map(function (p) { return '<option value="' + esc(p) + '">' + esc(p) + '</option>'; }).join('');
    sel.value = cur;
  }

  function updateCounts() {
    var c = { tencent_doc: 0, ima: 0, local: 0, link: 0 };
    resources.forEach(function (r) { if (c[r.kind] != null) c[r.kind]++; });
    setNum('cntTencent', c.tencent_doc);
    setNum('cntIma', c.ima);
    setNum('cntLocal', c.local);
    setNum('cntLink', c.link);
  }
  function setNum(id, n) { var el = document.getElementById(id); if (el) el.textContent = n; }

  /* ---------- 卡片交互（事件委托） ---------- */
  grid.addEventListener('click', function (e) {
    var card = e.target.closest('.res-card');
    if (!card) return;
    var id = parseInt(card.dataset.id, 10);
    var r = resources.find(function (x) { return x.id === id; });
    if (!r) return;

    if (e.target.closest('.res-del')) {
      if (!confirm('从资料中心移除「' + r.title + '」？\n（只移除这条收录，不会删除原文档/文件）')) return;
      card.style.opacity = '.4';
      api('/api/resources/' + id, { method: 'DELETE' }).then(function (res) {
        if (res.ok) { resources = resources.filter(function (x) { return x.id !== id; }); render(); }
        else { card.style.opacity = '1'; if (typeof toast === 'function') toast(res.error || '删除失败'); }
      });
      return;
    }
    var act = e.target.closest('[data-act]');
    if (!act) return;
    var a = act.dataset.act;
    if (a === 'preview') openPreview(r);
    else if (a === 'ima') openInIma(r);
    else if (a === 'copy') copyText(r.url);
  });

  /* ---------- 腾讯文档内嵌预览 ---------- */
  function openPreview(r) {
    var f = document.getElementById('previewFrame');
    document.getElementById('previewTitle').textContent = r.title;
    f.src = r.url;
    if (typeof openModal === 'function') openModal('previewModal');
  }

  /* ---------- IMA：经协议拉起桌面应用 ---------- */
  function openInIma(r) {
    // IMA 注册了 imacopilot:// 协议。优先用资源里的 ima 链接，否则直接唤起应用首页。
    var target = r.url && /^imacopilot:|^ima\.copilot:/i.test(r.url)
      ? r.url
      : 'imacopilot://';
    launchProtocol(target, '正在尝试打开 IMA 应用…');
  }
  function launchProtocol(uri, tip) {
    if (typeof toast === 'function') toast(tip);
    // 用隐藏 iframe 触发协议，避免 about:blank 跳走
    var ifr = document.createElement('iframe');
    ifr.style.display = 'none';
    ifr.src = uri;
    document.body.appendChild(ifr);
    setTimeout(function () { ifr.remove(); }, 1500);
  }

  function copyText(t) {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(t).then(function () {
        if (typeof toast === 'function') toast('路径已复制');
      }, function () { fallbackCopy(t); });
    } else fallbackCopy(t);
  }
  function fallbackCopy(t) {
    var ta = document.createElement('textarea');
    ta.value = t; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); if (typeof toast === 'function') toast('路径已复制'); } catch (e) {}
    ta.remove();
  }

  /* ---------- 顶部「打开 IMA」 ---------- */
  var imaBtn = document.getElementById('openImaBtn');
  if (imaBtn) imaBtn.addEventListener('click', function () {
    launchProtocol('imacopilot://', '正在尝试打开 IMA 应用…（未安装则无反应）');
  });

  /* ---------- 添加资源 ---------- */
  var form = document.getElementById('addResForm');
  if (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var url = document.getElementById('resUrl').value.trim();
      var title = document.getElementById('resTitle').value.trim();
      if (!url && !title) { if (typeof toast === 'function') toast('请粘贴链接或填写标题'); return; }
      var payload = {
        url: url,
        title: title,
        project: document.getElementById('resProject').value.trim(),
        kind: document.getElementById('resKind').value || undefined,
      };
      api('/api/resources', { method: 'POST', body: JSON.stringify(payload) }).then(function (res) {
        if (res.ok) {
          resources.unshift(res.resource);
          form.reset();
          render();
          if (typeof toast === 'function') toast('已收录 ✓');
        } else if (typeof toast === 'function') toast('收录失败：' + (res.error || ''));
      });
    });
  }

  /* ---------- 初次加载 ---------- */
  api('/api/resources').then(function (res) {
    if (res && res.ok) { resources = res.resources; render(); }
    else grid.innerHTML = '<div class="card res-empty">' + esc((res && res.error) || '加载失败') + '</div>';
  }).catch(function () {
    grid.innerHTML = '<div class="card res-empty">🔌 连不上后端，请先启动 proflow-api</div>';
  });
})();
