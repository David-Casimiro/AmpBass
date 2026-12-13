/* AmpBass — retorno pessoal do contrabaixo (Ampero Mini via USB).
 *
 * Cadeia (a mesma de antes, sem efeito novo):
 *   entrada -> trim -> EQ 3 bandas -> input gain -> limitador de proteção
 *           -> master -> saída
 * O medidor lê a entrada CRUA (antes do trim/gain): é estrutura de ganho,
 * não enfeite — alvo de média ~-18 dBFS, picos entre -12 e -6 dBFS.
 *
 * Regras: sem falha silenciosa (erro visível com próximo passo), sem alert nativo,
 * sem número mágico solto, ajustes salvos em localStorage (mesma chave da v2).
 * Bluetooth aqui é retorno pessoal; latência/codec do Bluetooth o navegador
 * não expõe — o app diz isso em vez de inventar número.
 */
'use strict';

/* ---------- constantes ---------- */
const TRIM_GAIN = 0.8;
const LIMITER_THRESHOLD_DB = -6;      // proteção do fone, não efeito
const LIMITER_RATIO = 12;
const LIMITER_ATTACK_S = 0.003;
const LIMITER_RELEASE_S = 0.25;
const SAMPLE_RATE = 48000;
const EQ_LOW_FREQ = 100;
const EQ_MID_FREQ = 800;
const EQ_HIGH_FREQ = 3000;
const SETTINGS_KEY = 'ampbass-settings-v2'; // mesma chave: ajustes antigos valem
const VIEW_KEY = 'ampbass_view'; // tela Tocar/Ajustar lembrada, como no SynTeclado

const METER_MIN_DB = -60;
const METER_MAX_DB = 0;
const TARGET_RMS_DB = -18;
const PEAK_GOOD_MAX_DB = -6;
const PEAK_HOT_DB = -3;               // acima disso está perto de saturar
const CLIP_DB = -0.5;                 // pico aqui = clip digital
const WEAK_PEAK_DB = -24;             // tocando e o pico nem chega aqui = fraco
const SILENCE_DB = -50;
const RECENT_PEAK_WINDOW_MS = 4000;   // janela para julgar fraco/bom/saturando
const PEAK_HOLD_DECAY_DB_PER_S = 6;
const RMS_SMOOTHING = 0.85;
const VOLUME_STEP = 0.05;             // atalho de teclado
const BLUETOOTH_DELAY_TEXT = '120–240 ms';

const $ = (id) => document.getElementById(id);
const els = {
  scope: $('scope'), status: $('status'), errorBox: $('errorBox'),
  latency: $('latency'), wakeStatus: $('wakeStatus'), gainAdvice: $('gainAdvice'),
  levelBar: $('levelBar'), peakHold: $('peakHold'), clipLed: $('clipLed'),
  peakDb: $('peakDb'), rmsDb: $('rmsDb'), reconnect: $('reconnect'),
  inputDevice: $('inputDevice'), outputDevice: $('outputDevice'),
  btWarning: $('btWarning'), precheck: $('precheck'),
  power: $('power'), mic: $('mic'),
  requestMic: $('requestMic'), refreshDevices: $('refreshDevices'),
  gain: $('gain'), volume: $('volume'),
  eqLow: $('eqLow'), eqMid: $('eqMid'), eqHigh: $('eqHigh'),
  gainVal: $('gainVal'), volumeVal: $('volumeVal'),
  eqLowVal: $('eqLowVal'), eqMidVal: $('eqMidVal'), eqHighVal: $('eqHighVal'),
  stateDisplay: $('stateDisplay'),
  viewPlayBtn: $('viewPlayBtn'), viewAdjustBtn: $('viewAdjustBtn'),
};

const state = {
  ctx: null, stream: null, source: null,
  inputAnalyser: null, trim: null, eqLow: null, eqMid: null, eqHigh: null,
  gainNode: null, limiter: null, master: null,
  running: false, starting: false, micOn: true, rafId: 0,
  clipLatched: false, peakHoldDb: METER_MIN_DB, lastDrawAt: 0,
  recentPeakDb: METER_MIN_DB, recentPeakAt: 0, rmsDbSmooth: METER_MIN_DB,
  wakeLock: null, reconnectWanted: false, savedInputId: '', savedOutputId: '',
};

