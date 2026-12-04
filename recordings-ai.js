/* Biblioteca: transcribir y resumir con la clave de API del usuario (Gemini, ChatGPT o Claude).
 * Usa globals de recordings.js ($, esc, getSettings, patchSettings, render) y de lib/*. */

const SEG_SECONDS = 600; // OpenAI: el audio se manda en partes de 10 min (límite de 25 MB por archivo)
let aiRec = null;
let aiCtrl = null;
let aiTab = 'result';

// ---------- utilidades ----------
async function aiModels() {
  const s = await getSettings();
  const m = s.aiModels || {};
  return {
    gemini: m.gemini || AI_PROVIDERS.gemini.defaultModel,
    openai: m.openai || AI_PROVIDERS.openai.defaultModel,
    openaiTranscribe: m.openaiTranscribe || AI_PROVIDERS.openai.defaultTranscribeModel,
    claude: m.claude || AI_PROVIDERS.claude.defaultModel,
  };
}

/** Pide el PIN si la bóveda está bloqueada. Resuelve cuando se puede usar. */
function ensureUnlocked() {
  return GrabVault.status().then((st) => {
    if (!st.locked) return;
    return new Promise((resolve, reject) => {
      const dlg = $('unlockDialog');
      $('unlockErr').textContent = '';
      $('unlockPin').value = '';
      const cleanup = () => {
        $('unlockForm').onsubmit = null;
        $('unlockCancel').onclick = null;
        dlg.oncancel = null;
      };
      $('unlockForm').onsubmit = async (e) => {
        e.preventDefault();
        try {
          await GrabVault.unlock($('unlockPin').value);
          $('unlockPin').value = '';
          cleanup();
          dlg.close();
          resolve();
        } catch (err) {
          $('unlockErr').textContent = err.message;
        }
      };
      const cancel = () => { cleanup(); dlg.close(); reject(new Error('Se necesita el PIN para usar tus claves.')); };
      $('unlockCancel').onclick = cancel;
      dlg.oncancel = (e) => { e.preventDefault(); cancel(); };
      dlg.showModal();
      $('unlockPin').focus();
    });
  });
}

