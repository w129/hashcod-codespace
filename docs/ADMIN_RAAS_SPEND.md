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
