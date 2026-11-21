# Hashcod · Jupyter MFA

**Dónde:** botón con el logo de Jupyter, el primero de la fila de herramientas (a la izquierda del Manual), y en
**https://hashcodcodespace.dev/jupyter**.

**Qué es:** JupyterLab completo con un núcleo de Python que se ejecuta **en el navegador de cada usuario**
([JupyterLite](https://github.com/jupyterlite/jupyterlite) + [Pyodide](https://pyodide.org), BSD-3-Clause). Es el «modo web» del
paquete *JupyterLab Launcher* que envió el dueño (MIT), integrado en la plataforma en lugar de en GitHub Pages.

## Por qué así (y no un servidor JupyterLab)

Un servidor JupyterLab ejecuta el código de cada usuario **en el servidor**. En Railway ese servidor es el mismo que guarda las
claves de la plataforma: cualquier cuaderno podría leerlas. Con JupyterLite el servidor solo entrega archivos estáticos y el
Python corre en el equipo de quien lo usa. Seguro y gratis.

## Qué funciona

- JupyterLab: cuadernos, consola de Python, editor, explorador de archivos, Markdown.
- Python 3 (Pyodide) con numpy, pandas, matplotlib y el resto de paquetes que trae Pyodide; `%pip install` de paquetes de Python
  puro desde PyPI.
- Cuaderno de bienvenida en español (`jupyter-lite/contents/Bienvenido.ipynb`) y una plantilla YAML.
- En el teléfono se abre la interfaz clásica de una columna directamente en el cuaderno de bienvenida.
- «Abrir en pestaña» lleva a `/jupyter`.

## Go Dev Studio, Vim Motion Studio y Container Network Studio

Ocho herramientas de Go (sección propia del Launcher e iconos a la derecha de *Help*): ver `docs/GO_DEV_STUDIO.md`.
Edición modal Vim en editores y notebooks (tarjeta en la misma sección, botón a continuación): ver `docs/VIM_MOTION_STUDIO.md`.
Redes de contenedores (CNI): ocho herramientas en su sección del Launcher y un botón a continuación del de Vim: ver `docs/CONTAINER_NETWORK_STUDIO.md`.

## Formatos en el lanzador («Other»)

Además de Text, Markdown y Python, el lanzador tiene 17 tarjetas más, cada una con su logo original. Crean el archivo en la carpeta
abierta con una plantilla inicial en español y lo abren en el editor; el explorador de archivos los muestra con su logo.

| Tarjeta | Archivo | Colores de sintaxis | Logo |
|---|---|---|---|
| YAML · CoffeeScript | `.yaml` `.yml` · `.coffee` | sí | Simple Icons (CC0) |
| Java · Julia · LESS · LaTeX | `.java` · `.jl` · `.less` · `.tex` `.ltx` | sí | Devicon (MIT) |
| Clojure · Dart · Handlebars | `.clj` `.cljc` `.edn` · `.dart` · `.hbs` `.handlebars` | sí (Handlebars como HTML) | Devicon |
| Shell Script | `.sh` `.bash` `.zsh` | sí | logo de GNU Bash (Devicon) |
| Docker Compose | `compose.yaml` (se reconoce por el nombre: `compose*.yaml`, `docker-compose*.yml`) | sí (YAML) | Docker (Devicon) — Compose es la herramienta de Docker |
| Bun | `.ts` con un servidor `Bun.serve` | sí (TypeScript) | Devicon. Solo la tarjeta: los `.ts` conservan el icono de TypeScript |
| Makefile | `Makefile` (y `GNUmakefile`, `.mk`) | no: JupyterLab no trae modo para Make | cabeza de GNU (Simple Icons): GNU Make no tiene logo propio |
| dotenv | `.env` (y `.env.local`, `.env.example`…) | sí (como archivo de propiedades) | Simple Icons, en el amarillo del proyecto |
| Gitignore | `.gitignore` (y `.gitattributes`, `.gitmodules`, `.gitkeep`) | no | Git (Devicon) |
| Log | `.log` | no | los registros no tienen marca: icono «log» del Material Icon Theme (MIT) |
| XML | `.xml` `.xsd` `.xsl` | sí | Devicon |

Los archivos que empiezan por punto (`.env`, `.gitignore`) se ven en el explorador porque `jupyter-lite/overrides.json` activa
«mostrar archivos ocultos».

- Extensión: `jupyter-lite/extensions/hashcod-formats/` (basada en `format-launcher` del paquete JupyterLab Launcher, MIT; el dueño
  pidió Java en lugar de `.dua`). Se guarda **ya compilada** en `labextension/` y `jupyter lite build` la incluye.
- Logos: Simple Icons 13.21 (CC0) y Devicon 2.16 (MIT), copiados en `style/`. Los nombres y logos son de sus dueños
  y solo identifican sus tipos de archivo.
- Solo se editan: en el navegador no hay Java, Julia, Bun, Dart, Docker, bash ni make (Python es el único lenguaje que se ejecuta).
  Las plantillas dicen cómo ejecutarlas en un equipo propio.
- Para volver a compilarla (requiere Node y `pip install jupyterlab==4.5.7`), en una copia de la carpeta:
  `npm install && npm run build`, y copiar `labextension/` de vuelta.

## Límites

- En la web, el explorador de archivos, los editores y los checkpoints guardan en el espacio privado de la cuenta activa. El almacenamiento usa el PostgreSQL compartido y cifra el contenido con la clave de datos de la plataforma. Las pestañas de una cuenta anterior deben recargarse después de cambiar de sesión.
- El historial local anterior permanece en IndexedDB. Como ese almacén podía contener archivos de varias cuentas, no se importa automáticamente. Sube al nuevo espacio las copias que hayas descargado y puedas identificar como tuyas.
- El servidor local de escritorio conserva su almacenamiento sin conexión. Para acceder al espacio sincronizado desde otro equipo, inicia sesión en Jupyter MFA en la versión web.
- Sin terminal ni acceso al sistema; paquetes con código nativo solo si Pyodide los incluye.
- La interfaz de JupyterLab está en inglés (el contenido de bienvenida, en español).
- Pyodide y sus paquetes se descargan de `cdn.jsdelivr.net` la primera vez (unos MB); después quedan en la caché del navegador.

## Piezas

| Pieza | Qué hace |
|---|---|
| `jupyter-lite/` | Configuración y contenido inicial |
| `Dockerfile` | `jupyter lite build` (versiones fijadas) → `jupyter/`, la carpeta que coincide con la dirección: Caddy sirve los `.js`/`.wasm`/`.css` directamente desde ahí; la imagen no se construye si faltan la página del lab o su bundle |
| `jupyter-app.php` | Sirve `/jupyter/` con acceso de cualquier periodo activo (gratis o Pro), rutas contenidas en su carpeta, CSP propia (WebAssembly, workers, solo los scripts en línea de JupyterLite por su SHA-256), solo enmarcable por la plataforma |
| `JupyterTool.jsx`, `JupyterIcon.jsx`, `jupyter-tool.css` | Botón (logo oficial de Jupyter, `jupyter/design`, BSD-3-Clause) y ventana a pantalla completa |

## Pruebas

```bash
node tests/e2e/test_jupyter_tool.js
```

Construye JupyterLite (o usa `JUPYTER_BUILD_DIR`), abre la plataforma por https, pulsa el botón, ejecuta Python en el navegador en
escritorio y teléfono, y comprueba el acceso, la CSP, las rutas y el aviso cuando no está compilado.

## Vista previa HTML, CSS, TypeScript y PHP

En **Other**, crea **HTML File**, **CSS File** y **TypeScript File** en la misma carpeta. Las plantillas iniciales enlazan `index.html` con `styles.css` y `main.ts`. Guarda tus archivos y pulsa **Lanzar HTML o PHP** en la barra superior.

Para combinar PHP con la página, abre un archivo `.php` como entrada, usa un enlace relativo, envía un formulario GET/POST de texto o llama al PHP desde JavaScript o TypeScript con `fetch('./api.php')`. El PHP se ejecuta en un worker de WebAssembly con los scripts PHP de la carpeta del proyecto y puede usar `require` o `include`. Los cambios en el sistema de archivos de ese worker se pierden al cerrar o volver a lanzar la vista.

En esta vista, los scripts TypeScript se transpilan como archivos de navegador. Las dependencias npm, los recursos externos y el acceso a bases de datos remotas están fuera del alcance de la vista previa.

## Catálogo de HSC - Plugins

En Jupyter MFA web, **Crystalsin → Guardar en Use** publica una copia del Markdown y de la ficha en el catálogo compartido. Cualquier cuenta con acceso a Jupyter MFA puede consultarlo. La cuenta que publicó la ficha puede actualizarla o retirarla. El archivo original sigue en su espacio privado.

El catálogo anterior de IndexedDB se conserva en el dispositivo. Para compartir una ficha anterior, publícala de nuevo desde su Markdown y su cuenta. El modo de escritorio sin conexión conserva su catálogo local.

## OpenPencil en Other

El lanzador abre **OpenPencil de ZSeven-W** en una pestaña de JupyterLab. El
contenedor incluye el editor web original v0.8.5 y sus recursos CanvasKit. El
modo multiusuario guarda el documento de cada cuenta en un directorio
independiente. Los agentes web usan las credenciales configuradas en el editor.
La aplicación nativa de OpenPencil proporciona las integraciones de CLI.

El editor usa un host dedicado dentro del mismo sitio. En producción, usa
`https://openpencil--editor.p.hashcodcodespace.dev` bajo el dominio comodín de
Railway. El doble guion evita colisiones con los nombres de proyectos publicados.
Configura estas variables en el servicio de Hashcod:

| Variable | Valor |
| --- | --- |
| `HASHCOD_OPENPENCIL_PLATFORM_ORIGIN` | `https://hashcodcodespace.dev` |
| `HASHCOD_OPENPENCIL_EDITOR_ORIGIN` | `https://openpencil--editor.p.hashcodcodespace.dev` |
| `HASHCOD_OPENPENCIL_SESSION_KEY` | Secreto aleatorio de al menos 32 caracteres |
| `OPENPENCIL_ONLINE_DATA_DIR` | Directorio en el volumen persistente del editor, por ejemplo `/data/openpencil` |

Jupyter verifica la cuenta y el acceso al complemento al abrir el editor. El
adaptador emite una sesión de dos horas mediante una cookie exclusiva del host
del editor. Caddy dirige el tráfico del editor al servidor original y los dos
procesos internos escuchan únicamente en loopback. Si caduca la sesión, cierra
la pestaña de OpenPencil en Jupyter y ábrela de nuevo desde Other.

El instalador local de Hashcod incluye la entrada de Jupyter. En instalaciones
sin el servicio web de OpenPencil, esta entrada enlaza a la distribución nativa
de ZSeven-W, donde los diseños se guardan localmente.