/* ---------- utilidades ---------- */
function showError(message) { els.errorBox.textContent = message; els.errorBox.hidden = false; }
function clearError() { els.errorBox.hidden = true; els.errorBox.textContent = ''; }
/* Estado curto em destaque na tela Tocar (equivalente à música atual
   do SynTeclado); o status completo continua no cartão de status. */
function shortState(text) {
  if (/tocando/i.test(text) || /^Conectado/.test(text)) return 'Tocando';
  if (/pausado/i.test(text)) return 'Pausado';
  if (/perdida|silenciada/i.test(text)) return 'Sem entrada';
  if (/^Erro/.test(text)) return 'Erro';
  if (/Microfone permitido/.test(text)) return 'Pronto';
  if (/religando|reconect|reapareceu/i.test(text)) return 'Reconectando…';
  if (/Desconectado/.test(text)) return 'Desconectado';
  return 'Retorno';
}
function setStatus(text) {
  els.status.textContent = text;
  els.stateDisplay.textContent = shortState(text);
}
function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
function dbToMeterPercent(db) {
  return clamp(((db - METER_MIN_DB) / (METER_MAX_DB - METER_MIN_DB)) * 100, 0, 100);
}
function formatDb(db) { return db <= METER_MIN_DB ? '—' : `${db.toFixed(1).replace('.', ',')} dB`; }
function gainToDb(gain) { return gain > 0 ? 20 * Math.log10(gain) : -Infinity; }

/* ---------- ajustes salvos (compatível com a v2) ---------- */
function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    const ranges = { gain: [0, 2], volume: [0, 1], eqLow: [-12, 12], eqMid: [-12, 12], eqHigh: [-12, 12] };
    for (const [key, [min, max]] of Object.entries(ranges)) {
      if (typeof saved[key] === 'number' && Number.isFinite(saved[key])) {
        els[key].value = String(clamp(saved[key], min, max));
      }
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
      inputDeviceId: els.inputDevice.value || state.savedInputId || '',
      outputDeviceId: els.outputDevice.value || state.savedOutputId || '',
    }));
  } catch { /* sem armazenamento: nada a fazer */ }
}
function refreshLabels() {
  const gainDb = gainToDb(+els.gain.value);
  els.gainVal.textContent = gainDb === -Infinity ? 'mudo' : `${gainDb.toFixed(1).replace('.', ',')} dB`;
  els.volumeVal.textContent = `${Math.round(+els.volume.value * 100)}%`;
  els.eqLowVal.textContent = `${+els.eqLow.value} dB`;
  els.eqMidVal.textContent = `${+els.eqMid.value} dB`;
  els.eqHighVal.textContent = `${+els.eqHigh.value} dB`;
}

/* ---------- precheck honesto ---------- */
function renderPrecheck() {
  const items = [
    [window.isSecureContext, 'HTTPS'],
    [Boolean(navigator.mediaDevices?.getUserMedia), 'captura de áudio'],
    [Boolean(window.AudioContext || window.webkitAudioContext), 'Web Audio'],
    ['wakeLock' in navigator, 'tela acesa'],
  ];
  els.precheck.textContent = 'Precheck: ' + items
    .map(([ok, name]) => `${ok ? '✓' : '✗'} ${name}`).join(' · ')
    + (window.isSecureContext ? '' : ' — sem HTTPS o navegador bloqueia o microfone; abra pelo site publicado.');
}

/* ---------- dispositivos ---------- */
function isAmperoLike(label) { return /ampero|hotone|usb audio|uac/i.test(label || ''); }
function isBluetoothLike(label) {
  return /bluetooth|\bbt\b|airpods|galaxy buds|buds|headset.*sem fio|wireless/i.test(label || '');
}

async function requestMicPermission() {
  // Necessário ANTES de enumerateDevices: sem permissão os rótulos vêm vazios
  // e o Ampero nunca seria encontrado — era o bug principal da v1.
  const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
  tmp.getTracks().forEach((t) => t.stop());
}

function fillSelect(select, devices, emptyLabel, decorate) {
  select.innerHTML = '';
  if (!devices.length) {
    select.innerHTML = `<option value="">${emptyLabel}</option>`;
    return;
  }
  for (const d of devices) {
    const opt = document.createElement('option');
    opt.value = d.deviceId;
    opt.textContent = decorate(d);
    select.appendChild(opt);
  }
}

