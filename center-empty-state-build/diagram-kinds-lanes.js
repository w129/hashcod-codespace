// Extra diagram kinds (Lane/board family) for the no-AI builder. See diagram-kinds.js for the contract.
// Kinds: swimlane, deployment, nested, medallion, dp-security-matrix, kanban, story-map, journey.
// Every renderer reproduces the shipped example of the skill (assets/diagram-design/assets/example-<id>.html) from a plain data model,
// follows references/type-<id>.md and the budgets of references/layout-budget.md, never throws on partial models and escapes all text.
import { lib } from './diagram-builder.js';

const { esc, num, ceil4, SKINS, SANS, MONO, sansW, monoW, svgShell, slugify, legendStrip, roundedPath, routeGraph, treatment, treatmentSwatch, pickWidth } = lib;
const SERIF = "'Instrument Serif', serif";

/* ------------------------------------------------------------------ small shared helpers */
const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const idOf = (row, i, prefix) => String(row.id ?? `${prefix}${i + 1}`);
const skinOf = name => SKINS[name] || SKINS.light;
const HEX = /^#[0-9a-f]{6}$/i;
const hexOk = v => (HEX.test(String(v || '')) ? String(v) : '');
const lighten = hex => { const n = parseInt(hex.slice(1), 16), mix = c => Math.round(c + (255 - c) * 0.15); return `#${[n >> 16, (n >> 8) & 255, n & 255].map(c => mix(c).toString(16).padStart(2, '0')).join('')}`; };
const luminance = hex => { const n = parseInt(hex.slice(1), 16); return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255; };
const intIn = (v, lo, hi, dflt) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && v !== '' && v !== null ? Math.min(hi, Math.max(lo, n)) : dflt; };
// Refs: an empty ref means the first item (the editor's <select> shows the first option); a dangling ref skips the row.

const T = (x, y, s, { size = 12, fill, weight, anchor, ls, mono, serif, italic } = {}) =>
  `<text x="${num(x)}" y="${num(y)}" fill="${fill}" font-size="${size}"${weight ? ` font-weight="${weight}"` : ''}${italic ? ' font-style="italic"' : ''} font-family="${mono ? MONO : serif ? SERIF : SANS}"${anchor ? ` text-anchor="${anchor}"` : ''}${ls ? ` letter-spacing="${ls}"` : ''}>${esc(s)}</text>`;
const R = (x, y, w, h, { rx, fill = 'none', stroke, sw = 1, dash } = {}) =>
  `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}"${rx ? ` rx="${rx}"` : ''} fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${sw}"` : ''}${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
const L = (x1, y1, x2, y2, stroke, sw = 1, dash) =>
  `<line x1="${num(x1)}" y1="${num(y1)}" x2="${num(x2)}" y2="${num(y2)}" stroke="${stroke}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
const out = lines => lines.filter(Boolean).map(l => `        ${l}`).join('\n') + '\n';

const newCtx = () => ({ warnings: [], trimmed: false });
/** Shortens text with an ellipsis so it fits maxPx (style-guide per-character budgets). */
function fit(ctx, s, maxPx, size, isMono = false, tracking = 0) {
  s = String(s ?? '');
  const w = x => (isMono ? monoW(x, size, tracking) : sansW(x, size));
  if (w(s) <= maxPx) return s;
  ctx.trimmed = true;
  const chars = [...s];
  while (chars.length > 1 && w(`${chars.join('')}…`) > maxPx) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}
/** Word-wraps mono text into at most maxLines lines of maxPx. */
function wrap(ctx, text, maxPx, size, maxLines = 2) {
  const words = String(text ?? '').split(' ').filter(Boolean), lines = [];
  let cur = '';
  for (const word of words) {
    const next = cur ? `${cur} ${word}` : word;
    if (monoW(next, size) <= maxPx) { cur = next; continue; }
    if (cur) lines.push(cur);
    cur = fit(ctx, word, maxPx, size, true);
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) { ctx.trimmed = true; lines.length = maxLines; lines[maxLines - 1] = fit(ctx, `${lines[maxLines - 1]}…`, maxPx, size, true); }
  return lines;
}

function finish(ctx, { skin, model, width, height, fallbackTitle, fallbackDesc, body, extraDefs = '' }) {
  if (ctx.trimmed) ctx.warnings.push('Algún texto era demasiado largo y se acortó con «…».');
  let svg = svgShell({ width, height, skin, slug: slugify(model.title), title: model.title || fallbackTitle, desc: model.desc || fallbackDesc, body });
  if (extraDefs) svg = svg.replace('</defs>', `${extraDefs}\n    </defs>`);
  return { width, height, warnings: [...new Set(ctx.warnings)], svg, model };
}

/** Legend strip (same markup as lib.legendStrip) that also knows line keys; items: swatch | line | curve. */
function legendRow(skin, items, x0, x1, y, minPitch = 0) {
  let o = `        <line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" stroke="${skin.inkA(0.1)}" stroke-width="0.8"/>\n        <text x="${x0}" y="${y + 16}" fill="${skin.muted}" font-size="8" font-family="${MONO}" letter-spacing="0.18em">LEGEND</text>\n`;
  let x = x0, row = 0;
  for (const it of items) {
    const w = Math.max(minPitch, (it.line || it.curve ? 28 : 20) + sansW(it.label, 8.5) + 4 + 24);
    if (x + w > x1 && x > x0) { x = x0; row += 1; }
    const ry = y + 32 + row * 20;
    if (it.curve) o += `        <line x1="${x}" y1="${ry + 6}" x2="${x + 16}" y2="${ry + 6}" stroke="${it.color}" stroke-width="1.5"/>\n        <circle cx="${x + 8}" cy="${ry + 6}" r="3" fill="${it.color}"/>\n        <text x="${x + 24}" y="${ry + 8}" fill="${skin.muted}" font-size="8.5" font-family="${SANS}">${esc(it.label)}</text>\n`;
    else if (it.line) o += `        <line x1="${x}" y1="${ry + 6}" x2="${x + 20}" y2="${ry + 6}" stroke="${it.color}" stroke-width="1.5"/>\n        <text x="${x + 28}" y="${ry + 8}" fill="${skin.muted}" font-size="8.5" font-family="${SANS}">${esc(it.label)}</text>\n`;
    else o += `        <rect x="${x}" y="${ry}" width="14" height="10" rx="2" fill="${it.fill}" stroke="${it.stroke}" stroke-width="${it.sw || 1}"${it.dash ? ` stroke-dasharray="${it.dash}"` : ''}/>\n        <text x="${x + 20}" y="${ry + 8}" fill="${skin.muted}" font-size="8.5" font-family="${SANS}">${esc(it.label)}</text>\n`;
    x += w;
  }
  return { markup: o, rows: row + 1 };
}

/* ------------------------------------------------------------------ connectors shared by swimlane + deployment */
const inflate = (r, d) => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const segHits = (p, q, r) => Math.max(p[0], q[0]) > r.x && Math.min(p[0], q[0]) < r.x + r.w && Math.max(p[1], q[1]) > r.y && Math.min(p[1], q[1]) < r.y + r.h;
const plen = pts => pts.reduce((s, p, i) => (i ? s + Math.abs(p[0] - pts[i - 1][0]) + Math.abs(p[1] - pts[i - 1][1]) : 0), 0);
const ARROWS = { default: { color: s => s.muted, marker: 'arrow', w: 1.2 }, accent: { color: s => s.accent, marker: 'arrow-accent', w: 1.4 }, link: { color: s => s.link, marker: 'arrow-link', w: 1.2 } };

/** Draws the routed connectors (behind boxes) as lines/rounded paths. dash = dasharray used for dashed paths. */
function drawEdges(skin, edges, dash) {
  return edges.map(e => {
    const a = ARROWS[e.style] || ARROWS.default, color = a.color(skin), sw = e.dashed ? 1 : a.w;
    const dashAttr = e.dashed ? ` stroke-dasharray="${dash}"` : e.transit ? ' stroke-dasharray="4,3"' : '';
    if (e.pts.length === 2) return `<line x1="${num(e.pts[0][0])}" y1="${num(e.pts[0][1])}" x2="${num(e.pts[1][0])}" y2="${num(e.pts[1][1])}" stroke="${color}" stroke-width="${sw}"${dashAttr} marker-end="url(#${a.marker})"/>`;
    return `<path d="${roundedPath(e.pts, e.hops)}" fill="none" stroke="${color}" stroke-width="${sw}"${dashAttr} marker-end="url(#${a.marker})"/>`;
  });
}

/** Mask + mono label on a clear stretch of the connector (>=6px off the stroke, off every box, other labels and connectors). */
function placeLabels(skin, nodes, edges, extraObstacles = []) {
  const boxes = [...nodes.map(n => inflate(n, 2)), ...extraObstacles.map(r => inflate(r, 2))], placed = [], res = [];
  const others = e => edges.filter(f => f !== e).flatMap(f => f.pts.slice(1).map((p, i) => [f.pts[i], p]));
  for (const e of [...edges].sort((p, q) => plen(q.pts) - plen(p.pts))) {
    if (!e.label) continue;
    const text = e.label, w = ceil4(monoW(text, 8, 0.06) + 12), color = (ARROWS[e.style] || ARROWS.default).color(skin);
    const cands = [];
    e.pts.slice(1).forEach((q, i) => {
      const p = e.pts[i], horiz = p[1] === q[1], len = Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]);
      if (horiz && len >= w + 24) for (const f of [0.5, 0.35, 0.65]) { const cx = p[0] + (q[0] - p[0]) * f; cands.push({ rect: { x: cx - w / 2, y: p[1] - 20, w, h: 12 }, cx, y: p[1] - 11 }); cands.push({ rect: { x: cx - w / 2, y: p[1] + 8, w, h: 12 }, cx, y: p[1] + 17 }); }
      if (!horiz && len >= 28) for (const f of [0.5, 0.35, 0.65]) { const cy = p[1] + (q[1] - p[1]) * f; cands.push({ rect: { x: p[0] + 10, y: cy - 6, w, h: 12 }, cx: p[0] + 10 + w / 2, y: cy + 3 }); cands.push({ rect: { x: p[0] - 10 - w, y: cy - 6, w, h: 12 }, cx: p[0] - 10 - w / 2, y: cy + 3 }); }
    });
    const own = e.pts.slice(1).map((q, i) => [e.pts[i], q]);
    const clear = c => !boxes.some(r => overlaps(c.rect, r)) && !placed.some(r => overlaps(inflate(c.rect, 2), r)) && ![...others(e), ...own].some(([a, b]) => segHits(a, b, inflate(c.rect, 2)));
    const best = cands.find(clear);
    if (best) {
      placed.push(best.rect);
      res.push(`<rect x="${num(best.rect.x)}" y="${num(best.rect.y)}" width="${w}" height="12" rx="2" fill="${skin.paper}"/>`,
        `<text x="${num(best.cx)}" y="${num(best.y)}" fill="${color}" font-size="8" font-family="${MONO}" text-anchor="middle" letter-spacing="0.06em">${esc(text)}</text>`);
    } else e.unlabeled = true;
  }
  return res;
}

function routeWarnings(ctx, edges) {
  if (edges.some(e => e.unlabeled)) ctx.warnings.push('Alguna etiqueta no cabe sin tapar otra cosa: separa los elementos o acórtala.');
  if (edges.some(e => e.transit)) ctx.warnings.push('Una conexión pasa por detrás de un elemento (se dibuja discontinua): mueve los elementos.');
}