function saveTextFile(name, text) {
  return getSettings().then(async (s) => {
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const folder = (s.folder || '').replace(/[\\:*?"<>|]/g, '').replace(/^\/+|\/+$/g, '').trim();
    await chrome.downloads.download({ url, filename: `${folder ? folder + '/' : ''}${name}`, conflictAction: 'uniquify' });
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
}

// ---------- diálogo principal ----------
PROMPT_PURPOSES.forEach((p) => {
  const o = document.createElement('option');
  o.value = p.id;
  o.textContent = p.label;
  $('aiPurpose').append(o);
});

async function fillProviderSelects() {
  const st = await GrabVault.status();
  const s = await getSettings();
  const have = Object.keys(AI_PROVIDERS).filter((p) => st.providers[p]);
  const trans = have.filter((p) => AI_PROVIDERS[p].canTranscribe);
  const opt = (p) => `<option value="${p}">${esc(AI_PROVIDERS[p].label)}</option>`;
  $('aiTrans').innerHTML = trans.map(opt).join('');
  $('aiAnal').innerHTML = have.map(opt).join('');
  if (trans.includes(s.aiTranscriber)) $('aiTrans').value = s.aiTranscriber;
  if (have.includes(s.aiAnalyzer)) $('aiAnal').value = s.aiAnalyzer;
  const cached = aiRec && aiRec.ai && aiRec.ai.transcript;
  $('aiNoKeys').hidden = !!(trans.length || (cached && have.length));
  if (!trans.length && cached) $('aiTrans').innerHTML = '<option value="">(se usa la transcripción guardada)</option>';
  $('aiRun').disabled = !have.length || (!trans.length && !cached);
}

function showResult() {
  const ai = (aiRec && aiRec.ai) || {};
  const purpose = $('aiPurpose').value;
  const res = ai.results && ai.results[purpose];
  const hasAny = !!(res || ai.transcript);
  $('aiTabs').classList.toggle('hidden', !hasAny);
  $('aiTabs').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.tab === aiTab));
  let text = '';
  if (aiTab === 'transcript') text = ai.transcript || '';
  else text = res ? res.text : '';
  $('aiOut').textContent = text;
  if (aiTab === 'result' && !res && ai.transcript) $('aiOut').textContent = '';
  const showActions = !!text;
  $('aiCopy').classList.toggle('hidden', !showActions);
  $('aiSave').classList.toggle('hidden', !showActions);
  if (res && aiTab === 'result') {
    $('aiNote').textContent = `Generado con ${AI_PROVIDERS[res.by] ? AI_PROVIDERS[res.by].short : res.by} el ${new Date(res.at).toLocaleString('es')}. Pulsa Generar para rehacerlo.`;
  } else {
    $('aiNote').textContent = 'Mantén esta pestaña abierta mientras trabaja la IA.';
  }
  $('aiRedoRow').classList.toggle('hidden', !ai.transcript);
}

async function openAI(id) {
  aiRec = await GrabadoraDB.getRecording(id);
  if (!aiRec) return;
  const s = await getSettings();
  const dur = aiRec.sampleRate ? aiRec.samples / aiRec.sampleRate : 0;
  $('aiSub').textContent = `“${aiRec.title}” · ${fmtDuration(dur)}`;
  $('aiPurpose').value = s.promptPurpose || 'summary';
  $('aiName').value = s.userName || '';
  $('aiContext').value = aiRec.context || '';
  $('aiRedo').checked = false;
  $('aiConsentRow').classList.toggle('hidden', !!s.aiConsent);
  $('aiConsent').checked = false;
  $('aiErr').textContent = '';
  $('aiStep').textContent = '';
  $('aiBarWrap').classList.add('hidden');
  aiTab = 'result';
  await fillProviderSelects();
  showResult();
  $('aiDialog').showModal();
}

function setBusy(on) {
  ['aiPurpose', 'aiTrans', 'aiAnal', 'aiName', 'aiContext', 'aiRedo', 'aiOpenKeys', 'aiClose'].forEach((id) => { $(id).disabled = on; });
  $('aiRun').textContent = on ? 'Cancelar' : '✨ Generar';
  $('aiRun').classList.toggle('go', !on);
  $('aiBarWrap').classList.toggle('hidden', !on);
  if (!on) $('aiStep').textContent = '';
}
const step = (t) => { $('aiStep').textContent = t; };
const bar = (pct) => { $('aiBar').style.transform = `scaleX(${Math.max(0, Math.min(1, pct))})`; };

/** Transcribe el audio con Gemini (con hablantes) u OpenAI (por partes, sin hablantes). */
async function transcribe(rec, provider, base, signal) {
  const key = await GrabVault.getKey(provider);
  const models = await aiModels();
  const kbps = rec.sampleRate > 16000 ? 48 : 32; // suficiente para voz y mucho más ligero

  if (provider === 'gemini') {
    step('Preparando el audio…');
    const { blob } = await exportRecordingBlob(rec.id, 'mp3', kbps, (p) => bar(p / 100 * 0.25));
    step(`Subiendo el audio a Gemini (${fmtBytes(blob.size)})…`);
    bar(0.3);
    const file = await GrabAI.geminiUpload(key, blob, buildBaseName(rec) + '.mp3', signal);
    try {
      step('Gemini está escuchando la llamada. En llamadas largas puede tardar unos minutos…');
      bar(0.45);
      const prompt = buildAIPrompt(rec, Object.assign({}, base, { purpose: 'transcript' }));
      const text = await GrabAI.geminiGenerate(key, models.gemini, [
        { file_data: { mime_type: file.mimeType || 'audio/mpeg', file_uri: file.uri } },
        { text: prompt },
      ], signal);
      return { text, raw: false };
    } finally {
      GrabAI.geminiDelete(key, file.name).catch(() => {}); // no dejar el audio en Google
    }
  }

  // OpenAI: partes de 10 minutos
  const seg = rec.sampleRate * SEG_SECONDS;
  const n = Math.max(1, Math.ceil(rec.samples / seg));
  const names = [base.userName, ...(rec.participants || [])].filter(Boolean).join(', ');
  const hint = `Videollamada de trabajo.${names ? ' Participantes: ' + names + '.' : ''}`;
  const out = [];
  for (let i = 0; i < n; i++) {
    step(`Transcribiendo con ChatGPT: parte ${i + 1} de ${n}…`);
    const { blob } = await exportRecordingBlob(rec.id, 'mp3', kbps, null, { start: i * seg, end: Math.min(rec.samples, (i + 1) * seg) });
    if (signal.aborted) throw new DOMException('Cancelado', 'AbortError');
    const r = await GrabAI.openaiTranscribe(key, models.openaiTranscribe, blob, hint, signal);
    const off = i * SEG_SECONDS;
    if (r.segments && r.segments.length) {
      for (const sg of r.segments) out.push(`[${fmtClock(off + sg.start)}] ${String(sg.text).trim()}`);
    } else if (r.text) {
      out.push(`[${fmtClock(off)}] ${r.text.trim()}`);
    }
    bar(((i + 1) / n) * 0.6);
  }
  return { text: out.join('\n'), raw: true };
}

async function runAI() {
  if (aiCtrl) { aiCtrl.abort(); return; }
  const rec = aiRec;
  const s = await getSettings();
  if (!s.aiConsent) {
    if (!$('aiConsent').checked) {
      $('aiErr').textContent = 'Marca la casilla para confirmar que el audio se enviará al proveedor.';
      return;
    }
    await patchSettings({ aiConsent: true });
    $('aiConsentRow').classList.add('hidden');
  }
  const purpose = $('aiPurpose').value;
  const trans = $('aiTrans').value;
  const anal = $('aiAnal').value;
  await patchSettings({ promptPurpose: purpose, aiTranscriber: trans || s.aiTranscriber, aiAnalyzer: anal, userName: $('aiName').value.trim() });
  const context = $('aiContext').value.trim();
  if (context !== (rec.context || '')) {
    rec.context = context;
    await GrabadoraDB.updateRecording(rec.id, { context });
  }
  const base = { userName: $('aiName').value, participants: rec.participants || [], context, includeCaptions: true };

  $('aiErr').textContent = '';
  aiCtrl = new AbortController();
  const signal = aiCtrl.signal;
  setBusy(true);
  bar(0);
  try {
    await ensureUnlocked();
    rec.ai = rec.ai || {};
    if (!rec.ai.transcript || $('aiRedo').checked) {
      if (!trans) throw new Error('Configura una clave de Gemini o ChatGPT para transcribir.');
      const t = await transcribe(rec, trans, base, signal);
      rec.ai = Object.assign(rec.ai, { transcript: t.text, transcriptRaw: t.raw, transcriptBy: trans, transcribedAt: Date.now() });
      await GrabadoraDB.updateRecording(rec.id, { ai: rec.ai });
      $('aiRedo').checked = false;
    }

    let text;
    let by = anal;
    if (purpose === 'transcript' && !rec.ai.transcriptRaw) {
      text = rec.ai.transcript; // Gemini ya la entregó con hablantes
      by = rec.ai.transcriptBy;
    } else {
      const models = await aiModels();
      const key = await GrabVault.getKey(anal);
      step(`${AI_PROVIDERS[anal].short} está ${purpose === 'transcript' ? 'identificando a cada hablante' : 'analizando la llamada'}…`);
      bar(0.75);
      const prompt = buildAIPrompt(rec, Object.assign({}, base, { purpose, transcriptText: rec.ai.transcript, transcriptRaw: rec.ai.transcriptRaw }));
      text = await GrabAI.chat(anal, key, models[anal], prompt, signal);
    }
    bar(1);
    rec.ai.results = Object.assign({}, rec.ai.results, { [purpose]: { text, by, at: Date.now() } });
    await GrabadoraDB.updateRecording(rec.id, { ai: rec.ai });
    aiTab = 'result';
  } catch (e) {
    $('aiErr').textContent = e.name === 'AbortError' ? 'Cancelado.' : (e.message || String(e));
  } finally {
    aiCtrl = null;
    setBusy(false);
    showResult();
    render();
  }
}

$('aiRun').addEventListener('click', runAI);
$('aiPurpose').addEventListener('change', () => { aiTab = 'result'; showResult(); });
$('aiTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  aiTab = b.dataset.tab;
  showResult();
});
$('aiClose').addEventListener('click', () => $('aiDialog').close());
$('aiDialog').addEventListener('cancel', (e) => { if (aiCtrl) e.preventDefault(); });
$('aiOpenKeys').addEventListener('click', () => openKeys());
$('aiCopy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('aiOut').textContent).catch(() => {});
  $('aiCopy').textContent = '¡Copiado!';
  setTimeout(() => { $('aiCopy').textContent = 'Copiar'; }, 1800);
});
$('aiSave').addEventListener('click', () => {
  if (!aiRec) return;
  const p = PROMPT_PURPOSES.find((x) => x.id === $('aiPurpose').value);
  const suffix = aiTab === 'transcript' ? 'transcripcion' : (p ? p.label.split(' (')[0].toLowerCase() : 'resultado');
  saveTextFile(`${buildBaseName(aiRec)} - ${suffix}.md`, `# ${aiRec.title}\n\n${$('aiOut').textContent}\n`);
});

