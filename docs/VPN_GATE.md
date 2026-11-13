# Acceso por VPN y bloqueo de proxy y Tor

Las conexiones clasificadas como VPN pueden entrar. Las conexiones clasificadas como proxy o Tor reciben
un aviso en la página y `403 {code: "vpn_blocked"}` en la API. La página vuelve a comprobar la conexión
durante la sesión y al cambiar de red o regresar a la pestaña.

## Detección
1. **IPQualityScore** si existe `IPQS_API_KEY` (la misma clave de `threat-intel.php`): VPN, proxy y Tor. Recomendado.
2. Si no, **proxycheck.io**: funciona sin clave (~1 000 consultas al día); `PROXYCHECK_API_KEY` sube el límite.
3. Cada veredicto se guarda por IP (1 h si el proveedor marca la conexión, 6 h si no). Si ningún proveedor responde, se deja entrar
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