/* ------------------------------------------------------------------ swimlane (references/type-swimlane.md) */
function renderSwimlane(input, skinName = 'light') {
  const skin = skinOf(skinName), ctx = newCtx();
  const allLanes = list(input.lanes);
  const lanes = allLanes.slice(0, 5).map((l, i) => ({ id: idOf(l, i, 'l'), name: str(l.name, 14).toUpperCase() }));
  if (allLanes.length > 5) ctx.warnings.push('Más de 5 carriles: solo se dibujan 5.');
  const laneById = Object.fromEntries(lanes.map((l, i) => [l.id, i]));
  const allSteps = list(input.steps).map((s, i) => {
    const li = s.lane === '' || s.lane == null ? (lanes.length ? 0 : undefined) : laneById[String(s.lane)];
    return { id: idOf(s, i, 's'), lane: li, name: str(s.name, 22), sub: str(s.sub, 24), focal: !!s.focal, col: intIn(s.col, 1, 9, NaN) - 1 };
  }).filter(s => s.lane !== undefined);
  if (allSteps.length > 9) ctx.warnings.push('Más de 9 pasos: solo se dibujan 9.');
  const steps = allSteps.slice(0, 9);
  const byId = Object.fromEntries(steps.map(s => [s.id, s])), order = Object.fromEntries(steps.map((s, i) => [s.id, i]));
  const allFlows = list(input.flows).map((f, i) => ({ id: `e${String(i + 1).padStart(2, '0')}`, from: String(f.from ?? ''), to: String(f.to ?? ''), label: str(f.label, 14).toUpperCase(), style: f.style === 'accent' ? 'accent' : 'default', dashed: !!f.dashed }));
  const flows = allFlows.map(f => ({ ...f, from: f.from === '' ? steps[0]?.id : f.from, to: f.to === '' ? steps[0]?.id : f.to })).filter(f => byId[f.from] && byId[f.to] && f.from !== f.to);
  if (flows.length > 12) { ctx.warnings.push('Más de 12 conexiones: solo se dibujan 12.'); flows.length = 12; }
  // column of each step: explicit, else one right of its latest predecessor (back edges are the loops and do not count)
  const memo = {};
  const colOf = s => {
    if (Number.isFinite(s.col)) return s.col;
    if (s.id in memo) return memo[s.id];
    memo[s.id] = 0;
    const preds = flows.filter(f => f.to === s.id && order[f.from] < order[s.id]).map(f => byId[f.from]);
    return (memo[s.id] = preds.length ? 1 + Math.max(...preds.map(colOf)) : 0);
  };
  const taken = new Set();
  for (const s of steps) { let c = colOf(s); while (taken.has(`${s.lane}:${c}`)) c += 1; s.c = c; taken.add(`${s.lane}:${c}`); }
  const used = [...new Set(steps.map(s => s.c))].sort((a, b) => a - b);
  steps.forEach(s => { s.ci = used.indexOf(s.c); s.w = pickWidth(Math.max(80, sansW(s.name, 11) + 32, monoW(s.sub, 8) + 32)); s.h = 48; });
  const colW = used.map((_, ci) => Math.max(...steps.filter(s => s.ci === ci).map(s => s.w)));
  const labelNeed = Math.max(0, ...flows.filter(f => f.label && byId[f.from].lane === byId[f.to].lane).map(f => ceil4(monoW(f.label, 8, 0.06) + 12) + 28));
  const gap = ceil4(Math.min(120, Math.max(56, labelNeed)));
  const X0 = 180, TOP = 40, LH = 80;
  let cx = X0; const colX = colW.map(w => { const x = cx; cx += w + gap; return x; });
  steps.forEach(s => { s.x = colX[s.ci] + Math.floor((colW[s.ci] - s.w) / 8) * 4; s.y = TOP + s.lane * LH + 16; });
  const right = used.length ? colX[used.length - 1] + colW[used.length - 1] : X0;
  const width = Math.max(1000, ceil4(right + 40)), laneBottom = TOP + Math.max(1, lanes.length) * LH;
  const edges = routeGraph({ nodes: steps.map(s => ({ id: s.id, x: s.x, y: s.y, w: s.w, h: s.h, shape: 'box' })), edges: flows });
  const labels = placeLabels(skin, steps, edges);
  routeWarnings(ctx, edges);
  const accent = steps.filter(s => s.focal).length + edges.filter(e => e.style === 'accent').length;
  if (accent > 2) ctx.warnings.push('Más de 2 elementos en acento: el color pierde su significado.');
  if (allLanes.length && allSteps.length < list(input.steps).length) ctx.warnings.push('Algún paso apunta a un carril que no existe y se omitió.');

  const rows = [`<!-- Lane dividers -->`];
  for (let k = 0; k <= lanes.length; k++) rows.push(L(40, TOP + k * LH, width - 40, TOP + k * LH, skin.inkA(k === 0 || k === lanes.length ? 0.22 : 0.1)));
  rows.push('<!-- Actor column divider -->', L(160, TOP, 160, laneBottom, skin.inkA(0.22)), '<!-- Lane labels -->');
  lanes.forEach((l, k) => rows.push(T(60, TOP + k * LH + 44, l.name, { size: 9, fill: skin.muted, mono: true, ls: '0.18em' })));
  rows.push('<!-- Arrows (drawn first) -->', ...drawEdges(skin, edges, '5,4'));
  if (labels.length) rows.push('<!-- Arrow labels (opaque masks, 6-10px off the stroke) -->', ...labels);
  rows.push('<!-- Steps -->');
  for (const s of steps) {
    const tr = treatment(skin, s.focal ? 'focal' : 'backend');
    rows.push(R(s.x, s.y, s.w, s.h, { rx: 6, fill: skin.paper }), R(s.x, s.y, s.w, s.h, { rx: 6, fill: tr.fill, stroke: tr.stroke }),
      T(s.x + s.w / 2, s.y + (s.sub ? 22 : 28), fit(ctx, s.name, s.w - 16, 11), { size: 11, fill: skin.ink, weight: 600, anchor: 'middle' }),
      s.sub && T(s.x + s.w / 2, s.y + 36, fit(ctx, s.sub, s.w - 16, 8, true), { size: 8, fill: skin.muted, mono: true, anchor: 'middle' }));
  }
  const items = [{ ...treatmentSwatch(skin, 'backend'), label: 'Paso' }];
  if (steps.some(s => s.focal)) items.push({ ...treatmentSwatch(skin, 'focal'), label: 'Resultado focal' });
  if (edges.some(e => e.style === 'default' && !e.dashed)) items.push({ arrow: true, color: skin.muted, marker: 'arrow', label: 'Flujo' });
  if (edges.some(e => e.dashed)) items.push({ arrow: true, dash: true, color: skin.muted, marker: 'arrow', label: 'Bucle de revisión' });
  if (edges.some(e => e.style === 'accent' && !e.dashed)) items.push({ arrow: true, color: skin.accent, marker: 'arrow-accent', label: 'Traspaso crítico' });
  const legendY = ceil4(laneBottom + 28), legend = legendStrip(skin, items, width, legendY);
  const height = legendY + 44 + legend.rows * 20;
  return finish(ctx, { skin, model: input, width, height, fallbackTitle: 'Carriles', fallbackDesc: `Diagrama de carriles con ${lanes.length} carriles y ${steps.length} pasos.`, body: out(rows) + legend.markup });
}

/* ------------------------------------------------------------------ deployment (references/type-deployment.md) */
const DEPLOY_STYLES = ['backend', 'focal', 'store', 'external'];
function renderDeployment(input, skinName = 'light') {
  const skin = skinOf(skinName), ctx = newCtx();
  const allZones = list(input.zones), zones = allZones.slice(0, 3).map((z, i) => ({ id: idOf(z, i, 'z'), name: str(z.name, 18).toUpperCase() }));
  if (allZones.length > 3) ctx.warnings.push('Más de 3 zonas: solo se dibujan 3. Divide en un diagrama por entorno.');
  const zoneById = Object.fromEntries(zones.map((z, i) => [z.id, i]));
  const allNodes = list(input.nodes).map((n, i) => ({ id: idOf(n, i, 'n'), zi: n.zone === '' || n.zone == null ? (zones.length ? 0 : undefined) : zoneById[String(n.zone)], name: str(n.name, 22), tag: str(n.tag, 7).toUpperCase() || 'POD', rep: intIn(n.replicas, 1, 99, 1), style: DEPLOY_STYLES.includes(n.style) ? n.style : 'backend' })).filter(n => n.zi !== undefined);
  if (allNodes.length > 6) ctx.warnings.push('Más de 6 nodos de infraestructura: solo se dibujan 6. Divide en un diagrama por entorno.');
  const nodes = allNodes.slice(0, 6), nodeById = Object.fromEntries(nodes.map(n => [n.id, n]));
  const allArts = list(input.artifacts).map(a => ({ node: a.node === '' || a.node == null ? nodes[0]?.id : String(a.node), name: str(a.name, 26), version: str(a.version, 12) })).filter(a => nodeById[a.node]);
  if (allArts.length > 9) ctx.warnings.push('Más de 9 artefactos: solo se dibujan 9.');
  const arts = allArts.slice(0, 9);
  if (arts.some(a => !a.version)) ctx.warnings.push('Un artefacto sin versión desperdicia su caja: la versión es el motivo del diagrama.');
  nodes.forEach(n => {
    n.arts = arts.filter(a => a.node === n.id);
    const need = Math.max(sansW(n.name, 12) + 32, ...n.arts.map(a => sansW(a.name, 12) + monoW(a.version, 9) + 48), monoW(n.tag, 7, 0.08) + (n.rep > 1 ? 64 : 24));
    n.w = pickWidth(Math.max(160, need)); n.h = 52 + 32 * n.arts.length;
  });
  // zones side by side, nodes stacked inside, shorter stacks centred
  const stacks = zones.map((_, zi) => { const ns = nodes.filter(n => n.zi === zi); return ns.reduce((s, n) => s + n.h, 0) + 32 * Math.max(0, ns.length - 1); });
  const maxStack = Math.max(0, ...stacks), ZY = 40, zoneH = Math.max(120, 40 + maxStack + 8);
  let zx = 40; const zoneRects = zones.map((z, zi) => {
    const inner = Math.max(160, ...nodes.filter(n => n.zi === zi).map(n => n.w)), w = inner + 64, r = { ...z, x: zx, y: ZY, w, h: zoneH };
    zx += w + 32; return r;
  });
  zoneRects.forEach((z, zi) => {
    let y = ZY + 40 + Math.round((maxStack - stacks[zi]) / 8) * 4;
    nodes.filter(n => n.zi === zi).forEach(n => { n.x = z.x + Math.floor((z.w - n.w) / 8) * 4; n.y = y; y += n.h + 32; });
  });
  const width = Math.max(960, ceil4(zx - 32 + 40)), zoneBottom = ZY + zoneH;
  const allPaths = list(input.paths), paths = allPaths.slice(0, 8).map((p, i) => {
    const from = p.from === '' || p.from == null ? nodes[0] : nodeById[String(p.from)], to = p.to === '' || p.to == null ? nodes[0] : nodeById[String(p.to)];
    if (!from || !to || from === to) return null;
    return { id: `e${String(i + 1).padStart(2, '0')}`, from: from.id, to: to.id, label: str(p.label, 14).toUpperCase(), dashed: !!p.dashed, style: p.accent ? 'accent' : from.zi !== to.zi ? 'link' : 'default' };
  }).filter(Boolean);
  if (allPaths.length > 8) ctx.warnings.push('Más de 8 rutas de red: solo se dibujan 8.');
  if (paths.some(p => !p.label)) ctx.warnings.push('Una ruta sin protocolo y puerto: son el contenido de un diagrama de despliegue.');
  const accent = nodes.filter(n => n.style === 'focal').length + paths.filter(p => p.style === 'accent').length;
  if (accent > 2) ctx.warnings.push('Más de 2 elementos en acento: deja solo el punto único de fallo o la pieza nueva.');
  const edges = routeGraph({ nodes: nodes.map(n => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h, shape: 'box' })), edges: paths });
  const zoneMasks = zoneRects.map(z => ({ x: z.x + 16, y: z.y + 4, w: ceil4(monoW(z.name, 7, 0.14) + 12), h: 12 }));
  const labels = placeLabels(skin, nodes, edges, zoneMasks);
  routeWarnings(ctx, edges);

  const rows = ['<!-- Zones (drawn first, before arrows and nodes) -->'];
  zoneRects.forEach((z, i) => {
    rows.push(R(z.x, z.y, z.w, z.h, { rx: 8, fill: skin.inkA(0.02), stroke: skin.inkA(0.2), sw: 0.8, dash: '4,4' }));
    if (z.name) rows.push(R(zoneMasks[i].x, zoneMasks[i].y, zoneMasks[i].w, 12, { fill: skin.paper }), T(zoneMasks[i].x + zoneMasks[i].w / 2, z.y + 13, z.name, { size: 7, fill: skin.inkA(0.4), mono: true, anchor: 'middle', ls: '0.14em' }));
  });
  rows.push('<!-- Network paths (behind nodes) -->', ...drawEdges(skin, edges, '5,4'));
  if (labels.length) rows.push('<!-- Path labels -->', ...labels);
  for (const n of nodes) {
    const tr = treatment(skin, n.style), tw = Math.max(24, ceil4(monoW(n.tag, 7, 0.08) + 8)), dash = tr.dash;
    rows.push(`<!-- Node: ${esc(n.name || n.id)} -->`, R(n.x, n.y, n.w, n.h, { rx: 6, fill: skin.paper }), R(n.x, n.y, n.w, n.h, { rx: 6, fill: tr.fill, stroke: tr.stroke, dash }),
      R(n.x + 8, n.y + 8, tw, 12, { rx: 2, fill: 'transparent', stroke: tr.tagStroke, sw: 0.8 }), T(n.x + 8 + tw / 2, n.y + 17, n.tag, { size: 7, fill: tr.tagText, mono: true, anchor: 'middle', ls: '0.08em' }));
    if (n.rep > 1) { const label = `x${n.rep}`, bw = Math.max(28, ceil4(monoW(label, 8) + 12)); rows.push(R(n.x + n.w - 8 - bw, n.y + 8, bw, 12, { rx: 2, fill: 'transparent', stroke: tr.tagStroke, sw: 0.8 }), T(n.x + n.w - 8 - bw / 2, n.y + 17, label, { size: 8, fill: skin.ink, mono: true, anchor: 'middle' })); }
    rows.push(T(n.x + n.w / 2, n.y + 40, fit(ctx, n.name, n.w - 24, 12), { size: 12, fill: skin.ink, weight: 600, anchor: 'middle' }));
    n.arts.forEach((a, k) => {
      const cy = n.y + 52 + 32 * k, ver = a.version;
      rows.push(R(n.x + 8, cy, n.w - 16, 24, { rx: 4, fill: skin.inkA(0.05), stroke: skin.muted, sw: 0.8 }),
        T(n.x + 16, cy + 16, fit(ctx, a.name, n.w - 40 - monoW(ver, 9) - 8, 12), { size: 12, fill: skin.ink }),
        ver && T(n.x + n.w - 16, cy + 16, ver, { size: 9, fill: skin.muted, mono: true, anchor: 'end' }));
    });
  }
  const items = [], styles = [...new Set(nodes.map(n => n.style))];
  const names = { focal: 'Foco / primario', backend: 'Nodo de infraestructura', store: 'Almacén / réplica', external: 'Gestionado / CDN' };
  for (const st of DEPLOY_STYLES) if (styles.includes(st)) items.push({ ...treatmentSwatch(skin, st), label: names[st] });
  if (edges.some(e => e.style === 'link')) items.push({ arrow: true, color: skin.link, marker: 'arrow-link', label: 'Entre zonas' });
  if (edges.some(e => e.style === 'accent' && e.dashed)) items.push({ arrow: true, dash: true, color: skin.accent, marker: 'arrow-accent', label: 'Replicación' });
  else if (edges.some(e => e.style === 'accent')) items.push({ arrow: true, color: skin.accent, marker: 'arrow-accent', label: 'Ruta en foco' });
  if (edges.some(e => e.dashed && e.style !== 'accent')) items.push({ arrow: true, dash: true, color: skin.muted, marker: 'arrow', label: 'Asíncrona' });
  if (edges.some(e => e.style === 'default' && !e.dashed)) items.push({ arrow: true, color: skin.muted, marker: 'arrow', label: 'Llamada en la zona' });
  const legendY = ceil4(Math.max(zoneBottom, ...edges.flatMap(e => e.pts.map(p => p[1] - 16))) + 20), legend = legendStrip(skin, items, width, legendY);
  const height = legendY + 44 + legend.rows * 20;
  return finish(ctx, { skin, model: input, width, height, fallbackTitle: 'Despliegue', fallbackDesc: `Despliegue con ${zones.length} zonas, ${nodes.length} nodos y ${paths.length} rutas de red.`, body: out(rows) + legend.markup });
}

