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
    gemini: (m.gemini && !/^gemini-(1|2)\./.test(m.gemini)) ? m.gemini : AI_PROVIDERS.gemini.defaultModel, // Google retiró los 1.x y 2.x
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
      const cancel = () => { cleanup(); dlg.close(); reject(new Error(_t('ai_needPin'))); };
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

// ---------- markdown ----------
const provShort = (p) => (AI_PROVIDERS[p] ? AI_PROVIDERS[p].short : p || '');

/** La mejor transcripción guardada: con hablantes si se separó, si no la original. */
function bestTranscript(ai) {
  const sp = ai && ai.results && ai.results.transcript;
  return { text: (sp && sp.text) || (ai && ai.transcript) || '', by: sp ? sp.by : ai && ai.transcriptBy, at: sp ? sp.at : ai && ai.transcribedAt };
}

function mdHeader(rec, kind, by, at) {
  const dur = rec.sampleRate ? rec.samples / rec.sampleRate : 0;
  const lines = [
    `# ${rec.title}`, '', `**${kind}**`, '',
    `- ${_t('md_date')}: ${new Date(rec.startedAt).toLocaleString(DATE_LOCALE, { dateStyle: 'long', timeStyle: 'short' })}`,
    `- ${_t('md_duration')}: ${fmtDuration(dur)}`,
  ];
  if (rec.participants && rec.participants.length) lines.push(`- ${_t('md_participants')}: ${rec.participants.join(', ')}`);
  if (rec.context) lines.push(`- ${_t('md_context')}: ${rec.context}`);
  if (by) lines.push(`- ${_t('md_madeWith')}: ${provShort(by)}${at ? _t('md_on') + new Date(at).toLocaleString(DATE_LOCALE) : ''}`);
  return lines.join('\n') + '\n\n---\n\n';
}

/** Transcripción en Markdown: cada intervención en su propio párrafo. */
function transcriptMarkdown(rec) {
  const t = bestTranscript(rec.ai);
  const body = t.text.split(/\n+/).map((l) => l.trim()).filter(Boolean).join('\n\n');
  return mdHeader(rec, _t('tab_transcript'), t.by, t.at) + body + '\n';
}

function summaryMarkdown(rec, purpose) {
  const res = rec.ai && rec.ai.results && rec.ai.results[purpose];
  const p = PROMPT_PURPOSES.find((x) => x.id === purpose);
  return mdHeader(rec, p ? p.label : _t('tab_summary'), res && res.by, res && res.at) + ((res && res.text) || '').trim() + '\n';
}

// ---------- diálogo principal ----------
const aiMode = () => (document.querySelector('input[name="aiMode"]:checked') || {}).value || 'transcript';

