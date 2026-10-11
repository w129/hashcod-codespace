// Extra diagram kinds (Graph-family family) for the no-AI builder. See diagram-kinds.js for the contract.
// Kinds: architecture-delta, it-state, high-level, dependency, dp-integration, data-flow, process, state, loop.
// Every renderer reproduces the shipped example of the skill (assets/diagram-design/assets/example-<id>.html) from a plain data model,
// follows references/type-<id>.md and the budgets of references/layout-budget.md, never throws on partial models and escapes all text.
import { lib } from './diagram-builder.js';

const { esc, num, ceil4, SKINS, SANS, MONO, sansW, monoW, svgShell, slugify, legendStrip, roundedPath, routeGraph } = lib;

/* ------------------------------------------------------------------ small shared helpers */
const clip = (value, max) => String(value ?? '').slice(0, max);
const arr = value => (Array.isArray(value) ? value : []);
const hexOk = value => /^#[0-9a-fA-F]{6}$/.test(String(value || ''));
const lighten = hex => { const n = parseInt(hex.slice(1), 16), mix = c => Math.round(c + (255 - c) * 0.15); return `#${[n >> 16, (n >> 8) & 255, n & 255].map(c => mix(c).toString(16).padStart(2, '0')).join('')}`; };
const skinOf = name => SKINS[name] || SKINS.light;
const t = (x, y, text, { size = 12, fill, font = SANS, weight, anchor, ls, opacity, transform } = {}) =>
  `<text x="${num(x)}" y="${num(y)}" fill="${fill}" font-size="${size}" font-family="${font}"${weight ? ` font-weight="${weight}"` : ''}${anchor ? ` text-anchor="${anchor}"` : ''}${ls ? ` letter-spacing="${ls}"` : ''}${opacity ? ` opacity="${opacity}"` : ''}${transform ? ` transform="${transform}"` : ''}>${esc(text)}</text>`;
const mono = (x, y, text, fill, size = 8, anchor, ls) => t(x, y, text, { size, fill, font: MONO, anchor, ls });
const dotGrid = (skin, slug, w, h, step = 22) => `        <pattern id="${slug}-dots" width="${step}" height="${step}" patternUnits="userSpaceOnUse"><circle cx="${step / 2}" cy="${step / 2}" r="0.8" fill="${skin.inkA(0.1)}"/></pattern>\n        <rect width="${w}" height="${h}" fill="url(#${slug}-dots)" opacity="0.55"/>\n`;
const extraMarkers = (skin, extra) => `        <defs>${extra.map(([id, color, small]) => (small
  ? `<marker id="${id}" markerWidth="6" markerHeight="5" refX="5" refY="2.5" orient="auto"><polygon points="0 0, 6 2.5, 0 5" fill="${color}"/></marker>`
  : `<marker id="${id}" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="${color}"/></marker>`)).join('')}</defs>\n`;

const inflate = (r, d) => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const segHits = (p, q, r) => Math.max(p[0], q[0]) > r.x && Math.min(p[0], q[0]) < r.x + r.w && Math.max(p[1], q[1]) > r.y && Math.min(p[1], q[1]) < r.y + r.h;
const polyHits = (pts, r) => pts.some((p, i) => i > 0 && segHits(pts[i - 1], p, r));
const polyLen = pts => pts.reduce((s, p, i) => (i ? s + Math.abs(p[0] - pts[i - 1][0]) + Math.abs(p[1] - pts[i - 1][1]) : 0), 0);
const dedupePts = pts => pts.filter((p, i) => !i || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);

/** One accessible svg for every kind. */
function shell(skin, model, fallbackTitle, fallbackDesc, width, height, body, extra = {}) {
  const slug = slugify(model.title || fallbackTitle);
  return svgShell({ width, height, skin, slug, title: model.title || fallbackTitle, desc: model.desc || fallbackDesc, body, open: extra.open });
}

/**
 * Mask + mono label placement along routed polylines. A label is a 12px paper plate sitting 8px off the stroke on a clear stretch:
 * never over a box, another label or another connector (the skill's verify-geometry.py rejects masks clipped by later nodes).
 * edges: [{pts, label, color}]; boxes: rects to avoid; returns {markup[], missed[]}.
 */
function placeLabels(skin, edges, boxes, { size = 8, h = 12, ls = '0.06em', gap = 8, pad = 12, mask = skin.paper, avoid = [], rx = 2, weight } = {}) {
  const obstacles = boxes.map(b => inflate(b, 2)), placed = avoid.slice(), out = [], missed = [];
  const lines = e => e.pts.slice(1).map((p, i) => [e.pts[i], p]);
  for (const e of [...edges].sort((p, q) => polyLen(q.pts) - polyLen(p.pts))) {
    if (!e.label) continue;
    const text = e.label, w = ceil4(monoW(text, size, 0.06) + pad), others = edges.filter(f => f !== e).flatMap(lines), own = lines(e), cands = [];
    e.pts.slice(1).forEach((q, i) => {
      const p = e.pts[i], horiz = p[1] === q[1], len = Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]);
      if (horiz && len >= Math.min(w + 24, 40)) for (const f of [0.5, 0.35, 0.65, 0.25, 0.75]) { const cx = p[0] + (q[0] - p[0]) * f; cands.push({ rect: { x: cx - w / 2, y: p[1] - gap - h, w, h }, cx, y: p[1] - gap - h + (h + size) / 2 - 1 }); cands.push({ rect: { x: cx - w / 2, y: p[1] + gap, w, h }, cx, y: p[1] + gap + (h + size) / 2 - 1 }); }
      if (!horiz && len >= 8) for (const f of [0.5, 0.35, 0.65, 0.25, 0.75]) { const cy = p[1] + (q[1] - p[1]) * f; cands.push({ rect: { x: p[0] + gap, y: cy - h / 2, w, h }, cx: p[0] + gap + w / 2, y: cy - h / 2 + (h + size) / 2 - 1 }); cands.push({ rect: { x: p[0] - gap - w, y: cy - h / 2, w, h }, cx: p[0] - gap - w / 2, y: cy - h / 2 + (h + size) / 2 - 1 }); }
    });
    const clear = c => !obstacles.some(r => overlaps(c.rect, r)) && !placed.some(r => overlaps(inflate(c.rect, 2), r)) && ![...others, ...own].some(([a, b]) => segHits(a, b, inflate(c.rect, 2)));
    const pick = cands.find(clear);
    if (!pick) { missed.push(e); continue; }
    placed.push(pick.rect);
    out.push(`        <rect x="${num(pick.rect.x)}" y="${num(pick.rect.y)}" width="${w}" height="${h}" rx="${rx}" fill="${mask}"/>\n        ${weight ? mono(pick.cx, pick.y, text, e.color, size, 'middle', ls).replace('font-family', `font-weight="${weight}" font-family`) : mono(pick.cx, pick.y, text, e.color, size, 'middle', ls)}`);
  }
  return { markup: out, missed };
}

/** Draws routed edges (paths before nodes). style: {color, marker, w, dash}. */
function drawEdges(edges) {
  return edges.map(e => {
    const d = roundedPath(e.pts, e.hops || []);
    return `        <path d="${d}" fill="none" stroke="${e.color}" stroke-width="${e.w}"${e.dash ? ` stroke-dasharray="${e.dash}"` : ''} marker-end="url(#${e.marker})"/>`;
  }).join('\n');
}

/** Routes edges between laid-out boxes with the shared router. nodes: [{id,x,y,w,h}], edges: [{id,from,to,...style}]. */
function route(nodes, edges) {
  const m = { nodes: nodes.map(n => ({ shape: 'box', ...n })), edges: edges.map((e, i) => ({ id: e.id ?? `e${i + 1}`, style: 'default', dashed: false, label: '', ...e })) };
  const routed = routeGraph(m);
  return routed.map((r, i) => ({ ...edges[i], pts: r.pts, hops: r.hops, transit: r.transit }));
}

const NODE_FILL = skin => (skin.dark ? skin.inkA(0.06) : '#ffffff');
const WARN_NODES = (list, max, what, warnings) => { if (list.length > max) warnings.push(`Más de ${max} ${what} (${list.length}): se dibujan solo los primeros ${max}.`); return list.slice(0, max); };
const finish = (width, height, warnings, svg, model) => ({ width, height, warnings, svg, model });

/** Node box pattern of style-guide.md (paper mask + tinted body + tag chip + name + sub). */
function box(skin, { x, y, w, h, fill, stroke, sw = 1, dash, rx = 6, tag, tagStroke, tagText, name, nameFill, sub, sub2, subFill, align = 'middle', badge }) {
  const dashAttr = dash ? ` stroke-dasharray="${dash}"` : '';
  let out = `        <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${skin.paper}"/>\n        <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dashAttr}/>\n`;
  const cx = align === 'middle' ? x + w / 2 : x + 12;
  if (tag) {
    const tw = Math.max(24, ceil4(monoW(tag, 7, 0.08) + 8));
    out += `        <rect x="${x + 8}" y="${y + 8}" width="${tw}" height="12" rx="2" fill="transparent" stroke="${tagStroke}" stroke-width="0.8"/>\n        ${mono(x + 8 + tw / 2, y + 17, tag, tagText, 7, 'middle', '0.08em')}\n`;
  }
  if (badge) out += `        <rect x="${x + w - 8 - badge.w}" y="${y + 8}" width="${badge.w}" height="12" rx="2" fill="transparent" stroke="${badge.stroke}" stroke-width="0.8"/>\n        ${mono(x + w - 8 - badge.w / 2, y + 17, badge.text, badge.fill, 7, 'middle', '0.08em')}\n`;
  const nameY = sub ? y + h / 2 + (sub2 ? 0 : 4) : y + h / 2 + (tag ? 12 : 4);
  out += `        ${t(cx, nameY, name, { size: 12, fill: nameFill || skin.ink, weight: 600, anchor: align })}\n`;
  if (sub) out += `        ${mono(cx, nameY + 16, sub, subFill || skin.muted, 9, align)}\n`;
  if (sub2) out += `        ${mono(cx, nameY + 30, sub2, skin.muted, 9, align)}\n`;
  return out;
}


/* stroked 24x24 icons (Tabler, MIT) from references/primitive-icons.md; inlined as groups so the skill's geometry checks still read the file */
const ICONS = {
  laptop: "<path d=\"M3 19l18 0\"/> <path d=\"M5 7a1 1 0 0 1 1 -1h12a1 1 0 0 1 1 1v8a1 1 0 0 1 -1 1h-12a1 1 0 0 1 -1 -1l0 -8\"/>",
  desktop: "<path d=\"M3 5a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1v-10\"/> <path d=\"M7 20h10\"/> <path d=\"M9 16v4\"/> <path d=\"M15 16v4\"/>",
  server: "<path d=\"M3 7a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v2a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3\"/> <path d=\"M3 15a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v2a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3l0 -2\"/> <path d=\"M7 8l0 .01\"/> <path d=\"M7 16l0 .01\"/>",
  user: "<path d=\"M8 7a4 4 0 1 0 8 0a4 4 0 0 0 -8 0\"/> <path d=\"M6 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2\"/>",
  users: "<path d=\"M5 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0\"/> <path d=\"M3 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2\"/> <path d=\"M16 3.13a4 4 0 0 1 0 7.75\"/> <path d=\"M21 21v-2a4 4 0 0 0 -3 -3.85\"/>",
  admin: "<path d=\"M6 21v-2a4 4 0 0 1 4 -4h2\"/> <path d=\"M22 16c0 4 -2.5 6 -3.5 6s-3.5 -2 -3.5 -6c1 0 2.5 -.5 3.5 -1.5c1 1 2.5 1.5 3.5 1.5\"/> <path d=\"M8 7a4 4 0 1 0 8 0a4 4 0 0 0 -8 0\"/>",
  cloud: "<path d=\"M6.657 18c-2.572 0 -4.657 -2.007 -4.657 -4.483c0 -2.475 2.085 -4.482 4.657 -4.482c.393 -1.762 1.794 -3.2 3.675 -3.773c1.88 -.572 3.956 -.193 5.444 1c1.488 1.19 2.162 3.007 1.77 4.769h.99c1.913 0 3.464 1.56 3.464 3.486c0 1.927 -1.551 3.487 -3.465 3.487h-11.878\"/>",
  internet: "<path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0\"/> <path d=\"M3.6 9h16.8\"/> <path d=\"M3.6 15h16.8\"/> <path d=\"M11.5 3a17 17 0 0 0 0 18\"/> <path d=\"M12.5 3a17 17 0 0 1 0 18\"/>",
  database: "<path d=\"M4 6a8 3 0 1 0 16 0a8 3 0 1 0 -16 0\"/> <path d=\"M4 6v6a8 3 0 0 0 16 0v-6\"/> <path d=\"M4 12v6a8 3 0 0 0 16 0v-6\"/>",
  file: "<path d=\"M14 3v4a1 1 0 0 0 1 1h4\"/> <path d=\"M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2\"/>",
  log: "<path d=\"M14 3v4a1 1 0 0 0 1 1h4\"/> <path d=\"M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2\"/> <path d=\"M9 9l1 0\"/> <path d=\"M9 13l6 0\"/> <path d=\"M9 17l6 0\"/>",
  queue: "<path d=\"M12 4l-8 4l8 4l8 -4l-8 -4\"/> <path d=\"M4 12l8 4l8 -4\"/> <path d=\"M4 16l8 4l8 -4\"/>",
  cache: "<path d=\"M13 3l0 7l6 0l-8 11l0 -7l-6 0l8 -11\"/>",
  bucket: "<path d=\"M4 7a8 4 0 1 0 16 0a8 4 0 1 0 -16 0\"/> <path d=\"M4 7c0 .664 .088 1.324 .263 1.965l2.737 10.035c.5 1.5 2.239 2 5 2s4.5 -.5 5 -2c.333 -1 1.246 -4.345 2.737 -10.035a7.45 7.45 0 0 0 .263 -1.965\"/>",
  backup: "<path d=\"M6 4h10l4 4v10a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2\"/> <path d=\"M10 14a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\"/> <path d=\"M14 4l0 4l-6 0l0 -4\"/>",
  search: "<path d=\"M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0\"/> <path d=\"M21 21l-6 -6\"/>",
  api: "<path d=\"M7 4a2 2 0 0 0 -2 2v3a2 3 0 0 1 -2 3a2 3 0 0 1 2 3v3a2 2 0 0 0 2 2\"/> <path d=\"M17 4a2 2 0 0 1 2 2v3a2 3 0 0 0 2 3a2 3 0 0 0 -2 3v3a2 2 0 0 1 -2 2\"/>",
  gateway: "<path d=\"M13 12v.01\"/> <path d=\"M3 21h18\"/> <path d=\"M5 21v-16a2 2 0 0 1 2 -2h6m4 10.5v7.5\"/> <path d=\"M21 7h-7m3 -3l-3 3l3 3\"/>",
  lock: "<path d=\"M5 13a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-6\"/> <path d=\"M11 16a1 1 0 1 0 2 0a1 1 0 0 0 -2 0\"/> <path d=\"M8 11v-4a4 4 0 1 1 8 0v4\"/>",
  key: "<path d=\"M16.555 3.843l3.602 3.602a2.877 2.877 0 0 1 0 4.069l-2.643 2.643a2.877 2.877 0 0 1 -4.069 0l-.301 -.301l-6.558 6.558a2 2 0 0 1 -1.239 .578l-.175 .008h-1.172a1 1 0 0 1 -.993 -.883l-.007 -.117v-1.172a2 2 0 0 1 .467 -1.284l.119 -.13l.414 -.414h2v-2h2v-2l2.144 -2.144l-.301 -.301a2.877 2.877 0 0 1 0 -4.069l2.643 -2.643a2.877 2.877 0 0 1 4.069 0\"/> <path d=\"M15 9h.01\"/>",
  monitoring: "<path d=\"M4 19l16 0\"/> <path d=\"M4 15l4 -6l4 2l4 -5l4 4\"/>",
  terminal: "<path d=\"M5 7l5 5l-5 5\"/> <path d=\"M12 19l7 0\"/>",
  pipeline: "<path d=\"M5 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\"/> <path d=\"M5 6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\"/> <path d=\"M15 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\"/> <path d=\"M7 8l0 8\"/> <path d=\"M7 8a4 4 0 0 0 4 4h4\"/>",
  firewall: "<path d=\"M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12\"/> <path d=\"M4 8h16\"/> <path d=\"M20 12h-16\"/> <path d=\"M4 16h16\"/> <path d=\"M9 4v4\"/> <path d=\"M14 8v4\"/> <path d=\"M8 12v4\"/> <path d=\"M16 12v4\"/> <path d=\"M11 16v4\"/>",
  container: "<path d=\"M12 3l8 4.5l0 9l-8 4.5l-8 -4.5l0 -9l8 -4.5\"/> <path d=\"M12 12l8 -4.5\"/> <path d=\"M12 12l0 9\"/> <path d=\"M12 12l-8 -4.5\"/> <path d=\"M16 5.25l-8 4.5\"/>",
  cdn: "<path d=\"M19.5 7a9 9 0 0 0 -7.5 -4a8.991 8.991 0 0 0 -7.484 4\"/> <path d=\"M11.5 3a16.989 16.989 0 0 0 -1.826 4\"/> <path d=\"M12.5 3a16.989 16.989 0 0 1 1.828 4\"/> <path d=\"M19.5 17a9 9 0 0 1 -7.5 4a8.991 8.991 0 0 1 -7.484 -4\"/> <path d=\"M11.5 21a16.989 16.989 0 0 1 -1.826 -4\"/> <path d=\"M12.5 21a16.989 16.989 0 0 0 1.828 -4\"/> <path d=\"M2 10l1 4l1.5 -4l1.5 4l1 -4\"/> <path d=\"M17 10l1 4l1.5 -4l1.5 4l1 -4\"/> <path d=\"M9.5 10l1 4l1.5 -4l1.5 4l1 -4\"/>",
  robot: "<path d=\"M6 6a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v4a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2l0 -4\"/> <path d=\"M12 2v2\"/> <path d=\"M9 12v9\"/> <path d=\"M15 12v9\"/> <path d=\"M5 16l4 -2\"/> <path d=\"M15 14l4 2\"/> <path d=\"M9 18h6\"/> <path d=\"M10 8v.01\"/> <path d=\"M14 8v.01\"/>",
  phone: "<path d=\"M6 5a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2v-14\"/> <path d=\"M11 4h2\"/> <path d=\"M12 17v.01\"/>",
  sync: "<path d=\"M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4\"/> <path d=\"M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4\"/>",
};
const ICON_OPTIONS = [['', 'Sin icono'], ['laptop', 'Portátil'], ['desktop', 'Escritorio'], ['server', 'Servidor'], ['user', 'Persona'], ['users', 'Equipo'], ['admin', 'Admin'], ['cloud', 'Nube'], ['internet', 'Internet'], ['database', 'Base de datos'], ['file', 'Archivo'], ['log', 'Registro'], ['queue', 'Cola'], ['cache', 'Caché'], ['bucket', 'Almacén de objetos'], ['backup', 'Respaldo'], ['search', 'Búsqueda'], ['api', 'API'], ['gateway', 'Pasarela'], ['lock', 'Candado'], ['key', 'Llave'], ['monitoring', 'Monitoreo'], ['terminal', 'Terminal'], ['pipeline', 'Pipeline'], ['firewall', 'Firewall'], ['container', 'Contenedor'], ['cdn', 'CDN'], ['robot', 'Bot'], ['phone', 'Móvil'], ['sync', 'Sincronización']];
const icon = (name, x, y, color, size = 24) => (ICONS[name] ? `<g transform="translate(${num(x)} ${num(y)})${size === 24 ? '' : ` scale(${size / 24})`}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</g>` : '');

/**
 * Normalizes the flat lists of a model before rendering: items must be objects, ids become unique strings (first wins) and ref columns become strings,
 * so a hand-edited or partial model can never make a lookup throw. cfg: { listKey: { id: 'prefix' | null, refs: ['col', ...] } }.
 */
function prep(input, cfg) {
  const out = { ...input }; let dup = false;
  for (const [key, c] of Object.entries(cfg)) {
    const seen = new Set();
    out[key] = arr(input[key]).filter(x => x && typeof x === 'object' && !Array.isArray(x)).map((x, i) => {
      const item = { ...x };
      if (c.id) item.id = (typeof x.id === 'string' || typeof x.id === 'number') && String(x.id).trim() ? String(x.id).trim() : `${c.id}${i + 1}`;
      for (const r of c.refs || []) if (item[r] !== undefined && item[r] !== null) item[r] = typeof item[r] === 'object' ? '' : String(item[r]);
      return item;
    }).filter(x => { if (!c.id) return true; if (seen.has(x.id)) { dup = true; return false; } seen.add(x.id); return true; });
  }
  return { model: out, dup };
}
const DUP_WARNING = 'Hay elementos con el mismo ID: solo se conserva el primero.';

export const KINDS_GRAPHS = {};

/* ================================================================== loop (references/type-loop.md) */
const TAU = Math.PI * 2;
const boxDist = (v, a, b) => Math.min(Math.abs(v[0]) > 1e-9 ? a / Math.abs(v[0]) : Infinity, Math.abs(v[1]) > 1e-9 ? b / Math.abs(v[1]) : Infinity);
const r3 = n => Math.round(n * 1000) / 1000;
const wrapPi = a => { let v = a; while (v > Math.PI) v -= TAU; while (v <= -Math.PI) v += TAU; return v; };

/** Circle (C, R) ∩ rectangle outline: the two points where the ring leaves/enters the box (by polar angle around the station). */
function ringHits(C, R, rect, theta) {
  const pts = [];
  const vert = x => { const d = R * R - (x - C[0]) ** 2; if (d < 0) return; for (const sg of [1, -1]) { const y = C[1] + sg * Math.sqrt(d); if (y >= rect.y && y <= rect.y + rect.h) pts.push([x, y]); } };
  const horiz = y => { const d = R * R - (y - C[1]) ** 2; if (d < 0) return; for (const sg of [1, -1]) { const x = C[0] + sg * Math.sqrt(d); if (x >= rect.x && x <= rect.x + rect.w) pts.push([x, y]); } };
  vert(rect.x); vert(rect.x + rect.w); horiz(rect.y); horiz(rect.y + rect.h);
  const withDelta = pts.map(p => ({ p, d: wrapPi(Math.atan2(p[1] - C[1], p[0] - C[0]) - theta) }));
  const before = withDelta.filter(q => q.d < 0).sort((a, b) => a.d - b.d)[0], after = withDelta.filter(q => q.d > 0).sort((a, b) => b.d - a.d)[0];
  return before && after ? { entry: before.p, exit: after.p } : null;
}