/* ------------------------------------------------------------------ nested (references/type-nested.md) */
const glyph = (skin, x, y, stroke) => `<g transform="translate(${num(x)}, ${num(y)})">\n          <path d="M0 0 L16 0 L20 4 L20 20 L0 20 Z" fill="${skin.paper}" stroke="${stroke}" stroke-width="1"/>\n          <path d="M16 0 L16 4 L20 4" fill="none" stroke="${stroke}" stroke-width="1"/>\n        </g>`;
function renderNested(input, skinName = 'light') {
  const skin = skinOf(skinName), ctx = newCtx(), all = list(input.levels);
  if (all.length > 6) ctx.warnings.push('Más de 6 niveles: solo se dibujan 6 (la información desaparece hacia dentro).');
  const levels = all.slice(0, 6).map(l => ({ name: str(l.name, 28), glyph: l.glyph !== false && l.glyph !== 'false' })), n = levels.length;
  const W = 1000, X = 40, Y = 60, GX = 32, GY = 36, INNER_H = 92, outerH = INNER_H + 2 * GY * Math.max(0, n - 1), H = Y + Math.max(outerH, 92) + 60;
  const ring = i => ({ x: X + GX * i, y: Y + GY * i, w: 920 - 2 * GX * i, h: outerH - 2 * GY * i });
  const style = i => {                                                         // outer faint -> muted -> ink -> accent at the innermost
    if (i === n - 1) return { fill: skin.accentA(0.06), stroke: skin.accent, label: skin.accent, glyph: skin.accent };
    const span = Math.max(1, n - 2), f = i / span, last = i === n - 2;
    const stroke = last ? skin.muted : skin.inkA(0.3 + 0.15 * f);
    return { fill: skin.inkA(0.015 + 0.015 * f), stroke, label: last && n > 2 ? skin.ink : skin.muted, glyph: stroke };
  };
  const rows = ['<!-- Rings: outer = broader, inner = more specific -->'];
  levels.forEach((l, i) => { const r = ring(i), s = style(i); rows.push(R(r.x, r.y, r.w, r.h, { rx: 8, fill: s.fill, stroke: s.stroke })); });
  rows.push('<!-- Level labels on paper-colored masks -->');
  levels.forEach((l, i) => {
    const r = ring(i), s = style(i), label = fit(ctx, l.name, r.w - 56, 8, true, 0.14), w = Math.ceil(monoW(label, 8, 0.14) + 16);
    rows.push(R(r.x + 16, r.y - 8, w, 16, { fill: skin.paper }), T(r.x + 24, r.y + 4, label, { size: 8, fill: s.label, mono: true, ls: '0.14em', weight: i === n - 1 ? 600 : undefined }));
  });
  levels.forEach((l, i) => {
    if (i === n - 1 || !l.glyph) return;
    const nx = ring(i + 1);
    rows.push(glyph(skin, nx.x + nx.w - 20, nx.y + nx.h + 4, style(i).glyph));
  });
  if (n) {
    const inner = ring(n - 1), cx = inner.x + inner.w / 2, title = str(input.centerTitle, 40), sub = str(input.centerSub, 60);
    if (title) rows.push(T(cx, inner.y + 44, fit(ctx, title, inner.w - 40, 16), { size: 16, fill: skin.ink, weight: 600, anchor: 'middle' }));
    if (sub) rows.push(T(cx, inner.y + 68, fit(ctx, sub, inner.w - 40, 9, true, 0.08), { size: 9, fill: skin.muted, mono: true, anchor: 'middle', ls: '0.08em' }));
    const c1 = str(input.callout1, 40), c2 = str(input.callout2, 40);
    if (c1) {
      const tx = inner.x + inner.w / 2 + 20, ty = inner.y + 12;
      rows.push(T(W - 96, 36, c1, { size: 14, fill: skin.ink, serif: true, italic: true, anchor: 'end' }),
        `<path d="M ${W - 180} 44 Q ${Math.round((W - 180 + tx) / 2 + 40)} 84 ${tx} ${ty}" fill="none" stroke="${skin.inkA(0.4)}" stroke-width="1" stroke-dasharray="4,3"/>`,
        `<circle cx="${tx}" cy="${ty}" r="2" fill="${skin.ink}"/>`);
    }
    if (c2) rows.push(T(40, H - 16, c2, { size: 14, fill: skin.muted, serif: true, italic: true }));
  }
  return finish(ctx, { skin, model: input, width: W, height: H, fallbackTitle: 'Anidado', fallbackDesc: `Contención en ${n} niveles, del más amplio al más específico.`, body: out(rows) });
}

/* ------------------------------------------------------------------ medallion (references/type-medallion.md) */
const TIER_STYLES = ['outer', 'default', 'focal', 'cold'];
function renderMedallion(input, skinName = 'light') {
  const skin = skinOf(skinName), ctx = newCtx(), all = list(input.tiers);
  if (all.length > 6) ctx.warnings.push('Más de 6 niveles: solo se dibujan 6.');
  let colors = 0, focalSeen = false;
  const tiers = all.slice(0, 6).map((t, i, a) => {
    let style = TIER_STYLES.includes(t.style) ? t.style : (i === 0 ? 'outer' : i === a.length - 1 && a.length > 2 ? 'cold' : 'default');
    if (style === 'focal') { if (focalSeen) { style = 'default'; ctx.warnings.push('Solo un nivel puede ser focal: los demás se dibujan como normales.'); } focalSeen = true; }
    let color = hexOk(t.color);
    if (color && (style === 'focal' || style === 'cold' || colors >= 2)) { if (style !== 'focal' && style !== 'cold') ctx.warnings.push('Máximo 2 niveles con color propio.'); color = ''; }
    if (color) colors += 1;
    return { name: str(t.name, 16), bucket: str(t.bucket, 24), style, color, fields: [['Tool', 'tool'], ['Format', 'format'], ['Writer', 'writer']].map(([label, key]) => [label === 'Tool' ? 'Herramienta' : label === 'Format' ? 'Formato' : 'Escribe', str(t[key], 60)]),
      examples: [str(t.ex1, 40), str(t.ex2, 40)].filter(Boolean), promo: str(t.promo, 14).toUpperCase(), promoStyle: t.promoStyle === 'lifecycle' ? 'lifecycle' : 'normal' };
  });
  const n = tiers.length, TW = 172, TG = 16, TY = 80, TH = 380;
  const stripW = n ? n * TW + (n - 1) * TG : 0, contentW = 16 + stripW + 16, W = Math.max(960, contentW), ox = Math.floor((W - contentW) / 8) * 4 + 16;
  const paths = list(input.paths).slice(0, 2).map(p => ({ tag: str(p.tag, 14).toUpperCase(), title: str(p.title, 40), sub: str(p.sub, 60) }));
  if (list(input.paths).length > 2) ctx.warnings.push('Más de 2 tarjetas de ruta: solo se dibujan 2.');
  const H = TY + TH + (paths.length ? 72 : 0) + 16, tx = i => ox + i * (TW + TG), tcx = i => tx(i) + TW / 2;
  const tierColor = t => (t.color ? (skin.dark ? lighten(t.color) : t.color) : '');
  const markers = new Map();
  const rows = ['<!-- Promotion arcs over the top (before the cards) -->'];
  for (let i = 1; i < n; i++) {
    const to = tiers[i], C = tierColor(to), focal = to.style === 'focal', dashed = to.promoStyle === 'lifecycle';
    let stroke = skin.muted, marker = 'arrow', sw = 1.4;
    if (focal) { stroke = skin.accent; marker = 'arrow-accent'; sw = 1.6; }
    else if (C) { stroke = C; marker = `arrow-c${C.slice(1)}`; markers.set(marker, C); }
    rows.push(`<path d="M${tcx(i - 1)} ${TY} C${tcx(i - 1)} 0 ${tcx(i)} 0 ${tcx(i)} ${TY}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dashed ? ' stroke-dasharray="4,3"' : ''} marker-end="url(#${marker})"/>`);
    if (to.promo) rows.push(T((tcx(i - 1) + tcx(i)) / 2, 50, to.promo, { size: 10, fill: stroke, mono: true, anchor: 'middle', ls: '0.08em' }));
  }
  tiers.forEach((t, i) => {
    const x = tx(i), C = tierColor(t), focal = t.style === 'focal', cold = t.style === 'cold', outer = t.style === 'outer';
    let fill = skin.dark ? skin.inkA(0.04) : '#ffffff', stroke = skin.dark ? skin.inkA(0.3) : skin.ink, band = skin.dark ? skin.inkA(0.08) : skin.inkA(0.06), sw = 1, dash, accentText = '';
    if (outer) { stroke = skin.muted; band = skin.dark ? skin.softA(0.16) : skin.mutedA(0.1); }
    if (focal) { fill = skin.accentA(skin.dark ? 0.12 : 0.07); stroke = skin.accent; sw = 1.6; band = skin.accentA(skin.dark ? 0.2 : 0.14); accentText = skin.accent; }
    if (cold) { fill = skin.dark ? skin.inkA(0.06) : skin.paper2; stroke = skin.muted; dash = '5,3'; band = skin.dark ? skin.softA(0.24) : skin.mutedA(0.18); }
    if (C) { fill = lib.rgba(C, skin.dark ? 0.1 : 0.07); stroke = C; sw = 1.4; band = lib.rgba(C, skin.dark ? 0.18 : 0.14); accentText = C; }
    const bandPath = `M${x} ${TY + 6} a6 6 0 0 1 6 -6 h${TW - 12} a6 6 0 0 1 6 6 V${TY + 50} H${x} Z`;
    rows.push(`<!-- Tier: ${esc(t.name)} -->`, R(x, TY, TW, TH, { rx: 6, fill: skin.paper }), R(x, TY, TW, TH, { rx: 6, fill }), `<path d="${bandPath}" fill="${band}"/>`, R(x, TY, TW, TH, { rx: 6, stroke, sw, dash }),
      T(tcx(i), TY + 26, fit(ctx, t.name, TW - 24, 13), { size: 13, fill: skin.ink, weight: 600, anchor: 'middle' }),
      t.bucket && T(tcx(i), TY + 64, fit(ctx, t.bucket, TW - 24, 9, true), { size: 9, fill: accentText || skin.muted, mono: true, anchor: 'middle' }));
    t.fields.forEach(([label, value], k) => {
      const ly = TY + 100 + 40 * k;
      rows.push(T(x + 16, ly, label, { size: 11, fill: skin.ink, weight: 600 }));
      wrap(ctx, value, 140, 9).forEach((line, li) => rows.push(T(x + 16, ly + 14 + li * 10, line, { size: 9, fill: skin.muted, mono: true })));
    });
    if (t.examples.length) {
      rows.push(T(x + 16, TY + 280, fit(ctx, str(input.exampleLabel, 24).toUpperCase() || 'EJEMPLO', 140, 8, true, 0.08), { size: 8, fill: skin.soft, mono: true, ls: '0.08em' }));
      t.examples.forEach((e, k) => rows.push(T(x + 16, TY + 294 + 14 * k, fit(ctx, e, 140, 9, true), { size: 9, fill: accentText || skin.muted, mono: true })));
    }
  });
  if (paths.length) {
    rows.push('<!-- Write-method paths -->');
    const gap = 16, pw = paths.length === 2 ? Math.floor((stripW - gap) / 8) * 4 : stripW, py = TY + TH + gap;
    paths.forEach((p, k) => {
      const px = ox + k * (pw + gap), tw = ceil4(monoW(p.tag, 7, 0.08) + 16), titleX = px + 8 + tw + 8;
      rows.push(R(px, py, pw, 56, { rx: 6, fill: skin.card, stroke: skin.inkA(0.2) }), R(px + 8, py + 6, tw, 12, { rx: 2, stroke: skin.inkA(0.3), sw: 0.8 }),
        T(px + 8 + tw / 2, py + 15, p.tag, { size: 7, fill: skin.ink, mono: true, anchor: 'middle', ls: '0.08em' }),
        T(titleX, py + 30, fit(ctx, p.title, pw - (titleX - px) - 8, 11), { size: 11, fill: skin.ink, weight: 600 }),
        p.sub && T(titleX, py + 46, fit(ctx, p.sub, pw - (titleX - px) - 8, 9, true), { size: 9, fill: skin.muted, mono: true }));
    });
  }
  if (tiers.filter(t => t.style === 'focal').length !== 1 && n) ctx.warnings.push('Un medallón lleva exactamente un nivel focal (el que consultan los consumidores).');
  const extraDefs = [...markers].map(([id, c]) => `      <marker id="${id}" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="${c}"/></marker>`).join('\n');
  return finish(ctx, { skin, model: input, width: W, height: H, fallbackTitle: 'Medallón', fallbackDesc: `Almacenamiento en ${n} niveles de calidad.`, body: out(rows), extraDefs });
}