// ---------- configurar claves ----------
const provList = $('provList');
provList.innerHTML = Object.entries(AI_PROVIDERS).map(([p, info]) => `
  <div class="prov" data-p="${p}">
    <div class="ph"><b>${esc(info.label)}${info.canTranscribe ? '' : ' <span class="badge">solo análisis</span>'}</b><a href="${info.keyUrl}" target="_blank" rel="noopener">Obtener clave →</a></div>
    <div class="row">
      <input type="password" class="k" placeholder="Pega tu clave (${esc(info.keyPlaceholder)})" autocomplete="off" spellcheck="false" aria-label="Clave de ${esc(info.short)}">
      <input class="m" list="models-${p}" placeholder="${esc(info.defaultModel)}" spellcheck="false" aria-label="Modelo de ${esc(info.short)}" title="Modelo para analizar">
      <button class="btn sm" data-k="test">Probar</button>
      <button class="btn sm danger hidden" data-k="del">Borrar</button>
    </div>
    ${p === 'openai' ? `<div class="row" style="margin-top:8px;grid-template-columns:1fr 180px"><span class="phint">Modelo para transcribir</span><input class="mt" list="models-${p}" placeholder="${esc(info.defaultTranscribeModel)}" spellcheck="false" aria-label="Modelo de transcripción"></div>` : ''}
    <datalist id="models-${p}"></datalist>
    <div class="pst"></div>
  </div>`).join('');

