// Extra diagram kinds (Analysis family) for the no-AI builder: gantt, fishbone, wardley, tree, org-chart.
// See diagram-kinds.js for the contract. Each renderer follows references/type-<id>.md of the diagram-design skill and its budgets
// (references/layout-budget.md); a model that exceeds a budget is sliced and a warning is pushed. Ref columns that are empty or dangling
// fall back to the FIRST item of the target list (the generic editor's <select> cannot be blank and shows its first option).
import { lib } from './diagram-builder.js';

const { esc, num, ceil4, sansW, monoW, SANS, MONO, SKINS, roundedPath, renderNode, svgShell, slugify } = lib;

/* ------------------------------------------------------------------ small shared helpers */
const txt = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const clip = (text, max) => (text.length > max ? `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…` : text);
const blank = v => v === '' || v === undefined || v === null;
const numIn = (v, lo, hi, fallback) => { const n = blank(v) ? NaN : Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback; };
const list = v => (Array.isArray(v) ? v.filter(item => item && typeof item === 'object') : []);
const ids = (items, prefix) => { const seen = new Set(); return items.filter((it, i) => { it.id = String(it.id ?? `${prefix}${i + 1}`); if (seen.has(it.id)) return false; seen.add(it.id); return true; }); };

function text(x, y, s, { size = 12, weight, mono, fill, anchor, ls, italic } = {}) {
  return `<text x="${num(x)}" y="${num(y)}" fill="${fill}" font-size="${size}"${weight ? ` font-weight="${weight}"` : ''} font-family="${mono ? MONO : SANS}"${anchor ? ` text-anchor="${anchor}"` : ''}${ls ? ` letter-spacing="${ls}"` : ''}${italic ? ' font-style="italic"' : ''}>${esc(s)}</text>`;
}

/** Legend strip (references/primitives-core.md § Legend) with the extra swatches these types need. Items: {type, label, fill, stroke, dash, w}. */
function legend(skin, items, width, y) {
  let out = `        <line x1="40" y1="${y}" x2="${width - 40}" y2="${y}" stroke="${skin.inkA(0.1)}" stroke-width="0.8"/>\n        <text x="40" y="${y + 16}" fill="${skin.muted}" font-size="8" font-family="${MONO}" letter-spacing="0.18em">LEGEND</text>\n`;
  const swatchW = { box: 14, line: 20, dot: 10, diamond: 12, evolving: 36 };
  let x = 40, row = 0;
  for (const it of items) {
    const w = swatchW[it.type] + 6 + sansW(it.label, 8.5) + 28;
    if (x + w > width - 40 && x > 40) { x = 40; row += 1; }
    const ry = y + 32 + row * 20, dash = it.dash ? ` stroke-dasharray="${it.dash}"` : '';
    if (it.type === 'box') out += `        <rect x="${x}" y="${ry}" width="14" height="10" rx="2" fill="${it.fill}" stroke="${it.stroke}" stroke-width="${it.w || 1}"${dash}/>\n`;
    else if (it.type === 'line') out += `        <line x1="${x}" y1="${ry + 5}" x2="${x + 16}" y2="${ry + 5}" stroke="${it.stroke}" stroke-width="${it.w || 1.2}"${dash}/>\n`;
    else if (it.type === 'dot') out += `        <circle cx="${x + 5}" cy="${ry + 5}" r="4" fill="${it.fill}" stroke="${it.stroke}" stroke-width="${it.w || 1}"/>\n`;
    else if (it.type === 'diamond') out += `        <polygon points="${x + 6},${ry - 1} ${x + 12},${ry + 5} ${x + 6},${ry + 11} ${x},${ry + 5}" fill="${it.fill}" stroke="${it.stroke}" stroke-width="1"/>\n`;
    else if (it.type === 'evolving') out += `        <circle cx="${x + 5}" cy="${ry + 5}" r="4" fill="${it.fill}" stroke="${it.stroke}" stroke-width="1.5"/>\n        <line x1="${x + 12}" y1="${ry + 5}" x2="${x + 34}" y2="${ry + 5}" stroke="${it.stroke}" stroke-width="1.5" stroke-dasharray="5,4"/>\n`;
    out += `        ${text(x + swatchW[it.type] + 6, ry + 8, it.label, { size: 8.5, fill: skin.muted })}\n`;
    x += w;
  }
  return { markup: out, rows: row + 1 };
}

function finish(input, skin, { width, height, body, warnings, title, desc }) {
  return { width, height, warnings, svg: svgShell({ width, height, skin, slug: slugify(input.title || title), title: input.title || title, desc: input.desc || desc, body }), model: input };
}

function emptyCanvas(input, skin, title, hint, desc) {
  const body = `        ${text(500, 100, hint, { size: 9, mono: true, fill: skin.muted, anchor: 'middle', ls: '0.14em' })}\n`;
  return finish(input, skin, { width: 1000, height: 200, body, warnings: [], title, desc });
}