/* ------------------------------------------------------------------ dp-security-matrix (references/type-dp-security-matrix.md) */
const LEVELS = ['full', 'rw', 'read', 'none'];
function renderMatrix(input, skinName = 'light') {
  const skin = skinOf(skinName), ctx = newCtx(), allRoles = list(input.roles), allComps = list(input.components);
  if (allRoles.length > 6) ctx.warnings.push('Más de 6 roles: solo se dibujan 6. Divide en dos matrices.');
  if (allComps.length > 14) ctx.warnings.push('Más de 14 componentes: solo se dibujan 14. Divide por dominio.');
  let custom = 0;
  const tint = v => { const c = hexOk(v); if (!c) return ''; if (custom >= 5) return ''; custom += 1; return c; };
  const roles = allRoles.slice(0, 6).map((r, i) => ({ id: idOf(r, i, 'r'), name: str(r.name, 24), code: str(r.code, 26), color: tint(r.color) }));
  const comps = allComps.slice(0, 14).map((c, i) => ({ id: idOf(c, i, 'c'), name: str(c.name, 34), hint: str(c.hint, 10), color: tint(c.color) }));
  const roleIdx = Object.fromEntries(roles.map((r, i) => [r.id, i])), compIdx = Object.fromEntries(comps.map((c, i) => [c.id, i]));
  const grid = new Map(); let focalKey = '';
  for (const c of list(input.cells)) {
    const ci = c.comp === '' || c.comp == null ? (comps.length ? 0 : undefined) : compIdx[String(c.comp)], ri = c.role === '' || c.role == null ? (roles.length ? 0 : undefined) : roleIdx[String(c.role)];
    if (ci === undefined || ri === undefined) continue;
    const key = `${ci}|${ri}`, level = LEVELS.includes(c.level) ? c.level : 'none';
    let focal = !!c.focal;
    if (focal && focalKey) { focal = false; ctx.warnings.push('Solo una celda puede ser focal: las demás se dibujan según su nivel.'); }
    if (focal) focalKey = key;
    grid.set(key, { value: str(c.value, 24), sub: str(c.sub, 30), level, focal, color: focal ? '' : tint(c.color) });
  }
  const noneLabel = str(input.noneLabel, 20) || 'Sin acceso';
  const n = roles.length, LP = 12, CW = 208, CG = 12, RW = 148, RG = 16, HY = 40, HH = 52, RH = 36, STR = 40, RY0 = HY + HH + 16;
  const contentW = LP + CW + CG + Math.max(2, n) * RW + (Math.max(2, n) - 1) * RG + 48, W = Math.max(960, contentW), ox = Math.floor((W - contentW) / 8) * 4;
  const rx = j => ox + LP + CW + CG + j * (RW + RG), rcx = j => rx(j) + RW / 2, cx0 = ox + LP;
  const light = !skin.dark, rule = skin.inkA(light ? 0.12 : 0.18);
  const colorOf = c => (skin.dark ? lighten(c) : c);
  const rows = ['<!-- Header -->', R(cx0, HY, CW, HH, { rx: 6, fill: skin.card, stroke: rule, sw: 0.8 }), T(cx0 + CW / 2, HY + 24, 'Componente', { size: 11, fill: skin.ink, weight: 600, anchor: 'middle' }), T(cx0 + CW / 2, HY + 40, 'vs. grupo AD', { size: 9, fill: skin.muted, mono: true, anchor: 'middle' })];
  roles.forEach((r, j) => {
    const fill = r.color || skin.ink, text = r.color ? (luminance(r.color) > 0.5 ? '#2d3142' : '#ffffff') : skin.paper;
    rows.push(R(rx(j), HY, RW, HH, { rx: 6, fill }), T(rcx(j), HY + 20, fit(ctx, r.name, RW - 16, 11), { size: 11, fill: text, weight: 600, anchor: 'middle' }),
      r.code && `<text x="${num(rcx(j))}" y="${HY + 36}" fill="${text}" font-size="9" font-family="${MONO}" text-anchor="middle" opacity="0.85">${esc(fit(ctx, r.code, RW - 16, 9, true))}</text>`);
  });
  const usedLevels = new Set();
  const cellStyle = c => {
    if (c.focal) return { fill: skin.accentA(light ? 0.07 : 0.12), stroke: skin.accent, sw: 1.4, text: skin.accent, weight: 600 };
    if (c.color) { const C = colorOf(c.color); return { fill: lib.rgba(C, light ? 0.08 : 0.12), stroke: lib.rgba(C, light ? 0.45 : 0.55), sw: 1, text: C, weight: 400, sub: C }; }
    switch (c.level) {
      case 'full': return { fill: skin.inkA(light ? 0.08 : 0.1), stroke: rule, sw: 0.6, text: skin.ink, weight: 600 };
      case 'rw': return { fill: light ? '#ffffff' : skin.inkA(0.06), stroke: rule, sw: 0.6, text: skin.ink, weight: 400 };
      case 'read': return { fill: light ? skin.mutedA(0.08) : skin.softA(0.12), stroke: rule, sw: 0.6, text: light ? skin.muted : skin.soft, weight: 400 };
      default: return { fill: light ? skin.paper : skin.inkA(0.02), stroke: rule, sw: 0.6, text: light ? skin.soft : skin.muted, weight: 400 };
    }
  };
  comps.forEach((c, i) => {
    const y = RY0 + i * STR, tc = c.color ? colorOf(c.color) : '';
    rows.push(R(cx0, y, CW, RH, { rx: 4, fill: tc ? lib.rgba(tc, light ? 0.06 : 0.1) : skin.card, stroke: tc ? lib.rgba(tc, light ? 0.45 : 0.55) : rule, sw: 0.8 }),
      T(cx0 + 12, y + 22, fit(ctx, c.name, CW - 24 - (c.hint ? monoW(c.hint, 9) + 12 : 0), 11), { size: 11, fill: tc || skin.ink, weight: 600 }),
      c.hint && T(cx0 + CW - 12, y + 22, c.hint, { size: 9, fill: skin.muted, mono: true, anchor: 'end' }));
    roles.forEach((r, j) => {
      const cell = grid.get(`${i}|${j}`) || { value: noneLabel, sub: '', level: 'none', focal: false, color: '' }, st = cellStyle(cell);
      usedLevels.add(cell.focal ? 'focal' : cell.color ? 'color' : cell.level);
      const value = cell.value || (cell.level === 'none' ? noneLabel : '');
      rows.push(R(rx(j), y, RW, RH, { rx: 4, fill: st.fill, stroke: st.stroke, sw: st.sw }));
      if (cell.focal && cell.sub) rows.push(T(rcx(j), y + 18, fit(ctx, value, RW - 16, 10), { size: 10, fill: st.text, weight: 600, anchor: 'middle' }), `<text x="${num(rcx(j))}" y="${y + 30}" fill="${st.text}" font-size="8" font-family="${MONO}" text-anchor="middle" opacity="0.85">${esc(fit(ctx, cell.sub, RW - 16, 8, true))}</text>`);
      else rows.push(T(rcx(j), y + 22, fit(ctx, value, RW - 16, 10), { size: 10, fill: st.text, weight: st.weight, anchor: 'middle' }));
    });
  });
  const bottom = RY0 + Math.max(1, comps.length) * STR - (STR - RH), legendY = bottom + 20;
  const names = { full: 'Total / admin', rw: 'Lectura y escritura', read: 'Solo lectura', none: noneLabel, focal: str(input.focalLabel, 40) || 'Regla de acceso clave', color: 'Destacada' };
  const items = ['full', 'rw', 'read', 'none', 'focal', 'color'].filter(k => usedLevels.has(k)).map(k => {
    const st = k === 'focal' ? cellStyle({ focal: true }) : k === 'color' ? { fill: skin.accentA(0.0), stroke: skin.muted, sw: 1 } : cellStyle({ level: k });
    return { fill: st.fill, stroke: st.stroke, sw: st.sw, label: names[k] };
  });
  const legend = legendRow(skin, items, ox + LP, W - ox - LP, legendY, 120);
  if (!focalKey && comps.length) ctx.warnings.push('Marca una celda como focal: es la regla de acceso que distingue a esta plataforma.');
  const height = legendY + 44 + legend.rows * 20 - 20;
  return finish(ctx, { skin, model: input, width: W, height, fallbackTitle: 'Matriz de seguridad', fallbackDesc: `Matriz de permisos de ${roles.length} roles por ${comps.length} componentes.`, body: out(rows) + legend.markup });
}

