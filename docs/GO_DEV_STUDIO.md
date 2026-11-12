# Go Dev Studio (Jupyter)

Ocho herramientas de Go dentro de hashcodcodespace.dev/jupyter: Go File Creator, Smart Completion, Code Inspector, Smart Refactor,
Go Test Lab, Go Debugger, Go Module Manager y Database Explorer. Sección «Go Dev Studio» del Launcher y ocho iconos en la barra
superior, a la derecha de *Help*.

- **Dónde corre:** en el navegador de cada persona (decisión del dueño). El servidor solo sirve archivos: coste en Railway, cero
  memoria extra; la imagen crece unos 71 MB de archivos estáticos (motores WebAssembly, SQLite y PostgreSQL).
- **Código:** `jupyter-lite/extensions/go-dev-studio/` — su `README.md` describe cada herramienta, cómo está hecha, qué se probó y
  sus limitaciones.
- **Despliegue:** etapa `godev-builder` del Dockerfile (compila y prueba los motores) → `/var/www/html/jupyter/godev/`.
- **Seguridad:** la CSP de `/jupyter/` solo añade `https://proxy.golang.org` y `https://sum.golang.org` (gestor de módulos). Todo
  módulo descargado se verifica con la base de sumas firmada de Go antes de usarse. No se guarda ninguna contraseña.
- **Pruebas:** `cd jupyter-lite/extensions/go-dev-studio/engine && go test ./...`; en el navegador:
  `node tests/e2e/test_go_dev_studio.js` (con `JUPYTER_BUILD_DIR` y los motores construidos; `GODEV_NET=1` añade módulos reales).
