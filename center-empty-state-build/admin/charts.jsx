import React from 'react';

// Dependency-free SVG charts. Paths are stretched with preserveAspectRatio="none" and drawn with non-scaling strokes; labels are plain HTML.
function bounds(all) {
  const flat = all.flat();
  return { lo: Math.min(...flat), hi: Math.max(...flat) };
}

// Catmull-Rom -> cubic Bezier for the smooth ngx-admin look.
export function smoothPath(points) {
  if (points.length < 2) return '';
  let d = `M ${points[0][0].toFixed(2)} ${points[0][1].toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i], p1 = points[i], p2 = points[i + 1], p3 = points[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C ${c1[0].toFixed(2)} ${c1[1].toFixed(2)}, ${c2[0].toFixed(2)} ${c2[1].toFixed(2)}, ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`;
  }
  return d;
}

function toPoints(data, width, height, lo, hi, pad = 4) {
  const span = hi - lo || 1;
  return data.map((v, i) => [(i / (data.length - 1)) * width, pad + (1 - (v - lo) / span) * (height - pad * 2)]);
}

export function AreaSpark({ data, id, color = '#141413' }) {
  const { lo, hi } = bounds([data]);
  const pts = toPoints(data, 100, 40, lo, hi, 3), line = smoothPath(pts);
  return <svg className="hadm-spark" viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="Tendencia">
    <defs><linearGradient id={`g-${id}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".22" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
    <path d={`${line} L 100 40 L 0 40 Z`} fill={`url(#g-${id})`} />
    <path d={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
  </svg>;
}

export function MultiLine({ series, labels }) {
  const visible = series.filter(s => s.on);
  const { lo, hi } = bounds((visible.length ? visible : series).map(s => s.data));
  const W = 600, H = 260;
  return <div className="hadm-chart">
    <div className="hadm-chart-plot">
      <div className="hadm-chart-grid" aria-hidden="true">{[0, 1, 2, 3, 4].map(i => <span key={i} />)}</div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Gráfica de solicitudes">
        <defs><linearGradient id="g-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#141413" stopOpacity=".10" /><stop offset="1" stopColor="#141413" stopOpacity="0" /></linearGradient></defs>
        {visible.map(s => {
          const line = smoothPath(toPoints(s.data, W, H, lo, hi, 10));
          return <g key={s.id}>
            {s.area && <path d={`${line} L ${W} ${H} L 0 ${H} Z`} fill="url(#g-area)" />}
            <path d={line} fill="none" stroke={s.color} strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
          </g>;
        })}
      </svg>
    </div>
    <div className="hadm-chart-x" aria-hidden="true">{labels.map(l => <span key={l}>{l}</span>)}</div>
  </div>;
}

// Outline of the contiguous United States (simplified, ~100 points; lon/lat projected with an equirectangular fit). The original dashboard shows a map
// beside the country ranking; this is a drawing, not geographic data.
const US = [[-124.7,48.4],[-123.1,48.2],[-122.8,49],[-95.2,49],[-94.6,48.7],[-93,48.6],[-89.6,48],[-88.4,48.3],[-84.9,46.9],[-84.5,46.5],[-83.5,46],[-82.4,43],[-83.1,42.1],[-79,42.8],[-79,43.3],[-75,44.9],[-71.5,45],[-70.8,45.2],[-70,46.7],[-69.2,47.4],[-67.8,47],[-67.8,45.7],[-67,44.8],[-70,43.7],[-70.7,42.7],[-70,41.8],[-71.5,41.3],[-73.7,40.9],[-74,40.4],[-74,39.5],[-75.2,38.4],[-75.9,37],[-75.5,35.3],[-76.5,34.6],[-78,33.9],[-79,33.2],[-80.9,32],[-81.4,30.7],[-80.5,28.5],[-80,26.8],[-80.4,25.2],[-81.2,25.2],[-81.9,26.5],[-82.7,27.8],[-82.8,29],[-84,30.1],[-85.3,29.7],[-86.5,30.4],[-88,30.3],[-89.4,30.2],[-89.6,29],[-91,29.2],[-92,29.6],[-93.8,29.7],[-94.8,29.3],[-96.5,28.3],[-97.4,27.3],[-97.2,25.9],[-99.1,26.4],[-99.5,27.5],[-100.3,28.2],[-101.4,29.8],[-102.4,29.8],[-103.1,29],[-104.5,29.6],[-104.9,30.6],[-106.5,31.8],[-108.2,31.8],[-108.2,31.3],[-111.1,31.3],[-114.8,32.5],[-117.1,32.5],[-117.3,33.1],[-118.4,33.8],[-119.5,34.4],[-120.6,34.6],[-121.9,36.6],[-122.5,37.8],[-123.7,38.9],[-124.3,40.3],[-124.1,41.9],[-124.5,42.8],[-124.1,44],[-123.9,46.2],[-124.1,46.9]];
const US_PATH = (() => {
  const k = Math.cos((37 * Math.PI) / 180), W = 200, x0 = -125, x1 = -66.9, y0 = 49.4, y1 = 24.5;
  const scale = W / ((x1 - x0) * k), H = (y0 - y1) * scale;
  const pts = US.map(([lon, lat]) => [((lon - x0) * k * scale).toFixed(1), ((y0 - lat) * scale).toFixed(1)]);
  return { d: `M${pts.map(p => p.join(' ')).join(' L')} Z`, H: Math.ceil(H) };
})();

export function CountryMap() {
  return <svg className="hadm-map" viewBox={`0 0 200 ${US_PATH.H}`} role="img" aria-label="Mapa esquemático de Estados Unidos">
    <path d={US_PATH.d} fill="#141413" stroke="#fff" strokeWidth="0.6" strokeLinejoin="round" />
  </svg>;
}
