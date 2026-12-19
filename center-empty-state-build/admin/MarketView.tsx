import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Switch } from 'radix-ui';
import { Activity, AlertCircle, CheckCircle2, Code2, Database, Download, Eye, FileCode, Layers, LineChart, LoaderCircle, Plus, RefreshCw, Search, Sparkles, UploadCloud } from 'lucide-react';
import { fetchWithActionProof } from './adminPasskey';
import { MARKET_IMPORT_BYTES, MARKET_IMPORT_ROWS, parseMarketHistory } from './market-import.mjs';
import IndexLogo from '../market/IndexLogo';
import IndexLogoEditor from './IndexLogoEditor';
import AssetComposer from './AssetComposer';
import MarketChart from '../market/MarketChart';
import { MARKET_TEMPLATES } from './market-templates.mjs';
import './market-admin.css';

const ENDPOINT = '/api/admin/market';
const KINDS = { forex: 'Divisas', index: 'Índices', stock: 'Acciones', crypto: 'Cripto', commodity: 'Materias primas' };
const INTERVALS = { '1s': '1 segundo', '1h': '1 hora', '4h': '4 horas', '1d': '1 día', '1w': '1 semana' };
// Un instrumento nuevo empieza listo: índice con cotizaciones reales de Coinbase Exchange y su plantilla ya cargada.
const LIVE_TEMPLATE = MARKET_TEMPLATES.find(template => template.id === 'live');
const FEEDS = { coinbase: 'Coinbase Exchange' };
const COINBASE_PRODUCTS = ['BTC-USD', 'ETH-USD', 'SOL-USD', 'XRP-USD', 'DOGE-USD', 'ADA-USD', 'LTC-USD', 'LINK-USD', 'AVAX-USD', 'ETH-BTC'];
const EMPTY = { symbol: '', name: '', kind: 'index', provider: 'Coinbase Exchange · BTC-USD', active: false, recipeMode: 'runner', runnerMode: 'live', feed: LIVE_TEMPLATE.feed, members: [] };
const templatePreset = template => ({ id: template.id, title: template.title, nonce: Date.now(), file: new File([template.source], template.file, { type: 'text/x-python' }) });
const SYMBOL = /^[A-Z0-9][A-Z0-9._:-]{0,23}$/;

async function marketResult(response) {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) throw new Error(data?.error || 'No se pudo completar la operación de mercado.');
  return data;
}

async function marketAction(body, target) {
  return marketResult(await fetchWithActionProof(ENDPOINT, body, `market-${body.action}`, target));
}

