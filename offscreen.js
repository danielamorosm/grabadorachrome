/* Offscreen document: aquí vive la grabación. Es independiente del popup, así que
 * cerrar el popup/sidebar NO detiene nada. Solo se cierra cuando el service worker lo decide. */

let session = null;

function send(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {});
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.target !== 'offscreen') return;
  if (msg.texts) Object.assign(I18N_OVERRIDES, msg.texts); // textos traducidos (aquí no hay chrome.i18n)
  const handlers = {
    start: () => start(msg),
    stop: () => stop(msg.reason || 'user').then(() => ({ ok: true })),
    pause: () => setPaused(msg.value),
    mic: () => setMicMuted(msg.muted),
    participants: () => setParticipants(msg.names),
    meet: () => onMeetActivity(msg),
    export: () => doExport(msg),
    revoke: () => { try { URL.revokeObjectURL(msg.url); } catch (_) {} return { ok: true }; },
    ping: () => ({ ok: true, recording: !!session }),
  };
  const h = handlers[msg.type];
  if (!h) return;
  Promise.resolve()
    .then(h)
    .then((r) => sendResponse(r || { ok: true }))
    .catch((err) => {
      console.error('[offscreen]', msg.type, err);
      sendResponse({ ok: false, error: String((err && err.message) || err) });
    });
  return true;
});

async function markInterrupted() {
  const all = await GrabadoraDB.listRecordings();
  for (const r of all) {
    if (r.status === 'recording') await GrabadoraDB.updateRecording(r.id, { status: 'interrupted', endedAt: r.endedAt || Date.now() });
  }
}

function buildGraph(rate, tabStream, micStream) {
  const ctx = rate ? new AudioContext({ sampleRate: rate }) : new AudioContext();
  const tabSrc = ctx.createMediaStreamSource(tabStream); // puede lanzar si el navegador no remuestrea
  const micSrc = micStream ? ctx.createMediaStreamSource(micStream) : null;
  return { ctx, tabSrc, micSrc };
}

async function start({ streamId, recId, title, url, settings }) {
  if (session) throw new Error(_t('err_busyOffscreen'));
  await markInterrupted();

  const tabStream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false,
  });

  let micStream = null;
  let micError = null;
  if (settings.includeMic) {
    try {
      const id = settings.micDeviceId;
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: id && id !== 'default' ? { exact: id } : undefined,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (e) {
      // Si el dispositivo elegido ya no existe, reintenta con el predeterminado
      if (e.name === 'OverconstrainedError' || e.name === 'NotFoundError') {
        try {
          micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        } catch (e2) { micError = e2.name || String(e2); }
      } else {
        micError = e.name || String(e);
      }
    }
  }

  // Al capturar la pestaña Chrome la silencia: la reproducimos de vuelta para seguir oyendo la llamada.
  const monitorCtx = new AudioContext();
  monitorCtx.createMediaStreamSource(tabStream).connect(monitorCtx.destination);

  const rate = QUALITY_RATES[settings.quality] || 16000;
  let g;
  try { g = buildGraph(rate, tabStream, micStream); }
  catch (e) { console.warn('Remuestreo no soportado, usando la tasa nativa', e); g = buildGraph(0, tabStream, micStream); }
  const { ctx, tabSrc, micSrc } = g;

  await ctx.audioWorklet.addModule('pcm-worklet.js');
  const worklet = new AudioWorkletNode(ctx, 'pcm-recorder', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount: 1,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
  });

  const tabGain = ctx.createGain();
  const tabAnalyser = ctx.createAnalyser();
  tabAnalyser.fftSize = 1024;
  tabSrc.connect(tabGain);
  tabGain.connect(worklet);
  tabGain.connect(tabAnalyser);

  let micGain = null;
  let micAnalyser = null;
  if (micSrc) {
    micGain = ctx.createGain();
    micAnalyser = ctx.createAnalyser();
    micAnalyser.fftSize = 1024;
    micSrc.connect(micGain);
    micGain.connect(worklet);
    micGain.connect(micAnalyser);
  }

  const mute = ctx.createGain();
  mute.gain.value = 0;
  worklet.connect(mute).connect(ctx.destination);

  const startedAt = Date.now();
  await GrabadoraDB.putRecording({
    id: recId, title, url, startedAt, endedAt: null,
    sampleRate: ctx.sampleRate, samples: 0, chunks: 0, status: 'recording',
  });

  session = {
    recId, ctx, monitorCtx, tabStream, micStream, worklet, tabGain, micGain, tabAnalyser, micAnalyser,
    pending: [], pendingSamples: 0, seq: 0, samples: 0,
    writeChain: Promise.resolve(), flushWaiter: null, stopping: false, paused: false,
    chunkSamples: ctx.sampleRate * 5,
    voice: [], voiceCur: null, talk: { me: 0, others: 0 }, participants: [],
    speakers: [], speakerCur: new Map(), speakerTalk: {}, captions: new Map(),
  };

  worklet.port.onmessage = (e) => {
    const m = e.data;
    if (!session) return;
    if (m.type === 'pcm') {
      const arr = new Int16Array(m.data);
      session.pending.push(arr);
      session.pendingSamples += arr.length;
      if (session.pendingSamples >= session.chunkSamples) persist();
    } else if (m.type === 'flushed' && session.flushWaiter) {
      session.flushWaiter();
      session.flushWaiter = null;
    }
  };

  const track = tabStream.getAudioTracks()[0];
  if (track) track.addEventListener('ended', () => stop('tab-ended'));

  const buf = new Float32Array(1024);
  const rms = (an) => {
    if (!an) return 0;
    an.getFloatTimeDomainData(buf);
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    return Math.min(1, Math.sqrt(Math.sqrt(s / buf.length)) * 1.6);
  };
  session.levelTimer = setInterval(() => {
    if (!session || session.stopping) return;
    const tab = session.paused ? 0 : rms(tabAnalyser);
    const mic = session.paused || (micGain && micGain.gain.value === 0) ? 0 : rms(micAnalyser);
    if (!session.paused) { trackVoice(mic, tab); closeStaleSpeakers(); }
    send({ type: 'LEVEL', tab, mic });
  }, 200);

  return { ok: true, micOk: !!micStream, micError, sampleRate: ctx.sampleRate, startedAt };
}

