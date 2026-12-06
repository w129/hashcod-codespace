# Tu límite: límite de gasto RaaS

En la pantalla principal, justo debajo de **Horas pico**, está **Tu límite**: un teclado donde la cuenta escribe cuánto quiere gastar
en RaaS este mes y lo guarda con el botón de abajo. Es un tope real, no un aviso.

## Qué hace

- **Guardar:** se escribe con el teclado en pantalla o el físico (la coma vale como punto), con los importes de un toque
  (US$10, US$25, US$50) o borrando. Hasta 7 cifras enteras y dos centavos. «Guardar US$X» lo guarda en la cuenta.
  «Quitar el límite» lo borra.
- **Frenar:** una herramienta cuyo precio pasaría el límite del mes no se abre y no se cobra:
  - en el navegador (`first-screen-branched-menu-build/lib/budget-gate.js`) sale el aviso «Llegaste a tu límite de gasto…» con lo que
    cuesta y lo que queda en la barra de herramientas, Gitbook y las dos herramientas del paginador.
  - en el servidor, `POST /api/platform-raas` responde **402 `raas_budget`** y el uso queda sin cobro.
  - El servidor de Jupyter MFA verifica el límite para cada entrada nueva. Si la entrada supera el límite, devuelve 402. Puedes reabrir la entrada de tu cuenta durante las 3 horas que cubre el cobro inicial. Los cuadernos abiertos siguen funcionando.
  - Las herramientas gratis nunca se frenan. Los certificados PSOT que emite el administrador no se frenan (no los decide la cuenta).
- **La cara:** tocarla cambia entre la cara original del componente y una de mujer del mismo estilo; queda guardada en la cuenta.
  Son SVG locales (DiceBear «Notionists» de Zoish, CC0, `lib/notionists-faces.js`): el navegador no pide nada a api.dicebear.com.

## Dónde vive

- `platform-raas-lib.php`: `raasBudgetGet`, `raasBudgetSet`, `raasBudgetAllows`, `raasBudgetView`, `RaasBudgetExceeded`. Un documento
  por dueño en el almacén compartido (PostgreSQL, `raas-budget/<bucket>`; en local `data_storage/platform-raas/budget-<bucket>.json`).
  El dueño es la cuenta con sesión, o este navegador sin cuenta. Lo gastado es todo lo del mes (navegador y cuenta juntos).
- `GET /api/platform-raas` trae `budget: {limit, avatar, spent, left, max}`; `POST {budget: número|null, avatar?: 'original'|'mujer'}`
  lo cambia. Si el límite no se puede leer, no frena (nunca bloquea por un fallo de lectura).
- `first-screen-branched-menu-build/AmountPad.jsx` + `amount-pad.css`: el «Amount Pad» de Kokonut UI (MIT) adaptado a los tokens de la
  pantalla principal, sin Tailwind, lucide ni motion.

## Pruebas

- `php tests/test_raas_budget.php` (archivo) y `RAAS_TEST_REDIS=redis://127.0.0.1:6390/0 php tests/test_raas_budget.php` (Redis).
- `node tests/e2e/test_amount_pad_browser.js`: router real por HTTPS y Chromium; debajo de Horas pico, cara guardada, teclado, guardar,
  402, Toolbook frenada, Jupyter MFA, quitar, 1440 y 390 px, sin errores de CSP ni peticiones a DiceBear.
