# COBIT 4.1 aplicado a la fase de entrada

COBIT 4.1 define **34 procesos de TI** en cuatro dominios (PO 10, AI 7, DS 13, ME 4). La analogía con la puerta de entrada por IP (`ABUSE_GATE.md`):

| Idea de COBIT | En la puerta de entrada |
|---|---|
| Objetivo de negocio → objetivo de TI | Proteger la disponibilidad y la seguridad de la plataforma sin identificar al usuario, solo por IP |
| Proceso con control y evidencia | Cada una de las 34 filas de `config/abuse-gate-cobit.json` tiene control, estado y evidencia comprobable |
| Riesgo → regla | Cada regla de `config/abuse-gate-rules.json` lleva el campo `cobit` con los procesos que sirve (p. ej. `honeypot` → DS5, DS8) |
| Monitorizar y evaluar | `php scripts/gate.php cobit` verifica el mapa; `tests/security/test-abuse-gate-cobit.php` lo comprueba en CI |
| Gobierno | El paso `observe → enforce` es una decisión humana documentada |

Cada decisión de la puerta incluye en sus razones los procesos COBIT de las reglas que dispararon (`reasons[].cobit`), de modo que un bloqueo se puede rastrear hasta el proceso de gestión que lo justifica.

## Estado (autoevaluación, no una auditoría ni certificación COBIT)
Ejecuta `php scripts/gate.php cobit` para el estado actual y la verificación. Resumen al crear este documento: 15 implementados, 14 parciales, 1 brecha (PO7, recursos humanos), 4 no aplicables (PO5, AI5, DS6, DS12). Los parciales y la brecha no se maquillan: son trabajo pendiente real (SLO numérico, métricas, formación, revisión periódica de gobierno, evaluación legal de privacidad).

## RACI de la fase (PO4)
| Actividad | Propietario de la plataforma | Operador (CLI) | Agente de desarrollo |
|---|---|---|---|
| Aprobar paso a `enforce` | A/R | C | I |
| Ajustar la ley (reglas) | A | C | R (con pruebas) |
| Revisar informe y falsos positivos | A | R | C |
| Allow/unban de una IP | A | R | I |
| Mantener código y pruebas | A | I | R |

Hoy el propietario y el operador son la misma persona: no hay separación de funciones real (de ahí PO4 = parcial).

## Cómo se mantiene
Añadir una regla exige etiquetarla con `cobit` y citarla como evidencia en el proceso correspondiente; si no, la prueba falla. Si se borra una función, archivo o prueba citados como evidencia, también falla.
