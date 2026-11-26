# OpencriptG › PSOT: constancias con QR, códigos de texto y códigos de barras

La emisión de constancias PSOT se hace ahora desde el laboratorio del administrador: **OpencriptG → menú PSOT → Emitir constancia
PSOT** (solo en el panel, modo web). En **Negocio › Constancias** del panel, la tarjeta «Emitir con QR, códigos de texto y códigos de
barras» abre OpencriptG directamente en esa herramienta (`/hashcod-admin#opencriptg-psot` → `/admin/opencriptg/?tool=psot`). El
formulario antiguo del panel sigue disponible, pero sin códigos, junto con las solicitudes, la billetera HSC y los proyectos.

## Qué se hace en OpencriptG

1. **Cuenta destinataria:** el correo de la cuenta (sugerencias de las cuentas activas). El servidor la comprueba antes de firmar: si no
   existe, no se gasta número.
2. **Titular:** tipo, nombre o razón social, y cédula/RNC opcional (se guarda cifrada y no se imprime).
3. **Activo:** uno o varios archivos. Su SHA-512 se calcula en el navegador y el archivo nunca se sube; con varios archivos se manda el
   manifiesto y el servidor calcula la raíz Merkle. Nombre, tipo, versión, visibilidad, uso de IA y descripción.
4. **Códigos del certificado** (hasta 6, en el orden de la lista; se pueden subir, bajar y quitar):
   - **QR:** texto o enlace, hasta 600 caracteres;
   - **Código de texto:** hasta 400 caracteres en un máximo de 13 líneas;
   - **Código de barras (Code 128):** letras, números y signos ASCII, hasta 48.

   Cada código lleva una etiqueta opcional, de hasta 60 caracteres. El valor se escribe o se toma **del laboratorio**: del
   **Historial**, que guarda los códigos ya generados, o del **Catálogo**, que genera uno nuevo con el motor de OpencriptG y lo guarda
   en el Historial. A la derecha, la vista previa de la página de códigos se dibuja en vivo con los mismos motores de OpencriptG:
   `/api/qr` y `/api/barcode`, el Code 128 de Etiquetas.
5. **Declaración** y **Emitir certificado**.

Al emitir se ve el número, la huella y la URL de verificación, con los botones **Ver el certificado**, **PDF**, **.cod** y
**Verificar**. La constancia queda asignada a la cuenta, que la ve en «Mis constancias». La pestaña **Emitidas** lista las últimas.

## Cómo quedan en el certificado

- Los códigos viajan **dentro de la credencial firmada** (`credentialSubject.codes: [{kind, label?, value}]`): cambiar uno rompe la
  firma Ed25519 y la huella. La verificación pública (`/api/constancia/public/{N}`) los devuelve en `codes` si la constancia es
  pública.
- El PDF añade una **página 3, «Códigos del certificado»**. El QR o el código de texto ocupan media fila, dos por fila. Un Code 128
  ocupa la fila entera, para que las barras sigan siendo legibles aunque el valor sea largo. Las páginas 1 y 2 no cambian, y una
  constancia sin códigos sigue teniendo 2 páginas con la credencial de siempre.
- La validación está en `constanciaValidateCodes()` (`constancia-lib.php`). Si un código no es válido, se rechaza antes de firmar
  (`fields.codes = "<índice>:<motivo>"`) y no se gasta número.
- El dibujo está en `scripts/constancia_render.py` (`page_codes`): el QR y el Code 128 se dibujan módulo a módulo, sin fuentes no
  incrustadas, así que se mantiene la estructura PDF/A.

## Pruebas

- `php tests/test_constancia_codes.php`: validación, firma, que cambiar un código rompe la firma, las 3 páginas y el peor caso
  (6 códigos, Code 128 de 48 caracteres, QR de 600 y texto de 13 líneas). Con `zbar-tools` instalado, el QR y los Code 128 de la
  página 3 se leen con `zbarimg`.
- `go test ./cmd/desktop/ -run TestBarcodeTool` (en `opencriptg-web`).
- En local, por la cadena completa: emitida desde OpencriptG con QR, texto y un Code 128 tomado del Catálogo. El PDF tiene 3
  páginas, `zbarimg` lee el QR y el Code 128, la cuenta la ve en «Mis constancias» y la firma con los códigos verifica.

El diseño del certificado se puede mejorar después (`scripts/constancia_render.py`) sin tocar este flujo: los códigos ya están en la
credencial.
