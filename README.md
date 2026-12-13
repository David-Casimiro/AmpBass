# AmpBass — retorno pessoal do contrabaixo

<p align="center"><img src="icon.svg" alt="Logo do AmpBass: A angular em cobre sobre grafite, travessa em onda sonora" width="160"></p>

O celular como retorno de fone para o contrabaixo: ligou o Ampero Mini via USB, abriu o app, ouviu. Básico de propósito — sem efeito novo.

**Site:** https://david-casimiro.github.io/AmpBass/

## O problema

Estudar baixo com fone sem depender de amplificador nem de app pago — usando o celular que já está no bolso e a pedaleira que já está no chão. Bluetooth aqui é uso pessoal (estudar sem cabo); palco continua sendo com fio, como no SynTeclado.

## A solução

PWA mobile-first, sem CDN e sem backend: o áudio da entrada USB passa pela Web Audio API e sai no fone (com fio ou Bluetooth). Interface igual à do SynTeclado: duas telas no celular — **Tocar** (estado do retorno em destaque, osciloscópio e master) e **Ajustar** (grupos recolhíveis por função: dispositivos, ganho, EQ, como usar) — com status e medidor sempre visíveis nas duas, barra inferior grafite com LIGAR/MIC e as duas telas lado a lado no notebook.

- **Estrutura de ganho honesta:** medidor lê a entrada crua (antes do gain), em dB, com alvo de média ~−18 dB e picos entre −12 e −6 dB, pico segurado, CLIP que fica aceso até limpar e orientação em texto (fraco / bom / saturando — e onde corrigir: primeiro na saída USB do Ampero).
- **Latência sem mentira:** mostra a estimativa de saída do navegador e avisa que o Bluetooth soma ~120–240 ms por fora, sem o navegador medir. Codec (SBC/AAC/aptX) a Web API não expõe — o app diz isso e aponta o modo de baixa latência do Android/fone.
- **Operação:** tela acesa (Wake Lock) enquanto ligado, ações grandes na zona do polegar, tema claro/escuro seguindo o sistema, safe areas, layout largo no notebook com atalhos (Espaço, M, ↑/↓, R).
- **Visual:** mesma interface do SynTeclado — identidade da Casium (grafite + cobre, IBM Plex Sans/Mono, sem azul) com o padrão de componentes dos espaços do David (cartões de raio 14, chips, marca espaçada, eyebrow uppercase), alternância Tocar/Ajustar lembrada ao reabrir e grupos que abrem sozinhos no notebook. Sem fonte externa: offline continua de verdade.
- **Logo:** "A" angular em cobre sobre grafite, travessa em onda sonora e nó da Casium no pé — irmã do "C" do CASIUM AI, vetor em `icon.svg` (+ `icon-maskable.svg` para recorte do Android). Ícone, favicon, header e manifest usam a mesma logo. Versão monocromática em preto (fundo transparente, para fundo claro e usos de uma cor só) em `logo-ampbass-preto.svg` (+ variante com tile claro em `logo-ampbass-preto-fundo-claro.svg`); a oficial do app continua a cobre/grafite.
- **Confiabilidade:** se a entrada cair (cabo USB), o app avisa, mostra **Reconectar** e tenta sozinho quando o dispositivo reaparece; erro sempre visível com próximo passo; precheck de HTTPS/captura/Web Audio/tela acesa.
- EQ simples de 3 bandas (o que já existia), input gain, master salvo no aparelho e limitador de proteção (−6 dB, 12:1 — segura pico para proteger o fone, não é efeito).
- Instala como app e funciona offline depois da primeira visita; service worker network-first, então versão nova não fica presa em cache velho.

## Como usar

1. Abra o site no Chrome do Android (ou do notebook).
2. Conecte o Ampero Mini via USB (OTG).
3. Toque em **LIGAR** — na primeira vez, permita o microfone. Se precisar trocar entrada/saída, abra a tela **Ajustar**.
4. Toque uma nota forte e ajuste pela orientação do medidor: média perto de −18 dB, picos entre −12 e −6 dB.

## Stack

HTML · CSS · JavaScript (sem framework, sem CDN) · Web Audio API · PWA (manifest + service worker) · GitHub Pages

Arquivos: `index.html` (interface), `styles.css` (visual mobile-first + notebook), `app.js` (motor de áudio e operação), `sw.js` (offline network-first), `manifest.webmanifest` + `icon.svg`/`icon-maskable.svg` (logo e instalação), `test-smoke.cjs` (verificação estática).

## O que aprendi

- **Latência manda no desenho:** Bluetooth soma ~120–240 ms — serve para retorno pessoal/estudo, não para palco. O app avisa isso em vez de fingir que está tudo bem, e não inventa codec que a Web API não expõe.
- **Ganho se acerta na fonte:** medidor na entrada crua, com alvo e clip travado, vale mais que qualquer efeito. Saturação se corrige na saída do Ampero; gain no app não desfaz clip.
- Permissão de microfone é a porta de entrada para enxergar dispositivos de áudio USB no navegador.

## Limitações honestas

- Alvo é Chrome no Android/notebook (Web Audio + `getUserMedia`); iOS/Safari tem limites de áudio e de PWA.
- A latência real depende do aparelho, do Android, do cabo/interface e do fone — só o teste com o Ampero prova. Bluetooth sempre soma atraso.
- `setSinkId` (trocar a saída dentro do app) nem todo navegador suporta; quando não suporta, o app avisa e vale a saída escolhida no sistema.
- Wake Lock depende do navegador/sistema; se cair, o app avisa em vez de falhar em silêncio.
