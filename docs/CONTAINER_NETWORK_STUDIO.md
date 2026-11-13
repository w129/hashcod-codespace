# Container Network Studio (Jupyter)

- **Qué es:** ocho herramientas para diseñar, validar, simular y exportar redes de contenedores (CNI) en
  hashcodcodespace.dev/jupyter.
- **Dónde está:** sección propia del Launcher, y un botón con el icono del estudio después del de Vim Motion Studio, que abre el
  menú de las ocho.

- **Código y detalle:** `jupyter-lite/extensions/container-network-studio/` (`README.md`: arquitectura, modos, seguridad,
  diferencias con el kernel real; `INFORME.md`: qué está comprobado y qué no).
- **Motor:** las bibliotecas oficiales de CNI (libcni + asignador de host-local) compiladas a WebAssembly. La etapa
  `cns-builder` del Dockerfile las prueba y las publica en `/jupyter/cns/`. No cuesta nada en Railway: corre en el navegador.
- **Modos:** en la web siempre es modo local (diseño, validación, simulación y exportación; lo simulado va marcado). El modo
  runtime solo existe en un JupyterLab local con la extensión de servidor (`server/`) y un runtime compatible. Las operaciones
  reales están desactivadas por defecto.
- **Vim:** `:CniDesigner`, `:CniIP`, `:CniFirewall`, `:CniMonitor`, `:CniConfig`, `:CniSimulate`, `:CniInspect` y
  `:CniDiagnostics`, mediante `vim-studio:define-ex` (Vim Motion Studio 1.1.0).
- **Go Dev Studio:** «Nuevo plugin CNI en Go» crea un proyecto con la biblioteca oficial y abre Go Module Manager.
- **Instalación local (Windows):** `scripts/install-windows.ps1`.
- **Pruebas:** `node tests/e2e/test_container_network_studio.js` (con `JUPYTER_BUILD_DIR`).