function renderLoop(input, skinName = 'light') {
  const prepared = prep(input, { stations: { id: 's' } }); input = prepared.model;
  const skin = skinOf(skinName), warnings = [];
  if (prepared.dup) warnings.push(DUP_WARNING);
  const stations = WARN_NODES(arr(input.stations).filter(s => s && String(s.name ?? '').trim()), 8, 'estaciones', warnings).map((s, i) => ({ id: s.id ?? `s${i + 1}`, name: clip(s.name, 18), sub: clip(s.sub, 26), spoke: clip(s.spoke, 12).toUpperCase(), focal: !!s.focal }));
  const N = Math.max(stations.length, 1);
  if (stations.length && stations.length < 5) warnings.push('Un ciclo necesita entre 5 y 8 estaciones: con menos es un proceso lineal.');
  let focals = 0; stations.forEach(s => { if (s.focal && ++focals > 1) { s.focal = false; } });
  if (focals > 1) warnings.push('Solo una estación puede ser focal: se mantiene la primera.');
  const a = 80, b = 32, A = 100, B = 52, margin = 64;
  const layout = R => {
    const W = Math.max(1040, ceil4(2 * (R + a + margin))), H = ceil4(2 * (R + b + margin)) + 8, C = [W / 2, H / 2];
    const corner = (r, p) => [0, 160].some(dx => [0, 64].some(dy => Math.max(Math.abs(p[0] - r.x - dx), Math.abs(p[1] - r.y - dy)) < 9));
    const hits = [], rects = stations.map((s, k) => {
      const th = -Math.PI / 2 + k * TAU / N, u = [Math.cos(th), Math.sin(th)], P = [C[0] + R * u[0], C[1] + R * u[1]];
      const base = { x: Math.round((P[0] - a) / 4) * 4, y: Math.round((P[1] - b) / 4) * 4, w: 160, h: 64 };
      let rect = base, hit = ringHits(C, R, base, th);                           // nudge by whole grid steps when the ring would touch a corner
      for (const [dx, dy] of [[0, 4], [0, -4], [4, 0], [-4, 0], [0, 8], [0, -8], [8, 0], [-8, 0], [4, 4], [-4, -4]]) {
        if (hit && ![hit.entry, hit.exit].some(p => corner(rect, p))) break;
        rect = { ...base, x: base.x + dx, y: base.y + dy }; hit = ringHits(C, R, rect, th);
      }
      hits.push(hit);
      return { ...s, th, u, P, rect };
    });
    return { R, W, H, C, rects, hits };
  };
  const lay = layout(N <= 6 ? 240 : N === 7 ? 272 : 304);
  const { R, W, H, C, rects, hits } = lay;
  const hubRect = { x: C[0] - A, y: C[1] - B, w: 2 * A, h: 2 * B };
  let body = dotGrid(skin, slugify(input.title || 'ciclo'), W, H) + extraMarkers(skin, [['arrow-soft', skin.soft]]);
  body += '        <!-- Solid clockwise ring: arcs of one circle through every station. -->\n';
  if (N > 1) rects.forEach((r, k) => {
    const j = (k + 1) % N, from = hits[k], to = hits[j];
    if (!from || !to) return;
    const phi = Math.atan2(to.entry[1] - C[1], to.entry[0] - C[0]) - 1.2 / R, end = [C[0] + R * Math.cos(phi), C[1] + R * Math.sin(phi)];
    body += `        <path d="M${r3(from.exit[0])} ${r3(from.exit[1])} A${R} ${R} 0 0 1 ${r3(end[0])} ${r3(end[1])}" fill="none" stroke="${skin.muted}" stroke-width="1.2" marker-end="url(#arrow)"/>\n`;
  });
  body += '        <!-- Dashed write-backs: station inner edge to 6px before the hub stroke. -->\n';
  const spokes = rects.map(r => {
    const dS = boxDist(r.u, a, b), dH = boxDist(r.u, A, B);
    return { r, from: [r.P[0] - dS * r.u[0], r.P[1] - dS * r.u[1]], to: [C[0] + (dH + 6) * r.u[0], C[1] + (dH + 6) * r.u[1]] };
  });
  for (const s of spokes) {
    const [fx, fy] = s.from.map(v => Math.round(v * 100) / 100), [tx, ty] = s.to.map(v => Math.round(v * 100) / 100);
    const d = Math.abs(fx - tx) < 0.01 ? `M${num(fx)} ${num(fy)} V${num(ty)}` : Math.abs(fy - ty) < 0.01 ? `M${num(fx)} ${num(fy)} H${num(tx)}` : `M${num(fx)} ${num(fy)} L${num(tx)} ${num(ty)}`;
    body += `        <path class="spoke" d="${d}" fill="none" stroke="${skin.soft}" stroke-width="1" stroke-dasharray="5,4" marker-end="url(#arrow-soft)"/>\n`;
  }
  const taken = [], solids = [...rects.map(r => inflate(r.rect, 2)), inflate(hubRect, 2)];
  let labels = '';
  for (const s of spokes) {
    if (!s.r.spoke) continue;
    const w = ceil4(monoW(s.r.spoke, 8, 0.06) + 12), h = 16, dir = [s.to[0] - s.from[0], s.to[1] - s.from[1]], len = Math.hypot(...dir), n = [-dir[1] / len, dir[0] / len];
    const side = n[0] * (C[0] - s.r.P[0]) >= 0 ? 1 : -1;                        // perpendicular pointing away from the station's own radius (reads clockwise)
    let done = false;
    for (const sg of [-side, side]) for (const f of [0.5, 0.42, 0.58, 0.34, 0.66]) {
      if (done) break;
      const m = [s.from[0] + dir[0] * f, s.from[1] + dir[1] * f], off = Math.abs(n[0]) * w / 2 + Math.abs(n[1]) * h / 2 + 8;
      const c = [m[0] + sg * n[0] * off, m[1] + sg * n[1] * off], rect = { x: Math.round(c[0] - w / 2), y: Math.round(c[1] - h / 2), w, h };
      if (solids.some(r => overlaps(rect, r)) || taken.some(r => overlaps(rect, r))) continue;
      taken.push(rect); done = true;
      labels += `        <rect x="${rect.x}" y="${rect.y}" width="${w}" height="${h}" rx="4" fill="${skin.paper}"/>\n        ${mono(rect.x + w / 2, rect.y + 11, s.r.spoke, skin.soft, 8, 'middle', '0.06em')}\n`;
    }
    if (!done) warnings.push(`La etiqueta «${s.r.spoke}» no cabe junto a su flecha de retorno.`);
  }
  if (labels) body += '        <!-- Curated spoke labels sit beside the line with a visible gap. -->\n' + labels;
  rects.forEach(r => {
    const tr = lib.treatment(skin, r.focal ? 'focal' : 'backend'), cx = r.rect.x + 80;
    body += `        <rect x="${r.rect.x}" y="${r.rect.y}" width="160" height="64" rx="6" fill="${skin.paper}"/>\n        <rect x="${r.rect.x}" y="${r.rect.y}" width="160" height="64" rx="6" fill="${r.focal ? tr.fill : skin.paper}" stroke="${tr.stroke}" stroke-width="${r.focal ? 1.2 : 1}"/>\n`;
    body += `        ${t(cx, r.rect.y + 28, r.name, { size: 12, weight: 600, fill: r.focal ? skin.accent : skin.ink, anchor: 'middle' })}\n        ${mono(cx, r.rect.y + 48, r.sub, skin.soft, 8, 'middle')}\n`;
  });
  const hubName = clip(input.hubName ?? 'Memoria compartida', 20), hubSub = clip(input.hubSub ?? '', 32);
  body += `        <rect x="${hubRect.x}" y="${hubRect.y}" width="${hubRect.w}" height="${hubRect.h}" rx="8" fill="${skin.ink}" stroke="${skin.ink}" stroke-width="1"/>\n`;
  body += `        ${t(C[0], C[1] - 4, hubName, { size: 16, weight: 600, fill: skin.paper, anchor: 'middle' })}\n`;
  if (hubSub) body += `        ${t(C[0], C[1] + 20, hubSub, { size: 8, font: MONO, fill: skin.paper, anchor: 'middle', opacity: 0.72 })}\n`;
  const svg = shell(skin, input, 'Ciclo', `Ciclo de ${stations.length} estaciones en sentido horario que vuelve al inicio; cada paso escribe en un centro compartido.`, W, H, body);
  return finish(W, H, warnings, svg, input);
}

KINDS_GRAPHS.loop = {
  label: 'Ciclo / volante', group: 'graphs', render: renderLoop,
  sample: { kind: 'loop', title: 'El ciclo que se mejora solo', eyebrow: 'Ciclo · Diagram Design', desc: 'Seis estaciones fluyen en sentido horario desde Captar hasta Aprender y vuelven a Captar; cada una escribe en una memoria compartida y Decidir es la compuerta humana.',
    hubName: 'Memoria compartida', hubSub: 'un registro, cada vuelta',
    stations: [
      { id: 's1', name: 'Captar', sub: 'señales de entrada', spoke: 'SEÑALES' }, { id: 's2', name: 'Investigar', sub: 'evidencia reunida' }, { id: 's3', name: 'Decidir', sub: 'una persona aprueba', focal: true },
      { id: 's4', name: 'Actuar', sub: 'el trabajo se entrega', spoke: 'RESULTADOS' }, { id: 's5', name: 'Medir', sub: 'resultados registrados' }, { id: 's6', name: 'Aprender', sub: 'manual actualizado' },
    ] },
  spec: { fields: [{ key: 'hubName', label: 'Centro (estado compartido)', max: 20 }, { key: 'hubSub', label: 'Detalle del centro', max: 32 }],
    lists: [{ key: 'stations', title: 'Estaciones (sentido horario desde arriba)', hint: 'De 5 a 8. La última vuelve a la primera. Una sola puede ser focal.', max: 8, blank: { name: 'Estación', sub: '', spoke: '', focal: false },
      cols: [{ key: 'name', label: 'Nombre', max: 18 }, { key: 'sub', label: 'Detalle', max: 26 }, { key: 'spoke', label: 'Etiqueta del retorno', short: 'Retorno', max: 12 }, { key: 'focal', label: 'Focal (acento)', short: 'Focal', type: 'check' }] }] },
};

/* ================================================================== state (references/type-state.md) */
const transitionText = tr => clip(`${String(tr.event ?? '').toUpperCase()}${tr.guard ? ` [${tr.guard}]` : ''}${tr.action ? ` / ${tr.action}` : ''}`, 30);

