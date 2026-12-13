/* AmpBass — smoke test estático (node test-smoke.cjs).
 * Não prova áudio real (isso é no celular + Ampero); prova estrutura,
 * compatibilidade de ajustes, offline e que nenhum efeito novo entrou. */
'use strict';
const fs = require('fs');
const path = require('path');

const root = __dirname;
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const html = read('index.html');
const css = read('styles.css');
const js = read('app.js');
const sw = read('sw.js');
const manifest = JSON.parse(read('manifest.webmanifest'));

let passed = 0;
let failed = 0;
function check(name, condition) {
  if (condition) { passed++; console.log(`ok - ${name}`); }
  else { failed++; console.log(`FALHOU - ${name}`); }
}

/* IDs usados no JS existem no HTML */
const idsUsed = [...js.matchAll(/\$\('([A-Za-z]+)'\)/g)].map((m) => m[1]);
const uniqueIds = [...new Set(idsUsed)];
check('todos os IDs do JS existem no HTML',
  uniqueIds.every((id) => html.includes(`id="${id}"`)));

/* Interface igual à do SynTeclado: duas telas Tocar/Ajustar, status e
   medidor sempre visíveis, grupos recolhíveis, barra inferior grafite */
check('alternância Tocar/Ajustar', html.includes('id="viewSwitch"') &&
  html.includes('>Tocar</button>') && html.includes('>Ajustar</button>'));
check('duas telas (playView/adjustView)', html.includes('id="playView"') && html.includes('id="adjustView"'));
check('status/medidor fora das telas (sempre visível)',
  html.indexOf('id="statusCard"') < html.indexOf('id="playView"') &&
  html.indexOf('id="clipLed"') < html.indexOf('id="playView"'));
check('estado em destaque na tela Tocar', html.includes('id="stateDisplay"') && js.includes('shortState'));
check('master na tela Tocar', html.indexOf('id="volume"') > html.indexOf('id="playView"') &&
  html.indexOf('id="volume"') < html.indexOf('id="adjustView"'));
