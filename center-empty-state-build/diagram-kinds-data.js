// Extra diagram kinds (Data-model family) for the no-AI builder. See diagram-kinds.js for the contract.
// Kinds: er, db-schema, uml-class (boxes + orthogonal connectors), venn (set overlap), exploded + axonometric-plan (2:1 dimetric projection).
// Every renderer emits the diagram-design skill's markup through `lib`; user text always goes through esc(). Specs: references/type-<id>.md.
import { lib } from './diagram-builder.js';

const { esc, num, ceil4, sansW, monoW, SANS, MONO, SKINS, svgShell, slugify, roundedPath, normalizeGraph, routeGraph } = lib;

/* ------------------------------------------------------------------ small shared helpers */
const clip = (value, n) => String(value ?? '').trim().slice(0, n);
const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const bounded = (value, lo, hi, fallback) => { const n = Number(value); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback; };
const snap4 = n => Math.round(n / 4) * 4;
const inflate = (r, d) => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });
const rectsHit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const segHits = (p, q, r) => Math.max(p[0], q[0]) > r.x && Math.min(p[0], q[0]) < r.x + r.w && Math.max(p[1], q[1]) > r.y && Math.min(p[1], q[1]) < r.y + r.h;
const polyLen = pts => pts.reduce((s, p, i) => (i ? s + Math.abs(p[0] - pts[i - 1][0]) + Math.abs(p[1] - pts[i - 1][1]) : 0), 0);
const segsOf = pts => pts.slice(1).map((q, i) => [pts[i], q]);
const idOf = (item, i, prefix) => String(item?.id ?? `${prefix}${i + 1}`);
const plural = (n, one, many) => (n === 1 ? one : many);

/** Opaque mask + mono text (the skill's arrow-label primitive). `top` is the mask's top edge. */
function maskLabel(skin, text, rect, { color, size = 8, weight, spacing = '0.06em' }) {
  const cx = rect.x + rect.w / 2;
  return `        <rect x="${num(rect.x)}" y="${num(rect.y)}" width="${num(rect.w)}" height="${num(rect.h)}" rx="2" fill="${skin.paper}"/>\n        <text x="${num(cx)}" y="${num(rect.y + rect.h - 3)}" fill="${color}" font-size="${size}" font-family="${MONO}" text-anchor="middle"${weight ? ` font-weight="${weight}"` : ''}${spacing ? ` letter-spacing="${spacing}"` : ''}>${esc(text)}</text>`;
}

/** Collision-aware placement of label masks: clear of every box, earlier labels and connectors (own connector too unless the label sits on it). */
function makePlacer(nodeRects, edges) {
  const placed = [], boxes = nodeRects.map(r => inflate(r, 2));
  return {
    place(owner, w, h, cands) {
      for (const c of cands) {
        const r = { x: c.x, y: c.y, w, h }, ring = inflate(r, 2);
        if (boxes.some(n => rectsHit(r, n)) || placed.some(p => rectsHit(ring, p))) continue;
        if (edges.some(f => !(c.onLine && f === owner) && segsOf(f.pts).some(([a, b]) => segHits(a, b, ring)))) continue;
        placed.push(r);
        return r;
      }
      return null;
    },
  };
}
/** Candidate masks next to a port: on the line first (like the ER cardinality marks), then beside it. `d` = unit vector leaving the box. */
function endCandidates(P, d, segLen, w, h, off) {
  const out = [];
  if (d[0]) {
    const x = d[0] > 0 ? P[0] + off : P[0] - off - w;
    if (segLen >= off + w + 8) out.push({ x, y: P[1] - h / 2, onLine: true });
    out.push({ x, y: P[1] - h - 4 }, { x, y: P[1] + 4 });
  } else {
    const y = d[1] > 0 ? P[1] + off : P[1] - off - h;
    if (segLen >= off + h + 8) out.push({ x: P[0] - w / 2, y, onLine: true });
    out.push({ x: P[0] + 4, y }, { x: P[0] - 4 - w, y });
  }
  return out;
}
/** Candidates along the interior of a connector (above/below horizontal runs, beside vertical ones), longest runs first. */
function midCandidates(pts, w, h) {
  const out = [];
  segsOf(pts).map(([p, q]) => ({ p, q, len: Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) })).sort((a, b) => b.len - a.len).forEach(({ p, q, len }) => {
    if (p[1] === q[1] && len >= 24) for (const f of [0.5, 0.35, 0.65, 0.2, 0.8, 0, 1]) { const cx = p[0] + (q[0] - p[0]) * f; out.push({ x: cx - w / 2, y: p[1] - 8 - h }, { x: cx - w / 2, y: p[1] + 8 }); }
    if (p[0] === q[0] && len >= 28) for (const f of [0.5, 0.35, 0.65]) { const cy = p[1] + (q[1] - p[1]) * f; out.push({ x: p[0] + 10, y: cy - h / 2 }, { x: p[0] - 10 - w, y: cy - h / 2 }); }
  });
  return out;
}
const endInfo = (pts, atStart) => {
  const P = atStart ? pts[0] : pts[pts.length - 1], Q = atStart ? pts[1] : pts[pts.length - 2];
  return { P, d: [Math.sign(Q[0] - P[0]), Math.sign(Q[1] - P[1])], len: Math.abs(Q[0] - P[0]) + Math.abs(Q[1] - P[1]) };
};

/** Layered auto layout (same idea as the graph builder, with caller-chosen gaps). Returns {id: {x, y}} and the content size. */
function layered(nodes, edges, { dir = 'LR', gapMain = 96, gapCross = 40, margin = 40, alignStart = false } = {}) {
  const byId = Object.fromEntries(nodes.map(n => [n.id, n])), inn = Object.fromEntries(nodes.map(n => [n.id, []]));
  const state = {}, forward = [];
  const visit = id => { state[id] = 1; for (const e of edges.filter(x => x.from === id)) { if (state[e.to] === 1) continue; forward.push(e); if (!state[e.to]) visit(e.to); } state[id] = 2; };
  nodes.filter(n => !edges.some(e => e.to === n.id)).concat(nodes).forEach(n => { if (!state[n.id]) visit(n.id); });
  forward.forEach(e => inn[e.to].push(e.from));
  const rank = {}, rankOf = id => (rank[id] ??= inn[id].length ? 1 + Math.max(...inn[id].map(rankOf)) : 0);
  nodes.forEach(n => rankOf(n.id));
  const levels = []; nodes.forEach(n => (levels[rank[n.id]] ||= []).push(n.id));
  for (let sweep = 0; sweep < 2; sweep++) levels.forEach((ids, r) => {
    if (!r) return;
    const pos = id => { const ps = inn[id].filter(p => rank[p] === r - 1).map(p => levels[r - 1].indexOf(p)); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 0; };
    ids.sort((a, b) => pos(a) - pos(b));
  });
  const horizontal = dir !== 'TB', main = n => (horizontal ? n.w : n.h), cross = n => (horizontal ? n.h : n.w);
  const crossTotal = ids => ids.reduce((s, id) => s + cross(byId[id]), 0) + gapCross * (ids.length - 1);
  const maxCross = Math.max(0, ...levels.map(crossTotal)), at = {}, out = {};      // at[id] = cross-axis start
  levels.forEach(ids => { let c = (maxCross - crossTotal(ids)) / 2; ids.forEach(id => { at[id] = c; c += cross(byId[id]) + gapCross; }); });
  // pull every node toward the centre of its neighbours in the adjacent rank (down, then up), keeping order and gaps
  const near = id => edges.flatMap(e => (e.from === id ? [e.to] : e.to === id ? [e.from] : []));
  const settle = (ids, side) => {
    const want = ids.map(id => { const ns = near(id).filter(n => rank[n] === rank[id] + side); return ns.length ? ns.reduce((s, n) => s + at[n] + cross(byId[n]) / 2, 0) / ns.length - cross(byId[id]) / 2 : at[id]; });
    const placed = []; let edge = -Infinity;
    ids.forEach((id, i) => { const p = Math.max(want[i], edge); placed.push(p); edge = p + cross(byId[id]) + gapCross; });
    const shift = ids.reduce((s, _, i) => s + want[i] - placed[i], 0) / ids.length;
    ids.forEach((id, i) => { at[id] = placed[i] + Math.max(0, shift); });
  };
  for (let pass = 0; pass < 3; pass++) { levels.forEach((ids, r) => { if (r) settle(ids, -1); }); for (let r = levels.length - 2; r >= 0; r--) settle(levels[r], 1); }
  const low = Object.values(at).length ? Math.min(...Object.values(at)) : 0;
  let pos = margin;
  levels.forEach(ids => {
    const size = Math.max(...ids.map(id => main(byId[id])));
    ids.forEach(id => {
      const n = byId[id], m = pos + (alignStart ? 0 : (size - main(n)) / 2), c = margin + at[id] - low;
      out[id] = { x: ceil4(horizontal ? m : c), y: ceil4(horizontal ? c : m) };
    });
    pos += size + gapMain;
  });
  return out;
}

/** Legend strip: separator, LEGEND eyebrow and a wrapped row of items ({swatch}|{glyph}|{chip}|{line}|{label only}). */
function legendRow(skin, W, y, items, title = 'LEGEND') {
  let out = `        <line x1="40" y1="${y}" x2="${W - 40}" y2="${y}" stroke="${skin.inkA(0.1)}" stroke-width="0.8"/>\n        <text x="40" y="${y + 16}" fill="${skin.muted}" font-size="8" font-family="${MONO}" letter-spacing="0.18em">${esc(title)}</text>\n`;
  let x = 40, row = 0;
  for (const it of items) {
    const lead = it.line ? 36 : it.chip ? 28 : it.glyph ? monoW(it.glyph, 10) + 8 : (it.swatch?.w || 14) + 8, w = lead + sansW(it.label, 8.5) + 28;
    if (x + w > W - 40 && x > 40) { x = 40; row += 1; }
    const ry = y + 32 + row * 20;
    if (it.swatch) out += `        <rect x="${x}" y="${ry}" width="${it.swatch.w || 14}" height="${it.swatch.h || 10}" rx="2" fill="${it.swatch.fill}" stroke="${it.swatch.stroke}" stroke-width="${it.swatch.sw || 1}"${it.swatch.dash ? ` stroke-dasharray="${it.swatch.dash}"` : ''}/>\n`;
    if (it.glyph) out += `        <text x="${x}" y="${ry + 8}" fill="${it.glyphColor || skin.ink}" font-size="10" font-family="${MONO}" font-weight="600">${esc(it.glyph)}</text>\n`;
    if (it.chip) out += `        <rect x="${x}" y="${ry - 1}" width="20" height="12" rx="2" fill="none" stroke="${skin.inkA(0.35)}" stroke-width="0.8"/>\n        <text x="${x + 10}" y="${ry + 8}" fill="${skin.ink}" opacity="0.75" font-size="8" font-family="${MONO}" text-anchor="middle">${esc(it.chip)}</text>\n`;
    if (it.line) { const l = it.line; out += `        <line x1="${x}" y1="${ry + 5}" x2="${x + 28}" y2="${ry + 5}" stroke="${l.color}" stroke-width="${l.w || 1}"${l.dash ? ` stroke-dasharray="${l.dash}"` : ''}${l.start ? ` marker-start="url(#${l.start})"` : ''}${l.end ? ` marker-end="url(#${l.end})"` : ''}/>\n`; }
    out += `        <text x="${x + lead}" y="${ry + 8}" fill="${skin.muted}" font-size="8.5" font-family="${SANS}">${esc(it.label)}</text>\n`;
    x += w;
  }
  return { markup: out, rows: row + 1 };
}

const finish = (skin, model, kind, fallbackTitle, fallbackDesc, W, H, body, warnings) => ({
  width: W, height: H, warnings,
  svg: svgShell({ width: W, height: H, skin, slug: slugify(model.title) || kind, title: model.title || fallbackTitle, desc: model.desc || fallbackDesc, body }),
  model,
});

/** Horizontal-over-vertical bridges between connectors: the lower-priority one hops (accent > default > dashed). */
function addHops(edges, priority) {
  edges.forEach(e => { e.hops = []; });
  for (const e of edges) {
    segsOf(e.pts).forEach(([p, q], i) => {
      if (p[1] !== q[1]) return;
      for (const f of edges) {
        if (f === e || priority(f) < priority(e) || (priority(f) === priority(e) && f.rid < e.rid)) continue;
        segsOf(f.pts).forEach(([fp, fq]) => {
          if (fp[0] !== fq[0]) return;
          const x = fp[0], y = p[1];
          if (x > Math.min(p[0], q[0]) + 16 && x < Math.max(p[0], q[0]) - 16 && y > Math.min(fp[1], fq[1]) + 4 && y < Math.max(fp[1], fq[1]) - 4) e.hops.push({ seg: i, x });
        });
      }
    });
  }
}
const connectorMarkup = (e, attrs) => (e.pts.length === 2
  ? `        <line x1="${num(e.pts[0][0])}" y1="${num(e.pts[0][1])}" x2="${num(e.pts[1][0])}" y2="${num(e.pts[1][1])}" ${attrs}/>\n`
  : `        <path d="${roundedPath(e.pts, e.hops)}" fill="none" ${attrs}/>\n`);

/* ------------------------------------------------------------------ ER (references/type-er.md) */
const CARD = [['1', '1'], ['N', 'N'], ['0..1', '0..1'], ['1..*', '1..*'], ['0..*', '0..*']];
const ER_KINDS = [['entity', 'Entidad'], ['root', 'Raíz del agregado (acento)'], ['join', 'Tabla de unión']];
const ER_MAX_FIELDS = 8;

function erEntities(model, warnings) {
  const raw = (model.entities || []).slice(0, 8);
  if ((model.entities || []).length > 8) warnings.push('Más de 8 entidades: solo se dibujan 8.');
  const fieldsOf = Object.create(null);
  (model.fields || []).forEach(f => { (fieldsOf[f.entity] ||= []).push(f); });
  const list = raw.map((e, i) => {
    const id = idOf(e, i, 'e'), all = fieldsOf[id] || [], shown = all.slice(0, ER_MAX_FIELDS);
    const rows = shown.map(f => ({ key: pick(f.key, ['pk', 'fk'], ''), name: clip(f.name, 22), type: clip(f.type, 18) }));
    const kind = pick(e.kind, ER_KINDS.map(k => k[0]), 'entity');
    const tag = kind === 'root' ? 'ENTITY · AGGREGATE ROOT' : kind === 'join' ? 'JOIN' : 'ENTITY';
    const label = (r) => (r.key === 'pk' ? '# ' : r.key === 'fk' ? '→ ' : '') + r.name;
    const need = Math.max(sansW(clip(e.name, 24), 14) + 32, monoW(tag, 8, 0.14) + 32, 16 + Math.max(0, ...rows.map(r => monoW(label(r), 10))) + 24 + Math.max(0, ...rows.map(r => monoW(r.type, 10))) + 40);
    const w = lib.NODE_WIDTHS.find(v => v >= need && v >= 200) ?? 320;
    const extra = all.length > shown.length ? 1 : 0, h = Math.max(80, ceil4(60 + 20 * (rows.length + extra) + 4));
    return { id, kind, tag, name: clip(e.name, 24) || id, rows, more: all.length - shown.length, label, w, h };
  });
  if (list.some(e => e.more > 0)) warnings.push(`Algunas entidades tienen más de ${ER_MAX_FIELDS} campos: se muestran ${ER_MAX_FIELDS} y un resumen.`);
  if (list.filter(e => e.kind === 'root').length > 1) warnings.push('Más de una raíz de agregado: el acento pierde su significado.');
  return list;
}