function renderState(input, skinName = 'light') {
  const prepared = prep(input, { states: { id: 's' }, transitions: { refs: ['from', 'to'] } }); input = prepared.model;
  const skin = skinOf(skinName), warnings = [], horizontal = input.direction !== 'TB';
  if (prepared.dup) warnings.push(DUP_WARNING);
  const rawStates = WARN_NODES(arr(input.states).filter(s => s && String(s.name ?? '').trim()), 9, 'estados', warnings);
  const states = rawStates.map((s, i) => {
    const name = clip(s.name, 24), sub = clip(s.sub, 30), sub2 = clip(s.sub2, 30);
    const w = lib.pickWidth(Math.max(160, sansW(name, 14) + 32, monoW(sub, 9) + 32, monoW(sub2, 9) + 32));
    return { id: s.id ?? `s${i + 1}`, name, sub, sub2, w, h: sub2 ? 100 : 80, focal: !!s.focal, final: !!s.final, endEvent: clip(s.endEvent, 24).toUpperCase(), start: !!s.start, x: 0, y: 0 };
  });
  const ids = new Set(states.map(s => s.id)), byId = Object.fromEntries(states.map(s => [s.id, s]));
  const trans = arr(input.transitions).filter(x => x && ids.has(x.from) && ids.has(x.to)).slice(0, 18).map((x, i) => ({ id: `t${i + 1}`, from: x.from, to: x.to, label: transitionText(x) }));
  if (arr(input.transitions).length > 18) warnings.push('Más de 18 transiciones: se dibujan las primeras 18.');
  if (states.length && trans.length > states.length * 2) warnings.push('Más transiciones que estados × 2: probablemente son dos máquinas de estados.');
  if (trans.some(x => !x.label)) warnings.push('Hay transiciones sin etiqueta: lo importante es qué las dispara.');
  states.filter(s => s.focal).slice(1).forEach(s => { s.focal = false; });
  const initial = states.find(s => s.start) || states[0];
  if (states.length) {                                              // layered auto layout over the non-self transitions
    const laid = lib.autoLayout({ direction: horizontal ? 'LR' : 'TB', nodes: states.map(s => ({ id: s.id, name: s.name, w: s.w, h: s.h })), edges: trans.filter(x => x.from !== x.to).map(x => ({ from: x.from, to: x.to, label: x.label.slice(0, 9) })) });
    laid.forEach(n => { Object.assign(byId[n.id], { x: n.x + (horizontal ? 56 : 0), y: n.y + (horizontal ? 0 : 52) }); });
  }
  const rect = s => ({ x: s.x, y: s.y, w: s.w, h: s.h });
  const isBack = x => (horizontal ? byId[x.to].x + byId[x.to].w <= byId[x.from].x : byId[x.to].y + byId[x.to].h <= byId[x.from].y);
  const bezier = (c, k) => [0, 1, 2, 3].reduce((acc, i) => { const wgt = [1, 3, 3, 1][i] * (1 - k) ** (3 - i) * k ** i; return [acc[0] + c[i][0] * wgt, acc[1] + c[i][1] * wgt]; }, [0, 0]);
  const curveFree = (c, a, b) => !Array.from({ length: 33 }, (_, i) => bezier(c, i / 32)).some(pt => states.some(s => s !== a && s !== b && pt[0] > s.x - 4 && pt[0] < s.x + s.w + 4 && pt[1] > s.y - 4 && pt[1] < s.y + s.h + 4));
  const trialFree = x => {                                                              // can an arc over/left of the states reach the target without crossing one?
    const a = byId[x.from], b = byId[x.to];
    for (let lift = 56; lift <= 56 + 96; lift += 32) {
      const sx = a.x + a.w / 2, sy = a.y + a.h / 2, ex = b.x + b.w / 2, ey = b.y + b.h / 2;
      const c = horizontal ? [[sx, a.y], [sx, Math.min(a.y, b.y) - lift], [ex, Math.min(a.y, b.y) - lift], [ex, b.y]] : [[a.x, sy], [Math.min(a.x, b.x) - lift, sy], [Math.min(a.x, b.x) - lift, ey], [b.x, ey]];
      if (curveFree(c, a, b)) return true;
    }
    return false;
  };
  const backAll = trans.filter(x => x.from !== x.to && isBack(x)), backs = backAll.filter(trialFree);
  const plain = trans.filter(x => x.from !== x.to && !isBack(x)).concat(backAll.filter(x => !backs.includes(x))), selfs = trans.filter(x => x.from === x.to);
  const accentTo = id => byId[id]?.focal;
  const edgeStyle = x => (accentTo(x.to) ? { color: skin.accent, marker: 'arrow-accent', w: 1.4 } : { color: skin.muted, marker: 'arrow', w: 1.2, dash: isBack(x) ? '5,4' : '' });
  const routed = route(states, plain.map(x => ({ id: x.id, from: x.from, to: x.to, label: x.label, ...edgeStyle(x) })));
  const curves = [];
  // arcs (back edges and self loops) leave and enter the top edge (LR) or left edge (TB); ports are spread 20px apart in a stable order
  const arcs = [...backs, ...selfs].map(x => ({ x, a: byId[x.from], b: byId[x.to], self: x.from === x.to }));
  const centre = s => (horizontal ? s.x + s.w / 2 : s.y + s.h / 2), spanOf = s => (horizontal ? s.w : s.h);
  const ports = {};                                                                  // state id -> [{arc, role, key}]
  for (const arc of arcs) {
    if (arc.self) { (ports[arc.a.id] ||= []).push({ arc, role: 'end', key: centre(arc.a) - 1 }, { arc, role: 'start', key: centre(arc.a) + 1 }); continue; }
    (ports[arc.a.id] ||= []).push({ arc, role: 'start', key: centre(arc.b) }); (ports[arc.b.id] ||= []).push({ arc, role: 'end', key: centre(arc.a) });
  }
  for (const [id, list] of Object.entries(ports)) {
    const sd = byId[id], gap = Math.max(12, Math.min(20, (spanOf(sd) - 32) / Math.max(1, list.length - 1)));
    list.sort((p, q) => p.key - q.key).forEach((p, i) => { p.arc[p.role] = centre(sd) + (i - (list.length - 1) / 2) * gap; });
  }
  const levels = [];                                                                  // arcs whose spans overlap get different heights (nested spans nest)
  arcs.filter(o => !o.self).sort((p, q) => Math.abs(p.end - p.start) - Math.abs(q.end - q.start)).forEach(arc => {
    const lo = Math.min(arc.start, arc.end) - 8, hi = Math.max(arc.start, arc.end) + 8;
    let k = 0; while ((levels[k] ||= []).some(o => o.lo < hi && o.hi > lo)) k++;
    levels[k].push({ lo, hi }); arc.level = k;
  });
  for (const arc of arcs) {
    const { a, b, x } = arc, sx = horizontal ? arc.start : a.x, sy = horizontal ? a.y : arc.start, ex = horizontal ? arc.end : b.x, ey = horizontal ? b.y : arc.end;
    let lift = arc.self ? 44 : 56 + 24 * (arc.level || 0), c, free = true;
    for (let tries = 0; tries < 4; tries++, lift += 32) {
      const base = horizontal ? Math.min(sy, ey) - lift : Math.min(sx, ex) - lift;
      c = horizontal ? [[sx, sy], [sx, base], [ex, base], [ex, ey]] : [[sx, sy], [base, sy], [base, ey], [ex, ey]];
      free = curveFree(c, a, b);
      if (free || arc.self) break;
    }
    if (!free) warnings.push(`La transición de retorno «${x.label || x.id}» pasa por detrás de otro estado: reordena los estados.`);
    const [P0, P1, P2, P3] = c, mid = [(P0[0] + 3 * P1[0] + 3 * P2[0] + P3[0]) / 8, (P0[1] + 3 * P1[1] + 3 * P2[1] + P3[1]) / 8];
    const lw = ceil4(monoW(x.label, 8, 0.06) + 12), labelRect = x.label ? (horizontal ? { x: mid[0] - lw / 2, y: mid[1] - 20, w: lw, h: 12 } : { x: mid[0] - 8 - lw, y: mid[1] - 6, w: lw, h: 12 }) : null;
    curves.push({ x, p: { c }, mid, labelRect, color: skin.muted, marker: 'arrow', w: 1.2, dash: arc.self ? '' : '5,4', horizontal });
  }
  // start and end markers: straight stubs outside the states
  const stubs = [], dots = [];
  const stubFor = (s, dir) => {                                  // dir: 'in' (start → state) | 'out' (state → end)
    const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
    const sides = horizontal ? (dir === 'in' ? ['L'] : ['R', 'B', 'T']) : (dir === 'in' ? ['T'] : ['B', 'R', 'L']);
    for (const side of sides) {
      const len = dir === 'out' && s.endEvent ? Math.max(52, ceil4(monoW(s.endEvent, 8, 0.06) + 12) + 32) : 52, d = { L: [-1, 0], R: [1, 0], T: [0, -1], B: [0, 1] }[side];
      const edge = { L: [s.x, cy], R: [s.x + s.w, cy], T: [cx, s.y], B: [cx, s.y + s.h] }[side];
      const far = [edge[0] + d[0] * len, edge[1] + d[1] * len], r = dir === 'in' ? 6 : 8;
      const dotRect = { x: far[0] - r - 2, y: far[1] - r - 2, w: 2 * r + 4, h: 2 * r + 4 };
      const free = !states.some(o => o !== s && overlaps(inflate(rect(o), 6), dotRect)) && !dots.some(q => overlaps(q.dotRect, dotRect));
      if (free || side === sides[sides.length - 1]) return { side, edge, far, r, dotRect };
    }
    return null;
  };
  if (initial) {
    const p = stubFor(initial, 'in'), toward = { L: [1, 0], T: [0, 1] }[p.side] || [1, 0];
    dots.push({ ...p, kind: 'start' });
    stubs.push({ pts: [[p.far[0] + toward[0] * p.r, p.far[1] + toward[1] * p.r], p.edge], label: '', color: skin.muted, marker: 'arrow', w: 1.2 });
  }
  for (const s of states.filter(q => q.final)) {
    const p = stubFor(s, 'out'); if (!p) continue;
    const back = { R: [-1, 0], B: [0, -1], T: [0, 1], L: [1, 0] }[p.side];
    dots.push({ ...p, kind: 'end', state: s });
    stubs.push({ pts: [p.edge, [p.far[0] + back[0] * p.r, p.far[1] + back[1] * p.r]], label: s.endEvent, color: skin.muted, marker: 'arrow', w: 1.2 });
  }
  // canvas: bbox of everything, margins, shift when the arcs push above/left of the origin
  const allPts = [...states.flatMap(s => [[s.x, s.y], [s.x + s.w, s.y + s.h]]), ...routed.flatMap(e => e.pts), ...curves.flatMap(c => [c.mid, ...c.p.c, ...(c.labelRect ? [[c.labelRect.x, c.labelRect.y], [c.labelRect.x + c.labelRect.w, c.labelRect.y + c.labelRect.h]] : [])]), ...dots.flatMap(d => [[d.dotRect.x, d.dotRect.y], [d.dotRect.x + d.dotRect.w, d.dotRect.y + d.dotRect.h]])];
  if (!allPts.length) allPts.push([0, 0], [40, 40]);
  const minX = Math.min(40, ...allPts.map(p => p[0])), minY = Math.min(...allPts.map(p => p[1])) - 36;
  const dx = minX < 24 ? 24 - minX : 0, dy = minY < 0 ? -minY + 8 : 0;
  const W = Math.max(960, ceil4(Math.max(...allPts.map(p => p[0])) + dx + 40)), H = ceil4(Math.max(...allPts.map(p => p[1])) + dy + 56);
  const shift = p => [p[0] + dx, p[1] + dy];
  const S = states.map(s => ({ ...s, x: s.x + dx, y: s.y + dy }));
  const routedS = routed.map(e => ({ ...e, pts: e.pts.map(shift), hops: (e.hops || []).map(h => ({ ...h, x: h.x !== undefined ? h.x + dx : h.x, y: h.y !== undefined ? h.y + dy : h.y })) }));
  const stubsS = stubs.map(e => ({ ...e, pts: e.pts.map(shift) }));
  const labelEdges = [...routedS.filter(e => e.label), ...stubsS.filter(e => e.label)];
  let body = dotGrid(skin, slugify(input.title || 'estados'), W, H) + '        <!-- Transitions (drawn first) -->\n';
  body += drawEdges([...routedS, ...stubsS]) + '\n';
  const curveLabels = [];
  for (const c of curves) {
    const p = c.p.c.map(shift);
    body += `        <path d="M ${num(p[0][0])} ${num(p[0][1])} C ${num(p[1][0])} ${num(p[1][1])}, ${num(p[2][0])} ${num(p[2][1])}, ${num(p[3][0])} ${num(p[3][1])}" fill="none" stroke="${c.color}" stroke-width="${c.w}"${c.dash ? ` stroke-dasharray="${c.dash}"` : ''} marker-end="url(#${c.marker})"/>\n`;
    if (c.labelRect) curveLabels.push({ text: c.x.label, rect: { ...c.labelRect, x: c.labelRect.x + dx, y: c.labelRect.y + dy } });
  }
  const boxes = S.map(rect);
  const placed = placeLabels(skin, labelEdges.map(e => ({ ...e, color: e.color })), boxes, {});
  let labels = placed.markup.join('\n');
  for (const cl of curveLabels) labels += `${labels ? '\n' : ''}        <rect x="${num(cl.rect.x)}" y="${num(cl.rect.y)}" width="${cl.rect.w}" height="12" rx="2" fill="${skin.paper}"/>\n        ${mono(cl.rect.x + cl.rect.w / 2, cl.rect.y + 9, cl.text, skin.muted, 8, 'middle', '0.06em')}`;
  if (placed.missed.length) warnings.push('Alguna etiqueta de transición no cabe sin tapar otra cosa: separa los estados o acórtala.');
  if (labels) body += '\n        <!-- Transition labels -->\n' + labels + '\n';
  for (const d of dots) {
    const c = shift([d.far[0], d.far[1]]);
    if (d.kind === 'start') body += `        <circle cx="${num(c[0])}" cy="${num(c[1])}" r="6" fill="${skin.ink}"/>\n`;
    else body += `        <circle cx="${num(c[0])}" cy="${num(c[1])}" r="8" fill="none" stroke="${skin.ink}" stroke-width="1"/>\n        <circle cx="${num(c[0])}" cy="${num(c[1])}" r="5" fill="${skin.ink}"/>\n`;
  }
  for (const s of S) {
    const kind = s.focal ? 'focal' : s.final ? 'store' : 'backend', tr = lib.treatment(skin, kind);
    body += box(skin, { x: s.x, y: s.y, w: s.w, h: s.h, rx: 8, fill: s.focal || s.final ? tr.fill : NODE_FILL(skin), stroke: tr.stroke, tag: 'ESTADO', tagStroke: tr.tagStroke, tagText: tr.tagText, name: s.name, sub: s.sub, sub2: s.sub2 }).replace(/font-size="12"( font-family="[^"]*" font-weight="600")/, 'font-size="14"$1') + '\n';
  }
  const svg = shell(skin, input, 'Máquina de estados', `Máquina de estados con ${S.length} estados y ${trans.length} transiciones.`, W, H, body);
  return finish(W, H, warnings, svg, input);
}

KINDS_GRAPHS.state = {
  label: 'Máquina de estados', group: 'graphs', render: renderState,
  sample: { kind: 'state', direction: 'LR', title: 'Ciclo de vida de un artículo', eyebrow: 'Máquina de estados · Diagram Design', desc: 'Máquina de estados de un artículo: Borrador, En revisión, Publicado y Archivado, con rechazo y revisión de vuelta a borrador.',
    states: [
      { id: 'draft', name: 'Borrador', sub: 'sin publicar', start: true }, { id: 'review', name: 'En revisión', sub: 'espera aprobación' },
      { id: 'published', name: 'Publicado', sub: 'visible en el sitio', focal: true }, { id: 'archived', name: 'Archivado', sub: 'noindex · oculto', sub2: 'redirección conservada', final: true, endEvent: 'PURGAR' },
    ],
    transitions: [
      { from: 'draft', to: 'review', event: 'Enviar' }, { from: 'review', to: 'published', event: 'Aprobar' },
      { from: 'review', to: 'draft', event: 'Rechazar', guard: 'con notas' }, { from: 'published', to: 'archived', event: 'Expirar' },
    ] },
  spec: { fields: [{ key: 'direction', label: 'Dirección', type: 'select', options: [['LR', 'Izquierda → derecha'], ['TB', 'Arriba → abajo']] }],
    lists: [
      { key: 'states', title: 'Estados', hint: 'Máx. 9. Marca uno como inicial y los que terminan el ciclo como finales.', max: 9, blank: { name: 'Estado', sub: '', sub2: '', start: false, focal: false, final: false, endEvent: '' },
        cols: [{ key: 'name', label: 'Nombre', max: 24 }, { key: 'sub', label: 'Detalle', max: 30 }, { key: 'sub2', label: 'Detalle 2', short: 'Det. 2', max: 30 }, { key: 'start', label: 'Inicial', type: 'check' }, { key: 'focal', label: 'Foco (acento)', short: 'Foco', type: 'check' },
          { key: 'final', label: 'Final', type: 'check' }, { key: 'endEvent', label: 'Evento hacia el fin', short: 'Fin', max: 24 }] },
      { key: 'transitions', title: 'Transiciones', hint: 'evento [condición] / acción. Un estado a sí mismo dibuja el bucle propio.', max: 18, blank: { from: '', to: '', event: '', guard: '', action: '' },
        cols: [{ key: 'from', label: 'De', type: 'ref', ref: 'states' }, { key: 'to', label: 'A', type: 'ref', ref: 'states' }, { key: 'event', label: 'Evento', max: 16 }, { key: 'guard', label: 'Condición', short: 'Cond.', max: 14 }, { key: 'action', label: 'Acción', max: 14 }] },
    ] },
};

/**
 * Router for ranked layouts (dependency): forward edges leave the bottom of the dependent and enter the top of the dependency, run on
 * horizontal channels in the gap between rank rows (12px apart), skip-rank edges travel down a free corridor between nodes,
 * ports are fanned along each edge, and the lower-priority connector bridges every crossing. rows: [{y,h}] per rank.
 */
function routeRanked(nodes, allEdges, rankOf, rows, bounds) {
  const edges = allEdges.filter(e => rankOf[e.to] >= rankOf[e.from]);
  const byId = Object.fromEntries(nodes.map(n => [n.id, n])), warnings = [];
  const down = edges.filter(e => rankOf[e.to] > rankOf[e.from]), side = edges.filter(e => rankOf[e.to] === rankOf[e.from]);
  const portSet = {};                                                                    // `${id}|B` / `${id}|T` -> [{e, end}]
  const add = (id, sd, e, end, key) => (portSet[`${id}|${sd}`] ||= []).push({ e, end, key });
  down.forEach(e => { add(e.from, 'B', e, 'a', byId[e.to].x + byId[e.to].w / 2); add(e.to, 'T', e, 'b', byId[e.from].x + byId[e.from].w / 2); });
  const adjacent = e => { const a = byId[e.from], b = byId[e.to]; return !nodes.some(n => n !== a && n !== b && rankOf[n.id] === rankOf[a.id] && n.x > Math.min(a.x, b.x) && n.x < Math.max(a.x, b.x)); };
  side.forEach(e => { if (!adjacent(e)) { add(e.from, 'T', e, 'a', byId[e.to].x < byId[e.from].x ? -1e6 : 1e6); add(e.to, 'T', e, 'b', byId[e.from].x < byId[e.to].x ? -1e6 : 1e6); } });
  for (const [key, list] of Object.entries(portSet)) {
    const n = byId[key.split('|')[0]];
    list.sort((p, q) => p.key - q.key).forEach((it, k) => { it.e[it.end === 'a' ? 'pa' : 'pb'] = n.x + Math.round(n.w * (k + 1) / (list.length + 1)); });
  }
  for (const e of down) {                                                              // near-aligned single ports line up exactly (a 1-2px kink reads as a bug)
    const a = byId[e.from], b = byId[e.to];
    if (Math.abs(e.pa - e.pb) < 12 && e.pb >= a.x + 12 && e.pb <= a.x + a.w - 12 && portSet[`${e.from}|B`].length === 1) e.pa = e.pb;
    else if (Math.abs(e.pa - e.pb) < 12 && e.pa >= b.x + 12 && e.pa <= b.x + b.w - 12 && portSet[`${e.to}|T`].length === 1) e.pb = e.pa;
  }
  // stubs of two different connectors in the same gap never share a column: shift the arriving port within its node
  for (let pass = 0; pass < 3; pass++) for (let g = 0; g < rows.length; g++) {
    const stubs = [...down.filter(e => rankOf[e.from] === g).map(e => ({ e, end: 'pa' })), ...down.filter(e => rankOf[e.to] - 1 === g).map(e => ({ e, end: 'pb' }))];
    for (const it of stubs.filter(q => q.end === 'pb')) {
      const n = byId[it.e.to], clash = x => stubs.some(o => o.e !== it.e && Math.abs(o[o.end === 'pa' ? 'e' : 'e'][o.end] - x) < 14) || (portSet[`${n.id}|T`] || []).some(o => o.e !== it.e && o.e.pb !== undefined && Math.abs(o.e.pb - x) < 14);
      if (!clash(it.e.pb)) continue;
      const alt = [14, -14, 28, -28, 42, -42].map(o => it.e.pb + o).find(x => x >= n.x + 12 && x <= n.x + n.w - 12 && !clash(x));
      if (alt !== undefined) it.e.pb = alt;
    }
  }
  const corridors = [];                                                                // used vertical corridors {x, y1, y2}
  const free = (x, r1, r2) => !nodes.some(n => rankOf[n.id] > r1 && rankOf[n.id] < r2 && x > n.x - 14 && x < n.x + n.w + 14);
  for (const e of down) {
    const r1 = rankOf[e.from], r2 = rankOf[e.to];
    e.skip = r2 > r1 + 1; e.xc = e.pb;
    if (e.skip && !free(e.pb, r1, r2)) {
      const cands = [e.pa, ...Array.from({ length: Math.ceil((bounds[1] - bounds[0]) / 8) }, (_, i) => bounds[0] + i * 8)].filter(x => free(x, r1, r2)).sort((p, q) => Math.abs(p - e.pb) + Math.abs(p - e.pa) - Math.abs(q - e.pb) - Math.abs(q - e.pa));
      e.xc = cands.find(x => corridors.every(c => Math.abs(c.x - x) >= 12 || c.y2 <= rows[r1].y || c.y1 >= rows[r2].y)) ?? cands[0] ?? e.pb;
      corridors.push({ x: e.xc, y1: rows[r1].y, y2: rows[r2].y });
    }
  }
  const runs = [];                                                                     // horizontal channel runs per gap
  for (const e of down) {
    const r1 = rankOf[e.from], r2 = rankOf[e.to];
    if (!e.skip) runs.push({ e, gap: r1, key: 'c1', x1: Math.min(e.pa, e.pb), x2: Math.max(e.pa, e.pb) });
    else { runs.push({ e, gap: r1, key: 'c1', x1: Math.min(e.pa, e.xc), x2: Math.max(e.pa, e.xc) }); runs.push({ e, gap: r2 - 1, key: 'c2', x1: Math.min(e.xc, e.pb), x2: Math.max(e.xc, e.pb) }); }
  }
  const levels = {};
  runs.filter(r => r.x2 > r.x1).sort((p, q) => (q.x2 - q.x1) - (p.x2 - p.x1)).forEach(r => {
    const used = (levels[r.gap] ||= []);
    let k = 0; while (used.some(u => u.k === k && u.x1 < r.x2 + 12 && u.x2 > r.x1 - 12)) k++;
    used.push({ k, x1: r.x1, x2: r.x2 }); r.e[r.key + 'k'] = k;
  });
  for (const e of down) {
    const r1 = rankOf[e.from], r2 = rankOf[e.to], a = byId[e.from], b = byId[e.to];
    const chan = (gap, k) => rows[gap].y + rows[gap].h + 12 + 12 * Math.min(k ?? 0, 3);
    if (Math.max(e.c1k ?? 0, e.c2k ?? 0) > 3) warnings.push('Hay más de 4 conexiones paralelas entre dos niveles: separa los nodos.');
    const pts = e.skip ? [[e.pa, a.y + a.h], [e.pa, chan(r1, e.c1k)], [e.xc, chan(r1, e.c1k)], [e.xc, chan(r2 - 1, e.c2k)], [e.pb, chan(r2 - 1, e.c2k)], [e.pb, b.y]]
      : [[e.pa, a.y + a.h], [e.pa, chan(r1, e.c1k)], [e.pb, chan(r1, e.c1k)], [e.pb, b.y]];
    e.pts = simplifyOrtho(pts);
  }
  for (const e of side) {
    const a = byId[e.from], b = byId[e.to];
    if (adjacent(e)) { const left = a.x < b.x, cy = a.y + a.h / 2; e.pts = left ? [[a.x + a.w, cy], [b.x, cy]] : [[a.x, cy], [b.x + b.w, cy]]; }
    else { const gy = rows[rankOf[e.from]].y - 16; e.pts = simplifyOrtho([[e.pa, a.y], [e.pa, gy], [e.pb, gy], [e.pb, b.y]]); warnings.push('Una relación entre nodos no contiguos del mismo nivel rodea la fila por arriba.'); }
  }
  const out = bridge(edges.map(e => ({ ...e })));
  return { edges: out, warnings };
}

/** Crossings: the connector that sorts later bridges the earlier one (horizontal runs hop over vertical ones). */
function bridge(edges) {
  edges.forEach(e => { e.hops = []; });
  edges.forEach(e => e.pts.slice(1).forEach((q, i) => {
    const p = e.pts[i]; if (p[1] !== q[1]) return;
    for (const f of edges) {
      if (f === e || String(f.id) > String(e.id)) continue;
      f.pts.slice(1).forEach((fq, j) => {
        const fp = f.pts[j]; if (fp[0] !== fq[0]) return;
        const x = fp[0], y = p[1];
        if (x > Math.min(p[0], q[0]) + 16 && x < Math.max(p[0], q[0]) - 16 && y > Math.min(fp[1], fq[1]) + 4 && y < Math.max(fp[1], fq[1]) - 4) e.hops.push({ seg: i, x });
      });
    }
  }));
  return edges;
}

/**
 * Routes edges between a column of boxes and the boxes to their right along a vertical corridor: ports are fanned (12px from the corners,
 * evenly spread), near-aligned ports line up, trunks sit `step` px apart (ordered so none crosses another's exit run) and the final run enters
 * the target's left edge. An edge whose route would touch a third box keeps no `pts` (the caller falls back to the shared router).
 */
function sideRoute(group, rectOf, obstacles, x0, step) {
  if (!group.length) return;
  const portOf = (id, end) => {
    const n = rectOf[id], mine = group.filter(e => e[end] === id).sort((p, q) => { const o = e => rectOf[e[end === 'from' ? 'to' : 'from']]; return (o(p).y + o(p).h / 2) - (o(q).y + o(q).h / 2); });
    const m = mine.length > 3 ? 8 : 12;
    mine.forEach((e, k) => { e[end === 'from' ? 'py' : 'qy'] = n.y + (mine.length === 1 ? n.h / 2 : Math.round(m + (n.h - 2 * m) * k / (mine.length - 1))); });
  };
  [...new Set(group.map(e => e.from))].forEach(id => portOf(id, 'from')); [...new Set(group.map(e => e.to))].forEach(id => portOf(id, 'to'));
  for (const e of group) {                                                          // a jog of a few px between two aligned boxes reads as a bug: line the ports up when there is room
    const d = e.qy - e.py; if (!d || Math.abs(d) > 12) continue;
    const a = rectOf[e.from], b = rectOf[e.to], clash = (list, key, y) => list.some(o => o !== e && Math.abs(o[key] - y) < 12);
    if (e.qy >= a.y + 8 && e.qy <= a.y + a.h - 8 && !clash(group.filter(o => o.from === e.from), 'py', e.qy)) e.py = e.qy;
    else if (e.py >= b.y + 8 && e.py <= b.y + b.h - 8 && !clash(group.filter(o => o.to === e.to), 'qy', e.py)) e.qy = e.py;
  }
  const ups = group.filter(e => e.qy < e.py - 1).sort((p, q) => p.py - q.py), downs = group.filter(e => e.qy > e.py + 1).sort((p, q) => q.py - p.py);
  [...ups, ...downs].forEach((e, k) => { e.trunk = x0 + (group.length > 3 ? Math.min(step, 8) : step) * k; });
  for (const e of group) {
    const a = rectOf[e.from], b = rectOf[e.to];
    e.pts = Math.abs(e.qy - e.py) <= 1 ? [[a.x + a.w, e.py], [b.x, e.py]] : simplifyOrtho([[a.x + a.w, e.py], [e.trunk, e.py], [e.trunk, e.qy], [b.x, e.qy]]);
    if (obstacles.some(n => n.id !== e.from && n.id !== e.to && polyHits(e.pts, inflate(n, 4)))) delete e.pts;
  }
}

/** Straight bar -> node drops keep their x inside both boxes but step aside (14px) from any other connector port or run on the same box edge. */
function nudgeDrops(drops, others) {
  for (const d of drops) {
    const [p, q] = d.pts, y1 = Math.min(p[1], q[1]), y2 = Math.max(p[1], q[1]);
    const lo = Math.max(d.a.x, d.b.x) + 16, hi = Math.min(d.a.x + d.a.w, d.b.x + d.b.w) - 16;
    const conflict = x => others.some(e => e !== d && e.pts && (e.pts.some((pt, i) => (i === 0 || i === e.pts.length - 1) && Math.abs(pt[0] - x) < 12 && [d.a.y, d.a.y + d.a.h, d.b.y, d.b.y + d.b.h].some(edge => Math.abs(pt[1] - edge) < 1))
      || e.pts.slice(1).some((pt, i) => { const o = e.pts[i]; return o[0] === pt[0] && Math.abs(o[0] - x) < 12 && Math.max(Math.min(o[1], pt[1]), y1) < Math.min(Math.max(o[1], pt[1]), y2) - 2; })));
    const x0 = p[0], pick = [0, 14, -14, 28, -28, 42, -42].map(o => x0 + o).find(x => x >= lo && x <= hi && !conflict(x));
    if (pick !== undefined && pick !== x0) { p[0] = pick; q[0] = pick; }
  }
}
/** Drops zero-length and collinear vertices of an orthogonal polyline. */
function simplifyOrtho(pts) {
  const v = dedupePts(pts);
  return v.filter((p, i) => i === 0 || i === v.length - 1 || !((v[i - 1][0] === p[0] && p[0] === v[i + 1][0]) || (v[i - 1][1] === p[1] && p[1] === v[i + 1][1])));
}

/* ================================================================== dependency (references/type-dependency.md) */
function renderDependency(input, skinName = 'light') {
  const prepared = prep(input, { nodes: { id: 'n' }, edges: { refs: ['from', 'to'] } }); input = prepared.model;
  const skin = skinOf(skinName), warnings = [];
  if (prepared.dup) warnings.push(DUP_WARNING);
  const nodes0 = WARN_NODES(arr(input.nodes).filter(n => n && String(n.name ?? '').trim()), 9, 'nodos', warnings);
  const ids = new Set(nodes0.map((n, i) => n.id ?? `n${i + 1}`));
  const nodes = nodes0.map((n, i) => ({ id: n.id ?? `n${i + 1}`, name: clip(n.name, 22), sub: clip(n.sub, 26), tag: clip(n.tag, 4).toUpperCase(), external: n.kind === 'external', w: 160, h: 56, x: 0, y: 0 }));
  const byId = Object.fromEntries(nodes.map(n => [n.id, n]));
  let edges = arr(input.edges).filter(e => e && ids.has(e.from) && ids.has(e.to) && e.from !== e.to).map((e, i) => ({ id: `e${i + 1}`, from: e.from, to: e.to, back: !!e.back }));
  const seen = new Set(); edges = edges.filter(e => !seen.has(`${e.from}>${e.to}`) && seen.add(`${e.from}>${e.to}`));
  if (edges.length > 14) { warnings.push(`Más de 14 relaciones (${edges.length}): se dibujan las primeras 14.`); edges = edges.slice(0, 14); }
  // the one highlighted cycle: the marked return edge, else the first edge that closes a cycle in a DFS
  let cycle = edges.find(e => e.back);
  const adj = id => edges.filter(e => e.from === id && e !== cycle);
  if (!cycle) {
    const state = {}, visit = id => { state[id] = 1; for (const e of adj(id)) { if (state[e.to] === 1) { cycle = cycle || e; continue; } if (!state[e.to]) visit(e.to); } state[id] = 2; };
    nodes.filter(n => !edges.some(e => e.to === n.id)).concat(nodes).forEach(n => { if (!state[n.id]) visit(n.id); });
  }
  const forward = edges.filter(e => e !== cycle);
  const inState = {}, extraBack = [];
  const dfs = id => { inState[id] = 1; for (const e of forward.filter(x => x.from === id)) { if (inState[e.to] === 1) extraBack.push(e); else if (!inState[e.to]) dfs(e.to); } inState[id] = 2; };
  nodes.filter(n => !forward.some(e => e.to === n.id)).concat(nodes).forEach(n => { if (!inState[n.id]) dfs(n.id); });
  if (extraBack.length) { warnings.push('Solo se resalta un ciclo: las demás relaciones que cierran ciclos se omiten.'); extraBack.forEach(e => forward.splice(forward.indexOf(e), 1)); }
  // longest-path ranks; over the 4-rank budget, a "shallow sibling" dependency may share its dependent's row (a horizontal edge)
  const sameRank = new Set();
  const rankAll = () => {
    const rank = {}, rankOf = id => (rank[id] ??= Math.max(0, ...forward.filter(e => e.to === id).map(e => (sameRank.has(e) ? rankOf(e.from) : 1 + rankOf(e.from)))));
    nodes.forEach(n => rankOf(n.id)); return rank;
  };
  let rank = rankAll();
  const depth = () => (nodes.length ? Math.max(...Object.values(rank)) + 1 : 0);
  while (depth() > 4) {
    const cand = forward.filter(e => !sameRank.has(e) && rank[e.to] === rank[e.from] + 1 && forward.filter(o => o.to === e.to && o !== e).every(o => rank[o.from] + 1 < rank[e.to]) && forward.some(o => o.to === e.to && o !== e))
      .sort((p, q) => forward.filter(o => o.to === q.to).length - forward.filter(o => o.to === p.to).length);
    if (!cand.length) break;
    sameRank.add(cand[0]); rank = rankAll();
  }
  const nRanks = depth();
  if (nRanks > 4) warnings.push(`Más de 4 niveles (${nRanks}): agrupa una rama de hojas en un solo nodo con su cuenta («+6 hojas»).`);
  const fanIn = id => edges.filter(e => e.to === id).length;
  if (nodes.length > 2 && !cycle && !nodes.some(n => fanIn(n.id) > 1)) warnings.push('Los datos tienen forma de árbol (un solo padre, sin ciclos): un diagrama de árbol los expresa mejor.');
  // ranked rows: barycentre ordering over two sweeps
  const levels = Array.from({ length: nRanks }, () => []);
  nodes.forEach(n => levels[rank[n.id]].push(n.id));
  for (let sweep = 0; sweep < 2; sweep++) levels.forEach((row, r) => {
    if (!r) return;
    const pos = id => { const ps = forward.filter(e => e.to === id && rank[e.from] < r).map(e => levels[rank[e.from]].indexOf(e.from)); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 0; };
    row.sort((a, b) => pos(a) - pos(b));
  });
  const widest = Math.max(1, ...levels.map(r => r.length)), LEFT = 140, GAP = 80, contentW = widest * 160 + (widest - 1) * GAP;
  const W = Math.max(960, ceil4(LEFT + contentW + 80));
  const areaX = LEFT + (W - LEFT - 40 - contentW) / 2;
  const rows = levels.map((_, r) => ({ y: 72 + r * 120, h: 56 }));
  const layAndRoute = lv => {
    lv.forEach((row, r) => row.forEach((id, i) => { const rowW = row.length * 160 + (row.length - 1) * GAP; byId[id].x = ceil4(areaX + (contentW - rowW) / 2 + i * (160 + GAP)); byId[id].y = 72 + r * 120; }));
    const ranked = routeRanked(nodes, forward.map(e => ({ id: e.id, from: e.from, to: e.to, color: skin.muted, marker: 'arrow', w: 1.2 })), rank, rows, [LEFT - 20, W - 40]);
    const routed = ranked.edges, allEdges = routed.slice(), warns = ranked.warnings.slice();
    let blocked = false;
    if (cycle && byId[cycle.from] && byId[cycle.to]) {
      const s = byId[cycle.from], g = byId[cycle.to], minX = Math.min(...nodes.map(n => n.x)), maxX = Math.max(...nodes.map(n => n.x + n.w));
      const yb = Math.max(...nodes.filter(n => n.y + n.h >= s.y).map(n => n.y + n.h)) + 16;
      const portsOn = (side, pred) => routed.flatMap(e => [e.pts[0], e.pts[e.pts.length - 1]]).filter(pred).map(p => (side === 'L' || side === 'R' ? p[1] : p[0]));
      const pick = (centre, lo, hi, taken) => [0, 16, -16, 32, -32].map(o => centre + o).find(v => v >= lo && v <= hi && taken.every(q => Math.abs(q - v) >= 14)) ?? centre;
      const px = pick(s.x + s.w / 2, s.x + 12, s.x + s.w - 12, portsOn('B', p => p[1] === s.y + s.h && p[0] >= s.x && p[0] <= s.x + s.w));
      const tryGutter = side => {
        const edgeX = side === 'L' ? g.x : g.x + g.w, gx = side === 'L' ? minX - 28 : maxX + 28;
        const gy = pick(g.y + g.h / 2, g.y + 12, g.y + g.h - 12, portsOn(side, p => p[0] === edgeX && p[1] >= g.y && p[1] <= g.y + g.h));
        const pts = dedupePts([[px, s.y + s.h], [px, yb], [gx, yb], [gx, gy], [edgeX, gy]]);
        return { pts, blocked: nodes.some(n => n !== s && n !== g && polyHits(pts, inflate(n, 4))) };
      };
      const left = tryGutter('L'), choice = left.blocked ? tryGutter('R') : left;
      blocked = choice.blocked;
      allEdges.push({ id: cycle.id, from: cycle.from, to: cycle.to, pts: choice.pts, hops: [], label: 'CICLO', color: skin.accent, marker: 'arrow-accent', w: 1.4, dash: '5,4' });
    }
    return { routed, allEdges, warns, blocked };
  };
  let chosen = null;
  for (const tweak of cycle && byId[cycle.to] ? [null, 'first', 'last'] : [null]) {            // the cycle's target needs a free side: try it first / last in its row
    const lv = levels.map(r => r.slice());
    if (tweak) { const row = lv[rank[cycle.to]]; row.splice(row.indexOf(cycle.to), 1); if (tweak === 'first') row.unshift(cycle.to); else row.push(cycle.to); }
    const res = layAndRoute(lv);
    if (!chosen || !res.blocked) chosen = { ...res, lv };
    if (!res.blocked) break;
  }
  const { allEdges } = chosen;
  chosen.lv.forEach((row, r) => { levels[r] = row; });
  layAndRoute(levels);
  warnings.push(...chosen.warns);
  if (chosen.blocked) warnings.push('El ciclo pasa por detrás de un nodo: reordena los nodos.');
  if (cycle && !(byId[cycle.from] && byId[cycle.to])) warnings.push('El ciclo no se pudo dibujar.');
  const xs = [...nodes.map(n => n.x + n.w), ...allEdges.flatMap(e => e.pts.map(p => p[0]))], bottom = Math.max(48, ...nodes.map(n => n.y + n.h), ...allEdges.flatMap(e => e.pts.map(p => p[1]))) + 24;
  const Wc = Math.max(W, ceil4(Math.max(0, ...xs) + 40));
  let body = '        <!-- Rank labels -->\n';
  levels.forEach((row, r) => { body += `        ${mono(40, 72 + r * 120 + 32, `NIVEL ${r}`, skin.muted, 8, undefined, '0.18em')}\n`; });
  body += '        <!-- Arrows first (behind boxes) -->\n' + drawEdges(allEdges) + '\n';
  const placed = placeLabels(skin, allEdges, nodes);
  if (placed.markup.length) body += '\n        <!-- Arrow labels -->\n' + placed.markup.join('\n') + '\n\n';
  if (placed.missed.length) warnings.push('La etiqueta del ciclo no cabe sin tapar otra cosa: separa los nodos.');
  for (const n of nodes) {
    const leaf = !edges.some(e => e.from === n.id), kind = n.external ? 'external' : leaf ? 'store' : 'backend', tr = lib.treatment(skin, kind);
    const badgeText = `${fanIn(n.id)} IN`;
    body += box(skin, { x: n.x, y: n.y, w: n.w, h: n.h, fill: kind === 'backend' ? NODE_FILL(skin) : tr.fill, stroke: tr.stroke, tag: n.tag || (n.external ? 'EXT' : 'PKG'), tagStroke: tr.tagStroke, tagText: tr.tagText, name: n.name, sub: n.sub,
      badge: { text: badgeText, w: Math.max(28, ceil4(monoW(badgeText, 7, 0.08) + 8)), stroke: skin.inkA(0.4), fill: skin.ink } }) + '\n';
  }
  const items = [{ fill: NODE_FILL(skin), stroke: skin.ink, label: 'Paquete interno' }];
  if (nodes.some(n => n.external)) items.push({ ...lib.treatmentSwatch(skin, 'external'), label: 'Externo / tercero' });
  if (nodes.some(n => !n.external && !edges.some(e => e.from === n.id))) items.push({ ...lib.treatmentSwatch(skin, 'store'), label: 'Hoja (sin salidas)' });
  if (cycle) items.push({ arrow: true, dash: true, color: skin.accent, marker: 'arrow-accent', label: 'Ciclo (arista de retorno)' });
  const legendY = ceil4(bottom + 12), legend = legendStrip(skin, items, Wc, legendY);
  body += legend.markup;
  const H = legendY + 44 + legend.rows * 20;
  const svg = shell(skin, input, 'Grafo de dependencias', `Grafo de dependencias con ${nodes.length} nodos y ${edges.length} relaciones${cycle ? ', con un ciclo resaltado' : ''}.`, Wc, H, body);
  return finish(Wc, H, warnings, svg, input);
}

KINDS_GRAPHS.dependency = {
  label: 'Grafo de dependencias', group: 'graphs', render: renderDependency,
  sample: { kind: 'dependency', title: 'Dependencias del monorepo', eyebrow: 'Dependencias · Diagram Design', desc: 'Grafo de dependencias de un monorepo en cuatro niveles; shared-types concentra cuatro dependientes y utils vuelve a shared-types formando el único ciclo.',
    nodes: [
      { id: 'web', name: 'web', sub: 'apps/web', tag: 'APP' }, { id: 'admin', name: 'admin', sub: 'apps/admin', tag: 'APP' },
      { id: 'api', name: 'api', sub: 'services/api', tag: 'SVC' }, { id: 'ui', name: 'ui-kit', sub: 'packages/ui-kit', tag: 'PKG' },
      { id: 'types', name: 'shared-types', sub: 'packages/shared-types', tag: 'PKG' }, { id: 'db', name: 'db', sub: 'services/db', tag: 'SVC' },
      { id: 'tokens', name: 'tokens', sub: 'packages/tokens', tag: 'PKG' }, { id: 'utils', name: 'utils', sub: 'packages/utils', tag: 'PKG' }, { id: 'zod', name: 'zod', sub: 'v3.23 · npm', tag: 'EXT', kind: 'external' },
    ],
    edges: [
      { from: 'web', to: 'api' }, { from: 'web', to: 'ui' }, { from: 'admin', to: 'api' }, { from: 'admin', to: 'ui' },
      { from: 'api', to: 'types' }, { from: 'api', to: 'db' }, { from: 'ui', to: 'types' }, { from: 'db', to: 'types' },
      { from: 'types', to: 'utils' }, { from: 'types', to: 'zod' }, { from: 'ui', to: 'tokens' }, { from: 'utils', to: 'types', back: true },
    ] },
  spec: { fields: [],
    lists: [
      { key: 'nodes', title: 'Paquetes / servicios', hint: 'Máx. 9. El nivel se calcula solo por profundidad de dependencia.', max: 9, blank: { name: 'paquete', sub: '', tag: 'PKG', kind: 'internal' },
        cols: [{ key: 'name', label: 'Nombre', max: 22 }, { key: 'sub', label: 'Ruta / versión', short: 'Ruta', max: 26 }, { key: 'tag', label: 'Etiqueta', short: 'Tag', max: 4 }, { key: 'kind', label: 'Tipo', type: 'select', options: [['internal', 'Interno'], ['external', 'Externo / tercero']] }] },
      { key: 'edges', title: 'Dependencias (de → depende de)', hint: 'Máx. 14. Marca como «retorno» la arista que cierra el ciclo (solo una).', max: 14, blank: { from: '', to: '', back: false },
        cols: [{ key: 'from', label: 'Depende', type: 'ref', ref: 'nodes' }, { key: 'to', label: 'De', type: 'ref', ref: 'nodes' }, { key: 'back', label: 'Retorno (ciclo)', short: 'Ciclo', type: 'check' }] },
    ] },
};

/* ================================================================== data-flow + process (references/type-data-flow.md, type-process.md) */
// Both types are lane x step matrices: parametric geometry, 100x64 cells, right-exit -> top/bottom-entry connectors.
const CHIP_CODES = { LS: ['Lista · tarea', '#7c8f6f', '#9caf8f'], DB: ['Registros · dataset', '#5e7a9b', '#82a0c0'], TB: ['Tabla', '#b8915a', '#d3ad7a'], FL: ['Archivo · documento', '#9c6b50', '#b88670'], WB: ['Web · público', '#6e6479', '#8d8298'] };
const CONCERNS = { '#b85450': 'Seguridad · Gobierno', '#5a7d9a': 'Calidad · Observabilidad', '#7a8c47': 'Productos de datos · Publicación', '#8c6d3f': 'Respaldo · Archivo' };
const CONCERN_OPTIONS = [['', 'Ninguno'], ...Object.entries(CONCERNS).map(([hex, label]) => [hex, label])];
const CHIP_OPTIONS = [['', '—'], ...Object.entries(CHIP_CODES).map(([code, v]) => [code, `${code} · ${v[0]}`])];
const splitName = name => {
  const text = String(name ?? '').toUpperCase().trim();
  if (text.includes('|')) return text.split('|').slice(0, 2).map(x => x.trim());
  if (text.length <= 12 || !text.includes(' ')) return [text];
  const mid = text.length / 2, cut = [...text.matchAll(/ /g)].map(m => m.index).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0];
  return [text.slice(0, cut), text.slice(cut + 1)];
};

