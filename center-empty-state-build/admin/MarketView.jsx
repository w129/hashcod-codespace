import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchWithActionProof } from './adminPasskey';
import { MARKET_IMPORT_BYTES, MARKET_IMPORT_ROWS, parseMarketHistory } from './market-import.mjs';
import './market-admin.css';

const ENDPOINT = '/api/admin/market';
const KINDS = { forex: 'Divisas', index: 'Índices', stock: 'Acciones', crypto: 'Cripto', commodity: 'Materias primas' };
const INTERVALS = { '1s': '1 segundo', '1h': '1 hora', '4h': '4 horas', '1d': '1 día', '1w': '1 semana' };
const EMPTY = { symbol: '', name: '', kind: 'index', provider: '', active: false, recipeMode: 'runner' };
const SYMBOL = /^[A-Z0-9][A-Z0-9._:-]{0,23}$/;

async function marketResult(response) {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) throw new Error(data?.error || 'No se pudo completar la operación de mercado.');
  return data;
}

async function marketAction(body, target) {
  return marketResult(await fetchWithActionProof(ENDPOINT, body, `market-${body.action}`, target));
}

function InstrumentList({ instruments, selected, onPick, busy }) {
  const [search, setSearch] = useState('');
  const matches = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    return instruments.filter(item => `${item.symbol} ${item.name} ${KINDS[item.kind] || ''}`.toLocaleLowerCase().includes(q));
  }, [instruments, search]);

  return <section className="hadm-card hmarket-admin-list" aria-label="Catálogo de instrumentos">
    <header className="hadm-card-head"><h2>Instrumentos</h2><span className="hadm-note">{instruments.length} en el catálogo</span></header>
    <label className="hadm-field"><span>Buscar en el catálogo</span><input type="search" value={search} placeholder="Símbolo, nombre o tipo" onChange={event => setSearch(event.target.value)} /></label>
    {matches.length === 0 && <p className="hmarket-admin-empty">{search.trim() ? 'No hay instrumentos que coincidan.' : 'Todavía no hay instrumentos registrados.'}</p>}
    <ul className="hmarket-admin-rows">
      {matches.map(item => <li key={item.symbol}>
        <button type="button" className="hmarket-admin-row" onClick={() => onPick(item)} disabled={busy} aria-current={item.symbol === selected ? 'true' : undefined}>
          <span className="hmarket-admin-row-main"><strong>{item.symbol}</strong><span>{item.name}</span></span>
          <span className="hmarket-admin-row-meta"><span>{KINDS[item.kind] || item.kind} · {item.provider}</span>
            <span className={`hadm-tag${item.active ? ' hadm-tag--live' : ''}`}>{item.active ? 'Visible' : 'Oculto'}</span>
          </span>
        </button>
      </li>)}
    </ul>
  </section>;
}

