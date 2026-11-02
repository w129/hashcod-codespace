// Location map engine (separate bundle, loaded on demand by LocationTool): the map view of Aleph
// (github.com/Belluxx/Aleph, MIT) — MapLibre GL with the OpenFreeMap "positron" basemap (© OpenStreetMap
// contributors, ODbL). Exposes window.HashcodLocationMap.create(container) → { setPosition, capture, destroy }.
import * as maplibregl from 'maplibre-gl';
import { MAP_WORKER_URL } from './map-worker-url.js';
import 'maplibre-gl/dist/maplibre-gl.css';
import './map-engine.css';

const BASEMAP = 'https://tiles.openfreemap.org/styles/positron';
const ATTRIBUTION = '© OpenStreetMap contributors · OpenFreeMap · © OpenMapTiles';   // stamped on every capture (ODbL credit)

/** A circle polygon of `meters` radius around [lng, lat] (accuracy halo). */
function circle(lng, lat, meters, steps = 64) {
  const coords = [];
  const dLat = meters / 111320, dLng = meters / (111320 * Math.cos(lat * Math.PI / 180) || 1);
  for (let i = 0; i <= steps; i++) { const a = (i / steps) * Math.PI * 2; coords.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]); }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [coords] }, properties: {} };
}

function zoomFor(accuracy) { return accuracy <= 25 ? 17 : accuracy <= 80 ? 16 : accuracy <= 300 ? 15 : accuracy <= 1500 ? 13 : 11; }

// MapLibre 6 runs its tiles in a module worker it finds next to its own file (import.meta.url), which an IIFE bundle
// does not have: the build copies the worker to /components and the engine points MapLibre at it (same origin, so
// CSP worker-src 'self' allows it).
maplibregl.setWorkerUrl(MAP_WORKER_URL);

async function create(container, { onError } = {}) {
  // Same trimming as Aleph's dashboard: keep the clean positron style, drop icon symbols.
  let style = BASEMAP;
  try {
    const raw = await (await fetch(BASEMAP, { credentials: 'omit' })).json();
    raw.layers = raw.layers.filter(layer => layer.type !== 'symbol' || !layer.layout?.['icon-image']);
    style = raw;
  } catch { /* fall back to the URL; MapLibre reports a failure through 'error' */ }
  const map = new maplibregl.Map({
    container, style, center: [-70.16, 18.73], zoom: 2.2, attributionControl: false,
    canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },   // the capture reads the canvas
    dragRotate: false, pitchWithRotate: false, fadeDuration: 0,
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');   // the style carries the OpenFreeMap/OpenMapTiles/OSM credit
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  map.on('error', event => onError?.(event?.error?.message || 'map error'));
  await new Promise(resolve => (map.loaded() ? resolve() : map.once('load', resolve)));
  map.addSource('hloc-accuracy', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'hloc-accuracy-fill', type: 'fill', source: 'hloc-accuracy', paint: { 'fill-color': '#171717', 'fill-opacity': 0.08 } });
  map.addLayer({ id: 'hloc-accuracy-line', type: 'line', source: 'hloc-accuracy', paint: { 'line-color': '#171717', 'line-opacity': 0.45, 'line-width': 1.2 } });
  const dot = document.createElement('div');
  dot.className = 'hloc-dot';
  dot.innerHTML = '<span class="hloc-dot__pulse"></span><span class="hloc-dot__core"></span>';
  const marker = new maplibregl.Marker({ element: dot });
  let placed = false, last = null;

  return {
    map,
    setPosition(lng, lat, accuracy) {
      last = { lng, lat, accuracy };
      map.getSource('hloc-accuracy')?.setData(circle(lng, lat, Math.max(accuracy, 3)));
      marker.setLngLat([lng, lat]);
      if (!placed) { marker.addTo(map); placed = true; map.jumpTo({ center: [lng, lat], zoom: zoomFor(accuracy) }); }
      else map.easeTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), zoomFor(accuracy) - 1), duration: 600 });
    },
    /** Waits until every tile of the current view is drawn (or `timeout` ms), then returns a PNG Blob of map + stamp. */
    async capture({ title, lines, timeout = 8000 }) {
      if (!last) throw new Error('no_position');
      map.jumpTo({ center: [last.lng, last.lat] });
      await new Promise(resolve => {
        const done = () => { clearTimeout(timer); map.off('idle', done); resolve(); };
        const timer = setTimeout(done, timeout);
        map.once('idle', done);
        map.triggerRepaint();
      });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const source = map.getCanvas();
      const dpr = source.width / source.clientWidth || 1;
      const width = source.width, mapHeight = source.height;
      const pad = Math.round(16 * dpr), line = Math.round(18 * dpr), panel = pad * 2 + line * (lines.length + 1) + Math.round(4 * dpr);
      const out = document.createElement('canvas');
      out.width = width; out.height = mapHeight + panel;
      const g = out.getContext('2d');
      g.drawImage(source, 0, 0);
      // The marker is a DOM element: paint it onto the image at the position's pixel.
      const p = map.project([last.lng, last.lat]);
      const px = p.x * dpr, py = p.y * dpr;
      g.fillStyle = 'rgba(23,23,23,0.18)'; g.beginPath(); g.arc(px, py, 16 * dpr, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffffff'; g.beginPath(); g.arc(px, py, 9 * dpr, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#171717'; g.beginPath(); g.arc(px, py, 6.5 * dpr, 0, Math.PI * 2); g.fill();
      // Stamp panel under the map.
      g.fillStyle = '#ffffff'; g.fillRect(0, mapHeight, width, panel);
      g.fillStyle = '#e7e5e4'; g.fillRect(0, mapHeight, width, Math.max(1, Math.round(dpr)));
      g.fillStyle = '#171717'; g.font = `600 ${Math.round(14 * dpr)}px Inter, system-ui, sans-serif`; g.textBaseline = 'top';
      g.fillText(title, pad, mapHeight + pad);
      g.font = `400 ${Math.round(12 * dpr)}px Inter, system-ui, sans-serif`; g.fillStyle = '#525252';
      lines.forEach((text, i) => g.fillText(text, pad, mapHeight + pad + line * (i + 1) + Math.round(4 * dpr)));
      g.textAlign = 'right'; g.fillStyle = '#8a8a8a'; g.font = `400 ${Math.round(10 * dpr)}px Inter, system-ui, sans-serif`;
      g.fillText(ATTRIBUTION, width - pad, mapHeight - Math.round(14 * dpr));
      return await new Promise((resolve, reject) => out.toBlob(blob => (blob ? resolve(blob) : reject(new Error('capture_failed'))), 'image/png'));
    },
    destroy() { try { map.remove(); } catch { /* already gone */ } },
  };
}

window.HashcodLocationMap = Object.freeze({ create, version: '20261101-1' });