function entityBox(skin, e, x, y) {
  const st = e.kind === 'root' ? { fill: skin.accentA(0.04), stroke: skin.accent, band: skin.accentA(0.1), rule: skin.accentA(0.4), tag: skin.accent }
    : e.kind === 'join' ? { fill: skin.inkA(0.04), stroke: skin.muted, band: skin.inkA(0.06), rule: skin.inkA(0.22), tag: skin.muted, dash: ' stroke-dasharray="4,3"' }
      : { fill: skin.backendFill, stroke: skin.ink, band: skin.inkA(0.04), rule: skin.inkA(0.22), tag: skin.muted };
  let out = `        <!-- Entity: ${esc(e.name)} -->\n        <rect x="${x}" y="${y}" width="${e.w}" height="${e.h}" rx="6" fill="${skin.paper}"/>\n        <rect x="${x}" y="${y}" width="${e.w}" height="${e.h}" rx="6" fill="${st.fill}" stroke="${st.stroke}" stroke-width="1"${st.dash || ''}/>\n`;
  out += `        <rect x="${x}" y="${y}" width="${e.w}" height="40" rx="6" fill="${st.band}" stroke="none"/>\n        <rect x="${x}" y="${y + 32}" width="${e.w}" height="8" fill="${st.band}"/>\n        <line x1="${x}" y1="${y + 40}" x2="${x + e.w}" y2="${y + 40}" stroke="${st.rule}" stroke-width="1"/>\n`;
  out += `        <text x="${x + 16}" y="${y + 16}" fill="${st.tag}" font-size="8" font-family="${MONO}" letter-spacing="0.14em">${esc(e.tag)}</text>\n        <text x="${x + 16}" y="${y + 32}" fill="${skin.ink}" font-size="14" font-weight="600" font-family="${SANS}">${esc(e.name)}</text>\n`;
  e.rows.forEach((r, i) => {
    const by = y + 60 + i * 20;
    out += `        <text x="${x + 16}" y="${by}" fill="${skin.ink}" font-size="10" font-family="${MONO}">${esc(e.label(r))}</text>\n`;
    if (r.type) out += `        <text x="${x + e.w - 40}" y="${by}" fill="${skin.muted}" font-size="10" font-family="${MONO}" text-anchor="end">${esc(r.type)}</text>\n`;
  });
  if (e.more > 0) out += `        <text x="${x + 16}" y="${y + 60 + e.rows.length * 20}" fill="${skin.muted}" font-size="9" font-family="${MONO}">${esc(`+ ${e.more} ${plural(e.more, 'campo más', 'campos más')}`)}</text>\n`;
  return out;
}

/** Routes a set of box-to-box connectors with the graph router (boxes carry x/y/w/h); returns the routed edges keyed back to `rels`. */
function routeBoxes(boxes, rels) {
  const m = normalizeGraph({ nodes: boxes.map(b => ({ id: b.id, x: b.x, y: b.y, w: b.w, h: b.h, name: '', tag: '' })), edges: rels.map((r, i) => ({ id: `r${i}`, from: r.from, to: r.to, dashed: !!r.dashed, style: r.accent ? 'accent' : 'default' })) });
  const routed = routeGraph(m), byId = Object.fromEntries(rels.map((r, i) => [`r${i}`, r]));
  return routed.map(e => ({ ...e, rid: e.id, rel: byId[e.id] }));
}

export function renderEr(model, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [], ents = erEntities(model, warnings), byId = Object.fromEntries(ents.map(e => [e.id, e]));
  const rels = (model.relations || []).filter(r => byId[r.a] && byId[r.b] && r.a !== r.b).slice(0, 12)
    .map(r => ({ from: r.a, to: r.b, ca: pick(r.ca, CARD.map(c => c[0]), '1'), cb: pick(r.cb, CARD.map(c => c[0]), 'N'), text: clip(r.label, 14).toUpperCase() }));
  if ((model.relations || []).length > 12) warnings.push('Más de 12 relaciones: solo se dibujan 12.');
  const horizontal = model.direction !== 'TB', longest = Math.max(0, ...rels.map(r => r.text.length));
  const labelW = longest ? monoW('X'.repeat(longest), 8, 0.06) + 12 : 0;
  const gapMain = ceil4(horizontal ? Math.min(176, Math.max(104, labelW + 88)) : 80);
  const pos = layered(ents, rels, { dir: horizontal ? 'LR' : 'TB', gapMain, gapCross: horizontal ? 40 : 48 });
  const boxes = ents.map(e => ({ ...e, ...pos[e.id] }));
  const right = Math.max(0, ...boxes.map(b => b.x + b.w)), bottom = Math.max(0, ...boxes.map(b => b.y + b.h));
  const W = Math.max(960, ceil4(right + 40)), dx = Math.floor((W - right - 40) / 8) * 4;      // centre the content when the canvas is wider
  boxes.forEach(b => { b.x += dx; });
  const edges = routeBoxes(boxes, rels);
  addHops(edges, () => 1);
  const placer = makePlacer(boxes, edges), marks = [];
  const wOf = t => Math.max(12, ceil4(t.length * 6.2 + 6));
  for (const e of edges) {
    for (const [atStart, text] of [[true, e.rel.ca], [false, e.rel.cb]]) {
      const w = wOf(text), { P, d, len } = endInfo(e.pts, atStart), r = placer.place(e, w, 12, endCandidates(P, d, len, w, 12, 8));
      if (r) marks.push(maskLabel(skin, text, r, { color: skin.muted, size: 10, weight: 600, spacing: '' })); else warnings.push('Una cardinalidad no cabe sin tapar otra cosa: separa las entidades.');
    }
    if (e.rel.text) {
      const w = ceil4(monoW(e.rel.text, 8, 0.06) + 12), r = placer.place(e, w, 12, midCandidates(e.pts, w, 12));
      if (r) marks.push(maskLabel(skin, e.rel.text, r, { color: skin.muted })); else warnings.push(`La etiqueta «${e.rel.text}» no cabe: acórtala o separa las entidades.`);
    }
  }
  let body = '        <!-- Relationship lines (drawn first, behind the boxes) -->\n';
  edges.forEach(e => { body += connectorMarkup(e, `stroke="${skin.muted}" stroke-width="1"`); });
  if (marks.length) body += '\n        <!-- Cardinality + relationship labels (opaque masks) -->\n' + marks.join('\n\n') + '\n\n';
  boxes.forEach(b => { body += entityBox(skin, b, b.x, b.y) + '\n'; });
  const kinds = new Set(ents.map(e => e.kind)), items = [];
  if (kinds.has('root')) items.push({ swatch: { fill: skin.accentA(0.04), stroke: skin.accent }, label: 'Raíz del agregado' });
  items.push({ swatch: { fill: skin.backendFill, stroke: skin.ink }, label: 'Entidad' });
  if (kinds.has('join')) items.push({ swatch: { fill: skin.inkA(0.04), stroke: skin.muted, dash: '3,2' }, label: 'Tabla de unión' });
  items.push({ glyph: '#', label: 'Clave primaria' }, { glyph: '→', label: 'Clave foránea' }, { glyph: '1 / N', glyphColor: skin.muted, label: 'Cardinalidad' });
  const legendY = ceil4(Math.max(bottom, 120) + 52), legend = legendRow(skin, W, legendY, items);
  body += legend.markup;
  const H = legendY + 44 + legend.rows * 20;
  return finish(skin, model, 'er', 'Modelo de datos', `Diagrama entidad-relación con ${ents.length} entidades y ${rels.length} relaciones.`, W, H, body, warnings);
}

const ER_SPEC = {
  fields: [{ key: 'direction', label: 'Dirección', type: 'select', options: [['LR', 'Izquierda → derecha'], ['TB', 'Arriba → abajo']] }],
  lists: [
    { key: 'entities', title: 'Entidades', hint: 'Máx. 8. Una sola «raíz del agregado» lleva el acento.', max: 8, blank: { name: 'Entidad', kind: 'entity' },
      cols: [{ key: 'name', label: 'Nombre', max: 24 }, { key: 'kind', label: 'Tipo', type: 'select', options: ER_KINDS }] },
    { key: 'fields', title: 'Campos', hint: 'Se muestran 8 por entidad; la clave primaria lleva # y la foránea →.', max: 48, blank: { entity: '', name: 'campo', type: 'text', key: '' },
      cols: [{ key: 'entity', label: 'Entidad', type: 'ref', ref: 'entities' }, { key: 'name', label: 'Campo', max: 22 }, { key: 'type', label: 'Tipo (p. ej. uuid, text · unique)', max: 18 }, { key: 'key', label: 'Clave', type: 'select', options: [['', 'Normal'], ['pk', 'Primaria (#)'], ['fk', 'Foránea (→)']] }] },
    { key: 'relations', title: 'Relaciones', hint: 'Cardinalidad en cada extremo; el motor traza las líneas ortogonales.', max: 12, blank: { a: '', b: '', ca: '1', cb: 'N', label: '' },
      cols: [{ key: 'a', label: 'Entidad A', type: 'ref', ref: 'entities' }, { key: 'b', label: 'Entidad B', type: 'ref', ref: 'entities' }, { key: 'ca', label: 'Card. en A', type: 'select', options: CARD }, { key: 'cb', label: 'Card. en B', type: 'select', options: CARD }, { key: 'label', label: 'Verbo (máx. 14)', max: 14 }] },
  ],
};

const ER_SAMPLE = {
  kind: 'er', direction: 'LR', title: 'Tienda en línea · modelo de datos', eyebrow: 'ER · Diagram Design',
  desc: 'Diagrama entidad-relación: clientes realizan pedidos, los pedidos contienen líneas y cada línea apunta a un producto de una categoría.',
  entities: [
    { id: 'cliente', name: 'Cliente', kind: 'entity' }, { id: 'pedido', name: 'Pedido', kind: 'root' }, { id: 'linea', name: 'LíneaPedido', kind: 'join' },
    { id: 'producto', name: 'Producto', kind: 'entity' }, { id: 'categoria', name: 'Categoría', kind: 'entity' },
  ],
  fields: [
    { entity: 'cliente', name: 'id', type: 'uuid', key: 'pk' }, { entity: 'cliente', name: 'nombre', type: 'text' }, { entity: 'cliente', name: 'email', type: 'text · único' }, { entity: 'cliente', name: 'alta_en', type: 'fecha' },
    { entity: 'pedido', name: 'id', type: 'uuid', key: 'pk' }, { entity: 'pedido', name: 'número', type: 'text · único' }, { entity: 'pedido', name: 'estado', type: 'enum' }, { entity: 'pedido', name: 'total', type: 'decimal' },
    { entity: 'pedido', name: 'cliente_id', type: 'uuid', key: 'fk' }, { entity: 'pedido', name: 'creado_en', type: 'fecha' },
    { entity: 'linea', name: 'pedido_id', type: 'uuid', key: 'fk' }, { entity: 'linea', name: 'producto_id', type: 'uuid', key: 'fk' }, { entity: 'linea', name: 'cantidad', type: 'entero' },
    { entity: 'producto', name: 'id', type: 'uuid', key: 'pk' }, { entity: 'producto', name: 'sku', type: 'text · único' }, { entity: 'producto', name: 'nombre', type: 'text' }, { entity: 'producto', name: 'precio', type: 'decimal' }, { entity: 'producto', name: 'categoria_id', type: 'uuid', key: 'fk' },
    { entity: 'categoria', name: 'id', type: 'uuid', key: 'pk' }, { entity: 'categoria', name: 'nombre', type: 'text' }, { entity: 'categoria', name: 'slug', type: 'text · único' },
  ],
  relations: [
    { a: 'cliente', b: 'pedido', ca: '1', cb: 'N', label: 'realiza' }, { a: 'pedido', b: 'linea', ca: '1', cb: 'N', label: 'contiene' },
    { a: 'producto', b: 'linea', ca: '1', cb: 'N', label: 'aparece en' }, { a: 'categoria', b: 'producto', ca: '1', cb: 'N', label: 'agrupa' },
  ],
};

/* ------------------------------------------------------------------ UML class (references/type-uml-class.md) */
const UML_KINDS = [['class', 'Clase'], ['interface', 'Interfaz «interface»'], ['abstract', 'Abstracta (cursiva)']];
const UML_RELS = [['inherit', 'Herencia (extends)'], ['realize', 'Realización (implements)'], ['compose', 'Composición (el dueño es "Desde")'], ['aggregate', 'Agregación (el dueño es "Desde")'], ['assoc', 'Asociación'], ['depend', 'Dependencia (usa)']];
const MULT = [['', '—'], ['1', '1'], ['0..1', '0..1'], ['0..*', '0..*'], ['1..*', '1..*'], ['*', '*']];
const UML_MAX_MEMBERS = 5;

function umlClasses(model, warnings) {
  const raw = (model.classes || []).slice(0, 7);
  if ((model.classes || []).length > 7) warnings.push('Más de 7 clases: solo se dibujan 7; divide por paquete.');
  const members = Object.create(null);
  (model.members || []).forEach(m => { (members[m.class] ||= []).push(m); });
  let overflow = false;
  const list = raw.map((c, i) => {
    const id = idOf(c, i, 'c'), mine = members[id] || [];
    const sect = kind => { const all = mine.filter(m => (m.section || 'attr') === kind).map(m => clip(m.text, 40)).filter(Boolean); if (all.length > UML_MAX_MEMBERS) overflow = true; return all.length > UML_MAX_MEMBERS ? [...all.slice(0, UML_MAX_MEMBERS), '…'] : all; };
    const attrs = sect('attr'), ops = sect('op'), kind = pick(c.kind, UML_KINDS.map(k => k[0]), 'class');
    const need = Math.max(sansW(clip(c.name, 28), 12) + 40, ...[...attrs, ...ops].map(t => monoW(t, 9) + 32));
    const w = lib.NODE_WIDTHS.find(v => v >= need && v >= 160) ?? 320;
    const comp = n => (n ? 20 * n + 20 : 0);
    return { id, name: clip(c.name, 28) || id, kind, focal: !!c.focal, attrs, ops, w, h: ceil4(40 + comp(attrs.length) + comp(ops.length)) };
  });
  if (overflow) warnings.push(`Más de ${UML_MAX_MEMBERS} miembros en un compartimento: se muestran ${UML_MAX_MEMBERS} y «…».`);
  if (list.filter(c => c.focal).length > 1) warnings.push('Más de 1 clase focal: el acento pierde su significado.');
  return list;
}