function applyMode() {
  const tOnly = aiMode() === 'transcript';
  $('aiPurposeRow').classList.toggle('hidden', tOnly);
  $('aiAnalRow').classList.toggle('hidden', tOnly);
  const ai = (aiRec && aiRec.ai) || {};
  const regen = tOnly && !!ai.transcript && !(ai.transcriptRaw && $('aiSpeakers').checked && !(ai.results && ai.results.transcript));
  const willTranscribe = !ai.transcript || $('aiRedo').checked || regen;
  const raw = willTranscribe ? $('aiTrans').value === 'openai' : !!ai.transcriptRaw;
  const hasSpeakers = !willTranscribe && ai.results && ai.results.transcript;
  $('aiSpeakersRow').classList.toggle('hidden', !(tOnly && raw && !hasSpeakers));
  const hasSummary = !tOnly && ai.results && ai.results[$('aiPurpose').value];
  if (!aiCtrl) $('aiRun').textContent = tOnly
    ? (regen ? _t('ai_btnRegenT') : (willTranscribe ? _t('ai_btnTranscribe') : _t('ai_btnSpeakers')))
    : (hasSummary ? _t('ai_btnRegenS') : _t('ai_btnSummary'));
  if (!$('aiRun').dataset.noKeys) $('aiRun').disabled = false;
  // "Volver a transcribir" solo aplica al resumen; en transcripción lo hace el botón Regenerar.
  $('aiRedoRow').classList.toggle('hidden', tOnly || !ai.transcript);
  $('aiInstrWrap').hidden = tOnly;
  $('aiExtra').placeholder = tOnly
    ? _t('ai_extraPhT')
    : _t('ai_extraPhS');
}
PROMPT_PURPOSES.filter((p) => p.id !== 'transcript').forEach((p) => {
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
  if (!trans.length && cached) $('aiTrans').innerHTML = `<option value="">${esc(_t('ai_savedTransOpt'))}</option>`;
  const noKeys = !have.length || (!trans.length && !cached);
  $('aiRun').disabled = noKeys;
  if (noKeys) $('aiRun').dataset.noKeys = '1'; else delete $('aiRun').dataset.noKeys;
  // El resumen solo se ofrece si hay alguna IA configurada
  document.querySelector('input[name="aiMode"][value="summary"]').disabled = !have.length;
  if (!have.length) document.querySelector('input[name="aiMode"][value="transcript"]').checked = true;
}

// ---------- reproductor para revisar la transcripción ----------
let aiText = '';
let aiLines = [];   // [{t, el}] en orden
let aiCur = null;
const STAMP = /^\s*\[(\d{1,2}):(\d{2})(?::(\d{2}))?\]/;

function renderOut(text, stamps) {
  const out = $('aiOut');
  aiLines = []; aiCur = null;
  if (!stamps) { out.textContent = text; return; }
  out.textContent = '';
  const frag = document.createDocumentFragment();
  for (const line of text.split('\n')) {
    const div = document.createElement('div');
    div.className = 'ln';
    const m = line.match(STAMP);
    if (m) {
      const t = m[3] !== undefined ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : (+m[1]) * 60 + (+m[2]);
      const ts = document.createElement('span');
      ts.className = 'ts';
      ts.dataset.t = t;
      ts.title = _t('ai_listenFrom');
      ts.textContent = m[0];
      div.append(ts, document.createTextNode(line.slice(m[0].length)));
      aiLines.push({ t, el: div });
    } else {
      div.textContent = line || '\u00a0';
    }
    frag.append(div);
  }
  out.append(frag);
}

let aiAudioRec = null;
let aiAudioLoading = null;
function resetPlayer() {
  const a = $('aiAudio');
  a.pause();
  if (a.src) { URL.revokeObjectURL(a.src); a.removeAttribute('src'); a.load(); }
  a.hidden = true;
  $('aiListen').classList.remove('hidden');
  $('aiListen').disabled = false;
  $('aiListen').textContent = _t('ai_listen');
  aiAudioRec = null; aiAudioLoading = null;
}
function loadPlayer() {
  if (aiAudioRec === aiRec.id) return Promise.resolve($('aiAudio'));
  if (aiAudioLoading) return aiAudioLoading;
  const id = aiRec.id;
  const btn = $('aiListen');
  btn.disabled = true;
  aiAudioLoading = exportRecordingBlob(id, 'wav', 0, (pct) => { btn.textContent = _t('ai_preparingPct', [Math.round(pct)]); })
    .then(({ blob }) => {
      if (!aiRec || aiRec.id !== id) throw new Error(_t('ai_recChanged'));
      const a = $('aiAudio');
      a.src = URL.createObjectURL(blob);
      a.hidden = false;
      btn.classList.add('hidden');
      aiAudioRec = id;
      return a;
    })
    .catch((e) => { btn.disabled = false; btn.textContent = _t('ai_listen'); $('aiErr').textContent = _t('ai_audioFail') + e.message; throw e; })
    .finally(() => { aiAudioLoading = null; });
  return aiAudioLoading;
}
async function playAt(t) {
  const a = await loadPlayer().catch(() => null);
  if (!a) return;
  if (t != null) a.currentTime = Math.max(0, t - 1);
  a.play().catch(() => {});
}
$('aiListen').addEventListener('click', () => playAt(null));
$('aiOut').addEventListener('click', (e) => {
  const ts = e.target.closest('.ts');
  if (ts) playAt(+ts.dataset.t);
});
function syncLine(force) {
  if (!aiLines.length) return;
  const now = $('aiAudio').currentTime;
  let lo = 0, hi = aiLines.length - 1, idx = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (aiLines[mid].t <= now) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
  const line = idx >= 0 ? aiLines[idx].el : null;
  if (line === aiCur && !force) return;
  const out = $('aiOut');
  // Solo sigue el audio si la línea anterior estaba a la vista (no pelea con tu scroll).
  const follow = !aiCur || (aiCur.offsetTop >= out.scrollTop && aiCur.offsetTop <= out.scrollTop + out.clientHeight);
  if (aiCur) aiCur.classList.remove('cur');
  aiCur = line;
  if (line) {
    line.classList.add('cur');
    if (force) line.scrollIntoView({ block: 'center', behavior: 'smooth' });
    else if (follow && !$('aiAudio').paused) line.scrollIntoView({ block: 'nearest' });
  }
}
$('aiAudio').addEventListener('timeupdate', () => syncLine(false));
// Al mover la barra del reproductor, el texto salta a lo que se dice en ese momento.
$('aiAudio').addEventListener('seeked', () => syncLine(true));
$('aiDialog').addEventListener('close', resetPlayer);

// ---------- instrucciones editables ----------
let aiInstrSaved = {};
const defaultInstr = () => purposeInstructions($('aiPurpose').value, $('aiName').value);
function fillInstr() {
  const p = $('aiPurpose').value;
  $('aiInstr').value = aiInstrSaved[p] || defaultInstr();
  $('aiInstrReset').hidden = !aiInstrSaved[p];
}
$('aiInstrReset').addEventListener('click', async () => {
  delete aiInstrSaved[$('aiPurpose').value];
  await patchSettings({ aiInstr: aiInstrSaved });
  fillInstr();
});
$('aiInstr').addEventListener('input', () => { $('aiInstrReset').hidden = false; });
$('aiName').addEventListener('change', () => { if (!aiInstrSaved[$('aiPurpose').value]) fillInstr(); });

function showResult() {
  const ai = (aiRec && aiRec.ai) || {};
  const purpose = $('aiPurpose').value;
  const res = ai.results && ai.results[purpose];
  const tr = bestTranscript(ai);
  const showSummary = aiMode() === 'summary' && !!res;
  if (aiTab === 'result' && !showSummary) aiTab = 'transcript';
  $('aiTabs').classList.toggle('hidden', !(tr.text || showSummary));
  const rb = $('aiTabs').querySelector('[data-tab="result"]');
  rb.classList.toggle('hidden', !showSummary);
  $('aiTabs').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.tab === aiTab));
  const text = aiTab === 'result' ? (res ? res.text : '') : tr.text;
  aiText = text;
  renderOut(text, aiTab === 'transcript');
  $('aiPlayer').classList.toggle('hidden', !(aiTab === 'transcript' && text));
  $('aiCopy').classList.toggle('hidden', !text);
  $('aiSave').classList.toggle('hidden', !text);
  $('aiSave').textContent = aiTab === 'result' ? _t('ai_saveSummary') : _t('ai_saveTranscript');
  if (aiTab === 'result' && res) {
    $('aiNote').textContent = _t('ai_noteSummary', [provShort(res.by), new Date(res.at).toLocaleString(DATE_LOCALE)]);
  } else if (tr.text) {
    $('aiNote').textContent = _t('ai_noteTrans', [provShort(tr.by), new Date(tr.at).toLocaleString(DATE_LOCALE)]) + ' ' + (aiMode() === 'transcript' ? _t('ai_noteRegen') : _t('ai_noteSum'));
  } else {
    $('aiNote').textContent = _t('ai_note');
  }
  applyMode();
}

