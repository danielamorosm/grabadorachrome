/* AudioWorklet: recibe la mezcla (ya en mono por channelCount=1 'explicit'),
 * la convierte a PCM Int16 y la envía al hilo principal en lotes de ~0.5 s. */
class PcmRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.batchSize = Math.round(sampleRate / 2);
    this.buffer = new Int16Array(this.batchSize);
    this.pos = 0;
    this.paused = false;
    this.stopped = false;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'pause') this.paused = !!m.value;
      if (m.type === 'flush') { this.flush(); this.port.postMessage({ type: 'flushed' }); }
      if (m.type === 'stop') { this.flush(); this.stopped = true; this.port.postMessage({ type: 'flushed' }); }
    };
  }

  flush() {
    if (this.pos === 0) return;
    const out = this.buffer.slice(0, this.pos);
    this.port.postMessage({ type: 'pcm', data: out.buffer }, [out.buffer]);
    this.pos = 0;
  }

  process(inputs) {
    if (this.stopped) return false;
    if (this.paused) return true;
    const input = inputs[0];
    const ch = input && input[0];
    const n = ch ? ch.length : 128; // sin entrada activa → silencio para mantener la continuidad
    for (let i = 0; i < n; i++) {
      let s = ch ? ch[i] : 0;
      if (s > 1) s = 1; else if (s < -1) s = -1;
      this.buffer[this.pos++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.pos === this.batchSize) this.flush();
    }
    return true;
  }
}

registerProcessor('pcm-recorder', PcmRecorder);
