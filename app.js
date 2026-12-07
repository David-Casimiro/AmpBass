/* AmpBass — BassFX PWA
 * Cadeia: entrada -> trim -> EQ (graves/médios/agudos) -> input gain
 *        -> limitador -> master -> analyser -> saída
 * Regras: sem falha silenciosa (todo erro aparece em #errorBox),
 * sem alert(), sem número mágico solto, ajustes salvos em localStorage.
 */
'use strict';

const TRIM_GAIN = 0.8;
const LIMITER_THRESHOLD_DB = -6;
const LIMITER_RATIO = 12;
const LIMITER_ATTACK_S = 0.003;
const LIMITER_RELEASE_S = 0.25;
const SAMPLE_RATE = 48000;
const EQ_LOW_FREQ = 100;
const EQ_MID_FREQ = 800;
const EQ_HIGH_FREQ = 3000;
const SETTINGS_KEY = 'ampbass-settings-v2';

const $ = (id) => document.getElementById(id);
const els = {
  scope: $('scope'), status: $('status'), errorBox: $('errorBox'),
  latency: $('latency'), levelBar: $('levelBar'), clipLed: $('clipLed'),
  inputDevice: $('inputDevice'), outputDevice: $('outputDevice'),
  btWarning: $('btWarning'), power: $('power'), mic: $('mic'),
  requestMic: $('requestMic'), refreshDevices: $('refreshDevices'),
  gain: $('gain'), volume: $('volume'),
  eqLow: $('eqLow'), eqMid: $('eqMid'), eqHigh: $('eqHigh'),
  gainVal: $('gainVal'), volumeVal: $('volumeVal'),
  eqLowVal: $('eqLowVal'), eqMidVal: $('eqMidVal'), eqHighVal: $('eqHighVal'),
};

const state = {
  ctx: null, stream: null, source: null, analyser: null,
  trim: null, eqLow: null, eqMid: null, eqHigh: null,
  gainNode: null, limiter: null, master: null,
  running: false, micOn: true, rafId: 0, clipUntil: 0,
};

function showError(message) {
  els.errorBox.textContent = message;
  els.errorBox.hidden = false;
}
function clearError() { els.errorBox.hidden = true; els.errorBox.textContent = ''; }
function setStatus(text) { els.status.textContent = text; }

/* ---------- ajustes salvos ---------- */
function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    for (const [key, id] of [['gain', 'gain'], ['volume', 'volume'], ['eqLow', 'eqLow'], ['eqMid', 'eqMid'], ['eqHigh', 'eqHigh']]) {
      if (typeof saved[key] === 'number') els[id].value = String(saved[key]);
    }
    if (typeof saved.inputDeviceId === 'string') state.savedInputId = saved.inputDeviceId;
    if (typeof saved.outputDeviceId === 'string') state.savedOutputId = saved.outputDeviceId;
  } catch { /* armazenamento indisponível: segue com os padrões */ }
}
function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      gain: +els.gain.value, volume: +els.volume.value,
      eqLow: +els.eqLow.value, eqMid: +els.eqMid.value, eqHigh: +els.eqHigh.value,
      inputDeviceId: els.inputDevice.value || '', outputDeviceId: els.outputDevice.value || '',
    }));
  } catch { /* sem armazenamento: nada a fazer */ }
}
function refreshLabels() {
  els.gainVal.textContent = `${(+els.gain.value).toFixed(2)}×`;
  els.volumeVal.textContent = `${Math.round(+els.volume.value * 100)}%`;
  els.eqLowVal.textContent = `${+els.eqLow.value} dB`;
  els.eqMidVal.textContent = `${+els.eqMid.value} dB`;
  els.eqHighVal.textContent = `${+els.eqHigh.value} dB`;
}

/* ---------- dispositivos ---------- */
function isAmperoLike(label) { return /ampero|hotone|usb audio|uac/i.test(label || ''); }

async function requestMicPermission() {
  // Necessário ANTES de enumerateDevices: sem permissão os rótulos vêm vazios
  // e o Ampero nunca seria encontrado — era o bug principal da v1.
  const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
  tmp.getTracks().forEach((t) => t.stop());
}

