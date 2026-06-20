/* ============================================================
   ProFlow · Hermes 助手浮窗
   ------------------------------------------------------------
   右下角悬浮按钮 + 聊天面板，通过本地桥接服务调用 Hermes CLI。
   需先启动 hermes-bridge（见 hermes-bridge/README.md）。
   本文件由 app.js 在每个页面自动加载。
   ============================================================ */
(function () {
  'use strict';
  if (window.__hermesLoaded) return;        // 防重复注入
  // Hermes 依赖本机桥接服务，仅本地可用；云端部署直接不加载浮窗
  if (location.protocol !== 'file:' && !/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) return;
  window.__hermesLoaded = true;

  /* ---------- 配置 ---------- */
  const BRIDGE_URL = 'http://127.0.0.1:8765';   // 改端口时同步改桥接服务

  /* ---------- 会话 id（每浏览器持久） ---------- */
  let session = localStorage.getItem('hermes_session');
  if (!session) {
    session = 'proflow_' + Math.random().toString(36).slice(2, 10);
    localStorage.setItem('hermes_session', session);
  }

  /* ---------- 样式 ---------- */
  const css = `
  .hm-fab{position:fixed;right:24px;bottom:24px;width:56px;height:56px;border-radius:50%;
    background:linear-gradient(135deg,var(--brand,#6366f1),#818cf8);color:#fff;border:none;cursor:pointer;
    display:flex;align-items:center;justify-content:center;z-index:300;
    box-shadow:0 8px 24px rgba(99,102,241,.4);transition:transform .2s,box-shadow .2s;}
  .hm-fab:hover{transform:translateY(-2px) scale(1.05);box-shadow:0 12px 28px rgba(99,102,241,.5);}
  .hm-fab svg{width:26px;height:26px;}
  .hm-panel{position:fixed;right:24px;bottom:92px;width:380px;max-width:calc(100vw - 32px);
    height:560px;max-height:calc(100vh - 130px);background:var(--color-surface,#fff);
    border:1px solid var(--color-border-2,#eef0f4);border-radius:18px;
    box-shadow:0 20px 50px rgba(16,24,40,.18);z-index:301;display:none;flex-direction:column;overflow:hidden;
    animation:hmIn .25s ease;}
  .hm-panel.hm-open{display:flex;}
  @keyframes hmIn{from{opacity:0;transform:translateY(12px) scale(.98);}to{opacity:1;transform:none;}}
  .hm-head{display:flex;align-items:center;gap:10px;padding:14px 16px;
    background:linear-gradient(135deg,var(--brand,#6366f1),#818cf8);color:#fff;}
  .hm-head .hm-avatar{width:32px;height:32px;border-radius:9px;background:rgba(255,255,255,.2);
    display:flex;align-items:center;justify-content:center;}
  .hm-head .hm-avatar svg{width:18px;height:18px;}
  .hm-head .hm-title{font-weight:700;font-size:15px;line-height:1.2;}
  .hm-head .hm-sub{font-size:11px;opacity:.85;}
  .hm-head .hm-actions{margin-left:auto;display:flex;gap:4px;}
  .hm-head button{background:rgba(255,255,255,.15);border:none;color:#fff;width:28px;height:28px;
    border-radius:8px;cursor:pointer;display:flex;align-items:center;justify-content:center;}
  .hm-head button:hover{background:rgba(255,255,255,.3);}
  .hm-head button svg{width:15px;height:15px;}
  .hm-body{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:12px;
    background:var(--color-bg,#f7f8fb);}
  .hm-msg{max-width:82%;padding:10px 13px;border-radius:13px;font-size:13.5px;line-height:1.55;
    white-space:pre-wrap;word-break:break-word;}
  .hm-msg.user{align-self:flex-end;background:var(--brand,#6366f1);color:#fff;border-bottom-right-radius:4px;}
  .hm-msg.bot{align-self:flex-start;background:#fff;color:var(--text-1,#1a1d29);
    border:1px solid var(--color-border-2,#eef0f4);border-bottom-left-radius:4px;}
  .hm-msg.err{align-self:flex-start;background:#fff1f1;color:#c0392b;border:1px solid #f5c2c0;font-size:12.5px;}
  .hm-msg.hm-stream::after{content:'';display:inline-block;width:7px;height:14px;margin-left:2px;
    vertical-align:text-bottom;background:var(--brand,#6366f1);border-radius:1px;animation:hmCursor .9s steps(1) infinite;}
  @keyframes hmCursor{0%,50%{opacity:1;}51%,100%{opacity:0;}}
  .hm-typing{align-self:flex-start;display:flex;gap:4px;padding:12px 14px;background:#fff;
    border:1px solid var(--color-border-2,#eef0f4);border-radius:13px;border-bottom-left-radius:4px;}
  .hm-typing span{width:7px;height:7px;border-radius:50%;background:var(--text-3,#9aa3b2);
    animation:hmBlink 1.2s infinite both;}
  .hm-typing span:nth-child(2){animation-delay:.2s;}
  .hm-typing span:nth-child(3){animation-delay:.4s;}
  @keyframes hmBlink{0%,80%,100%{opacity:.3;}40%{opacity:1;}}
  .hm-foot{padding:12px;border-top:1px solid var(--color-border-2,#eef0f4);background:var(--color-surface,#fff);}
  .hm-inwrap{display:flex;gap:8px;align-items:flex-end;}
  .hm-foot textarea{flex:1;resize:none;border:1px solid var(--color-border-2,#e3e7ee);border-radius:11px;
    padding:9px 12px;font-size:13.5px;font-family:inherit;outline:none;max-height:96px;line-height:1.4;
    color:var(--text-1,#1a1d29);background:var(--color-bg,#f7f8fb);}
  .hm-foot textarea:focus{border-color:var(--brand,#6366f1);background:#fff;}
  .hm-send{width:38px;height:38px;flex:none;border:none;border-radius:11px;background:var(--brand,#6366f1);
    color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:background .15s;}
  .hm-send:hover{background:var(--brand-dark,#4f46e5);}
  .hm-send:disabled{background:var(--text-3,#9aa3b2);cursor:not-allowed;}
  .hm-send svg{width:18px;height:18px;}
  .hm-hint{font-size:11px;color:var(--text-3,#9aa3b2);text-align:center;margin-top:7px;}
  .hm-hint a{color:var(--brand,#6366f1);cursor:pointer;}
  `;
  const styleEl = document.createElement('style');
  styleEl.textContent = css;
  document.head.appendChild(styleEl);

  /* ---------- DOM ---------- */
  const ICON_BOT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="10" rx="2"/><circle cx="12" cy="5" r="2"/><path d="M12 7v4M8 16h.01M16 16h.01"/></svg>';
  const ICON_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>';
  const ICON_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>';
  const ICON_SEND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/></svg>';

  const fab = document.createElement('button');
  fab.className = 'hm-fab';
  fab.title = 'Hermes 助手';
  fab.innerHTML = ICON_BOT;

  const panel = document.createElement('div');
  panel.className = 'hm-panel';
  panel.innerHTML = `
    <div class="hm-head">
      <div class="hm-avatar">${ICON_BOT}</div>
      <div>
        <div class="hm-title">Hermes 助手</div>
        <div class="hm-sub">本地 AI · DeepSeek</div>
      </div>
      <div class="hm-actions">
        <button class="hm-clear" title="清空会话">${ICON_TRASH}</button>
        <button class="hm-close" title="关闭">${ICON_CLOSE}</button>
      </div>
    </div>
    <div class="hm-body"></div>
    <div class="hm-foot">
      <div class="hm-inwrap">
        <textarea rows="1" placeholder="问点什么…（Enter 发送，Shift+Enter 换行）"></textarea>
        <button class="hm-send" title="发送">${ICON_SEND}</button>
      </div>
      <div class="hm-hint">由本地 Hermes 驱动</div>
    </div>`;

  document.body.appendChild(fab);
  document.body.appendChild(panel);

  const body = panel.querySelector('.hm-body');
  const input = panel.querySelector('textarea');
  const sendBtn = panel.querySelector('.hm-send');

  /* ---------- 渲染 ---------- */
  function esc(s) {
    return s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  }
  function addMsg(text, cls) {
    const el = document.createElement('div');
    el.className = 'hm-msg ' + cls;
    el.innerHTML = esc(text);
    body.appendChild(el);
    body.scrollTop = body.scrollHeight;
    return el;
  }
  function showTyping() {
    const el = document.createElement('div');
    el.className = 'hm-typing';
    el.innerHTML = '<span></span><span></span><span></span>';
    body.appendChild(el);
    body.scrollTop = body.scrollHeight;
    return el;
  }
  // 打字机式渐显（Hermes 一次性返回完整回复，这里逐字"打"出来营造流式感）
  function typeMsg(text) {
    return new Promise(resolve => {
      const el = document.createElement('div');
      el.className = 'hm-msg bot hm-stream';   // hm-stream 末尾带闪烁光标
      body.appendChild(el);
      const nearBottom = () =>
        body.scrollHeight - body.scrollTop - body.clientHeight < 60;
      let i = 0;
      const step = Math.max(1, Math.round(text.length / 220)); // 长文也能在数秒内显示完
      (function tick() {
        i = Math.min(text.length, i + step);
        el.textContent = text.slice(0, i);     // textContent 天然防注入，配合 pre-wrap 保留换行
        if (nearBottom()) body.scrollTop = body.scrollHeight;
        if (i < text.length) setTimeout(tick, 16);
        else { el.classList.remove('hm-stream'); resolve(); }
      })();
    });
  }

  function greet() {
    if (body.children.length === 0) {
      addMsg('你好，我是 Hermes 助手 👋\n有什么关于项目、任务或日程的问题都可以问我。', 'bot');
    }
  }

  /* ---------- 发送 ---------- */
  let busy = false;
  async function send() {
    const text = input.value.trim();
    if (!text || busy) return;
    busy = true;
    sendBtn.disabled = true;
    addMsg(text, 'user');
    input.value = '';
    input.style.height = 'auto';
    const typing = showTyping();

    try {
      const r = await fetch(BRIDGE_URL + '/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, session }),
      });
      const data = await r.json();
      typing.remove();
      if (data.ok) await typeMsg(data.reply || '(空回复)');
      else addMsg('出错了：' + (data.error || '未知错误'), 'err');
    } catch (e) {
      typing.remove();
      addMsg('连不上本地桥接服务。请先启动 hermes-bridge：\n双击 hermes-bridge/start.bat，或运行 node hermes-bridge/server.js', 'err');
    } finally {
      busy = false;
      sendBtn.disabled = false;
      input.focus();
    }
  }

  /* ---------- 事件 ---------- */
  fab.addEventListener('click', () => {
    panel.classList.toggle('hm-open');
    if (panel.classList.contains('hm-open')) { greet(); input.focus(); }
  });
  panel.querySelector('.hm-close').addEventListener('click', () => panel.classList.remove('hm-open'));
  panel.querySelector('.hm-clear').addEventListener('click', () => {
    body.innerHTML = '';
    session = 'proflow_' + Math.random().toString(36).slice(2, 10);
    localStorage.setItem('hermes_session', session);
    greet();
  });
  sendBtn.addEventListener('click', send);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 96) + 'px';
  });
})();