/* ------------------------------------------------------------------ kanban (references/type-kanban.md) */
const CARD_STATES = ['default', 'blocked', 'waiting', 'done'];
function renderKanban(input, skinName = 'light') {
  const skin = skinOf(skinName), ctx = newCtx(), allCols = list(input.columns);
  if (allCols.length > 5) ctx.warnings.push('Más de 5 columnas: solo se dibujan 5.');
  const cols = allCols.slice(0, 5).map((c, i) => ({ id: idOf(c, i, 'c'), name: str(c.name, 20), limit: intIn(c.limit, 1, 99, 0), more: intIn(c.more, 0, 999, 0) }));
  const colById = Object.fromEntries(cols.map((c, i) => [c.id, i]));
  let total = 0;
  const per = cols.map(() => []);
  for (const [i, c] of list(input.cards).entries()) {
    const ci = c.column === '' || c.column == null ? (cols.length ? 0 : undefined) : colById[String(c.column)];
    if (ci === undefined) continue;
    if (per[ci].length >= 4 - (cols[ci].more ? 1 : 0)) { ctx.warnings.push(`Máximo 4 tarjetas por columna: agrega el resto en «+N más» de «${cols[ci].name}».`); continue; }
    if (total >= 12) { ctx.warnings.push('Máximo 12 tarjetas en total.'); continue; }
    per[ci].push({ id: idOf(c, i, 'k'), name: str(c.name, 40), sub: str(c.sub, 40), state: CARD_STATES.includes(c.state) ? c.state : 'default' }); total += 1;
  }
  const CW = 240, GUT = 32, LM = 32, n = cols.length;
  const contentW = LM + Math.max(1, n) * CW + Math.max(0, n - 1) * GUT + LM, W = Math.max(960, contentW), ox = Math.floor((W - contentW) / 8) * 4;
  const maxCards = Math.max(1, ...cols.map((c, i) => per[i].length + (c.more ? 1 : 0))), colH = 48 + maxCards * 68 + 8;
  const rows = ['<!-- Column backgrounds -->'];
  const cx = i => ox + LM + i * (CW + GUT);
  cols.forEach((c, i) => rows.push(R(cx(i), 40, CW, colH, { rx: 8, fill: skin.inkA(0.02) })));
  let over = 0, blocked = 0; const usedStates = new Set();
  rows.push('<!-- Column headers + WIP chips (rx=2, rectangular) -->');
  cols.forEach((c, i) => {
    const count = per[i].length + c.more, isOver = c.limit > 0 && count > c.limit, chip = c.limit > 0 ? `${count}/${c.limit}` : String(count), cw = Math.max(40, ceil4(monoW(chip, 8) + 16));
    if (isOver) over += 1;
    rows.push(T(cx(i) + 16, 60, fit(ctx, c.name, CW - 48 - cw, 12), { size: 12, fill: skin.ink, weight: 600 }),
      R(cx(i) + CW - 16 - cw, 48, cw, 16, { rx: 2, fill: 'transparent', stroke: isOver ? skin.accent : skin.inkA(0.4), sw: 0.8 }),
      T(cx(i) + CW - 16 - cw / 2, 59, chip, { size: 8, fill: isOver ? skin.accent : skin.inkA(0.8), mono: true, anchor: 'middle' }));
  });
  rows.push('<!-- Header rules -->');
  cols.forEach((c, i) => rows.push(L(cx(i), 76, cx(i) + CW, 76, skin.inkA(0.2))));
  cols.forEach((c, i) => {
    const cards = [...per[i], ...(c.more ? [{ more: c.more, state: 'waiting' }] : [])];
    cards.forEach((k, j) => {
      const x = cx(i) + 16, y = 88 + 68 * j, w = CW - 32, st = k.state;
      usedStates.add(st);
      const look = { default: { fill: skin.card, stroke: skin.ink }, blocked: { fill: skin.accentA(0.05), stroke: skin.accent, dash: '4,4' }, waiting: { fill: skin.inkA(0.02), stroke: skin.inkA(0.2), dash: '4,3' }, done: { fill: skin.inkA(0.05), stroke: skin.muted } }[st];
      rows.push(R(x, y, w, 56, { rx: 6, fill: look.fill, stroke: look.stroke, dash: look.dash }));
      let tx = x + 12;
      if (st === 'blocked') { rows.push(R(x, y, 4, 56, { fill: skin.accent })); tx = x + 16; blocked += 1; }
      if (k.more) rows.push(T(x + w / 2, y + 34, `+${k.more} más`, { size: 12, fill: skin.ink, weight: 600, anchor: 'middle' }));
      else rows.push(T(tx, y + 22, fit(ctx, k.name, x + w - 12 - tx, 12), { size: 12, fill: skin.ink, weight: 600 }), k.sub && T(tx, y + 38, fit(ctx, k.sub, x + w - 12 - tx, 9, true), { size: 9, fill: skin.muted, mono: true }));
    });
  });
  if (over + blocked > 2) ctx.warnings.push('Más de 2 elementos en acento (columnas sobre el límite + tarjetas bloqueadas): el acento pierde su significado.');
  if (cols.some(c => !c.limit && c !== cols[0] && c !== cols[cols.length - 1])) ctx.warnings.push('Una columna intermedia sin límite WIP: el límite es la mitad del sentido del tablero.');
  const names = { default: 'Normal', blocked: 'Bloqueada', waiting: 'En espera / externa', done: 'Hecha' };
  const swatch = { default: { fill: skin.card, stroke: skin.ink }, blocked: { fill: skin.accentA(0.05), stroke: skin.accent, dash: '4,4' }, waiting: { fill: skin.inkA(0.02), stroke: skin.inkA(0.2), dash: '4,3' }, done: { fill: skin.inkA(0.05), stroke: skin.muted } };
  const items = CARD_STATES.filter(s => usedStates.has(s)).map(s => ({ ...swatch[s], label: names[s] }));
  if (over) items.push({ fill: 'transparent', stroke: skin.accent, sw: 0.8, label: 'Sobre el límite WIP' });
  const legendY = 40 + colH + 24, legend = legendStrip(skin, items, W - ox, legendY);
  const height = legendY + 44 + legend.rows * 20;
  return finish(ctx, { skin, model: input, width: W, height, fallbackTitle: 'Tablero Kanban', fallbackDesc: `Tablero con ${n} columnas y ${total} tarjetas.`, body: out(rows) + legend.markup });
}

/* ------------------------------------------------------------------ story-map (references/type-story-map.md) */
function renderStoryMap(input, skinName = 'light') {
  const skin = skinOf(skinName), ctx = newCtx(), allActs = list(input.activities);
  if (allActs.length > 5) ctx.warnings.push('Más de 5 actividades: solo se dibujan 5.');
  const acts = allActs.slice(0, 5).map((a, i) => ({ id: idOf(a, i, 'a'), name: str(a.name, 24) })), actIdx = Object.fromEntries(acts.map((a, i) => [a.id, i]));
  const allSlices = list(input.slices);
  if (allSlices.length > 3) ctx.warnings.push('Más de 3 entregas: solo se dibujan 3. Colapsa la cola en «Después».');
  const slices = allSlices.slice(0, 3).map((s, i) => ({ id: idOf(s, i, 's'), name: str(s.name, 12).toUpperCase() })), sliceIdx = Object.fromEntries(slices.map((s, i) => [s.id, i]));
  const steps = acts.map(() => []);
  for (const s of list(input.steps)) {
    const ai = s.activity === '' || s.activity == null ? (acts.length ? 0 : undefined) : actIdx[String(s.activity)];
    if (ai === undefined) continue;
    if (steps[ai].length >= 2) { ctx.warnings.push('Máximo 2 pasos por actividad en el esqueleto.'); continue; }
    steps[ai].push(str(s.name, 24));
  }
  const cells = slices.map(() => acts.map(() => [])), perSlice = slices.map(() => 0); let total = 0, riskSeen = false;
  for (const s of list(input.stories)) {
    const ai = s.activity === '' || s.activity == null ? (acts.length ? 0 : undefined) : actIdx[String(s.activity)], si = s.slice === '' || s.slice == null ? (slices.length ? 0 : undefined) : sliceIdx[String(s.slice)];
    if (ai === undefined || si === undefined) continue;
    if (total >= 12) { ctx.warnings.push('Máximo 12 historias en total.'); continue; }
    if (perSlice[si] >= 4) { ctx.warnings.push('Máximo 4 historias por entrega.'); continue; }
    let risk = !!s.risk; if (risk && riskSeen) { risk = false; ctx.warnings.push('Solo una historia puede llevar la marca de riesgo.'); } if (risk) riskSeen = true;
    cells[si][ai].push({ name: str(s.name, 24), sub: str(s.sub, 24), risk }); total += 1; perSlice[si] += 1;
  }
  const n = acts.length, LM = 32, COL0 = 128, PITCH = 224;
  const contentRight = COL0 + Math.max(1, n) * PITCH - 24, contentW = contentRight + 32, W = Math.max(960, contentW), ox = Math.floor((W - contentW) / 8) * 4;
  const colX = i => ox + COL0 + i * PITCH, bandX = ox + LM, bandW = contentRight - LM;
  const rowsN = slices.map((_, si) => Math.max(1, ...cells[si].map(c => c.length))), bandH = rowsN.map(r => 24 + 56 * r);
  const bandY = []; let y = 216; bandH.forEach(h => { bandY.push(y); y += h; });
  const bottom = slices.length ? y : 216 + 80, gaps = slices.some((_, si) => acts.some((_, ai) => !cells[si][ai].length));
  const rows = ['<!-- Release slice bands (alternating fill) -->'];
  slices.forEach((s, si) => { if (si % 2 === 0) rows.push(R(bandX, bandY[si], bandW, bandH[si], { fill: skin.inkA(0.02) })); });
  slices.forEach((s, si) => rows.push(T(ox + 48, bandY[si] + bandH[si] / 2 + 4, s.name, { size: 8, fill: skin.muted, mono: true, ls: '0.14em' })));
  if (gaps && n) { rows.push('<!-- Column separators: tie each card row to its activity column -->'); for (let i = 0; i <= n; i++) rows.push(L(colX(0) - 12 + i * PITCH, 108, colX(0) - 12 + i * PITCH, bottom, skin.inkA(0.1), 0.8, '4,4')); }
  rows.push('<!-- Backbone: activities in narrative order -->');
  acts.forEach((a, i) => rows.push(R(colX(i), 40, 200, 64, { rx: 6, fill: skin.inkA(0.05), stroke: skin.muted }), T(colX(i) + 100, 68, fit(ctx, a.name, 176, 12), { size: 12, fill: skin.ink, weight: 600, anchor: 'middle' }),
    T(colX(i) + 100, 88, `ACTIVIDAD ${i + 1}`, { size: 8, fill: skin.muted, mono: true, anchor: 'middle', ls: '0.14em' })));
  rows.push('<!-- Walking skeleton -->');
  steps.forEach((ss, i) => ss.forEach((name, k) => rows.push(R(colX(i) + 16, 120 + 40 * k, 168, 32, { rx: 4, fill: skin.card, stroke: skin.ink, sw: 0.8 }), T(colX(i) + 28, 140 + 40 * k, fit(ctx, name, 144, 12), { size: 12, fill: skin.ink }))));
  rows.push('<!-- Story cards -->');
  slices.forEach((s, si) => acts.forEach((a, ai) => cells[si][ai].forEach((c, k) => {
    const x = colX(ai) + 16, cy = bandY[si] + 16 + 56 * k;
    rows.push(R(x, cy, 168, 48, { rx: 4, fill: c.risk ? skin.accentA(0.05) : skin.card, stroke: c.risk ? skin.accent : skin.ink, dash: c.risk ? '4,4' : undefined }),
      T(x + 12, cy + 18, fit(ctx, c.name, 144, 12), { size: 12, fill: skin.ink, weight: 600 }), c.sub && T(x + 12, cy + 34, fit(ctx, c.sub, c.risk ? 92 : 144, 9, true), { size: 9, fill: skin.muted, mono: true }));
    if (c.risk) rows.push(R(x + 116, cy + 24, 44, 12, { rx: 2, fill: 'transparent', stroke: skin.accent, sw: 0.8 }), T(x + 138, cy + 33, 'RIESGO', { size: 8, fill: skin.accent, mono: true, anchor: 'middle', ls: '0.08em' }));
  })));
  if (slices.length && n) {
    const cutY = bandY[0] + bandH[0], label = str(input.cutLabel, 14).toUpperCase() || 'CORTE VERSIÓN', lw = ceil4(monoW(label, 8, 0.1) + 12), lx = ox + contentRight - 24 - lw;
    rows.push('<!-- Release cut line (accent element 1) -->', L(bandX, cutY, ox + contentRight, cutY, skin.accent, 1.5), R(lx, cutY - 13, lw, 10, { rx: 2, fill: skin.paper }),
      T(lx + lw / 2, cutY - 5, label, { size: 8, fill: skin.accent, mono: true, anchor: 'middle', ls: '0.10em' }));
  } else if (n) ctx.warnings.push('Sin entregas no hay línea de corte: un mapa sin corte es solo una lista de pendientes.');
  if (!riskSeen && total) ctx.warnings.push('Marca la historia más arriesgada: es el segundo elemento en acento del mapa.');
  const items = [{ fill: skin.card, stroke: skin.ink, label: 'Historia' }];
  if (riskSeen) items.push({ fill: skin.accentA(0.05), stroke: skin.accent, dash: '4,4', label: 'Mayor riesgo' });
  if (slices.length) items.push({ line: true, color: skin.accent, label: 'Corte de versión' });
  const legendY = bottom + 24, legend = legendRow(skin, items, bandX, ox + contentRight, legendY, 140);
  const height = legendY + 44 + legend.rows * 20 - 20;
  return finish(ctx, { skin, model: input, width: W, height, fallbackTitle: 'Mapa de historias', fallbackDesc: `Mapa de historias con ${n} actividades y ${slices.length} entregas.`, body: out(rows) + legend.markup });
}

