// Extra diagram kinds (Chart family) for the no-AI builder. See diagram-kinds.js for the contract.
// Kinds: waterfall, treemap, heatmap, line, scatter, radar, polar, sankey. Each follows assets/diagram-design/references/type-<id>.md:
// data-honest scales (areas, widths, radii, running totals are computed from the data, never from the layout), budgets of layout-budget.md
// (slice + warning when exceeded), one accent per figure, and the skill's chart frame (0 0 1000 500, plot 80/40/960/420, house legend).
import { lib } from './diagram-builder.js';

const { esc, SKINS, svgShell, slugify, num, MONO, SANS, sansW, monoW, niceMax, rgba } = lib;

/* ------------------------------------------------------------------ shared helpers */
const SERIES = { light: ['#7c8f6f', '#5e7a9b', '#b8915a', '#9c6b50', '#6e6479'], dark: ['#9caf8f', '#82a0c0', '#d3ad7a', '#b88670', '#8d8298'] };
const arr = v => (Array.isArray(v) ? v : []);
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const fin = (v, d = 0) => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) ? n : d; };
const clip = (s, n) => (s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s);
const cap = (s, size, width) => clip(s, Math.max(3, Math.floor(width / (size * 0.6))));
const uid = (item, i) => String(item?.id ?? `i${i + 1}`);

/** Spanish number: comma decimals, dot thousands from 4 digits up, real minus sign. */
function nf(v, d = 2) {
  if (!Number.isFinite(v)) return '0';
  let s = Math.abs(v).toFixed(d);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  let [i, f] = s.split('.');
  if (i.length > 3) i = i.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (v < 0 && Number(s) !== 0 ? '−' : '') + i + (f ? `,${f}` : '');
}
const signed = v => `${v < 0 ? '−' : '+'}${nf(Math.abs(v))}`;
const pct = share => `${nf(share, share < 1 ? 1 : 0)}%`;

const T = (skin, x, y, s, o = {}) => `        <text${o.attrs ? ` ${o.attrs}` : ''} x="${num(x)}" y="${num(y)}" fill="${o.fill || skin.muted}" font-size="${o.size || 8}"${o.weight ? ` font-weight="${o.weight}"` : ''} font-family="${o.sans ? SANS : MONO}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.ls ? ` letter-spacing="${o.ls}"` : ''}${o.italic ? ' font-style="italic"' : ''}${o.dy ? ` dy="${o.dy}"` : ''}>${esc(s)}</text>\n`;

const done = (skin, model, W, H, defTitle, desc, body, warnings) => ({ width: W, height: H, warnings, svg: svgShell({ width: W, height: H, skin, slug: slugify(model.title), title: model.title || defTitle, desc: model.desc || desc, body }), model });
const emptyNote = (skin, cx, cy, msg = 'Sin datos: añade filas en el editor.') => T(skin, cx, cy, msg, { sans: true, size: 11, anchor: 'middle' });

/** House legend block: hairline rule, LEGEND eyebrow, optional right-aligned source line, keys that wrap, optional italic aside. */
function legend(skin, items, W, y, { note = '', aside = '' } = {}) {
  let out = `        <line x1="40" y1="${y}" x2="${W - 40}" y2="${y}" stroke="${skin.inkA(0.1)}" stroke-width="0.8"/>\n`;
  out += T(skin, 40, y + 16, 'LEGEND', { ls: '0.18em' });
  if (note) out += T(skin, W - 40, y + 16, clip(note.toUpperCase(), 150), { ls: '0.06em', anchor: 'end' });
  let x = 40, row = 0;
  for (const it of items) {
    const off = it.kind === 'line' ? 32 : it.kind === 'circle' ? 22 : it.kind === 'info' ? 20 : 24, w = off + sansW(it.label, 8.5) + 28;
    if (x + w > W - 40 && x > 40) { x = 40; row += 1; }
    const cy = y + 30 + row * 20;
    if (it.kind === 'line') out += `        <line x1="${x}" y1="${cy}" x2="${x + 24}" y2="${cy}" stroke="${it.stroke}" stroke-width="${it.sw || 1.2}"${it.dash ? ' stroke-dasharray="4,3"' : ''}/>\n${it.dot ? `        <circle cx="${x + 12}" cy="${cy}" r="4" fill="${it.stroke}"/>\n` : ''}`;
    else if (it.kind === 'circle') out += `        <circle cx="${x + 8}" cy="${cy}" r="${it.r || 5}" fill="${it.fill}" stroke="${it.stroke}" stroke-width="${it.sw || 1}"/>\n`;
    else if (it.kind === 'info') out += `        <circle cx="${x + 5}" cy="${cy}" r="5" fill="${skin.ink}"/>\n${T(skin, x + 5, cy + 3, 'i', { sans: true, size: 7, weight: 600, fill: skin.paper, anchor: 'middle' })}`;
    else { const h = it.h || 10; out += `        <rect x="${x}" y="${cy - h / 2}" width="16" height="${h}" rx="${it.sharp ? 0 : 2}" fill="${it.fill}"${it.stroke ? ` stroke="${it.stroke}" stroke-width="${it.sw || 1}"` : ''}/>\n`; }
    out += T(skin, x + off, cy + 4, it.label, { sans: true, size: 8.5 });
    x += w;
  }
  if (aside) {
    const w = sansW(aside, 8.5);
    if (x + 8 + w > W - 40) { x = 40; row += 1; } else x += 8;
    out += T(skin, x, y + 34 + row * 20, aside, { sans: true, size: 8.5, italic: true });
  }
  return { markup: out, rows: row + 1, bottom: y + 34 + row * 20 };
}

/** Round axis domain with 4–6 equal steps from {1, 2, 2.5, 5} × 10^k. */
function niceDomain(minV, maxV, includeZero = true) {
  let lo = includeZero ? Math.min(0, minV) : minV, hi = includeZero ? Math.max(0, maxV) : maxV;
  if (!(hi > lo)) hi = lo + 1;
  let step = 1;
  search: for (let e = -4; e <= 12; e++) for (const m of [1, 2, 2.5, 5]) { const s = m * 10 ** e; if (Math.ceil((hi - lo) / s - 1e-9) <= 6) { step = s; break search; } }
  lo = Math.floor(lo / step + 1e-9) * step; hi = Math.ceil(hi / step - 1e-9) * step;
  if (hi - lo < step * 2) hi = lo + step * 2;
  const ticks = []; for (let v = lo; v <= hi + step * 1e-6; v += step) ticks.push(Math.round(v / step) * step);
  return { lo, hi, step, ticks };
}
const FR = { L: 80, R: 960, T: 40, B: 420 };
const yOf = dom => v => Math.round(FR.B - ((v - dom.lo) / (dom.hi - dom.lo)) * (FR.B - FR.T));
const xOf = dom => v => Math.round(FR.L + ((v - dom.lo) / (dom.hi - dom.lo)) * (FR.R - FR.L));

/** Y axis of the bar-chart frame: rotated title, faint gridlines, axis rules, right-aligned tick labels. */
function axisY(skin, dom, yTitle) {
  const y = yOf(dom);
  let out = yTitle ? `        <text transform="rotate(-90 24 230)" x="24" y="230" fill="${skin.muted}" font-size="7" font-family="${MONO}" letter-spacing="0.14em" text-anchor="middle">${esc(str(yTitle, 40).toUpperCase())}</text>\n` : '';
  for (const v of dom.ticks) if (v > dom.lo) out += `        <line x1="${FR.L}" y1="${y(v)}" x2="${FR.R}" y2="${y(v)}" stroke="${skin.inkA(v >= dom.hi ? 0.06 : 0.08)}" stroke-width="0.8"/>\n`;
  out += `        <line x1="${FR.L}" y1="${FR.T}" x2="${FR.L}" y2="${FR.B}" stroke="${skin.inkA(0.25)}" stroke-width="1"/>\n        <line x1="${FR.L}" y1="${FR.B}" x2="${FR.R}" y2="${FR.B}" stroke="${skin.inkA(0.25)}" stroke-width="1"/>\n`;
  for (const v of dom.ticks) out += T(skin, 72, y(v) + 3, nf(v), { anchor: 'end' });
  return out;
}