/* ------------------------------------------------------------------ gantt (references/type-gantt.md) */
function renderGantt(input = {}, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [];
  const weeks = Math.round(numIn(input.weeks, 2, 26, 12));
  const rawTasks = list(input.tasks);
  if (rawTasks.length > 12) warnings.push(`Más de 12 tareas (${rawTasks.length}): solo se dibujan 12; divide el plan.`);
  const phases = ids(list(input.phases).slice(0, 6), 'p').map(p => ({ id: p.id, name: txt(p.name, 24) }));
  if (list(input.phases).length > 6) warnings.push('Más de 6 fases: solo se dibujan 6.');
  const tasks = ids(rawTasks.slice(0, 12), 't').map(t => {
    const milestone = !!t.milestone, start = Math.round(numIn(t.start, 1, weeks, 1));
    return { name: txt(t.name, 28), phase: t.phase, focal: !!t.focal, milestone, start, len: milestone ? 1 : Math.round(numIn(t.len, 1, weeks - start + 1, 1)), tag: txt(t.tag, 10) };
  });
  const X0 = 200, X1 = 956, W = 1000, pitch = (X1 - X0) / weeks, xw = w => X0 + w * pitch;
  const groups = (phases.length ? phases : [{ id: '', name: '' }]).map((p, i) => ({ p, tasks: tasks.filter(t => (phases.some(q => q.id === t.phase) ? t.phase : phases[0]?.id ?? '') === p.id) })).filter(g => g.tasks.length);
  const zones = []; let y = 72;
  for (const g of groups) { const h = g.tasks.length * 40 + 12; zones.push({ ...g, y, h }); y += h + 16; }
  const bottom = zones.length ? y - 16 : 120, gridBottom = bottom + 16;
  let body = '        <!-- Phase zones (drawn before everything) -->\n';
  for (const z of zones) if (phases.length) body += `        <rect x="12" y="${z.y}" width="976" height="${z.h}" rx="6" fill="${skin.inkA(0.02)}" stroke="${skin.inkA(0.1)}" stroke-width="0.8"/>\n`;
  // calendar axis: period headers (or week numbers) + separators + week gridlines
  const periods = String(input.periods ?? '').split(',').map(s => txt(s, 14)).filter(Boolean).slice(0, Math.min(12, weeks));
  const seps = [];
  if (periods.length) {
    const span = weeks / periods.length;
    periods.forEach((label, i) => { body += `        ${text(xw(span * (i + 0.5)), 52, label, { size: 9, weight: 600, fill: skin.ink, anchor: 'middle' })}\n`; if (i) seps.push(xw(span * i)); });
    for (const x of seps) body += `        <line x1="${num(x)}" y1="36" x2="${num(x)}" y2="${gridBottom}" stroke="${skin.inkA(0.08)}" stroke-width="0.8" stroke-dasharray="3,3"/>\n`;
  } else for (let i = 0; i < weeks; i++) body += `        ${text(xw(i + 0.5), 52, `S${i + 1}`, { size: 8, mono: true, fill: skin.muted, anchor: 'middle' })}\n`;
  for (let i = 1; i < weeks; i++) { const x = xw(i); if (!seps.some(s => Math.abs(s - x) < 0.5)) body += `        <line x1="${num(x)}" y1="60" x2="${num(x)}" y2="${gridBottom}" stroke="${skin.inkA(0.05)}" stroke-width="0.6"/>\n`; }
  body += `        <line x1="${X0}" y1="60" x2="${X1}" y2="60" stroke="${skin.inkA(0.2)}" stroke-width="0.8"/>\n        <line x1="${X0}" y1="36" x2="${X0}" y2="${gridBottom}" stroke="${skin.inkA(0.2)}" stroke-width="0.8"/>\n`;
  if (phases.length) for (const z of zones) body += `        ${text(20, z.y + 13, z.p.name.toUpperCase(), { size: 7, mono: true, fill: skin.inkA(0.4), ls: '0.14em' })}\n`;
  const today = numIn(input.today, 0, weeks, 0);
  if (today >= 1) {
    const x = xw(today - 0.5);
    body += `        <line x1="${num(x)}" y1="40" x2="${num(x)}" y2="${gridBottom}" stroke="${skin.muted}" stroke-width="1" stroke-dasharray="4,3"/>\n        ${text(x, 32, 'HOY', { size: 7, mono: true, fill: skin.muted, anchor: 'middle', ls: '0.14em' })}\n`;
  }
  // task rows
  let busiest = 0;
  for (const z of zones) {
    z.tasks.forEach((t, i) => {
      const row = z.y + 12 + i * 40, by = row + 8, color = t.focal ? skin.accent : skin.ink;
      body += `        ${text(20, row + 24, t.name, { size: 10, weight: 600, fill: color })}\n`;
      if (t.milestone) {
        const cx = xw(t.start - 1 + t.len / 2), cy = by + 12, pts = `${num(cx)},${cy - 9} ${num(cx + 9)},${cy} ${num(cx)},${cy + 9} ${num(cx - 9)},${cy}`;
        body += `        <polygon points="${pts}" fill="${skin.paper}"/>\n        <polygon points="${pts}" fill="${t.focal ? skin.accent : skin.ink}" stroke="${t.focal ? skin.accent : skin.ink}" stroke-width="1"/>\n`;
        return;
      }
      const x = Math.round(xw(t.start - 1) * 100) / 100, w = Math.round(t.len * pitch * 100) / 100;
      body += `        <rect x="${num(x)}" y="${by}" width="${num(w)}" height="24" rx="4" fill="${skin.paper}"/>\n        <rect x="${num(x)}" y="${by}" width="${num(w)}" height="24" rx="4" fill="${t.focal ? skin.accentA(0.12) : skin.mutedA(0.15)}" stroke="${t.focal ? skin.accent : skin.muted}" stroke-width="1"/>\n`;
      if (t.tag) {
        if (monoW(t.tag, 9) + 8 <= w) body += `        ${text(x + w / 2, by + 17, t.tag.toUpperCase(), { size: 9, mono: true, fill: t.focal ? skin.accent : skin.muted, anchor: 'middle' })}\n`;
        else warnings.push(`La etiqueta «${t.tag}» no cabe en la barra de «${t.name}».`);
      }
    });
    const bars = z.tasks.filter(t => !t.milestone);
    busiest = Math.max(busiest, ...bars.map(a => bars.filter(b => b.start < a.start + a.len && a.start < b.start + b.len).length));
  }
  if (busiest > 5) warnings.push('Más de 5 pistas en paralelo dentro de una fase: se lee mal.');
  if (tasks.filter(t => t.focal).length > 1) warnings.push('Más de 1 tarea en acento: solo la crítica debe destacar.');
  if (!tasks.length) body += `        ${text(578, 110, 'AÑADE TAREAS PARA EMPEZAR', { size: 9, mono: true, fill: skin.muted, anchor: 'middle', ls: '0.14em' })}\n`;
  const focal = tasks.find(t => t.focal);
  const items = [];
  if (focal) items.push({ type: 'box', fill: skin.accentA(0.12), stroke: skin.accent, label: `${focal.name} · tarea crítica` });
  items.push({ type: 'box', fill: skin.mutedA(0.15), stroke: skin.muted, label: 'Tarea' });
  if (tasks.some(t => t.milestone)) items.push({ type: 'diamond', fill: skin.ink, stroke: skin.ink, label: 'Hito' });
  if (phases.length) items.push({ type: 'box', fill: skin.inkA(0.02), stroke: skin.inkA(0.1), w: 0.8, label: 'Fase' });
  if (today >= 1) items.push({ type: 'line', stroke: skin.muted, w: 1, dash: '4,3', label: 'Hoy' });
  const legendY = gridBottom + 14, lg = legend(skin, items, W, legendY);
  return finish(input, skin, { width: W, height: legendY + 44 + lg.rows * 20, body: body + lg.markup, warnings, title: 'Diagrama de Gantt', desc: `Diagrama de Gantt de ${weeks} semanas con ${tasks.length} tareas.` });
}

