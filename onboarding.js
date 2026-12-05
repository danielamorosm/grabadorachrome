const $ = (id) => document.getElementById(id);
let stream = null;
let ctx = null;
let raf = 0;

function setStatus(text, kind) {
  $('status').textContent = text;
  $('status').className = 'status ' + (kind || '');
}

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return Object.assign({}, GRAB_DEFAULTS, settings || {});
}

async function startMeter(deviceId) {
  stopMeter();
  stream = await navigator.mediaDevices.getUserMedia({
    audio: deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : true,
  });
  ctx = new AudioContext();
  const an = ctx.createAnalyser();
  an.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(an);
  const buf = new Float32Array(an.fftSize);
  const loop = () => {
    an.getFloatTimeDomainData(buf);
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    const lvl = Math.min(1, Math.sqrt(Math.sqrt(s / buf.length)) * 1.6);
    $('meter').style.transform = `scaleX(${lvl.toFixed(3)})`;
    raf = requestAnimationFrame(loop);
  };
  loop();
  $('meterWrap').classList.remove('hidden');
}

function stopMeter() {
  cancelAnimationFrame(raf);
  if (stream) stream.getTracks().forEach((t) => t.stop());
  if (ctx) ctx.close().catch(() => {});
  stream = null;
  ctx = null;
}

async function fillDevices() {
  const settings = await getSettings();
  const sel = $('device');
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  sel.innerHTML = `<option value="default">${_t('micDefault')}</option>`;
  devices.filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications').forEach((d) => {
    const o = document.createElement('option');
    o.value = d.deviceId;
    o.textContent = d.label || _t('mic');
    sel.append(o);
  });
  sel.value = [...sel.options].some((o) => o.value === settings.micDeviceId) ? settings.micDeviceId : 'default';
  sel.classList.remove('hidden');
}

async function grant() {
  try {
    await startMeter((await getSettings()).micDeviceId);
    await fillDevices();
    $('grant').classList.add('hidden');
    $('n1').textContent = '✓';
    $('n1').classList.add('ok');
    setStatus(_t('onb_micReady'), 'ok');
  } catch (e) {
    if (e.name === 'NotAllowedError') {
      setStatus(_t('onb_blocked'), 'bad');
    } else if (e.name === 'NotFoundError') {
      setStatus(_t('onb_noMic'), 'bad');
    } else {
      setStatus(_t('onb_micError', e.message), 'bad');
    }
  }
}

$('grant').addEventListener('click', grant);
$('device').addEventListener('change', async (e) => {
  const settings = await getSettings();
  await chrome.storage.local.set({ settings: Object.assign(settings, { micDeviceId: e.target.value }) });
  startMeter(e.target.value).catch((err) => setStatus(err.message, 'bad'));
});

chrome.commands.getAll().then((cmds) => {
  const c = cmds.find((x) => x.name === 'toggle-recording');
  if (c && c.shortcut) $('sc').textContent = c.shortcut;
});

window.addEventListener('pagehide', stopMeter);

(async () => {
  try {
    const p = await navigator.permissions.query({ name: 'microphone' });
    if (p.state === 'granted') grant();
  } catch (_) {}
})();
