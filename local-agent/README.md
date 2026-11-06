# Hashcod local agent (opcional)

Un programa pequeño que se ejecuta **en el equipo del usuario** y permite que `hashcodcodespace.dev` abra una terminal real allí (procesos reales, `git clone`, puertos propios, velocidad nativa). **La plataforma hospedada no depende de él**: sin el agente, todo sigue funcionando y la terminal es el Bash del navegador (`/apps/bash/`, v86).

Instalación de una línea (sin clonar el repositorio; la plataforma sirve el agente):

- Windows (PowerShell): `irm "https://hashcodcodespace.dev/servidor/terminal.ps1" | iex`
- Mac / Linux: `curl -fsSL "https://hashcodcodespace.dev/servidor/terminal.sh" | sh`

Desde el repositorio:

```bash
cd local-agent && npm ci
node agent.js                      # sitio permitido por defecto: https://hashcodcodespace.dev, solo en 127.0.0.1:47615
node agent.js --origin https://otro.dominio --port 47615 --cwd ~/proyectos
```

## Modelo de amenazas

Cualquier página web que el usuario visite puede intentar hablar con `127.0.0.1`. Por eso cada petición debe pasar, en este orden:

1. **Host exacto** (`127.0.0.1:<puerto>` o `localhost:<puerto>`): bloquea DNS rebinding.
2. **Origin en la lista permitida** (coincidencia exacta; sin Origin se rechaza, también el WebSocket): bloquea otros sitios y clientes que no son navegadores.
3. **Aprobación del usuario en su equipo** (`POST /hashcod-agent/pair`, solo JSON para forzar preflight CORS): un sitio no puede aprobarse a sí mismo. Un solo aviso a la vez y enfriamiento tras una negativa (sin spam).
4. **Token aleatorio de 256 bits ligado al origen**, caduca (8 h), solo en memoria, se envía en el primer mensaje del WebSocket (nunca en la URL). `revokeAll()` cierra sesiones y anula tokens.

## Sesiones persistentes (los procesos siguen sin el navegador)

Con `persist:true` en el mensaje `auth`, el shell vive en una **sesión** del agente y **sigue corriendo cuando se cierra el socket** (pestaña cerrada, red caída): se puede recuperar enviando `{type:"auth", token, session:"<id>"}`; el agente responde `ready` con `resumed:true` y reenvía el historial reciente (`output` con `replay:true`, 256 KiB). El id es de 128 bits y **solo sirve con el token del mismo origen** (otro origen o un id desconocido reciben `4404`, indistinguibles). Una conexión nueva sobre la misma sesión desplaza a la anterior (`4409`). `{type:"end"}` termina la sesión **y todo el árbol de procesos** (grupo y sesión del shell; en Windows `taskkill /T`). `{type:"auth", token, list:true}` lista las sesiones persistentes de ese origen.

Límites: 3 sesiones vivas, 3 desconectadas a la vez, 12 h desconectada como máximo (después se termina sola), revocar el acceso termina también las desconectadas. En el Bash del navegador, «Terminal: este equipo» → volver al navegador **desconecta sin matar**; «Terminar sesión» la detiene; al reabrir se recupera sola (el id se guarda en `sessionStorage` de la pestaña).

**Lo que NO hace:** los procesos solo siguen mientras el **computador del usuario esté encendido y el agente en marcha**. Si el equipo se apaga o suspende, o el agente se reinicia o se cierra su ventana, las sesiones (que viven en memoria del agente) se pierden. No sustituye a un servidor siempre encendido. El aviso de aprobación necesita una terminal con teclado, así que el agente debe ejecutarse en una ventana de terminal abierta (no como servicio sin consola).

Además: solo escucha en loopback; el shell **no hereda** variables con `TOKEN/SECRET/PASSWORD/API_KEY/COOKIE/SESSION…` ni `HASHCOD_*`/`L8_*`; máximo 3 sesiones; mensajes ≤ 64 KiB, ≤ 200/s, sin binarios; cierre por inactividad (30 min); el shell termina al cerrar el socket.

## Protocolo (WebSocket `ws://127.0.0.1:<puerto>/hashcod-agent/term`)

Cliente → agente: `{type:"auth", token, cols?, rows?}` (primero, en 5 s), luego `{type:"input", data}`, `{type:"resize", cols, rows}`, `{type:"ping"}`.
Agente → cliente: `{type:"ready", backend:"pty"|"pipe"}`, `{type:"output", data}`, `{type:"exit", code}`, `{type:"pong"}`. Códigos de cierre: 4401 no autorizado, 4408 inactividad, 4429 límite.

## Límites conocidos (honestos)

- **Probado** en Linux con `node tests/e2e/test_local_agent.js` y `node tests/e2e/test_local_agent_persistence.js` (pipes y PTY real; incluyen pruebas de que cada defensa falla si se desactiva). **No probado en Windows ni macOS.**
- `node-pty` es opcional: con él hay PTY real (colores, readline, control de trabajos); sin él, tuberías sin TTY. En Windows depende de que `node-pty` tenga binario para esa versión de Node.
- **Interfaz web:** el Bash (`/apps/bash/`) tiene el botón «Terminal: navegador / este equipo» (`bash-vm-build/src/local-agent.js` + `main.js`). Solo ese app puede llegar a `127.0.0.1:47615-47624` (CSP `connect-src` acotada a esos puertos); el resto de apps siguen con `connect-src 'self'`.
- **Permiso de red local del navegador (hallazgo real):** Chromium bloquea que una página pública llame a `127.0.0.1` hasta que el usuario acepte el aviso «acceso a la red local» (Local Network Access). En modo sin pantalla se deniega solo; el cliente lo trata como «agente no detectado» y el Bash del navegador sigue funcionando. El iframe del Bash declara `allow="local-network-access"`. Probado en Chromium 141; **Firefox, Safari y Edge no están verificados** (Safari suele bloquear `ws://` desde páginas https).
- El token del navegador vive solo en memoria de la página: cada apertura del Bash vuelve a pedir aprobación en el agente (más seguro, algo más incómodo).
- El shell corre con **los permisos del usuario** en su propio equipo; la interfaz debe dejarlo claro antes de aprobar.

## Servidor de Hashcod (vincular este equipo a tu cuenta)

```bash
node agent.js --connect HCN-XXXX-XXXX     # código de «Mis servidores»; pregunta aquí antes de vincular
node agent.js --server-only               # solo avisar que está en línea (no necesita npm install)
node agent.js --forget-server             # desvincular este equipo
```

La plataforma ve el nombre del equipo, su sistema, la versión del agente y si está en línea. **No puede ejecutar nada
en él** a través de este vínculo. El token se guarda en `~/.hashcod/server.json` (0600) y solo se envía a esa
plataforma. Si el administrador suspende el servidor, el agente lo indica; si lo eliminan, olvida el token. Ver
`docs/SERVERS.md`.

### Publicar tu app (fase 2)

Instala [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) y elige en
«Mis servidores» el **puerto** de tu app. El agente abre una puerta de enlace en `127.0.0.1:47616` y conecta el túnel; tu
app queda en `https://s<número>.hashcodcodespace.dev` (privada: solo tú con **Abrir ↗**; pública: cualquiera). El token del
túnel va a `cloudflared` por variable de entorno y se guarda en `~/.hashcod/server.json` (0600).