const GANTT_SAMPLE = {
  kind: 'gantt', title: 'Lanzamiento del Q2 · plan de 12 semanas', eyebrow: 'Gantt · Diagram Design',
  desc: 'Diagrama de Gantt de doce semanas: investigación y entrevistas, diseño y revisión, desarrollo, beta y lanzamiento.',
  weeks: 12, periods: 'Abril, Mayo, Junio', today: 6,
  phases: [{ id: 'p1', name: 'Descubrimiento' }, { id: 'p2', name: 'Diseño' }, { id: 'p3', name: 'Lanzamiento' }],
  tasks: [
    { id: 't1', name: 'Investigación de mercado', phase: 'p1', start: 1, len: 2 }, { id: 't2', name: 'Entrevistas a usuarios', phase: 'p1', start: 2, len: 2 },
    { id: 't3', name: 'Wireframes', phase: 'p2', start: 4, len: 2 }, { id: 't4', name: 'Prototipo', phase: 'p2', start: 5, len: 3 },
    { id: 't5', name: 'Revisión de diseño', phase: 'p2', start: 8, len: 1, focal: true, tag: 'CRÍTICO' },
    { id: 't6', name: 'Desarrollo', phase: 'p3', start: 7, len: 4 }, { id: 't7', name: 'Pruebas beta', phase: 'p3', start: 10, len: 3 },
    { id: 't8', name: 'Lanzamiento', phase: 'p3', start: 12, len: 1, milestone: true },
  ],
};
const GANTT_SPEC = {
  fields: [{ key: 'weeks', label: 'Semanas (2–26)', type: 'number' }, { key: 'periods', label: 'Periodos del eje (separados por coma)', max: 80 }, { key: 'today', label: 'Semana de hoy (0 = sin marca)', type: 'number' }],
  lists: [
    { key: 'phases', title: 'Fases', hint: 'Agrupan las tareas en zonas.', max: 6, blank: { name: 'Fase' }, cols: [{ key: 'name', label: 'Nombre', max: 24 }] },
    { key: 'tasks', title: 'Tareas', hint: 'Máx. 12. Inicio y duración en semanas; solo la tarea crítica va en acento.', max: 12, blank: { name: 'Tarea', phase: '', start: 1, len: 2, focal: false, milestone: false, tag: '' },
      cols: [{ key: 'name', label: 'Nombre', max: 28 }, { key: 'phase', label: 'Fase', type: 'ref', ref: 'phases' }, { key: 'start', label: 'Semana de inicio', type: 'number' }, { key: 'len', label: 'Duración (semanas)', type: 'number' },
        { key: 'tag', label: 'Etiqueta en la barra', max: 10 }, { key: 'focal', label: 'Crítica (acento)', short: 'Crítica', type: 'check' }, { key: 'milestone', label: 'Hito (rombo)', short: 'Hito', type: 'check' }] },
  ],
};

/* ------------------------------------------------------------------ fishbone (references/type-fishbone.md) */
function wrapWords(s, perLine, maxLines) {
  const lines = []; let cur = '';
  for (const word of s.split(' ').filter(Boolean)) {
    if (cur && (cur + ' ' + word).length > perLine) { lines.push(cur); cur = word; } else cur = cur ? `${cur} ${word}` : word;
  }
  if (cur) lines.push(cur);
  const cut = lines.length > maxLines;
  const out = lines.slice(0, maxLines).map(l => clip(l, perLine));
  if (cut) out[maxLines - 1] = clip(`${out[maxLines - 1]} …`, perLine);
  return { lines: out, cut };
}

function renderFishbone(input = {}, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [], OX = 40, CY = 320;
  const rawCats = list(input.categories);
  if (rawCats.length > 6) warnings.push('Más de 6 categorías: solo se dibujan 6.');
  const cats = ids(rawCats.slice(0, 6), 'c').map(c => ({ id: c.id, name: txt(c.name, 16).toUpperCase(), root: !!c.root, causes: [] }));
  if (cats.length > 5) warnings.push('Con 6 categorías el lienzo se ensancha: considera dividir por subsistema.');
  list(input.causes).forEach(c => {
    const cat = cats.find(k => k.id === c.cat) || cats[0], label = txt(c.text, 80);
    if (!cat || !label) return;
    if (cat.causes.length >= 3) { warnings.push(`«${cat.name}» tiene más de 3 subcausas: se muestran 3.`); return; }
    cat.causes.push(label);
  });
  const roots = cats.filter(c => c.root);
  if (roots.length > 1) warnings.push('Más de una causa raíz marcada: solo la primera va en acento.');
  const rootCat = roots[0];
  cats.filter(c => !c.causes.length).forEach(c => warnings.push(`La categoría «${c.name}» no tiene subcausas: es un marcador, no un hallazgo.`));
  const HEAD = Math.max(720, 400 + 160 * cats.length), W = HEAD + 280, gx = x => x + OX;
  let bones = '', ticks = '', tags = '';
  cats.forEach((cat, i) => {
    const k = i + 1, above = k % 2 === 1, sgn = above ? -1 : 1, attach = HEAD - 160 - 160 * k, farX = attach - 96, farY = CY + sgn * 168, isRoot = cat === rootCat;
    bones += `        <line x1="${gx(attach)}" y1="${CY}" x2="${gx(farX)}" y2="${farY}" stroke="${isRoot ? skin.accent : skin.ink}" stroke-width="1.2"/>\n`;
    const ms = { 1: [3], 2: [2, 4], 3: [1, 3, 5] }[cat.causes.length] || [];
    cat.causes.forEach((cause, j) => {
      const tx = attach - 16 * ms[j], ty = CY + sgn * 28 * ms[j], labelX = tx - 36, room = Math.floor((labelX + 32) / monoW('x', 9));
      const label = clip(cause, Math.min(34, room));
      if (label !== cause) warnings.push(`La subcausa «${cause}» se recortó para caber.`);
      ticks += `        <line x1="${gx(tx)}" y1="${ty}" x2="${gx(tx - 32)}" y2="${ty}" stroke="${skin.muted}" stroke-width="1"/>\n        ${text(gx(labelX), ty + (above ? -4 : 12), label, { size: 9, mono: true, fill: skin.muted, anchor: 'end' })}\n`;
    });
    const tw = Math.max(120, ceil4(sansW(cat.name, 12) * 1.1 + 24)), ty0 = above ? farY - 36 : farY + 8;
    tags += `        <rect x="${gx(farX - tw / 2)}" y="${ty0}" width="${tw}" height="28" rx="4" fill="${skin.paper}"/>\n        <rect x="${gx(farX - tw / 2)}" y="${ty0}" width="${tw}" height="28" rx="4" fill="${isRoot ? skin.accentA(skin.accentTint) : skin.paper}" stroke="${isRoot ? skin.accent : skin.ink}" stroke-width="0.8"/>\n        ${text(gx(farX), ty0 + 18, cat.name, { size: 12, weight: 600, fill: isRoot ? skin.accent : skin.ink, anchor: 'middle' })}\n`;
  });
  const effect = wrapWords(txt(input.effect, 60), 25, 2);
  if (effect.cut) warnings.push('El efecto observado se recortó a 2 líneas.');
  const ex = gx(HEAD), ey = CY - 48;
  let body = `        <defs>\n          <marker id="fishbone-arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="${skin.ink}"/></marker>\n        </defs>\n`;
  body += `        <!-- Spine -->\n        <line x1="${gx(120)}" y1="${CY}" x2="${ex}" y2="${CY}" stroke="${skin.ink}" stroke-width="1.2" marker-end="url(#fishbone-arrow)"/>\n        <!-- Bones -->\n${bones}        <!-- Sub-cause ticks + labels -->\n${ticks}        <!-- Category tag boxes -->\n${tags}`;
  body += `        <!-- Effect box -->\n        <rect x="${ex}" y="${ey}" width="200" height="96" rx="6" fill="${skin.paper}"/>\n        <rect x="${ex}" y="${ey}" width="200" height="96" rx="6" fill="${skin.accentA(skin.accentTint)}" stroke="${skin.accent}" stroke-width="1"/>\n`;
  body += `        <rect x="${ex + 8}" y="${ey + 8}" width="48" height="12" rx="2" fill="transparent" stroke="${skin.accentA(0.4)}" stroke-width="0.8"/>\n        <text x="${ex + 32}" y="${ey + 17}" fill="${skin.accent}" font-size="7" font-family="${MONO}" text-anchor="middle" letter-spacing="0.08em">EFECTO</text>\n`;
  const ly0 = effect.lines.length > 1 ? CY + 4 : CY + 12;
  effect.lines.forEach((line, i) => { body += `        ${text(ex + 100, ly0 + i * 16, line, { size: 12, weight: 600, fill: skin.ink, anchor: 'middle' })}\n`; });
  if (!cats.length && !effect.lines.length) body += `        ${text(ex - 220, CY - 16, 'AÑADE CATEGORÍAS Y UN EFECTO', { size: 9, mono: true, fill: skin.muted, anchor: 'middle', ls: '0.14em' })}\n`;
  const items = [{ type: 'line', stroke: skin.ink, label: 'Categoría (espina)' }];
  if (rootCat) items.push({ type: 'line', stroke: skin.accent, label: 'Causa raíz confirmada' });
  items.push({ type: 'line', stroke: skin.muted, w: 1, label: 'Subcausa' }, { type: 'box', fill: skin.accentA(skin.accentTint), stroke: skin.accent, label: 'Efecto observado' });
  const lg = legend(skin, items, W, 560);
  return finish(input, skin, { width: W, height: 560 + 44 + lg.rows * 20, body: body + lg.markup, warnings, title: 'Diagrama de espina de pescado', desc: `Espina de pescado con ${cats.length} categorías de causas para un efecto observado.` });
}