async function refreshDevices() {
  clearError();
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
    showError('Este navegador não expõe dispositivos de áudio. Use o Chrome no Android.');
    return;
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const inputs = devices.filter((d) => d.kind === 'audioinput');
    const outputs = devices.filter((d) => d.kind === 'audiooutput');

    els.inputDevice.innerHTML = '';
    if (!inputs.length) {
      els.inputDevice.innerHTML = '<option value="">Nenhuma entrada encontrada</option>';
    } else {
      // Ampero primeiro, quando identificado; senão, a primeira entrada.
      const sorted = [...inputs].sort((a, b) => Number(isAmperoLike(b.label)) - Number(isAmperoLike(a.label)));
      for (const d of sorted) {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || `Entrada ${d.deviceId.slice(0, 6)}`;
        if (isAmperoLike(d.label)) opt.textContent += ' • Ampero';
        els.inputDevice.appendChild(opt);
      }
      const preferred = state.savedInputId && inputs.some((d) => d.deviceId === state.savedInputId)
        ? state.savedInputId : sorted[0].deviceId;
      els.inputDevice.value = preferred;
    }

    els.outputDevice.innerHTML = '';
    if (!outputs.length) {
      els.outputDevice.innerHTML = '<option value="">Saída padrão do sistema</option>';
    } else {
      for (const d of outputs) {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || 'Saída do sistema';
        els.outputDevice.appendChild(opt);
      }
      if (state.savedOutputId && outputs.some((d) => d.deviceId === state.savedOutputId)) {
        els.outputDevice.value = state.savedOutputId;
      }
    }
    updateBtWarning();
    saveSettings();
  } catch (err) {
    showError(`Não consegui listar os dispositivos: ${err.message}`);
  }
}

function updateBtWarning() {
  const label = (els.outputDevice.selectedOptions[0]?.textContent || '').toLowerCase();
  const isBt = /bluetooth|bt-|fone.*bluetooth|airpods|galaxy buds/i.test(label);
  els.btWarning.hidden = !isBt;
}

function friendlyMicError(err) {
  if (err?.name === 'NotAllowedError') return 'Permissão do microfone negada. Permita o microfone nas configurações do navegador e toque em “Permitir microfone”.';
  if (err?.name === 'NotFoundError') return 'Nenhuma entrada de áudio encontrada. Conecte o Ampero Mini via USB e toque em “Atualizar dispositivos”.';
  if (err?.name === 'NotReadableError') return 'A entrada está em uso por outro app. Feche o outro app e tente de novo.';
  if (err?.name === 'OverconstrainedError') return 'O dispositivo selecionado não aceitou essas configurações. Escolha outra entrada.';
  return `Não consegui abrir a entrada de áudio: ${err?.message || err}`;
}

/* ---------- áudio ---------- */
function buildGraph() {
  const ctx = state.ctx;
  state.trim = ctx.createGain(); state.trim.gain.value = TRIM_GAIN;
  state.eqLow = ctx.createBiquadFilter(); state.eqLow.type = 'lowshelf'; state.eqLow.frequency.value = EQ_LOW_FREQ; state.eqLow.gain.value = +els.eqLow.value;
  state.eqMid = ctx.createBiquadFilter(); state.eqMid.type = 'peaking'; state.eqMid.frequency.value = EQ_MID_FREQ; state.eqMid.Q.value = 1; state.eqMid.gain.value = +els.eqMid.value;
  state.eqHigh = ctx.createBiquadFilter(); state.eqHigh.type = 'highshelf'; state.eqHigh.frequency.value = EQ_HIGH_FREQ; state.eqHigh.gain.value = +els.eqHigh.value;
  state.gainNode = ctx.createGain(); state.gainNode.gain.value = state.micOn ? +els.gain.value : 0;
  state.limiter = ctx.createDynamicsCompressor();
  state.limiter.threshold.value = LIMITER_THRESHOLD_DB; state.limiter.ratio.value = LIMITER_RATIO;
  state.limiter.attack.value = LIMITER_ATTACK_S; state.limiter.release.value = LIMITER_RELEASE_S;
  state.master = ctx.createGain(); state.master.gain.value = +els.volume.value;
  state.analyser = ctx.createAnalyser(); state.analyser.fftSize = 1024;

  state.source.connect(state.trim).connect(state.eqLow).connect(state.eqMid)
    .connect(state.eqHigh).connect(state.gainNode).connect(state.limiter)
    .connect(state.master).connect(state.analyser).connect(ctx.destination);
}

async function powerOn() {
  clearError();
  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      showError('Este navegador não suporta captura de áudio. Use o Chrome no Android.');
      return;
    }
    // Garante rótulos reais antes de escolher a entrada.
    await requestMicPermission().catch(() => { /* segue: o getUserMedia abaixo vai pedir de novo */ });
    await refreshDevices();

    const deviceId = els.inputDevice.value;
    if (!deviceId) { showError('Escolha uma entrada de áudio primeiro.'); return; }

    state.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive', sampleRate: SAMPLE_RATE });
    if (state.ctx.state === 'suspended') await state.ctx.resume();

    state.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: { exact: deviceId }, channelCount: 2, sampleRate: SAMPLE_RATE,
        echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      },
    });
    state.source = state.ctx.createMediaStreamSource(state.stream);
    buildGraph();

    // Saída escolhida (ex.: fone Bluetooth), quando o navegador permitir.
    if (els.outputDevice.value && typeof state.ctx.setSinkId === 'function') {
      try { await state.ctx.setSinkId(els.outputDevice.value); } catch { /* segue na saída padrão */ }
    }

    state.running = true;
    els.power.textContent = 'DESLIGAR';
    els.power.classList.add('on');
    const inputLabel = els.inputDevice.selectedOptions[0]?.textContent || 'entrada';
    setStatus(isAmperoLike(inputLabel) ? 'Ampero Mini USB conectado' : `Conectado: ${inputLabel}`);
    const base = state.ctx.baseLatency ? Math.round(state.ctx.baseLatency * 1000) : null;
    const out = state.ctx.outputLatency ? Math.round(state.ctx.outputLatency * 1000) : null;
    els.latency.textContent = (base !== null || out !== null)
      ? `Latência do sistema: ${base !== null ? `${base} ms (entrada)` : ''}${base !== null && out !== null ? ' + ' : ''}${out !== null ? `${out} ms (saída)` : ''}. Bluetooth soma o atraso dele.`
      : '';
    saveSettings();
    draw();
  } catch (err) {
    await powerOff(true);
    showError(friendlyMicError(err));
    setStatus('Erro — veja a mensagem acima');
  }
}

