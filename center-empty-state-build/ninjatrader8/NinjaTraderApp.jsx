import React, { useCallback, useMemo, useRef, useState } from 'react';
import { MotionConfig, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDownToLine,
  Calculator,
  ChevronsDownUp,
  ChevronsUpDown,
  Code2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Terminal,
} from 'lucide-react';
import {
  AnimatedCodeAccordion,
  AnimatedSegmentedControl,
  AnimatedValue,
  CopyButton,
} from './AnimateUi.jsx';
import { RepoCard } from './RepoCard.jsx';

const DEFAULT_FORM = {
  mode: 'risk',
  balance: '50000',
  risk: '0.50',
  qty: '1',
  stop: '20',
  point: '2',
  rr: '2',
  maxOrder: '5',
  maxLoss: '500',
  price: '21000',
  maxPos: '10',
  symbol: 'ES=F',
};

const QUICK_SYMBOLS = ['ES=F', 'NQ=F', 'BTC/USDT'];

function formatMoney(value) {
  return (
    '$' +
    (Math.round(value * 100) / 100).toLocaleString('en-US', {
      maximumFractionDigits: 2,
    })
  );
}

function formatNumber(value) {
  return Number(value).toLocaleString('en-US', { maximumFractionDigits: 4 });
}

export function NinjaTraderApp({ initialScripts, initialBars, cspNonce = '' }) {
  const reduced = useReducedMotion();
  const [form, setForm] = useState(DEFAULT_FORM);
  const [scriptFilter, setScriptFilter] = useState('all');
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteStatus, setQuoteStatus] = useState(
    'ES=F usa Yahoo Finance. BTC/USDT usa el ticker público de Binance.'
  );
  const [quoteTone, setQuoteTone] = useState('muted'); // muted | ok | error
  const [barQuery, setBarQuery] = useState('');
  const [openBars, setOpenBars] = useState([]);
  const barsSectionRef = useRef(null);

  const updateField = useCallback((name, value) => {
    setForm((prev) => ({ ...prev, [name]: value }));
  }, []);

  const resetExample = useCallback(() => {
    setForm(DEFAULT_FORM);
    setQuoteStatus('Ejemplo del manual restaurado ($50,000 · riesgo 0.50% · stop 20 pts).');
    setQuoteTone('muted');
  }, []);

  const projection = useMemo(() => {
    if (typeof window.rccSize !== 'function') {
      return {
        blocked: true,
        reason: 'El motor de cálculo no está disponible.',
        contracts: 0,
        riskMoney: 0,
        rewardMoney: 0,
        stopPointsUsed: 0,
        notes: [],
      };
    }
    return window.rccSize({
      mode: form.mode,
      qty: form.qty,
      balance: form.balance,
      riskPct: form.risk,
      stopPoints: form.stop,
      pointValue: form.point,
      rr: form.rr,
      target: true,
      limits: true,
      maxPerOrder: form.maxOrder,
      maxPosition: form.maxPos,
      openQty: 0,
      capStop: true,
      maxLoss: form.maxLoss,
      minStop: 0,
      dayPnl: 0,
    });
  }, [form]);

  const fetchQuote = useCallback(
    async (symbolOverride) => {
      const symbol = (symbolOverride ?? form.symbol).trim();
      if (!symbol || quoteLoading) return;
      if (symbolOverride !== undefined) {
        setForm((prev) => ({ ...prev, symbol }));
      }
      setQuoteLoading(true);
      setQuoteTone('muted');
      setQuoteStatus('Buscando precio…');
      try {
        const response = await fetch(
          '/ninjatrader8/quote?symbol=' + encodeURIComponent(symbol),
          { headers: { Accept: 'application/json' } }
        );
        const data = await response.json();
        if (!data || !data.ok) {
          throw new Error((data && data.error) || 'Sin precio disponible');
        }
        setForm((prev) => ({ ...prev, price: String(data.price), symbol: data.symbol || symbol }));
        setQuoteStatus(`${data.symbol} · ${data.source}`);
        setQuoteTone('ok');
      } catch (error) {
        setQuoteStatus(error?.message || 'No se pudo leer el precio');
        setQuoteTone('error');
      } finally {
        setQuoteLoading(false);
      }
    },
    [form.symbol, quoteLoading]
  );

  const filteredScripts = useMemo(() => {
    if (scriptFilter === 'main') return initialScripts.filter((s) => s.featured);
    if (scriptFilter === 'chart') return initialScripts.filter((s) => !s.featured);
    return initialScripts;
  }, [initialScripts, scriptFilter]);

  const filteredBars = useMemo(() => {
    const q = barQuery.trim().toLowerCase();
    if (!q) return initialBars;
    return initialBars.filter(
      (bar) =>
        bar.title.toLowerCase().includes(q) ||
        bar.about.toLowerCase().includes(q) ||
        String(bar.n) === q
    );
  }, [barQuery, initialBars]);

  const allBarsOpen =
    filteredBars.length > 0 &&
    filteredBars.every((bar) => openBars.includes(`bar-${bar.n}`));

  const toggleAllBars = useCallback(() => {
    if (allBarsOpen) {
      setOpenBars([]);
    } else {
      setOpenBars(filteredBars.map((bar) => `bar-${bar.n}`));
    }
  }, [allBarsOpen, filteredBars]);

  const jumpToBars = useCallback(() => {
    setOpenBars((prev) => (prev.length > 0 ? prev : ['bar-1']));
    barsSectionRef.current?.scrollIntoView({
      behavior: reduced ? 'auto' : 'smooth',
      block: 'start',
    });
  }, [reduced]);

  const priceNum = Number(form.price);
  const stopNum = Number(form.stop);
  const rrNum = Number(form.rr);
  const showLevels = !projection.blocked && Number.isFinite(priceNum) && priceNum > 0;
  const entryLevel = showLevels ? formatNumber(priceNum) : '—';
  const stopLevel = showLevels ? formatNumber(priceNum - projection.stopPointsUsed) : '—';
  const targetLevel = showLevels
    ? formatNumber(priceNum + (Number.isFinite(stopNum) ? stopNum : 0) * (Number.isFinite(rrNum) ? rrNum : 0))
    : '—';

  const projectionSummary = projection.blocked
    ? projection.reason
    : `Arriesgas ${formatMoney(projection.riskMoney)} · ganas ${formatMoney(projection.rewardMoney)} si llega el objetivo · ${projection.stopPointsUsed} puntos de stop${
        projection.notes.length ? '. ' + projection.notes.join(' ') : ''
      }`;

  return (
    <MotionConfig reducedMotion="user" nonce={cspNonce || undefined}>
      <div className="nt8-shell">
        {/* Top bar */}
        <div className="nt8-topbar">
          <div className="nt8-crumb">
            <span className="nt8-crumb-dot" aria-hidden="true" />
            <span className="nt8-crumb-host">hashcodcodespace.dev</span>
            <span className="nt8-crumb-sep" aria-hidden="true">/</span>
            <span className="nt8-crumb-route">ninjatrader8</span>
          </div>
          <span className="nt8-status-pill">
            <Terminal size={12} strokeWidth={2} aria-hidden="true" />
            NinjaScript C# · Solo lectura web
          </span>
        </div>

        {/* Hero */}
        <header className="nt8-card nt8-hero">
          <div className="nt8-hero-top">
            <div className="nt8-hero-brand">
              <div className="nt8-mark" aria-hidden="true">
                {/* Icon from Material Icon Theme by Material Extensions - https://github.com/material-extensions/vscode-material-icon-theme/blob/main/LICENSE */}
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="38"
                  height="38"
                  viewBox="0 0 300 300"
                  aria-hidden="true"
                >
                  <path
                    fill="currentColor"
                    d="m196.19 75.562l-51.846 51.561l30.766 30.766l21.08-21.08l59.252 59.537l30.481-30.766zm-61.246 60.961l-30.481-30.481l-78.053 78.053l-11.964 11.964l30.766 30.766l11.964-12.249l39.596-39.312l7.691-7.691l30.481 30.48l28.772 28.773l30.766-30.766l-28.772-28.772z"
                  />
                </svg>
              </div>
              <div>
                <p className="nt8-kicker">NinjaTrader 8 · Risk Management</p>
                <h1 className="nt8-h1">Scriptscode&gt;</h1>
              </div>
            </div>

            <div className="nt8-hero-actions">
              <CopyButton
                id="copy-file"
                fetchUrl="/ninjatrader8/RiskControlCash.cs"
                label="Copiar para NinjaTrader"
                copiedLabel="Copiado al portapapeles"
                variant="primary"
                size="md"
              />
              <motion.a
                href="/ninjatrader8/RiskControlCash.cs"
                download="RiskControlCash.cs"
                whileTap={reduced ? undefined : { scale: 0.97 }}
                className="nt8-btn nt8-btn--outline nt8-btn--md"
              >
                <ArrowDownToLine size={15} strokeWidth={1.85} aria-hidden="true" />
                <span>Descargar RiskControlCash.cs</span>
              </motion.a>
            </div>
          </div>

          <p className="nt8-lead">
            Entras tú. El indicador calcula los contratos, coloca el stop y el objetivo, y vigila el
            límite del día. Cada archivo de abajo está listo para compilar dentro de NinjaTrader 8.
          </p>

          <ol className="nt8-steps">
            <li className="nt8-step">
              <span className="nt8-step-num">01 · INSTALAR</span>
              <p>
                Copia el archivo en{' '}
                <code>Documentos\NinjaTrader 8\bin\Custom\Indicators\</code>
              </p>
            </li>
            <li className="nt8-step">
              <span className="nt8-step-num">02 · COMPILAR</span>
              <p>
                En el NinjaScript Editor pulsa <strong>Compile (F5)</strong> para generar el
                indicador.
              </p>
            </li>
            <li className="nt8-step">
              <span className="nt8-step-num">03 · SIMULACIÓN</span>
              <p>
                En el gráfico abre <strong>Indicators → Risk Control Cash</strong> y valida primero
                en cuenta simulada.
              </p>
            </li>
          </ol>
        </header>

        {/* Scripts RepoCard Grid */}
        <section className="nt8-section" aria-labelledby="nt8-scripts-heading">
          <div className="nt8-section-head">
            <div>
              <p className="nt8-eyebrow">
                <Sparkles size={12} strokeWidth={2} aria-hidden="true" />
                Scripts NinjaScript · RepoCard
              </p>
              <h2 id="nt8-scripts-heading" className="nt8-h2">
                Indicadores listos para el gráfico
              </h2>
              <p className="nt8-section-sub">
                Se guardan en la misma carpeta <code>Indicators</code> y se compilan con el mismo
                F5. Los indicadores auxiliares solo dibujan y no envían órdenes.
              </p>
            </div>

            <AnimatedSegmentedControl
              layoutId="nt8-script-filter"
              ariaLabel="Filtrar scripts por tipo"
              value={scriptFilter}
              onChange={setScriptFilter}
              options={[
                { value: 'all', label: 'Todos', count: initialScripts.length },
                {
                  value: 'main',
                  label: 'Principal',
                  count: initialScripts.filter((s) => s.featured).length,
                },
                {
                  value: 'chart',
                  label: 'Gráfico',
                  count: initialScripts.filter((s) => !s.featured).length,
                },
              ]}
            />
          </div>

          <div className="nt8-repo-grid scripts">
            {filteredScripts.map((script) => (
              <RepoCard
                key={script.file}
                owner="ninjatrader8"
                repo={script.file}
                title={script.name}
                description={script.about}
                href={`/ninjatrader8/${encodeURIComponent(script.file)}`}
                downloadName={script.file}
                variant={script.featured ? 'default' : 'outline'}
                badge={script.featured ? 'Panel principal' : 'Solo gráfico'}
                lines={script.lines}
                sizeLabel={script.sizeLabel}
                metaTag={script.featured ? `${initialBars.length} barras` : 'Sin órdenes'}
                featured={script.featured}
                initialCode={script.code || ''}
                onJumpToBars={script.featured ? jumpToBars : undefined}
              />
            ))}
          </div>
        </section>

        {/* Risk Calculator */}
        <section className="nt8-card nt8-calc-section" aria-labelledby="nt8-calc-heading">
          <div className="nt8-section-head nt8-section-head--compact">
            <div>
              <p className="nt8-eyebrow">
                <Calculator size={12} strokeWidth={2} aria-hidden="true" />
                Simulador del manual
              </p>
              <h2 id="nt8-calc-heading" className="nt8-h2">
                Proyección de contratos y riesgo
              </h2>
            </div>
            <button
              type="button"
              onClick={resetExample}
              className="nt8-btn nt8-btn--ghost nt8-btn--sm"
            >
              <RotateCcw size={13} strokeWidth={1.9} aria-hidden="true" />
              <span>Restaurar ejemplo</span>
            </button>
          </div>

          <form
            id="calc"
            className="nt8-calc-grid"
            onSubmit={(event) => event.preventDefault()}
          >
            <div className="nt8-calc-inputs">
              <div className="nt8-mode-bar mode">
                <AnimatedSegmentedControl
                  layoutId="nt8-calc-mode"
                  ariaLabel="Modo de cálculo de tamaño"
                  value={form.mode}
                  onChange={(val) => updateField('mode', val)}
                  buttonDataAttr="data-mode"
                  options={[
                    { value: 'risk', label: 'Riesgo por porcentaje' },
                    { value: 'fixed', label: 'Cantidad fija' },
                  ]}
                />
              </div>

              <div className="nt8-fields fields">
                <label className="nt8-field">
                  <span>Saldo ($)</span>
                  <input
                    name="balance"
                    inputMode="decimal"
                    value={form.balance}
                    onChange={(e) => updateField('balance', e.target.value)}
                  />
                </label>
                <label className="nt8-field">
                  <span>Riesgo (%)</span>
                  <input
                    name="risk"
                    inputMode="decimal"
                    value={form.risk}
                    onChange={(e) => updateField('risk', e.target.value)}
                  />
                </label>
                <label className="nt8-field">
                  <span>Cantidad fija</span>
                  <input
                    name="qty"
                    inputMode="numeric"
                    value={form.qty}
                    onChange={(e) => updateField('qty', e.target.value)}
                  />
                </label>
                <label className="nt8-field">
                  <span>Stop (puntos)</span>
                  <input
                    name="stop"
                    inputMode="numeric"
                    value={form.stop}
                    onChange={(e) => updateField('stop', e.target.value)}
                  />
                </label>
                <label className="nt8-field">
                  <span>Valor del punto ($)</span>
                  <input
                    name="point"
                    inputMode="decimal"
                    value={form.point}
                    onChange={(e) => updateField('point', e.target.value)}
                  />
                </label>
                <label className="nt8-field">
                  <span>Objetivo R:R</span>
                  <input
                    name="rr"
                    inputMode="decimal"
                    value={form.rr}
                    onChange={(e) => updateField('rr', e.target.value)}
                  />
                </label>
                <label className="nt8-field">
                  <span>Máximo por orden</span>
                  <input
                    name="maxOrder"
                    inputMode="numeric"
                    value={form.maxOrder}
                    onChange={(e) => updateField('maxOrder', e.target.value)}
                  />
                </label>
                <label className="nt8-field">
                  <span>Pérdida máxima ($)</span>
                  <input
                    name="maxLoss"
                    inputMode="decimal"
                    value={form.maxLoss}
                    onChange={(e) => updateField('maxLoss', e.target.value)}
                  />
                </label>
                <label className="nt8-field">
                  <span>Precio de ejemplo</span>
                  <input
                    name="price"
                    inputMode="decimal"
                    value={form.price}
                    onChange={(e) => updateField('price', e.target.value)}
                  />
                </label>
                <label className="nt8-field">
                  <span>Máximo en posición</span>
                  <input
                    name="maxPos"
                    inputMode="numeric"
                    value={form.maxPos}
                    onChange={(e) => updateField('maxPos', e.target.value)}
                  />
                </label>
              </div>

              <div className="nt8-quote-box">
                <div className="nt8-quote-row quote-row">
                  <label className="nt8-field">
                    <span>Consultar símbolo en vivo</span>
                    <input
                      name="symbol"
                      value={form.symbol}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(e) => updateField('symbol', e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          fetchQuote();
                        }
                      }}
                    />
                  </label>
                  <motion.button
                    type="button"
                    id="quote"
                    disabled={quoteLoading}
                    onClick={() => fetchQuote()}
                    whileTap={reduced ? undefined : { scale: 0.97 }}
                    className="nt8-btn nt8-btn--primary nt8-btn--md nt8-quote-btn"
                  >
                    <RefreshCw
                      size={14}
                      strokeWidth={2}
                      className={quoteLoading ? 'nt8-spin' : ''}
                      aria-hidden="true"
                    />
                    <span>{quoteLoading ? 'Buscando…' : 'Ver precio'}</span>
                  </motion.button>
                </div>

                <div className="nt8-quote-meta">
                  <div className="nt8-symbol-chips" aria-label="Símbolos rápidos">
                    {QUICK_SYMBOLS.map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        className={`nt8-chip ${form.symbol.toUpperCase() === sym ? 'is-active' : ''}`}
                        onClick={() => fetchQuote(sym)}
                        disabled={quoteLoading}
                      >
                        {sym}
                      </button>
                    ))}
                  </div>
                  <p
                    id="quote-status"
                    aria-live="polite"
                    className={`nt8-quote-status nt8-quote-status--${quoteTone}`}
                  >
                    {quoteStatus}
                  </p>
                </div>
              </div>
            </div>

            <aside className="nt8-result-panel result" aria-live="polite">
              <div className="nt8-result-header">
                <span className="nt8-eyebrow">Resultado calculado</span>
                <span className={`nt8-pill-state ${projection.blocked ? 'is-blocked' : 'is-ready'}`}>
                  {projection.blocked ? 'Bloqueado' : 'Operable'}
                </span>
              </div>

              <div className="nt8-figure-wrap">
                {projection.blocked ? (
                  <p className="nt8-figure nt8-figure--blocked" id="projection">
                    <AlertTriangle size={22} strokeWidth={2} aria-hidden="true" />
                    <span>Sin cantidad operable</span>
                  </p>
                ) : (
                  <p className="nt8-figure" id="projection">
                    <AnimatedValue value={`${projection.contracts} contratos`} />
                  </p>
                )}
              </div>

              <p id="notes" className={`nt8-notes ${projection.blocked ? 'is-error' : ''}`}>
                {projectionSummary}
              </p>

              {!projection.blocked && (
                <div className="nt8-kpi-row">
                  <div className="nt8-kpi">
                    <span>Riesgo estimado</span>
                    <strong className="nt8-kpi-risk">
                      <AnimatedValue value={formatMoney(projection.riskMoney)} />
                    </strong>
                  </div>
                  <div className="nt8-kpi">
                    <span>Objetivo potencial</span>
                    <strong className="nt8-kpi-reward">
                      <AnimatedValue value={formatMoney(projection.rewardMoney)} />
                    </strong>
                  </div>
                </div>
              )}

              <div className="nt8-prices prices" id="prices" hidden={!showLevels}>
                <div className="nt8-price-cell">
                  <span>Entrada</span>
                  <b data-entry="">{entryLevel}</b>
                </div>
                <div className="nt8-price-cell nt8-price-cell--stop">
                  <span>Stop</span>
                  <b data-stop="">{stopLevel}</b>
                </div>
                <div className="nt8-price-cell nt8-price-cell--target">
                  <span>Objetivo</span>
                  <b data-target="">{targetLevel}</b>
                </div>
              </div>

              <p className="nt8-manual-hint">
                Ejemplo del manual: saldo $50,000, riesgo 0,50 %, stop de 20 puntos y el punto vale
                $2. El tope por orden deja la cantidad en 5.
              </p>
            </aside>
          </form>
        </section>

        {/* 9 Code Bars with Animate UI Accordion */}
        <section
          ref={barsSectionRef}
          className="nt8-card nt8-bars-section"
          aria-labelledby="nt8-bars-heading"
        >
          <div className="nt8-section-head nt8-section-head--compact">
            <div>
              <p className="nt8-eyebrow">
                <Code2 size={12} strokeWidth={2} aria-hidden="true" />
                Animate UI Accordion · RiskControlCash.cs
              </p>
              <h2 id="nt8-bars-heading" className="nt8-h2">
                Estructura del indicador ({initialBars.length} barras)
              </h2>
            </div>

            <div className="nt8-bars-controls">
              <label className="nt8-search-box">
                <Search size={14} strokeWidth={1.9} aria-hidden="true" />
                <input
                  type="search"
                  placeholder="Filtrar barra…"
                  aria-label="Filtrar barras de código"
                  value={barQuery}
                  onChange={(e) => setBarQuery(e.target.value)}
                />
              </label>
              <button
                type="button"
                onClick={toggleAllBars}
                className="nt8-btn nt8-btn--outline nt8-btn--sm"
              >
                {allBarsOpen ? (
                  <ChevronsDownUp size={14} strokeWidth={1.9} aria-hidden="true" />
                ) : (
                  <ChevronsUpDown size={14} strokeWidth={1.9} aria-hidden="true" />
                )}
                <span>{allBarsOpen ? 'Contraer' : 'Expandir todo'}</span>
              </button>
            </div>
          </div>

          {filteredBars.length === 0 ? (
            <div className="nt8-empty">
              <p>No hay barras que coincidan con “{barQuery}”.</p>
              <button
                type="button"
                className="nt8-btn nt8-btn--outline nt8-btn--sm"
                onClick={() => setBarQuery('')}
              >
                Limpiar filtro
              </button>
            </div>
          ) : (
            <AnimatedCodeAccordion
              items={filteredBars}
              openValues={openBars}
              onValueChange={setOpenBars}
            />
          )}
        </section>

        {/* Risk Notice */}
        <section className="nt8-notice" aria-label="Aviso de riesgo">
          <ShieldAlert size={18} strokeWidth={1.85} className="nt8-notice-icon" aria-hidden="true" />
          <p>
            Operar futuros, forex o cripto puede hacerte perder más que el margen. Risk Control Cash
            no dice cuándo entrar y no garantiza una pérdida máxima: un hueco de precio puede
            saltarse el stop. Prueba en simulación. Las órdenes salen solo dentro de tu NinjaTrader,
            no desde esta página.
          </p>
        </section>

        {/* Footer */}
        <footer className="nt8-footer">
          <p>
            Precio de referencia:{' '}
            <a href="https://github.com/ranaroussi/yfinance" target="_blank" rel="noopener noreferrer">
              yfinance
            </a>{' '}
            (Apache-2.0) y{' '}
            <a href="https://github.com/ccxt/ccxt" target="_blank" rel="noopener noreferrer">
              CCXT
            </a>{' '}
            (MIT), solo lectura de tickers públicos. Componentes interactivos construidos con Radix
            UI, Motion (Animate UI) y tarjetas estilo RepoCard.
          </p>
        </footer>
      </div>
    </MotionConfig>
  );
}
