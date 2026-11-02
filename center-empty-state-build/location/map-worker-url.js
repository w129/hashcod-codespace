// Where the build puts MapLibre's tile worker (see build-map-worker.cjs). The version busts caches on upgrades.
import pkg from 'maplibre-gl/package.json';
export const MAP_WORKER_URL = `/components/hashcod-location-map-worker.js?v=${pkg.version}`;
