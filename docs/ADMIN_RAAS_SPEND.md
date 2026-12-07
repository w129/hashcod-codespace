# Gasto RaaS por cuenta (admin)

Panel de administración › **Negocio › Gasto RaaS** (`#gasto-raas`). Muestra lo que gastó cada cuenta, **todos los meses**
desde su primer cobro, sin recortar meses anteriores.

## De dónde salen los datos

- `GET /api/admin/raas-spend` (solo administrador: `adminRequire()` en `router.php`; no pide «Entrar gratis»).
- `admin-raas-spend-lib.php` lee los registros `raas` de la **bitácora** (`platform-journal-lib.php`, docs/JOURNAL.md).
  La bitácora es permanente y solo de añadir, así que están todos los cobros. Los contadores RaaS (`platform-raas-lib.php`)
  guardan solo 3 meses (`RAAS_MONTHS_KEPT`) y por eso no sirven aquí.
- Cada registro es una herramienta abierta con su precio:
  - «Abrió X», «Usó X» o «Entró a X» cuentan como la herramienta X;
  - los certificados PSOT se agrupan como «Certificado PSOT».
- Meses en UTC, igual que el cierre del cobro (`raasCurrentMonth()`).
- Con la base de datos compartida (PostgreSQL), una sola consulta lee los cobros de todas las cuentas. Así salen también
  las cuentas borradas de Supabase: aparecen como «Cuenta eliminada» y su gasto se conserva.
- Sin la base de datos (archivo por dueño), se lee la bitácora de cada cuenta de la lista.
- Solo cuenta lo cobrado a **cuentas** (`u:<uid>`): lo de un navegador sin sesión o de un invitado no es de una cuenta.

## La vista

- **Cifras:** total de siempre, el mes en curso, cuántas cuentas gastaron y cuántas herramientas se cobraron.
- **Barras mes a mes** de toda la plataforma (el mes en curso en negro).
- **Lista de cuentas:** primero las que más gastaron; también salen las que nunca gastaron, con US$0.00.
  - Cada cuenta se despliega en sus meses, y cada mes en sus herramientas (usos e importe).
  - Filtro «Todas / Con gasto» y búsqueda por correo.
- **CSV:** una línea por cuenta, mes y herramienta, para contabilidad.

## Pruebas

- `php tests/test_admin_raas_spend.php`: bitácora real en archivos, todos los meses, cuentas borradas.
- Con una base de datos desechable, también se prueba la consulta real en PostgreSQL:
  ```bash
  CONSTANCIA_TEST_PG=postgres://… php tests/test_admin_raas_spend.php
  ```
- `node tests/e2e/test_admin_raas_spend_browser.js`: la ruta real y el panel real en Chromium, a 1280 y 390 px.

## Deuda y pagos

Cada cuenta muestra también su saldo RaaS y su estado (al día, con deuda, bloqueada); el filtro «Con deuda» y el panel para registrar o anular pagos se explican en `docs/RAAS_DEBT.md`.

## Precios RaaS (Negocio › Precios RaaS)

El administrador asigna y cambia el precio de cada herramienta desde el panel; ningún texto de la plataforma escribe un precio a mano.

- **Dónde viven:** `platform-raas-lib.php`. `raasDefaultCatalog()` es la lista de partida; los cambios del administrador se guardan como
  excepciones en el almacén compartido (PostgreSQL, `raas-prices/catalog`; en local `data_storage/platform-raas/prices.json`).
  `raasCatalog()` devuelve la lista vigente y `GET /api/platform-raas` la manda a la plataforma en `prices`. Una excepción guardada se mantiene al actualizar los precios de partida.
- **Nunca retroactivo:** cada uso se cuenta con el precio que tenía (`herramienta@centavos`). Si un precio cambia a mitad de mes,
  el resumen muestra dos líneas (antes y después). La bitácora de deuda ya guardaba el precio de cada uso, así que la deuda tampoco cambia.
- **Límites:** de US$0.00 (gratis) a US$100.00 por cobro. «Restablecer» vuelve al precio de partida.
- **Seguridad:** `GET/POST /api/admin/raas-prices`. El POST exige la sesión de administrador, mismo origen y, con la doble entrada activa,
  la llave de hardware **una sola vez por sesión del admin**: la primera prueba (`raas-price`) deja además una cookie de permiso
  (`__Host-hashcod_admin_grant_raas_price`: HttpOnly, Secure, SameSite=Strict) atada a ese ticket del admin y a esa dirección, que vale
  hasta que la sesión termina o se cierra (`admin-passkey-lib.php`, `ADMIN_GRANT_ACTIONS`). Los siguientes cambios de precio no vuelven
  a pedir la llave; el permiso no abre ninguna otra acción protegida. El panel dice si la llave se pedirá o hasta cuándo está confirmada.
  Cada cambio queda en la auditoría encadenada (`raas-price`, `action-grant`, `action-granted`) y en «Últimos cambios» del panel.
- **Jupyter MFA.** El precio de partida es US$0.50 por una ventana de 3 horas desde la entrada inicial. El servidor cuenta las cargas de la misma cuenta durante ese plazo como una sola entrada.
- **Textos que leen el precio vigente:** el checkout (rango «por uso», extras PSOT y Jupyter MFA, beneficios), la FAQ, Seal, Jupyter MFA y
  la pestaña de complementos del admin (`center-empty-state-build/raas-prices.js`).

### Pruebas

- `php tests/test_raas_prices.php` (archivo) y `RAAS_TEST_REDIS=redis://127.0.0.1:6390/0 php tests/test_raas_prices.php` (Redis):
  cambios no retroactivos, claves antiguas, límites, restablecer y la vista del admin.
- `node tests/e2e/test_admin_dual_http.js`: la ruta real con la prueba de llave, el permiso de una vez por sesión (cookie, ticket,
  falsificación, no abre otras acciones), origen cruzado, tope y auditoría.
- `node tests/e2e/test_admin_raas_prices_browser.js`: el panel real con la librería real detrás, a 1280 y 390 px.
- `node tests/e2e/test_platform_period_browser.js`: el checkout muestra los precios del servidor, también después de un cambio.