/* ------------------------------------------------------------------ journey (references/type-journey.md) */
const SENT = ['high', 'medhigh', 'neutral', 'medlow', 'low'], SENT_LABEL = { high: 'ALTO', medhigh: 'MEDIO-ALTO', neutral: 'NEUTRO', medlow: 'MEDIO-BAJO', low: 'BAJO' };
function renderJourney(input, skinName = 'light') {
  const skin = skinOf(skinName), ctx = newCtx(), allStages = list(input.stages);
  if (allStages.length > 6) ctx.warnings.push('Más de 6 etapas: solo se dibujan 6. Divide en dos recorridos.');
  const stages = allStages.slice(0, 6).map((s, i) => ({ id: idOf(s, i, 's'), name: str(s.name, 24), level: Math.max(0, SENT.indexOf(s.sentiment) < 0 ? 2 : SENT.indexOf(s.sentiment)), action: str(s.action, 40), touch: str(s.touch, 40), metric: str(s.metric, 40) }));
  const n = stages.length, stageIdx = Object.fromEntries(stages.map((s, i) => [s.id, i]));
  const labels = [str(input.row1Label, 16).toUpperCase() || 'ACCIONES', str(input.row2Label, 16).toUpperCase() || 'CANALES', str(input.row3Label, 16).toUpperCase()];
  const hasMetric = !!labels[2] && stages.some(s => s.metric);
  const lows = stages.map(s => s.level), trough = n > 1 && Math.max(...lows) > Math.min(...lows) ? lows.indexOf(Math.max(...lows)) : -1;   // level index grows downward: max = lowest feeling
  if (n > 1 && trough < 0) ctx.warnings.push('Todas las etapas tienen el mismo sentimiento: sin curva no hay recorrido; usa Proceso o Línea de tiempo.');
  const pains = [];
  for (const p of list(input.pains)) {
    const si = p.stage === '' || p.stage == null ? (n ? 0 : undefined) : stageIdx[String(p.stage)];
    if (si === undefined || !str(p.text, 28)) continue;
    if (pains.length >= 2) { ctx.warnings.push('Máximo 2 marcadores de dolor.'); break; }
    if (si !== trough) ctx.warnings.push('Un marcador de dolor fuera de la etapa valle borra la señal.');
    pains.push({ si, text: str(p.text, 28).toUpperCase() });
  }
  const M = 120, PITCH = 224, contentRight = M + Math.max(1, n) * PITCH - 24, contentW = contentRight + 40, W = Math.max(960, contentW), ox = Math.floor((W - contentW) / 8) * 4;
  const colL = i => ox + M + i * PITCH, colC = i => colL(i) + 100, x0 = ox + M, x1 = ox + contentRight;
  const BAND = 100, lvY = k => BAND + 40 * k, ROW0 = 280;
  const painMax = Math.max(0, ...stages.map((_, i) => pains.filter(p => p.si === i).length)), h1 = 56 + 20 * painMax, h2 = 48;
  const rowTop = [ROW0, ROW0 + h1, ROW0 + h1 + h2], rowCount = hasMetric ? 3 : 2, bottom = rowTop[rowCount - 1] + h2;
  const rows = ['<!-- Stage headers -->'];
  stages.forEach((s, i) => rows.push(T(colC(i), 40, `ETAPA ${i + 1}`, { size: 8, fill: skin.muted, mono: true, anchor: 'middle', ls: '0.14em' }), T(colC(i), 60, fit(ctx, s.name, 188, 12), { size: 12, fill: skin.ink, weight: 600, anchor: 'middle' })));
  rows.push('<!-- Sentiment band: reference hairlines -->');
  const shown = SENT.filter((k, i) => i % 2 === 0 || stages.some(s => s.level === i));
  shown.forEach(k => { const i = SENT.indexOf(k); rows.push(L(x0, lvY(i), x1, lvY(i), skin.inkA(0.1), 0.8), T(x0 - 8, lvY(i) + 4, SENT_LABEL[k], { size: 8, fill: skin.muted, mono: true, anchor: 'end', ls: '0.10em' })); });
  if (n) {
    rows.push('<!-- Sentiment curve (data curve, not a connector) -->');
    const pts = stages.map((s, i) => [colC(i), lvY(s.level)]);
    let run = [pts[0]], color = skin.muted; const flush = () => { if (run.length > 1) rows.push(`<polyline points="${run.map(p => p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round"/>`); };
    for (let i = 1; i < n; i++) {
      const c = i === trough ? skin.accent : skin.muted;
      if (c !== color) { flush(); run = [pts[i - 1]]; color = c; }
      run.push(pts[i]);
    }
    flush();
    pts.forEach((p, i) => rows.push(`<circle cx="${p[0]}" cy="${p[1]}" r="5" fill="${i === trough ? skin.accent : skin.muted}"/>`));
  }
  rows.push('<!-- Row separators + labels -->');
  for (let r = 0; r < rowCount; r++) rows.push(L(x0, rowTop[r], x1, rowTop[r], skin.inkA(0.1), 0.8));
  const rowLabel = (r, h, text, base) => rows.push(T(x0 - 8, rowTop[r] + base, text, { size: 8, fill: skin.muted, mono: true, anchor: 'end', ls: '0.14em' }));
  rowLabel(0, h1, labels[0], h1 / 2 + 4); rowLabel(1, h2, labels[1], 28); if (hasMetric) rowLabel(2, h2, labels[2], 28);
  stages.forEach((s, i) => {
    rows.push(T(colC(i), rowTop[0] + 20, fit(ctx, s.action, 188, 12), { size: 12, fill: skin.ink, anchor: 'middle' }), T(colC(i), rowTop[1] + 28, fit(ctx, s.touch, 188, 9, true), { size: 9, fill: skin.muted, mono: true, anchor: 'middle' }));
    if (hasMetric) rows.push(T(colC(i), rowTop[2] + 28, fit(ctx, s.metric, 188, 9, true), { size: 9, fill: skin.muted, mono: true, anchor: 'middle' }));
  });
  pains.forEach((p, k) => {
    const same = pains.filter(q => q.si === p.si), order = same.indexOf(p), w = Math.min(184, ceil4(monoW(p.text, 8, 0.04) + 16)), y = rowTop[0] + 32 + 20 * order;
    rows.push(R(colC(p.si) - w / 2, y, w, 16, { rx: 2, fill: skin.accentA(0.08), stroke: skin.accentA(0.5), sw: 0.8, dash: '3,3' }), T(colC(p.si), y + 12, fit(ctx, p.text, w - 12, 8, true, 0.04), { size: 8, fill: skin.accent, mono: true, anchor: 'middle', ls: '0.04em' }));
  });
  const items = [{ curve: true, color: skin.muted, label: 'Curva de sentimiento' }];
  if (trough >= 0) items.push({ curve: true, color: skin.accent, label: 'Etapa valle' });
  if (pains.length) items.push({ fill: skin.accentA(0.08), stroke: skin.accentA(0.5), sw: 0.8, dash: '3,3', label: 'Marcador de dolor' });
  const legendY = bottom + 28, legend = legendRow(skin, items, ox + 40, x1, legendY, 170);
  const height = legendY + 44 + legend.rows * 20 - 20;
  return finish(ctx, { skin, model: input, width: W, height, fallbackTitle: 'Recorrido de usuario', fallbackDesc: `Recorrido de usuario en ${n} etapas con su curva de sentimiento.`, body: out(rows) + legend.markup });
}

