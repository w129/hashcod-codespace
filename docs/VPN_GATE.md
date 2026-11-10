# Bloqueo de VPN, proxy y Tor

**Qué hace:** bloquea VPN, proxy y Tor. Las IPs de salida de navegadores de IA aprobadas explícitamente por el administrador pueden exceptuarse de VPN/proxy con caducidad; Tor sigue bloqueado. Una página web no puede apagar la VPN del
usuario (vive en su sistema operativo), así que el servidor reconoce la conexión y, en lugar de la plataforma, muestra
**«Desactiva tu VPN para entrar»** (las llamadas a la API responden `403 {code: "vpn_blocked"}`). El usuario la apaga,
pulsa **Ya la desactivé** y entra; al salir puede volver a activarla. Si activa una VPN a mitad de sesión, la página lo
detecta en menos de un minuto (o al cambiar de red / volver a la pestaña) y se cierra con la misma pantalla.

## Detección
1. **IPQualityScore** si existe `IPQS_API_KEY` (la misma clave de `threat-intel.php`): VPN, proxy y Tor. Recomendado.
2. Si no, **proxycheck.io**: funciona sin clave (~1 000 consultas al día); `PROXYCHECK_API_KEY` sube el límite.
3. Cada veredicto se guarda por IP (1 h si bloquea, 6 h si no). Si ningún proveedor responde, se deja entrar
   (*fail open*: un proveedor caído no puede dejar fuera a todos) y se registra en el log `[vpn-gate]`.

## Nunca se bloquea
El administrador (credencial de admin), direcciones privadas/locales (health checks de Railway), el panel `/admin*` y
`/api/admin*`, las superficies públicas de verificación (`/verify/…`, `/api/constancia/public/…`, `ledger-head`, `/transparencia`, `/integraciones`, `/verificar-lote`, `/badge/…`,
certificados de revisión, `/.well-known/`), archivos estáticos, `/apps/` y el propio `/api/vpn-gate`.

## Variables (Railway)
| Variable | Para qué |
|---|---|
| `IPQS_API_KEY` | Detección más fiable (recomendada). |
| `PROXYCHECK_API_KEY` | Opcional: más consultas diarias en proxycheck.io. |
| `HASHCOD_VPN_GATE=off` | Apaga el bloqueo por completo. |
| `HASHCOD_VPN_GATE_ALLOW` | IPs que nunca se bloquean (separadas por coma), p. ej. la oficina. |

## Código y pruebas
`vpn-gate-lib.php` (servidor, se ejecuta al inicio de `router.php`), `components/vpn-gate.js` (re-comprobación en la
página). Prueba: `node tests/e2e/test_vpn_gate.cjs` (router real con detección simulada por IP + Chromium).

**Límite conocido:** ninguna detección es perfecta: VPN residenciales o recién creadas pueden pasar, y algunas redes
corporativas o de operadoras pueden marcarse como proxy. Para esas, `HASHCOD_VPN_GATE_ALLOW`.

## Excepciones de navegadores de IA en la nube

`HASHCOD_AI_BROWSER_EGRESS_ALLOW` permite exceptuar únicamente IPs públicas de salida
aprobadas por el administrador. Es un array JSON de reglas con los campos
`provider` (identificador interno), `expiresAt` (Unix timestamp entero) e `ips`
(array de IPs exactas IPv4/IPv6). Sin configuración no se concede ninguna excepción.
Cada regla debe caducar en un máximo de 30 días a partir de la comprobación; para
una regla recién emitida se recomienda una duración mucho menor.

No se incluyen direcciones de proveedores de ejemplo para evitar autorizar por
accidente una red pública. Obtenga y confirme la IP de salida del navegador con el
proveedor antes de configurarla. El nombre del proveedor es una etiqueta administrativa,
no una prueba de identidad. La IP debe provenir del resolvedor existente
`securityClientIp()`, con la configuración correcta de proxies de confianza.

Esta política NO identifica inequívocamente a un agente: todos los visitantes que
compartan una IP aprobada tendrán la misma excepción VPN/proxy durante su vigencia.
No se aceptan User-Agent, parámetros, cabeceras de identificación ni cookies como
prueba. No se autorizan todos los centros de datos, rangos CIDR ni redes de OpenAI,
Google, Anthropic o Azure por su nombre. Compruebe que la IP corresponde al servicio
concreto, limite su duración y elimínela al terminar. Si cambia la IP del proveedor,
debe aprobarse la nueva; no existe detección universal fiable de “navegador de IA”.

La excepción se evalúa después del veredicto de red y no modifica su caché; al
caducar se vuelve a aplicar el bloqueo original inmediatamente. Tor continúa
bloqueado. Tanto `vpnGateBlocks()` como `/api/vpn-gate` aplican la misma excepción,
para que la comprobación periódica del frontend no vuelva a cerrar la plataforma.

El resto de controles —inicio de sesión, permisos, suscripción, CSRF, límites y
reputación de IP— siguen ejecutándose. No concede Pro ni acceso a cuentas.
La fuente PHP es compartida con el runtime local de escritorio; el comportamiento
existente para loopback no cambia y no requiere duplicar componentes.

Prueba nueva: `php tests/security/test_ai_browser_vpn.php`.
Regresión existente: `node tests/e2e/test_vpn_gate.cjs`.
Antes de activar: ejecutar ambas y probar en el navegador del proveedor aprobado;
confirmar que otro IP y una regla caducada siguen bloqueados, y que cerrar sesión
sigue exigiendo autenticación. Desactivar retirando la variable. Esta rama no aporta
IPs aprobadas ni activa una excepción de producción por sí sola.