/* ------------------------------------------------------------------ waterfall (type-waterfall.md) */
function renderWaterfall(input, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [];
  let bars = arr(input.bars).map(b => ({ label: str(b.label, 18) || '—', type: b.type === 'total' || b.type === 'subtotal' ? b.type : 'delta', value: fin(b.value), focal: !!b.focal }));
  if (bars.length > 8) { warnings.push('Más de 8 barras: solo se dibujan 8.'); bars = bars.slice(0, 8); }
  const zero = bars.filter(b => b.type === 'delta' && b.value === 0);
  if (zero.length) { warnings.push(`Se omiten ${zero.length} puente(s) con valor 0 (nómbralos en la fuente).`); bars = bars.filter(b => !(b.type === 'delta' && b.value === 0)); }
  if (bars.filter(b => b.type === 'subtotal').length > 1) warnings.push('Más de 1 subtotal: divide el recorrido en dos gráficas.');
  if (bars.length && bars[0].type === 'delta') warnings.push('La cascada debe empezar con un total.');
  if (bars.filter(b => b.focal).length > 1) warnings.push('Más de 1 puente en acento.');
  let run = 0;
  const walk = bars.map((b, i) => {
    if (b.type === 'delta') { const from = run; run = Math.round((run + b.value) * 1e9) / 1e9; return { ...b, from, to: run }; }
    if (i > 0 && Math.abs(b.value - run) > 1e-9) warnings.push(`«${b.label}» declara ${nf(b.value)} pero el acumulado es ${nf(run)}: la cascada no cuadra.`);
    run = b.value; return { ...b, from: 0, to: b.value };
  });
  const levels = [0, ...walk.flatMap(w => [w.from, w.to])];
  const dom = niceDomain(Math.min(...levels), Math.max(...levels)), y = yOf(dom), zeroY = y(0);
  let body = axisY(skin, dom, input.yTitle);
  const n = walk.length, pitch = Math.max(8, Math.floor(880 / Math.max(1, n) / 4) * 4), bw = Math.min(160, Math.max(24, Math.round(pitch * 2 / 3 / 4) * 4)), x0 = FR.L + (880 - n * pitch) / 2 + (pitch - bw) / 2;
  if (dom.lo < 0) body += `        <line x1="${FR.L}" y1="${zeroY}" x2="${FR.R}" y2="${zeroY}" stroke="${skin.inkA(0.25)}" stroke-width="1"/>\n`;
  walk.forEach((w, i) => { if (i < n - 1) body += `        <line x1="${x0 + i * pitch + bw}" y1="${y(w.to)}" x2="${x0 + (i + 1) * pitch}" y2="${y(w.to)}" stroke="${skin.inkA(skin.dark ? 0.4 : 0.55)}" stroke-width="1" data-carry="${num(w.to)}"/>\n`; });
  walk.forEach((w, i) => {
    const x = x0 + i * pitch, top = y(Math.max(w.from, w.to)), bot = y(Math.min(w.from, w.to)), h = Math.max(1, bot - top), cx = x + bw / 2, isDelta = w.type === 'delta', up = w.to >= w.from;
    const fill = w.focal ? skin.accentA(0.12) : !isDelta ? skin.inkA(0.08) : up ? skin.mutedA(0.15) : skin.paper, stroke = w.focal ? skin.accent : !isDelta ? skin.ink : skin.muted;
    const label = isDelta ? signed(w.to - w.from) : nf(w.value), below = isDelta && !up && bot + 12 <= 426;      // keep clear of the category labels
    body += `        <rect x="${x}" y="${top}" width="${bw}" height="${h}" fill="${skin.paper}"/>\n        <rect x="${x}" y="${top}" width="${bw}" height="${h}" fill="${fill}" stroke="${stroke}" stroke-width="1" data-role="${w.type}" data-value="${isDelta ? (up ? '+' : '-') + num(Math.abs(w.to - w.from)) : num(w.value)}" data-name="${esc(w.label)}"/>\n`;
    body += T(skin, cx, below ? bot + 12 : top - 8, label, { anchor: 'middle', fill: w.focal ? skin.ink : skin.muted, weight: w.focal ? 600 : 0 });
    body += T(skin, cx, 440, cap(w.label, 11, pitch - 8), { sans: true, size: 11, weight: 600, fill: skin.ink, anchor: 'middle' });
  });
  if (!n) body += emptyNote(skin, 520, 230);
  const focal = walk.find(w => w.focal);
  const items = [{ kind: 'rect', fill: skin.inkA(0.08), stroke: skin.ink, label: walk.some(w => w.type === 'subtotal') ? 'Total / subtotal' : 'Total inicial y final' }];
  if (walk.some(w => w.type === 'delta' && w.to > w.from && !w.focal)) items.push({ kind: 'rect', fill: skin.mutedA(0.15), stroke: skin.muted, label: 'Aumento' });
  if (walk.some(w => w.type === 'delta' && w.to < w.from && !w.focal)) items.push({ kind: 'rect', fill: skin.paper, stroke: skin.muted, label: 'Disminución' });
  if (focal) items.push({ kind: 'rect', fill: skin.accentA(0.12), stroke: skin.accent, label: `${focal.label} · foco` });
  const lg = legend(skin, items, 1000, 462);
  body += lg.markup;
  return done(skin, input, 1000, Math.max(500, lg.bottom + 4), 'Cascada', `Cascada con ${n} barras${n ? ` desde ${nf(walk[0].to)} hasta ${nf(walk[n - 1].to)}` : ''}: ${walk.map(w => w.label).join(', ')}.`, body, warnings);
}

/* ------------------------------------------------------------------ treemap (type-treemap.md) */
function squarify(items, rect) {                                            // Bruls et al. 2000; items sorted descending by area `a`
  const out = []; let { x, y, w, h } = rect, row = []; const rest = items.slice();
  const worst = (r, side) => { const s = r.reduce((t, c) => t + c.a, 0), mx = Math.max(...r.map(c => c.a)), mn = Math.min(...r.map(c => c.a)); return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn)); };
  const flush = () => {
    const s = row.reduce((t, c) => t + c.a, 0);
    if (w >= h) { const cw = s / h; let cy = y; for (const c of row) { const ch = c.a / cw; out.push({ i: c.i, x, y: cy, w: cw, h: ch }); cy += ch; } x += cw; w -= cw; }
    else { const ch = s / w; let cx = x; for (const c of row) { const cw = c.a / ch; out.push({ i: c.i, x: cx, y, w: cw, h: ch }); cx += cw; } y += ch; h -= ch; }
    row = [];
  };
  while (rest.length) {
    const side = Math.max(1e-6, Math.min(w, h)), c = rest[0];
    if (!row.length || worst(row.concat(c), side) <= worst(row, side)) { row.push(c); rest.shift(); } else flush();
  }
  if (row.length) flush();
  return out;
}
const TM = { x0: 40, y0: 40, x1: 956, y1: 420 };
/** Squarified layout with interior edges snapped so drawn edges sit on the 4px grid with 4px gutters; area weights are re-fitted
 *  until each cell's DRAWN area matches its share (relative error), because snapping and gutters move area. */
function layoutTreemap(values) {
  const total = values.reduce((t, v) => t + v, 0), area = (TM.x1 - TM.x0) * (TM.y1 - TM.y0);
  const snap = (p, lo, hi) => (Math.abs(p - lo) < 1e-6 || Math.abs(p - hi) < 1e-6 ? p : Math.round((p - 2) / 4) * 4 + 2);
  const order = values.map((v, i) => i).sort((a, b) => values[b] - values[a]);
  let weights = values.map(v => (v / total) * area), best = null;
  for (let iter = 0; iter < 30; iter++) {
    const placed = squarify(order.map(i => ({ i, a: weights[i] })), { x: TM.x0, y: TM.y0, w: TM.x1 - TM.x0, h: TM.y1 - TM.y0 });
    const cells = new Array(values.length);
    for (const p of placed) {
      const sx0 = snap(p.x, TM.x0, TM.x1), sx1 = snap(p.x + p.w, TM.x0, TM.x1), sy0 = snap(p.y, TM.y0, TM.y1), sy1 = snap(p.y + p.h, TM.y0, TM.y1);
      const x = sx0 + (sx0 === TM.x0 ? 0 : 2), y = sy0 + (sy0 === TM.y0 ? 0 : 2);
      cells[p.i] = { x, y, w: Math.max(4, sx1 - (sx1 === TM.x1 ? 0 : 2) - x), h: Math.max(4, sy1 - (sy1 === TM.y1 ? 0 : 2) - y) };
    }
    const drawn = cells.reduce((t, c) => t + c.w * c.h, 0), worstErr = Math.max(...cells.map((c, i) => Math.abs((c.w * c.h) / ((values[i] / total) * drawn) - 1)));
    if (!best || worstErr < best.err) best = { cells, err: worstErr };
    if (worstErr < 0.02) break;
    weights = weights.map((a, i) => a * Math.min(1.6, Math.max(0.6, (((values[i] / total) * drawn) / (cells[i].w * cells[i].h)) ** 0.85)));
    const sum = weights.reduce((t, v) => t + v, 0); weights = weights.map(v => (v / sum) * area);
  }
  return best;
}
function renderTreemap(input, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [], unit = str(input.unit, 8);
  let cells = arr(input.cells).map(c => ({ label: str(c.label, 22) || '—', value: fin(c.value), focal: !!c.focal, abbr: str(c.abbr, 3) }));
  if (cells.some(c => c.value <= 0)) { warnings.push('Se omiten las celdas con valor 0 o negativo (el área no tiene signo).'); cells = cells.filter(c => c.value > 0); }
  if (cells.length > 8) { warnings.push('Más de 8 celdas: agrupa la cola en una celda «Otros»; solo se dibujan 8.'); cells = cells.slice(0, 8); }
  if (cells.filter(c => c.focal).length > 1) warnings.push('Más de 1 celda en acento.');
  let body = '', note = '';
  const items = [];
  if (!cells.length) body += emptyNote(skin, 498, 230);
  else {
    const total = cells.reduce((t, c) => t + c.value, 0), lay = layoutTreemap(cells.map(c => c.value)), focalIdx = cells.findIndex(c => c.focal);
    if (lay.err > 0.1) warnings.push(`Error de área de hasta ${nf(lay.err * 100, 0)}% en las celdas más pequeñas (la rejilla de 4 px no da más).`);
    const rank = [...cells.keys()].filter(i => i !== focalIdx).sort((a, b) => cells[b].value - cells[a].value), top = skin.dark ? 0.14 : 0.16;
    const opacity = i => (rank.length < 2 ? top : top - ((top - 0.04) * rank.indexOf(i)) / (rank.length - 1));
    const slivers = [];
    cells.forEach((c, i) => {
      const g = lay.cells[i], share = (c.value / total) * 100, focal = i === focalIdx, w = g.w, h = g.h;
      const fill = focal ? skin.accentA(0.16) : skin.inkA(opacity(i));
      body += `        <rect x="${g.x}" y="${g.y}" width="${w}" height="${h}" rx="2" fill="${skin.paper}"/>\n        <rect x="${g.x}" y="${g.y}" width="${w}" height="${h}" rx="2" data-share="${(Math.round(share * 100) / 100).toFixed(2)}" fill="${fill}" stroke="${focal ? skin.accent : skin.inkA(0.3)}" stroke-width="${focal ? 1.5 : 1}"/>\n`;
      const value = `${nf(c.value)}${unit ? ` ${unit}` : ''}`;
      if (w >= 88 && h >= 56) {
        const large = w >= 200 && h >= 120, size = large ? 14 : w >= 140 ? 13 : 12;
        let nameSize = size; while (nameSize > 11 && sansW(c.label, nameSize) > w - 32) nameSize -= 1;
        let line = large ? `${value} · ${pct(share)} del total` : `${value} · ${pct(share)}`;
        if (monoW(line, 9) > w - 32) line = value;
        body += T(skin, g.x + 16, g.y + 28, cap(c.label, nameSize, w - 32), { sans: true, size: nameSize, weight: 600, fill: skin.ink }) + T(skin, g.x + 16, g.y + 46, clip(line, Math.floor((w - 32) / (9 * 0.62))), { size: 9 });
      } else if (w >= 36 && h >= 28) {
        body += T(skin, g.x + 8, g.y + 20, (c.abbr || c.label.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 3)).toUpperCase(), { size: 10, weight: 600, fill: skin.ink });
        slivers.push({ c, share, value, small: true });
      } else {
        const mark = w >= 12 && h >= 12;
        if (mark) { const cy = g.y + Math.min(24, h / 2); body += `        <circle cx="${g.x + w / 2}" cy="${cy}" r="5" fill="${skin.ink}"/>\n${T(skin, g.x + w / 2, cy + 3, 'i', { sans: true, size: 7, weight: 600, fill: skin.paper, anchor: 'middle' })}`; }
        slivers.push({ c, share, value, mark });
      }
    });
    const f = cells[focalIdx];
    if (f) items.push({ kind: 'rect', fill: skin.accentA(0.16), stroke: skin.accent, sw: 1.5, label: `${f.label} · la parte focal` });
    if (rank.length) items.push({ kind: 'rect', fill: skin.inkA(top), stroke: skin.inkA(0.3), label: `${f ? 'Otras celdas' : 'Celdas'} · mayor contraste = mayor área` });
    for (const s of slivers) items.push(s.small ? { kind: 'rect', fill: skin.inkA(0.06), stroke: skin.inkA(0.3), label: `${s.c.label} · ${s.value}, ${pct(s.share)}` } : { kind: s.mark ? 'info' : 'rect', fill: skin.inkA(0.04), stroke: skin.inkA(0.3), label: `${s.c.label} · ${s.value}, ${pct(s.share)} — demasiado pequeña para etiquetar` });
    note = `ÁREA = ${str(input.encodes, 24) || 'VALOR'}${input.source ? ` · ${str(input.source, 70)}` : ''} · TOTAL ${nf(total)}${unit ? ` ${unit}` : ''}`;
  }
  const lg = legend(skin, items, 1000, 462, { note });
  body += lg.markup;
  return done(skin, input, 1000, Math.max(500, lg.bottom + 4), 'Mapa de árbol', `Mapa de árbol con ${cells.length} celdas donde el área es ${str(input.encodes, 24) || 'el valor'}: ${cells.map(c => c.label).join(', ')}.`, body, warnings);
}