const FISHBONE_SAMPLE = {
  kind: 'fishbone', title: 'Latencia p99 del checkout · espina de pescado', eyebrow: 'Espina de pescado · Diagram Design',
  desc: 'Espina de pescado que rastrea un incidente de latencia del checkout hasta cinco categorías de causas; un índice faltante en Datos es la causa raíz confirmada.',
  effect: 'Latencia p99 del checkout 4x durante 90 min',
  categories: [{ id: 'c1', name: 'Despliegue' }, { id: 'c2', name: 'Datos', root: true }, { id: 'c3', name: 'Ejecución' }, { id: 'c4', name: 'Observabilidad' }, { id: 'c5', name: 'Personas' }],
  causes: [
    { id: 'u1', cat: 'c1', text: 'canary omitido' }, { id: 'u2', cat: 'c1', text: 'deriva de configuración' },
    { id: 'u3', cat: 'c2', text: 'falta índice en orders.created_at' }, { id: 'u4', cat: 'c2', text: 'tabla 3x sobre lo previsto' },
    { id: 'u5', cat: 'c3', text: 'pool de conexiones limitado a 20' }, { id: 'u6', cat: 'c3', text: 'pausas del GC' },
    { id: 'u7', cat: 'c4', text: 'sin alerta de p99' }, { id: 'u8', cat: 'c4', text: 'panel muestreado cada 5 min' },
    { id: 'u9', cat: 'c5', text: 'relevo de guardia en incidente' },
  ],
};
const FISHBONE_SPEC = {
  fields: [{ key: 'effect', label: 'Efecto observado (síntoma, no solución)', max: 60 }],
  lists: [
    { key: 'categories', title: 'Categorías (espinas)', hint: 'Máx. 6; marca solo UNA como causa raíz confirmada (acento).', max: 6, blank: { name: 'Categoría', root: false }, cols: [{ key: 'name', label: 'Nombre', max: 16 }, { key: 'root', label: 'Causa raíz', short: 'Raíz', type: 'check' }] },
    { key: 'causes', title: 'Subcausas', hint: 'Máx. 3 por categoría.', max: 18, blank: { cat: '', text: '' }, cols: [{ key: 'cat', label: 'Categoría', type: 'ref', ref: 'categories' }, { key: 'text', label: 'Subcausa', max: 34 }] },
  ],
};

/* ------------------------------------------------------------------ wardley (references/type-wardley.md) */
const BANDS = [['genesis', 'GÉNESIS'], ['custom', 'A MEDIDA'], ['product', 'PRODUCTO'], ['commodity', 'COMMODITY']];

