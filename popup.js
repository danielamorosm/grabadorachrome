const $ = (id) => document.getElementById(id);
const ICON = {
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 8 5.5z"/></svg>',
  mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M19 11a7 7 0 0 1-14 0M12 18v3"/></svg>',
  micOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 9.3V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 5.1 2.1M19 11a7 7 0 0 1-1.2 3.9M5 11a7 7 0 0 0 10.8 5.9M12 18v3M3 3l18 18"/></svg>',
};

let state = { status: 'idle' };
let settings = { ...GRAB_DEFAULTS };
let activeTab = null;

const send = (msg) => chrome.runtime.sendMessage(msg).catch((e) => ({ ok: false, error: e.message }));

async function saveSettings(patch) {
  settings = Object.assign({}, settings, patch);
  await chrome.storage.local.set({ settings });
  renderSettings();
}

function isRestricted(url = '') {
  return /^(chrome|edge|about|chrome-extension|devtools|view-source):/i.test(url) ||
    /chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons/i.test(url);
}

function elapsed() {
  if (!state.startedAt) return 0;
  const now = state.status === 'paused' && state.pausedAt ? state.pausedAt : Date.now();
  return (now - state.startedAt - (state.pausedTotal || 0)) / 1000;
}

function render() {
  const rec = ['recording', 'paused', 'starting', 'stopping'].includes(state.status);
  document.body.classList.toggle('recording', rec);
  $('idleView').classList.toggle('hidden', rec || !!state.exporting);
  $('recView').classList.toggle('hidden', !rec);
  $('exportView').classList.toggle('hidden', !state.exporting || rec);

  if (state.exporting) {
    $('exportLabel').textContent = _t('exportingFmt', [String(state.exporting.format).toUpperCase(), state.exporting.pct || 0]);
    $('exportBar').style.transform = `scaleX(${(state.exporting.pct || 0) / 100})`;
  }

  if (rec) {
    const paused = state.status === 'paused';
    $('liveDot').className = 'dot' + (paused ? ' paused' : '');
    $('liveLabel').textContent = { recording: _t('st_recording'), paused: _t('st_paused'), starting: _t('st_starting'), stopping: _t('st_stopping') }[state.status];
    $('liveTitle').textContent = state.tabTitle || '';
    $('pauseBtn').innerHTML = paused ? ICON.play : ICON.pause;
    $('pauseBtn').title = paused ? _t('resume') : _t('pause');
    $('pauseBtn').setAttribute('aria-label', $('pauseBtn').title);
    const micAvail = state.includeMic && state.micOk;
    $('micBtn').classList.toggle('hidden', !micAvail);
    $('micBtn').innerHTML = state.micMuted ? ICON.micOff : ICON.mic;
    $('micBtn').classList.toggle('active', !!state.micMuted);
    $('micBtn').title = state.micMuted ? _t('micUnmute') : _t('micMute');
    $('micMeter').classList.toggle('off', !micAvail || state.micMuted);
    $('micWarn').classList.toggle('hidden', !(state.includeMic && !state.micOk));
    const busy = state.status === 'starting' || state.status === 'stopping';
    ['pauseBtn', 'micBtn', 'stopBtn'].forEach((id) => { $(id).disabled = busy; });
    tick();
  }
}

function tick() {
  $('timer').textContent = fmtDuration(elapsed());
}

function renderSettings() {
  document.querySelectorAll('.seg[data-setting]').forEach((seg) => {
    const key = seg.dataset.setting;
    seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(String(settings[key]) === b.dataset.v)));
  });
  $('includeMic').checked = !!settings.includeMic;
  $('micDeviceRow').classList.toggle('hidden', !settings.includeMic);
  $('autoStopMeet').checked = !!settings.autoStopMeet;
  $('syncCallMic').checked = !!settings.syncCallMic;
  $('saveAs').checked = !!settings.saveAs;
  $('mp3Kbps').value = String(settings.mp3Kbps);
  if (document.activeElement !== $('folder')) $('folder').value = settings.folder || '';
  $('qualityDesc').textContent = settings.quality === 'high'
    ? _t('q_high')
    : _t('q_voice');
}