async function refreshDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) {
    showError('Este navegador não expõe dispositivos de áudio. Use o Chrome no Android ou no notebook.');
    return false;
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const inputs = devices.filter((d) => d.kind === 'audioinput');
    const outputs = devices.filter((d) => d.kind === 'audiooutput');
    const currentInput = els.inputDevice.value || state.savedInputId;
    const currentOutput = els.outputDevice.value || state.savedOutputId;

    const sortedInputs = [...inputs].sort(
      (a, b) => Number(isAmperoLike(b.label)) - Number(isAmperoLike(a.label)));
    fillSelect(els.inputDevice, sortedInputs, 'Nenhuma entrada encontrada',
      (d) => (d.label || `Entrada ${d.deviceId.slice(0, 6)}`) + (isAmperoLike(d.label) ? ' • Ampero' : ''));
    if (sortedInputs.length) {
      els.inputDevice.value = sortedInputs.some((d) => d.deviceId === currentInput)
        ? currentInput : sortedInputs[0].deviceId;
    }

    fillSelect(els.outputDevice, outputs, 'Saída padrão do sistema',
      (d) => d.label || 'Saída do sistema');
    if (outputs.some((d) => d.deviceId === currentOutput)) els.outputDevice.value = currentOutput;

    updateBtWarning();
    saveSettings();
    return true;
  } catch (err) {
    showError(`Não consegui listar os dispositivos: ${err.message}. Toque em “Atualizar dispositivos” para tentar de novo.`);
    return false;
  }
}

function selectedOutputLabel() { return els.outputDevice.selectedOptions[0]?.textContent || ''; }
function updateBtWarning() { els.btWarning.hidden = !isBluetoothLike(selectedOutputLabel()); }

function friendlyMicError(err) {
  if (err?.name === 'NotAllowedError') return 'Permissão do microfone negada. Permita o microfone nas configurações do navegador e toque em “Permitir microfone”.';
  if (err?.name === 'NotFoundError') return 'Nenhuma entrada de áudio encontrada. Conecte o Ampero Mini via USB e toque em “Atualizar dispositivos”.';
  if (err?.name === 'NotReadableError') return 'A entrada está em uso por outro app. Feche o outro app e tente de novo.';
  if (err?.name === 'OverconstrainedError') return 'O dispositivo selecionado não aceitou essas configurações. Escolha outra entrada e toque em LIGAR.';
  if (err?.name === 'SecurityError') return 'O navegador bloqueou a captura fora de HTTPS. Abra o AmpBass pelo site publicado.';
  return `Não consegui abrir a entrada de áudio: ${err?.message || err}`;
}

/* ---------- tela acesa (Wake Lock) ---------- */
async function acquireWakeLock() {
  if (!('wakeLock' in navigator)) {
    els.wakeStatus.textContent = 'Tela acesa: este navegador não suporta Wake Lock — a tela pode apagar tocando.';
    return;
  }
  try {
    state.wakeLock = await navigator.wakeLock.request('screen');
    els.wakeStatus.textContent = 'Tela acesa enquanto estiver ligado ✓';
    state.wakeLock.addEventListener('release', () => {
      state.wakeLock = null;
      if (state.running && !document.hidden) {
        els.wakeStatus.textContent = 'Tela acesa caiu (sistema liberou). Toque na tela se ela apagar; ao voltar ao app eu peço de novo.';
      }
    });
  } catch {
    els.wakeStatus.textContent = 'Não consegui manter a tela acesa agora — se apagar, o áudio pode pausar; toque para acordar.';
  }
}
async function releaseWakeLock() {
  try { await state.wakeLock?.release(); } catch { /* já liberado */ }
  state.wakeLock = null;
  els.wakeStatus.textContent = '';
}