function classBox(skin, c, x, y) {
  const f = c.focal, fill = f ? skin.accentA(0.04) : skin.backendFill, stroke = f ? skin.accent : skin.ink, band = skin.accentA(0.1), rule = f ? skin.accentA(0.4) : skin.inkA(0.22);
  let out = `        <!-- Class: ${esc(c.name)} -->\n        <rect x="${x}" y="${y}" width="${c.w}" height="${c.h}" rx="6" fill="${skin.paper}"/>\n        <rect x="${x}" y="${y}" width="${c.w}" height="${c.h}" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="1"/>\n`;
  if (f) out += `        <rect x="${x}" y="${y}" width="${c.w}" height="40" rx="6" fill="${band}"/>\n        <rect x="${x}" y="${y + 32}" width="${c.w}" height="8" fill="${band}"/>\n`;
  out += `        <line x1="${x}" y1="${y + 40}" x2="${x + c.w}" y2="${y + 40}" stroke="${rule}" stroke-width="1"/>\n`;
  const cx = x + c.w / 2, stereo = c.kind === 'interface' ? '«interface»' : c.kind === 'abstract' ? '«abstract»' : '';
  if (stereo) out += `        <text x="${cx}" y="${y + 16}" fill="${f ? skin.accent : skin.muted}" font-size="8" font-family="${MONO}" text-anchor="middle" letter-spacing="0.08em">${stereo}</text>\n`;
  out += `        <text x="${cx}" y="${y + (stereo ? 32 : 24)}" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${SANS}" text-anchor="middle"${c.kind === 'abstract' ? ' font-style="italic"' : ''}>${esc(c.name)}</text>\n`;
  let top = y + 40;
  [c.attrs, c.ops].forEach((lines, k) => {
    if (!lines.length) return;
    if (k === 1 && c.attrs.length) out += `        <line x1="${x}" y1="${top}" x2="${x + c.w}" y2="${top}" stroke="${rule}" stroke-width="1"/>\n`;
    lines.forEach((t, i) => { out += `        <text x="${x + 16}" y="${top + 20 + i * 20}" fill="${skin.ink}" font-size="9" font-family="${MONO}">${esc(t)}</text>\n`; });
    top += 20 * lines.length + 20;
  });
  return out;
}

function umlDefs(skin) {
  return `        <defs>
          <marker id="uml-triangle" markerWidth="16" markerHeight="12" refX="15" refY="6" orient="auto" markerUnits="userSpaceOnUse"><polygon points="0 0, 16 6, 0 12" fill="${skin.paper}" stroke="${skin.ink}" stroke-width="1"/></marker>
          <marker id="uml-diamond-filled" markerWidth="18" markerHeight="10" refX="0" refY="5" orient="auto" markerUnits="userSpaceOnUse"><polygon points="0 5, 9 0, 18 5, 9 10" fill="${skin.ink}"/></marker>
          <marker id="uml-diamond-hollow" markerWidth="18" markerHeight="10" refX="0" refY="5" orient="auto" markerUnits="userSpaceOnUse"><polygon points="0 5, 9 0, 18 5, 9 10" fill="${skin.paper}" stroke="${skin.ink}" stroke-width="1"/></marker>
          <marker id="uml-open" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L9,4 L0,8" fill="none" stroke="${skin.muted}" stroke-width="1"/></marker>
        </defs>\n`;
}

export function renderUmlClass(model, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [], classes = umlClasses(model, warnings), byId = Object.fromEntries(classes.map(c => [c.id, c]));
  let rels = (model.relations || []).filter(r => byId[r.from] && byId[r.to] && r.from !== r.to).map(r => ({ from: r.from, to: r.to, type: pick(r.type, UML_RELS.map(t => t[0]), 'assoc'), m1: clip(r.m1, 4), m2: clip(r.m2, 4), text: clip(r.label, 14).toUpperCase() }));
  if (rels.length > 8) { warnings.push('Más de 8 relaciones: solo se dibujan 8; divide por paquete.'); rels = rels.slice(0, 8); }
  const upward = r => r.type === 'inherit' || r.type === 'realize';
  rels.forEach(r => { r.accent = upward(r) && !!byId[r.to].focal; r.dashed = r.type === 'realize' || r.type === 'depend'; });
  const horizontal = model.direction === 'LR';
  const pos = layered(classes, rels.map(r => (upward(r) ? { from: r.to, to: r.from } : { from: r.from, to: r.to })), { dir: horizontal ? 'LR' : 'TB', gapMain: horizontal ? 120 : 88, gapCross: horizontal ? 40 : 56, alignStart: true });
  const boxes = classes.map(c => ({ ...c, ...pos[c.id] }));
  const right = Math.max(0, ...boxes.map(b => b.x + b.w)), bottom = Math.max(0, ...boxes.map(b => b.y + b.h));
  const W = Math.max(960, ceil4(right + 40)), dx = Math.floor((W - right - 40) / 8) * 4;
  boxes.forEach(b => { b.x += dx; });
  const edges = routeBoxes(boxes, rels);
  addHops(edges, e => (e.rel.dashed ? 0 : e.rel.accent ? 2 : 1));
  const placer = makePlacer(boxes, edges), marks = [], wOf = t => Math.max(12, ceil4(t.length * 5.6 + 8));
  const lead = { inherit: 20, realize: 20, compose: 24, aggregate: 24, assoc: 14, depend: 14 };
  for (const e of edges) {
    const r = e.rel, color = r.accent ? skin.accent : skin.muted;
    for (const [atStart, text] of [[true, r.m1], [false, r.m2]]) {
      if (!text || upward(r)) continue;
      const w = wOf(text), { P, d, len } = endInfo(e.pts, atStart), off = atStart ? (r.type === 'compose' || r.type === 'aggregate' ? lead[r.type] : 8) : lead[r.type] - 2;
      const spot = placer.place(e, w, 12, endCandidates(P, d, len, w, 12, off));
      if (spot) marks.push(maskLabel(skin, text, spot, { color: skin.ink, weight: 600 })); else warnings.push('Una multiplicidad no cabe sin tapar otra cosa: separa las clases.');
    }
    if (r.text) {
      const w = ceil4(monoW(r.text, 8, 0.06) + 12), spot = placer.place(e, w, 12, midCandidates(e.pts, w, 12));
      if (spot) marks.push(maskLabel(skin, r.text, spot, { color })); else warnings.push(`La etiqueta «${r.text}» no cabe: acórtala o separa las clases.`);
    }
  }
  let body = umlDefs(skin) + '        <!-- Relationships (drawn before boxes) -->\n';
  for (const e of edges) {
    const r = e.rel, color = r.accent ? skin.accent : r.type === 'inherit' || r.type === 'realize' ? skin.ink : skin.muted;
    const marker = r.type === 'inherit' || r.type === 'realize' ? 'marker-end="url(#uml-triangle)"' : r.type === 'compose' ? 'marker-start="url(#uml-diamond-filled)"' : r.type === 'aggregate' ? 'marker-start="url(#uml-diamond-hollow)"' : 'marker-end="url(#uml-open)"';
    body += `        <!-- ${esc(byId[r.from].name)} ${esc(r.type)} ${esc(byId[r.to].name)} -->\n` + connectorMarkup(e, `stroke="${color}" stroke-width="1"${r.type === 'realize' ? ' stroke-dasharray="5,4"' : r.type === 'depend' ? ' stroke-dasharray="4,3"' : ''} ${marker}`);
  }
  if (marks.length) body += '\n        <!-- Multiplicities + labels (opaque masks) -->\n' + marks.join('\n\n') + '\n\n';
  boxes.forEach(b => { body += classBox(skin, b, b.x, b.y) + '\n'; });
  const lg = (name, extra) => ({ line: { color: extra.color || skin.ink, ...extra }, label: name });
  const legendY = ceil4(Math.max(bottom, 120) + 44), legend = legendRow(skin, W, legendY, [
    lg('Herencia', { end: 'uml-triangle' }), lg('Realización', { end: 'uml-triangle', dash: '5,4' }), lg('Composición · posee', { start: 'uml-diamond-filled' }),
    lg('Agregación · tiene', { start: 'uml-diamond-hollow' }), lg('Asociación', { end: 'uml-open', color: skin.muted }), lg('Dependencia · usa', { end: 'uml-open', color: skin.muted, dash: '4,3' }),
  ], 'LEGEND · RELATIONSHIPS');
  body += legend.markup;
  const H = legendY + 44 + legend.rows * 20;
  return finish(skin, model, 'uml-class', 'Diagrama de clases', `Diagrama de clases UML con ${classes.length} clases y ${rels.length} relaciones.`, W, H, body, warnings);
}

const UML_SPEC = {
  fields: [{ key: 'direction', label: 'Dirección', type: 'select', options: [['TB', 'Arriba → abajo'], ['LR', 'Izquierda → derecha']] }],
  lists: [
    { key: 'classes', title: 'Clases', hint: 'Máx. 7 (lo normal son 4-5). Una sola clase focal lleva el acento.', max: 7, blank: { name: 'Clase', kind: 'class' },
      cols: [{ key: 'name', label: 'Nombre', max: 28 }, { key: 'kind', label: 'Tipo', type: 'select', options: UML_KINDS }, { key: 'focal', label: 'Focal (acento)', short: 'Focal', type: 'check' }] },
    { key: 'members', title: 'Atributos y operaciones', hint: 'Máx. 5 por compartimento. Ej.: - número: Texto   |   + cobrar(pedido: Pedido): Recibo', max: 35, blank: { class: '', section: 'attr', text: '- campo: Texto' },
      cols: [{ key: 'class', label: 'Clase', type: 'ref', ref: 'classes' }, { key: 'section', label: 'Compartimento', type: 'select', options: [['attr', 'Atributo'], ['op', 'Operación']] }, { key: 'text', label: 'Texto', max: 40 }] },
    { key: 'relations', title: 'Relaciones', hint: 'Máx. 8. Herencia/realización: Desde = hija, Hasta = padre. Composición/agregación: Desde = dueño.', max: 8, blank: { from: '', to: '', type: 'assoc', m1: '', m2: '', label: '' },
      cols: [{ key: 'from', label: 'Desde', type: 'ref', ref: 'classes' }, { key: 'to', label: 'Hasta', type: 'ref', ref: 'classes' }, { key: 'type', label: 'Tipo', type: 'select', options: UML_RELS }, { key: 'm1', label: 'Mult. en Desde', type: 'select', options: MULT }, { key: 'm2', label: 'Mult. en Hasta', type: 'select', options: MULT }, { key: 'label', label: 'Etiqueta (máx. 14)', max: 14 }] },
  ],
};

const UML_SAMPLE = {
  kind: 'uml-class', direction: 'TB', title: 'Dominio de pagos · diagrama de clases', eyebrow: 'Clases UML · Diagram Design',
  desc: 'Diagrama de clases: Tarjeta y TransferenciaBancaria implementan MétodoPago, ServicioPago depende de él y Pedido se compone de líneas y se asocia a un Cliente.',
  classes: [
    { id: 'svc', name: 'ServicioPago' }, { id: 'met', name: 'MétodoPago', kind: 'interface', focal: true }, { id: 'tar', name: 'Tarjeta' }, { id: 'tra', name: 'TransferenciaBancaria' },
    { id: 'ped', name: 'Pedido' }, { id: 'lin', name: 'LíneaPedido' }, { id: 'cli', name: 'Cliente' },
  ],
  members: [
    { class: 'svc', section: 'op', text: '+ cobrar(pedido: Pedido): Recibo' },
    { class: 'met', section: 'op', text: '+ autorizar(monto: Dinero): Resultado' }, { class: 'met', section: 'op', text: '+ capturar(ref: Texto): void' },
    { class: 'tar', section: 'attr', text: '- número: Texto' }, { class: 'tar', section: 'attr', text: '- vence: Fecha' }, { class: 'tar', section: 'attr', text: '- cvv: Texto' },
    { class: 'tra', section: 'attr', text: '- iban: Texto' }, { class: 'tra', section: 'attr', text: '- titular: Texto' },
    { class: 'ped', section: 'attr', text: '- id: Texto' }, { class: 'ped', section: 'attr', text: '- creado: Fecha' }, { class: 'ped', section: 'attr', text: '- total: Dinero' },
    { class: 'lin', section: 'attr', text: '- sku: Texto' }, { class: 'lin', section: 'attr', text: '- cantidad: Entero' }, { class: 'lin', section: 'attr', text: '- precio: Dinero' },
    { class: 'cli', section: 'attr', text: '- id: Texto' }, { class: 'cli', section: 'attr', text: '- nombre: Texto' }, { class: 'cli', section: 'attr', text: '- email: Texto' },
  ],
  relations: [
    { from: 'svc', to: 'met', type: 'depend', label: 'usa' }, { from: 'tar', to: 'met', type: 'realize' }, { from: 'tra', to: 'met', type: 'realize' },
    { from: 'ped', to: 'lin', type: 'compose', m1: '1', m2: '1..*' }, { from: 'ped', to: 'cli', type: 'assoc', m1: '0..*', m2: '1' },
  ],
};

/* ------------------------------------------------------------------ database schema (references/type-db-schema.md) */
const DB_ACTIONS = [['RESTRICT', 'RESTRICT'], ['CASCADE', 'CASCADE (destructivo, acento)'], ['SET NULL', 'SET NULL'], ['NO ACTION', 'NO ACTION']];
const DB_MAX_ROWS = 8;

function dbTables(model, warnings) {
  const raw = (model.tables || []).slice(0, 5);
  if ((model.tables || []).length > 5) warnings.push('Más de 5 tablas: solo se dibujan 5; muestra un subsistema.');
  const colsOf = Object.create(null);
  (model.columns || []).forEach(c => { (colsOf[c.table] ||= []).push(c); });
  return raw.map((t, i) => {
    const id = idOf(t, i, 't'), name = clip(t.name, 28) || id, all = (colsOf[id] || []).map(c => ({ name: clip(c.name, 22), type: clip(c.type, 18), chips: ['pk', 'fk', 'uq', 'nn'].filter(k => c[k]).map(k => k.toUpperCase()) }));
    const indexes = String(t.indexes || '').split(',').map(s => clip(s, 32)).filter(Boolean).slice(0, 3);
    return { id, name, schema: name.includes('.') ? name.split('.')[0] : 'public', all, indexes, col: Number.isFinite(Number(t.col)) && t.col !== '' && t.col !== undefined ? bounded(t.col, 0, 3, 0) : null };
  });
}

