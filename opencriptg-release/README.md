# OpencriptG Desktop 10.1.0 — descargas

- `OpencriptG-Setup-10.1.0.exe`: instalador para Windows 10/11 (64 bits). Instala por usuario, sin administrador.
- `OpencriptG-10.1.0-Portable.zip`: versión portátil (descomprimir y abrir `INICIAR-OpencriptG.bat`).
- `SHA256SUMS.txt`: huellas SHA-256 para comprobar las descargas.

Incluye «Documentos → Convertir a Markdown» (conversión sin conexión, OCR y detector de documentos iguales o con letras iguales, con álgebra lineal: TF-IDF, Gram–Schmidt, SimHash y TextRank).

El flujo `.github/workflows/opencriptg-release.yml` prueba el instalador en Windows (instalar, verificar, abrir el programa y desinstalar) y publica estos archivos en la release `opencriptg-10.1.0`.

Los archivos no están firmados digitalmente: Windows SmartScreen puede pedir «Más información → Ejecutar de todas formas».

Novedades: interfaz con React 19.3.1 y **Registros** (Documentos → Registros): hojas de cálculo con Univer que se guardan solas y cifradas, con plantillas, importación de .xlsx/.ods/.csv y exportación a .xlsx/.csv.

Seguridad: compilado con Go 1.26.11 y dependencias actualizadas; `govulncheck` y `npm audit` sin vulnerabilidades.

Novedad 10.1.0: herramienta **Reuniones** (Documentos → Reuniones): graba o sube el audio de una reunión y obtén notas con resumen, tareas y acuerdos, con transcripción local (motor de voz Izwi) y guardado cifrado; también «preguntar a tus reuniones».

Novedad 10.1.0: **CipherLine · Diseño con VectorCraft**: diseña en vectorial dentro de CipherLine (VectorCraft en WebAssembly, sin conexión) y graba el diseño con tu código (tramas según el tono, contornos Bézier, raíz Merkle y firma).

Novedad 10.1.0: **Convertidor de archivos** (menú Convertidor): imágenes, documentos, hojas, datos, audio, vídeo, libros y comprimidos entre formatos, con rutas de varios pasos y motores opcionales (FFmpeg, LibreOffice, Pandoc, ImageMagick, Filee…). Inspirado en Filee.
