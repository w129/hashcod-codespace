# Buscar solicitudes (admin) — búsqueda local con RAG extractivo

**Dónde:** panel de administrador › Negocio › **Buscar solicitudes** (`/hashcod-admin#buscar`).
**Qué busca:** Solicitudes de IA, solicitudes de constancia, denuncias y documentos subidos, en una sola pregunta.
**Costo:** cero servicios externos. Todo corre en el servidor de la plataforma; ningún texto sale de él.

## Cómo responde

| Etapa | Qué hace | Matemática |
|---|---|---|
| Palabras | Coincidencia exacta: correos, números, nombres de archivo | BM25 (k1 = 1,2; b = 0,75) sobre palabras sin acentos y con raíz española ligera |
| Significado | Lo mismo dicho con otras palabras | Coseno entre vectores de `multilingual-e5-small` (384 dimensiones) |
| Fusión | Une las dos listas sin mezclar escalas | RRF: Σ 1 / (60 + posición) |
| Relaciones | Llega a solicitudes que no contienen las palabras pero son de la misma cuenta, archivo, servidor o contacto | Búsqueda primero-el-mejor ordenada por **f(n) = g(n) + h(n)** (A\*), con conjunto cerrado y mejor g; **profundización iterativa** (0, 1, 2 saltos) que se detiene cuando seguir ya no cambia la respuesta |
| Lectura completa | Un modelo lee la pregunta junto a cada candidata directa y decide su orden | Cross-encoder `bge-reranker-v2-m3` (int8) |
| Ciclo de vida | Cuántos pasos le faltan a cada solicitud para resolverse; marca las que llevan 7 días o más | **BFS** sobre el grafo de estados de cada tipo |

En A\*: `g` es el costo del camino de relaciones recorrido (misma cuenta o archivo 0,09; mismo servidor o contacto 0,14; más caro
cuanto más solicitudes comparten el dato; un dato compartido por más de 40 no relaciona nada) más 0,08 por cada puesto que tenía el
punto de partida en la fusión. `h` es 0,6 × (1 − relevancia de esa solicitud para la pregunta).

**No hay modelo generativo.** Cada resultado es el pasaje original de la solicitud con las palabras encontradas marcadas, y la razón
por la que aparece (palabras, similitud, camino de relaciones y saltos, lectura). Nada se inventa; si nada coincide, no se devuelve nada.
El texto de las solicitudes lo escriben usuarios y agentes externos: se trata como dato y la página lo pinta como texto, nunca como HTML.

## Responder con IA: recuperador + modelo de lenguaje

Botón **Responder con IA** (`POST /api/admin/search-answer`, `admin-search-answer-lib.php`). La cadena:

1. **Consulta** — la pregunta del administrador.
2. **Recuperación** — la búsqueda de arriba trae las solicitudes que responden.
3. **Palabras relacionadas** (antes del prompt) — los términos que esas solicitudes usan alrededor de la pregunta:
   `puntuación(w) = idf(w) · Σ peso(d) · tf(w, d) / |d|` sobre las 6 mejores, con `peso(d) = 1 / (1 + puesto)`; si el modelo de
   embeddings está cargado, se promedia con la cercanía de significado entre la palabra y la pregunta. No entran las palabras de la
   propia pregunta, ni correos, números o direcciones. Se muestran como botones (un toque las añade a la búsqueda), amplían la
   recuperación con una segunda pasada y entran en el prompt.
4. **Prompt** — pregunta + palabras relacionadas + hasta 6 fragmentos numerados.
5. **Generación** — el modelo responde solo con esos fragmentos y cita cada dato como `[n]`.

**El modelo es local.** No necesita OpenRouter, ni clave, ni cuenta; nada sale del servidor.