function renderMatrix(input, skinName, V) {
  const prepared = prep(input, { lanes: { id: 'l' }, steps: { id: 'p' }, nodes: { id: 'n', refs: ['lane', 'step'] }, arrows: { refs: ['from', 'to'] } }); input = prepared.model;
  const skin = skinOf(skinName), warnings = [], dark = skin.dark, df = V.id === 'data-flow';
  if (prepared.dup) warnings.push(DUP_WARNING);
  const lanes = WARN_NODES(arr(input.lanes).filter(l => l && String(l.name ?? '').trim()), V.maxLanes, 'carriles', warnings).map((l, i) => ({ id: l.id ?? `l${i + 1}`, name: l.name, lines: splitName(l.name).map(x => clip(x, 14)), key: clip(l.key || String(l.name).replace(/[^A-Za-zÁÉÍÓÚÑ]/g, '').slice(0, 3), 3).toUpperCase() }));
  const steps = WARN_NODES(arr(input.steps).filter(x => x && String(x.label ?? '').trim()), V.maxSteps, 'pasos', warnings).map((x, i) => ({ id: x.id ?? `p${i + 1}`, label: clip(x.label, 10).toUpperCase(), number: df ? String(i + 1).padStart(2, '0') : String(i + 1), focal: !!x.focal }));
  const laneIdx = Object.fromEntries(lanes.map((l, i) => [l.id, i])), stepIdx = Object.fromEntries(steps.map((x, i) => [x.id, i]));
  const cells = new Set(), nodes = [];
  for (const [i, n] of arr(input.nodes).entries()) {
    if (!n || !(n.lane in laneIdx) || !(n.step in stepIdx) || !String(n.name ?? '').trim()) continue;
    const key = `${laneIdx[n.lane]}|${stepIdx[n.step]}`;
    if (cells.has(key)) { warnings.push(`Dos nodos en la misma celda (${lanes[laneIdx[n.lane]].name} · ${steps[stepIdx[n.step]].label}): solo se dibuja el primero.`); continue; }
    cells.add(key); nodes.push({ id: n.id ?? `n${i + 1}`, k: laneIdx[n.lane], j: stepIdx[n.step], title: clip(n.name, 22), sub: clip(n.sub, 22), tool: clip(n.tool, df ? 22 : 20), chipIn: CHIP_CODES[n.chipIn] ? n.chipIn : '', chipOut: CHIP_CODES[n.chipOut] ? n.chipOut : '', color: hexOk(n.color) ? n.color : '', focal: !!n.focal });
  }
  const seenFocal = { step: false, node: false };
  steps.forEach(x => { if (x.focal) { if (seenFocal.step) x.focal = false; seenFocal.step = true; } });
  nodes.forEach(n => { if (n.focal) { if (seenFocal.node) n.focal = false; seenFocal.node = true; } if (n.focal) n.color = ''; });
  if (!steps.some(x => x.focal) || !nodes.some(n => n.focal)) warnings.push('La skill pide exactamente un paso focal, un nodo focal y su flecha: falta alguno.');
  const colored = nodes.filter(n => n.color);
  if (colored.length > 3) warnings.push(`Más de 3 elementos con color propio (${colored.length}): la señal se fragmenta.`);
  const nodeById = Object.fromEntries(nodes.map(n => [n.id, n]));
  const GEO = { labelW: 140, slot: 112, right: 28, header: 36, laneH: 80, nodeW: 100, nodeH: 64 };
  const cx = j => GEO.labelW + j * GEO.slot + (df ? 56 : 58);
  const pos = n => ({ x: cx(n.j) - 50, y: GEO.header + n.k * GEO.laneH + 8, w: 100, h: 64 });
  nodes.forEach(n => Object.assign(n, pos(n)));
  const hasColor = colored.length > 0, usesChips = nodes.some(n => n.chipIn || n.chipOut);
  const W = GEO.labelW + Math.max(steps.length, 1) * GEO.slot + GEO.right, legendTop = GEO.header + Math.max(lanes.length, 1) * GEO.laneH, legendH = hasColor ? 100 : 80, H = legendTop + legendH;
  const lighter = hex => (dark ? lighten(hex) : hex);
  // arrows
  const focalNode = nodes.find(n => n.focal);
  const arrows = arr(input.arrows).filter(a => a && nodeById[a.from] && nodeById[a.to] && a.from !== a.to).slice(0, 14).map((a, i) => {
    let style = ['normal', 'trigger', 'accent', 'link'].includes(a.style) ? a.style : 'normal';
    if (!df && focalNode && (a.from === focalNode.id || a.to === focalNode.id) && style !== 'trigger') style = 'accent';
    if (!df && style === 'link') style = 'normal';
    return { id: `a${String(i + 1).padStart(2, '0')}`, from: nodeById[a.from], to: nodeById[a.to], style, label: (df ? style === 'accent' : true) ? clip(a.label, 14).toUpperCase() : '' };
  });
  if (df && arrows.filter(a => a.style === 'accent').length !== 1) warnings.push('La skill pide exactamente una flecha de acento (el traspaso focal entre roles).');
  const colorOf = st => (st === 'accent' ? skin.accent : st === 'link' ? skin.link : skin.muted);
  const markerOf = st => (st === 'accent' ? 'arrow-accent' : st === 'link' ? 'arrow-link' : st === 'trigger' && !df ? 'arrow-sm' : 'arrow');
  const widthOf = st => (st === 'accent' ? (df ? 1.2 : 1.2) : 1);
  // ports: right edge of the source and top/bottom edge of the target are fanned 14px apart
  const out = {}, inn = {};
  arrows.forEach(a => {
    a.mode = a.from.k === a.to.k ? (a.to.j === a.from.j + 1 ? 'line' : 'detour') : a.to.j === a.from.j ? 'same' : a.to.j > a.from.j ? 'elbow' : 'back';
    a.down = a.to.k > a.from.k;
    if (a.mode === 'elbow') { (out[a.from.id] ||= []).push(a); (inn[`${a.to.id}|${a.down ? 'T' : 'B'}`] ||= []).push(a); }
    else if (a.mode === 'back') { (inn[`${a.to.id}|${a.down ? 'T' : 'B'}`] ||= []).push(a); }
  });
  const spread = (list, centre, lo, hi, keyFn) => { list.sort((p, q) => keyFn(p) - keyFn(q)); list.forEach((a, i) => { a._off = Math.max(lo - centre, Math.min(hi - centre, (i - (list.length - 1) / 2) * 14)); }); };
  Object.entries(out).forEach(([id, list]) => { const n = nodeById[id]; spread(list, n.y + 32, n.y + 12, n.y + 52, a => a.to.y); list.forEach(a => { a.sy = n.y + 32 + a._off; }); });
  Object.entries(inn).forEach(([key, list]) => { const n = nodeById[key.split('|')[0]]; spread(list, n.x + 50, n.x + 20, n.x + 80, a => a.from.x); list.forEach(a => { a.dx = n.x + 50 + a._off; }); });
  for (const a of arrows) {
    const S = a.from, D = a.to, cy = S.y + 32;
    if (a.mode === 'line') a.pts = [[S.x + 100, cy], [D.x, cy]];
    else if (a.mode === 'same') a.pts = a.down ? [[S.x + 50, S.y + 64], [D.x + 50, D.y]] : [[S.x + 50, S.y], [D.x + 50, D.y + 64]];
    else if (a.mode === 'elbow') a.pts = [[S.x + 100, a.sy], [a.dx, a.sy], [a.dx, a.down ? D.y : D.y + 64]];
    else if (a.mode === 'back') a.pts = [[S.x, cy], [a.dx ?? D.x + 50, cy], [a.dx ?? D.x + 50, a.down ? D.y : D.y + 64]];
    else { const yb = S.y + 64 + 4, x1 = S.x + 106; a.pts = [[S.x + 100, cy], [x1, cy], [x1, yb], [D.x + 50, yb], [D.x + 50, D.y + 64]]; warnings.push('Una flecha salta celdas de su mismo carril y rodea por debajo.'); }
    a.pts = simplifyOrtho(a.pts);
  }
  // parallel vertical runs closer than 12px get nudged apart (the last run of the later arrow)
  for (let pass = 0; pass < 4; pass++) arrows.forEach(a => arrows.forEach(b => {
    if (a === b || a.id > b.id || a.pts.length < 3 || b.pts.length < 3) return;
    const va = [a.pts[a.pts.length - 2], a.pts[a.pts.length - 1]], vb = [b.pts[b.pts.length - 2], b.pts[b.pts.length - 1]];
    if (va[0][0] !== va[1][0] || vb[0][0] !== vb[1][0] || Math.abs(va[0][0] - vb[0][0]) >= 12) return;
    if (Math.min(Math.max(va[0][1], va[1][1]), Math.max(vb[0][1], vb[1][1])) - Math.max(Math.min(va[0][1], va[1][1]), Math.min(vb[0][1], vb[1][1])) <= 4) return;
    const D = b.to, nx = vb[0][0] + (vb[0][0] >= va[0][0] ? 14 : -14);
    if (nx >= D.x + 12 && nx <= D.x + 88) { b.pts[b.pts.length - 2] = [nx, b.pts[b.pts.length - 2][1]]; b.pts[b.pts.length - 1] = [nx, b.pts[b.pts.length - 1][1]]; }
  }));
  bridge(arrows);
  const boxes = nodes.map(n => ({ x: n.x, y: n.y, w: n.w, h: n.h }));
  if (arrows.some(a => nodes.some(n => n !== a.from && n !== a.to && polyHits(a.pts, inflate(n, -1))))) warnings.push('Una flecha pasa por detrás de un nodo: mueve los pasos para evitarlo.');
  // ---- drawing
  const slug = slugify(input.title || (df ? 'flujo-de-datos' : 'proceso'));
  let body = extraMarkers(skin, [['arrow-sm', skin.muted, true]]) + dotGrid(skin, slug, W, H);
  lanes.forEach((l, k) => { if (k % 2 === 0) body += `        <rect x="${df ? 0 : GEO.labelW}" y="${GEO.header + k * GEO.laneH}" width="${df ? W : W - GEO.labelW}" height="${GEO.laneH}" fill="${skin.inkA(dark ? 0.025 : 0.018)}"/>\n`; });
  const hair = skin.inkA(0.12);
  body += '\n        <!-- Header and lane structure -->\n';
  for (let k = 0; k <= lanes.length; k++) body += `        <line x1="0" y1="${GEO.header + k * GEO.laneH}" x2="${W}" y2="${GEO.header + k * GEO.laneH}" stroke="${hair}" stroke-width="0.8"/>\n`;
  body += `        <line x1="${GEO.labelW}" y1="${GEO.header}" x2="${GEO.labelW}" y2="${legendTop}" stroke="${df ? hair : skin.inkA(dark ? 0.22 : 0.2)}" stroke-width="${df ? 0.8 : 1}"/>\n`;
  body += '        <g aria-label="Pasos">\n';
  steps.forEach((x, j) => {
    const w = df ? 32 : x.number.length >= 2 ? 20 : 16, c = cx(j), chipY = df ? 6 : 8, fill = x.focal ? skin.accentA(dark ? 0.22 : 0.2) : skin.inkA(0.12), text = x.focal ? skin.accent : skin.ink;
    body += `          <rect x="${c - w / 2}" y="${chipY}" width="${w}" height="16" rx="8" fill="${fill}"/>${mono(c, chipY + (df ? 8 : 11), x.number, text, 7, 'middle').replace('font-family', 'font-weight="600" font-family')}${mono(c, df ? 29 : 32, x.label, x.focal ? skin.accent : skin.muted, df ? 7 : 6, 'middle', '0.12em')}\n`;
  });
  body += '        </g>\n        <g aria-label="Carriles">\n';
  lanes.forEach((l, k) => {
    const mid = GEO.header + k * GEO.laneH + 40, ys = l.lines.length === 1 ? [mid + 4] : df ? [mid - 4, mid + 8] : [mid - 4, mid + 4];
    l.lines.forEach((line, i) => { body += `          ${mono(70, ys[i], line, skin.muted, 8, 'middle', df ? '0.14em' : '0.08em')}\n`; });
  });
  body += '        </g>\n\n        <!-- Connectors first; every route is an orthogonal path with r=8 elbows -->\n';
  body += drawEdges(arrows.map(a => ({ ...a, color: colorOf(a.style), marker: markerOf(a.style), w: widthOf(a.style), dash: a.style === 'trigger' ? '4,3' : '' }))) + '\n';
  const placed = placeLabels(skin, arrows.filter(a => a.label).map(a => ({ ...a, color: colorOf(a.style) })), boxes, {});
  if (placed.markup.length) body += placed.markup.join('\n') + '\n';
  if (placed.missed.length) warnings.push('Una etiqueta de flecha no cabe sin tapar otra cosa.');
  const nodeFill = skin.dark ? skin.inkA(0.04) : df ? skin.paper : '#ffffff', nodeStroke = skin.inkA(dark ? 0.2 : 0.25);
  const chip = (x, y, code) => `<rect x="${x}" y="${y}" width="16" height="8" rx="${df ? 3 : 2}" fill="${dark ? CHIP_CODES[code][2] : CHIP_CODES[code][1]}"/>${mono(x + 8, y + 6, code, '#ffffff', 5, 'middle').replace('font-family', 'font-weight="700" font-family')}`;
  for (const n of nodes) {
    const lane = lanes[n.k], c = n.x + 50, C = n.color ? lighter(n.color) : '';
    const fill = n.focal ? skin.accentA(dark ? 0.12 : df ? 0.07 : 0.08) : C ? rgbaOf(C, dark ? 0.1 : 0.06) : nodeFill, stroke = n.focal ? skin.accent : C ? rgbaOf(C, dark ? 0.45 : 0.35) : nodeStroke;
    body += `        <!-- ${esc(lane.name)} · ${esc(n.title)} -->\n        <rect x="${n.x}" y="${n.y}" width="100" height="64" rx="6" fill="${skin.paper}"/>\n        <rect x="${n.x}" y="${n.y}" width="100" height="64" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="${n.focal ? 1.2 : 1}"/>\n`;
    const roleFill = n.focal ? skin.accentA(0.2) : C ? rgbaOf(C, dark ? 0.22 : 0.18) : skin.inkA(0.12), roleText = n.focal ? skin.accent : C || skin.ink;
    body += `        <rect x="${n.x + 4}" y="${n.y + 4}" width="${df ? 18 : 20}" height="10" rx="${df ? 3 : 2}" fill="${roleFill}"/>${mono(n.x + 4 + (df ? 9 : 10), n.y + 12, lane.key, roleText, 6, 'middle').replace('font-family', 'font-weight="600" font-family')}\n`;
    body += `        ${t(c, n.y + (df ? 23 : 26), n.title, { size: Math.max(7.5, Math.min(9, Math.floor(92 / (0.6 * Math.max(1, n.title.length)) * 10) / 10)), weight: 600, fill: C || skin.ink, anchor: 'middle' })}\n`;
    if (n.sub) body += `        ${mono(c, n.y + (df ? 35 : 40), n.sub, skin.muted, 6.5, 'middle')}\n`;
    if (n.tool) body += `        ${mono(c, n.y + (df ? 47 : 52), n.tool, skin.soft, 6.5, 'middle')}\n`;
    if (n.chipIn) body += `        ${chip(n.x + 4, n.y + 54, n.chipIn)}\n`;
    if (n.chipOut) body += `        ${chip(n.x + 80, n.y + 54, n.chipOut)}\n`;
  }
  // legend: STEPS / DATA TYPE / [CONCERN] / FLOW
  const rowY = [legendTop + 17, legendTop + 38, legendTop + 59, legendTop + 80];
  let ri = 0;
  const label = (text, y) => `        ${mono(164, y, text, skin.muted, 7, 'end', '0.12em')}\n`;
  body += '\n        <!-- Legend -->\n' + label('PASOS', rowY[ri]);
  let lx = 180;
  steps.forEach(x => {
    const fill = x.focal ? skin.accentA(dark ? 0.22 : 0.2) : skin.inkA(0.12);
    body += `        <rect x="${lx}" y="${rowY[ri] - 9}" width="24" height="12" rx="6" fill="${fill}"/>${mono(lx + 12, rowY[ri] - 1, x.number, x.focal ? skin.accent : skin.ink, 7, 'middle')}${t(lx + 32, rowY[ri], x.label[0] + x.label.slice(1).toLowerCase(), { size: 7, fill: x.focal ? skin.accent : skin.muted })}\n`;
    lx += 32 + sansW(x.label, 7) + 28;
  });
  ri++;
  body += label('TIPO DE DATO', rowY[ri]);
  lx = 180;
  const usedCodes = Object.keys(CHIP_CODES).filter(code => nodes.some(n => n.chipIn === code || n.chipOut === code));
  usedCodes.forEach(code => { body += `        ${chip(lx, rowY[ri] - 8, code)}${t(lx + 22, rowY[ri], CHIP_CODES[code][0], { size: 7, fill: skin.muted })}\n`; lx += 22 + sansW(CHIP_CODES[code][0], 7) + 24; });
  if (usesChips) { const hint = 'izq. = entrada · der. = salida', hw = sansW(hint, 7); body += `        ${t(lx + 8 + hw > W - 12 ? W - 12 : lx + 8, rowY[ri], hint, { size: 7, fill: skin.muted, anchor: lx + 8 + hw > W - 12 ? 'end' : undefined })}\n`; }
  else body += `        ${t(lx, rowY[ri], 'Sin tipos de dato declarados', { size: 7, fill: skin.muted })}\n`;
  ri++;
  if (hasColor) {
    body += label('ÁMBITO', rowY[ri]); lx = 180;
    [...new Set(colored.map(n => n.color))].forEach(hex => { const lab = CONCERNS[hex] || 'Personalizado', C = lighter(hex); body += `        <rect x="${lx}" y="${rowY[ri] - 9}" width="16" height="10" rx="2" fill="${rgbaOf(C, dark ? 0.1 : 0.06)}" stroke="${rgbaOf(C, dark ? 0.45 : 0.35)}"/>${t(lx + 22, rowY[ri], lab, { size: 7, fill: skin.muted })}\n`; lx += 22 + sansW(lab, 7) + 28; });
    if (focalNode) body += `        <rect x="${lx}" y="${rowY[ri] - 9}" width="16" height="10" rx="2" fill="${skin.accentA(0.08)}" stroke="${skin.accent}"/>${t(lx + 22, rowY[ri], 'Foco', { size: 7, fill: skin.muted })}\n`;
    ri++;
  }
  body += label('FLUJO', rowY[ri]); lx = 180;
  const styleNames = df ? { normal: 'Traspaso estándar', trigger: 'Disparo de gobierno', accent: 'Traspaso focal', link: 'Salida publicada' } : { normal: 'Traspaso secuencial', trigger: 'Disparo / orquestación', accent: 'Traspaso crítico' };
  [...new Set(arrows.map(a => a.style))].forEach(st => {
    body += `        <line x1="${lx}" y1="${rowY[ri] - 3}" x2="${lx + 24}" y2="${rowY[ri] - 3}" stroke="${colorOf(st)}" stroke-width="${widthOf(st)}"${st === 'trigger' ? ' stroke-dasharray="4,3"' : ''} marker-end="url(#${markerOf(st)})"/>${t(lx + 32, rowY[ri], styleNames[st], { size: 7, fill: skin.muted })}\n`;
    lx += 32 + sansW(styleNames[st], 7) + 28;
  });
  const svg = shell(skin, input, df ? 'Flujo de datos por roles' : 'Proceso multi-actor', `${df ? 'Flujo de datos' : 'Proceso'} con ${lanes.length} carriles, ${steps.length} pasos y ${nodes.length} nodos.`, W, H, body);
  return finish(W, H, warnings, svg, input);
}
const rgbaOf = (hex, a) => lib.rgba(hex, a);