function renderWardley(input = {}, skinName = 'light') {
  const skin = SKINS[skinName], warnings = [], W = 1000, H = 460, AX = 120, AR = 920, AT = 60, AB = 340;
  const raw = list(input.components);
  if (raw.length > 9) warnings.push('Más de 9 componentes: solo se dibujan 9.');
  const comps = ids(raw.slice(0, 9), 'c').map(c => {
    const band = Math.max(0, BANDS.findIndex(b => b[0] === c.band)), pos = numIn(c.pos, 0, 100, 50);
    return { id: c.id, name: txt(c.name, 26), x: AX + 200 * band + 20 + (160 * pos) / 100, y: AT + Math.round(numIn(c.vis, 1, 8, 1)) * 32, side: c.side, moves: !!c.moves };
  });
  const byId = Object.fromEntries(comps.map(c => [c.id, c]));
  const seen = new Set();
  const links = list(input.links).map(l => ({ a: byId[l.from] || comps[0], b: byId[l.to] || comps[0] })).filter(l => l.a && l.b && l.a !== l.b && !seen.has(l.a.id + '>' + l.b.id) && seen.add(l.a.id + '>' + l.b.id));
  if (links.length > 12) warnings.push(`Más de 12 vínculos (${links.length}): solo se dibujan 12.`);
  const drawn = links.slice(0, 12);
  const movers = comps.filter(c => c.moves);
  if (movers.length > 2) warnings.push('Más de 2 flechas de movimiento: solo se dibujan 2.');
  const arrows = movers.slice(0, 2).map(c => ({ c, x1: c.x + 8, x2: Math.min(c.x + 84, AR - 4) })).filter(a => a.x2 - a.x1 >= 16);
  comps.filter(c => !drawn.some(l => l.a === c || l.b === c)).forEach(c => warnings.push(`«${c.name}» no tiene vínculo de dependencia: conéctalo o quítalo.`));
  comps.forEach((c, i) => comps.slice(i + 1).forEach(d => { if (Math.hypot(c.x - d.x, c.y - d.y) < 14) warnings.push(`«${c.name}» y «${d.name}» se solapan.`); }));
  // labels: first free side (given side first), never over another label, dot or movement arrow
  const placed = [], boxes = comps.map(c => ({ x: c.x - 9, y: c.y - 9, w: 18, h: 18 })).concat(arrows.map(a => ({ x: a.x1, y: a.c.y - 5, w: a.x2 - a.x1, h: 10 })));
  const hit = (r, s) => r.x < s.x + s.w + 4 && r.x + r.w + 4 > s.x && r.y < s.y + s.h + 2 && r.y + r.h + 2 > s.y;
  const labels = comps.map(c => {
    const w = sansW(c.name, 12) + 6, order = [c.side, 'top', 'bottom', 'right', 'left'].filter((s, i, a) => ['top', 'bottom', 'right', 'left'].includes(s) && a.indexOf(s) === i);
    const geo = {
      top: { rect: { x: c.x - w / 2, y: c.y - 24, w, h: 14 }, tx: c.x, ty: c.y - 12, anchor: 'middle' }, bottom: { rect: { x: c.x - w / 2, y: c.y + 12, w, h: 14 }, tx: c.x, ty: c.y + 24, anchor: 'middle' },
      right: { rect: { x: c.x + 12, y: c.y - 8, w, h: 14 }, tx: c.x + 16, ty: c.y + 4, anchor: 'start' }, left: { rect: { x: c.x - 12 - w, y: c.y - 8, w, h: 14 }, tx: c.x - 16, ty: c.y + 4, anchor: 'end' },
    };
    const ok = g => g.rect.x >= AX + 4 && g.rect.x + g.rect.w <= W - 8 && g.rect.y >= AT + 4 && g.rect.y + g.rect.h <= AB - 2 && !boxes.some(b => b !== boxes[comps.indexOf(c)] && hit(g.rect, b)) && !placed.some(p => hit(g.rect, p));
    const pick = order.map(s => geo[s]).find(ok) || geo[order[0]];
    placed.push(pick.rect);
    return `        ${text(pick.tx, pick.ty, c.name, { size: 12, weight: 600, fill: skin.ink, anchor: pick.anchor })}\n`;
  });
  let body = `        <!-- Axis lines (value chain vertical, evolution horizontal) -->\n        <line x1="${AX}" y1="${AT}" x2="${AX}" y2="${AB}" stroke="${skin.inkA(0.2)}" stroke-width="1"/>\n        <line x1="${AX}" y1="${AB}" x2="${AR}" y2="${AB}" stroke="${skin.inkA(0.2)}" stroke-width="1"/>\n        <!-- Evolution band separators -->\n`;
  for (const x of [320, 520, 720]) body += `        <line x1="${x}" y1="${AT}" x2="${x}" y2="${AB}" stroke="${skin.inkA(0.1)}" stroke-width="0.8" stroke-dasharray="4,4"/>\n`;
  BANDS.forEach(([, label], i) => { body += `        ${text(220 + 200 * i, 356, label, { size: 8, mono: true, fill: skin.muted, anchor: 'middle', ls: '0.18em' })}\n`; });
  body += `        <!-- Value-chain axis labels (stacked lines, never writing-mode) -->\n`;
  [['VISIBLE AL', 44], ['USUARIO', 56], ['INVISIBLE', 352]].forEach(([s, y]) => { body += `        ${text(112, y, s, { size: 9, weight: 500, mono: true, fill: skin.ink, anchor: 'end', ls: '0.14em' })}\n`; });
  body += '        <!-- Dependency links (exempt from the orthogonal-elbow rule: position is the data) -->\n';
  for (const l of drawn) body += `        <line x1="${num(l.a.x)}" y1="${l.a.y}" x2="${num(l.b.x)}" y2="${l.b.y}" stroke="${skin.muted}" stroke-width="0.8"/>\n`;
  if (arrows.length) body += '        <!-- Movement arrows (accent, dashed, always toward commodity) -->\n';
  for (const a of arrows) body += `        <line x1="${num(a.x1)}" y1="${a.c.y}" x2="${num(a.x2)}" y2="${a.c.y}" stroke="${skin.accent}" stroke-width="1.5" stroke-dasharray="5,4" marker-end="url(#arrow-accent)"/>\n`;
  body += '        <!-- Components -->\n';
  comps.forEach((c, i) => {
    const moving = arrows.some(a => a.c === c);
    body += `        <circle cx="${num(c.x)}" cy="${c.y}" r="6" fill="${moving ? skin.accentA(skin.accentTint) : skin.paper}" stroke="${moving ? skin.accent : skin.ink}" stroke-width="${moving ? 1.5 : 1}"/>\n${labels[i]}`;
  });
  if (!comps.length) body += `        ${text(520, 200, 'AÑADE COMPONENTES PARA EMPEZAR', { size: 9, mono: true, fill: skin.muted, anchor: 'middle', ls: '0.14em' })}\n`;
  const items = [{ type: 'dot', fill: skin.paper, stroke: skin.ink, label: 'Componente' }, { type: 'line', stroke: skin.muted, w: 0.8, label: 'Dependencia' }];
  if (arrows.length) items.push({ type: 'evolving', fill: skin.accentA(skin.accentTint), stroke: skin.accent, label: 'Evolucionando' });
  const note = txt(input.note, 90), lg = legend(skin, items, W, 396);
  const noteX = 40 + items.reduce((s, it) => s + { box: 14, line: 20, dot: 10, diamond: 12, evolving: 36 }[it.type] + 6 + sansW(it.label, 8.5) + 28, 0) + 24;
  const noteMarkup = note && noteX + sansW(note, 8.5) <= W - 40 ? `        ${text(noteX, 440, note, { size: 8.5, fill: skin.muted, italic: true })}\n` : '';
  if (note && !noteMarkup) warnings.push('La nota de la leyenda no cabe en la línea: acórtala.');
  return finish(input, skin, { width: W, height: H + (lg.rows - 1) * 20, body: body + lg.markup + noteMarkup, warnings, title: 'Mapa de Wardley', desc: `Mapa de Wardley con ${comps.length} componentes, ${drawn.length} dependencias y ${arrows.length} flechas de movimiento.` });
}

