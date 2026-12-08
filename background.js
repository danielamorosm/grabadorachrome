/* Service worker: orquesta la grabación. El audio vive en el offscreen document. */
importScripts('lib/i18n.js', 'lib/common.js');

const OFFSCREEN_URL = 'offscreen.html';
const IDLE = { status: 'idle' };

// ---------- estado ----------
// Llamadas en el navegador donde se sigue el botón de micrófono (debe coincidir con manifest.json)
const CALL_URL = /^https:\/\/([a-z0-9-]+\.)*(meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|teams\.cloud\.microsoft|zoom\.us)\//i;

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return Object.assign({}, GRAB_DEFAULTS, settings || {});
}

async function getState() {
  const { state } = await chrome.storage.session.get('state');
  return state || { ...IDLE };
}

async function setState(next) {
  await chrome.storage.session.set({ state: next });
  updateBadge(next);
  broadcast({ type: 'STATE', state: next });
  return next;
}

async function patchState(patch) {
  return setState(Object.assign(await getState(), patch));
}

function updateBadge(state) {
  if (state.status === 'recording') {
    chrome.action.setBadgeText({ text: 'REC' });
    chrome.action.setBadgeBackgroundColor({ color: '#ef4444' });
  } else if (state.status === 'paused') {
    chrome.action.setBadgeText({ text: 'II' });
    chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
  } else if (state.status === 'stopping' || state.exporting) {
    chrome.action.setBadgeText({ text: '…' });
    chrome.action.setBadgeBackgroundColor({ color: '#6366f1' });
  } else {
    chrome.action.setBadgeText({ text: '' });
  }
}

function toTab(tabId, msg) {
  if (tabId == null) return Promise.resolve(null);
  return chrome.tabs.sendMessage(tabId, msg).catch(() => null);
}

async function broadcast(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {}); // popup / biblioteca
  const st = await getState();
  const tabs = new Set([st.tabId, st.widgetTabId].filter((t) => t != null));
  tabs.forEach((t) => toTab(t, msg));
}

// ---------- offscreen ----------
let creatingOffscreen = null;
async function hasOffscreen() {
  const ctxs = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
  });
  return ctxs.length > 0;
}

async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ['USER_MEDIA', 'BLOBS'],
      justification: 'Grabar el audio de la pestaña y el micrófono en segundo plano y generar el archivo MP3/WAV.',
    }).finally(() => { creatingOffscreen = null; });
  }
  await creatingOffscreen;
}

async function closeOffscreenIfIdle() {
  const st = await getState();
  const { pendingDownloads = {} } = await chrome.storage.session.get('pendingDownloads');
  if (st.status !== 'idle' || st.exporting || Object.keys(pendingDownloads).length) return;
  if (await hasOffscreen()) await chrome.offscreen.closeDocument().catch(() => {});
}

function toOffscreen(msg) {
  // El offscreen no tiene chrome.i18n: le mandamos los textos que puede necesitar.
  const texts = {};
  for (const k of ['recFallback', 'err_encoder', 'err_recNotFound', 'err_busyOffscreen', 'err_txAborted', 'err_noSession']) texts[k] = _t(k);
  return chrome.runtime.sendMessage(Object.assign({ target: 'offscreen', texts }, msg));
}

// ---------- widget ----------
async function injectWidget(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content/widget.js'] });
    return true;
  } catch (e) {
    console.warn('No se pudo inyectar el widget', e.message);
    return false;
  }
}

function isRestrictedUrl(url = '') {
  return /^(chrome|edge|about|chrome-extension|devtools|view-source):/i.test(url) ||
    /chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons/i.test(url);
}

function titleFor(tab) {
  const url = tab.url || '';
  const m = url.match(/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})/i);
  if (m) return `Meet ${m[1]}`;
  return (tab.title || _t('recFallback')).replace(/^Meet\s*[-–]\s*/i, 'Meet ');
}