/* ------------------------------------------------------------------ heatmap (type-heatmap.md) */
const RAMP = [0.07, 0.14, 0.22, 0.29, 0.36, 0.43, 0.51, 0.65];
function renderHeatmap(input, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [], unit = str(input.unit, 4);
  let rows = arr(input.rows).map((r, i) => ({ id: uid(r, i), label: str(r.label, 22) || '—' })), cols = arr(input.cols).map((c, i) => ({ id: uid(c, i), label: str(c.label, 14) || '—' }));
  if (rows.length > 7) { warnings.push('Más de 7 filas: solo se dibujan 7.'); rows = rows.slice(0, 7); }
  if (cols.length > 8) { warnings.push('Más de 8 columnas: solo se dibujan 8.'); cols = cols.slice(0, 8); }
  const rowIds = new Set(rows.map(r => r.id)), colIds = new Set(cols.map(c => c.id)), map = new Map();
  for (const c of arr(input.cells)) {
    const v = fin(c.value, NaN);
    if (!rowIds.has(String(c.row)) || !colIds.has(String(c.col))) continue;
    if (!Number.isFinite(v) || v < 0) { warnings.push('Se omiten valores no numéricos o negativos.'); continue; }
    map.set(`${c.row}|${c.col}`, { v, focal: !!c.focal });
  }
  let focalKey = null;
  for (const [k, c] of map) if (c.focal) { if (focalKey) warnings.push('Más de 1 celda focal: solo la primera usa el acento.'); else focalKey = k; }
  const missing = rows.length * cols.length - map.size;
  if (rows.length && cols.length && missing) warnings.push(`Faltan ${missing} celda(s) del cuadro; se dibujan como «n/d».`);
  const C = Math.max(1, cols.length), cw = Math.min(140, Math.max(80, Math.floor((720 - 4 * (C - 1)) / C / 4) * 4)), ch = rows.length > 6 ? 48 : 56, gx = 160, gy = 64;
  const gridB = gy + Math.max(1, rows.length) * (ch + 4) - 4, gridR = gx + C * (cw + 4) - 4;
  const plain = [...map].filter(([k]) => k !== focalKey).map(([, c]) => c.v), maxV = Math.max(1e-9, ...plain), minV = plain.length ? Math.min(...plain) : 0;
  const op = v => Math.max(0.07, Math.min(0.65, (v / maxV) * 0.65));
  let body = `        <text transform="rotate(-90 24 ${num((gy + gridB) / 2)})" x="24" y="${num((gy + gridB) / 2)}" fill="${skin.muted}" font-size="7" font-family="${MONO}" letter-spacing="0.14em" text-anchor="middle">${esc(str(input.rowAxis, 24).toUpperCase())}</text>\n`;
  body += T(skin, (gx + gridR) / 2, 36, str(input.colAxis, 30).toUpperCase(), { size: 7, ls: '0.14em', anchor: 'middle' });
  cols.forEach((c, j) => { body += T(skin, gx + j * (cw + 4) + cw / 2, 52, clip(c.label, Math.floor((cw - 8) / (9 * 0.76))), { size: 9, ls: '0.14em', anchor: 'middle', attrs: `data-axis="${j}" data-col="${esc(c.id)}"` }); });
  rows.forEach((r, i) => { body += T(skin, 148, gy + i * (ch + 4) + ch / 2 + 3, r.label, { size: 9, fill: skin.ink, anchor: 'end', attrs: `data-row-label="${esc(r.id)}"` }); });
  rows.forEach((r, i) => cols.forEach((c, j) => {
    const x = gx + j * (cw + 4), y = gy + i * (ch + 4), key = `${r.id}|${c.id}`, cell = map.get(key), ty = y + ch / 2 + 3;
    if (!cell) { body += `        <rect x="${x}" y="${y}" width="${cw}" height="${ch}" fill="none" stroke="${skin.inkA(0.2)}" stroke-width="1" stroke-dasharray="4,3"/>\n${T(skin, x + cw / 2, ty, 'n/d', { anchor: 'middle' })}`; return; }
    const focal = key === focalKey, o = op(cell.v);
    body += `        <rect x="${x}" y="${y}" width="${cw}" height="${ch}" fill="${skin.paper}"/>\n        <rect data-row="${esc(r.id)}" data-col="${esc(c.id)}" data-value="${num(cell.v)}"${focal ? ' data-focal="true"' : ''} x="${x}" y="${y}" width="${cw}" height="${ch}" fill="${focal ? skin.accentA(0.85) : skin.inkA(o)}"${focal ? ` stroke="${skin.accent}" stroke-width="1.2"` : ''}/>\n`;
    body += T(skin, x + cw / 2, ty, `${nf(cell.v)}${unit}`, { anchor: 'middle', fill: focal || o >= 0.4 ? skin.paper : skin.ink });
  }));
  if (!rows.length || !cols.length) body += emptyNote(skin, 560, 200);
  const ly = gridB + 22, focalCell = focalKey ? map.get(focalKey) : null;
  body += `        <line x1="40" y1="${ly}" x2="960" y2="${ly}" stroke="${skin.inkA(0.1)}" stroke-width="0.8"/>\n` + T(skin, 40, ly + 16, 'LEGEND', { ls: '0.18em' });
  if (input.source) body += T(skin, 960, ly + 16, clip(str(input.source, 110).toUpperCase(), 110), { ls: '0.06em', anchor: 'end' });
  body += T(skin, 116, ly + 14, 'BAJO', { size: 7.5, anchor: 'end' }) + T(skin, 298, ly + 14, 'ALTO', { size: 7.5 });
  RAMP.forEach((o, k) => { body += `        <rect x="${120 + k * 22}" y="${ly + 4}" width="20" height="12" fill="${skin.paper}"/><rect x="${120 + k * 22}" y="${ly + 4}" width="20" height="12" fill="${skin.inkA(o)}"/>\n`; });
  if (focalCell) {
    const [fr, fc] = focalKey.split('|');
    body += `        <rect x="360" y="${ly + 4}" width="20" height="12" fill="${skin.paper}"/><rect x="360" y="${ly + 4}" width="20" height="12" fill="${skin.accentA(0.85)}" stroke="${skin.accent}" stroke-width="1"/>\n`
      + T(skin, 388, ly + 14, clip(`${rows.find(r => r.id === fr)?.label} · ${cols.find(c => c.id === fc)?.label} · ${nf(focalCell.v)}${unit}${input.focalNote ? ` — ${str(input.focalNote, 60)}` : ''}`, 90), { sans: true, size: 8.5 });
  }
  body += T(skin, 40, ly + 36, plain.length ? `ESCALA NO FOCAL: ${nf(minV)}–${nf(maxV)}${unit} · RAMPA ÚNICA DE TINTA${focalCell ? ' · EL ACENTO ES EDITORIAL, NO UN RANGO DE DATOS' : ''}` : 'RAMPA ÚNICA DE TINTA', { ls: '0.06em' });
  return done(skin, input, 1000, Math.max(500, ly + 62), 'Mapa de calor', `Mapa de calor de ${rows.length} filas (${rows.map(r => r.label).join(', ')}) por ${cols.length} columnas (${cols.map(c => c.label).join(', ')}).`, body, warnings);
}

