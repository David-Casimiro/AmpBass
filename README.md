# AmpBass — BassFX PWA

Use o celular como retorno de fone Bluetooth. App para baixo com o Ampero Mini via USB.

## Como usar
1. Abra https://david-casimiro.github.io/AmpBass/ no Chrome do Android.
2. Conecte o Ampero Mini via USB (OTG).
3. Toque em **Permitir microfone**, escolha a entrada (o Ampero aparece primeiro) e a saída — fone com fio ou Bluetooth.
4. Toque em **LIGAR**.

## O que tem
- Entrada USB (Ampero Mini / Hotone / USB Audio) com detecção após permissão do microfone
- Saída selecionável, com aviso de latência do Bluetooth (150–300 ms: não serve para tocar ao vivo, só para ouvir/estudar)
- EQ de 3 bandas (graves 100 Hz, médios 800 Hz, agudos 3 kHz), input gain, master e limitador (−6 dB, 12:1)
- Osciloscópio, medidor de nível e indicador CLIP
- Ajustes salvos no aparelho
- PWA de verdade: instala, funciona offline depois da primeira visita (manifest + service worker, sem CDN)

## Arquivos
- `index.html` — interface
- `styles.css` — visual mobile-first, sem dependência externa
- `app.js` — motor de áudio (Web Audio API)
- `sw.js` — cache offline
- `manifest.webmanifest` + `icon.svg` — instalação como app

## Limites conhecidos
- Navegador precisa suportar Web Audio + `getUserMedia` (Chrome no Android é o alvo; iOS/Safari tem limites de áudio e de PWA).
- A latência depende do aparelho, do Android e do fone. Bluetooth sempre soma atraso.
- `setSinkId` (trocar a saída dentro do app) nem todo navegador suporta; quando não suporta, vale a saída escolhida no sistema.
