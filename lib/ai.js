/* Llamadas directas a las APIs de IA (sin servidor intermedio) con la clave del usuario.
 * La extensión no tiene paso de compilación, así que se usa fetch directo en lugar de los SDK.
 * Gemini y OpenAI pueden transcribir audio; Claude no acepta audio, así que solo analiza texto. */
const AI_PROVIDERS = {
  gemini: {
    label: 'Gemini (Google)', short: 'Gemini', canTranscribe: true,
    keyUrl: 'https://aistudio.google.com/app/apikey', keyPlaceholder: 'AIza…',
    defaultModel: 'gemini-3.5-flash-lite',
  },
  openai: {
    label: 'ChatGPT (OpenAI)', short: 'ChatGPT', canTranscribe: true,
    keyUrl: 'https://platform.openai.com/api-keys', keyPlaceholder: 'sk-…',
    defaultModel: 'gpt-5-mini', defaultTranscribeModel: 'gpt-4o-transcribe',
  },
  claude: {
    label: 'Claude (Anthropic)', short: 'Claude', canTranscribe: false,
    keyUrl: 'https://console.anthropic.com/settings/keys', keyPlaceholder: 'sk-ant-…',
    defaultModel: 'claude-opus-5-5',
  },
};

const GrabAI = (() => {
  const GEMINI = 'https://generativelanguage.googleapis.com';
  const ANTHROPIC_VERSION = '2026-10-21';
  // Modelos de Claude que aceptan el respaldo automático del servidor si el modelo rechaza la petición.
  const CLAUDE_FALLBACK_MODELS = ['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5'];

  async function apiError(r, provider) {
    let detail = '';
    try {
      const j = await r.json();
      const e = j.error || j;
      detail = typeof e === 'string' ? e : (e.message || '');
    } catch (_) {}
    const label = AI_PROVIDERS[provider].short;
    const base = r.status === 401 || r.status === 403 ? 'la clave no es válida o no tiene permiso'
      : r.status === 429 ? 'límite de uso alcanzado o cuenta sin saldo'
      : r.status === 413 ? 'el archivo es demasiado grande'
      : r.status === 404 ? 'modelo o recurso no encontrado (revisa el nombre del modelo)'
      : `error ${r.status}`;
    return new Error(`${label}: ${base}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`);
  }

  // ---------- Probar clave / listar modelos ----------
  async function listModels(provider, key) {
    if (provider === 'gemini') {
      const r = await fetch(`${GEMINI}/v1beta/models?pageSize=1000`, { headers: { 'x-goog-api-key': key } });
      if (!r.ok) throw await apiError(r, provider);
      const j = await r.json();
      return (j.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => m.name.replace(/^models\//, ''));
    }
    if (provider === 'openai') {
      const r = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key}` } });
      if (!r.ok) throw await apiError(r, provider);
      const j = await r.json();
      return (j.data || []).map((m) => m.id).sort();
    }
    const r = await fetch('https://api.anthropic.com/v1/models?limit=100', { headers: claudeHeaders(key) });
    if (!r.ok) throw await apiError(r, provider);
    const j = await r.json();
    return (j.data || []).map((m) => m.id);
  }

  // ---------- Gemini ----------
  async function geminiUpload(key, blob, displayName, signal) {
    const start = await fetch(`${GEMINI}/upload/v1beta/files`, {
      method: 'POST',
      signal,
      headers: {
        'x-goog-api-key': key,
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(blob.size),
        'X-Goog-Upload-Header-Content-Type': blob.type || 'audio/mpeg',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ file: { display_name: displayName } }),
    });
    if (!start.ok) throw await apiError(start, 'gemini');
    const uploadUrl = start.headers.get('x-goog-upload-url');
    if (!uploadUrl) throw new Error('Gemini no devolvió la dirección de subida');
    const up = await fetch(uploadUrl, {
      method: 'POST',
      signal,
      headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
      body: blob,
    });
    if (!up.ok) throw await apiError(up, 'gemini');
    let { file } = await up.json();
    // Esperar a que Google termine de procesar el audio.
    for (let i = 0; file.state === 'PROCESSING' && i < 120; i++) {
      await new Promise((res) => setTimeout(res, 2000));
      if (signal && signal.aborted) throw new DOMException('Cancelado', 'AbortError');
      const r = await fetch(`${GEMINI}/v1beta/${file.name}`, { headers: { 'x-goog-api-key': key }, signal });
      if (!r.ok) throw await apiError(r, 'gemini');
      file = await r.json();
    }
    if (file.state === 'FAILED') throw new Error('Gemini no pudo procesar el audio');
    return file;
  }

  async function geminiDelete(key, name) {
    await fetch(`${GEMINI}/v1beta/${name}`, { method: 'DELETE', headers: { 'x-goog-api-key': key } });
  }

  async function geminiGenerate(key, model, parts, signal, config) {
    const r = await fetch(`${GEMINI}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      signal,
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ contents: [{ role: 'user', parts }] }, config ? { generationConfig: config } : {})),
    });
    if (!r.ok) throw await apiError(r, 'gemini');
    const j = await r.json();
    if (j.promptFeedback && j.promptFeedback.blockReason) throw new Error(`Gemini rechazó la petición (${j.promptFeedback.blockReason})`);
    const c = (j.candidates || [])[0];
    const text = c && c.content ? (c.content.parts || []).map((p) => p.text || '').join('') : '';
    if (!text) throw new Error(`Gemini no devolvió texto${c && c.finishReason ? ` (${c.finishReason})` : ''}`);
    if (c.finishReason === 'MAX_TOKENS') return text + '\n\n[Respuesta cortada por longitud]';
    return text;
  }

  // ---------- OpenAI ----------
  async function openaiTranscribe(key, model, blob, prompt, signal) {
    const fd = new FormData();
    fd.append('file', blob, 'audio.mp3');
    fd.append('model', model);
    const verbose = /^whisper/i.test(model);
    fd.append('response_format', verbose ? 'verbose_json' : 'json');
    if (prompt) fd.append('prompt', prompt.slice(0, 800));
    const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST', signal, headers: { Authorization: `Bearer ${key}` }, body: fd,
    });
    if (!r.ok) throw await apiError(r, 'openai');
    const j = await r.json();
    return { text: j.text || '', segments: verbose ? (j.segments || []) : null };
  }

  async function openaiChat(key, model, prompt, signal) {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }] }),
    });
    if (!r.ok) throw await apiError(r, 'openai');
    const j = await r.json();
    const ch = (j.choices || [])[0];
    const text = ch && ch.message ? ch.message.content || '' : '';
    if (!text) throw new Error(`ChatGPT no devolvió texto${ch && ch.finish_reason ? ` (${ch.finish_reason})` : ''}`);
    return ch.finish_reason === 'length' ? text + '\n\n[Respuesta cortada por longitud]' : text;
  }

  // ---------- Claude (Messages API, streaming) ----------
  function claudeHeaders(key, extra) {
    return Object.assign({
      'x-api-key': key,
      'anthropic-version': ANTHROPIC_VERSION,
      'anthropic-dangerous-direct-browser-access': 'true',
      'content-type': 'application/json',
    }, extra || {});
  }

  async function claudeChat(key, model, prompt, signal) {
    const fallback = CLAUDE_FALLBACK_MODELS.includes(model);
    const body = { model, max_tokens: 64000, stream: true, messages: [{ role: 'user', content: prompt }] };
    if (fallback) body.fallbacks = 'default';
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal,
      headers: claudeHeaders(key, fallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : null),
      body: JSON.stringify(body),
    });
    if (!r.ok) throw await apiError(r, 'claude');

    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let text = '';
    let stop = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        let ev;
        try { ev = JSON.parse(line.slice(5)); } catch (_) { continue; }
        if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') text += ev.delta.text;
        else if (ev.type === 'message_delta' && ev.delta) stop = ev.delta.stop_reason || stop;
        else if (ev.type === 'error') throw new Error('Claude: ' + ((ev.error && ev.error.message) || 'error en la respuesta'));
      }
    }
    if (stop === 'refusal') throw new Error('Claude rechazó la petición por sus filtros de seguridad.');
    if (!text) throw new Error('Claude no devolvió texto');
    return stop === 'max_tokens' ? text + '\n\n[Respuesta cortada por longitud]' : text;
  }

  function chat(provider, key, model, prompt, signal) {
    if (provider === 'gemini') return geminiGenerate(key, model, [{ text: prompt }], signal);
    if (provider === 'openai') return openaiChat(key, model, prompt, signal);
    return claudeChat(key, model, prompt, signal);
  }

  return { listModels, geminiUpload, geminiDelete, geminiGenerate, openaiTranscribe, chat };
})();