/* ------------------------------------------------------------------ line (type-line.md) */
function renderLine(input, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [], pal = SERIES[skinName];
  let series = arr(input.series).map((s, i) => ({ id: uid(s, i), name: str(s.name, 20) || '—', focal: !!s.focal }));
  if (series.length > 5) { warnings.push('Más de 5 series: solo se dibujan 5.'); series = series.slice(0, 5); }
  const focalIdx = series.findIndex(s => s.focal);
  if (series.filter(s => s.focal).length > 1) warnings.push('Más de 1 serie en acento: solo la primera.');
  const byId = new Map(series.map(s => [s.id, s])), xs = [], data = new Map(series.map(s => [s.id, new Map()]));
  for (const p of arr(input.points)) {
    const s = byId.get(String(p.series)), xl = str(p.x, 10), v = fin(p.value, NaN);
    if (!s || !xl || !Number.isFinite(v)) continue;
    if (!xs.includes(xl)) xs.push(xl);
    data.get(s.id).set(xl, v);
  }
  if (xs.length > 12) { warnings.push('Más de 12 puntos en X: solo se dibujan 12.'); xs.length = 12; }
  const vals = series.flatMap(s => xs.map(x => data.get(s.id).get(x)).filter(v => v !== undefined)), dom = niceDomain(vals.length ? Math.min(...vals) : 0, vals.length ? Math.max(...vals) : 100), y = yOf(dom);
  const pitch = xs.length > 1 ? 840 / (xs.length - 1) : 0, px = i => Math.round(xs.length > 1 ? FR.L + i * pitch : 500);
  let body = axisY(skin, dom, input.yTitle);
  xs.forEach((x, i) => { body += T(skin, px(i), 440, clip(x, Math.max(3, Math.floor(Math.max(40, pitch - 6) / (9 * 0.62)))), { size: 9, anchor: 'middle' }); });
  const segments = s => { const segs = []; let cur = []; xs.forEach((x, i) => { const v = data.get(s.id).get(x); if (v === undefined) { if (cur.length) segs.push(cur); cur = []; } else cur.push([px(i), y(v)]); }); if (cur.length) segs.push(cur); return segs; };
  const colorOf = new Map(); let k = 0;
  series.forEach((s, i) => { if (i !== focalIdx) colorOf.set(s.id, pal[k++ % pal.length]); });
  series.forEach((s, i) => {
    if (i === focalIdx) return;
    for (const seg of segments(s)) body += seg.length === 1 ? `        <circle cx="${seg[0][0]}" cy="${seg[0][1]}" r="2.5" fill="${colorOf.get(s.id)}"/>\n` : `        <polyline points="${seg.map(p => p.join(',')).join(' ')}" fill="none" stroke="${colorOf.get(s.id)}" stroke-width="1.2" stroke-linejoin="round"/>\n`;
  });
  if (focalIdx >= 0) {
    const segs = segments(series[focalIdx]);
    for (const seg of segs) if (seg.length > 1) body += `        <polygon points="${seg.map(p => p.join(',')).join(' ')} ${seg[seg.length - 1][0]},${FR.B} ${seg[0][0]},${FR.B}" fill="${skin.accentA(0.06)}"/>\n`;
    for (const seg of segs) if (seg.length > 1) body += `        <polyline points="${seg.map(p => p.join(',')).join(' ')}" fill="none" stroke="${skin.accent}" stroke-width="1.8" stroke-linejoin="round"/>\n`;
    for (const seg of segs) for (const p of seg) body += `        <circle cx="${p[0]}" cy="${p[1]}" r="4" fill="${skin.accent}"/>\n`;
  }
  if (!xs.length) body += emptyNote(skin, 520, 230);
  const lgItems = [...(focalIdx >= 0 ? [{ kind: 'line', stroke: skin.accent, sw: 1.8, dot: true, label: `${series[focalIdx].name} · foco` }] : []), ...series.filter((s, i) => i !== focalIdx).map(s => ({ kind: 'line', stroke: colorOf.get(s.id), label: s.name }))];
  const lg = legend(skin, lgItems, 1000, 462);
  body += lg.markup;
  return done(skin, input, 1000, Math.max(500, lg.bottom + 4), 'Líneas', `Gráfica de líneas con ${series.length} series (${series.map(s => s.name).join(', ')}) a lo largo de ${xs.length} periodos${xs.length ? `, de ${xs[0]} a ${xs[xs.length - 1]}` : ''}.`, body, warnings);
}

/* ------------------------------------------------------------------ scatter (type-scatter.md) */
function renderScatter(input, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [];
  let pts = arr(input.points).map(p => ({ label: str(p.label, 14), x: fin(p.x, NaN), y: fin(p.y, NaN), focal: !!p.focal, show: !!p.show })).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length > 30) { warnings.push('Más de 30 puntos: solo se dibujan 30.'); pts = pts.slice(0, 30); }
  if (pts.filter(p => p.focal).length > 1) warnings.push('Más de 1 punto en acento.');
  const dm = vs => { const lo = Math.min(...vs), hi = Math.max(...vs); return niceDomain(lo, hi, lo >= 0 && lo <= hi * 0.5); };
  const xd = pts.length ? dm(pts.map(p => p.x)) : niceDomain(0, 100), yd = pts.length ? dm(pts.map(p => p.y)) : niceDomain(0, 100), X = xOf(xd), Y = yOf(yd);
  let body = axisY(skin, yd, input.yTitle);
  for (const v of xd.ticks) if (v > xd.lo) body += `        <line x1="${X(v)}" y1="${FR.T}" x2="${X(v)}" y2="${FR.B}" stroke="${skin.inkA(0.08)}" stroke-width="0.8"/>\n`;
  for (const v of xd.ticks) body += T(skin, X(v), 440, nf(v), { anchor: 'middle' });
  if (input.xTitle) body += T(skin, 520, 456, str(input.xTitle, 40).toUpperCase(), { size: 7, ls: '0.14em', anchor: 'middle' });
  let trendOn = false, r = 0;
  if (input.trend === 'auto' && pts.length >= 5) {
    const n = pts.length, mx = pts.reduce((t, p) => t + p.x, 0) / n, my = pts.reduce((t, p) => t + p.y, 0) / n;
    const sxx = pts.reduce((t, p) => t + (p.x - mx) ** 2, 0), syy = pts.reduce((t, p) => t + (p.y - my) ** 2, 0), sxy = pts.reduce((t, p) => t + (p.x - mx) * (p.y - my), 0);
    r = sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
    if (Math.abs(r) >= 0.5) {
      const slope = sxy / sxx, a = my - slope * mx, xa = Math.min(...pts.map(p => p.x)), xb = Math.max(...pts.map(p => p.x)), ya = a + slope * xa, yb = a + slope * xb;
      if (ya >= yd.lo && ya <= yd.hi && yb >= yd.lo && yb <= yd.hi) { trendOn = true; body += `        <line x1="${X(xa)}" y1="${Y(ya)}" x2="${X(xb)}" y2="${Y(yb)}" stroke="${skin.inkA(0.25)}" stroke-width="1" stroke-dasharray="4,3"/>\n`; }
    } else warnings.push(`Tendencia omitida: correlación débil (r = ${nf(r)}); una recta forzada sería deshonesta.`);
  }
  const order = [...pts.keys()].sort((a, b) => Number(pts[a].focal) - Number(pts[b].focal)), geo = pts.map(p => ({ cx: X(p.x), cy: Y(p.y), r: p.focal ? 6 : 5 }));
  for (const i of order) { const g = geo[i], p = pts[i]; body += `        <circle cx="${g.cx}" cy="${g.cy}" r="${g.r}" fill="${skin.paper}"/>\n        <circle cx="${g.cx}" cy="${g.cy}" r="${g.r}" fill="${p.focal ? skin.accentA(0.15) : skin.mutedA(0.2)}" stroke="${p.focal ? skin.accent : skin.muted}" stroke-width="${p.focal ? 1.2 : 1}"/>\n`; }
  const wanted = pts.map((p, i) => i).filter(i => pts[i].label && (pts[i].focal || pts[i].show)), taken = [];
  if (wanted.length > 3) warnings.push('Solo se etiquetan 3 puntos (el foco y 2 atípicos).');
  const hits = (a, b) => a.x < b.x + b.w + 2 && a.x + a.w + 2 > b.x && a.y < b.y + b.h + 2 && a.y + a.h + 2 > b.y;
  for (const i of wanted.slice(0, 3)) {
    const g = geo[i], text = pts[i].label.toUpperCase(), w = Math.ceil((monoW(text, 8, 0.06) + 12) / 4) * 4, h = 12, gap = g.r + 5;
    const cands = [{ x: g.cx + gap, y: g.cy - 6 }, { x: g.cx - gap - w, y: g.cy - 6 }, { x: g.cx - w / 2, y: g.cy - gap - h }, { x: g.cx - w / 2, y: g.cy + gap }];
    const ok = c => c.x >= FR.L + 2 && c.x + w <= FR.R + 36 && c.y >= FR.T - 8 && c.y + h <= FR.B && !taken.some(t => hits({ ...c, w, h }, t)) && !geo.some(o => o !== g && hits({ ...c, w, h }, { x: o.cx - o.r, y: o.cy - o.r, w: 2 * o.r, h: 2 * o.r }));
    const c = cands.find(ok) || cands[0]; taken.push({ ...c, w, h });
    body += `        <rect x="${c.x}" y="${c.y}" width="${w}" height="${h}" rx="2" fill="${skin.paper}"/>\n${T(skin, c.x + w / 2, c.y + 9, text, { anchor: 'middle', ls: '0.06em', fill: pts[i].focal ? skin.accent : skin.muted })}`;
  }
  if (!pts.length) body += emptyNote(skin, 520, 230);
  const f = pts.find(p => p.focal), items = [];
  if (f) items.push({ kind: 'circle', r: 6, fill: skin.accentA(0.15), stroke: skin.accent, sw: 1.2, label: `${f.label || 'Punto'} · foco` });
  items.push({ kind: 'circle', r: 5, fill: skin.mutedA(0.2), stroke: skin.muted, label: str(input.pointLabel, 28) || 'Punto' });
  if (trendOn) items.push({ kind: 'line', stroke: skin.inkA(0.25), sw: 1, dash: true, label: `Tendencia (r = ${nf(r)})` });
  const lg = legend(skin, items, 1000, 462);
  body += lg.markup;
  return done(skin, input, 1000, Math.max(500, lg.bottom + 4), 'Dispersión', `Gráfica de dispersión con ${pts.length} puntos${input.xTitle ? `: ${str(input.xTitle, 40)} frente a ${str(input.yTitle, 40)}` : ''}.`, body, warnings);
}

