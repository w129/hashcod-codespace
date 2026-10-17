# Mini red neuronal «Hashcod Integral Net»

Una red de 9 nodos, 16 aristas y 8 regiones (las 8 caras interiores de un grafo plano, tu dibujo) que **aprende de lo que ocurre en la plataforma** y predice la probabilidad de que una sesión termine limpia. Vive dentro del backend PHP de la plataforma (no es un servicio aparte).

## Qué calcula
- Geometría: `config/neural-topology.json` (coordenadas del dibujo; 9 nodos, 16 aristas —el dibujo decía 15 pero lista 16— y 8 regiones, verificado con la fórmula de Euler V−E+F=2).
- Cada región calcula una **integral de línea (regla del trapecio)** de los valores ponderados de sus nodos a lo largo de su frontera, con cada arista pesada por la fracción del perímetro que ocupa (la integral es el valor medio sobre la frontera): `z_k = Σ ½(w_a·x_a + w_b·x_b)·(L_ab/P_k)`, `s_k = tanh(z_k)`.
- Salida: `p = sigmoide(b + Σ v_k·s_k)`. Parámetros: 9 pesos de nodo `w`, 8 pesos de región `v`, 1 sesgo `b` (18 números).
- Nodos (entradas en [0,1]): **N0** actividad del repositorio (pushes a main en 24 h) · **N1** periodo de plataforma activo · **N2** duración del periodo (10/20/30/60 días) · **N3** actividad del editor (clics + teclas, solo el número) · **N4** ejecuciones de código · **N5** cercanía del último despliegue (1 recién desplegado, decae con una constante de 60 min) · **N6** errores de consola · **N7** latencia (TTFB de la página) · **N8 «Cierre»** es la **salida** (su entrada vale 0; evita filtrar la etiqueta).

## Cómo aprende
- El navegador (`components/neural-auto-tracker.js`, cargado desde `index.php`) manda un latido cada minuto y un `bye` al cerrar la página (solo contadores + un id de sesión aleatorio).
- `bye` = sesión limpia → un paso de SGD con etiqueta 1. Si una sesión dejó de latir y el navegador la reporta en su siguiente visita (`prev`, solo si pasaron >3 min sin latidos, para no marcar otras pestañas vivas), el servidor comprueba que **la conoce y sigue abierta** y entrena con etiqueta 0 (caída). Cada sesión entrena **una sola vez** (bloqueo de fila en PostgreSQL / `flock` en archivo; probado con 8 réplicas simultáneas).
- GitHub (`.github/workflows/neural-railway-sync.yml`) avisa de pushes a `main` y PR fusionados → alimentan N0 y N5 (los despliegues tiran sesiones, y eso es justo lo que la red puede aprender).
- Gradientes analíticos (verificados contra el gradiente numérico), tasa de aprendizaje que decae con los pasos (0.6 → suelo 0.005), parámetros acotados a ±5.

## Rutas (`hashcod-neural.php`)
| Ruta | Qué hace | Protección |
|---|---|---|
| `GET /api/neural/estado` | pesos, evaluación actual y desglose de las 8 integrales | periodo de plataforma activo (como el resto de `/api`), límite de tasa |
| `POST /api/neural/sesion` | latidos / cierre | periodo activo, mismo origen (`Origin`/`Sec-Fetch-Site`), ≤4 KB, 40 pulsos/min y **10 pasos de entrenamiento por IP y hora**; el periodo (activo, días) lo toma el servidor de su cookie firmada, nunca del cuerpo |
| `POST /api/neural/webhook` | actividad de GitHub | **firmada**: HMAC-SHA256 sobre `<timestamp>.<cuerpo>` con `HASHCOD_NEURAL_WEBHOOK_SECRET`, marca de tiempo ≤10 min, id de entrega único (sin repeticiones). Sin ese secreto el endpoint está desactivado (404) |

`L8_NEURAL=off` desactiva todo. Tu propuesta usaba `/neural/...` sin autenticación; aquí va bajo `/api/neural/` y el webhook va firmado: un endpoint abierto que entrena con lo que le manden permite a cualquiera envenenar el modelo.

## Puesta en marcha (opcional, solo el webhook)
1. Elige un secreto largo y aleatorio.
2. Railway → Variables: `HASHCOD_NEURAL_WEBHOOK_SECRET=<secreto>`.
3. GitHub → Settings → Secrets → Actions: `NEURAL_WEBHOOK_SECRET=<el mismo secreto>`.
Sin esto, la red aprende igualmente de las sesiones; solo no sabrá de los despliegues (N0 y N5 valdrán 0).

## Visor
`components/neural-topology-viewer.js` define `<hashcod-neural-viewer>` (SVG, solo `textContent`, sin HTML de la API). Para mostrarlo en cualquier panel: cargar el script y añadir `<hashcod-neural-viewer></hashcod-neural-viewer>`.