function InstrumentEditor({ draft, selected, busy, writable, onChange, onSave, editorRef }) {
  function change(event) {
    const { name, type, checked, value } = event.target;
    onChange(previous => ({ ...previous, [name]: type === 'checkbox' ? checked : value }));
  }
  return <section className="hadm-card" aria-label="Editar instrumento">
    <header className="hadm-card-head"><h2 ref={editorRef} tabIndex={-1}>{selected ? `Editar ${selected}` : 'Nuevo instrumento'}</h2></header>
    <form onSubmit={onSave}>
      <fieldset className="hmarket-admin-fieldset" disabled={busy || !writable}>
        <div className="hmarket-admin-fields">
          <label className="hadm-field"><span>Símbolo</span><input name="symbol" value={draft.symbol} onChange={change} required readOnly={Boolean(selected)} maxLength={24} spellCheck={false} autoComplete="off" placeholder="EURUSD" /></label>
          <label className="hadm-field"><span>Nombre</span><input name="name" value={draft.name} onChange={change} required maxLength={80} placeholder="Euro / dólar" /></label>
          <label className="hadm-field"><span>Tipo</span><select name="kind" value={draft.kind} onChange={change}>{Object.entries(KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="hadm-field"><span>Proveedor de cotizaciones</span><input name="provider" value={draft.provider} onChange={change} required maxLength={80} placeholder="Nombre del proveedor o mercado" /></label>
        </div>
        {draft.kind === 'index' && <>
          <label className="hadm-field"><span>Tipo de algoritmo</span><select name="recipeMode" value={draft.recipeMode || 'filter'} onChange={change}><option value="runner">Python continuo (integrado)</option><option value="filter">Filtro de velas existentes (keep)</option></select></label>
          <label className="hadm-field"><span>Algoritmo Python (.py)</span><input type="file" name="recipe" accept=".py,text/x-python" required={!draft.hasRecipe || (selected && (draft.recipeMode || 'filter') !== (draft.savedRecipeMode || 'filter'))} /></label>
          <p className="hadm-note">{draft.hasRecipe ? 'Regla cargada. Selecciona otro archivo para reemplazarla. ' : ''}{draft.recipeMode === 'runner' ? 'El archivo se ejecuta automáticamente en modo live. No requiere configurar un runner externo. Las velas se forman con operaciones reales recibidas.' : 'La función keep selecciona velas reales sin modificar sus precios.'}</p>
          {draft.recipeMode !== 'runner' && <details><summary>Ejemplo de regla</summary><pre className="hmarket-recipe-example">{'def keep(time, open, high, low, close, volume):\n    return close > 0'}</pre></details>}
        </>}
        <label className="hmarket-admin-checkbox"><input type="checkbox" name="active" checked={draft.active} onChange={change} /> Mostrar en las cuentas</label>
        <div className="hmarket-admin-actions"><button type="submit" className="hadm-btn hsec-primary">{busy ? 'Guardando cambios…' : 'Guardar instrumento'}</button></div>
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
  const custom = instrument?.source === 'import';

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
    <header className="hadm-card-head"><h2>Importar histórico</h2></header>
    {!custom ? <p className="hadm-note">Selecciona o guarda un instrumento con la fuente Histórico importado.</p> : <form onSubmit={submit}>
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

function RunnerStatus({ instrument }) {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    let stopped = false, timer;
    const controller = new AbortController();
    async function check() {
      try {
        const data = await marketResult(await fetch(ENDPOINT + '?' + new URLSearchParams({symbol:instrument.symbol, interval:'1s'}), {credentials:'same-origin', cache:'no-store', signal:controller.signal}));
        if (!stopped) setStatus(data.runner);
      } catch (e) { if (!stopped) setStatus({state:'pending', error:e.message}); }
      if (!stopped) timer = setTimeout(check, 2500);
    }
    check();
    return () => { stopped = true; clearTimeout(timer); controller.abort(); };
  }, [instrument.symbol, instrument.updatedAt]);
  const labels = {starting:'Iniciando',running:'En ejecución · esperando operaciones reales',failed:'Error de ejecución',pending:'Pendiente',not_started:'Sin iniciar'};
  return <section className="hadm-card"><header className="hadm-card-head"><h2>Estado del algoritmo</h2></header><p role="status">{labels[status?.state] || 'Comprobando…'}</p>{status?.error && <p className="hadm-error-text">{status.error}</p>}<p className="hadm-note">Se reciben ticks autorizados por la API del administrador (timestamp en ms, price, volume, id). No se inventan cotizaciones.</p></section>;
}

export default function MarketView() {
  const [catalog, setCatalog] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState(EMPTY);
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
      const file = new FormData(event.currentTarget).get('recipe');
      if (file?.name && !/\.py$/i.test(file.name)) throw new Error('Selecciona un archivo .py.');
      const recipe = file?.name ? await file.text() : undefined;
      if (file?.name && !recipe?.trim()) throw new Error('El archivo .py no contiene una regla.');
      const data = await marketAction({ action: 'save', instrument: { symbol, name, kind: draft.kind, source: 'import', provider: draft.provider.trim(), active: draft.active, recipeMode: draft.recipeMode || 'filter' }, recipe }, symbol);
      const next = data.instrument;
      setCatalog(current => ({ ...current, instruments: [...current.instruments.filter(item => item.symbol !== symbol), next].sort((a, b) => a.symbol.localeCompare(b.symbol)) }));
      setSelected(next.symbol);
      setDraft({ ...next, savedRecipeMode: next.recipeMode || 'filter' });
      setNotice(`${symbol} se guardó y está ${next.active ? 'visible' : 'oculto'} para las cuentas.${data.runner ? ' Ejecución: ' + ({starting:'iniciando',running:'en marcha',pending:'pendiente',failed:'error'}[data.runner.state] || data.runner.state) + '. ' + (data.runner.error || 'Esperando operaciones del proveedor.') : ''}`);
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

  return <section className="hadm-grid hmarket-admin" aria-label="Mercado">
    <header className="hadm-card hmarket-admin-head">
      <div className="hmarket-admin-brand"><img src="/favicon.svg" width="36" height="36" alt="Hashcod Codespace" /><div><h1>Mercado</h1><p className="hadm-note">Administra los instrumentos y las cotizaciones que aparecen en cada cuenta.</p></div></div>
      <div className="hmarket-admin-actions"><button className="hadm-btn" type="button" onClick={() => setRefresh(n => n + 1)} disabled={busy || loading}>Actualizar</button><button className="hadm-btn hsec-primary" type="button" onClick={() => openEditor()} disabled={busy || !writable}>Nuevo instrumento</button></div>
    </header>
    {loading && !catalog && <p className="hadm-note" role="status">Cargando mercado…</p>}
    {loadError && <p className="hadm-error-text" role="alert">{loadError}</p>}
    {error && <p className="hadm-error-text" role="alert">{error}</p>}
    {notice && <p className="hmarket-admin-notice" role="status">{notice}</p>}
    {catalog && !writable && <p className="hmarket-admin-notice" role="status">El catálogo está disponible en modo lectura. Los cambios requieren el servidor de Hashcod con almacenamiento compartido.</p>}
    {catalog && <div className="hmarket-admin-columns">
      <InstrumentList instruments={instruments} selected={selected} onPick={openEditor} busy={busy} />
      <div className="hmarket-admin-details">
        <InstrumentEditor key={selected} draft={draft} selected={selected} busy={busy} writable={writable} onChange={setDraft} onSave={save} editorRef={editorRef} />
        {instrument?.recipeMode === 'runner' && <RunnerStatus instrument={instrument} />}
        <HistoryEditor key={`${selected}:${instrument?.source || ''}`} instrument={instrument} busy={busy} writable={writable} onImport={importHistory} />
      </div>
    </div>}
  </section>;
}
