import React, { useEffect, useId, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ToggleGroup } from 'radix-ui';
import { Activity, ChartCandlestick, ChartLine, Layers, LoaderCircle, RefreshCw, Search } from 'lucide-react';
import MarketChart from './MarketChart';
import IndexLogo from './IndexLogo';
import MarketAssetConsent from './MarketAssetConsent';
import { rsi, sma } from './series.mjs';
import './market.css';

const ENDPOINT = '/api/hashcod-market';
const TYPES = { forex: 'Divisas', index: 'Índices', stock: 'Acciones', crypto: 'Cripto', commodity: 'Materias primas' };
const INTERVALS = { '1s': '1 seg', '1h': '1H', '4h': '4H', '1d': '1D', '1w': '1 sem' };

async function getMarket(query, signal) {
  const res = await fetch(ENDPOINT + query, { credentials: 'same-origin', cache: 'no-store', signal, headers: { Accept: 'application/json' } });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || 'No se pudo cargar el mercado.');
  return data;
}

const timeLabel = time => new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' }).format(time * 1000);

function PriceSummary({ candles, digits, indicators }) {
  const recent = candles.at(-1);
  const previous = candles.at(-2);
  if (!recent) return null;
  const price = new Intl.NumberFormat('es', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const change = previous?.close ? (recent.close / previous.close - 1) * 100 : null;
  const percent = change == null ? null : `${change > 0 ? '+' : ''}${change.toFixed(2)}%`;
  const average = indicators ? sma(candles, 20).at(-1)?.value : null;
  const strength = indicators ? rsi(candles, 14) : null;
  const metrics = [['Apertura', recent.open], ['Máximo', recent.high], ['Mínimo', recent.low], ['Cierre', recent.close]];
  if (average != null) metrics.push(['SMA 20', average]);
  return <div className="hmarket-summary">
    <div className="hmarket-price"><strong>{price.format(recent.close)}</strong>{percent && <span className={change < 0 ? 'hmarket-down' : 'hmarket-up'}>{percent}</span>}</div>
    <dl className="hmarket-metrics">{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{price.format(value)}</dd></div>)}{strength != null && <div><dt>RSI 14</dt><dd>{strength.toFixed(1)}</dd></div>}</dl>
  </div>;
}

// Índice automático de una tokenización (hashcod-market-tokenization.php): etapas de la solicitud y nivel actual.
const TOK_STEPS = [['pending', 'Enviada', 100], ['in_progress', 'En proceso', 130], ['awaiting_payment', 'Esperando pago', 165], ['completed', 'Completada', 200]];
function TokenizationProgress({ progress }) {
  if (!progress) return null;
  const reached = Math.max(0, TOK_STEPS.findIndex(([id]) => id === (progress.stage || progress.status)));
  const at = progress.status === 'delayed' ? -1 : reached;
  return <section className="hm-tok" aria-label="Progreso de la tokenización">
    <div className="hm-tok-head"><strong>Índice de tu tokenización</strong><span data-state={progress.status}>{progress.label}{progress.constancia ? ' · constancia PSOT' : ''}</span></div>
    <ol className="hm-tok-steps">{TOK_STEPS.map(([id, label, level], i) => <li key={id} data-done={i <= reached || undefined} data-current={i === at || undefined}><span aria-hidden="true" /><strong>{label}</strong><small>{level}</small></li>)}
      <li data-done={progress.constancia || undefined}><span aria-hidden="true" /><strong>Constancia</strong><small>+10</small></li></ol>
    <p>El índice sube con cada etapa real de la solicitud{progress.status === 'delayed' ? ' y baja mientras está retrasada' : ''}. Es un índice de progreso, no un precio negociable.</p>
  </section>;
}

