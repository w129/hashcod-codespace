# OpencriptG Desktop 10.1.0 — descargas

- `OpencriptG-Setup-10.1.0.exe`: instalador para Windows 10/11 (64 bits). Instala por usuario, sin administrador.
- `OpencriptG-10.1.0-Portable.zip`: versión portátil (descomprimir y abrir `INICIAR-OpencriptG.bat`).
- `SHA256SUMS.txt`: huellas SHA-256 para comprobar las descargas.

El flujo `.github/workflows/opencriptg-release.yml` prueba el instalador en Windows (instalar, verificar, abrir el programa y desinstalar) y publica estos archivos en la release `opencriptg-10.1.0`.

Los archivos no están firmados digitalmente: Windows SmartScreen puede pedir «Más información → Ejecutar de todas formas».