/* ------------------------------------------------------------------ samples + editor specs */
const STYLE_OPTS = [['default', 'Gris (normal)'], ['accent', 'Acento (el más acoplado)']];
const SAMPLE = {
  swimlane: { kind: 'swimlane', title: 'Publicar un artículo', eyebrow: 'Carriles · Diagram Design', desc: 'Carriles que muestran un artículo desde el borrador MDX, la revisión, la edición y la aprobación hasta el despliegue en Cloudflare Pages.',
    lanes: [{ id: 'l1', name: 'Autor' }, { id: 'l2', name: 'Revisor' }, { id: 'l3', name: 'Editor' }, { id: 'l4', name: 'CI / CD' }],
    steps: [
      { id: 's1', lane: 'l1', name: 'Redactar MDX', sub: 'src/contenido/…', col: 1 }, { id: 's2', lane: 'l1', name: 'Abrir PR', sub: 'gh pr create', col: 2 },
      { id: 's3', lane: 'l2', name: 'Revisar contenido', sub: 'datos · voz', col: 3 }, { id: 's4', lane: 'l3', name: 'Pulir texto', sub: 'estilo · ediciones', col: 3 },
      { id: 's5', lane: 'l3', name: 'Aprobar merge', sub: 'squash · main', col: 4 }, { id: 's6', lane: 'l4', name: 'Compilar', sub: 'astro build', col: 4 }, { id: 's7', lane: 'l4', name: 'Desplegar', sub: 'cloudflare pages', col: 5, focal: true },
    ],
    flows: [
      { from: 's1', to: 's2' }, { from: 's2', to: 's3', label: 'Traspaso' }, { from: 's3', to: 's4', label: 'Revisión', dashed: true }, { from: 's4', to: 's5' },
      { from: 's5', to: 's6', label: 'Dispara deploy', style: 'accent' }, { from: 's6', to: 's7' },
    ] },
  deployment: { kind: 'deployment', title: 'Servicio de checkout, producción', eyebrow: 'Despliegue · Diagram Design', desc: 'Despliegue del servicio de checkout en una zona de borde con CDN, una zona de producción con ingress y pods de API, y una zona de datos con Postgres primario replicando a un standby.',
    zones: [{ id: 'z1', name: 'Borde' }, { id: 'z2', name: 'Prod / eu-west-1' }, { id: 'z3', name: 'Datos' }],
    nodes: [
      { id: 'cdn', zone: 'z1', name: 'Cloudflare', tag: 'CDN', replicas: 1, style: 'external' }, { id: 'ing', zone: 'z2', name: 'ingress', tag: 'POD', replicas: 1, style: 'backend' },
      { id: 'app', zone: 'z2', name: 'app', tag: 'POD', replicas: 3, style: 'backend' }, { id: 'pri', zone: 'z3', name: 'rds-primary', tag: 'MANAGED', replicas: 1, style: 'focal' }, { id: 'sby', zone: 'z3', name: 'rds-standby', tag: 'MANAGED', replicas: 1, style: 'store' },
    ],
    artifacts: [
      { node: 'cdn', name: 'edge-cache', version: 'v1.2' }, { node: 'ing', name: 'nginx-ingress', version: 'v1.11' }, { node: 'app', name: 'checkout-api', version: 'v2.4.1' }, { node: 'app', name: 'sidecar-otel', version: 'v0.9' },
      { node: 'pri', name: 'postgres', version: '16.2' }, { node: 'sby', name: 'postgres', version: '16.2' },
    ],
    paths: [
      { from: 'cdn', to: 'ing', label: 'HTTPS:443' }, { from: 'ing', to: 'app', label: 'HTTP:8080' }, { from: 'app', to: 'pri', label: 'TLS:5432' }, { from: 'pri', to: 'sby', label: 'WAL stream', dashed: true, accent: true },
    ] },
  nested: { kind: 'nested', title: 'La jerarquía de guías del proyecto', eyebrow: 'Anidado · Diagram Design', desc: 'Diagrama anidado que muestra cómo la guía del proyecto hereda los alcances más amplios: global, bóveda, negocio y marketing.',
    levels: [{ name: '~/.claude/ (global)' }, { name: '~/bóveda/ (notas)' }, { name: '/negocio' }, { name: '/marketing' }, { name: '/proyecto' }],
    centerTitle: 'GUÍA DEL PROYECTO', centerSub: 'hereda todos los niveles superiores', callout1: 'sin imports ni configuración', callout2: 'la estructura ES el índice' },
  medallion: { kind: 'medallion', title: 'Medallón de cinco niveles para analítica de comercio', eyebrow: 'Medallón · Diagram Design', desc: 'Los eventos de navegación y los pedidos pasan del almacenamiento crudo a los niveles anonimizado, preparado y agregado antes del archivado por ciclo de vida.',
    exampleLabel: 'Ejemplo de comercio',
    tiers: [
      { id: 't1', name: 'Crudo', bucket: 'raw-comercio', style: 'outer', tool: 'Ingesta NiFi', format: 'JSON · Parquet', writer: 'Ingeniería de datos', ex1: 'eventos de navegación', ex2: 'registros de pedidos' },
      { id: 't2', name: 'Anonimizado', bucket: 'anon-comercio', style: 'default', tool: 'Trino SQL', format: 'Iceberg · particionado', writer: 'Ingeniería de datos', ex1: 'seudónimos de sesión', ex2: 'IDs cliente enmascarados', promo: 'Enmascarar IDs', promoStyle: 'normal' },
      { id: 't3', name: 'Preparado', bucket: 'staging-comercio', style: 'default', tool: 'Trino · notebooks', format: 'Iceberg · limpio', writer: 'Ciencia de datos', ex1: 'hechos de pedido unidos', ex2: 'eventos validados', promo: 'Limpiar + unir', promoStyle: 'normal' },
      { id: 't4', name: 'Agregado', bucket: 'analytics-marts', style: 'focal', tool: 'Trino INSERT', format: 'Iceberg · métricas', writer: 'Ciencia de datos', ex1: 'tasa de conversión diaria', ex2: 'ingresos por canal', promo: 'Agregar', promoStyle: 'normal' },
      { id: 't5', name: 'Archivo', bucket: 'archive-comercio', style: 'cold', tool: 'Ciclo de vida del bucket', format: 'Frío · inmutable', writer: 'Ingeniería de datos', ex1: 'navegación retenida', ex2: 'pedidos cerrados', promo: 'Ciclo de vida', promoStyle: 'lifecycle' },
    ],
    paths: [{ tag: 'Ruta SQL', title: 'Trino INSERT INTO … SELECT', sub: 'filtrar · unir · agregar — transformaciones repetibles' }, { tag: 'Ruta notebook', title: 'Notebooks Python sobre el almacenamiento', sub: 'explorar · validar · modelar — análisis interactivo' }] },
  'dp-security-matrix': { kind: 'dp-security-matrix', title: 'Matriz de acceso a la plataforma', eyebrow: 'Matriz de seguridad · Diagram Design', desc: 'Matriz de permisos de cuatro grupos de usuarios sobre los componentes de la plataforma de datos; los consumidores solo pueden hacer SELECT sobre el catálogo agregado.',
    focalLabel: 'Regla de acceso clave', noneLabel: 'Sin acceso',
    roles: [{ id: 'r1', name: 'Administradores', code: 'DL-DataAdmins' }, { id: 'r2', name: 'Ingenieros', code: 'DL-DataEngineers' }, { id: 'r3', name: 'Científicos', code: 'DL-DataScientists' }, { id: 'r4', name: 'Consumidores', code: 'DL-DataConsumers' }],
    components: [
      { id: 'c1', name: 'Keycloak', hint: 'SSO' }, { id: 'c2', name: 'MinIO · bucket crudo' }, { id: 'c3', name: 'MinIO · anon · stg · agg' }, { id: 'c4', name: 'Trino · catálogo crudo' },
      { id: 'c5', name: 'Trino · anon-staging' }, { id: 'c6', name: 'Trino · agregado' }, { id: 'c7', name: 'JupyterHub' }, { id: 'c8', name: 'NiFi' },
    ],
    cells: [
      ['c1', ['Admin', 'full'], ['Login', 'read'], ['Login', 'read'], ['Login', 'read']], ['c2', ['Total', 'full'], ['L/E', 'rw'], ['Sin acceso', 'none'], ['Sin acceso', 'none']],
      ['c3', ['Total', 'full'], ['L/E', 'rw'], ['Lectura', 'read'], ['Sin acceso', 'none']], ['c4', ['Total', 'full'], ['L/E', 'rw'], ['Sin acceso', 'none'], ['Sin acceso', 'none']],
      ['c5', ['Total', 'full'], ['L/E', 'rw'], ['SELECT', 'read'], ['Sin acceso', 'none']], ['c6', ['Total', 'full'], ['L/E', 'rw'], ['SELECT', 'read'], ['Solo SELECT', 'read', 'único acceso de consumo']],
      ['c7', ['Admin', 'full'], ['L/E', 'rw'], ['L/E', 'rw'], ['Sin acceso', 'none']], ['c8', ['Admin', 'full'], ['L/E', 'rw'], ['Lectura', 'read'], ['Sin acceso', 'none']],
    ].flatMap(([comp, ...vals]) => vals.map(([value, level, sub], j) => ({ comp, role: `r${j + 1}`, value, level, ...(sub ? { sub, focal: true } : {}) }))) },
  kanban: { kind: 'kanban', title: 'Tablero del equipo de plataforma', eyebrow: 'Kanban · Diagram Design', desc: 'Tablero Kanban del trabajo en curso de un equipo de plataforma, con la columna En curso sobre su límite WIP y una tarjeta bloqueada a la espera de una ventana de mantenimiento.',
    columns: [{ id: 'c1', name: 'Pendiente', limit: '' }, { id: 'c2', name: 'En curso', limit: 3 }, { id: 'c3', name: 'Revisión', limit: 3 }, { id: 'c4', name: 'Hecho', limit: '' }],
    cards: [
      { column: 'c1', name: 'Límite de peticiones API', sub: 'AVA-201 · priya' }, { column: 'c1', name: 'Limpiar módulos Terraform', sub: 'AVA-205 · leo' }, { column: 'c1', name: 'Renovar docs onboarding', sub: 'AVA-209 · maya' },
      { column: 'c2', name: 'Actualizar a Postgres 16', sub: 'AVA-118 · sam', state: 'blocked' }, { column: 'c2', name: 'Migrar pool de nodos K8s', sub: 'AVA-142 · priya' }, { column: 'c2', name: 'Rotación de tokens auth', sub: 'AVA-150 · leo' }, { column: 'c2', name: 'Paneles de observabilidad', sub: 'AVA-161 · dara' },
      { column: 'c3', name: 'Limpiar feature flags', sub: 'AVA-176 · nadia' }, { column: 'c3', name: 'Integración SSO proveedor', sub: 'AVA-183 · sam', state: 'waiting' },
      { column: 'c4', name: 'Retención de logs', sub: 'AVA-090 · leo', state: 'done' }, { column: 'c4', name: 'Precalentar caché de CI', sub: 'AVA-097 · maya', state: 'done' },
    ] },
  'story-map': { kind: 'story-map', title: 'Reportes, primera entrega', eyebrow: 'Mapa de historias · Diagram Design', desc: 'Mapa de historias de la primera entrega de una herramienta de reportes: cuatro actividades, el esqueleto de pasos, tres entregas y la línea de corte tras el MVP.', cutLabel: 'Corte versión',
    activities: [{ id: 'a1', name: 'Encontrar los datos' }, { id: 'a2', name: 'Armar el reporte' }, { id: 'a3', name: 'Compartirlo' }, { id: 'a4', name: 'Confiar en él' }],
    steps: [{ activity: 'a1', name: 'Buscar conjuntos' }, { activity: 'a1', name: 'Previsualizar filas' }, { activity: 'a2', name: 'Elegir columnas' }, { activity: 'a2', name: 'Agregar un gráfico' }, { activity: 'a3', name: 'Enviar un enlace' }, { activity: 'a4', name: 'Revisar frescura' }],
    slices: [{ id: 's1', name: 'MVP' }, { id: 's2', name: 'Versión 2' }, { id: 's3', name: 'Después' }],
    stories: [
      { slice: 's1', activity: 'a1', name: 'Búsqueda por palabra', sub: 'RPT-101 · 3pt' }, { slice: 's1', activity: 'a2', name: 'Tabla + un gráfico', sub: 'RPT-102 · 5pt' }, { slice: 's1', activity: 'a3', name: 'Enlace público', sub: 'RPT-103 · 2pt' }, { slice: 's1', activity: 'a4', name: 'Sello de fecha', sub: 'RPT-104 · 1pt' },
      { slice: 's2', activity: 'a1', name: 'Filtros guardados', sub: 'RPT-110 · 3pt' }, { slice: 's2', activity: 'a3', name: 'Correo programado', sub: 'RPT-112 · 5pt' }, { slice: 's2', activity: 'a4', name: 'Permisos por fila', sub: 'RPT-114 · 3pt', risk: true },
      { slice: 's3', activity: 'a1', name: 'Consulta natural', sub: 'RPT-120 · 8pt' }, { slice: 's3', activity: 'a4', name: 'Alertas de anomalías', sub: 'RPT-121 · 5pt' },
    ] },
  journey: { kind: 'journey', title: 'De prueba a pago: la primera semana', eyebrow: 'Recorrido · Diagram Design', desc: 'Recorrido de un usuario nuevo en cinco etapas, con una curva de sentimiento que cae al alcanzar el límite de uso y se recupera al contratar.', row1Label: 'Acciones', row2Label: 'Canales', row3Label: '',
    stages: [
      { id: 's1', name: 'Registro', sentiment: 'high', action: 'Crear espacio de trabajo', touch: 'formulario de alta' }, { id: 's2', name: 'Primer uso', sentiment: 'neutral', action: 'Importar primer conjunto', touch: 'asistente de inicio' },
      { id: 's3', name: 'Invitar al equipo', sentiment: 'high', action: 'Añadir 3 compañeros', touch: 'correo de invitación' }, { id: 's4', name: 'Llega al límite', sentiment: 'low', action: 'Exportación bloqueada', touch: 'modal en la app' }, { id: 's5', name: 'Contratar', sentiment: 'neutral', action: 'Elegir el plan anual', touch: 'página de facturación' },
    ],
    pains: [{ stage: 's4', text: 'Sin aviso al 80 %' }, { stage: 's4', text: 'Precios a 3 clics' }] },
};

