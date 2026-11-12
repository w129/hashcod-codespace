# Vim Motion Studio (Jupyter)

Edición modal Vim en los editores y notebooks de hashcodcodespace.dev/jupyter. Tarjeta en la sección «Go Dev Studio» del Launcher,
botón a la derecha de los de Go Dev Studio, `VIM: …` en la barra inferior (clic para activar/desactivar). Viene desactivado.

- **Código y detalles:** `jupyter-lite/extensions/vim-motion-studio/` (su `README.md`: qué hace, qué no, pruebas, instalación local).
- **Motor:** @replit/codemirror-vim (MIT) sobre el CodeMirror 6 de JupyterLab. Sin servidor: no cuesta nada en Railway.
- **Seguridad:** sin comandos del sistema (`:!`), `.vimrc` solo en un subconjunto seguro, macros con límite, `:w`/`:q` por los
  comandos oficiales de JupyterLab.
- **Instalación en un JupyterLab local:** `scripts/install-windows.ps1` (usa `install.py`: verifica integridad, no reinstala si ya
  está, copia de seguridad y vuelta atrás automática).
- **Pruebas:** `node tests/e2e/test_vim_motion_studio.js` (con `JUPYTER_BUILD_DIR`).
