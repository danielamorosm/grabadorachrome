/* Widget flotante de grabación. Se inyecta en la pestaña grabada (Shadow DOM aislado).
 * Modos: completo / mini (punto) / oculto. Botón "Sacar" → Document Picture-in-Picture (siempre al frente). */
(() => {
  const _w = (k, s) => (chrome.i18n && chrome.i18n.getMessage(k, s)) || k;
  const prev = window.__grabadoraWidget;
  if (prev) {
    if (prev.alive()) { prev.refresh(); return; }
    prev.destroy(); // instancia huérfana de una versión anterior de la extensión
  }

  const ICONS = {
    grip: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 8 5.5z"/></svg>',
    stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>',
    mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M19 11a7 7 0 0 1-14 0M12 18v3"/></svg>',
    micOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 9.3V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 5.1 2.1M19 11a7 7 0 0 1-1.2 3.9M5 11a7 7 0 0 0 10.8 5.9M12 18v3M3 3l18 18"/></svg>',
    speaker: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
    min: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 12h12"/></svg>',
    pip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><rect x="12" y="11" width="6.5" height="5.5" rx="1.2" fill="currentColor" stroke="none"/></svg>',
    unpip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M15 9l-5 5M10 10v4h4"/></svg>',
    hide: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-2.4 3.4M6.6 6.6A17.4 17.4 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  };

  const CSS = `
  :host { all: initial; }
  .gw, .gw * { box-sizing: border-box; }
  .gw {
    --bg: rgba(16, 16, 22, 0.88);
    --line: rgba(255, 255, 255, 0.09);
    --text: #f4f4f5;
    --muted: #a1a1aa;
    --red: #ef4444;
    --red-2: #dc2626;
    --amber: #f59e0b;
    --green: #22c55e;
    --indigo: #818cf8;
    font: 500 13px/1.35 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    color: var(--text);
    -webkit-font-smoothing: antialiased;
    user-select: none;
  }
  .card {
    width: 272px;
    background: var(--bg);
    backdrop-filter: blur(18px) saturate(150%);
    -webkit-backdrop-filter: blur(18px) saturate(150%);
    border: 1px solid var(--line);
    border-radius: 18px;
    box-shadow: 0 18px 50px -12px rgba(0,0,0,.55), 0 2px 6px rgba(0,0,0,.25), inset 0 1px 0 rgba(255,255,255,.05);
    padding: 12px 12px 12px;
    animation: pop .22s cubic-bezier(.22,1,.36,1);
  }
  @keyframes pop { from { transform: scale(.94); opacity: 0; } to { transform: none; opacity: 1; } }
  .top { display: flex; align-items: center; gap: 8px; cursor: grab; }
  .top:active { cursor: grabbing; }
  .grip { width: 14px; height: 18px; color: rgba(255,255,255,.28); flex: none; }
  .grip svg { width: 14px; height: 18px; }
  .status { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--red); flex: none; box-shadow: 0 0 0 0 rgba(239,68,68,.6); animation: pulse 1.6s infinite; }
  .paused .dot { background: var(--amber); animation: none; }
  .stopping .dot, .starting .dot { background: var(--indigo); animation: none; }
  @keyframes pulse { 0% { box-shadow: 0 0 0 0 rgba(239,68,68,.55); } 70% { box-shadow: 0 0 0 9px rgba(239,68,68,0); } 100% { box-shadow: 0 0 0 0 rgba(239,68,68,0); } }
  .label { font-size: 12px; color: var(--muted); white-space: nowrap; }
  .time { font: 650 17px/1 ui-monospace, "SF Mono", "Cascadia Mono", Consolas, monospace; letter-spacing: .02em; font-variant-numeric: tabular-nums; }
  .icons { display: flex; gap: 2px; }
  .ib { all: unset; display: grid; place-items: center; width: 26px; height: 26px; border-radius: 8px; color: var(--muted); cursor: pointer; transition: background .15s, color .15s; }
  .ib:hover { background: rgba(255,255,255,.08); color: var(--text); }
  .ib:focus-visible { outline: 2px solid var(--indigo); outline-offset: 1px; }
  .ib svg { width: 15px; height: 15px; }
  .title { margin: 8px 2px 0; font-size: 11.5px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .meters { display: grid; gap: 6px; margin: 10px 2px 12px; }
  .meter { display: grid; grid-template-columns: 16px 1fr; align-items: center; gap: 8px; color: var(--muted); }
  .meter svg { width: 14px; height: 14px; }
  .bar { height: 6px; border-radius: 99px; background: rgba(255,255,255,.08); overflow: hidden; }
  .fill { height: 100%; width: 100%; transform: scaleX(0); transform-origin: left; background: linear-gradient(90deg, #22c55e, #84cc16 60%, #f59e0b 85%, #ef4444); transition: transform .18s ease-out; }
  .meter.off { opacity: .45; }
  .meter.off .fill { transform: scaleX(0) !important; }
  .actions { display: flex; gap: 8px; }
  .btn { all: unset; display: inline-flex; align-items: center; justify-content: center; gap: 7px; height: 36px; padding: 0 12px; border-radius: 11px; cursor: pointer; font-weight: 600; font-size: 13px; transition: transform .08s, background .15s, filter .15s; }
  .btn:active { transform: scale(.97); }
  .btn:focus-visible { outline: 2px solid var(--indigo); outline-offset: 2px; }
  .btn svg { width: 16px; height: 16px; }
  .btn.ghost { background: rgba(255,255,255,.07); color: var(--text); width: 36px; padding: 0; }
  .btn.ghost:hover { background: rgba(255,255,255,.12); }
  .btn.ghost.active { background: rgba(239,68,68,.16); color: #fca5a5; }
  .btn.stop { flex: 1; background: linear-gradient(180deg, var(--red), var(--red-2)); color: #fff; box-shadow: 0 6px 14px -8px rgba(0,0,0,.6), inset 0 1px 0 rgba(255,255,255,.2); }
  .btn.stop:hover { filter: brightness(1.08); }
  .btn[disabled] { opacity: .5; pointer-events: none; }
  .btn.choice { flex: 1; flex-direction: column; height: auto; padding: 11px 8px; gap: 2px; background: rgba(255,255,255,.06); border: 1px solid var(--line); color: var(--text); }
  .btn.choice:hover { background: rgba(129,140,248,.14); border-color: rgba(129,140,248,.45); }
  .btn.choice b { font-size: 15px; letter-spacing: .02em; }
  .btn.choice small { font-size: 11px; color: var(--muted); font-weight: 500; }
  .h { font-size: 14px; font-weight: 650; margin: 2px 2px 2px; }
  .sub { font-size: 12px; color: var(--muted); margin: 0 2px 12px; }
  .row { display: flex; gap: 8px; }
  .link { all: unset; cursor: pointer; color: var(--muted); font-size: 12px; text-decoration: underline; text-underline-offset: 2px; }
  .link:hover { color: var(--text); }
  .foot { display: flex; align-items: center; justify-content: space-between; margin-top: 10px; gap: 8px; }
  .chk { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); cursor: pointer; }
  .chk input { accent-color: #818cf8; margin: 0; }
  .progress { height: 8px; border-radius: 99px; background: rgba(255,255,255,.08); overflow: hidden; margin: 12px 2px 4px; }
  .progress > div { height: 100%; width: 100%; transform: scaleX(0); transform-origin: left; background: linear-gradient(90deg, #818cf8, #a78bfa); transition: transform .2s ease-out; }
  .ok { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; background: rgba(34,197,94,.15); color: var(--green); flex: none; }
  .ok svg { width: 18px; height: 18px; }
  .err { color: #fca5a5; }
  .mini {
    all: unset; display: inline-flex; align-items: center; gap: 7px; height: 30px; padding: 0 11px 0 9px; border-radius: 99px;
    background: var(--bg); border: 1px solid var(--line); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
    box-shadow: 0 8px 22px -8px rgba(0,0,0,.55); cursor: grab; font: 650 12px/1 ui-monospace, Consolas, monospace; color: var(--text);
    font-variant-numeric: tabular-nums; animation: pop .2s ease-out;
  }
  .mini .dot { width: 9px; height: 9px; }
  .mini.dotonly { width: 16px; height: 16px; padding: 0; justify-content: center; border-radius: 50%; }
  .toast { margin-top: 8px; padding: 8px 10px; border-radius: 10px; background: rgba(245,158,11,.12); border: 1px solid rgba(245,158,11,.3); color: #fde68a; font-size: 12px; }
  .in-pip { width: 100vw; height: 100vh; display: grid; place-items: center; background: #101016; }
  .in-pip .card { width: 100%; height: 100%; border-radius: 0; border: 0; box-shadow: none; display: flex; flex-direction: column; justify-content: center; animation: none; padding: 12px 14px; }
  .in-pip .top { cursor: default; }
  .in-pip .grip { display: none; }
  @media (prefers-reduced-motion: reduce) { .card, .mini { animation: none; } .dot { animation: none; } }
  `;

  // ---------- DOM ----------
  const host = document.createElement('grabadora-widget');
  host.style.cssText = 'position:fixed;z-index:2147483647;left:0;top:0;display:block;visibility:hidden;';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = CSS;
  const root = document.createElement('div');
  root.className = 'gw';
  shadow.append(style, root);
  document.documentElement.appendChild(host);

  // ---------- estado local ----------
  let st = { status: 'idle' };
  let settings = { widgetMode: 'full' };
  let view = 'rec';      // rec | ask | exporting | done | error
  let askInfo = null;    // { recId, reason, duration }
  let doneInfo = null;
  let pendingFormat = '';
  let errorText = '';
  let toastText = '';
  let toastTimer = null;
  let pipWin = null;
  let pos = null;
  let renderedKey = '';
  let ticker = null;
  let closeTimer = null;

  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (_) { return false; } };
  const send = (msg) => (alive() ? chrome.runtime.sendMessage(msg).catch(() => null) : Promise.resolve(null));

  function elapsedSec() {
    if (!st.startedAt) return 0;
    const now = st.status === 'paused' && st.pausedAt ? st.pausedAt : Date.now();
    return (now - st.startedAt - (st.pausedTotal || 0)) / 1000;
  }

  function fmt(sec) {
    sec = Math.max(0, Math.floor(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const p = (n) => String(n).padStart(2, '0');
    return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
  }

  const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hasPip = () => 'documentPictureInPicture' in window;
  const recording = () => ['recording', 'paused', 'starting', 'stopping'].includes(st.status);

  function currentView() {
    if (st.exporting) return 'exporting';
    if (recording()) return 'rec';
    return view;
  }

  function mode() {
    if (pipWin) return 'full';
    const v = currentView();
    if (v !== 'rec') return 'full'; // diálogos siempre visibles
    return settings.widgetMode || 'full';
  }

  // ---------- render ----------
  function render() {
    const v = currentView();
    const m = mode();
    const key = [v, m, st.status, st.micMuted, st.includeMic, st.micOk, !!pipWin, toastText, errorText, doneInfo && doneInfo.filename, askInfo && askInfo.recId].join('|');

    if (v === 'none' || (v === 'rec' && !recording())) { teardownSoon(); return; }

    if (key !== renderedKey) {
      renderedKey = key;
      root.innerHTML = template(v, m);
    }
    host.style.display = pipWin || m === 'hidden' ? 'none' : 'block';
    update();
    requestAnimationFrame(place);
  }

  function template(v, m) {
    const toast = toastText ? `<div class="toast">${esc(toastText)}</div>` : '';
    if (v === 'rec' && m === 'mini') {
      return `<button class="mini" data-drag data-act="expand" title="${_w('w_miniTitle')}"><span class="dot ${st.status}"></span><span class="time" data-time></span></button>`;
    }
    if (v === 'rec') {
      const paused = st.status === 'paused';
      const busy = st.status === 'starting' || st.status === 'stopping';
      const label = ({ recording: _w('st_recording'), paused: _w('st_paused'), starting: _w('st_starting'), stopping: _w('st_stopping') })[st.status] || '';
      const micAvailable = st.includeMic && st.micOk;
      return `
        <div class="card ${st.status}">
          <div class="top" data-drag>
            <span class="grip">${ICONS.grip}</span>
            <div class="status"><span class="dot"></span><span class="time" data-time>00:00</span><span class="label">${label}</span></div>
            <div class="icons">
              ${hasPip() ? `<button class="ib" data-act="pip" title="${pipWin ? _w('w_backToPage') : _w('w_pipOut')}">${pipWin ? ICONS.unpip : ICONS.pip}</button>` : ''}
              ${pipWin ? '' : `<button class="ib" data-act="mini" title="${_w('w_minimize')}">${ICONS.min}</button>
              <button class="ib" data-act="hide" title="${_w('w_hide')}">${ICONS.hide}</button>`}
            </div>
          </div>
          <div class="title" title="${esc(st.tabTitle)}">${esc(st.tabTitle)}</div>
          <div class="meters">
            <div class="meter" title="${_w('w_tabAudio')}">${ICONS.speaker}<div class="bar"><div class="fill" data-lvl="tab"></div></div></div>
            <div class="meter ${micAvailable && !st.micMuted ? '' : 'off'}" title="${micAvailable ? _w('w_micOn') : _w('w_micNA')}">${micAvailable && !st.micMuted ? ICONS.mic : ICONS.micOff}<div class="bar"><div class="fill" data-lvl="mic"></div></div></div>
          </div>
          <div class="actions">
            <button class="btn ghost" data-act="${paused ? 'resume' : 'pause'}" title="${paused ? _w('resume') : _w('pause')}" ${busy ? 'disabled' : ''}>${paused ? ICONS.play : ICONS.pause}</button>
            ${micAvailable ? `<button class="btn ghost ${st.micMuted ? 'active' : ''}" data-act="mic" title="${st.micMuted ? _w('micUnmute') : _w('micMute')}" ${busy ? 'disabled' : ''}>${st.micMuted ? ICONS.micOff : ICONS.mic}</button>` : ''}
            <button class="btn stop" data-act="stop" ${busy ? 'disabled' : ''}>${ICONS.stop}<span>${_w('stop')}</span></button>
          </div>
          ${toast}
        </div>`;
    }
    if (v === 'ask') {
      const why = askInfo && askInfo.reason === 'meet-ended' ? _w('w_callEnded') : askInfo && askInfo.reason === 'tab-ended' ? _w('w_tabSilent') : '';
      return `
        <div class="card">
          <div class="top" data-drag>
            <span class="grip">${ICONS.grip}</span>
            <div class="status"><span class="h">${_w('w_ready')}</span>${askInfo && askInfo.duration ? `<span class="label">· ${fmt(askInfo.duration)}</span>` : ''}</div>
            <div class="icons"><button class="ib" data-act="later" title="${_w('w_closeKeep')}">${ICONS.close}</button></div>
          </div>
          <div class="sub" style="margin-top:6px">${why}${_w('w_whichFormat')}</div>
          <div class="row">
            <button class="btn choice" data-act="fmt" data-fmt="mp3"><b>MP3</b><small>${_w('w_light')}</small></button>
            <button class="btn choice" data-act="fmt" data-fmt="wav"><b>WAV</b><small>${_w('w_lossless')}</small></button>
          </div>
          <div class="foot">
            <label class="chk"><input type="checkbox" data-remember> ${_w('w_remember')}</label>
            <button class="link" data-act="library">${_w('w_viewLibrary')}</button>
          </div>
        </div>`;
    }
    if (v === 'exporting') {
      const f = ((st.exporting && st.exporting.format) || pendingFormat || '').toUpperCase();
      return `
        <div class="card">
          <div class="top" data-drag><span class="grip">${ICONS.grip}</span><div class="status"><span class="h">${_w('w_generating', f)}</span></div><span class="label" data-pct>0%</span></div>
          <div class="progress"><div data-bar></div></div>
        </div>`;
    }
    if (v === 'done') {
      return `
        <div class="card">
          <div class="top" data-drag>
            <span class="ok">${ICONS.check}</span>
            <div class="status" style="flex-direction:column;align-items:flex-start;gap:2px">
              <span class="h">${_w('w_downloaded')}</span>
              <span class="label" style="max-width:170px;overflow:hidden;text-overflow:ellipsis" title="${esc(doneInfo && doneInfo.filename)}">${esc(doneInfo && doneInfo.filename)}</span>
            </div>
            <div class="icons"><button class="ib" data-act="close" title="${_w('close')}">${ICONS.close}</button></div>
          </div>
          <div class="foot"><button class="link" data-act="prompt">${_w('w_aiPrompt')}</button><button class="link" data-act="downloads">${_w('w_showInFolder')}</button></div>
        </div>`;
    }
    if (v === 'error') {
      return `
        <div class="card">
          <div class="top" data-drag><span class="grip">${ICONS.grip}</span><div class="status"><span class="h err">${_w('w_failed')}</span></div>
          <div class="icons"><button class="ib" data-act="close" title="${_w('close')}">${ICONS.close}</button></div></div>
          <div class="sub" style="margin-top:6px">${esc(errorText)}</div>
          <div class="foot"><button class="link" data-act="library">${_w('w_retryLibrary')}</button></div>
        </div>`;
    }
    return '';
  }

  let levels = { tab: 0, mic: 0 };
  function update() {
    root.querySelectorAll('[data-time]').forEach((el) => { el.textContent = fmt(elapsedSec()); });
    const t = root.querySelector('[data-lvl="tab"]');
    const mm = root.querySelector('[data-lvl="mic"]');
    if (t) t.style.transform = `scaleX(${levels.tab.toFixed(3)})`;
    if (mm) mm.style.transform = `scaleX(${levels.mic.toFixed(3)})`;
    if (st.exporting) {
      const pct = st.exporting.pct || 0;
      const b = root.querySelector('[data-bar]');
      const p = root.querySelector('[data-pct]');
      if (b) b.style.transform = `scaleX(${pct / 100})`;
      if (p) p.textContent = `${pct}%`;
    }
  }

  // ---------- posición / arrastre ----------
  function place() {
    if (pipWin) return;
    host.style.visibility = 'visible';
    const w = host.offsetWidth || 272;
    const h = host.offsetHeight || 120;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    if (!pos) pos = { x: vw - w - 20, y: vh - h - 20 };
    pos.x = Math.min(Math.max(8, pos.x), Math.max(8, vw - w - 8));
    pos.y = Math.min(Math.max(8, pos.y), Math.max(8, vh - h - 8));
    host.style.left = `${pos.x}px`;
    host.style.top = `${pos.y}px`;
  }

  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    if (pipWin || e.button !== 0) return;
    const handle = e.target.closest('[data-drag]');
    if (!handle || (e.target.closest('[data-act]') && !e.target.closest('.mini'))) return;
    drag = { sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y, moved: false, el: handle, id: e.pointerId };
    handle.setPointerCapture(e.pointerId);
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    pos = { x: drag.ox + dx, y: drag.oy + dy };
    place();
  });
  root.addEventListener('pointerup', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moved;
    try { drag.el.releasePointerCapture(e.pointerId); } catch (_) {}
    drag = null;
    if (moved) {
      chrome.storage.local.set({ widgetPos: pos }).catch(() => {});
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
    }
  });
  let suppressClick = false;
  window.addEventListener('resize', () => requestAnimationFrame(place));

  // ---------- acciones ----------
  root.addEventListener('click', async (e) => {
    if (suppressClick) return;
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    switch (act) {
      case 'pause': send({ type: 'PAUSE' }); break;
      case 'resume': send({ type: 'RESUME' }); break;
      case 'mic': send({ type: 'MIC', muted: !st.micMuted }); break;
      case 'stop': st.status = 'stopping'; render(); send({ type: 'STOP' }); break;
      case 'mini': setMode('mini'); break;
      case 'expand': setMode('full'); break;
      case 'hide':
        setMode('hidden');
        break;
      case 'pip': pipWin ? closePip() : openPip(); break;
      case 'fmt': {
        const fmtSel = b.dataset.fmt;
        const remember = root.querySelector('[data-remember]');
        if (remember && remember.checked) saveSetting({ format: fmtSel });
        view = 'exporting';
        pendingFormat = fmtSel;
        render();
        const r = await send({ type: 'EXPORT', recId: askInfo.recId, format: fmtSel });
        if (r && r.ok === false) { view = 'error'; errorText = r.error; }
        render();
        break;
      }
      case 'later': dismiss(); break;
      case 'close': dismiss(); break;
      case 'library': send({ type: 'OPEN_LIBRARY', ask: view === 'ask' && askInfo ? askInfo.recId : undefined }); if (view === 'ask') dismiss(); break;
      case 'prompt': send({ type: 'OPEN_LIBRARY', prompt: doneInfo && doneInfo.recId }); break;
      case 'downloads': send({ type: 'SHOW_DOWNLOAD', downloadId: doneInfo && doneInfo.downloadId }); break;
    }
  });

  async function saveSetting(patch) {
    const { settings: s } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: Object.assign({}, s || {}, patch) });
  }

  function setMode(m) {
    settings.widgetMode = m;
    saveSetting({ widgetMode: m });
    if (m === 'hidden') {
      // feedback breve antes de desaparecer
      root.innerHTML = '';
      renderedKey = '';
    }
    render();
  }

  function dismiss() {
    view = 'none';
    askInfo = null;
    send({ type: 'DISMISS_WIDGET' });
    destroy();
  }

  function showToast(text) {
    toastText = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastText = ''; render(); }, 7000);
    if (settings.widgetMode === 'hidden' && recording()) {
      // en modo oculto no mostramos toasts para ser discretos
      return;
    }
    render();
  }

  // ---------- Picture-in-Picture ----------
  async function openPip() {
    if (!hasPip()) return;
    try {
      pipWin = await window.documentPictureInPicture.requestWindow({ width: 300, height: 190 });
    } catch (err) {
      showToast(_w('w_pipFailed', err.message));
      return;
    }
    const s = pipWin.document.createElement('style');
    s.textContent = CSS.replace(':host { all: initial; }', '') + ' html,body{margin:0;background:#101016;overflow:hidden;}';
    pipWin.document.head.append(s);
    pipWin.document.title = _w('appShortName');
    root.classList.add('in-pip');
    pipWin.document.body.append(root);
    host.style.display = 'none';
    renderedKey = '';
    pipWin.addEventListener('pagehide', () => {
      root.classList.remove('in-pip');
      shadow.append(root);
      pipWin = null;
      renderedKey = '';
      render();
    });
    render();
  }

  function closePip() {
    if (pipWin) pipWin.close();
  }

  // ---------- ciclo de vida ----------
  function teardownSoon() {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      if (currentView() === 'rec' && !recording()) destroy();
      if (currentView() === 'none') destroy();
    }, 400);
  }

  function destroy() {
    clearInterval(ticker);
    clearTimeout(toastTimer);
    clearTimeout(closeTimer);
    try { if (pipWin) pipWin.close(); } catch (_) {}
    try { chrome.runtime.onMessage.removeListener(onMsg); } catch (_) {}
    try { chrome.storage.onChanged.removeListener(onStorage); } catch (_) {}
    window.removeEventListener('pagehide', onPageHide);
    host.remove();
    if (window.__grabadoraWidget === api) delete window.__grabadoraWidget;
  }

  function onMsg(msg) {
    switch (msg.type) {
      case 'STATE':
        st = msg.state || { status: 'idle' };
        break;
      case 'LEVEL':
        levels = { tab: msg.tab || 0, mic: msg.mic || 0 };
        update();
        return;
      case 'ASK_FORMAT':
        view = 'ask';
        askInfo = { recId: msg.recId, reason: msg.reason, duration: msg.duration };
        break;
      case 'EXPORT_DONE':
        view = 'done';
        doneInfo = msg;
        clearTimeout(closeTimer);
        closeTimer = setTimeout(() => { if (view === 'done' && !recording()) dismiss(); }, 9000);
        break;
      case 'EXPORT_ERROR':
        view = 'error';
        errorText = msg.error;
        break;
      case 'TOAST':
        showToast(msg.text);
        return;
      default:
        return;
    }
    render();
  }

  function onStorage(changes, area) {
    if (area !== 'local' || !changes.settings) return;
    settings = Object.assign({}, settings, changes.settings.newValue || {});
    render();
  }

  function onPageHide() { try { if (pipWin) pipWin.close(); } catch (_) {} }

  chrome.runtime.onMessage.addListener(onMsg);
  chrome.storage.onChanged.addListener(onStorage);
  window.addEventListener('pagehide', onPageHide);

  let captionsHinted = false;
  ticker = setInterval(() => {
    if (!alive()) { destroy(); return; }
    if (st.status === 'recording') update();
    // Meet: mostrar quién habla y sugerir subtítulos (dan nombre + texto, lo más fiable)
    const meet = window.__grabadoraMeet;
    const titleEl = root.querySelector('.title');
    if (titleEl) {
      const live = meet && Date.now() - meet.at < 1500 && meet.speaking.length;
      const txt = live ? `🗣 ${meet.speaking.join(', ')}` : st.tabTitle || '';
      if (titleEl.textContent !== txt) titleEl.textContent = txt;
    }
    if (meet && !captionsHinted && st.status === 'recording' && meet.at && !meet.captions && elapsedSec() > 20) {
      captionsHinted = true;
      showToast(_w('w_captionsTip'));
    }
  }, 500);

  async function refresh() {
    const [res, stored] = await Promise.all([
      send({ type: 'GET_STATE' }),
      chrome.storage.local.get('widgetPos').catch(() => ({})),
    ]);
    if (stored && stored.widgetPos && !drag) pos = stored.widgetPos;
    if (res) {
      st = res.state;
      settings = res.settings || settings;
      if (!recording() && !st.exporting && view === 'rec' && st.pendingAsk && st.widgetTabId === res.tabId && !askInfo) {
        // Recarga de la página mientras se esperaba la elección de formato
        view = 'ask';
        askInfo = { ...st.pendingAsk };
      }
    }
    render();
  }

  const api = { alive, refresh, destroy };
  window.__grabadoraWidget = api;
  refresh();
})();
