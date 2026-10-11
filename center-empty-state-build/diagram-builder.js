// Diagram builder: turns a plain data model into the diagram-design skill's exact markup (tokens, node treatments, orthogonal
// connectors with masked labels, legend strip, accessible <svg>) — no AI involved. The shipped skill (assets/diagram-design) is the
// spec; tests/test_diagram_builder.mjs runs the skill's own self_check.py and verify-geometry.py over every output.
// Kinds: graph (architecture / flowchart / process / data flow / dependency), sequence, timeline, bar, quadrant, layers, pyramid.

/* ------------------------------------------------------------------ tokens (references/style-guide.md) */
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const make = t => ({ ...t,
  inkA: a => rgba(t.ink, a), accentA: a => rgba(t.accent, a), mutedA: a => rgba(t.muted, a), softA: a => rgba(t.soft, a) });
export const SKINS = {
  light: make({ paper: '#f5f5f5', paper2: '#ececec', ink: '#2d3142', muted: '#4f5d75', soft: '#5a6580', accent: '#bf4520', link: '#2e5aa8', card: '#ffffff', backendFill: '#ffffff', accentTint: 0.08, dark: false }),
  dark: make({ paper: '#2d3142', paper2: '#393e53', ink: '#f5f5f5', muted: '#bfc0c0', soft: '#949eb2', accent: '#f08a59', link: '#739fdf', card: '#393e53', backendFill: '#393e53', accentTint: 0.08, dark: true }),
};
const SANS = "'Geist', sans-serif", MONO = "'Geist Mono', monospace";

export const esc = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const ceil4 = n => Math.ceil(n / 4) * 4;
const num = n => (Math.round(n * 100) / 100).toString();
const NODE_WIDTHS = [80, 96, 112, 120, 128, 140, 144, 160, 180, 200, 240, 320];
const pickWidth = need => NODE_WIDTHS.find(w => w >= need) ?? 320;
// per-character budgets of style-guide.md: 0.60em sans, 0.62em mono (+ tracking)
const sansW = (text, size) => [...String(text)].length * size * 0.6;
const monoW = (text, size, tracking = 0) => [...String(text)].length * size * (0.62 + tracking);

export const TREATMENTS = {
  focal: { label: 'Focal', tag: 'KEY' }, backend: { label: 'Servicio', tag: 'SVC' }, store: { label: 'Almacén', tag: 'DATA' }, external: { label: 'Externo', tag: 'EXT' },
  input: { label: 'Entrada', tag: 'IN' }, optional: { label: 'Opcional', tag: 'OPT' }, security: { label: 'Seguridad', tag: 'SEC' },
};
// style-guide.md § Node type → treatment: [fill, stroke, strokeDash, tag stroke, tag text]
function treatment(skin, kind) {
  const s = skin;
  switch (kind) {
    case 'focal': return { fill: s.accentA(s.accentTint), stroke: s.accent, tagStroke: s.accentA(0.5), tagText: s.accent };
    case 'store': return { fill: s.inkA(0.05), stroke: s.muted, tagStroke: s.mutedA(0.5), tagText: s.muted };
    case 'external': return { fill: s.inkA(0.03), stroke: s.inkA(0.3), tagStroke: s.inkA(0.22), tagText: s.soft };
    case 'input': return { fill: s.mutedA(0.1), stroke: s.soft, tagStroke: s.softA(0.4), tagText: s.soft };
    case 'optional': return { fill: s.inkA(0.02), stroke: s.inkA(0.2), dash: '4,3', tagStroke: s.inkA(0.22), tagText: s.soft };
    case 'security': return { fill: s.accentA(0.05), stroke: s.accentA(0.5), dash: '4,4', tagStroke: s.accentA(0.4), tagText: s.accent };
    default: return { fill: s.backendFill, stroke: s.ink, tagStroke: s.inkA(0.4), tagText: s.ink };
  }
}

/* ------------------------------------------------------------------ shared svg shell */
function defs(skin, { open = false } = {}) {
  const marker = (id, color) => `<marker id="${id}" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="${color}"/></marker>`;
  return `<defs>\n      ${marker('arrow', skin.muted)}\n      ${marker('arrow-accent', skin.accent)}\n      ${marker('arrow-link', skin.link)}`
    + (open ? `\n      <marker id="arrow-open" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polyline points="0 0, 8 3, 0 6" fill="none" stroke="${skin.muted}" stroke-width="1.2"/></marker>` : '')
    + '\n    </defs>';
}
const slugify = text => String(text || 'diagrama').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'diagrama';

function svgShell({ width, height, skin, slug, title, desc, body, open }) {
  return `<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="${slug}-title ${slug}-desc">
    <title id="${slug}-title">${esc(String(title).slice(0, 60))}</title>
    <desc id="${slug}-desc">${esc(desc)}</desc>
    ${defs(skin, { open })}

    <rect width="100%" height="100%" fill="${skin.paper}"/>
${body}
  </svg>`;
}

function arrowLabel(skin, text, cx, y, color) {           // mask rect + mono label; y = text baseline
  const t = String(text).toUpperCase().slice(0, 14);
  const w = ceil4(monoW(t, 8, 0.06) + 12);
  return { rect: { x: cx - w / 2, y: y - 9, w, h: 12 }, markup: `<rect x="${num(cx - w / 2)}" y="${num(y - 9)}" width="${w}" height="12" rx="2" fill="${skin.paper}"/>\n        <text x="${num(cx)}" y="${num(y)}" fill="${color}" font-size="8" font-family="${MONO}" text-anchor="middle" letter-spacing="0.06em">${esc(t)}</text>` };
}

function legendStrip(skin, items, width, y) {              // items: swatches and arrows; wraps to more rows when needed
  let out = `        <line x1="40" y1="${y}" x2="${width - 40}" y2="${y}" stroke="${skin.inkA(0.1)}" stroke-width="0.8"/>\n        <text x="40" y="${y + 16}" fill="${skin.muted}" font-size="8" font-family="${MONO}" letter-spacing="0.18em">LEGEND</text>\n`;
  let x = 40, row = 0;
  for (const item of items) {
    const w = (item.arrow ? 36 : 20) + sansW(item.label, 8.5) + 4 + 24;
    if (x + w > width - 40 && x > 40) { x = 40; row += 1; }
    const ry = y + 32 + row * 20;
    if (item.arrow) {
      out += `        <line x1="${x}" y1="${ry + 6}" x2="${x + 28}" y2="${ry + 6}" stroke="${item.color}" stroke-width="${item.dash ? 1 : 1.2}"${item.dash ? ' stroke-dasharray="4,3"' : ''} marker-end="url(#${item.marker})"/>\n        <text x="${x + 36}" y="${ry + 8}" fill="${skin.muted}" font-size="8.5" font-family="${SANS}">${esc(item.label)}</text>\n`;
    } else {
      out += `        <rect x="${x}" y="${ry}" width="14" height="10" rx="2" fill="${item.fill}" stroke="${item.stroke}" stroke-width="1"${item.dash ? ` stroke-dasharray="${item.dash}"` : ''}/>\n        <text x="${x + 20}" y="${ry + 8}" fill="${skin.muted}" font-size="8.5" font-family="${SANS}">${esc(item.label)}</text>\n`;
    }
    x += w;
  }
  return { markup: out, rows: row + 1 };
}

/* ------------------------------------------------------------------ geometry helpers for the graph router */
const inflate = (r, d) => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });
const rectsOverlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
function segHitsRect(p, q, r) {                            // axis-aligned segment p→q vs rect
  const x1 = Math.min(p[0], q[0]), x2 = Math.max(p[0], q[0]), y1 = Math.min(p[1], q[1]), y2 = Math.max(p[1], q[1]);
  return x2 > r.x && x1 < r.x + r.w && y2 > r.y && y1 < r.y + r.h;
}
const polyHitsRect = (pts, r) => pts.some((p, i) => i > 0 && segHitsRect(pts[i - 1], p, r));
const polyLength = pts => pts.reduce((sum, p, i) => (i ? sum + Math.abs(p[0] - pts[i - 1][0]) + Math.abs(p[1] - pts[i - 1][1]) : 0), 0);
const dedupe = pts => pts.filter((p, i) => !i || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);

/** Rounded orthogonal path through the vertices (r=8 quarter arcs); `hops` = [{seg, x|y}] bridges over crossings. */
function roundedPath(points, hops = []) {
  const v = dedupe(points);
  if (v.length < 2) return '';
  const last = v.length - 1;
  const dirOf = (a, b) => (a[1] === b[1] ? [Math.sign(b[0] - a[0]), 0] : [0, Math.sign(b[1] - a[1])]);
  const arcs = {};                                         // vertex index -> {start, end}
  for (let i = 1; i < last; i++) {
    const inLen = Math.abs(v[i][0] - v[i - 1][0]) + Math.abs(v[i][1] - v[i - 1][1]);
    const outLen = Math.abs(v[i + 1][0] - v[i][0]) + Math.abs(v[i + 1][1] - v[i][1]);
    const r = Math.min(8, inLen / 2, outLen / 2);
    const [dx1, dy1] = dirOf(v[i - 1], v[i]), [dx2, dy2] = dirOf(v[i], v[i + 1]);
    arcs[i] = { start: [v[i][0] - dx1 * r, v[i][1] - dy1 * r], end: [v[i][0] + dx2 * r, v[i][1] + dy2 * r] };
  }
  let d = `M ${num(v[0][0])},${num(v[0][1])}`;
  for (let i = 1; i <= last; i++) {
    const from = i === 1 ? v[0] : arcs[i - 1].end, to = i === last ? v[last] : arcs[i].start;
    const [dx, dy] = dirOf(v[i - 1], v[i]);
    const mine = hops.filter(h => h.seg === i - 1).sort((a, b) => (dx || dy) * ((dx ? a.x : a.y) - (dx ? b.x : b.y)));
    for (const hop of mine) {
      if (dx) d += ` H ${num(hop.x - dx * 8)} a 8,8 0 0,${dx > 0 ? 1 : 0} ${dx * 16},0`;
      else d += ` V ${num(hop.y - dy * 8)} a 8,8 0 0,${dy > 0 ? 0 : 1} 0,${dy * 16}`;
    }
    d += dx ? ` H ${num(to[0])}` : ` V ${num(to[1])}`;
    if (i < last) d += ` Q ${num(v[i][0])},${num(v[i][1])} ${num(arcs[i].end[0])},${num(arcs[i].end[1])}`;
  }
  return d;
}

