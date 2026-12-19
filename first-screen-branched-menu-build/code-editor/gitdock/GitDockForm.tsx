// Crear o editar un recurso de GitDock con todos los campos de gitdock (schemas/resource.schema.json): categoría, lenguaje, origen,
// enlace, etiquetas, modo de memoria, privacidad, confianza, fuente verificada, vigencia y reemplazo; nombre, descripción, autor y
// versión si es una skill. Un cuerpo privado o sensible se puede sellar aquí (happier-e2ee): a Hashcod solo llega el sobre.
// Formulario en dos columnas con ayudas cortas bajo cada campo, al estilo de los formularios de Watermelon UI y Beautiful UI.
import React from 'react';
import { CATEGORIES, SOURCES, MODES, PRIVACY, Lock } from './shared';
import { sealText, isSealed } from './seal.mjs';

const slugify = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
const SLUG = /^[a-z0-9][a-z0-9-]{1,79}$/;
const toLocal = iso => (iso ? new Date(Date.parse(iso)).toISOString().slice(0, 16) : '');
const toIso = local => (local ? new Date(local + ':00Z').toISOString().replace(/\.\d+Z$/, 'Z') : '');

export function emptyDraft(current) {
  return { id: '', title: '', category: 'engineering', language: 'markdown', source_repo: 'user', source_url: '', tags: '', recall_mode: 'strict', privacy_level: 'private',
    confidence: 1, grounded: false, requires_grounding: false, valid_from: '', valid_to: '', superseded_by: '', name: '', description: '', author: '', version: '',
    body: '', autoId: true, seal: false, current };
}
export function draftFrom(fm, body, extra = {}) {
  return { id: fm.id, title: fm.title, category: fm.category, language: fm.language, source_repo: fm.source_repo, source_url: fm.source_url || '', tags: (fm.tags || []).join(', '),
    recall_mode: fm.recall_mode, privacy_level: fm.privacy_level, confidence: fm.confidence ?? 1, grounded: Boolean(fm.grounded), requires_grounding: Boolean(fm.requires_grounding),
    valid_from: toLocal(fm.valid_from), valid_to: toLocal(fm.valid_to), superseded_by: fm.superseded_by || '', name: fm.name || '', description: fm.description || '',
    author: fm.metadata?.author || '', version: fm.metadata?.version || '', body, autoId: false, seal: false, edit: true, base: fm.sha256, ...extra };
}

function Field({ label, hint, children, wide, htmlFor }: { label: string; hint?: string; children?: React.ReactNode; wide?: boolean; htmlFor?: string }) {
  return <div className={`hgdw-field${wide ? ' is-wide' : ''}`}>
    <label htmlFor={htmlFor}>{label}</label>
    {children}
    {hint && <small>{hint}</small>}
  </div>;
}

