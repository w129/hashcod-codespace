# Bitácora diaria (debajo de Actividad)

Un **Stepper** (jalco-ui, MIT) con un paso por día: el de hoy activo y los anteriores completados. Cada día muestra lo que hizo la
persona, a qué hora, y su cobro RaaS; abajo, el total RaaS del mes. Se actualiza al momento al entrar, al abrir una herramienta del
Toolbook y al subir a Files.

| Paso | Cuándo se anota | Cobro |
| --- | --- | --- |
| Entró a Hashcod Codespace | la primera entrada de cada día (una vez) | — |
| Abrió *herramienta* | cada herramienta del Toolbook que se abre de verdad (el mismo clic que cobra `platform-raas-api.php`) | US$0.67 |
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