/* ------------------------------------------------------------------ graph: normalize, layout, route, render */
const sidesOf = n => ({ L: [n.x, n.y + n.h / 2], R: [n.x + n.w, n.y + n.h / 2], T: [n.x + n.w / 2, n.y], B: [n.x + n.w / 2, n.y + n.h] });

/** Fills defaults and sizes every node from its text (widths from the skin's allowed list, heights on the 4px grid). */
export function normalizeGraph(input) {
  const model = { subtype: 'architecture', direction: 'LR', showIndex: false, ...input };
  model.nodes = (input.nodes || []).map((n, i) => {
    const shape = n.shape || 'box';
    const tag = n.tag !== undefined ? String(n.tag).toUpperCase().slice(0, 5) : (shape === 'box' ? TREATMENTS[n.treatment || 'backend'].tag : '');
    const name = String(n.name ?? '').slice(0, 40), sub = String(n.sub ?? '').slice(0, 48);
    const textNeed = Math.max(sansW(name, 12), monoW(sub, 9)) + 32;
    const w = shape === 'diamond' ? Math.max(128, ceil4(textNeed + 48)) : pickWidth(Math.max(80, textNeed, tag ? monoW(tag, 7, 0.08) + 40 : 0));
    const h = shape === 'diamond' ? 80 : shape === 'oval' ? 40 : 64;
    return { id: n.id ?? `n${i + 1}`, treatment: n.treatment || 'backend', shape, name, sub, tag, x: n.x ?? 0, y: n.y ?? 0, w: n.w || w, h: n.h || h, laid: n.x !== undefined && n.y !== undefined };
  });
  const ids = new Set(model.nodes.map(n => n.id));
  model.edges = (input.edges || []).filter(e => ids.has(e.from) && ids.has(e.to) && e.from !== e.to).map((e, i) => ({ id: e.id ?? `e${i + 1}`, style: 'default', dashed: false, label: '', ...e, label: String(e.label || '').toUpperCase().slice(0, 14) }));
  model.zones = (input.zones || []).map((z, i) => ({ id: z.id ?? `z${i + 1}`, label: String(z.label || '').toUpperCase().slice(0, 18), members: (z.members || []).filter(m => ids.has(m)) })).filter(z => z.members.length);
  return model;
}

/** Layered auto layout (longest-path ranks, barycenter ordering). Positions are multiples of 4. */
export function autoLayout(model) {
  const m = normalizeGraph(model), byId = Object.fromEntries(m.nodes.map(n => [n.id, n]));
  const out = Object.fromEntries(m.nodes.map(n => [n.id, []])), inn = Object.fromEntries(m.nodes.map(n => [n.id, []]));
  const state = {}, forward = [];
  const visit = id => { state[id] = 1; for (const e of m.edges.filter(x => x.from === id)) { if (state[e.to] === 1) continue; forward.push(e); if (!state[e.to]) visit(e.to); } state[id] = 2; };
  m.nodes.filter(n => !m.edges.some(e => e.to === n.id)).concat(m.nodes).forEach(n => { if (!state[n.id]) visit(n.id); });
  for (const e of forward) { out[e.from].push(e.to); inn[e.to].push(e.from); }
  const rank = {};
  const rankOf = id => (rank[id] ??= inn[id].length ? 1 + Math.max(...inn[id].map(rankOf)) : 0);
  m.nodes.forEach(n => rankOf(n.id));
  const levels = [];
  m.nodes.forEach(n => (levels[rank[n.id]] ||= []).push(n.id));
  for (let sweep = 0; sweep < 2; sweep++) levels.forEach((ids, r) => {
    if (!r) return;
    const pos = id => { const parents = inn[id].filter(p => rank[p] === r - 1).map(p => levels[r - 1].indexOf(p)); return parents.length ? parents.reduce((a, b) => a + b, 0) / parents.length : 0; };
    ids.sort((a, b) => pos(a) - pos(b));
  });
  const horizontal = m.direction !== 'TB', MARGIN = 40;
  const longest = Math.max(0, ...m.edges.map(e => e.label.length));
  const labelW = longest ? monoW('X'.repeat(longest), 8, 0.06) + 12 : 0;
  const gapMain = ceil4(Math.min(168, Math.max(horizontal ? 72 : 56, horizontal ? labelW + 80 : labelW > 0 ? 56 : 56))), gapCross = horizontal ? 32 : 40;
  const mainSize = r => Math.max(...levels[r].map(id => (horizontal ? byId[id].w : byId[id].h)));
  const crossTotal = ids => ids.reduce((s, id) => s + (horizontal ? byId[id].h : byId[id].w), 0) + gapCross * (ids.length - 1);
  const maxCross = Math.max(...levels.map(crossTotal));
  let main = MARGIN;
  levels.forEach((ids, r) => {
    let cross = MARGIN + (maxCross - crossTotal(ids)) / 2;
    ids.forEach(id => {
      const n = byId[id];
      const size = horizontal ? n.w : n.h;
      const mainPos = main + (mainSize(r) - size) / 2;
      n.x = ceil4(horizontal ? mainPos : cross); n.y = ceil4(horizontal ? cross : mainPos);
      cross += (horizontal ? n.h : n.w) + gapCross;
    });
    main += mainSize(r) + gapMain;
  });
  return m.nodes.map(n => ({ ...n, x: n.x, y: n.y }));
}

