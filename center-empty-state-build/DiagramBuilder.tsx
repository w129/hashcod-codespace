import React from 'react';
import { REGISTRY, TREATMENTS } from './diagram-builder';
import { SAMPLES } from './diagram-samples';
import { DIAGRAM_GROUPS } from './diagram-types';
import './diagram-kinds';

// "Construir": the no-AI builder. Pure editors over a small model; diagram-builder.js turns the model into the skill's exact markup.
const CARD_DOTS = ['coral', 'ink', 'muted', 'link', 'soft'];
const TREAT_OPTIONS = Object.entries(TREATMENTS).map(([id, t]) => [id, t.label]);
const STYLE_OPTIONS = [['default', 'Normal'], ['accent', 'Acento'], ['link', 'HTTP / API']];
const nextId = (list, prefix) => { let n = list.length + 1; while (list.some(item => item.id === prefix + n)) n += 1; return prefix + n; };

export const hasBuilder = id => !!(REGISTRY[id] || SAMPLES[id]);
export const sampleFor = id => structuredClone(REGISTRY[id]?.sample || SAMPLES[id]);
export function emptyFor(id) {
  if (REGISTRY[id]) { const spec = REGISTRY[id].spec || {}; return { kind: id, ...Object.fromEntries((spec.lists || []).map(l => [l.key, []])) }; }
  if (id === 'architecture' || id === 'flowchart') return { kind: 'graph', subtype: id, direction: id === 'flowchart' ? 'TB' : 'LR', nodes: [], edges: [], zones: [] };
  return { sequence: { kind: id, actors: [], messages: [] }, timeline: { kind: id, events: [] }, bar: { kind: id, bars: [] }, quadrant: { kind: id, axes: {}, corners: [], items: [] },
    layers: { kind: id, layers: [] }, pyramid: { kind: id, orientation: 'pyramid', levels: [] } }[id];
}

