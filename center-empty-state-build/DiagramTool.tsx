import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import { Checkbox } from './animate-ui/checkbox-radix';
import { Progress } from './animate-ui/progress-radix';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from './animate-ui/accordion-radix';
import DiagramIcon from './DiagramIcon';
import DiagramBuilder, { emptyFor, sampleFor } from './DiagramBuilder';
import { buildHtml, renderDiagram } from './diagram-builder';
import { AUDIENCES, DETAILS, DIAGRAM_GROUPS, SIZES, TYPE_BY_ID, VARIANTS } from './diagram-types';
import { diagramToPng, diagramToSvg, saveBlob } from './diagram-export';
import './tokenization.css';
import './pdf-extract.css';
import './diagram-tool.css';

// Diagramas: the open-source `diagram-design` skill (MIT, Cathryn Lavery) inside the platform. "Construir" draws it from elements with no AI
// (diagram-builder.js reproduces the skill's markup), "Crear con IA" is optional and runs the skill with the user's own key (shared with the
// Cuaderno), "Galería" shows its shipped examples and "Editor" edits and exports any of them.
const API = '/api/diagram-design';
const PROVIDERS = {
  anthropic: { label: 'Anthropic', model: 'claude-sonnet-5-5', models: ['claude-sonnet-5-5', 'claude-opus-5-5'], hint: 'sk-ant-…' },
  openai: { label: 'OpenAI', model: 'gpt-4o', models: ['gpt-4o', 'gpt-4o-mini'], hint: 'sk-…' },
  openrouter: { label: 'OpenRouter (cientos de modelos)', model: 'anthropic/claude-sonnet-5-5', models: ['anthropic/claude-sonnet-5-5', 'openai/gpt-4o'], hint: 'sk-or-…' },
};
const STAGES = { queued: 'En cola…', draw: 'Dibujando el diagrama con la skill…', check: 'Comprobando accesibilidad, seguridad y geometría…', repair: 'Corrigiendo lo que marcaron las comprobaciones…' };
const FORM = { type: 'architecture', variant: 'light', size: 'doc-inline', detail: 'balanced', audience: 'mixed', prompt: '', importFormat: 'mermaid', importText: '', paper: '', ink: '', accent: '', brand: '' };

