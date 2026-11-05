# Bloqueo de VPN, proxy y Tor

**Qué hace:** nadie usa la plataforma a través de una VPN, un proxy o Tor. Una página web no puede apagar la VPN del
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