export function renderDbSchema(model, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [], tables = dbTables(model, warnings), byId = Object.fromEntries(tables.map(t => [t.id, t]));
  // foreign keys: resolve both columns by (table, column name); a column that is not found skips the FK with a warning
  const findCol = (tid, name) => byId[tid]?.all.find(c => c.name === clip(name, 22));
  let fks = [];
  for (const f of (model.fks || [])) {
    const src = findCol(f.from, f.col), dst = findCol(f.to, f.tcol);
    if (src && dst) fks.push({ from: f.from, to: f.to, src, dst, action: pick(f.action, DB_ACTIONS.map(a => a[0]), 'RESTRICT') });
    else warnings.push(`Clave foránea omitida: no se encuentra la columna «${clip(f.col, 22)}» o «${clip(f.tcol, 22)}».`);
  }
  if (fks.length > 6) { warnings.push('Más de 6 claves foráneas: solo se dibujan 6.'); fks = fks.slice(0, 6); }
  const cascades = fks.filter(f => f.action === 'CASCADE');
  if (cascades.length > 1) warnings.push('Más de una FK destructiva: solo la primera lleva el acento (máx. 2 elementos en acento).');
  const focalFk = cascades[0];
  fks.forEach(f => { f.accent = f === focalFk; });
  // visible rows: columns used by FKs are always shown; the rest fill up to the budget, in order
  for (const t of tables) {
    const needed = new Set(fks.flatMap(f => [f.from === t.id ? f.src : null, f.to === t.id ? f.dst : null]).filter(Boolean));
    let shown = t.all.slice();
    if (shown.length > DB_MAX_ROWS) {
      const keep = new Set([...needed]);
      for (const c of t.all) if (keep.size < DB_MAX_ROWS) keep.add(c);
      shown = t.all.filter(c => keep.has(c)).slice(0, DB_MAX_ROWS);
    }
    t.rows = shown; t.hidden = t.all.length - shown.length;
    const nameW = Math.max(0, ...t.rows.map(c => sansW(c.name, 12))), chipW = Math.max(0, ...t.rows.map(c => (c.chips.length ? c.chips.length * 24 - 4 : 0)));
    t.chipX = 12 + Math.max(60, nameW) + 12;
    const need = Math.max(12 + sansW(t.name, 12) + 12 + 52 + 12, t.chipX + chipW + 8 + Math.max(0, ...t.rows.map(c => monoW(c.type, 9))) + 12);
    t.w = lib.NODE_WIDTHS.find(v => v >= need && v >= 200) ?? 320;
    const compH = t.indexes.length ? 24 + 14 * t.indexes.length : 0;
    t.compH = compH;
    t.h = 28 + 24 * (t.rows.length + (t.hidden ? 1 : 0)) + (compH || 8);
  }
  // columns: explicit `col`, else parents (referenced tables) left of their children
  const depth = {}; tables.forEach(t => { depth[t.id] = 0; });
  for (let pass = 0; pass < 6; pass++) fks.forEach(f => { if (f.from !== f.to) depth[f.from] = Math.max(depth[f.from], Math.min(3, depth[f.to] + 1)); });
  tables.forEach(t => { t.cx = t.col ?? depth[t.id]; });
  const ncols = Math.max(0, ...tables.map(t => t.cx)) + 1;
  // plan every connector's channels: which gaps it needs (adjacent columns: one; same column: the gap to the right; far apart: two + a highway)
  fks.forEach((f, i) => {
    f.rid = `f${i}`; const a = byId[f.from], b = byId[f.to];
    f.mode = a.cx === b.cx ? 'same' : Math.abs(a.cx - b.cx) === 1 ? 'adjacent' : 'far';
    f.sideA = a.cx <= b.cx ? 'R' : 'L'; f.sideB = a.cx < b.cx ? 'L' : 'R';
    if (f.mode === 'same') { f.sideA = 'R'; f.sideB = 'R'; }
    const lo = Math.min(a.cx, b.cx);
    f.gaps = f.mode === 'same' ? [a.cx] : f.mode === 'adjacent' ? [lo] : [lo, Math.max(a.cx, b.cx) - 1];
    f.text = `ON DELETE ${f.action}`;
  });
  const gapCount = Array.from({ length: ncols + 1 }, () => 0);
  fks.forEach(f => f.gaps.forEach(g => { gapCount[g] += 1; }));
  const labelW = Math.max(0, ...fks.map(f => ceil4(monoW(f.text, 8, 0.06) + 12)));
  const gapW = gapCount.map(n => ceil4((n ? Math.max(96, labelW + 36) : 72) + 12 * Math.max(0, n - 1)));
  const colW = Array.from({ length: ncols }, (_, c) => Math.max(0, ...tables.filter(t => t.cx === c).map(t => t.w)));
  const colX = []; let x = 40; for (let c = 0; c < ncols; c++) { colX[c] = x; x += colW[c] + (c < ncols - 1 ? gapW[c] : 0); }
  const highways = fks.filter(f => f.mode === 'far').length, top = 40 + (highways ? 16 + 12 * highways : 0) + 16;
  const colY = Array(ncols).fill(top);
  tables.forEach(t => { t.x = colX[t.cx]; t.y = colY[t.cx]; colY[t.cx] += t.h + 40 + (t.schema !== 'public' ? 16 : 0); });
  const rowY = (t, c) => t.y + 28 + 24 * t.rows.indexOf(c) + 12;
  // attach points: several FKs on one row+side fan symmetrically (±8px for two)
  const slots = Object.create(null);
  fks.forEach(f => {
    f.pa = { t: byId[f.from], c: f.src, side: f.sideA }; f.pb = { t: byId[f.to], c: f.dst, side: f.sideB };
    for (const p of [f.pa, f.pb]) (slots[`${p.t.id}|${p.t.rows.indexOf(p.c)}|${p.side}`] ||= []).push(p);
  });
  for (const list of Object.values(slots)) list.forEach((p, k) => { p.off = (k - (list.length - 1) / 2) * (list.length > 1 ? 16 : 0); });
  const portOf = p => [p.t.x + (p.side === 'R' ? p.t.w : 0), rowY(p.t, p.c) + p.off];
  const chanUse = Array(ncols + 1).fill(0), hwUse = { n: 0 };
  const chanX = g => { const k = chanUse[g]++; return colX[g] + colW[g] + 20 + 12 * k; };
  const tableTop = Math.min(...tables.map(t => t.y), top);
  fks.forEach(f => {
    const P1 = portOf(f.pa), P2 = portOf(f.pb), a = byId[f.from], b = byId[f.to];
    if (f.mode === 'same') { const xc = chanX(f.gaps[0]); f.pts = [P1, [xc, P1[1]], [xc, P2[1]], P2]; }
    else if (f.mode === 'adjacent') { const xc = chanX(f.gaps[0]); f.pts = P1[1] === P2[1] ? [P1, P2] : [P1, [xc, P1[1]], [xc, P2[1]], P2]; }
    else { const xa = chanX(a.cx < b.cx ? f.gaps[0] : f.gaps[1]), xb = chanX(a.cx < b.cx ? f.gaps[1] : f.gaps[0]), hy = tableTop - 16 - 12 * hwUse.n++; f.pts = [P1, [xa, P1[1]], [xa, hy], [xb, hy], [xb, P2[1]], P2]; }
    f.pts = f.pts.map(p => p.map(v => Math.round(v * 100) / 100));
  });
  addHops(fks, f => (f.accent ? 2 : 1));
  // schema group rects (non-default schema), drawn first
  const counts = {}; tables.forEach(t => { counts[t.schema] = (counts[t.schema] || 0) + 1; });
  const defaultSchema = Object.keys(counts).sort((p, q) => counts[q] - counts[p])[0];
  const groups = Object.keys(counts).filter(s => s !== defaultSchema).map(s => {
    const ts = tables.filter(t => t.schema === s), x1 = Math.min(...ts.map(t => t.x)) - 16, y1 = Math.min(...ts.map(t => t.y)) - 28, x2 = Math.max(...ts.map(t => t.x + t.w)) + 16, y2 = Math.max(...ts.map(t => t.y + t.h)) + 16;
    return { s, x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  });
  const rects = [...tables.map(t => ({ x: t.x, y: t.y, w: t.w, h: t.h }))];
  const placer = makePlacer(rects, fks), marks = [];
  for (const f of fks) {
    const w = ceil4(monoW(f.text, 8, 0.06) + 12), spot = placer.place(f, w, 12, midCandidates(f.pts, w, 12));
    if (spot) marks.push(maskLabel(skin, f.text, spot, { color: f.accent ? skin.accent : skin.muted })); else warnings.push(`La etiqueta «${f.text}» no cabe: separa las tablas.`);
  }
  let body = '';
  for (const g of groups) body += `        <!-- ${esc(g.s.toUpperCase())} schema group (drawn first so tables paint over it) -->\n        <rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="8" fill="${skin.inkA(0.02)}" stroke="${skin.inkA(0.2)}" stroke-width="0.8" stroke-dasharray="4,4"/>\n        <text x="${g.x + 12}" y="${g.y + 16}" fill="${skin.muted}" font-size="8" font-family="${MONO}" letter-spacing="0.14em">${esc(g.s.toUpperCase())}</text>\n`;
  body += '        <!-- FK connectors (drawn before boxes) -->\n';
  for (const f of fks) body += `        <!-- FK: ${esc(f.from)}.${esc(f.src.name)} -> ${esc(f.to)}.${esc(f.dst.name)} · ${esc(f.text)} -->\n` + connectorMarkup(f, `stroke="${f.accent ? skin.accent : skin.muted}" stroke-width="${f.accent ? 1.2 : 1}" marker-end="url(#${f.accent ? 'arrow-accent' : 'arrow'})"`);
  if (marks.length) body += '\n        <!-- FK labels (masked, clear of boxes and other connectors) -->\n' + marks.join('\n\n') + '\n\n';
  for (const t of tables) {
    const focal = focalFk && focalFk.from === t.id, band = focal ? skin.accentA(0.1) : skin.inkA(0.04), rule = focal ? skin.accentA(0.4) : skin.inkA(0.22);
    body += `        <!-- Table: ${esc(t.name)} -->\n        <rect x="${t.x}" y="${t.y}" width="${t.w}" height="${t.h}" rx="6" fill="${skin.paper}"/>\n        <rect x="${t.x}" y="${t.y}" width="${t.w}" height="${t.h}" rx="6" fill="${skin.backendFill}" stroke="${skin.ink}" stroke-width="1"/>\n`;
    body += `        <rect x="${t.x}" y="${t.y}" width="${t.w}" height="28" rx="6" fill="${band}" stroke="none"/>\n        <rect x="${t.x}" y="${t.y + 20}" width="${t.w}" height="8" fill="${band}"/>\n        <line x1="${t.x}" y1="${t.y + 28}" x2="${t.x + t.w}" y2="${t.y + 28}" stroke="${rule}" stroke-width="1"/>\n`;
    body += `        <text x="${t.x + 12}" y="${t.y + 18}" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${SANS}">${esc(t.name)}</text>\n        <rect x="${t.x + t.w - 52}" y="${t.y + 8}" width="40" height="12" rx="2" fill="none" stroke="${skin.inkA(0.4)}" stroke-width="0.8"/>\n        <text x="${t.x + t.w - 32}" y="${t.y + 17}" fill="${skin.ink}" opacity="0.8" font-size="8" font-family="${MONO}" text-anchor="middle" letter-spacing="0.08em">TABLE</text>\n\n`;
    t.rows.forEach((c, i) => {
      const ry = t.y + 28 + 24 * i;
      if (i % 2 === 0) body += `        <rect x="${t.x}" y="${ry}" width="${t.w}" height="24" fill="${skin.inkA(0.02)}"/>\n`;
      body += `        <text x="${t.x + 12}" y="${ry + 16}" fill="${skin.ink}" font-size="12" font-family="${SANS}">${esc(c.name)}</text>\n`;
      c.chips.forEach((chip, k) => { const cx = t.x + t.chipX + k * 24; body += `        <rect x="${cx}" y="${ry + 6}" width="20" height="12" rx="2" fill="none" stroke="${skin.inkA(0.35)}" stroke-width="0.8"/>\n        <text x="${cx + 10}" y="${ry + 15}" fill="${skin.ink}" opacity="0.75" font-size="8" font-family="${MONO}" text-anchor="middle">${chip}</text>\n`; });
      body += `        <text x="${t.x + t.w - 12}" y="${ry + 16}" fill="${skin.muted}" font-size="9" font-family="${MONO}" text-anchor="end">${esc(c.type)}</text>\n`;
    });
    let at = t.y + 28 + 24 * t.rows.length;
    if (t.hidden) { body += `        <text x="${t.x + 12}" y="${at + 16}" fill="${skin.muted}" font-size="9" font-family="${MONO}">${esc(`+ ${t.hidden} ${plural(t.hidden, 'columna más', 'columnas más')}`)}</text>\n`; at += 24; }
    if (t.indexes.length) {
      body += `        <line x1="${t.x}" y1="${at}" x2="${t.x + t.w}" y2="${at}" stroke="${skin.inkA(0.22)}" stroke-width="1"/>\n        <text x="${t.x + 12}" y="${at + 16}" fill="${skin.muted}" font-size="8" font-family="${MONO}" letter-spacing="0.14em">INDEXES</text>\n`;
      t.indexes.forEach((ix, i) => { body += `        <text x="${t.x + 12}" y="${at + 30 + 14 * i}" fill="${skin.muted}" font-size="9" font-family="${MONO}">${esc(ix)}</text>\n`; });
    }
    body += '\n';
  }
  const W = Math.max(960, ceil4(Math.max(...tables.map(t => t.x + t.w), 0) + 40 + (fks.some(f => f.mode === 'same') ? 40 : 0)));
  const bottom = Math.max(...tables.map(t => t.y + t.h), ...groups.map(g => g.y + g.h), 120);
  const items = [{ swatch: { fill: skin.backendFill, stroke: skin.ink, w: 20, h: 12 }, label: 'Tabla' }];
  if (groups.length) items.push({ swatch: { fill: skin.inkA(0.02), stroke: skin.inkA(0.35), w: 20, h: 12, dash: '3,3', sw: 0.8 }, label: 'Grupo de esquema' });
  items.push({ chip: 'PK', label: 'Restricción' }, { line: { color: skin.muted, end: 'arrow' }, label: 'Clave foránea (columna a columna)' });
  if (focalFk) items.push({ line: { color: skin.accent, w: 1.2, end: 'arrow-accent' }, label: 'Borrado destructivo (CASCADE)' });
  const legendY = ceil4(bottom + 36), legend = legendRow(skin, W, legendY, items);
  body += legend.markup;
  const H = legendY + 44 + legend.rows * 20;
  return finish(skin, model, 'db-schema', 'Esquema de base de datos', `Esquema físico con ${tables.length} tablas y ${fks.length} claves foráneas columna a columna.`, W, H, body, warnings);
}

const DB_SPEC = {
  fields: [],
  lists: [
    { key: 'tables', title: 'Tablas', hint: 'Máx. 5. Nombre «esquema.tabla»; los esquemas distintos del principal se agrupan. Columna 0-3 opcional (si no, los padres van a la izquierda).', max: 5, blank: { name: 'public.tabla', col: '', indexes: '' },
      cols: [{ key: 'name', label: 'esquema.tabla', max: 28 }, { key: 'col', label: 'Columna del lienzo (0-3, opcional)', type: 'number' }, { key: 'indexes', label: 'Índices (separados por comas, máx. 3)', max: 90 }] },
    { key: 'columns', title: 'Columnas', hint: 'Se muestran 8 por tabla (las que usan las FK siempre). El tipo SQL es la mitad del contenido.', max: 40, blank: { table: '', name: 'columna', type: 'text', pk: false, fk: false, uq: false, nn: false },
      cols: [{ key: 'table', label: 'Tabla', type: 'ref', ref: 'tables' }, { key: 'name', label: 'Columna', max: 22 }, { key: 'type', label: 'Tipo SQL (uuid, numeric(12,2)…)', max: 18 },
        { key: 'pk', label: 'PK', type: 'check' }, { key: 'fk', label: 'FK', type: 'check' }, { key: 'uq', label: 'UQ', type: 'check' }, { key: 'nn', label: 'NN', type: 'check' }] },
    { key: 'fks', title: 'Claves foráneas', hint: 'Máx. 6. Escribe el nombre exacto de la columna de origen y de la referenciada.', max: 6, blank: { from: '', col: '', to: '', tcol: 'id', action: 'RESTRICT' },
      cols: [{ key: 'from', label: 'Tabla origen', type: 'ref', ref: 'tables' }, { key: 'col', label: 'Columna origen', max: 22 }, { key: 'to', label: 'Tabla referenciada', type: 'ref', ref: 'tables' }, { key: 'tcol', label: 'Columna referenciada', max: 22 }, { key: 'action', label: 'ON DELETE', type: 'select', options: DB_ACTIONS }] },
  ],
};

const DB_SAMPLE = (() => {
  const col = (table, name, type, ...chips) => ({ table, name, type, ...Object.fromEntries(chips.map(c => [c, true])) });
  return {
    kind: 'db-schema', title: 'Esquema de comercio · public + facturacion', eyebrow: 'Esquema de base de datos · Diagram Design',
    desc: 'Esquema físico con cinco tablas, claves foráneas de columna a columna con su acción ON DELETE, un borrado en cascada de pedidos a líneas y el esquema facturacion agrupado.',
    tables: [
      { id: 'cli', name: 'public.clientes', col: 0, indexes: '' }, { id: 'ped', name: 'public.pedidos', col: 1, indexes: 'idx_pedidos_cliente_id, idx_pedidos_estado' },
      { id: 'lin', name: 'public.lineas_pedido', col: 1, indexes: '' }, { id: 'pro', name: 'public.productos', col: 2, indexes: 'uq_productos_sku' }, { id: 'fac', name: 'facturacion.facturas', col: 2, indexes: '' },
    ],
    columns: [
      col('cli', 'id', 'uuid', 'pk'), col('cli', 'email', 'text', 'uq', 'nn'), col('cli', 'creado_en', 'timestamptz', 'nn'),
      col('ped', 'id', 'uuid', 'pk'), col('ped', 'cliente_id', 'uuid', 'fk', 'nn'), col('ped', 'estado', 'text', 'nn'), col('ped', 'total', 'numeric(12,2)', 'nn'), col('ped', 'creado_en', 'timestamptz', 'nn'),
      col('pro', 'id', 'uuid', 'pk'), col('pro', 'sku', 'text', 'uq', 'nn'), col('pro', 'nombre', 'text', 'nn'), col('pro', 'precio', 'numeric(12,2)', 'nn'), col('pro', 'stock', 'integer', 'nn'), col('pro', 'activo', 'boolean', 'nn'), col('pro', 'creado_en', 'timestamptz', 'nn'),
      col('lin', 'id', 'uuid', 'pk'), col('lin', 'pedido_id', 'uuid', 'fk', 'nn'), col('lin', 'producto_id', 'uuid', 'fk', 'nn'), col('lin', 'cantidad', 'integer', 'nn'), col('lin', 'precio_unit', 'numeric(12,2)', 'nn'),
      col('fac', 'id', 'uuid', 'pk'), col('fac', 'pedido_id', 'uuid', 'fk', 'nn'), col('fac', 'emitida_en', 'timestamptz', 'nn'),
    ],
    fks: [
      { from: 'ped', col: 'cliente_id', to: 'cli', tcol: 'id', action: 'RESTRICT' }, { from: 'lin', col: 'pedido_id', to: 'ped', tcol: 'id', action: 'CASCADE' },
      { from: 'lin', col: 'producto_id', to: 'pro', tcol: 'id', action: 'RESTRICT' }, { from: 'fac', col: 'pedido_id', to: 'ped', tcol: 'id', action: 'RESTRICT' },
    ],
  };
})();

/* ------------------------------------------------------------------ venn (references/type-venn.md) */
const VENN_SCOPES = [['ab', 'Conjuntos 1 ∩ 2'], ['ac', 'Conjuntos 1 ∩ 3'], ['bc', 'Conjuntos 2 ∩ 3'], ['abc', 'Los tres (1 ∩ 2 ∩ 3)']];
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

function vennLayout(sets) {
  const rs = sets.map(s => s.r);
  if (sets.length === 2) {
    const d = snap4(0.64 * (rs[0] + rs[1]));
    return [[0, 0], [d, 0]];
  }
  const dBC = 0.52 * (rs[1] + rs[2]), dAB = 0.56 * (rs[0] + rs[1]), dAC = 0.56 * (rs[0] + rs[2]);
  const ax = (dAB * dAB - dAC * dAC + dBC * dBC) / (2 * dBC), ay = -Math.sqrt(Math.max(400, dAB * dAB - ax * ax));
  return [[ax, ay], [0, 0], [dBC, 0]];
}

export function renderVenn(model, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [], slug = slugify(model.title) || 'venn';
  const raw = (model.sets || []).slice(0, 3);
  if ((model.sets || []).length > 3) warnings.push('Más de 3 conjuntos: solo se dibujan 3 (con 4 o más usa una matriz).');
  const weights = raw.map(s => Number(s.weight)), proportional = raw.length > 1 && weights.every(w => Number.isFinite(w) && w > 0) && Math.max(...weights) > Math.min(...weights);
  const sets = raw.map((s, i) => ({ id: idOf(s, i, 's'), name: clip(s.name, 16), sub: clip(s.sub, 18).toUpperCase(), r: proportional ? Math.max(72, snap4(140 * Math.sqrt(weights[i] / Math.max(...weights)))) : 140 }));
  if (sets.length < 2) {
    const W = 960, H = 240, body = `        <text x="${W / 2}" y="${H / 2}" fill="${skin.muted}" font-size="11" font-family="${MONO}" text-anchor="middle" letter-spacing="0.08em">${esc('Añade 2 o 3 conjuntos para dibujar el diagrama')}</text>\n`;
    return finish(skin, model, 'venn', 'Diagrama de Venn', 'Diagrama de Venn vacío: faltan conjuntos.', W, H, body, ['Añade al menos 2 conjuntos.']);
  }
  const base = vennLayout(sets), minX = Math.min(...base.map((c, i) => c[0] - sets[i].r)), maxX = Math.max(...base.map((c, i) => c[0] + sets[i].r));
  const minY = Math.min(...base.map((c, i) => c[1] - sets[i].r)), maxY = Math.max(...base.map((c, i) => c[1] + sets[i].r));
  const W = 1000, H = ceil4(maxY - minY + 80), ox = 500 - (minX + maxX) / 2, oy = 40 - minY;
  const cs = base.map(c => [snap4(c[0] + ox), snap4(c[1] + oy)]);
  const letters = ['a', 'b', 'c'], idx = Object.fromEntries(letters.map((l, i) => [l, i]));
  const strokes = [skin.ink, skin.muted, skin.soft], fills = [skin.inkA(0.04), skin.mutedA(0.05), skin.softA(0.05)];
  const tint = (a, b, c) => { const ps = [a, b, c].filter(v => v !== undefined).map(i => cs[i]); return [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length]; };
  // regions: only scopes whose sets exist, one per scope
  const seen = new Set();
  const regions = (model.regions || []).slice(0, 4).map(g => ({ scope: pick(g.scope, VENN_SCOPES.map(v => v[0]), 'ab'), name: clip(g.name, 14), sub: clip(g.sub, 18), focal: !!g.focal })).filter(g => {
    const ok = [...g.scope].every(l => idx[l] < sets.length) && !seen.has(g.scope); if (!ok) warnings.push(`La región «${g.name || g.scope}» se omite (conjunto inexistente o repetida).`); seen.add(g.scope); return ok;
  });
  if (regions.filter(g => g.focal).length > 1) warnings.push('Más de 1 región focal: el acento pierde su significado.');
  if (sets.length === 2 && regions.some(g => g.scope !== 'ab')) warnings.push('Con 2 conjuntos solo existe la intersección 1 ∩ 2.');
  const focal = regions.find(g => g.focal);
  const cid = k => `${slug}-clip-${k}`, mid = `${slug}-mask`;
  let body = '        <defs>\n' + sets.map((s, i) => `          <clipPath id="${cid(letters[i])}"><circle cx="${cs[i][0]}" cy="${cs[i][1]}" r="${s.r}"/></clipPath>\n`).join('');
  if (sets.length === 3 && focal && focal.scope.length === 2) { const z = idx[letters.find(l => !focal.scope.includes(l))]; body += `          <mask id="${mid}"><rect width="${W}" height="${H}" fill="#ffffff"/><circle cx="${cs[z][0]}" cy="${cs[z][1]}" r="${sets[z].r}" fill="#000000"/></mask>\n`; }
  body += '        </defs>\n\n        <!-- Set circles (stroke + very-low-opacity tint; tints compound in overlaps) -->\n';
  sets.forEach((s, i) => { body += `        <circle cx="${cs[i][0]}" cy="${cs[i][1]}" r="${s.r}" fill="${fills[i]}" stroke="${strokes[i]}" stroke-width="1"/>\n`; });
  const solid = !!focal && !skin.dark && focal.scope.length === sets.length;
  if (focal) {
    const [a, b, c] = [...focal.scope].map(l => idx[l]), fill = solid ? skin.ink : skin.dark ? skin.accentA(0.14) : skin.accentA(0.1);
    body += `\n        <!-- Focal intersection (chained clips isolate the region) -->\n        <g clip-path="url(#${cid(letters[a])})">\n          <g clip-path="url(#${cid(letters[b])})">\n`;
    if (c !== undefined) body += `            <circle cx="${cs[c][0]}" cy="${cs[c][1]}" r="${sets[c].r}" fill="${fill}"/>\n`;
    else if (sets.length === 3) body += `            <circle cx="${cs[b][0]}" cy="${cs[b][1]}" r="${sets[b].r}" fill="${fill}" mask="url(#${mid})"/>\n`;
    else body += `            <circle cx="${cs[b][0]}" cy="${cs[b][1]}" r="${sets[b].r}" fill="${fill}"/>\n`;
    body += '          </g>\n        </g>\n';
  }
  // every label is searched on a 4px grid for a spot whose whole text box clears the strokes it must not touch
  const fit = (p0, w, h, inside, outside) => {
    const ok = (x, y) => [[-w / 2, -h / 2], [w / 2, -h / 2], [-w / 2, h / 2], [w / 2, h / 2], [0, -h / 2], [0, h / 2]].every(([dx, dy]) => inside.every(i => dist([x + dx, y + dy], cs[i]) <= sets[i].r - 6) && outside.every(i => dist([x + dx, y + dy], cs[i]) >= sets[i].r + 6));
    let best = null;
    for (let dy = -64; dy <= 64; dy += 4) for (let dx = -72; dx <= 72; dx += 4) { const x = p0[0] + dx, y = p0[1] + dy; if (ok(x, y)) { const d = Math.hypot(dx, dy); if (!best || d < best.d) best = { x, y, d }; } }
    return best ? [best.x, best.y] : null;
  };
  const textBox = (name, sub, size) => ({ w: Math.max(sansW(name, size), sub ? monoW(sub, 9, 0.12) : 0), h: sub ? size + 18 : size + 4 });
  body += '\n        <!-- Set labels: inside each exclusive lobe, never on a stroke -->\n';
  const centroid = tint(0, 1, sets.length === 3 ? 2 : undefined);
  sets.forEach((s, i) => {
    let u = [cs[i][0] - centroid[0], cs[i][1] - centroid[1]]; const n = Math.hypot(u[0], u[1]) || 1; u = [u[0] / n, u[1] / n];
    const k = sets.length === 2 ? (s.r + sets[1 - i].r - dist(cs[0], cs[1])) / 2 : 0.58 * s.r, box = textBox(s.name, s.sub, 14);
    const p0 = [cs[i][0] + u[0] * k, cs[i][1] + u[1] * k], others = [0, 1, 2].filter(j => j !== i && j < sets.length);
    let p = fit([p0[0], p0[1] + 8], box.w, box.h, [i], others);
    if (!p) { p = [p0[0], p0[1] + 8]; warnings.push(`El texto de «${s.name}» no cabe entero en su círculo: acórtalo.`); }
    body += `        <text x="${num(p[0])}" y="${num(p[1] - 2)}" fill="${skin.ink}" font-size="14" font-weight="600" font-family="${SANS}" text-anchor="middle">${esc(s.name)}</text>\n`;
    if (s.sub) body += `        <text x="${num(p[0])}" y="${num(p[1] + 14)}" fill="${skin.muted}" font-size="9" font-family="${MONO}" text-anchor="middle" letter-spacing="0.12em">${esc(s.sub)}</text>\n`;
  });
  if (regions.length) body += '\n        <!-- Intersection labels: inside their regions -->\n';
  for (const g of regions) {
    const ids = [...g.scope].map(l => idx[l]), outsideIds = [0, 1, 2].filter(j => j < sets.length && !ids.includes(j));
    let p0 = tint(...ids);
    if (outsideIds.length) { const z = outsideIds[0], away = [p0[0] - cs[z][0], p0[1] - cs[z][1]], n = Math.hypot(away[0], away[1]) || 1, push = Math.max(0, sets[z].r - n) + 34; p0 = [p0[0] + away[0] / n * push, p0[1] + away[1] / n * push]; }
    const isFocal = g === focal, box = textBox(g.name, g.sub, isFocal ? 14 : 12);
    let p = fit([p0[0], p0[1] + 4], box.w, box.h, ids, outsideIds);
    if (!p) { p = [p0[0], p0[1] + 4]; warnings.push(`El texto de «${g.name || g.scope}» no cabe entero en su región: acórtalo.`); }
    const nameColor = isFocal ? (solid ? '#ffffff' : skin.accent) : skin.ink, subColor = isFocal ? (solid ? 'rgba(245,245,245,0.75)' : skin.dark ? skin.muted : skin.accent) : skin.muted;
    body += `        <text x="${num(p[0])}" y="${num(p[1] - (g.sub ? 2 : -4))}" fill="${nameColor}" font-size="${isFocal ? 14 : 12}" font-weight="600" font-family="${SANS}" text-anchor="middle">${esc(g.name)}</text>\n`;
    if (g.sub) body += `        <text x="${num(p[0])}" y="${num(p[1] + (isFocal ? 14 : 12))}" fill="${subColor}" font-size="9" font-family="${MONO}" text-anchor="middle" letter-spacing="0.12em">${esc(isFocal ? g.sub.toUpperCase() : g.sub)}</text>\n`;
  }
  return finish(skin, model, 'venn', 'Diagrama de Venn', `Diagrama de Venn de ${sets.length} conjuntos: ${sets.map(s => s.name).join(', ')}.`, W, H, body, warnings);
}

const VENN_SPEC = {
  fields: [],
  lists: [
    { key: 'sets', title: 'Conjuntos', hint: '2 o 3 (con 4+ usa una matriz). «Peso» opcional en todos: radios proporcionales; vacío = iguales.', max: 3, blank: { name: 'Conjunto', sub: '', weight: '' },
      cols: [{ key: 'name', label: 'Nombre', max: 16 }, { key: 'sub', label: 'Detalle (máx. 18)', max: 18 }, { key: 'weight', label: 'Peso (opcional)', type: 'number' }] },
    { key: 'regions', title: 'Intersecciones', hint: 'Una sola, la «zona dulce», con acento. Los números siguen el orden de los conjuntos.', max: 4, blank: { scope: 'ab', name: 'Intersección', sub: '', focal: false },
      cols: [{ key: 'scope', label: 'Región', type: 'select', options: VENN_SCOPES }, { key: 'name', label: 'Nombre', max: 14 }, { key: 'sub', label: 'Detalle (máx. 18)', max: 18 }, { key: 'focal', label: 'Focal (acento)', short: 'Focal', type: 'check' }] },
  ],
};

const VENN_SAMPLE = {
  kind: 'venn', title: 'Buen diseño · Deseable × Factible × Viable', eyebrow: 'Venn · Diagram Design',
  desc: 'Diagrama de Venn: lo deseable, lo factible y lo viable se cruzan en lo que merece lanzarse; los cruces de dos son trampas.',
  sets: [{ id: 'a', name: 'Deseable', sub: 'Lo quiere la gente' }, { id: 'b', name: 'Factible', sub: 'Se puede construir' }, { id: 'c', name: 'Viable', sub: 'El negocio aguanta' }],
  regions: [
    { scope: 'ab', name: 'Humo', sub: 'sin modelo' }, { scope: 'ac', name: 'Quimera', sub: 'no se puede' }, { scope: 'bc', name: 'Herramienta', sub: 'nadie la pide' },
    { scope: 'abc', name: 'Lanzable', sub: 'La zona dulce', focal: true },
  ],
};

/* ------------------------------------------------------------------ 2:1 dimetric projection shared by exploded + axonometric plan (references/type-exploded.md) */
const SQ = Math.SQRT1_2;
const projector = (ox, oy) => (x, y, z) => [ox + x - y, oy + (x + y) / 2 - z];
/** The 11 stops of a rounded rectangle's outline, clockwise on screen from the left extreme (see walk()). */
function outlineStops({ x0, y0, x1, y1, r = 0 }) {
  const rr = Math.max(0, Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2)), k = rr * SQ;
  return [[x0 + rr - k, y1 - rr + k], [x0, y1 - rr], [x0, y0 + rr], [x0 + rr, y0], [x1 - rr, y0], [x1 - rr + k, y0 + rr - k], [x1, y0 + rr], [x1, y1 - rr], [x1 - rr + k, y1 - rr + k], [x1 - rr, y1], [x0 + rr, y1]];
}
const SEG_ARC = [true, false, true, false, true, true, false, true, true, false, true];     // segment i joins stop i to stop i+1
/** Path commands walking `steps` stops from stop `from` (dir +1 clockwise, -1 counter) at height z. Arcs are one ellipse: rx = r*sqrt2, ry = r/sqrt2. */
function walk(P, stops, r, from, steps, dir, z) {
  let d = '', i = from, cur = P(stops[i][0], stops[i][1], z);
  const rx = num(r * Math.SQRT2), ry = num(r * SQ);
  for (let n = 0; n < steps; n++) {
    const j = (i + dir + 11) % 11, seg = dir > 0 ? i : j, nxt = P(stops[j][0], stops[j][1], z);
    if (nxt[0] !== cur[0] || nxt[1] !== cur[1]) d += SEG_ARC[seg] && r > 0 ? ` A ${rx} ${ry} 0 0 ${dir > 0 ? 1 : 0} ${num(nxt[0])} ${num(nxt[1])}` : ` L ${num(nxt[0])} ${num(nxt[1])}`;
    cur = nxt; i = j;
  }
  return d;
}
const mv = (P, stops, i, z) => { const p = P(stops[i][0], stops[i][1], z); return `M ${num(p[0])} ${num(p[1])}`; };
const ln = (P, stops, i, z) => { const p = P(stops[i][0], stops[i][1], z); return ` L ${num(p[0])} ${num(p[1])}`; };