// ---------- acciones ----------
async function startRecording(tab) {
  let st = await getState();
  if (st.status !== 'idle' && !(await hasOffscreen())) {
    // Estado huérfano (p. ej. el offscreen se cerró inesperadamente): lo limpiamos
    st = await setState({ ...IDLE });
  }
  if (st.status !== 'idle') return { ok: false, error: _t('err_busy') };
  if (!tab || tab.id == null) return { ok: false, error: _t('err_noTab') };
  if (isRestrictedUrl(tab.url)) return { ok: false, error: _t('err_restricted') };

  let streamId;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  } catch (e) {
    return { ok: false, error: _t('err_capture', e.message) };
  }

  const settings = await getSettings();
  const recId = crypto.randomUUID();
  await setState({ status: 'starting', tabId: tab.id, recId });
  await ensureOffscreen();

  let res;
  try {
    res = await toOffscreen({ type: 'start', streamId, recId, title: titleFor(tab), url: tab.url, settings });
  } catch (e) {
    res = { ok: false, error: e.message };
  }
  if (!res || !res.ok) {
    await setState({ ...IDLE });
    await closeOffscreenIfIdle();
    return { ok: false, error: (res && res.error) || _t('err_start') };
  }

  const state = await setState({
    status: 'recording',
    tabId: tab.id,
    widgetTabId: tab.id,
    tabTitle: titleFor(tab),
    recId,
    startedAt: res.startedAt,
    pausedAt: null,
    pausedTotal: 0,
    micMuted: false,
    micOk: res.micOk,
    micError: res.micError || null,
    includeMic: settings.includeMic,
    sampleRate: res.sampleRate,
  });
  await injectWidget(tab.id);
  // Por si la pestaña de la llamada se abrió antes de instalar/recargar la extensión
  if (/^https:\/\/meet\.google\.com\//.test(tab.url || '')) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content/meet-detector.js'] }).catch(() => {});
  }
  if (CALL_URL.test(tab.url || '')) {
    chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['content/mic-sync.js'] }).catch(() => {});
  }

  if (settings.includeMic && !res.micOk) {
    // Grabando solo la pestaña: avisamos y abrimos la página para conceder el micrófono
    toTab(tab.id, { type: 'TOAST', text: _t('toast_noMic') });
    if (res.micError === 'NotAllowedError') chrome.tabs.create({ url: 'onboarding.html?from=rec', active: false });
  }
  return { ok: true, state };
}

async function stopRecording(reason = 'user') {
  const st = await getState();
  if (st.status !== 'recording' && st.status !== 'paused') return { ok: false, error: _t('err_noActive') };
  await patchState({ status: 'stopping', stopReason: reason });
  try {
    await toOffscreen({ type: 'stop', reason });
  } catch (e) {
    // El offscreen murió: tratamos lo guardado como grabación terminada
    await onRecordingStopped({ recId: st.recId, reason: 'error' });
  }
  return { ok: true };
}

async function onRecordingStopped({ recId, reason }) {
  const st = await getState();
  if (st.recId !== recId || st.status === 'idle') return;
  const settings = await getSettings();
  const tabId = st.tabId;
  let tabAlive = false;
  if (tabId != null) tabAlive = !!(await chrome.tabs.get(tabId).catch(() => null));

  const endAt = st.status === 'paused' && st.pausedAt ? st.pausedAt : Date.now();
  const duration = st.startedAt ? (endAt - st.startedAt - (st.pausedTotal || 0)) / 1000 : 0;
  const ask = settings.format === 'ask' ? { recId, reason, duration } : null;
  await setState({ status: 'idle', lastRecId: recId, widgetTabId: tabAlive ? tabId : null, pendingAsk: ask });

  if (ask) {
    await closeOffscreenIfIdle();
    if (tabAlive) {
      await injectWidget(tabId);
      await toTab(tabId, { type: 'ASK_FORMAT', ...ask });
    } else {
      chrome.tabs.create({ url: `recordings.html?ask=${encodeURIComponent(recId)}` });
    }
  } else {
    exportRecording(recId, settings.format);
  }
}

