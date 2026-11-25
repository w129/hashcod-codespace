# Verificación de cédula dominicana en Hashcod Pro

En **Suscribirse a Hashcod Pro → Pagar por WhatsApp**, con país de facturación República Dominicana, la cédula se verifica
sola al completar los 11 dígitos (`EntryCheckout.jsx` → `POST /api/pro/cedula` → `cedula-verify-lib.php`).

## Qué se comprueba

| Paso | Cómo | Qué significa |
| --- | --- | --- |
| Dígito verificador | Algoritmo de Luhn de la JCE sobre los 10 primeros dígitos, en el servidor (y al instante en el navegador) | El número tiene la estructura de una cédula dominicana |
| Registro de la DGII | Consulta pública de MegaPlus, [rnc.megaplus.com.do](https://rnc.megaplus.com.do/) (`GET /api/consulta?rnc=…`, código MIT en `nsmdeveloper/api_consulta_rnc_cedula_dgii`) | La cédula está inscrita como contribuyente; devuelve nombre y estado |

Resultado en el formulario:

- **Inscrita en la DGII** → «Cédula dominicana verificada en la DGII: Juan C. P. · activo». Vale aunque sea una cédula antigua
  que no cumple el dígito verificador.
- **Dígito correcto, no inscrita** → válida: muchas personas no son contribuyentes inscritos. Se puede pagar.
- **Dígito correcto, DGII sin respuesta** → válida por el dígito verificador.
- **Dígito incorrecto y no inscrita** → no es una cédula válida; el botón de pago queda bloqueado.

El mensaje de WhatsApp añade una línea «Verificación: …» con el resultado. El nombre nunca va en el mensaje.

## Privacidad y límites

- La cédula no se guarda: ni en disco ni en caché. Para la consulta, el servidor la envía a MegaPlus; el aviso de privacidad
  del formulario lo indica.
- El nombre se devuelve enmascarado (primer nombre e iniciales), para que la persona se reconozca sin que el formulario
  sirva para averiguar nombres ajenos.
- La API exige mismo origen, solo admite POST y se limita por IP: 12 verificaciones por minuto y 60 por día.
- `HASHCOD_CEDULA_DGII_ENDPOINT` cambia el servicio (un espejo propio o pruebas); `off` desactiva la consulta a la DGII, y
  entonces decide solo el dígito verificador.

Pruebas: `php tests/test_cedula_verify.php` (servidor DGII simulado) y `node tests/test_checkout_order.mjs`.
