/* Detecta el fin de una llamada de Google Meet y avisa al service worker.
 * El SW solo actúa si esta pestaña es la que se está grabando y la opción está activa. */
(() => {
  if (window.__grabadoraMeetDetector) return;
  window.__grabadoraMeetDetector = true;

  const MEETING_PATH = /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}(\/|$)/i;
  const LEAVE_SELECTORS = [
    'button[jsname="CQylAd"]',
    '[aria-label*="Leave call" i]',
    '[aria-label*="Salir de la llamada" i]',
    '[aria-label*="Abandonar la llamada" i]',
    '[aria-label*="Dejar la llamada" i]',
    '[aria-label*="Colgar" i]',
    '[data-tooltip*="Leave call" i]',
    '[data-tooltip*="Salir de la llamada" i]',
  ].join(',');
  const LEFT_TEXT = /(you left the meeting|saliste de la reuni[oó]n|has salido de la reuni[oó]n|abandonaste la reuni[oó]n|the call has ended|la llamada ha finalizado|se ha quitado|you've been removed|te han quitado)/i;

  let wasInCall = false;
  let missingSince = 0;
  let reported = false;

  function inCall() {
    return !!document.querySelector(LEAVE_SELECTORS);
  }

  function leftScreenVisible() {
    const main = document.querySelector('[role="main"]') || document.body;
    const text = (main && main.innerText) ? main.innerText.slice(0, 3000) : '';
    return LEFT_TEXT.test(text);
  }

  function hasLiveVideo() {
    return [...document.querySelectorAll('video')].some((v) => {
      const s = v.srcObject;
      return s && typeof s.getTracks === 'function' && s.getTracks().some((t) => t.readyState === 'live');
    });
  }

  function report(why) {
    if (reported) return;
    reported = true;
    chrome.runtime.sendMessage({ type: 'MEET_ENDED', why }).catch(() => {});
  }

  function tick() {
    if (!chrome.runtime || !chrome.runtime.id) { clearInterval(timer); return; } // extensión recargada
    const onMeetingUrl = MEETING_PATH.test(location.pathname);
    if (inCall()) {
      wasInCall = true;
      missingSince = 0;
      reported = false; // si vuelve a entrar, se puede volver a reportar
      return;
    }
    if (!wasInCall) return;
    if (!onMeetingUrl) return report('url');
    if (leftScreenVisible()) return report('left-screen');
    if (!missingSince) missingSince = Date.now();
    else if (Date.now() - missingSince > 4000 && !hasLiveVideo()) report('button-gone');
    else if (Date.now() - missingSince > 20000) report('button-gone-long');
  }

  // ---------- participantes (mejor esfuerzo: Meet no expone una API, se leen del DOM) ----------
  const UI_WORDS = /^(tú|tu|you|yo|me|presentando|presenting|presentation|presentación|fijar|pin|más opciones|more options|silenciar|mute|muted|silenciado|\(tú\)|\(you\)|.*\b(presenta|presenting|is presenting)\b.*)$/i;
  const seen = new Set();

  function cleanName(t) {
    t = (t || '').replace(/\s+/g, ' ').trim();
    if (t.length < 2 || t.length > 50) return null;
    if (UI_WORDS.test(t) || /^[\d:\s]+$/.test(t) || /[{}<>]/.test(t)) return null;
    return t;
  }

  function firstLeafText(el) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const p = n.parentElement;
      if (!p || p.closest('button,[role="button"],[aria-hidden="true"]')) continue;
      const name = cleanName(n.textContent);
      if (name) return name;
    }
    return null;
  }

  const tileNames = new Map(); // participant-id -> nombre

  function tileName(tile) {
    const selfEl = tile.matches('[data-self-name]') ? tile : tile.querySelector('[data-self-name]');
    if (selfEl) {
      const n = cleanName(selfEl.getAttribute('data-self-name'));
      if (n) return n;
    }
    return firstLeafText(tile);
  }

  function collectParticipants() {
    const self = document.querySelector('[data-self-name]');
    if (self) { const n = cleanName(self.getAttribute('data-self-name')); if (n) seen.add(n); }
    document.querySelectorAll('[data-participant-id]').forEach((tile) => {
      const n = tileName(tile);
      if (n) { seen.add(n); tileNames.set(tile.getAttribute('data-participant-id'), n); }
    });
    document.querySelectorAll('[role="list"][aria-label*="articipant" i] [role="listitem"], [role="list"][aria-label*="ersonas" i] [role="listitem"]').forEach((li) => {
      const n = cleanName(li.getAttribute('aria-label')) || firstLeafText(li);
      if (n) seen.add(n);
    });
    const names = [...seen].slice(0, 40);
    // Se envía siempre (barato): así llega aunque la grabación empiece después de entrar a la llamada
    if (names.length) {
      chrome.runtime.sendMessage({ type: 'MEET_PARTICIPANTS', names }).catch(() => {});
    }
  }

  // ---------- ¿quién está hablando? ----------
  // Meet anima un indicador de audio (barritas) dentro del recuadro de quien habla. No hay API:
  // contamos cambios de atributos en elementos pequeños dentro de cada [data-participant-id].
  const activity = new Map();   // participant-id -> mutaciones en la ventana actual
  const history = new Map();    // participant-id -> [bool, bool, bool] últimas ventanas
  const smallCache = new WeakMap();
  let observer = null;

  function isSmall(el) {
    const c = smallCache.get(el);
    if (c && Date.now() - c.at < 5000) return c.small;
    const r = el.getBoundingClientRect();
    const small = r.width > 0 && r.width <= 64 && r.height <= 64;
    smallCache.set(el, { small, at: Date.now() });
    return small;
  }

  function startObserver() {
    if (observer) return;
    observer = new MutationObserver((muts) => {
      for (const m of muts) {
        const el = m.target;
        if (!(el instanceof Element) || el.tagName === 'VIDEO' || el.tagName === 'CANVAS') continue;
        const tile = el.closest('[data-participant-id]');
        if (!tile || el === tile || !isSmall(el)) continue;
        const id = tile.getAttribute('data-participant-id');
        activity.set(id, (activity.get(id) || 0) + 1);
      }
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
  }

  function stopObserver() {
    if (observer) observer.disconnect();
    observer = null;
    activity.clear();
    history.clear();
  }

  function speakingNow() {
    const names = [];
    const ids = new Set([...activity.keys(), ...history.keys()]);
    for (const id of ids) {
      const h = history.get(id) || [];
      h.push((activity.get(id) || 0) >= 2);
      while (h.length > 3) h.shift();
      history.set(id, h);
      if (h.filter(Boolean).length >= 2) {
        let name = tileNames.get(id);
        if (!name) {
          const tile = document.querySelector(`[data-participant-id="${CSS.escape(id)}"]`);
          name = tile && tileName(tile);
          if (name) tileNames.set(id, name);
        }
        if (name && !names.includes(name)) names.push(name);
      }
    }
    activity.clear();
    return names;
  }

  // ---------- subtítulos de Meet (CC): nombre + texto ----------
  const CAPTION_REGION = '[role="region"][aria-label*="aption" i], [role="region"][aria-label*="ubtítul" i], [role="region"][aria-label*="ubtitul" i], div[jsname="dsyhDe"]';
  const blockIds = new WeakMap();
  const sentText = new Map();
  let blockSeq = 0;

  function captionBlocks(region) {
    const blocks = new Set();
    region.querySelectorAll('img').forEach((img) => {
      let el = img.parentElement;
      while (el && el !== region) {
        const lines = (el.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
        if (lines.length >= 2) { blocks.add(el); break; }
        el = el.parentElement;
      }
    });
    return [...blocks];
  }

  function readCaptions() {
    const region = document.querySelector(CAPTION_REGION);
    if (!region) return { found: false, updates: [] };
    const updates = [];
    for (const b of captionBlocks(region)) {
      const lines = (b.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
      const name = cleanName(lines[0]) || lines[0];
      const text = lines.slice(1).join(' ').trim();
      if (!text) continue;
      let id = blockIds.get(b);
      if (!id) { id = `c${Date.now().toString(36)}${blockSeq++}`; blockIds.set(b, id); }
      if (sentText.get(id) !== text) {
        sentText.set(id, text);
        updates.push({ id, name, text });
      }
    }
    return { found: true, updates };
  }

  // ---------- envío al grabador (solo mientras esta pestaña se graba) ----------
  let recording = false;
  const shared = (window.__grabadoraMeet = { speaking: [], captions: false, at: 0 });

  function setRecording(st, myTabId) {
    const on = !!st && (st.status === 'recording' || st.status === 'paused') && (myTabId == null || st.tabId === myTabId);
    if (on === recording) return;
    recording = on;
    if (on) { collectParticipants(); startObserver(); } else stopObserver();
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'STATE') setRecording(msg.state, null); // el SW solo envía STATE a la pestaña grabada
  });
  const syncState = () => chrome.runtime.sendMessage({ type: 'GET_STATE' }).then((r) => r && setRecording(r.state, r.tabId)).catch(() => {});
  syncState();
  setInterval(() => { if (chrome.runtime && chrome.runtime.id) syncState(); }, 10000);

  setInterval(() => {
    if (!recording || !chrome.runtime || !chrome.runtime.id) return;
    const speaking = speakingNow();
    const cap = readCaptions();
    shared.speaking = speaking;
    shared.captions = cap.found;
    shared.at = Date.now();
    if (speaking.length || cap.updates.length) {
      chrome.runtime.sendMessage({ type: 'MEET_ACTIVITY', speaking, captions: cap.updates }).catch(() => {});
    }
  }, 400);

  const timer = setInterval(tick, 1000);
  setInterval(() => { if (wasInCall && chrome.runtime && chrome.runtime.id) collectParticipants(); }, 8000);
})();