function zoneRects(m) {
  const byId = Object.fromEntries(m.nodes.map(n => [n.id, n]));
  return m.zones.map(z => {
    const ns = z.members.map(id => byId[id]);
    const x1 = Math.min(...ns.map(n => n.x)) - 16, y1 = Math.min(...ns.map(n => n.y)) - 32, x2 = Math.max(...ns.map(n => n.x + n.w)) + 16, y2 = Math.max(...ns.map(n => n.y + n.h)) + 16;
    return { ...z, x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  });
}

const OPP = { L: 'R', R: 'L', T: 'B', B: 'T' };
/** Candidate side pairs for an edge, most natural first. */
function sideCandidates(a, b) {
  const cands = [];
  const hGap = b.x - (a.x + a.w), hGapRev = a.x - (b.x + b.w), vGap = b.y - (a.y + a.h), vGapRev = a.y - (b.y + b.h);
  const hFirst = Math.max(hGap, hGapRev) >= Math.max(vGap, vGapRev);
  const horiz = () => { if (hGap >= 24) cands.push(['R', 'L']); if (hGapRev >= 24) cands.push(['L', 'R']); };
  const vert = () => { if (vGap >= 24) cands.push(['B', 'T']); if (vGapRev >= 24) cands.push(['T', 'B']); };
  if (hFirst) { horiz(); vert(); } else { vert(); horiz(); }
  // single-bend L shapes: leave sideways, enter from above/below (or the reverse)
  const cx = a.x + a.w / 2, bx = b.x + b.w / 2, cy = a.y + a.h / 2, by = b.y + b.h / 2;
  if (b.y > a.y + a.h) { cands.push([bx > cx ? 'R' : 'L', 'T']); } else if (b.y + b.h < a.y) { cands.push([bx > cx ? 'R' : 'L', 'B']); }
  if (b.x > a.x + a.w) { cands.push(['B', 'L']); cands.push(['T', 'L']); } else if (b.x + b.w < a.x) { cands.push(['B', 'R']); cands.push(['T', 'R']); }
  cands.push(by > cy ? ['B', 'T'] : ['T', 'B'], bx > cx ? ['R', 'L'] : ['L', 'R']);
  const seen = new Set();
  return cands.filter(c => { const k = c.join(''); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** Vertices of an orthogonal path from port P1 (leaving side sa) to port P2 (entering side sb). `bias` shifts the middle segment. */
function pathVertices(P1, sa, P2, sb, bias = 0) {
  const [x1, y1] = P1, [x2, y2] = P2;
  const horizA = sa === 'L' || sa === 'R', horizB = sb === 'L' || sb === 'R';
  if (horizA && horizB) {                                                   // H - V - H
    if (y1 === y2) return [P1, P2];
    const mx = (x1 + x2) / 2 + bias; return [P1, [mx, y1], [mx, y2], P2];
  }
  if (!horizA && !horizB) {                                                 // V - H - V
    if (x1 === x2) return [P1, P2];
    const my = (y1 + y2) / 2 + bias; return [P1, [x1, my], [x2, my], P2];
  }
  return horizA ? [P1, [x2, y1], P2] : [P1, [x1, y2], P2];                  // single bend
}

function pathValid(pts, sa, sb, a, b, obstacles) {
  // perpendicular leave/enter + never through a non-endpoint box
  if (pts.length < 2) return false;
  const first = pts[1], enter = pts[pts.length - 2], P1 = pts[0], P2 = pts[pts.length - 1];
  const leaveOk = (sa === 'L' || sa === 'R') ? first[1] === P1[1] && (sa === 'R' ? first[0] > P1[0] : first[0] < P1[0]) : first[0] === P1[0] && (sa === 'B' ? first[1] > P1[1] : first[1] < P1[1]);
  const enterOk = (sb === 'L' || sb === 'R') ? enter[1] === P2[1] && (sb === 'L' ? enter[0] < P2[0] : enter[0] > P2[0]) : enter[0] === P2[0] && (sb === 'T' ? enter[1] < P2[1] : enter[1] > P2[1]);
  if (!leaveOk || !enterOk) return false;
  return !obstacles.some(r => polyHitsRect(pts, r));
}

/** Routes every edge: chooses sides, fans ports along shared edges, avoids other boxes, spreads parallel runs, adds hops. */
export function routeGraph(m) {
  const byId = Object.fromEntries(m.nodes.map(n => [n.id, n]));
  const edges = m.edges.map(e => ({ ...e }));
  const inflated = id => Object.fromEntries(m.nodes.filter(n => n.id !== id).map(n => [n.id, inflate(n, 4)]));
  // 1) sides: the first candidate whose centre-to-centre route clears the other boxes
  for (const e of edges) {
    const a = byId[e.from], b = byId[e.to];
    const obstacles = m.nodes.filter(n => n.id !== a.id && n.id !== b.id).map(n => inflate(n, 4));
    const cands = sideCandidates(a, b);
    let pick = cands[0];
    for (const [sa, sb] of cands) {
      const pts = pathVertices(sidesOf(a)[sa], sa, sidesOf(b)[sb], sb);
      if (pathValid(pts, sa, sb, a, b, obstacles)) { pick = [sa, sb]; break; }
    }
    [e.sa, e.sb] = pick;
  }
  // decision diamonds: every exit leaves from its own corner (conventionally Yes right, No below), never the one entered from
  for (const d of m.nodes.filter(n => n.shape === 'diamond')) {
    const used = new Set(edges.filter(e => e.to === d.id).map(e => e.sb));
    for (const e of edges.filter(x => x.from === d.id)) {
      const b = byId[e.to], obstacles = m.nodes.filter(n => n.id !== d.id && n.id !== b.id).map(n => inflate(n, 4));
      const free = sideCandidates(d, b).filter(([sa]) => !used.has(sa));
      const ok = free.find(([sa, sb]) => pathValid(pathVertices(sidesOf(d)[sa], sa, sidesOf(b)[sb], sb), sa, sb, d, b, obstacles)) || free[0];
      if (ok) { [e.sa, e.sb] = ok; used.add(e.sa); }
    }
  }
  // 2) fan ports: connectors sharing a side get their own point at L*k/(N+1), sorted by where they go
  const groups = {};
  edges.forEach(e => { (groups[`${e.from}|${e.sa}`] ||= []).push({ e, end: 'a' }); (groups[`${e.to}|${e.sb}`] ||= []).push({ e, end: 'b' }); });
  for (const [key, list] of Object.entries(groups)) {
    const [id, side] = key.split('|'), n = byId[id], horiz = side === 'L' || side === 'R';
    const other = item => { const o = byId[item.end === 'a' ? item.e.to : item.e.from]; return horiz ? o.y + o.h / 2 : o.x + o.w / 2; };
    list.sort((p, q) => other(p) - other(q));
    const len = horiz ? n.h : n.w;
    list.forEach((item, k) => {
      if (item.end === 'a') item.e.k = k;
      let off = len * (k + 1) / (list.length + 1);
      if (n.shape === 'diamond') off = len / 2;
      off = Math.min(len - 8, Math.max(8, Math.round(off)));
      const pt = horiz ? [n.x + (side === 'R' ? n.w : 0), n.y + off] : [n.x + off, n.y + (side === 'B' ? n.h : 0)];
      item.e[item.end === 'a' ? 'pa' : 'pb'] = pt;
    });
  }
  // near-aligned single ports line up exactly: a 1-2px kink between two boxes in a column looks like a rendering bug
  for (const e of edges) {
    const a = byId[e.from], b = byId[e.to];
    const single = (id, side) => groups[`${id}|${side}`].length === 1;
    if (!single(e.from, e.sa) || !single(e.to, e.sb)) continue;
    const vertical = (e.sa === 'T' || e.sa === 'B') && (e.sb === 'T' || e.sb === 'B'), horizontal = (e.sa === 'L' || e.sa === 'R') && (e.sb === 'L' || e.sb === 'R');
    if (vertical && Math.abs(e.pa[0] - e.pb[0]) < 12) { const x = Math.min(Math.max(e.pa[0], b.x + 8), b.x + b.w - 8); if (x >= a.x + 8 && x <= a.x + a.w - 8) { e.pa[0] = x; e.pb[0] = x; } }
    if (horizontal && Math.abs(e.pa[1] - e.pb[1]) < 12) { const y = Math.min(Math.max(e.pa[1], b.y + 8), b.y + b.h - 8); if (y >= a.y + 8 && y <= a.y + a.h - 8) { e.pa[1] = y; e.pb[1] = y; } }
  }
  // 3) final vertices, trying detours for the middle segment when a box is in the way
  for (const e of edges) {
    const a = byId[e.from], b = byId[e.to];
    const obstacles = m.nodes.filter(n => n.id !== a.id && n.id !== b.id).map(n => inflate(n, 4));
    // fan-out connectors turn close to their source, each in its own channel 12px apart: the label gets the long final run
    const horizPair = (e.sa === 'L' || e.sa === 'R') === (e.sb === 'L' || e.sb === 'R') && (e.sa === 'L' || e.sa === 'R');
    const vertPair = (e.sa === 'T' || e.sa === 'B') && (e.sb === 'T' || e.sb === 'B');
    let defaultBias = 0;
    if (horizPair && e.pa[1] !== e.pb[1]) defaultBias = Math.sign(e.pb[0] - e.pa[0]) * Math.max(-1e9, 0) + (e.pa[0] + Math.sign(e.pb[0] - e.pa[0]) * Math.min(24 + 12 * (e.k || 0), Math.abs(e.pb[0] - e.pa[0]) - 24)) - (e.pa[0] + e.pb[0]) / 2;
    if (vertPair && e.pa[0] !== e.pb[0]) defaultBias = (e.pa[1] + Math.sign(e.pb[1] - e.pa[1]) * Math.min(24 + 12 * (e.k || 0), Math.abs(e.pb[1] - e.pa[1]) - 24)) - (e.pa[1] + e.pb[1]) / 2;
    let pts = pathVertices(e.pa, e.sa, e.pb, e.sb, defaultBias);
    if (!pathValid(pts, e.sa, e.sb, a, b, obstacles)) pts = pathVertices(e.pa, e.sa, e.pb, e.sb);
    if (!pathValid(pts, e.sa, e.sb, a, b, obstacles)) {
      for (const bias of [0, 12, -12, 24, -24, 36, -36, 48, -48, 72, -72]) {
        const t = pathVertices(e.pa, e.sa, e.pb, e.sb, bias);
        if (pathValid(t, e.sa, e.sb, a, b, obstacles)) { pts = t; break; }
      }
    }
    e.transit = obstacles.some(r => polyHitsRect(pts, r));
    e.pts = dedupe(pts);
  }
  // 4) parallel runs closer than 12px along the same axis get nudged apart (rule 3)
  const segs = () => edges.flatMap(e => e.pts.slice(1).map((p, i) => ({ e, i, a: e.pts[i], b: p })));
  for (let pass = 0; pass < 6; pass++) {
    let moved = false;
    const all = segs();
    for (const s of all) {
      for (const t of all) {
        if (s.e === t.e || s.e.id > t.e.id) continue;
        const sH = s.a[1] === s.b[1], tH = t.a[1] === t.b[1];
        if (sH !== tH || s.i === 0 || s.i === s.e.pts.length - 2 || t.i === 0 || t.i === t.e.pts.length - 2) continue;     // only middle runs move
        const c = sH ? 1 : 0, r = sH ? 0 : 1;
        if (Math.abs(s.a[c] - t.a[c]) >= 12) continue;
        const [s1, s2] = [Math.min(s.a[r], s.b[r]), Math.max(s.a[r], s.b[r])], [t1, t2] = [Math.min(t.a[r], t.b[r]), Math.max(t.a[r], t.b[r])];
        if (s2 <= t1 || t2 <= s1) continue;
        const shift = t.a[c] >= s.a[c] ? 12 : -12;
        t.e.pts[t.i][c] += shift; t.e.pts[t.i + 1][c] += shift; moved = true;
      }
    }
    if (!moved) break;
  }
  // 5) hops: the lower-priority connector bridges the higher one (accent/link > default > dashed)
  const priority = e => (e.dashed ? 0 : e.style === 'default' ? 1 : 2);
  edges.forEach(e => { e.hops = []; });
  for (const e of edges) {
    e.pts.slice(1).forEach((q, i) => {
      const p = e.pts[i];
      if (p[1] !== q[1]) return;
      for (const f of edges) {
        if (f === e || priority(f) < priority(e) || (priority(f) === priority(e) && f.id < e.id)) continue;
        f.pts.slice(1).forEach((fq, j) => {
          const fp = f.pts[j];
          if (fp[0] !== fq[0]) return;
          const x = fp[0], y = p[1];
          if (x > Math.min(p[0], q[0]) + 16 && x < Math.max(p[0], q[0]) - 16 && y > Math.min(fp[1], fq[1]) + 4 && y < Math.max(fp[1], fq[1]) - 4) e.hops.push({ seg: i, x });
        });
      }
    });
  }
  return edges;
}

/** Picks a mask position on a clear stretch of the connector: ≥6px gap, off every box, other labels and other connectors. */
function placeLabels(m, edges, skin) {
  const nodes = m.nodes.map(n => inflate(n, 2)), placed = [], out = [];
  const others = e => edges.filter(f => f !== e).flatMap(f => f.pts.slice(1).map((p, i) => [f.pts[i], p]));
  for (const e of [...edges].sort((p, q) => polyLength(q.pts) - polyLength(p.pts))) {
    if (!e.label) continue;
    const t = e.label, w = ceil4(monoW(t, 8, 0.06) + 12);
    const color = e.style === 'accent' ? skin.accent : e.style === 'link' ? skin.link : skin.muted;
    const cands = [];
    e.pts.slice(1).forEach((q, i) => {
      const p = e.pts[i], horiz = p[1] === q[1], len = Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]);
      if (horiz && len >= w + 24) for (const f of [0.5, 0.35, 0.65]) { const cx = p[0] + (q[0] - p[0]) * f; cands.push({ rect: { x: cx - w / 2, y: p[1] - 20, w, h: 12 }, cx, y: p[1] - 11 }); cands.push({ rect: { x: cx - w / 2, y: p[1] + 8, w, h: 12 }, cx, y: p[1] + 17 }); }
      if (!horiz && len >= 28) for (const f of [0.5, 0.35, 0.65]) { const cy = p[1] + (q[1] - p[1]) * f; cands.push({ rect: { x: p[0] + 10, y: cy - 6, w, h: 12 }, cx: p[0] + 10 + w / 2, y: cy + 3 }); cands.push({ rect: { x: p[0] - 10 - w, y: cy - 6, w, h: 12 }, cx: p[0] - 10 - w / 2, y: cy + 3 }); }
    });
    const own = e.pts.slice(1).map((q, i) => [e.pts[i], q]);
    const clear = c => !nodes.some(r => rectsOverlap(c.rect, r)) && !placed.some(r => rectsOverlap(inflate(c.rect, 2), r))
      && ![...others(e), ...own].some(([a, b]) => segHitsRect(a, b, inflate(c.rect, 2)));
    const pick = cands.find(clear);
    if (pick) { placed.push(pick.rect); out.push(`        <rect x="${num(pick.rect.x)}" y="${num(pick.rect.y)}" width="${pick.rect.w}" height="12" rx="2" fill="${skin.paper}"/>\n        <text x="${num(pick.cx)}" y="${num(pick.y)}" fill="${color}" font-size="8" font-family="${MONO}" text-anchor="middle" letter-spacing="0.06em">${esc(t)}</text>`); }
    else e.unlabeled = true;
  }
  return out;
}

function renderNode(n, skin, index) {
  const tr = treatment(skin, n.treatment), dash = tr.dash ? ` stroke-dasharray="${tr.dash}"` : '';
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
  let out = `        <!-- Node: ${esc(n.name || n.id)} -->\n`;
  if (n.shape === 'diamond') {
    const pts = `${cx},${n.y} ${n.x + n.w},${cy} ${cx},${n.y + n.h} ${n.x},${cy}`;
    out += `        <polygon points="${pts}" fill="${skin.paper}"/>\n        <polygon points="${pts}" fill="${tr.fill}" stroke="${tr.stroke}" stroke-width="1"${dash}/>\n`;
    out += `        <text x="${num(cx)}" y="${num(cy + 4)}" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${SANS}" text-anchor="middle">${esc(n.name)}</text>\n`;
    if (n.sub) out += `        <text x="${num(cx)}" y="${num(cy + 18)}" fill="${skin.muted}" font-size="9" font-family="${MONO}" text-anchor="middle">${esc(n.sub)}</text>\n`;
    return out;
  }
  const rx = n.shape === 'oval' ? n.h / 2 : 6;
  out += `        <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${rx}" fill="${skin.paper}"/>\n        <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${rx}" fill="${tr.fill}" stroke="${tr.stroke}" stroke-width="1"${dash}/>\n`;
  if (n.tag && n.shape === 'box') {
    const tw = Math.max(24, ceil4(monoW(n.tag, 7, 0.08) + 8));
    out += `        <rect x="${n.x + 8}" y="${n.y + 8}" width="${tw}" height="12" rx="2" fill="transparent" stroke="${tr.tagStroke}" stroke-width="0.8"/>\n        <text x="${n.x + 8 + tw / 2}" y="${n.y + 17}" fill="${tr.tagText}" font-size="7" font-family="${MONO}" text-anchor="middle" letter-spacing="0.08em">${esc(n.tag)}</text>\n`;
  }
  if (index) out += `        <text x="${n.x + n.w - 8}" y="${n.y + n.h - 8}" fill="${n.treatment === 'focal' ? skin.accentA(0.1) : skin.inkA(0.06)}" font-size="32" font-weight="600" font-family="${MONO}" text-anchor="end">${index}</text>\n`;
  const nameY = n.shape === 'oval' ? cy + 4 : n.sub ? n.y + n.h / 2 + 4 : n.tag ? n.y + n.h / 2 + 12 : n.y + n.h / 2 + 4;
  out += `        <text x="${num(cx)}" y="${num(nameY)}" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${SANS}" text-anchor="middle">${esc(n.name)}</text>\n`;
  if (n.sub) out += `        <text x="${num(cx)}" y="${num(nameY + 16)}" fill="${skin.muted}" font-size="9" font-family="${MONO}" text-anchor="middle">${esc(n.sub)}</text>\n`;
  return out;
}

const ARROW = { default: { color: s => s.muted, marker: 'arrow', w: 1.2 }, accent: { color: s => s.accent, marker: 'arrow-accent', w: 1.4 }, link: { color: s => s.link, marker: 'arrow-link', w: 1.2 } };
const LEGEND_NAMES = { arrow: 'Conexión', accent: 'Flujo principal', link: 'Llamada externa / API', dashed: 'Opcional / retorno' };

export function renderGraph(input, skinName = 'light') {
  const skin = SKINS[skinName], m = normalizeGraph(input);
  if (m.nodes.some(n => !n.laid)) { const laid = autoLayout(m); m.nodes = m.nodes.map((n, i) => ({ ...n, x: laid[i].x, y: laid[i].y })); }
  const edges = routeGraph(m), zones = zoneRects(m);
  const xs = [...m.nodes.map(n => n.x + n.w), ...zones.map(z => z.x + z.w)], ys = [...m.nodes.map(n => n.y + n.h), ...zones.map(z => z.y + z.h)];
  const extra = edges.flatMap(e => e.pts);
  const width = Math.max(960, ceil4(Math.max(...xs, ...extra.map(p => p[0])) + 40)), contentBottom = Math.max(...ys, ...extra.map(p => p[1])) + 24;
  let body = '';
  for (const z of zones) {
    const lw = ceil4(monoW(z.label, 7, 0.14) + 12);
    body += `        <!-- Zone: ${esc(z.label)} (drawn before arrows and nodes) -->\n        <rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="8" fill="${skin.inkA(0.02)}" stroke="${skin.inkA(0.1)}" stroke-width="0.8"/>\n`;
    if (z.label) body += `        <rect x="${num(z.x + z.w / 2 - lw / 2)}" y="${z.y + 4}" width="${lw}" height="12" rx="2" fill="${skin.paper}"/>\n        <text x="${num(z.x + z.w / 2)}" y="${z.y + 13}" fill="${skin.soft}" font-size="7" font-family="${MONO}" text-anchor="middle" letter-spacing="0.14em">${esc(z.label)}</text>\n`;
  }
  body += '        <!-- Arrows first (behind boxes) -->\n';
  for (const e of edges) {
    const a = ARROW[e.style] || ARROW.default, color = a.color(skin);
    const dashed = e.dashed ? ' stroke-dasharray="4,3"' : '';
    const sw = e.dashed ? 1 : a.w;
    if (e.pts.length === 2) body += `        <line x1="${num(e.pts[0][0])}" y1="${num(e.pts[0][1])}" x2="${num(e.pts[1][0])}" y2="${num(e.pts[1][1])}" stroke="${color}" stroke-width="${sw}"${dashed}${e.transit ? ' stroke-dasharray="4,3"' : ''} marker-end="url(#${a.marker})"/>\n`;
    else body += `        <path d="${roundedPath(e.pts, e.hops)}" fill="none" stroke="${color}" stroke-width="${sw}"${dashed}${e.transit && !e.dashed ? ' stroke-dasharray="4,3"' : ''} marker-end="url(#${a.marker})"/>\n`;
  }
  const labels = placeLabels(m, edges, skin);
  if (labels.length) body += '\n        <!-- Arrow labels (opaque masks, 6-10px off the stroke) -->\n' + labels.join('\n\n') + '\n\n';
  m.nodes.forEach((n, i) => { body += renderNode(n, skin, m.showIndex ? String(i + 1).padStart(2, '0') : '') + '\n'; });
  // legend: only what the diagram uses
  const used = [...new Set(m.nodes.map(n => n.treatment))];
  const items = used.map(k => ({ ...treatmentSwatch(skin, k), label: m.legendNames?.[k] || TREATMENTS[k].label }));
  const styles = [...new Set(edges.filter(e => !e.dashed).map(e => e.style))];
  styles.forEach(s => items.push({ arrow: true, color: ARROW[s].color(skin), marker: ARROW[s].marker, label: m.legendNames?.[s] || LEGEND_NAMES[s === 'default' ? 'arrow' : s] }));
  if (edges.some(e => e.dashed)) items.push({ arrow: true, dash: true, color: skin.muted, marker: 'arrow', label: m.legendNames?.dashed || LEGEND_NAMES.dashed });
  const legendY = ceil4(contentBottom + 12);
  const legend = legendStrip(skin, items, width, legendY);
  body += legend.markup;
  const height = legendY + 44 + legend.rows * 20;
  const warnings = graphWarnings(m, edges);
  return { width, height, body, warnings, svg: svgShell({ width, height, skin, slug: slugify(m.title), title: m.title || 'Diagrama', desc: m.desc || `${m.subtype} con ${m.nodes.length} elementos y ${edges.length} conexiones.`, body }), model: m, edges };
}

function treatmentSwatch(skin, kind) { const t = treatment(skin, kind); return { fill: t.fill, stroke: t.stroke, dash: t.dash }; }

function graphWarnings(m, edges) {
  const w = [];
  if (m.nodes.length > 9) w.push(`Más de 9 elementos (${m.nodes.length}): la skill recomienda dividir en dos diagramas.`);
  if (edges.length > 12) w.push(`Más de 12 conexiones (${edges.length}).`);
  if (m.nodes.filter(n => n.treatment === 'focal').length > 2) w.push('Más de 2 elementos focales: el color de acento pierde su significado.');
  if (m.zones.length > 3) w.push('Más de 3 zonas: considera un diagrama de carriles.');
  if (edges.some(e => e.unlabeled)) w.push('Alguna etiqueta no cabe sin tapar otra cosa: separa los elementos o acórtala.');
  if (edges.some(e => e.transit)) w.push('Una conexión pasa por detrás de un elemento (se dibuja discontinua): mueve los elementos.');
  return w;
}

/* ------------------------------------------------------------------ html assembly (the skill's own templates) */
const LINK_RE = /<svg[\s\S]*?<\/svg>/;
/**
 * Puts a rendered diagram into one of the skill's templates (assets/template.html | template-dark.html | template-full.html), exactly as
 * SKILL.md §10 describes: replace eyebrow, h1 and the SVG, set min-width to the viewBox width, keep everything else.
 * meta = { eyebrow, title, subtitle, cards: [{title, dot, items[]}], footer: [left, right] }
 */
export function buildHtml(template, rendered, meta = {}) {
  const title = meta.title || rendered.model?.title || 'Diagrama', eyebrow = meta.eyebrow || 'Diagrama';
  let html = template.replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`);
  html = html.replace(/(<svg\b[^>]*>)/, '$1'); // keep tag position for the replacement below
  const full = /class="header-eyebrow"/.test(html);
  html = html.replace(/min-width:\s*\d+px/, `min-width: ${rendered.width}px`);
  html = html.replace(/<!--\s*Replace \[diagram-slug\][^>]*-->\s*/, '');
  html = html.replace(LINK_RE, () => rendered.svg);
  if (full) {
    html = html.replace(/(<p class="header-eyebrow">)[^<]*(<\/p>)/, `$1${esc(eyebrow)}$2`).replace(/<h1>[^<]*<\/h1>/, `<h1>${esc(title)}</h1>`)
      .replace(/(<p class="subtitle">)[^<]*(<\/p>)/, `$1${esc(meta.subtitle || '')}$2`);
    const cards = (meta.cards || []).filter(c => c.title || (c.items || []).length).slice(0, 3);
    const cardHtml = cards.map(c => `      <div class="card">\n        <div class="card-header">\n          <span class="card-dot ${['coral', 'ink', 'muted', 'link', 'soft'].includes(c.dot) ? c.dot : 'ink'}"></span>\n          <h3>${esc(c.title)}</h3>\n        </div>\n        <ul>\n${(c.items || []).filter(Boolean).map(i => `          <li>${esc(i)}</li>`).join('\n')}\n        </ul>\n      </div>`).join('\n\n');
    html = html.replace(/<!-- Info Cards -->[\s\S]*?(?=\s*<!-- Footer -->)/, cards.length ? `<!-- Info Cards -->\n    <div class="cards">\n${cardHtml}\n    </div>\n` : '');
    const [left, right] = meta.footer || [title, ''];
    html = html.replace(/(<div class="footer">)[\s\S]*?(<\/div>\s*<\/div>\s*<\/body>)/, `$1\n      <span>${esc(left)}</span>\n      <span>${esc(right)}</span>\n    $2`);
  } else {
    html = html.replace(/<p class="eyebrow">[^<]*<\/p>/, `<p class="eyebrow">${esc(eyebrow)}</p>`).replace(/<h1>[^<]*<\/h1>/, `<h1>${esc(title)}</h1>`);
  }
  return html;
}

/* ------------------------------------------------------------------ sequence */
function actorBox(a, x, y, w, skin) {                       // same node-box pattern, h=56 (assets/example-sequence.html)
  const tr = treatment(skin, a.treatment), dash = tr.dash ? ` stroke-dasharray="${tr.dash}"` : '', cx = x + w / 2;
  const tag = a.tag !== undefined ? String(a.tag).toUpperCase().slice(0, 5) : TREATMENTS[a.treatment].tag, tw = Math.max(24, ceil4(monoW(tag, 7, 0.08) + 8));
  return `        <!-- Actor: ${esc(a.name)} -->\n        <rect x="${x}" y="${y}" width="${w}" height="56" rx="6" fill="${skin.paper}"/>\n        <rect x="${x}" y="${y}" width="${w}" height="56" rx="6" fill="${tr.fill}" stroke="${tr.stroke}" stroke-width="1"${dash}/>\n`
    + (tag ? `        <rect x="${x + 8}" y="${y + 8}" width="${tw}" height="12" rx="2" fill="transparent" stroke="${tr.tagStroke}" stroke-width="0.8"/>\n        <text x="${x + 8 + tw / 2}" y="${y + 17}" fill="${tr.tagText}" font-size="7" font-family="${MONO}" text-anchor="middle" letter-spacing="0.08em">${esc(tag)}</text>\n` : '')
    + `        <text x="${cx}" y="${y + 32}" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${SANS}" text-anchor="middle">${esc(a.name)}</text>\n`
    + (a.sub ? `        <text x="${cx}" y="${y + 47}" fill="${skin.muted}" font-size="9" font-family="${MONO}" text-anchor="middle">${esc(a.sub)}</text>\n` : '');
}

export function renderSequence(input, skinName = 'light') {
  const skin = SKINS[skinName], actors = (input.actors || []).slice(0, 5).map((a, i) => ({ id: a.id ?? `a${i + 1}`, treatment: a.treatment || 'backend', name: String(a.name ?? '').slice(0, 30), sub: String(a.sub ?? '').slice(0, 34), tag: a.tag }));
  const idx = Object.fromEntries(actors.map((a, i) => [a.id, i]));
  const msgs = (input.messages || []).filter(m => m.from in idx && m.to in idx).slice(0, 12);
  const widths = actors.map(a => pickWidth(Math.max(120, sansW(a.name, 12) + 32, monoW(a.sub, 9) + 32)));
  const pitch = Math.max(...widths) + 80;
  const gaps = actors.map((_, i) => i < actors.length - 1 ? 0 : 0);
  // widen the column pitch when a label between neighbours would not fit
  let colW = pitch;
  for (const m of msgs) { const span = Math.abs(idx[m.to] - idx[m.from]); if (span) colW = Math.max(colW, ceil4((monoW(String(m.label || '').slice(0, 24), 8, 0.06) + 40) / span)); }
  const left = 56 + widths[0] / 2, cxs = actors.map((_, i) => left + i * colW);
  const width = Math.max(960, ceil4(cxs[cxs.length - 1] + widths[widths.length - 1] / 2 + 56));
  const top = 72, lifeTop = top + 56, firstY = lifeTop + 48;
  let y = firstY; const rows = [];
  for (const m of msgs) { rows.push({ ...m, y }); y += m.from === m.to ? 80 : 56; }
  const lastY = rows.length ? rows[rows.length - 1].y + (rows[rows.length - 1].from === rows[rows.length - 1].to ? 32 : 0) : firstY;
  const lifeBottom = ceil4(lastY + 40);
  let body = '        <!-- Lifelines (behind everything) -->\n';
  cxs.forEach(cx => { body += `        <line x1="${cx}" y1="${lifeTop}" x2="${cx}" y2="${lifeBottom}" stroke="${skin.inkA(0.22)}" stroke-width="1" stroke-dasharray="3,3"/>\n`; });
  // combined fragment (single region operators), drawn behind the messages
  const fr = input.fragment;
  if (fr && rows[fr.from] && rows[fr.to] && fr.to >= fr.from) {
    const part = rows.slice(fr.from, fr.to + 1), xs = part.flatMap(r => [cxs[idx[r.from]], cxs[idx[r.to]]]);
    const fx = Math.min(...xs) - 24, fw = Math.max(...xs) + 24 + (part.some(r => r.from === r.to) ? 120 : 0) - fx, fy = rows[fr.from].y - 40, fh = rows[fr.to].y + (rows[fr.to].from === rows[fr.to].to ? 36 : 12) - fy;
    const op = String(fr.op || 'opt').toUpperCase();
    body += `        <!-- Fragment: ${esc(op)} -->\n        <rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" rx="4" fill="${skin.inkA(skin.dark ? 0.04 : 0.02)}" stroke="${skin.inkA(0.22)}" stroke-width="1"/>\n        <rect x="${fx}" y="${fy}" width="40" height="16" rx="2" fill="${skin.paper}" stroke="${skin.inkA(0.22)}" stroke-width="1"/>\n        <text x="${fx + 20}" y="${fy + 12}" fill="${skin.muted}" font-size="8" font-family="${MONO}" text-anchor="middle" letter-spacing="0.12em">${esc(op)}</text>\n`;
    if (fr.guard) body += `        <text x="${fx + 48}" y="${fy + 12}" fill="${skin.muted}" font-size="8" font-family="${MONO}" letter-spacing="0.04em">${esc(`[${String(fr.guard).slice(0, 40)}]`)}</text>\n`;
    if (op === 'ALT' && Number.isInteger(fr.split) && rows[fr.split] && fr.split > fr.from && fr.split <= fr.to) {
      const dy = rows[fr.split].y - 28;
      body += `        <line x1="${fx + 8}" y1="${dy}" x2="${fx + fw - 8}" y2="${dy}" stroke="${skin.inkA(0.2)}" stroke-width="1" stroke-dasharray="4,3"/>\n        <text x="${fx + 12}" y="${dy + 12}" fill="${skin.muted}" font-size="8" font-family="${MONO}" letter-spacing="0.04em">${esc(`[${String(fr.guard2 || 'else').slice(0, 40)}]`)}</text>\n`;
    }
  }
  // activation bars: a call to X lasts until X's next return
  body += '        <!-- Activation bars -->\n';
  rows.forEach((r, i) => {
    if (r.kind === 'return' || r.kind === 'async' || r.from === r.to) return;
    const end = rows.slice(i + 1).find(q => q.kind === 'return' && q.from === r.to);
    if (end) body += `        <rect x="${cxs[idx[r.to]] - 4}" y="${r.y + 4}" width="8" height="${end.y - r.y}" fill="${skin.inkA(0.06)}" stroke="${skin.muted}" stroke-width="0.8"/>\n`;
  });
  const colors = { link: [skin.link, 'arrow-link'], accent: [skin.accent, 'arrow-accent'], default: [skin.muted, 'arrow'] };
  const labels = [], used = new Set();
  body += '        <!-- Messages: time flows top to bottom -->\n';
  for (const r of rows) {
    const [color, marker0] = colors[r.style] || colors.default, kind = r.kind || 'call';
    const dashed = kind === 'return' || kind === 'async', marker = kind === 'async' ? 'arrow-open' : marker0;
    used.add(kind === 'call' && r.style ? r.style : kind);
    const sw = r.style === 'accent' ? 1.4 : 1.2, dash = dashed ? ' stroke-dasharray="5,4"' : '';
    const x1 = cxs[idx[r.from]], x2 = cxs[idx[r.to]];
    if (r.from === r.to) {
      body += `        <path d="M ${x1 + 4},${r.y} L ${x1 + 40},${r.y} L ${x1 + 40},${r.y + 32} L ${x1 + 4},${r.y + 32}" fill="none" stroke="${color}" stroke-width="${sw}" marker-end="url(#${marker})"/>\n`;
      if (r.label) { const t = String(r.label).toUpperCase().slice(0, 24), w = ceil4(monoW(t, 8, 0.06) + 12); labels.push(`        <rect x="${x1 + 48}" y="${r.y + 10}" width="${w}" height="12" rx="2" fill="${skin.paper}"/>\n        <text x="${x1 + 48 + w / 2}" y="${r.y + 19}" fill="${color}" font-size="8" font-family="${MONO}" text-anchor="middle" letter-spacing="0.06em">${esc(t)}</text>`); }
      continue;
    }
    const dir = Math.sign(x2 - x1), ax1 = x1 + dir * 4, ax2 = x2 - dir * 4;                   // land on the activation bar edge
    body += `        <line x1="${ax1}" y1="${r.y}" x2="${ax2}" y2="${r.y}" stroke="${color}" stroke-width="${sw}"${dash} marker-end="url(#${marker})"/>\n`;
    if (r.label) {
      const t = String(r.label).toUpperCase().slice(0, 24), w = ceil4(monoW(t, 8, 0.06) + 12), lo = Math.min(ax1, ax2), hi = Math.max(ax1, ax2);
      const between = cxs.filter(c => c > lo + 4 && c < hi - 4), edges = [lo, ...between, hi];
      let best = [lo, hi]; edges.forEach((e, i) => { if (i && e - edges[i - 1] > best[1] - best[0] || best === null) best = [edges[i - 1], e]; });
      if (between.length === 0) best = [lo, hi]; else best = edges.slice(1).map((e, i) => [edges[i], e]).sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]))[0];
      const cx = (best[0] + best[1]) / 2;
      labels.push(`        <rect x="${num(cx - w / 2)}" y="${r.y - 20}" width="${w}" height="12" rx="2" fill="${skin.paper}"/>\n        <text x="${num(cx)}" y="${r.y - 11}" fill="${color}" font-size="8" font-family="${MONO}" text-anchor="middle" letter-spacing="0.06em">${esc(t)}</text>`);
    }
  }
  if (labels.length) body += '\n        <!-- Message labels (opaque masks, 8px above the line) -->\n' + labels.join('\n\n') + '\n\n';
  actors.forEach((a, i) => { body += actorBox(a, cxs[i] - widths[i] / 2, top, widths[i], skin) + '\n'; });
  const items = [...new Set(actors.map(a => a.treatment))].map(k => ({ ...treatmentSwatch(skin, k), label: TREATMENTS[k].label }));
  const arrows = { call: { arrow: true, color: skin.muted, marker: 'arrow', label: 'Llamada' }, link: { arrow: true, color: skin.link, marker: 'arrow-link', label: 'Llamada HTTP / API' }, accent: { arrow: true, color: skin.accent, marker: 'arrow-accent', label: 'Respuesta principal' }, return: { arrow: true, dash: true, color: skin.muted, marker: 'arrow', label: 'Retorno' }, async: { arrow: true, dash: true, color: skin.muted, marker: 'arrow-open', label: 'Asíncrono' } };
  used.forEach(k => { if (arrows[k]) items.push(arrows[k]); });
  const legendY = ceil4(lifeBottom + 16), legend = legendStrip(skin, items, width, legendY);
  body += legend.markup;
  const height = legendY + 44 + legend.rows * 20, warnings = [];
  if ((input.actors || []).length > 5) warnings.push('Más de 5 actores: solo se dibujan 5.');
  if ((input.messages || []).length > 12) warnings.push('Más de 12 mensajes: solo se dibujan 12.');
  if (rows.some(r => r.style === 'accent') && rows.filter(r => r.style === 'accent').length > 2) warnings.push('Más de 2 mensajes en acento.');
  return { width, height, warnings, svg: svgShell({ width, height, skin, slug: slugify(input.title), title: input.title || 'Secuencia', desc: input.desc || `Secuencia entre ${actors.map(a => a.name).join(', ')}.`, body, open: rows.some(r => r.kind === 'async') }), model: input };
}

