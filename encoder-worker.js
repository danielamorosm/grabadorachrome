/* Worker de exportación: lee los chunks PCM de IndexedDB y produce WAV o MP3 por streaming. */
importScripts('lib/db.js', 'vendor/lame.min.js');

function wavHeader(sampleRate, numSamples) {
  const dataSize = numSamples * 2;
  const buf = new ArrayBuffer(44);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataSize, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, dataSize, true);
  return buf;
}

self.onmessage = async (e) => {
  const { jobId, recId, format, kbps = 64, start = 0, end = Infinity, errNotFound } = e.data;
  try {
    const rec = await GrabadoraDB.getRecording(recId);
    if (!rec) throw new Error(errNotFound || 'Recording not found');
    const total = Math.max(1, Math.min(rec.samples || 1, end) - start);
    let pos = 0; // muestra inicial del chunk actual
    /** Recorta el chunk al rango [start, end); null si queda fuera. */
    const clip = (data) => {
      const pcm = new Int16Array(data);
      const s = pos, e2 = pos + pcm.length;
      pos = e2;
      if (e2 <= start || s >= end) return null;
      return pcm.subarray(Math.max(0, start - s), Math.min(pcm.length, end - s));
    };
    let processed = 0;
    let lastPct = -1;
    const progress = () => {
      const pct = Math.min(99, Math.floor((processed / total) * 100));
      if (pct !== lastPct) { lastPct = pct; self.postMessage({ jobId, type: 'progress', pct }); }
    };

    let blob;
    if (format === 'wav') {
      const parts = [];
      let count = 0;
      await GrabadoraDB.forEachChunk(recId, (data) => {
        const pcm = clip(data);
        if (!pcm) return;
        parts.push(pcm);
        count += pcm.length;
        processed = count;
        progress();
      });
      blob = new Blob([wavHeader(rec.sampleRate, count), ...parts], { type: 'audio/wav' });
    } else {
      const enc = new lamejs.Mp3Encoder(1, rec.sampleRate, kbps);
      const parts = [];
      const BLOCK = 1152 * 20;
      await GrabadoraDB.forEachChunk(recId, (data) => {
        const pcm = clip(data);
        if (!pcm) return;
        for (let i = 0; i < pcm.length; i += BLOCK) {
          const out = enc.encodeBuffer(pcm.subarray(i, i + BLOCK));
          if (out.length) parts.push(out);
        }
        processed += pcm.length;
        progress();
      });
      const tail = enc.flush();
      if (tail.length) parts.push(tail);
      blob = new Blob(parts, { type: 'audio/mpeg' });
    }
    self.postMessage({ jobId, type: 'done', blob });
  } catch (err) {
    self.postMessage({ jobId, type: 'error', error: String(err && err.message || err) });
  }
};
