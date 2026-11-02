# Servidores de Hashcod (fase 1: registro y presencia · fase 2: publicación https)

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

## Fase 2 — publicación en https://s<número>.hashcodcodespace.dev (Cloudflare Tunnel, gratis)

```
Visitante ──https──► Cloudflare ──túnel──► agente (puerta de enlace 127.0.0.1:47616) ──► app del usuario (su puerto)
                        ▲
Plataforma ─────────────┘ API de Cloudflare: crea el túnel, el CNAME s<n> y la ruta; nunca pasa tráfico por Railway
```

- **Plataforma** (`hashcod-nodes-cloudflare-lib.php`): por servidor crea un túnel con configuración remota, el registro
  `CNAME s<n> → <túnel>.cfargotunnel.com` (con proxy) y la ruta hacia la puerta de enlace. Pausar o suspender cambia
  la ruta a **503 en el borde de Cloudflare** (efecto inmediato aunque el agente siga encendido). Eliminar borra DNS y
  túnel. Se sincroniza al vincular, en cada acción y en cada señal (sin llamar a la API si nada cambió).
- **Agente** (`gateway.js`, `tunnel.js`): recibe en su señal el token del conector y la llave de acceso (guardados en
  `~/.hashcod/server.json`, 0600), abre la puerta de enlace y ejecuta `cloudflared` con el token por variable de entorno
  (nunca en la línea de comandos), reiniciándolo si cae. Si falta `cloudflared`, lo avisa a la cuenta.
- **Privado (por defecto):** solo el dueño, con **Abrir ↗** en «Mis servidores» → enlace de un solo uso (2 min, firmado
  HMAC con la llave del servidor) → cookie propia `__Host-hashcod_srv` (12 h) del subdominio. **Público:** cualquiera.
- **Protección de la plataforma:** la puerta de enlace quita el atributo `Domain` de las cookies de la app (no puede
  escribir cookies para `hashcodcodespace.dev`) y nunca le pasa su propia cookie; y el router rechaza **toda** llamada a
  `/api/*` que venga de un subdominio (`Sec-Fetch-Site: same-site` u Origin hermano: `sibling_origin`).
- **Estados en la tarjeta:** Publicado · Falta cloudflared (con enlace de instalación) · Tu app no responde en el puerto X ·
  Tu equipo está desconectado · Elige el puerto · Pausado/Suspendido · Publicación aún no activa en la plataforma.

### Configuración (una vez)
1. DNS de `hashcodcodespace.dev` en Cloudflare (plan Free). El registro principal hacia Railway queda en **DNS only**.
2. Token de API (Cuenta › **Cloudflare Tunnel › Edit**; Zona › **DNS › Edit** solo en `hashcodcodespace.dev`).
3. Variables en Railway: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ZONE_ID`
   (opcional `HASHCOD_NODES_DOMAIN`). Sin ellas todo sigue funcionando y la tarjeta dice que la publicación no está activa.
4. Cada usuario instala `cloudflared` en su equipo (gratis).

Límites: 1 000 túneles por cuenta de Cloudflare; el plan Free no es para servir mucho video ni descargas enormes.
Prueba: `node tests/e2e/test_nodes_publish.cjs` (API de Cloudflare simulada + cloudflared simulado + agente y app reales).

## Instalador de un clic

«Conectar un equipo» muestra el instalador según el sistema (pestañas Windows · Mac/Linux · Manual):
- **Windows:** botón **Descargar instalador** → `Instalar-servidor-Hashcod.cmd` (doble clic) o, en PowerShell,
  `irm "https://hashcodcodespace.dev/servidor/instalar.ps1?code=HCN-…" | iex`. Sin permisos de administrador.
- **Mac/Linux:** `curl -fsSL "https://hashcodcodespace.dev/servidor/instalar.sh?code=HCN-…" | sh`.

El instalador: Node.js portátil si falta (verifica su SHA-256 con `SHASUMS256.txt`), `cloudflared` (de las versiones
oficiales de Cloudflare en GitHub), el agente servido por la propia plataforma (`/servidor/agente/*`, solo los archivos del
modo servidor), vincula el equipo **preguntando antes** y lo deja **arrancando solo** y en segundo plano: acceso directo
oculto en Inicio (Windows), LaunchAgent (Mac), servicio de usuario de systemd o `@reboot` en crontab (Linux). Registro en
`agente.log` (rota a 1 MB). Volver a ejecutarlo **actualiza** el agente sin crear otro servidor. El código va incrustado
en el script (10 min, un uso); un código malformado se descarta, nunca se inserta.

Desinstalar: `irm "https://hashcodcodespace.dev/servidor/desinstalar.ps1" | iex` (Windows) o
`curl -fsSL "https://hashcodcodespace.dev/servidor/desinstalar.sh" | sh` (Mac/Linux): detiene el agente, quita el
arranque automático, borra el token y la carpeta. El servidor se elimina de la cuenta en «Mis servidores».

Código: `hashcod-nodes-install.php`, `local-agent/install/`. Prueba: `node tests/e2e/test_nodes_install.cjs` (instalación
real con `curl | sh` en Linux). El script de Windows no se pudo ejecutar en el entorno de pruebas: se valida en un equipo.

## Límites de tráfico y denuncias

**Tráfico mensual por servidor** — el del plan (Gratis 1 GB, Pro 20 GB; ver «Planes»); el admin puede poner
un límite propio a un servidor (**Límite**, 0 = el de siempre) o **Reiniciar consumo** del mes. La puerta de enlace
cuenta los bytes servidos (peticiones, respuestas y WebSockets) y el agente los informa en cada señal (a los 10 s si hay
tráfico pendiente; si el informe falla, los conserva). Al llegar al límite la plataforma cambia la ruta del túnel a
**503 en Cloudflare** y el agente deja de publicar hasta el mes siguiente (UTC). La tarjeta del usuario muestra
«Tráfico este mes» con su barra; el admin ve el consumo de cada servidor y el filtro «Límite alcanzado».
Límite conocido: el consumo lo informa el agente; quien modifique su agente podría informar menos. Para eso están las
denuncias y la suspensión en el borde.

**Peticiones por visitante** — la puerta de enlace limita a 600 por minuto y por IP de visitante (`CF-Connecting-IP`;
`HASHCOD_GATEWAY_RATE` en el equipo). Al pasarlo responde 429 con una página clara.

**Denuncias** — página pública **/denunciar** (`?s=12` rellena el servidor): dirección, motivo, página concreta,
detalles y correo opcional; 5 denuncias por hora y por IP; exenta del bloqueo de VPN. Cada página de la puerta de enlace
(privado, app caída, límite…) enlaza a ella y todas las respuestas llevan `X-Hashcod-Report`. En el admin,
**Infraestructura › Denuncias**: abiertas / con suspensión / descartadas; **Suspender servidor** (motivo «Denuncia: …»
que ve el dueño; 503 en el borde al instante) o **Descartar**. API: `POST /api/nodes/report`,
`GET /api/admin/node-reports`, `POST /api/admin/node-report {id, action: suspend|dismiss, note}`,
`POST /api/admin/node {id, action: quota, gb} | {id, action: reset-usage}`.