| | |
|---|---|
| Modelo | [LiquidAI/LFM2-1.2B-RAG](https://huggingface.co/LiquidAI/LFM2-1.2B-RAG-GGUF), GGUF Q4 (731 MB en disco), entrenado para responder a partir de documentos dados |
| Motor | [llama.cpp](https://github.com/ggml-org/llama.cpp) a través de [llama-cpp-python](https://github.com/abetlen/llama-cpp-python), solo CPU |
| Memoria | ≈ 800 MB **solo mientras escribe** (un proceso por respuesta; al terminar se devuelve toda) |
| Tiempo | 4–6 s por respuesta con 4 hilos |
| Licencia del modelo | LFM Open License v1.0 (no es Apache/MIT): permite uso comercial gratuito por debajo de un umbral de ingresos anuales — 10 millones de USD según Liquid AI; conviene leer el texto de la licencia en la ficha del modelo |

Cómo se llegó a MB (medido en esta máquina, mismas preguntas):

| Modelo | Memoria al escribir | Tiempo | Calidad |
|---|---|---|---|
| Phi-4-mini (3,8B) con archivo mapeado | 5,2 GB | ~10 s | buena |
| LFM2-1.2B-RAG con archivo mapeado | 1,45 GB | ~5 s | aceptable |
| **LFM2-1.2B-RAG leído en memoria (`use_mmap=False`)** | **0,8 GB** | ~5 s | aceptable |
| Qwen2.5-1.5B | 2,1 GB | ~4 s | mala |
| LFM2-350M (229 MB) | — | ~2 s | mala: copia fragmentos |

Mapear el archivo dejaba residente una segunda copia de los pesos; leerlo una vez la evita. Un modelo de 229 MB existe, pero no
responde bien, así que no se usa.

**Verificador.** Un modelo pequeño se equivoca, así que el servidor comprueba cada frase que escribe contra el fragmento que cita
(`adminSearchVerify`): al menos el 75 % de sus palabras debe estar en ese fragmento, todo identificador (correo, servidor, número)
debe aparecer literalmente en él, y una frase de una o dos palabras («Aprobado.») no cuenta como respuesta. Lo que no pasa se
elimina y la página dice cuántas frases se quitaron; si no queda nada, la respuesta es «Las solicitudes encontradas no lo dicen.».
En 10 preguntas de prueba con el modelo real: 5 respuestas correctas con cita, 5 «no lo dicen» (4 de ellas tenían respuesta en las
solicitudes) y ninguna invención mostrada; el verificador quitó la única invención («la contraseña es…»). Es decir: prudente,
no brillante. Las solicitudes encontradas siguen debajo, y son la fuente.

Otras salvaguardas:

- Escribir tarda segundos, así que lo hace un proceso separado (`admin-search-run.php`) y la página consulta el resultado: ninguna
  petición web queda ocupada. Una respuesta a la vez; 30 por hora.
- Si no se recupera nada, no se llama al modelo. Si el modelo no está instalado, el botón queda apagado y lo explica.
- El texto de las solicitudes viaja como dato citado (no puede cerrar su bloque) y el modelo tiene orden de no obedecerlo.
- Variables: `ADMIN_SEARCH_LLM_FILE` / `ADMIN_SEARCH_LLM_REPO` (otro GGUF, p. ej. Phi-4-mini si hay memoria), `ADMIN_SEARCH_LLM_THREADS`
  (por defecto 4). `ADMIN_SEARCH_LLM=openrouter` vuelve al proveedor externo (con correos, teléfonos y direcciones enmascarados);
  por defecto no se usa.

Medido: la segunda pasada con palabras relacionadas no cambió los 5 primeros resultados en el conjunto de evaluación (0,961 con y
sin ella). Pruebas: `php tests/security/test-admin-search-answer.php` (cadena, verificador y trabajos, con modelo simulado).

## Medición

`tests/eval/admin_search_eval.php` mide cada etapa sobre 42 solicitudes inventadas y 38 preguntas
(`tests/fixtures/admin-search-corpus.php`): acierto en los 5 primeros (recall@5) y MRR.

| Configuración | recall@5 | MRR | exactas | paráfrasis | relacionadas | ms/pregunta |
|---|---|---|---|---|---|---|
| Solo palabras | 0,603 | 0,697 | 1,000 | 0,361 | 0,552 | 2 |
| Palabras + grafo | 0,693 | 0,697 | 1,000 | 0,389 | 0,917 | 1 |
| Palabras + significado | 0,862 | 0,879 | 1,000 | 0,843 | 0,698 | 11 |
| + grafo | 0,914 | 0,879 | 1,000 | 0,870 | 0,885 | 10 |
| **Todo** | **0,961** | **1,000** | 1,000 | 0,981 | 0,854 | ~1000 |

Límites de esta medición: el conjunto es pequeño y lo escribimos nosotros, y los costos del grafo se ajustaron sobre estas mismas
preguntas, así que las cifras son optimistas. Con solicitudes reales conviene añadir al conjunto las preguntas que fallen y volver a medir:

```bash
ADMIN_SEARCH_PYTHON=/opt/rag-py/bin/python ADMIN_SEARCH_MODELS=/opt/rag-models php tests/eval/admin_search_eval.php
```

## Piezas

- `admin-search-lib.php` — fuentes, BM25, RRF, grafo, A\*, profundización iterativa, BFS, pasajes y la ruta `POST /api/admin/search`
  (detrás de `adminRequire()`; cuerpo `{"q", "kinds", "open"}`).
- `scripts/admin_search_engine.py` — los dos modelos (fastembed, ONNX en CPU) en un proceso aparte con un socket UNIX `0600`.
  PHP lo arranca en la primera búsqueda **sin esperar**: esa búsqueda responde con palabras y relaciones, y la página vuelve a preguntar
  sola cuando los modelos están listos (unos 5 s). Se cierra tras 2 minutos sin búsquedas y libera la memoria (Railway cobra la memoria por minuto).
- Tabla `admin_search_vectors` (base de datos de constancias, compartida por las réplicas): un vector por solicitud; solo se vuelve a
  calcular cuando cambia su texto.
- `center-empty-state-build/admin/SearchView.jsx` — la vista.
- `Dockerfile` — venv `/opt/rag-py` y modelos en `/opt/rag-models` (se descargan al construir la imagen, no al ejecutar).

## Costos y ajustes

| Variable | Por defecto | Efecto |
|---|---|---|
| `ADMIN_SEARCH_RERANK` | `1` | `0` apaga la lectura completa: memoria ≈ 0,9 GB en vez de ≈ 2 GB, respuestas en milisegundos, acierto 0,914 en vez de 0,961 |
| `ADMIN_SEARCH_THREADS` | `2` | Hilos de CPU de los modelos |
| `ADMIN_SEARCH_IDLE` | `120` | Segundos sin búsquedas antes de cerrar el proceso de modelos |

- Memoria mientras se busca: ≈ 2 GB con todo, ≈ 0,9 GB sin la lectura completa. Cero cuando nadie busca.
- La imagen crece ≈ 2,2 GB (modelos de búsqueda, modelo de lenguaje y librerías).
- Si los modelos no están (falló la descarga al construir), la búsqueda sigue con palabras y relaciones y la página lo dice.

## Lo que no incluye

- Las **solicitudes de tokenización** viven en un servicio remoto y todavía no entran en el índice.
- La cola de constancias que lee el admin trae las 100 más recientes; la búsqueda ve esas mismas.
- No resume ni redacta: enseña el texto original.

## Pruebas

```bash
php tests/security/test-admin-search.php
```

```bash
node tests/e2e/test_admin_dashboard_browser.js
```