/* ---------- áudio ---------- */
function buildGraph() {
  const ctx = state.ctx;
  state.inputAnalyser = ctx.createAnalyser();
  state.inputAnalyser.fftSize = 2048;
  state.trim = ctx.createGain(); state.trim.gain.value = TRIM_GAIN;
  state.eqLow = ctx.createBiquadFilter();
  state.eqLow.type = 'lowshelf'; state.eqLow.frequency.value = EQ_LOW_FREQ; state.eqLow.gain.value = +els.eqLow.value;
  state.eqMid = ctx.createBiquadFilter();
  state.eqMid.type = 'peaking'; state.eqMid.frequency.value = EQ_MID_FREQ; state.eqMid.Q.value = 1; state.eqMid.gain.value = +els.eqMid.value;
  state.eqHigh = ctx.createBiquadFilter();
  state.eqHigh.type = 'highshelf'; state.eqHigh.frequency.value = EQ_HIGH_FREQ; state.eqHigh.gain.value = +els.eqHigh.value;
  state.gainNode = ctx.createGain(); state.gainNode.gain.value = state.micOn ? +els.gain.value : 0;
  state.limiter = ctx.createDynamicsCompressor();
  state.limiter.threshold.value = LIMITER_THRESHOLD_DB; state.limiter.ratio.value = LIMITER_RATIO;
  state.limiter.attack.value = LIMITER_ATTACK_S; state.limiter.release.value = LIMITER_RELEASE_S;
  state.master = ctx.createGain(); state.master.gain.value = +els.volume.value;

  // Medidor na entrada crua; caminho do som é o mesmo de antes.
  state.source.connect(state.inputAnalyser);
  state.source.connect(state.trim).connect(state.eqLow).connect(state.eqMid)
    .connect(state.eqHigh).connect(state.gainNode).connect(state.limiter)
    .connect(state.master).connect(ctx.destination);
}

function describeLatency() {
  const baseMs = state.ctx.baseLatency ? Math.round(state.ctx.baseLatency * 1000) : null;
  const outMs = state.ctx.outputLatency ? Math.round(state.ctx.outputLatency * 1000) : null;
  const parts = [];
  if (baseMs !== null) parts.push(`pipeline ~${baseMs} ms`);
  if (outMs !== null) parts.push(`saída ~${outMs} ms`);
  const bluetooth = isBluetoothLike(selectedOutputLabel());
  els.latency.textContent =
    (parts.length ? `Latência estimada pelo navegador: ${parts.join(' + ')} (só a saída; a entrada USB ele não mede). ` : '')
    + (bluetooth
      ? `Bluetooth soma ~${BLUETOOTH_DELAY_TEXT} por fora, sem o navegador saber — retorno pessoal, não palco.`
      : 'Saída com fio: sem o atraso extra do Bluetooth.');
}

async function applyOutput() {
  if (!state.ctx || !els.outputDevice.value) return;
  if (typeof state.ctx.setSinkId !== 'function') {
    showError('Este navegador não deixa trocar a saída dentro do app. Escolha o fone nas configurações de som do sistema.');
    return;
  }
  try {
    await state.ctx.setSinkId(els.outputDevice.value);
    describeLatency();
  } catch (err) {
    showError(`Não consegui trocar para essa saída (${err.message}). O som continua na saída anterior; escolha outra ou ajuste no sistema.`);
  }
}

function resetMeter() {
  state.clipLatched = false;
  state.peakHoldDb = METER_MIN_DB;
  state.recentPeakDb = METER_MIN_DB;
  state.rmsDbSmooth = METER_MIN_DB;
  els.clipLed.classList.remove('on');
  els.clipLed.setAttribute('aria-pressed', 'false');
  els.levelBar.style.width = '0%';
  els.peakHold.style.left = '0%';
  els.peakDb.textContent = '—';
  els.rmsDb.textContent = '—';
}

async function powerOn() {
  if (state.running || state.starting) return;
  state.starting = true;
  els.power.disabled = true;
  clearError();
  els.reconnect.hidden = true;
  try {
    if (!window.isSecureContext) {
      showError('Sem HTTPS o navegador bloqueia o microfone. Abra o AmpBass pelo site publicado (david-casimiro.github.io/AmpBass).');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      showError('Este navegador não suporta captura de áudio. Use o Chrome no Android ou no notebook.');
      return;
    }
    await requestMicPermission().catch(() => { /* o getUserMedia abaixo pede de novo e o erro dele é o que vale */ });
    await refreshDevices();

    const deviceId = els.inputDevice.value;
    if (!deviceId) {
      showError('Escolha uma entrada de áudio primeiro. Se o Ampero não aparece, conecte via USB e toque em “Atualizar dispositivos”.');
      return;
    }

    state.ctx = new (window.AudioContext || window.webkitAudioContext)({
      latencyHint: 'interactive', sampleRate: SAMPLE_RATE,
    });
    state.ctx.addEventListener('statechange', onContextStateChange);
    if (state.ctx.state === 'suspended') await state.ctx.resume();

    state.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: { exact: deviceId },
        channelCount: { ideal: 2 },
        sampleRate: { ideal: SAMPLE_RATE },
        echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      },
    });
    watchStreamTracks();
    state.source = state.ctx.createMediaStreamSource(state.stream);
    buildGraph();
    await applyOutput();

    state.running = true;
    state.reconnectWanted = false;
    resetMeter();
    els.power.textContent = 'DESLIGAR';
    els.power.classList.add('on');
    const inputLabel = els.inputDevice.selectedOptions[0]?.textContent || 'entrada';
    setStatus(isAmperoLike(inputLabel) ? 'Ampero Mini USB conectado — tocando' : `Conectado: ${inputLabel}`);
    describeLatency();
    saveSettings();
    acquireWakeLock();
    draw();
  } catch (err) {
    await teardownAudio();
    showError(friendlyMicError(err));
    setStatus('Erro — veja a mensagem acima');
  } finally {
    state.starting = false;
    els.power.disabled = false;
  }
}