function persist() {
  const s = session;
  if (!s || !s.pendingSamples) return s ? s.writeChain : Promise.resolve();
  const merged = new Int16Array(s.pendingSamples);
  let off = 0;
  for (const a of s.pending) { merged.set(a, off); off += a.length; }
  s.pending = [];
  s.pendingSamples = 0;
  const seq = s.seq++;
  s.samples += merged.length;
  const samples = s.samples;
  const recId = s.recId;
  s.writeChain = s.writeChain
    .then(() => GrabadoraDB.addChunk(recId, seq, merged.buffer))
    .then(() => GrabadoraDB.updateRecording(recId, { samples, chunks: seq + 1, endedAt: Date.now(), ...voiceMeta(s) }))
    .catch((err) => console.error('Error guardando audio', err));
  return s.writeChain;
}

async function stop(reason) {
  const s = session;
  if (!s || s.stopping) return;
  s.stopping = true;
  clearInterval(s.levelTimer);

  await new Promise((resolve) => {
    s.flushWaiter = resolve;
    s.worklet.port.postMessage({ type: 'stop' });
    setTimeout(resolve, 1500);
  });
  await persist();
  await s.writeChain;
  closeVoice(s);
  closeStaleSpeakers(true);
  await GrabadoraDB.updateRecording(s.recId, { status: 'complete', endedAt: Date.now(), samples: s.samples, chunks: s.seq, ...voiceMeta(s) });

  s.tabStream.getTracks().forEach((t) => t.stop());
  if (s.micStream) s.micStream.getTracks().forEach((t) => t.stop());
  try { await s.ctx.close(); } catch (_) {}
  try { await s.monitorCtx.close(); } catch (_) {}

  session = null;
  send({ type: 'RECORDING_STOPPED', recId: s.recId, reason });
}

// ---------- quién habla: Tú (micrófono) vs Otros (audio de la llamada) ----------
const VOICE_ON = 0.22;     // nivel (escala del vúmetro) a partir del cual consideramos voz
const VOICE_GAP = 1.5;     // s de silencio que cierran un segmento
const VOICE_MIN = 1.0;     // s mínimos para guardar un segmento

function recordedSeconds(s) {
  return (s.samples + s.pendingSamples) / s.ctx.sampleRate;
}