async function exportRecording(recId, format) {
  const settings = await getSettings();
  await patchState({ exporting: { recId, format, pct: 0 } });
  try {
    await ensureOffscreen();
    const res = await toOffscreen({ type: 'export', recId, format, kbps: settings.mp3Kbps });
    if (!res || !res.ok) throw new Error((res && res.error) || _t('err_fileFailed'));
    const folder = (settings.folder || '').replace(/[\\:*?"<>|]/g, '').replace(/^\/+|\/+$/g, '').trim();
    const filename = `${folder ? folder + '/' : ''}${res.baseName}.${format}`;
    const downloadId = await chrome.downloads.download({
      url: res.url, filename, saveAs: !!settings.saveAs, conflictAction: 'uniquify',
    });
    const { pendingDownloads = {} } = await chrome.storage.session.get('pendingDownloads');
    pendingDownloads[downloadId] = res.url;
    await chrome.storage.session.set({ pendingDownloads });
    await patchState({ exporting: null });
    broadcast({ type: 'EXPORT_DONE', recId, format, filename: filename.split('/').pop(), size: res.size, downloadId });
    return { ok: true };
  } catch (e) {
    await patchState({ exporting: null });
    broadcast({ type: 'EXPORT_ERROR', recId, error: e.message });
    await closeOffscreenIfIdle();
    return { ok: false, error: e.message };
  }
}

async function setPaused(paused) {
  const st = await getState();
  if (st.status !== 'recording' && st.status !== 'paused') return { ok: false };
  if (paused === (st.status === 'paused')) return { ok: true };
  await toOffscreen({ type: 'pause', value: paused });
  if (paused) await patchState({ status: 'paused', pausedAt: Date.now() });
  else await patchState({ status: 'recording', pausedTotal: (st.pausedTotal || 0) + (Date.now() - (st.pausedAt || Date.now())), pausedAt: null });
  return { ok: true };
}

async function setMicMuted(muted) {
  const st = await getState();
  if (st.status !== 'recording' && st.status !== 'paused') return { ok: false };
  await toOffscreen({ type: 'mic', muted });
  await patchState({ micMuted: muted });
  return { ok: true };
}

// ---------- mensajes ----------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target === 'offscreen') return; // no es para nosotros

  const fromTabId = sender.tab && sender.tab.id;
  const run = async () => {
    switch (msg.type) {
      case 'GET_STATE': return { state: await getState(), settings: await getSettings(), tabId: fromTabId };
      case 'START': {
        const tab = msg.tabId != null ? await chrome.tabs.get(msg.tabId) : sender.tab;
        return startRecording(tab);
      }
      case 'STOP': return stopRecording('user');
      case 'PAUSE': return setPaused(true);
      case 'RESUME': return setPaused(false);
      case 'MIC': return setMicMuted(!!msg.muted);
      case 'EXPORT': {
        const st = await getState();
        if (st.exporting) return { ok: false, error: _t('err_exportBusy') };
        await patchState({ pendingAsk: null });
        exportRecording(msg.recId, msg.format);
        return { ok: true };
      }
      case 'DISMISS_WIDGET': await patchState({ widgetTabId: null, pendingAsk: null }); return { ok: true };
      case 'SHOW_DOWNLOAD':
        if (msg.downloadId != null) chrome.downloads.show(msg.downloadId);
        else chrome.downloads.showDefaultFolder();
        return { ok: true };
      case 'OPEN_LIBRARY':
        await chrome.tabs.create({ url: 'recordings.html' + (msg.ask ? `?ask=${encodeURIComponent(msg.ask)}` : msg.prompt ? `?prompt=${encodeURIComponent(msg.prompt)}` : '') });
        return { ok: true };
      case 'OPEN_ONBOARDING': await chrome.tabs.create({ url: 'onboarding.html' }); return { ok: true };
      case 'FOCUS_TAB': {
        const st = await getState();
        if (st.tabId == null) return { ok: false };
        const tab = await chrome.tabs.update(st.tabId, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
        return { ok: true };
      }
      case 'MEET_PARTICIPANTS': {
        const st = await getState();
        if (fromTabId === st.tabId && (st.status === 'recording' || st.status === 'paused')) {
          await toOffscreen({ type: 'participants', names: msg.names }).catch(() => {});
        }
        return { ok: true };
      }
      case 'MEET_ACTIVITY': {
        const st = await getState();
        if (fromTabId === st.tabId && (st.status === 'recording' || st.status === 'paused')) {
          await toOffscreen({ type: 'meet', speaking: msg.speaking, captions: msg.captions }).catch(() => {});
        }
        return null;
      }
      case 'CALL_MIC': {
        // Micrófono silenciado/activado en Meet, Teams o Zoom (content/mic-sync.js).
        // Solo llegan cambios: el botón del widget sigue funcionando por su cuenta.
        const st = await getState();
        const settings = await getSettings();
        if (settings.syncCallMic && fromTabId === st.tabId && st.includeMic && st.micOk &&
            (st.status === 'recording' || st.status === 'paused') && !!st.micMuted !== !!msg.muted) {
          return setMicMuted(!!msg.muted);
        }
        return { ok: false };
      }
      case 'MEET_ENDED': {
        const st = await getState();
        const settings = await getSettings();
        if (settings.autoStopMeet && fromTabId === st.tabId && (st.status === 'recording' || st.status === 'paused')) {
          return stopRecording('meet-ended');
        }
        return { ok: false };
      }
      // ---- desde el offscreen ----
      case 'LEVEL': {
        const st = await getState();
        toTab(st.tabId, msg);
        return null;
      }
      case 'RECORDING_STOPPED': await onRecordingStopped(msg); return { ok: true };
      case 'EXPORT_PROGRESS': {
        const st = await getState();
        if (st.exporting) await patchState({ exporting: { ...st.exporting, pct: msg.pct } });
        return null;
      }
      default: return undefined;
    }
  };

  run().then((r) => { if (r !== undefined) sendResponse(r); }).catch((e) => sendResponse({ ok: false, error: e.message }));
  return true;
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'toggle-recording') return;
  const st = await getState();
  if (st.status === 'idle') {
    const t = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    const res = await startRecording(t);
    if (!res.ok && t) toTab(t.id, { type: 'TOAST', text: res.error });
  } else if (st.status === 'recording' || st.status === 'paused') {
    stopRecording('user');
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const st = await getState();
  if (st.tabId === tabId && (st.status === 'recording' || st.status === 'paused')) stopRecording('tab-closed');
  if (st.widgetTabId === tabId) patchState({ widgetTabId: null });
});

chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== 'complete') return;
  const st = await getState();
  const active = st.status === 'recording' || st.status === 'paused';
  if ((active && st.tabId === tabId) || st.widgetTabId === tabId) injectWidget(tabId);
});

