# Bitácora diaria (debajo de Actividad)

Un **Stepper** (jalco-ui, MIT) con un paso por día: el de hoy activo y los anteriores completados. Cada día muestra lo que hizo la
persona, a qué hora, y su cobro RaaS; abajo, el total RaaS del mes. Se actualiza al momento al entrar, al abrir una herramienta del
Toolbook y al subir a Files.

| Paso | Cuándo se anota | Cobro |
| --- | --- | --- |
| Entró a Hashcod Codespace | la primera entrada de cada día (una vez) | — |
| Abrió *herramienta* | cada herramienta del Toolbook o de la barra principal que se abre de verdad (el mismo clic que cobra `platform-raas-api.php`) | su precio (abajo) |
| Subió «*archivo*» a Files | al preparar la subida (`hashcod-shared-cloud.php`) | — |

## No se puede borrar

- **Solo se añade.** `platform-journal-lib.php` no tiene ninguna función para cambiar o quitar registros y `/api/platform-journal`
  solo admite GET (POST, PUT y DELETE responden 405).
- **Encadenada.** Cada registro guarda el hash del anterior y su propio HMAC-SHA256 (clave HKDF del secreto del servidor). Si
  alguien modifica, quita o intercala un registro directamente en la base de datos, la cadena deja de cuadrar y la bitácora muestra
  **«Cadena alterada»** en lugar de «Cadena íntegra».
- **Duradera.** Se guarda en el PostgreSQL compartido de producción (`hc_kv`, espacio `journal`), con `insertOnce` para que ningún
  número de registro se pueda reescribir. Sin cuenta, se guarda por navegador; con sesión, en la cuenta (se ve en cualquier
  dispositivo).

Prueba: `node tests/e2e/test_platform_journal.js` (HTTPS real con router.php, PostgreSQL y Chromium: entrada del día una vez, clic
real en el Toolbook con su cobro cuadrando con RaaS, 405 al intentar cambiarla y «Cadena alterada» tras modificar un registro en
la base de datos).

## Precio por herramienta (RaaS)

Cada cobro registra en la bitácora el precio vigente en el momento del uso (`platform-raas-lib.php`, `raasCatalog`).
El administrador puede ajustar los precios de partida desde **Negocio › Precios RaaS**. **Files, Buzón y Manual** son gratuitos.
Un doble clic seguido cobra una sola vez (`raas-client.js`). La pestaña RaaS de la página de pago muestra el detalle por herramienta.

| Herramienta | Clave | Precio de partida |
| --- | --- | --- |
| Cuaderno de IA | `1-1` | US$0.49 |
| Diagramas | `1-2` | US$0.20 |
| Backend | `1-3` | US$0.60 |
| drawDB | `1-4` | US$0.20 |
| Empaquetador | `2-1` | US$0.15 |
| Espacio de agentes | `2-2` | US$0.49 |
| Hashcod Bash | `2-3` | US$0.20 |
| Constructor visual | `2-4` | US$0.45 |
| Escáner OCR | `3-1` | US$0.20 |
| Hashcod Craft | `3-2` | US$1.99 (Toolbook y página 2 del paginador; al abrirse de verdad) |
| Anatomy | `3-3` | US$0.60 |
| OpenCode | `3-4` | US$0.30 |
| OpenDesign | `4-1` | US$0.55 |
| TwinDesk | `4-2` | US$0.49 |
| Instalador APK | `4-3` | US$0.10 |
| Sistema de Diseño | `4-4` | US$0.20 |
| OpenFilm Studio | `5-1` | US$1.49 |
| Enviar archivos | `5-2` | US$0.40 |
| Mis servidores | `5-3` | US$0.50 |
| Analizar PDF | `m-pdf` | US$0.25 |
| Fábrica de miniredes | `m-hin` | US$0.59 |
| Biblioteca de análisis | `m-analysis` | US$0.15 |
| ApkStart | `m-apk` | US$0.10 |
| Jupyter MFA | `m-jupyter` | US$0.50 por 3 horas desde una entrada nueva (el servidor cobra a la cuenta) |
| Formularios PSOT | `m-forms` | US$0.15 |
| Constancias de activos | `m-seal` | US$0.60 |
| Cloudroom | `m-cloudroom` | US$0.99 |
| Ubuntu Server | `m-ubuntu` | US$0.45 |
| Correo (Mailflare) | `m-mail` | US$0.40 |
| Sherlock | `m-sherlock` | US$0.45 |
| Hashcod Cloud Services | `m-cloud-services` | US$0.79 |
| MCSI skill-creation | `m-skills` | US$0.60 (una vez por pestaña, en el primer cambio real de un archivo) |
| PdfCraft | `m-pdfcraft` | US$0.30 (página 1 del paginador; al abrirse de verdad) |
| Certificado PSOT | `psot-cert` | US$67.00 por certificado emitido (lo cobra el servidor a la cuenta destino al sellarse) |

El resumen RaaS del mes agrupa los usos por herramienta y por el precio que tuvo cada uso. La bitácora conserva el importe
que se cobró en cada momento.

## Fecha local

«Hoy» y cada día de la bitácora (y de Actividad) son los de la persona, no los del servidor. El navegador manda su zona horaria
en `X-Hashcod-Time-Zone` (`Intl`, p. ej. `America/Lima`). El servidor solo acepta un nombre IANA real
(`hashcodClientTimeZone`, `platform-visits-lib.php`); si falta o no es válido, usa UTC. Así una entrada a las 20:15 en Lima
queda en ese día y no en el siguiente. El total del mes sigue el mes del cobro RaaS.
