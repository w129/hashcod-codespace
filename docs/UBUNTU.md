# Hashcod · Ubuntu (botón a la derecha de Cloudroom)

Una **máquina virtual real de Ubuntu Server 24.04 LTS** que corre en el equipo del propio usuario, creada y manejada por
[Multipass](https://github.com/canonical/multipass) (Canonical, GPL-3.0), y abierta dentro de la plataforma.

## Cómo funciona

1. El botón `#d5UbuntuTrigger` (icono «circle of friends») abre `UbuntuTool.jsx`, que muestra a pantalla completa la app aislada
   `https://<plataforma>/apps/ubuntu/` (servida por `ubuntu-app.php`, con su propia CSP).
2. La app busca la **terminal local de Hashcod** (`local-agent/`, la misma de Hashcod Bash › «Terminal: este equipo») en
   `127.0.0.1:47615-47624`. Solo responde a este sitio y solo después de que el usuario **aprueba la conexión en su equipo**; el
   token vive solo en memoria.
3. Con la conexión aprobada abre una sesión persistente y escribe en la shell del usuario:
   `multipass info hashcod-ubuntu || multipass launch 24.04 --name hashcod-ubuntu; multipass shell hashcod-ubuntu`
   (PowerShell en Windows). La primera vez descarga la imagen; luego arranca en segundos.
4. «Apagar Ubuntu» sale de la consola, ejecuta `multipass stop hashcod-ubuntu` y termina la sesión. La × del panel cierra la
   ventana; la VM sigue encendida hasta que se apague.

La plataforma solo entrega archivos estáticos: nada de lo que se escribe en la consola pasa por el servidor. La CSP de la app permite
`connect-src` únicamente a los puertos loopback del agente (`bashLocalAgentConnect()`), igual que Hashcod Bash. La página es https;
la conexión al agente es `http/ws://127.0.0.1` porque es el propio equipo (loopback), nunca sale a la red.

## Requisitos del usuario

- Multipass: `winget install Canonical.Multipass` · `brew install --cask multipass` · `sudo snap install multipass`.
- La terminal local, con una sola línea (la pantalla de Ubuntu la muestra para su sistema; instala Node.js si falta, descarga la
  terminal desde la plataforma, instala sus dependencias y la deja abierta en esa ventana para aprobar la conexión):
  - Windows (PowerShell 5.1 o 7): `irm "https://hashcodcodespace.dev/servidor/terminal.ps1" | iex`
  - Mac / Linux: `curl -fsSL "https://hashcodcodespace.dev/servidor/terminal.sh" | sh`

  Queda en `%LOCALAPPDATA%\Hashcod\terminal` o `~/.hashcod/terminal`. Con `node-pty` la consola es un TTY completo; sin él, la
  app edita la línea localmente y envía líneas completas. (Desde el repositorio también sirve `cd local-agent`, `npm ci`,
  `node agent.js`; en Windows PowerShell 5.1 van en líneas separadas porque no acepta `&&`.)

## Diseño

- Panel superior estilo Unity como lo recrea [unite-shell](https://github.com/hardpixel/unite-shell) (botones de ventana y título en
  el panel, fecha a la derecha); terminal berenjena `#300A24` con la paleta Tango y Ubuntu Mono; pantallas de estado como el
  instalador de Ubuntu Server (subiquity): cabecera naranja `#E95420` y botones `[ Así ]`. Código original, sin copiar nada.

## Archivos

`center-empty-state-build/UbuntuIcon.jsx`, `UbuntuTool.jsx`, `ubuntu-tool.css`, `ubuntu-app/main.js`, `ubuntu-app/ubuntu.css`,
`build-ubuntu.cjs` (→ `apps/ubuntu/`, se compila en la imagen Docker con `npm run build`), `ubuntu-app.php`, ruta en `router.php`.

Tests: `node tests/e2e/test_terminal_install.cjs` (instalador real `curl | sh`) y `node tests/e2e/test_ubuntu_tool.js` (HTTPS, agente local real, `multipass` simulado, escritorio y móvil).

## Cloudroom dentro de Ubuntu

La VM se crea con 2 CPU, 4 GB de RAM y 20 GB de disco (lo mínimo razonable para el core de Cloudroom y sus agentes). En la
consola de Ubuntu (`ubuntu@hashcod-ubuntu:~$`, no en PowerShell):

1. Instalar Cloudroom: `curl -fsSL https://cloudroom.dev/install.sh -o install.sh && sudo bash install.sh`.
2. Vincular la VM como servidor propio en «Mis servidores» (código `HCN-…`):
   `curl -fsSL "https://hashcodcodespace.dev/servidor/instalar.sh?code=HCN-XXXX-XXXX" | sh`. Así el core tiene su dirección
   `https://s<n>.hashcodcodespace.dev` sin abrir puertos ni reenviar nada desde Windows.
3. En Cloudroom (botón verde) elegir ese servidor (puerto 9840) y pegar el `CLOUDROOM_TOKEN`.

Una VM creada antes con el tamaño por defecto se agranda desde PowerShell: `multipass stop hashcod-ubuntu`, luego
`multipass set local.hashcod-ubuntu.memory=4G`, `multipass set local.hashcod-ubuntu.cpus=2`,
`multipass set local.hashcod-ubuntu.disk=20G` y `multipass start hashcod-ubuntu`.