check('grupos recolhíveis por função (4)', (html.match(/<details class="group/g) || []).length === 4);
check('EQ dentro de grupo no Ajustar', html.indexOf('id="eqLow"') > html.indexOf('id="adjustView"'));
check('dispositivos dentro de grupo no Ajustar', html.indexOf('id="inputDevice"') > html.indexOf('id="adjustView"'));
check('barra inferior grafite com LIGAR/MIC', html.includes('id="thumbBar"') &&
  html.indexOf('id="power"') > html.indexOf('id="thumbBar"') &&
  html.indexOf('id="mic"') > html.indexOf('id="thumbBar"') &&
  css.includes('backdrop-filter: blur(10px)'));
check('tela escolhida lembrada', js.includes("VIEW_KEY = 'ampbass_view'") && js.includes('view-adjust'));
check('grupos abrem no notebook, só o primeiro no celular',
  js.includes('syncGroupsOpen') && js.includes("(min-width: 1024px)"));
check('marca espaçada como a do SynTeclado', html.includes('<strong>AMPBASS</strong>') &&
  html.includes('<span>RETORNO PESSOAL</span>') && css.includes('letter-spacing: .24em'));
const allIds = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
check('nenhum ID duplicado', new Set(allIds).size === allIds.length);
check('botão Reconectar existe e começa escondido',
  /id="reconnect"[^>]*hidden/.test(html));

/* Sem efeito novo: só EQ 3 bandas que já existia + limiter de proteção */
check('nenhum efeito novo (sem delay/reverb/chorus/compressor de efeito)',
  !/createDelay|createConvolver|WaveShaper|chorus|reverb/i.test(js));
check('EQ continua com 3 biquads', (js.match(/createBiquadFilter/g) || []).length === 3);
check('limiter de proteção presente', js.includes('LIMITER_THRESHOLD_DB = -6'));

/* Ganho honesto */
check('medidor na entrada crua', js.includes('source.connect(state.inputAnalyser)'));
check('alvo de média -18 dB', js.includes('TARGET_RMS_DB = -18'));
check('clip travado (latch) com limpeza manual',
  js.includes('clipLatched') && js.includes("els.clipLed.addEventListener('click'"));
check('orientação fraco/bom/saturando', /Sinal fraco/.test(js) && /Nível bom/.test(js) && /Saturando/.test(js));

/* Latência honesta */
check('não chama baseLatency de entrada', !/ms \(entrada\)/.test(js));
check('avisa atraso Bluetooth não medido', js.includes('120–240 ms') && /não mede|sem o navegador saber/.test(js + html));
check('codec declarado como não exposto', /não é exposto pela Web API/.test(html));

/* Operação e confiabilidade */
check('Wake Lock com reacquisição', js.includes("wakeLock.request('screen')") && js.includes('visibilitychange'));
check('queda de entrada tratada (track ended)', js.includes("addEventListener('ended'"));
check('reconexão quando dispositivo reaparece', js.includes('devicechange') && js.includes('reconnectWanted'));
check('precheck visível', js.includes('renderPrecheck') && html.includes('id="precheck"'));
check('sem alert()', !/\balert\(/.test(js));
check('atalhos de notebook', js.includes("event.code === 'Space'") && js.includes('ArrowUp'));

/* Compatibilidade e PWA */
check('mesma chave de ajustes da v2', js.includes("SETTINGS_KEY = 'ampbass-settings-v2'"));
check('sem CDN', !/https?:\/\//.test(html.replace('david-casimiro.github.io', '')));
check('service worker network-first', sw.indexOf('fetch(event.request)') < sw.indexOf('caches.match(event.request)'));
check('cache versionado novo', sw.includes("ampbass-v6"));
check('manifest instalável', manifest.display === 'standalone' && Boolean(manifest.name));
check('tema segue o sistema', css.includes('prefers-color-scheme: dark'));
check('safe areas', css.includes('safe-area-inset-bottom') && css.includes('safe-area-inset-top'));
check('layout largo no notebook (telas lado a lado)',
  css.includes('@media (min-width: 1024px)') && css.includes('"status adjust" "play adjust"'));
check('alvos grandes', css.includes('min-height: 60px') && css.includes('min-height: 52px'));

/* Estilo Casium + padrão dos espaços */
check('tokens Casium grafite+cobre (claro e escuro)',
  css.includes('--bg: #f2f1ee') && css.includes('--accent: #a05e2c') &&
  css.includes('--bg: #131315') && css.includes('--accent: #cf8a4b') &&
  css.includes('--graphite: #17171a'));
check('tokens dos espaços (surface/dim/border/accent-soft/raio)',
  css.includes('--surface:') && css.includes('--dim:') && css.includes('--border:') &&
  css.includes('--accent-soft:') && css.includes('--radius: 14px'));
check('sem azul do tema antigo',
  !/#020617|#2563eb|#60a5fa|#0f172a|#eab308/.test(css + html));
check('tipografia Casium sem fonte externa',
  css.includes('"IBM Plex Sans"') && css.includes('"IBM Plex Mono"') &&
  !/fonts\.googleapis|@import/.test(css + html));
check('eyebrow e chips pill dos espaços',
  html.includes('class="eyebrow"') && css.includes('border-radius: 999px'));
check('primário cobre com texto grafite',
  css.includes('.power { background: var(--accent-bright) !important; color: var(--on-accent) !important;'));

/* Logo Casium (grafite + cobre, sem emoji) */
const iconSvg = read('icon.svg');
const maskableSvg = read('icon-maskable.svg');
check('logo vetorial Casium (cobre sobre grafite, sem emoji/azul)',
  iconSvg.includes('#c47b3a') && iconSvg.includes('#131315') &&
  !iconSvg.includes('🎸') && !/#2563eb|#60a5fa|blue/i.test(iconSvg));
check('logo maskable com zona segura',
  maskableSvg.includes('scale(0.78)') && maskableSvg.includes('#c47b3a'));
check('manifest aponta logo any + maskable',
  manifest.icons.some((i) => i.src === 'icon.svg' && i.purpose === 'any') &&
  manifest.icons.some((i) => i.src === 'icon-maskable.svg' && i.purpose === 'maskable'));
check('logo no header, favicon e og:image',
  html.includes('class="brandMark" src="icon.svg"') &&
  html.includes('rel="icon" type="image/svg+xml" href="icon.svg"') &&
  html.includes('property="og:image" content="icon.svg"'));
check('service worker cacheia a logo nova',
  sw.includes("'./icon.svg'") && sw.includes("'./icon-maskable.svg'"));
const pretoSvg = read('logo-ampbass-preto.svg');
const pretoClaroSvg = read('logo-ampbass-preto-fundo-claro.svg');
check('logo em preto monocromática (transparente + tile claro, sem cobre/azul)',
  pretoSvg.includes('stroke="#000000"') && !pretoSvg.includes('<rect') &&
  pretoClaroSvg.includes('#f2f1ee') && pretoClaroSvg.includes('stroke="#000000"') &&
  !/#c47b3a|#2563eb|blue/i.test(pretoSvg + pretoClaroSvg));

console.log(`\n${passed} ok, ${failed} falhas`);
process.exit(failed ? 1 : 0);
