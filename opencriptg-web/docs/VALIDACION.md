# Evidencia de pruebas — OpencriptG Desktop 0.1.0

Fecha de compilación del prototipo: noviembre de 2026.

| Verificación | Resultado |
|---|---|
| `tsc --project tsconfig.json --noEmit` | OK, TypeScript sin errores |
| `node --check web/app.js` | OK, JavaScript sintácticamente válido |
| `go test -count=1 -cover ./...` | OK (engine 80.0 %, cmd/desktop 54.5 %) |
| `go vet ./...` | OK |
| `java -jar runtime/opencriptg-kotlin-core.jar selftest` | OK: SHA-256, AES-GCM, Ed25519, HMAC |
| API local Linux (`/api/health`, `/api/files`, `/api/command`, `/api/read`, `/api/save`) | OK; ejecutable Linux equivalente |
| Generación de `.coffee`, lectura y guardado | OK, comprobado mediante API |
| Firma y verificación Ed25519, alteración de contenido | OK: firma alterada rechazada |
| Registro local SHA-256, alteración de contenido | OK: diferencia detectada |
| Protección traversal `../../etc/passwd` | OK, rechazada |
| Preset Ascon no implementado | OK: rechazado con explicación, no se simula |
| Windows PE32+ x64 | Compilado y verificado mediante `file` |
| Ejecución real en Windows / compatibilidad SmartScreen | PENDIENTE: no disponible Windows en este entorno |
| Pruebas visuales de React con Chromium | PENDIENTE: navegador bloqueado por política de administrador de este entorno |
| Biblioteca completa de 10,100 tipos | PENDIENTE; no incluida en v0.1.0 |
| Script CoffeeScript arbitrario compilado y ejecutado | PENDIENTE; `ocg run` ejecuta el motor del preset aprobado |
| Firma digital del instalador / PSOT / auditoría criptográfica externa | PENDIENTE |

## Seguridad de versión 0.1

- Escucha únicamente en `127.0.0.1` y selecciona puerto efímero por defecto.
- Requiere token de sesión en las rutas de API que manipulan archivos o ejecutan operaciones.
- Controla el header Origin y bloquea encabezados Host que no correspondan a loopback.
- Rechaza rutas absolutas, path traversal y symlinks en rutas del workspace.
- No interpreta comandos de shell enviados por el usuario.
- Aun así, el endpoint localhost no constituye autenticación de usuario ni aislamiento frente a software malicioso local.
- Las claves privadas locales no disponen todavía de cifrado en reposo con DPAPI/CNG; no usar como producto criptográfico de producción.