async function teardownAudio() {
  cancelAnimationFrame(state.rafId);
  state.running = false;
  try { state.stream?.getTracks().forEach((t) => t.stop()); } catch { /* já parado */ }
  try { if (state.ctx) await state.ctx.close(); } catch { /* já fechado */ }
  state.stream = null; state.ctx = null; state.source = null; state.inputAnalyser = null;
  els.power.textContent = 'LIGAR';
  els.power.classList.remove('on');
  resetMeter();
}

async function powerOff() {
  state.reconnectWanted = false;
  els.reconnect.hidden = true;
  await teardownAudio();
  await releaseWakeLock();
  setStatus('Desconectado');
  els.latency.textContent = '';
  els.gainAdvice.textContent = 'Ligue e toque uma nota: o alvo é média perto de −18 dB, com picos entre −12 e −6 dB.';
}

/* ---------- queda e reconexão visível ---------- */
function watchStreamTracks() {
  for (const track of state.stream.getAudioTracks()) {
    track.addEventListener('ended', () => {
      if (!state.running) return;
      handleInputLost('A entrada de áudio caiu (cabo USB ou dispositivo desconectou).');
    });
    track.addEventListener('mute', () => {
      if (state.running) setStatus('Entrada silenciada pelo sistema — verifique o cabo USB do Ampero.');
    });
    track.addEventListener('unmute', () => {
      if (state.running) setStatus('Entrada voltou — tocando');
    });
  }
}

async function handleInputLost(message) {
  await teardownAudio();
  await releaseWakeLock();
  state.reconnectWanted = true;
  els.reconnect.hidden = false;
  els.latency.textContent = '';
  setStatus('Entrada perdida');
  showError(`${message} Reconecte o Ampero e toque em “Reconectar entrada” — se ele reaparecer sozinho, eu tento reconectar.`);
}

function onContextStateChange() {
  if (!state.ctx || !state.running) return;
  if (state.ctx.state === 'suspended' || state.ctx.state === 'interrupted') {
    setStatus('Áudio pausado pelo sistema — toque em Reconectar para retomar.');
    els.reconnect.hidden = false;
    state.reconnectWanted = true;
  } else if (state.ctx.state === 'running') {
    els.reconnect.hidden = true;
    state.reconnectWanted = false;
    setStatus('Tocando');
  }
}

async function reconnect() {
  clearError();
  if (state.ctx && state.stream && state.ctx.state !== 'running') {
    try {
      await state.ctx.resume();
      els.reconnect.hidden = true;
      state.reconnectWanted = false;
      setStatus('Tocando');
      acquireWakeLock();
      return;
    } catch { /* cai para religar do zero */ }
    await teardownAudio();
  }
  await powerOn();
}

/* ---------- medidor honesto + osciloscópio ---------- */
function updateGainAdvice(now) {
  const recent = now - state.recentPeakAt <= RECENT_PEAK_WINDOW_MS ? state.recentPeakDb : METER_MIN_DB;
  if (state.clipLatched || recent >= CLIP_DB) {
    els.gainAdvice.textContent = '⚠️ Saturando na entrada: baixe o nível de saída USB do Ampero (ou o volume do patch). O CLIP fica aceso até você tocar nele para limpar.';
  } else if (recent >= PEAK_HOT_DB) {
    els.gainAdvice.textContent = 'Pico muito alto, perto de saturar. Baixe um pouco a saída USB do Ampero: pico bom fica entre −12 e −6 dB.';
  } else if (recent <= SILENCE_DB) {
    els.gainAdvice.textContent = 'Sem sinal por enquanto. Toque uma nota forte: média perto de −18 dB, picos entre −12 e −6 dB.';
  } else if (recent < WEAK_PEAK_DB) {
    els.gainAdvice.textContent = 'Sinal fraco na entrada. Suba primeiro a saída USB do Ampero; o Input gain aqui é só o ajuste fino.';
  } else if (recent > PEAK_GOOD_MAX_DB) {
    els.gainAdvice.textContent = 'Um pouco alto. Se os picos passam de −6 dB direto, baixe levemente a saída USB do Ampero.';
  } else {
    els.gainAdvice.textContent = '✓ Nível bom: picos na faixa certa. Agora o Master é só o volume no seu ouvido.';
  }
}