**Montado en el admin (17-oct-2026, Fase 0 de `NEURAL_ROADMAP.md`):** Seguridad › Red neuronal (`center-empty-state-build/admin/NeuralView.jsx`), cargado vía `/hashcod-admin` (script añadido en `admin-dashboard.php`). Lee `GET /api/neural/estado` (pública, exenta del guard del periodo de plataforma) cada 10 s; muestra el grafo, contadores (pasos, sesiones limpias/caídas, pérdida media, predicción global) y una alerta de salud si la predicción global cae bajo 0,35 dentro de los 60 minutos de un despliegue. Probado en `tests/e2e/test_admin_dashboard_browser.js` (las tres anchuras, sin errores de consola).

## Qué se probó
`tests/security/test-neural-net.php` (71 comprobaciones; con PostgreSQL incluye 8 réplicas entrenando a la vez), `tests/e2e/test_neural_front.js` (Chromium: contadores sin contenido, cierre, 403, Do Not Track, geometría 9/16/8, datos hostiles como texto) y `php scripts/neural-sim.php [sesiones] [semilla]`.

**Simulación (mundo sintético que inventé; la red no conoce la regla):** con 100 sesiones AUC ≈ 0.66–0.68; con 1000, 0.71–0.74; con 5000, 0.72–0.76 (la arqueba (el predictor que conoce la regla exacta del simulador) tiene ≈ 0.76). Sirve para demostrar que el mecanismo de aprendizaje funciona, **no** que en tu plataforma real vaya a predecir bien: eso depende de datos reales.

## Privacidad y límites honestos
- El navegador manda solo contadores (nunca qué teclas, texto, URLs ni identificadores) y un id de sesión aleatorio; se respeta Do Not Track y el opt-out `localStorage.hashcod_neural_optout="1"`. Las sesiones del servidor caducan a las 24 h. Aun así, conviene declararlo en la política de privacidad.
- **Los datos del navegador no son de fiar** (cualquiera puede mandar pulsos falsos). Por eso la red es solo informativa y **no la lee ninguna decisión de seguridad** (la puerta de entrada no la usa; hay una prueba que lo comprueba).
- Es un modelo de 18 parámetros: capta tendencias simples (despliegues cercanos, errores, latencia), no comportamientos complejos. La etiqueta «caída» es un proxy (la sesión dejó de latir), no una medida exacta.
- Edición de escritorio: funciona igual con archivos locales; el webhook queda desactivado (sin secreto).

## HIN: redes de 3 a 13 nodos (constructor y paquete)
`hin-lib.php` construye y valida mini redes con el mismo cálculo (integrales sobre las caras interiores de un grafo plano, `tanh`, sigmoide) para cualquier tamaño, con el nombre **`HIN <mrn>mrn <Y>Ymrn`**: `mrn` = nodos (3 a 13) e `Ymrn` = capacidad de aprender y de expresar (0,1 a 2, por defecto 1): aprende = tasa de aprendizaje × `Y`; expresa = los pesos pueden llegar a ±5·`Y` (techo ±7,5). Plan y decisiones en `NEURAL_ROADMAP.md`.

- **Topología:** triangulación plana de `n` nodos construida insertando cada nodo en un triángulo interior (plana por construcción): `3n−6` aristas y `2n−5` regiones; el último nodo es la salida «Cierre» (entrada 0). Entradas: las 8 medidas de la plataforma, en orden de prioridad; las sobrantes quedan «libres» (0) hasta que un perfil las defina.
- **Construir una:** `php scripts/hin-build.php <mrn> <Y> [sesiones=1500] [semilla=1]` escribe `packages/hin/HIN-<mrn>mrn-<Y>Ymrn.hin.json` (sin firmar). Con sesiones > 0 la entrena con el mundo **sintético** de `neural-sim.php` (sesiones inventadas, no datos reales) y el paquete lo declara; con 0 queda sin entrenar.
- **Paquete = datos:** topología, esquema de entradas, pesos, capacidad declarada y entrenamiento. `hinValidate()` rechaza un paquete ajeno si el nombre no coincide con el contenido, `mrn`/`Ymrn` están fuera de rango, el grafo no cumple Euler o no puede ser plano (aristas de más), una región usa una arista inexistente, un parámetro no es finito o sale del rango de expresión, o los tamaños no cuadran. Cargarlo nunca ejecuta nada. La firma ML-DSA-87 queda para más adelante.
- **No toca producción:** la red de producción (`neural-net.php`, 9 nodos) no cambia; HIN es una librería aparte sin rutas ni interfaz. Una prueba comprueba que da el mismo resultado y el mismo paso que la red de producción con su topología.
- **Pruebas:** `php tests/security/test-hin.php` (334 comprobaciones: nombre, los 11 tamaños, Euler, paridad con la red de producción, gradiente analítico = numérico, efecto de `Y`, 17 paquetes ajenos rechazados).
- **Ejemplo incluido:** `packages/hin/HIN-6mrn-1Ymrn.hin.json`.