const SPEC = {
  swimlane: { fields: [], lists: [
    { key: 'lanes', title: 'Carriles (de arriba abajo)', hint: 'Un carril por actor o equipo (máx. 5).', max: 5, blank: { name: 'Carril' }, cols: [{ key: 'name', label: 'Nombre (máx. 14)', max: 14 }] },
    { key: 'steps', title: 'Pasos', hint: 'Cada paso pertenece a un solo carril. «Columna» ordena de izquierda a derecha; vacío = automática según las conexiones.', max: 9, blank: { lane: '', name: 'Paso', sub: '', col: '' },
      cols: [{ key: 'name', label: 'Nombre', max: 22 }, { key: 'sub', label: 'Detalle técnico', max: 24 }, { key: 'lane', label: 'Carril', type: 'ref', ref: 'lanes' }, { key: 'col', label: 'Columna (1-9)', type: 'number' }, { key: 'focal', label: 'Resultado focal (acento)', short: 'Focal', type: 'check' }] },
    { key: 'flows', title: 'Conexiones', hint: 'Los traspasos entre carriles son las conexiones más importantes; usa el acento solo en el más acoplado.', max: 12, blank: { from: '', to: '', label: '', style: 'default' },
      cols: [{ key: 'from', label: 'Origen', type: 'ref', ref: 'steps' }, { key: 'to', label: 'Destino', type: 'ref', ref: 'steps' }, { key: 'label', label: 'Texto (máx. 14)', max: 14 }, { key: 'style', label: 'Estilo', type: 'select', options: STYLE_OPTS }, { key: 'dashed', label: 'Bucle de revisión (discontinua)', short: 'Discontinua', type: 'check' }] },
  ] },
  deployment: { fields: [], lists: [
    { key: 'zones', title: 'Zonas (entorno o frontera de red)', max: 3, blank: { name: 'Zona' }, cols: [{ key: 'name', label: 'Nombre (máx. 18)', max: 18 }] },
    { key: 'nodes', title: 'Nodos de infraestructura', hint: 'Un nodo por host o servicio, con réplicas en la insignia (no un nodo por réplica).', max: 6, blank: { zone: '', name: 'Nodo', tag: 'POD', replicas: 1, style: 'backend' },
      cols: [{ key: 'name', label: 'Nombre', max: 22 }, { key: 'zone', label: 'Zona', type: 'ref', ref: 'zones' }, { key: 'tag', label: 'Tipo (POD, VM, CDN…)', max: 7 }, { key: 'replicas', label: 'Réplicas', type: 'number' },
        { key: 'style', label: 'Estilo', type: 'select', options: [['backend', 'Nodo de infraestructura'], ['focal', 'Foco / primario (acento)'], ['store', 'Almacén / réplica'], ['external', 'Gestionado / CDN']] }] },
    { key: 'artifacts', title: 'Artefactos desplegados', hint: 'Imagen o servicio con su versión; el nodo puede llevar varios (sidecar).', max: 9, blank: { node: '', name: 'servicio', version: 'v1.0' },
      cols: [{ key: 'node', label: 'Nodo', type: 'ref', ref: 'nodes' }, { key: 'name', label: 'Nombre', max: 26 }, { key: 'version', label: 'Versión', max: 12 }] },
    { key: 'paths', title: 'Rutas de red', hint: 'Protocolo y puerto son el contenido del diagrama. Cruzar zonas dibuja azul; discontinua = replicación o asíncrona.', max: 8, blank: { from: '', to: '', label: 'HTTPS:443' },
      cols: [{ key: 'from', label: 'Origen', type: 'ref', ref: 'nodes' }, { key: 'to', label: 'Destino', type: 'ref', ref: 'nodes' }, { key: 'label', label: 'Protocolo:puerto (máx. 14)', max: 14 },
        { key: 'dashed', label: 'Replicación / asíncrona', short: 'Discontinua', type: 'check' }, { key: 'accent', label: 'En foco (acento)', short: 'Acento', type: 'check' }] },
  ] },
  nested: { fields: [{ key: 'centerTitle', label: 'Título del nivel interior', max: 40 }, { key: 'centerSub', label: 'Subtítulo del nivel interior', max: 60 }, { key: 'callout1', label: 'Nota con flecha (opcional)', max: 40 }, { key: 'callout2', label: 'Nota al pie (opcional)', max: 40 }],
    lists: [{ key: 'levels', title: 'Niveles (del más amplio al más específico)', hint: 'El último es el focal (acento). 3–5 niveles; máximo 6.', max: 6, blank: { name: '/nivel', glyph: true },
      cols: [{ key: 'name', label: 'Etiqueta del anillo', max: 28 }, { key: 'glyph', label: 'Icono de archivo', short: 'Icono', type: 'check' }] }] },
  medallion: { fields: [{ key: 'exampleLabel', label: 'Rótulo de los ejemplos', max: 24 }], lists: [
    { key: 'tiers', title: 'Niveles (de izquierda a derecha)', hint: 'Exactamente uno focal. «Flecha desde el anterior» rotula la promoción que llega a este nivel.', max: 6,
      blank: { name: 'Nivel', bucket: 'bucket', style: 'default', tool: '', format: '', writer: '', ex1: '', ex2: '', promo: '', promoStyle: 'normal', color: '' },
      cols: [{ key: 'name', label: 'Nombre', max: 16 }, { key: 'bucket', label: 'Bucket', max: 24 }, { key: 'style', label: 'Estilo', type: 'select', options: [['outer', 'Exterior'], ['default', 'Normal'], ['focal', 'Focal (acento)'], ['cold', 'Frío / archivo']] },
        { key: 'tool', label: 'Herramienta', max: 60 }, { key: 'format', label: 'Formato', max: 60 }, { key: 'writer', label: 'Quién escribe', max: 60 }, { key: 'ex1', label: 'Ejemplo 1', max: 40 }, { key: 'ex2', label: 'Ejemplo 2', max: 40 },
        { key: 'promo', label: 'Flecha desde el anterior (máx. 14)', max: 14 }, { key: 'promoStyle', label: 'Tipo de flecha', type: 'select', options: [['normal', 'Normal'], ['lifecycle', 'Ciclo de vida (discontinua)']] }, { key: 'color', label: 'Color propio #rrggbb (máx. 2)', max: 7 }] },
    { key: 'paths', title: 'Rutas de escritura (opcional)', hint: 'Cómo se mueve el dato entre niveles, no qué contiene cada nivel.', max: 2, blank: { tag: 'Ruta', title: '', sub: '' },
      cols: [{ key: 'tag', label: 'Etiqueta', max: 14 }, { key: 'title', label: 'Título', max: 40 }, { key: 'sub', label: 'Detalle', max: 60 }] },
  ] },
  'dp-security-matrix': { fields: [{ key: 'noneLabel', label: 'Texto de «sin acceso»', max: 20 }, { key: 'focalLabel', label: 'Leyenda de la celda focal', max: 40 }], lists: [
    { key: 'roles', title: 'Roles (columnas)', max: 6, blank: { name: 'Rol', code: '' }, cols: [{ key: 'name', label: 'Nombre', max: 24 }, { key: 'code', label: 'Grupo AD', max: 26 }] },
    { key: 'components', title: 'Componentes (filas)', max: 14, blank: { name: 'Componente', hint: '' }, cols: [{ key: 'name', label: 'Nombre', max: 34 }, { key: 'hint', label: 'Nota (p. ej. SSO)', max: 10 }] },
    { key: 'cells', title: 'Permisos', hint: 'Las combinaciones que omitas se dibujan como «sin acceso». Marca una sola celda focal.', max: 84, blank: { comp: '', role: '', value: '', level: 'none' },
      cols: [{ key: 'comp', label: 'Componente', type: 'ref', ref: 'components' }, { key: 'role', label: 'Rol', type: 'ref', ref: 'roles' }, { key: 'value', label: 'Texto de la celda', max: 24 },
        { key: 'level', label: 'Nivel', type: 'select', options: [['full', 'Total / admin'], ['rw', 'Lectura y escritura'], ['read', 'Solo lectura'], ['none', 'Sin acceso']] }, { key: 'sub', label: 'Segunda línea (focal)', max: 30 }, { key: 'focal', label: 'Celda focal (acento)', short: 'Focal', type: 'check' }] },
  ] },
  kanban: { fields: [], lists: [
    { key: 'columns', title: 'Columnas', hint: 'Límite WIP vacío = cola o columna final (solo se muestra el número). «Más» agrega una tarjeta «+N más».', max: 5, blank: { name: 'Columna', limit: '', more: '' },
      cols: [{ key: 'name', label: 'Nombre', max: 20 }, { key: 'limit', label: 'Límite WIP', type: 'number' }, { key: 'more', label: 'Más (+N ocultas)', type: 'number' }] },
    { key: 'cards', title: 'Tarjetas', hint: 'Máximo 4 por columna y 12 en total. Sin flechas: un tablero muestra estado, no flujo.', max: 12, blank: { column: '', name: 'Tarea', sub: '', state: 'default' },
      cols: [{ key: 'name', label: 'Título', max: 40 }, { key: 'sub', label: 'TICKET · responsable', max: 40 }, { key: 'column', label: 'Columna', type: 'ref', ref: 'columns' },
        { key: 'state', label: 'Estado', type: 'select', options: [['default', 'Normal'], ['blocked', 'Bloqueada (acento)'], ['waiting', 'En espera / externa'], ['done', 'Hecha']] }] },
  ] },
  'story-map': { fields: [{ key: 'cutLabel', label: 'Rótulo del corte (máx. 14)', max: 14 }], lists: [
    { key: 'activities', title: 'Actividades (columna narrativa, de izquierda a derecha)', max: 5, blank: { name: 'Actividad' }, cols: [{ key: 'name', label: 'Nombre', max: 24 }] },
    { key: 'steps', title: 'Pasos del esqueleto (máx. 2 por actividad)', max: 10, blank: { activity: '', name: 'Paso' }, cols: [{ key: 'name', label: 'Paso', max: 24 }, { key: 'activity', label: 'Actividad', type: 'ref', ref: 'activities' }] },
    { key: 'slices', title: 'Entregas (de arriba abajo; el corte va bajo la primera)', max: 3, blank: { name: 'Entrega' }, cols: [{ key: 'name', label: 'Nombre (MVP, Versión 2…)', max: 12 }] },
    { key: 'stories', title: 'Historias', hint: 'Resultados visibles para el usuario. Máx. 4 por entrega y 12 en total; solo una de riesgo.', max: 12, blank: { slice: '', activity: '', name: 'Historia', sub: '' },
      cols: [{ key: 'name', label: 'Título', max: 24 }, { key: 'sub', label: 'Ticket · estimación', max: 24 }, { key: 'activity', label: 'Actividad', type: 'ref', ref: 'activities' }, { key: 'slice', label: 'Entrega', type: 'ref', ref: 'slices' }, { key: 'risk', label: 'La más arriesgada (acento)', short: 'Riesgo', type: 'check' }] },
  ] },
  journey: { fields: [{ key: 'row1Label', label: 'Rótulo de la fila 1', max: 16 }, { key: 'row2Label', label: 'Rótulo de la fila 2', max: 16 }, { key: 'row3Label', label: 'Rótulo de la fila 3 (opcional)', max: 16 }], lists: [
    { key: 'stages', title: 'Etapas (de izquierda a derecha)', hint: 'Un sentimiento con nombre por etapa; nunca una puntuación numérica. La etapa más baja se resalta en acento.', max: 6, blank: { name: 'Etapa', sentiment: 'neutral', action: '', touch: '', metric: '' },
      cols: [{ key: 'name', label: 'Nombre', max: 24 }, { key: 'sentiment', label: 'Sentimiento', type: 'select', options: [['high', 'Alto'], ['medhigh', 'Medio-alto'], ['neutral', 'Neutro'], ['medlow', 'Medio-bajo'], ['low', 'Bajo']] },
        { key: 'action', label: 'Fila 1 (acción)', max: 40 }, { key: 'touch', label: 'Fila 2 (canal)', max: 40 }, { key: 'metric', label: 'Fila 3 (opcional)', max: 40 }] },
    { key: 'pains', title: 'Marcadores de dolor (máx. 2, solo en la etapa más baja)', max: 2, blank: { stage: '', text: '' }, cols: [{ key: 'stage', label: 'Etapa', type: 'ref', ref: 'stages' }, { key: 'text', label: 'Fricción (máx. 28)', max: 28 }] },
  ] },
};

export const KINDS_LANES = {
  swimlane: { label: 'Carriles (swimlane)', render: renderSwimlane, sample: SAMPLE.swimlane, spec: SPEC.swimlane },
  deployment: { label: 'Despliegue', render: renderDeployment, sample: SAMPLE.deployment, spec: SPEC.deployment },
  nested: { label: 'Anidado', render: renderNested, sample: SAMPLE.nested, spec: SPEC.nested },
  medallion: { label: 'Medallón', render: renderMedallion, sample: SAMPLE.medallion, spec: SPEC.medallion },
  'dp-security-matrix': { label: 'Matriz de seguridad', render: renderMatrix, sample: SAMPLE['dp-security-matrix'], spec: SPEC['dp-security-matrix'] },
  kanban: { label: 'Kanban', render: renderKanban, sample: SAMPLE.kanban, spec: SPEC.kanban },
  'story-map': { label: 'Mapa de historias', render: renderStoryMap, sample: SAMPLE['story-map'], spec: SPEC['story-map'] },
  journey: { label: 'Recorrido de usuario', render: renderJourney, sample: SAMPLE.journey, spec: SPEC.journey },
};