/** Face colours of the house shading: light from the top left, so the left face is lighter than the right (type-exploded.md § Faces and lines). */
function faceStyle(skin, focal) {
  const accent = focal;
  return {
    base: skin.dark ? skin.card : '#ffffff',
    top: accent ? skin.accentA(skin.dark ? 0.18 : 0.1) : skin.dark ? skin.inkA(0.1) : null,
    left: accent ? (skin.dark ? null : skin.accentA(0.2)) : skin.dark ? null : skin.inkA(0.07),
    right: accent ? (skin.dark ? lib.rgba(skin.paper, 0.45) : skin.accentA(0.32)) : skin.dark ? lib.rgba(skin.paper, 0.45) : skin.inkA(0.15),
    rim: accent ? skin.accentA(0.7) : skin.inkA(skin.dark ? 0.45 : 0.55),
    line: accent ? skin.accent : skin.ink,
  };
}

/** One rounded prism (r = 0 box, small r product corner, r = w/2 cylinder): base silhouette, three shaded faces, rim and outline. */
function prism(P, rect, z, t, skin, { focal = false, strokeW = 1.2, inset = 0, screen = false, extra = '' } = {}) {
  const r = Math.max(0, Math.min(rect.r || 0, (rect.x1 - rect.x0) / 2, (rect.y1 - rect.y0) / 2)), st = outlineStops({ ...rect, r }), top = z + t, f = faceStyle(skin, focal);
  const sil = `${mv(P, st, 0, top)}${walk(P, st, r, 0, 5, 1, top)}${ln(P, st, 5, z)}${walk(P, st, r, 5, 6, 1, z)} Z`;
  const face = (a, b, fill) => (fill ? `<path d="${a} ${ln(P, st, b[0], z)}${b[1]} Z" fill="${fill}"/>` : '');
  const leftTop = `${mv(P, st, 0, top)}${walk(P, st, r, 0, 3, -1, top)}`, rightTop = `${mv(P, st, 8, top)}${walk(P, st, r, 8, 3, -1, top)}`;
  let out = `<path data-role="silhouette" d="${sil}" fill="${f.base}"/>`;
  if (f.top) out += `<path d="${mv(P, st, 0, top)}${walk(P, st, r, 0, 11, 1, top)} Z" fill="${f.top}"/>`;
  out += face(leftTop, [8, walk(P, st, r, 8, 3, 1, z)], f.left) + face(rightTop, [5, walk(P, st, r, 5, 3, 1, z)], f.right);
  out += `<path d="${mv(P, st, 0, top)}${walk(P, st, r, 0, 6, -1, top)}" fill="none" stroke="${f.rim}" stroke-width="0.8"/>`;
  if (inset) {
    const ir = { x0: rect.x0 + inset, y0: rect.y0 + inset, x1: rect.x1 - inset, y1: rect.y1 - inset, r: Math.max(0, r - inset) };
    if (ir.x1 - ir.x0 >= 8 && ir.y1 - ir.y0 >= 8) { const is = outlineStops(ir); out += `<path d="${mv(P, is, 0, top)}${walk(P, is, ir.r, 0, 11, 1, top)} Z" fill="${screen ? (skin.dark ? skin.paper : skin.ink) : 'none'}" stroke="${screen ? 'none' : f.rim}" stroke-width="0.6"/>`; }
  }
  out += extra;
  out += `<path d="${sil}" fill="none" stroke="${f.line}" stroke-width="${strokeW}" stroke-linejoin="round"/>`;
  return { markup: out, sil, st };
}
const bboxOfPoints = pts => ({ x1: Math.min(...pts.map(p => p[0])), x2: Math.max(...pts.map(p => p[0])), y1: Math.min(...pts.map(p => p[1])), y2: Math.max(...pts.map(p => p[1])) });
const prismBox = (P, rect, z, t) => { const st = outlineStops({ ...rect, r: Math.min(rect.r || 0, (rect.x1 - rect.x0) / 2, (rect.y1 - rect.y0) / 2) }); return bboxOfPoints([...st.map(s => P(s[0], s[1], z)), ...st.map(s => P(s[0], s[1], z + t))]); };