/* ------------------------------------------------------------------ small chart helpers */
const niceMax = v => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
const fmt = n => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

/* ------------------------------------------------------------------ bar chart (references/type-bar.md) */
export function renderBar(input, skinName = 'light') {
  const skin = SKINS[skinName], bars = (input.bars || []).slice(0, 8).map(b => ({ label: String(b.label ?? '').slice(0, 18), value: Math.max(0, Number(b.value) || 0), focal: !!b.focal }));
  const W = 1000, H = 500, L = 80, T = 40, R = 40, B = 60, plotW = W - L - R, plotH = H - T - B;
  const max = niceMax(Math.max(1, ...bars.map(b => b.value))), ticks = 5;
  let body = '';
  for (let i = 0; i <= ticks; i++) {
    const v = max * i / ticks, y = T + plotH - plotH * i / ticks;
    if (i) body += `        <line x1="${L}" y1="${num(y)}" x2="${W - R}" y2="${num(y)}" stroke="${skin.inkA(0.08)}" stroke-width="0.8"/>\n`;
    body += `        <text x="${L - 8}" y="${num(y + 3)}" fill="${skin.muted}" font-size="8" font-family="${MONO}" text-anchor="end">${fmt(v)}</text>\n`;
  }
  body += `        <line x1="${L}" y1="${T}" x2="${L}" y2="${T + plotH}" stroke="${skin.inkA(0.25)}" stroke-width="1"/>\n        <line x1="${L}" y1="${T + plotH}" x2="${W - R}" y2="${T + plotH}" stroke="${skin.inkA(0.25)}" stroke-width="1"/>\n`;
  if (input.yTitle) body += `        <text x="24" y="${T + plotH / 2}" fill="${skin.muted}" font-size="7" font-family="${MONO}" text-anchor="middle" letter-spacing="0.14em" transform="rotate(-90 24 ${T + plotH / 2})">${esc(String(input.yTitle).toUpperCase().slice(0, 30))}</text>\n`;
  const pitch = plotW / Math.max(1, bars.length), bw = Math.round(pitch * 0.66);
  bars.forEach((b, i) => {
    const h = Math.round(plotH * b.value / max), x = Math.round(L + pitch * i + (pitch - bw) / 2), y = T + plotH - h;
    const fill = b.focal ? skin.accentA(0.12) : skin.mutedA(0.15), stroke = b.focal ? skin.accent : skin.muted;
    body += `        <rect x="${x}" y="${y}" width="${bw}" height="${h}" fill="${skin.paper}"/>\n        <rect x="${x}" y="${y}" width="${bw}" height="${h}" fill="${fill}" stroke="${stroke}" stroke-width="1"/>\n        <text x="${num(x + bw / 2)}" y="${y - 8}" fill="${b.focal ? skin.accent : skin.muted}" font-size="8" font-family="${MONO}" text-anchor="middle">${fmt(b.value)}${esc(input.unit || '')}</text>\n        <text x="${num(x + bw / 2)}" y="${T + plotH + 24}" fill="${skin.ink}" font-size="11" font-weight="600" font-family="${SANS}" text-anchor="middle">${esc(b.label)}</text>\n`;
  });
  const items = [{ fill: skin.mutedA(0.15), stroke: skin.muted, label: 'Categoría' }]; if (bars.some(b => b.focal)) items.unshift({ fill: skin.accentA(0.12), stroke: skin.accent, label: 'Foco' });
  const legendY = H - 12, legend = legendStrip(skin, items, W, legendY), height = legendY + 44 + legend.rows * 20 - 12;
  body += legend.markup;
  const warnings = (input.bars || []).length > 8 ? ['Más de 8 barras: solo se dibujan 8.'] : bars.filter(b => b.focal).length > 1 ? ['Más de 1 barra en acento.'] : [];
  return { width: W, height, warnings, svg: svgShell({ width: W, height, skin, slug: slugify(input.title), title: input.title || 'Barras', desc: input.desc || `Gráfica de barras con ${bars.length} categorías.`, body }), model: input };
}