const WARDLEY_SAMPLE = {
  kind: 'wardley', title: 'Producto de asistente de IA · mapa de Wardley', eyebrow: 'Mapa de Wardley · Diagram Design',
  desc: 'Mapa de Wardley que sitúa la cadena de valor de un asistente de IA, desde la necesidad visible hasta la infraestructura, contra su evolución; la orquestación de agentes avanza hacia producto.',
  note: 'Lo que cuenta es la posición en la evolución; la flecha marca lo que está por convertirse en producto.',
  components: [
    { id: 'c1', name: 'Respuesta en contexto', band: 'custom', pos: 50, vis: 1 }, { id: 'c2', name: 'Interfaz de chat', band: 'product', pos: 50, vis: 2 },
    { id: 'c3', name: 'Orquestación de agentes', band: 'custom', pos: 50, vis: 3, moves: true }, { id: 'c4', name: 'Banco de evaluación', band: 'genesis', pos: 50, vis: 4 },
    { id: 'c5', name: 'Base vectorial', band: 'product', pos: 50, vis: 5 }, { id: 'c6', name: 'API de LLM', band: 'product', pos: 75, vis: 6 },
    { id: 'c7', name: 'Cómputo GPU', band: 'commodity', pos: 50, vis: 7 }, { id: 'c8', name: 'Almacenamiento de objetos', band: 'commodity', pos: 50, vis: 8, side: 'right' },
  ],
  links: [{ from: 'c1', to: 'c2' }, { from: 'c2', to: 'c3' }, { from: 'c3', to: 'c4' }, { from: 'c3', to: 'c5' }, { from: 'c3', to: 'c6' }, { from: 'c5', to: 'c8' }, { from: 'c6', to: 'c7' }, { from: 'c4', to: 'c6' }],
};
const WARDLEY_SPEC = {
  fields: [{ key: 'note', label: 'Nota de la leyenda (opcional)', max: 90 }],
  lists: [
    { key: 'components', title: 'Componentes', hint: 'Máx. 9. Posición dentro de la banda de evolución (0–100) y nivel de visibilidad (1 = visible al usuario … 8 = invisible); máx. 2 con flecha de movimiento.', max: 9,
      blank: { name: 'Componente', band: 'custom', pos: 50, vis: 1, side: '', moves: false },
      cols: [{ key: 'name', label: 'Nombre', max: 26 }, { key: 'band', label: 'Banda de evolución', type: 'select', options: BANDS.map(([id, label]) => [id, label[0] + label.slice(1).toLowerCase()]) },
        { key: 'pos', label: 'Posición en la banda (0–100)', type: 'number' }, { key: 'vis', label: 'Visibilidad (1–8)', type: 'number' },
        { key: 'side', label: 'Etiqueta', type: 'select', options: [['', 'Automática'], ['top', 'Arriba'], ['bottom', 'Abajo'], ['right', 'Derecha'], ['left', 'Izquierda']] }, { key: 'moves', label: 'Evoluciona →', short: 'Evoluciona', type: 'check' }] },
    { key: 'links', title: 'Dependencias', hint: 'De un componente hacia el que necesita (más abajo en la cadena). Máx. 12.', max: 12, blank: { from: '', to: '' },
      cols: [{ key: 'from', label: 'Componente', type: 'ref', ref: 'components' }, { key: 'to', label: 'Depende de', type: 'ref', ref: 'components' }] },
  ],
};

/* ------------------------------------------------------------------ tree + org chart: shared hierarchy layout */
/** Root = first item; items with a missing / self / cyclic parent hang from the root. Slices to depth / breadth / total budgets. */
function buildHierarchy(items, { maxDepth, maxChildren, maxNodes }, warnings) {
  const nodes = items.map(it => ({ ...it, children: [] })), byId = Object.fromEntries(nodes.map(n => [n.id, n])), root = nodes[0];
  if (!root) return { root: null, nodes: [] };
  const parentOf = n => (n === root ? null : byId[n.parent] && byId[n.parent] !== n ? byId[n.parent] : root);
  for (const n of nodes) { // break cycles: a chain that does not reach the root is re-hung from the root
    let p = parentOf(n), hops = 0;
    while (p && p !== root && hops++ <= nodes.length) p = parentOf(p);
    n.up = p === root || n === root ? parentOf(n) : root;
  }
  const out = []; let cut = { depth: 0, breadth: 0, total: 0 };
  const walk = (n, depth) => {
    if (out.length >= maxNodes) { cut.total++; return; }
    n.depth = depth; out.push(n);
    const kids = nodes.filter(k => k.up === n);
    kids.slice(0, maxChildren).forEach(k => { if (depth + 1 >= maxDepth) cut.depth++; else { n.children.push(k); walk(k, depth + 1); } });
    cut.breadth += Math.max(0, kids.length - maxChildren);
  };
  walk(root, 0);
  if (cut.depth) warnings.push(`Más de ${maxDepth} niveles: se omiten ${cut.depth} elemento(s) más profundos.`);
  if (cut.breadth) warnings.push(`Más de ${maxChildren} hijos bajo un mismo padre: se omiten ${cut.breadth}.`);
  if (cut.total) warnings.push(`Más de ${maxNodes} elementos: se omiten ${cut.total}.`);
  return { root, nodes: out };
}

const HW = [120, 128, 144, 160, 200, 240];                         // multiples of 8 so centres stay on the 4px grid
const hierarchyWidth = (need, min) => HW.find(w => w >= Math.max(need, min)) ?? 240;

/** Tidy layout: leaves take consecutive slots, parents centre over their children. Returns rows and the content extent. */
function layoutHierarchy({ root, nodes }, { rootW, w, h, gapX, gapY, x0, y0 }) {
  const pitch = w + gapX; let slot = 0;
  const place = n => {
    n.w = n === root ? rootW : w; n.h = h; n.y = y0 + n.depth * (h + gapY);
    if (!n.children.length) { n.cx = x0 + w / 2 + slot++ * pitch; return; }
    n.children.forEach(place);
    n.cx = Math.round((n.children[0].cx + n.children[n.children.length - 1].cx) / 2 / 4) * 4;
  };
  place(root);
  nodes.forEach(n => { n.x = n.cx - n.w / 2; });
  return { right: Math.max(...nodes.map(n => n.x + n.w)), left: Math.min(...nodes.map(n => n.x)), rows: Math.max(...nodes.map(n => n.depth)) + 1 };
}

function connectors(nodes, skin, gapY) {
  let out = '        <!-- Connectors drawn first (behind nodes): parent drop, horizontal bus, child drop -->\n';
  for (const p of nodes) for (const c of p.children) {
    const x1 = p.cx, y1 = p.y + p.h, x2 = c.cx, y2 = c.y, bus = y1 + gapY / 2;
    const d = x1 === x2 ? `M ${num(x1)},${num(y1)} V ${num(y2)}` : roundedPath([[x1, y1], [x1, bus], [x2, bus], [x2, y2]]);
    out += `        <path d="${d}" fill="none" stroke="${skin.muted}" stroke-width="1"/>\n`;
  }
  return out;
}

