# OpencriptG Desktop — versión técnica 0.2.0 (portada Hero Dithering)

**Aplicación local para Windows x64, inspirada en el diseño aprobado de OpencriptG.**

> Incluye el catálogo completo de 10.100 códigos de `w129/hashcod-codespace` (ver «Catálogo de 10.100 códigos» al final). No afirma certificación PSOT, seguridad auditada ni validación de algoritmos postcuánticos.

## Inicio en Windows

1. Descarga `OpencriptG-Desktop.exe` y guárdalo en una carpeta de confianza.
2. Ábrelo con doble clic. Verás una consola que indica `http://127.0.0.1:PUERTO` y abrirá Microsoft Edge en modo aplicación. Si Edge no se abre, copia esa dirección en tu navegador.
3. En la portada, cuyo efecto gráfico es blanco, pulsa **Log in to the software**. **Actualmente este botón abre el espacio local; no implementa autenticación ni cuentas.**
4. En la terminal introduce `help`, después `ocg test` y `ocg gen sha256 primer_codigo`.
5. Se crea un `.coffee` visible en el Explorador izquierdo, que puedes abrir, editar y guardar. El catálogo a la derecha distingue los presets disponibles de los aún pendientes.
6. **Mantén la consola abierta**: aloja el proceso local. Al cerrarla se apaga el servidor y se libera el puerto.

**No necesitas Node, Kotlin, Gradle o Go para ejecutar el `.exe`.** El ejecutable contiene interfaz y motor Go, ambos locales. Si detecta una instalación compatible de **Java 21 o superior**, habilita el backend compilado en Kotlin/JVM para hash, UUID, tokens y autopruebas. Sin Java funciona con el backend Go integrado.

**Importante:** este `.exe` fue compilado para Windows x64 desde Linux; se comprobó su formato PE y el funcionamiento de su equivalente Linux, **pero no se ejecutó en Windows físico**. No está firmado digitalmente, por lo que Windows SmartScreen puede solicitar una comprobación adicional. No deshabilites antivirus ni protecciones del sistema para abrirlo.

## Arquitectura real

```text
OpencriptG-Desktop.exe  (Go, Windows x64, servidor integrado)
 ├─ HTTP local 127.0.0.1:puerto aleatorio
 ├─ React + TypeScript precompilado, offline (web/)
 ├─ SVG original OpencriptG (web/opencriptg-original.svg)
 ├─ Extracto transparente de la imagen EMBEBIDA en el SVG para mostrar la marca blanca
 ├─ Motor Go estándar (archivos, firmas, integridad, templates CoffeeScript)
 └─ Motor Kotlin/JVM (JAR embebido) cuando Java compatible está instalado
             │
             └─ Workspace: AppData/Roaming/OpencriptG/workspace (Windows)
                 ├─ codes/hash/*.coffee
                 ├─ codes/aead/*.coffee
                 ├─ codes/signature/*.coffee
                 ├─ .ocg-variables.json
                 └─ .ocg-keys/   (claves privadas: NO compartir)
```

La app no escucha en interfaces externas ni carga CDN o recursos remotos. Los comandos pasan por una API local con token de sesión y verificaciones de origen y de ruta. No se permite ejecutar comandos arbitrarios de Windows a través de la terminal.

## Funciones reales incluidas

- **Portada Hero Dithering 0.2**: estructura React de primitivas componibles `HeroDitheringRoot/Container/Content/Heading/Description/Actions/Visual`, tipografía monoespaciada y composición de dos columnas como el diseño aprobado. Animación propia WebGL monocromática con alternativas Canvas 2D/CSS y compatibilidad `prefers-reduced-motion`. **No se redistribuye el paquete original de Cult UI ni `@paper-design/shaders-react`**; la adaptación se diseñó para ejecutar sin conexión ni instalar npm.
- Logo de OpencriptG derivado del SVG proporcionado por el usuario; SVG original copiado bit a bit, sin reinterpretación del símbolo.
- Diseño IDE: menú superior, barra de herramientas, archivos izquierda, terminal central, catálogo derecha, barra inferior.
- Terminal interactiva con historial (flechas), ayuda, comandos de archivo y operaciones criptográficas.
- Generador de código fuente CoffeeScript (`.coffee`) para SHA-256, SHA-512, HMAC-SHA256, AES-256-GCM, Ed25519, UUID v4 y tokens; edición y guardado local.
- Motores de Go y Kotlin/JVM que ejecutan hash, tokens y UUID; en Go también AES-GCM, firma Ed25519, comprobaciones locales y autopruebas.
- Firma de archivos Ed25519 y verificación de su integridad; registros locales SHA-256.
- Variables de proyecto persistentes en JSON. Consultas al catálogo y recuentos de texto.

## Limitaciones explícitas

- **10,100 tipos:** (actualizado: ver «Catálogo de 10.100 códigos» al final) en la versión inicial el catálogo original no estaba portado. Esta versión muestra 13 entradas locales, 7 generadores de plantillas y 6 familias identificadas como pendientes. Un preset no implica 10,100 implementaciones criptográficas.
- **CoffeeScript:** los archivos son código CoffeeScript real y editable para Node.js + CoffeeScript. `ocg run` ejecuta **el motor integrado del preset** declarado en el encabezado; NO compila ni ejecuta el contenido editado del `.coffee`. Para ejecución genérica del archivo se requerirá integrar el compilador/runtime CoffeeScript con sandbox y permisos explícitos.
- **Log in:** el botón abre la interfaz, todavía no hay cuentas, credenciales ni autenticación.
- **PSOT:** `ocg seal` solo crea un comprobante local de integridad (hash + fecha del equipo), no certifica propiedad intelectual ni hora confiable.
- **Ed25519:** en la versión 0.1, la clave privada es un archivo local Base64 **sin cifrado en reposo**. Los permisos de Linux no equivalen a protección DPAPI/CNG de Windows; no usar para secretos de producción.
- **Postcuántica:** ML-DSA-87, Ascon, Kuznyechik y otros motores mencionados están en estado pendiente hasta incorporar bibliotecas comprobadas con vectores oficiales.
- **Evaluación de seguridad:** aun con pruebas positivas, no se ha realizado auditoría externa.
- **UI tests:** no se pudo ejecutar un navegador automatizado en este entorno debido a una política que bloquea la navegación de Chromium, por lo que el diseño interactivo aún requiere validación visual en Windows.

## Compilación desde el código fuente

Requiere Go 1.23+, TypeScript 5+, JDK 21+ y `kotlinc` compatible con JDK 21. React 19 ya se suministra empaquetado en `web/react.min.js` para modo sin conexión; para regenerarlo, `tools/react-bundle/build.sh` (Node.js).

```bash
# 1. Compilar Kotlin y copiar el JAR embebido
kotlinc kotlin/OpencriptgCore.kt -include-runtime -d runtime/opencriptg-kotlin-core.jar

# 2. Compilar TypeScript
tsc --project tsconfig.json

# 3. Testear código
java -jar runtime/opencriptg-kotlin-core.jar selftest
go test ./...
go vet ./...

# 4. Compilar EXE Windows x64, desde Windows o Linux
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o OpencriptG-Desktop.exe ./cmd/desktop
```

En PowerShell define antes `$env:GOOS = 'windows'; $env:GOARCH = 'amd64'; $env:CGO_ENABLED = '0'` y ejecuta solo el comando `go build` (las variables prefijadas como en Unix no funcionan igual en PowerShell).

## Repositorios de referencia

- Producto: `https://github.com/w129/hashcod-codespace` — se inspeccionaron `opencryptg/data/catalog.js`, `opencryptg/data/generators.js`, `opencriptG/index.html` y `jupyter-lite/extensions/hashcod-formats/src/opencriptg.ts`.
- Metodología: `https://github.com/affaan-m/ECC` — se revisaron los agentes planner, Kotlin reviewer, security reviewer y E2E runner; se siguieron procedimientos de planificación y pruebas manualmente. **No se ejecutaron los 72 agentes, ni se instalaron todas sus skills.**
- No se realizaron modificaciones ni push al repositorio original.

## Licencias y marcas

La marca y el SVG original OpencriptG corresponden a su titular. React y ReactDOM 19.3.1 se incluyen empaquetados localmente bajo licencia MIT, con su aviso de copyright. ECC es una referencia metodológica MIT y **no se redistribuye íntegramente**. Ver `docs/THIRD-PARTY-NOTICES.md`.


## Cambios visuales en 0.2.0 (18/11/2026)

- Titular **The cryptography / laboratory**, en tipografía monoespaciada de gran tamaño y fondo negro puro, como la segunda imagen de referencia.
- Composición y márgenes recalibrados para un lienzo de referencia de 1671 × 941 píxeles.
- Esfera blanca de puntos extraída de la imagen de referencia aprobada (el PNG pertenece a la aportación del usuario), renderizada mediante una textura y shader WebGL; fallback 2D y animación CSS cuando WebGL no está disponible.
- Botón blanco funcional **Log in to the software** (abre la interfaz local, **no autentica**).
- Marca OpencriptG conservada: `web/opencriptg-original.svg` es una copia bit a bit de `OpencriptG(3).svg`, SHA-256 `b4a8bcd09db45639a766b1754330ee33c7c9eb402a0a58788e6422eb62eb259e`.
- Bloque de atribución inferior separado de la marca y sin texto superpuesto, con icono gráfico de ChatGPT incorporado desde la referencia visual.
- Capturas de referencia (offline) en `docs/hero-preview-1671.png`, `docs/desktop-1292.png` y `docs/mobile-414.png`.
- Se conservan la terminal, el explorador, catálogo y motor local de la versión 0.1.0.