/* ------------------------------------------------------------------ timeline (references/type-timeline.md) */
export function renderTimeline(input, skinName = 'light') {
  const skin = SKINS[skinName], ev = (input.events || []).slice(0, 10).map(e => ({ date: String(e.date ?? '').slice(0, 16), title: String(e.title ?? '').slice(0, 26), note: String(e.note ?? '').slice(0, 34), t: e.t === '' || e.t === undefined || e.t === null ? NaN : Number(e.t), focal: !!e.focal }));
  const W = 1000, X1 = 80, X2 = 920;
  const timed = ev.every(e => Number.isFinite(e.t));
  const ts = ev.map((e, i) => (timed ? e.t : i)), lo = Math.min(...ts), hi = Math.max(...ts, lo + 1);
  const xs = ts.map(t => Math.round(X1 + (X2 - X1) * (t - lo) / (hi - lo)));
  const levels = [];                                                                       // [{side, level}] to dodge overlaps
  const taken = { up: [], down: [] };
  ev.forEach((e, i) => {
    const side = i % 2 === 0 ? 'up' : 'down', wText = Math.max(sansW(e.title, 11), monoW(e.date, 8), monoW(e.note, 9)) + 12;
    let level = 0; const box = lv => [xs[i] - wText / 2, xs[i] + wText / 2, lv];
    while (taken[side].some(([a, b, lv]) => lv === level && xs[i] - wText / 2 < b + 8 && xs[i] + wText / 2 > a - 8) && level < 2) level++;
    taken[side].push(box(level)); levels.push({ side, level, wText });
  });
  const blockH = e => (e.note ? 44 : 30), reach = side => Math.max(0, ...ev.map((e, i) => (levels[i].side === side ? 36 + levels[i].level * 64 + blockH(e) : 0)));
  const mid = Math.max(120, 40 + reach('up')), H = Math.max(260, mid + 40 + reach('down') + 56);
  let body = `        <line x1="${X1 - 20}" y1="${mid}" x2="${X2 + 20}" y2="${mid}" stroke="${skin.inkA(0.3)}" stroke-width="1"/>\n`;
  ev.forEach((e, i) => {
    const { side, level } = levels[i], x = xs[i], dy = 36 + level * 64, bh = blockH(e), r = e.focal ? 6 : 4;
    const base = side === 'up' ? mid - dy - bh : mid + dy;                                  // text block top
    body += `        <line x1="${x}" y1="${mid + (side === 'up' ? -r : r)}" x2="${x}" y2="${side === 'up' ? base + bh + 2 : base - 2}" stroke="${skin.inkA(0.3)}" stroke-width="0.8"/>\n`;
    body += `        <text x="${x}" y="${base + 10}" fill="${e.focal ? skin.accent : skin.muted}" font-size="8" font-family="${MONO}" text-anchor="middle" letter-spacing="0.06em">${esc(e.date.toUpperCase())}</text>\n        <text x="${x}" y="${base + 26}" fill="${skin.ink}" font-size="11" font-weight="${e.focal ? 600 : 600}" font-family="${SANS}" text-anchor="middle">${esc(e.title)}</text>\n`;
    if (e.note) body += `        <text x="${x}" y="${base + 40}" fill="${skin.muted}" font-size="9" font-family="${MONO}" text-anchor="middle">${esc(e.note)}</text>\n`;
    body += `        <circle cx="${x}" cy="${mid}" r="${r}" fill="${e.focal ? skin.accent : skin.ink}"/>\n`;
  });
  const items = [{ fill: skin.ink, stroke: skin.ink, label: 'Evento' }]; if (ev.some(e => e.focal)) items.unshift({ fill: skin.accent, stroke: skin.accent, label: 'Hito' });
  if (!timed) items.push({ fill: 'transparent', stroke: skin.inkA(0.3), label: 'Escala ordinal (sin fechas numéricas)' });
  const legendY = H - 32, legend = legendStrip(skin, items, W, legendY), height = legendY + 44 + legend.rows * 20;
  body += legend.markup;
  const warnings = [];
  if (!timed && ev.length) warnings.push('Sin valor numérico de tiempo en todos los eventos: el espaciado es ordinal, no proporcional.');
  return { width: W, height, warnings, svg: svgShell({ width: W, height, skin, slug: slugify(input.title), title: input.title || 'Línea de tiempo', desc: input.desc || `Línea de tiempo con ${ev.length} eventos.`, body }), model: input };
}

