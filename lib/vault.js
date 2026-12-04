/* Bóveda de claves de API.
 *
 * Cada clave se guarda cifrada con AES-256-GCM en chrome.storage.local, en dos capas:
 *  1. Capa de equipo: una llave AES generada aquí, marcada "no exportable" y guardada en
 *     IndexedDB. Ningún script (ni esta extensión) puede leer sus bytes; solo usarla para
 *     descifrar dentro de este perfil de Chrome. Copiar chrome.storage a otro lado no sirve.
 *  2. Capa de PIN (opcional): una llave derivada del PIN con PBKDF2-SHA256 (600 000 vueltas).
 *     Vive solo en memoria mientras la página está abierta. Sin el PIN, aunque se copie el
 *     perfil completo del navegador, las claves no se pueden descifrar.
 *
 * La clave descifrada solo existe en memoria el tiempo justo para llamar al proveedor.
 */
const GrabVault = (() => {
  const DB_NAME = 'grabadora-vault';
  const STORE = 'keys';
  const PBKDF2_ITER = 600000;
  const CHECK_TEXT = 'grabadora-pin-ok';
  const te = new TextEncoder();
  const td = new TextDecoder();
  let pinKey = null; // CryptoKey derivada del PIN, solo en memoria

  const b64 = (buf) => {
    const bytes = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  function idb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbGet(k) {
    const db = await idb();
    return new Promise((resolve, reject) => {
      const q = db.transaction(STORE).objectStore(STORE).get(k);
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
    });
  }
  async function idbAdd(k, v) {
    const db = await idb();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).add(v, k); // add: si otra pestaña ya la creó, falla y usamos la existente
      tx.oncomplete = () => resolve(true);
      tx.onerror = (e) => { e.preventDefault(); resolve(false); };
      tx.onabort = () => resolve(false);
    });
  }

  async function deviceKey() {
    let k = await idbGet('device');
    if (k) return k;
    const fresh = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await idbAdd('device', fresh);
    return idbGet('device');
  }

  async function seal(key, bytes, aad) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, bytes);
    return { iv: b64(iv), ct: b64(ct) };
  }
  async function unseal(key, box, aad) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv), additionalData: te.encode(aad) }, key, unb64(box.ct));
    return new Uint8Array(pt);
  }

  async function derivePinKey(pin, saltB64, iter) {
    const base = await crypto.subtle.importKey('raw', te.encode(pin), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: unb64(saltB64), iterations: iter, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
    );
  }

  async function load() {
    const { vault } = await chrome.storage.local.get('vault');
    return vault && vault.v === 1 ? vault : { v: 1, pin: null, items: {} };
  }
  const save = (vault) => chrome.storage.local.set({ vault });

  async function encryptValue(vault, provider, plaintext) {
    let bytes = te.encode(plaintext);
    if (vault.pin) {
      if (!pinKey) throw new Error('Desbloquea con tu PIN primero');
      bytes = te.encode(JSON.stringify(await seal(pinKey, bytes, 'pin:' + provider)));
    }
    return seal(await deviceKey(), bytes, 'dev:' + provider);
  }

  async function decryptValue(vault, provider, box) {
    let bytes;
    try {
      bytes = await unseal(await deviceKey(), box, 'dev:' + provider);
    } catch (_) {
      throw new Error('No se pudo descifrar la clave guardada (¿se borraron los datos del navegador?). Vuelve a ponerla en Configurar IA.');
    }
    if (vault.pin) {
      if (!pinKey) throw new Error('Desbloquea con tu PIN primero');
      try {
        bytes = await unseal(pinKey, JSON.parse(td.decode(bytes)), 'pin:' + provider);
      } catch (_) {
        throw new Error('No se pudo descifrar la clave con este PIN.');
      }
    }
    return td.decode(bytes);
  }

  /** Estado público: nunca devuelve claves, solo una pista (últimos 4 caracteres). */
  async function status() {
    const vault = await load();
    const providers = {};
    for (const [p, it] of Object.entries(vault.items)) providers[p] = { hint: it.hint, at: it.at };
    return { hasPin: !!vault.pin, locked: !!vault.pin && !pinKey, providers };
  }

  async function unlock(pin) {
    const vault = await load();
    if (!vault.pin) return true;
    const key = await derivePinKey(pin, vault.pin.salt, vault.pin.iter);
    try {
      const ok = td.decode(await unseal(key, vault.pin.check, 'check'));
      if (ok !== CHECK_TEXT) throw new Error();
    } catch (_) {
      throw new Error('PIN incorrecto');
    }
    pinKey = key;
    return true;
  }

  function lock() { pinKey = null; }

  async function setKey(provider, plaintext) {
    const value = String(plaintext || '').trim();
    if (!value) throw new Error('La clave está vacía');
    const vault = await load();
    vault.items[provider] = { box: await encryptValue(vault, provider, value), hint: '…' + value.slice(-4), at: Date.now() };
    await save(vault);
  }

  async function getKey(provider) {
    const vault = await load();
    const it = vault.items[provider];
    if (!it) throw new Error('No hay clave guardada para este proveedor');
    return decryptValue(vault, provider, it.box);
  }

  async function removeKey(provider) {
    const vault = await load();
    delete vault.items[provider];
    await save(vault);
  }

  /** Pone, cambia o quita (newPin vacío) el PIN, re-cifrando todas las claves. */
  async function setPin(newPin) {
    const vault = await load();
    if (vault.pin && !pinKey) throw new Error('Desbloquea con tu PIN actual primero');
    const plain = {};
    for (const [p, it] of Object.entries(vault.items)) plain[p] = await decryptValue(vault, p, it.box);

    if (newPin) {
      if (String(newPin).length < 6) throw new Error('El PIN debe tener al menos 6 caracteres');
      const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
      const key = await derivePinKey(newPin, salt, PBKDF2_ITER);
      vault.pin = { salt, iter: PBKDF2_ITER, check: await seal(key, te.encode(CHECK_TEXT), 'check') };
      pinKey = key;
    } else {
      vault.pin = null;
      pinKey = null;
    }
    for (const [p, value] of Object.entries(plain)) {
      vault.items[p] = { box: await encryptValue(vault, p, value), hint: vault.items[p].hint, at: vault.items[p].at };
    }
    await save(vault);
  }

  return { status, unlock, lock, setKey, getKey, removeKey, setPin };
})();
