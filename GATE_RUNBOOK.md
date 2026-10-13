# Runbook de la puerta de entrada

## Roles
- **Propietario**: aprueba el paso a `enforce`, los cambios de reglas y las excepciones.
- **Operador**: revisa el informe, resuelve falsos positivos (`allow`/`unban`) y ejecuta la purga.
- **Desarrollo**: mantiene código y pruebas; todo cambio de reglas lleva etiqueta `cobit` y pasa los tests.
(Hoy propietario y operador son la misma persona: no hay separación de funciones real.)

## Formación del operador (lista)
1. Leer `ABUSE_GATE.md` y `COBIT_GATE.md`.
2. Ejecutar `php scripts/gate.php report`, `explain <ip>` y `metrics`; interpretar una razón y sus puntos.
3. Practicar `allow <ip>` y `unban <ip>` sobre una IP de prueba.
4. Ejecutar `php scripts/gate.php calibrate` y entender la recomendación.
5. Conocer los límites: IP compartida (NAT/VPN), sin Redis el historial es local.

## Procedimientos
- **Un usuario legítimo está bloqueado**: `explain <ip>` → si es falso positivo, `unban <ip>` (o `allow <ip> 86400`) y anotar qué regla lo causó; si se repite, ajustar umbrales o la regla.
- **Pasar a enforce**: `php scripts/gate.php promote-check` debe decir «puedes pasar» (≥ 7 días con tráfico, ≥ 1000 evaluaciones, marcado ≤ 2 %, reversiones ≤ 10 %, errores ≤ 0,1 %) y `scripts/gate-bench.php` debe cumplir el SLO. El comando solo aconseja; el cambio lo decide una persona. Cambiar `L8_ABUSE_GATE=enforce` y vigilar `metrics` (reversiones) 48 h.
- **Volver atrás**: `L8_ABUSE_GATE=observe` (o `off`); efecto inmediato en la siguiente petición.
- **Revisión periódica**: cada mes revisar `calibrate`, retención, y el mapa COBIT (`php scripts/gate.php cobit`).

## Simulacros recomendados
Honeypot (ver que bloquea y que `unban` libera), caída de Redis (la puerta debe seguir sirviendo), archivo de reglas roto (debe usar reglas internas).
