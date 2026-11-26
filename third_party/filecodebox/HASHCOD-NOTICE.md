# FileCodeBox dentro de Hashcod (OpencriptG › Consigna)

- **Proyecto:** FileCodeBox, https://github.com/vastsa/FileCodeBox
- **Versión:** 2.9.0, commit `42b2c29ccb56686847d075aebb3ce1893733f7b0` (16-11-2026)
- **Licencia:** GNU LGPL-3.0 (`LICENSE`, en esta carpeta). Copyright de sus autores.
- **Sin modificaciones.** Esta carpeta contiene los archivos del proyecto necesarios para ejecutarlo (`main.py`, `apps/`, `core/`,
  `requirements*.txt` y metadatos), copiados tal cual del commit indicado; se omiten las pruebas, la documentación y los archivos de
  despliegue del proyecto. El código fuente completo de esa versión está en el enlace de arriba.
- **Cómo se usa:** corre como un programa aparte (su propio proceso Python, `uvicorn main:app`, solo en `127.0.0.1:8097` dentro del
  contenedor). La plataforma le habla por su API HTTP (`hashcod-consigna-lib.php`); no se enlaza con el código de Hashcod, así que
  se puede sustituir por cualquier otra versión de FileCodeBox cambiando esta carpeta.
- Ver `docs/OPENCRIPTG_CONSIGNA.md`.
