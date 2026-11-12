# Control de costes del backend

## Mantener Railway dentro de los 5 US$ del plan Hobby

El plan Hobby cuesta 5 US$ al mes e **incluye 5 US$ de uso**: mientras el uso no pase de 5 US$, no se paga nada más.
Railway cobra sobre todo la **memoria por minuto** (unos 10 US$ por GB al mes): 5 US$ dan para ~0,45 GB encendidos todo el mes.

Lo que gasta esta plataforma (medido):

| Pieza | Memoria | Cuándo |
|---|---|---|
| PHP (`php -S`) | ~40 MB | siempre |
| Caddy | ~30-50 MB | siempre |
| Modelos del buscador del admin | ~2 GB (0,9 GB con `ADMIN_SEARCH_RERANK=0`) | solo mientras el administrador busca, y **2 min** después (`ADMIN_SEARCH_IDLE`, antes 15 min) |
| Modelo local de «Responder con IA» | ~0,8 GB | solo mientras escribe una respuesta (segundos) |
| Jupyter | 0 | se ejecuta en el navegador del usuario |
| Mini red (`HASHCOD_MINIRED_DATABASE_URL`) | proceso Python aparte | siempre, solo si esa variable existe |

Ya aplicado en el código:
- **`railway.json`** (config-as-code del servicio principal): `sleepApplication: true` (Serverless: duerme tras 10 min sin
  tráfico, gratis mientras duerme, la primera visita lo despierta), `numReplicas: 1`, salud en `/healthz` y reinicio si falla.
  El servicio de Mailflare usa su propio `mailflare-service/railway.json` y no cambia.
- **Una pestaña oculta no llama al servidor**: periodo, sesión (isla superior y aviso de sesión), VPN, sincronización de imágenes y
  la copia en la nube se pausan con la pestaña oculta y comprueban al volver (los cambios locales se guardan una vez al ocultarla).
  Así una pestaña olvidada no mantiene despierto el servicio. Prueba: `tests/e2e/test_hidden_tab_quiet.js` (10 min ocultos, cero llamadas).
- Modelos del buscador del admin liberados a los 2 min.

- **Base de datos en Supabase en vez de Postgres en Railway**: `docs/DATABASE_MOVE.md` (traslado automático y verificado al arrancar).

Palancas que quedan en Railway (de mayor a menor efecto):
1. **Serverless** (Settings del servicio): el servicio duerme tras 10 min sin tráfico saliente y no consume nada mientras duerme;
   la primera visita lo despierta en unos segundos. La comprobación de `uptime.yml` es cada 3 horas, así que no lo mantiene despierto.
2. **Una sola réplica** y **ningún servicio sin uso** en el proyecto (cada servicio, base de datos o Redis cobra su propia memoria).
3. **Usage → alerta** de correo a 4 US$ (aviso sin apagar nada). El **límite duro** de 5 US$ apaga los servicios al alcanzarlo.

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
