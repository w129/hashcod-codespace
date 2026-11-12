# Mover la base de datos de la plataforma a Supabase (y dejar de pagar Postgres en Railway)

Un servicio Postgres dentro de Railway cobra memoria **todo el día**, aunque nadie use la plataforma. Supabase ya está en uso (cuentas
y archivos) y su plan gratuito incluye una base PostgreSQL de 500 MB. La plataforma puede guardar ahí todas sus tablas.

## Qué pasa con la seguridad

Supabase publica el esquema `public` por su API REST con la clave anónima, que va dentro de las páginas web. Por eso, cuando la
dirección es de Supabase, la plataforma **nunca usa `public`**: crea y usa el esquema privado `hashcod_private` y quita todo acceso a los
roles de la API (`anon`, `authenticated`). Si alguien pusiera `?schema=public`, la plataforma se niega a arrancar con esa base.
La mini red ya usaba su propio esquema privado (`hashcod_minired`).

## Pasos (sin copiar contraseñas en ningún chat)

1. **Supabase** › Project Settings › Database › *Connection string* › **Session pooler** (URI, puerto 5432). Úsala tal cual. El
   *Transaction pooler* (6543) no sirve: la plataforma lo rechaza porque necesita sesiones completas.
2. **Railway** › servicio de la plataforma › Variables:
   - `HASHCOD_DB_MOVE_FROM` = la base actual: el valor que tenga hoy `HASHCOD_SEAL_DATABASE_URL` (por ejemplo la referencia al Postgres de
     Railway), o la palabra `sqlite` si esa variable no existía (la plataforma usaba su archivo SQLite).
   - `HASHCOD_SEAL_DATABASE_URL` = la URI de Supabase del paso 1.
   - Mini red (si `HASHCOD_MINIRED_DATABASE_URL` apunta al Postgres de Railway, p. ej. `${{Postgres.DATABASE_URL}}`):
     `HASHCOD_MINIRED_DB_MOVE_FROM` = ese valor actual, y `HASHCOD_MINIRED_DATABASE_URL` = la misma URI de Supabase.
3. **Deploy.** En el arranque, antes de abrir la plataforma, `scripts/db-move.php` copia **todas** las tablas, compara cuántas filas
   tiene cada una en las dos bases y vuelve a verificar la cadena de hashes del libro de constancias. En los registros de Railway:
   - `MOVIDA: … copiadas y verificadas, cadena del libro intacta` → la plataforma ya usa Supabase.
   - a los 5 minutos: `verificado: la base vieja no recibió nada después del traslado` (o un `AVISO` si algo se escribió en la vieja
     mientras Railway cambiaba de versión: en ese caso no borres la vieja todavía).
   - `NO SE MOVIÓ: …` → ese arranque **sigue con la base vieja**; no se pierde nada. El motivo aparece en la línea.
   - Mini red: `MINI RED MOVIDA: … modelos idénticos byte a byte` y, a los 5 minutos, `verificado: la mini red vieja…`.
4. Unos días después, con todo bien: borra `HASHCOD_DB_MOVE_FROM` (y `HASHCOD_MINIRED_DB_MOVE_FROM`) y elimina el servicio Postgres de Railway (si quieres, descarga
   antes un respaldo desde su pestaña *Backups*).

Más veces que se reinicie: el traslado ya hecho no se repite (`ya movida antes`).

## Garantías de la herramienta

- El origen solo se lee (sesión de solo lectura) y no se modifica nunca.
- Se niega si el libro de origen ya está dañado, o si el destino ya tiene datos en alguna tabla (no mezcla bases).
- Todo en una sola transacción: si algo falla, el destino queda como estaba.
- Copia también las tablas que no conoce (crea en el destino las que falten con las columnas y la clave primaria del origen) y deja
  los contadores automáticos después del último id copiado.
- No imprime direcciones ni contraseñas.

A mano, desde cualquier equipo con PHP y `pdo_pgsql`:

```bash
php scripts/db-move.php --from "<origen>" --to "<destino>" --dry-run
```

## Límites

- La mini red se mueve con su propio modo (`--minired`): crea su esquema `hashcod_minired` en el destino con su `schema.sql`
  (restricciones, índices, claves foráneas y privilegios retirados tal cual), copia en orden de dependencias, conserva los ids de
  aprendizaje (la numeración sigue después) y comprueba que los modelos son idénticos byte a byte.
- El plan gratuito de Supabase pausa los proyectos tras 7 días sin actividad; la plataforma lo usa en cada inicio de sesión, así
  que en la práctica no ocurre, pero conviene saberlo.
- Probado contra PostgreSQL 16 real (`tests/security/test-db-move.php`, `tests/test_constancia_postgres.php` con y sin esquema
  privado). **No probado contra un proyecto Supabase real** desde aquí.

## Pruebas

```bash
DB_MOVE_TEST_PG=postgres://postgres@127.0.0.1:5432 php tests/security/test-db-move.php
```
