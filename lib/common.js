/* Utilidades compartidas por páginas de la extensión y el offscreen document. */
const GRAB_DEFAULTS = {
  format: 'mp3',          // 'ask' | 'mp3' | 'wav'
  quality: 'voice',       // 'voice' (16 kHz) | 'high' (44.1 kHz)
  mp3Kbps: 64,
  widgetMode: 'full',     // 'full' | 'mini' | 'hidden'
  autoStopMeet: true,
  syncCallMic: true,      // silenciarte en Meet, Teams o Zoom también te silencia en la grabación
  includeMic: true,
  micDeviceId: 'default',
  folder: HAS_I18N ? _t('defaultFolder') : 'Grabaciones',
  saveAs: false,
};

const QUALITY_RATES = { voice: 16000, high: 44100 };

function fmtDuration(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}

function fmtBytes(b) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
}

function buildBaseName(rec) {
  const d = new Date(rec.startedAt);
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}`;
  const clean = String(rec.title || _t('recFallback'))
    .replace(/[\\/:*?"<>|\u0000-\u001f~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, '');
  return `${clean || _t('recFallback')} ${stamp}`;
}

/** Exporta una grabación con el worker. Devuelve { blob, rec }.
 *  range opcional: { start, end } en muestras, para exportar solo un tramo. */
function exportRecordingBlob(recId, format, kbps, onProgress, range) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('encoder-worker.js');
    const jobId = Math.random().toString(36).slice(2);
    worker.onmessage = async (e) => {
      const m = e.data;
      if (m.jobId !== jobId) return;
      if (m.type === 'progress') onProgress && onProgress(m.pct);
      if (m.type === 'done') {
        worker.terminate();
        const rec = await GrabadoraDB.getRecording(recId);
        resolve({ blob: m.blob, rec });
      }
      if (m.type === 'error') { worker.terminate(); reject(new Error(m.error)); }
    };
    worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || _t('err_encoder'))); };
    worker.postMessage(Object.assign({ jobId, recId, format, kbps, errNotFound: _t('err_recNotFound') }, range || {}));
  });
}
