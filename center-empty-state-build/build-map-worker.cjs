// Copies MapLibre's tile worker next to the location-map bundle. MapLibre 6 loads it as a module worker from the URL the
// engine sets (location/map-worker-url.js); the source-map comment is dropped because the map is not shipped.
const fs = require('fs');
const path = require('path');
const src = require.resolve('maplibre-gl/dist/maplibre-gl-worker.mjs');
const out = path.join(__dirname, '../components/hashcod-location-map-worker.js');
fs.writeFileSync(out, fs.readFileSync(src, 'utf8').replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n'));
console.log('map worker →', path.relative(process.cwd(), out));