/* ------------------------------------------------------------------ quadrant (references/type-quadrant.md) */
export function renderQuadrant(input, skinName = 'light') {
  const skin = SKINS[skinName], W = 1000, H = 560, cx = 500, cy = 260, X1 = 120, X2 = 880, Y1 = 60, Y2 = 460;
  const ax = input.axes || {}, items = (input.items || []).slice(0, 12).map(i => ({ label: String(i.label ?? '').slice(0, 24), x: Math.min(100, Math.max(0, Number(i.x) || 0)), y: Math.min(100, Math.max(0, Number(i.y) || 0)), focal: !!i.focal }));
  let body = `        <line x1="${X1}" y1="${cy}" x2="${X2}" y2="${cy}" stroke="${skin.muted}" stroke-width="1" marker-end="url(#arrow)"/>\n        <line x1="${cx}" y1="${Y2}" x2="${cx}" y2="${Y1}" stroke="${skin.muted}" stroke-width="1" marker-end="url(#arrow)"/>\n`;
  const word = t => esc(String(t || '').toUpperCase().slice(0, 14));
  body += `        <text x="${cx}" y="${Y1 - 12}" fill="${skin.ink}" font-size="9" font-family="${MONO}" text-anchor="middle" letter-spacing="0.18em">${word(ax.top)}</text>\n        <text x="${cx}" y="${Y2 + 20}" fill="${skin.ink}" font-size="9" font-family="${MONO}" text-anchor="middle" letter-spacing="0.18em">${word(ax.bottom)}</text>\n`;
  body += `        <text x="${X1 - 12}" y="${cy + 3}" fill="${skin.ink}" font-size="9" font-family="${MONO}" text-anchor="end" letter-spacing="0.18em">${word(ax.left)}</text>\n        <text x="${X2 + 12}" y="${cy + 3}" fill="${skin.ink}" font-size="9" font-family="${MONO}" letter-spacing="0.18em">${word(ax.right)}</text>\n`;
  const corners = input.corners || [];
  [[0, X1 + 16, Y1 + 16, 'start'], [1, X2 - 16, Y1 + 16, 'end'], [2, X1 + 16, Y2 - 8, 'start'], [3, X2 - 16, Y2 - 8, 'end']].forEach(([k, x, y, anchor]) => {
    if (corners[k]) body += `        <text x="${x}" y="${y}" fill="${skin.soft}" font-size="8" font-family="${MONO}" text-anchor="${anchor}" letter-spacing="0.14em">${esc(String(corners[k]).toUpperCase().slice(0, 22))}</text>\n`;
  });
  const placed = [];
  items.forEach(it => {
    let px = Math.round(X1 + 20 + (X2 - X1 - 40) * it.x / 100), py = Math.round(Y2 - 20 - (Y2 - Y1 - 40) * it.y / 100);
    if (Math.abs(px - cx) < 14) px = cx + (px >= cx ? 14 : -14);                         // never on an axis line
    if (Math.abs(py - cy) < 14) py = cy + (py >= cy ? 14 : -14);
    const w = sansW(it.label, 10) + 8, right = px + 10 + w < X2 + 4 && !(px < cx && px + 10 + w > cx - 6);
    const lx = right ? px + 10 : px - 10, anchor = right ? 'start' : 'end';
    placed.push(it); body += `        <circle cx="${px}" cy="${py}" r="4" fill="${it.focal ? skin.accent : skin.ink}"/>\n        <text x="${lx}" y="${py + 3}" fill="${it.focal ? skin.accent : skin.ink}" font-size="10" font-weight="${it.focal ? 600 : 500}" font-family="${SANS}" text-anchor="${anchor}">${esc(it.label)}</text>\n`;
  });
  const legendY = H - 36, items2 = [{ fill: skin.ink, stroke: skin.ink, label: 'Elemento' }]; if (items.some(i => i.focal)) items2.unshift({ fill: skin.accent, stroke: skin.accent, label: 'Hacer primero' });
  const legend = legendStrip(skin, items2, W, legendY), height = legendY + 44 + legend.rows * 20;
  body += legend.markup;
  const warnings = (input.items || []).length > 12 ? ['Más de 12 elementos: solo se dibujan 12.'] : items.filter(i => i.focal).length > 1 ? ['Más de 1 elemento focal.'] : [];
  return { width: W, height, warnings, svg: svgShell({ width: W, height, skin, slug: slugify(input.title), title: input.title || 'Cuadrante', desc: input.desc || `Cuadrante con ${items.length} elementos.`, body, open: false }), model: input };
}

