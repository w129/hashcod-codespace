# ECC aplicado al menú DVC

Recursos de [ECC](https://github.com/affaan-m/ECC) (MIT) usados como metodología, aplicados a mano en esta sesión (no se instaló ni se ejecutó el arnés completo de ECC):

| Recurso ECC | Cómo se aplicó |
| --- | --- |
| `agents/planner.md` | Plan por fases antes de programar: motores (Rust, C, Go, Python, TS) → protocolo de huella → API → interfaz → verificación. |
| `agents/tdd-guide.md`, `skills/tdd-workflow` | Pruebas escritas junto a cada motor: 6 en Rust, pruebas nativas en C, 7 en Go, autopruebas en Python. |
| `agents/rust-reviewer.md`, `skills/rust-testing` | `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`; sin `unwrap()` en producción; errores tipados (`DvcError`); cada `unsafe` con comentario `// SAFETY:`. |
| `skills/cpp-coding-standards` (aplicado a C99) | `-Wall -Wextra -Werror -pedantic`, sin `malloc`, validación de entradas, `-ffp-contract=off` documentado. |
| `skills/python-testing` | Verificador solo con la biblioteca estándar, `--selftest`, ejecución con `-I` (aislado) y tiempo límite. |
| `agents/security-reviewer.md` | Entradas validadas (tamaños, NaN, bases ≤ 10⁹); CSP ampliada solo con `'wasm-unsafe-eval'` (no `unsafe-eval`); exportación limitada a `vault/`, `codes/eoc/`, `codes/dvc/`; informe de consistencia ≤ 64 KB y JSON válido. |
| `agents/silent-failure-hunter.md` | Ningún error silenciado: los fallos de cada motor se muestran como fila «Inconsistente» con su causa; Python ausente se indica en la interfaz y en el `.coffee`. |
| `skills/verification-loop` | Antes de entregar: build → tipos → lint → pruebas → seguridad → revisión del diff (`native/build.sh` reproduce los pasos nativos). |

## Hallazgos de la verificación

1. **Desbordamiento en la cabecera de la huella.** Con palabras de 32 bits y base adaptativa (a ≈ 10⁹), `Q(a) = a·10¹²` desbordaba int64. Go y Python daban huellas distintas y la verificación cruzada lo detectó. Corregido: los parámetros de base se cuantizan en micro-unidades `M(x) = ⌊x·10⁶ + ½⌋`.
2. **Comparación de ejecuciones.** No detectaba un registro con la raíz de Merkle alterada. Corregido: ahora se clasifica como «Integridad comprometida».
3. **Clasificación de precisión.** Un motor en float32 aparecía como «Inconsistente». Ahora se distingue «Error de precisión» (Δ < 10⁻⁵) de una transformación inconsistente.

# ECC aplicado al menú CEV

| Recurso ECC | Aplicación |
| --- | --- |
| `planner` | Plan en 4 fases (núcleo Go → verificadores Rust/Python → API e interfaz → verificación), seguido como lista de tareas. |
| `tdd-guide` | Pruebas antes de integrar: vectores oficiales RFC 5869 y NIST GCM (casos 13 y 14, comprobados primero contra Go), identidades geométricas, Parseval y prueba de la API de punta a punta. |
| `security-reviewer` | Sin criptografía casera (RustCrypto, Go stdlib, Web Crypto); AAD con metadatos canónicos; nonce de 96 bits por clave; rotación con sal y clave nuevas; valores fuera de registros y respuestas salvo «Revelar»; informes que rechazan claves; escritura atómica de `store.json`. |
| `rust-reviewer` | `cargo fmt --check`, `clippy -D warnings` (una excepción justificada en la rotación de Jacobi), sin `unwrap()` en producción, `// SAFETY:` en cada `unsafe`. |
| `silent-failure-hunter` | Cada fallo de motor se muestra como «Irregular» con su motivo; Python ausente se indica, no se oculta. |
| `verification-loop` | `native/build.sh` + `go test ./...` + `tsc` + E2E de las 7 herramientas y regresión completa. |

# ECC aplicado a la corrección de custodia de CEV

| Recurso ECC | Aplicación |
| --- | --- |
| `planner` | Cuatro tareas: maestro inmutable, custodia (DPAPI + recuperación), Verify sin claves, variables de proyecto. |
| `security-reviewer` | Se eliminó la exposición de claves derivadas a la ventana (Rust pasa al servidor con wazero); los límites de Argon2id evitan kits manipulados que agoten memoria; el AAD liga el kit a la huella de la bóveda; un código explícito se verifica aunque haya sesión; «Quitar» exige un kit y solo borra archivos que reproducen la huella. |
| `tdd-guide` | Pruebas nuevas: kit (frase corta, frase incorrecta, kit de otra bóveda, parámetros abusivos), DPAPI de ida y vuelta (en Windows), Rust en proceso con el vector NIST TC14 y registros reales, y el escenario completo de la API (regenerar el origen → la bóveda sigue abriendo; quitar → bloquear → recuperar; migrar variables en claro; Verify sin claves). |
| `silent-failure-hunter` | La prueba descubrió que `chmod 0400` no protege frente a root: se añadió la protección en el propio motor en lugar de confiar en el sistema de archivos. |
| `verification-loop` | `native/build.sh`, `go vet` (Linux y Windows), `go test ./...`, `tsc` y E2E de custodia más la regresión completa. |

# ECC aplicado a «In Attack Done»

| Recurso ECC | Aplicación |
| --- | --- |
| `planner` | Dos fases seguidas como tareas: motor Go (transporte, cálculo, ataque) → verificador Python, API, ventana y entrega. |
| `tdd-guide` | Pruebas junto al motor: vector FIPS-197 C.3 en Go y en el AES propio de Python, E/D exactos de 1 a 4 bloques, bloques incompletos rechazados, P16 biyectiva (las 2¹⁶ salidas distintas), ataque (1 par → 2¹⁶ candidatos, 4 pares → clave única), Parseval y prueba de la API de punta a punta. |
| `security-reviewer` | Sin criptografía casera en el motor (AES de la biblioteca estándar; el AES propio solo verifica); K1 sale de una semilla aleatoria por HKDF; el `.coffee` guardado avisa de que contiene la clave; exportación limitada a `codes/iad/`. |
| `silent-failure-hunter` | La verificación cruzada falló de forma intermitente en «χ²». Causa: Go redondea los empates .5 hacia arriba y Python al par. Corregido: χ² es múltiplo de 1/16 y se redondea a 4 decimales exactos (sin empates); además `RunEmbedded` recrea su carpeta si desaparece. |
| `verification-loop` | `go vet` + `go test ./...` (6 repeticiones de la prueba de la API) + `tsc` + E2E de las tres pestañas y regresión. |

# ECC aplicado a «Vertical breakdown»

| Recurso ECC | Aplicación |
| --- | --- |
| `planner` | Dos tareas: motor + verificador + API → ventana, menú, verificación y entrega. |
| `tdd-guide` | Pruebas: código corto (19 bytes → mensaje), tamaños de las 20 partes para L = 20, 32, 64, 99 y 400, polinomio conocido (kᵢ = i, m = 1 → P = 211, P′ = 1350, P″ calculada a mano), las cinco comprobaciones con derivadas de orden 1–3, `m` inválido y prueba de la API de punta a punta. |
| `security-reviewer` | Aritmética en un cuerpo primo de 255 bits (sin desbordamientos), entradas validadas (`m`, tamaño máximo del código), exportación limitada a `codes/vb/`. |
| `silent-failure-hunter` | El caso «no alcanza» no es un error oculto: devuelve el motivo, lo que tiene y lo que falta, y desactiva el guardado. |
| `verification-loop` | `go vet` + `go test ./...` + `tsc` + E2E (código corto, código válido, orden 2, guardar, móvil) y regresión. |

# ECC aplicado a las siete herramientas de v10

| Recurso ECC | Aplicación |
| --- | --- |
| `planner` | Cinco tareas: lámina de menús → backend común (clave de datos, almacén cifrado, exportación, Java) → herramientas 1–4 → 5–7 → verificación. |
| `tdd-guide` | Capacidades oficiales del QR (tabla 7 de ISO/IEC 18004) y lectura con ZXing de las versiones 1, 3, 9, 18, 29 y 40 en los cuatro niveles, UTF-8 y tema invertido; AES-GCM con AAD (otro nombre, otra clave o un bit alterado → rechazo); valor p de χ² contra tablas (15 gl: 0,01 y 0,95); API de historial, lotes, QR, notas y sesiones; la clave de datos sobrevive a un reinicio con el code de acceso. |
| `security-reviewer` | Historial, notas y sesiones cifrados con una clave que solo existe con el programa desbloqueado; CSV protegido contra inyección de fórmulas; HTML de notas saneado con lista blanca (sin `style`, sin `on*`, enlaces solo http(s)/mailto); sesiones limitadas a `sessions/*.ocgsess`; muestreo por rechazo sin sesgo; JAR de ZXing verificado por SHA-1. |
| `silent-failure-hunter` | La E2E encontró: desplegables recortados por la máscara de la lámina (pasaron a un portal), el JAR de Java desaparecía con la carpeta temporal de otra prueba (se reescribe si falta), Java imprimía «?» en lugar de tildes (salida JSON escapada en ASCII), y la carpeta `codes/batch/` no estaba permitida para «abrir carpeta». |
| `verification-loop` | `native/java-verifier/build.sh` + `go vet` + `go test ./...` + `tsc` + E2E de las 7 herramientas, lámina y tour (escritorio y móvil) + regresión de VB, IAD y portada. |

# ECC aplicado a CipherLine

| Recurso ECC | Aplicación |
| --- | --- |
| `planner` | Tres tareas: motor Go (CSG, escenas, grabado, Merkle, firma, SVG/PDF) → verificadores Rust y Python → API, ventana, E2E y entrega. |
| `tdd-guide` | ‖V̂‖ = 1 y \|δ\| ≤ ε√3 en 500 trazos; δ(0) = δ(1) = 0; escenas deterministas y distintas con otro código; verificación de ida y vuelta; un trazo alterado se identifica por su ID; manifiesto alterado → firma inválida; otro código no reproduce la geometría; PDF bien formado; grabado de una imagen sintética; Rust con HMAC RFC 4231; verificación cruzada Rust y Python sobre una obra completa. |
| `rust-reviewer` | `cargo fmt`, `clippy -D warnings`, `cargo test`, `// SAFETY:` en cada `unsafe`, sin `unwrap()` fuera de las pruebas. |
| `security-reviewer` | K_D por HKDF (el código no se usa como semilla visible); clave de firma propia; ID de obra con lista blanca (sin `../`); límites de tamaño de imagen (16 px – 40 Mpx) y de trazos (20.000); la clave se borra de la memoria WASM tras verificar; el SVG cargado para verificar se analiza con DOMParser sin ejecutar nada. |
| `silent-failure-hunter` | La verificación encontró que el SVG guarda los puntos de control con 3 decimales y la geometría se generaba con precisión completa (la regeneración fallaba en 2 de cada 3 trazos): ahora los puntos canónicos son los guardados. La E2E encontró que React 16.0 ignora los eventos *pointer* (el lienzo no respondía) y el mismo fallo, latente, en el gráfico de DVC. |
| `verification-loop` | `native/build.sh` + `go vet` + `go test ./...` + `tsc` + E2E de los tres modos (escena, referencia con la imagen del usuario, verificación con un SVG alterado) y regresión de VB, IAD y las siete herramientas. |

## CipherLine v2: firma de autoría

- Clave de autor: `seed = HKDF-SHA256(código, sal, "author-ed25519")` → par Ed25519 (curva Edwards25519, equivalente birracional de Curve25519). Determinista: el mismo código siempre da la misma clave pública, así la verificación puede comprobar que «la clave de autor sale del code elegido» sin guardar el código.
- Certificado `CLA/1`: firma Ed25519 sobre `CLA/1|artID|versión|raízMerkle|nombre|contacto|declaración|fecha`. La raíz Merkle ya incluye las ediciones de trazos, por lo que editar después de firmar invalida la autoría.
- Registro local: cada entrada lleva `h_n = SHA-256("CLR/1|" ‖ h_{n-1} ‖ entrada_n)`; una sola alteración rompe la cadena desde ese punto.