async function powerOff(silent = false) {
  cancelAnimationFrame(state.rafId);
  state.running = false;
  try { state.stream?.getTracks().forEach((t) => t.stop()); } catch { /* já parado */ }
  try { if (state.ctx) await state.ctx.close(); } catch { /* já fechado */ }
  state.stream = null; state.ctx = null; state.source = null; state.analyser = null;
  els.power.textContent = 'LIGAR';
  els.power.classList.remove('on');
  if (!silent) { setStatus('Desconectado'); els.latency.textContent = ''; }
  els.levelBar.style.width = '0%';
  els.clipLed.classList.remove('on');
}

/* ---------- osciloscópio + nível ---------- */
function draw() {
  if (!state.running || !state.analyser) return;
  state.rafId = requestAnimationFrame(draw);
  const scope = els.scope, c = scope.getContext('2d');
  const data = new Uint8Array(state.analyser.fftSize);
  state.analyser.getByteTimeDomainData(data);

  c.fillStyle = '#000'; c.fillRect(0, 0, scope.width, scope.height);
  c.strokeStyle = '#ef4444'; c.lineWidth = 2; c.beginPath();
  for (let i = 0; i < data.length; i += 3) {
    const x = (i / data.length) * scope.width;
    const y = (data[i] / 255) * scope.height;
    if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
  }
  c.stroke();

  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i] - 128) / 128);
  els.levelBar.style.width = `${Math.round(peak * 100)}%`;
  els.levelBar.className = `meter-fill${peak >= 0.98 ? ' clip' : peak >= 0.75 ? ' hot' : ''}`;
  if (peak >= 0.99) state.clipUntil = Date.now() + 1000;
  els.clipLed.classList.toggle('on', Date.now() < state.clipUntil);
}

/* ---------- eventos ---------- */
els.power.addEventListener('click', () => { state.running ? powerOff() : powerOn(); });
els.mic.addEventListener('click', () => {
  state.micOn = !state.micOn;
  if (state.gainNode) state.gainNode.gain.value = state.micOn ? +els.gain.value : 0;
  els.mic.textContent = state.micOn ? 'MIC ON' : 'MIC OFF';
  els.mic.classList.toggle('off', !state.micOn);
  els.mic.setAttribute('aria-pressed', String(state.micOn));
});
els.requestMic.addEventListener('click', async () => {
  clearError();
  try { await requestMicPermission(); await refreshDevices(); setStatus('Microfone permitido — escolha a entrada e toque em LIGAR.'); }
  catch (err) { showError(friendlyMicError(err)); }
});
els.refreshDevices.addEventListener('click', refreshDevices);
els.outputDevice.addEventListener('change', () => { updateBtWarning(); saveSettings(); });
els.inputDevice.addEventListener('change', saveSettings);
els.gain.addEventListener('input', () => { refreshLabels(); if (state.gainNode && state.micOn) state.gainNode.gain.value = +els.gain.value; saveSettings(); });
els.volume.addEventListener('input', () => { refreshLabels(); if (state.master) state.master.gain.value = +els.volume.value; saveSettings(); });
els.eqLow.addEventListener('input', () => { refreshLabels(); if (state.eqLow) state.eqLow.gain.value = +els.eqLow.value; saveSettings(); });
els.eqMid.addEventListener('input', () => { refreshLabels(); if (state.eqMid) state.eqMid.gain.value = +els.eqMid.value; saveSettings(); });
els.eqHigh.addEventListener('input', () => { refreshLabels(); if (state.eqHigh) state.eqHigh.gain.value = +els.eqHigh.value; saveSettings(); });
if (navigator.mediaDevices?.addEventListener) {
  navigator.mediaDevices.addEventListener('devicechange', () => { if (!state.running) refreshDevices(); });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.ctx?.state === 'suspended' && state.running) state.ctx.resume().catch(() => {}); });

/* ---------- PWA + início ---------- */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((err) => showError(`Service worker falhou: ${err.message}. O app funciona, mas sem offline.`));
  });
}
loadSettings();
refreshLabels();
refreshDevices();
