# Auditoría de Supabase — Fase 0 (RLS y claves)

Fecha: 2026-10-16. Alcance: `supabase/` (migraciones, `schema.sql`, Edge Function `hashcod-shared-cloud`), el uso de Supabase desde PHP y los secretos del repositorio. **No pude ver el panel de Supabase ni Railway**: lo que depende de ellos está marcado «por confirmar».

## Resultado
| # | Hallazgo | Gravedad | Estado |
|---|---|---|---|
| 1 | La Edge Function no tiene puerta: cualquiera que conozca su URL (está en el repositorio) puede llamarla sin pasar por PHP. Las cuentas, el consentimiento y los límites viven en PHP, así que se podían saltar para lo que guarda la función (Files, estado compartido, constructor, cuota), y `X-Forwarded-For` (límites y tope de pruebas por red) se podía falsear. | Alta | **Corregido en el código** (secreto compartido `X-Hashcod-Gateway`, opcional hasta que lo actives). Falta que lo actives: ver abajo. |
| 2 | `scripts/mldsa87_access.py` importaba `generate_keypair`, que no existe en `pqcrypto==1.0.0` (la versión fijada en `requirements-streamlit.txt`): generar claves, firmar y verificar ML-DSA-87 fallaba. Lo usan las acciones PQC y la verificación del acceso criptográfico. | Alta (por confirmar el efecto en producción) | **Corregido** (compatible con 0.x y 1.x, probado con keygen → firma → verificación válida y alterada). |
| 3 | Las tablas de `public` (las que expone la API REST) tenían RLS, pero conservaban los permisos por defecto de `anon`/`authenticated`; solo `l8_chat_messages` los revocaba. Una política añadida por error habría abierto la tabla. | Media | **Corregido** (migración `20261016130000_revoke_public_api_grants.sql`, idempotente y probada). |
| 4 | RLS: las 48 tablas de migraciones y `schema.sql` lo tienen activo (42 explícito, 6 por un bucle en `20261008000423_code_reviews.sql`); el esquema `hashcod_shared` además revoca todo a `anon`/`authenticated`; no hay políticas abiertas ni funciones `SECURITY DEFINER` sin `search_path`. | — | Correcto. Ahora lo vigila `tests/security/test-supabase-rls.cjs` (falla si una migración nueva rompe algo de esto). |
| 5 | Secretos: ningún archivo versionado contiene claves reales (la búsqueda solo encuentra datos falsos de pruebas de redacción). El bucket de Storage se crea privado (`public => false`). | — | Correcto. |
| 6 | La clave service-role que usan las cuentas (recuperación, sesiones revocables, mes gratis) es nueva en Railway. | Informativa | Solo servidor, variable propia `HASHCOD_AUTH_SUPABASE_SERVICE_KEY`; nunca se devuelve al navegador ni se escribe en el repositorio. Sin ella esas funciones se apagan y el resto funciona. |
| 7 | No hay `supabase/config.toml`, así que cómo se despliega la función (`verify_jwt`) no está en el repositorio. | Baja | Por confirmar en el panel. |

## Qué tienes que hacer tú
**A. Activar la puerta de la Edge Function (hallazgo 1)** — en este orden, para no cortar la plataforma:
1. Inventa un secreto largo (por ejemplo 48 caracteres aleatorios).
2. Despliega la función con el código nuevo (`gateway.ts` e `index.ts`). Mientras no exista el secreto en Supabase, todo sigue igual.
3. Railway › Variables: crea `HASHCOD_EDGE_GATEWAY_SECRET` con ese valor y espera al despliegue (PHP ya envía la cabecera).
4. Supabase › Edge Functions › Secrets: crea `HASHCOD_GATEWAY_SECRET` con **el mismo** valor.
5. Comprueba que la plataforma sigue funcionando y que una llamada directa a la función sin la cabecera responde 403.
Para volver atrás: borra `HASHCOD_GATEWAY_SECRET` en Supabase.

**B. Aplicar la migración** `20261016130000_revoke_public_api_grants.sql` en el editor SQL.

**C. Por confirmar en Supabase:** Project Settings › API › *Exposed schemas* debe contener solo `public` (no `hashcod_shared`); y en Edge Functions, `hashcod-shared-cloud` con *Verify JWT* desactivado (PHP no envía JWT) — por eso la puerta del punto A es necesaria.

**D. Confirmar en producción (hallazgo 2):** si las acciones PQC o el acceso ML-DSA-87 no funcionaban, desde el despliegue siguiente a este commit lo harán.

## Cómo repetir la auditoría
`node tests/security/test-supabase-rls.cjs --report` lista las tablas; el mismo comando sin `--report` es la comprobación que falla si algo se abre.