/* ------------------------------------------------------------------ radar (type-radar.md) */
function renderRadar(input, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [], pal = SERIES[skinName], cx = 500, cy = 240, R = 160, max = fin(input.max, 10) > 0 ? fin(input.max, 10) : 10;
  let axes = arr(input.axes).map((a, i) => ({ id: uid(a, i), label: str(a.label, 24) || '—' })), series = arr(input.series).map((s, i) => ({ id: uid(s, i), name: str(s.name, 24) || '—', focal: !!s.focal }));
  if (axes.length > 5) { warnings.push('Más de 5 ejes: solo se dibujan 5 (o usa una tabla comparativa).'); axes = axes.slice(0, 5); }
  if (series.length > 5) { warnings.push('Más de 5 series: solo se dibujan 5.'); series = series.slice(0, 5); }
  if (axes.length && axes.length < 3) warnings.push('Un radar necesita al menos 3 ejes.');
  if (series.length === 2) warnings.push('Con 2 series una barra comparativa lee mejor que un radar.');
  const focalIdx = series.findIndex(s => s.focal);
  if (series.filter(s => s.focal).length > 1) warnings.push('Más de 1 serie en acento: solo la primera.');
  const N = axes.length, ang = i => -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, N), pt = (i, f) => [cx + f * R * Math.cos(ang(i)), cy + f * R * Math.sin(ang(i))], P = ([x, y]) => `${Math.round(x)},${Math.round(y)}`;
  const score = new Map();
  for (const v of arr(input.scores)) { const x = fin(v.value, NaN); if (Number.isFinite(x)) score.set(`${v.series}|${v.axis}`, x); }
  let body = '', items = [];
  if (N >= 3) {
    for (const f of [0.2, 0.4, 0.6, 0.8, 1]) body += `        <polygon points="${axes.map((a, i) => P(pt(i, f))).join(' ')}" fill="none" stroke="${skin.inkA(f === 1 ? 0.2 : 0.1)}" stroke-width="${f === 1 ? 1 : 0.8}"/>\n`;
    axes.forEach((a, i) => { const [x, y] = pt(i, 1); body += `        <line x1="${cx}" y1="${cy}" x2="${Math.round(x)}" y2="${Math.round(y)}" stroke="${skin.inkA(0.2)}" stroke-width="1"/>\n`; });
    axes.forEach((a, i) => {
      const [x, y] = pt(i, 1 + 18 / R), c = Math.cos(ang(i)), s = Math.sin(ang(i)), anchor = Math.abs(c) < 0.2 ? 'middle' : c > 0 ? 'start' : 'end';
      body += T(skin, x, y + (s < -0.5 ? -2 : s > 0.5 ? 12 : 4), a.label, { sans: true, size: 11, weight: 600, fill: skin.ink, anchor });
    });
    for (const f of [1, 0.8, 0.6, 0.4, 0.2]) body += T(skin, cx - 6, cy - R * f + 2, nf(max * f), { anchor: 'end' });
    const sc = series.map((s, i) => ({ s, i, vals: axes.map(a => Math.min(max, Math.max(0, score.get(`${s.id}|${a.id}`) ?? 0))) }));
    for (const e of sc) {
      if (axes.some(a => !score.has(`${e.s.id}|${a.id}`))) warnings.push(`Faltan valores de «${e.s.name}»; se tratan como 0.`);
      if (axes.some(a => (score.get(`${e.s.id}|${a.id}`) ?? 0) > max)) warnings.push(`«${e.s.name}» supera la escala ${nf(max)}; se recorta.`);
    }
    const area = vals => vals.reduce((t, v, i) => { const [x1, y1] = pt(i, v / max), [x2, y2] = pt((i + 1) % N, vals[(i + 1) % N] / max); return t + Math.abs((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)); }, 0);
    const colorOf = new Map(); let k = 0; series.forEach((s, i) => { if (i !== focalIdx) colorOf.set(s.id, pal[k++ % pal.length]); });
    const poly = (e, color, w) => `        <polygon points="${e.vals.map((v, i) => P(pt(i, v / max))).join(' ')}" fill="${rgba(color, skin.dark ? 0.22 : 0.18)}" stroke="${color}" stroke-width="${w}"/>\n`;
    for (const e of sc.filter(e => e.i !== focalIdx).sort((a, b) => area(a.vals) - area(b.vals))) body += poly(e, colorOf.get(e.s.id), 1.5);
    const fe = sc.find(e => e.i === focalIdx);
    if (fe) { body += poly(fe, skin.accent, 1.8); fe.vals.forEach((v, i) => { const [x, y] = pt(i, v / max); body += `        <circle cx="${Math.round(x)}" cy="${Math.round(y)}" r="4" fill="${skin.accent}"/>\n`; }); }
    const key = (s, i) => { const c = i === focalIdx ? skin.accent : colorOf.get(s.id); return { kind: 'rect', h: 8, sharp: true, fill: rgba(c, skin.dark ? 0.22 : 0.18), stroke: c, sw: 1.5, label: i === focalIdx ? `${s.name} · foco` : s.name }; };
    items = [...series.map((s, i) => [s, i]).filter(([, i]) => i === focalIdx), ...series.map((s, i) => [s, i]).filter(([, i]) => i !== focalIdx)].map(([s, i]) => key(s, i));
  } else body += emptyNote(skin, 500, 240, 'Añade al menos 3 ejes y 1 serie.');
  const lg = legend(skin, items, 1000, 456, { aside: str(input.note, 90) });
  body += lg.markup;
  return done(skin, input, 1000, Math.max(500, lg.bottom + 8), 'Radar', `Gráfica radar que compara ${series.map(s => s.name).join(', ')} en ${N} criterios (${axes.map(a => a.label).join(', ')}) sobre una escala de 0 a ${nf(max)}.`, body, warnings);
}