async function openAI(id, forceMode) {
  resetPlayer();
  aiRec = await GrabadoraDB.getRecording(id);
  if (!aiRec) return;
  const s = await getSettings();
  const dur = aiRec.sampleRate ? aiRec.samples / aiRec.sampleRate : 0;
  $('aiSub').textContent = `“${aiRec.title}” · ${fmtDuration(dur)}`;
  let pp = s.promptPurpose && s.promptPurpose !== 'transcript' ? s.promptPurpose : 'summary';
  // Si se abre para resumir y ya hay un resumen guardado, muestra ese.
  const done = Object.keys((aiRec.ai && aiRec.ai.results) || {}).filter((k) => k !== 'transcript');
  if (forceMode === 'summary' && done.length && !done.includes(pp)) pp = done[0];
  $('aiPurpose').value = pp;
  const mode = forceMode || (s.aiMode === 'summary' ? 'summary' : 'transcript');
  document.querySelector(`input[name="aiMode"][value="${mode}"]`).checked = true;
  $('aiSpeakers').checked = s.aiSpeakers !== false;
  $('aiName').value = s.userName || '';
  aiInstrSaved = Object.assign({}, s.aiInstr);
  fillInstr();
  $('aiExtra').value = '';
  $('aiContext').value = aiRec.context || '';
  $('aiRedo').checked = false;
  $('aiConsentRow').classList.toggle('hidden', !!s.aiConsent);
  $('aiConsent').checked = false;
  $('aiErr').textContent = '';
  $('aiStep').textContent = '';
  $('aiBarWrap').classList.add('hidden');
  aiTab = mode === 'summary' ? 'result' : 'transcript';
  await fillProviderSelects();
  showResult();
  $('aiDialog').showModal();
}

