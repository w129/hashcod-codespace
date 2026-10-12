# Contrato de componentes (pi-workspace-build)

Objetivo: reproducir el renderer de PI-Desktop (LGPL-3.0) con su diseño exacto. El CSS (`vendor/pi-desktop/styles`), los catálogos i18n y los iconos/UI-kit son copias sin modificar. Los componentes se adaptan **solo en la capa de datos**: leen `useApp(selector)` y llaman `actions.*` de `src/store.js` (en vez de IPC/Electron). Mismos nombres de clase y DOM que `/home/user/vastsa/pi-desktop/apps/desktop/src/components/*`; textos vía `useTranslation()` con las claves del catálogo vendorizado (`vendor/pi-desktop/i18n/{en,es}`), nada de textos inventados.
Sin shell/terminal: las herramientas del agente son las de `pi-engine.js` (list/read/write/edit/delete/search, update_plan, delegate).
Funciones sin equivalente en este entorno (plugins, MCP, voz, remoto, proxy…) no se muestran: no se inventa UI sustituta.
Build: `PI_BASE=/apps/pi/ node build.mjs`; capturas: `node tools/shoot.cjs <home|chat|settings|plan|permission> out.png [en|es] [WxH]`; referencia: `/home/user/vastsa/pi-desktop/docs/image/readme/*.png`.