/* ------------------------------------------------------------------ layers (references/type-layers.md) */
export function renderLayers(input, skinName = 'light') {
  const skin = SKINS[skinName], rows = (input.layers || []).slice(0, 6).map((l, i) => ({ tag: String(l.tag ?? `L${i + 1}`).slice(0, 12), name: String(l.name ?? '').slice(0, 36), note: String(l.note ?? '').slice(0, 48), focal: !!l.focal }));
  const W = 1000, X = 60, RW = 880, RH = 64, top = 40;
  let body = '';
  rows.forEach((r, i) => {
    const y = top + i * RH, fill = r.focal ? skin.accentA(skin.accentTint) : (i % 2 ? skin.paper2 : skin.paper);
    body += `        <rect x="${X}" y="${y}" width="${RW}" height="${RH}" fill="${fill}" stroke="${r.focal ? skin.accent : skin.inkA(0.12)}" stroke-width="${r.focal ? 1.2 : 1}"/>\n`
      + `        <text x="${X + 20}" y="${y + RH / 2 + 3}" fill="${r.focal ? skin.accent : skin.soft}" font-size="8" font-family="${MONO}" letter-spacing="0.12em">${esc(r.tag.toUpperCase())}</text>\n`
      + `        <text x="${X + 120}" y="${y + RH / 2 + 5}" fill="${skin.ink}" font-size="15" font-weight="600" font-family="${SANS}">${esc(r.name)}</text>\n`
      + (r.note ? `        <text x="${X + RW - 20}" y="${y + RH / 2 + 4}" fill="${skin.muted}" font-size="10" font-family="${MONO}" text-anchor="end">${esc(r.note)}</text>\n` : '');
  });
  body += `        <rect x="${X}" y="${top}" width="${RW}" height="${rows.length * RH}" fill="none" stroke="${skin.muted}" stroke-width="1"/>\n`;
  if (input.axis) body += `        <line x1="${X - 28}" y1="${top + rows.length * RH - 8}" x2="${X - 28}" y2="${top + 24}" stroke="${skin.muted}" stroke-width="1" marker-end="url(#arrow)"/>\n        <text x="${X - 36}" y="${top + rows.length * RH / 2}" fill="${skin.muted}" font-size="7" font-family="${MONO}" text-anchor="middle" letter-spacing="0.14em" transform="rotate(-90 ${X - 36} ${top + rows.length * RH / 2})">${esc(String(input.axis).toUpperCase().slice(0, 24))}</text>\n`;
  const legendY = top + rows.length * RH + 28, legend = legendStrip(skin, [{ fill: skin.paper, stroke: skin.muted, label: 'Capa' }, ...(rows.some(r => r.focal) ? [{ fill: skin.accentA(skin.accentTint), stroke: skin.accent, label: 'Capa en foco' }] : [])], W, legendY);
  body += legend.markup;
  const height = legendY + 44 + legend.rows * 20, warnings = (input.layers || []).length > 6 ? ['Más de 6 capas: solo se dibujan 6.'] : rows.filter(r => r.focal).length > 1 ? ['Más de 1 capa en foco.'] : [];
  return { width: W, height, warnings, svg: svgShell({ width: W, height, skin, slug: slugify(input.title), title: input.title || 'Capas', desc: input.desc || `Pila de ${rows.length} capas.`, body }), model: input };
}

