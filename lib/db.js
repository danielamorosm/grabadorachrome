/* Helper IndexedDB compartido (offscreen, páginas de la extensión y workers).
 * Stores:
 *   recordings: { id, title, url, startedAt, endedAt, sampleRate, samples, status, chunks }
 *   chunks:     { recId, seq, data: ArrayBuffer (PCM Int16 mono) }  key: [recId, seq]
 */
const GrabadoraDB = (() => {
  const NAME = 'grabadora';
  const VERSION = 1;
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('recordings')) {
          db.createObjectStore('recordings', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('chunks')) {
          db.createObjectStore('chunks', { keyPath: ['recId', 'seq'] });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbPromise = null; reject(req.error); };
    });
    return dbPromise;
  }

  function wrap(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function done(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error(typeof _t === 'function' ? _t('err_txAborted') : 'Transaction aborted'));
    });
  }

  async function putRecording(rec) {
    const db = await open();
    const tx = db.transaction('recordings', 'readwrite');
    tx.objectStore('recordings').put(rec);
    return done(tx);
  }

  async function getRecording(id) {
    const db = await open();
    return wrap(db.transaction('recordings').objectStore('recordings').get(id));
  }

  async function updateRecording(id, patch) {
    const db = await open();
    const tx = db.transaction('recordings', 'readwrite');
    const store = tx.objectStore('recordings');
    const rec = await wrap(store.get(id));
    if (rec) store.put(Object.assign(rec, patch));
    await done(tx);
    return rec;
  }

  async function listRecordings() {
    const db = await open();
    const all = await wrap(db.transaction('recordings').objectStore('recordings').getAll());
    return all.sort((a, b) => b.startedAt - a.startedAt);
  }

  async function addChunk(recId, seq, data) {
    const db = await open();
    const tx = db.transaction('chunks', 'readwrite');
    tx.objectStore('chunks').put({ recId, seq, data });
    return done(tx);
  }

  /** Itera los chunks en orden, en lotes, sin mantener transacciones abiertas durante el callback. */
  async function forEachChunk(recId, cb, batch = 40) {
    const db = await open();
    let from = 0;
    for (;;) {
      const range = IDBKeyRange.bound([recId, from], [recId, Infinity]);
      const rows = await wrap(db.transaction('chunks').objectStore('chunks').getAll(range, batch));
      if (!rows.length) break;
      for (const row of rows) await cb(row.data, row.seq);
      from = rows[rows.length - 1].seq + 1;
      if (rows.length < batch) break;
    }
  }

  async function deleteRecording(id) {
    const db = await open();
    const tx = db.transaction(['recordings', 'chunks'], 'readwrite');
    tx.objectStore('recordings').delete(id);
    tx.objectStore('chunks').delete(IDBKeyRange.bound([id, 0], [id, Infinity]));
    return done(tx);
  }

  return { open, putRecording, getRecording, updateRecording, listRecordings, addChunk, forEachChunk, deleteRecording };
})();

if (typeof self !== 'undefined') self.GrabadoraDB = GrabadoraDB;