chrome.downloads.onChanged.addListener(async (delta) => {
  if (!delta.state || delta.state.current === 'in_progress') return;
  const { pendingDownloads = {} } = await chrome.storage.session.get('pendingDownloads');
  const url = pendingDownloads[delta.id];
  if (!url) return;
  delete pendingDownloads[delta.id];
  await chrome.storage.session.set({ pendingDownloads });
  try { await toOffscreen({ type: 'revoke', url }); } catch (_) {}
  closeOffscreenIfIdle();
});

chrome.runtime.onInstalled.addListener(async (details) => {
  const { settings, settingsVersion = 1 } = await chrome.storage.local.get(['settings', 'settingsVersion']);
  const merged = Object.assign({}, GRAB_DEFAULTS, settings || {});
  // v1.1: MP3 pasa a ser el formato por defecto
  if (settingsVersion < 2 && merged.format === 'ask') merged.format = 'mp3';
  await chrome.storage.local.set({ settings: merged, settingsVersion: 2 });
  if (details.reason === 'install') chrome.tabs.create({ url: 'onboarding.html' });
});

chrome.runtime.onStartup.addListener(async () => {
  // Tras reiniciar el navegador no hay grabación viva
  await setState({ ...IDLE });
});

// Restaurar el badge cuando el SW despierta
getState().then(updateBadge);