async function refreshKeys() {
  const st = await GrabVault.status();
  const s = await getSettings();
  const m = s.aiModels || {};
  provList.querySelectorAll('.prov').forEach((el) => {
    const p = el.dataset.p;
    const saved = st.providers[p];
    el.querySelector('.k').value = '';
    el.querySelector('.k').placeholder = saved ? `Guardada (${saved.hint}) · pega otra para reemplazarla` : `Pega tu clave (${AI_PROVIDERS[p].keyPlaceholder})`;
    el.querySelector('[data-k="del"]').classList.toggle('hidden', !saved);
    el.querySelector('.m').value = m[p] || '';
    const mt = el.querySelector('.mt');
    if (mt) mt.value = m.openaiTranscribe || '';
    const pst = el.querySelector('.pst');
    pst.className = 'pst';
    pst.textContent = saved ? `🔒 Clave cifrada guardada (${saved.hint})` : 'Sin clave';
  });
  $('pinBadge').textContent = st.hasPin ? (st.locked ? 'con PIN · bloqueado' : 'con PIN') : 'sin PIN';
  $('pinBadge').className = 'badge' + (st.hasPin ? ' ok' : '');
  $('pinRemove').classList.toggle('hidden', !st.hasPin);
  $('pinSet').textContent = st.hasPin ? 'Cambiar PIN' : 'Guardar PIN';
}

async function openKeys() {
  $('keysStatus').textContent = 'Consejo: pon un límite de gasto mensual en la cuenta de cada proveedor.';
  await refreshKeys();
  $('keysDialog').showModal();
}

