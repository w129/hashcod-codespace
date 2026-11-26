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

## Diseño del certificado (plantilla `psot-constancia-v5`)

- **Cabecera compartida en todas las páginas:** a la izquierda el logotipo de Hashcod Codespace y, separado por una línea fina, el
  de OpencriptG (icono y nombre, `assets/constancia/opencriptg.png`, generado con `scripts/build-constancia-cobrand.py`). A la
  derecha, el número de constancia y la plantilla.
- **Seguridad visual propia de cada certificado:**
  - una **banda de guilloché** bajo la cabecera, generada a partir de la huella (otra constancia nunca la tiene igual);
  - **microtexto** al pie con la huella completa: a simple vista es una línea, con lupa se lee, y una fotocopia lo emborrona;
  - doble marco en azul marino y papel marfil.
- **Página 1:**
  - los datos en rejilla de dos columnas (titular, activo, tipo, versión, sellos de tiempo UTC y de la República Dominicana, TSA,
    llave) y la huella del activo abreviada;
  - las **propiedades de integridad** como sellos: firma Ed25519, sello RFC 3161, libro de solo-anexión, anclaje externo (si hay
    segunda TSA) y credencial de contenido;
  - la ficha **«Emitida desde el laboratorio OpencriptG»**;
  - el bloque de verificación (QR, enlace, comando y sello visual).
- **Página 2 (anexo):** igual de completa que antes, con el laboratorio y la huella DVC. Cuando hay muchos campos (IA con
  procedencia, licencia, descripción y laboratorio), se compacta sin salirse.
- **Páginas de códigos:**
  - cada código lleva su procedencia (Catálogo OpencriptG · tipo · estándar, Historial o escrito a mano) y el SHA-256 de su valor;
  - un Code 128 o un QR largo ocupan la fila entera, y un código de texto toma solo la altura de su texto;
  - lo que no cabe a tamaño legible **continúa en la página siguiente**, en vez de encogerse.

## Integraciones del laboratorio (firmadas en `credentialSubject.laboratory`)

- **Laboratorio emisor:** `{app: "OpencriptG", version, tool: "PSOT"}`. Solo se acepta OpencriptG.
- **Huella vectorial DVC-FP/1 del activo:**
  - Al elegir el archivo, OpencriptG calcula con su motor Go (`/api/dvc`, *Vector Fingerprint Protocol*: bytes, base canónica
    a=2 b=4) la huella de la huella SHA-512 del activo. Con varios archivos usa la raíz Merkle, calculada en el navegador con el
    mismo algoritmo que el servidor.
  - Va en `laboratory.dvc` con `id` (`DVC1-XXXX-…`), `merkle`, `srcHash` y `engine`.
  - El servidor **comprueba que es de este activo**: `srcHash` tiene que ser el SHA-256 de los bytes de la huella. Si no lo es, se
    rechaza (`fields.laboratory = dvc_mismatch`) y no se gasta número.
  - Cualquiera puede recalcularla en **OpencriptG › DVC › Vector Fingerprint Protocol** con la huella del activo impresa en el
    anexo.
- **Procedencia de cada código:** `source: {origin: manual|historial|catalogo, type?, std?}`. Por ejemplo, un UUID del Catálogo
  queda como «Catálogo OpencriptG · UUID v4 · RFC 4122». Si se edita a mano después de elegirlo, pasa a «Escrito a mano».
- La verificación pública (`/api/constancia/public/{N}`) devuelve `laboratory` y `codes`.

## Pruebas

- `php tests/test_constancia_codes.php`:
  - validación de los códigos y del laboratorio (una huella DVC de otro activo se rechaza) y que cambiar un código rompe la firma;
  - páginas 1–3 con el laboratorio y la procedencia;
  - el peor caso: 6 códigos densos en 4 páginas y el anexo con IA, licencia, descripción y laboratorio.

  Con `zbar-tools` instalado, todos los QR y Code 128 se leen con `zbarimg`.
- `go test ./cmd/desktop/ -run TestBarcodeTool` (en `opencriptg-web`).
- En local, por la cadena completa: emitida desde OpencriptG con QR, texto y un Code 128 tomado del Catálogo. El PDF tiene 3
  páginas, `zbarimg` lee el QR y el Code 128, la cuenta la ve en «Mis constancias» y la firma con los códigos verifica.

El diseño del certificado se puede mejorar después (`scripts/constancia_render.py`) sin tocar este flujo: los códigos ya están en la
credencial.