function MarketStats({ instruments }) {
  const items = [
    {label:'Instrumentos', value:instruments.length, Icon:Layers},
    {label:'Publicados', value:instruments.filter(x => x.active).length, Icon:Eye},
    {label:'Algoritmos', value:instruments.filter(x => x.hasRecipe).length, Icon:Code2},
  ];
  return <div className="hm-stat-grid">{items.map(({label,value,Icon}) => <div className="hm-stat" key={label}><Icon size={18} aria-hidden="true"/><strong>{value}</strong><span>{label}</span></div>)}</div>;
}
function AlgorithmUpload({ required, hasRecipe, disabled, preset }) {
  const input = useRef(null);
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [error,setError] = useState('');
  function choose(value) {
    setFile(value || null);
    setError(value && (!/\.py$/i.test(value.name) || !value.size) ? 'Selecciona un archivo Python .py no vacío.' : '');
  }
  useEffect(() => {
    if (!preset?.file || !input.current) return;
    try {
      const transfer = new DataTransfer();
      transfer.items.add(preset.file);
      input.current.files = transfer.files;
      choose(preset.file);
    } catch { setError('No se pudo cargar la plantilla: descárgala y selecciónala.'); }
  }, [preset?.nonce]);
  function drop(event) {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    const incoming = event.dataTransfer.files;
    if (incoming.length !== 1 || !/\.py$/i.test(incoming[0].name) || !incoming[0].size) {
      setError('Arrastra un único archivo Python .py no vacío.');
      return;
    }
    try {
      const transfer = new DataTransfer();
      transfer.items.add(incoming[0]);
      input.current.files = transfer.files;
      choose(incoming[0]);
    } catch { setError('Usa el botón para seleccionar el archivo.'); }
  }
  return <div className="hm-upload-field">
    <label className="hm-field-title" htmlFor="hm-algorithm-file">Algoritmo Python (.py)</label>
    <div className={'hm-upload' + (dragging ? ' hm-upload-drag' : '')} onDragOver={event => { event.preventDefault(); if (!disabled) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={drop}>
      <span className="hm-upload-icon">{file ? <FileCode size={24}/> : <UploadCloud size={24}/>}</span>
      <strong>{file ? file.name : hasRecipe ? 'Reemplazar algoritmo' : 'Cargar algoritmo Python'}</strong>
      {preset?.file && file === preset.file && <span className="hm-upload-preset">Plantilla «{preset.title}» lista para guardar</span>}
      <span>{file ? (file.size / 1024).toLocaleString('es',{maximumFractionDigits:1}) + ' KiB' : 'Arrastra un archivo .py o selecciónalo'}</span>
      <label className="hm-upload-button">Seleccionar archivo<input id="hm-algorithm-file" ref={input} type="file" name="recipe" accept=".py,text/x-python" required={required} disabled={disabled} onChange={event => choose(event.target.files?.[0])}/></label>
    </div>
    {error && <p className="hadm-error-text" role="alert">{error}</p>}
  </div>;
}
function downloadTemplate(template) {
  const url = URL.createObjectURL(new Blob([template.source], { type: 'text/x-python' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = template.file;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Plantillas probadas con el ejecutor integrado (market-templates.mjs): un clic deja el motor y el archivo listos. */
function TemplateGallery({ active, disabled, onUse }) {
  const tags = { demo: 'Sintético', live: 'Cotizaciones reales', filter: 'Filtro' };
  return <div className="hm-templates" role="group" aria-labelledby="hm-templates-title">
    <div className="hm-templates-head"><Sparkles size={16} aria-hidden="true"/><div><strong id="hm-templates-title">Empieza con una plantilla</strong><span>Probadas con el ejecutor integrado. Úsalas tal cual o descárgalas para adaptarlas.</span></div></div>
    <div className="hm-template-grid">{MARKET_TEMPLATES.map(template => {
      const on = active === template.id;
      return <article key={template.id} className={'hm-template' + (on ? ' hm-template-on' : '')}>
        <span className="hm-template-tag">{tags[template.recipeMode === 'filter' ? 'filter' : template.runnerMode]}</span>
        <strong>{template.title}</strong>
        <p>{template.summary}</p>
        <div className="hm-template-actions">
          <button type="button" className="hadm-btn hm-template-use" aria-pressed={on} disabled={disabled} onClick={() => onUse(template)}>{on ? <><CheckCircle2 size={15}/> En uso</> : 'Usar plantilla'}</button>
          <button type="button" className="hadm-btn hm-template-download" onClick={() => downloadTemplate(template)} aria-label={`Descargar ${template.file}`} title={`Descargar ${template.file}`}><Download size={15}/></button>
        </div>
      </article>;
    })}</div>
  </div>;
}

// Índice automático de una solicitud de tokenización (hashcod-market-tokenization.php): no se edita su motor.
const TOK_LABELS = { pending: 'Enviada', in_progress: 'En proceso', delayed: 'Retrasada', awaiting_payment: 'Esperando pago', completed: 'Completada' };
function TokenizationInfo({ progress }) {
  return <div className="hm-tok-info" role="note">
    <strong><Layers size={16} aria-hidden="true"/> Índice automático de tokenización</strong>
    <span>Se creó al enviar la solicitud y sube con cada etapa: enviada 100 · en proceso 130 (+1,5/día) · esperando pago 165 (+1/día) · completada 200 · constancia +10 · retrasada −15 (−1/día).</span>
    {progress && <span>Estado actual: <b>{TOK_LABELS[progress.status] || progress.status}</b> · nivel {Number(progress.level).toLocaleString('es', { maximumFractionDigits: 2 })}{progress.constancia ? ' · con constancia' : ''}</span>}
    <span>Es privado: lo ve su titular. «Publicar instrumento» lo muestra a todas las cuentas. Puedes cambiar el nombre y el logotipo.</span>
  </div>;
}

function InstrumentList({ instruments, selected, onPick, busy }) {
  const [search, setSearch] = useState('');
  const matches = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    return instruments.filter(item => `${item.symbol} ${item.name} ${KINDS[item.kind] || ''}`.toLocaleLowerCase().includes(q));
  }, [instruments, search]);

  return <section className="hadm-card hmarket-admin-list" aria-label="Catálogo de instrumentos">
    <header className="hadm-card-head"><h2><Layers size={17} aria-hidden="true"/> Instrumentos</h2><span className="hadm-note">{instruments.length} en el catálogo</span></header>
    <label className="hadm-field"><span>Buscar en el catálogo</span><div className="hm-search"><Search size={16} aria-hidden="true"/><input type="search" value={search} placeholder="Símbolo, nombre o tipo" onChange={event => setSearch(event.target.value)} /></div></label>
    {matches.length === 0 && <div className="hmarket-admin-empty"><Layers size={28} strokeWidth={1.4}/><strong>{search.trim() ? 'Sin coincidencias' : 'Catálogo vacío'}</strong><span>{search.trim() ? 'Prueba otra búsqueda.' : 'Crea tu primer instrumento para comenzar.'}</span></div>}
    <ul className="hmarket-admin-rows">
      {matches.map(item => <li key={item.symbol}>
        <button type="button" className="hmarket-admin-row" onClick={() => onPick(item)} disabled={busy} aria-current={item.symbol === selected ? 'true' : undefined}>
          <div className="hm-admin-instrument"><IndexLogo instrument={item} size={38}/><span className="hmarket-admin-row-main"><strong>{item.symbol}</strong><span>{item.name}</span></span></div>
          <span className="hmarket-admin-row-meta"><span>{KINDS[item.kind] || item.kind} · {item.synthetic ? 'Sintético · demo' : item.recipeMode === 'tokenization' ? `Tokenización · ${TOK_LABELS[item.tokenization?.status] || 'enviada'}` : item.provider}</span>
            <span className={`hadm-tag${item.active ? ' hadm-tag--live' : ''}`}>{item.active ? 'Visible' : 'Oculto'}</span>
          </span>
        </button>
      </li>)}
    </ul>
  </section>;
}

function InstrumentEditor({ draft, selected, busy, writable, onChange, onSave, editorRef }) {
  const [preset, setPreset] = useState(() => selected ? null : templatePreset(LIVE_TEMPLATE));
  function applyTemplate(template) {
    const feed = template.feed || null;
    onChange(previous => ({ ...previous, kind: 'index', recipeMode: template.recipeMode, runnerMode: template.runnerMode, feed,
      provider: feed ? `${FEEDS[feed.source]} · ${feed.product}` : (previous.feed ? '' : previous.provider) }));
    setPreset(templatePreset(template));
  }
  function changeFeed(source: string, product?: string) {
    const feed = source ? { source, product: (product ?? draft.feed?.product ?? 'BTC-USD').toUpperCase() } : null;
    onChange(previous => ({ ...previous, feed, provider: feed ? `${FEEDS[feed.source]} · ${feed.product}` : (previous.feed ? '' : previous.provider) }));
  }
  const live = draft.kind === 'index' && draft.recipeMode === 'runner' && (draft.runnerMode || 'live') === 'live';
  function change(event) {
    const { name, type, checked, value } = event.target;
    onChange(previous => ({ ...previous, [name]: type === 'checkbox' ? checked : value }));
  }
  return <section className="hadm-card hm-editor" aria-label="Editar instrumento">
    <header className="hadm-card-head"><h2 ref={editorRef} tabIndex={-1}>{selected ? `Editar ${selected}` : 'Nuevo instrumento'}</h2></header>
    <form onSubmit={onSave}>
      <fieldset className="hmarket-admin-fieldset" disabled={busy || !writable}>
        <IndexLogoEditor instrument={draft} disabled={busy || !writable} onChange={logo=>onChange(previous=>({...previous,logo}))}/>
        <div className="hmarket-admin-fields">
          <label className="hadm-field"><span>Símbolo</span><input name="symbol" value={draft.symbol} onChange={change} required readOnly={Boolean(selected)} maxLength={24} spellCheck={false} autoComplete="off" placeholder="EURUSD" /></label>
          <label className="hadm-field"><span>Nombre</span><input name="name" value={draft.name} onChange={change} required maxLength={80} placeholder="Euro / dólar" /></label>
          <label className="hadm-field"><span>Tipo</span><select name="kind" disabled={draft.savedRecipeMode==='assets' || draft.recipeMode==='tokenization'} value={draft.kind} onChange={change}>{Object.entries(KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="hadm-field"><span>Proveedor de cotizaciones</span><input readOnly={(draft.kind==='index' && ['assets','tokenization'].includes(draft.recipeMode)) || Boolean(live && draft.feed)} name="provider" value={draft.provider} onChange={change} required maxLength={80} placeholder="Nombre del proveedor o mercado" /></label>
        </div>
        {draft.recipeMode === 'tokenization' && <TokenizationInfo progress={draft.tokenization} />}
        {draft.kind === 'index' && draft.recipeMode !== 'tokenization' && <>
          <label className="hadm-field"><span>Motor del índice</span><select name="recipeMode" disabled={draft.savedRecipeMode==='assets'} value={draft.recipeMode || 'assets'} onChange={change}><option value="assets">Activos digitales de Files</option><option value="runner">Python continuo (integrado)</option><option value="filter">Filtro de velas existentes (keep)</option></select></label>
          {draft.savedRecipeMode !== 'assets' && <TemplateGallery active={preset?.id} disabled={busy || !writable} onUse={applyTemplate}/>}
          {draft.recipeMode === 'assets' ? <AssetComposer members={draft.members||[]} disabled={busy||!writable} locked={Boolean(selected&&draft.savedRecipeMode==='assets')} onChange={members=>onChange(old=>({...old,members}))}/> : <>
          {draft.recipeMode === 'runner' && <label className="hadm-field"><span>Origen de precios</span><select name="runnerMode" value={draft.runnerMode || 'live'} onChange={change}><option value="demo">Autónomo · índice sintético (demostración)</option><option value="live">Cotizaciones reales · proveedor externo</option></select></label>}
          {live && <div className="hm-feed">
            <label className="hadm-field"><span>Conexión con el proveedor</span><select value={draft.feed?.source || ''} onChange={event => changeFeed(event.target.value)}><option value="coinbase">Coinbase Exchange (tiempo real)</option><option value="">Mi proveedor por la API</option></select></label>
            {draft.feed && <label className="hadm-field"><span>Par de Coinbase</span><input list="hm-coinbase-products" value={draft.feed.product} onChange={event => changeFeed(draft.feed.source, event.target.value)} required pattern="[A-Za-z0-9]{2,10}-[A-Za-z0-9]{2,10}" maxLength={21} spellCheck={false} autoComplete="off" placeholder="BTC-USD"/><datalist id="hm-coinbase-products">{COINBASE_PRODUCTS.map(product => <option key={product} value={product}/>)}</datalist></label>}
          </div>}
          {draft.recipeMode === 'runner' && draft.runnerMode === 'demo' && <p className="hadm-note" role="note">El archivo genera valores sintéticos para demostración. No son operaciones reales ni precios para operar con dinero real.</p>}
          <AlgorithmUpload key={draft.recipeMode} preset={preset} hasRecipe={draft.hasRecipe} required={!draft.hasRecipe || Boolean(selected && (draft.recipeMode || 'filter') !== (draft.savedRecipeMode || 'filter'))} disabled={busy || !writable}/>
          <p className="hadm-note">{draft.hasRecipe ? 'Regla cargada. Selecciona otro archivo para reemplazarla. ' : ''}{draft.recipeMode === 'runner' ? (draft.runnerMode === 'demo' ? 'El algoritmo genera sus propias velas sin proveedor externo y, tras un reinicio, continúa desde su último cierre.' : draft.feed ? `Las velas se forman con cada operación real de ${FEEDS[draft.feed.source]} (${draft.feed.product}), conectada automáticamente.` : 'Las velas se forman con las operaciones reales que tu proveedor envíe por la API.') : 'La función keep selecciona velas reales sin modificar sus precios.'}</p>
          {draft.recipeMode !== 'runner' && <details><summary>Ejemplo de regla</summary><pre className="hmarket-recipe-example">{'def keep(time, open, high, low, close, volume):\n    return close > 0'}</pre></details>}
          </>}
        </>}
        <div className="hm-publish"><div><strong id="hm-publish-label">Publicar instrumento</strong><span>Mostrar en las cuentas</span></div><Switch.Root className="hm-switch" checked={draft.active} disabled={busy || !writable} aria-labelledby="hm-publish-label" onCheckedChange={active => onChange(previous => ({...previous, active}))}><Switch.Thumb className="hm-switch-thumb"/></Switch.Root></div>
        <div className="hmarket-admin-actions"><button type="submit" className="hadm-btn hsec-primary">{busy ? <LoaderCircle className="hm-spin" size={16}/> : <CheckCircle2 size={16}/>} {busy ? 'Guardando cambios…' : 'Guardar instrumento'}</button></div>
      </fieldset>
    </form>
  </section>;
}

function HistoryEditor({ instrument, busy, writable, onImport }) {
  const [interval, setInterval] = useState('1d');
  const [candles, setCandles] = useState(null);
  const [selection, setSelection] = useState(0);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const fileRef = useRef(0);
  const custom = instrument?.source === 'import' && !instrument?.synthetic;

  async function chooseFile(event) {
    const file = event.target.files?.[0];
    const revision = ++fileRef.current;
    setCandles(null);
    setError('');
    setReading(Boolean(file));
    if (!file) return;
    try {
      if (file.size > MARKET_IMPORT_BYTES) throw new Error('El archivo supera 256 KiB.');
      const parsed = parseMarketHistory(await file.text(), { symbol: instrument.symbol, interval });
      if (fileRef.current === revision) setCandles({ rows: parsed, name: file.name });
    } catch (e) {
      if (fileRef.current === revision) setError(e.message);
    } finally {
      if (fileRef.current === revision) setReading(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (!candles || reading || !custom || busy || !writable) return;
    const done = await onImport(instrument.symbol, interval, candles.rows);
    if (done) {
      setCandles(null);
      setSelection(previous => previous + 1);
    }
  }

  return <section className="hadm-card" aria-label="Importar histórico">
    <header className="hadm-card-head"><h2><Database size={17} aria-hidden="true"/> Importar histórico</h2></header>
    {!custom ? <p className="hadm-note">{instrument?.synthetic ? 'El historial sintético se genera automáticamente; no admite importación de cotizaciones reales.' : 'Selecciona o guarda un instrumento con la fuente Histórico importado.'}</p> : <form onSubmit={submit}>
      <fieldset className="hmarket-admin-fieldset" disabled={!writable || busy}>
        <label className="hadm-field"><span>Intervalo para {instrument.symbol}</span><select name="interval" value={interval} onChange={event => { fileRef.current++; setInterval(event.target.value); setCandles(null); setReading(false); setError(''); setSelection(value => value + 1); }}>{Object.entries(INTERVALS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="hadm-field"><span>Archivo CSV o JSON</span><input key={selection} type="file" name="history" accept=".csv,.json,text/csv,application/json" onChange={chooseFile} /></label>
        <p className="hadm-note">Hasta {MARKET_IMPORT_ROWS.toLocaleString('es')} velas cerradas y 256 KiB. Usa time, open, high, low y close, o carga una instantánea live del runner. Las velas sin operaciones quedan fuera del gráfico.</p>
        {reading && <p className="hadm-note" role="status">Leyendo archivo…</p>}
        {candles && <p className="hmarket-admin-file" role="status">{candles.rows.length.toLocaleString('es')} velas listas de {candles.name}</p>}
        {error && <p className="hadm-error-text" role="alert">{error}</p>}
        <div className="hmarket-admin-actions"><button type="submit" className="hadm-btn" disabled={!candles || reading}>Importar velas</button></div>
      </fieldset>
    </form>}
  </section>;
}

const RUN_LABEL = { starting: 'Iniciando', failed: 'Detenido · se reintenta solo', pending: 'Pendiente', not_started: 'Sin iniciar' };
const ALL_INTERVALS = Object.keys(INTERVALS);

/** Vista previa en vivo: el gráfico tal como lo verán las cuentas y, en los índices Python, el estado de su algoritmo. */
function InstrumentPreview({ instrument }) {
  const runner = instrument.recipeMode === 'runner';
  const [interval, setIntervalId] = useState(runner ? '1s' : instrument.recipeMode === 'tokenization' ? '1h' : '1d');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let stopped = false, timer;
    const controller = new AbortController();
    async function load() {
      try {
        const next = await marketResult(await fetch(ENDPOINT + '?' + new URLSearchParams({ symbol: instrument.symbol, interval }), { credentials: 'same-origin', cache: 'no-store', signal: controller.signal }));
        if (stopped) return;
        setData(next);
        setError('');
        const available = next.availableIntervals || [];
        if (!next.candles?.length && available.length && !available.includes(interval)) setIntervalId(available[0]);
      } catch (e) { if (!stopped && e.name !== 'AbortError') setError(e.message); }
      if (!stopped) timer = setTimeout(load, interval === '1s' ? 2500 : 15000);
    }
    load();
    return () => { stopped = true; clearTimeout(timer); controller.abort(); };
  }, [instrument.symbol, instrument.updatedAt, interval]);
  const shown = data?.interval === interval ? data : null;
  const candles = shown?.candles || [];
  const last = candles.at(-1), first = candles[0];
  const digits = instrument.kind === 'forex' ? 5 : (last?.close < 1 ? 6 : 2);
  const change = last && first ? (last.close - first.open) / first.open * 100 : null;
  const offered = ALL_INTERVALS.filter(id => id === interval || (data?.availableIntervals || []).includes(id) || (runner && id === '1s'));
  const state = data?.runner?.state;
  const stateLabel = state === 'running' ? (instrument.synthetic ? 'En ejecución · índice sintético' : instrument.feed ? `En ejecución · ${FEEDS[instrument.feed.source] || 'proveedor'} ${instrument.feed.product} en tiempo real` : 'En ejecución · esperando operaciones reales') : RUN_LABEL[state];
  const emptyText = runner ? (instrument.synthetic ? 'El algoritmo está arrancando: las primeras velas aparecen en unos segundos.' : instrument.feed ? `Conectando con ${FEEDS[instrument.feed.source] || 'el proveedor'} (${instrument.feed.product}): las primeras velas aparecen en unos segundos.` : 'Sin operaciones todavía. Envía ticks con action=tick y aparecerán aquí al cerrarse cada segundo.')
    : instrument.recipeMode === 'assets' ? 'Sin observaciones de liquidación todavía: el índice aparece con la primera registrada.'
    : instrument.recipeMode === 'tokenization' ? 'Sin eventos de la tokenización todavía.'
    : 'Sin velas en este intervalo. Importa un histórico en la tarjeta de abajo.';
  return <section className="hadm-card hm-preview" aria-label={`Vista previa de ${instrument.symbol}`}>
    <header className="hadm-card-head hm-preview-head">
      <h2><LineChart size={17} aria-hidden="true"/> Vista previa</h2>
      <div className="hm-preview-intervals" role="group" aria-label="Intervalo">{offered.map(id => <button key={id} type="button" className="hm-chip" aria-pressed={id === interval} onClick={() => setIntervalId(id)}>{INTERVALS[id]}</button>)}</div>
    </header>
    {runner && <div className="hm-run-status" data-state={state} role="status"><span className="hm-status-dot"/>{stateLabel || 'Comprobando…'}{data?.runner?.error && <span className="hm-run-error">{data.runner.error}</span>}</div>}
    {last && <div className="hm-preview-price"><strong>{last.close.toLocaleString('es', { minimumFractionDigits: digits, maximumFractionDigits: digits })}</strong>{change !== null && <span data-dir={change > 0 ? 'up' : change < 0 ? 'down' : 'flat'}>{change > 0 ? '+' : ''}{change.toFixed(2)} %</span>}<small>{candles.length.toLocaleString('es')} velas · {INTERVALS[interval]}</small></div>}
    <div className="hm-preview-chart">
      {candles.length ? <MarketChart candles={candles} digits={digits} mode="candles" indicators={false} interval={interval} symbol={instrument.symbol}/>
        : <div className="hm-preview-empty">{data || error ? <><Activity size={22} aria-hidden="true"/><span>{error || emptyText}</span></> : <><LoaderCircle className="hm-spin" size={20}/><span>Cargando…</span></>}</div>}
    </div>
    <p className="hadm-note">{instrument.active ? 'Así lo ven ahora las cuentas.' : 'Así lo verán las cuentas cuando lo publiques.'}{runner && instrument.synthetic ? ' Valores de demostración: no son transacciones reales.' : ''}</p>
  </section>;
}

export default function MarketView() {
  const reduced = useReducedMotion();
  const [catalog, setCatalog] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState<typeof EMPTY & { logo?: string | null; savedRecipeMode?: string }>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const editorRef = useRef(null);
  const instruments = catalog?.instruments || [];
  const writable = Boolean(catalog && catalog.writable !== false);
  const instrument = instruments.find(item => item.symbol === selected);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError('');
    fetch(ENDPOINT, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
      .then(marketResult)
      .then(data => { if (!controller.signal.aborted) setCatalog(data); })
      .catch(e => { if (!controller.signal.aborted) setLoadError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [refresh]);

  function openEditor(item = null) {
    setSelected(item?.symbol || '');
    setDraft(item ? { ...item, savedRecipeMode: item.recipeMode || 'filter' } : EMPTY);
    setError('');
    setNotice('');
    editorRef.current?.focus();
  }

  async function save(event) {
    event.preventDefault();
    if (busy || !writable) return;
    const symbol = draft.symbol.trim().toUpperCase();
    const name = draft.name.trim();
    setError('');
    setNotice('');
    if (!SYMBOL.test(symbol) || !name) {
      setError('Indica un nombre y un símbolo válido. Usa hasta 24 letras, números, puntos, guiones, guiones bajos o dos puntos.');
      return;
    }
    if (!selected && instruments.some(item => item.symbol === symbol)) {
      setError(`${symbol} ya existe. Selecciónalo en el catálogo para editarlo.`);
      return;
    }
    setBusy(true);
    try {
      const file = new FormData(event.currentTarget).get('recipe') as File | null;
      if (file?.name && !/\.py$/i.test(file.name)) throw new Error('Selecciona un archivo .py.');
      const recipe = file?.name ? await file.text() : undefined;
      if (file?.name && !recipe?.trim()) throw new Error('El archivo .py no contiene una regla.');
      const data = await marketAction({ action: 'save', instrument: { symbol, name, kind: draft.kind, source: 'import', provider: draft.provider.trim(), active: draft.active, recipeMode: draft.recipeMode || 'filter', runnerMode: draft.runnerMode || 'live', feed: draft.kind === 'index' && draft.recipeMode === 'runner' && (draft.runnerMode || 'live') === 'live' ? (draft.feed || null) : null, logo: draft.logo ?? null, members:draft.members || [] }, recipe }, symbol);
      const next = data.instrument;
      setCatalog(current => ({ ...current, instruments: [...current.instruments.filter(item => item.symbol !== symbol), next].sort((a, b) => a.symbol.localeCompare(b.symbol)) }));
      setSelected(next.symbol);
      setDraft({ ...next, savedRecipeMode: next.recipeMode || 'filter' });
      setNotice(`${symbol} se guardó y está ${next.active ? 'visible' : 'oculto'} para las cuentas.${data.runner ? ' Ejecución: ' + ({starting:'iniciando',running:'en marcha',pending:'pendiente',failed:'error'}[data.runner.state] || data.runner.state) + '. ' + (data.runner.error || (next.synthetic ? 'Generando datos sintéticos de demostración.' : 'Esperando operaciones del proveedor.')) : ''}`);
      setRefresh(n => n + 1);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function importHistory(symbol, interval, candles) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await marketAction({ action: 'import', symbol, interval, candles }, symbol);
      setNotice(`Se importaron ${data.imported.toLocaleString('es')} velas de ${symbol} para ${INTERVALS[interval]}.`);
      setRefresh(n => n + 1);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally { setBusy(false); }
  }

  return <motion.section initial={reduced ? false : {opacity:0,y:6}} animate={{opacity:1,y:0}} transition={{duration:0.2}} className="hadm-grid hmarket-admin" aria-label="Mercado">
    <header className="hadm-card hmarket-admin-head">
      <div className="hmarket-admin-brand"><img src="/favicon.svg" width="36" height="36" alt="Hashcod Codespace" /><div><span className="hm-eyebrow">HASHCOD / ADMIN</span><h1>Mercado</h1><p className="hadm-note">Administra los instrumentos y las cotizaciones que aparecen en cada cuenta.</p></div></div>
      <div className="hmarket-admin-actions"><button className="hadm-btn" type="button" onClick={() => setRefresh(n => n + 1)} disabled={busy || loading}><RefreshCw size={16} className={loading ? 'hm-spin' : undefined}/> Actualizar</button><button className="hadm-btn hsec-primary" type="button" onClick={() => openEditor()} disabled={busy || !writable}><Plus size={17}/> Nuevo instrumento</button></div>
    </header>
    {catalog && <MarketStats instruments={instruments}/>}
    {loading && !catalog && <p className="hm-feedback" role="status"><LoaderCircle className="hm-spin" size={16}/> Cargando mercado…</p>}
    {loadError && <p className="hm-feedback hm-feedback-error" role="alert"><AlertCircle size={18}/>{loadError}</p>}
    {error && <p className="hm-feedback hm-feedback-error" role="alert"><AlertCircle size={18}/>{error}</p>}
    {notice && <p className="hm-feedback" role="status"><CheckCircle2 size={18}/>{notice}</p>}
    {catalog && !writable && <p className="hmarket-admin-notice" role="status">El catálogo está disponible en modo lectura. Los cambios requieren el servidor de Hashcod con almacenamiento compartido.</p>}
    {catalog && <div className="hmarket-admin-columns">
      <InstrumentList instruments={instruments} selected={selected} onPick={openEditor} busy={busy} />
      <div className="hmarket-admin-details">
        <InstrumentEditor key={selected} draft={draft} selected={selected} busy={busy} writable={writable} onChange={setDraft} onSave={save} editorRef={editorRef} />
        {instrument && <InstrumentPreview key={`preview:${instrument.symbol}`} instrument={instrument} />}
        {instrument?.recipeMode === 'assets' && <section className="hadm-card"><header className="hadm-card-head"><h2>Motor de activos</h2></header><p className="hadm-note">{instrument.members?.length||0} activos incorporados. Las cotizaciones se calculan únicamente desde observaciones económicas del diario firmado.</p></section>}
        {instrument?.recipeMode !== 'tokenization' && <HistoryEditor key={`${selected}:${instrument?.source || ''}`} instrument={instrument} busy={busy} writable={writable} onImport={importHistory} />}
      </div>
    </div>}
  </motion.section>;
}
