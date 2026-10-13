# Puerta de entrada (fase de entrada por IP)

La plataforma no tiene cuentas en la entrada: **el visitante es solo su IP**. La puerta (`abuse-gate.php`) decide por IP, antes de atender la petición:

```
Datos de entrada (la IP y su comportamiento)
  → Archivo histórico (contadores recientes por IP, compartidos vía Redis si hay `REDIS_URL`)
  → Ley (`config/abuse-gate-rules.json`: cada regla suma o resta puntos)
  → Análisis → puntuación
       < 40  : dejar la IP (allow)
       ≥ 40  : verificar (challenge)
       ≥ 85  : sacar la IP (block, ban temporal 15 min / 2 h / 24 h según la puntuación)
```

## Modos (`L8_ABUSE_GATE`)
- `observe` (por defecto): calcula y registra "lo que haría"; **no cambia nada** para el visitante.
- `enforce`: `block` → ban temporal de la IP (mismo mecanismo `securityIpBan`, compartido entre instancias); `challenge` → límite de 10 peticiones/min y respuesta de verificación Turnstile (la ruta `/api/admin-device/` no se interpone).
- `off`: desactivado.

Recomendación: dejar `observe` unos días, revisar `php scripts/gate.php report` y pasar a `enforce` solo si no hay falsos positivos.

## Señales (todas derivadas de la IP)
Inundación de peticiones, ráfaga solo-API sin cargar páginas, 404 repetidos y rutas distintas sondeadas, límites de tasa excedidos, fallos de entrada repetidos (`securityIpStrike`), trampas honeypot, heurística local de herramienta de ataque; restan: clearance Turnstile válido y varios días sin incidentes. Se pueden ajustar sin tocar código en el JSON de reglas (si el archivo es inválido se usan reglas internas, nunca un conjunto vacío).

## Privacidad y seguridad
- Historial y registro de decisiones guardan un **HMAC de la IP** (clave `L8_ABUSE_GATE_KEY`, o `L8_VAULT_MASTER_KEY`, o una clave generada en `data_storage/security/gate.key`), nunca la dirección. El único dato con IP cruda es el ban temporal que la plataforma ya tenía.
- Registro de decisiones: PostgreSQL (`gate_decisions`) si `shared-kv` está activo, si no JSONL local; se purga pasados `retention_days` (30).
- IP loopback/privada/inválida nunca se juzga. Cualquier fallo interno **no bloquea** (fail-open).
- La decisión es explicable: cada razón lleva puntos y valor.

## Operación
`php scripts/gate.php report | explain <ip> | allow <ip> [seg] | unban <ip> | purge`

## Gestión (COBIT 4.1)
La fase se gestiona con los 34 procesos de COBIT 4.1: ver `COBIT_GATE.md` y `php scripts/gate.php cobit`. Cada regla indica los procesos que sirve.

## Límites honestos
- Identificar solo por IP es débil: NAT/CGNAT, redes corporativas y VPN comparten IP (falso positivo) y un atacante puede rotar IPs (falso negativo). Por eso `observe` es el valor por defecto y el castigo es temporal.
- Sin Redis, el historial es por instancia.
- Probado en local (38 comprobaciones, incluida la compartición entre procesos con Redis); **no probado aún en producción**.
- Edición de escritorio: todo es loopback, así que la puerta no actúa (ver `WEB_DESKTOP_PARITY.md`).
