import React, { useEffect, useRef, useState } from 'react';
import { COLOR_KEYS, PROPS, SHADOW_KEYS } from '../../supabase/functions/hashcod-shared-cloud/builder-model.ts';
import { NAMES } from './tree.js';
import Icon, { iconFor } from './Icons.jsx';
import { osmUrl, parseOsm, videoEmbed } from './library.js';

// Right panel: content of the selected element plus its style for one state (desktop / tablet / mobile / hover). Values are checked with the very same
// validators the server uses (PROPS), so nothing the panel accepts is dropped on save.
export const TEXT_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'a', 'button', 'li', 'blockquote', 'figcaption', 'strong', 'em', 'summary']);
const opts = (...v) => v.map(x => (Array.isArray(x) ? x : [x, x]));
const SIDES = opts(['', '—'], 'flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly');
export const GROUPS = [
  ['Disposición', [
    { k: 'display', l: 'Mostrar', o: opts(['', '—'], 'block', 'flex', 'grid', 'inline-block', 'inline-flex', 'none') },
    { k: 'flexDirection', l: 'Dirección', o: opts(['', '—'], ['row', 'Fila'], ['column', 'Columna']) },
    { k: 'justifyContent', l: 'Alinear (principal)', o: SIDES },
    { k: 'alignItems', l: 'Alinear (cruzado)', o: opts(['', '—'], 'flex-start', 'center', 'flex-end', 'stretch') },
    { k: 'flexWrap', l: 'Saltar línea', o: opts(['', '—'], ['wrap', 'Sí'], ['nowrap', 'No']) },
    { k: 'gridTemplateColumns', l: 'Columnas', cols: true },
    { k: 'gap', l: 'Separación' },
  ]],
  ['Espaciado y tamaño', [
    { k: 'padding', l: 'Relleno' }, { k: 'margin', l: 'Margen' }, { k: 'width', l: 'Ancho' }, { k: 'maxWidth', l: 'Ancho máx.' }, { k: 'minHeight', l: 'Alto mín.' },
  ]],
  ['Texto', [
    { k: 'fontSize', l: 'Tamaño' }, { k: 'fontWeight', l: 'Grosor', o: opts(['', '—'], '300', '400', '500', '600', '700', '800', '900') },
    { k: 'textAlign', l: 'Alineación', o: opts(['', '—'], ['left', 'Izquierda'], ['center', 'Centro'], ['right', 'Derecha']) }, { k: 'lineHeight', l: 'Interlineado' },
    { k: 'textTransform', l: 'Mayúsculas', o: opts(['', '—'], ['none', 'Normal'], ['uppercase', 'MAYÚSCULAS'], ['capitalize', 'Capitalizar']) },
    { k: 'fontStyle', l: 'Estilo', o: opts(['', '—'], ['normal', 'Normal'], ['italic', 'Cursiva']) },
    { k: 'textDecoration', l: 'Subrayado', o: opts(['', '—'], ['none', 'No'], ['underline', 'Sí']) },
  ]],
  ['Color y borde', [
    { k: 'color', l: 'Texto', color: true }, { k: 'backgroundColor', l: 'Fondo', color: true }, { k: 'borderRadius', l: 'Redondeo' },
    { k: 'border', l: 'Borde (ej. 1px solid #ccc)' }, { k: 'boxShadow', l: 'Sombra', o: opts(['', '—'], ...SHADOW_KEYS.map(s => [s, s === 'none' ? 'Ninguna' : s]) ) }, { k: 'opacity', l: 'Opacidad (0–1)' },
  ]],
  ['Posición y desplazamiento', [
    { k: 'position', l: 'Posición', o: opts(['', '—'], ['relative', 'Relativa'], ['absolute', 'Absoluta (dentro de un contenedor relativo)']) },
    { k: 'top', l: 'Arriba' }, { k: 'left', l: 'Izquierda' }, { k: 'right', l: 'Derecha' }, { k: 'bottom', l: 'Abajo' },
    { k: 'transform', l: 'Centrar sobre el punto', o: opts(['', '—'], ['translate(-50%, -50%)', 'Centro'], ['translateX(-50%)', 'Centro horizontal'], ['none', 'Ninguno']) },
    { k: 'overflowX', l: 'Desbordar en horizontal', o: opts(['', '—'], 'hidden', 'auto', 'scroll', 'visible') },
    { k: 'scrollSnapType', l: 'Imán de desplazamiento (carrusel)', o: opts(['', '—'], ['x mandatory', 'Activado'], ['none', 'No']) }, { k: 'scrollSnapAlign', l: 'Alinear al desplazar', o: opts(['', '—'], 'start', 'center') },
    { k: 'borderTop', l: 'Borde superior' }, { k: 'borderBottom', l: 'Borde inferior' }, { k: 'borderLeft', l: 'Borde izquierdo' },
  ]],
  ['Imagen', [{ k: 'objectFit', l: 'Ajuste', o: opts(['', '—'], ['cover', 'Recortar'], ['contain', 'Contener'], ['fill', 'Estirar']) }, { k: 'aspectRatio', l: 'Proporción (16 / 9)' }]],
];
export const STATES = [['base', 'Escritorio'], ['tablet', 'Tablet'], ['mobile', 'Móvil'], ['hover', 'Al pasar']];
const TOKEN_NAMES = { primary: 'Principal', text: 'Texto', bg: 'Fondo', surface: 'Superficie', muted: 'Suave', accent: 'Acento' };
const hex = v => (/^#[0-9a-f]{6}$/i.test(v) ? v : '#000000');

function Field({ f, value, onChange }) {
  const [draft, setDraft] = useState(value ?? '');
  useEffect(() => setDraft(value ?? ''), [value]);
  const invalid = draft !== '' && !f.o && !f.cols && PROPS[f.k][1](draft.trim()) === null;
  const commit = text => { const v = text.trim(); if (v === '' || PROPS[f.k][1](v) !== null) onChange(v); };
  if (f.o) return <label className="hbd-field"><span>{f.l}</span><select value={value ?? ''} onChange={e => onChange(e.target.value)}>{f.o.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>;
  if (f.cols) {
    const m = /^repeat\((\d+), minmax\(0, 1fr\)\)$/.exec(value ?? '');
    return <label className="hbd-field"><span>{f.l}</span><select value={m ? m[1] : ''} onChange={e => onChange(e.target.value ? `repeat(${e.target.value}, minmax(0, 1fr))` : '')}>
      <option value="">—</option>{[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n}</option>)}</select></label>;
  }
  return <div className="hbd-field"><span>{f.l}</span>
    <div className="hbd-field-row">
      {f.color && <input type="color" aria-label={f.l + ' (selector)'} value={hex(draft)} onChange={e => { setDraft(e.target.value); onChange(e.target.value); }} />}
      <input type="text" value={draft} aria-invalid={invalid || undefined} data-invalid={invalid ? 'true' : undefined} spellCheck={false}
        onChange={e => setDraft(e.target.value)} onBlur={() => commit(draft)} onKeyDown={e => { if (e.key === 'Enter') commit(draft); }} />
    </div>
    {f.color && <div className="hbd-chips">{COLOR_KEYS.map(k => <button key={k} type="button" className="hbd-chip" title={TOKEN_NAMES[k]} aria-label={`${f.l}: ${TOKEN_NAMES[k]}`} style={{ background: `var(--chip-${k})` }} onClick={() => onChange(`var(--b-${k})`)} />)}</div>}
  </div>;
}

function EmbedFields({ node, actions }) {
  const a = node.a ?? {}, map = parseOsm(a.src) ?? (a.src?.includes('openstreetmap.org') ? null : undefined), isMap = map !== undefined || node.a?.title === 'Mapa';
  const [link, setLink] = useState(''), [error, setError] = useState('');
  const point = parseOsm(a.src) ?? { lat: 40.4168, lon: -3.7038, zoom: 14 };
  const setPoint = patch => { const next = { ...point, ...patch }; if (Math.abs(next.lat) <= 85 && Math.abs(next.lon) <= 180 && next.zoom >= 1 && next.zoom <= 19 && [next.lat, next.lon, next.zoom].every(Number.isFinite)) actions.attr(node.id, 'src', osmUrl(next.lat, next.lon, next.zoom)); };
  const applyLink = () => { const url = videoEmbed(link); if (!url) { setError('Pega un enlace de YouTube o Vimeo.'); return; } setError(''); actions.attr(node.id, 'src', url); setLink(''); };
  return <>
    {isMap ? <>
      <label className="hbd-field"><span>Latitud</span><input type="number" step="0.0001" value={point.lat} onChange={e => setPoint({ lat: Number(e.target.value) })} /></label>
      <label className="hbd-field"><span>Longitud</span><input type="number" step="0.0001" value={point.lon} onChange={e => setPoint({ lon: Number(e.target.value) })} /></label>
      <label className="hbd-field"><span>Zoom (1–19)</span><input type="number" min="1" max="19" value={point.zoom} onChange={e => setPoint({ zoom: Number(e.target.value) })} /></label>
      <p className="hbd-muted hbd-small">Mapa de OpenStreetMap. Se muestra en la página exportada; aquí ves un recuadro.</p>
    </> : <>
      <label className="hbd-field"><span>Enlace del vídeo (YouTube o Vimeo)</span>
        <input type="text" value={link} placeholder={a.src ? 'Vídeo asignado. Pega otro enlace para cambiarlo' : 'https://www.youtube.com/watch?v=…'} onChange={e => setLink(e.target.value)} onBlur={() => link && applyLink()} onKeyDown={e => { if (e.key === 'Enter') applyLink(); }} /></label>
      {error && <p role="alert" className="hbd-error hbd-small">{error}</p>}
      <p className="hbd-muted hbd-small">Solo se admiten YouTube (sin cookies) y Vimeo. Se muestra en la página exportada; aquí ves un recuadro.</p>
    </>}
    <label className="hbd-field"><span>Título accesible</span><input type="text" maxLength={120} value={a.title ?? ''} onChange={e => actions.attr(node.id, 'title', e.target.value)} /></label>
  </>;
}

export default function Inspector({ site, node, state, setState, focusText, actions, tab, setTab }) {
  const textRef = useRef(null), [menu, setMenu] = useState(false);
  useEffect(() => { if (focusText && textRef.current) { setTab('content'); setTimeout(() => { textRef.current?.focus(); textRef.current?.select(); }, 0); } }, [focusText]);   // eslint-disable-line
  const chipVars = Object.fromEntries(COLOR_KEYS.map(k => [`--chip-${k}`, site.tokens.colors[k]]));
  if (!node) return <aside className="hbd-inspector"><p className="hbd-muted">Selecciona un elemento en el lienzo.</p></aside>;
  const isRoot = node.t === 'main', a = node.a ?? {}, style = node.s?.[state] ?? {};
  const fileToImage = async file => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) { actions.notify('Usa una imagen PNG, JPG, WebP o GIF.'); return; }
    if (file.size > 250 * 1024) { actions.notify('La imagen pesa más de 250 KB. Usa una más ligera o pega un enlace https://.'); return; }
    const url = await new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(file); });
    actions.attr(node.id, 'src', url);
  };
  const hasContent = TEXT_TAGS.has(node.t) || node.t === 'a' || node.t === 'img' || node.t === 'iframe' || node.t === 'details';
  return <aside className="hbd-inspector" style={chipVars} aria-label="Propiedades del elemento">
    <header className="hbd-insp-head">
      <span className="hbd-insp-icon"><Icon name={iconFor(node.t)} /></span><strong>{NAMES[node.t] ?? node.t}</strong>
      {!isRoot && <span className="hbd-insp-actions">
        <button type="button" title="Subir" aria-label="Subir elemento" onClick={() => actions.shift(node.id, -1)}><Icon name="up" size={16} /></button>
        <button type="button" title="Bajar" aria-label="Bajar elemento" onClick={() => actions.shift(node.id, 1)}><Icon name="down" size={16} /></button>
        <button type="button" title="Duplicar (Ctrl+D)" aria-label="Duplicar elemento" onClick={() => actions.duplicate(node.id)}><Icon name="copy" size={16} /></button>
        <span className="hbd-menu"><button type="button" title="Más" aria-label="Más acciones" aria-haspopup="true" aria-expanded={menu} onClick={() => setMenu(m => !m)}><Icon name="more" size={16} /></button>
          {menu && <div className="hbd-menu-list" role="menu"><button type="button" role="menuitem" onClick={() => { setMenu(false); actions.selectParent(node.id); }}>Seleccionar el contenedor</button></div>}</span>
        <button type="button" title="Eliminar (Supr)" aria-label="Eliminar elemento" className="hbd-danger" onClick={() => actions.remove(node.id)}><Icon name="trash" size={16} /></button>
      </span>}
    </header>
    <div className="hbd-tabs hbd-tabs-line" role="tablist" aria-label="Secciones del panel">
      {[['content', 'Contenido'], ['style', 'Estilo'], ['advanced', 'Avanzado']].map(([k, n]) => <button key={k} type="button" role="tab" aria-selected={tab === k} data-on={tab === k ? 'true' : undefined} onClick={() => setTab(k)}>{n}</button>)}
    </div>
    {tab === 'content' && <section className="hbd-group">
      {!hasContent && <p className="hbd-muted hbd-small">Este elemento es un contenedor: añade elementos dentro desde «Añadir» o arrástralos aquí.</p>}
      {TEXT_TAGS.has(node.t) && <label className="hbd-field"><span>Texto</span><textarea ref={textRef} rows={3} maxLength={5000} value={node.text ?? ''} onChange={e => actions.text(node.id, e.target.value)} /></label>}
      {node.t === 'a' && <>
        <label className="hbd-field"><span>Enlace (https://, #ancla, otra página.html, mailto:, tel:)</span><input type="text" value={a.href ?? ''} onChange={e => actions.attr(node.id, 'href', e.target.value)} placeholder="https://…" /></label>
        <label className="hbd-check"><input type="checkbox" checked={a.target === '_blank'} onChange={e => actions.attr(node.id, 'target', e.target.checked ? '_blank' : '')} /> Abrir en otra pestaña</label>
      </>}
      {node.t === 'img' && <>
        <label className="hbd-field"><span>Imagen (enlace https://)</span><input type="text" value={a.src?.startsWith('data:') ? '(imagen incrustada)' : a.src ?? ''} onChange={e => actions.attr(node.id, 'src', e.target.value)} placeholder="https://…" /></label>
        <label className="hbd-field"><span>…o sube una (máx. 250 KB)</span><input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={e => { fileToImage(e.target.files?.[0]); e.target.value = ''; }} /></label>
        <label className="hbd-field"><span>Texto alternativo</span><input type="text" maxLength={200} value={a.alt ?? ''} onChange={e => actions.attr(node.id, 'alt', e.target.value)} /></label>
      </>}
      {node.t === 'iframe' && <EmbedFields node={node} actions={actions} />}
      {node.t === 'details' && <label className="hbd-check"><input type="checkbox" checked={a.open === 'open'} onChange={e => actions.attr(node.id, 'open', e.target.checked ? 'open' : '')} /> Abierto al cargar la página</label>}
    </section>}
    {tab === 'style' && <>
      <div className="hbd-states" role="tablist" aria-label="Estado del estilo">
        {STATES.map(([k, name]) => <button key={k} type="button" role="tab" aria-selected={state === k} data-on={state === k ? 'true' : undefined} onClick={() => setState(k)}>{name}</button>)}
      </div>
      <p className="hbd-muted hbd-small">{state === 'base' ? 'Estilo base: se aplica en todas las pantallas.' : state === 'hover' ? 'Solo cuando el cursor pasa por encima.' : `Solo en pantallas de hasta ${state === 'tablet' ? '1024' : '640'} px: sobrescribe el estilo base.`}</p>
      {GROUPS.filter(([name]) => name !== 'Imagen' || node.t === 'img').map(([name, fields]) => <section className="hbd-group" key={name}><h3>{name}</h3>
        {fields.map(f => <Field key={state + node.id + f.k} f={f} value={style[f.k]} onChange={v => actions.style(node.id, state, f.k, v)} />)}</section>)}
    </>}
    {tab === 'advanced' && <section className="hbd-group">
      {!isRoot ? <>
        <label className="hbd-field"><span>Ancla (id para enlaces #)</span><input type="text" maxLength={41} value={a.anchor ?? ''} onChange={e => actions.attr(node.id, 'anchor', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} /></label>
        {node.t !== 'iframe' && <label className="hbd-field"><span>Texto emergente (title)</span><input type="text" maxLength={120} value={a.title ?? ''} onChange={e => actions.attr(node.id, 'title', e.target.value)} /></label>}
        <label className="hbd-field"><span>Etiqueta accesible (aria-label)</span><input type="text" maxLength={120} value={a.label ?? ''} onChange={e => actions.attr(node.id, 'label', e.target.value)} /></label>
      </> : <p className="hbd-muted hbd-small">La raíz de la página no tiene opciones avanzadas.</p>}
      <p className="hbd-muted hbd-small">Etiqueta HTML: &lt;{node.t}&gt;. No se permiten scripts ni atributos personalizados.</p>
    </section>}
  </aside>;
}