/* ------------------------------------------------------------------ pyramid / funnel (references/type-pyramid.md) */
export function renderPyramid(input, skinName = 'light') {
  const skin = SKINS[skinName], funnel = input.orientation === 'funnel';
  const rows = (input.levels || []).slice(0, 6).map(l => ({ name: String(l.name ?? '').slice(0, 28), sub: String(l.sub ?? '').slice(0, 36), value: Number(l.value), note: String(l.note ?? '').slice(0, 20), focal: !!l.focal }));
  const W = 1000, cx = 460, maxW = 640, minW = 120, LH = 64, top = 40;
  const honest = funnel && rows.length && rows.every(r => Number.isFinite(r.value) && r.value >= 0) && Math.max(...rows.map(r => r.value)) > 0;
  const n = rows.length, widthAt = (r, i) => honest ? Math.max(minW, Math.round(maxW * r.value / Math.max(...rows.map(q => q.value)))) : Math.round(funnel ? maxW - (maxW - minW) * i / Math.max(1, n) : minW + (maxW - minW) * (i + 1) / Math.max(1, n));
  let body = '';
  rows.forEach((r, i) => {
    const y = top + i * LH, wTop = funnel ? (i === 0 ? widthAt(r, i) : widthAt(rows[i - 1], i - 1) - 0) : (i === 0 ? 0 : widthAt(rows[i - 1], i - 1)), wBot = widthAt(r, i);
    const topW = funnel ? widthAt(r, i) : (i === 0 ? 40 : widthAt(rows[i - 1], i - 1)), botW = funnel ? (i + 1 < n ? widthAt(rows[i + 1], i + 1) : Math.max(minW, widthAt(r, i) - 40)) : widthAt(r, i);
    const pts = [[cx - topW / 2, y], [cx + topW / 2, y], [cx + botW / 2, y + LH], [cx - botW / 2, y + LH]].map(p => p.map(v => Math.round(v))).map(p => p.join(',')).join(' ');
    body += `        <polygon points="${pts}" fill="${r.focal ? skin.accentA(skin.accentTint) : skin.paper2}" stroke="${r.focal ? skin.accent : skin.muted}" stroke-width="1"/>\n`
      + `        <text x="${cx}" y="${y + LH / 2 + (r.sub ? 0 : 4)}" fill="${skin.ink}" font-size="13" font-weight="600" font-family="${SANS}" text-anchor="middle">${esc(r.name)}</text>\n`
      + (r.sub ? `        <text x="${cx}" y="${y + LH / 2 + 16}" fill="${skin.muted}" font-size="9" font-family="${MONO}" text-anchor="middle">${esc(r.sub)}</text>\n` : '')
      + (r.note ? `        <text x="${cx + Math.max(topW, botW) / 2 + 24}" y="${y + LH / 2 + 4}" fill="${skin.soft}" font-size="9" font-family="${MONO}">${esc(r.note)}</text>\n` : '');
  });
  const legendY = top + n * LH + 28, legend = legendStrip(skin, [{ fill: skin.paper2, stroke: skin.muted, label: funnel ? 'Etapa' : 'Nivel' }, ...(rows.some(r => r.focal) ? [{ fill: skin.accentA(skin.accentTint), stroke: skin.accent, label: 'En foco' }] : [])], W, legendY);
  body += legend.markup;
  const height = legendY + 44 + legend.rows * 20, warnings = [];
  if ((input.levels || []).length > 6) warnings.push('Más de 6 niveles: solo se dibujan 6.');
  if (funnel && !honest) warnings.push('Sin valores numéricos en todas las etapas: el ancho no es proporcional a los datos.');
  return { width: W, height, warnings, svg: svgShell({ width: W, height, skin, slug: slugify(input.title), title: input.title || (funnel ? 'Embudo' : 'Pirámide'), desc: input.desc || `${funnel ? 'Embudo' : 'Pirámide'} de ${rows.length} niveles.`, body }), model: input };
}

/* ------------------------------------------------------------------ dispatch + registry for the extra kinds */
export const KINDS = {
  graph: { label: 'Arquitectura / flujo / proceso', render: renderGraph }, sequence: { label: 'Secuencia', render: renderSequence }, timeline: { label: 'Línea de tiempo', render: renderTimeline },
  bar: { label: 'Barras', render: renderBar }, quadrant: { label: 'Cuadrante', render: renderQuadrant }, layers: { label: 'Capas', render: renderLayers }, pyramid: { label: 'Pirámide / embudo', render: renderPyramid },
};
/**
 * Extra kinds register themselves here (diagram-kinds-*.js, wired by diagram-kinds.js):
 *   { [id]: { label, group, render(model, skinName) -> {width,height,warnings,svg,model}, sample: model, spec: {fields, lists} } }
 * `spec` drives the generic editor in DiagramBuilder.jsx (see GenericEditor there).
 */
export const REGISTRY = {};
export function registerKinds(map) { Object.assign(REGISTRY, map); }
export function renderDiagram(model, skinName = 'light') {
  if (REGISTRY[model.kind]) return REGISTRY[model.kind].render(model, skinName);
  return KINDS[KINDS[model.kind] ? model.kind : 'graph'].render(model, skinName);
}

/** Shared drawing primitives for the extra kinds: they all emit the skill's exact markup through these. */
export const lib = { make, rgba, ceil4, num, slugify, svgShell, legendStrip, arrowLabel, roundedPath, treatment, treatmentSwatch, sansW, monoW, pickWidth, SANS, MONO, NODE_WIDTHS, esc, TREATMENTS, SKINS, niceMax, fmt, renderNode, normalizeGraph, autoLayout, routeGraph, renderGraph };
