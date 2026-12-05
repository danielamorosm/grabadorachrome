const $ = (id) => document.getElementById(id);
const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const params = new URLSearchParams(location.search);
let askId = params.get('ask');
let liveRecId = null;
let busy = new Set();

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return Object.assign({}, GRAB_DEFAULTS, settings || {});
}

function fmtDate(ts) {
  return new Date(ts).toLocaleString('es', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

async function render() {
  const res = await chrome.runtime.sendMessage({ type: 'GET_STATE' }).catch(() => null);
  const st = res && res.state;
  liveRecId = st && ['recording', 'paused', 'starting', 'stopping'].includes(st.status) ? st.recId : null;

  const recs = await GrabadoraDB.listRecordings();
  $('empty').classList.toggle('hidden', recs.length > 0);
  const list = $('list');
  list.innerHTML = recs.map((r) => {
    const dur = r.sampleRate ? r.samples / r.sampleRate : 0;
    const live = r.id === liveRecId;
    const badge = live ? '<span class="badge live">Grabando ahora</span>'
      : r.status === 'interrupted' ? '<span class="badge" title="El navegador se cerró durante la grabación; se recuperó lo guardado">Recuperada</span>' : '';
    const dis = live || busy.has(r.id) ? 'disabled' : '';
    const hasT = !!(r.ai && r.ai.transcript);
    const hasS = hasT && r.ai.results && Object.keys(r.ai.results).some((k) => k !== 'transcript');
    const ld = live ? 'disabled' : '';
    const people = r.participants && r.participants.length ? r.participants : null;
    return `
      <article class="item ${r.id === askId ? 'highlight' : ''}" data-id="${esc(r.id)}">
        <div class="top">
          <textarea class="name" rows="1" spellcheck="false" aria-label="Nombre de la grabación" ${ld}>${esc(r.title)}</textarea>
          <button class="btn sm icon ghost danger" data-act="del" title="Eliminar" aria-label="Eliminar" ${ld}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg></button>
        </div>
        <div class="meta">
          <span>${fmtDate(r.startedAt)}</span>
          <span>${fmtDuration(dur)}</span>
          ${people ? `<span title="${esc(people.join(', '))}">${people.length} participante${people.length === 1 ? '' : 's'}</span>` : ''}
          <span class="dim">${r.sampleRate === 16000 ? 'Voz 16 kHz' : (r.sampleRate / 1000).toFixed(1) + ' kHz'} · ≈ ${fmtBytes(r.samples * 2)}</span>
          ${r.source === 'upload' ? '<span class="badge ok" title="Audio cargado desde tu computadora">Cargado</span>' : ''}
          ${hasT ? '<span class="badge ok" title="Ya tiene transcripción guardada">Transcrita</span>' : ''}
          ${hasS ? '<span class="badge ok" title="Ya tiene resumen guardado">Resumida</span>' : ''}
          ${badge}
        </div>
        <div class="actions">
          <button class="btn sm" data-act="play" title="Escuchar" ${dis}><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l11-6.5a1 1 0 0 0 0-1.72l-11-6.5A1 1 0 0 0 8 5.5z"/></svg>Escuchar</button>
          <span class="sep"></span>
          <button class="btn sm ${hasT ? '' : 'go'}" data-act="ai" title="${hasT ? 'Ver, escuchar y regenerar la transcripción' : 'Transcribir con tu clave de Gemini o ChatGPT'}" ${ld}><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l1.9 5.6 5.6 1.9-5.6 1.9L12 17l-1.9-5.6-5.6-1.9 5.6-1.9zM19 15l.9 2.1 2.1.9-2.1.9L19 21l-.9-2.1-2.1-.9 2.1-.9z"/></svg>${hasT ? 'Transcripción' : 'Transcribir con IA'}</button>
          ${hasT ? `<button class="btn sm go" data-act="sum" title="Resumen, pendientes o minuta a partir de la transcripción (no vuelve a cobrar el audio)" ${ld}><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l1.9 5.6 5.6 1.9-5.6 1.9L12 17l-1.9-5.6-5.6-1.9 5.6-1.9zM19 15l.9 2.1 2.1.9-2.1.9L19 21l-.9-2.1-2.1-.9 2.1-.9z"/></svg>${hasS ? 'Resumen' : 'Generar resumen'}</button>` : ''}
          <span class="grow"></span>
          <button class="btn sm ghost" data-act="prompt" title="Copiar un prompt para pegarlo en ChatGPT, Gemini o Claude" ${ld}>Solo prompt</button>
          <details class="menu">
            <summary class="btn sm" ${dis ? 'aria-disabled="true"' : ''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14"/></svg>Descargar<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6"/></svg></summary>
            <div class="pop">
              <button data-act="dl" data-fmt="mp3" ${dis}>Audio MP3 <small>más ligero</small></button>
              <button data-act="dl" data-fmt="wav" ${dis}>Audio WAV <small>sin compresión</small></button>
              ${hasT ? '<button data-act="tmd">Transcripción .md</button>' : ''}
            </div>
          </details>
        </div>
      </article>`;
  }).join('');

  try {
    const est = await navigator.storage.estimate();
    $('usage').textContent = `${recs.length} grabación${recs.length === 1 ? '' : 'es'} · ${fmtBytes(est.usage || 0)} usados`;
  } catch (_) {}
}

function progressEl(item) {
  let p = item.querySelector('.prog');
  if (!p) {
    p = document.createElement('div');
    p.className = 'bar prog';
    p.innerHTML = '<div style="background:linear-gradient(90deg,#818cf8,#a78bfa)"></div>';
    item.append(p);
  }
  return p.firstElementChild;
}

async function download(id, format, item) {
  if (busy.has(id)) return;
  busy.add(id);
  item && item.querySelectorAll('[data-act="dl"],[data-act="play"]').forEach((b) => { b.disabled = true; });
  const bar = item ? progressEl(item) : null;
  try {
    const settings = await getSettings();
    const { blob, rec } = await exportRecordingBlob(id, format, settings.mp3Kbps, (pct) => { if (bar) bar.style.transform = `scaleX(${pct / 100})`; });
    const url = URL.createObjectURL(blob);
    const folder = (settings.folder || '').replace(/[\\:*?"<>|]/g, '').replace(/^\/+|\/+$/g, '').trim();
    await chrome.downloads.download({
      url, filename: `${folder ? folder + '/' : ''}${buildBaseName(rec)}.${format}`, saveAs: !!settings.saveAs, conflictAction: 'uniquify',
    });
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) {
    alertInline(item, 'No se pudo exportar: ' + e.message);
  } finally {
    busy.delete(id);
    render();
  }
}

function alertInline(item, text) {
  if (!item) return;
  const p = document.createElement('div');
  p.className = 'prog';
  p.style.cssText = 'color:#fca5a5;font-size:13px';
  p.textContent = text;
  item.append(p);
}

async function play(id, item) {
  const old = item.querySelector('audio');
  if (old) { old.remove(); return; }
  const bar = progressEl(item);
  try {
    const { blob } = await exportRecordingBlob(id, 'wav', 0, (pct) => { bar.style.transform = `scaleX(${pct / 100})`; });
    bar.parentElement.remove();
    const a = document.createElement('audio');
    a.className = 'player';
    a.controls = true;
    a.src = URL.createObjectURL(blob);
    a.addEventListener('emptied', () => URL.revokeObjectURL(a.src), { once: true });
    item.append(a);
    a.play().catch(() => {});
  } catch (e) {
    bar.parentElement.remove();
    alertInline(item, 'No se pudo reproducir: ' + e.message);
  }
}

$('list').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const item = b.closest('.item');
  const id = item.dataset.id;
  const menu = b.closest('details.menu');
  if (menu) menu.open = false;
  if (b.dataset.act === 'dl') download(id, b.dataset.fmt, item);
  if (b.dataset.act === 'play') play(id, item);
  if (b.dataset.act === 'prompt') openPrompt(id);
  if (b.dataset.act === 'ai') openAI(id);
  if (b.dataset.act === 'sum') openAI(id, 'summary');
  if (b.dataset.act === 'tmd') {
    const rec = await GrabadoraDB.getRecording(id);
    if (rec && rec.ai && rec.ai.transcript) saveTextFile(`${buildBaseName(rec)} - transcripcion.md`, transcriptMarkdown(rec));
  }
  if (b.dataset.act === 'del') {
    if (b.dataset.confirm) {
      await GrabadoraDB.deleteRecording(id);
      render();
    } else {
      b.dataset.confirm = '1';
      b.classList.remove('icon');
      b.textContent = '¿Eliminar?';
      setTimeout(() => { if (b.isConnected) render(); }, 3500);
    }
  }
});

$('list').addEventListener('change', async (e) => {
  if (!e.target.classList.contains('name')) return;
  const id = e.target.closest('.item').dataset.id;
  const title = e.target.value.trim() || 'Grabación';
  await GrabadoraDB.updateRecording(id, { title });
});
$('list').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.classList.contains('name')) { e.preventDefault(); e.target.blur(); }
});
// Cierra el menú Descargar al hacer clic fuera o abrir otro.
document.addEventListener('click', (e) => {
  document.querySelectorAll('details.menu[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false; });
});

// ---------- diálogo de formato ----------
async function openAsk(id) {
  const rec = await GrabadoraDB.getRecording(id);
  if (!rec) return;
  const dur = rec.sampleRate ? rec.samples / rec.sampleRate : 0;
  $('askText').textContent = `“${rec.title}” · ${fmtDuration(dur)}. ¿En qué formato la quieres descargar?`;
  $('askDialog').showModal();
}

document.querySelectorAll('.choice').forEach((c) => c.addEventListener('click', async () => {
  const fmt = c.dataset.fmt;
  if ($('remember').checked) {
    const s = await getSettings();
    await chrome.storage.local.set({ settings: Object.assign(s, { format: fmt }) });
  }
  $('askDialog').close();
  chrome.runtime.sendMessage({ type: 'DISMISS_WIDGET' }).catch(() => {});
  const id = askId;
  askId = null;
  const item = document.querySelector(`.item[data-id="${CSS.escape(id)}"]`);
  download(id, fmt, item);
}));
$('askLater').addEventListener('click', () => {
  $('askDialog').close();
  chrome.runtime.sendMessage({ type: 'DISMISS_WIDGET' }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'STATE') {
    const wasLive = liveRecId;
    const nowLive = ['recording', 'paused', 'starting', 'stopping'].includes(msg.state.status) ? msg.state.recId : null;
    if (wasLive !== nowLive && !busy.size) render();
  }
});

// ---------- prompt para IA ----------
let promptRec = null;

PROMPT_PURPOSES.forEach((p) => {
  const o = document.createElement('option');
  o.value = p.id;
  o.textContent = p.label;
  $('pPurpose').append(o);
});

function promptOpts() {
  return {
    purpose: $('pPurpose').value,
    userName: $('pName').value,
    participants: $('pPeople').value.split(','),
    context: $('pContext').value,
    includeTranscript: $('pTranscript').checked,
    includeCaptions: $('pCaptions').checked,
  };
}

function refreshPrompt() {
  if (!promptRec) return;
  const p = PROMPT_PURPOSES.find((x) => x.id === $('pPurpose').value);
  $('pHint').textContent = p ? p.hint : '';
  $('pTranscriptRow').classList.toggle('hidden', $('pPurpose').value === 'transcript');
  $('promptText').value = buildAIPrompt(promptRec, promptOpts());
}

async function openPrompt(id) {
  promptRec = await GrabadoraDB.getRecording(id);
  if (!promptRec) return;
  const s = await getSettings();
  $('pPurpose').value = s.promptPurpose || 'summary';
  $('pName').value = s.userName || '';
  $('pPeople').value = (promptRec.participants || []).join(', ');
  $('pContext').value = promptRec.context || '';
  $('pTranscript').checked = false;
  const v = promptRec.voice || [];
  const t = promptRec.talk || {};
  const tot = (t.me || 0) + (t.others || 0);
  const caps = cleanCaptions(promptRec.captions);
  const st = promptRec.speakerTalk || {};
  const names = Object.keys(st);
  const parts = [];
  if (names.length) parts.push(`Meet identificó hablando a: ${names.join(', ')}`);
  if (caps.length) parts.push(`${caps.length} líneas de subtítulos con nombre`);
  if (v.length) parts.push(`${v.length} turnos tú/otros · tú ~${tot ? Math.round((t.me / tot) * 100) : 0}% del tiempo`);
  $('pSpeakers').textContent = parts.length
    ? parts.join(' · ') + '.'
    : 'Esta grabación no tiene datos de quién habla (versión anterior o sin micrófono). La IA distinguirá las voces por sí sola.';
  $('pCaptionsRow').classList.toggle('hidden', !caps.length);
  $('pCaptionsLabel').textContent = `Incluir subtítulos de Meet (${caps.length} líneas)`;
  $('pCaptions').checked = true;
  $('pTxt').classList.toggle('hidden', !caps.length);
  $('pStatus').textContent = 'Sube el MP3 a la IA y pega el prompt en el mismo mensaje.';
  refreshPrompt();
  $('promptDialog').showModal();
}

async function patchSettings(patch) {
  const s = await getSettings();
  await chrome.storage.local.set({ settings: Object.assign(s, patch) });
}

$('pTxt').addEventListener('click', async () => {
  if (!promptRec) return;
  const s = await getSettings();
  const blob = new Blob([`${promptRec.title}\n${new Date(promptRec.startedAt).toLocaleString('es')}\n\n${captionsToText(promptRec)}\n`], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const folder = (s.folder || '').replace(/[\\:*?"<>|]/g, '').replace(/^\/+|\/+$/g, '').trim();
  await chrome.downloads.download({ url, filename: `${folder ? folder + '/' : ''}${buildBaseName(promptRec)} subtitulos.txt`, conflictAction: 'uniquify' });
  setTimeout(() => URL.revokeObjectURL(url), 60000);
});

['pPurpose', 'pTranscript', 'pCaptions'].forEach((id) => $(id).addEventListener('change', refreshPrompt));
['pName', 'pPeople', 'pContext'].forEach((id) => $(id).addEventListener('input', refreshPrompt));
$('pPurpose').addEventListener('change', () => patchSettings({ promptPurpose: $('pPurpose').value }));
$('pName').addEventListener('change', () => patchSettings({ userName: $('pName').value.trim() }));
$('pPeople').addEventListener('change', async () => {
  const participants = $('pPeople').value.split(',').map((x) => x.trim()).filter(Boolean);
  promptRec.participants = participants;
  await GrabadoraDB.updateRecording(promptRec.id, { participants });
  render();
});
$('pContext').addEventListener('change', async () => {
  promptRec.context = $('pContext').value.trim();
  await GrabadoraDB.updateRecording(promptRec.id, { context: promptRec.context });
});

$('pCopy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('promptText').value);
  } catch (_) {
    $('promptText').select();
    document.execCommand('copy');
  }
  $('pCopy').textContent = '¡Copiado!';
  $('pStatus').textContent = 'Listo. Abre tu IA, adjunta el MP3 y pega con Ctrl+V.';
  setTimeout(() => { $('pCopy').textContent = 'Copiar prompt'; }, 2000);
});
$('pDownload').addEventListener('click', () => {
  if (!promptRec) return;
  const item = document.querySelector(`.item[data-id="${CSS.escape(promptRec.id)}"]`);
  download(promptRec.id, 'mp3', item);
  $('pStatus').textContent = 'Descargando MP3…';
});
$('pClose').addEventListener('click', () => $('promptDialog').close());

// ---------- cargar un audio existente ----------
// Se decodifica en el navegador, se pasa a voz mono 16 kHz y se guarda igual que una grabación,
// así funcionan escuchar, MP3/WAV, Resumir con IA y Solo prompt sin cambios.
const IMPORT_RATE = 16000;
const IMPORT_MAX_BYTES = 600 * 1024 * 1024;

function importStatusEl() {
  let el = $('importStatus');
  if (!el) {
    el = document.createElement('div');
    el.id = 'importStatus';
    el.className = 'item importing';
    el.style.marginTop = '24px';
    $('list').before(el);
  }
  return el;
}

async function importFile(file) {
  const el = importStatusEl();
  const title = file.name.replace(/\.[^.]+$/, '') || 'Audio cargado';
  el.innerHTML = `<div style="min-width:0"><b>Cargando “${esc(title)}”…</b><div class="meta"><span class="ist">Leyendo el archivo</span></div><div class="bar"><div style="background:linear-gradient(90deg,#818cf8,#a78bfa);transform:scaleX(.05)"></div></div></div>`;
  const st = el.querySelector('.ist');
  const bar = el.querySelector('.bar > div');
  const setBar = (f) => { bar.style.transform = `scaleX(${Math.max(0.05, Math.min(1, f))})`; };
  if (file.size > IMPORT_MAX_BYTES) throw new Error(`el archivo pesa ${fmtBytes(file.size)}; el máximo es ${fmtBytes(IMPORT_MAX_BYTES)}.`);

  const raw = await file.arrayBuffer();
  st.textContent = 'Decodificando el audio (puede tardar en archivos largos)';
  setBar(0.15);
  let audio;
  try {
    // Un contexto a 16 kHz hace que Chrome entregue el audio ya remuestreado.
    audio = await new OfflineAudioContext(1, 1, IMPORT_RATE).decodeAudioData(raw);
  } catch (_) {
    throw new Error('Chrome no pudo leer este archivo. Prueba con MP3, M4A, WAV, OGG, WebM o MP4.');
  }
  const total = audio.length;
  if (!total) throw new Error('el archivo no tiene audio.');

  const id = crypto.randomUUID();
  const now = Date.now();
  await GrabadoraDB.putRecording({
    id, title, url: '', startedAt: now, endedAt: now, sampleRate: IMPORT_RATE,
    samples: 0, chunks: 0, status: 'importing', source: 'upload', fileName: file.name,
  });
  try {
    const chs = [];
    for (let c = 0; c < audio.numberOfChannels; c++) chs.push(audio.getChannelData(c));
    const n = chs.length;
    const CHUNK = IMPORT_RATE * 5;
    let seq = 0;
    for (let off = 0; off < total; off += CHUNK) {
      const len = Math.min(CHUNK, total - off);
      const out = new Int16Array(len);
      for (let i = 0; i < len; i++) {
        let v = 0;
        for (let c = 0; c < n; c++) v += chs[c][off + i];
        v /= n;
        out[i] = v < -1 ? -32768 : v > 1 ? 32767 : Math.round(v * 32767);
      }
      await GrabadoraDB.addChunk(id, seq++, out.buffer);
      if (seq % 24 === 0) {
        setBar(0.2 + 0.8 * (off + len) / total);
        st.textContent = `Guardando ${fmtDuration((off + len) / IMPORT_RATE)} de ${fmtDuration(total / IMPORT_RATE)}`;
      }
    }
    await GrabadoraDB.updateRecording(id, { samples: total, chunks: seq, status: 'complete' });
  } catch (e) {
    await GrabadoraDB.deleteRecording(id).catch(() => {});
    throw e;
  }
  return id;
}

let importing = Promise.resolve();
function importFiles(files) {
  const list = [...files].filter((f) => /^(audio|video)\//.test(f.type) || /\.(mp3|m4a|wav|ogg|oga|opus|webm|mp4|aac|flac)$/i.test(f.name));
  if (!list.length) return;
  importing = importing.then(async () => {
    for (const f of list) {
      try {
        const id = await importFile(f);
        $('importStatus') && $('importStatus').remove();
        askId = id;
        await render();
        askId = null;
      } catch (e) {
        const el = importStatusEl();
        el.innerHTML = `<div style="color:#fca5a5;font-size:13px">No se pudo cargar “${esc(f.name)}”: ${esc(e.message)}</div><button class="btn sm" data-close>Cerrar</button>`;
        el.querySelector('[data-close]').onclick = () => el.remove();
      }
    }
  });
}

$('uploadBtn').addEventListener('click', () => $('uploadInput').click());
$('uploadEmpty').addEventListener('click', () => $('uploadInput').click());
$('uploadInput').addEventListener('change', (e) => { importFiles(e.target.files); e.target.value = ''; });

let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer && e.dataTransfer.types || [])].includes('Files');
document.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; dragDepth++; document.body.classList.add('dragging'); });
document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
document.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
document.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  importFiles(e.dataTransfer.files);
});

// Si se cerró la página a media carga, quita lo que quedó a medias.
GrabadoraDB.listRecordings()
  .then((recs) => Promise.all(recs.filter((r) => r.status === 'importing').map((r) => GrabadoraDB.deleteRecording(r.id))))
  .catch(() => {})
  .then(render)
  .then(() => {
  if (askId) openAsk(askId);
  const pid = params.get('prompt');
  if (pid) openPrompt(pid);
});