function setBusy(on) {
  ['aiPurpose', 'aiTrans', 'aiAnal', 'aiName', 'aiContext', 'aiRedo', 'aiSpeakers', 'aiOpenKeys', 'aiClose', 'aiInstr', 'aiExtra', 'aiInstrReset'].forEach((id) => { $(id).disabled = on; });
  document.querySelectorAll('input[name="aiMode"]').forEach((r) => { r.disabled = on; });
  if (on) $('aiRun').textContent = _t('cancel');
  $('aiRun').classList.toggle('go', !on);
  $('aiBarWrap').classList.toggle('hidden', !on);
  if (!on) $('aiStep').textContent = '';
}
const step = (t) => { $('aiStep').textContent = t; };
const bar = (pct) => { $('aiBar').style.transform = `scaleX(${Math.max(0, Math.min(1, pct))})`; };

/** Pasa las marcas [mm:ss] o [h:mm:ss] relativas de una parte a tiempo absoluto. */
function shiftStamps(text, off) {
  return text.replace(/\[(\d{1,2}):(\d{2})(?::(\d{2}))?\]/g, (_, a, b, c) => {
    const sec = c !== undefined ? (+a) * 3600 + (+b) * 60 + (+c) : (+a) * 60 + (+b);
    return `[${fmtClock(sec + off)}]`;
  });
}

/** Busca el hueco más grande sin texto (en segundos, relativo a la parte). null si la parte está completa. */
function findHole(text, len) {
  if (/\[(Respuesta cortada por longitud|Response cut off due to length)\]/.test(text)) {
    const last = stampsOf(text).pop() || 0;
    return [last, len];
  }
  const st = stampsOf(text);
  if (!st.length) return len > 60 ? [0, len] : null;
  const pts = [0, ...st, len];
  let best = null;
  for (let i = 1; i < pts.length; i++) {
    const gap = pts[i] - pts[i - 1];
    const limit = i === pts.length - 1 ? 120 : 150; // final o en medio: más de 2–2.5 min sin texto es sospechoso
    if (gap > limit && (!best || gap > best[1] - best[0])) best = [pts[i - 1], pts[i]];
  }
  return best;
}

function stampsOf(text) {
  return [...String(text).matchAll(/\[(\d{1,2}):(\d{2})(?::(\d{2}))?\]/g)]
    .map((m) => (m[3] !== undefined ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : (+m[1]) * 60 + (+m[2])))
    .sort((a, b) => a - b);
}

