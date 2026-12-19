# Issue ticket

El rectángulo de la barra de herramientas es el botón **Issue ticket**: un bloque negro de esquinas rectas con marcas en cruz en sus
cuatro esquinas, y el contenido alineado a la izquierda: el icono de ticket con verificación (`solar:ticket-check-linear` de Solar
Icons por 480 Design, CC BY 4.0, elegido en [Icônes](https://github.com/made-in-common/icones)) y después el texto. Abre la lista de
tickets de la cuenta.

La ventana sigue la guía de diseño de [Taste Skill](https://github.com/Leonxlnx/taste-skill) (MIT). En pantallas anchas la lista va a
la izquierda y el ticket abierto a la derecha, con el más reciente abierto al entrar; en el teléfono se pasa de la lista al ticket y se
vuelve con «Tickets» o Escape. Cada fila es un talón del pase: el tipo de archivo y la hora, una perforación con muescas, el nombre, el
día, el tamaño, el estado (punto y palabra) y el número. La fila abierta lleva un borde negro, como el botón. Las flechas arriba y abajo
pasan de un ticket a otro. Los pasos del registro van en tinta, el último relleno y uno alterado en rojo.

Cada vez que una cuenta **envía un archivo a tokenizar** (`/api/tokenization`, acción `submit`), el **servidor** emite y sella un
ticket para esa solicitud. El navegador no crea nada: solo lo lee. El ticket se ve con el estilo del «Boarding Pass» de
[Kokonut UI](https://kokonutui.com) (MIT, @dorianbaffier), adaptado en `center-empty-state-build/IssueTicketPass.tsx`.

## Qué guarda

- **Número** `TK-XXXXX-XXXXX`, derivado del sello (no se puede elegir).
- **Archivo**: nombre, tipo y tamaño en bytes, tomados del registro de archivos del servidor, no de lo que mande el navegador.
- **Cuenta** que lo envió, **día y hora** del envío.
- **Registro del proceso**, un paso por cada etapa: solicitud recibida, cuenta verificada, archivo comprobado, en cola de tokenización,
  índice del Mercado, ticket emitido. Después, cada cambio de estado que haga el administrador (Pendiente, En proceso, Retrasada,
  Esperando pago, Completada) y la constancia vinculada se **añaden** al final como pasos nuevos.

## Por qué no se puede editar ni falsificar

1. **Solo el servidor lo crea**, dentro de `hashcod-tokenization.php`, después de verificar la sesión, la clave de la cuenta y la
   respuesta del servicio de tokenización. Es idempotente: reenviar la misma solicitud devuelve el mismo ticket.
2. **No hay API para cambiarlo.** `/api/issue-tickets` (`issue-tickets-api.php`) acepta solo `list` y `get`. Cualquier otra acción
   responde `read_only`. Exige mismo origen, `X-Requested-With` y límite de consultas.
3. **Solo inserción en la base de datos.** Las tablas `hc_issue_tickets` y `hc_issue_ticket_events` tienen disparadores que rechazan
   `UPDATE`, `DELETE` y `TRUNCATE` (`config/issue-tickets-schema.sql`; en SQLite, `RAISE(ABORT)`).
4. **Sello y cadena con HMAC-SHA256.** El ticket lleva un sello sobre todos sus datos, y cada paso guarda el hash del anterior más el
   suyo (el primero parte del sello). La clave se deriva con HKDF del secreto del servidor y nunca sale de él.
5. **Detección a la vista.** Cada vez que se lee un ticket, el servidor recalcula el sello y toda la cadena. Si alguien tocó la base de
   datos por fuera (quitando los disparadores), el ticket aparece como **«Alterado»** y se marca el paso exacto donde se rompe.

Prueba: `tests/security/test-issue-tickets.php` (emisión, idempotencia, alcance por cuenta, disparadores, cuatro tipos de manipulación
y la API de solo lectura) y `tests/e2e/test_tokenization_proxy.js` (el envío real devuelve el número de ticket).

## Quién ve qué

- Cada cuenta con sesión ve **solo sus tickets**. Pedir el número de otra cuenta responde «no existe o no es de tu cuenta».
- El **administrador** (credencial de administrador) ve **todos**, con la cuenta de cada uno.
- Las sesiones de invitado no ven tickets.

## Base de datos

Con la base de estado compartida (`HASHCOD_STATE_DATABASE_URL`, Postgres) las tablas se crean solas la primera vez que se usan, bajo un
bloqueo consultivo, y quedan anotadas en `schema_meta` como `issue_tickets`. Sin ella se usa SQLite en
`data_storage/issue-tickets/tickets.sqlite` (o `HASHCOD_ISSUE_TICKETS_DB`).

La función del borde (`supabase/functions/hashcod-shared-cloud/tokenization.ts`) devuelve ahora también el nombre, tipo y tamaño del
archivo al guardar la solicitud. Mientras no se despliegue ese cambio, el servidor los busca en el registro de archivos de la cuenta.
