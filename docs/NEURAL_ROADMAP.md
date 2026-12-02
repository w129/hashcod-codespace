# Hoja de ruta de HIN: la mini red neuronal

Solo el proyecto de las mini redes neuronales: lo planeado y todavía **no construido**. Lo ya construido está en `NEURAL_NET.md`. Última actualización: 2026-10-25.

Reglas: las secciones 1-11 de `AGENTS.md` (seguridad, arquitectura, paridad virtual↔escritorio, verificación) prevalecen; cada cambio lleva su prueba; nada se da por desplegado sin observarlo.

## 0. Mapa de continuidad (añadido 2026-10-25): los tres sistemas de "miniredes neuronales" y cómo seguir con Hashcod Craft

Esta sección existe porque hay **tres** cosas distintas en el repositorio que se llaman "mini red neuronal", y antes de tocar nada hay que saber cuál es cuál y qué tan conectadas están (hoy: nada conectadas entre sí, salvo el nombre). Es el punto de entrada para retomar el trabajo sin tener que releer todo el historial de commits.

### 0.1 Los tres sistemas

| # | Nombre | Qué es | Dónde vive | Estado |
|---|---|---|---|---|
| 1 | **HIN** (Hashcod Integral Net) | La red de producción de 9 nodos que predice si una sesión de la plataforma va a terminar limpia; y la librería genérica `hin-lib.php` para redes HIN de 3 a 13 nodos (paquetes `.hin.json`). | `hashcod-neural.php`, `hin-lib.php`, `config/neural-topology.json`, `components/neural-topology-viewer.js`, `components/neural-auto-tracker.js`, `scripts/hin-build.php`, `packages/hin/`. Documentada en `NEURAL_NET.md`; su propio plan de fases está en las secciones 1.1-1.9 de este archivo. | En producción (la red de 9 nodos), con tests (`tests/security/test-neural-net.php`, `tests/security/test-hin.php`). El visor de admin fue revertido (ver 1.2): **nunca vive en el admin mientras siga en diseño**. |
| 2 | **mrn A-01** ("Miniredes Neuronales Receptoras") | Una topología concreta (9 nodos fijos, 4 aristas de entrada, 21 de transporte, receptores `R_SUP`/`R_INF`) entrenable y exportable a ONNX desde la **Fábrica de miniredes**, para conectarse con el editor local Oblivious. | `minired-runtime/mrn_a01.py` (entrenamiento + export ONNX), `minired-runtime/engine.py` (runtime que sirve el modelo), `minired-runtime/app.py` (`POST /internal/minired/mrn-a01/entrenar`), `minired-api.php` (`POST /api/minired/entrenar-mrn-a01`, más `/api/desplegar`, `/api/predecir-rol`, `/api/minired/feedback`), `center-empty-state-build/MiniredCloud.jsx` (pestaña "00/FABRICAR" de la fábrica), `tests/test_mrn_a01.py`. Documentada en `MINIRED_CLOUD.md`. | Construido y probado (entrenamiento real en NumPy puro, validación ONNX estricta, endpoint interno + ruta pública). Es un sistema servidor con PostgreSQL (`HASHCOD_MINIRED_DATABASE_URL`), independiente de Hashcod Craft. |
| 3 | **Pestaña `mrn` de Hashcod Craft** | El grupo de la cinta de opciones (ribbon) del editor de texto, a la izquierda de Ayuda: *Start learning* (memoria temporal en RAM, texto tecleado, ≤20 000 caracteres, nunca guardada ni subida), *Intermediary process* (ventana que muestra el estado/contador de esa memoria), *Order neural network* (botón que abre WhatsApp al número de DIKTATCART con solo el conteo de caracteres/palabras, nunca el texto) y, desde el 25-oct-2026, *Export recorded neural network* (descarga un `.zip` con `metadata.json` + `minired.onnx`). | Ver inventario completo en 0.2. | **Entrena localmente desde el 25-oct-2026.** El botón de exportar entrena, en el navegador, un modelo real (bigrama de caracteres) a partir de la memoria temporal y descarga el par `.onnx`/`metadata.json` — validado contra el validador real de la Fábrica (`engine.py`). Sigue sin llamar a ningún endpoint del servidor: el entrenamiento y la descarga ocurren enteramente en el cliente. El botón de WhatsApp sigue siendo un lead comercial manual, sin cambios. |

