# Biblioteca de análisis — primera etapa

El cuarto botón de la fila Files / Analizar PDF / Fábrica HIN abre la biblioteca. Usa el SVG solicitado, después de la Fábrica HIN. Sigue la disponibilidad del grupo de herramientas existente.

## Comportamiento

- Biblioteca: colección vacía inicialmente, búsqueda por nombre y resumen, fichas compactas con imagen, título y descripción breve.
- Crear: pestaña con el icono de suma solicitado, nombre y resumen obligatorios, descripción ampliada e imagen opcionales. La vista previa refleja el formulario.
- Post guarda la ficha y confirma «Publicado» en verde solamente después del commit de almacenamiento. Permite ver la ficha publicada o crear otra.
- Cada ficha abre un diálogo ampliado con transición de imagen y título, desplazamiento vertical, cierre con Escape y retorno del foco al elemento de origen. La biblioteca permanece abierta al cerrar una ficha. Se respeta movimiento reducido.

## Alcance del almacenamiento

Esta primera etapa guarda en IndexedDB (`hashcod-analysis-library`, almacén `analyses`) del navegador y origen actuales. Es una colección del dispositivo, no una publicación pública ni una colección de cuenta. No hay sincronización entre dispositivos o entre el origen web y el origen local de escritorio. Borrar los datos del navegador borra las fichas. El pie de la ventana indica «Guardado en este navegador».

Se admiten 200 fichas, títulos de 120 caracteres, resúmenes de 400, descripción de 20.000 e imágenes PNG/JPEG/WebP de hasta 2 MiB. Se comprueba que la imagen pueda decodificarse y no supere 32 megapíxeles. Los textos se renderizan como texto React, sin HTML. La imagen se almacena como URL de datos, sin subirla al servidor.

No se incluye todavía un motor de análisis, publicación compartida, edición o eliminación. Sin almacenamiento disponible o con cuota agotada se informa del error; el formulario se conserva y no se muestra una confirmación falsa ni se degrada a memoria temporal.

## Implementación y comprobación

`center-empty-state-build/AnalysisLibrary.jsx`, `AnalysisIcon.jsx`, `analysis-library.css` y `analysis-store.js` se integran desde `entry.jsx`. Se reutilizan React, Motion, Radix y Lucide ya instalados. No hay dependencias nuevas en el producto. El estilo adapta los patrones proporcionados por el usuario; no se incorpora código remoto de Watermelon.

Compilar con el esbuild existente de `center-empty-state-build` usando las mismas opciones de su script de build para `entry.jsx`. Publicar ambos `components/center-empty-state.bundle.js` y `.css` junto con las fuentes. `entry-assets.php` ya agrega el digest de contenido de estos dos archivos para invalidar caché.

Pruebas:

```sh
node --test tests/test_analysis_store.cjs
node --check components/center-empty-state.bundle.js
node tests/e2e/test_analysis_library_browser.cjs
```

La prueba E2E requiere Playwright y Chromium; `CHROMIUM_PATH` permite indicar un ejecutable existente. Usa el bundle real con una sesión Pro simulada exclusivamente en su servidor HTTP local de pruebas. Comprueba posición del botón, diálogos, validación, imagen real, confirmación Post, persistencia tras recarga, búsqueda, texto no ejecutable, foco, móvil, movimiento reducido y errores de almacenamiento. `ANALYSIS_SCREENSHOTS` permite guardar capturas de QA.

Web y escritorio cargan las mismas fuentes y bundles. La prueba de navegador usa `127.0.0.1` con IndexedDB real; queda pendiente ejecutar el instalador Windows/Electron en una máquina Windows. No requiere rutas, API, configuración ni servicios nuevos.
