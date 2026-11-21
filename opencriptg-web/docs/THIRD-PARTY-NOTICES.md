# Créditos de terceros

- React 19.3.1 y ReactDOM 19.3.1 (con `react-dom/client` y `scheduler` 0.28), copyright Meta Platforms, Inc. y colaboradores, licencia MIT. Empaquetados sin modificar en un solo archivo local, `web/react.min.js`, con esbuild (`tools/react-bundle/`). Licencia en `web/react-LICENSE.txt`.
- Kotlin es una marca de sus titulares; Kotlin CLI y runtime incluidos según las licencias correspondientes de su distribución. En este paquete se redistribuye un JAR compilado con librería estándar Kotlin.
- ECC (`https://github.com/affaan-m/ECC`) referencia metodológica con licencia MIT. No se copió el repositorio completo ni se ejecutaron todos sus agentes.
- El símbolo OpencriptG se suministró por el usuario en `OpencriptG(3).svg` y se incorpora tal cual a `web/opencriptg-original.svg`. `web/opencriptg-mark.png` es el recorte con transparencia de la imagen original embebida, no una recreación.
- Paper Shaders (`https://github.com/paper-design/shaders`, v0.0.82), licencia Apache-2.0: el algoritmo del shader *Dithering* (`swirl`, Bayer 4x4) se portó con modificaciones a GLSL ES 1.0 en `src/app.ts`.
- Cult UI `hero-dithering`, licencia MIT: referencia de estructura, layout y valores del shader.
- `github.com/akavel/rsrc` v0.10.2 (MIT) se usó para generar el recurso de icono del `.exe`.
- `web/ocg/catalog.js` y `web/ocg/generators.js` provienen de `w129/hashcod-codespace` (`opencryptg/data/`), del mismo titular; `generators.js` incluye la corrección de `bytes()` por bloques.
- animate-ui (`https://animate-ui.com`, MIT): referencia de animación de Dialog y Tabs. Cult UI (MIT): halo-dropzone, halo-progress, border-beam-card, copy-button, halo-toast, file-icons. Reimplementados en CSS/React sin copiar paquetes.
- EOC: referencias de diseño Cult UI (MIT) lightboard, rolling-number, halo-segmented, code-block. Verificador en Python con solo la biblioteca estándar (sin paquetes de terceros). Algoritmos: HKDF (RFC 5869), NIST SP 800-22 (frecuencia y rachas), correlación serial de Knuth (TAOCP vol. 2).
- DVC: ECC (`https://github.com/affaan-m/ECC`, MIT) como metodología (ver `docs/ECC_APLICADO.md`); paleta de series validada con la guía dataviz (azul #3987e5 / naranja #d95926). Los motores Rust y C no usan crates ni bibliotecas de terceros.
- No se distribuyen fuentes tipográficas propietarias.

- Desde 18/11/2026 la portada ya no incluye el logotipo de ChatGPT (marca de OpenAI); `web/chatgpt-mark.png` fue eliminado.

## ZXing core 3.5.3 (Apache License 2.0)

`runtime/opencriptg-java-verifier.jar` incluye las clases de ZXing core 3.5.3 («Zebra Crossing», © ZXing authors), descargadas de Maven Central (SHA-1 `ca1349214a356cd7958651b2d5a0e1f3811a9c4b`) y usadas sin modificar para leer los QR que genera OpencriptG. Licencia: Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0.

## Codificador QR

`internal/qr` es una implementación propia en Go que sigue la estructura del algoritmo de referencia de Project Nayuki «QR Code generator library» (MIT, © Project Nayuki); las tablas de bloques y corrección de errores son las de ISO/IEC 18004.

## opencriptG v10

Los textos de la ficha técnica (`src/techinfo_data.ts`) y la idea del generador por lotes, historial, QR Vault, sesiones, Text Lab y tour proceden de opencriptG v10, del mismo autor.

## CipherLine

`native/cipherline-rust` usa los crates `hmac` y `sha2` de RustCrypto (MIT/Apache-2.0), igual que `cev-rust`. La conversión de polilíneas a Bézier usa Catmull-Rom uniforme; las isolíneas, marching squares; la simplificación, Ramer–Douglas–Peucker (algoritmos de dominio público). Desde la v2 se incluyen Paper.js y VTracer (ver abajo), empaquetados localmente: el programa sigue funcionando sin conexión.

## Paper.js 0.17.0 (MIT)
`web/vendor/paper-core.min.js`, sin modificar (sha512 igual al del paquete npm `paper@0.17.0`). Copyright (c) 2011–2020 Jürg Lehni & Jonathan Puckey. Licencia MIT.

## VTracer 0.6.5 y visioncortex 0.8.10 (MIT)
Compilados a WebAssembly en `web/cipherline/vtracer_wasm.wasm` (fuente del envoltorio en `native/vtracer-wasm`). Copyright (c) Vision Cortex. Licencia MIT.

## svgpathtools (MIT, opcional)
No se incluye. Si el usuario lo instala en su Python, el análisis geométrico lo usa. Copyright (c) Andy Port. Licencia MIT.

## Etiquetas y escáner
Code 128 (ISO/IEC 15417), QR (ISO/IEC 18004, modos byte y alfanumérico) y Base45 (RFC 9285) son implementaciones propias. El lector QR sigue la estructura publicada de ZXing (Apache-2.0) sin copiar su código; ZXing 3.5.3 se usa solo como segundo lector en el verificador Java (`scan`). Métricas de Helvetica y Courier: valores AFM estándar de las fuentes base de PDF.

## modernc.org/sqlite 1.34.5 (BSD-3-Clause) y dependencias
Traducción a Go puro de SQLite (dominio público). Dependencias: modernc.org/libc (BSD-3-Clause), modernc.org/mathutil (BSD-3-Clause), modernc.org/memory (BSD-3-Clause), github.com/dustin/go-humanize (MIT), github.com/google/uuid (BSD-3-Clause), github.com/mattn/go-isatty (MIT), github.com/ncruces/go-strftime (MIT), github.com/remyoudompheng/bigfft (BSD-3-Clause).

## Documentos → Markdown
- **Tesseract.js 5.1.1 y tesseract.js-core 5.1.1** (Apache-2.0), `web/vendor/tesseract/`, sin modificar. Copyright (c) Jerome Wu y colaboradores. Licencia en `web/vendor/tesseract/LICENSE*`.
- **tessdata_best_int (spa, eng)** (Apache-2.0), modelos de Tesseract OCR de Google / tesseract-ocr.
- **github.com/ledongthuc/pdf** v0.0.0-20240201131950-da5b75280b06 (BSD-3-Clause), lector de PDF derivado de rsc.io/pdf. Copyright (c) 2009 The Go Authors.
- **golang.org/x/net/html** v0.33.0 y **golang.org/x/text** v0.21.0 (BSD-3-Clause). Copyright (c) 2009 The Go Authors.

## Univer 1.5.2 (Apache-2.0) y dependencias
`web/univer/` empaqueta sin modificar los paquetes de código abierto de Univer (`@univerjs/*`, Apache-2.0, © DreamNum Co., Ltd.) con React 19.3.1 (MIT), RxJS 7.8.2 (Apache-2.0), Radix UI (MIT), Floating UI (MIT), lodash-es (MIT), decimal.js (MIT), franc-min (MIT) y el resto de dependencias listadas, con su versión y licencia, en `web/univer/THIRD-PARTY.txt`. La licencia de Univer está en `web/univer/LICENSE-univer.txt`. No se incluyen los paquetes comerciales (`@univerjs-pro/*`): la importación y exportación de Excel es propia (`internal/sheet`).

## Reuniones (motor de voz local)
La herramienta Reuniones se conecta, solo desde el servidor Go y solo a `127.0.0.1`, con un motor de voz compatible con la API de OpenAI que el usuario ejecuta en su equipo, como **Izwi** (izwi-ai/izwi, Apache-2.0) o cualquier servidor OpenAI-compatible (Whisper.cpp, Ollama). OpencriptG no incluye ni redistribuye esos motores ni sus modelos; cada uno tiene su propia licencia. La idea de producto (notas de reunión locales) está inspirada en Yogurt (FrigadeHQ/yogurt, MIT); no se usa ni se copia su código. El resumen, las tareas y la recuperación para preguntar usan el motor propio `internal/meeting` + `internal/docmd` (álgebra lineal: TF-IDF, TextRank).

## VectorCraft (MIT OR Apache-2.0)
`web/vectorcraft/` contiene la versión web de VectorCraft (storytold/vectorcraft, commit 063f55080244009e0e4bf28c24068479089481ac) compilada sin modificar a WebAssembly con `cargo` y `wasm-bindgen` 0.2.129 (`tools/vectorcraft-bundle/build.sh`). Copyright (c) VectorCraft contributors / ArtCraft Team. Licencia MIT OR Apache-2.0; las licencias, el NOTICE (con el material de terceros que incluye: egui, wgpu, fuentes Inter, Source Sans 3, Source Serif 4 y JetBrains Mono bajo OFL, etc.), ASSETS.md y ATTRIBUTION.md están en `web/vectorcraft/licenses/`. El nombre, logotipo y marca ArtCraft son marcas del ArtCraft Team, no se usan en OpencriptG y no forman parte de la app empaquetada.

## Convertidor de archivos
- Arquitectura (grafo de conversores con planificador de rutas, motores opcionales y selector radial) inspirada en **Filee** (KnifeLemon/Filee, MIT, © 2026 Myeonggu Kim y colaboradores). No se incluye su código ni sus binarios; si el usuario lo instala, OpencriptG puede usar su CLI y la carpeta de motores que Filee descarga.
- **github.com/yuin/goldmark** v1.8.7 (MIT), **gopkg.in/yaml.v3** v3.0.1 (MIT y Apache-2.0), **github.com/BurntSushi/toml** v1.6.0 (MIT), **golang.org/x/image** v0.48.0 (BSD-3-Clause).
- Motores externos (FFmpeg, LibreOffice, Pandoc, Ghostscript, ImageMagick, calibre, Filee): no se incluyen ni se redistribuyen; se ejecutan solo si el usuario los tiene instalados, cada uno con su propia licencia.