function draw() {
  if (!state.running || !state.inputAnalyser) return;
  state.rafId = requestAnimationFrame(draw);
  const now = performance.now();
  const elapsedS = state.lastDrawAt ? (now - state.lastDrawAt) / 1000 : 0;
  state.lastDrawAt = now;

  const analyser = state.inputAnalyser;
  const data = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(data);

  let peak = 0;
  let sumSquares = 0;
  for (let i = 0; i < data.length; i++) {
    peak = Math.max(peak, Math.abs(data[i]));
    sumSquares += data[i] * data[i];
  }
  const peakDb = peak > 0 ? Math.max(METER_MIN_DB, 20 * Math.log10(peak)) : METER_MIN_DB;
  const rms = Math.sqrt(sumSquares / data.length);
  const rmsDb = rms > 0 ? Math.max(METER_MIN_DB, 20 * Math.log10(rms)) : METER_MIN_DB;
  state.rmsDbSmooth = Math.max(rmsDb, state.rmsDbSmooth * RMS_SMOOTHING + rmsDb * (1 - RMS_SMOOTHING));

  if (peakDb > state.recentPeakDb || now - state.recentPeakAt > RECENT_PEAK_WINDOW_MS) {
    state.recentPeakDb = peakDb;
    state.recentPeakAt = now;
  }
  state.peakHoldDb = Math.max(peakDb, state.peakHoldDb - PEAK_HOLD_DECAY_DB_PER_S * elapsedS);
  if (peakDb >= CLIP_DB && !state.clipLatched) {
    state.clipLatched = true;
    els.clipLed.classList.add('on');
    els.clipLed.setAttribute('aria-pressed', 'true');
  }

  els.levelBar.style.width = `${dbToMeterPercent(peakDb)}%`;
  els.levelBar.className = `meter-fill${peakDb >= CLIP_DB ? ' clip' : peakDb >= PEAK_HOT_DB ? ' hot' : ''}`;
  els.peakHold.style.left = `${dbToMeterPercent(state.peakHoldDb)}%`;
  els.peakDb.textContent = formatDb(state.recentPeakDb);
  els.rmsDb.textContent = formatDb(state.rmsDbSmooth);
  updateGainAdvice(now);

  const scope = els.scope;
  const c = scope.getContext('2d');
  const styles = getComputedStyle(document.documentElement);
  c.fillStyle = styles.getPropertyValue('--scope-bg').trim() || '#000';
  c.fillRect(0, 0, scope.width, scope.height);
  c.strokeStyle = styles.getPropertyValue('--scope-line').trim() || '#4ade80';
  c.lineWidth = 3;
  c.beginPath();
  const step = Math.max(1, Math.floor(data.length / scope.width));
  for (let x = 0, i = 0; i < data.length; i += step, x++) {
    const y = (0.5 - data[i] / 2) * scope.height;
    if (x === 0) c.moveTo(x, y); else c.lineTo(x, y);
  }
  c.stroke();
}

