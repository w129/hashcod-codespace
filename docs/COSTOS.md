# Control de costes del backend

## Llamadas de IA pagadas con claves del servidor (`ai-spend-guard.php`)
Si defines en Railway `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` o similares, **cada visitante dentro de un periodo de plataforma gastaría tu dinero**. Antes no había tope diario. Ahora (`ai-chat.php` con claves `env_*` y `openrouter-chat.php`):

| Variable | Por defecto | Qué limita |
|---|---|---|
| `L8_AI_ENV_DAILY_LIMIT` | 40 | llamadas/día por usuario gratuito (token de periodo, si no, IP) |
| `L8_AI_ENV_DAILY_LIMIT_PRO` | 200 | llamadas/día por usuario Pro |
| `L8_AI_ENV_GLOBAL_DAILY` | 1000 | llamadas/día entre todos, por canal |

`0` en cualquiera = **interruptor**: bloquea todo uso de claves del servidor. Un valor inválido o negativo vuelve al defecto (nunca a «sin límite»). Contadores atómicos entre réplicas con Redis; día UTC. Las llamadas con la cuenta/clave **del propio usuario** no cuentan (él paga).
Tu Railway no tenía ninguna clave de proveedor en la lista de variables, así que hoy no hay gasto expuesto; esto protege el día que añadas una.

## Otros costes que conviene conocer
- **Registro de visitas** (`gate_visits`): una fila por visita, 30 días de retención (`retention_days`). Para ahorrar espacio: `L8_GATE_TRACE=sample` (1 de cada 20) u `off`.
- **Mini red neuronal**: un latido por minuto por usuario activo (≈ 100 bytes) y como mucho 10 pasos de entrenamiento por IP y hora. Se apaga con `L8_NEURAL=off`.
- **Réplicas**: cada réplica extra cuesta recursos en Railway; vigila la pestaña Metrics antes de dejar 2 de forma permanente.
