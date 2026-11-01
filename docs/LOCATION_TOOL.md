# Ubicación en tiempo real (Aleph)

Botón con el logo de **Aleph** en negro junto a **Tokenización** (barra de acciones de Files, `slot-4`).

**Qué hace**
1. Pide la ubicación al navegador y la sigue **en vivo** (`watchPosition`, alta precisión) sobre la vista de mapa de
   [Aleph](https://github.com/Belluxx/Aleph) (MIT): MapLibre GL 5.24 con el mapa *positron* de OpenFreeMap.
2. En cuanto la precisión es buena (≤ 50 m) —o con la mejor obtenida tras 10 s— **captura sola** la vista: PNG con el
   mapa, el marcador y un sello (latitud, longitud, precisión, fecha y zona horaria, dirección de Nominatim y créditos
   © OpenStreetMap · OpenFreeMap · OpenMapTiles). También hay **Capturar ahora**.
3. Entrega la imagen a **Files** (`hashcod:files-upload`): se abre el diálogo de siempre con el **código generado por la
   plataforma**, se piden los datos de contacto y el archivo sube a la nube. Nada se sube antes de ese paso.
   Si Files está ocupado, se ofrece **Reintentar** y **Descargar imagen**.

**Estados cuidados:** navegador sin geolocalización, conexión no segura (necesita https), permiso bloqueado (con
instrucciones), GPS sin señal, tiempo agotado, mapa sin conexión, error de captura — todos con *Volver a intentar*.

**Servidor:** `Permissions-Policy` permite `geolocation=(self)` (solo este dominio) y la CSP permite
`https://tiles.openfreemap.org` (estilo, teselas, fuentes, sprites). Nominatim ya estaba permitido.

**Qué NO se usa de Aleph:** las imágenes satelitales, Street View y mallas 3D de Google (Aleph usa APIs no documentadas y
advierte que van contra los términos de Google).

**Código:** `center-empty-state-build/location/` — `LocationTool.jsx` (diálogo), `AlephIcon.jsx` (logo),
`map-engine.js` (MapLibre, bundle aparte `components/hashcod-location-map.bundle.js`, ~1 MB, se carga solo al abrir la
herramienta; lo construye `npm run build`). Prueba: `node tests/e2e/test_location_tool_browser.cjs`.
