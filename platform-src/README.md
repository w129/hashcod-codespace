# platform-src — módulos TypeScript de la plataforma

Migración incremental del JavaScript inline de `index.php` (y sus espejos `index.html` / `404.html`) a TypeScript estricto. PHP sigue sirviendo el HTML; **no** es una SPA.

- Fuentes: `src/*.ts` (`strict`, `noUncheckedIndexedAccess`). Salida: `../components/platform-tools.js`, **versionada en git** para que el servidor y el instalador de escritorio la sirvan sin paso de build (misma fuente en web y escritorio).
- Compilar: `cd platform-src && npm ci && npm run build`. Verificar: `npm run check` (typecheck + que el archivo commiteado coincida con las fuentes; corre en CI `security-hardening`).
- Prueba de comportamiento: `node tests/e2e/test_platform_ts_tools.js` (requiere Playwright).
- Al cambiar el bundle, sube el `?v=` de `<script defer src="components/platform-tools.js?v=…">` en `index.php`, `index.html` y `404.html`.
- Módulos migrados: herramientas Dynamo y Strix. Texto no confiable (respuestas del servidor, IP escrita por el usuario) se escapa con `esc()` antes de `innerHTML`.
- Siguiente: bloques inline de `index.php` (≈160 KB y ≈86 KB) y los ≈360 KB de JS restantes, de a un módulo, con su prueba.
