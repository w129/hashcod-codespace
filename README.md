<div align="center">
  <img src="favicon.svg" alt="Hashcod Codespace" width="88" height="88" />
</div>

<h1 align="center">Hashcod Codespace</h1>

<p align="center"><strong>We validate what you create and provide you with something no one else has.</strong></p>

<p align="center">
  <a href="https://hashcodcodespace.dev">Sitio web</a> ·
  <a href="docs-site/index.html">Documentación</a> ·
  <a href="SECURITY.md">Seguridad</a> ·
  <a href="LICENSE.md">Licencia</a>
</p>

<p align="center">
  <img src="assets/readme-banner.webp" alt="Hashcod Codespace" width="100%" />
</p>

Servidor web nativo con **PHP 8.1**, HTML/CSS/JS en página completa (view-source real) y enrutador PHP. **No es una app Vite/React SPA**: la primera respuesta de `/` es HTML generado/servido por PHP.

## Despliegue en Railway

Railway despliega automáticamente cada push a `main`, construyendo el `Dockerfile` (PHP + Caddy; `docker-entrypoint.sh` detecta `RAILWAY_ENVIRONMENT_ID` y usa `railway-router.php`).

1. En Railway, el servicio está conectado a este repo y sigue la rama `main`.
2. Configura las variables de `.env.example` (Supabase, `REDIS_URL` del plugin Redis, etc.).
3. El disco del contenedor es efímero: para conservar `data_storage/` entre despliegues, adjunta un **Railway Volume** desde la UI (el `Dockerfile` no declara `VOLUME` porque Railway lo rechaza).

> `render.yaml` es de la etapa anterior en Render y ya no se usa para producción.

## Persistencia con Supabase

El disco del contenedor en Railway es efímero (salvo que se adjunte un Volume). La plataforma usa **Supabase Storage** como fuente de verdad para repos, archivos, sesión de UI y gateway. Opcional: `supabase/schema.sql` (incluye **RLS** deny-all para anon/authenticated; el backend usa service role).

## Seguridad (backend)

Rate limit + IP bans, CORS allowlist, validación de input, mutaciones con sesión de cuenta, bóveda de secretos (env + `/etc/secrets` + `vault.enc`), cifrado AES-GCM de Hashcod, cookies HttpOnly de sesión separadas del guest. Detalle: [SECURITY.md](SECURITY.md) y `.env.example`.

## Ejecución local

```bash
php -S localhost:8000 router.php
```

Abre [http://localhost:8000](http://localhost:8000) — el view-source debe mostrar `<!DOCTYPE html>` completo, no un `#root` vacío.

En Windows (Laragon) también puedes usar `run.bat`.

## Herramientas Streamlit (dock inferior)

Los círculos del dock inferior abren apps **Python Streamlit**. El **proyecto único** de la plataforma es **SoroOtbedit** (slot 1):

- Pestañas de documentos (inspirado en otbedit)
- Columnas de texto alineadas (inspirado en SoroEditor)
- Abrir / guardar proyecto `.cep.json`

En Docker/Render la imagen incluye Python + Streamlit + Caddy:

- API: `/api/streamlit/*` (status, tools, templates, run, stop)
- App en vivo: `/st/1/` (y slots 2–8 libres)
- Código: `streamlit_tools/soro_otbedit.py`

Flujo: tocar slot 1 → **Guardar y abrir** / vista previa → `/st/1/`.

## Clone de repos (incl. LibreOffice)

Además de `owner/repo` de GitHub, el comando `clone` acepta URLs git HTTP(S):

```text
clone http://anongit.freedesktop.org/git/libreoffice/core.git
```

LibreOffice (MPL-2.0) queda en `data_storage/repos/libreoffice-core`. El mirror anongit a veces rechaza shallow clone; la plataforma usa el mirror `https://github.com/LibreOffice/core.git` (mismo código) y registra también el remote FreeDesktop.

## Estructura del repositorio

Los puntos de entrada PHP (`router.php`, `index.php`, `api.php` y los `*-lib.php` / `*-api.php`) viven en la raíz porque el enrutador y el `Dockerfile` los cargan por ruta directa.

| Carpeta | Contenido |
| --- | --- |
| `docs/` | Documentación técnica interna — empieza por [docs/README.md](docs/README.md) |
| `docs-src/` → `docs-site/` | Documentación pública (`/docs`), compilada con `scripts/build-docs.mjs` |
| `components/`, `assets/` | Front-end compartido (JS/CSS) e imágenes, iconos y fuentes |
| `*-build/` | Fuentes de cada herramienta del Toolbook que se compilan a bundles |
| `tools/`, `toolkit/`, `engines/` | Binarios y motores auxiliares (Go, Python, etc.) |
| `config/` | Reglas y mapeos (puerta de entrada, COBIT) |
| `scripts/` | Scripts de build, mantenimiento y migración; `scripts/dev/` para utilidades locales |
| `tests/` | Pruebas PHP/Node; `tests/e2e/` para suites end-to-end |
| `supabase/` | Esquema y migraciones |
| `third_party/` | Código de terceros vendorizado |

## Licencia, Propiedad Intelectual & Peligro de Desarrollo Externo

* **Estado de Licencia**: **PROPRIETARY / NO LICENSE (Sin Licencia de Código Abierto)**.
* **Titularidad de Marca y Custodia**:
  - **Hashcod Codespace®**: Marca Registrada #336973 (ONAPI Clase 42).
  - **DIKTATCART**: Emisor oficial (RNC DGII: 40209369293, RM: #3323LV-PF).
* **Revocación de MIT**: Cualquier licencia abierta previa queda revocada. Queda prohibida la copia, clonación o uso sin autorización formal de DIKTATCART.
* **Advertencia Crítica**: Desarrollar o modificar esta plataforma sin la custodia matemática y certificación determinista de **Hashcod/DIKTATCART** expone el sistema a fracturas criptográficas post-cuánticas (NIST ML-DSA-87 / Dilithium-5), fugas por canal lateral, desincronización irrecuperable de almacenamiento y total nulidad jurídica bajo la Ley 126-02 de Comercio Electrónico y Firmas Digitales. Consulte [LICENSE.md](LICENSE.md) para el desglose legal completo.

