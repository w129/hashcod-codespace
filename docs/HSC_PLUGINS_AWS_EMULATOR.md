# HSC - Plugins y AWS Emulator

En Jupyter MFA abre **HSC - Plugins → Use → Exportar respaldo**. El JSON descargado contiene los Markdown, sus rutas, los títulos, las descripciones y los iconos de las fichas. Abre el respaldo como texto para revisar su contenido antes de compartirlo.

Instala [AWS Emulator](https://docs.aws.amazon.com/emulator/latest/userguide/getting-started.html), inícialo con `aws-emulator --telemetry off` y, desde la raíz de este repositorio, usa un entorno de Python con `boto3` instalado:

```sh
python scripts/hsc_plugins_s3_smoke.py /ruta/hsc-plugins-backup.json
```

El script usa HTTPS en loopback, el certificado y las credenciales que genera el emulador. Crea un bucket temporal, sube el respaldo, lo descarga, verifica los bytes y limpia los recursos. Para una instancia en otro puerto local, añade `--port <puerto>`.

Esta prueba se ejecuta en desarrollo. En Railway el catálogo sigue usando el almacenamiento del navegador. Guarda el JSON descargado si necesitas conservar el respaldo después de apagar el emulador.