function trackVoice(mic, tab) {
  const s = session;
  const t = recordedSeconds(s);
  const me = mic > VOICE_ON && mic > tab * 0.8; // evita contar el eco de los altavoces como tu voz
  const others = tab > VOICE_ON;
  if (me) s.talk.me += 0.2;
  if (others) s.talk.others += 0.2;
  const who = me && others ? 'both' : me ? 'me' : others ? 'others' : null;
  const cur = s.voiceCur;
  if (!who) {
    if (cur && t - cur.last > VOICE_GAP) closeVoice(s);
    return;
  }
  if (cur && cur.who === who) { cur.last = t; return; }
  if (cur && who === 'both') { cur.last = t; return; } // solapes cortos: se quedan con quien ya hablaba
  closeVoice(s);
  s.voiceCur = { who, start: t, last: t };
}

function closeVoice(s) {
  const cur = s.voiceCur;
  s.voiceCur = null;
  if (!cur || cur.last - cur.start < VOICE_MIN) return;
  const prev = s.voice[s.voice.length - 1];
  const seg = { who: cur.who === 'both' ? 'me' : cur.who, start: Math.round(cur.start * 10) / 10, end: Math.round(cur.last * 10) / 10 };
  if (prev && prev.who === seg.who && seg.start - prev.end < VOICE_GAP * 2) prev.end = seg.end;
  else s.voice.push(seg);
}

function voiceMeta(s) {
  const speakerTalk = {};
  for (const [k, v] of Object.entries(s.speakerTalk)) speakerTalk[k] = Math.round(v);
  return {
    voice: s.voice.slice(),
    talk: { me: Math.round(s.talk.me), others: Math.round(s.talk.others) },
    participants: s.participants.slice(),
    speakers: s.speakers.slice(),
    speakerTalk,
    captions: [...s.captions.values()].sort((a, b) => a.t - b.t),
  };
}

// ---------- Google Meet: quién habla (por nombre) y subtítulos ----------
function onMeetActivity({ speaking = [], captions = [] }) {
  const s = session;
  if (!s || s.stopping) return { ok: false };
  const t = recordedSeconds(s);
  if (!s.paused) {
    for (const name of speaking) {
      if (!s.participants.includes(name)) s.participants.push(name);
      const cur = s.speakerCur.get(name);
      if (cur && t - cur.last <= VOICE_GAP) {
        s.speakerTalk[name] = (s.speakerTalk[name] || 0) + Math.min(1, t - cur.last);
        cur.last = t;
      } else {
        if (cur) closeSpeaker(s, name);
        s.speakerCur.set(name, { start: Math.max(0, t - 0.4), last: t });
      }
    }
  }
  for (const c of captions) {
    const prev = s.captions.get(c.id);
    if (prev) { prev.text = c.text; prev.name = c.name || prev.name; }
    else s.captions.set(c.id, { name: c.name, text: c.text, t: Math.round(t * 10) / 10 });
  }
  return { ok: true };
}

function closeSpeaker(s, name) {
  const cur = s.speakerCur.get(name);
  s.speakerCur.delete(name);
  if (!cur || cur.last - cur.start < 0.8) return;
  const seg = { who: name, start: Math.round(cur.start * 10) / 10, end: Math.round(cur.last * 10) / 10 };
  for (let i = s.speakers.length - 1; i >= 0 && i >= s.speakers.length - 6; i--) {
    const p = s.speakers[i];
    if (p.who === name && seg.start - p.end < VOICE_GAP * 2) { p.end = seg.end; return; }
  }
  s.speakers.push(seg);
}

function closeStaleSpeakers(force) {
  const s = session;
  if (!s) return;
  const t = recordedSeconds(s);
  for (const [name, cur] of [...s.speakerCur]) if (force || t - cur.last > VOICE_GAP) closeSpeaker(s, name);
}

function setParticipants(names) {
  if (!session) return { ok: false };
  for (const n of names || []) if (n && !session.participants.includes(n)) session.participants.push(n);
  return { ok: true };
}

function setPaused(value) {
  if (!session) throw new Error(_t('err_noSession'));
  session.paused = !!value;
  session.worklet.port.postMessage({ type: 'pause', value: !!value });
  return { ok: true };
}

function setMicMuted(muted) {
  if (!session) throw new Error(_t('err_noSession'));
  if (session.micGain) session.micGain.gain.value = muted ? 0 : 1;
  return { ok: true };
}

async function doExport({ recId, format, kbps }) {
  const { blob, rec } = await exportRecordingBlob(recId, format, kbps, (pct) =>
    send({ type: 'EXPORT_PROGRESS', recId, pct })
  );
  const url = URL.createObjectURL(blob);
  // Seguridad: revocar en 10 min por si nunca llega la confirmación de descarga
  setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 10 * 60 * 1000);
  return { ok: true, url, baseName: buildBaseName(rec), size: blob.size };
}