const MATRIX_SPEC = (maxNodes, kindLabel) => ({ fields: [],
  lists: [
    { key: 'lanes', title: 'Carriles (roles / actores)', hint: 'Del carril de arriba al de abajo. «Clave» = 3 letras que se repiten en cada nodo; use | para partir el nombre en dos líneas.', max: kindLabel.maxLanes, blank: { name: 'ROL', key: '' },
      cols: [{ key: 'name', label: 'Nombre', max: 28 }, { key: 'key', label: 'Clave (3 letras)', short: 'Clave', max: 3 }] },
    { key: 'steps', title: 'Pasos (columnas, de izquierda a derecha)', hint: 'Un solo paso focal.', max: kindLabel.maxSteps, blank: { label: 'PASO', focal: false },
      cols: [{ key: 'label', label: 'Etiqueta', max: 10 }, { key: 'focal', label: 'Focal', type: 'check' }] },
    { key: 'nodes', title: 'Nodos (una celda carril × paso)', hint: 'Las celdas vacías no se dibujan. Un solo nodo focal; el color propio se limita a 3.', max: maxNodes, blank: { name: 'Tarea', sub: '', tool: '', lane: '', step: '', chipIn: '', chipOut: '', color: '', focal: false },
      cols: [{ key: 'name', label: 'Título', max: 22 }, { key: 'lane', label: 'Carril', type: 'ref', ref: 'lanes' }, { key: 'step', label: 'Paso', type: 'ref', ref: 'steps' }, { key: 'sub', label: 'Entrada → salida', short: 'Subtítulo', max: 22 }, { key: 'tool', label: 'Herramienta', short: 'Herram.', max: 22 },
        { key: 'chipIn', label: 'Dato de entrada', short: 'In', type: 'select', options: CHIP_OPTIONS }, { key: 'chipOut', label: 'Dato de salida', short: 'Out', type: 'select', options: CHIP_OPTIONS }, { key: 'color', label: 'Color propio', short: 'Color', type: 'select', options: CONCERN_OPTIONS }, { key: 'focal', label: 'Focal', type: 'check' }] },
    { key: 'arrows', title: 'Flechas', hint: 'Salen por la derecha y entran por arriba o abajo del destino.', max: 14, blank: { from: '', to: '', style: 'normal', label: '' },
      cols: [{ key: 'from', label: 'De', type: 'ref', ref: 'nodes' }, { key: 'to', label: 'A', type: 'ref', ref: 'nodes' }, { key: 'style', label: 'Estilo', type: 'select', options: kindLabel.styles }, { key: 'label', label: 'Etiqueta (solo la focal)', short: 'Etiqueta', max: 14 }] },
  ] });

KINDS_GRAPHS['data-flow'] = {
  label: 'Flujo de datos por roles', group: 'graphs', render: (m, s) => renderMatrix(m, s, { id: 'data-flow', maxLanes: 4, maxSteps: 6 }),
  sample: { kind: 'data-flow', title: 'Flujo de datos de analítica por rol', eyebrow: 'Flujo de datos · Diagram Design', desc: 'Una ingeniera de datos ingiere y almacena datos de comercio, un científico los transforma y modela y un analista publica el panel.',
    lanes: [{ id: 'eng', name: 'Ingeniería de datos', key: 'ENG' }, { id: 'sci', name: 'Ciencia de datos', key: 'SCI' }, { id: 'anl', name: 'Analista', key: 'ANL' }],
    steps: [{ id: 's1', label: 'Ingesta' }, { id: 's2', label: 'Almacén' }, { id: 's3', label: 'Transformar', focal: true }, { id: 's4', label: 'Curar' }, { id: 's5', label: 'Publicar' }],
    nodes: [
      { id: 'n1', name: 'Captura eventos', sub: 'tienda → lotes', tool: 'NiFi · ingesta', lane: 'eng', step: 's1', chipIn: 'LS', chipOut: 'DB' }, { id: 'n2', name: 'Aterriza registros', sub: 'eventos · pedidos', tool: 'Almacén de objetos', lane: 'eng', step: 's2', chipIn: 'DB', chipOut: 'DB' },
      { id: 'n3', name: 'Limpia y modela', sub: 'crudo → tabla fiable', tool: 'Trino · notebooks', lane: 'sci', step: 's3', chipIn: 'DB', chipOut: 'TB', focal: true }, { id: 'n4', name: 'Cura métricas', sub: 'conversión · ingreso', tool: 'Trino SQL', lane: 'sci', step: 's4', chipIn: 'TB', chipOut: 'TB' },
      { id: 'n5', name: 'Publica panel', sub: 'métricas → decisiones', tool: 'Espacio BI', lane: 'anl', step: 's5', chipIn: 'TB', chipOut: 'FL' },
    ],
    arrows: [{ from: 'n1', to: 'n2', style: 'normal' }, { from: 'n2', to: 'n3', style: 'accent', label: 'tabla cruda' }, { from: 'n3', to: 'n4', style: 'normal' }, { from: 'n4', to: 'n5', style: 'link' }] },
  spec: MATRIX_SPEC(24, { maxLanes: 4, maxSteps: 6, styles: [['normal', 'Traspaso estándar'], ['trigger', 'Disparo (discontinua)'], ['accent', 'Traspaso focal (con etiqueta)'], ['link', 'Salida publicada']] }),
};

KINDS_GRAPHS.process = {
  label: 'Proceso multi-actor', group: 'graphs', render: (m, s) => renderMatrix(m, s, { id: 'process', maxLanes: 6, maxSteps: 12 }),
  sample: { kind: 'process', title: 'Cumplimiento de un pedido entre cuatro equipos', eyebrow: 'Proceso · Diagram Design', desc: 'Un pedido pasa por clientes, soporte, almacén y finanzas desde su realización hasta el cierre.',
    lanes: [{ id: 'cus', name: 'Cliente', key: 'CLI' }, { id: 'sup', name: 'Soporte', key: 'SOP' }, { id: 'whs', name: 'Almacén', key: 'ALM' }, { id: 'fin', name: 'Finanzas', key: 'FIN' }],
    steps: [{ id: 's1', label: 'Pedido' }, { id: 's2', label: 'Verificar' }, { id: 's3', label: 'Asignar', focal: true }, { id: 's4', label: 'Preparar' }, { id: 's5', label: 'Empacar' }, { id: 's6', label: 'Cobrar' }, { id: 's7', label: 'Recibir' }, { id: 's8', label: 'Cerrar' }],
    nodes: [
      { id: 'n1', name: 'Hace el pedido', sub: 'carrito → pedido', tool: 'tienda web', lane: 'cus', step: 's1', chipOut: 'DB' }, { id: 'n2', name: 'Verifica pedido', sub: 'pedido → validado', tool: 'mesa de ayuda', lane: 'sup', step: 's2', chipIn: 'DB', chipOut: 'DB' },
      { id: 'n3', name: 'Asigna existencias', sub: 'pedido → lista', tool: 'inventario', lane: 'whs', step: 's3', chipIn: 'DB', chipOut: 'LS', focal: true }, { id: 'n4', name: 'Prepara artículos', sub: 'lista → recogido', tool: 'lector de mano', lane: 'whs', step: 's4', chipIn: 'LS', chipOut: 'LS' },
      { id: 'n5', name: 'Empaca el pedido', sub: 'recogido → envío', tool: 'mesa de empaque', lane: 'whs', step: 's5', chipIn: 'LS', chipOut: 'FL' }, { id: 'n6', name: 'Registra el cobro', sub: 'envío → recibo', tool: 'pasarela de pago', lane: 'fin', step: 's6', chipIn: 'FL', chipOut: 'TB' },
      { id: 'n7', name: 'Recibe el envío', sub: 'recibo → confirmado', tool: 'portal entregas', lane: 'cus', step: 's7', chipIn: 'TB', chipOut: 'WB' }, { id: 'n8', name: 'Cierra el pedido', sub: 'confirmado → cerrado', tool: 'mesa de ayuda', lane: 'sup', step: 's8', chipIn: 'WB' },
    ],
    arrows: [{ from: 'n1', to: 'n2' }, { from: 'n2', to: 'n3' }, { from: 'n3', to: 'n4' }, { from: 'n4', to: 'n5' }, { from: 'n5', to: 'n6' }, { from: 'n6', to: 'n7' }, { from: 'n7', to: 'n8' }] },
  spec: MATRIX_SPEC(40, { maxLanes: 6, maxSteps: 12, styles: [['normal', 'Traspaso normal'], ['trigger', 'Disparo (discontinua)'], ['accent', 'Crítico (acento)']] }),
};

/* ================================================================== it-state (references/type-it-state.md) */
const KIND_OPTIONS = [['standard', 'Estándar'], ['focal', 'Foco (cuello de botella)'], ['external', 'Externo (discontinuo)']];

function renderItState(input, skinName = 'light') {
  const prepared = prep(input, { zones: { id: 'z' }, components: { id: 'c', refs: ['zone'] }, connectors: { refs: ['from', 'to'] }, footer: { id: 'f' } }); input = prepared.model;
  const skin = skinOf(skinName), warnings = [], dark = skin.dark, horizontal = input.orientation !== 'vertical';
  if (prepared.dup) warnings.push(DUP_WARNING);
  const zones = WARN_NODES(arr(input.zones).filter(z => z && String(z.name ?? '').trim()), 4, 'zonas', warnings).map((z, i) => ({ id: z.id ?? `z${i + 1}`, name: clip(z.name, 14).toUpperCase() }));
  const zoneIds = new Set(zones.map(z => z.id));
  let comps = arr(input.components).filter(c => c && zoneIds.has(c.zone) && String(c.name ?? '').trim()).map((c, i) => ({ id: c.id ?? `c${i + 1}`, zone: c.zone, name: clip(c.name, 30), sub: clip(c.sub, 34), sub2: clip(c.sub2, 34), icon: ICONS[c.icon] ? c.icon : '', kind: ['focal', 'external'].includes(c.kind) ? c.kind : 'standard', color: hexOk(c.color) ? c.color : '' }));
  if (comps.length > 16) { warnings.push('Más de 16 componentes: se dibujan los primeros 16 (divide en dos diagramas).'); comps = comps.slice(0, 16); }
  zones.forEach(z => { const n = comps.filter(c => c.zone === z.id); if (n.length > 5) { warnings.push(`La zona «${z.name}» tiene más de 5 componentes: se dibujan 5.`); n.slice(5).forEach(c => comps.splice(comps.indexOf(c), 1)); } });
  const focals = comps.filter(c => c.kind === 'focal'); if (focals.length > 2) { warnings.push('Más de 2 componentes focales: la narrativa se mezcla; el resto pasa a estándar.'); focals.slice(2).forEach(c => { c.kind = 'standard'; }); }
  comps.forEach(c => { if (c.kind === 'focal') c.color = ''; });
  const colored = comps.filter(c => c.color); if (colored.length > 3) warnings.push(`Más de 3 componentes con color propio (${colored.length}).`);
  const byId = Object.fromEntries(comps.map(c => [c.id, c]));
  const footers = WARN_NODES(arr(input.footer).filter(f => f && String(f.name ?? '').trim()), 3, 'barras de pie', warnings).map((f, i) => ({ id: f.id ?? `f${i + 1}`, name: clip(f.name, 30), sub: clip(f.sub, 56), icon: ICONS[f.icon] ? f.icon : '', color: hexOk(f.color) ? f.color : '' }));
  const heightOf = c => (c.sub2 ? (c.kind === 'focal' ? 68 : 72) : 56);
  const need = c => ceil4((c.icon ? 44 : 16) + Math.max(sansW(c.name, 12), monoW(c.sub, 10), monoW(c.sub2, 10)) + 16);
  const ZONE_Y = 52, GAP = 20, PAD = 16;
  // ---- placement
  let W, zoneRects = [];
  if (horizontal) {
    let x = PAD;
    zones.forEach((z, i) => {
      const mine = comps.filter(c => c.zone === z.id), cw = Math.max(176, ...mine.map(need)), padL = i ? 48 : 20, zw = padL + cw + 20;
      const sumH = mine.reduce((a, c) => a + heightOf(c), 0), gap = mine.length > 1 ? Math.max(32, Math.min(56, Math.floor((300 - sumH) / (mine.length - 1) / 4) * 4)) : 32;
      let y = ZONE_Y + 28; mine.forEach(c => { Object.assign(c, { x: x + padL, y, w: cw, h: heightOf(c) }); y += c.h + gap; });
      zoneRects.push({ ...z, x, y: ZONE_Y, w: zw, h: Math.max(300, y - gap + 28 - ZONE_Y) }); x += zw + GAP;
    });
    W = Math.max(960, ceil4(x - GAP + PAD));
    const zh = Math.max(300, ...zoneRects.map(z => z.h)); zoneRects.forEach(z => { z.h = zh; });
  } else {
    const widest = Math.max(1, ...zones.map(z => comps.filter(c => c.zone === z.id).length)), cwAll = Math.max(216, ...comps.map(need));
    W = Math.max(960, ceil4(PAD * 2 + 40 + widest * cwAll + (widest - 1) * 88));
    let y = ZONE_Y;
    zones.forEach(z => {
      const mine = comps.filter(c => c.zone === z.id), rowH = Math.max(56, ...mine.map(heightOf)); let x = PAD + 20;
      mine.forEach(c => { Object.assign(c, { x, y: y + 28, w: cwAll, h: heightOf(c) }); x += cwAll + 88; });
      zoneRects.push({ ...z, x: PAD, y, w: W - 2 * PAD, h: 28 + rowH + 28 }); y += 28 + rowH + 28 + 28;
    });
  }
  const zoneBottom = zoneRects.length ? Math.max(...zoneRects.map(z => z.y + z.h)) : ZONE_Y + 360;
  // ---- connectors
  const forcedAccent = c => byId[c.from]?.kind === 'focal' || byId[c.to]?.kind === 'focal';
  const conns = arr(input.connectors).filter(c => c && byId[c.from] && byId[c.to] && c.from !== c.to).slice(0, 14).map((c, i) => {
    const style = forcedAccent(c) ? 'accent' : ['link', 'accent'].includes(c.style) ? c.style : 'neutral';
    return { id: `k${i + 1}`, from: c.from, to: c.to, label: clip(c.label, 10).toUpperCase(), dashed: !!c.dashed, style, color: style === 'accent' ? skin.accent : style === 'link' ? skin.link : skin.muted, marker: style === 'accent' ? 'arrow-accent' : style === 'link' ? 'arrow-link' : 'arrow', w: style === 'accent' ? 1.4 : style === 'link' ? 1.2 : 1, dash: c.dashed ? '4,3' : '' };
  });
  const routed = comps.length ? route(comps, conns) : [];
  if (routed.some(e => e.transit)) warnings.push('Un conector pasa por detrás de un componente: reordena los componentes.');
  const placed = placeLabels(skin, routed, comps, { size: 8, h: 16, ls: '0.08em', weight: 600, pad: 12 });
  if (placed.missed.length) warnings.push('Alguna etiqueta de conector no cabe sin tapar otra cosa: separa los componentes o acórtala.');
  // ---- footer + legend geometry
  const FOOT_H = 56, footTop = zoneBottom + 24, footBottom = footers.length ? footTop + footers.length * (FOOT_H + 8) - 8 : zoneBottom;
  const items = [];
  [...new Set(conns.map(c => c.style))].forEach(st => items.push({ arrow: true, color: st === 'accent' ? skin.accent : st === 'link' ? skin.link : skin.muted, marker: st === 'accent' ? 'arrow-accent' : st === 'link' ? 'arrow-link' : 'arrow', label: { link: 'Flujo de datos', accent: 'Punto de dolor', neutral: 'Conexión' }[st] }));
  if (conns.some(c => c.dashed)) items.push({ arrow: true, dash: true, color: skin.muted, marker: 'arrow', label: 'Manual / intermitente' });
  if (comps.some(c => c.kind === 'external')) items.push({ fill: NODE_FILL(skin), stroke: skin.muted, dash: '4,3', label: 'Externo' });
  if (comps.some(c => c.kind === 'focal')) items.push({ fill: skin.accentA(0.07), stroke: skin.accent, label: 'Cuello de botella' });
  [...new Set(colored.map(c => c.color))].forEach(hex => items.push({ fill: lib.rgba(dark ? lighten(hex) : hex, dark ? 0.1 : 0.06), stroke: lib.rgba(dark ? lighten(hex) : hex, 0.45), label: CONCERNS[hex] || 'Personalizado' }));
  const legendY = ceil4(footBottom + 16), legend = legendStrip(skin, items, W, legendY), H = legendY + 44 + legend.rows * 20;
  // ---- draw
  let body = '';
  zoneRects.forEach(z => {
    const lw = ceil4(monoW(z.name, 8, 0.14) + 12);
    body += `        <rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="8" fill="${skin.inkA(dark ? 0.04 : 0.02)}" stroke="${skin.inkA(dark ? 0.14 : 0.1)}" stroke-width="0.8"/>\n        <rect x="${z.x + 20}" y="${z.y - 8}" width="${lw}" height="16" fill="${skin.paper}"/>\n        ${mono(z.x + 24, z.y + 4, z.name, skin.inkA(0.4), 8, undefined, '0.14em')}\n`;
  });
  body += '\n        <!-- Connectors first; labels are source-bound with a perpendicular gap -->\n' + drawEdges(routed) + '\n';
  if (placed.markup.length) body += '\n' + placed.markup.join('\n') + '\n';
  const FILL = NODE_FILL(skin);
  for (const c of comps) {
    const C = c.color ? (dark ? lighten(c.color) : c.color) : '', focal = c.kind === 'focal', external = c.kind === 'external';
    const fill = focal ? skin.accentA(dark ? 0.12 : 0.07) : C ? lib.rgba(C, dark ? 0.1 : 0.06) : FILL, stroke = focal ? skin.accent : C ? lib.rgba(C, dark ? 0.55 : 0.45) : external ? skin.muted : dark ? skin.inkA(0.32) : skin.ink;
    body += `        <rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="6" fill="${skin.paper}"/>\n        <rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="${focal ? 1.4 : 1}"${external ? ' stroke-dasharray="4,3"' : ''}/>\n`;
    const tx = c.x + (c.icon ? 44 : 16), nameY = c.y + 26 + (c.h - 56) / 4;
    if (c.icon) body += `        ${icon(c.icon, c.x + 12, c.y + (c.h - 24) / 2, focal ? skin.accent : C || (external ? skin.muted : skin.ink))}\n`;
    body += `        ${t(tx, nameY, c.name, { size: 12, weight: 600, fill: C || skin.ink })}\n`;
    if (c.sub) body += `        ${mono(tx, nameY + 16, c.sub, focal ? skin.accent : skin.muted, 10)}\n`;
    if (c.sub2) body += `        ${mono(tx, nameY + 32, c.sub2, skin.muted, 10)}\n`;
  }
  footers.forEach((f, k) => {
    const y = footTop + k * (FOOT_H + 8), C = f.color ? (dark ? lighten(f.color) : f.color) : '';
    body += `        <rect x="${PAD}" y="${y}" width="${W - 2 * PAD}" height="${FOOT_H}" rx="8" fill="${C ? lib.rgba(C, dark ? 0.1 : 0.06) : skin.inkA(dark ? 0.05 : 0.03)}" stroke="${C ? lib.rgba(C, dark ? 0.45 : 0.35) : skin.inkA(dark ? 0.2 : 0.18)}" stroke-width="0.8"/>\n`;
    if (f.icon) body += `        ${icon(f.icon, PAD + 20, y + (FOOT_H - 24) / 2, C || skin.ink)}\n`;
    const tx = PAD + (f.icon ? 56 : 20);
    body += `        ${t(tx, y + 24, f.name, { size: 14, weight: 600, fill: C || skin.ink })}\n`;
    if (f.sub) body += `        ${mono(tx, y + 42, f.sub, skin.muted, 10)}\n`;
  });
  body += legend.markup;
  const svg = shell(skin, input, 'Estado actual de TI', `Panorama de TI con ${zones.length} zonas, ${comps.length} componentes y ${conns.length} conexiones.`, W, H, body);
  return finish(W, H, warnings, svg, input);
}

const ICON_SEL = { key: 'icon', label: 'Icono', type: 'select', options: ICON_OPTIONS };
KINDS_GRAPHS['it-state'] = {
  label: 'Estado actual de TI', group: 'graphs', render: renderItState,
  sample: { kind: 'it-state', orientation: 'horizontal', title: 'Panorama actual de TI de Northwind Retail', eyebrow: 'Estado actual de TI · Diagram Design', desc: 'Tres zonas muestran recolección, procesamiento y difusión a través de traspasos manuales de archivos.',
    zones: [{ id: 'z1', name: 'Recolección' }, { id: 'z2', name: 'Procesamiento' }, { id: 'z3', name: 'Difusión' }],
    components: [
      { id: 'pos', zone: 'z1', name: 'Exportes del punto de venta', sub: 'cada noche · CSV', icon: 'file' }, { id: 'web', zone: 'z1', name: 'Exporte de la tienda web', sub: 'pedidos · archivo plano', icon: 'file' },
      { id: 'sup', zone: 'z1', name: 'Listas de precios', sub: 'proveedor · XLSX', icon: 'file', kind: 'external' },
      { id: 'drive', zone: 'z2', name: 'Unidad compartida', sub: 'sin control de versiones', sub2: 'carpetas por departamento', icon: 'file', kind: 'focal' },
      { id: 'sheets', zone: 'z2', name: 'Traspasos en hojas', sub: 'libros locales · macros', sub2: 'conciliación manual', icon: 'desktop' },
      { id: 'rdbms', zone: 'z2', name: 'Base de datos local', sub: 'inventario · finanzas', icon: 'database', color: '#7a8c47' },
      { id: 'portal', zone: 'z3', name: 'Portal de reportes', sub: 'actualización manual', icon: 'desktop', kind: 'focal' }, { id: 'packs', zone: 'z3', name: 'Paquetes por correo', sub: 'semanal · PDF', icon: 'file' },
      { id: 'mgrs', zone: 'z3', name: 'Gerentes regionales', sub: '12 regiones de tienda', icon: 'users', kind: 'external' },
    ],
    connectors: [
      { from: 'pos', to: 'drive', label: 'CSV', style: 'link' }, { from: 'web', to: 'drive', label: 'EXPORT', style: 'link' }, { from: 'sup', to: 'drive', label: 'XLSX', style: 'link', dashed: true },
      { from: 'drive', to: 'sheets', label: 'COPIA', style: 'accent', dashed: true }, { from: 'sheets', to: 'rdbms', label: 'CARGA', style: 'neutral' },
      { from: 'sheets', to: 'portal', label: 'XLSX', style: 'accent' }, { from: 'portal', to: 'packs', label: 'PDF', style: 'link' }, { from: 'packs', to: 'mgrs', label: 'CORREO', style: 'link', dashed: true },
    ],
    footer: [] },
  spec: { fields: [{ key: 'orientation', label: 'Orientación', type: 'select', options: [['horizontal', 'Horizontal (zonas de izquierda a derecha)'], ['vertical', 'Vertical (zonas de arriba abajo)']] }],
    lists: [
      { key: 'zones', title: 'Zonas (fases o departamentos)', hint: 'De 2 a 4, en el orden de lectura.', max: 4, blank: { name: 'ZONA' }, cols: [{ key: 'name', label: 'Nombre', max: 14 }] },
      { key: 'components', title: 'Componentes', hint: 'Máx. 5 por zona y 16 en total. Foco ≤ 2 (cuello de botella); color propio ≤ 3.', max: 16, blank: { name: 'Componente', sub: '', sub2: '', zone: '', icon: '', kind: 'standard', color: '' },
        cols: [{ key: 'name', label: 'Nombre', max: 30 }, { key: 'zone', label: 'Zona', type: 'ref', ref: 'zones' }, { key: 'sub', label: 'Detalle', max: 34 }, { key: 'sub2', label: 'Detalle 2', short: 'Det. 2', max: 34 }, ICON_SEL,
          { key: 'kind', label: 'Tipo', type: 'select', options: KIND_OPTIONS }, { key: 'color', label: 'Color propio', short: 'Color', type: 'select', options: CONCERN_OPTIONS }] },
      { key: 'connectors', title: 'Conectores (traspasos de archivo)', hint: 'Si un extremo es focal, el conector va en acento automáticamente.', max: 14, blank: { from: '', to: '', label: '', style: 'neutral', dashed: false },
        cols: [{ key: 'from', label: 'De', type: 'ref', ref: 'components' }, { key: 'to', label: 'A', type: 'ref', ref: 'components' }, { key: 'label', label: 'Etiqueta', max: 10 },
          { key: 'style', label: 'Estilo', type: 'select', options: [['neutral', 'Neutro'], ['link', 'Flujo de datos'], ['accent', 'Punto de dolor']] }, { key: 'dashed', label: 'Discontinuo', short: 'Disc.', type: 'check' }] },
      { key: 'footer', title: 'Barras de pie (preocupaciones transversales)', hint: 'Hasta 3; sin conectores.', max: 3, blank: { name: 'Servicio', sub: '', icon: '', color: '' },
        cols: [{ key: 'name', label: 'Nombre', max: 30 }, { key: 'sub', label: 'Detalle', max: 56 }, ICON_SEL, { key: 'color', label: 'Color propio', short: 'Color', type: 'select', options: CONCERN_OPTIONS }] },
    ] },
};

