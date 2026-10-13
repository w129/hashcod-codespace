# Dossier para auditoría externa — puerta de entrada

Material para quien audite la fase de entrada (`abuse-gate.php`). No es una auditoría: es lo que una auditoría necesita para empezar y la autocrítica previa.

## Alcance
Código: `abuse-gate.php`, `abuse-gate-cobit.php`, ganchos en `security.php` y `threat-intel.php`, `cache.php` (lectura de contadores), `shared-state.php`. Datos: `config/abuse-gate-rules.json`, `config/abuse-gate-cobit.json`. Operación: `scripts/gate.php`, `scripts/gate-bench.php`, `GATE_RUNBOOK.md`.

## Cómo reproducir las pruebas
```
php tests/security/test-abuse-gate.php            # 49: puntuación, modos, privacidad, IPv6, NAT, métricas, fallos
php tests/security/test-abuse-gate-replicas.php   # 16: réplicas reales sobre un Redis (clave común, conteo exacto, ban compartido, Redis caído)
php tests/security/test-abuse-gate-cobit.php      # 22: mapa COBIT 4.1 verificable
php scripts/gate-bench.php 3000                   # coste por petición frente al SLO
```

## Modelo de amenazas
| Amenaza | Control | Evidencia |
|---|---|---|
| Inundación / DoS de aplicación desde pocas IP | `request_flood`, `rate_limited_repeat`, ban temporal | test-abuse-gate #2, #3 |
| Escaneo de rutas, sondeo | `notfound_burst`, `distinct_notfound_paths`, honeypot | #3, #4 |
| Abuso solo-API (sin navegar) | `api_only_burst` | #5 |
| Rotación de IPv6 dentro de una /64 | identidad por /64 | #17 |
| Falso positivo por NAT/oficina | `shared_network` (no perdona honeypot) | #18 |
| Falsificar la IP de otro para que lo bloqueen | la IP viene de `securityClientIp` (proxy de confianza); la puerta no lee cabeceras por sí misma | **revisar `securityClientIp` y `L8_TRUST_PROXY`** |
| Fuga de IPs desde el historial | HMAC con clave; logs solo con hash | #9 |
| Réplicas con claves distintas (historial partido) | clave derivada de la credencial de Redis | replicas #1 |
| Redis caído | falla abierta, no rompe la petición | replicas #5 |
| Regla mal editada | validación + reglas internas | #10 |

## Autocrítica: debilidades conocidas
1. **Identidad = IP**: no hay defensa contra quien dispone de muchas IP o /64 distintas; las reglas son heurísticas, no pruebas.
2. **Falsos positivos**: los umbrales (40/85) no están calibrados con tráfico real; por eso el modo por defecto es `observe` y existe `promote-check`.
3. **Dependencia de `securityClientIp`**: si `L8_TRUST_PROXY` está activo y la plataforma es alcanzable sin pasar por el proxy de confianza, un atacante puede elegir la IP que la puerta ve. Fuera del alcance de este módulo pero determinante: auditar la topología de red.
4. **Caché local sin Redis**: `data_storage` crece con cada IP distinta (claves con TTL pero sin tope de cantidad). Con Redis el TTL lo gestiona el servidor.
5. **Un solo operador**: sin separación de funciones.
6. **Ban cruzado entre usuarios legítimos de una misma IP**: inherente a identificar por IP.
7. **Tiempo**: la decisión se cachea 10 s por IP; salvo honeypot, un cambio de comportamiento puede tardar hasta 10 s en reflejarse.

## Preguntas abiertas para el auditor
¿Es correcta la topología Railway/Caddy respecto a la confianza en cabeceras? ¿Son razonables los umbrales y las ventanas para el tráfico previsto? ¿Es suficiente la retención de 30 días y la base legal para tratar la IP (aunque se guarde con hash)?