provList.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-k]');
  if (!b) return;
  const el = b.closest('.prov');
  const p = el.dataset.p;
  const pst = el.querySelector('.pst');
  if (b.dataset.k === 'del') {
    if (!b.dataset.confirm) {
      b.dataset.confirm = '1';
      b.textContent = '¿Borrar?';
      setTimeout(() => { delete b.dataset.confirm; b.textContent = 'Borrar'; }, 3000);
      return;
    }
    await GrabVault.removeKey(p);
    await refreshKeys();
    return;
  }
  // Probar
  pst.className = 'pst';
  pst.textContent = 'Probando…';
  b.disabled = true;
  try {
    let key = el.querySelector('.k').value.trim();
    if (!key) {
      await ensureUnlocked();
      key = await GrabVault.getKey(p);
    }
    const models = await GrabAI.listModels(p, key);
    el.querySelector('datalist').innerHTML = models.map((id) => `<option value="${esc(id)}">`).join('');
    const want = el.querySelector('.m').value.trim() || AI_PROVIDERS[p].defaultModel;
    const found = models.includes(want);
    pst.className = 'pst ' + (found ? 'good' : 'bad');
    pst.textContent = found
      ? `✓ La clave funciona y el modelo ${want} está disponible.`
      : `✓ La clave funciona, pero tu cuenta no tiene el modelo "${want}". Elige uno de la lista en el campo de modelo.`;
  } catch (err) {
    pst.className = 'pst bad';
    pst.textContent = '✗ ' + err.message;
  } finally {
    b.disabled = false;
  }
});

$('keysSave').addEventListener('click', async () => {
  try {
    const st = await GrabVault.status();
    const entries = [...provList.querySelectorAll('.prov')].map((el) => [el.dataset.p, el.querySelector('.k').value.trim()]).filter(([, k]) => k);
    if (entries.length && st.hasPin) await ensureUnlocked();
    for (const [p, k] of entries) await GrabVault.setKey(p, k);
    const models = {};
    provList.querySelectorAll('.prov').forEach((el) => {
      const v = el.querySelector('.m').value.trim();
      if (v) models[el.dataset.p] = v;
      const mt = el.querySelector('.mt');
      if (mt && mt.value.trim()) models.openaiTranscribe = mt.value.trim();
    });
    await patchSettings({ aiModels: models });
    await refreshKeys();
    $('keysStatus').textContent = entries.length ? `✓ ${entries.length} clave${entries.length > 1 ? 's' : ''} guardada${entries.length > 1 ? 's' : ''} y cifrada${entries.length > 1 ? 's' : ''}.` : '✓ Modelos guardados.';
    if ($('aiDialog').open) await fillProviderSelects();
  } catch (err) {
    $('keysStatus').textContent = '✗ ' + err.message;
  }
});

$('pinSet').addEventListener('click', async () => {
  const a = $('pinNew').value;
  const b = $('pinNew2').value;
  if (a !== b) { $('keysStatus').textContent = '✗ Los PIN no coinciden.'; return; }
  if (a.length < 6) { $('keysStatus').textContent = '✗ El PIN debe tener al menos 6 caracteres.'; return; }
  try {
    await ensureUnlocked();
    $('keysStatus').textContent = 'Cifrando con el nuevo PIN…';
    await GrabVault.setPin(a);
    $('pinNew').value = '';
    $('pinNew2').value = '';
    $('keysStatus').textContent = '✓ PIN guardado. Te lo pediremos al usar la IA en cada visita.';
    await refreshKeys();
  } catch (err) {
    $('keysStatus').textContent = '✗ ' + err.message;
  }
});

$('pinRemove').addEventListener('click', async () => {
  try {
    await ensureUnlocked();
    await GrabVault.setPin('');
    $('keysStatus').textContent = 'PIN quitado. Las claves siguen cifradas en este equipo.';
    await refreshKeys();
  } catch (err) {
    $('keysStatus').textContent = '✗ ' + err.message;
  }
});

$('keysClose').addEventListener('click', () => {
  provList.querySelectorAll('.k').forEach((i) => { i.value = ''; });
  $('keysDialog').close();
});
$('aiKeysBtn').addEventListener('click', openKeys);
