# OpencriptG › MRN: mini redes neuronales creadas con RAG, cifradas con un code y asignadas a una cuenta

Menú **MRN → Mini redes neuronales** de OpencriptG (solo en el panel de administración). Una MRN es la mini red neuronal que
predice el rol de una persona a partir de sus skills (`minired-runtime`, arquitectura MRN A-02; ver `docs/MINIRED_ADMIN.md`).

## Crear

1. **Roles y skills.** Mínimo 2 roles, cada uno con 1 skill o más (se escriben y se confirman con Enter).
2. **Documentos para el RAG (opcional).** Descripciones de puestos, CV o catálogos de roles.
   - PDF, DOCX y demás se convierten a Markdown con la herramienta Documentos de OpencriptG. Markdown y texto se leen tal cual.
   - Cada documento se parte en fragmentos, y cada apartado (`# título`) empieza uno nuevo para que no se mezclen roles.
3. **Proponer skills desde documentos.**
   - Para cada rol se buscan los fragmentos que hablan de él y se proponen las skills que esos fragmentos dicen: elementos de
     listas y lo que sigue a «Requisitos:», «Habilidades:», «Experiencia en…».
   - Cada propuesta lleva su cita y su documento. Se añaden con un clic o con «Añadir todas».
   - **Nada se inventa**: una skill que no está escrita en un documento no se propone.
4. **Cifrar con el code.** Eliges un code del historial de OpencriptG; solo valen los de 128 bits o más. Después:
   1. la plataforma entrena la MRN **sin publicarla** (`/internal/minired/mrn-a01/construir`);
   2. OpencriptG la cifra;
   3. la plataforma guarda **solo el sobre cifrado**.

## Guardadas y asignar

- **La lista** muestra nombre, roles, skills, precisión, el code (etiqueta y huella) y a qué cuentas se asignó.
- **Asignar a cuenta:**
  1. OpencriptG descifra el sobre con el code;
  2. la plataforma comprueba que la MRN descifrada es exactamente la del sobre (SHA-256 de su cabecera autenticada);
  3. pide la prueba de acción `minired-assign` (llave de hardware, si la doble entrada está armada);
  4. comprueba que la cuenta existe con ese correo;
  5. la activa en la cuenta (`/internal/minired/admin/publish`, origen «asignada»).

  La cuenta la usa desde ese momento en sus predicciones. Su MRN anterior sigue en el registro de Admin › MRN.
- **Eliminar** pide una segunda pulsación.

## Cifrado

| | |
|---|---|
| Clave | Argon2id(code, sal aleatoria de 16 bytes, t = 3, m = 64 MiB, p = 4) → 32 bytes. Resiste aunque el code fuera débil. |
| Cifra | AES-256-GCM, nonce aleatorio de 12 bytes. AAD = la cabecera (nombre, id, etiqueta y huella del code, SHA-256 del ONNX, fecha). |
| Dónde | `opencriptg-web/cmd/desktop/mrn.go` (`/api/mrn`: codes · seal · open). **El code nunca sale de OpencriptG**: ni a la plataforma ni a la base de datos. |
| Qué guarda la plataforma | Solo el sobre (`v, alg, kdf, t, m, p, salt, nonce, header, ct`) en el almacén compartido (espacio `mrn-vault`). Rechaza cualquier campo de más, como una MRN en claro al lado. |
| Integridad | Manipular la cabecera o el contenido impide abrirlo. Si el code se borra del historial, la MRN no se puede descifrar. |

El registro interno de OpencriptG anota `/api/mrn` solo con huellas (SHA-256), nunca la MRN en claro. Una MRN asignada sí queda
en claro en la cuenta que la usa: hace falta para predecir.

El salto plataforma → servicio de mini redes (127.0.0.1:8098) va **solo por HTTPS**, con su certificado fijado (ver `docs/MINIRED_CLOUD.md`).

## RAG

| Motor | Cuándo |
|---|---|
| **BM25** | Siempre (en el propio servidor, sin servicios externos). |
| **BM25 + e5** (fusión RRF) | Cuando el modelo `multilingual-e5-small` está instalado en el servidor (el mismo de «Buscar solicitudes»). |
| **RAGFlow** (github.com/infiniflow/ragflow, Apache-2.0) | Cuando el servidor tiene `RAGFLOW_URL` (solo `https://`) y `RAGFLOW_API_KEY`. |

Con RAGFlow:
- los documentos se suben a un dataset `hashcod-mrn` y se analizan con su DeepDoc;
- la búsqueda usa `POST /api/v1/retrieval`;
- si RAGFlow falla o rechaza la clave, sigue el RAG local.

**Por qué RAGFlow no está desplegado.** RAGFlow necesita su propio servidor: 4 CPU, 16 GB de RAM, 50 GB de disco y Docker,
además de Elasticsearch o Infinity, MySQL, MinIO y Redis. No cabe en el contenedor de la plataforma. No hay un plan gratuito que lo
aloje sin crear una cuenta: el de Oracle Cloud exige registro con tarjeta, y en 2026 se informó de que su cuota bajó a 12 GB; los
Spaces Docker de Hugging Face piden PRO. El conector está listo: con las dos variables, se activa solo.

## API (`/api/admin/mrn`)

Exige administrador y misma página de origen (`X-Requested-With`).

- `GET`: MRN guardadas, documentos, estado del runtime y motor del RAG.
- `POST` con `action`:
  - `build`, `store`, `envelope`, `delete`, `assign` (con prueba de acción);
  - `rag-add`, `rag-delete`, `rag-propose`.

## Pruebas

```bash
php tests/test_mrn.php
```

```bash
MINIRED_TEST_DATABASE_URL=postgresql://…/algo_test python -m unittest tests/test_minired_registry.py
```

```bash
go test ./cmd/desktop -run TestMrn
```

- `tests/test_mrn.php` cubre:
  - el almacén (solo sobres);
  - la comprobación SHA-256 al asignar;
  - el RAG por rol, sin mezclar roles y con cita;
  - el conector de RAGFlow (solo HTTPS, Bearer, subida, análisis, retrieval y vuelta al RAG local), contra un servidor HTTPS
    local con el formato de su referencia de API.
- `tests/test_minired_registry.py` (con `MINIRED_TEST_DATABASE_URL`) prueba construir sin publicar y publicar para una cuenta.
- `go test ./cmd/desktop -run TestMrn` prueba sellar y abrir con un code del historial.
