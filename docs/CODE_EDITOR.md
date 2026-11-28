# Editor de código (debajo de la bitácora)

Un editor de código de verdad en la pantalla principal, con la forma del CodeBlock de shadcn/ui: cabecera con el icono y el nombre
del archivo, acciones (ajustar líneas, descargar, copiar, vista amplia) y el código con números de línea y líneas resaltadas.

## Qué hace

- **Editar** con CodeMirror 6: resaltado de sintaxis por lenguaje, deshacer/rehacer, autocompletado, cierre de
  paréntesis, plegado, varios cursores (Alt+clic), selección en bloque, sangría con Tab (Esc y luego Tab sale del editor).
- **Buscar y reemplazar** con Ctrl+F (en español), ir a una línea con Ctrl+Alt+G.
- **Resaltar líneas**: clic en el número de línea (como las líneas «highlighted» del CodeBlock); siguen a su texto al editar.
- **Lenguaje**: abajo, en la barra de estado, se toca el lenguaje y sube una barra con los 58 lenguajes de Hashcod Command (más YAML,
  XML y Texto), con los mismos iconos de sus bloques: los 6 principales en SVG, los demás en PNG de Icons8 y los modernos con su
  insignia de dos letras. Tiene buscador, el actual marcado, flechas, Enter y Esc. Elegir uno cambia la extensión del archivo
  (`code-editor/languages.js` toma la lista de `center-empty-state-build/hatch-extra-languages-data.js`, la misma de los bloques;
  `code-editor/LanguagePicker.jsx`). Los que no tienen gramática propia en CodeMirror usan la más parecida o se ven como texto.
- **Archivos**: pestañas (hasta 12), archivo nuevo, abrir archivos de tu equipo (texto, hasta 1 MB), renombrar con clic en el
  nombre (la extensión decide el lenguaje) o elegir el lenguaje en la barra de estado, cerrar con «Deshacer».
- **Descargar** el archivo y **copiar** su texto exacto. **Vista amplia** (el mismo editor, con su historial) y Esc para volver.
- **Guardado automático** en este navegador (`localStorage`), Ctrl+S lo confirma. Barra de estado: línea, columna, selección,
  cursores, lenguaje, líneas y estado del guardado.

## Cómo está hecho

| Parte | Archivo |
| --- | --- |
| Tarjeta, pestañas, acciones, vista amplia, guardado | `first-screen-branched-menu-build/CodeEditor.jsx`, `code-editor.css` |
| Núcleo (CodeMirror, tema, idioma, líneas resaltadas) | `first-screen-branched-menu-build/code-editor/editor-core.js` |

El núcleo es un módulo aparte (`components/code-editor/`, ~120 KB comprimido) que se descarga solo cuando el editor aparece en
pantalla; cada lenguaje es un trozo propio (25–35 KB) que llega al abrir un archivo de ese tipo. Mientras tanto se ve el código
tal cual. El editor vive en un Shadow DOM: CodeMirror pone ahí sus estilos con hojas construidas (`adoptedStyleSheets`), que la
CSP no bloquea aunque el documento traiga nonces de otra respuesta (pasa al entrar por el candado: antes el editor salía
desarmado, con los números encima del código), y ningún CSS de la plataforma lo afecta. La prueba reproduce ese caso.

Prueba: `node tests/e2e/test_code_editor_browser.js` (con `npm run build` hecho en `first-screen-branched-menu-build`).
