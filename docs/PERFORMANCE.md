# Rendimiento: dónde se va el tiempo y qué se cambió

Plan del dueño (diciembre de 2026): acelerar la plataforma y bajar el costo de Railway sin cambiar nada de lo que se ve.
Orden: primero el front, después un servidor en Rust delante que toma las rutas una por una. No se agregan procesos de PHP
ni se cambia la configuración de Railway (el servicio sigue apagándose sin tráfico).

## Medido antes de cambiar nada (2026-12-18, contenedor de 4 núcleos, sin red de por medio)

| Qué | Valor |
|---|---|
| Archivos JS/CSS que pide la pantalla de inicio | 26 archivos, 6,4 MB sin comprimir, 1,75 MB con gzip |
| `components/center-empty-state.bundle.js` | 5,47 MB sin comprimir, 1,54 MB con gzip: todas las herramientas dentro |
| Lo más pesado de ese paquete | PGlite 616 KB, `math-symbols.json` 373 KB, `markdown-fonts.json` 359 KB, Shiki 274 KB, KaTeX 265 KB, React DOM 178 KB |
| Caché de los archivos de entrada | `no-store`: el navegador volvía a bajar los 1,75 MB en cada visita, aunque la URL ya llevaba `?hash=` del contenido |
| `/` en PHP, 10 usuarios a la vez, un proceso | p50 309 ms, p95 339 ms |
| De esos, calcular el SHA-256 de los archivos de entrada (`entryAssetUrl`) | unos 30 ms de CPU por visita (con el cálculo guardado, `/` responde en 1,3 ms) |

El último punto queda para el servidor en Rust, que calculará esas huellas una sola vez al arrancar.

## Cambio 1: el paquete de la pantalla de inicio, dividido

`center-empty-state-build/build-entry-split.cjs` construye `entry.jsx` como módulos ES con división de código:

- Cada herramienta que `entry.jsx` carga con `lazyTool()` (35 herramientas) va en su propio archivo y se baja la primera vez
  que se abre. El almacén Markdown (PGlite + Drizzle) se carga cuando el comando lo usa.
- `components/center-empty-state.bundle.js` pasa a ser un cargador de 400 bytes que importa
  `components/center-empty-state/entry-<hash>.js`. La página lo sigue pidiendo con el mismo `<script defer>`; no cambia ninguna plantilla.
- La hoja de estilos sale del mismo build de un solo archivo de siempre, con las importaciones en el orden original, así que
  `center-empty-state.bundle.css` es idéntica byte por byte a la que produce `main`.

| | Antes | Después |
|---|---|---|
| JS que baja la pantalla de inicio (este paquete) | 5,47 MB / 1,54 MB gzip | 1,43 MB / 0,50 MB gzip |

Comprobado: en jsdom, el DOM que monta el build dividido es idéntico al que monta el paquete de `main`, y cada herramienta
diferida se carga y exporta su componente.

## Cambio 2: caché de lo que no cambia

- Archivos de entrada pedidos con `?hash=<sha256 del contenido>`: `Cache-Control: public, max-age=31536000, immutable`. Sin ese
  `hash`, siguen con `no-store`. `tests/e2e/test_entry_asset_freshness.py` sigue comprobando que el `hash` coincide con los bytes.
- `components/center-empty-state/*` (nombres con huella del contenido): `immutable`.

Efecto esperado: en la segunda visita y siguientes, el navegador no vuelve a bajar esos archivos. Eso es menos tráfico de salida
en Railway (se cobra por GB) y menos trabajo de Caddy comprimiendo.

## Pruebas

Las pruebas de jsdom que evalúan el paquete como un solo script usan `center-empty-state-build/dist/center-empty-state.iife.js`
(el paquete completo de antes, generado por el mismo build y fuera de git). Las pruebas de navegador que sirven cualquier archivo
de `components/` cargan el cargador real y sus módulos.