/** Common renderer for tree and org-chart. cfg: items, budgets, kind -> treatment/tag, tier labels, notes. */
function renderHierarchy(input, skin, cfg) {
  const warnings = [], items = cfg.items;
  if (!items.length) return emptyCanvas(input, skin, cfg.title, cfg.emptyHint, cfg.desc(0));
  const H = buildHierarchy(items, cfg, warnings);
  if (H.nodes.length > 9 && cfg.warnAbove) warnings.push(`Más de 9 elementos (${H.nodes.length}): la skill recomienda dividir en dos diagramas.`);
  // text fits: widths from the content, then truncate whatever still does not fit
  const need = n => Math.max(sansW(n.name, 12), monoW(n.sub, 9)) + 32;
  const w = hierarchyWidth(Math.max(0, ...H.nodes.filter(n => n !== H.root).map(need)), cfg.minW);
  const rootW = H.nodes.length > 1 ? Math.max(w + 40, hierarchyWidth(need(H.root), 160)) : hierarchyWidth(need(H.root), 160);
  for (const n of H.nodes) {
    const cw = n === H.root ? rootW : w, fitSub = Math.floor((cw - 24) / monoW('x', 9)), fitName = Math.floor((cw - 32) / sansW('x', 12));
    if (n.sub.length > fitSub) { warnings.push(`El detalle de «${n.name}» se recortó para caber.`); n.sub = clip(n.sub, fitSub); }
    if (n.name.length > fitName) { warnings.push(`El nombre «${n.name}» se recortó para caber.`); n.name = clip(n.name, fitName); }
  }
  const labels = cfg.tierLabels(H);
  const labelW = Math.max(0, ...labels.map(l => monoW(l, cfg.labelSize, cfg.labelTracking)));
  const geometry = { rootW, w, h: cfg.h, gapX: 24, gapY: cfg.gapY, x0: 0, y0: cfg.top };
  const dry = layoutHierarchy(H, geometry);                          // measure, then centre the block in the free area
  const left = ceil4(40 + labelW + 24), contentW = dry.right - dry.left, W = Math.max(1000, ceil4(left + contentW + 40));
  const shift = ceil4(left + Math.max(0, (W - 40 - left - contentW) / 2)) - dry.left;
  H.nodes.forEach(n => { n.x += shift; n.cx += shift; });
  const bottom = Math.max(...H.nodes.map(n => n.y + n.h));
  let body = '';
  if (cfg.hairlines) for (let d = 0; d < dry.rows - 1; d++) { const y = cfg.top + d * (cfg.h + cfg.gapY) + cfg.h + 12; body += `        <line x1="36" y1="${y}" x2="${W - 36}" y2="${y}" stroke="${skin.inkA(0.12)}" stroke-width="0.8"/>\n`; }
  for (let d = 0; d < dry.rows; d++) if (labels[d]) body += `        ${text(40, cfg.top + d * (cfg.h + cfg.gapY) + cfg.h / 2 + 3, labels[d], { size: cfg.labelSize, mono: true, fill: skin.muted, ls: cfg.labelLs })}\n`;
  body += connectors(H.nodes, skin, cfg.gapY);
  for (const n of H.nodes) body += renderNode({ ...n, shape: 'box' }, skin, '') + '\n';
  let y = bottom + 40;
  for (const note of cfg.notes || []) {
    const bw = W - 144, titleW = sansW(note.title, 12), room = Math.floor((bw - 48 - titleW - 12) / monoW('x', 9));
    body += `        <rect x="72" y="${y}" width="${bw}" height="48" rx="6" fill="${skin.paper}"/>\n        <rect x="72" y="${y}" width="${bw}" height="48" rx="6" fill="${skin.inkA(0.02)}" stroke="${skin.soft}" stroke-width="1" stroke-dasharray="4,4"/>\n`;
    body += `        ${text(96, y + 28, note.title, { size: 12, weight: 600, fill: skin.ink })}\n        ${text(96 + titleW + 12, y + 28, clip(note.text, room), { size: 9, mono: true, fill: skin.muted })}\n`;
    if (note.text.length > room) warnings.push(`La nota «${note.title}» se recortó para caber.`);
    y += 64;
  }
  const bodyBottom = (cfg.notes || []).length ? y - 16 : bottom;
  const used = [...new Set(H.nodes.map(n => n.treatment))].map(k => ({ type: 'box', ...lib.treatmentSwatch(skin, k), label: cfg.legend[k] }));
  const legendY = bodyBottom + 32, lg = legend(skin, used, W, legendY);
  if (H.nodes.filter(n => n.treatment === 'focal').length > cfg.maxFocal) warnings.push(cfg.focalWarning);
  return finish(input, skin, { width: W, height: legendY + 44 + lg.rows * 20, body: body + lg.markup, warnings, title: cfg.title, desc: cfg.desc(H.nodes.length) });
}

/* ------------------------------------------------------------------ tree (references/type-tree.md) */
function renderTree(input = {}, skinName = 'light') {
  const skin = SKINS[skinName];
  const items = ids(list(input.nodes).slice(0, 40), 'n').map((n, i) => ({ id: n.id, parent: n.parent, name: txt(n.name, 22), sub: txt(n.sub, 30), focal: !!n.focal, tag: n.tag === undefined ? (i === 0 ? 'RAÍZ' : '') : txt(n.tag, 5).toUpperCase() }));
  const kids = new Set(items.map(n => n.parent));
  items.forEach(n => { n.treatment = n.focal ? 'focal' : kids.has(n.id) ? 'backend' : 'store'; });
  return renderHierarchy(input, skin, {
    items, maxDepth: 4, maxChildren: 5, maxNodes: 15, warnAbove: true, minW: 120, h: 52, gapY: 72, top: 48, hairlines: false, labelSize: 8, labelLs: '0.18em', labelTracking: 0.18,
    tierLabels: H => Array.from({ length: Math.max(...H.nodes.map(n => n.depth)) + 1 }, (_, d) => (d === 0 ? 'RAÍZ' : `NIVEL ${d}`)),
    legend: { focal: 'Foco (raíz o hoja crítica)', backend: 'Rama', store: 'Hoja' }, maxFocal: 1, focalWarning: 'Más de 1 nodo en acento: la skill pide coral en uno solo (raíz u hoja crítica).',
    title: 'Árbol jerárquico', emptyHint: 'AÑADE NODOS PARA EMPEZAR', desc: n => `Árbol jerárquico con ${n} nodos.`,
  });
}

const TREE_SAMPLE = {
  kind: 'tree', title: 'Taxonomía de skills de Claude Code', eyebrow: 'Árbol · Diagram Design',
  desc: 'Árbol que muestra una raíz de Skills con las categorías Diseño, Ingeniería e Investigación y sus skills hoja.',
  nodes: [
    { id: 'n1', name: 'Skills', sub: '', parent: '', focal: true, tag: 'RAÍZ' },
    { id: 'n2', name: 'Diseño', sub: 'ui · visual · ux', parent: 'n1', tag: 'CAT' }, { id: 'n3', name: 'Ingeniería', sub: 'enviar · probar', parent: 'n1', tag: 'CAT' }, { id: 'n4', name: 'Investigación', sub: 'indagar · analizar', parent: 'n1', tag: 'CAT' },
    { id: 'n5', name: 'pulir', sub: 'alinear · espaciar', parent: 'n2' }, { id: 'n6', name: 'criticar', sub: 'jerarquía · densidad', parent: 'n2' },
    { id: 'n7', name: 'revisar', sub: 'diff previo · sql', parent: 'n3' }, { id: 'n8', name: 'publicar', sub: 'merge · deploy', parent: 'n3' },
    { id: 'n9', name: 'investigar', sub: 'causa raíz · evidencia', parent: 'n4' },
  ],
};
const TREE_SPEC = {
  fields: [],
  lists: [{ key: 'nodes', title: 'Nodos', hint: 'El primero es la raíz. Máx. 4 niveles, 5 hijos por padre; recomendado ≤ 9 nodos y un solo acento.', max: 15, blank: { name: 'Nodo', sub: '', parent: '', tag: '', focal: false },
    cols: [{ key: 'name', label: 'Nombre', max: 22 }, { key: 'sub', label: 'Detalle técnico', max: 30 }, { key: 'parent', label: 'Padre', type: 'ref', ref: 'nodes' }, { key: 'tag', label: 'Etiqueta', max: 5 }, { key: 'focal', label: 'Foco (acento)', short: 'Foco', type: 'check' }] }],
};

