# Documentación pública (docs-src → docs-site)

Los textos (en español) están en `docs-src/NN-nombre.md`, el changelog en `changelog.json` y las imágenes en `img/`. La web estática se genera con:

```
node scripts/build-docs.mjs     # escribe docs-site/ ; falla si hay un enlace o una imagen rota
php tests/security/test-docs-site.php
```

- **No edites `docs-site/` a mano:** la prueba falla si no coincide con lo que genera el script.
- Cada página empieza con un encabezado `--- title / description / slug ---`. El Markdown admite títulos, listas, tablas, citas, código, imágenes y enlaces; el HTML crudo se escapa.
- Cada entrada del changelog necesita imagen. Sin `image` se genera una **ilustración** (tarjeta SVG); con `kind: "captura"` es una captura real; con `"ejemplo"`, una captura con datos de muestra.
- Se sirve en `/docs` y `/docs/<página>` (router.php, sin periodo de plataforma, CSP estricta y sin JavaScript).
- Capturas reales: se obtienen de producción con Chromium (la política de uso debe aceptarse a mano la primera vez); hay capturas reales de Cuaderno de IA, Diagramas, drawDB, Empaquetador y Espacio de agentes; de Hashcod Bash, Constructor visual, Escáner OCR, Backend y Formularios PSOT; falta Vision.