/* ------------------------------------------------------------------ exploded axonometric (references/type-exploded.md) */
const EXP_SHAPES = [['soft', 'Esquinas suaves'], ['box', 'Caja (esquinas vivas)'], ['round', 'Cilindro']];
const EXP_DETAILS = [['none', 'Sin detalle'], ['inset', 'Rebaje en la cara superior'], ['screen', 'Pantalla oscura']];

export function renderExploded(model, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [], slug = slugify(model.title) || 'exploded';
  const raw = (model.parts || []).slice(0, 5);
  if ((model.parts || []).length > 5) warnings.push('Más de 5 piezas: solo se dibujan 5.');
  const parts = raw.map((p, i) => {
    const w = snap4(bounded(p.w, 40, 320, 200)), d = snap4(bounded(p.d, 40, 320, 200)), shape = pick(p.shape, EXP_SHAPES.map(s => s[0]), 'soft');
    return { id: idOf(p, i, 'p'), name: clip(p.name, 22) || `Pieza ${i + 1}`, sub: clip(p.sub, 30), level: Number.isFinite(Number(p.level)) && p.level !== '' ? Number(p.level) : i, w, d, t: snap4(bounded(p.t, 4, 48, 16)), r: shape === 'box' ? 0 : shape === 'round' ? Math.min(w, d) / 2 : 12, detail: pick(p.detail, EXP_DETAILS.map(s => s[0]), 'none'), focal: !!p.focal };
  });
  if (!parts.length) return finish(skin, model, 'exploded', 'Vista explosionada', 'Vista explosionada vacía: faltan piezas.', 960, 240, `        <text x="480" y="120" fill="${skin.muted}" font-size="11" font-family="${MONO}" text-anchor="middle" letter-spacing="0.08em">${esc('Añade de 2 a 5 piezas para dibujar la vista')}</text>\n`, ['Añade al menos una pieza.']);
  if (parts.filter(p => p.focal).length > 1) warnings.push('Más de 1 pieza focal: el acento pierde su significado.');
  const levelKeys = [...new Set(parts.map(p => p.level))].sort((a, b) => a - b);
  if (levelKeys.length > 5) warnings.push('Más de 5 niveles.');
  parts.forEach(p => { p.lv = levelKeys.indexOf(p.level); });
  // plan: parts that share a level sit one behind the other along y; the gap rule of the reference sets the vertical spacing
  const byLevel = levelKeys.map((_, l) => parts.filter(p => p.lv === l));
  byLevel.forEach(list => {
    const tmax = Math.max(...list.map(p => p.t)), gl = ceil4(tmax + 12), depth = list.reduce((s, p) => s + p.d, 0) + gl * (list.length - 1);
    let y = -depth / 2; list.forEach(p => { p.x0 = -p.w / 2; p.x1 = p.w / 2; p.y0 = y; p.y1 = y + p.d; y += p.d + gl; });
    list.tmax = tmax;
  });
  const topFace = Math.max(...parts.map(p => (p.w + p.d) / 2)), thick = Math.max(...parts.map(p => p.t));
  const k = Number(model.spread) === 0.75 ? 0.75 : 0.5;
  let gap = ceil4(Math.max(k * topFace, 3 * thick));
  const place = g => { let z = 0; byLevel.forEach(list => { list.forEach(p => { p.z = z; }); z += list.tmax + g; }); };
  const geometry = P => parts.map(p => ({ p, box: prismBox(P, { x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, r: p.r }, p.z, p.t), rx: P(p.x1 - p.r + p.r * SQ, p.y0 + p.r - p.r * SQ, p.z + p.t / 2) }));
  const P0 = projector(0, 0);
  let geo;
  for (let n = 0; n < 100; n++) {                                  // raise the gap in steps of 4 until labels are 36px apart and no leader crosses a part
    place(gap); geo = geometry(P0);
    const ys = geo.map(g => g.rx[1]).sort((a, b) => a - b), tight = ys.some((y, i) => i && y - ys[i - 1] < 36);
    const crossing = geo.some(g => geo.some(o => o !== g && o.box.x2 > g.rx[0] + 6 && o.box.y1 < g.rx[1] + 6 && o.box.y2 > g.rx[1] - 6));
    if (!tight && !crossing) break;
    gap += 4;
  }
  const all = bboxOfPoints(geo.flatMap(g => [[g.box.x1, g.box.y1], [g.box.x2, g.box.y2]]));
  const labelW = 240, total = all.x2 - all.x1 + 64 + labelW, ox = Math.round((1000 - total) / 2 - all.x1), oy = Math.round(40 - all.y1);
  const P = projector(ox, oy), colX = Math.round(all.x2 + ox + 64);
  const H = ceil4(all.y2 + oy + 72);
  const bottom = byLevel[0].slice().sort((a, b) => (b.w + b.d) - (a.w + a.d))[0], topPart = byLevel[byLevel.length - 1][0];
  const bst = outlineStops({ x0: bottom.x0, y0: bottom.y0, x1: bottom.x1, y1: bottom.y1, r: Math.min(bottom.r, bottom.w / 2, bottom.d / 2) });
  let body = `        <g data-exploded data-origin="${ox} ${oy}" data-gap="${gap}">\n`;
  if (byLevel.length > 1) {
    const yTop = P(topPart.x0, topPart.y1, topPart.z)[1];
    for (const i of [0, 5]) { const q = P(bst[i][0], bst[i][1], bottom.z + bottom.t); body += `        <line data-role="trace" x1="${num(q[0])}" y1="${num(q[1])}" x2="${num(q[0])}" y2="${num(Math.min(q[1], yTop))}" stroke="${skin.inkA(0.3)}" stroke-width="0.8" stroke-dasharray="4,3"/>\n`; }
  }
  const ordered = parts.slice().sort((a, b) => a.lv - b.lv || (a.x0 + a.y0) - (b.x0 + b.y0));
  for (const p of ordered) {
    const rect = { x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, r: p.r }, f = faceStyle(skin, p.focal);
    const g = prism(P, rect, p.z, p.t, skin, { focal: p.focal, inset: p.detail === 'none' ? 0 : 8, screen: p.detail === 'screen' });
    const e = P(g.st[5][0], g.st[5][1], p.z + p.t / 2), dot = p.focal ? skin.accent : skin.ink;
    body += `        <g data-part="${esc(p.id)}" data-name="${esc(p.name)}" data-rect="${p.x0} ${p.y0} ${p.x1} ${p.y1} ${num(Math.min(p.r, p.w / 2, p.d / 2))}" data-z="${p.z}" data-t="${p.t}" data-level="${p.lv}"${p.focal ? ' data-focal' : ''}>${g.markup}`;
    body += `<g data-role="label"><line data-role="leader" x1="${num(e[0] + 6)}" y1="${num(e[1])}" x2="${num(colX - 12)}" y2="${num(e[1])}" stroke="${p.focal ? skin.accentA(0.6) : skin.inkA(0.4)}" stroke-width="0.8"/><circle cx="${num(e[0])}" cy="${num(e[1])}" r="2" fill="${dot}"/><text data-role="name" x="${colX}" y="${num(e[1] - 1)}" fill="${skin.ink}" font-size="16" font-weight="600" font-family="${SANS}">${esc(p.name)}</text>${p.sub ? `<text x="${colX}" y="${num(e[1] + 15)}" fill="${p.focal ? skin.accent : skin.muted}" font-size="10" font-family="${MONO}" letter-spacing="0.08em">${esc(p.sub)}</text>` : ''}</g></g>\n`;
    void f;
  }
  body += '        </g>\n';
  const fp = parts.find(p => p.focal);
  if (fp || model.note) { const lx = Math.round(all.x1 + ox), label = fp ? 'PIEZA FOCAL' : 'NOTA'; body += `        <text x="${lx}" y="${H - 28}" fill="${skin.muted}" font-size="8" font-family="${MONO}" letter-spacing="0.18em">${label}</text>\n        <text x="${lx + ceil4(monoW(label, 8, 0.18)) + 24}" y="${H - 28}" fill="${skin.muted}" font-size="8.5" font-family="${SANS}" font-style="italic">${esc(clip(model.note, 110))}</text>\n`; }
  return finish(skin, model, 'exploded', 'Vista explosionada', `Vista axonométrica explosionada de ${parts.length} piezas: ${byLevel.map(l => l.map(p => p.name).join(' y ')).join(', ')}.`, 1000, H, body, warnings);
}