/** Quita bloques de código, encabezados y comentarios que a veces agrega el modelo. */
function cleanSegment(text) {
  const lines = String(text).replace(/```[a-z]*\n?/gi, '').split('\n');
  const out = [];
  for (const l of lines) {
    // Un encabezado o separador después de la transcripción = el modelo empezó a resumir: se corta ahí.
    if (/^\s*(#|---|\*\*\s*(temas|resumen|nota|topics|summary|note)|(temas principales|resumen|main topics|summary)\s*:)/i.test(l)) { if (out.length) break; continue; }
    out.push(l);
  }
  return out.join('\n').trim();
}

/** Instrucciones para transcribir una parte del audio (tiempos relativos al inicio de la parte). */
function segmentPrompt(rec, base, from, to, prevTail) {
  const me = (base.userName || '').trim() || (IS_ES ? 'Yo' : 'Me');
  const people = (base.participants || []).filter(Boolean);
  const inRange = (t) => t >= from - 5 && t < to;
  const rel = (t) => fmtClock(Math.max(0, t - from));
  const L = IS_ES ? [
    `Te adjunto un fragmento de ${fmtClock(to - from)} de una videollamada de trabajo (minuto ${fmtClock(from)} a ${fmtClock(to)} de la llamada completa).`,
    'Transcribe TODO lo que se dice en este fragmento, palabra por palabra, de principio a fin. No resumas, no omitas partes y no agregues comentarios, títulos ni temas.',
    `Formato: una línea por intervención: "[mm:ss] Nombre: texto". Las marcas de tiempo cuentan desde el inicio de ESTE fragmento (00:00), no de la llamada.`,
    `Mi voz (quien grabó) es "${me}". Para los demás usa su nombre si se puede saber; si no, "Participante 1", "Participante 2"… Marca como [inaudible] lo que no se entienda.`,
  ] : [
    `Attached is a ${fmtClock(to - from)} excerpt of a work video call (minute ${fmtClock(from)} to ${fmtClock(to)} of the full call).`,
    'Transcribe EVERYTHING said in this excerpt, word for word, from start to finish. Do not summarize, do not skip parts and do not add comments, titles or topics.',
    `Format: one line per turn: "[mm:ss] Name: text". Timestamps count from the start of THIS excerpt (00:00), not of the call.`,
    `My voice (the person who recorded) is "${me}". For the others use their name if it can be known; if not, "Participant 1", "Participant 2"… Mark anything that cannot be understood as [inaudible].`,
  ];
  if (people.length) L.push(`${IS_ES ? 'Participantes' : 'Participants'}: ${people.join(', ')}.`);
  if (base.context) L.push(`${IS_ES ? 'Contexto' : 'Context'}: ${base.context}.`);
  const spk = (rec.speakers || []).filter((v) => inRange(v.start));
  if (spk.length) {
    L.push('', IS_ES ? 'Quién hablaba según Google Meet (tiempos ya relativos a este fragmento):' : 'Who was speaking according to Google Meet (times already relative to this excerpt):');
    spk.slice(0, 150).forEach((v) => L.push(`[${rel(v.start)}–${rel(v.end)}] ${v.who}`));
  }
  const caps = (typeof cleanCaptions === 'function' ? cleanCaptions(rec.captions) : []).filter((c) => inRange(c.t));
  if (caps.length) {
    L.push('', IS_ES ? 'Subtítulos de Meet de este tramo (los nombres son fiables; el texto puede tener errores):' : 'Meet captions for this stretch (the names are reliable; the text may have errors):');
    caps.slice(0, 300).forEach((c) => L.push(`[${rel(c.t)}] ${c.name}: ${c.text}`));
  }
  if (base.extra) L.push('', IS_ES ? 'Indicaciones del usuario (respétalas, pero sin dejar de transcribir todo):' : 'User instructions (follow them, but still transcribe everything):', base.extra);
  if (prevTail) L.push('', IS_ES ? 'Así terminaba el fragmento anterior (solo para que mantengas los mismos nombres; no lo repitas):' : 'This is how the previous excerpt ended (only so you keep the same names; do not repeat it):', prevTail);
  L.push('', IS_ES ? 'Responde solo con la transcripción, en el idioma en que se habla.' : 'Reply only with the transcript, in the language being spoken.');
  return L.join('\n');
}

/** Transcribe el audio con Gemini (con hablantes) u OpenAI (por partes, sin hablantes). */
async function transcribe(rec, provider, base, signal) {
  const key = await GrabVault.getKey(provider);
  const models = await aiModels();
  const kbps = rec.sampleRate > 16000 ? 48 : 32; // suficiente para voz y mucho más ligero

  if (provider === 'gemini') {
    // Por partes de 10 min: con el audio completo Gemini resume y comprime las marcas de tiempo.
    // Cada parte se revisa: si quedó incompleta se rehace en mitades; lo que no salga queda marcado.
    const total = rec.samples / rec.sampleRate;
    const n = Math.max(1, Math.ceil(total / SEG_SECONDS));
    const out = [];
    let gaps = 0;
    const runRange = async (from, to, label) => {
      if (signal.aborted) throw new DOMException('Cancelado', 'AbortError');
      step(_t('s_prep', [label]));
      const { blob } = await exportRecordingBlob(rec.id, 'mp3', kbps, null, { start: Math.floor(from * rec.sampleRate), end: Math.min(rec.samples, Math.floor(to * rec.sampleRate)) });
      step(_t('s_upload', [label]));
      const file = await GrabAI.geminiUpload(key, blob, `${buildBaseName(rec)}-${Math.round(from)}.mp3`, signal);
      try {
        step(_t('s_gemini', [label]));
        const prompt = segmentPrompt(rec, base, from, to, out.slice(-6).join('\n'));
        const text = await GrabAI.geminiGenerate(key, models.gemini, [
          { file_data: { mime_type: file.mimeType || 'audio/mpeg', file_uri: file.uri } },
          { text: prompt },
        ], signal, { maxOutputTokens: 32768 });
        return cleanSegment(text);
      } finally {
        GrabAI.geminiDelete(key, file.name).catch(() => {}); // no dejar el audio en Google
      }
    };
    const doRange = async (from, to, label, depth) => {
      const text = await runRange(from, to, label);
      const hole = findHole(text, to - from);
      if (hole && depth < 2 && to - from > 120) {
        step(_t('s_incomplete', [label]));
        const mid = from + (to - from) / 2;
        await doRange(from, mid, label + _t('s_stretch', [fmtClock(from), fmtClock(mid)]), depth + 1);
        await doRange(mid, to, label + _t('s_stretch', [fmtClock(mid), fmtClock(to)]), depth + 1);
        return;
      }
      out.push(...shiftStamps(text, from).split('\n').filter((l) => l.trim()));
      if (hole) {
        gaps++;
        out.push(`[${fmtClock(from + hole[0])}] ${_t('s_gap', [fmtClock(from + hole[0]), fmtClock(from + hole[1])])}`);
      }
    };
    for (let i = 0; i < n; i++) {
      const from = i * SEG_SECONDS;
      await doRange(from, Math.min(total, from + SEG_SECONDS), n > 1 ? _t('s_part', [i + 1, n]) : '', 0);
      bar(((i + 1) / n) * 0.95);
    }
    if (gaps) out.push('', _t(gaps > 1 ? 's_gaps_other' : 's_gaps_one', [gaps]));
    return { text: out.join('\n'), raw: false };
  }

  // OpenAI: partes de 10 minutos
  const seg = rec.sampleRate * SEG_SECONDS;
  const n = Math.max(1, Math.ceil(rec.samples / seg));
  const names = [base.userName, ...(rec.participants || [])].filter(Boolean).join(', ');
  const hint = `${_t('s_hint')}${names ? _t('s_hintPeople') + names + '.' : ''}${base.extra ? ' ' + base.extra.slice(0, 400) : ''}`;
  const out = [];
  for (let i = 0; i < n; i++) {
    step(_t('s_openai', [i + 1, n]));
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
      $('aiErr').textContent = _t('ai_consentErr');
      return;
    }
    await patchSettings({ aiConsent: true });
    $('aiConsentRow').classList.add('hidden');
  }
  const mode = aiMode();
  const purpose = $('aiPurpose').value;
  const trans = $('aiTrans').value;
  const anal = $('aiAnal').value;
  await patchSettings({ aiMode: mode, aiSpeakers: $('aiSpeakers').checked, promptPurpose: purpose, aiTranscriber: trans || s.aiTranscriber, aiAnalyzer: anal, userName: $('aiName').value.trim() });
  const context = $('aiContext').value.trim();
  if (context !== (rec.context || '')) {
    rec.context = context;
    await GrabadoraDB.updateRecording(rec.id, { context });
  }
  const extra = $('aiExtra').value.trim();
  const base = { userName: $('aiName').value, participants: rec.participants || [], context, includeCaptions: true, extra };
  // Instrucciones del resumen: se guardan si difieren de las originales.
  const instrText = $('aiInstr').value.trim();
  const custom = mode === 'summary' && instrText && instrText !== defaultInstr().trim();
  if (mode === 'summary') {
    if (custom) aiInstrSaved[purpose] = instrText; else delete aiInstrSaved[purpose];
    await patchSettings({ aiInstr: aiInstrSaved });
  }
  const ai0 = rec.ai || {};
  const regenTranscript = mode === 'transcript' && !!ai0.transcript && !(ai0.transcriptRaw && $('aiSpeakers').checked && !(ai0.results && ai0.results.transcript));

  $('aiErr').textContent = '';
  aiCtrl = new AbortController();
  const signal = aiCtrl.signal;
  setBusy(true);
  bar(0);
  try {
    await ensureUnlocked();
    rec.ai = rec.ai || {};
    if (!rec.ai.transcript || regenTranscript || (mode === 'summary' && $('aiRedo').checked)) {
      if (!trans) throw new Error(_t('ai_needKey'));
      const t = await transcribe(rec, trans, base, signal);
      rec.ai = Object.assign(rec.ai, { transcript: t.text, transcriptRaw: t.raw, transcriptBy: trans, transcribedAt: Date.now() });
      if (rec.ai.results) delete rec.ai.results.transcript; // la versión con hablantes era de la transcripción anterior
      await GrabadoraDB.updateRecording(rec.id, { ai: rec.ai });
      $('aiRedo').checked = false;
    }

    const models = await aiModels();
    const ask = async (p, label) => {
      const key = await GrabVault.getKey(anal || rec.ai.transcriptBy);
      const who = anal || rec.ai.transcriptBy;
      step(_t('s_working', [AI_PROVIDERS[who].short, label]));
      bar(0.75);
      const prompt = buildAIPrompt(rec, Object.assign({}, base, { purpose: p, transcriptText: rec.ai.transcript, transcriptRaw: rec.ai.transcriptRaw, instructions: p === purpose && custom ? instrText : '' }));
      const text = await GrabAI.chat(who, key, models[who], prompt, signal);
      rec.ai.results = Object.assign({}, rec.ai.results, { [p]: { text, by: who, at: Date.now() } });
      await GrabadoraDB.updateRecording(rec.id, { ai: rec.ai });
    };

    if (mode === 'transcript') {
      const sp = rec.ai.results && rec.ai.results.transcript;
      if (rec.ai.transcriptRaw && $('aiSpeakers').checked && !sp) await ask('transcript', _t('s_identifying'));
      aiTab = 'transcript';
    } else {
      await ask(purpose, _t('s_summarizing'));
      aiTab = 'result';
    }
    bar(1);
  } catch (e) {
    $('aiErr').textContent = e.name === 'AbortError' ? _t('ai_cancelled') : (e.message || String(e));
  } finally {
    aiCtrl = null;
    setBusy(false);
    showResult();
    render();
  }
}

$('aiRun').addEventListener('click', runAI);
$('aiPurpose').addEventListener('change', () => { aiTab = 'result'; fillInstr(); showResult(); });
document.querySelectorAll('input[name="aiMode"]').forEach((r) => r.addEventListener('change', () => {
  aiTab = aiMode() === 'summary' ? 'result' : 'transcript';
  showResult();
}));
['aiTrans', 'aiRedo', 'aiSpeakers'].forEach((id) => $(id).addEventListener('change', applyMode));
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
  await navigator.clipboard.writeText(aiText).catch(() => {});
  $('aiCopy').textContent = _t('copied');
  setTimeout(() => { $('aiCopy').textContent = _t('copy'); }, 1800);
});
$('aiSave').addEventListener('click', () => {
  if (!aiRec) return;
  if (aiTab === 'result') {
    const purpose = $('aiPurpose').value;
    const p = PROMPT_PURPOSES.find((x) => x.id === purpose);
    const suffix = p ? p.label.split(' (')[0].toLowerCase() : _t('tab_summary').toLowerCase();
    saveTextFile(`${buildBaseName(aiRec)} - ${suffix}.md`, summaryMarkdown(aiRec, purpose));
  } else {
    saveTextFile(buildBaseName(aiRec) + _t('r_transcriptSuffix'), transcriptMarkdown(aiRec));
  }
});

// ---------- configurar claves ----------
const provList = $('provList');
provList.innerHTML = Object.entries(AI_PROVIDERS).map(([p, info]) => `
  <div class="prov" data-p="${p}">
    <div class="ph"><b>${esc(info.label)}${info.canTranscribe ? '' : ` <span class="badge">${esc(_t('k_analysisOnly'))}</span>`}</b><a href="${info.keyUrl}" target="_blank" rel="noopener">${esc(_t('k_getKey'))}</a></div>
    <div class="row">
      <input type="password" class="k" placeholder="${esc(_t('k_pastePh', [info.keyPlaceholder]))}" autocomplete="off" spellcheck="false" aria-label="${esc(_t('k_keyAria', [info.short]))}">
      <input class="m" list="models-${p}" placeholder="${esc(info.defaultModel)}" spellcheck="false" aria-label="${esc(_t('k_modelAria', [info.short]))}" title="${esc(_t('k_modelTitle'))}">
      <button class="btn sm" data-k="test">${esc(_t('k_test'))}</button>
      <button class="btn sm danger hidden" data-k="del">${esc(_t('k_del'))}</button>
    </div>
    ${p === 'openai' ? `<div class="row" style="margin-top:8px;grid-template-columns:1fr 180px"><span class="phint">${esc(_t('k_tModel'))}</span><input class="mt" list="models-${p}" placeholder="${esc(info.defaultTranscribeModel)}" spellcheck="false" aria-label="${esc(_t('k_tModelAria'))}"></div>` : ''}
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
    el.querySelector('.k').placeholder = saved ? _t('k_savedPh', [saved.hint]) : _t('k_pastePh', [AI_PROVIDERS[p].keyPlaceholder]);
    el.querySelector('[data-k="del"]').classList.toggle('hidden', !saved);
    el.querySelector('.m').value = m[p] || '';
    const mt = el.querySelector('.mt');
    if (mt) mt.value = m.openaiTranscribe || '';
    const pst = el.querySelector('.pst');
    pst.className = 'pst';
    pst.textContent = saved ? _t('k_savedSt', [saved.hint]) : _t('k_noKey');
  });
  $('pinBadge').textContent = st.hasPin ? (st.locked ? _t('pin_locked') : _t('pin_with')) : _t('pin_none');
  $('pinBadge').className = 'badge' + (st.hasPin ? ' ok' : '');
  $('pinRemove').classList.toggle('hidden', !st.hasPin);
  $('pinSet').textContent = st.hasPin ? _t('pin_change') : _t('pin_save');
}

