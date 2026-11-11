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

Salvaguardas:

- **El modelo es externo** (OpenRouter, el mismo que ya usa la plataforma; clave `OPENROUTER_API_KEY` en Railway, modelo
  `ADMIN_SEARCH_LLM_MODEL` o, si falta, `OPENROUTER_CHAT_MODEL`). Antes de enviar nada, cada correo, teléfono, dirección web y número
  largo se cambia por un marcador (`⟦correo-1⟧`) y se restituye en la respuesta dentro del servidor: el proveedor no los ve.
  Los nombres propios y el resto del texto sí viajan.
- Solo ocurre al pulsar el botón; buscar y ver las palabras relacionadas sigue siendo 100 % local.
- Las citas que no apuntan a un fragmento enviado se eliminan; una respuesta sin citas se marca «Sin citas: compruébala».
- Si no se recupera nada, no se llama al modelo. Sin clave, el botón queda apagado y lo explica.
- El texto de las solicitudes viaja como dato citado (no puede cerrar su bloque) y el modelo tiene orden de no obedecerlo ni de
  recomendar aprobar o rechazar.
- Límite: 30 respuestas por hora, además de los límites diarios de IA de la plataforma.

Medido: la segunda pasada con palabras relacionadas no cambió los 5 primeros resultados en el conjunto de evaluación (0,961 con y
sin ella); su aporte está en la cola de la lista y en el contexto que recibe el modelo. La generación contra el proveedor real no
está cubierta por pruebas automáticas (usan un modelo simulado): `php tests/security/test-admin-search-answer.php`.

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
  sola cuando los modelos están listos (unos 5 s). Se cierra tras 15 minutos sin búsquedas y libera la memoria.
- Tabla `admin_search_vectors` (base de datos de constancias, compartida por las réplicas): un vector por solicitud; solo se vuelve a
  calcular cuando cambia su texto.
- `center-empty-state-build/admin/SearchView.jsx` — la vista.
- `Dockerfile` — venv `/opt/rag-py` y modelos en `/opt/rag-models` (se descargan al construir la imagen, no al ejecutar).

## Costos y ajustes

| Variable | Por defecto | Efecto |
|---|---|---|
| `ADMIN_SEARCH_RERANK` | `1` | `0` apaga la lectura completa: memoria ≈ 0,9 GB en vez de ≈ 2 GB, respuestas en milisegundos, acierto 0,914 en vez de 0,961 |
| `ADMIN_SEARCH_THREADS` | `2` | Hilos de CPU de los modelos |
| `ADMIN_SEARCH_IDLE` | `900` | Segundos sin búsquedas antes de cerrar el proceso de modelos |

- Memoria mientras se busca: ≈ 2 GB con todo, ≈ 0,9 GB sin la lectura completa. Cero cuando nadie busca.
- La imagen crece ≈ 1,4 GB (modelos y librerías).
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