const EXPLODED_SPEC = {
  fields: [{ key: 'spread', label: 'Separación entre niveles', type: 'select', options: [['0.5', 'Estándar (k = 0,5)'], ['0.75', 'Amplia (k = 0,75)']] }, { key: 'note', label: 'Nota al pie (opcional)', max: 110 }],
  lists: [
    { key: 'parts', title: 'Piezas (de abajo arriba)', hint: 'Máx. 5 piezas y 5 niveles; 1 focal. Las piezas con el mismo «nivel» se separan juntas. Medidas en unidades (múltiplos de 4).', max: 5, blank: { name: 'Pieza', sub: '', level: 0, w: 200, d: 200, t: 16, shape: 'soft', detail: 'none', focal: false },
      cols: [{ key: 'name', label: 'Nombre', max: 22 }, { key: 'sub', label: 'Detalle técnico', max: 30 }, { key: 'level', label: 'Nivel (0 = base)', type: 'number' }, { key: 'w', label: 'Ancho', type: 'number' }, { key: 'd', label: 'Fondo', type: 'number' }, { key: 't', label: 'Grosor', type: 'number' },
        { key: 'shape', label: 'Forma', type: 'select', options: EXP_SHAPES }, { key: 'detail', label: 'Detalle', type: 'select', options: EXP_DETAILS }, { key: 'focal', label: 'Focal (acento)', short: 'Focal', type: 'check' }] },
  ],
};

const EXPLODED_SAMPLE = {
  kind: 'exploded', spread: '0.5', title: 'Teléfono · Qué hay bajo el cristal', eyebrow: 'Explosionado · Diagram Design',
  desc: 'Vista axonométrica explosionada de un teléfono: carcasa, batería y placa lógica en un nivel compartido, y la pantalla arriba; la placa lógica es la pieza focal.',
  note: 'La placa lógica concentra el procesador y las cámaras; el resto son piezas intercambiables.',
  parts: [
    { id: 'p1', name: 'Carcasa', sub: 'marco de aluminio', level: 0, w: 132, d: 252, t: 16, shape: 'soft', detail: 'inset' },
    { id: 'p2', name: 'Batería', sub: 'celda de iones de litio', level: 1, w: 100, d: 120, t: 8, shape: 'soft', detail: 'inset' },
    { id: 'p3', name: 'Placa lógica', sub: 'procesador, cámaras', level: 1, w: 100, d: 92, t: 4, shape: 'box', focal: true },
    { id: 'p4', name: 'Pantalla', sub: 'oled, cristal', level: 2, w: 132, d: 252, t: 8, shape: 'soft', detail: 'screen' },
  ],
};

/* ------------------------------------------------------------------ axonometric plan (references/type-axonometric-plan.md) */
const CELL = 60, WALL = 6, WALL_H = 22, PLATE_T = 6;
const AXO_KINDS = [['room', 'Sala (muros + mobiliario)'], ['building', 'Edificio (volumen con etiqueta en el tejado)'], ['road', 'Camino (marca plana)']];
const AXO_FURNITURE = [['none', 'Sin mobiliario'], ['desks', 'Escritorios'], ['table', 'Mesa grande'], ['counter', 'Barra / mostrador'], ['racks', 'Estanterías altas'], ['stations', 'Puestos / cajas']];
const AXO_DOORS = [['', 'Sin puerta'], ['bl', 'Puerta fondo izquierda'], ['br', 'Puerta fondo derecha'], ['fr', 'Puerta frente derecha'], ['fl', 'Puerta frente izquierda']];
const AXO_HEIGHTS = [['32', 'Bajo (32)'], ['48', 'Medio (48)'], ['72', 'Alto (72)']];

/** Furniture presets: boxes in plan units inside the room's interior `I`. Heights are to scale with each other. */
function furnish(kind, I) {
  const iw = I.x1 - I.x0, id = I.y1 - I.y0, out = [];
  if (kind === 'desks') {
    const cols = Math.max(1, Math.min(4, Math.floor((iw + 16) / 60))), rows = Math.max(1, Math.min(3, Math.floor((id * 0.55 + 32) / 56))), gw = cols * 44 + (cols - 1) * 16, sx = I.x0 + Math.floor((iw - gw) / 8) * 4;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) out.push({ x0: sx + i * 60, y0: I.y0 + 4 + j * 56, x1: sx + i * 60 + 44, y1: I.y0 + 4 + j * 56 + 24, h: 10, kind: 'furniture' });
  } else if (kind === 'table') {
    const w = snap4(bounded(iw * 0.62, 48, 120, 80)), d = snap4(bounded(id * 0.4, 28, 52, 36)), x0 = I.x0 + Math.floor((iw - w) / 8) * 4, y0 = I.y0 + 8;
    out.push({ x0, y0, x1: x0 + w, y1: y0 + d, h: 12, kind: 'furniture' });
  } else if (kind === 'counter') {
    const w = snap4(Math.max(40, iw * 0.82)), x0 = I.x0 + Math.floor((iw - w) / 8) * 4;
    out.push({ x0, y0: I.y0 + 2, x1: x0 + w, y1: I.y0 + 18, h: 14, kind: 'furniture' });
  } else if (kind === 'racks') {
    const w = snap4(Math.max(56, Math.min(iw - 8, 168))), rows = Math.max(1, Math.min(3, Math.floor((id + 20) / 58))), x0 = I.x0 + Math.floor((iw - w) / 8) * 4;
    for (let j = 0; j < rows; j++) out.push({ x0, y0: I.y0 + 2 + j * 44, x1: x0 + w, y1: I.y0 + 2 + j * 44 + 14, h: 52, kind: 'rack' });
  } else if (kind === 'stations') {
    const cols = Math.max(1, Math.min(4, Math.floor((iw + 16) / 44))), gw = cols * 28 + (cols - 1) * 16, sx = I.x0 + Math.floor((iw - gw) / 8) * 4;
    for (let j = 0; j < (id >= 100 ? 2 : 1); j++) for (let i = 0; i < cols; i++) out.push({ x0: sx + i * 44, y0: I.y0 + 4 + j * 44, x1: sx + i * 44 + 28, y1: I.y0 + 4 + j * 44 + 28, h: 12, kind: 'furniture' });
  }
  return out;
}

/** Walls of a plate of cols x rows cells: the plate perimeter plus every room side, merged into runs, with a 24-unit gap at each door. */
function planWalls(W, D, rooms) {
  const cols = W / CELL, rows = D / CELL;
  const hLine = Array.from({ length: rows + 1 }, () => new Set()), vLine = Array.from({ length: cols + 1 }, () => new Set()), hCuts = Array.from({ length: rows + 1 }, () => []), vCuts = Array.from({ length: cols + 1 }, () => []);
  for (let i = 0; i < cols; i++) { hLine[0].add(i); hLine[rows].add(i); }
  for (let j = 0; j < rows; j++) { vLine[0].add(j); vLine[cols].add(j); }
  for (const r of rooms) {
    for (let i = r.c; i < r.c + r.w; i++) { hLine[r.r].add(i); hLine[r.r + r.h].add(i); }
    for (let j = r.r; j < r.r + r.h; j++) { vLine[r.c].add(j); vLine[r.c + r.w].add(j); }
    const mid = (a, n) => (a + n / 2) * CELL;
    if (r.door === 'bl') vCuts[r.c].push([mid(r.r, r.h) - 12, mid(r.r, r.h) + 12]);
    if (r.door === 'fr') vCuts[r.c + r.w].push([mid(r.r, r.h) - 12, mid(r.r, r.h) + 12]);
    if (r.door === 'br') hCuts[r.r].push([mid(r.c, r.w) - 12, mid(r.c, r.w) + 12]);
    if (r.door === 'fl') hCuts[r.r + r.h].push([mid(r.c, r.w) - 12, mid(r.c, r.w) + 12]);
  }
  const runs = set => { const idx = [...set].sort((a, b) => a - b), out = []; idx.forEach(i => { const last = out[out.length - 1]; if (last && last[1] === i * CELL) last[1] = (i + 1) * CELL; else out.push([i * CELL, (i + 1) * CELL]); }); return out; };
  const cut = (list, cuts) => cuts.reduce((acc, [a, b]) => acc.flatMap(([x, y]) => (b <= x || a >= y ? [[x, y]] : [[x, Math.min(y, a)], [Math.max(x, b), y]])), list).filter(([x, y]) => y - x >= WALL);
  const hasH = (y, x) => hLine[y / CELL]?.has(Math.floor(x / CELL) - (x % CELL === 0 ? 1 : 0)) || hLine[y / CELL]?.has(x / CELL);
  const boxes = [];
  hLine.forEach((set, j) => {
    const y = j * CELL, y0 = j === 0 ? 0 : j === rows ? D - WALL : y - WALL / 2;
    cut(runs(set).map(([a, b]) => (j === 0 || j === rows ? [a, b] : [a === 0 ? WALL : a, b === W ? W - WALL : b])), hCuts[j]).forEach(([a, b]) => boxes.push({ x0: a, y0, x1: b, y1: y0 + WALL, h: WALL_H, kind: 'wall' }));
  });
  vLine.forEach((set, i) => {
    const x = i * CELL, x0 = i === 0 ? 0 : i === cols ? W - WALL : x - WALL / 2, edge = i === 0 || i === cols;
    cut(runs(set).map(([a, b]) => [a === 0 ? WALL : (!edge && hasH(a, x) ? a + WALL / 2 : a), b === D ? D - WALL : (!edge && hasH(b, x) ? b - WALL / 2 : b)]), vCuts[i]).forEach(([a, b]) => boxes.push({ x0, y0: a, x1: x0 + WALL, y1: b, h: WALL_H, kind: 'wall' }));
  });
  return boxes;
}

/** Flat tint / road polygon on the plate top face. */
const flat = (P, x0, y0, x1, y1, z, fill) => `<path d="M ${P(x0, y1, z).map(num).join(' ')} L ${P(x0, y0, z).map(num).join(' ')} L ${P(x1, y0, z).map(num).join(' ')} L ${P(x1, y1, z).map(num).join(' ')} Z" fill="${fill}"/>`;