/* ================================================================== dp-integration (references/type-dp-integration.md) */
function renderDpIntegration(input, skinName = 'light') {
  const prepared = prep(input, { sources: { id: 's' }, consumers: { id: 'c' }, components: { id: 'k' }, inlinks: { refs: ['from', 'to'] }, links: { refs: ['from', 'to'] }, outlinks: { refs: ['from', 'to'] }, footer: { id: 'f' } }); input = prepared.model;
  const skin = skinOf(skinName), warnings = [], dark = skin.dark;
  if (prepared.dup) warnings.push(DUP_WARNING);
  const side = (list, key) => WARN_NODES(arr(list).filter(n => n && String(n.name ?? '').trim()), 6, key, warnings).map((n, i) => ({ id: n.id ?? `${key[0]}${i + 1}`, name: clip(n.name, 18), sub: clip(n.sub, 24), icon: ICONS[n.icon] ? n.icon : '' }));
  const sources = side(input.sources, 'fuentes'), consumers = side(input.consumers, 'consumidores');
  const comps = WARN_NODES(arr(input.components).filter(c => c && String(c.name ?? '').trim()), 9, 'componentes de plataforma', warnings).map((c, i) => ({ id: c.id ?? `k${i + 1}`, name: clip(c.name, 28), sub: clip(c.sub, 36), role: clip(c.role, 8).toUpperCase(), icon: ICONS[c.icon] ? c.icon : '', kind: c.kind === 'bar' ? 'bar' : 'node', row: Math.max(1, Math.min(6, Number(c.row) || 1)), focal: !!c.focal, color: hexOk(c.color) ? c.color : '' }));
  const focals = comps.filter(c => c.focal);
  if (focals.length !== 2) warnings.push(`La skill pide exactamente 2 componentes focales (hay ${focals.length}): normalmente el almacén y el motor de consultas.`);
  focals.slice(2).forEach(c => { c.focal = false; });
  comps.forEach(c => { if (c.focal) c.color = ''; });
  if (comps.filter(c => c.color).length > 2) warnings.push('Más de 2 componentes con color propio: la señal se fragmenta.');
  const footers = WARN_NODES(arr(input.footer).filter(f => f && String(f.name ?? '').trim()), 3, 'barras de pie', warnings).map((f, i) => ({ id: f.id ?? `f${i + 1}`, name: clip(f.name, 30), sub: clip(f.sub, 60), icon: ICONS[f.icon] ? f.icon : '', color: hexOk(f.color) ? f.color : '' }));
  const sid = new Set(sources.map(s => s.id)), oid = new Set(consumers.map(c => c.id));
  const W = 1200, COL_TOP = 92, STRIDE = 88, ZONE_X = 260, ZONE_W = 696, ZONE_Y = 72, PAD = 16;
  const colH = Math.max(336, Math.max(sources.length, consumers.length) * STRIDE - 24);
  // ---- platform rows: grouped by row number; a bar owns its row, nodes of one row share it
  const rowNums = [...new Set(comps.map(c => c.row))].sort((a, b) => a - b);
  const rows = rowNums.map(n => { const mine = comps.filter(c => c.row === n), bar = mine.find(c => c.kind === 'bar'); if (bar && mine.length > 1) warnings.push(`La fila ${n} mezcla una barra con nodos: se dibuja solo la barra.`); return bar ? { bar, h: bar.focal ? 56 : 44 } : { nodes: mine.slice(0, 4), h: 72 }; });
  const primary = Math.max(0, rows.findIndex(r => r.nodes));
  let y = 0; const tops = [];
  rows.forEach((r, i) => { tops[i] = y; y += r.h + 16; });
  let shift = (COL_TOP + STRIDE + 32) - (tops[primary] + rows[primary]?.h / 2 || 0);
  shift = Number.isFinite(shift) ? shift : ZONE_Y + 44;
  if (shift < ZONE_Y + 28) shift = ZONE_Y + 28;
  const zoneH = Math.max(colH, Math.ceil((shift + y - 16 + 32 - ZONE_Y) / 4) * 4);
  rows.forEach((r, i) => {
    const top = tops[i] + shift;
    if (r.bar) Object.assign(r.bar, { x: ZONE_X + PAD, y: top, w: ZONE_W - 2 * PAD, h: r.h });
    else { const n = r.nodes.length, fit = Math.floor((ZONE_W - 2 * PAD - (n - 1) * 16) / n / 4) * 4, need = Math.max(...r.nodes.map(c => Math.max(sansW(c.name, 12), monoW(c.sub, 9)) + 32)), w = Math.max(160, Math.min(fit, lib.pickWidth(need), 240)); r.nodes.forEach((c, j) => { const cxj = ZONE_X + PAD + (ZONE_W - 2 * PAD) * (j + 0.5) / n; Object.assign(c, { x: Math.round((cxj - w / 2) / 4) * 4, y: top, w, h: r.h }); }); }
  });
  const placedComps = comps.filter(c => c.x !== undefined), cid = new Set(placedComps.map(c => c.id));
  sources.forEach((s, k) => Object.assign(s, { x: 40, y: COL_TOP + k * STRIDE, w: 160, h: 64 }));
  consumers.forEach((s, k) => Object.assign(s, { x: 1000, y: COL_TOP + k * STRIDE, w: 160, h: 64 }));
  // ---- links
  const compById = Object.fromEntries(placedComps.map(c => [c.id, c]));
  const STYLE = { primary: { color: skin.accent, marker: 'arrow-accent', w: 1.4, dash: '' }, secondary: { color: skin.muted, marker: 'arrow', w: 1.2, dash: '' }, federated: { color: skin.link, marker: 'arrow-link', w: 1, dash: '4,3' }, trigger: { color: skin.muted, marker: 'arrow', w: 1, dash: '4,3' } };
  const mk = (id, from, to, label, style, dashed) => ({ id, from, to, label: clip(label, 10).toUpperCase(), ...STYLE[style], dash: dashed ? '4,3' : STYLE[style].dash, style });
  const edges = [], drops = [];
  arr(input.inlinks).forEach((l, i) => { if (l && sid.has(l.from) && cid.has(l.to)) edges.push(mk(`i${i}`, `s:${l.from}`, `k:${l.to}`, l.label, l.style === 'federated' ? 'federated' : compById[l.to].focal ? 'primary' : 'secondary', false)); });
  arr(input.links).forEach((l, i) => {
    if (!l || !cid.has(l.from) || !cid.has(l.to) || l.from === l.to) return;
    const a = compById[l.from], b = compById[l.to];
    if (a.kind === 'bar') drops.push({ id: `d${i}`, a, b, ...STYLE.trigger });
    else edges.push(mk(`l${i}`, `k:${l.from}`, `k:${l.to}`, l.label, a.focal || b.focal ? 'primary' : 'secondary', !!l.dashed));
  });
  arr(input.outlinks).forEach((l, i) => { if (l && cid.has(l.from) && oid.has(l.to)) edges.push(mk(`o${i}`, `k:${l.from}`, `c:${l.to}`, l.label, compById[l.from].focal || l.style === 'primary' ? 'primary' : 'secondary', false)); });
  const nodeBoxes = [...sources.map(s => ({ id: `s:${s.id}`, x: s.x, y: s.y, w: s.w, h: s.h })), ...consumers.map(s => ({ id: `c:${s.id}`, x: s.x, y: s.y, w: s.w, h: s.h })), ...placedComps.map(c => ({ id: `k:${c.id}`, x: c.x, y: c.y, w: c.w, h: c.h }))];
  // sources/consumers: orthogonal routes along the corridors beside the zone (trunks 12px apart, ports fanned); the shared router handles the rest
  const rectOf = Object.fromEntries(nodeBoxes.map(n => [n.id, n]));
  sideRoute(edges.filter(e => e.to[0] === 'c' && rectOf[e.to].x >= rectOf[e.from].x + rectOf[e.from].w + 24), rectOf, nodeBoxes, ZONE_X + ZONE_W + 8, 12);
  sideRoute(edges.filter(e => e.from[0] === 's' && !e.pts && rectOf[e.to].x >= rectOf[e.from].x + rectOf[e.from].w + 24), rectOf, nodeBoxes, 212, 12);
  const sideRouted = edges.filter(e => e.pts).map(e => ({ ...e, hops: [] }));
  const routedRest = edges.filter(e => !e.pts);
  const routed = [...(routedRest.length ? route(nodeBoxes, routedRest) : []), ...sideRouted];
  if (routed.some(e => e.transit)) warnings.push('Un conector pasa por detrás de un componente: reordena filas o nodos.');
  const dropPaths = drops.map(d => {
    const x = Math.min(d.a.x + d.a.w - 16, Math.max(d.a.x + 16, d.b.x + d.b.w / 2));
    const below = d.b.y >= d.a.y + d.a.h, above = d.b.y + d.b.h <= d.a.y;
    if (!below && !above) { warnings.push('Un disparo de orquestación une elementos de la misma fila: se omite.'); return null; }
    return { ...d, pts: below ? [[x, d.a.y + d.a.h], [x, d.b.y]] : [[x, d.a.y], [x, d.b.y + d.b.h]], label: '' };
  }).filter(Boolean);
  // footer geometry + auth lines
  const footTop = ZONE_Y + zoneH + 52, FOOT_H = 56, footBottom = footers.length ? footTop + footers.length * (FOOT_H + 8) - 8 : ZONE_Y + zoneH;
  const zoneCx = ZONE_X + ZONE_W / 2, zoneBottom = ZONE_Y + zoneH;
  const auth = footers.map((f, k) => ({ id: `u${k}`, x: zoneCx + (k - (footers.length - 1) / 2) * 32, y1: footTop + k * (FOOT_H + 8), f }));
  const authEdges = auth.map(a => ({ id: a.id, pts: [[a.x, a.y1], [a.x, zoneBottom]], color: skin.accent, marker: 'arrow-accent', w: 1.2, dash: '5,4', label: '' }));
  nudgeDrops(dropPaths, routed);
  const allEdges = [...routed, ...dropPaths];
  bridge(allEdges);
  const placed = placeLabels(skin, routed.filter(e => e.label), nodeBoxes.concat([{ x: ZONE_X, y: ZONE_Y - 8, w: ZONE_W, h: 16 }]), { size: 8, h: 12, ls: '0.06em' });
  if (placed.missed.length) warnings.push('Alguna etiqueta de protocolo no cabe sin tapar otra cosa.');
  // ---- legend
  const items = [{ fill: dark ? skin.inkA(0.06) : skin.mutedA(0.06), stroke: dark ? skin.inkA(0.3) : skin.soft, label: 'Fuente / consumidor' }];
  if (comps.some(c => c.focal)) items.push({ fill: skin.accentA(0.08), stroke: skin.accent, label: 'Superficie focal de la plataforma' });
  if (comps.some(c => c.kind === 'bar')) items.push({ fill: skin.inkA(dark ? 0.06 : 0.05), stroke: skin.inkA(0.32), label: 'Orquestación' });
  const styles = new Set([...routed.map(e => e.style), ...(dropPaths.length ? ['trigger'] : [])]);
  if (styles.has('primary')) items.push({ arrow: true, color: skin.accent, marker: 'arrow-accent', label: 'Ruta principal de datos' });
  if (styles.has('secondary')) items.push({ arrow: true, color: skin.muted, marker: 'arrow', label: 'Flujo interno' });
  if (styles.has('federated')) items.push({ arrow: true, dash: true, color: skin.link, marker: 'arrow-link', label: 'Consulta federada' });
  if (styles.has('trigger')) items.push({ arrow: true, dash: true, color: skin.muted, marker: 'arrow', label: 'Disparo de orquestación' });
  if (footers.length) items.push({ arrow: true, dash: true, color: skin.accent, marker: 'arrow-accent', label: 'Servicio transversal' });
  const legendY = ceil4(Math.max(footBottom + 32, 540)), legend = legendStrip(skin, items, W, legendY), H = Math.max(600, legendY + 44 + legend.rows * 20);
  // ---- draw
  let body = dotGrid(skin, slugify(input.title || 'integracion'), W, H);
  const zoneName = clip(input.platformName ?? 'PLATAFORMA DE DATOS', 28).toUpperCase(), zlw = ceil4(monoW(zoneName, 8, 0.18) + 24);
  body += `        <rect x="${ZONE_X}" y="${ZONE_Y}" width="${ZONE_W}" height="${zoneH}" rx="8" fill="${skin.inkA(dark ? 0.04 : 0.025)}" stroke="${skin.inkA(0.32)}" stroke-width="1"/>\n`;
  body += '        <!-- Connectors are emitted before all node rectangles. -->\n' + drawEdges([...allEdges, ...authEdges]) + '\n';
  body += placed.markup.join('\n') + (placed.markup.length ? '\n' : '');
  const authLabels = auth.map(a => { const w = 32; return `        <rect x="${a.x - 8 - w}" y="${zoneBottom + 12}" width="${w}" height="12" rx="2" fill="${skin.paper}"/>\n        ${mono(a.x - 8 - w / 2, zoneBottom + 21, 'AUTH', skin.accent, 8, 'middle', '0.06em')}`; });
  body += authLabels.join('\n') + (authLabels.length ? '\n' : '');
  body += `        <rect x="${ZONE_X + ZONE_W / 2 - zlw / 2}" y="${ZONE_Y - 4}" width="${zlw}" height="16" rx="2" fill="${skin.paper}"/>\n        ${mono(zoneCx, ZONE_Y + 7, zoneName, skin.soft, 8, 'middle', '0.18em')}\n`;
  const sideFill = dark ? skin.inkA(0.06) : skin.mutedA(0.06), sideStroke = dark ? skin.inkA(0.3) : skin.soft;
  [...sources, ...consumers].forEach(n => {
    body += `        <rect x="${n.x}" y="${n.y}" width="160" height="64" rx="6" fill="${skin.paper}"/>\n        <rect x="${n.x}" y="${n.y}" width="160" height="64" rx="6" fill="${sideFill}" stroke="${sideStroke}" stroke-width="1"/>\n`;
    if (n.icon) body += `        ${icon(n.icon, n.x + 14, n.y + 20, skin.muted, 24)}\n`;
    body += `        ${t(n.x + (n.icon ? 92 : 80), n.y + 28, n.name, { size: 12, weight: 600, fill: skin.ink, anchor: 'middle' })}\n        ${mono(n.x + (n.icon ? 92 : 80), n.y + 48, n.sub, skin.muted, 9, 'middle')}\n`;
  });
  placedComps.forEach(c => {
    const C = c.color ? (dark ? lighten(c.color) : c.color) : '', bar = c.kind === 'bar';
    const fill = c.focal ? skin.accentA(dark ? 0.12 : 0.08) : C ? lib.rgba(C, dark ? 0.1 : 0.06) : bar ? skin.inkA(dark ? 0.06 : 0.05) : NODE_FILL(skin);
    const stroke = c.focal ? skin.accent : C ? lib.rgba(C, dark ? 0.45 : 0.35) : bar ? skin.inkA(0.32) : skin.inkA(dark ? 0.2 : 0.25);
    body += `        <rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="6" fill="${skin.paper}"/>\n        <rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="${bar ? 4 : 6}" fill="${fill}" stroke="${stroke}" stroke-width="${c.focal ? 1.2 : bar ? 0.8 : 1}"/>\n`;
    const cx = c.x + c.w / 2, rw = Math.max(32, ceil4(monoW(c.role, 7, 0.08) + 12));
    if (c.role) body += `        <rect x="${c.x + (bar ? 12 : 8)}" y="${c.y + (bar ? 12 : 8)}" width="${rw}" height="12" rx="2" fill="transparent" stroke="${c.focal ? skin.accent : C ? lib.rgba(C, 0.5) : skin.softA(0.5)}" stroke-width="0.8"/>\n        ${mono(c.x + (bar ? 12 : 8) + rw / 2, c.y + (bar ? 21 : 17), c.role, c.focal ? skin.accent : C || skin.soft, 7, 'middle', '0.08em')}\n`;
    if (c.icon) body += `        ${icon(c.icon, c.x + c.w - (bar ? 40 : 30), c.y + (bar ? (c.h - 18) / 2 : 8), c.focal ? skin.accent : C || skin.muted, 18)}\n`;
    const ny = bar ? c.y + c.h / 2 - 2 : c.y + 38, sy = bar ? c.y + c.h / 2 + 13 : c.y + 56;
    body += `        ${t(cx, ny, c.name, { size: 12, weight: 600, fill: C || skin.ink, anchor: 'middle' })}\n`;
    if (c.sub) body += `        ${mono(cx, sy, c.sub, skin.muted, 9, 'middle')}\n`;
  });
  footers.forEach((f, k) => {
    const yy = footTop + k * (FOOT_H + 8), C = f.color ? (dark ? lighten(f.color) : f.color) : '';
    body += `        <rect x="40" y="${yy}" width="1120" height="${FOOT_H}" rx="6" fill="${skin.paper}"/>\n        <rect x="40" y="${yy}" width="1120" height="${FOOT_H}" rx="6" fill="${C ? lib.rgba(C, dark ? 0.1 : 0.06) : skin.inkA(dark ? 0.06 : 0.05)}" stroke="${C ? lib.rgba(C, dark ? 0.45 : 0.35) : skin.inkA(dark ? 0.3 : 0.32)}" stroke-width="0.8"/>\n`;
    if (f.icon) body += `        ${icon(f.icon, 56, yy + 16, C || skin.ink, 24)}\n`;
    const tx = f.icon ? 96 : 60;
    body += `        ${t(tx, yy + 25, f.name, { size: 13, weight: 600, fill: C || skin.ink })}\n`;
    if (f.sub) body += `        ${mono(tx, yy + 42, f.sub, skin.muted, 9)}\n`;
  });
  body += legend.markup;
  const svg = shell(skin, input, 'Integración de plataforma de datos', `Topología de integración: ${sources.length} fuentes, una plataforma de ${comps.length} componentes y ${consumers.length} consumidores.`, W, H, body);
  return finish(W, H, warnings, svg, input);
}

const DP_SIDE_COLS = [{ key: 'name', label: 'Nombre', max: 18 }, { key: 'sub', label: 'Detalle', max: 24 }, ICON_SEL];
KINDS_GRAPHS['dp-integration'] = {
  label: 'Integración de plataforma de datos', group: 'graphs', render: renderDpIntegration,
  sample: { kind: 'dp-integration', platformName: 'PLATAFORMA DE DATOS', title: 'Topología de integración de una plataforma de datos', eyebrow: 'Integración · Diagram Design', desc: 'Un CRM, exportes del punto de venta y un flujo de eventos aterrizan en el almacenamiento de objetos para consultas, notebooks, paneles y una API de socios.',
    sources: [{ id: 'crm', name: 'CRM', sub: 'registros de clientes', icon: 'database' }, { id: 'pos', name: 'Exportes POS', sub: 'lotes CSV diarios', icon: 'file' }, { id: 'ev', name: 'Flujo de eventos', sub: 'eventos casi en vivo', icon: 'log' }],
    consumers: [{ id: 'bi', name: 'Herramienta BI', sub: 'paneles · informes', icon: 'monitoring' }, { id: 'nb', name: 'Notebooks', sub: 'Python · exploración', icon: 'terminal' }, { id: 'api', name: 'API de socios', sub: 'datos con alcance', icon: 'api' }],
    components: [
      { id: 'orq', name: 'Orquestador', sub: 'agenda · reintentos · linaje', role: 'DAG', kind: 'bar', row: 1 },
      { id: 'store', name: 'Almacenamiento de objetos', sub: 'objetos versionados', role: 'STORE', kind: 'node', row: 2, focal: true }, { id: 'sql', name: 'Motor de consultas', sub: 'acceso SQL federado', role: 'SQL', kind: 'node', row: 2, focal: true },
    ],
    footer: [{ id: 'idp', name: 'Proveedor de identidad', sub: 'SSO · identidades de servicio · grupos de políticas', icon: 'key', color: '#9c6b50' }, { id: 'log', name: 'Registro centralizado', sub: 'eventos de plataforma · auditoría · retención', icon: 'monitoring', color: '#5e7a9b' }],
    inlinks: [{ from: 'crm', to: 'store', label: 'REST' }, { from: 'pos', to: 'store', label: 'CSV' }, { from: 'ev', to: 'store', label: 'EVENTOS' }],
    links: [{ from: 'store', to: 'sql', label: 'LECTURA' }, { from: 'orq', to: 'store' }, { from: 'orq', to: 'sql' }],
    outlinks: [{ from: 'sql', to: 'bi', label: 'JDBC' }, { from: 'sql', to: 'nb', label: 'KERNEL' }, { from: 'sql', to: 'api', label: 'HTTPS' }] },
  spec: { fields: [{ key: 'platformName', label: 'Nombre de la plataforma', max: 28 }],
    lists: [
      { key: 'sources', title: 'Fuentes (columna izquierda)', hint: 'Hasta 6.', max: 6, blank: { name: 'Fuente', sub: '', icon: '' }, cols: DP_SIDE_COLS },
      { key: 'components', title: 'Plataforma: barras y nodos', hint: 'Máx. 9. Una barra ocupa su fila completa; los nodos con el mismo nº de fila comparten fila. Exactamente 2 focales.', max: 9, blank: { name: 'Componente', sub: '', role: '', kind: 'node', row: 1, icon: '', focal: false, color: '' },
        cols: [{ key: 'name', label: 'Nombre', max: 22 }, { key: 'sub', label: 'Detalle', max: 36 }, { key: 'role', label: 'Rol', max: 8 }, { key: 'kind', label: 'Tipo', type: 'select', options: [['node', 'Nodo'], ['bar', 'Barra']] }, { key: 'row', label: 'Fila (1–6)', short: 'Fila', type: 'number' }, ICON_SEL,
          { key: 'focal', label: 'Focal', type: 'check' }, { key: 'color', label: 'Color propio', short: 'Color', type: 'select', options: CONCERN_OPTIONS }] },
      { key: 'consumers', title: 'Consumidores (columna derecha)', hint: 'Hasta 6.', max: 6, blank: { name: 'Consumidor', sub: '', icon: '' }, cols: DP_SIDE_COLS },
      { key: 'inlinks', title: 'Entradas: fuente → plataforma', hint: 'Cada cable lleva su protocolo como etiqueta.', max: 8, blank: { from: '', to: '', label: '', style: 'secondary' },
        cols: [{ key: 'from', label: 'Fuente', type: 'ref', ref: 'sources' }, { key: 'to', label: 'Hacia', type: 'ref', ref: 'components' }, { key: 'label', label: 'Protocolo', max: 10 }, { key: 'style', label: 'Estilo', type: 'select', options: [['secondary', 'Normal'], ['federated', 'Federada (discontinua)']] }] },
      { key: 'links', title: 'Internas: componente → componente', hint: 'Lo que sale de una barra es un disparo (discontinuo, sin etiqueta).', max: 8, blank: { from: '', to: '', label: '', dashed: false },
        cols: [{ key: 'from', label: 'De', type: 'ref', ref: 'components' }, { key: 'to', label: 'A', type: 'ref', ref: 'components' }, { key: 'label', label: 'Etiqueta', max: 10 }, { key: 'dashed', label: 'Discontinua', short: 'Disc.', type: 'check' }] },
      { key: 'outlinks', title: 'Salidas: plataforma → consumidor', hint: 'Desde un componente focal van siempre en acento.', max: 8, blank: { from: '', to: '', label: '' },
        cols: [{ key: 'from', label: 'De', type: 'ref', ref: 'components' }, { key: 'to', label: 'Consumidor', type: 'ref', ref: 'consumers' }, { key: 'label', label: 'Protocolo', max: 10 }] },
      { key: 'footer', title: 'Servicios transversales (barras de pie)', hint: 'Cada uno se conecta con una flecha AUTH al borde inferior de la plataforma, nunca a un componente.', max: 3, blank: { name: 'Servicio', sub: '', icon: '', color: '' },
        cols: [{ key: 'name', label: 'Nombre', max: 30 }, { key: 'sub', label: 'Detalle', max: 60 }, ICON_SEL, { key: 'color', label: 'Color propio', short: 'Color', type: 'select', options: CONCERN_OPTIONS }] },
    ] },
};

