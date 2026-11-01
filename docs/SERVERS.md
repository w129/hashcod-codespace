# Servidores de Hashcod (fase 1: registro y presencia)

Los usuarios conectan **sus propios equipos** a Hashcod con el agente local; el administrador los ve y los gestiona.
La fase 2 dará a cada servidor su dirección **https://s<número>.hashcodcodespace.dev** con Cloudflare Tunnel (gratis).

## Usuario — Toolbook › Mis servidores (círculo 19, `5-3`)
1. **Conectar un equipo** genera un código `HCN-XXXX-XXXX` (10 minutos, un solo uso, ligado a la cuenta).
2. En su equipo, en la carpeta del agente: `node agent.js --connect HCN-XXXX-XXXX`. El agente **pregunta en ese equipo**
   antes de vincularse; guarda su token en `~/.hashcod/server.json` (permisos 0600) y avisa cada 30 s que está en línea.
   Solo presencia: `node agent.js --server-only` (no necesita `npm install`). Desvincular: `--forget-server`.
3. En la herramienta: estado en vivo (En línea / Desconectado / Pausado / Suspendido), última señal, sistema, versión del
   agente, **puerto local a publicar** y **visibilidad** (privado por defecto) — se usarán en la fase 2 —, pausar,
   reanudar y eliminar. Máximo 5 servidores por cuenta.

## Administrador — Infraestructura › Servidores
Todos los servidores con número, dueño, estado, sistema, última señal, puerto y visibilidad; búsqueda, filtros por
estado y actualización cada 15 s. **Suspender** (con motivo que ve el usuario; el dueño no puede levantarla),
**Reactivar** y **Eliminar** (el agente olvida su token en la siguiente señal).

**Lo que la plataforma NO puede hacer:** ejecutar nada en los equipos de los usuarios. El vínculo solo registra el
servidor y su presencia.

## API
- `GET/POST /api/nodes` — cuenta con sesión; POST exige mismo origen. Acciones: `pair-start`, `rename`, `pause`,
  `resume`, `settings {port, visibility}`, `delete`.
- `POST /api/nodes/agent` — el agente: `claim {code,name,os,agent,port}` (30 intentos/10 min por IP) y
  `heartbeat` con `Authorization: Bearer <id>.<secret>` (solo se guarda el SHA-256 del secreto).
- `GET /api/admin/nodes`, `POST /api/admin/node {id, action: suspend|resume|delete, reason}` — tras `adminRequire()`.
- Exentas del período de la plataforma (el controlador exige cuenta, token o admin); `/api/nodes/agent` exenta del
  bloqueo de VPN (es máquina a máquina, autenticada por token).

## Datos
PostgreSQL compartido (`HASHCOD_STATE_DATABASE_URL`, espacio `hnodes`) o, sin él, `data_storage/nodes/`.
Código: `hashcod-nodes-lib.php`, `hashcod-nodes-api.php`, `local-agent/node-link.js`, `center-empty-state-build/nodes/`,
`center-empty-state-build/admin/NodesView.jsx`. Prueba: `node tests/e2e/test_nodes.cjs` (agente real + ambas interfaces).
