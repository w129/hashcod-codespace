import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDownToLine,
  Calculator,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Code2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import {
  AnimatedCodeAccordion,
  AnimatedSegmentedControl,
  AnimatedValue,
} from './AnimateUi.tsx';
import { ManualDialog, ManualIcon } from './ManualDialog.tsx';
import { ProfilePicker } from './ProfilePicker.tsx';
import {
  getQuickCandleCountdown,
  MarketClockIcon,
  MarketHoursDialog,
} from './MarketHoursDialog.tsx';
import { PlatformLogos } from './PlatformLogos.tsx';
import { PullCord } from './PullCord.tsx';
import { RepoCard } from './RepoCard.tsx';
import {
  PadlockIcon,
  PROPGUARD_WHATSAPP_URL,
  V2_WHATSAPP_URL,
  SHADOW_WHATSAPP_URL,
  UnlockDialog,
  WhatsAppIcon,
} from './UnlockDialog.tsx';

const PAGE_SIZE = 12;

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

const FEATURED_FILES = ['TraderAssistant.cs', 'PropGuardShield.cs', 'TraderAssistantV2.cs'];

export function NinjaTraderApp({
  initialScripts,
  initialCategories = [],
  initialBars,
  initialPropGuardBars = [],
  initialV2Bars = [],
  initialShadowUnlocked = false,
  initialBarsCount = 9,
  initialPropGuardBarsCount = 9,
  initialV2BarsCount = 9,
  initialTheme = 'light',
  whatsappUrl = '',
  propGuardWhatsappUrl = '',
  v2WhatsappUrl = '',
  cspNonce = '',
  initialProfiles = [],
}) {
  const reduced = useReducedMotion();
  const resolvedWhatsappUrl = whatsappUrl || SHADOW_WHATSAPP_URL;
  const resolvedPropGuardWhatsappUrl = propGuardWhatsappUrl || PROPGUARD_WHATSAPP_URL;
  const resolvedV2WhatsappUrl = v2WhatsappUrl || V2_WHATSAPP_URL;
  const [theme, setTheme] = useState(initialTheme === 'dark' ? 'dark' : 'light');
  const [cordLength, setCordLength] = useState(() =>
    typeof window !== 'undefined' && window.innerWidth <= 640 ? 74 : 136
  );
  const [form, setForm] = useState(DEFAULT_FORM);
  const [scriptCategory, setScriptCategory] = useState('all');
  const [scriptQuery, setScriptQuery] = useState('');
  const [scriptPage, setScriptPage] = useState(1);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteStatus, setQuoteStatus] = useState(
    'ES=F usa Yahoo Finance. BTC/USDT usa el ticker público de Binance.'
  );
  const [quoteTone, setQuoteTone] = useState('muted'); // muted | ok | error
  const [barQuery, setBarQuery] = useState('');
  const [openBars, setOpenBars] = useState([]);
  const [manualOpen, setManualOpen] = useState(false);
  const [marketsOpen, setMarketsOpen] = useState(false);
  const [candleTf, setCandleTf] = useState(() => {
    try {
      const saved = typeof window !== 'undefined' ? window.localStorage.getItem('nt8-candle-tf') : null;
      return saved || '5m';
    } catch {
      return '5m';
    }
  });
  const [quickNow, setQuickNow] = useState(() => new Date());
  const [shadowUnlocked, setShadowUnlocked] = useState(Boolean(initialShadowUnlocked));
  const [bars, setBars] = useState(Array.isArray(initialBars) ? initialBars : []);
  const [propGuardBars, setPropGuardBars] = useState(
    Array.isArray(initialPropGuardBars) ? initialPropGuardBars : []
  );
  const [v2Bars, setV2Bars] = useState(Array.isArray(initialV2Bars) ? initialV2Bars : []);
  const [activeBarsScript, setActiveBarsScript] = useState('TraderAssistant.cs');
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockTargetRepo, setUnlockTargetRepo] = useState('TraderAssistant.cs');
  const [pendingAction, setPendingAction] = useState(null);
  const [lockBusy, setLockBusy] = useState(false);
  const barsSectionRef = useRef(null);
  const scriptsSectionRef = useRef(null);
  const barsCount = bars.length || initialBarsCount || 9;
  const propGuardBarsCount = propGuardBars.length || initialPropGuardBarsCount || 9;
  const v2BarsCount = v2Bars.length || initialV2BarsCount || 9;
  const activeBars =
    activeBarsScript === 'PropGuardShield.cs'
      ? propGuardBars
      : activeBarsScript === 'TraderAssistantV2.cs'
        ? v2Bars
        : bars;
  const activeBarsCount =
    activeBarsScript === 'PropGuardShield.cs'
      ? propGuardBarsCount
      : activeBarsScript === 'TraderAssistantV2.cs'
        ? v2BarsCount
        : barsCount;

  const handleCandleTfChange = useCallback((nextTf) => {
    setCandleTf(nextTf);
    try {
      window.localStorage.setItem('nt8-candle-tf', nextTf);
    } catch (_) {
      // Ignore storage access errors.
    }
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setQuickNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const quickCandle = useMemo(
    () => getQuickCandleCountdown(quickNow, candleTf),
    [quickNow, candleTf]
  );

  useEffect(() => {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', next === 'dark' ? '#09090b' : '#ffffff');
    }
    try {
      window.localStorage.setItem('nt8-theme', next);
    } catch (_) {
      // Ignore storage access errors.
    }
  }, [theme]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(max-width: 640px)');
    const sync = () => setCordLength(mq.matches ? 74 : 136);
    sync();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', sync);
      return () => mq.removeEventListener('change', sync);
    }
    mq.addListener(sync);
    return () => mq.removeListener(sync);
  }, []);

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
    async (symbolOverride?: string) => {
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

  const categoryList = useMemo(() => {
    const base = [{ key: 'all', label: 'Todos', count: initialScripts.length }];
    if (initialCategories.length > 0) {
      return [...base, ...initialCategories];
    }
    return [
      ...base,
      { key: 'core', label: 'Panel principal', count: initialScripts.filter((s) => s.featured).length },
      { key: 'base_rcc', label: 'Base RCC', count: initialScripts.filter((s) => !s.featured).length },
    ];
  }, [initialCategories, initialScripts]);

  const filteredScripts = useMemo(() => {
    const q = scriptQuery.trim().toLowerCase();
    return initialScripts.filter((s) => {
      if (scriptCategory !== 'all' && s.category !== scriptCategory) return false;
      if (!q) return true;
      const haystack = `${s.name} ${s.file} ${s.about} ${s.categoryLabel || ''} ${(s.tags || []).join(' ')}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [initialScripts, scriptCategory, scriptQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredScripts.length / PAGE_SIZE));
  const safePage = Math.min(scriptPage, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pagedScripts = useMemo(
    () => filteredScripts.slice(pageStart, pageStart + PAGE_SIZE),
    [filteredScripts, pageStart]
  );

  const selectCategory = useCallback((key) => {
    setScriptCategory(key);
    setScriptPage(1);
  }, []);

  const changeQuery = useCallback((value) => {
    setScriptQuery(value);
    setScriptPage(1);
  }, []);

  const goToPage = useCallback(
    (next) => {
      const target = Math.max(1, Math.min(totalPages, next));
      setScriptPage(target);
      scriptsSectionRef.current?.scrollIntoView({
        behavior: reduced ? 'auto' : 'smooth',
        block: 'start',
      });
    },
    [reduced, totalPages]
  );

  const filteredBars = useMemo(() => {
    const q = barQuery.trim().toLowerCase();
    if (!q) return activeBars;
    return activeBars.filter(
      (bar) =>
        bar.title.toLowerCase().includes(q) ||
        bar.about.toLowerCase().includes(q) ||
        String(bar.n) === q
    );
  }, [activeBars, barQuery]);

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

  const switchBarsScript = useCallback((scriptFile) => {
    setActiveBarsScript(FEATURED_FILES.includes(scriptFile) ? scriptFile : 'TraderAssistant.cs');
    setOpenBars([]);
    setBarQuery('');
  }, []);

  const jumpToBars = useCallback(
    (repo) => {
      if (FEATURED_FILES.includes(repo)) {
        setActiveBarsScript(repo);
        setBarQuery('');
      }
      setOpenBars(['bar-1']);
      barsSectionRef.current?.scrollIntoView({
        behavior: reduced ? 'auto' : 'smooth',
        block: 'start',
      });
    },
    [reduced]
  );

  const requestUnlock = useCallback(
    (action = 'lock', repo = '') => {
      const target =
        FEATURED_FILES.includes(repo) ? repo : activeBarsScript;
      setUnlockTargetRepo(target);
      setPendingAction(action);
      setUnlockOpen(true);
    },
    [activeBarsScript]
  );

  const handleUnlocked = useCallback(
    (payload) => {
      setShadowUnlocked(true);
      const nextBars = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.bars)
          ? payload.bars
          : [];
      const nextPropGuardBars = Array.isArray(payload?.propGuardBars)
        ? payload.propGuardBars
        : [];
      if (nextBars.length > 0) {
        setBars(nextBars);
      }
      if (nextPropGuardBars.length > 0) {
        setPropGuardBars(nextPropGuardBars);
      }
      const nextV2Bars = Array.isArray(payload?.v2Bars) ? payload.v2Bars : [];
      if (nextV2Bars.length > 0) {
        setV2Bars(nextV2Bars);
      }
      if (FEATURED_FILES.includes(unlockTargetRepo)) {
        setActiveBarsScript(unlockTargetRepo);
      }
      setUnlockOpen(false);
      const nextAction = pendingAction;
      setPendingAction(null);
      if (nextAction === 'bars') {
        setOpenBars(['bar-1']);
        setTimeout(() => {
          barsSectionRef.current?.scrollIntoView({
            behavior: reduced ? 'auto' : 'smooth',
            block: 'start',
          });
        }, 60);
      }
    },
    [pendingAction, reduced, unlockTargetRepo]
  );

  const handleRelock = useCallback(async () => {
    if (lockBusy) return;
    setLockBusy(true);
    try {
      await fetch('/ninjatrader8/lock', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
    } catch {
      // Fall back to locking UI state even if offline.
    } finally {
      setShadowUnlocked(false);
      setBars([]);
      setPropGuardBars([]);
      setV2Bars([]);
      setOpenBars([]);
      setBarQuery('');
      setLockBusy(false);
    }
  }, [lockBusy]);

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

  const extraCount = Math.max(0, initialScripts.length - 5);

  return (
    <MotionConfig reducedMotion="user" nonce={cspNonce || undefined}>
      <div className="nt8-pull-cord-dock">
        <PullCord
          id="nt8-theme-cord"
          className="nt8-theme-cord"
          length={cordLength}
          checked={theme === 'dark'}
          onCheckedChange={(isDark) => setTheme(isDark ? 'dark' : 'light')}
          label={theme === 'dark' ? 'Modo claro' : 'Modo oscuro'}
          title={theme === 'dark' ? 'Tira para modo claro' : 'Tira para modo oscuro'}
        />
      </div>
      <div className="nt8-shell">
        {/* Top bar */}
        <div className="nt8-topbar">
          <div className="nt8-crumb">
            <span className="nt8-crumb-dot" aria-hidden="true" />
            <span className="nt8-crumb-host">hashcodcodespace.dev</span>
            <span className="nt8-crumb-sep" aria-hidden="true">/</span>
            <span className="nt8-crumb-route">ninjatrader8</span>
          </div>
          <div className="nt8-topbar-actions">
            <span className="nt8-status-pill">
              <Terminal size={12} strokeWidth={2} aria-hidden="true" />
              {initialScripts.length} scripts C# · Serde validated
            </span>
            <motion.button
              id="open-market-hours"
              type="button"
              className={`nt8-btn nt8-btn--outline nt8-btn--sm nt8-manual-trigger nt8-markets-trigger${quickCandle.imminent ? ' is-imminent' : ''}`}
              aria-haspopup="dialog"
              aria-expanded={marketsOpen}
              aria-controls="nt8-markets-dialog"
              aria-label="Ver horarios de todos los mercados y cuenta regresiva por apertura de vela"
              whileTap={reduced ? undefined : { scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 550, damping: 30 }}
              onClick={() => setMarketsOpen(true)}
            >
              <MarketClockIcon size={17} />
              <span>Mercados</span>
              <span className="nt8-topbar-candle-pill" aria-hidden="true">
                {quickCandle.tfLabel} · {quickCandle.formatted}
              </span>
            </motion.button>
            <motion.button
              id="open-manual"
              type="button"
              className="nt8-btn nt8-btn--outline nt8-btn--sm nt8-manual-trigger"
              aria-haspopup="dialog"
              aria-expanded={manualOpen}
              aria-controls="nt8-manual-dialog"
              aria-label="Abrir manual de instalación en NinjaTrader 8"
              whileTap={reduced ? undefined : { scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 550, damping: 30 }}
              onClick={() => setManualOpen(true)}
            >
              <ManualIcon size={17} />
              <span>Manual</span>
            </motion.button>
            <ProfilePicker profiles={initialProfiles} />
          </div>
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
                <p className="nt8-kicker">NinjaTrader 8 · {initialScripts.length} Scripts C#</p>
                <h1 className="nt8-h1">Scriptscode&gt;</h1>
              </div>
            </div>

            <PlatformLogos />
          </div>

          <p className="nt8-lead">
            Entras tú. <strong>Trader Assistant</strong> calcula los contratos, stop, OCO y límite
            diario, mientras <strong>PropGuardShield</strong> blinda tu Trailing Drawdown,
            psicología (Cooldown anti-revenge), consistencia y noticias; además dispones de{' '}
            <strong>{extraCount} indicadores profesionales</strong> adicionales organizados en 10
            categorías de trading y validados con Serde.
          </p>

          <ol className="nt8-steps">
            <li className="nt8-step">
              <span className="nt8-step-num">01 · INSTALAR</span>
              <p>
                Copia cualquier archivo <code>.cs</code> en{' '}
                <code>Documentos\NinjaTrader 8\bin\Custom\Indicators\</code>
              </p>
            </li>
            <li className="nt8-step">
              <span className="nt8-step-num">02 · COMPILAR</span>
              <p>
                En el NinjaScript Editor pulsa <strong>Compile (F5)</strong> para compilar todos los
                indicadores juntos.
              </p>
            </li>
            <li className="nt8-step">
              <span className="nt8-step-num">03 · SIMULACIÓN</span>
              <p>
                En el gráfico abre <strong>Indicators → Trader Assistant</strong>,{' '}
                <strong>PropGuardShield</strong> o cualquier indicador <strong>RCC</strong> en
                cuenta simulada.
              </p>
            </li>
          </ol>
        </header>

        {/* Scripts RepoCard Grid */}
        <section
          ref={scriptsSectionRef}
          className="nt8-section"
          aria-labelledby="nt8-scripts-heading"
        >
          <div className="nt8-section-head">
            <div>
              <p className="nt8-eyebrow">
                <Sparkles size={12} strokeWidth={2} aria-hidden="true" />
                Catálogo NinjaScript · RepoCard · Serde
              </p>
              <h2 id="nt8-scripts-heading" className="nt8-h2">
                Indicadores listos para el gráfico ({initialScripts.length})
              </h2>
              <p className="nt8-section-sub">
                Se guardan en la misma carpeta <code>Indicators</code> y se compilan con el mismo
                F5. Los indicadores auxiliares solo dibujan y analizan; no envían órdenes.
              </p>
            </div>

            <div className="nt8-catalog-actions">
              <label className="nt8-search-box nt8-catalog-search">
                <Search size={14} strokeWidth={1.9} aria-hidden="true" />
                <input
                  type="search"
                  id="script-search"
                  placeholder={`Buscar en ${initialScripts.length} scripts…`}
                  aria-label="Buscar scripts de NinjaTrader 8"
                  value={scriptQuery}
                  onChange={(e) => changeQuery(e.target.value)}
                />
                {scriptQuery && (
                  <button
                    type="button"
                    className="nt8-search-clear"
                    onClick={() => changeQuery('')}
                    aria-label="Limpiar búsqueda"
                  >
                    <X size={13} strokeWidth={2} />
                  </button>
                )}
              </label>

              <a
                href="/ninjatrader8/scripts-catalog.json?download=1"
                download="ninjatrader8-scripts-catalog.json"
                className="nt8-btn nt8-btn--outline nt8-btn--sm"
              >
                <ArrowDownToLine size={14} strokeWidth={1.85} aria-hidden="true" />
                <span>JSON (Serde)</span>
              </a>
            </div>
          </div>

          <div
            className="nt8-category-bar"
            role="tablist"
            aria-label="Categorías de scripts NinjaTrader 8"
          >
            {categoryList.map((cat) => {
              const active = scriptCategory === cat.key;
              return (
                <button
                  key={cat.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-category={cat.key}
                  className={`nt8-cat-pill ${active ? 'is-active' : ''}`}
                  onClick={() => selectCategory(cat.key)}
                >
                  <span>{cat.label}</span>
                  <span className="nt8-cat-count">{cat.count}</span>
                </button>
              );
            })}
          </div>

          {pagedScripts.length === 0 ? (
            <div className="nt8-empty nt8-card">
              <p>No se encontraron scripts para “{scriptQuery}”.</p>
              <button
                type="button"
                className="nt8-btn nt8-btn--outline nt8-btn--sm"
                onClick={() => {
                  setScriptCategory('all');
                  setScriptQuery('');
                  setScriptPage(1);
                }}
              >
                Ver los {initialScripts.length} scripts
              </button>
            </div>
          ) : (
            <>
              <div className="nt8-repo-grid scripts">
                {pagedScripts.map((script) => {
                  const isPropGuard = script.file === 'PropGuardShield.cs';
                  const isV2 = script.file === 'TraderAssistantV2.cs';
                  const cardBarsCount = isPropGuard
                    ? propGuardBarsCount
                    : isV2
                      ? v2BarsCount
                      : barsCount;
                  return (
                    <RepoCard
                      key={script.file}
                      owner="ninjatrader8"
                      repo={script.file}
                      title={script.name}
                      description={script.about}
                      href={`/ninjatrader8/${encodeURIComponent(script.file)}`}
                      downloadName={script.file}
                      variant={script.featured ? 'default' : 'outline'}
                      badge={
                        script.featured
                          ? 'Panel principal'
                          : script.categoryLabel || 'Solo gráfico'
                      }
                      lines={script.lines}
                      sizeLabel={script.sizeLabel}
                      metaTag={
                        script.featured
                          ? `${cardBarsCount} barras`
                          : script.isOverlay === false
                            ? 'Subpanel'
                            : 'Overlay'
                      }
                      featured={script.featured}
                      locked={script.featured ? !shadowUnlocked : false}
                      copyBtnId={
                        script.featured
                          ? isPropGuard
                            ? 'copy-propguard'
                            : isV2
                              ? 'copy-v2'
                              : 'copy-file'
                          : undefined
                      }
                      whatsappBtnId={
                        script.featured
                          ? isPropGuard
                            ? 'propguard-whatsapp-btn'
                            : isV2
                              ? 'v2-whatsapp-btn'
                              : 'shadow-whatsapp-btn'
                          : undefined
                      }
                      lockBtnId={
                        script.featured
                          ? isPropGuard
                            ? 'propguard-lock-btn'
                            : isV2
                              ? 'v2-lock-btn'
                              : 'shadow-lock-btn'
                          : undefined
                      }
                      whatsappUrl={
                        isPropGuard
                          ? resolvedPropGuardWhatsappUrl
                          : isV2
                            ? resolvedV2WhatsappUrl
                            : resolvedWhatsappUrl
                      }
                      onRequestUnlock={script.featured ? requestUnlock : undefined}
                      onToggleLock={script.featured ? handleRelock : undefined}
                      onJumpToBars={script.featured ? jumpToBars : undefined}
                    />
                  );
                })}
              </div>

              {totalPages > 1 && (
                <nav className="nt8-pagination" aria-label="Paginación del catálogo">
                  <p className="nt8-page-info">
                    Mostrando{' '}
                    <strong>
                      {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, filteredScripts.length)}
                    </strong>{' '}
                    de <strong>{filteredScripts.length}</strong> scripts
                  </p>
                  <div className="nt8-page-controls">
                    <button
                      type="button"
                      className="nt8-btn nt8-btn--outline nt8-btn--sm"
                      disabled={safePage <= 1}
                      onClick={() => goToPage(safePage - 1)}
                    >
                      <ChevronLeft size={14} strokeWidth={2} aria-hidden="true" />
                      <span>Anterior</span>
                    </button>
                    <span className="nt8-page-num" aria-live="polite">
                      {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      className="nt8-btn nt8-btn--outline nt8-btn--sm"
                      disabled={safePage >= totalPages}
                      onClick={() => goToPage(safePage + 1)}
                    >
                      <span>Siguiente</span>
                      <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
                    </button>
                  </div>
                </nav>
              )}
            </>
          )}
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
                Animate UI Accordion · {activeBarsScript}
              </p>
              <h2 id="nt8-bars-heading" className="nt8-h2">
                Estructura del indicador ({activeBarsCount} barras)
              </h2>
            </div>

            {shadowUnlocked ? (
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
            ) : (
              <span className="nt8-pill-state is-blocked">Bloqueado</span>
            )}
          </div>

          {shadowUnlocked ? (
            <div className="nt8-bars-switcher">
              <AnimatedSegmentedControl
                layoutId="nt8-bars-script"
                ariaLabel="Seleccionar panel principal para ver sus 9 barras"
                value={activeBarsScript}
                onChange={switchBarsScript}
                buttonDataAttr="data-bars-script"
                options={[
                  { value: 'TraderAssistant.cs', label: 'Trader Assistant (9 barras)' },
                  { value: 'PropGuardShield.cs', label: 'PropGuardShield (9 barras)' },
                  { value: 'TraderAssistantV2.cs', label: 'Trader Assistant V2 (9 barras)' },
                ]}
              />
            </div>
          ) : null}

          {!shadowUnlocked ? (
            <div className="nt8-bars-locked" id="nt8-bars-locked">
              <span className="nt8-bars-locked-icon" aria-hidden="true">
                <PadlockIcon size={20} />
              </span>
              <h3>Código de Trader Assistant, Trader Assistant V2 y PropGuardShield bloqueado</h3>
              <p>
                Ingresa el código de 6 dígitos para desbloquear la copia, descarga y la estructura
                completa de las {activeBarsCount} barras de <code>TraderAssistant.cs</code> y{' '}
                <code>PropGuardShield.cs</code>.
              </p>
              <div className="nt8-bars-locked-actions">
                <button
                  type="button"
                  id="nt8-bars-unlock-btn"
                  className="nt8-btn nt8-btn--primary nt8-btn--sm"
                  onClick={() => requestUnlock('bars', activeBarsScript)}
                >
                  <PadlockIcon size={14} />
                  <span>Desbloquear con código</span>
                </button>
                <a
                  href={resolvedWhatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="nt8-btn nt8-btn--outline nt8-btn--sm nt8-whatsapp-cta"
                >
                  <WhatsAppIcon size={16} />
                  <span>Solicitar por WhatsApp</span>
                </a>
              </div>
            </div>
          ) : filteredBars.length === 0 ? (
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
            Operar futuros, forex o cripto puede hacerte perder más que el margen. Trader Assistant
            y PropGuardShield no dicen cuándo entrar y no garantizan una pérdida máxima: un hueco de
            precio puede saltarse el stop. Prueba en simulación. Las órdenes salen solo dentro de tu
            NinjaTrader, no desde esta página.
          </p>
        </section>

        {/* Footer & Legal Information */}
        <footer className="nt8-footer" aria-label="Información legal y referencias">
          <div className="nt8-legal-card" id="nt8-legal-info">
            <div className="nt8-legal-head">
              <div>
                <p className="nt8-eyebrow">Información legal</p>
                <p className="nt8-legal-brand">
                  Plataforma creada por <strong>hashcodcodespace.dev</strong>, marca de{' '}
                  <strong>DIKTATCART</strong>.
                </p>
              </div>
              <span className="nt8-legal-country">República Dominicana</span>
            </div>

            <div className="nt8-legal-grid">
              <div className="nt8-legal-item">
                <span className="nt8-legal-label">DGII · RNC</span>
                <strong className="nt8-legal-value">402-0936929-3</strong>
                <span className="nt8-legal-meta">
                  Contribuyente Activo · Cert. C0426011487298 · Diseño y Desarrollo de Software
                </span>
                <a
                  className="nt8-legal-link"
                  href="/legal/rnc.pdf"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Ver certificado RNC (PDF)
                </a>
              </div>

              <div className="nt8-legal-item">
                <span className="nt8-legal-label">Cámara de Comercio · Registro Mercantil</span>
                <strong className="nt8-legal-value">No. 3323LV-PF · DIKTATCART</strong>
                <span className="nt8-legal-meta">
                  Cámara de Comercio y Producción de La Vega · ONAPI Nombre Comercial 925063 · Marca
                  Mixta HASHCOD 336973 (Clase 42)
                </span>
                <a
                  className="nt8-legal-link"
                  href="/legal/mercantil.pdf"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Ver Registro Mercantil (PDF)
                </a>
              </div>
            </div>

            <p className="nt8-legal-holder">
              Titular: Emil Enmanuel Pieter Mora ·{' '}
              <a href="/legal/onapi.pdf" target="_blank" rel="noopener noreferrer">
                Certificado de Marca ONAPI (PDF)
              </a>
            </p>
          </div>

          <p className="nt8-footer-credits">
            Precio de referencia:{' '}
            <a href="https://github.com/ranaroussi/yfinance" target="_blank" rel="noopener noreferrer">
              yfinance
            </a>{' '}
            (Apache-2.0) y{' '}
            <a href="https://github.com/ccxt/ccxt" target="_blank" rel="noopener noreferrer">
              CCXT
            </a>{' '}
            (MIT), solo lectura de tickers públicos. Catálogo tipado con{' '}
            <a href="https://github.com/serde-rs/serde" target="_blank" rel="noopener noreferrer">
              Serde
            </a>{' '}
            (MIT/Apache-2.0) e interfaz construida con Radix UI, Motion (Animate UI) y tarjetas
            estilo RepoCard.
          </p>
        </footer>
      </div>
      <MarketHoursDialog
        open={marketsOpen}
        onClose={() => setMarketsOpen(false)}
        timeframe={candleTf}
        onTimeframeChange={handleCandleTfChange}
      />
      <ManualDialog
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        scriptCount={initialScripts.length}
      />
      <UnlockDialog
        open={unlockOpen}
        onClose={() => {
          setUnlockOpen(false);
          setPendingAction(null);
        }}
        onUnlocked={handleUnlocked}
        targetName={
          unlockTargetRepo === 'PropGuardShield.cs'
            ? 'PropGuardShield'
            : unlockTargetRepo === 'TraderAssistantV2.cs'
              ? 'Trader Assistant V2'
              : 'Trader Assistant'
        }
        targetFile={FEATURED_FILES.includes(unlockTargetRepo) ? unlockTargetRepo : 'TraderAssistant.cs'}
        whatsappUrl={
          unlockTargetRepo === 'PropGuardShield.cs'
            ? resolvedPropGuardWhatsappUrl
            : unlockTargetRepo === 'TraderAssistantV2.cs'
              ? resolvedV2WhatsappUrl
              : resolvedWhatsappUrl
        }
      />
    </MotionConfig>
  );
}