/* ------------------------------------------------------------------ org chart (references/type-org-chart.md) */
const ORG_KINDS = {
  front: { treatment: 'focal', tag: 'FRENTE', legend: 'Puerta de entrada' }, team: { treatment: 'backend', tag: 'POD', legend: 'Equipo / pod' }, agent: { treatment: 'store', tag: '', legend: 'Agente / responsable activo' },
  owner: { treatment: 'external', tag: '', legend: 'Responsable externo' }, gap: { treatment: 'optional', tag: 'GAP', legend: 'Hueco / por configurar' }, gate: { treatment: 'security', tag: 'GATE', legend: 'Aprobación' },
};

function renderOrgChart(input = {}, skinName = 'light') {
  const skin = SKINS[skinName];
  const raw = list(input.nodes);
  const items = ids(raw.slice(0, 40), 'n').map((n, i) => {
    const kind = ORG_KINDS[n.kind] ? n.kind : i === 0 ? 'front' : 'team', k = ORG_KINDS[kind], handle = txt(n.handle, 30), scope = txt(n.scope, 30);
    return { id: n.id, parent: n.parent, name: txt(n.name, 24), sub: [handle, scope].filter(Boolean).join(' · '), treatment: k.treatment, legendKey: kind, tag: n.tag === undefined || n.tag === '' ? k.tag : txt(n.tag, 6).toUpperCase() };
  });
  const tiers = String(input.tierLabels ?? '').split(',').map(s => txt(s, 16).toUpperCase());
  const notes = list(input.notes).slice(0, 2).map(n => ({ title: txt(n.title, 28), text: txt(n.text, 100) })).filter(n => n.title || n.text);
  if (list(input.notes).length > 2) return withWarning(renderOrgChart({ ...input, notes: list(input.notes).slice(0, 2) }, skinName), 'Más de 2 notas laterales: solo se dibujan 2.');
  const legendNames = Object.fromEntries(items.map(n => [n.treatment, ORG_KINDS[n.legendKey].legend]));
  const out = renderHierarchy(input, skin, {
    items, maxDepth: 4, maxChildren: 5, maxNodes: 12, warnAbove: false, minW: 128, h: 56, gapY: 72, top: 48, hairlines: true, labelSize: 9, labelLs: '0.16em', labelTracking: 0.16,
    tierLabels: H => Array.from({ length: Math.max(...H.nodes.map(n => n.depth)) + 1 }, (_, d) => tiers[d] || ''),
    legend: legendNames, maxFocal: 1, focalWarning: 'Más de 1 puerta de entrada en acento: el organigrama pide un solo nodo coral.', notes,
    title: 'Organigrama de responsabilidades', emptyHint: 'AÑADE ELEMENTOS PARA EMPEZAR', desc: n => `Organigrama con ${n} elementos: puerta de entrada, equipos y responsables.`,
  });
  return out;
}
const withWarning = (rendered, warning) => ({ ...rendered, warnings: [...rendered.warnings, warning] });

const ORG_SAMPLE = {
  kind: 'org-chart', title: 'Mapa de responsabilidades del equipo de agentes', eyebrow: 'Organigrama · Diagram Design',
  desc: 'Organigrama de un equipo de agentes: un centro de mando enruta el trabajo a equipos y especialistas, y deja visibles los huecos por configurar.',
  tierLabels: 'Centro de mando, Equipos, Especialistas',
  nodes: [
    { id: 'n1', name: 'Atenea', handle: '@atenea', scope: 'enruta lo ambiguo', parent: '', kind: 'front' },
    { id: 'n2', name: 'Crecimiento', handle: '', scope: 'anuncios · analítica', parent: 'n1', kind: 'team' },
    { id: 'n3', name: 'Contenido', handle: '', scope: 'correo · blog · SEO', parent: 'n1', kind: 'team' },
    { id: 'n4', name: 'Sistemas', handle: '', scope: 'agentes · runtime', parent: 'n1', kind: 'team' },
    { id: 'n5', name: 'Compra medios', handle: '@medios', scope: 'Google', parent: 'n2', kind: 'agent' },
    { id: 'n6', name: 'Máximo', handle: '@maximo', scope: 'ofertas', parent: 'n2', kind: 'agent' },
    { id: 'n7', name: 'Rory', handle: '@rory', scope: 'copy', parent: 'n3', kind: 'agent' },
    { id: 'n8', name: 'Atlas', handle: '@atlas', scope: 'APIs', parent: 'n4', kind: 'agent' },
    { id: 'n9', name: 'Hermes', handle: 'sin bot', scope: 'salud', parent: 'n4', kind: 'gap' },
  ],
  notes: [{ title: 'Los huecos siguen visibles:', text: 'especialistas sin bot de Slack · aprobaciones · nombres de backend distintos' }],
};
const ORG_SPEC = {
  fields: [{ key: 'tierLabels', label: 'Etiquetas de nivel (separadas por coma)', max: 80 }],
  lists: [
    { key: 'nodes', title: 'Equipos y responsables', hint: 'El primero es la puerta de entrada (raíz). Máx. 12 elementos, 4 niveles, 5 reportes directos; un solo nodo en acento.', max: 12, blank: { name: 'Responsable', handle: '', scope: '', parent: '', kind: 'agent', tag: '' },
      cols: [{ key: 'name', label: 'Nombre', max: 24 }, { key: 'handle', label: 'Cómo invocar (@, cola, prefijo)', max: 30 }, { key: 'scope', label: 'Alcance (2–4 palabras)', max: 30 }, { key: 'parent', label: 'Reporta a', type: 'ref', ref: 'nodes' },
        { key: 'kind', label: 'Tipo', type: 'select', options: Object.entries(ORG_KINDS).map(([id, k]) => [id, k.legend]) }, { key: 'tag', label: 'Etiqueta', max: 6 }] },
    { key: 'notes', title: 'Notas laterales (reglas de escalado / aprobación)', max: 2, blank: { title: 'Nota', text: '' }, cols: [{ key: 'title', label: 'Título', max: 28 }, { key: 'text', label: 'Texto', max: 100 }] },
  ],
};

export const KINDS_ANALYSIS = {
  gantt: { label: 'Diagrama de Gantt', render: renderGantt, sample: GANTT_SAMPLE, spec: GANTT_SPEC },
  fishbone: { label: 'Espina de pescado (causa raíz)', render: renderFishbone, sample: FISHBONE_SAMPLE, spec: FISHBONE_SPEC },
  wardley: { label: 'Mapa de Wardley', render: renderWardley, sample: WARDLEY_SAMPLE, spec: WARDLEY_SPEC },
  tree: { label: 'Árbol / jerarquía', render: renderTree, sample: TREE_SAMPLE, spec: TREE_SPEC },
  'org-chart': { label: 'Organigrama / responsabilidades', render: renderOrgChart, sample: ORG_SAMPLE, spec: ORG_SPEC },
};