Prueba: `node tests/e2e/test_nodes_abuse.cjs` (agente y app reales, Cloudflare simulado, Chromium).

## Planes: Gratis y Pro

| | Gratis | Pro |
|---|---|---|
| Servidores por cuenta | 1 | hasta 5 |
| Visibilidad | solo privado (enlace de entrada del dueño) | privado o público |
| Tráfico por servidor | 1 GB/mes | 20 GB/mes |

- **Pro** = suscripción pagada (cookie del periodo con `proExpiresAt`) o Pro concedido a la cuenta desde el admin
  (`accountProEnds`). El mes de prueba cuenta como Gratis.
- El Pro que ve la plataforma se **anota en los servidores del dueño** (`owner_pro_until`, solo sube): así el agente,
  que no tiene sesión de navegador, recibe el mismo plan, y los demás dispositivos de la cuenta también.
- **Si el Pro vence no se borra nada**: los servidores más antiguos conservan su lugar; los que pasan del plan
  quedan *fuera de plan* (la orilla de Cloudflare responde 503, el agente deja de publicar, «Abrir» se oculta) y lo
  público se trata como privado. La elección «público» se guarda para cuando vuelva Pro. Al eliminar uno, el siguiente
  entra en el plan.
- La API responde `409` con `code: plan_limit` (más servidores de los del plan, o abrir uno fuera de plan) o
  `code: plan_public` (publicar para cualquiera sin Pro); «Mis servidores» ofrece **Pasar a Pro**, que cierra el
  diálogo y abre el checkout de la plataforma (`hashcod:pro-required`).
- Un límite propio puesto por el admin (`Límite`) sigue mandando sobre el del plan.
- Ajustables con variables de Railway (opcionales): `HASHCOD_NODES_FREE_SERVERS`, `HASHCOD_NODES_FREE_GB`
  (antes `HASHCOD_NODES_MONTHLY_GB`, que sigue valiendo), `HASHCOD_NODES_FREE_PUBLIC` (1 = Gratis puede publicar),
  `HASHCOD_NODES_PRO_SERVERS`, `HASHCOD_NODES_PRO_GB`.
- Prueba: `node tests/e2e/test_nodes_plans.cjs`.

## Servidor desconectado: arrancar, reparar o volver a vincular

Cuando un servidor activo deja de dar señal, su tarjeta en «Mis servidores» muestra **«Tu equipo no responde»**
(plegado si lleva menos de 10 minutos callado, abierto si lleva más). La pestaña sigue el sistema del servidor:

1. Encender el equipo y entrar a la sesión (el agente arranca solo).
2. Arrancarlo ahora: Windows `…\Hashcod\servidor\iniciar.ps1` oculto; Mac/Linux `nohup ~/.hashcod/servidor/iniciar.sh &`.
3. Repararlo: el instalador **sin código** (`/servidor/instalar.cmd?repair=1` descarga «Reparar-servidor-Hashcod.cmd»,
   o `instalar.ps1` / `instalar.sh`). En un equipo ya vinculado actualiza el agente y su arranque automático y lo vuelve
   a arrancar, sin crear otro servidor.
4. Ver el registro (`agente.log`).

Si el reparador dice que falta el código, el equipo perdió su vínculo: eliminar el servidor y «Conectar un equipo».
La plataforma solo muestra instrucciones; nunca ejecuta nada en el equipo del usuario.
