# Verificación de cédula dominicana en Hashcod Pro

En **Suscribirse a Hashcod Pro → Pagar por WhatsApp**, con país de facturación República Dominicana, la cédula se verifica
sola al completar los 11 dígitos (`EntryCheckout.jsx` → `POST /api/pro/cedula` → `cedula-verify-lib.php`).

## Qué se comprueba

| Paso | Cómo | Qué significa |
| --- | --- | --- |
| Dígito verificador | Algoritmo de Luhn de la JCE sobre los 10 primeros dígitos, en el servidor (y al instante en el navegador) | El número tiene la estructura de una cédula dominicana |
| Registro de la DGII | **Listado oficial de contribuyentes** cargado en Admin › Negocio › Listado DGII (consulta local); si no hay listado, consulta pública de MegaPlus, [rnc.megaplus.com.do](https://rnc.megaplus.com.do/) (`GET /api/consulta?rnc=…`, código MIT en `nsmdeveloper/api_consulta_rnc_cedula_dgii`) | La cédula está inscrita como contribuyente; devuelve nombre y estado |

Resultado en el formulario:

- **Inscrita en la DGII** → «Cédula dominicana verificada en la DGII: Juan C. P. · activo». Vale aunque sea una cédula antigua
  que no cumple el dígito verificador.
- **Dígito correcto, no inscrita** → válida: muchas personas no son contribuyentes inscritos. Se puede pagar.
- **Dígito correcto, DGII sin respuesta** → válida por el dígito verificador.
- **Dígito incorrecto y no inscrita** → no es una cédula válida; el botón de pago queda bloqueado.

El mensaje de WhatsApp añade una línea «Verificación: …» con el resultado. El nombre nunca va en el mensaje.

## Privacidad y límites

- La cédula que escribe la persona no se guarda. Con el listado cargado no sale de la plataforma; sin él, el servidor la
  envía a MegaPlus para la consulta, y el aviso de privacidad del formulario lo indica.
- El nombre se devuelve enmascarado (primer nombre e iniciales), para que la persona se reconozca sin que el formulario
  sirva para averiguar nombres ajenos.
- La API exige mismo origen, solo admite POST y se limita por IP: 12 verificaciones por minuto y 60 por día.
- `HASHCOD_CEDULA_DGII_ENDPOINT` cambia el servicio (un espejo propio o pruebas); `off` desactiva la consulta a la DGII, y
  entonces decide solo el dígito verificador.

Pruebas: `php tests/test_cedula_verify.php` (servidor DGII simulado) y `node tests/test_checkout_order.mjs`.

## Listado oficial de la DGII (Admin › Negocio › Listado DGII)

La DGII publica a diario el «Listado de RNC» (`DGII_RNC.zip`), pero rechaza las descargas automatizadas (403) y la plataforma
no se hace pasar por un navegador para saltar ese bloqueo. Por eso el administrador lo descarga en su navegador y lo sube:

1. Admin › Negocio › **Listado DGII (cédulas)** → enlace **DGII_RNC.zip**: se descarga en tu equipo.
2. Arrastra el `.zip` tal cual (o el `.txt` de dentro) a la zona de subida. Se sube por trozos de 4 MB y el servidor lo carga
   en PostgreSQL (tabla `hc_dgii_cedula`) en segundos.
3. Desde ese momento la verificación del Pro responde en local («Fuente: listado cargado» en la prueba de la misma página) y la
   cédula no sale de la plataforma. Si pasan más de 30 días, la página avisa para subir uno nuevo.

Se guardan solo las cédulas de persona (11 dígitos), su estado y el nombre ya enmascarado; ni nombres completos ni RNC de
empresa. La carga va a una tabla nueva que sustituye a la anterior de golpe: un archivo que no tenga el formato de la DGII
se rechaza y el listado anterior sigue en uso. `HASHCOD_CEDULA_DGII_LISTADO=0` ignora el listado. Prueba:
`php tests/test_dgii_registry.php` (la parte de carga necesita `HASHCOD_STATE_DATABASE_URL`).
