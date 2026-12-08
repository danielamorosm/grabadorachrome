/* Si silencias tu micrófono en la llamada (Google Meet, Microsoft Teams o Zoom en el navegador),
 * se silencia también en la grabación, y al reactivarlo vuelve a grabarse. Solo avisa de CAMBIOS:
 * el botón de micrófono del widget sigue funcionando por su cuenta.
 * Ninguna de estas apps tiene API para esto: se lee el botón de micrófono de su interfaz. */
(() => {
  if (window.__grabadoraMicSync) return;
  window.__grabadoraMicSync = true;

  const host = location.hostname;
  const APP = /(^|\.)meet\.google\.com$/.test(host) ? 'meet'
    : /(^|\.)teams\.(microsoft\.com|live\.com|cloud\.microsoft)$/.test(host) ? 'teams'
    : /(^|\.)zoom\.us$/.test(host) ? 'zoom'
    : null;
  if (!APP) return;

  const MIC_WORD = /micr[oó]fono|microphone|\bmic\b|audio|sonido/i;
  // La etiqueta del botón dice la acción que hará: "Reactivar" = ahora estás silenciado.
  const SAYS_UNMUTE = /^\s*(turn on|unmute|activar|reactivar|encender|volver a activar)\b/i;
  const SAYS_MUTE = /^\s*(turn off|mute|desactivar|silenciar|apagar)\b/i;

  const labelOf = (el) => (el.getAttribute('aria-label') || el.getAttribute('data-tooltip') || el.getAttribute('title') || '').trim();

  function fromLabel(label) {
    if (SAYS_UNMUTE.test(label)) return true;
    if (SAYS_MUTE.test(label)) return false;
    return null;
  }

  function visible(el) {
    return el.getClientRects().length > 0;
  }

  // ---- Google Meet: los botones de micrófono y cámara llevan data-is-muted ----
  function meet() {
    for (const el of document.querySelectorAll('[data-is-muted]')) {
      if (/micr[oó]fono|microphone/i.test(labelOf(el))) return el.getAttribute('data-is-muted') === 'true';
    }
    for (const el of document.querySelectorAll('button[aria-label], [role="button"][aria-label]')) {
      const l = labelOf(el);
      if (/micr[oó]fono|microphone/i.test(l)) { const m = fromLabel(l); if (m !== null) return m; }
    }
    return null;
  }

  // ---- Microsoft Teams: botón #microphone-button ("Mute (Ctrl+Shift+M)" / "Unmute ...") ----
  function teams() {
    const btn = document.querySelector('#microphone-button, [data-tid="microphone-button"], [data-inp="microphone-button"]');
    if (btn) {
      const state = (btn.getAttribute('data-state') || '').toLowerCase();
      if (state === 'mic-off') return true;
      if (state === 'mic') return false;
      const m = fromLabel(labelOf(btn));
      if (m !== null) return m;
      const pressed = btn.getAttribute('aria-pressed');
      if (pressed === 'true' || pressed === 'false') return pressed === 'false'; // pulsado = micrófono encendido
    }
    return generic();
  }

  // ---- Zoom (cliente web): "mute my microphone" / "unmute my microphone" ----
  function zoom() {
    const btn = document.querySelector('.join-audio-container__btn, [class*="join-audio-container"] button');
    if (btn) { const m = fromLabel(labelOf(btn)); if (m !== null) return m; }
    return generic();
  }

  // Respaldo: cualquier botón visible cuya etiqueta hable de micrófono/audio y diga la acción
  function generic() {
    for (const el of document.querySelectorAll('button[aria-label], [role="button"][aria-label], button[title]')) {
      const l = labelOf(el);
      if (!MIC_WORD.test(l) || !visible(el)) continue;
      if (/(join|unirse|conectar|connect|settings|configuraci|opciones|options|speaker|altavoz)/i.test(l)) continue;
      const m = fromLabel(l);
      if (m !== null) return m;
    }
    return null;
  }

  const DETECT = { meet, teams, zoom }[APP];

  // ---- solo trabaja mientras esta pestaña se está grabando ----
  let recording = false;
  let last = null;
  let timer = null;

  function check() {
    if (!chrome.runtime || !chrome.runtime.id) { stop(); return; } // extensión recargada
    let muted = null;
    try { muted = DETECT(); } catch (_) {}
    if (muted === null || muted === last) return; // sin botón (p. ej. en otro marco de la página)
    last = muted;
    console.debug(`[Grabadora] micrófono en ${APP}: ${muted ? 'silenciado' : 'activo'}`);
    chrome.runtime.sendMessage({ type: 'CALL_MIC', muted, app: APP }).catch(() => {});
  }

  function stop() {
    clearInterval(timer);
    timer = null;
  }

  function setRecording(st, myTabId) {
    const on = !!st && (st.status === 'recording' || st.status === 'paused') && (myTabId == null || st.tabId === myTabId);
    if (on === recording) return;
    recording = on;
    last = null; // al empezar a grabar se manda el estado actual
    if (on) { check(); timer = setInterval(check, 400); } else stop();
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'STATE') setRecording(msg.state, null); // el SW solo envía STATE a la pestaña grabada
  });
  const syncState = () => chrome.runtime.sendMessage({ type: 'GET_STATE' }).then((r) => r && setRecording(r.state, r.tabId)).catch(() => {});
  syncState();
  const poll = setInterval(() => {
    if (!chrome.runtime || !chrome.runtime.id) { clearInterval(poll); stop(); return; }
    syncState();
  }, 10000);
})();