/* ------------------------------------------------------------------ polar (type-polar.md) */
function renderPolar(input, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [], cx = 500, cy = 230, R = 160, r3 = n => Math.round(n * 1000) / 1000;
  let cats = arr(input.categories).map(c => ({ label: str(c.label, 20) || '—', value: fin(c.value), focal: !!c.focal }));
  if (cats.length > 8) { warnings.push('Más de 8 categorías: solo se dibujan 8.'); cats = cats.slice(0, 8); }
  if (cats.length && cats.length < 4) warnings.push('Una gráfica polar necesita de 4 a 8 categorías.');
  if (cats.some(c => c.value < 0)) { warnings.push('Los valores negativos no caben en la escala polar; se dibujan como 0.'); cats.forEach(c => { c.value = Math.max(0, c.value); }); }
  const top = Math.max(0, ...cats.map(c => c.value)), max = fin(input.max) > 0 ? fin(input.max) : niceMax(top || 1);
  if (cats.some(c => c.value > max)) warnings.push(`Hay valores sobre la escala máxima ${nf(max)}; se recortan.`);
  if (cats.filter(c => c.focal).length > 1) warnings.push('Más de 1 categoría en acento: solo la primera.');
  const focalIdx = cats.findIndex(c => c.focal), N = Math.max(1, cats.length), ang = i => -Math.PI / 2 + (2 * Math.PI * i) / N;
  const unit = str(input.unit, 28), note = str(input.note, 110), slug = slugify(input.title);
  let body = `      <rect data-polar-background width="100%" height="100%" fill="${skin.paper}"/>\n`;
  body += T(skin, 40, 28, `${unit ? `${unit.toUpperCase()} · ` : 'ESCALA '}0–${nf(max)}`, { ls: '0.14em' });
  [0.2, 0.4, 0.6, 0.8, 1].forEach(f => { body += `      <circle data-polar-ring cx="${cx}" cy="${cy}" r="${R * f}" fill="none" stroke="${skin.inkA(f === 1 ? 0.2 : 0.1)}" stroke-width="0.8"/>\n`; });
  cats.forEach((c, i) => { body += `      <line data-polar-spoke data-polar-index="${i}" x1="${cx}" y1="${cy}" x2="${r3(cx + R * Math.cos(ang(i)))}" y2="${r3(cy + R * Math.sin(ang(i)))}" stroke="${skin.inkA(0.16)}" stroke-width="0.8"/>\n`; });
  [0.2, 0.4, 0.6, 0.8, 1].forEach(f => { body += T(skin, cx - 8, cy - R * f + 3, nf(max * f), { anchor: 'end' }); });
  body += T(skin, cx + 8, cy + 3, '0');
  const groups = cats.map((c, i) => {
    const focal = i === focalIdx, v = Math.min(max, c.value), rr = (R * v) / max, co = Math.cos(ang(i)), si = Math.sin(ang(i)), color = focal ? skin.accent : skin.muted;
    const at = d => [r3(cx + d * co), r3(cy + d * si)], [ex, ey] = at(rr), [lx, ly] = at(R + 28), [vx, vy] = at(R + 44);
    const anchor = Math.abs(co) < Math.sin(Math.PI / 12) ? 'middle' : co > 0 ? 'start' : 'end', dy = anchor === 'middle' ? 0 : Math.abs(si) < 0.1 ? 16 : si > 0 ? 12 : 0;
    return `      <g data-polar-category="${esc(c.label)}" data-polar-index="${i}" data-polar-value="${num(c.value)}"${focal ? ' data-polar-focal="true"' : ''}>\n`
      + (v > 0 ? `        <line data-polar-ray x1="${cx}" y1="${cy}" x2="${ex}" y2="${ey}" stroke="${color}" stroke-width="${focal ? 2.4 : 2}"/>\n        <circle data-polar-marker cx="${ex}" cy="${ey}" r="${focal ? 5 : 4}" fill="${skin.paper}" stroke="${color}" stroke-width="1.2"/>\n` : '')
      + T(skin, lx, ly, c.label, { sans: true, size: 11, weight: 600, fill: skin.ink, anchor }) + T(skin, vx, vy, nf(c.value), { anchor, dy, attrs: 'data-polar-value-label' }) + '      </g>\n';
  });
  body += groups.join('') || emptyNote(skin, cx, cy);
  body += `      <line data-polar-rule x1="40" y1="468" x2="960" y2="468" stroke="${skin.inkA(0.1)}" stroke-width="0.8"/>\n` + (note ? T(skin, 40, 488, note, { ls: '0.08em' }) : '');
  const peak = cats.reduce((b, c) => (c.value > (b?.value ?? -1) ? c : b), null), title = input.title || 'Gráfica polar';
  const desc = input.desc || `Gráfica polar en escala de 0 a ${nf(max)}${unit ? ` (${unit})` : ''}${peak ? `, con el máximo en ${peak.label}` : ''}; las categorías avanzan en sentido horario: ${cats.map(c => c.label).join(', ')}.`;
  const svg = `<svg viewBox="0 0 1000 520" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="${slug}-title ${slug}-desc"\n         data-polar-chart data-polar-cx="${cx}" data-polar-cy="${cy}" data-polar-radius="${R}" data-polar-min="0" data-polar-max="${num(max)}"\n         data-polar-start-angle="-90" data-polar-clockwise="true" data-polar-radius-encoding="linear" data-polar-inner-radius="0">\n      <title id="${slug}-title">${esc(String(title).slice(0, 60))}</title>\n      <desc id="${slug}-desc">${esc(desc)}</desc>\n\n${body}    </svg>`;
  return { width: 1000, height: 520, warnings, svg, model: input };
}

/* ------------------------------------------------------------------ sankey (type-sankey.md) */
function renderSankey(input, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [], unit = str(input.unit, 8), TOP = 120, SPAN = 340, BAR = 12, BX = { 1: 120, 2: 500, 3: 880 };
  let nodes = arr(input.nodes).map((n, i) => ({ id: uid(n, i), label: str(n.label, 20) || '—', col: [1, 2, 3].includes(Number(n.col)) ? Number(n.col) : 1 }));
  if (nodes.length > 8) { warnings.push('Más de 8 nodos: solo se dibujan 8.'); nodes = nodes.slice(0, 8); }
  const byId = new Map(nodes.map(n => [n.id, n]));
  let flows = arr(input.flows).map(f => ({ from: byId.get(String(f.from)), to: byId.get(String(f.to)), value: fin(f.value), focal: !!f.focal })).filter(f => f.from && f.to && f.value > 0);
  const contiguous = flows.filter(f => f.to.col === f.from.col + 1);
  if (contiguous.length < flows.length) warnings.push('Solo se dibujan flujos entre etapas contiguas (1→2, 2→3).');
  flows = contiguous;
  if (flows.length > 12) { warnings.push('Más de 12 flujos: solo se dibujan 12.'); flows = flows.slice(0, 12); }
  for (const n of nodes) {
    n.in = flows.filter(f => f.to === n).reduce((t, f) => t + f.value, 0); n.out = flows.filter(f => f.from === n).reduce((t, f) => t + f.value, 0);
    n.value = n.col === 1 ? n.out : n.col === 3 ? n.in : Math.max(n.in, n.out);
    if (n.col === 2 && n.in && n.out && Math.abs(n.in - n.out) > 1e-9) warnings.push(`«${n.label}» no cuadra: entran ${nf(n.in)} y salen ${nf(n.out)}.`);
  }
  if (nodes.some(n => n.value <= 0)) { warnings.push('Se omiten los nodos sin flujo.'); nodes = nodes.filter(n => n.value > 0); }
  const cols = { 1: nodes.filter(n => n.col === 1), 2: nodes.filter(n => n.col === 2), 3: nodes.filter(n => n.col === 3) };
  const reorder = (list, prev) => list.map((n, i) => { const fs = flows.filter(f => f.to === n), w = fs.reduce((t, f) => t + f.value, 0); return { n, i, b: w ? fs.reduce((t, f) => t + f.value * prev.indexOf(f.from), 0) / w : Infinity }; }).sort((a, b) => a.b - b.b || a.i - b.i).map(e => e.n);
  cols[2] = reorder(cols[2], cols[1]); cols[3] = reorder(cols[3], cols[2]);
  let body = '', height = 420;
  if (!flows.length || !nodes.length) body += emptyNote(skin, 500, 230, 'Añade nodos (etapas 1–3) y flujos entre ellos.');
  else {
    const gap = c => (c === 2 ? 32 : 16), k = Math.min(...[1, 2, 3].filter(c => cols[c].length).map(c => (SPAN - gap(c) * (cols[c].length - 1)) / cols[c].reduce((t, n) => t + n.value, 0)));
    for (const n of nodes) n.h = Math.max(4, Math.round((n.value * k) / 4) * 4);
    for (const c of [1, 2, 3]) { let y = TOP; for (const n of cols[c]) { n.x = BX[c]; n.y = y; y += n.h + gap(c); } }
    const ribbon = f => {
      const outs = flows.filter(g => g.from === f.from).sort((p, q) => p.to.y - q.to.y), ins = flows.filter(g => g.to === f.to).sort((p, q) => p.from.y - q.from.y);
      const span = (list, n) => { const before = list.slice(0, list.indexOf(f)).reduce((t, g) => t + g.value, 0); return [n.y + Math.round((n.h * before) / n.value), n.y + Math.round((n.h * (before + f.value)) / n.value)]; };
      const [s0, s1] = span(outs, f.from), [t0, t1] = span(ins, f.to), sx = f.from.x + BAR, tx = f.to.x, mx = (sx + tx) / 2;
      return { f, d: `M${sx},${s0} C${mx},${s0} ${mx},${t0} ${tx},${t0} L${tx},${t1} C${mx},${t1} ${mx},${s1} ${sx},${s1} Z`, thin: Math.min(s1 - s0, t1 - t0) };
    };
    const rs = flows.map(ribbon);
    [[1, input.head1], [2, input.head2], [3, input.head3]].forEach(([c, h]) => { if (h) body += T(skin, BX[c] + 4, 76, str(h, 24).toUpperCase(), { anchor: 'middle', ls: '0.14em' }); });
    for (const r of rs.filter(r => !r.f.focal)) body += `        <path d="${r.d}" fill="${skin.mutedA(0.18)}"/>\n`;
    for (const r of rs.filter(r => r.f.focal)) body += `        <path d="${r.d}" fill="${skin.accentA(0.28)}"/>\n`;
    if (rs.some(r => r.thin < 4)) warnings.push('Hay flujos de menos de 4 px: agrúpalos en un flujo «Otros».');
    if (rs.filter(r => r.f.focal).length > 4) warnings.push('Demasiados flujos en acento.');
    for (const n of nodes) body += `        <rect x="${n.x}" y="${n.y}" width="${BAR}" height="${n.h}" fill="${skin.ink}"/>\n`;
    const val = n => `${nf(n.value)}${unit ? ` ${unit}` : ''}`;
    for (const c of [1, 3]) {
      let last = -Infinity;
      for (const n of cols[c]) {
        const m = Math.max(n.y + n.h / 2, last + 30), ax = c === 1 ? n.x - 16 : n.x + BAR + 16, anchor = c === 1 ? 'end' : 'start'; last = m;
        body += T(skin, ax, m - 6, n.label, { sans: true, size: 12, weight: 600, fill: skin.ink, anchor }) + T(skin, ax, m + 10, val(n), { size: 9, anchor });
      }
    }
    for (const n of cols[2]) body += T(skin, n.x + 4, n.y - 20, cap(n.label, 12, 200), { sans: true, size: 12, weight: 600, fill: skin.ink, anchor: 'middle' }) + T(skin, n.x + 4, n.y - 4, val(n), { size: 9, anchor: 'middle' });
    height = Math.max(...nodes.map(n => n.y + n.h), TOP + 200) + 36;
  }
  const items = [{ kind: 'rect', h: 8, fill: skin.mutedA(0.18), stroke: skin.muted, label: 'Flujo' }];
  if (flows.some(f => f.focal)) items.push({ kind: 'rect', h: 8, fill: skin.accentA(0.28), stroke: skin.accent, label: str(input.focalLabel, 30) || 'Flujo foco' });
  items.push({ kind: 'rect', h: 8, fill: skin.ink, label: 'Nodo · total de la etapa' });
  const lg = legend(skin, items, 1000, height, { aside: str(input.note, 90) });
  body += lg.markup;
  return done(skin, input, 1000, lg.bottom + 28, 'Sankey', `Diagrama Sankey con ${nodes.length} nodos y ${flows.length} flujos: ${nodes.map(n => n.label).join(', ')}.`, body, warnings);
}