**La relación entre los tres, hoy:** la pestaña de Hashcod Craft (#3) ahora produce, ella sola, un paquete `.onnx`/`metadata.json` en el mismo formato que la fábrica mrn A-01 (#2) consume y que el validador de ambas comparte (`minired-runtime/engine.py`) — pero nada las conecta automáticamente todavía: el usuario tendría que subir ese zip a la Fábrica a mano si quisiera usarlo ahí. HIN (#1) sigue siendo un sistema aparte (la red de salud de sesión de la plataforma). Automatizar ese puente (que "Order neural network" o un paso posterior suba el export directamente a `/api/minired/package` en vez de solo abrir WhatsApp) es el siguiente trabajo concreto, si se decide seguir por ahí.

### 0.2 Inventario completo de archivos de la pestaña `mrn` de Hashcod Craft

Hashcod Craft es el motor WordCraft (Rust/egui, compilado a WebAssembly) parcheado para añadir esta pestaña. El árbol fuente del motor **no vive en este repositorio** (se compila aparte y el resultado se trae como parche + binarios ya compilados); lo que sí vive aquí es todo lo necesario para reconstruir y mantener el parche:

- **El parche en sí:** `wordcraft-build/patches/hashcod-ui.patch` — diff unificado contra el motor, incluye:
  - `crates/ui-egui/src/mrn.rs`: struct `Mrn` (buffer de texto, flag `learning`, contador de caracteres, `export_text()` para dar una copia de solo lectura al exportador), `tab()` (dibuja los cuatro botones grandes), `show()` (la ventana "Intermediary process"), `order_url()` (arma el mensaje de WhatsApp con el conteo, nunca el texto), `export()` (entrena y entrega el zip al servicio de descarga del host), `paint_icon()` (dibuja los 4 iconos desde los `.rgba` empaquetados).
  - `crates/ui-egui/src/mrn_export.rs` (nuevo, 25-oct-2026): entrena un modelo de transición de caracteres (bigrama, con suavizado de Laplace) a partir de la memoria grabada; construye a mano (sin crates de ONNX/ZIP, igual que `minired-runtime/mrn_a01.py`) un grafo ONNX de un `Gemm`+`Softmax` y un `metadata.json` con el mismo esquema (`skills_map`/`roles_map`/`output_type`) que usa `minired-runtime/engine.py`; empaqueta ambos en un `.zip` (formato STORED, sin dependencias). Incluye una prueba (`cargo test`, variable `HASHCOD_MINIRED_RUNTIME_DIR` apuntando a este repo) que valida el export contra el propio `engine.py` de la Fábrica (`onnx.checker.check_model`, `validate_metadata`, `_validate_graph`, inferencia real con `onnxruntime`).
  - Cambios en `crates/ui-egui/src/lib.rs`: registro de la pestaña `"mrn"` en la lista de pestañas de la cinta (`["File", "Home", ..., "mrn", "Help"]`), el texto de ayuda/tooltip en español, los comandos `ui.mrnLearning` / `ui.mrnBox` / `ui.mrnOrder` / `ui.mrnExport` que el JS del host puede invocar, y el campo `app.mrn: mrn::Mrn` en el estado de la app. Cambios en `crates/ui-egui/src/icons.rs` para el icono `mrn_export`.
- **Los iconos:** `wordcraft-build/patches/mrn-icons/{start-learning,intermediary-process,whatsapp,export}.svg` (fuente vectorial) rasterizados a `wordcraft-build/patches/hashcod-mrn-{learn,box,wa,export}.rgba` (lo que el parche empaqueta con `include_bytes!`).
- **El build:** `wordcraft-build/build.sh` aplica el parche sobre el motor y compila a `wordcraft-build/dist/` (wasm + JS + CSS, motor `rel0713`), que es lo que de verdad se sirve.
- **El embebido en la plataforma:** `center-empty-state-build/WordcraftTool.jsx` (abre el iframe sandbox desde el Toolbook, slot 3-2 — ver `sandbox="allow-popups-to-escape-sandbox ... allow-downloads ..."`, necesario tanto para el botón de WhatsApp (COOP de `api.whatsapp.com`) como para la descarga del export), `center-empty-state-build/WordcraftIcon.jsx` (el icono de la herramienta), `craft-api.php` (guarda/recupera los `.docx` del editor — **no tiene nada de mrn**, es solo persistencia de documentos).
- **La prueba end-to-end:** `tests/e2e/test_mrn_browser.js` — abre la pestaña, confirma que con *Start learning* apagado no se guarda nada, lo enciende, escribe, confirma el contador, abre el botón de WhatsApp y confirma que el mensaje solo lleva el conteo (nunca el texto tecleado) y va al número correcto (`/18294721257`). La descarga del export se verificó de forma ad hoc (Playwright, clic real sobre el canvas, zip descargado y validado contra `engine.py`) pero esa prueba todavía no está en el repositorio como suite permanente — pendiente de añadir si se sigue desarrollando esta vía.
- **Documentación relacionada:** `WEB_DESKTOP_PARITY.md` (paridad virtual↔escritorio — confirmar que sigue mencionando esta pestaña al tocarla), este archivo (`NEURAL_ROADMAP.md` §1.1).

### 0.3 Qué falta para seguir (concreto, en orden)

1. **Decidir con el propietario** si "Order neural network" (o un paso nuevo) debe subir el export directamente a la Fábrica (`POST /api/minired/package`, ya validado contra el mismo esquema) en vez de solo abrir WhatsApp, o si el export descargado queda como una entrega manual (el usuario lo adjunta él mismo) hasta después del lanzamiento del 16-dic-2026. Esto **no está decidido en el repositorio tal como está**.
2. Si se sube directamente a la Fábrica: eso es un cambio de privacidad declarado (la memoria dejaría de ser "nunca sale del navegador" para ese flujo) que necesita su propia decisión explícita y su propio aviso en política de privacidad, no solo un cambio de código — igual que ya se señalaba aquí antes del 25-oct-2026 para el escenario equivalente.
3. El modelo exportado hoy es deliberadamente modesto (bigrama de caracteres): no predice roles ni skills reales, solo demuestra que el mecanismo de entrenar-en-el-navegador-y-exportar-ONNX-compatible funciona de punta a punta. Un modelo más útil (p. ej. ligado a los perfiles de HIN, o a las skills reales de la Fábrica) es un diseño aparte, no construido.
4. Mantener la regla de `AGENTS.md` §11 (paridad virtual↔escritorio): cualquier cambio a la pestaña de Hashcod Craft tiene que seguir funcionando igual en el motor que empaqueta `local-app/desktop`.

## Mini red neuronal HIN (Hashcod Integral Net)

### 1.1 Estado actual (verificado el 2026-10-17)
- 9 nodos (N0–N8), 16 aristas, 8 regiones; `p = σ(b + Σ v_k·tanh(z_k))`, con `z_k` la integral de línea (trapecio) de `w·x` sobre el borde de la cara. Equivale a `z = C·(w ⊙ x)` con `C` (8×9) fija y dispersa que sale de la geometría.
- 18 parámetros, **17 útiles**: `N8` entra siempre con 0, su peso nunca recibe gradiente.
- Aprende en línea de las sesiones de la plataforma (global, una sola red). `test-neural-net.php`: 69 comprobaciones OK (71 con PostgreSQL).
- **Pestaña `mrn` del editor de texto (Hashcod Craft)**, ya existente (`wordcraft-build/patches`, `crates/ui-egui/src/mrn.rs`; documentada en `WEB_DESKTOP_PARITY.md` y en la §0 de este archivo): grupos *Start learning*, *Intermediary process*, *Order* (WhatsApp) y, desde el 25-oct-2026, *Export* (entrena un modelo local y descarga `.onnx`+`metadata.json`). Su memoria sigue siendo solo RAM (texto tecleado, ≤ 20 000 caracteres, nunca guardada ni subida); el entrenamiento del export también ocurre enteramente en el navegador. Sigue **sin estar conectada a esta red HIN** (es un modelo propio, de topología distinta). Es el sitio natural donde el usuario vería y manejaría su propia red.
- Sin datos reales comprobados, sin pantalla de administración (el visor `<hashcod-neural-viewer>` existe pero no está montado) y el webhook de GitHub solo funciona si `HASHCOD_NEURAL_WEBHOOK_SECRET` está en Railway.

### 1.2 Fase 0 · Ver la red (primero)

**Solo planeación, nada construido (decidido el 18-oct-2026):** esta fase se ideó, se llegó a montar un prototipo en el admin (`Seguridad › Red neuronal`, commits `ffe75c93`/`7f9f683d`/`2682a630`) y el propietario pidió revertirlo (`fb79b0e7`/`246f1d03`/`aa250abf`) — **nunca debe vivir en el admin mientras esto siga en fase de diseño**; ahí solo se planea, no se desarrolla. Construir de verdad requiere una decisión explícita de pasar a desarrollo.

**Decisiones de diseño ya tomadas (18-oct-2026), pendientes de construir cuando se autorice:**
- ~~Grafo SVG de las 8 regiones (`<hashcod-neural-viewer>`)~~ **descartado**: no se necesita visualización de grafo. En su lugar, la red se presenta como una **tarjeta** (ver abajo).
- **Formato tarjeta "inspector"**: tarjeta de tamaño fijo ~630×700px, fondo blanco, bordes redondeados (radius 6), sombra suave, texto monoespaciado, con tres líneas de color (nombre de la red en un color, lista/resumen de nodos en otro, tamaño/parámetros en gris) — inspirada en el estilo de las tarjetas de inspector de elementos del navegador (tag/classes/size con colores distintos), pero con datos de la red en vez de datos de un elemento DOM.
- **JSON propio de la tarjeta** (la red representada como datos, no solo descrita): estructura general —
  ```json
  {
    "version": "1.0",
    "brand": "hashcod",
    "cards": [{
      "id": "hin-produccion",
      "type": "neural-net-inspector",
      "icon": "neural-net",
      "network": { "name": "HIN 9mrn 1Ymrn", "nodes": ["N0 (Repo)", "..."], "regions": ["I1_Superior_Izq", "..."] },
      "size": { "steps": 0, "params": 9, "unit": "pasos" },
      "style": { "nameColor": "#881280", "nodeColor": "#1A1AA6", "sizeColor": "#5F6368", "background": "#FFFFFF", "radius": 6, "shadow": "0 2px 8px rgba(0,0,0,0.2)" }
    }]
  }
  ```
  Implementación de referencia (revertida, pero conservada como ejemplo de código ya probado): función `neuralInspectorCard()` + componente `InspectorCard`, ambos en el commit `2682a630` (consultar el diff en git history, no en el árbol actual).
- Alerta de salud si la probabilidad de sesión limpia cae bajo un umbral tras un despliegue: sigue siendo buena idea, pendiente de construir junto con la tarjeta.
- Ruta de estado para el admin que no dependa del periodo de plataforma (`/api/neural/estado` eximida del guard, ver `router.php`): este punto **sí seguía siendo un bug real e independiente del admin** (la ruta estaba más restringida de lo que debía para cualquier lector sin periodo de plataforma activo), pero se revirtió junto con todo lo demás porque el pedido fue revertir el conjunto completo. Si se retoma el desarrollo, re-aplicar esa exención es trivial (un `in_array` en `router.php`) y sigue siendo correcta.
- Dónde debe vivir la tarjeta cuando se construya: **a decidir** — el propietario dijo explícitamente "nunca en el admin"; posibles lugares reales: la pestaña `mrn` de Hashcod Craft (ya existe y es "el sitio natural donde el usuario vería y manejaría su propia red", ver 1.1), o un panel nuevo fuera del admin. Confirmar antes de construir.

### 1.3 Fase 1 · Una red por usuario (mismo grafo, otro propósito)
- Un estado por cuenta (17 pesos útiles) guardado con el id de cuenta. El modelo global es el **punto de partida** de cada persona; después aprende solo de ella. Con pocas sesiones la interfaz debe decir «aún aprendiendo».
- **Enfoque** elegido por el usuario (Programación, Escritura y documentos, Diseño, Datos y diagramas, Estudio, Negocios, Investigación, Otro). `N0` = qué parte de su actividad real cae en las herramientas de su enfoque (un nodo guarda un número en [0,1], no una categoría). El enfoque también decide qué miden los demás nodos: un **perfil** = esquema de entradas (qué mide cada nodo y cómo se normaliza) en un archivo pequeño.
- Qué predice: «¿esta sesión será productiva en tu enfoque?» (sesión limpia + actividad real en sus herramientas). Panel personal «Tu red».
- Privacidad obligatoria: solo contadores (nunca teclas, textos ni contenido de archivos), actualizar la política de privacidad, consentimiento y «borrar mi red». La red solo informa a la persona: nunca decide acceso ni seguridad.
- Pruebas: dos cuentas no se mezclan; borrar elimina el estado; cuenta nueva arranca del modelo global.
- **Decisión pendiente:** ¿9 o 10 nodos? El dibujo actual tiene 9 (N0–N8); un décimo obliga a redibujar el grafo y recalcular caras. Recomendación: mantener 9 (N8 sigue siendo la salida). **Decisión pendiente:** lista final de enfoques y qué mide cada nodo (si no se indica, se usan los 8 anteriores con esquemas razonables).

### 1.4 Fase 2 · Matemática (ideas de libros)
1. **Cálculo exterior discreto / Hodge:** nodos = 0-formas, aristas = 1-formas, caras = 2-formas; operadores de borde ∂₁ (9×16) y ∂₂ (8×16) con ∂₁∂₂ = 0. Poner **flujos en las aristas** (transiciones entre acciones) y usar el teorema de Stokes discreto: la circulación alrededor de cada cara es el rotacional. Descomposición de Hodge: gradiente / rotacional / armónica. Las 8 caras son una base del espacio de ciclos (E−V+1 = 8).
2. **Redes topológicas** (complejos simpliciales y celulares): paso de mensajes entre nodos, aristas y caras.
3. **Funciones aprendibles en las aristas (estilo KAN)** en lugar de la regla del trapecio fija.
4. **Leyes de Kirchhoff** como restricción de conservación en embudos del negocio (registro → entrada → Pro).
5. **Estadística honesta:** calibración, incertidumbre (Laplace o predicción conforme), optimizador con curvatura (gradiente natural), información de Fisher para saber qué nodos importan, regularización.
6. Entrenar **fuera de línea con datos reales** y publicar pesos versionados, en vez de aprender solo en vivo.
7. Limpiar el parámetro muerto de `N8`.

### 1.5 Fase 3 · Paquete digital `.hcnet`
- **Formato:** archivo firmado con ML-DSA-87 (como el acceso de administrador) con topología, esquema de entradas, pesos opcionales, versión, autor y licencia. Se verifica la firma antes de cargar. Es **solo datos**: el motor es fijo, un paquete no ejecuta código.
- **Especificación abierta** con **vectores de prueba** (entradas fijas → salidas esperadas) para que todas las implementaciones coincidan.
- **Implementaciones intercambiables sin dependencias:** PHP (la actual), JavaScript/WASM (navegador y escritorio de Windows), Python (investigación).
- Validación estricta al cargar: tamaño máximo (13 nodos), topología plana, comprobación de Euler.

### 1.6 Fase 4 · Constructor visual de redes con `n` nodos
- En el admin y luego para usuarios: dibujar un grafo plano (o generarlo), detectar caras, comprobar V−E+F = 2, asignar nodos a variables y exportar `.hcnet`.
- Cuentas de tamaño: con `n` nodos un grafo plano triangulado tiene `3n−6` aristas y `2n−5` caras interiores; los parámetros útiles son `n + F + 1` (menos las entradas que no se usen).
- Honestidad: ninguna ficha promete capacidad de predicción; más nodos no es mejor sin datos.

### 1.7 Fase 5 · Biblioteca y marketplace
1. **Biblioteca propia:** plantillas oficiales publicadas por Hashcod (por perfil), gratis o incluidas en Pro.
2. **Marketplace cerrado:** vendedores aprobados por el administrador y cobro verificado automáticamente.
3. **Marketplace abierto:** solo si lo anterior funciona y lo legal está resuelto.
- Requisitos que no son de la red: cobro automático y pagos a vendedores con proveedor de pagos, impuestos y términos para vendedores, propiedad intelectual, moderación de fichas y reseñas, soporte y reembolsos.
- Paquetes de terceros: solo datos, tamaño acotado, firmados y revisados; sin datos privados dentro.

### 1.8 Nombre y nomenclatura: HIN
La mini red neuronal se llama **HIN** (Hashcod Integral Net). El nombre completo de cada red lleva sus cualidades, p. ej. `HIN 2mrn 0.9Ymrn`.

- **Cualidades confirmadas por el propietario (17-oct-2026):** `mrn` va de **1 a 10** y es **cuántos nodos tiene la red** (el 17-oct-2026 el rango pasó a **3 a 13**, ver abajo); `Ymrn` va de **0,1 a 2** y es **la velocidad de movimiento de las neuronas**.
- **Formato elegido por el propietario (17-oct-2026): `HIN <mrn>mrn <Y>Ymrn`**, p. ej. `HIN 2mrn 0.9Ymrn` (sin el token `N`: los nodos ya van en `mrn`). Forma para archivos y rutas, sin espacios: `HIN-2mrn-0.9Ymrn`. Perfil, versión, aristas y caras **no** van en el nombre: están en los metadatos firmados del paquete (aristas y caras se calculan del grafo).
- La red actual tiene 9 nodos: `HIN 9mrn 1Ymrn` si se toma como `1Ymrn` la velocidad base actual (tasa de aprendizaje inicial 0,6).
- **Rango definitivo de `mrn`: 3 a 13 nodos** (decidido el 17-oct-2026). Razón: la red calcula integrales sobre las **caras** del grafo y una cara necesita un ciclo de al menos 3 nodos; con 1 o 2 no habría regiones. Con `n` nodos un grafo plano triangulado tiene `3n−6` aristas y `2n−5` caras interiores: n=3 → 1 cara, n=9 → 13, n=13 → 21 caras. La red actual (9 nodos, 8 caras) cabe.
- **Tamaño máximo:** como mucho `n + F + 1` parámetros: 13 nodos → 13 + 21 + 1 = 35 (menos las entradas que no se usen). El máximo de la red es 13 nodos; **el constructor de 1.6 queda limitado a 13** (antes se había propuesto 64).
- **Velocidad (`Ymrn`, 0,1 a 2):** autorizado el 17-oct-2026 como **multiplicador de la tasa de aprendizaje** (0,1× a 2× la base); ver las decisiones autorizadas en 1.9.
- Solo cualidades **de diseño y verificables** van en el nombre: nodos (`mrn`) y velocidad (`Ymrn`). Un número de **calidad** (p. ej. acierto o AUC) **no** va en el nombre: es una afirmación que cambia con los datos y vendería una promesa. Va en los metadatos firmados del `.hcnet` con cómo se midió (conjunto de prueba, tamaño, fecha).
- El nombre se **deriva** del contenido del paquete y se valida al cargarlo (si el nombre dice 10mrn pero el grafo tiene otro número de nodos, se rechaza).

### 1.9 Cómo mejorar `Ymrn` (velocidad)
Medido el 2026-10-17 en el mundo sintético de `scripts/neural-sim.php` (1500 sesiones, 5 semillas; pérdida de prueba, menor = mejor; base «clase mayoritaria» ≈ 0,63; la arqueba (el predictor que conoce la regla exacta del simulador) tiene AUC ≈ 0,76). `Y` = multiplicador de la tasa de aprendizaje:

| regla | Y=0,1 | Y=0,5 | Y=1 | Y=1,5 | Y=2 |
|---|---|---|---|---|---|
| SGD (la actual) | 0,618 | 0,578 | 0,550 | 0,544 | 0,542 |
| SGD con momento | 0,597 | 0,558 | 0,561 | 0,568 | 0,574 |
| Adam | 0,596 | 0,553 | 0,561 | 0,570 | 0,580 |

Lectura honesta: con SGD, subir `Y` ayuda hasta ≈ 1–2 y luego se aplana; con momento o Adam el mejor valor es ≈ 0,5 y empeoran al subir (inestables). Las diferencias son pequeñas, con pocas semillas y en un mundo inventado: orientan, no demuestran nada sobre datos reales. El script del experimento no está en el repositorio.

Ideas, de la más simple a la más ambiciosa:
1. **Definir `Y` como multiplicador de la tasa** (`lr_efectiva = Y × lr_base(pasos)`), con `Y = 1` igual a hoy. Acotado a 0,1–2 en el servidor, nunca desde el navegador.
2. **Mostrar la «velocidad efectiva»** (cuánto se mueven los pesos por paso, `‖Δw‖`) y usarla para animar el visor: la velocidad que se ve es la real.
3. **Momento con fricción** (cada neurona como una partícula con velocidad; `Y` escala la fuerza): encaja con «velocidad de movimiento de las neuronas». Con pocas sesiones converge más rápido; su rango estable de `Y` es menor, así que habría que normalizar `Y` por regla.
4. **`Y` automático:** subir si la pérdida baja de forma sostenida y bajar si oscila; el valor actual se muestra en el nombre.
5. **Velocidad por región** (`Y_k`) o normalización por parámetro (tipo Adam).
6. **Seguridad:** más velocidad = más fácil envenenar la red con datos falsos. Mantener los límites actuales (10 pasos de entrenamiento por IP y hora, pesos acotados a ±5) y limitar `Y` en redes con pocas sesiones.
7. **Cota de estabilidad:** como las entradas están en [0,1] y los pesos acotados, se puede calcular una tasa máxima segura y usarla como techo.

Recomendación: empezar con 1 y 2 (simple, verificable, sin cambiar el comportamiento actual); dejar 3 y 4 para después, con pruebas en simulación y con datos reales.

#### Decisiones autorizadas por el propietario (2026-10-17)
1. **Rango de `Ymrn`: 0,1 a 2**, con **1 por defecto** (el comportamiento actual de la red).
2. **Bandas** (así se presentan al usuario): **0,1 a 0,5 «lento y estable»**, **1 a 1,5 «rápido»**, valores cercanos a 2 **«agresivo»**.
3. **`Y` = multiplicador de la tasa de aprendizaje** (`lr_efectiva = Y × lr_base(pasos)`), acotado en el servidor. *Ampliado por la aclaración del propietario del 17-oct-2026 (abajo): `Ymrn` mide la capacidad de aprender **y de expresar**.*
4. **Orden de trabajo:** empezar con las ideas 1 y 2 de esta sección (multiplicador acotado y «velocidad efectiva» mostrada y animada en el visor); dejar momento con fricción, `Y` automático, velocidad por región y cota de estabilidad para después, con pruebas en simulación y con datos reales.
5. Se mantiene el rango de nodos `mrn` de 3 a 13 y el formato `HIN <mrn>mrn <Y>Ymrn`.

Nota: la lectura de «esta estrategia y esta» se tomó como las recomendaciones sobre `Ymrn` (rango y bandas, y el orden de trabajo 1-2). Si «esta» era otra cosa, corregir aquí.

#### Aclaración del propietario: qué mide `Ymrn` (2026-10-17)
`Ymrn` mide **la capacidad que tiene la mini red neuronal para aprender y para expresar**. Son dos cosas, así que hay que darle a «expresar» un significado matemático propio:

- **Aprender** = rapidez con que cambian los pesos: multiplicador de la tasa de aprendizaje (`lr × Y`).
- **Expresar** = cuán extrema puede ser la red al responder: el **rango permitido de los pesos** (hoy ±5; propuesta ±5·Y) y con él lo cerca de 0 o de 1 que puede llegar su probabilidad.
- **Por qué no una «ganancia» en la activación** (`tanh(Y·z)`): en esta arquitectura `z` es lineal en las entradas, así que `tanh(Y·z) = tanh(z(Y·x))`: es equivalente a escalar las entradas y acaba comportándose como un segundo multiplicador de velocidad, no como expresión. Medido: da prácticamente lo mismo que subir la tasa.

Medido el 2026-10-17 (mundo sintético de `neural-sim.php`, 1500 sesiones, 8 semillas; pérdida / AUC; base ≈ 0,63; arqueba AUC ≈ 0,76):

| variante | Y=0,1 | Y=0,25 | Y=0,5 | Y=1 | Y=1,5 | Y=2 |
|---|---|---|---|---|---|---|
| A · solo aprende (`lr×Y`) | 0,622 / 0,708 | 0,605 / 0,723 | 0,582 / 0,740 | 0,557 / 0,760 | 0,556 / 0,758 | 0,558 / 0,756 |
| D · aprende + rango ±5·Y | 0,630 / 0,687 | 0,605 / 0,723 | 0,582 / 0,740 | 0,557 / 0,760 | 0,556 / 0,758 | 0,558 / 0,756 |
| E · solo rango ±5·Y | 0,630 / 0,711 | 0,584 / 0,737 | 0,557 / 0,759 | 0,557 / 0,760 | 0,557 / 0,760 | 0,557 / 0,760 |

Lectura: el rango de expresión solo limita cuando `Y` es bajo (con `Y ≤ 0,25` los pesos topados en ±1,25 o menos ya no alcanzan la regla que se debe aprender); desde `Y = 0,5` el tope deja de actuar y no hay mejora al subirlo, porque este mundo inventado no necesita pesos mayores. Con `Y` alto «expresar» no añade nada medible aquí, y a la vez un rango mayor permite probabilidades más extremas (más seguridad en la respuesta, pero también más facilidad para el envenenamiento y la sobreconfianza). Son datos inventados con pocas semillas: orientan, no prueban nada sobre datos reales.

**Propuesta de implementación (pendiente del OK del propietario):** un solo control `Y` que mueve dos cosas acopladas: `lr_efectiva = Y × lr_base(pasos)` y `rango_pesos = ±5·Y`, con un techo de seguridad para el rango cuando `Y > 1` (p. ej. no pasar de ±7,5) hasta tener datos reales. La «capacidad total» que se enseña al usuario sería la combinación de las dos (aprende / expresa), no un solo número oculto.

#### Estado (2026-10-17): el constructor básico ya existe
Autorizado por el propietario el diseño de `Ymrn` (aprende + expresa). Construido: `hin-lib.php` (nombre, topología de 3 a 13 nodos, matemática, `Y`, paquete y validación), `scripts/hin-build.php`, `tests/security/test-hin.php` y el paquete de ejemplo `packages/hin/HIN-6mrn-1Ymrn.hin.json` (documentado en `NEURAL_NET.md`). Sin firma ML-DSA-87, sin interfaz y sin cargarlo en la plataforma todavía. Siguiente: Fase 0 (visor en el admin) y que el visor dibuje cualquier paquete HIN.

## Fecha de lanzamiento anunciada: 16 de diciembre de 2026
El propietario anunció en las redes de la plataforma que la **venta de mini redes neuronales estará disponible el 16-dic-2026** (60 días desde el 17-oct-2026). Es un compromiso público: lo que se prometa en los anuncios debe estar construido y probado para esa fecha, o el alcance se recorta, no la honestidad.

### Alcance mínimo para vender ese día (propuesta, pendiente de OK)
Lo imprescindible, en orden:
1. **Catálogo corto y real:** 2-3 productos definidos (red vacía de muestra gratuita, plantilla con perfil y guía, paquete). Decidir contenido y precios con una preventa pequeña (ver «Precios» más abajo).
2. **Entrega del archivo:** el comprador recibe su `.hin.json` válido (`hinValidate`) tras el pago, y puede comprobarlo.
3. **Cobro:** la vía manual (WhatsApp + confirmación del administrador + código/entrega) sirve para las primeras ventas con volumen bajo; el cobro automático con webhook firmado queda como siguiente paso, no como requisito del día 1 si se asume el trabajo manual.
4. **Ficha honesta:** qué mide, cómo se entrena y límites; sin promesas de predicción ni de mejora de resultados.
5. **Términos y privacidad** para compradores (qué se vende, licencia de uso, reembolsos, qué datos se usan).
6. **Algo que ver y usar:** el visor de la red (Fase 0) y, mejor, el entrenamiento con los datos del propio comprador, que es donde está el valor.
7. **Firma ML-DSA-87** del paquete si se quiere que sea verificable (puede esperar si no hay tiempo).

### Calendario de referencia (hacia atrás desde el 16-dic)
- **hasta 31-oct:** Fase 0 (visor en el admin) y visor de paquetes HIN; decidir catálogo y perfiles.
- **noviembre, 1.ª quincena:** entrenamiento con datos propios del usuario (red por usuario, con consentimiento y borrado); perfiles de entradas.
- **noviembre, 2.ª quincena:** entrega de archivos y vista del comprador; términos y privacidad; preventa con 5-10 personas para fijar precios.
- **1-12 dic:** pruebas de punta a punta, ficha y textos, revisión de seguridad, ensayo de compra completa con una cuenta de prueba.
- **13-15 dic:** congelar alcance, desplegar, comprobar en producción.
- **16 dic:** apertura de ventas. Si algo crítico no está listo, **abrir con alcance reducido y decirlo**.

### Precios (hipótesis, sin datos de mercado)
Red vacía suelta 0-5 US$ (regalo para atraer); plantilla con propósito 5-15 US$; paquete 20-35 US$ (aquí cabe 34 US$); o incluido en Pro. Medir con preventa antes de fijar.

## Afiliado de Railway (fuera del proyecto HIN, pero decidido en esta conversación)

Investigado el 17-oct-2026: Netflix, Postman, Claude y ChatGPT **no tienen** programa de afiliados o referidos abierto hoy que permita comisión por traer clientes; ninguno ofrece una forma de verificar desde un tercero si alguien está suscrito. Se descartó cualquier mecanismo donde el usuario escriba su contraseña de otro servicio dentro de Hashcod (va contra AGENTS.md §4 y los términos de esos servicios): ni cuentas compartidas ni un "navegador integrado" que capture su sesión de inicio.

**Railway sí tiene programa abierto, sin aprobación:** 15 % de comisión sobre lo que gaste el referido en sus primeros 12 meses; el referido recibe US$20 en créditos al registrarse. Sin webhook ni API pública para confirmar automáticamente un registro (comprobado); el panel de afiliados ("Earnings") es la única fuente.

**Implementado:** botón "Railway" (icono oficial de la marca, simpleicons.org) junto al precio en la ventana de pago (`EntryCheckout.jsx`), enlazando a `https://railway.com?referralCode=SvfQ6F` en pestaña nueva. No cambia el precio ni la cuenta; no hay beneficio automático en Hashcod todavía (Railway no lo permite). Probado: `tests/e2e/test_platform_period_browser.js` (enlace, `target=_blank`, `rel=noopener`, el total sigue en US$20 en las tres anchuras).

**Retirado el 2-dic-2026** (al quedar RaaS como único plan, sin descuentos de socios; los enlaces siguen). **Implementado (17-oct-2026, mismo día; subido a 15 % ese mismo día):** 15 % de descuento (US$20 → US$17 mensual, US$192 → US$163,20 anual) si el visitante marca «Ya me suscribí a Railway con este enlace». El descuento es solo una SOLICITUD: se escribe en el mensaje de WhatsApp («Descuento Railway (15%): solicitado, pendiente de verificar en el panel de referidos») y el precio de lista («Hashcod Pro») se mantiene sin descontar en el desglose, solo el total. En Negocio › Suscripciones › Pagos, al pegar el pedido el administrador ve un aviso para comprobarlo en su panel de Railway (Earnings) antes de confirmar el pago y emitir el código; no hay verificación automática. Probado: `tests/test_checkout_order.mjs` (cálculo del descuento, mensaje, detección) y `tests/e2e/test_platform_period_browser.js` (casilla, precio tachado, desglose, mensaje, desmarcar).

**Nota económica (sin construir nada sobre esto, solo para que lo tengas presente):** la comisión de Railway es el 15 % de lo que el referido gaste en Railway durante sus primeros 12 meses, y Hashcod no sabe cuánto es eso hasta que lo ves en tu panel. Un descuento del 15 % sobre el precio de Hashcod Pro (US$3/mes en el plan mensual) puede superar esa comisión si el referido gasta poco en Railway (por ejemplo, con el plan gratuito). Conviene revisarlo con datos reales antes de anunciarlo en campaña grande.