### Verificación

`tsc --project tsconfig.json`, `go test ./...`, `go vet ./...` y compilación cruzada `GOOS=windows GOARCH=amd64` completadas. En pruebas locales Chromium se comprobó el render sin errores JavaScript, sin desbordamiento horizontal en escritorio y móvil y el clic del CTA a `Consola de Operación`. La automatización Chromium de este entorno bloqueó acceso a localhost (política administrativa), por lo que la inspección de UI se realizó usando las mismas hojas CSS/JS con recursos embebidos en `about:blank` y no representa una prueba del ejecutable real en Windows. El shader WebGL no pudo habilitarse en ese Chromium de prueba; allí se muestra respaldo visual Canvas/CSS. Se requiere una prueba de GPU nativa y Windows para declarar este modo validado en producción.

## Actualización de la portada (18/11/2026)

- **Figura animada real**: la imagen estática se sustituyó por el shader *Dithering* del componente Cult UI `hero-dithering` (port del algoritmo de Paper Shaders, Apache-2.0): remolino `swirl`, Bayer 4x4, `size 2`, `speed 1`, `scale 0.6`, blanco sobre negro. WebGL con respaldo Canvas 2D; respeta `prefers-reduced-motion`.
- **Layout del componente**: dos columnas con disco circular en escritorio; en móvil, texto centrado y figura de fondo con degradado.
- **Icono real** en la portada y en los créditos: `web/opencriptg-original.svg` (sin modificar, invertido a blanco por CSS).
- El `.exe` incluye `OpencriptG.ico` como icono de aplicación (`cmd/desktop/rsrc_windows_amd64.syso`).
- **`INICIAR-OpencriptG.bat`**: inicia el software y, la primera vez, crea el acceso directo **OpencriptG** con el icono del software en esta carpeta y en el Escritorio. (Un `.bat` no puede tener icono propio en Windows; el acceso directo sí.)
- El resto del software (terminal, explorador, catálogo, motores) no cambia.
- Compilar TypeScript con TS 5.x: `npx -p typescript@5.6.3 tsc -p tsconfig.json`.


## Catálogo de 10.100 códigos (18/11/2026)

- El panel **Code Criptográficos** carga los **10.100 códigos** del catálogo original de `w129/hashcod-codespace` (`opencryptg/data/catalog.js` y `generators.js`, copiados en `web/ocg/`), agrupados en sus 18 categorías, con buscador por nombre, id, `HCV-xxxxx` o estándar.
- Al pulsar un código se genera **localmente** con el motor del repositorio (Web Crypto, CSPRNG del sistema) y se guarda en `codes/catalog/<categoría>/<id>.coffee` (CoffeeScript válido, `module.exports` con id, variante, estándar y valor). Se abre en el editor y aparece en el Explorador.
- Terminal: `ocg codes` (resumen), `ocg codes <texto>` (buscar), `ocg code <id | HCV-00001 | 1-10100>` (generar y guardar).
- Las 13 plantillas del motor Go/Kotlin siguen disponibles en «Plantillas ejecutables del motor local» y con `ocg gen`.
- Corrección respecto al repositorio: `bytes()` rellena por bloques de 65.536 bytes; antes `classic_mc` (Classic McEliece) fallaba por el límite de `crypto.getRandomValues`.
- Verificado: los 10.100 generan salida sin errores dentro de la app (Chromium) y en Node; los `.coffee` compilan con CoffeeScript 2.7.

**Qué hace cada código:** exactamente lo que define el catálogo original. Muchas entradas producen material aleatorio con el tamaño y formato del algoritmo indicado (claves, nonces, tokens, tarjetas, paquetes sellados Hashcod con HMAC-SHA256/SHA-512); no son implementaciones completas de cada algoritmo (por ejemplo, ML-DSA o McEliece generan bytes aleatorios del tamaño de la clave, no un par de claves matemáticamente válido). `ocg run` sigue aplicándose solo a las plantillas del motor local.

## Comando `cr in` — carpeta de salida (18/11/2026)

```text
cr in (C:\Users\tu_usuario\Documents\Mis Codes OpencriptG)
```

- Crea la carpeta en la dirección indicada (con todas las carpetas intermedias; admite espacios, `%USERPROFILE%`, `~` y rutas relativas a tu carpeta personal) y comprueba que se puede escribir en ella.
- Desde ese momento, **todo código CoffeeScript que se genere** —los 10.100 del catálogo (panel u `ocg code`) y las plantillas `ocg gen`— se guarda en esa carpeta como `<id>.coffee`. Nunca sobrescribe: si el nombre existe crea `<id>_2.coffee`, `<id>_3.coffee`…
- También queda en el espacio de trabajo para verlo en el Explorador y editarlo; al pulsar **Guardar** en el editor se actualiza la copia de la carpeta.
- La carpeta se recuerda al cerrar y abrir la app (`.ocg-output.json`).
- `cr in` muestra la carpeta activa · `cr off` deja de guardar ahí (no borra nada).


## Visualizador de códigos (18/11/2026)

- El icono de ramas de la barra lateral izquierda (antes «Estado del proyecto») abre el **Visualizador de códigos**: una ventana con todos los `.coffee` del Explorador agrupados por carpeta y con filtro.
- Al seleccionar un código muestra sus datos (variante HCV, id, categoría, estándar, fecha), estadísticas (caracteres, líneas, codificación detectada: hexadecimal, Base64…), el valor formateado (los paquetes Hashcod se muestran como tabla clave/valor y las tarjetas con su dibujo) y la pestaña **Fuente CoffeeScript** con números de línea.
- Botones: **Copiar valor**, **Copiar fuente**, **Abrir en editor**. Teclado: ↑ ↓ para cambiar de archivo, Esc para cerrar.
- También se abre desde la terminal: `ocg view [ruta]`.

## Menú Archivo: cifrado de archivos (18/11/2026)

El menú **Archivo** tiene ahora tres opciones (se quitaron las anteriores; siguen disponibles por terminal). En las tres se **elige uno de los 10.100 códigos** del catálogo (buscador o accesos rápidos). Cada operación genera un código **nuevo** de ese tipo; su valor es el material de clave:
`HKDF-SHA256(valor del código, sal aleatoria de 32 bytes) → AES-256-GCM` (Web Crypto, local). La clave se guarda como `.coffee` en `codes/keys/<modo>/` (y en la carpeta de `cr in`). **Sin ese archivo de clave no se puede descifrar.**

| Opción | Qué hace | Resultado |
| --- | --- | --- |
| **Encrypt File Backend** | Cifra todo el contenido del archivo. Pestaña **Descifrar** para recuperarlo. | `vault/encrypted/<nombre>.ocge` |
| **Convert to Encryption** | El archivo se ve **en blanco** pero lleva dentro los datos cifrados. Imágenes → PNG blanco del mismo tamaño (datos en un chunk privado `ocGe`); texto → texto invisible (caracteres de ancho cero); PDF → PDF con una página en blanco; otros tipos → PNG blanco. Pestaña **Restaurar**. | `vault/blank/…` |
| **File name encryption** | El nombre visible (frontend) pasa a ser un código generado y el nombre real se cifra (backend) con **otro** código del mismo tipo. Admite varios archivos. Pestaña **Restaurar nombre**. | `vault/names/<código>.<ext>` + registro `codes/names/…coffee` |

- Al descifrar se verifica la huella de la clave y la integridad AES-GCM: una clave equivocada o un archivo alterado se rechazan con un mensaje claro. Si la clave no está en el equipo, se puede elegir otro archivo de `codes/keys/` o pegar su valor.
- Se avisa cuando el código elegido tiene poca entropía (p. ej. CRC-16): no es adecuado como clave.
- Límite: 64 MB por archivo (4 MB para «texto en blanco»). Los resultados se pueden **Descargar** y quedan en `vault/` (y en la carpeta de `cr in`).
- Diseño: adaptación sin dependencias de animate-ui (Dialog con entrada en perspectiva y Tabs con resaltado deslizante) y Cult UI (halo-dropzone, halo-progress, border-beam-card, copy-button, halo-toast, file-icons), con movimiento reducido respetado.
- Verificado en Chromium: ciclo completo de las tres opciones con archivos idénticos byte a byte tras restaurar (binario, JPG, TXT con acentos/emoji, PDF), archivo manipulado rechazado, clave equivocada rechazada, restauración con clave pegada.

### Descargas (corrección 18/11/2026)

- **Descargar** ahora entrega el archivo desde el servidor local (`/api/download/<ticket>`, enlace temporal de 10 minutos) en lugar de un enlace `blob:` que caducaba a los 4 s. Antes, si Edge preguntaba dónde guardar o analizaba el archivo (habitual con extensiones nuevas como `.ocge`), la descarga fallaba con «Sin permisos».
- Nuevo botón **Abrir carpeta**: muestra el resultado en el Explorador de Windows (los archivos ya están guardados en `vault/` y en la carpeta de `cr in`).
- Si Edge marca un `.ocge` como «no se descarga habitualmente», elige **Conservar**: es tu propio archivo cifrado generado en tu equipo.

### Guardar resultados sin el diálogo de Edge (corrección 18/11/2026)

En algunos equipos el diálogo «Guardar como» de Edge falla con «No se encuentra el archivo» al guardar nombres de doble extensión (`informe.pdf.ocge`). Ahora los resultados se guardan sin pasar por el navegador:

- **Descargar**: la app copia el archivo directamente a tu carpeta **Descargas** (la real, aunque esté redirigida a OneDrive u otra unidad). No sobrescribe: añade `_2`, `_3`… La ruta aparece en «Descargado en» con un botón para mostrarlo en el Explorador.
- **Guardar como…**: abre el diálogo nativo de Windows desde la app para elegir carpeta y nombre (con confirmación si ya existe).
- **Abrir carpeta**: muestra la copia de la bóveda (`vault/`).
- Si nada de lo anterior fuera posible, se usa la descarga del navegador como último recurso.

## Menú EOC (antes «Editar») (18/11/2026)

Tres herramientas sobre cualquier código generado: uno guardado en el Explorador o uno nuevo de los 10.100 del catálogo. Cada una muestra primero las **matemáticas del código**: tamaño, entropía de Shannon, pruebas NIST SP 800-22 de **frecuencia** y **rachas** (p-valores, α = 0,01), racha más larga, correlación serial e histograma.

| Herramienta | Qué hace | Se guarda en |
| --- | --- | --- |
| **Change in code logic** | Reestructura el código con **HKDF-SHA256 (RFC 5869)**: *Condicionar* (256 bits uniformes), *Dividir* (clave de cifrado + clave MAC + nonce) o *Expandir* (128–512 bits). Muestra cada paso con su fórmula, el antes/después y la seguridad efectiva. La sal queda registrada: el resultado es reproducible. | `codes/eoc/logic/` |
| **Transact with Bits** | Rejilla de bits interactiva (pulsa un bit para invertirlo) y operaciones ROTL/ROTR/SHL/SHR, NOT, XOR con máscara, invertir orden, swap de nibbles, byte swap, barajado/desbarajado perfecto. Calcula distancia de Hamming, efecto avalancha y **la secuencia inversa** que deshace los cambios. | `codes/eoc/bits/` |
| **Conversion to a matrix-based schema** | Coloca los bytes en una matriz (filas, columnas, serpiente, espiral o zigzag; columnas automáticas o fijas; relleno PKCS#7 o ceros; transponer o rotar 90°), con mapa de calor, **determinante y rango en GF(257)** y comprobación de ida y vuelta exacta. | `codes/eoc/matrix/` |

- Al terminar, el resultado se guarda como `.coffee` (también en la carpeta de `cr in`) con los botones **Abrir carpeta**, **Visualizar**, **Guardar como…** y **Descargar**.
- **Varios lenguajes con un papel real:**
  - **Go** (`internal/eoc`) es el motor.
  - **Python** (`internal/eoc/ocg_eoc.py`, solo biblioteca estándar) es un **verificador independiente**: si hay Python 3 instalado (`py -3`, `python` o `python3`), cada resultado se recalcula en Python y se compara. La ventana y el `.coffee` indican «Verificado por Go y Python». Sin Python todo funciona igual con Go, y se indica.
  - **TypeScript/React** es la interfaz.
  - **CoffeeScript** es el formato de salida.
- Pruebas: vectores oficiales RFC 5869 (caso 1) y NIST SP 800-22 §2.1.8; inversas de las operaciones de bits; ida y vuelta de las matrices en todos los órdenes y transformaciones; verificación cruzada Go↔Python. Autoprueba de Python: `python internal/eoc/ocg_eoc.py --selftest`.
- Honestidad matemática: HKDF reestructura y uniformiza, pero **no crea entropía**; la herramienta muestra la seguridad efectiva (≤ entropía de entrada). Las operaciones de bits y matrices son transformaciones reversibles (salvo SHL/SHR), no cifrado.
- Diseño adaptado de Cult UI (lightboard, rolling-number, halo-segmented, code-block, border-beam-card) y animate-ui (Dialog y Tabs), sin dependencias externas.

## Menú DVC (antes «Conteo») (18/11/2026)

Motor matemático-computacional que convierte un código criptográfico en una secuencia dinámica **nᵢ** (bytes, nibbles o palabras de 16/32 bits) y proyecta cada valor sobre el sistema de bases:

```text
û(nᵢ) = (a, 0, nᵢ) / √(a² + nᵢ²)      v̂(nᵢ) = (0, b, nᵢ) / √(b² + nᵢ²)      ŵ = (0, 0, 1)      (canónico: a = 2, b = 4)
```

| Herramienta | Qué hace |
| --- | --- |
| **Dynamic vector construction by basis** | Fórmula viva con los valores sustituidos para cada nᵢ, vista 3D giratoria (û en el plano xz, v̂ en el plano yz, ŵ), gráfica de la secuencia (nᵢ, det, ∠), métricas geométricas (û·v̂, ángulos, det[û v̂ ŵ], centroide), tabla de vectores y raíz de Merkle. |
| **Cryptographic Basis Analysis & Mapping** | Mapeo fragmento → nᵢ; bases canónica, adaptativa (a = mediana/2, b = 2a) o personalizada; detecta irregularidades: normalización, reversibilidad n = a·u_z/u_x, degeneración (det → 0), colapso hacia ŵ, diversidad y nulos. Sugiere y aplica la base adecuada. |
| **Vector Fingerprint Protocol** | Huella reproducible **DVC-FP/1** (`DVC1-XXXX-…`), huella exacta de los bits IEEE-754, raíz de Merkle y SHA-256 de la entrada, con sello visual. Pestaña **Verificar registro** para recalcular un `.coffee` guardado y detectar alteraciones o versiones incompatibles. |
| **Vector Consistency Analyzer** | Ejecuta **cinco motores**: Go (servidor), Python (servidor), **Rust → WebAssembly**, **C → WebAssembly** y TypeScript (estos tres en la ventana). Compara bit a bit (Δ máx., ulp, determinismo entre ejecuciones) y clasifica: idéntico, error de precisión (se puede simular float32) o transformación inconsistente. Compara también dos ejecuciones guardadas: versiones incompatibles, entradas distintas, parámetros distintos, precisión o integridad (Merkle). |

- Todo se guarda como `.coffee` en `codes/dvc/<herramienta>/` (y en la carpeta de `cr in`), con **Abrir carpeta**, **Visualizar**, **Guardar como…** y **Descargar**.
- Coincidencia bit a bit entre lenguajes: solo se usan ×, +, ÷ y √ IEEE-754 (correctamente redondeadas). Se evita la fusión FMA (`-ffp-contract=off` en C; conversiones explícitas en Go).
- Rust y C se ejecutan como WebAssembly dentro de la app: **no hace falta instalar Rust, C ni Python en Windows**. Python, si está instalado, actúa como verificador adicional.
- Código fuente: `native/dvc-rust` (Rust), `native/dvc-c` (C99), `internal/dvc` (Go + `ocg_dvc.py`), `src/dvc.ts` (TypeScript). Recompilar los `.wasm` y ejecutar sus pruebas: `native/build.sh`.
- Metodología ECC aplicada y hallazgos: `docs/ECC_APLICADO.md`.

### Botón «Guardar y abrir carpeta» (18/11/2026)

En las 10 herramientas de **Archivo**, **EOC** y **DVC**, el botón principal guarda el resultado y abre el Explorador de Windows con el archivo **seleccionado** (`explorer.exe /select,`). Se abre tu carpeta de `cr in` si está activa; si no, la carpeta del espacio de trabajo (`vault/…`, `codes/eoc/…` o `codes/dvc/…`). Etiquetas: «Cifrar y abrir carpeta», «Descifrar y abrir carpeta», «Convertir y abrir carpeta», «Restaurar y abrir carpeta», «Encriptar nombre y abrir carpeta» y «Guardar y abrir carpeta».

## Menú «Cryptographic environment variable» (CEV) (antes «Creación de variables») (18/11/2026)

Bóveda de **variables de entorno cifradas** (`cev/store.json`) derivadas de un código criptográfico del catálogo, más un motor de análisis matemático. Basado en Dan Boneh, *Stream Ciphers* (two-time pad, p. 34; ausencia de integridad, p. 41), RFC 5869 (HKDF) y NIST SP 800-38D (GCM).

```text
K_M  = HKDF-SHA256(código maestro, sal_bóveda, "CEV/1|master", 32)
K_i  = HKDF-SHA256(K_M, s_i, info_i ‖ purpose=cipher, 32)        K_A,i = … purpose=analysis (clave separada)
(C_i, T_i) = AES-256-GCM.Enc(K_i, N_i, M_i, A_i)                  Dec = M_i o ⊥
B    = HMAC_{K_A}(A‖N‖C‖T) …      η_j = 16·n_j/255      r_j(u,v,w) = (2u, 4v, 16w + η_j·u·v)
```

| Herramienta | Matemática | Qué hace |
| --- | --- | --- |
| **CEV-Key** | Funciones seudoaleatorias y derivación de claves | Jerarquía HKDF, `info_i` canónico (proyecto, entorno, variable, versión, propósito), huellas de K_i y K_A, comprobación de separación. |
| **CEV-Cipher** | Álgebra binaria y criptografía autenticada | Cifra, revela, rota y retira variables con AES-256-GCM. «Alterar 1 bit» demuestra ⊥. Demostraciones interactivas de Boneh: two-time pad y maleabilidad del XOR frente a GCM. |
| **CEV-Basis** | Álgebra lineal y cálculo vectorial | û, v̂, ŵ por byte de B con fórmula viva, vista 3D y serie η_j. |
| **CEV-Geometry** | Jacobianos y tensores métricos | J, g = JᵀJ, det J = 128, autovalores, κ₂, ds², Laplace-Beltrami (Δx = Δy = Δz = 0, Δ\|r\|² = 6). |
| **CEV-Spectrum** | Análisis de Fourier | z_j en el círculo unidad, DFT, P_k, Parseval, picos sobre el umbral del 95 %. |
| **CEV-Statistics** | Probabilidad y teoría de la información | Shannon, χ², NIST frecuencia y rachas, autocorrelación ρ(ℓ) con banda ±1,96/√N, histograma, aviso con 32 bytes. |
| **CEV-Verify** | Seguridad computacional | AES-GCM verificado en **Go, Rust (RustCrypto/WASM) y Web Crypto**, AAD, nonces únicos, separación de claves, auditoría encadenada por hash, consistencia matemática y Python. |

- **Motores:** Go (núcleo; biblioteca estándar), **Rust → WebAssembly** (crates auditadas `aes-gcm`, `hkdf`, `hmac`, `sha2` + matemáticas), **Python** (verificador; solo biblioteca estándar) y **TypeScript** (interfaz + Web Crypto). No hay criptografía escrita a mano.
- **Seguridad:** `store.json` solo guarda texto cifrado, sales, nonces, etiquetas y metadatos. Los valores en claro solo aparecen con «Revelar» (registrado en la auditoría) y se ocultan a los 20 s. Las claves derivadas solo salen hacia esta ventana en CEV-Verify y se borran al terminar. Los informes `.coffee` no contienen valores ni claves.
- **Código maestro:** si eliges uno del catálogo sin guardar, se guarda en `codes/cev/master/` (y en la carpeta de `cr in`). **Sin él la bóveda no se abre: guarda una copia segura.** No hay KMS ni DPAPI: la bóveda es local y su seguridad depende de proteger ese archivo.
- Cada herramienta tiene «Guardar … y abrir carpeta»: CEV-Cipher abre `cev/`; las demás guardan un informe en `codes/cev/<herramienta>/`.
- No se recibió el PDF *Cálculo Avanzado y Aplicaciones*: la parte geométrica sigue las fórmulas del análisis CEV proporcionado (jacobiano, tensor métrico, Laplace-Beltrami, Fourier).

### CEV: correcciones de custodia (18/11/2026)

1. **El maestro ya no puede perderse al regenerar un código.** Al crear la bóveda se guarda siempre una **copia propia e inmutable** en `codes/cev/master/`. El motor se niega a sobrescribir cualquier archivo de `codes/cev/master/` y `codes/cev/recovery/` (aunque se ejecute como Administrador o root), y además queda marcada de solo lectura. Si regeneras el código original del catálogo, la bóveda sigue abriéndose y avisa de que el origen cambió. Las bóvedas creadas antes se migran solas la primera vez que se abren.
2. **Ruta visible:** la barra «Maestro» muestra el archivo, su estado (íntegro / modificado / no existe) y los botones **Abrir carpeta**, **Custodia** y **Bloquear**.
3. **DPAPI de Windows:** K_M se sella con `CryptProtectData` para tu usuario de Windows (`cev/master.dpapi`). La bóveda se abre sin el archivo maestro y no se puede abrir copiando `store.json` a otro usuario o equipo. En otros sistemas se indica «solo Windows».
4. **Kit de recuperación:** K_M cifrada con AES-256-GCM bajo **Argon2id**(frase de paso ≥ 12 caracteres; t = 3, m = 64 MiB, p = 4), con indicador de fortaleza. Se guarda en `codes/cev/recovery/` (y en la carpeta de `cr in`) para llevarlo fuera del equipo. Sirve para desbloquear si se pierden el maestro o DPAPI.
5. **Quitar el maestro del disco** (escribiendo QUITAR): solo se permite si existe un kit, y solo borra archivos que contienen ese maestro. Las copias de tu carpeta de `cr in` no se tocan.
6. **Sesión:** K_M se mantiene en memoria del proceso local mientras la bóveda está abierta; **Bloquear** la borra. Un código maestro explícito siempre se verifica, aunque haya una sesión abierta.
7. **CEV-Verify sin exponer claves:** la segunda implementación (Rust/RustCrypto) se ejecuta **dentro del servidor** con [wazero](https://wazero.io) (WebAssembly en Go puro). Las claves derivadas ya no viajan a la ventana. En la ventana, Web Crypto y Rust WASM solo prueban los vectores oficiales NIST GCM. Ninguna respuesta de `/api/cev` contiene claves (comprobado en la prueba E2E).
8. **Variables de proyecto de vuelta en el menú:** «Ver variables de proyecto» (la creación ahora es **Pull inyec**, ver abajo). Como se guardan en claro (`.ocg-variables.json`), CEV-Cipher las lista en «Variables de proyecto sin cifrar» y permite **cifrarlas en la bóveda** (se borran del archivo en claro). Nuevo comando `ocg variables delete NOMBRE`.

Dependencias Go añadidas (compatibles con Go 1.23): `golang.org/x/crypto` (Argon2id), `golang.org/x/sys` (DPAPI) y `github.com/tetratelabs/wazero`.
**Pendiente de prueba en Windows real:** el sellado DPAPI compila y pasa `go vet` para Windows, pero este entorno es Linux y no puede ejecutarlo.

### Marca «OpencriptG by Hashcod» y créditos (18/11/2026)

- El logotipo de OpencriptG no cambia. A su derecha aparece **«by Hashcod»** (sin negrita, gris claro) en la portada y en la barra superior; en pantallas estrechas se coloca debajo en la portada y se oculta en la barra para no desbordar el menú. El título de la ventana pasa a «OpencriptG Desktop by Hashcod».
- La frase de créditos ya no usa el logotipo ni el nombre de ChatGPT (marca de OpenAI) y describe lo que el software hace de verdad: *«…to generate cryptographic code of the highest possible quality and validate it with independent engines in Go, Rust and Python.»* Se eliminó `web/chatgpt-mark.png`.

## Pull inyec — variables derivadas de un código (19/11/2026)

Sustituye a «Crear variable de proyecto» en el menú **Cryptographic environment variable**. Abre una ventana:

1. **Código generado** — del Explorador o generado del catálogo de 10.100.
2. **Nihi** — la parte del código que se convierte en variable. Tres modos: **Bytes** (sobre los bytes reales decodificados; se elige arrastrando sobre la rejilla o con Desde/Longitud y atajos *Primeros 16/32, Últimos 16, mitades*), **Caracteres** (sobre el texto del valor) y **Campo** (un campo `CLAVE=valor` de un paquete).
3. **Variable** — nombre en MAYÚSCULAS, formato (Hex, Base64, Base64url, tal cual) y destino:
   - **Bóveda cifrada** (recomendado): se guarda en la bóveda CEV con AES-256-GCM y clave derivada por HKDF para `proyecto/entorno/NOMBRE`. Requiere la bóveda abierta (el botón lleva a CEV-Cipher).
   - **En claro**: variable de proyecto en `.ocg-variables.json` (aviso visible).
4. **Vista previa** — valor oculto por defecto, bytes, bits máximos de seguridad (aviso si < 128), entropía y huella SHA-256 truncada (omitida si el nihi es tan corto que permitiría adivinarlo).

«**Inyectar y abrir carpeta**» crea la variable y guarda un registro de procedencia en `codes/pullinyec/NOMBRE_fecha.coffee` (código de origen, posición, codificación, destino y huella) **sin el valor**, y muestra el archivo en el Explorador. Motor: `cmd/desktop/pullinyec.go` (`/api/pullinyec`), interfaz `src/pullinyec.ts`, pruebas `cmd/desktop/pullinyec_test.go`.

## Menú «In Attack Done» — E, D entre dos códigos (19/11/2026)

Cifrador por bloques como en el diagrama clásico: **PT Block (n bits) → E, D ← Key (k bits) → CT Block (n bits)**. El bloque PT es un componente del **código A** y el bloque CT un componente del **código B**: E lleva A → B y D devuelve B → A, de forma exacta.

**Construcción (Even–Mansour, 1991):** `E_i(x) = P(x ⊕ K1_i) ⊕ K2_i`, `D_i(y) = P⁻¹(y ⊕ K2_i) ⊕ K1_i`, con `P` = AES-256 bajo una clave pública fija (`SHA-256("OpencriptG/IAD/P/v1")`), `K1_i` = HKDF-SHA256 de una semilla aleatoria y `K2_i = P(A_i ⊕ K1_i) ⊕ B_i`. n = 128 bits por bloque, k = 256 bits por bloque, de 1 a 4 bloques.

Tres pestañas (cada opción del menú abre una):

- **E · D:** tabla por bloque (K1, K2, E(A)=B ✓, D(B)=A ✓, distancia de Hamming), la cadena de pasos en cada dirección (pulsando las flechas del diagrama), un bloque de prueba `x` con `E(x)`, `D(x)` e ida y vuelta, y «Nueva clave».
- **Cálculo:** jacobiano booleano `J_ij = Pr[∂_i E_j = 1]` con `∂_i E(x) = E(x) ⊕ E(x ⊕ e_i)` (mapa de calor 128×128 promediado en 32×32, SAC, χ² con 16 384 gl), espectro de Walsh–Hadamard con no linealidad y comprobación de Parseval `Σ W² = 2¹⁶`, tabla de diferencias (DDT) con uniformidad δ, y la comprobación de que las claves de blanqueo no cambian las derivadas (`∂E = ∂P`).
- **Ataque:** ataque real de texto conocido sobre un Even–Mansour de juguete de 16 bits (P16 = Feistel de 4 rondas sobre AES): con D pares conocidos recorre las 2¹⁶ posibles K1 y cuenta las claves consistentes (con 1 par todas lo son; con 3–4 pares la clave real queda sola: *attack done*). Muestra lo esperado `1 + (2¹⁶ − 1)·2^(−16(D−1))` y lo que costaría el mismo ataque a escala real (2⁶⁴ con el ataque de Daemen/slide, 2¹²⁸ por fuerza bruta) a la velocidad medida.

**Tres motores:** Go calcula; **Python** reimplementa AES-256 desde cero (vector FIPS-197 C.3), HKDF, el cálculo y el ataque y compara 11 resultados; **Web Crypto** recalcula `K2_i` y `E(x)`. «Guardar y abrir carpeta» escribe `codes/iad/IAD_A__B_fecha.coffee` con la clave (⚠ secreta: con la clave y A se obtiene B), el análisis y la verificación. Código: `internal/iad/` (Go, `ocg_iad.py`, pruebas), `cmd/desktop/iad.go`, `src/iad.ts`.

## Menú «Vertical breakdown» — 20 partes, expresión y derivada (19/11/2026)

Sigue el esquema de un cifrador iterado: **key k → key expansion → k₁ … k₂₀ → R(k₁,·) → R(k₂,·) → … → R(k₂₀,·)**, de **m** a **c**.

1. **Descomposición:** el código (decodificado a bytes) se reparte en **20 partes contiguas** de ⌈L/20⌉ o ⌊L/20⌋ bytes. Si el código tiene menos de 20 bytes aparece un **mensaje** con lo que tiene y lo que falta, y no se puede guardar.
2. **Variables:** cada parte kᵢ recibe su variable, **kᵢ·x^(20−i)**.
3. **Expresión → code criptográfico:** juntas forman `P(x) = x²⁰ + k₁x¹⁹ + … + k₁₉x + k₂₀` en GF(2²⁵⁵ − 19). Se evalúa con las rondas `R(kᵢ, y) = y·m + kᵢ` (esquema de Horner, y₀ = 1), y **c = P(m)** es el code criptográfico (Hex, Base64 o Base64url). m sale del propio código (`SHA-256("OpencriptG/VB/m" ‖ código) mod p`) o se escribe o genera al azar.
4. **Derivada:** P′, P″ o P‴ simbólicas (`a·xᵉ → a·e(e−1)…·x^(e−n)`) y su valor en m, calculado **en las mismas 20 rondas** con diferenciación automática (coeficientes de Taylor: `tⱼ ← tⱼ·m + tⱼ₋₁`, `P⁽ʲ⁾(m) = j!·tⱼ`).

Comprobaciones: rondas = suma directa de potencias, derivada por rondas = derivada simbólica, teorema de Taylor `P(m+1) = Σ P⁽ʲ⁾(m)/j!`, grado 20 (`P⁽²⁰⁾ = 20!`) y cobertura de todos los bytes. **Tres motores:** Go (`math/big`), Python (enteros nativos, sin Horner) y TypeScript (`BigInt`). «Guardar y abrir carpeta» escribe `codes/vb/VB_código_fecha.coffee` con las partes, la expresión, la derivada, los dos codes y la verificación. Código: `internal/vb/`, `cmd/desktop/vb.go`, `src/vb.ts`.

## Siete herramientas portadas de opencriptG v10 + lámina de menús (19/11/2026)

**Lámina desplazadora:** la barra de menús es ahora una lámina horizontal. Se desliza con la rueda del ratón, arrastrándola o con las flechas que aparecen en los bordes, tiene degradados que indican que hay más menús y una barra de progreso. Los desplegables se dibujan en una capa propia para no quedar recortados. Menús nuevos: **Sesión**, **Herramientas** y **Ayuda**.

| # | Herramienta | Dónde | Qué hace |
| --- | --- | --- | --- |
| 1 | Información técnica | Herramientas, botón ⓘ del panel de códigos y visualizador | Ficha de cada uno de los 10.100 códigos: postura (moderno, con cuidado, heredado, post-cuántico, propio de Hashcod), formato, entropía, espacio de búsqueda, estándar, dónde usarlo y dónde no, entornos y notas. Textos en español portados de v10. |
| 2 | Generador por lotes | Herramientas, botón del panel de códigos | 10, 100 o 500 códigos del catálogo o personalizados (alfabeto, longitud 4–1024, prefijo). Go genera sin sesgo de módulo (muestreo por rechazo); muestra entropía, duplicados, probabilidad de colisión, χ² con valor p y Shannon. **Java** recalcula χ² y duplicados. Guarda en `codes/batch/`, exporta CSV/JSON/MD/TXT. |
| 3 | Historial cifrado | Herramientas | Todo lo generado desde el catálogo o en lotes, cifrado con AES-256-GCM (hasta 5.000 entradas). Buscar, filtrar, copiar, crear QR, borrar y exportar (el CSV se protege contra fórmulas). |
| 4 | QR Vault | Herramientas, botón QR del historial | Codificador QR propio en Go (ISO/IEC 18004, modo byte, versiones 1–40, niveles L/M/Q/H, máscara por penalización). Un QR por código o un paquete. Temas claro, oscuro y sellado. **ZXing (Java)** lee cada PNG para comprobarlo. |
| 5 | Sesiones | Sesión | Nueva, abrir, guardar y guardar como: consola, comandos, archivo abierto y explorador, cifrados en `sessions/*.ocgsess`. |
| 6 | Notas cifradas | Herramientas | Editor con formato (títulos, listas, citas, código, resaltado, enlaces), buscar y reemplazar, fuente y tamaño, modo enfoque, guardado automático cifrado y exportación MD/HTML/TXT/PDF. El HTML se sanea con lista blanca. El «asistente de IA» de v10 eran plantillas fijas: aquí es un «Ayudante de formato» honesto. |
| 7 | Tour guiado | Se abre la primera vez; Ayuda → Tour guiado | Recorrido de 9 pasos con foco sobre cada zona; teclado (← → Enter Esc). |

**Clave de datos:** el historial, las notas y las sesiones se cifran con una clave derivada de tu code de acceso (Argon2id con su propia sal). Solo existe en memoria mientras el programa está abierto; sin tu code no se pueden leer.

**Motores:** Go (servidor), TypeScript (interfaz), **Java 11+** (verificador opcional: `native/java-verifier`, ZXing 3.5.3 incluido en `runtime/opencriptg-java-verifier.jar`; si no hay Java instalado, la interfaz lo indica y todo lo demás funciona). Código: `cmd/desktop/{tools,notes,common}.go`, `internal/{qr,sealed,javav}`, `src/{strip,tools,notes,tour,techinfo_data}.ts`.

### Catálogo en español y barra de estado (19/11/2026)

- Las descripciones de los 10.100 códigos se muestran en español (`src/about_es_data.ts`, `src/about_es.ts`): 416 frases base traducidas y las familias Hashcod, NEO, APEX, Advanced y Mobile compuestas a partir de sus fragmentos. Si alguna no coincide, se muestra la original.
- La barra de estado recorta el mensaje con «…» y en pantallas estrechas oculta los accesos secundarios, en lugar de encimarlos.

## CipherLine — Cryptographic Vector Engraving Engine (19/11/2026)

Menú **CipherLine**: grabados vectoriales en los que cada trazo es una Bézier cúbica construida matemáticamente a partir de un código generado, con identificador, hash y una raíz Merkle firmada.

**Cryptographic Stroke Geometry (CSG / DVCB).** `K_D = HKDF-SHA256(código, "OpencriptG/CipherLine/v1", "KD")` (el código nunca aparece en la obra). Para el trazo *i*: `d_i = HMAC-SHA256(K_D, artID ‖ 0x00 ‖ versión ‖ i)`, `q_ij = (1 + d_ij)/257`, `V_i = (2q_i1, 4q_i2, 16q_i3)` (bases configurables), `V̂_i = V_i/‖V_i‖`. Cada Bézier `P(t)` se desplaza por su normal: `P*(t) = P(t) + δ_i(t)·N̂(t)` con `δ_i(t) = ε·sin²(πt)·Σ a_ik·sin(2π·b_k·t + φ_ik)`, `a_ik = V̂_ik` y `φ_ik` de los bytes del HMAC. Así `|δ| ≤ ε√3` y δ se anula en los extremos: la forma arquitectónica no cambia y los trazos siguen uniéndose.

**Seis motores.**

| Motor | Qué hace |
| --- | --- |
| Structural Drawing Engine | Escenas «Puente y pabellones», «Templo» y «Lago y montañas» con primitivas arquitectónicas (tejados con aleros curvos y tejas, columnas, celosías, barandas, pilares de ladrillo, rocas, coníferas, árboles de copa, montañas, agua). Se dibujan de atrás hacia delante; cada objeto registra su silueta y **oculta las líneas que quedan detrás** (recorte exacto de cada Bézier por de Casteljau). La composición sale de K_D: cada código da una obra distinta y reproducible. |
| Cryptographic Stroke Engine | d_i, V̂, a_k y φ_k de cada trazo. |
| DVCB Geometry Engine | Bases, normalización y desplazamiento δ(t) por la normal. |
| Engraving & Hatching Engine | Tramas paralelas recortadas a cada forma, sombras bajo los aleros, reflejos en el agua; en «Referencia a grabado», isolíneas (marching squares + Ramer–Douglas–Peucker) y hasta tres capas de trama según el tono. |
| SVG Precision Engine | SVG editable (un `<path>` por trazo con su id `CLS-00001…` y sus datos), PDF vectorial (escrito a mano, flujo Flate) y manifiesto JSON. |
| Stroke Verification Engine | Hash por trazo `SHA-256(0x00 ‖ forma canónica)`, raíz Merkle, manifiesto firmado con Ed25519 y verificación de SVG + manifiesto (firma, raíz, trazo alterado/ausente/sobrante y, con el código, regeneración exacta de la geometría). |

**Stroke Inspector:** al pulsar una línea muestra Stroke ID, bases, modelo DVCB/CSG, tipo de trazo, capa, longitud, V̂, φ, d_i, la gráfica de δ(t) y el hash del trazo.

**Tres lenguajes verifican:** Go dibuja y calcula; **Rust** (RustCrypto, compilado a WASM y ejecutado con wazero) recalcula d_i, V̂ y la raíz Merkle de todos los trazos; **Python** recalcula toda la geometría (tolerancia 0,005 px por el redondeo a 2 decimales del SVG).

**Límites, dichos claro:** la verificación prueba integridad y procedencia ligada a una clave de firma; no cifra la ilustración. La clave de firma del manifiesto es propia de CipherLine (`.ocg-keys/cipherline-ed25519.seed`), nunca tu código ni tus claves de producción.

Código: `internal/cipherline/` (Go, `ocg_cipherline.py`, pruebas), `native/cipherline-rust/`, `cmd/desktop/cipherline.go`, `src/cipherline.ts`. Además se corrigió el gráfico 3D de DVC: React 16.0 no admite eventos *pointer*, así que el arrastre nunca funcionó; ahora usa eventos de ratón.

## CipherLine v2 — referencia, descripción, edición y autoría (19/11/2026)

- **Referencia que entiende la imagen.** Detecta si la imagen es un *dibujo de líneas* o una *foto* (o lo eliges: Automático · Dibujo de líneas · Foto). Dibujo: umbral de Otsu + umbral adaptativo, limpieza de motas, transformada de distancia (da el grosor de la tinta), adelgazamiento Zhang–Suen hasta la línea central, seguimiento del esqueleto y Ramer–Douglas–Peucker: cada línea del dibujo se vuelve **un** trazo con su grosor, no dos contornos. Foto: Canny (Gauss, Sobel, supresión de no máximos, histéresis) y tramas que siguen la forma mediante líneas de flujo del tensor de estructura, en tres capas de tono. Opcional: siluetas con **VTracer** (Rust, compilado a WASM y ejecutado con wazero).
- **Descripción → grabado.** Escribes la escena en español («un puente con dos pabellones sobre un lago, pinos altos a la izquierda, una pagoda de tres pisos al fondo…»). Un analizador sin conexión extrae objetos, cantidades, posición (izquierda/centro/derecha), profundidad (delante/fondo), tamaño y pisos, muestra lo que entendió y lo que no reconoció, y el motor estructural compone la escena evitando solapes. Objetos: puente (recto o en arco), pabellón, pagoda, templo, edificio, torii, farol, escaleras, pinos, árboles, rocas, montañas, lago, río, barca, nubes, aves, sol y luna. No es IA generativa: es un planificador de reglas, determinista y verificable.
- **Edición con Paper.js.** En el Stroke Inspector, «Editar puntos» muestra los 4 puntos de control del trazo; Paper.js (MIT, empaquetado, sin CDN) calcula longitud y curvatura en vivo. Al aplicar, el trazo conserva su HMAC y su δ(t); se recalculan su hash, la raíz Merkle y la firma, y la edición queda registrada en el manifiesto (`edits`) para que la verificación la reproduzca.
- **svgpathtools.** «Análisis geométrico (Python)» mide longitud total, curvatura máxima y, del trazo seleccionado, longitud, curvatura y cruces con otros trazos usando svgpathtools si está instalado (`pip install svgpathtools`); si no, un cálculo propio en Python estándar.
- **Autoría firmada.** Activa «Firmar como autor con mi code»: se deriva una clave Ed25519 de autor con HKDF desde tu código (solo quien tiene el código puede firmar como tú) y el manifiesto lleva un certificado `CLA/1` (nombre, contacto, declaración, fecha, raíz Merkle). La verificación comprueba la firma de autoría y si la clave sale del código elegido. Cada obra firmada entra en un **registro local encadenado por hash** (`.ocg-keys/cipherline-registry.json`); cualquier alteración rompe la cadena.

**Sobre lo legal:** el certificado y el registro son una prueba técnica fuerte de quién tenía el código y cuándo existía la obra, útil como respaldo. El derecho de autor como registro oficial lo otorga la oficina competente (en República Dominicana, la ONDA); la herramienta no sustituye ese trámite.

## Menú «Etiquetas» — etiqueta de envío firmada y escáner (19/11/2026)

**Crear etiqueta de envío.** Etiqueta de 4 × 6 in con la estructura de una etiqueta de paquetería y la marca del programa:
- Arriba: «Ref No» (referencia `HC-AAMMDD` + 10 caracteres Crockford, generada) y «Ship Date» (la fecha del día en que se genera).
- Logo del icono de OpencriptG con «by Hashcod» (la marca blanca se invierte a negro para imprimir).
- Código de barras **Code 128** con un **código criptográfico generado** por el catálogo (por defecto numérico de 24 dígitos, juego C).
- **«HSC»** fijo (en grande) y, debajo, la **private key** (otro código del catálogo; por defecto Crockford Base32 de 20 caracteres).
- Destinatario editable con un bloque vectorial y, centrados, el **DNI** y el **File size** (el tamaño se puede medir eligiendo el archivo); bajo el QR, «Digital Asset» y, a la derecha, un **QR que contiene el archivo de la etiqueta** (`.ocglabel`): versión ‖ clave pública Ed25519 ‖ firma ‖ campos comprimidos, en Base45 (RFC 9285) dentro del modo alfanumérico del QR.
- Ruta, ciudad, nota, tabla «Bat & Category / Pcs / Qty / G.W», casilla «ST» y «Call», todos editables.
- Abajo: la private key en Code 128, sus **4 primeros caracteres en grande** y «Website: hashcodcodespace.dev».

Cada código muestra cuántos módulos tiene y su ancho impreso en mm (verde ≥ 0,25 mm; ámbar ≥ 0,19 mm; por debajo se rechaza por ilegible). Salidas: PDF vectorial 4 × 6 in, SVG, `.ocglabel`, impresión directa (página de 4 × 6 in) y «Guardar y abrir carpeta» (`codes/labels/<ref>/`: **PNG de la etiqueta a 300 ppp (1200 × 1800)**, PDF, SVG, `.ocglabel` y registro `.coffee`; la carpeta se abre con el PNG seleccionado). Las etiquetas se guardan también en un almacén cifrado con tu code de acceso (pestaña «Recientes») y los dos códigos entran en el Historial.

**Escáner de códigos.** Solo admite la etiqueta en **SVG** o **PDF** (arrastrar o elegir el archivo). El SVG se dibuja a 300 ppp en el navegador; el PDF lo rasteriza el servidor a 300 ppp con un intérprete propio del contenido vectorial (q/Q, cm, re, m/l/c/h y rellenos), sin dependencias. Lectores propios en Go: Code 128 en cualquier orientación y QR (localizadores 1:1:3:1:1, alineación, homografía, Reed–Solomon con Berlekamp–Massey/Forney); con Java instalado, **ZXing** hace una segunda lectura. Si lee el QR de una etiqueta, verifica la firma Ed25519, dice si la emitió este equipo, muestra la etiqueta reconstruida desde su archivo firmado y permite **«Subir etiqueta a la app»** y **«Abrir en el editor»**. Si lee un código suelto, lo busca entre tus etiquetas e indica si es el código de seguimiento o la private key de cuál. Otros formatos (PNG, JPG…) se rechazan.

**Dicho claro:** todo lo impreso es visible para cualquiera que tenga la etiqueta en la mano, incluidos la private key y el contenido del QR (destinatario y dirección). La firma demuestra qué equipo emitió la etiqueta y que nadie la cambió; no oculta los datos.

### Etiquetas: code del archivo, estándar y tablilla (19/11/2026)
- El encabezado grande es siempre **HSC**; bajo el QR, **Digital Asset**; el bloque central muestra un cubo vectorial con **DNI** y **File size**.
- **Code del archivo:** se elige cualquiera de los 10.100 códigos del catálogo (por defecto Dilithium-5) y se genera para el archivo. Donde iba la ruta se imprime el **organismo del estándar** (NIST, IETF, ISO/IEC, GOST, KISA…) y donde iba la ciudad, el **tipo** (p. ej. Dilithium-5).
- **Tablilla:** **Strength** (Weak · Low · Medium · High · Very High · Maximum según los bits; un algoritmo heredado como MD5 cuenta como Weak), **Score x/10** (qué tan completo está: code asignado +2, estándar reconocido +2, ≥ 128 bits +2, tamaño medido de un archivo real +1, DNI +1, moderno o post-cuántico +1, sin algoritmo heredado +1), **Bits** del code y **GC** (grado de complejidad 1–10: bits + post-cuántico + variedad de caracteres).
- La casilla que decía «ST» muestra la **sigla del code** (Dilithium-5 → DIL5, AES-256 → AES, Ed25519 → EDDSA, ML-KEM-512 → MLKEM); se puede corregir a mano.
- El code completo se guarda cifrado en el Historial; la etiqueta firmada lleva su huella SHA-256.

## Base de datos interna (SQLite, solo backend) (19/11/2026)

El programa guarda **todo lo que se hace y se genera** en una base SQLite interna: `workspace/.ocg-keys/ocg-data.db`. No tiene ruta en la API ni aparece en la interfaz ni en el explorador de archivos.

- **Motor:** SQLite en Go puro (`modernc.org/sqlite`, sin CGO), dentro del mismo `.exe`. Modo WAL; escritura en segundo plano por lotes cada 250 ms para no frenar la interfaz.
- **Qué guarda:** cada operación de la API (ruta, acción, estado, duración, petición y respuesta), cada código generado (historial, lotes, catálogo, etiquetas y el code del activo), cada etiqueta firmada y una copia de cada archivo que el programa escribe (SVG, PDF, PNG, `.ocglabel`, `.coffee`, exportaciones…, hasta 16 MB por archivo). Al primer desbloqueo copia también el historial y las etiquetas que ya existían.
- **Cifrado:** el contenido va comprimido y cifrado con AES-256-GCM; la clave se deriva con HKDF de la clave de datos de tu code de acceso. Sin el code, el archivo no se puede leer. En claro solo quedan metadatos (fecha, ruta, acción, estado y tamaños).
- **Integridad:** cada evento se encadena con SHA-256 al anterior; cambiar o borrar una fila rompe la cadena.
- **Qué no guarda:** el code de acceso y el archivo de primera entrada (las peticiones de `/api/lock/*` se registran sin cuerpo), ni contraseñas o frases de recuperación (se redactan). Las vistas previas que se repiten en cada tecla (etiqueta y CipherLine) guardan la petición completa y solo la huella de la respuesta, porque se pueden regenerar.

### Buscador de la base de datos (20/11/2026)
Menú **Herramientas → Buscador de la base de datos**. Busca a la vez en todo lo guardado: operaciones, códigos, etiquetas y archivos (incluido el texto de los archivos `.coffee`, `.json`, `.ocglabel`, `.svg`…). Las palabras se combinan (todas deben aparecer) y se ignoran mayúsculas y acentos.
- **Filtros:** tipo (Todo · Operaciones · Códigos · Etiquetas · Archivos, con su número de resultados), herramienta y rango de fechas. Se navega con ↑/↓.
- **Detalle:** de una operación se ve la ruta, el estado, la duración y la petición y la respuesta completas (los Base64 largos se resumen en pantalla); de un código, su valor (oculto hasta pulsar «Mostrar») y sus datos; de una etiqueta, la etiqueta reconstruida, su firma y «Abrir en el editor»; de un archivo, su vista previa (PNG, SVG, el dibujo del PDF o el texto) y «Guardar una copia».
- **Cabecera:** número de registros, estado de la cadena SHA-256 y tamaño de la base.
- El índice se crea en memoria al abrir el buscador, con el contenido descifrado solo en este equipo y con la sesión desbloqueada. Lo que se escribe en el buscador no se guarda en la base. La base sigue sin aparecer en el explorador de archivos.

## Instalador de Windows · versión 10.1.0 (20/11/2026)

`dist/OpencriptG-Setup-10.1.0.exe` (≈ 19 MB) es un instalador propio en Go, sin dependencias, que lleva dentro el programa comprimido. Se construye con `installer/build.sh`.

- **Asistente en 5 pasos** con el diseño del programa, mostrado en una ventana de Microsoft Edge en modo aplicación servida desde 127.0.0.1 con token aleatorio: Bienvenida → Licencia (hay que aceptarla) → Opciones (carpeta con «Examinar…», accesos directos en el escritorio y el menú Inicio, inicio con Windows, verificador Java, espacio necesario y disponible) → Instalación (barra de progreso real, archivo, MB y velocidad, lista de componentes) → Listo (resumen y «Abrir OpencriptG ahora»).
- **Instalación por usuario, sin administrador:** `%LOCALAPPDATA%\Programs\OpencriptG`. Los datos siguen en `%APPDATA%\OpencriptG\workspace`.
- **Verificación:** el paquete y el programa extraído se comprueban con SHA-256 antes de instalar; si algo no coincide, no se instala.
- **Windows:** entrada en «Aplicaciones instaladas» (versión, editor, tamaño, icono), accesos directos con el icono de OpencriptG, inicio con Windows opcional, y detección de una instalación anterior (actualiza o reinstala conservando los datos). Si OpencriptG está abierto, pide cerrarlo.
- **Cancelar** durante la instalación deshace los cambios.
- **Desinstalador:** «Desinstalar OpencriptG» (menú Inicio o «Aplicaciones instaladas») quita programa, accesos y registro; los datos cifrados se conservan salvo que se marque «Borrar también mis datos cifrados».
- El programa y el instalador llevan icono e información de versión 10.1.0 (`go-winres`). Licencia del instalador: `installer/LICENCIA.txt`.

## Documentos → Markdown y detector de coincidencias (20/11/2026)

Menú **Documentos → Convertir a Markdown**. Cada archivo que se sube se convierte a Markdown sin conexión y se compara con toda la biblioteca para decir si es igual, si comparte texto o letras, o si trata el mismo tema.
- **Formatos:** PDF (texto con posiciones: títulos por tamaño de letra, listas y tablas), Word (DOCX), Excel (XLSX), PowerPoint (PPTX), OpenDocument (ODT/ODS/ODP), EPUB, HTML, RTF, CSV, JSON, texto, código e imágenes (OCR con Tesseract.js en español e inglés, empaquetado en el programa).
- **Veredictos:** archivo idéntico (mismo SHA-256) · mismo texto (otro archivo o formato) · casi idéntico · con cambios o erratas · está contenido en otro · contiene a otro · gran parte del texto coincide · letras iguales · coincidencia parcial · mismo tema · nuevo.
- **Medidas:** palabras de A en B y de B en A (huellas de 5 palabras), Jaccard, letras iguales (5-gramas de caracteres), coseno TF-IDF y SimHash.
- **Álgebra lineal** (hoja «Mathematics for Machine Learning: Linear Algebra»):
  - cada documento es un vector TF-IDF y la similitud de contenido es el coseno r·s/(‖r‖‖s‖);
  - **contenido nuevo** por Gram–Schmidt: se construye una base ortonormal con los documentos más parecidos y lo que no cabe en ella, ‖r − Σ(r·eᵢ)eᵢ‖²/‖r‖², es la novedad; cada (r·eᵢ)²/‖r‖² dice cuánto explica cada documento;
  - **SimHash**: proyección sobre 64 hiperplanos pseudoaleatorios;
  - **resumen automático** con TextRank (autovector dominante por el método de las potencias, amortiguación 0,85) y palabras clave por TF-IDF;
  - **grupos** de la biblioteca: grafo por coseno ≥ 0,5, componentes conexas y centralidad PageRank.
- **Comparar:** dos documentos lado a lado con los fragmentos idénticos resaltados en ambos; pulsando un fragmento se salta a él.
- **Biblioteca:** buscar, ver Markdown renderizado o fuente, copiar, guardar `.md` en `codes/markdown/`, descargar el original y borrar. Todo se guarda cifrado en la base SQLite interna.

## React 19.3.1 (20/11/2026)

La interfaz pasa de React 16.0 a **React 19.3.1**, la versión más reciente. React 19 ya no publica archivos UMD, así que `tools/react-bundle/` empaqueta `react`, `react-dom` y `react-dom/client` con esbuild en un solo archivo local, `web/react.min.js` (≈ 217 KB), que expone `React` y `ReactDOM`. Todo sigue funcionando sin conexión y con la misma política de seguridad de contenido (sin `eval`).
- El arranque usa `ReactDOM.createRoot(...).render(...)`, el renderizado concurrente con agrupación automática de actualizaciones.
- Eventos *pointer*, delegación en la raíz de la app y las mejoras de rendimiento de React 17–19 ya disponibles para todas las herramientas.

## Registros: hojas de cálculo con Univer (20/11/2026)

Menú **Documentos → Registros (hojas de cálculo)**. Tablas tipo Excel para llevar registros que **se guardan solos**: cada cambio se guarda cifrado (AES-256-GCM) en la base SQLite interna, sin tener que pulsar nada (también con Ctrl+S).
- **Hoja de cálculo:** [Univer](https://github.com/dream-num/univer) 1.5.2 (Apache-2.0), solo la parte de código abierto. Incluye fórmulas, formato, formatos de número, celdas combinadas, inmovilizar paneles, filtros, ordenar y varias hojas, en español y en modo oscuro. Va empaquetada en `web/univer/` (`tools/univer-bundle/`) y se muestra en un iframe del mismo origen, sin red (`connect-src 'none'`) y sin acceso a la API.
- **Plantillas:** libro en blanco, registro general, registro de códigos generados (se llena con lo generado en OpencriptG y muestra solo la huella SHA-256, nunca el valor), inventario de activos digitales, registro de accesos e incidencias, y control de gastos con fórmulas.
- **Importar:** `.xlsx`, `.ods`, `.csv` o `.tsv` (arrastrar o elegir), o una hoja que ya esté en la biblioteca de Documentos. Se conservan valores, fórmulas (también las compartidas), estilos, formatos de número, celdas combinadas, anchos y altos, paneles inmovilizados y hojas ocultas.
- **Exportar:** `.xlsx` y `.csv` con un conversor propio en Go (`internal/sheet`), sin los conversores de pago de Univer. Se puede guardar en Descargas o elegir dónde, o guardar en `codes/hojas/` y abrir la carpeta. Probado con LibreOffice y openpyxl: Excel recalcula las fórmulas al abrir.
- **Lista de registros:** buscar, renombrar, duplicar y borrar (con confirmación). Cada registro muestra sus celdas, sus hojas, la última modificación y la huella SHA-256 del libro.
- En la base de eventos, el guardado automático solo deja la huella del libro: su contenido ya está cifrado en su propia tabla.

## Seguridad: auditoría de dependencias y compilador (20/11/2026)

Se revisó la idea de usar [0security](https://github.com/0sec-labs/0security). Es un agente de IA que envía el código a un proveedor de modelos (OpenAI, Anthropic…) y manda estadísticas de uso por defecto, así que **no se integra en el programa**: OpencriptG sigue funcionando sin conexión. De ese proyecto se adopta su escáner local **FoxGuard** como paso opcional de la auditoría.
- **`govulncheck` (oficial de Go):** con Go 1.24.7 y `golang.org/x/net` 0.33 encontró **44 vulnerabilidades alcanzables** (servidor HTTP, TLS, x509, url, el lector HTML de Documentos…). Se corrigieron así:
  - el proyecto compila con **Go 1.26.11** (`toolchain go1.26.11` en `go.mod`);
  - se actualizaron `golang.org/x/net` (0.63), `x/text` (0.44), `x/crypto` (0.59) y `x/sys` (0.50).
  Resultado: **«No vulnerabilities found»**.
- **`npm audit`** de React 19 y Univer: 0 vulnerabilidades.
- **`tools/security-scan.sh`** repite toda la auditoría (govulncheck, npm audit y FoxGuard si está instalado) y deja los informes en `security-report/`.

## Reuniones: notas de reunión locales (20/11/2026)

Menú **Documentos → Reuniones**. Notas de reunión privadas, inspiradas en [Yogurt](https://github.com/FrigadeHQ/yogurt) (MIT) pero integradas en OpencriptG: todo se transcribe y se guarda **cifrado en tu equipo**, sin conexión.
- **Grabar o subir audio.** Graba el micrófono desde la ventana (MediaRecorder) o sube `.mp3`/`.wav`/`.m4a`/`.ogg`/`.webm`. El audio se guarda cifrado (opcional).
- **Transcripción con diarización.** La hace un motor de voz local compatible con la API de OpenAI (**Izwi**, Apache-2.0, u Ollama/Whisper server) en `127.0.0.1`. El servidor Go de OpencriptG hace de puente (`internal/meeting`, `cmd/desktop/izwi.go`); la interfaz sigue sin salir a la red. Dirección configurable con `OCG_IZWI_URL` (por defecto `http://127.0.0.1:8080`).
- **Notas automáticas en Markdown:** resumen (TextRank), **tareas** (frases con «hay que», «tenemos que», fechas…) con su responsable si se detecta, **acuerdos** («acordamos», «decidimos»…), palabras clave y la transcripción por hablante con marcas de tiempo.
- **Renombrar hablantes** (Hablante 1 → Ana) y editar las notas a mano.
- **Preguntar a tus reuniones:** busca en todas a la vez con TF-IDF; si hay un modelo de chat local, redacta la respuesta citando la reunión (`/v1/chat/completions`); si no, muestra los fragmentos. La pregunta no se guarda.
- **Biblioteca cifrada:** buscar, exportar a `.md`/`.txt` (o a `codes/reuniones/`) y borrar.
- Pegar una transcripción ya hecha funciona **sin** motor de voz.
- En la base de eventos, audio y transcripción solo dejan su huella (ya van cifrados en su tabla); las consultas no se guardan.
- **Aviso:** grabar sin un bot en la llamada obliga a avisar a los participantes; es responsabilidad del usuario.

## CipherLine · Diseño con VectorCraft (21/11/2026)

Nuevo modo **Diseño** en CipherLine (menú **CipherLine → Diseño a grabado (VectorCraft)** o pestaña «Diseño»): se diseña en vectorial **dentro de la misma herramienta** y, al terminar, se aplica el proceso de CipherLine.
- **VectorCraft** ([storytold/vectorcraft](https://github.com/storytold/vectorcraft), MIT OR Apache-2.0) va compilado a WebAssembly e incrustado en un iframe del mismo origen (`web/vectorcraft/`, `tools/vectorcraft-bundle/`). La interfaz sale en español y funciona sin conexión (CSP propia: sin red externa). Tiene pluma, formas, buscatrazos, generador de formas, degradados, texto, capas… Se abre con un documento de 600 × 800 px (el lienzo de CipherLine). «Abrir SVG/PDF…» carga en VectorCraft un diseño existente.
- **«Grabar con CipherLine»:**
  1. La herramienta pide a VectorCraft el SVG del diseño por su API de página (`window.vectorcraft`: `file.saveCopy` con `outlineText`, así el texto pasa a contornos).
  2. Paper.js lo normaliza: formas a trazados, transformaciones aplicadas y curvas Bézier cúbicas absolutas. Lo que queda tapado por formas superiores se recorta (rellenos y trazos).
  3. El motor Go (`internal/cipherline/design.go`) lo graba. Los **rellenos** se convierten en tramas cuya densidad depende del tono (1, 2 o 3 direcciones cruzadas) y cuyo ángulo se deriva del código. Los **contornos** pasan a trazos Bézier.
  4. Después se aplica el proceso habitual: δ(t) por trazo, HMAC, hash, raíz Merkle, firma Ed25519, verificación Rust/Python, autoría opcional y exportación a SVG, PDF y manifiesto (`mode: design:vectorcraft`, ID `CL-…-VEC`).
- Mismo diseño + mismo código = misma obra (reproducible). «Volver al diseño» conserva el dibujo para seguir editando y volver a grabar.
- Tamaño: el WASM de VectorCraft ocupa 137 MB y va guardado comprimido (43 MB). El servidor lo entrega con `Content-Encoding: gzip`.
- **ArtCraft** ([storytold/artcraft](https://github.com/storytold/artcraft)) no se integra: genera imágenes y vídeo con modelos en la nube (requiere conexión y envía los datos a terceros), lo que choca con el funcionamiento sin conexión de OpencriptG. Su editor vectorial es precisamente VectorCraft, que sí se incluye.

## Convertidor de archivos (21/11/2026)

Herramienta aparte, menú **Convertidor → Convertir archivos**. Su arquitectura sigue la de [Filee](https://github.com/KnifeLemon/Filee) (MIT): Filee es una app de escritorio en C#/.NET, así que no se incrusta, pero se reproduce su diseño y se aprovecha si está instalado.
- **Planificador de rutas** (`internal/convert`): cada conversor es una arista «formato → formato» con un coste. Dijkstra busca la ruta más barata, de hasta 3 pasos (p. ej. CSV → JSON → YAML). Unas reglas de compatibilidad entre tipos evitan rutas absurdas (como en las restricciones de aristas de Filee).
- **Motores integrados (Go, sin conexión):**
  - imágenes: PNG, JPG, GIF, BMP, TIFF, lectura de WEBP, ICO; recomprimir y redimensionar; imágenes a PDF;
  - datos: JSON, YAML, TOML, XML, CSV, TSV;
  - hojas de cálculo: XLSX, ODS, CSV, TSV → XLSX, CSV, TSV, JSON, Markdown;
  - documentos: PDF, DOCX, ODT, PPTX, ODP, EPUB, RTF → Markdown y texto;
  - Markdown ↔ HTML ↔ texto (goldmark, GFM);
  - comprimidos: ZIP ↔ TAR ↔ TAR.GZ, y cualquier archivo a ZIP o GZ.
- **Motores externos opcionales:** se usan si están instalados y se buscan como en Filee (`OCG_ENGINE_<ID>`, la carpeta de motores de Filee `%LOCALAPPDATA%\Filee\engines`, el PATH y las carpetas habituales de instalación). Cada uno añade:
  - **FFmpeg:** audio y vídeo, y vídeo a GIF;
  - **LibreOffice:** Office y OpenDocument a PDF y entre formatos;
  - **Pandoc:** Markdown, HTML, DOCX, ODT, EPUB, reST, LaTeX, Org, AsciiDoc; `--sandbox`;
  - **Ghostscript:** EPS, PS y AI; `-dSAFER`;
  - **ImageMagick:** HEIC, AVIF, PSD, JPEG 2000, JPEG XL, SVG; a WEBP, AVIF y JXL;
  - **calibre:** libros electrónicos;
  - **el propio Filee** (`filee convert … --to …`) para lo que los demás no cubren: HWP/HWPX, CDR, EMF, DWG…

  OpencriptG no descarga nada. El panel de motores muestra el comando `winget` para instalar cada uno.
- **Interfaz:** cola de archivos (hasta 2 GB, subida directa sin Base64), **selector radial** de formatos de destino agrupados por tipo (como el «donut» de Filee), la ruta y los motores que usará, calidad y lado máximo, lote («convertir los N archivos PNG de la lista»), y resultados con miniatura o vista previa del texto, «Abrir carpeta» y «Descargar».
- Los resultados se guardan en `codes/convertidos/`. Las subidas temporales (`.ocg-convert/`) se borran solas a las 3 horas. Los motores externos reciben siempre un nombre de archivo seguro, sin consola visible y con tiempo límite.
