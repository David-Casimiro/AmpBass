# AmpBass — BassFX PWA

O celular como retorno de fone para o contrabaixo: ligou o Ampero Mini via USB, abriu o app, ouviu.

**Site:** https://david-casimiro.github.io/AmpBass/

## O problema

Estudar baixo com fone sem depender de amplificador nem de app pago — usando o celular que já está no bolso e a pedaleira que já está no chão.

## A solução

PWA mobile-first, sem CDN e sem backend: o áudio da entrada USB passa pelo Web Audio API e sai no fone (com fio ou Bluetooth).

- Entrada USB (Ampero Mini / Hotone / USB Audio), detectada após a permissão do microfone; saída selecionável.
- EQ de 3 bandas (graves 100 Hz, médios 800 Hz, agudos 3 kHz), input gain, master e limitador (−6 dB, 12:1).
- Osciloscópio, medidor de nível e indicador CLIP; ajustes salvos no aparelho.
- Instala como app e funciona offline depois da primeira visita (manifest + service worker).

## Como usar

1. Abra o site no Chrome do Android.
2. Conecte o Ampero Mini via USB (OTG).
3. Toque em **Permitir microfone**, escolha a entrada (o Ampero aparece primeiro) e a saída.
4. Toque em **LIGAR**.

## Stack

HTML · CSS · JavaScript (sem framework, sem CDN) · Web Audio API · PWA (manifest + service worker) · GitHub Pages

Arquivos: `index.html` (interface), `styles.css` (visual mobile-first), `app.js` (motor de áudio), `sw.js` (cache offline), `manifest.webmanifest` + `icon.svg` (instalação).

## O que aprendi

- **Latência manda no desenho:** Bluetooth soma 150–300 ms — não serve para tocar ao vivo, só para ouvir/estudar. O app avisa isso em vez de fingir que está tudo bem.
- Permissão de microfone é a porta de entrada para enxergar dispositivos de áudio USB no navegador.

## Limitações honestas

- Alvo é Chrome no Android (Web Audio + `getUserMedia`); iOS/Safari tem limites de áudio e de PWA.
- A latência depende do aparelho, do Android e do fone. Bluetooth sempre soma atraso.
- `setSinkId` (trocar a saída dentro do app) nem todo navegador suporta; quando não suporta, vale a saída escolhida no sistema.