export function renderAxonometricPlan(model, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [], slug = slugify(model.title) || 'axonometric-plan';
  const cols = Math.round(bounded(model.cols, 2, 8, 6)), rows = Math.round(bounded(model.rows, 2, 6, 4)), W = cols * CELL, D = rows * CELL, top = PLATE_T;
  const raw = (model.rooms || []).slice(0, 10);
  const items = [];
  raw.forEach((r, i) => {
    const kind = pick(r.kind, AXO_KINDS.map(k => k[0]), 'room'), c = Math.round(bounded(r.c, 0, cols - 1, 0)), rr = Math.round(bounded(r.r, 0, rows - 1, 0));
    const w = Math.round(bounded(r.w, 1, cols - c, 1)), h = Math.round(bounded(r.h, 1, rows - rr, 1));
    items.push({ id: idOf(r, i, 'r'), name: clip(r.name, 18), sub: clip(r.sub, 22), kind, c, r: rr, w, h, furniture: pick(r.furniture, AXO_FURNITURE.map(f => f[0]), 'none'), door: pick(r.door, AXO_DOORS.map(d => d[0]), ''), bh: Number(pick(String(r.height), AXO_HEIGHTS.map(x => x[0]), '48')), focal: !!r.focal });
  });
  const solids = [];                                                                // rooms and buildings may not share cells
  const kept = items.filter(it => {
    if (it.kind === 'road') return true;
    const clash = solids.some(o => it.c < o.c + o.w && it.c + it.w > o.c && it.r < o.r + o.h && it.r + it.h > o.r);
    if (clash) warnings.push(`«${it.name || it.id}» se omite: se solapa con otra sala o edificio.`); else solids.push(it);
    return !clash;
  });
  const tagged = kept.filter(it => it.kind !== 'road' && it.name);
  if (tagged.length > 8) { warnings.push('Más de 8 salas o edificios con etiqueta: solo se dibujan 8.'); const drop = new Set(tagged.slice(8)); kept.splice(0, kept.length, ...kept.filter(it => !drop.has(it))); }
  if (kept.filter(it => it.focal).length > 1) warnings.push('Más de 1 elemento focal: el acento pierde su significado.');
  const rooms = kept.filter(it => it.kind === 'room'), buildings = kept.filter(it => it.kind === 'building'), roads = kept.filter(it => it.kind === 'road');
  // geometry in plan units
  const boxes = planWalls(W, D, rooms);
  rooms.forEach(rm => {
    const I = { x0: rm.c * CELL + 12, y0: rm.r * CELL + 12, x1: (rm.c + rm.w) * CELL - 12, y1: (rm.r + rm.h) * CELL - 12 };
    rm.furn = furnish(rm.furniture, I).filter(f => f.x1 <= I.x1 + 4 && f.y1 <= I.y1 + 4);
    rm.I = I;
  });
  let furnCount = rooms.reduce((s, r) => s + r.furn.length, 0) + buildings.length + boxes.length;
  if (furnCount > 40) { warnings.push('Más de 40 cajas (muros + mobiliario + edificios): se recorta el mobiliario.'); for (const rm of rooms.slice().reverse()) while (furnCount > 40 && rm.furn.length) { rm.furn.pop(); furnCount -= 1; } }
  rooms.forEach(rm => rm.furn.forEach(f => boxes.push(f)));
  buildings.forEach(b => boxes.push({ x0: b.c * CELL + 8, y0: b.r * CELL + 8, x1: (b.c + b.w) * CELL - 8, y1: (b.r + b.h) * CELL - 8, h: b.bh, kind: 'building', ref: b }));
  // paint order: a box paints before another when it lies entirely behind it and their screen outlines overlap (topological, ties by x + y)
  const P0 = projector(0, 0);
  boxes.forEach(b => { b.bb = prismBox(P0, { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, r: 0 }, top, b.h); });
  const behind = (a, b) => (a.x1 <= b.x0 || a.y1 <= b.y0) && a.bb.x1 < b.bb.x2 && a.bb.x2 > b.bb.x1 && a.bb.y1 < b.bb.y2 && a.bb.y2 > b.bb.y1;
  const before = boxes.map(() => new Set());
  boxes.forEach((a, i) => boxes.forEach((b, j) => { if (i !== j && behind(a, b) && !behind(b, a)) before[j].add(i); }));
  const order = [], done = new Set();
  while (order.length < boxes.length) {
    const ready = boxes.map((_, i) => i).filter(i => !done.has(i) && [...before[i]].every(k => done.has(k)));
    const pool = ready.length ? ready : boxes.map((_, i) => i).filter(i => !done.has(i));            // a cycle falls back to x + y
    const next = pool.sort((i, j) => (boxes[i].x0 + boxes[i].y0 + boxes[i].x1 + boxes[i].y1) - (boxes[j].x0 + boxes[j].y0 + boxes[j].x1 + boxes[j].y1))[0];
    done.add(next); order.push(next);
  }
  // tags: rooms look for open floor (clear of furniture and earlier tags); buildings sit on their roof
  const tagW = it => Math.max(64, ceil4(Math.max(sansW(it.name, 12), it.sub ? monoW(it.sub, 8, 0.08) : 0) + 16));
  const tags = [], plateBB = prismBox(P0, { x0: 0, y0: 0, x1: W, y1: D, r: 0 }, 0, PLATE_T);
  const overlapArea = (a, b) => Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
  const furnitureBoxes = boxes.filter(b => b.kind !== 'wall');
  for (const rm of rooms.filter(r => r.name)) {
    const w = tagW(rm), best = { score: Infinity };
    for (let x = rm.c * CELL + 20; x <= (rm.c + rm.w) * CELL - 20; x += 6) for (let y = rm.r * CELL + 20; y <= (rm.r + rm.h) * CELL - 20; y += 6) {
      const c = P0(x, y, top), rect = { x1: c[0] - w / 2, x2: c[0] + w / 2, y1: c[1] - 16, y2: c[1] + 16 };
      const hit = furnitureBoxes.reduce((s, b) => s + overlapArea(rect, b.bb), 0) + tags.reduce((s, t) => s + overlapArea(rect, t.rect) * 4, 0);
      const mid = P0((rm.c + rm.w / 2) * CELL, (rm.r + rm.h / 2) * CELL, top), score = hit * 10 + Math.hypot(c[0] - mid[0], c[1] - mid[1]);
      if (score < best.score) Object.assign(best, { score, x, y, hit, c, rect });
    }
    if (best.hit > 0) warnings.push(`La etiqueta de «${rm.name}» no encuentra suelo libre: agranda la sala o quita mobiliario.`);
    if (best.rect) tags.push({ it: rm, w, at: [best.x, best.y, top], c: best.c, rect: best.rect });
  }
  for (const b of buildings.filter(x => x.name)) {
    const w = tagW(b), c = P0((b.c + b.w / 2) * CELL, (b.r + b.h / 2) * CELL, top + b.bh);
    tags.push({ it: b, w, at: [(b.c + b.w / 2) * CELL, (b.r + b.h / 2) * CELL, top + b.bh], c, rect: { x1: c[0] - w / 2, x2: c[0] + w / 2, y1: c[1] - 16, y2: c[1] + 16 } });
  }
  // frame: 1000 wide, plate and tags centred, 48px top margin
  const all = bboxOfPoints([[plateBB.x1, plateBB.y1], [plateBB.x2, plateBB.y2], ...boxes.flatMap(b => [[b.bb.x1, b.bb.y1], [b.bb.x2, b.bb.y2]]), ...tags.flatMap(t => [[t.rect.x1, t.rect.y1], [t.rect.x2, t.rect.y2]])]);
  const ox = Math.round(500 - (all.x1 + all.x2) / 2), oy = Math.round(48 - all.y1), P = projector(ox, oy), H = ceil4(all.y2 + oy + 72);
  const f = faceStyle(skin, false), fFocal = faceStyle(skin, true);
  let body = `        <g data-axo-plan data-origin="${ox} ${oy}">\n`;
  body += `        <g data-plate data-rect="0 0 ${W} ${D} 0" data-z="0" data-t="${PLATE_T}">${prism(P, { x0: 0, y0: 0, x1: W, y1: D, r: 0 }, 0, PLATE_T, skin).markup}</g>\n`;
  for (const rd of roads) {
    const x0 = rd.c * CELL, y0 = rd.r * CELL, x1 = (rd.c + rd.w) * CELL, y1 = (rd.r + rd.h) * CELL, alongX = rd.w >= rd.h;
    const a = alongX ? P(x0 + 8, (y0 + y1) / 2, top) : P((x0 + x1) / 2, y0 + 8, top), b = alongX ? P(x1 - 8, (y0 + y1) / 2, top) : P((x0 + x1) / 2, y1 - 8, top);
    body += `        <g data-road>${flat(P, x0, y0, x1, y1, top, skin.inkA(0.07))}<path d="M ${a.map(num).join(' ')} L ${b.map(num).join(' ')}" fill="none" stroke="${skin.inkA(0.25)}" stroke-width="0.8" stroke-dasharray="6,5"/></g>\n`;
  }
  for (const rm of rooms) body += `        <g data-room data-name="${esc(rm.name)}" data-rect="${rm.c * CELL} ${rm.r * CELL} ${(rm.c + rm.w) * CELL} ${(rm.r + rm.h) * CELL} 0"${rm.focal ? ' data-focal' : ''}>${rm.focal ? flat(P, rm.c * CELL + WALL / 2, rm.r * CELL + WALL / 2, (rm.c + rm.w) * CELL - WALL / 2, (rm.r + rm.h) * CELL - WALL / 2, top, skin.accentA(0.12)) : ''}</g>\n`;
  for (const i of order) {
    const b = boxes[i], focal = b.kind === 'building' && b.ref.focal, w = b.kind === 'wall' ? 1 : 0.8;
    let extra = '';
    if (b.kind === 'rack') {
      const z0 = top, lines = [];
      for (let z = 14; z < b.h; z += 14) { const p = P(b.x0, b.y1, z0 + z), q = P(b.x1, b.y1, z0 + z), s = P(b.x1, b.y0, z0 + z); lines.push(`<path d="M ${p.map(num).join(' ')} L ${q.map(num).join(' ')} L ${s.map(num).join(' ')}" fill="none" stroke="${f.rim}" stroke-width="0.6"/>`); }
      for (let x = b.x0 + 30; x < b.x1; x += 30) { const p = P(x, b.y1, z0), q = P(x, b.y1, z0 + b.h - 4); lines.push(`<line x1="${num(p[0])}" y1="${num(p[1])}" x2="${num(q[0])}" y2="${num(q[1])}" stroke="${f.rim}" stroke-width="0.6"/>`); }
      extra = lines.join('');
    }
    const inset = b.kind === 'furniture' && b.x1 - b.x0 >= 20 && b.y1 - b.y0 >= 20 ? 6 : b.kind === 'building' ? 8 : 0;
    const g = prism(P, { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, r: 0 }, top, b.h, skin, { focal, strokeW: w, inset, extra });
    body += `        <g data-box data-rect="${num(b.x0)} ${num(b.y0)} ${num(b.x1)} ${num(b.y1)} 0" data-z="${top}" data-h="${b.h}" data-kind="${b.kind}"${b.kind === 'building' ? ` data-name="${esc(b.ref.name)}"` : ''}${focal ? ' data-focal' : ''}>${g.markup}</g>\n`;
  }
  void fFocal;
  for (const t of tags) {
    const c = P(...t.at), focal = t.it.focal, sub = t.it.sub, backing = skin.dark ? skin.card : '#ffffff';
    body += `        <g data-role="tag" data-name="${esc(t.it.name)}" data-at="${num(t.at[0])} ${num(t.at[1])} ${num(t.at[2])}"><rect x="${num(c[0] - t.w / 2)}" y="${num(c[1] - 16)}" width="${t.w}" height="32" rx="2" fill="${backing}" stroke="${focal ? skin.accent : skin.inkA(0.12)}" stroke-width="0.8"/>`
      + `<text data-role="name" x="${num(c[0])}" y="${num(c[1] + (sub ? 0 : 4))}" text-anchor="middle" fill="${focal ? skin.accent : skin.ink}" font-size="12" font-weight="600" font-family="${SANS}">${esc(t.it.name)}</text>`
      + (sub ? `<text x="${num(c[0])}" y="${num(c[1] + 11)}" text-anchor="middle" fill="${focal ? skin.accent : skin.muted}" font-size="8" font-family="${MONO}" letter-spacing="0.08em">${esc(sub)}</text>` : '') + '</g>\n';
  }
  body += '        </g>\n';
  const fk = kept.find(it => it.focal);
  if (fk || model.note) { const lx = Math.round(plateBB.x1 + ox), label = fk ? (fk.kind === 'building' ? 'EDIFICIO FOCAL' : 'SALA FOCAL') : 'NOTA'; body += `        <text x="${lx}" y="${H - 28}" fill="${skin.muted}" font-size="8" font-family="${MONO}" letter-spacing="0.18em">${label}</text>\n        <text x="${lx + ceil4(monoW(label, 8, 0.18)) + 24}" y="${H - 28}" fill="${skin.muted}" font-size="8.5" font-family="${SANS}" font-style="italic">${esc(clip(model.note, 120))}</text>\n`; }
  void slug;
  return finish(skin, model, 'axonometric-plan', 'Plano axonométrico', `Plano axonométrico de ${tagged.length} ${plural(tagged.length, 'espacio', 'espacios')}: ${tagged.map(t => t.name).join(', ') || 'sin etiquetas'}.`, 1000, H, body, warnings);
}

const AXO_SPEC = {
  fields: [{ key: 'cols', label: 'Columnas del plano (2-8)', type: 'number' }, { key: 'rows', label: 'Filas del plano (2-6)', type: 'number' }, { key: 'note', label: 'Nota al pie (opcional)', max: 120 }],
  lists: [
    { key: 'rooms', title: 'Salas, edificios y caminos', hint: 'Sobre una cuadrícula de celdas (col. y fila desde 0, empezando por el fondo). Máx. 8 con etiqueta y 40 cajas; 1 focal. Los muros se generan solos.', max: 10,
      blank: { name: 'Sala', sub: '', kind: 'room', c: 0, r: 0, w: 2, h: 2, furniture: 'none', door: '', height: '48', focal: false },
      cols: [{ key: 'name', label: 'Nombre (1-2 palabras)', max: 18 }, { key: 'sub', label: 'Detalle', max: 22 }, { key: 'kind', label: 'Tipo', type: 'select', options: AXO_KINDS },
        { key: 'c', label: 'Columna', type: 'number' }, { key: 'r', label: 'Fila', type: 'number' }, { key: 'w', label: 'Ancho (celdas)', type: 'number' }, { key: 'h', label: 'Fondo (celdas)', type: 'number' },
        { key: 'furniture', label: 'Mobiliario', type: 'select', options: AXO_FURNITURE }, { key: 'door', label: 'Puerta', type: 'select', options: AXO_DOORS }, { key: 'height', label: 'Altura (edificio)', type: 'select', options: AXO_HEIGHTS },
        { key: 'focal', label: 'Focal (acento)', short: 'Focal', type: 'check' }] },
  ],
};

const AXO_SAMPLE = {
  kind: 'axonometric-plan', cols: 6, rows: 4, title: 'Oficina planta 3 · Dónde se sienta el equipo', eyebrow: 'Plano axonométrico · Diagram Design',
  desc: 'Plano axonométrico de una planta de oficina con zona de escritorios, sala de reuniones, cocina, recepción y cabina; la sala de reuniones es el espacio focal.',
  note: 'Muros a la altura de un escritorio; la sala de reuniones es la que se discute.',
  rooms: [
    { id: 'r1', name: 'Zona abierta', sub: '24 puestos', kind: 'room', c: 0, r: 0, w: 3, h: 2, furniture: 'desks', door: 'fl' },
    { id: 'r2', name: 'Sala de reuniones', sub: '12 asientos', kind: 'room', c: 3, r: 0, w: 3, h: 2, furniture: 'table', door: 'fl', focal: true },
    { id: 'r3', name: 'Recepción', sub: 'mostrador', kind: 'room', c: 0, r: 2, w: 2, h: 2, furniture: 'counter', door: 'fr' },
    { id: 'r4', name: 'Cocina', sub: 'café, taquillas', kind: 'room', c: 2, r: 2, w: 3, h: 2, furniture: 'stations', door: 'bl' },
    { id: 'r5', name: 'Cabina', sub: '1 persona', kind: 'room', c: 5, r: 2, w: 1, h: 2, furniture: 'none', door: 'bl' },
  ],
};

export const KINDS_DATA = {
  'er': { label: 'Entidad-relación', render: renderEr, sample: ER_SAMPLE, spec: ER_SPEC },
  'db-schema': { label: 'Esquema de base de datos', render: renderDbSchema, sample: DB_SAMPLE, spec: DB_SPEC },
  'uml-class': { label: 'Clases UML', render: renderUmlClass, sample: UML_SAMPLE, spec: UML_SPEC },
  'venn': { label: 'Diagrama de Venn', render: renderVenn, sample: VENN_SAMPLE, spec: VENN_SPEC },
  'exploded': { label: 'Vista explosionada', render: renderExploded, sample: EXPLODED_SAMPLE, spec: EXPLODED_SPEC },
  'axonometric-plan': { label: 'Plano axonométrico', render: renderAxonometricPlan, sample: AXO_SAMPLE, spec: AXO_SPEC },
};