function Cell({ col, row, refs, onChange }) {
  const common = { 'aria-label': col.label, title: col.label };
  const value = row[col.key] ?? '';
  if (col.type === 'check') return <label className="hdg-mini-check" title={col.label}><input type="checkbox" checked={!!row[col.key]} onChange={event => onChange(col.key, event.target.checked)} /><span>{col.short || col.label}</span></label>;
  if (col.type === 'select' || col.type === 'ref') {
    const options = col.type === 'ref' ? (refs[col.ref] || []).map(item => [item.id, item.name || item.label || item.id]) : col.options;
    return <select {...common} value={value} onChange={event => onChange(col.key, event.target.value)}>{options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>;
  }
  return <input {...common} type={col.type === 'number' ? 'number' : 'text'} value={value} placeholder={col.label} maxLength={col.max || 60} min={col.type === 'number' ? 0 : undefined} step="any" onChange={event => onChange(col.key, col.type === 'number' ? (event.target.value === '' ? '' : Number(event.target.value)) : event.target.value)} />;
}

function Rows({ title, hint, list, cols, max, blank, refs = {}, onChange, remove = true }: { title: string; hint?: string; list: any[]; cols: any[]; max: number; blank: (list?: any) => any; refs?: Record<string, any>; onChange: (list: any) => void; remove?: boolean }) {
  const set = (index, key, value) => onChange(list.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
  const full = list.length >= max;
  return <fieldset className="hdg-rows">
    <legend>{title}<span className="hpx-meta">{list.length}/{max}</span></legend>
    {hint && <small className="htk-muted">{hint}</small>}
    {list.map((row, index) => <div key={row.id ?? index} className="hdg-rowline" style={{ gridTemplateColumns: `repeat(${Math.min(cols.length, 2)}, minmax(0, 1fr))` }}>
      {cols.map(col => <Cell key={col.key} col={col} row={row} refs={refs} onChange={(key, value) => set(index, key, value)} />)}
      {remove && <button type="button" className="hdg-x" aria-label={`Quitar ${title} ${index + 1}`} onClick={() => onChange(list.filter((_, i) => i !== index))}>×</button>}
    </div>)}
    <button type="button" className="htk-button" disabled={full} onClick={() => onChange([...list, blank(list)])}>{full ? 'Límite de la skill alcanzado' : '+ Añadir'}</button>
  </fieldset>;
}

const NODE_COLS = [{ key: 'name', label: 'Nombre', max: 40 }, { key: 'sub', label: 'Detalle técnico', max: 48 }, { key: 'treatment', label: 'Tratamiento', type: 'select', options: TREAT_OPTIONS },
  { key: 'shape', label: 'Forma', type: 'select', options: [['box', 'Caja'], ['oval', 'Óvalo (inicio/fin)'], ['diamond', 'Rombo (decisión)']] }, { key: 'tag', label: 'Etiqueta', max: 5 }];
const EDGE_COLS = [{ key: 'from', label: 'Origen', type: 'ref', ref: 'nodes' }, { key: 'to', label: 'Destino', type: 'ref', ref: 'nodes' }, { key: 'label', label: 'Texto (máx. 14)', max: 14 },
  { key: 'style', label: 'Estilo', type: 'select', options: STYLE_OPTIONS }, { key: 'dashed', label: 'Discontinua (opcional / retorno)', short: 'Discontinua', type: 'check' }];

// Declarative editor for the registered kinds (spec: see diagram-kinds.js)
function GenericEditor({ spec, model, set }) {
  return <>
    {(spec.fields || []).length > 0 && <div className="hdg-row">{spec.fields.map(f => <label key={f.key} className="hdg-field"><span>{f.label}</span>
      {f.type === 'select' ? <select value={model[f.key] ?? ''} onChange={event => set({ [f.key]: event.target.value })}>{f.options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
        : <input type={f.type === 'number' ? 'number' : 'text'} step="any" maxLength={f.max || 80} value={model[f.key] ?? ''} onChange={event => set({ [f.key]: f.type === 'number' ? (event.target.value === '' ? '' : Number(event.target.value)) : event.target.value })} />}</label>)}</div>}
    {(spec.lists || []).map(list => <Rows key={list.key} title={list.title} hint={list.hint} list={model[list.key] || []} cols={list.cols} max={list.max}
      refs={Object.fromEntries((spec.lists || []).map(l => [l.key, model[l.key] || []]))}
      blank={items => ({ ...(list.blank || {}), id: nextId(items, list.key.slice(0, 1))  })}
      onChange={next => {
        const patch = { [list.key]: next };
        for (const other of spec.lists) {                       // drop rows that point at a removed item
          const refCols = other.cols.filter(c => c.type === 'ref' && c.ref === list.key);
          if (refCols.length && other.key !== list.key) patch[other.key] = (model[other.key] || []).filter(row => refCols.every(c => !row[c.key] || next.some(n => n.id === row[c.key])));
        }
        set(patch);
      }} />)}
  </>;
}

const SPECS = {
  graph: m => <>
    <div className="hdg-row">
      <label className="hdg-field"><span>Dirección</span><select value={m.direction} onChange={event => m.set({ direction: event.target.value })}><option value="LR">Izquierda → derecha</option><option value="TB">Arriba → abajo</option></select></label>
      <label className="hdg-field"><span>Estilo</span><select value={m.subtype} onChange={event => m.set({ subtype: event.target.value })}><option value="architecture">Arquitectura</option><option value="flowchart">Diagrama de flujo</option></select></label>
    </div>
    <div className="hdg-palette" role="group" aria-label="Paleta de elementos">
      <span>Elementos</span>
      {TREAT_OPTIONS.map(([id, label]) => <button key={id} type="button" className={`hdg-chip hdg-chip--${id}`} disabled={m.model.nodes.length >= 12} onClick={() => m.set({ nodes: [...m.model.nodes, { id: nextId(m.model.nodes, 'n'), name: label, sub: '', treatment: id, shape: 'box' }] })}>{label}</button>)}
      <button type="button" className="hdg-chip" disabled={m.model.nodes.length >= 12} onClick={() => m.set({ nodes: [...m.model.nodes, { id: nextId(m.model.nodes, 'n'), name: 'Inicio', shape: 'oval', treatment: 'backend', tag: '' }] })}>Óvalo</button>
      <button type="button" className="hdg-chip" disabled={m.model.nodes.length >= 12} onClick={() => m.set({ nodes: [...m.model.nodes, { id: nextId(m.model.nodes, 'n'), name: '¿Decisión?', shape: 'diamond', treatment: 'backend', tag: '' }] })}>Rombo</button>
    </div>
    <Rows title="Nodos" hint="Máx. 12; la skill recomienda ≤ 9 y 1–2 en acento (Focal)." list={m.model.nodes} cols={NODE_COLS} max={12} blank={list => ({ id: nextId(list, 'n'), name: 'Nodo', treatment: 'backend', shape: 'box' })}
      onChange={nodes => m.set({ nodes, edges: m.model.edges.filter(e => nodes.some(n => n.id === e.from) && nodes.some(n => n.id === e.to)) })} />
    <Rows title="Conexiones" hint="Rectas con esquinas redondeadas, con puentes en los cruces; el motor las traza solo." list={m.model.edges} cols={EDGE_COLS} max={14} refs={{ nodes: m.model.nodes }}
      blank={list => ({ id: nextId(list, 'e'), from: m.model.nodes[0]?.id || '', to: m.model.nodes[1]?.id || m.model.nodes[0]?.id || '', label: '', style: 'default' })} onChange={edges => m.set({ edges })} />
    <fieldset className="hdg-rows"><legend>Zonas<span className="hpx-meta">{(m.model.zones || []).length}/3</span></legend>
      <small className="htk-muted">Agrupa nodos del mismo nivel o frontera de confianza.</small>
      {(m.model.zones || []).map((zone, zi) => <div key={zone.id} className="hdg-zone">
        <div className="hdg-rowline" style={{ gridTemplateColumns: '1fr' }}><input aria-label="Nombre de la zona" maxLength={18} value={zone.label} placeholder="Nombre de la zona" onChange={event => m.set({ zones: m.model.zones.map((z, i) => (i === zi ? { ...z, label: event.target.value } : z)) })} />
          <button type="button" className="hdg-x" aria-label={`Quitar zona ${zi + 1}`} onClick={() => m.set({ zones: m.model.zones.filter((_, i) => i !== zi) })}>×</button></div>
        <div className="hdg-members">{m.model.nodes.map(n => <label key={n.id} className="hdg-mini-check"><input type="checkbox" checked={zone.members.includes(n.id)} onChange={event => m.set({ zones: m.model.zones.map((z, i) => (i === zi ? { ...z, members: event.target.checked ? [...z.members, n.id] : z.members.filter(id => id !== n.id) } : z)) })} /><span>{n.name || n.id}</span></label>)}</div>
      </div>)}
      <button type="button" className="htk-button" disabled={(m.model.zones || []).length >= 3 || m.model.nodes.length < 2} onClick={() => m.set({ zones: [...(m.model.zones || []), { id: nextId(m.model.zones || [], 'z'), label: 'Zona', members: [] }] })}>+ Añadir zona</button>
    </fieldset>
  </>,
  sequence: m => <>
    <Rows title="Actores (líneas de vida)" list={m.model.actors} max={5} cols={[{ key: 'name', label: 'Nombre', max: 30 }, { key: 'sub', label: 'Detalle', max: 34 }, { key: 'treatment', label: 'Tratamiento', type: 'select', options: TREAT_OPTIONS }]}
      blank={list => ({ id: nextId(list, 'a'), name: 'Actor', treatment: 'backend' })} onChange={actors => m.set({ actors, messages: m.model.messages.filter(x => actors.some(a => a.id === x.from) && actors.some(a => a.id === x.to)) })} />
    <Rows title="Mensajes (de arriba abajo)" hint="Un mensaje de un actor a sí mismo dibuja el bucle propio." list={m.model.messages} max={12} refs={{ actors: m.model.actors }}
      cols={[{ key: 'from', label: 'De', type: 'ref', ref: 'actors' }, { key: 'to', label: 'A', type: 'ref', ref: 'actors' }, { key: 'label', label: 'Texto (máx. 24)', max: 24 },
        { key: 'kind', label: 'Tipo', type: 'select', options: [['call', 'Llamada'], ['return', 'Retorno (discontinua)'], ['async', 'Asíncrono']] }, { key: 'style', label: 'Estilo', type: 'select', options: STYLE_OPTIONS }]}
      blank={() => ({ from: m.model.actors[0]?.id || '', to: m.model.actors[1]?.id || m.model.actors[0]?.id || '', label: '', kind: 'call', style: 'default' })} onChange={messages => m.set({ messages })} />
    <div className="hdg-row"><label className="hdg-field"><span>Fragmento (opcional)</span><select value={m.model.fragment ? m.model.fragment.op : ''} onChange={event => m.set({ fragment: event.target.value ? { op: event.target.value, from: 0, to: Math.max(0, Math.min(1, m.model.messages.length - 1)), guard: '' } : undefined })}>
      <option value="">Ninguno</option><option value="opt">opt</option><option value="loop">loop</option><option value="alt">alt</option></select></label>
      {m.model.fragment && <label className="hdg-field"><span>Condición</span><input maxLength={40} value={m.model.fragment.guard || ''} onChange={event => m.set({ fragment: { ...m.model.fragment, guard: event.target.value } })} /></label>}</div>
    {m.model.fragment && <div className="hdg-row">
      <label className="hdg-field"><span>Desde el mensaje nº</span><input type="number" min="1" max={Math.max(1, m.model.messages.length)} value={m.model.fragment.from + 1} onChange={event => m.set({ fragment: { ...m.model.fragment, from: Math.max(0, Number(event.target.value) - 1) } })} /></label>
      <label className="hdg-field"><span>Hasta el nº</span><input type="number" min="1" max={Math.max(1, m.model.messages.length)} value={m.model.fragment.to + 1} onChange={event => m.set({ fragment: { ...m.model.fragment, to: Math.max(0, Number(event.target.value) - 1) } })} /></label></div>}
  </>,
  timeline: m => <Rows title="Eventos" hint="Con «Posición» numérica en todos los eventos, el espaciado es proporcional (p. ej. el año)." list={m.model.events} max={10}
    cols={[{ key: 'date', label: 'Fecha', max: 16 }, { key: 'title', label: 'Título', max: 26 }, { key: 'note', label: 'Nota', max: 34 }, { key: 't', label: 'Posición (opcional)', type: 'number' }, { key: 'focal', label: 'Hito (acento)', short: 'Hito', type: 'check' }]}
    blank={() => ({ date: '', title: 'Evento', note: '', t: '' })} onChange={events => m.set({ events })} />,
  bar: m => <>
    <div className="hdg-row"><label className="hdg-field"><span>Unidad (tras el valor)</span><input maxLength={6} value={m.model.unit || ''} onChange={event => m.set({ unit: event.target.value })} placeholder="%, k, €…" /></label>
      <label className="hdg-field"><span>Título del eje Y</span><input maxLength={30} value={m.model.yTitle || ''} onChange={event => m.set({ yTitle: event.target.value })} /></label></div>
    <Rows title="Barras" list={m.model.bars} max={8} cols={[{ key: 'label', label: 'Categoría', max: 18 }, { key: 'value', label: 'Valor', type: 'number' }, { key: 'focal', label: 'Foco (acento)', short: 'Foco', type: 'check' }]} blank={() => ({ label: 'Categoría', value: 10 })} onChange={bars => m.set({ bars })} />
  </>,
  quadrant: m => <>
    <fieldset className="hdg-rows"><legend>Ejes y esquinas</legend><div className="hdg-row">
      {[['top', 'Arriba'], ['bottom', 'Abajo'], ['left', 'Izquierda'], ['right', 'Derecha']].map(([k, l]) => <label key={k} className="hdg-field"><span>{l}</span><input maxLength={14} value={m.model.axes?.[k] || ''} onChange={event => m.set({ axes: { ...m.model.axes, [k]: event.target.value } })} /></label>)}
      {['Sup. izq.', 'Sup. der.', 'Inf. izq.', 'Inf. der.'].map((l, i) => <label key={l} className="hdg-field"><span>{l}</span><input maxLength={22} value={m.model.corners?.[i] || ''} onChange={event => { const corners = [...(m.model.corners || [])]; while (corners.length < 4) corners.push(''); corners[i] = event.target.value; m.set({ corners }); }} /></label>)}
    </div></fieldset>
    <Rows title="Elementos" hint="X e Y de 0 a 100 (izquierda→derecha, abajo→arriba)." list={m.model.items} max={12} cols={[{ key: 'label', label: 'Nombre', max: 24 }, { key: 'x', label: 'X (0–100)', type: 'number' }, { key: 'y', label: 'Y (0–100)', type: 'number' }, { key: 'focal', label: 'Foco', short: 'Foco', type: 'check' }]} blank={() => ({ label: 'Elemento', x: 50, y: 50 })} onChange={items => m.set({ items })} />
  </>,
  layers: m => <>
    <label className="hdg-field"><span>Eje vertical (opcional)</span><input maxLength={24} value={m.model.axis || ''} onChange={event => m.set({ axis: event.target.value })} placeholder="Abstracción" /></label>
    <Rows title="Capas (de arriba abajo)" list={m.model.layers} max={6} cols={[{ key: 'tag', label: 'Etiqueta', max: 12 }, { key: 'name', label: 'Nombre', max: 36 }, { key: 'note', label: 'Nota', max: 48 }, { key: 'focal', label: 'En foco', short: 'Foco', type: 'check' }]} blank={list => ({ tag: `L${list.length + 1}`, name: 'Capa' })} onChange={layers => m.set({ layers })} />
  </>,
  pyramid: m => <>
    <label className="hdg-field"><span>Forma</span><select value={m.model.orientation || 'pyramid'} onChange={event => m.set({ orientation: event.target.value })}><option value="pyramid">Pirámide</option><option value="funnel">Embudo (ancho según el valor)</option></select></label>
    <Rows title="Niveles (de arriba abajo)" list={m.model.levels} max={6} cols={[{ key: 'name', label: 'Nombre', max: 28 }, { key: 'sub', label: 'Detalle', max: 36 }, { key: 'value', label: 'Valor (embudo)', type: 'number' }, { key: 'note', label: 'Nota', max: 20 }, { key: 'focal', label: 'En foco', short: 'Foco', type: 'check' }]} blank={() => ({ name: 'Nivel', value: '' })} onChange={levels => m.set({ levels })} />
  </>,
};

export default function DiagramBuilder({ kind, model, meta, variant, disabled, onKind, onModel, onMeta, onVariant, onSample, onClear }: { kind: any; model: any; meta: any; variant: any; disabled?: boolean; onKind: any; onModel: any; onMeta: any; onVariant: any; onSample: any; onClear: any }) {
  const api = { model, set: patch => onModel({ ...model, ...patch }) };
  const text = (key, label, max) => <label className="hdg-field"><span>{label}</span><input maxLength={max} value={model[key] || ''} onChange={event => onModel({ ...model, [key]: event.target.value })} /></label>;
  const cards = meta.cards || [];
  const setCard = (i, patch) => onMeta({ ...meta, cards: cards.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  return <div className="hdg-build">
    <label className="hdg-field"><span>Tipo de diagrama</span><select value={kind} disabled={disabled} onChange={event => onKind(event.target.value)}>{DIAGRAM_GROUPS.map(group => <optgroup key={group.id} label={group.title}>{group.types.filter(([id]) => hasBuilder(id)).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</optgroup>)}</select></label>
    <div className="hdg-segment" role="group" aria-label="Variante">{[['light', 'Claro'], ['dark', 'Oscuro'], ['full', 'Editorial']].map(([id, label]) => <button key={id} type="button" aria-pressed={variant === id} onClick={() => onVariant(id)}>{label}</button>)}</div>
    <div className="hdg-row">{text('eyebrow', 'Sobretítulo', 60)}{text('title', 'Título', 80)}</div>
    {text('desc', 'Descripción accesible (una frase)', 240)}
    {REGISTRY[kind] ? <GenericEditor spec={REGISTRY[kind].spec || {}} model={model} set={api.set} /> : SPECS[model.kind](api)}
    {variant === 'full' && <fieldset className="hdg-rows"><legend>Editorial: subtítulo, tarjetas y pie<span className="hpx-meta">{cards.length}/3</span></legend>
      <label className="hdg-field"><span>Subtítulo</span><input maxLength={200} value={meta.subtitle || ''} onChange={event => onMeta({ ...meta, subtitle: event.target.value })} /></label>
      {cards.map((card, i) => <div key={i} className="hdg-zone">
        <div className="hdg-rowline" style={{ gridTemplateColumns: '1fr 110px' }}><input aria-label="Título de la tarjeta" maxLength={40} value={card.title} onChange={event => setCard(i, { title: event.target.value })} placeholder="Título de la tarjeta" />
          <select aria-label="Punto de color" value={card.dot} onChange={event => setCard(i, { dot: event.target.value })}>{CARD_DOTS.map(d => <option key={d} value={d}>{d}</option>)}</select>
          <button type="button" className="hdg-x" aria-label={`Quitar tarjeta ${i + 1}`} onClick={() => onMeta({ ...meta, cards: cards.filter((_, j) => j !== i) })}>×</button></div>
        <textarea rows={3} aria-label="Elementos de la tarjeta (uno por línea)" value={(card.items || []).join('\n')} onChange={event => setCard(i, { items: event.target.value.split('\n').slice(0, 6) })} placeholder="Un punto por línea" />
      </div>)}
      <button type="button" className="htk-button" disabled={cards.length >= 3} onClick={() => onMeta({ ...meta, cards: [...cards, { title: 'Tarjeta', dot: 'ink', items: [''] }] })}>+ Añadir tarjeta</button>
      <div className="hdg-row"><label className="hdg-field"><span>Pie izquierdo</span><input maxLength={80} value={meta.footer?.[0] || ''} onChange={event => onMeta({ ...meta, footer: [event.target.value, meta.footer?.[1] || ''] })} /></label>
        <label className="hdg-field"><span>Pie derecho</span><input maxLength={80} value={meta.footer?.[1] || ''} onChange={event => onMeta({ ...meta, footer: [meta.footer?.[0] || '', event.target.value] })} /></label></div>
    </fieldset>}
    <div className="hdg-actions"><button type="button" className="htk-button" onClick={onClear}>Vaciar</button><button type="button" className="htk-button" onClick={onSample}>Cargar ejemplo</button></div>
  </div>;
}
