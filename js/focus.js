/* ============================================================
   ProFlow · 专注计时（番茄钟）
   核心倒计时逻辑源自「学习任务卡片」，在此基础上增强：
   预设时长、暂停/继续、重置、环形进度、今日专注统计
   ============================================================ */
(() => {
  const els = {
    task:     document.querySelector('#focusTask'),
    duration: document.querySelector('#focusDuration'),
    start:    document.querySelector('#btnStart'),
    pause:    document.querySelector('#btnPause'),
    reset:    document.querySelector('#btnReset'),
    timer:    document.querySelector('#focusTimer'),
    status:   document.querySelector('#focusStatus'),
    current:  document.querySelector('#focusCurrent'),
    message:  document.querySelector('#focusMessage'),
    ring:     document.querySelector('#ringProgress'),
    presets:  document.querySelectorAll('.preset'),
    sessions: document.querySelector('#sessionCount'),
    minutes:  document.querySelector('#minuteCount'),
  };
  if (!els.timer) return;

  const RING_LEN = 2 * Math.PI * 130; // 与 SVG 半径一致
  els.ring.style.strokeDasharray = RING_LEN;

  const state = {
    activeTask: '',
    status: 'idle',                 // idle | running | paused | completed
    durationSeconds: 25 * 60,
    remainingSeconds: 25 * 60,
    timerId: null,
    endsAt: null,
    doneSessions: 0,
    doneMinutes: 0,
  };

  const fmt = s => `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;

  function setMessage(text, tone) {
    els.message.textContent = text || '';
    els.message.dataset.tone = tone || '';
  }

  function render() {
    els.timer.textContent = fmt(state.remainingSeconds);

    // 环形进度
    const ratio = state.durationSeconds ? state.remainingSeconds / state.durationSeconds : 0;
    els.ring.style.strokeDashoffset = RING_LEN * (1 - ratio);

    const running = state.status === 'running';
    els.start.style.display = (running) ? 'none' : '';
    els.pause.style.display = (running) ? '' : 'none';
    els.task.disabled = running;
    els.duration.disabled = running;
    els.presets.forEach(p => p.disabled = running);

    const map = {
      idle:      ['状态：未开始', '等待开始'],
      running:   ['状态：专注中', state.activeTask],
      paused:    ['状态：已暂停', state.activeTask],
      completed: ['状态：已完成 🎉', state.activeTask],
    };
    els.status.textContent  = map[state.status][0];
    els.current.textContent = map[state.status][1];
    els.start.textContent   = state.status === 'paused' ? '继续专注' : '开始专注';
  }

  function tick() {
    if (state.status !== 'running' || state.endsAt === null) return;
    state.remainingSeconds = Math.max(0, Math.ceil((state.endsAt - Date.now()) / 1000));
    if (state.remainingSeconds === 0) return complete();
    render();
  }

  function complete() {
    clearInterval(state.timerId); state.timerId = null;
    state.status = 'completed';
    state.remainingSeconds = 0;
    state.endsAt = null;
    state.doneSessions += 1;
    state.doneMinutes  += Math.round(state.durationSeconds / 60);
    els.sessions.textContent = state.doneSessions;
    els.minutes.textContent  = state.doneMinutes;
    setMessage('🎉 本次专注完成，记得起来活动一下！', 'success');
    render();
    try { new AudioContext(); } catch (e) {}
  }

  function start() {
    // 从暂停恢复
    if (state.status === 'paused') {
      state.endsAt = Date.now() + state.remainingSeconds * 1000;
      state.status = 'running';
      state.timerId = setInterval(tick, 250);
      setMessage('继续保持节奏 💪');
      return render();
    }
    const task = els.task.value.trim();
    const mins = Number(els.duration.value);
    if (!task) { setMessage('请先填写本次要专注的任务。', 'warning'); els.task.focus(); return; }
    if (!Number.isFinite(mins) || mins <= 0) { setMessage('请输入大于 0 的时长（分钟）。', 'warning'); els.duration.focus(); return; }

    state.activeTask = task;
    state.status = 'running';
    state.durationSeconds = Math.ceil(mins * 60);
    state.remainingSeconds = state.durationSeconds;
    state.endsAt = Date.now() + state.durationSeconds * 1000;
    setMessage('专注开始，屏蔽干扰，保持专注 ✨');
    render();
    state.timerId = setInterval(tick, 250);
  }

  function pause() {
    if (state.status !== 'running') return;
    clearInterval(state.timerId); state.timerId = null;
    state.status = 'paused';
    setMessage('已暂停，随时可以继续。', 'warning');
    render();
  }

  function reset() {
    clearInterval(state.timerId); state.timerId = null;
    state.status = 'idle';
    state.remainingSeconds = state.durationSeconds;
    state.endsAt = null;
    setMessage('');
    render();
  }

  els.start.addEventListener('click', start);
  els.pause.addEventListener('click', pause);
  els.reset.addEventListener('click', reset);

  els.duration.addEventListener('input', () => {
    if (state.status === 'idle' || state.status === 'completed') {
      const m = Number(els.duration.value);
      if (Number.isFinite(m) && m > 0) {
        state.durationSeconds = Math.ceil(m * 60);
        state.remainingSeconds = state.durationSeconds;
        render();
      }
    }
  });

  els.presets.forEach(btn => btn.addEventListener('click', () => {
    els.presets.forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    els.duration.value = btn.dataset.min;
    els.duration.dispatchEvent(new Event('input'));
  }));

  render();
})();