export default function GitDockForm({ initial, ids, onSave, onCancel, busy, current }) {
  const [d, setD] = React.useState(initial);
  const [pass, setPass] = React.useState({ a: '', b: '' });
  const [error, setError] = React.useState('');
  const [sealing, setSealing] = React.useState(false);
  React.useEffect(() => { setD(initial); setError(''); setPass({ a: '', b: '' }); }, [initial]);
  const set = patch => setD(x => ({ ...x, ...patch }));
  const lockedBody = isSealed(d.body);            // el cuerpo es un sobre: se cambian los datos, el cuerpo sigue sellado
  const canSeal = d.privacy_level !== 'public' && !lockedBody;
  const skill = d.category === 'agent-skill';
  const idOk = SLUG.test(d.id);

  const submit = async e => {
    e.preventDefault(); setError('');
    if (!d.title.trim()) return setError('Ponle un título.');
    if (!idOk) return setError('El id: minúsculas, números y guiones, de 2 a 80 caracteres (ej. guia-de-despliegue).');
    if (d.source_url && !/^https:\/\//i.test(d.source_url)) return setError('El enlace de la fuente tiene que empezar por https://');
    if (d.valid_from && d.valid_to && d.valid_from > d.valid_to) return setError('«Válido hasta» tiene que ser después de «Válido desde».');
    if (d.superseded_by === d.id) return setError('Un recurso no se puede reemplazar a sí mismo.');
    if (new Blob([d.body]).size > 256 * 1024) return setError('El cuerpo pasa de 256 KB, el máximo de Dock.');
    let body = d.body;
    if (canSeal && d.seal) {
      if (pass.a.length < 8) return setError('La frase del sello necesita al menos 8 caracteres.');
      if (pass.a !== pass.b) return setError('Las dos frases no coinciden.');
      setSealing(true);
      try { body = await sealText(d.body, pass.a); } catch (err) { setSealing(false); return setError(err.message); }
      setSealing(false);
    }
    const tags = [...new Set(d.tags.split(',').map(t => t.trim()).filter(Boolean))].slice(0, 20);
    const resource = { id: d.id, title: d.title.trim(), category: d.category, language: d.language.trim() || 'markdown', source_repo: d.source_repo, source_url: d.source_url.trim(),
      tags, recall_mode: d.recall_mode, privacy_level: d.privacy_level, confidence: Number(d.confidence), grounded: d.grounded, requires_grounding: d.requires_grounding,
      valid_from: toIso(d.valid_from), valid_to: toIso(d.valid_to), superseded_by: d.superseded_by, body,
      ...(skill ? { name: d.name.trim() || d.id, description: d.description.trim() || d.title.trim(), metadata: { ...(d.author.trim() ? { author: d.author.trim() } : {}), ...(d.version.trim() ? { version: d.version.trim() } : {}) } } : {}) };
    onSave({ resource, create: !d.edit, ...(d.edit && d.base ? { base_sha256: d.base } : {}) }, d.seal && canSeal);
  };

  const mode = MODES.find(m => m[0] === d.recall_mode);
  return <form className="hgdw-form" onSubmit={submit} noValidate aria-label={d.edit ? `Editar ${d.title}` : 'Nuevo recurso'}>
    <div className="hgdw-form-head">
      <div><h3>{d.edit ? 'Editar recurso' : 'Nuevo recurso'}</h3><p>{d.edit ? <>Cambias <code>{d.id}</code>. Si alguien lo cambió mientras tanto, Dock no lo pisa.</> : 'Se guarda en tu bóveda y gitdock.exe lo baja en su próxima sincronización.'}</p></div>
      {!d.edit && current?.doc && <button type="button" className="hgd-btn" onClick={() => set({ body: current.doc, title: d.title || current.title, ...(d.autoId ? { id: slugify(current.name.replace(/\.(md|markdown)$/i, '')) } : {}) })}>Usar «{current.name}»</button>}
    </div>
    {error && <p className="hgd-note" role="alert">{error}</p>}
    <div className="hgdw-grid">
      <Field label="Título" htmlFor="hgdw-title"><input id="hgdw-title" className="hgdw-input" value={d.title} maxLength={200} autoComplete="off"
        onChange={e => set({ title: e.target.value, ...(d.autoId && !d.edit ? { id: slugify(e.target.value) } : {}) })} placeholder="Guía de despliegue" /></Field>
      <Field label="Id" htmlFor="hgdw-id" hint={d.edit ? 'El id no cambia al editar.' : 'Sale del título; minúsculas, números y guiones.'}>
        <input id="hgdw-id" className={`hgdw-input hgdw-mono${d.id && !idOk ? ' is-bad' : ''}`} value={d.id} maxLength={80} readOnly={d.edit} aria-invalid={Boolean(d.id) && !idOk}
          onChange={e => set({ id: e.target.value.toLowerCase(), autoId: false })} placeholder="guia-de-despliegue" spellCheck={false} /></Field>
      <Field label="Categoría" htmlFor="hgdw-cat"><select id="hgdw-cat" className="hgdw-input" value={d.category} onChange={e => set({ category: e.target.value })}>
        {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        {!CATEGORIES.some(c => c[0] === d.category) && <option value={d.category}>{d.category}</option>}</select></Field>
      <Field label="Lenguaje" htmlFor="hgdw-lang"><input id="hgdw-lang" className="hgdw-input" list="hgdw-langs" value={d.language} maxLength={40} onChange={e => set({ language: e.target.value })} />
        <datalist id="hgdw-langs">{['markdown', 'go', 'rust', 'python', 'typescript', 'java', 'kotlin', 'c', 'php', 'sql'].map(l => <option key={l} value={l} />)}</datalist></Field>
      <Field label="Origen" htmlFor="hgdw-src"><select id="hgdw-src" className="hgdw-input" value={d.source_repo} onChange={e => set({ source_repo: e.target.value })}>
        {[...new Set([...SOURCES, d.source_repo])].map(s => <option key={s} value={s}>{s}</option>)}</select></Field>
      <Field label="Enlace de la fuente" htmlFor="hgdw-url" hint="Solo https. Sirve de fuente para el modo «Con fuente».">
        <input id="hgdw-url" className="hgdw-input" type="url" inputMode="url" value={d.source_url} maxLength={500} onChange={e => set({ source_url: e.target.value })} placeholder="https://github.com/…" /></Field>
      <Field label="Etiquetas" htmlFor="hgdw-tags" hint="Separadas por comas (hasta 20)." wide>
        <input id="hgdw-tags" className="hgdw-input" value={d.tags} onChange={e => set({ tags: e.target.value })} placeholder="despliegue, railway, docker" /></Field>
    </div>

    <fieldset className="hgdw-set">
      <legend>Memoria (LongMemory)</legend>
      <div className="hgdw-grid">
        <Field label="Modo de memoria" htmlFor="hgdw-mode" hint={mode?.[2]}><select id="hgdw-mode" className="hgdw-input" value={d.recall_mode} onChange={e => set({ recall_mode: e.target.value })}>
          {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label={`Confianza: ${Number(d.confidence).toFixed(2).replace('.', ',')}`} htmlFor="hgdw-conf" hint={Number(d.confidence) < 0.7 ? 'Menos de 0,7: el modo estricto no lo usa.' : 'De 0 a 1. El modo estricto pide 0,7 o más.'}>
          <input id="hgdw-conf" className="hgdw-range" type="range" min="0" max="1" step="0.01" value={d.confidence} onChange={e => set({ confidence: e.target.value })} /></Field>
        <Field label="Válido desde (UTC)" htmlFor="hgdw-from"><input id="hgdw-from" className="hgdw-input" type="datetime-local" value={d.valid_from} onChange={e => set({ valid_from: e.target.value })} /></Field>
        <Field label="Válido hasta (UTC)" htmlFor="hgdw-to" hint="Vacío: no vence."><input id="hgdw-to" className="hgdw-input" type="datetime-local" value={d.valid_to} onChange={e => set({ valid_to: e.target.value })} /></Field>
        <Field label="Reemplazado por" htmlFor="hgdw-sup" hint="El recurso que lo sustituye: el modo estricto deja de usar este.">
          <select id="hgdw-sup" className="hgdw-input" value={d.superseded_by} onChange={e => set({ superseded_by: e.target.value })}>
            <option value="">— nada —</option>{ids.filter(i => i !== d.id).map(i => <option key={i} value={i}>{i}</option>)}</select></Field>
        <div className="hgdw-checks">
          <label className="hgdw-check"><input type="checkbox" checked={d.grounded} onChange={e => set({ grounded: e.target.checked })} /><span><b>Fuente verificada</b><small>Lo comprobaste contra una fuente real.</small></span></label>
          <label className="hgdw-check"><input type="checkbox" checked={d.requires_grounding} onChange={e => set({ requires_grounding: e.target.checked })} /><span><b>Exige fuente</b><small>Sin fuente ni enlace, el modo estricto no lo usa.</small></span></label>
        </div>
      </div>
    </fieldset>

    {skill && <fieldset className="hgdw-set">
      <legend>Skill (SKILL.md)</legend>
      <div className="hgdw-grid">
        <Field label="Nombre" htmlFor="hgdw-name" hint="Como se llamará en SKILL.md."><input id="hgdw-name" className="hgdw-input hgdw-mono" value={d.name} maxLength={120} onChange={e => set({ name: e.target.value })} placeholder={d.id || 'mi-skill'} /></Field>
        <Field label="Versión" htmlFor="hgdw-ver"><input id="hgdw-ver" className="hgdw-input" value={d.version} maxLength={40} onChange={e => set({ version: e.target.value })} placeholder="1.0.0" /></Field>
        <Field label="Descripción" htmlFor="hgdw-desc" wide><input id="hgdw-desc" className="hgdw-input" value={d.description} maxLength={500} onChange={e => set({ description: e.target.value })} placeholder="Qué hace la skill, en una frase." /></Field>
        <Field label="Autor" htmlFor="hgdw-author"><input id="hgdw-author" className="hgdw-input" value={d.author} maxLength={80} onChange={e => set({ author: e.target.value })} placeholder={d.source_repo} /></Field>
      </div>
    </fieldset>}

    <fieldset className="hgdw-set">
      <legend>Contenido y privacidad</legend>
      <div className="hgdw-seg" role="radiogroup" aria-label="Privacidad">
        {PRIVACY.map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={d.privacy_level === v} onClick={() => set({ privacy_level: v, ...(v === 'public' ? { seal: false } : {}) })}>{v !== 'public' && <Lock />}{l}</button>)}
      </div>
      {lockedBody
        ? <p className="hgdw-sealed-note"><Lock /> El cuerpo está sellado. Para cambiar el texto, ábrelo con su frase en el lector y pulsa «Editar» desde ahí. Aquí puedes cambiar los demás datos.</p>
        : <textarea className="hgdw-input hgdw-body hgdw-mono" value={d.body} onChange={e => set({ body: e.target.value })} aria-label="Cuerpo en Markdown" spellCheck={false} placeholder={'# Título\n\nEscribe aquí en Markdown…'} />}
      {canSeal && <div className={`hgdw-seal${d.seal ? ' is-on' : ''}`}>
        <label className="hgdw-check"><input type="checkbox" checked={d.seal} onChange={e => set({ seal: e.target.checked })} />
          <span><b>Sellar el cuerpo (cifrado de punta a punta)</b><small>Se cifra en este navegador con AES-256-GCM. Hashcod solo guarda el sobre; sin la frase nadie lo lee, tampoco Hashcod. Si pierdes la frase, el texto no se recupera.</small></span></label>
        {d.seal && <div className="hgdw-grid">
          <Field label="Frase del sello" htmlFor="hgdw-pa"><input id="hgdw-pa" className="hgdw-input" type="password" autoComplete="new-password" value={pass.a} onChange={e => setPass(p => ({ ...p, a: e.target.value }))} /></Field>
          <Field label="Repite la frase" htmlFor="hgdw-pb"><input id="hgdw-pb" className="hgdw-input" type="password" autoComplete="new-password" value={pass.b} onChange={e => setPass(p => ({ ...p, b: e.target.value }))} /></Field>
        </div>}
      </div>}
    </fieldset>

    <div className="hgdw-form-foot">
      <button type="button" className="hgd-btn hgd-btn--ghost" onClick={onCancel}>Cancelar</button>
      <button type="submit" className="hgd-btn hgd-btn--primary" data-gitdock="save" disabled={busy || sealing} aria-busy={busy || sealing}>
        {sealing ? 'Sellando…' : busy ? 'Guardando…' : d.edit ? 'Guardar cambios' : 'Guardar en Dock'}</button>
    </div>
  </form>;
}