export default function MarketWindow() {
  const title = useId();
  const reduced = useReducedMotion();
  const [catalog, setCatalog] = useState(null);
  const [selection, setSelection] = useState('');
  const [interval, setInterval] = useState('1d');
  const [mode, setMode] = useState('candles');
  const [indicators, setIndicators] = useState(false);
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState('');
  const [revision, setRevision] = useState(0);
  const [listError, setListError] = useState('');
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState('');

  const selected = catalog?.find(row => row.symbol === selection) ?? catalog?.[0];
  const symbol = selected?.symbol;
  const shown = detail?.instrument?.symbol === symbol && detail?.interval === interval ? detail : null;
  const candles = shown?.candles ?? [];
  const digits = selected?.kind === 'forex' ? 5 : (candles.at(-1)?.close < 1 ? 6 : 2);
  const needle = filter.trim().toLocaleLowerCase();
  const filtered = catalog?.filter(row => (!kind || row.kind === kind) && `${row.symbol} ${row.name}`.toLocaleLowerCase().includes(needle));

  useEffect(() => {
    const abort = new AbortController();
    setListError('');
    getMarket('', abort.signal).then(data => setCatalog(data.instruments)).catch(error => { if (!abort.signal.aborted) setListError(error.message); });
    return () => abort.abort();
  }, [revision]);

  useEffect(() => {
    if (!symbol) return;
    const abort = new AbortController();
    setDetailError('');
    let timer;
    async function load() {
      try {
        const data = await getMarket(`?${new URLSearchParams({ symbol, interval })}`, abort.signal);
        if (!abort.signal.aborted) { setDetail(data); setDetailError(''); }
      } catch (error) { if (!abort.signal.aborted) setDetailError(error.message); }
      if (!abort.signal.aborted && ['runner','assets','tokenization'].includes(selected?.recipeMode)) timer = setTimeout(load, selected?.recipeMode === 'tokenization' ? 60000 : selected?.recipeMode === 'assets' ? 5000 : 1000);
    }
    load();
    return () => { clearTimeout(timer); abort.abort(); };
  }, [symbol, interval, revision, selected?.recipeMode]);

  useEffect(() => { if (['runner','assets'].includes(selected?.recipeMode)) setInterval('1s'); else if (selected?.recipeMode === 'tokenization') setInterval('1h'); }, [symbol, selected?.recipeMode]);

  function resetView(value) {
    setSelection(value);
    setDetailError('');
    const mode = catalog?.find(row => row.symbol === value)?.recipeMode;
    setInterval(['runner','assets'].includes(mode) ? '1s' : mode === 'tokenization' ? '1h' : '1d');
  }

  return <motion.section initial={reduced ? false : {opacity:0,y:5}} animate={{opacity:1,y:0}} transition={{duration:0.2}} className="hmarket" aria-labelledby={title}>
    <header className="hmarket-header">
      <div className="hmarket-brand"><img src="/favicon.svg" width="36" height="36" alt="Hashcod Codespace" /><div><span className="hm-account-eyebrow">HASHCOD / MARKET</span><h2 id={title}>Mercado</h2><p>Acciones, índices, divisas y cripto</p></div></div>
      <div className="hm-market-actions"><MarketAssetConsent/><button className="hmarket-control" type="button" onClick={() => setRevision(value => value + 1)}><RefreshCw size={15}/> Actualizar</button></div>
    </header>
    {listError && <p className="hmarket-state" role="alert">{listError}</p>}
    {!catalog && !listError && <p className="hmarket-state" role="status">Cargando instrumentos…</p>}
    {catalog?.length === 0 && <div className="hm-account-empty"><Layers size={32} strokeWidth={1.3}/><strong>Mercado sin instrumentos</strong><span>Los instrumentos publicados aparecerán aquí.</span></div>}
    {catalog?.length > 0 && <div className="hmarket-grid">
      <div className="hmarket-main">
        <div className="hmarket-instrument">
          <div className="hm-instrument-identity"><IndexLogo instrument={selected} size={48}/><div><strong>{selected.symbol}</strong><span>{selected.name}</span></div></div>
          <span className="hmarket-source" title={selected.provider}>{selected.synthetic ? 'Sintético · demo' : (selected.provider || 'Histórico importado')}</span>
        </div>
        <select className="hmarket-mobile-select hmarket-control" aria-label="Seleccionar instrumento" value={symbol} onChange={event => resetView(event.target.value)}>
          {catalog.map(row => <option value={row.symbol} key={row.symbol}>{row.symbol} · {row.name}</option>)}
        </select>
        {selected.synthetic && <p role="note" className="hmarket-state" style={{padding:'8px 0',fontSize:12}}>Índice sintético de demostración · precios generados por algoritmo. No son cotizaciones reales ni están destinados a operar con dinero real.</p>}
        <div className="hmarket-tools">
          <ToggleGroup.Root type="single" className="hmarket-periods" value={interval} aria-label="Intervalo de vela" onValueChange={id => { if(id) { setDetailError(''); setInterval(id); } }}>{Object.entries(INTERVALS).filter(([id]) => (!selected.synthetic || id === '1s') && (selected.recipeMode !== 'tokenization' || id !== '1s')).map(([id,label]) => <ToggleGroup.Item key={id} value={id} className="hmarket-control">{label}</ToggleGroup.Item>)}</ToggleGroup.Root>
          <ToggleGroup.Root type="single" className="hm-chart-toggle" value={mode} aria-label="Tipo de gráfico" onValueChange={value => { if(value) setMode(value); }}><ToggleGroup.Item value="candles" className="hmarket-control" aria-label="Velas OHLC" title="Velas OHLC"><ChartCandlestick size={17}/></ToggleGroup.Item><ToggleGroup.Item value="line" className="hmarket-control" aria-label="Línea de cierre" title="Línea de cierre"><ChartLine size={17}/></ToggleGroup.Item></ToggleGroup.Root>
          <button className="hmarket-control" type="button" aria-pressed={indicators} onClick={() => setIndicators(value => !value)}><Activity size={15}/> Indicadores</button>
        </div>
        {selected.recipeMode==='tokenization' && <TokenizationProgress progress={shown?.instrument?.tokenization || selected.tokenization} />}
        {selected.recipeMode==='assets' && <p className="hmarket-state hm-market-note">Índice de activos digitales · puntos, no precio negociable. {shown?.assetIndex?.status==='suspended'?'Suspendido: activo sin autorización vigente.':shown?.assetIndex?.status==='observed'?'Valoración basada en observaciones registradas.':'Sin valoración observable todavía.'}</p>}
        <PriceSummary candles={candles} digits={digits} indicators={indicators} />
        <div className="hmarket-stage" aria-busy={!shown && !detailError}>
          {detailError ? <p className="hmarket-state" role="alert">{detailError}</p>
            : !shown ? <div className="hm-account-empty" role="status"><LoaderCircle size={24} className="hm-market-spin"/><span>Cargando gráfico…</span></div>
              : candles.length ? <MarketChart candles={candles} digits={digits} mode={mode} indicators={indicators} interval={interval} symbol={symbol} />
                : <p className="hmarket-state">{shown.runner ? (shown.runner.state === 'running' ? (selected.synthetic ? 'Algoritmo activo. Generando las primeras velas sintéticas…' : 'Algoritmo activo. Esperando operaciones reales del proveedor.') : 'Algoritmo: ' + (shown.runner.error || shown.runner.state)) : (selected.recipeMode==='assets'?'Esperando observaciones económicas válidas de todos los activos.':`Este instrumento no tiene velas para ${INTERVALS[interval]}.`)}{shown.availableIntervals?.length > 0 && <> Disponibles: {shown.availableIntervals.map(id => INTERVALS[id] ?? id).join(', ')}.</>}</p>}
        </div>
        {candles.length > 0 && <footer className="hmarket-note"><span>{selected.synthetic ? 'Precios sintéticos · demostración' : selected.recipeMode==='tokenization' ? 'Progreso de la tokenización' : selected.recipeMode==='assets' ? 'Observaciones económicas registradas' : shown.runner ? 'Datos recibidos del proveedor' : 'Histórico importado'} · {timeLabel(shown.asOf ?? candles.at(-1).time)} UTC</span><a href="https://www.tradingview.com/" target="_blank" rel="noreferrer noopener">TradingView Lightweight Charts™ · © 2025 TradingView, Inc.</a></footer>}
        {shown?.assetIndex && <section className="hm-index-composition"><h3>Composición del índice</h3>{shown.assetIndex.composition.map(a=><div key={a.id}><span>{a.name}</span><strong>{(a.weight/100).toFixed(2)}%</strong></div>)}</section>}
      </div>
      <aside className="hmarket-list" aria-label="Instrumentos">
        <div className="hmarket-list-tools"><div className="hm-watchlist-title"><Layers size={15}/> Instrumentos <span>{catalog.length}</span></div>
          <div className="hm-account-search"><Search size={15}/><input type="search" className="hmarket-control" value={filter} onChange={event => setFilter(event.target.value)} placeholder="Buscar símbolo o nombre" aria-label="Buscar instrumentos" /></div>
          <select className="hmarket-control" value={kind} onChange={event => setKind(event.target.value)} aria-label="Filtrar por categoría"><option value="">Todos los instrumentos</option>{Object.entries(TYPES).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select>
        </div>
        <ul>{filtered.map(row => <li key={row.symbol}><button type="button" onClick={() => resetView(row.symbol)} aria-pressed={row.symbol === symbol}><span className="hm-watch-identity"><IndexLogo instrument={row} size={32}/><span className="hm-watch-copy"><strong>{row.symbol}</strong><small>{row.name}</small></span></span><span className="hmarket-kind">{row.synthetic ? 'Demo' : (TYPES[row.kind] ?? row.kind)}</span></button></li>)}</ul>
        {filtered.length === 0 && <p className="hmarket-state">No encontramos instrumentos con ese filtro.</p>}
        <div className="hmarket-list-brand"><img src="/favicon.svg" width="25" height="25" alt="" /><span>Hashcod Codespace</span></div>
      </aside>
    </div>}
  </motion.section>;
}