/* ================================================================== high-level (references/type-high-level.md) */
const BAND = { b1: '#2d3142', b2: '#3d4460', b3: '#4a5270', label: '#f5f5f5' };
const RESERVED_VERTICAL = ['orchestration', 'security', 'observability', 'governance', 'backup', 'orquestación', 'orquestacion', 'seguridad', 'observabilidad', 'gobierno', 'respaldo'];

function renderHighLevel(input, skinName = 'light') {
  const prepared = prep(input, { chevrons: { id: 'v' }, sources: { id: 's' }, components: { id: 'k', refs: ['chevron'] }, sourceLinks: { refs: ['from', 'to'] }, links: { refs: ['from', 'to'] } }); input = prepared.model;
  const skin = skinOf(skinName), warnings = [], dark = skin.dark;
  if (prepared.dup) warnings.push(DUP_WARNING);
  const chevrons = arr(input.chevrons).filter(c => c && String(c.name ?? '').trim()).slice(0, 10).map((c, i) => { const name = clip(c.name, 26); return { id: c.id ?? `v${i + 1}`, name, vertical: !!c.vertical || RESERVED_VERTICAL.includes(name.toLowerCase()), color: hexOk(c.color) ? c.color : '' }; });
  const horizontals = chevrons.filter(c => !c.vertical), verticals = chevrons.filter(c => c.vertical);
  if (horizontals.length > 6) warnings.push('Más de 6 fases horizontales: los rótulos se comprimen.');
  const sources = WARN_NODES(arr(input.sources).filter(n => n && String(n.name ?? '').trim()), 4, 'fuentes', warnings).map((n, i) => ({ id: n.id ?? `s${i + 1}`, name: clip(n.name, 16), sub: clip(n.sub, 26) }));
  const hid = new Set(horizontals.map(c => c.id));
  const comps = arr(input.components).filter(c => c && String(c.name ?? '').trim()).slice(0, 14).map((c, i) => ({ id: c.id ?? `k${i + 1}`, name: clip(c.name, ['bar', 'cross'].includes(c.kind) ? 44 : 22), sub: clip(c.sub, ['bar', 'cross'].includes(c.kind) ? 56 : 30), role: clip(c.role, 6).toUpperCase(), chevron: c.chevron, kind: ['bar', 'cross'].includes(c.kind) ? c.kind : 'node', focal: !!c.focal, color: hexOk(c.color) ? c.color : '' }));
  const nodes = comps.filter(c => c.kind === 'node' && hid.has(c.chevron)), bars = comps.filter(c => c.kind === 'bar'), crosses = comps.filter(c => c.kind === 'cross');
  comps.filter(c => c.kind === 'node' && !hid.has(c.chevron)).forEach(c => warnings.push(`El componente «${c.name}» no está en una fase horizontal: se omite.`));
  if (bars.length > 1) warnings.push('Solo se dibuja una barra de orquestación (la primera).');
  const bar = bars[0];
  const focals = nodes.filter(n => n.focal); if (focals.length !== 1) warnings.push(`La skill pide exactamente un componente focal (hay ${focals.length}).`); focals.slice(1).forEach(n => { n.focal = false; });
  nodes.forEach(n => { if (n.focal) n.color = ''; }); if (comps.filter(c => c.color).length > 2) warnings.push('Más de 2 componentes con color propio.');
  if (verticals.length !== (bar ? 1 : 0) + crosses.length) warnings.push('Cada chevron vertical debe emparejarse con una barra de orquestación o una barra transversal (1:1).');
  // ---- canvas
  const hasV = verticals.length > 0, stripW = hasV ? 28 : 0, effW = 1000 - stripW - (hasV ? 8 : 0);
  const nCross = crosses.length;
  const cols = horizontals.length || 1, base = Math.floor(effW / cols / 4) * 4;
  const widths = horizontals.map(() => Math.max(120, base)); if (widths.length) widths[widths.length - 1] += effW - widths.reduce((a, b) => a + b, 0);
  const xb = [0]; widths.forEach(w => xb.push(xb[xb.length - 1] + w));
  const cxOf = id => { const i = horizontals.findIndex(c => c.id === id); return (xb[i] + xb[i + 1]) / 2; };
  // node stacking
  const firstTop = bar ? 120 : 64, STACK = 96;
  const colNodes = {}; nodes.forEach(n => (colNodes[n.chevron] ||= []).push(n));
  let nodeBottom = 0;
  Object.values(colNodes).forEach(list => list.forEach((n, k) => { Object.assign(n, { w: 152, h: 80, x: Math.round(cxOf(n.chevron) - 76), y: firstTop + k * STACK }); nodeBottom = Math.max(nodeBottom, n.y + 80); }));
  const extra = Math.max(0, Math.ceil((nodeBottom + 48 - 376) / 4) * 4);
  const CL_Y = 40, CL_H = 336 + extra, srcCount = sources.length;
  const srcExtra = Math.max(0, 60 + srcCount * 80 - 16 + 20 - (CL_Y + CL_H));
  const zoneH = CL_H + srcExtra;
  const stripBot = Math.max(428, 388 + extra + srcExtra + nCross * 44 - 4), crossTop = 388 + extra + srcExtra;
  const clusterX = (xb[1] ?? effW) + 4, clusterW = effW - clusterX;
  // sources
  const srcW = Math.max(120, (xb[1] ?? 200) - 8 - 40);                     // leaves a gutter inside the dashed zone for the trunks
  sources.forEach((s, k) => Object.assign(s, { x: 8, y: 60 + k * 80, w: srcW, h: 64 }));
  if (bar) Object.assign(bar, { x: clusterX + 12, y: 52, w: clusterW - 24, h: 44 });
  // ---- links
  const compById = Object.fromEntries(nodes.map(n => [n.id, n])), sid = Object.fromEntries(sources.map(s => [s.id, s]));
  const STY = { primary: { color: skin.accent, marker: 'arrow-accent', w: 1.2, dash: '' }, secondary: { color: skin.muted, marker: 'arrow', w: 1, dash: '' }, query: { color: skin.inkA(0.3), marker: 'arrow-dim', w: 1, dash: '4,3' }, trigger: { color: skin.muted, marker: 'arrow-sm', w: 1, dash: '4,3' } };
  const edges = [], drops = [];
  arr(input.sourceLinks).forEach((l, i) => { const a = sid[l?.from], b = compById[l?.to]; if (a && b) edges.push({ id: `s${i}`, from: `s:${a.id}`, to: `k:${b.id}`, label: clip(l.label, 10).toUpperCase(), style: b.focal ? 'primary' : 'secondary' }); });
  arr(input.links).forEach((l, i) => {
    const a = comps.find(c => c.id === l?.from), b = compById[l?.to]; if (!a || !b || a === b) return;
    if (a.kind === 'bar') { if (a === bar && colNodes[b.chevron][0] === b) drops.push({ id: `d${i}`, a, b }); return; }
    if (a.kind !== 'node' || !compById[a.id]) return;
    edges.push({ id: `l${i}`, from: `k:${a.id}`, to: `k:${b.id}`, label: l.style === 'query' ? '' : clip(l.label, 10).toUpperCase(), style: l.style === 'query' ? 'query' : a.focal || b.focal ? 'primary' : 'secondary' });
  });
  nodes.forEach(n => { const outs = edges.filter(e => e.from === `k:${n.id}`).length; if (outs > 3 && !n.focal) warnings.push(`«${n.name}» tiene más de 3 conexiones salientes: usa un centro (el componente focal).`); });
  edges.forEach(e => Object.assign(e, STY[e.style]));
  const boxes = [...sources.map(s => ({ id: `s:${s.id}`, x: s.x, y: s.y, w: s.w, h: s.h })), ...nodes.map(n => ({ id: `k:${n.id}`, x: n.x, y: n.y, w: n.w, h: n.h })), ...(bar ? [{ id: 'bar', x: bar.x, y: bar.y, w: bar.w, h: bar.h }] : [])];
  const rectOf = Object.fromEntries(boxes.map(n => [n.id, n]));
  sideRoute(edges.filter(e => e.from[0] === 's' && rectOf[e.to].x >= rectOf[e.from].x + rectOf[e.from].w + 24), rectOf, boxes, srcW + 8 + 8, 8);
  const sideRouted = edges.filter(e => e.pts).map(e => ({ ...e, hops: [] })), restEdges = edges.filter(e => !e.pts);
  const routed = [...(restEdges.length ? route(boxes, restEdges) : []), ...sideRouted];
  if (routed.some(e => e.transit)) warnings.push('Un conector pasa por detrás de un componente: mueve componentes de fase.');
  const dropPaths = drops.map(d => ({ ...d, style: 'trigger', pts: [[Math.min(d.a.x + d.a.w - 16, Math.max(d.a.x + 16, d.b.x + d.b.w / 2)), d.a.y + d.a.h], [Math.min(d.a.x + d.a.w - 16, Math.max(d.a.x + 16, d.b.x + d.b.w / 2)), d.b.y]], ...STY.trigger, label: '' }));
  nudgeDrops(dropPaths, routed);
  const all = [...routed, ...dropPaths]; bridge(all);
  const placed = placeLabels(skin, routed.filter(e => e.label), boxes, {});
  if (placed.missed.length) warnings.push('Alguna etiqueta de conexión no cabe sin tapar otra cosa.');
  // ---- legend
  const items = [];
  if (sources.length) items.push({ fill: skin.inkA(0.02), stroke: skin.inkA(0.3), dash: '6,3', label: 'Fuente externa · fuera del clúster' });
  items.push({ fill: skin.inkA(0.02), stroke: skin.inkA(0.3), label: `${clip(input.clusterName ?? 'Clúster', 30)} · frontera` });
  if (focals.length) items.push({ fill: skin.accentA(0.08), stroke: skin.accent, label: `Componente focal (${focals[0].name})` });
  const used = new Set(all.map(e => e.style));
  if (used.has('primary')) items.push({ arrow: true, color: skin.accent, marker: 'arrow-accent', label: 'Ruta principal de datos' });
  if (used.has('secondary')) items.push({ arrow: true, color: skin.muted, marker: 'arrow', label: 'Flujo secundario' });
  if (used.has('trigger')) items.push({ arrow: true, dash: true, color: skin.muted, marker: 'arrow-sm', label: 'Disparo de orquestación' });
  if (used.has('query')) items.push({ arrow: true, dash: true, color: skin.inkA(0.3), marker: 'arrow-dim', label: 'Lectura de vuelta (consulta)' });
  const W = 1000, legendY = ceil4(stripBot + 36), legend = legendStrip(skin, items, W, legendY), H = Math.max(540, legendY + 44 + legend.rows * 20);
  // ---- draw
  let body = dotGrid(skin, slugify(input.title || 'alto-nivel'), W, H) + extraMarkers(skin, [['arrow-sm', skin.muted, true], ['arrow-dim', skin.inkA(0.45)]]);
  const fillOf = i => (dark ? (i % 2 ? BAND.b3 : BAND.b2) : (i % 2 ? BAND.b2 : BAND.b1));
  body += '        <!-- Phase chevron banner -->\n';
  horizontals.forEach((c, i) => {
    const x0 = xb[i], x1 = xb[i + 1], last = i === horizontals.length - 1, first = i === 0;
    const pts = first ? [[x0, 4], [x1 - 12, 4], [x1, 18], [x1 - 12, 32], [x0, 32]] : last ? [[x0, 4], [effW, 4], [effW, 32], [x0, 32], [x0 + 12, 18]] : [[x0, 4], [x1 - 12, 4], [x1, 18], [x1 - 12, 32], [x0, 32], [x0 + 12, 18]];
    body += `        <polygon points="${pts.map(p => p.join(',')).join(' ')}" fill="${c.color || fillOf(i)}"/>\n        ${mono((x0 + x1) / 2, 21, c.name.toUpperCase(), BAND.label, 7, 'middle', '0.14em')}\n`;
  });
  if (hasV) {
    const sx = 1000 - stripW, total = stripBot - 40, hh = Math.floor(total / verticals.length / 4) * 4;
    verticals.forEach((c, i) => {
      const y0 = 40 + i * hh, y1 = i === verticals.length - 1 ? stripBot : y0 + hh, midx = sx + stripW / 2, first = i === 0, last = i === verticals.length - 1;
      const pts = first && last ? [[sx, y0], [sx + stripW, y0], [sx + stripW, y1], [sx, y1]] : first ? [[sx, y0], [sx + stripW, y0], [sx + stripW, y1 - 12], [midx, y1], [sx, y1 - 12]] : last ? [[sx, y0], [midx, y0 + 12], [sx + stripW, y0], [sx + stripW, y1], [sx, y1]] : [[sx, y0], [midx, y0 + 12], [sx + stripW, y0], [sx + stripW, y1 - 12], [midx, y1], [sx, y1 - 12]];
      body += `        <polygon points="${pts.map(p => p.join(',')).join(' ')}" fill="${c.color || fillOf(i)}"/>\n        ${t(midx, (y0 + y1) / 2, c.name.toUpperCase(), { size: 7, fill: BAND.label, font: MONO, anchor: 'middle', ls: '0.14em', transform: `rotate(-90 ${midx} ${(y0 + y1) / 2})` }).replace('y="' + num((y0 + y1) / 2) + '"', 'y="' + num((y0 + y1) / 2 + 2.5) + '"')}\n`;
    });
  }
  const sx0 = 4, sw = (xb[1] ?? 200) - 8;
  if (sources.length) body += `        <rect x="${sx0}" y="40" width="${sw}" height="${zoneH}" rx="6" fill="${skin.inkA(0.02)}" stroke="${skin.inkA(dark ? 0.22 : 0.2)}" stroke-width="0.8" stroke-dasharray="6,3"/>\n        ${mono(sx0 + sw / 2, 55, 'FUENTES', skin.muted, 7, 'middle', '0.14em')}\n`;
  body += `        <rect x="${clusterX}" y="40" width="${clusterW}" height="${zoneH}" rx="8" fill="${skin.inkA(0.02)}" stroke="${skin.inkA(0.18)}" stroke-width="1.2"/>\n        ${t(clusterX + 16, 40 + zoneH - 14, clip(input.clusterName ?? 'Clúster', 30), { size: 9, fill: skin.muted })}\n`;
  crosses.forEach((c, k) => {
    const y = crossTop + k * 44, C = c.color ? (dark ? lighten(c.color) : c.color) : '';
    body += `        <rect x="4" y="${y}" width="${effW - 4}" height="40" rx="6" fill="${C ? lib.rgba(C, dark ? 0.1 : 0.06) : skin.inkA(0.05)}" stroke="${C ? lib.rgba(C, dark ? 0.45 : 0.35) : skin.inkA(0.2)}" stroke-width="0.8"/>\n        ${t(effW / 2, y + 18, c.name, { size: 11, weight: 600, fill: C || skin.ink, anchor: 'middle' })}\n        ${mono(effW / 2, y + 31, c.sub, skin.muted, 8, 'middle')}\n`;
  });
  if (bar) {
    const C = bar.color ? (dark ? lighten(bar.color) : bar.color) : '';
    body += `        <rect x="${bar.x}" y="${bar.y}" width="${bar.w}" height="44" rx="4" fill="${C ? lib.rgba(C, dark ? 0.1 : 0.06) : skin.inkA(0.05)}" stroke="${C ? lib.rgba(C, dark ? 0.45 : 0.35) : skin.inkA(0.18)}" stroke-width="0.8"/>\n        ${t(bar.x + bar.w / 2, bar.y + 19, bar.name, { size: 11, weight: 600, fill: C || skin.ink, anchor: 'middle' })}\n        ${mono(bar.x + bar.w / 2, bar.y + 32, bar.sub, skin.muted, 8, 'middle')}\n`;
  }
  body += '\n        <!-- Connectors first (behind nodes) -->\n' + drawEdges(all) + '\n';
  if (placed.markup.length) body += placed.markup.join('\n') + '\n';
  sources.forEach(s => {
    body += `        <rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="6" fill="${skin.paper}"/>\n        <rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="6" fill="${NODE_FILL(skin)}" stroke="${skin.inkA(dark ? 0.2 : 0.25)}" stroke-width="1"/>\n`;
    body += `        <rect x="${s.x + 8}" y="${s.y + 6}" width="32" height="12" rx="2" fill="transparent" stroke="${skin.softA(0.5)}" stroke-width="0.8"/>\n        ${mono(s.x + 24, s.y + 15, 'EXT', skin.soft, 7, 'middle', '0.08em')}\n`;
    body += `        ${t(s.x + s.w / 2, s.y + 38, s.name, { size: 11, weight: 600, fill: skin.ink, anchor: 'middle' })}\n        ${mono(s.x + s.w / 2, s.y + 52, s.sub, skin.muted, 8, 'middle')}\n`;
  });
  nodes.forEach(n => {
    const C = n.color ? (dark ? lighten(n.color) : n.color) : '';
    const fill = n.focal ? skin.accentA(dark ? 0.12 : 0.08) : C ? lib.rgba(C, dark ? 0.1 : 0.06) : NODE_FILL(skin), stroke = n.focal ? skin.accent : C ? lib.rgba(C, dark ? 0.45 : 0.35) : skin.inkA(dark ? 0.2 : 0.25);
    body += `        <rect x="${n.x}" y="${n.y}" width="152" height="80" rx="6" fill="${skin.paper}"/>\n        <rect x="${n.x}" y="${n.y}" width="152" height="80" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="${n.focal ? 1.2 : 1}"/>\n`;
    if (n.role) { const rw = Math.max(32, ceil4(monoW(n.role, 7, 0.08) + 12)); body += `        <rect x="${n.x + 8}" y="${n.y + 6}" width="${rw}" height="12" rx="2" fill="transparent" stroke="${n.focal ? skin.accentA(0.5) : C ? lib.rgba(C, 0.5) : skin.softA(0.5)}" stroke-width="0.8"/>\n        ${mono(n.x + 8 + rw / 2, n.y + 15, n.role, n.focal ? skin.accent : C || skin.soft, 7, 'middle', '0.08em')}\n`; }
    body += `        ${t(n.x + 76, n.y + 44, n.name, { size: 11, weight: 600, fill: n.focal ? skin.accent : C || skin.ink, anchor: 'middle' })}\n        ${mono(n.x + 76, n.y + 58, n.sub, skin.muted, 8, 'middle')}\n`;
  });
  body += legend.markup;
  const svg = shell(skin, input, 'Alto nivel', `Pila de datos de punta a punta con ${horizontals.length} fases, ${nodes.length} componentes y ${sources.length} fuentes.`, W, H, body);
  return finish(W, H, warnings, svg, input);
}

KINDS_GRAPHS['high-level'] = {
  label: 'Visión de alto nivel (pila de datos)', group: 'graphs', render: renderHighLevel,
  sample: { kind: 'high-level', clusterName: 'Kubernetes', title: 'Pila de datos de punta a punta', eyebrow: 'Alto nivel · Diagram Design', desc: 'Pila de datos con cinco fases desde las fuentes hasta la visualización sobre un clúster, con orquestación, identidad y observabilidad transversales.',
    chevrons: [{ id: 'v1', name: 'Fuentes de datos' }, { id: 'v2', name: 'Ingesta' }, { id: 'v3', name: 'Almacenamiento' }, { id: 'v4', name: 'Transformación' }, { id: 'v5', name: 'Visualización' }, { id: 'v6', name: 'Orquestación', vertical: true }, { id: 'v7', name: 'Seguridad', vertical: true, color: '#b85450' }, { id: 'v8', name: 'Observabilidad', vertical: true }],
    sources: [{ id: 's1', name: 'PostgreSQL', sub: 'CDC · SQL · API' }, { id: 's2', name: 'Descarga SFTP', sub: 'lotes · aterrizaje' }, { id: 's3', name: 'Formularios web', sub: 'encuestas · admin' }, { id: 's4', name: 'Sistema legado', sub: 'comercio · mainframe' }],
    components: [
      { id: 'nifi', name: 'Apache NiFi', sub: 'recoge · enruta · transforma', role: 'COLL', chevron: 'v2', kind: 'node' }, { id: 'trino', name: 'Trino', sub: 'SQL · virtualización', role: 'VIRT', chevron: 'v3', kind: 'node' },
      { id: 'minio', name: 'MinIO / S3', sub: 'objetos · API S3', role: 'STORE', chevron: 'v3', kind: 'node', focal: true }, { id: 'nb', name: 'Notebooks', sub: 'Jupyter · Python · R', role: 'ANLZ', chevron: 'v4', kind: 'node' },
      { id: 'sup', name: 'Superset', sub: 'paneles · informes', role: 'DASH', chevron: 'v5', kind: 'node' },
      { id: 'air', name: 'Orquestación / automatización', sub: '(Apache Airflow)', chevron: 'v6', kind: 'bar' },
      { id: 'idp', name: 'Gestor de identidades', sub: 'Keycloak · LDAP · OIDC', chevron: 'v7', kind: 'cross', color: '#b85450' }, { id: 'mon', name: 'Monitoreo y observabilidad', sub: 'Prometheus · Grafana · Loki', chevron: 'v8', kind: 'cross' },
    ],
    sourceLinks: [{ from: 's1', to: 'nifi' }, { from: 's2', to: 'nifi' }, { from: 's3', to: 'nifi' }, { from: 's4', to: 'nifi' }],
    links: [{ from: 'nifi', to: 'minio', label: 'ESCRIBE' }, { from: 'nifi', to: 'trino' }, { from: 'minio', to: 'nb', label: 'LEE' }, { from: 'trino', to: 'minio', style: 'query' }, { from: 'nb', to: 'sup' },
      { from: 'air', to: 'nifi' }, { from: 'air', to: 'trino' }, { from: 'air', to: 'nb' }] },
  spec: { fields: [{ key: 'clusterName', label: 'Frontera del clúster (etiqueta)', max: 30 }],
    lists: [
      { key: 'chevrons', title: 'Fases (chevrones)', hint: 'Las fases horizontales van de izquierda a derecha; marca «vertical» las transversales (orquestación, seguridad…).', max: 10, blank: { name: 'Fase', vertical: false, color: '' },
        cols: [{ key: 'name', label: 'Nombre', max: 26 }, { key: 'vertical', label: 'Vertical (transversal)', short: 'Vertical', type: 'check' }, { key: 'color', label: 'Color propio', short: 'Color', type: 'select', options: CONCERN_OPTIONS }] },
      { key: 'sources', title: 'Fuentes externas', hint: 'Hasta 4.', max: 4, blank: { name: 'Fuente', sub: '' }, cols: [{ key: 'name', label: 'Nombre', max: 16 }, { key: 'sub', label: 'Detalle', max: 26 }] },
      { key: 'components', title: 'Componentes', hint: 'Nodo = caja dentro del clúster en su fase; barra = orquestación (arriba); transversal = franja bajo el clúster. Un solo focal.', max: 14, blank: { name: 'Componente', sub: '', role: '', chevron: '', kind: 'node', focal: false, color: '' },
        cols: [{ key: 'name', label: 'Nombre', max: 22 }, { key: 'sub', label: 'Detalle', max: 30 }, { key: 'role', label: 'Rol', max: 6 }, { key: 'chevron', label: 'Fase', type: 'ref', ref: 'chevrons' }, { key: 'kind', label: 'Tipo', type: 'select', options: [['node', 'Nodo'], ['bar', 'Barra (orquestación)'], ['cross', 'Transversal']] },
          { key: 'focal', label: 'Focal', type: 'check' }, { key: 'color', label: 'Color propio', short: 'Color', type: 'select', options: CONCERN_OPTIONS }] },
      { key: 'sourceLinks', title: 'Fuente → componente', hint: 'Entran por la izquierda del componente.', max: 8, blank: { from: '', to: '', label: '' },
        cols: [{ key: 'from', label: 'Fuente', type: 'ref', ref: 'sources' }, { key: 'to', label: 'Componente', type: 'ref', ref: 'components' }, { key: 'label', label: 'Etiqueta', max: 10 }] },
      { key: 'links', title: 'Componente → componente', hint: 'Lo que sale de la barra de orquestación es un disparo (discontinuo). «Lectura» = consulta de vuelta.', max: 12, blank: { from: '', to: '', label: '', style: 'flow' },
        cols: [{ key: 'from', label: 'De', type: 'ref', ref: 'components' }, { key: 'to', label: 'A', type: 'ref', ref: 'components' }, { key: 'label', label: 'Etiqueta', max: 10 }, { key: 'style', label: 'Tipo', type: 'select', options: [['flow', 'Flujo'], ['query', 'Lectura de vuelta']] }] },
    ] },
};