/* ------------------------------------------------------------------ registry entries: samples + specs for the generic editor */
const yTitleField = (label = 'Título del eje Y', max = 30) => ({ key: 'yTitle', label, max });
const focalCol = { key: 'focal', label: 'Foco (acento)', short: 'Foco', type: 'check' };

export const KINDS_CHARTS = {
  waterfall: { label: 'Cascada (waterfall)', render: renderWaterfall,
    sample: { kind: 'waterfall', title: 'Puente del presupuesto cloud · FY25 → FY26', eyebrow: 'Cascada · Diagram Design', desc: 'Cascada que lleva el gasto cloud de 240 mil dólares al mes en FY25 a 236 en FY26, con el ahorro por niveles de almacenamiento como mayor reducción.', yTitle: 'Gasto cloud · k$ / mes',
      bars: [{ id: 'b1', label: 'Base FY25', type: 'total', value: 240 }, { id: 'b2', label: 'Plantilla', type: 'delta', value: 64 }, { id: 'b3', label: 'Reservadas', type: 'delta', value: -38 }, { id: 'b4', label: 'Cargas ML', type: 'delta', value: 22 }, { id: 'b5', label: 'Almacenamiento', type: 'delta', value: -52, focal: true }, { id: 'b6', label: 'Plan FY26', type: 'total', value: 236 }] },
    spec: { fields: [yTitleField()], lists: [{ key: 'bars', title: 'Barras (recorrido de izquierda a derecha)', hint: 'Máx. 8: empieza con un total; los cambios llevan signo; el acento va en 1 puente.', max: 8, blank: { label: 'Paso', type: 'delta', value: 10 },
      cols: [{ key: 'label', label: 'Nombre', max: 18 }, { key: 'type', label: 'Tipo', type: 'select', options: [['total', 'Total'], ['delta', 'Cambio (±)'], ['subtotal', 'Subtotal']] }, { key: 'value', label: 'Valor', type: 'number' }, focalCol] }] } },

  treemap: { label: 'Mapa de árbol (treemap)', render: renderTreemap,
    sample: { kind: 'treemap', title: 'Presupuesto de ingeniería · 2026', eyebrow: 'Mapa de árbol · Diagram Design', desc: 'Mapa de árbol del presupuesto anual de ingeniería donde el área es el importe; la plataforma concentra cerca del 42 %.', unit: 'M€', encodes: 'Presupuesto', source: 'Ejemplo ilustrativo · 2026',
      cells: [{ id: 'c1', label: 'Plataforma', value: 41.5, focal: true }, { id: 'c2', label: 'Datos', value: 21 }, { id: 'c3', label: 'Producto', value: 14 }, { id: 'c4', label: 'Seguridad', value: 9.5 }, { id: 'c5', label: 'Soporte', value: 6.5 }, { id: 'c6', label: 'Diseño', value: 4.5 }, { id: 'c7', label: 'Legal', value: 2.4 }, { id: 'c8', label: 'Otros', value: 0.6 }] },
    spec: { fields: [{ key: 'unit', label: 'Unidad', max: 8 }, { key: 'encodes', label: 'El área representa', max: 24 }, { key: 'source', label: 'Fuente y fecha', max: 70 }], lists: [{ key: 'cells', title: 'Celdas', hint: 'Máx. 8 (agrupa la cola en «Otros»). El área es proporcional al valor; una celda en acento.', max: 8, blank: { label: 'Celda', value: 10 },
      cols: [{ key: 'label', label: 'Nombre', max: 22 }, { key: 'value', label: 'Valor', type: 'number' }, { key: 'abbr', label: 'Sigla (3)', max: 3 }, focalCol] }] } },

  heatmap: { label: 'Mapa de calor (heatmap)', render: renderHeatmap,
    sample: { kind: 'heatmap', title: 'La semana en que pagos se cayó', eyebrow: 'Mapa de calor · Diagram Design', desc: 'Tasa de fallos de CI por servicio y sprint: pagos se disparó al 47 % en el sprint 4 por una regresión de despliegue.', unit: '%', rowAxis: 'Servicio', colAxis: 'Sprint', source: 'Tasas de fallos ilustrativas', focalNote: 'regresión de despliegue (ya corregida)',
      rows: [{ id: 'r1', label: 'auth' }, { id: 'r2', label: 'pagos' }, { id: 'r3', label: 'api-gateway' }, { id: 'r4', label: 'facturación' }, { id: 'r5', label: 'notificaciones' }],
      cols: [{ id: 'c1', label: 'S1' }, { id: 'c2', label: 'S2' }, { id: 'c3', label: 'S3' }, { id: 'c4', label: 'S4' }, { id: 'c5', label: 'S5' }, { id: 'c6', label: 'S6' }],
      cells: [[4, 5, 6, 3, 2, 2], [3, 2, 4, 47, 12, 4], [2, 3, 3, 5, 4, 3], [6, 8, 9, 7, 5, 4], [1, 2, 2, 2, 1, 1]].flatMap((row, i) => row.map((value, j) => ({ id: `v${i + 1}${j + 1}`, row: `r${i + 1}`, col: `c${j + 1}`, value, ...(i === 1 && j === 3 ? { focal: true } : {}) }))) },
    spec: { fields: [{ key: 'unit', label: 'Unidad (tras el valor)', max: 4 }, { key: 'rowAxis', label: 'Título de filas', max: 24 }, { key: 'colAxis', label: 'Título de columnas', max: 30 }, { key: 'focalNote', label: 'Nota de la celda focal', max: 60 }, { key: 'source', label: 'Fuente / nota', max: 110 }],
      lists: [{ key: 'rows', title: 'Filas', hint: 'Máx. 7. Nombra todas: una fila omitida es un filtro invisible.', max: 7, blank: { label: 'Fila' }, cols: [{ key: 'label', label: 'Nombre', max: 22 }] },
        { key: 'cols', title: 'Columnas', hint: 'Máx. 8.', max: 8, blank: { label: 'Col' }, cols: [{ key: 'label', label: 'Nombre', max: 14 }] },
        { key: 'cells', title: 'Celdas (fila × columna)', hint: 'Una celda sin valor se dibuja como «n/d». Una sola celda focal (acento).', max: 56, blank: { value: 0 },
          cols: [{ key: 'row', label: 'Fila', type: 'ref', ref: 'rows' }, { key: 'col', label: 'Columna', type: 'ref', ref: 'cols' }, { key: 'value', label: 'Valor', type: 'number' }, focalCol] }] } },

  line: { label: 'Líneas', render: renderLine,
    sample: { kind: 'line', title: 'Altas semanales · lo orgánico lidera el crecimiento', eyebrow: 'Líneas · Diagram Design', desc: 'Altas semanales por canal (orgánico, directo y referidos) de la semana S1 a la S8.', yTitle: 'Altas / semana',
      series: [{ id: 's1', name: 'Orgánico', focal: true }, { id: 's2', name: 'Directo' }, { id: 's3', name: 'Referidos' }],
      points: [['s1', [120, 135, 148, 162, 155, 178, 195, 210]], ['s2', [80, 82, 88, 90, 86, 92, 95, 98]], ['s3', [45, 52, 48, 60, 55, 68, 62, 75]]].flatMap(([s, vals]) => vals.map((value, i) => ({ id: `${s}p${i + 1}`, series: s, x: `S${i + 1}`, value }))) },
    spec: { fields: [yTitleField()], lists: [{ key: 'series', title: 'Series', hint: 'Máx. 5. El acento va en una sola serie; el resto usa la paleta editorial.', max: 5, blank: { name: 'Serie' }, cols: [{ key: 'name', label: 'Nombre', max: 20 }, focalCol] },
      { key: 'points', title: 'Puntos', hint: 'Escribe igual la etiqueta X para alinear series; el orden X es el de primera aparición. Máx. 12 etiquetas X.', max: 60, blank: { x: '', value: 0 },
        cols: [{ key: 'series', label: 'Serie', type: 'ref', ref: 'series' }, { key: 'x', label: 'Etiqueta X', max: 10 }, { key: 'value', label: 'Valor', type: 'number' }] }] } },

  scatter: { label: 'Dispersión (scatter)', render: renderScatter,
    sample: { kind: 'scatter', title: 'Frecuencia de despliegue vs. plazo de entrega · 12 equipos', eyebrow: 'Dispersión · Diagram Design', desc: 'Doce equipos de ingeniería según su frecuencia de despliegue y su plazo de entrega; Plataforma queda en el mejor cuadrante.', xTitle: 'Despliegues por semana', yTitle: 'Plazo de entrega (días)', trend: 'auto', pointLabel: 'Equipo de ingeniería',
      points: [[2, 20, 'Legado', 1], [4, 18], [4, 16], [6, 14], [8, 12], [8, 10], [10, 8], [12, 6], [12, 10], [16, 4], [18, 3, 'Plataforma', 0, 1], [20, 2]].map(([x, y, label, show, focal], i) => ({ id: `p${i + 1}`, label: label || `Equipo ${i + 1}`, x, y, ...(show ? { show: true } : {}), ...(focal ? { focal: true } : {}) })) },
    spec: { fields: [{ key: 'xTitle', label: 'Título del eje X', max: 40 }, yTitleField('Título del eje Y', 40), { key: 'pointLabel', label: 'Nombre de los puntos (leyenda)', max: 28 }, { key: 'trend', label: 'Tendencia', type: 'select', options: [['none', 'Sin línea'], ['auto', 'Solo si la correlación es clara']] }],
      lists: [{ key: 'points', title: 'Puntos', hint: 'Máx. 30. Etiqueta solo el foco y 1–2 atípicos.', max: 30, blank: { label: 'Punto', x: 0, y: 0 },
        cols: [{ key: 'label', label: 'Nombre', max: 14 }, { key: 'x', label: 'X', type: 'number' }, { key: 'y', label: 'Y', type: 'number' }, { key: 'show', label: 'Etiquetar', short: 'Etiq.', type: 'check' }, focalCol] }] } },

  radar: { label: 'Radar (araña)', render: renderRadar,
    sample: { kind: 'radar', title: 'Almacenamiento de objetos · radar de capacidades', eyebrow: 'Radar · Diagram Design', desc: 'Radar que compara MinIO, Amazon S3, Ceph y Google Cloud Storage en cinco capacidades de almacenamiento.', max: 10, note: 'Un solo acento: la posición es la señal; el color queda para la opción recomendada.',
      axes: [{ id: 'a1', label: 'Archivos pequeños' }, { id: 'a2', label: 'Lecturas grandes' }, { id: 'a3', label: 'Escritura' }, { id: 'a4', label: 'Simplicidad operativa' }, { id: 'a5', label: 'Integración Iceberg' }],
      series: [{ id: 's1', name: 'MinIO · recomendado', focal: true }, { id: 's2', name: 'Amazon S3' }, { id: 's3', name: 'Ceph' }, { id: 's4', name: 'Google Cloud Storage' }],
      scores: [['s1', [9, 8, 9, 9, 9]], ['s2', [6, 10, 9, 5, 8]], ['s3', [7, 7, 7, 4, 6]], ['s4', [6, 9, 8, 6, 7]]].flatMap(([s, vals]) => vals.map((value, i) => ({ id: `${s}v${i + 1}`, series: s, axis: `a${i + 1}`, value }))) },
    spec: { fields: [{ key: 'max', label: 'Escala máxima', type: 'number' }, { key: 'note', label: 'Nota de la leyenda', max: 90 }],
      lists: [{ key: 'axes', title: 'Ejes (3–5)', hint: 'Todos medidos en la misma escala 0–máx.', max: 5, blank: { label: 'Eje' }, cols: [{ key: 'label', label: 'Nombre', max: 24 }] },
        { key: 'series', title: 'Series (máx. 5)', hint: 'El acento va en una sola serie.', max: 5, blank: { name: 'Serie' }, cols: [{ key: 'name', label: 'Nombre', max: 24 }, focalCol] },
        { key: 'scores', title: 'Puntuaciones (serie × eje)', hint: 'Una fila por serie y eje; lo que falte se trata como 0.', max: 25, blank: { value: 0 }, cols: [{ key: 'series', label: 'Serie', type: 'ref', ref: 'series' }, { key: 'axis', label: 'Eje', type: 'ref', ref: 'axes' }, { key: 'value', label: 'Valor', type: 'number' }] }] } },

  polar: { label: 'Polar', render: renderPolar,
    sample: { kind: 'polar', title: 'Demanda de peticiones por ventana UTC', eyebrow: 'Polar · Diagram Design', desc: 'Gráfica polar en escala de 0 a 100 % del pico diario: el máximo está en 12–15 UTC y las demás ventanas avanzan en sentido horario.', unit: '% del pico diario', max: 100, note: 'Perfil de carga normalizado ilustrativo',
      categories: [['00–03', 32], ['03–06', 18], ['06–09', 24], ['09–12', 58], ['12–15', 100, 1], ['15–18', 82], ['18–21', 76], ['21–24', 45]].map(([label, value, focal], i) => ({ id: `c${i + 1}`, label, value, ...(focal ? { focal: true } : {}) })) },
    spec: { fields: [{ key: 'unit', label: 'Unidad (cabecera)', max: 28 }, { key: 'max', label: 'Escala máxima (vacío = automática)', type: 'number' }, { key: 'note', label: 'Fuente / nota', max: 110 }],
      lists: [{ key: 'categories', title: 'Categorías (en sentido horario)', hint: '4–8; el orden es el del círculo, no se ordena por valor. La escala parte de 0.', max: 8, blank: { label: 'Categoría', value: 10 },
        cols: [{ key: 'label', label: 'Nombre', max: 20 }, { key: 'value', label: 'Valor', type: 'number' }, focalCol] }] } },

  sankey: { label: 'Sankey (flujos)', render: renderSankey,
    sample: { kind: 'sankey', title: 'Presupuesto de CI · un mes de minutos de pipeline', eyebrow: 'Sankey · Diagram Design', desc: 'Sankey de 12.000 minutos mensuales de CI que se reparten entre pruebas unitarias, E2E, build y lint, y terminan en pasados, fallidos e inestables; la ruta de reintentos inestables va en acento.', unit: 'min', head1: 'Presupuesto', head2: 'Etapa de pruebas', head3: 'Resultado', focalLabel: 'Ruta inestable · reintentos', note: 'Dos cintas en acento: los reintentos inestables gastan ~8 % del CI.',
      nodes: [{ id: 'n1', label: 'Minutos de CI', col: 1 }, { id: 'n2', label: 'Pruebas unitarias', col: 2 }, { id: 'n3', label: 'E2E', col: 2 }, { id: 'n4', label: 'Build', col: 2 }, { id: 'n5', label: 'Lint', col: 2 }, { id: 'n6', label: 'Pasados', col: 3 }, { id: 'n7', label: 'Fallidos', col: 3 }, { id: 'n8', label: 'Inestables', col: 3 }],
      flows: [['n1', 'n2', 5200], ['n1', 'n3', 4000], ['n1', 'n4', 2000], ['n1', 'n5', 800], ['n2', 'n6', 4400], ['n2', 'n8', 800, 1], ['n3', 'n6', 3800], ['n3', 'n8', 200, 1], ['n4', 'n6', 800], ['n4', 'n7', 1200], ['n5', 'n6', 400], ['n5', 'n7', 400]].map(([from, to, value, focal], i) => ({ id: `f${i + 1}`, from, to, value, ...(focal ? { focal: true } : {}) })) },
    spec: { fields: [{ key: 'unit', label: 'Unidad', max: 8 }, { key: 'head1', label: 'Cabecera etapa 1', max: 24 }, { key: 'head2', label: 'Cabecera etapa 2', max: 24 }, { key: 'head3', label: 'Cabecera etapa 3', max: 24 }, { key: 'focalLabel', label: 'Leyenda del flujo foco', max: 30 }, { key: 'note', label: 'Nota de la leyenda', max: 90 }],
      lists: [{ key: 'nodes', title: 'Nodos (máx. 8)', hint: 'Tres etapas exactas. El motor ordena los nodos para minimizar cruces y dimensiona cada barra con una sola escala.', max: 8, blank: { label: 'Nodo', col: '1' },
        cols: [{ key: 'label', label: 'Nombre', max: 20 }, { key: 'col', label: 'Etapa', type: 'select', options: [['1', 'Etapa 1'], ['2', 'Etapa 2'], ['3', 'Etapa 3']] }] },
        { key: 'flows', title: 'Flujos (máx. 12)', hint: 'Solo entre etapas contiguas. Lo que entra a un nodo intermedio debe igualar lo que sale.', max: 12, blank: { value: 0 },
          cols: [{ key: 'from', label: 'De', type: 'ref', ref: 'nodes' }, { key: 'to', label: 'A', type: 'ref', ref: 'nodes' }, { key: 'value', label: 'Cantidad', type: 'number' }, focalCol] }] } },
};
