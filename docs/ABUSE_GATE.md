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

## Red neuronal (SwiGLU / GELU / ReLU)
`abuse-gate-nn.php`: una red feed-forward en PHP puro (sin dependencias) sobre 10 características derivadas de los contadores de la IP (volumen de peticiones, proporción API/páginas, 404, límites de tasa, fallos de entrada, trampa honeypot, rutas sondeadas, navegadores distintos). Capa oculta ReLU, GELU o SwiGLU (por defecto SwiGLU, 8 neuronas) y salida p(abuso) en [0,1]. Modelo en `config/abuse-gate-model.json`; entrenamiento offline con `php scripts/gate-train.php --synthetic` (o `--from-log` con datos reales).
- **Es una señal, no la decisión.** En `config/abuse-gate-rules.json` la regla `neural_score` está en **modo sombra** (`"shadow": true`): se calcula y se registra con sus características, pero suma 0 puntos. Si la activas (`"shadow": false`) solo puede **sumar** hasta `max_points` (30) y la validación rechaza un tope que alcance el umbral de bloqueo: no puede bloquear una IP por sí sola ni bajar una puntuación. Un modelo ausente o inválido no tiene efecto (falla abierta).
- **Qué aprendió el modelo incluido:** se entrenó con visitantes sintéticos etiquetados por las reglas actuales (destilación): aproxima las reglas (≈94 % de acuerdo en datos de prueba sintéticos), **no aporta información nueva**. Su valor llega al reentrenarlo con decisiones reales (`--from-log`, que se niega a entrenar con menos de 200 muestras o 20 marcadas) y compararlo en sombra con las reglas antes de activarlo.
- Coste medido: unas decenas de microsegundos por inferencia; solo corre al reevaluar una IP (la decisión se cachea 10 s).

## Registro de visitas (qué se graba cada vez que alguien entra)
Cada **visita** deja un registro (`L8_GATE_TRACE=all`, por defecto; `sample` = 1 de cada 20; `off` = ninguno). Una visita empieza cuando una IP aparece tras 30 minutos de silencio; las peticiones siguientes de esa visita no crean más registros.

**Qué contiene:** hora, hash HMAC de la IP, id de visita, instancia que atendió (hash del nombre del host), decisión de la puerta (acción, puntuación, razones con puntos), características y probabilidad de la red neuronal, ruta de entrada **normalizada** (sin query, máximo 2 segmentos, ids y tokens sustituidos por `:id`), familia de cliente (chrome, firefox, safari, edge, script, bot, empty, other), y **cómo se comportó la plataforma**: código de estado, duración total, memoria pico, coste de la puerta, versión de PHP, nº de procesos, y si Redis y PostgreSQL compartidos estaban activos.

**Qué NO contiene (a propósito):** la IP en claro, la cadena completa del User-Agent, cabeceras, cookies, tokens, parámetros de la URL, cuerpos de petición ni contenido de usuario. Las IP locales o privadas no se registran.

**Dónde y cuánto tiempo:** PostgreSQL (`gate_visits`, compartido por todas las réplicas) o `data_storage/security/gate/visits.jsonl` si no hay base; se purga pasados `retention_days` (30). Consulta: `php scripts/gate.php visits [n]` y `php scripts/gate.php visits-summary [dias]` (visitas, p50/p95 de duración, errores 5xx/4xx, por acción, instancia y cliente). Reentrenar la red con todas las entradas: `php scripts/gate-train.php --from-visits` (la etiqueta es la decisión de las reglas, no una verdad externa).

**Aviso sobre privacidad:** un hash con clave de una IP sigue siendo un dato personal seudonimizado en muchas jurisdicciones (p. ej. RGPD). Esto reduce el riesgo, no lo elimina: conviene que la política de privacidad lo declare (finalidad: seguridad y diagnóstico; retención: 30 días) y revisarlo con asesoría legal. Si no quieres grabar nada, `L8_GATE_TRACE=off`.

## Mitigaciones incorporadas
- **IPv6**: toda la /64 cuenta como un único visitante (un equipo posee su /64; rotar dentro de ella no reinicia el historial). IPv4 mapeada = IPv4.
- **Redes compartidas (NAT/CGNAT/oficinas)**: la regla `shared_network` resta puntos cuando tras una IP hay ≥ 4 navegadores distintos, salvo que exista una señal dura (honeypot, fallos de entrada).
- **Coste**: medido con `php scripts/gate-bench.php` (SLO p99 ≤ 10 ms; medido p99 ≈ 4.6 ms con caché local y ≈ 1.7 ms con Redis).
- **Calibración**: `php scripts/gate.php calibrate` resume lo observado y recomienda si es razonable pasar a `enforce`; `metrics` muestra evaluaciones, acciones, reversiones manuales y errores por día.
- Procedimientos y formación: `GATE_RUNBOOK.md`.

## Varias réplicas
Las réplicas comparten historial, bans y métricas por Redis. La clave del hash se deriva de la credencial de Redis (idéntica en todas) cuando no se define `L8_ABUSE_GATE_KEY`; sin ella cada réplica tendría una clave distinta y un historial partido. Probado con procesos PHP reales sobre un Redis real (`tests/security/test-abuse-gate-replicas.php`). Dossier de auditoría: `GATE_AUDIT_BRIEF.md`. Paso a enforce: `php scripts/gate.php promote-check`.

## Límites que no se pueden eliminar desde el backend
- Una IP nunca es una persona: la mitigación reduce los falsos positivos, no los elimina; quien rota entre /64 o redes distintas sigue esquivando el control. Por eso el castigo es temporal y existe `unban`.
- Los umbrales solo se calibran con tráfico real: la herramienta existe, pero hay que ejecutar `observe` en producción unos días.
- Con `REDIS_URL` el historial se comparte entre instancias; sin él es local a cada instancia.
- Edición de escritorio: todo es loopback, la puerta no actúa (ver `WEB_DESKTOP_PARITY.md`).
- COBIT es una autoevaluación, no una certificación.