/* ================================================================== architecture-delta (references/type-architecture-delta.md) */
// Two synchronized topology snapshots (same grid, copied coordinates) around a ledger of changes. The public metadata contract of the skill
// (data-diagram, data-snapshot/data-grid, data-kind/object-id/status/signature, data-role="bounds", data-change/data-target) is emitted verbatim.
const DELTA_STATES = [['both', 'Ambas (se conserva)'], ['before', 'Solo antes (se elimina)'], ['after', 'Solo después (nuevo)']];
const safeId = (value, fallback) => { const v = String(value ?? '').replace(/[^A-Za-z0-9_.:-]/g, '').replace(/^[^A-Za-z]+/, ''); return v ? v.slice(0, 12) : fallback; };

function renderArchitectureDelta(input, skinName = 'light') {
  const prepared = prep(input, { components: { id: 'c' }, relationships: { id: 'r', refs: ['from', 'to', 'fromAfter', 'toAfter'] } }); input = prepared.model;
  const skin = skinOf(skinName), warnings = [], dark = skin.dark;
  if (prepared.dup) warnings.push(DUP_WARNING);
  const used = new Set();
  const uid = (value, fallback) => { let id = safeId(value, fallback), n = 2; while (used.has(id)) id = `${safeId(value, fallback)}${n++}`; used.add(id); return id; };
  let comps = arr(input.components).filter(c => c && String(c.name ?? '').trim()).map((c, i) => {
    const state = ['before', 'after'].includes(c.state) ? c.state : 'both', nameB = clip(c.name, 18), nameA = clip(c.nameAfter || c.name, 18), subB = clip(c.sub, 22), subA = clip(c.subAfter || c.sub, 22);
    const col = Math.max(0, Math.min(2, Math.round(Number(c.col) || 0))), row = Math.max(0, Math.min(5, Math.round(Number(c.row) || 0)));
    const has = v => v !== '' && v !== undefined && v !== null && Number.isFinite(Number(v));
    return { id: uid(c.id, `c${i + 1}`), state, nameB, nameA, subB, subA, col, row, colA: has(c.colAfter) ? Math.max(0, Math.min(2, Math.round(Number(c.colAfter)))) : col, rowA: has(c.rowAfter) ? Math.max(0, Math.min(5, Math.round(Number(c.rowAfter)))) : row };
  });
  if (comps.length > 8) { warnings.push('Más de 8 componentes únicos: se dibujan los primeros 8 (divide la migración en subsistemas).'); comps = comps.slice(0, 8); }
  const byId = Object.fromEntries(comps.map(c => [c.id, c])), idMap = Object.fromEntries(arr(input.components).filter(c => c && String(c.name ?? '').trim()).slice(0, 8).map((c, i) => [c.id, comps[i]?.id]));
  const inB = c => c.state !== 'after', inA = c => c.state !== 'before';
  comps.forEach(c => { c.moved = c.state === 'both' && (c.col !== c.colA || c.row !== c.rowA); c.changed = c.state === 'both' && (c.nameB !== c.nameA || c.subB !== c.subA); });
  const rels = arr(input.relationships).filter(r => r && idMap[r.from] && idMap[r.to] && idMap[r.from] !== idMap[r.to]).slice(0, 10).map((r, i) => {
    const state = ['before', 'after'].includes(r.state) ? r.state : 'both', fromB = idMap[r.from], toB = idMap[r.to], fromA = idMap[r.fromAfter] || fromB, toA = idMap[r.toAfter] || toB;
    return { id: uid(r.id, `r${i + 1}`), state, fromB, toB, fromA, toA, labelB: clip(r.label, 12).toUpperCase(), labelA: clip(r.labelAfter || r.label, 12).toUpperCase() };
  }).filter(r => {
    const okB = !inB(r) || (inB(byId[r.fromB]) && inB(byId[r.toB])), okA = !inA(r) || (inA(byId[r.fromA]) && inA(byId[r.toA]));
    if (!okB || !okA) warnings.push(`La relación ${r.id} apunta a un componente que no existe en esa instantánea: se omite.`);
    return okB && okA;
  });
  rels.forEach(r => { r.rewired = r.state === 'both' && (r.fromB !== r.fromA || r.toB !== r.toA); r.changed = r.state === 'both' && r.labelB !== r.labelA; });
  // ---- ledger (exact set of (target, change) pairs)
  const nm = id => byId[id]?.nameB ?? id, nmA = id => byId[id]?.nameA ?? id;
  const moveText = c => { const parts = []; if (c.colA !== c.col) parts.push(c.colA > c.col ? 'izquierda → derecha' : 'derecha → izquierda'); if (c.rowA !== c.row) parts.push(c.rowA > c.row ? 'arriba → abajo' : 'abajo → arriba'); return `${c.nameA}: ${parts.join(' y ')}`; };
  const ledger = [];
  comps.forEach(c => {
    if (c.state === 'before') ledger.push({ change: 'REMOVED', target: c.id, text: `Retirar ${c.nameB}` });
    else if (c.state === 'after') ledger.push({ change: 'ADDED', target: c.id, text: `Introducir ${c.nameA}` });
    else { if (c.changed) ledger.push({ change: 'CHANGED', target: c.id, text: c.nameB !== c.nameA ? `${c.nameB} → ${c.nameA}${c.subB !== c.subA ? ` (${c.subB} → ${c.subA})` : ''}` : `${c.nameB}: ${c.subB} → ${c.subA}` }); if (c.moved) ledger.push({ change: 'MOVED', target: c.id, text: moveText(c) }); }
  });
  rels.forEach(r => {
    if (r.state === 'before') ledger.push({ change: 'REMOVED', target: r.id, text: `${nm(r.fromB)} → ${nm(r.toB)}` });
    else if (r.state === 'after') ledger.push({ change: 'ADDED', target: r.id, text: `${nmA(r.fromA)} → ${nmA(r.toA)}` });
    else { if (r.rewired) ledger.push({ change: 'REWIRED', target: r.id, text: r.fromB === r.fromA ? `${nm(r.fromB)}: ${nm(r.toB)} → ${nmA(r.toA)}` : `${nm(r.fromB)} → ${nm(r.toB)} pasa a ${nmA(r.fromA)} → ${nmA(r.toA)}` }); if (r.changed) ledger.push({ change: 'CHANGED', target: r.id, text: `${r.labelB || '—'} → ${r.labelA || '—'}` }); }
  });
  if (ledger.length > 8) warnings.push(`Más de 8 entradas de cambios (${ledger.length}): se listan las primeras 8; divide la migración en fases.`);
  if (!ledger.length) warnings.push('No hay diferencias entre las dos instantáneas: añade, quita o cambia algo.');
  const entries = ledger.slice(0, 8);
  const changedComps = comps.filter(c => c.state !== 'both' || c.changed || c.moved).length, changedRels = rels.filter(r => r.state !== 'both' || r.rewired || r.changed).length;
  // ---- panel geometry (local coordinates, 4px grid)
  const rowsUsed = Math.max(4, ...comps.map(c => Math.max(c.row, c.rowA))) + 1, PANEL_W = 336, PANEL_H = Math.max(480, rowsUsed * 96 - 32), PY = 96;
  const rectOf = (c, snap) => ({ id: c.id, x: 8 + (snap === 'after' ? c.colA : c.col) * 88, y: (snap === 'after' ? c.rowA : c.row) * 96, w: 144, h: 64 });
  const panels = ['before', 'after'].map(snap => {
    const members = comps.filter(c => (snap === 'before' ? inB(c) : inA(c))), boxes = members.map(c => rectOf(c, snap));
    const mine = rels.filter(r => (snap === 'before' ? r.state !== 'after' : r.state !== 'before')).map(r => ({ id: r.id, from: snap === 'before' ? r.fromB : r.fromA, to: snap === 'before' ? r.toB : r.toA, r, style: 'default' }));
    const routed = mine.length ? route(boxes, mine.map(e => ({ id: e.id, from: e.from, to: e.to }))) : [];
    return { snap, members, boxes, edges: routed.map((e, i) => ({ ...e, r: mine[i].r, hops: [] })) };
  });
  // ---- ledger geometry
  const LX = 424, LY0 = 108, STEP = 60, preservedY = LY0 + Math.max(entries.length, 1) * STEP + 16;
  const panelBottom = Math.max(PY + PANEL_H, preservedY + 28), legendY = panelBottom + 32, W = 1200, H = legendY + 72;
  // ---- draw
  const label = (x, y, text, fill, size, font, weight, anchor, extra = '') => `<text x="${num(x)}" y="${num(y)}" fill="${fill}" font-size="${size}" font-family="${font}"${weight ? ` font-weight="${weight}"` : ''}${anchor ? ` text-anchor="${anchor}"` : ''}${extra}>${esc(text)}</text>`;
  let body = '';
  const titles = [[24, 'Antes', clip(input.beforeTitle, 44)], [424, 'Cambios', `${changedComps} componentes · ${changedRels} relaciones`], [840, 'Después', clip(input.afterTitle, 44)]];
  titles.forEach(([x, h, sub]) => { body += `        ${label(x, 28, h, skin.ink, 14, SANS, 600)}\n        ${label(x, 52, sub, skin.muted, 10, SANS)}\n`; });
  body += `        <path d="M 392 8 V ${panelBottom - 32} M 808 8 V ${panelBottom - 32}" stroke="${skin.inkA(0.12)}" stroke-width="1"/>\n`;
  const STATUS_WORD = { unchanged: 'UNCHANGED', added: 'ADDED', removed: 'REMOVED', changed: 'CHANGED', moved: 'MOVED', 'changed moved': 'CHANGED MOVED' };
  const GLYPH = { unchanged: '=', added: '+', removed: '−', changed: '~', moved: '↔', 'changed moved': '~↔' };
  const sigOf = (c, snap) => `${safeId(snap === 'after' ? c.nameA : c.nameB, 'c')}:${(snap === 'after' ? c.subA : c.subB) || '-'}`;
  const statusOfComp = c => (c.state === 'before' ? 'removed' : c.state === 'after' ? 'added' : c.changed && c.moved ? 'changed moved' : c.changed ? 'changed' : c.moved ? 'moved' : 'unchanged');
  const statusOfRel = r => (r.state === 'before' ? 'removed' : r.state === 'after' ? 'added' : r.changed && r.rewired ? 'changed rewired' : r.rewired ? 'rewired' : r.changed ? 'changed' : 'unchanged');
  const REL_STYLE = { unchanged: { w: 1.2, dash: '' }, added: { w: 2, dash: '' }, removed: { w: 1.2, dash: '4 4' }, rewired: { w: 1.2, dash: '8 3 2 3' }, changed: { w: 1.6, dash: '' }, 'changed rewired': { w: 1.6, dash: '8 3 2 3' } };
  let warnLabels = false;
  panels.forEach(panel => {
    const x0 = panel.snap === 'before' ? 24 : 840;
    body += `        <g data-snapshot="${panel.snap}" transform="translate(${x0} ${PY})" data-grid="${PANEL_W} ${PANEL_H} 4">\n<!-- Relationships precede components; endpoints meet the declared bounds. -->\n`;
    const labelEdges = [];
    panel.edges.forEach(e => {
      const st = statusOfRel(e.r), sty = REL_STYLE[st], d = roundedPath(e.pts, []);
      body += `<path data-kind="relationship" data-object-id="${esc(e.r.id)}" data-status="${st}" data-signature="${esc(safeId(panel.snap === 'before' ? e.r.labelB : e.r.labelA, 'link'))}" data-from="${esc(e.from)}" data-to="${esc(e.to)}" d="${d}" fill="none" stroke="${skin.muted}" stroke-width="${sty.w}"${sty.dash ? ` stroke-dasharray="${sty.dash}"` : ''} marker-end="url(#arrow)"/>\n`;
      const word = st === 'unchanged' ? (panel.snap === 'before' ? e.r.labelB : e.r.labelA) : st.toUpperCase();
      labelEdges.push({ pts: e.pts, label: word ? `${e.r.id} · ${word}` : e.r.id, color: skin.muted });
    });
    const placed = placeLabels(skin, labelEdges, panel.boxes, { size: 8, h: 16, ls: '0', pad: 8, gap: 6 });
    if (placed.missed.length) warnLabels = true;
    body += placed.markup.map(m => m.replace(/(<rect[^>]*?)\s+width="(\d+)"/, '$1 width="$2"')).join('\n') + (placed.markup.length ? '\n' : '');
    panel.members.forEach(c => {
      const r = rectOf(c, panel.snap), st = statusOfComp(c), accent = st.split(' ').includes('changed'), name = panel.snap === 'after' ? c.nameA : c.nameB, sub = panel.snap === 'after' ? c.subA : c.subB;
      const dash = st === 'removed' ? ' stroke-dasharray="4 4"' : st.split(' ').includes('moved') ? ' stroke-dasharray="1 4" stroke-linecap="round"' : '';
      body += `<g data-kind="component" data-object-id="${esc(c.id)}" data-status="${st}" data-signature="${esc(sigOf(c, panel.snap))}">\n`;
      body += `<rect data-role="bounds" x="${r.x}" y="${r.y}" width="144" height="64" rx="6" fill="${accent ? skin.accentA(dark ? 0.12 : 0.08) : NODE_FILL(skin)}" stroke="${accent ? skin.accent : skin.muted}" stroke-width="1.2"${dash}/>\n`;
      if (st === 'added') body += `<rect x="${r.x + 4}" y="${r.y + 4}" width="136" height="56" rx="4" fill="none" stroke="${skin.muted}" stroke-width="0.8"/>\n`;
      if (accent) body += `<path d="M ${r.x + 1} ${r.y + 12} V ${r.y + 52}" fill="none" stroke="${skin.accent}" stroke-width="3"/>\n`;
      body += `${label(r.x + 12, r.y + 15, `${GLYPH[st]} ${c.id} · ${STATUS_WORD[st]}`, skin.muted, 7.5, MONO)}\n${label(r.x + 12, r.y + 36, name, skin.ink, 12, SANS, 600)}\n${label(r.x + 12, r.y + 53, sub, skin.muted, 9, MONO)}\n</g>\n`;
    });
    body += '        </g>\n';
  });
  if (warnLabels) warnings.push('Alguna etiqueta de relación no cabe sin tapar otra cosa: reubica los componentes.');
  entries.forEach((e, i) => {
    const y = LY0 + i * STEP;
    const words = e.text.split(' '), lines = [''];
    words.forEach(wd => { if ((lines[lines.length - 1] + ' ' + wd).trim().length > 46 && lines.length < 2) lines.push(wd); else lines[lines.length - 1] = (lines[lines.length - 1] + ' ' + wd).trim(); });
    const tspans = lines.map((ln, k) => `<tspan x="${LX + 32}" y="${y + 23 + k * 15}" fill="${skin.ink}" font-size="12" font-family="${SANS}" letter-spacing="0">${esc(clip(ln, 48))}</tspan>`).join('');
    body += `        ${label(LX, y + 2, String(i + 1).padStart(2, '0'), skin.muted, 9, MONO)}\n        <text x="${LX + 32}" y="${y}" data-change="${e.change}" data-target="${esc(e.target)}" fill="${skin.muted}" font-size="8" font-family="${MONO}" letter-spacing="0.06em">${e.change} · ${esc(e.target)}${tspans}</text>\n`;
    if (i < entries.length - 1) body += `        <path d="M ${LX + 32} ${y + 46} H 776" stroke="${skin.inkA(0.12)}" stroke-width="0.8"/>\n`;
  });
  const kept = [...comps.filter(c => c.state === 'both' && !c.changed && !c.moved).map(c => c.nameB), ...rels.filter(r => r.state === 'both' && !r.rewired && !r.changed).map(r => r.id)];
  if (kept.length) body += `        ${label(LX, preservedY, 'PRESERVED', skin.muted, 8, MONO, undefined, undefined, ' letter-spacing="0.14em"')}\n        ${label(LX, preservedY + 20, clip(kept.join(' · '), 56), skin.muted, 11, SANS)}\n`;
  // legend
  body += `        <path d="M 24 ${legendY} H 1176" stroke="${skin.inkA(0.12)}" stroke-width="1"/>\n`;
  const lg = (x, text, draw) => `        ${draw}\n        ${label(x + 32, legendY + 28, text, skin.muted, 11, SANS)}\n`;
  const sw = (x, extra = '', inner = '') => `<rect x="${x}" y="${legendY + 16}" width="20" height="16" rx="3" fill="none" stroke="${skin.muted}" stroke-width="1"${extra}/>${inner}`;
  body += lg(24, '= Sin cambios', sw(24)) + lg(220, '+ Añadido', sw(220, '', `<rect x="224" y="${legendY + 20}" width="12" height="8" rx="1" fill="none" stroke="${skin.muted}" stroke-width="0.8"/>`)) + lg(416, '− Eliminado', sw(416, ' stroke-dasharray="4 4"'))
    + lg(612, '~ Cambiado', sw(612, '', `<path d="M 613 ${legendY + 20} V ${legendY + 28}" stroke="${skin.muted}" stroke-width="3"/>`)) + lg(808, '↔ Movido', sw(808, ' stroke-dasharray="1 4" stroke-linecap="round"'))
    + `        <path d="M 1004 ${legendY + 24} H 1024" fill="none" stroke="${skin.muted}" stroke-width="1.2" stroke-dasharray="8 3 2 3" marker-end="url(#arrow)"/>\n        ${label(1036, legendY + 28, '⇢ Recableado', skin.muted, 11, SANS)}\n`;
  body += `        ${label(24, legendY + 52, 'Los ID persisten entre instantáneas. Los trazos discontinuos y punteados codifican el cambio, no el protocolo.', skin.muted, 9, SANS)}\n        ${label(1176, legendY + 52, `${comps.length} componentes · ${rels.length} relaciones · ${entries.length} cambios`, skin.muted, 9, MONO, undefined, 'end')}\n`;
  let svg = shell(skin, input, 'Arquitectura antes y después', `Comparación de dos topologías: ${comps.length} componentes, ${rels.length} relaciones y ${entries.length} cambios listados entre ambas instantáneas.`, W, H, body);
  svg = svg.replace('<svg viewBox', '<svg data-diagram="architecture-delta" viewBox');
  return finish(W, H, warnings, svg, input);
}

KINDS_GRAPHS['architecture-delta'] = {
  label: 'Arquitectura antes / después', group: 'graphs', render: renderArchitectureDelta,
  sample: { kind: 'architecture-delta', title: 'Cumplimiento de pedidos, antes y después', eyebrow: 'Delta de arquitectura · Diagram Design', desc: 'Una cola duradera de pedidos reemplaza al despachador heredado, la API cambia de v1 a v2, el worker se mueve sin cambiar de versión y la tienda y la base quedan intactas; siete cambios listados entre ambas instantáneas.',
    beforeTitle: 'Despacho síncrono · v1', afterTitle: 'Cumplimiento en cola · v2',
    components: [
      { id: 'storefront', name: 'Tienda web', sub: 'web:v1', state: 'both', col: 1, row: 0 }, { id: 'api', name: 'API de pedidos', sub: 'pedidos:v1', subAfter: 'pedidos:v2', state: 'both', col: 1, row: 1 },
      { id: 'legacy', name: 'Despachador', sub: 'despachador:v1', state: 'before', col: 1, row: 2 }, { id: 'queue', name: 'Cola de pedidos', sub: 'duradera · 1+ vez', state: 'after', col: 1, row: 2 },
      { id: 'worker', name: 'Worker', sub: 'cumplimiento:v1', state: 'both', col: 0, row: 3, colAfter: 2 }, { id: 'db', name: 'Base de pedidos', sub: 'PostgreSQL', state: 'both', col: 1, row: 4 },
    ],
    relationships: [
      { id: 'r1', from: 'storefront', to: 'api', label: 'HTTPS', state: 'both' }, { id: 'r2', from: 'api', to: 'legacy', toAfter: 'queue', label: 'enviar', state: 'both' },
      { id: 'r3', from: 'legacy', to: 'worker', label: 'despachar', state: 'before' }, { id: 'r4', from: 'queue', to: 'worker', label: 'entregar', state: 'after' }, { id: 'r5', from: 'worker', to: 'db', label: 'SQL', state: 'both' },
    ] },
  spec: { fields: [{ key: 'beforeTitle', label: 'Nombre de la instantánea «Antes»', max: 44 }, { key: 'afterTitle', label: 'Nombre de la instantánea «Después»', max: 44 }],
    lists: [
      { key: 'components', title: 'Componentes', hint: 'Máx. 8 únicos. Un ID se cuenta una vez. Posición en rejilla: columna 0–2, fila 0–5 (antes); déjala en blanco en «después» para copiarla. Cambiar detalle o nombre = CAMBIADO; cambiar posición = MOVIDO.', max: 8, blank: { name: 'Componente', nameAfter: '', sub: '', subAfter: '', state: 'both', col: 1, row: 0, colAfter: '', rowAfter: '' },
        cols: [{ key: 'name', label: 'Nombre (antes)', short: 'Nombre', max: 18 }, { key: 'state', label: 'Presencia', type: 'select', options: DELTA_STATES }, { key: 'sub', label: 'Detalle (antes)', short: 'Detalle', max: 22 }, { key: 'subAfter', label: 'Detalle (después)', short: 'Det. después', max: 22 }, { key: 'nameAfter', label: 'Nombre (después)', short: 'Nom. después', max: 18 },
          { key: 'col', label: 'Columna antes (0–2)', short: 'Col', type: 'number' }, { key: 'row', label: 'Fila antes (0–5)', short: 'Fila', type: 'number' }, { key: 'colAfter', label: 'Columna después', short: 'Col. d.', type: 'number' }, { key: 'rowAfter', label: 'Fila después', short: 'Fila d.', type: 'number' }] },
      { key: 'relationships', title: 'Relaciones', hint: 'Máx. 10. Con extremos distintos en «después» la relación es RECABLEADA; con otra etiqueta, CAMBIADA.', max: 10, blank: { from: '', to: '', label: '', labelAfter: '', state: 'both', fromAfter: '', toAfter: '' },
        cols: [{ key: 'from', label: 'De', type: 'ref', ref: 'components' }, { key: 'to', label: 'A', type: 'ref', ref: 'components' }, { key: 'label', label: 'Protocolo', max: 12 }, { key: 'state', label: 'Presencia', type: 'select', options: DELTA_STATES }, { key: 'toAfter', label: 'A (después)', short: 'A después', type: 'ref', ref: 'components' }, { key: 'fromAfter', label: 'De (después)', short: 'De después', type: 'ref', ref: 'components' }, { key: 'labelAfter', label: 'Protocolo (después)', short: 'Prot. d.', max: 12 }] },
    ] },
};
