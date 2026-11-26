# OpencriptG › Avisos: OpencriptG te avisa por Telegram, Discord, correo con TLS o webhook HTTPS

Menú **Avisos → Avisos y alertas** de OpencriptG (solo en el panel de administración). Usa **Apprise**
(https://github.com/caronc/apprise, BSD-2-Clause, versión 2.3.0 fijada) para mandar avisos a más de 100 servicios.
Aquí solo se admiten los que van cifrados.

## Qué avisa

| Evento | Cuándo | Lo envía |
|---|---|---|
| QR de la Consigna | Cuando pulsas **Enviar QR** en la Consigna: llegan el QR en PNG, el enlace firmado y el SHA-256 | `router.php` (`send-qr`) |
| Constancia PSOT emitida | Al sellar una constancia: número, activo, sello de tiempo y enlace de verificación | `constancia.php` (tras la respuesta) |
| Falló una copia de seguridad | La copia de la Consigna o la de OpencriptG falla (o la de OpencriptG supera el tamaño) | `scripts/consigna.php push`, `scripts/opencriptg-backup.php` |
| La Consigna no responde | FileCodeBox no contesta cuando toca la copia | `scripts/consigna.php push` |
| Se restauraron datos | Al arrancar se recuperaron la Consigna u OpencriptG desde la copia cifrada | `scripts/consigna.php pull`, `scripts/opencriptg-backup.php` |

- Cada destino elige sus eventos (chips en la ventana).
- Una misma alerta automática no se repite dentro de su periodo: 1 h para las copias, 30 min para «no responde». El periodo se
  guarda con `sharedKvInsertOnce`, así que vale para todas las réplicas.

## La ventana

- **Destinos:** nombre, servicio, huella (HMAC de 8 hex), eventos y el resultado del último envío. Si falló, se muestra el error
  sin el token. Botones **Enviar prueba** y **Eliminar** (este pide confirmación con una segunda pulsación).
- **Añadir destino:**
  - nombre y dirección de Apprise (campo oculto, como una contraseña) y los eventos;
  - la ventana valida la dirección mientras se escribe;
  - a `json://` le sugiere `jsons://`, y un webhook `https://` se escribe como `jsons://`.
- **Últimos avisos:** lo enviado, con cuántos destinos recibieron cada aviso.
- En la **Consigna**, al elegir algo guardado, **Enviar QR** abre un selector de destinos. Vienen marcados los que tienen el evento
  «QR de la Consigna».

## Seguridad

- **Solo cifrado.** Se admiten estos servicios:
  - `tgram`, `discord`, `slack`, `msteams`, `pover`, `pbul`, `twilio`, `whatsapp` (siempre HTTPS);
  - `jsons`, `xmls`, `forms`, `ntfys`, `gotifys`, `matrixs`, `mmosts`, `rockets`, `signals` (las variantes con «s»);
  - `mailtos` (correo con TLS).

  Las variantes sin cifrar (`json://`, `ntfy://`, `mailto://`…) y cualquier `verify=no` se rechazan dos veces: al guardar
  (`notifyUrlProblem`) y otra vez justo antes de enviar (`scripts/apprise_send.py`).
- **Sin SSRF.** Un destino autoalojado (`jsons`, `xmls`, `forms`, `ntfys`, `gotifys`, `matrixs`, `mmosts`, `rockets`,
  `signals`, `mailtos`) no puede apuntar a la red interna:
  - ni a una IP privada, local, reservada, de CGNAT o multicast;
  - ni a un nombre interno (`localhost`, `*.internal`, `*.local`…);
  - ni a un nombre que resuelva a una de ellas.

  Se comprueba al guardar y otra vez al enviar. `HASHCOD_NOTIFY_ALLOW_PRIVATE=1` lo permite a propósito (pruebas, o un webhook
  interno).
- **La dirección nunca vuelve al navegador.** Lleva el token y se guarda cifrada:
  - AES-256-GCM con una clave derivada por HMAC de la clave de datos de la plataforma, AAD `HCNT1`;
  - va en el almacén compartido (`hc_kv`, espacio `notify`) o, sin él, en `data_storage/notify/`;
  - la API solo devuelve el servicio y la huella, y un destino repetido se detecta por la huella.
- **Apprise en su propio proceso.** Se ejecuta como `python -I scripts/apprise_send.py`, con un entorno mínimo:
  - la petición va por la entrada estándar, así que ni las direcciones ni los adjuntos tocan la línea de órdenes ni el disco
    fuera de un directorio temporal que se borra;
  - tiempo máximo de 90 s; como máximo 3 adjuntos de 8 MB.
- **Errores sin secretos.** Antes de guardar o mostrar un mensaje de error se quitan los trozos de la dirección.
- **API** `/api/admin/notify`: solo el administrador (`adminRequire`). Los POST exigen el mismo origen y
  `X-Requested-With: XMLHttpRequest`. Altas y bajas quedan en la auditoría del panel.

## Despliegue

El Dockerfile crea `/opt/l8-apprise-py` con `apprise==2.3.0`, y el build falla si no importa esa versión. Variables de entorno
opcionales:

- `HASHCOD_APPRISE_PYTHON`: otro intérprete con Apprise;
- `REQUESTS_CA_BUNDLE` / `SSL_CERT_FILE`: una CA propia para webhooks internos.

Sin Apprise, la ventana lo indica y no se envía nada; el resto de la plataforma sigue igual.

## Pruebas

`tests/test_notify.php` envía de verdad por Apprise a un webhook HTTPS local (`jsons://`) y comprueba:

- el título y el enlace;
- el QR adjunto, byte a byte;
- el cifrado en reposo;
- el rechazo de `http` y de `verify=no`;
- el reparto por eventos y que una alerta no se repita;
- los errores sin token y el registro.

```bash
NOTIFY_TEST_PYTHON=/opt/l8-apprise-py/bin/python HASHCOD_STATE_DATABASE_URL=postgres://… php tests/test_notify.php
```