async function openKeys() {
  $('keysStatus').textContent = _t('k_tip');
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
      b.textContent = _t('k_delConfirm');
      setTimeout(() => { delete b.dataset.confirm; b.textContent = _t('k_del'); }, 3000);
      return;
    }
    await GrabVault.removeKey(p);
    await refreshKeys();
    return;
  }
  // Probar
  pst.className = 'pst';
  pst.textContent = _t('k_testing');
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
      ? _t('k_okModel', [want])
      : _t('k_okNoModel', [want]);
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
    $('keysStatus').textContent = entries.length ? _t(entries.length > 1 ? 'k_saved_other' : 'k_saved_one', [entries.length]) : _t('k_modelsSaved');
    if ($('aiDialog').open) await fillProviderSelects();
  } catch (err) {
    $('keysStatus').textContent = '✗ ' + err.message;
  }
});

$('pinSet').addEventListener('click', async () => {
  const a = $('pinNew').value;
  const b = $('pinNew2').value;
  if (a !== b) { $('keysStatus').textContent = _t('pin_mismatch'); return; }
  if (a.length < 6) { $('keysStatus').textContent = _t('pin_short'); return; }
  try {
    await ensureUnlocked();
    $('keysStatus').textContent = _t('pin_encrypting');
    await GrabVault.setPin(a);
    $('pinNew').value = '';
    $('pinNew2').value = '';
    $('keysStatus').textContent = _t('pin_saved');
    await refreshKeys();
  } catch (err) {
    $('keysStatus').textContent = '✗ ' + err.message;
  }
});

$('pinRemove').addEventListener('click', async () => {
  try {
    await ensureUnlocked();
    await GrabVault.setPin('');
    $('keysStatus').textContent = _t('pin_removed');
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