async function api(path: string, options: Record<string, any> = {}) {
  const response = await fetch(path.startsWith('/') ? path : API + '/' + path, {
    credentials: 'same-origin', ...options,
    headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

export default function DiagramTool({ onPublish, onClose }) {
  const [tab, setTab] = useState('build');
  const [kind, setKind] = useState('architecture');
  const [models, setModels] = useState(() => ({ architecture: sampleFor('architecture') }));
  const [bvariant, setBvariant] = useState('light');
  const [meta, setMeta] = useState({ subtitle: '', cards: [], footer: ['', ''] });
  const [templates, setTemplates] = useState({});
  const [fidelity, setFidelity] = useState(false);
  const [status, setStatus] = useState(null);
  const [catalog, setCatalog] = useState({});
  const [form, setForm] = useState(FORM);
  const [gallery, setGallery] = useState({ type: 'architecture', variant: 'light' });
  const [html, setHtml] = useState('');
  const [frame, setFrame] = useState('');
  const [job, setJob] = useState(null);                 // { stage, startedAt }
  const [elapsed, setElapsed] = useState(0);
  const [issues, setIssues] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState('');
  const [zoom, setZoom] = useState(1);
  const [key, setKey] = useState({ provider: 'anthropic', model: PROVIDERS.anthropic.model, apiKey: '', consent: false });
  const alive = useRef(true), timer = useRef(0), previewTimer = useRef(0);
  const reduce = useReducedMotion();
  const generating = !!job;

  useEffect(() => () => { alive.current = false; clearTimeout(timer.current); clearTimeout(previewTimer.current); }, []);
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);
  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape' && !generating) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [generating, onClose]);
  useEffect(() => {
    api('status').then(({ data }) => { if (alive.current && data.ok) { setStatus(data); if (!data.ai) setOpen('ai'); } });
    api('catalog').then(({ data }) => { if (alive.current && data.ok) setCatalog(data.catalog); });
  }, []);
  useEffect(() => {
    if (!job) { setElapsed(0); return undefined; }
    const tick = setInterval(() => setElapsed(Math.round((Date.now() - job.startedAt) / 1000)), 1000);
    return () => clearInterval(tick);
  }, [job]);

  const set = (name, value) => setForm(current => ({ ...current, [name]: value }));
  const typeInfo = TYPE_BY_ID[form.type];

  /* ---------- preview of arbitrary HTML (editor / generated) ---------- */
  const preview = useCallback(async source => {
    if (source.length < 20) return;
    const { status: code, data } = await api('preview', { method: 'POST', body: JSON.stringify({ html: source }) });
    if (!alive.current) return;
    if (data.ok) { setFrame(`${API}/view/${data.token}`); setError(''); }
    else setError(code === 429 ? 'Demasiadas solicitudes seguidas. Espera unos segundos.' : data.error || 'No se pudo actualizar la vista.');
  }, []);
  const edit = value => {
    setHtml(value); clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => preview(value), 1000);
  };

  /* ---------- no-AI builder: model -> the skill's own markup ---------- */
  const model = models[kind] || emptyFor(kind);
  const rendered = useMemo(() => { try { return renderDiagram(model, bvariant === 'dark' ? 'dark' : 'light'); } catch (failure) { return { error: failure }; } }, [model, bvariant]);
  useEffect(() => {
    if (tab !== 'build' || templates[bvariant] !== undefined) return;
    api('template/' + bvariant).then(({ data }) => { if (alive.current) setTemplates(current => ({ ...current, [bvariant]: data.ok ? data.html : '' })); });
  }, [tab, bvariant, templates]);
  const built = useMemo(() => {
    if (!templates[bvariant] || rendered.error) return '';
    try { return buildHtml(templates[bvariant], rendered, { eyebrow: model.eyebrow, title: model.title, subtitle: meta.subtitle || model.desc, cards: meta.cards.map(card => ({ ...card, items: (card.items || []).filter(Boolean) })), footer: meta.footer }); } catch { return ''; }
  }, [templates, bvariant, rendered, meta, model]);
  useEffect(() => { if (tab === 'build' && built) setHtml(built); }, [tab, built]);
  useEffect(() => {
    if (tab !== 'build' || !fidelity || !built) return undefined;
    const wait = setTimeout(() => preview(built), 500);
    return () => clearTimeout(wait);
  }, [tab, fidelity, built, preview]);
  const changeKind = next => { setKind(next); setModels(current => (current[next] ? current : { ...current, [next]: sampleFor(next) })); };
  const buildWarnings = tab === 'build' && !rendered.error ? rendered.warnings || [] : [];

  /* ---------- AI key (shared with the Cuaderno) ---------- */
  const saveKey = async event => {
    event.preventDefault();
    if (busy || !key.apiKey.trim() || !key.consent) return;
    setBusy(true); setError('');
    const { data } = await api('/api/notebook-ai/key', { method: 'POST', body: JSON.stringify({ provider: key.provider, model: key.model.trim(), apiKey: key.apiKey.trim(), consent: true }) });
    if (!alive.current) return;
    setBusy(false);
    if (data.ok) { setKey(current => ({ ...current, apiKey: '', consent: false })); setStatus(current => ({ ...current, ai: true, provider: key.provider, model: key.model.trim() })); setOpen(''); setNotice('Clave conectada (30 minutos, compartida con el Cuaderno de IA).'); }
    else setError(data.error || 'No se pudo validar la clave.');
  };

  /* ---------- generation ---------- */
  const poll = useCallback(async id => {
    const { status: code, data } = await api('job/' + id);
    if (!alive.current) return;
    if (code === 429) { timer.current = setTimeout(() => poll(id), 6000); return; }
    if (data.ok && data.status === 'running') { setJob(current => (current ? { ...current, stage: data.stage || current.stage } : current)); timer.current = setTimeout(() => poll(id), 2500); return; }
    setJob(null);
    if (data.ok && data.status === 'done') {
      setHtml(data.html); setFrame(`${API}/view/${data.token}`); setIssues(data.issues || []);
      setNotice(data.issues?.length ? `Listo, con ${data.issues.length} aviso(s) de las comprobaciones de la skill.` : 'Diagrama listo: pasó las comprobaciones de la skill.');
    } else setError(data.error || 'No se pudo generar el diagrama.');
  }, []);
  const generate = async event => {
    event.preventDefault();
    if (generating) return;
    setError(''); setNotice(''); setIssues([]);
    const body = {
      type: form.type, variant: form.variant, size: form.size, detail: form.detail, audience: form.audience, prompt: form.prompt,
      tokens: { paper: form.paper, ink: form.ink, accent: form.accent, brand: form.brand },
      ...(form.importText.trim() ? { import: { format: form.importFormat, text: form.importText } } : {}),
    };
    const { status: code, data } = await api('generate', { method: 'POST', body: JSON.stringify(body) });
    if (!alive.current) return;
    if (!data.ok) {
      if (code === 401) { setStatus(current => ({ ...current, ai: false })); setOpen('ai'); }
      setError(data.error || 'No se pudo iniciar la generación.');
      return;
    }
    setJob({ id: data.jobId, stage: 'queued', startedAt: Date.now() });
    timer.current = setTimeout(() => poll(data.jobId), 2000);
  };

  /* ---------- gallery / exports ---------- */
  useEffect(() => { if (tab === 'gallery') setFrame(`${API}/example/${gallery.type}/${gallery.variant}`); }, [tab, gallery]);
  const openExample = async () => {
    const { data } = await api(`example/${gallery.type}/${gallery.variant}?raw=1`);
    if (data.ok) { setHtml(data.html); setTab('editor'); preview(data.html); setNotice('Ejemplo cargado: edítalo y exporta.'); }
    else setError('No se pudo cargar el ejemplo.');
  };
  const baseName = tab === 'build' ? kind + '-' + bvariant : (form.type || 'diagrama') + '-' + form.variant;
  const guard = async action => { try { await action(); setError(''); } catch (failure) { setError(failure.message || 'No se pudo exportar.'); } };
  const downloadHtml = () => saveBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), baseName + '.html');
  const downloadSvg = () => guard(async () => saveBlob(new Blob([diagramToSvg(html)], { type: 'image/svg+xml' }), baseName + '.svg'));
  const downloadPng = () => guard(async () => saveBlob(await diagramToPng(html), baseName + '.png'));
  const publish = () => guard(async () => {
    const stored = await onPublish(new File([html], baseName + '.html', { type: 'text/html' }));
    if (stored) setNotice('Publicado en Files: ' + baseName + '.html'); else throw new Error('No se publicó el archivo. Revisa el aviso de Files.');
  });

  const galleryVariants = catalog[gallery.type] || ['light'];
  const progress = generating ? Math.min(92, Math.round(100 * (1 - Math.exp(-elapsed / 55)))) : 0;
  const hasDoc = html.length > 20;
  const tools = <div className="hdg-tools">
    <button type="button" className="htk-button" disabled={!hasDoc} onClick={downloadHtml}>HTML</button>
    <button type="button" className="htk-button" disabled={!hasDoc} onClick={downloadSvg}>SVG</button>
    <button type="button" className="htk-button" disabled={!hasDoc} onClick={downloadPng}>PNG</button>
    <button type="button" className="htk-button" disabled={!hasDoc} onClick={publish}>Publicar en Files</button>
  </div>;

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !generating) onClose(); }}>
    <motion.section id="d5DiagramTool" className="htk-shell htk-shell--wide hpx hdg" role="dialog" aria-modal="true" aria-labelledby="hdg-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><DiagramIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · diagram-design</span><h2 id="hdg-title">Diagramas</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" disabled={generating} onClick={onClose}>×</button>
      </header>
      <div className="hdg-tabs" role="tablist" aria-label="Diagramas">
        {[['build', 'Construir'], ['create', 'Crear con IA (opcional)'], ['gallery', 'Galería'], ['editor', 'Editor']].map(([id, label]) =>
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => { setTab(id); if (id !== 'build' && id !== 'gallery' && hasDoc) preview(html); }}>{label}</button>)}
      </div>
      {error && <p className="htk-error" role="alert">{error}</p>}
      {notice && !error && <p className="htk-notice" role="status">{notice}</p>}

      <div className="hdg-body">
        <div className="hdg-side">
          {tab === 'build' && <DiagramBuilder kind={kind} model={model} meta={meta} variant={bvariant} onKind={changeKind} onVariant={setBvariant}
            onModel={next => setModels(current => ({ ...current, [kind]: next }))} onMeta={setMeta}
            onSample={() => setModels(current => ({ ...current, [kind]: sampleFor(kind) }))} onClear={() => setModels(current => ({ ...current, [kind]: { ...emptyFor(kind), title: current[kind]?.title, eyebrow: current[kind]?.eyebrow } }))} />}
          {tab === 'create' && <form onSubmit={generate} noValidate>
            <label className="hdg-field"><span>Tipo de diagrama</span>
              <select value={form.type} disabled={generating} onChange={event => set('type', event.target.value)} aria-describedby="hdg-type-desc">
                {DIAGRAM_GROUPS.map(group => <optgroup key={group.id} label={group.title}>{group.types.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</optgroup>)}</select>
              <small id="hdg-type-desc">{typeInfo?.desc}</small></label>
            <div className="hdg-row">
              <label className="hdg-field"><span>Variante</span><select value={form.variant} disabled={generating} onChange={event => set('variant', event.target.value)}>{Object.entries(VARIANTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label className="hdg-field"><span>Tamaño</span><select value={form.size} disabled={generating} onChange={event => set('size', event.target.value)}>{Object.entries(SIZES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            </div>
            <div className="hdg-row">
              <label className="hdg-field"><span>Nivel de detalle</span><select value={form.detail} disabled={generating} onChange={event => set('detail', event.target.value)}>{Object.entries(DETAILS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label className="hdg-field"><span>Audiencia</span><select value={form.audience} disabled={generating} onChange={event => set('audience', event.target.value)}>{Object.entries(AUDIENCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            </div>
            <label className="hdg-field"><span>¿Qué quieres diagramar?</span>
              <textarea rows={6} maxLength={8000} disabled={generating} value={form.prompt} placeholder="Ej.: Flujo de aprobación de una compra: el empleado la solicita, el jefe aprueba o rechaza, finanzas valida el presupuesto y compras emite la orden." onChange={event => set('prompt', event.target.value)} /></label>
            <Accordion type="single" collapsible value={open} onValueChange={setOpen} className="hpx-results">
              <AccordionItem value="ai">
                <AccordionTrigger showArrow>Modelo de IA<span className="hpx-meta">{status?.ai ? `${status.provider} · ${status.model}` : 'Sin conectar'}</span></AccordionTrigger>
                <AccordionContent keepRendered={false}>
                  <div className="hdg-key">
                    <label className="hdg-field"><span>Proveedor</span><select value={key.provider} onChange={event => setKey({ ...key, provider: event.target.value, model: PROVIDERS[event.target.value].model })}>{Object.entries(PROVIDERS).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}</select></label>
                    <label className="hdg-field"><span>Modelo</span><input list="hdg-models" value={key.model} maxLength={100} spellCheck={false} onChange={event => setKey({ ...key, model: event.target.value })} />
                      <datalist id="hdg-models">{PROVIDERS[key.provider].models.map(m => <option key={m} value={m} />)}</datalist></label>
                    <label className="hdg-field"><span>Clave de API</span><input type="password" autoComplete="off" spellCheck={false} maxLength={400} placeholder={PROVIDERS[key.provider].hint} value={key.apiKey} onChange={event => setKey({ ...key, apiKey: event.target.value })} /></label>
                    <label className="hdg-check"><Checkbox checked={key.consent} onCheckedChange={value => setKey({ ...key, consent: value === true })} aria-label="Consentimiento" />
                      <span>Autorizo enviar la descripción de mi diagrama (y lo que importe) al proveedor elegido. La clave se cifra y se guarda 30 minutos en este navegador; no se muestra de nuevo y se comparte con el Cuaderno de IA. Las llamadas consumen mi cuota. <a href="/privacy#dpa-ia" target="_blank" rel="noopener noreferrer">Uso y privacidad</a>.</span></label>
                    <button type="button" className="htk-button" disabled={busy || !key.apiKey.trim() || !key.consent || !key.model.trim()} onClick={saveKey}>{busy ? 'Validando…' : 'Validar y guardar clave'}</button>
                  </div>
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="import">
                <AccordionTrigger showArrow>Importar (Mermaid, draw.io, Excalidraw)</AccordionTrigger>
                <AccordionContent keepRendered={false}>
                  <label className="hdg-field"><span>Formato</span><select value={form.importFormat} onChange={event => set('importFormat', event.target.value)}><option value="mermaid">Mermaid</option><option value="drawio">draw.io (XML)</option><option value="excalidraw">Excalidraw (JSON)</option></select></label>
                  <label className="hdg-field"><span>Contenido (hasta 120 KB)</span><textarea rows={6} maxLength={120000} spellCheck={false} className="hdg-code" value={form.importText} onChange={event => set('importText', event.target.value)} placeholder={'flowchart LR\n  A[Web] --> B{¿Token válido?}\n  B -- sí --> C[(Base de datos)]'} /></label>
                  <small className="htk-muted">La skill rehace el diagrama con su estilo (no lo convierte) e informa de lo que fusionó o descartó.</small>
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="brand">
                <AccordionTrigger showArrow>Marca y colores (opcional)</AccordionTrigger>
                <AccordionContent keepRendered={false}>
                  <div className="hdg-row hdg-colors">
                    {[['paper', 'Fondo'], ['ink', 'Texto'], ['accent', 'Acento']].map(([name, label]) => <label key={name} className="hdg-field"><span>{label}</span>
                      <span className="hdg-color"><input type="color" value={form[name] || (name === 'paper' ? '#f5f5f5' : name === 'ink' ? '#2d3142' : '#bf4520')} onChange={event => set(name, event.target.value)} />
                        <button type="button" disabled={!form[name]} onClick={() => set(name, '')}>{form[name] || 'por defecto'}</button></span></label>)}
                  </div>
                  <label className="hdg-field"><span>Notas de estilo</span><input maxLength={200} value={form.brand} onChange={event => set('brand', event.target.value)} placeholder="Ej.: tipografía sobria, tono corporativo" /></label>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
            {generating && <div className="hdg-progress"><Progress value={progress} aria-label="Avance de la generación" /><small role="status">{STAGES[job.stage] || STAGES.draw} · {elapsed} s (puede tardar 1–3 minutos)</small></div>}
            <div className="hdg-actions"><button type="submit" className="htk-button htk-button--primary" disabled={generating || !status?.ai || (form.prompt.trim().length < 8 && !form.importText.trim())}>{generating ? 'Generando…' : 'Generar diagrama'}</button></div>
            {!status?.ai && status && <small className="htk-muted">Conecta tu clave de IA (arriba, "Modelo de IA") para generar. La galería y el editor funcionan sin clave.</small>}
          </form>}

          {tab === 'gallery' && <div className="hdg-gallery">
            <label className="hdg-field"><span>Tipo</span><select value={gallery.type} onChange={event => setGallery({ type: event.target.value, variant: 'light' })}>
              {DIAGRAM_GROUPS.map(group => <optgroup key={group.id} label={group.title}>{group.types.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</optgroup>)}</select>
              <small>{TYPE_BY_ID[gallery.type]?.desc}</small></label>
            <div className="hdg-segment" role="group" aria-label="Variante">{galleryVariants.map(variant => <button key={variant} type="button" aria-pressed={gallery.variant === variant} onClick={() => setGallery({ ...gallery, variant })}>{VARIANTS[variant]}</button>)}</div>
            <p className="htk-muted">Ejemplos incluidos con la skill. Ábrelo en el editor para modificarlo y exportarlo.</p>
            <div className="hdg-actions"><button type="button" className="htk-button htk-button--primary" onClick={openExample}>Abrir en el editor</button></div>
          </div>}

          {tab === 'editor' && <div className="hdg-editor">
            <label className="hdg-field"><span>HTML del diagrama (se actualiza al dejar de escribir)</span>
              <textarea className="hdg-code hdg-source" spellCheck={false} value={html} maxLength={600000} onChange={event => edit(event.target.value)} placeholder="Pega aquí un diagrama HTML/SVG, abre un ejemplo de la galería o genera uno con IA." /></label>
            <div className="hdg-actions"><button type="button" className="htk-button" disabled={!hasDoc} onClick={() => preview(html)}>Actualizar vista</button></div>
          </div>}
        </div>

        <section className="hdg-view" aria-label="Vista del diagrama">
          <div className="hdg-view-head">{tab === 'gallery' ? <span className="htk-muted">Ejemplo de la skill</span> : <span className="htk-muted">{hasDoc ? 'Vista previa' : 'Aquí aparecerá el diagrama'}</span>}
            <div className="hdg-zoom" role="group" aria-label="Zoom">{([[1, '100 %'], [0.75, '75 %'], [0.5, '50 %']] as [number, string][]).map(([value, label]) => <button key={value} type="button" aria-pressed={zoom === value} onClick={() => setZoom(value)}>{label}</button>)}</div>
            {tab === 'build' && <button type="button" className="htk-button" aria-pressed={fidelity} onClick={() => setFidelity(value => !value)}>{fidelity ? 'Vista rápida' : 'Vista fiel (fuentes)'}</button>}
            {tab !== 'gallery' && tools}</div>
          {buildWarnings.length > 0 && <details className="hdg-issues" open><summary>{buildWarnings.length} aviso(s) de diseño de la skill</summary><ul>{buildWarnings.map((issue, index) => <li key={index}>{issue}</li>)}</ul></details>}
          {issues.length > 0 && <details className="hdg-issues"><summary>{issues.length} aviso(s) de las comprobaciones de la skill</summary><ul>{issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul></details>}
          <div className="hdg-frame-wrap">
            {tab === 'build' && !fidelity ? (rendered.error ? <p className="htk-error" role="alert">No se pudo dibujar: revisa los datos.</p> : <div className="hdg-frame-box hdg-inline" style={{ background: bvariant === 'dark' ? '#2d3142' : '#f5f5f5' }}><div style={{ width: `${zoom * 100}%`, minWidth: `${Math.round(rendered.width * zoom)}px` }} dangerouslySetInnerHTML={{ __html: rendered.svg }} /></div>)
              : frame ? <div className="hdg-frame-box"><iframe className="hdg-frame" title="Vista del diagrama" sandbox="" src={frame} style={{ width: `${100 / zoom}%`, height: `${100 / zoom}%`, transform: `scale(${zoom})` }} /></div> : <p className="htk-muted hdg-empty">Construye tu diagrama con los elementos de la izquierda, o abre uno de la galería, o pega tu HTML en el editor.</p>}
          </div>
        </section>
      </div>
      <footer className="htk-footer"><span className="htk-muted">Skill <a href="https://github.com/cathrynlavery/diagram-design" target="_blank" rel="noopener noreferrer">diagram-design</a> v2.6 (MIT) de Cathryn Lavery. Salida estática: HTML + SVG sin scripts.</span></footer>
    </motion.section>
  </div>, document.body);
}
