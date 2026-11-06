# Manual de la plataforma (PDF)

El botón **Manual** de la pantalla principal (`#d5ManualTrigger`, a la izquierda de Formularios) abre
`center-empty-state-build/ManualTool.jsx`, que ofrece:
- el resumen por capítulos;
- el **tour guiado** por las áreas reales de la página;
- el PDF completo en **`/manual.pdf`**, servido por `router.php` desde `assets/manual/manual-hashcod-codespace.pdf`.

Para regenerar el PDF después de cambios en la plataforma:

```bash
cd center-empty-state-build && npx esbuild admin-entry.jsx --bundle --minify --format=iife --target=es2020 --jsx=automatic \
  --outfile=../components/admin-dashboard.bundle.js --define:process.env.NODE_ENV='"production"' \
  --external:/assets/* --external:/components/markdown/* && cd ..
mkdir -p tools/manual/shots tools/manual/img
NODE_PATH=$(npm root -g) node tools/manual/capture.cjs   # arranca la plataforma por HTTPS con datos de ejemplo y hace las capturas
# convertir shots/*.png a img/*.jpg (ancho máximo 1400, calidad 82), editar manual.html y:
NODE_PATH=$(npm root -g) node tools/manual/topdf.cjs
cp tools/manual/Manual-Hashcod-Codespace.pdf assets/manual/manual-hashcod-codespace.pdf
```

`shots/`, `img/` y el PDF generado no se guardan en git; tampoco `components/admin-dashboard.bundle.*`.
Las herramientas que solo funcionan en producción (drawDB, Bash, OCR…) se describen sin captura.