/* ---------- eventos ---------- */
els.power.addEventListener('click', () => { state.running ? powerOff() : powerOn(); });
els.reconnect.addEventListener('click', reconnect);
els.clipLed.addEventListener('click', () => {
  state.clipLatched = false;
  els.clipLed.classList.remove('on');
  els.clipLed.setAttribute('aria-pressed', 'false');
});
els.mic.addEventListener('click', () => {
  state.micOn = !state.micOn;
  if (state.gainNode && state.ctx) {
    state.gainNode.gain.setTargetAtTime(state.micOn ? +els.gain.value : 0, state.ctx.currentTime, 0.01);
  }
  els.mic.textContent = state.micOn ? 'MIC ON' : 'MIC OFF';
  els.mic.classList.toggle('off', !state.micOn);
  els.mic.setAttribute('aria-pressed', String(state.micOn));
});
els.requestMic.addEventListener('click', async () => {
  clearError();
  try {
    await requestMicPermission();
    await refreshDevices();
    setStatus('Microfone permitido — escolha a entrada e toque em LIGAR.');
  } catch (err) { showError(friendlyMicError(err)); }
});
els.refreshDevices.addEventListener('click', async () => { clearError(); await refreshDevices(); });
els.outputDevice.addEventListener('change', async () => {
  updateBtWarning();
  saveSettings();
  if (state.running) await applyOutput();
});
els.inputDevice.addEventListener('change', async () => {
  saveSettings();
  if (state.running) {
    setStatus('Entrada trocada — religando na nova entrada…');
    await teardownAudio();
    await powerOn();
  }
});
els.gain.addEventListener('input', () => {
  refreshLabels();
  if (state.gainNode && state.micOn) state.gainNode.gain.value = +els.gain.value;
  saveSettings();
});
els.volume.addEventListener('input', () => {
  refreshLabels();
  if (state.master) state.master.gain.value = +els.volume.value;
  saveSettings();
});
for (const [slider, node] of [['eqLow', 'eqLow'], ['eqMid', 'eqMid'], ['eqHigh', 'eqHigh']]) {
  els[slider].addEventListener('input', () => {
    refreshLabels();
    if (state[node]) state[node].gain.value = +els[slider].value;
    saveSettings();
  });
}

if (navigator.mediaDevices?.addEventListener) {
  navigator.mediaDevices.addEventListener('devicechange', async () => {
    const wasRunning = state.running;
    await refreshDevices();
    if (wasRunning) return;
    if (state.reconnectWanted && els.inputDevice.value) {
      setStatus('Dispositivo reapareceu — tentando reconectar…');
      await powerOn();
    }
  });
}

document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !state.running) return;
  if (state.ctx?.state === 'suspended' || state.ctx?.state === 'interrupted') {
    try { await state.ctx.resume(); } catch { /* botão Reconectar continua visível */ }
  }
  if (!state.wakeLock) acquireWakeLock();
});

/* Atalhos do notebook (fora de campos/botões, para não brigar com o foco) */
document.addEventListener('keydown', (event) => {
  const tag = event.target?.tagName;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
  if (event.code === 'Space') { event.preventDefault(); state.running ? powerOff() : powerOn(); }
  else if (event.key === 'm' || event.key === 'M') els.mic.click();
  else if (event.key === 'r' || event.key === 'R') { clearError(); refreshDevices(); }
  else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault();
    const delta = event.key === 'ArrowUp' ? VOLUME_STEP : -VOLUME_STEP;
    els.volume.value = String(clamp(+els.volume.value + delta, 0, 1));
    els.volume.dispatchEvent(new Event('input'));
  }
});

/* ---------- telas Tocar / Ajustar (mesmo desenho do SynTeclado) ---------- */
function setView(adjust) {
  document.body.classList.toggle('view-adjust', adjust);
  els.viewPlayBtn.setAttribute('aria-pressed', String(!adjust));
  els.viewAdjustBtn.setAttribute('aria-pressed', String(adjust));
  try { localStorage.setItem(VIEW_KEY, adjust ? 'ajustar' : 'tocar'); } catch { /* sem memória, fica na tela atual */ }
}
els.viewPlayBtn.addEventListener('click', () => setView(false));
els.viewAdjustBtn.addEventListener('click', () => setView(true));
setView(localStorage.getItem(VIEW_KEY) === 'ajustar');
/* No notebook os grupos já abrem (painéis lado a lado); no celular,
   só o primeiro, para a tela de ajuste nascer limpa. */
const wideScreen = window.matchMedia?.('(min-width: 1024px)');
function syncGroupsOpen() {
  document.querySelectorAll?.('details.group').forEach((group, i) => {
    group.open = wideScreen?.matches ? true : i === 0;
  });
}
syncGroupsOpen();
wideScreen?.addEventListener?.('change', syncGroupsOpen);

/* ---------- PWA + início ---------- */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js')
      .catch((err) => showError(`Service worker falhou: ${err.message}. O app funciona, mas sem offline.`));
  });
}
loadSettings();
refreshLabels();
renderPrecheck();
refreshDevices();