async function loadMics() {
  let granted = false;
  try {
    const p = await navigator.permissions.query({ name: 'microphone' });
    granted = p.state === 'granted';
  } catch (_) {}
  const sel = $('micDevice');
  $('grantMic').classList.toggle('hidden', granted);
  sel.classList.toggle('hidden', !granted);
  $('micStatus').textContent = granted ? _t('set_micOn') : _t('set_micMissing');
  if (!granted) return;
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  sel.innerHTML = '';
  const def = document.createElement('option');
  def.value = 'default';
  def.textContent = _t('micDefault');
  sel.append(def);
  devices.filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications').forEach((d) => {
    const o = document.createElement('option');
    o.value = d.deviceId;
    o.textContent = d.label || _t('mic');
    sel.append(o);
  });
  sel.value = [...sel.options].some((o) => o.value === settings.micDeviceId) ? settings.micDeviceId : 'default';
}

function showError(text) {
  $('errorMsg').textContent = text;
  $('errorMsg').classList.toggle('hidden', !text);
}

async function init() {
  const [res, tabs] = await Promise.all([
    send({ type: 'GET_STATE' }),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);
  if (res && res.state) { state = res.state; settings = res.settings; }
  activeTab = tabs[0];

  if (activeTab) {
    $('tabTitle').textContent = activeTab.title || _t('popup_currentTab');
    try { $('tabHost').textContent = new URL(activeTab.url).host; } catch (_) { $('tabHost').textContent = ''; }
    if (activeTab.favIconUrl && /^https?:|^data:/.test(activeTab.favIconUrl)) $('tabIcon').src = activeTab.favIconUrl;
    const restricted = isRestricted(activeTab.url);
    $('restricted').classList.toggle('hidden', !restricted);
    $('recordBtn').disabled = restricted;
  }

  chrome.commands.getAll().then((cmds) => {
    const c = cmds.find((x) => x.name === 'toggle-recording');
    $('shortcut').textContent = (c && c.shortcut) || _t('popup_noShortcut');
  });

  renderSettings();
  render();
  loadMics();
  setInterval(() => { if (state.status === 'recording') tick(); }, 500);
}

// ---------- eventos ----------
$('recordBtn').addEventListener('click', async () => {
  showError('');
  $('recordBtn').disabled = true;
  const r = await send({ type: 'START', tabId: activeTab && activeTab.id });
  $('recordBtn').disabled = false;
  if (!r || !r.ok) showError((r && r.error) || _t('err_startFailed'));
  else { state = r.state; render(); }
});
$('stopBtn').addEventListener('click', () => { state.status = 'stopping'; render(); send({ type: 'STOP' }); });
$('pauseBtn').addEventListener('click', () => send({ type: state.status === 'paused' ? 'RESUME' : 'PAUSE' }));
$('micBtn').addEventListener('click', () => send({ type: 'MIC', muted: !state.micMuted }));
$('focusBtn').addEventListener('click', () => send({ type: 'FOCUS_TAB' }));
$('libraryBtn').addEventListener('click', () => chrome.tabs.create({ url: 'recordings.html' }));
$('grantMic').addEventListener('click', () => chrome.tabs.create({ url: 'onboarding.html' }));
$('grantMic2').addEventListener('click', () => chrome.tabs.create({ url: 'onboarding.html' }));
$('onboardingLink').addEventListener('click', () => chrome.tabs.create({ url: 'onboarding.html' }));
$('shortcutsLink').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));

document.querySelectorAll('.seg[data-setting]').forEach((seg) => {
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    saveSettings({ [seg.dataset.setting]: b.dataset.v });
  });
});
$('includeMic').addEventListener('change', (e) => saveSettings({ includeMic: e.target.checked }));
$('autoStopMeet').addEventListener('change', (e) => saveSettings({ autoStopMeet: e.target.checked }));
$('syncCallMic').addEventListener('change', (e) => saveSettings({ syncCallMic: e.target.checked }));
$('saveAs').addEventListener('change', (e) => saveSettings({ saveAs: e.target.checked }));
$('mp3Kbps').addEventListener('change', (e) => saveSettings({ mp3Kbps: Number(e.target.value) }));
$('micDevice').addEventListener('change', (e) => saveSettings({ micDeviceId: e.target.value }));
$('folder').addEventListener('change', (e) => saveSettings({ folder: e.target.value.trim() }));

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'STATE') { state = msg.state; render(); }
  if (msg.type === 'LEVEL') {
    $('lvlTab').style.transform = `scaleX(${msg.tab || 0})`;
    $('lvlMic').style.transform = `scaleX(${msg.mic || 0})`;
  }
});

init();

// Donación (PayPal.me con monto elegido)
(() => {
  const amount = document.getElementById('donateAmount');
  const btn = document.getElementById('donateBtn');
  if (!amount || !btn) return;
  const update = () => { btn.href = `https://www.paypal.com/paypalme/soydanielamoros/${amount.value}USD`; };
  amount.addEventListener('change', update);
  update();
})();
