import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Globe, X } from 'lucide-react';
import { AnimatedSegmentedControl } from './AnimateUi.tsx';

const CATEGORY_OPTIONS = [
  { value: 'all', label: 'Todos' },
  { value: 'futures', label: 'Futuros y Bolsas' },
  { value: 'forex', label: 'Forex' },
  { value: 'crypto', label: 'Cripto' },
];

export const CANDLE_TIMEFRAMES = [
  { id: '1m', label: '1m', seconds: 60 },
  { id: '3m', label: '3m', seconds: 180 },
  { id: '5m', label: '5m', seconds: 300 },
  { id: '15m', label: '15m', seconds: 900 },
  { id: '30m', label: '30m', seconds: 1800 },
  { id: '1h', label: '1H', seconds: 3600 },
  { id: '4h', label: '4H', seconds: 14400 },
  { id: '1d', label: '1D', seconds: 86400 },
];

const WEEKDAY_MAP = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/**
 * Icon from Majesticons by Gerrit Halfmann
 * https://github.com/halfmage/majesticons/blob/main/LICENSE
 */
export function MarketClockIcon({ size = 17, className = '' }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={className}
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M2 12C2 6.477 6.477 2 12 2s10 4.477 10 10s-4.477 10-10 10S2 17.523 2 12m11-5a1 1 0 1 0-2 0v3.764a3 3 0 0 0 1.658 2.683l2.895 1.447a1 1 0 1 0 .894-1.788l-2.894-1.448a1 1 0 0 1-.553-.894z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function getZonedParts(date, timeZone) {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const parts = formatter.formatToParts(date);
    const map: Record<string, string> = {};
    for (const part of parts) {
      map[part.type] = part.value;
    }
    const weekday = WEEKDAY_MAP[map.weekday] ?? date.getUTCDay();
    const hour = Number(map.hour) % 24;
    const minute = Number(map.minute);
    const second = Number(map.second);
    return {
      weekday,
      hour,
      minute,
      second,
      totalMinutes: hour * 60 + minute,
      totalSeconds: hour * 3600 + minute * 60 + second,
      clock: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`,
    };
  } catch {
    const hour = date.getUTCHours();
    const minute = date.getUTCMinutes();
    const second = date.getUTCSeconds();
    return {
      weekday: date.getUTCDay(),
      hour,
      minute,
      second,
      totalMinutes: hour * 60 + minute,
      totalSeconds: hour * 3600 + minute * 60 + second,
      clock: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`,
    };
  }
}

function padHm(totalMinutes) {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatHms(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (days > 0) {
    return `${days}d ${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatCountdown(minutesLeft) {
  const safe = Math.max(1, Math.round(minutesLeft));
  const days = Math.floor(safe / 1440);
  const hours = Math.floor((safe % 1440) / 60);
  const mins = safe % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, '0')}m`;
  return `${mins}m`;
}

function localOffsetDiffMinutes(date, marketTimeZone) {
  const localParts = getZonedParts(date, undefined);
  const marketParts = getZonedParts(date, marketTimeZone);
  let diff = localParts.totalMinutes - marketParts.totalMinutes;
  let dayDelta = localParts.weekday - marketParts.weekday;
  if (dayDelta > 3) dayDelta -= 7;
  if (dayDelta < -3) dayDelta += 7;
  diff += dayDelta * 1440;
  return diff;
}

function convertRangeToLocal(date, marketTimeZone, openMin, closeMin) {
  const diff = localOffsetDiffMinutes(date, marketTimeZone);
  return `${padHm(openMin + diff)} – ${padHm(closeMin + diff)}`;
}

function formatLocalTimestamp(date) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).format(date);
  } catch {
    return getZonedParts(date, undefined).clock;
  }
}

function secondsUntilNextWeekdayOpen(weekday, nowSec, openSec) {
  let daysToAdd = 0;
  if (weekday === 6) {
    daysToAdd = 2; // Sat -> Mon
  } else if (weekday === 0) {
    daysToAdd = 1; // Sun -> Mon
  } else if (nowSec >= openSec) {
    daysToAdd = weekday === 5 ? 3 : 1; // Fri -> Mon, else tomorrow
  }
  return Math.max(1, daysToAdd * 86400 + (openSec - nowSec));
}

function evaluateCmeGlobex(date) {
  const p = getZonedParts(date, 'America/New_York');
  const { weekday, totalMinutes: m, totalSeconds: s } = p;
  if (weekday === 6) {
    const secs = (86400 - s) + 18 * 3600;
    return {
      status: 'closed',
      badge: 'Cerrado',
      detail: `Abre Dom 18:00 ET · en ${formatCountdown(secs / 60)}`,
      marketClock: p.clock,
      secondsToOpen: secs,
      zoned: p,
    };
  }
  if (weekday === 0) {
    if (s < 18 * 3600) {
      const secs = 18 * 3600 - s;
      return {
        status: 'closed',
        badge: 'Cerrado',
        detail: `Abre hoy 18:00 ET · en ${formatCountdown(secs / 60)}`,
        marketClock: p.clock,
        secondsToOpen: secs,
        zoned: p,
      };
    }
    const secsToBreak = (86400 - s) + 17 * 3600;
    return {
      status: 'open',
      badge: 'Abierto',
      detail: `Pausa diaria Lun 17:00 ET · en ${formatCountdown(secsToBreak / 60)}`,
      marketClock: p.clock,
      secondsToClose: secsToBreak,
      zoned: p,
    };
  }
  if (weekday === 5 && s >= 17 * 3600) {
    const secs = (86400 - s) + 86400 + 18 * 3600;
    return {
      status: 'closed',
      badge: 'Cerrado',
      detail: `Fin de semana · abre Dom 18:00 ET (${formatCountdown(secs / 60)})`,
      marketClock: p.clock,
      secondsToOpen: secs,
      zoned: p,
    };
  }
  if (m >= 17 * 60 && m < 18 * 60) {
    const secs = 18 * 3600 - s;
    return {
      status: 'break',
      badge: 'Pausa diaria',
      detail: `Mantenimiento CME · reanuda en ${formatCountdown(secs / 60)}`,
      marketClock: p.clock,
      secondsToOpen: secs,
      zoned: p,
    };
  }
  const secsToBreak = s < 17 * 3600 ? 17 * 3600 - s : (86400 - s) + 17 * 3600;
  return {
    status: 'open',
    badge: 'Abierto',
    detail:
      weekday === 5
        ? `Cierre semanal en ${formatCountdown(secsToBreak / 60)}`
        : `Pausa diaria en ${formatCountdown(secsToBreak / 60)}`,
    marketClock: p.clock,
    secondsToClose: secsToBreak,
    zoned: p,
  };
}

function evaluateStandardSession(date, market) {
  const p = getZonedParts(date, market.timeZone);
  const { weekday, totalMinutes: m, totalSeconds: s } = p;
  const isWeekend = weekday === 0 || weekday === 6;
  const openSec = market.openMin * 60;
  const closeSec = market.closeMin * 60;

  if (!isWeekend && s >= openSec && s < closeSec) {
    if (market.lunchStartMin != null && m >= market.lunchStartMin && m < market.lunchEndMin) {
      const secs = market.lunchEndMin * 60 - s;
      return {
        status: 'break',
        badge: 'Pausa',
        detail: `Receso mediodía · reanuda en ${formatCountdown(secs / 60)}`,
        marketClock: p.clock,
        secondsToOpen: secs,
        zoned: p,
      };
    }
    const secsToNext =
      market.lunchStartMin != null && s < market.lunchStartMin * 60
        ? market.lunchStartMin * 60 - s
        : closeSec - s;
    const label = market.lunchStartMin != null && s < market.lunchStartMin * 60 ? 'Receso' : 'Cierra';
    return {
      status: 'open',
      badge: 'Abierto',
      detail: `${label} en ${formatCountdown(secsToNext / 60)}`,
      marketClock: p.clock,
      secondsToClose: secsToNext,
      zoned: p,
    };
  }

  if (!isWeekend && market.preStartMin != null && s >= market.preStartMin * 60 && s < openSec) {
    const secs = openSec - s;
    return {
      status: 'extended',
      badge: 'Pre-market',
      detail: `Apertura RTH en ${formatCountdown(secs / 60)}`,
      marketClock: p.clock,
      secondsToClose: secs,
      zoned: p,
    };
  }

  if (!isWeekend && market.afterEndMin != null && s >= closeSec && s < market.afterEndMin * 60) {
    const secs = market.afterEndMin * 60 - s;
    return {
      status: 'extended',
      badge: 'After-hours',
      detail: `Termina en ${formatCountdown(secs / 60)}`,
      marketClock: p.clock,
      secondsToClose: secs,
      zoned: p,
    };
  }

  const secsUntilOpen = secondsUntilNextWeekdayOpen(weekday, s, openSec);
  return {
    status: 'closed',
    badge: 'Cerrado',
    detail: `Abre en ${formatCountdown(secsUntilOpen / 60)}`,
    marketClock: p.clock,
    secondsToOpen: secsUntilOpen,
    zoned: p,
  };
}

/**
 * Computes the exact live countdown until the next candle opens for a given market
 * and timeframe, anchored to that market's real session opening minute.
 */
function computeCandleCountdown(now, market, state, tf) {
  if (state.status === 'closed' || state.status === 'break') {
    const secs = Math.max(1, state.secondsToOpen ?? tf.seconds);
    const nextOpenDate = new Date(now.getTime() + secs * 1000);
    return {
      active: false,
      remainingSec: secs,
      formatted: formatHms(secs),
      progressPct: 0,
      imminent: false,
      caption: state.status === 'break' ? 'Reapertura de vela' : 'Primera vela al abrir',
      nextAtLocal: formatLocalTimestamp(nextOpenDate),
    };
  }

  const p = state.zoned || getZonedParts(now, market.timeZone);
  const anchorMin =
    state.status === 'extended' && market.preStartMin != null
      ? market.preStartMin
      : market.candleAnchorMin ?? market.openMin;
  const anchorSec = anchorMin * 60;
  const tfSec = tf.seconds;

  // Seconds elapsed since the market's session anchor (modulo 24h)
  const sinceAnchor = ((p.totalSeconds - anchorSec) % 86400 + 86400) % 86400;
  const elapsedInCandle = sinceAnchor % tfSec;
  let remainingSec = tfSec - elapsedInCandle;
  if (remainingSec <= 0) remainingSec = tfSec;

  // If the current session ends before the next candle completes (e.g. 16:00 RTH close),
  // cap the bar countdown at the session close so the trader sees the true closing bar time.
  let caption = `Nueva vela ${tf.label}`;
  if (state.secondsToClose != null && state.secondsToClose > 0 && remainingSec > state.secondsToClose) {
    remainingSec = state.secondsToClose;
    caption = state.status === 'extended' ? 'Vela apertura RTH' : `Última vela (${tf.label})`;
  }

  const duration = Math.max(1, tfSec);
  const progressPct = Math.min(100, Math.max(0, ((duration - remainingSec) / duration) * 100));
  const nextCandleDate = new Date(now.getTime() + remainingSec * 1000);

  return {
    active: true,
    remainingSec,
    formatted: formatHms(remainingSec),
    progressPct,
    imminent: remainingSec <= 10,
    caption,
    nextAtLocal: formatLocalTimestamp(nextCandleDate),
  };
}

export function getQuickCandleCountdown(now, tfId = '5m') {
  const tf = CANDLE_TIMEFRAMES.find((t) => t.id === tfId) || CANDLE_TIMEFRAMES[2];
  const cme = MARKETS[0];
  const state = evaluateCmeGlobex(now);
  const candle = computeCandleCountdown(now, cme, state, tf);
  return {
    tfLabel: tf.label,
    formatted: candle.formatted,
    active: candle.active,
    imminent: candle.imminent,
  };
}

const MARKETS = [
  {
    id: 'cme-globex',
    name: 'Futuros CME · NinjaTrader 8',
    region: 'Globex (ES, NQ, MNQ, YM, GC, CL)',
    category: 'futures',
    timeZone: 'America/New_York',
    tzShort: 'ET',
    scheduleNative: 'Dom 18:00 – Vie 17:00 ET (pausa 17:00–18:00)',
    openMin: 18 * 60,
    closeMin: 17 * 60,
    candleAnchorMin: 18 * 60,
    kind: 'cme',
  },
  {
    id: 'nyse-nasdaq',
    name: 'Nueva York · NYSE / NASDAQ',
    region: 'Sesión RTH Acciones & Futuros EE.UU.',
    category: 'futures',
    timeZone: 'America/New_York',
    tzShort: 'ET',
    scheduleNative: 'Lun–Vie 09:30 – 16:00 ET (Pre 04:00 · After 20:00)',
    openMin: 9 * 60 + 30,
    closeMin: 16 * 60,
    candleAnchorMin: 9 * 60 + 30,
    preStartMin: 4 * 60,
    afterEndMin: 20 * 60,
    kind: 'standard',
  },
  {
    id: 'london-lse',
    name: 'Londres · LSE',
    region: 'Bolsa de Valores de Londres (FTSE 100)',
    category: 'futures',
    timeZone: 'Europe/London',
    tzShort: 'UK',
    scheduleNative: 'Lun–Vie 08:00 – 16:30 UK',
    openMin: 8 * 60,
    closeMin: 16 * 60 + 30,
    candleAnchorMin: 8 * 60,
    kind: 'standard',
  },
  {
    id: 'frankfurt-xetra',
    name: 'Frankfurt · XETRA / Eurex',
    region: 'Europa Central (DAX, Euro Stoxx 50)',
    category: 'futures',
    timeZone: 'Europe/Berlin',
    tzShort: 'CET',
    scheduleNative: 'Lun–Vie 09:00 – 17:30 CET',
    openMin: 9 * 60,
    closeMin: 17 * 60 + 30,
    candleAnchorMin: 9 * 60,
    kind: 'standard',
  },
  {
    id: 'tokyo-tse',
    name: 'Tokio · TSE',
    region: 'Bolsa de Tokio (Nikkei 225)',
    category: 'futures',
    timeZone: 'Asia/Tokyo',
    tzShort: 'JST',
    scheduleNative: 'Lun–Vie 09:00 – 15:30 JST (pausa 11:30–12:30)',
    openMin: 9 * 60,
    closeMin: 15 * 60 + 30,
    candleAnchorMin: 9 * 60,
    lunchStartMin: 11 * 60 + 30,
    lunchEndMin: 12 * 60 + 30,
    kind: 'standard',
  },
  {
    id: 'sydney-asx',
    name: 'Sídney · ASX',
    region: 'Bolsa de Australia (ASX 200)',
    category: 'futures',
    timeZone: 'Australia/Sydney',
    tzShort: 'SYD',
    scheduleNative: 'Lun–Vie 10:00 – 16:00 SYD',
    openMin: 10 * 60,
    closeMin: 16 * 60,
    candleAnchorMin: 10 * 60,
    kind: 'standard',
  },
  {
    id: 'fx-overlap',
    name: 'Solapamiento Londres – Nueva York',
    region: 'Pico máximo de liquidez Forex y Futuros',
    category: 'forex',
    timeZone: 'America/New_York',
    tzShort: 'ET',
    scheduleNative: 'Lun–Vie 08:00 – 12:00 ET',
    openMin: 8 * 60,
    closeMin: 12 * 60,
    candleAnchorMin: 17 * 60,
    kind: 'standard',
  },
  {
    id: 'fx-ny',
    name: 'Forex · Sesión Nueva York',
    region: 'Liquidez USD (EUR/USD, USD/JPY, XAU/USD)',
    category: 'forex',
    timeZone: 'America/New_York',
    tzShort: 'ET',
    scheduleNative: 'Lun–Vie 08:00 – 17:00 ET',
    openMin: 8 * 60,
    closeMin: 17 * 60,
    candleAnchorMin: 17 * 60,
    kind: 'standard',
  },
  {
    id: 'fx-london',
    name: 'Forex · Sesión Londres',
    region: 'Liquidez EUR / GBP / CHF',
    category: 'forex',
    timeZone: 'Europe/London',
    tzShort: 'UK',
    scheduleNative: 'Lun–Vie 08:00 – 17:00 UK',
    openMin: 8 * 60,
    closeMin: 17 * 60,
    candleAnchorMin: 8 * 60,
    kind: 'standard',
  },
  {
    id: 'fx-tokyo',
    name: 'Forex · Sesión Tokio',
    region: 'Liquidez JPY / AUD / Asia',
    category: 'forex',
    timeZone: 'Asia/Tokyo',
    tzShort: 'JST',
    scheduleNative: 'Lun–Vie 09:00 – 18:00 JST',
    openMin: 9 * 60,
    closeMin: 18 * 60,
    candleAnchorMin: 9 * 60,
    kind: 'standard',
  },
  {
    id: 'fx-sydney',
    name: 'Forex · Sesión Sídney',
    region: 'Apertura semanal AUD / NZD',
    category: 'forex',
    timeZone: 'Australia/Sydney',
    tzShort: 'SYD',
    scheduleNative: 'Lun–Vie 08:00 – 17:00 SYD',
    openMin: 8 * 60,
    closeMin: 17 * 60,
    candleAnchorMin: 8 * 60,
    kind: 'standard',
  },
  {
    id: 'crypto-247',
    name: 'Cripto · BTC / ETH / USDT',
    region: 'Spot y Futuros Perpetuos globales',
    category: 'crypto',
    timeZone: 'UTC',
    tzShort: 'UTC',
    scheduleNative: 'Continuo 24 horas · 7 días',
    openMin: 0,
    closeMin: 1440,
    candleAnchorMin: 0,
    kind: 'always',
  },
];

function evaluateMarket(market, now, tf) {
  if (market.kind === 'always') {
    const p = getZonedParts(now, 'UTC');
    const state = {
      status: 'open',
      badge: '24/7 Abierto',
      detail: 'Operativo sin cierres · liquidez continua',
      marketClock: p.clock,
      zoned: p,
    };
    return {
      ...market,
      ...state,
      localRange: '00:00 – 24:00 (tu hora)',
      candle: computeCandleCountdown(now, market, state, tf),
    };
  }
  const state =
    market.kind === 'cme' ? evaluateCmeGlobex(now) : evaluateStandardSession(now, market);
  const localRange = convertRangeToLocal(now, market.timeZone, market.openMin, market.closeMin);
  return {
    ...market,
    ...state,
    localRange,
    candle: computeCandleCountdown(now, market, state, tf),
  };
}

/**
 * Live world market hours & per-market candle-open countdown modal using native <dialog>.
 */
export function MarketHoursDialog({ open, onClose, timeframe = '5m', onTimeframeChange }) {
  const reduced = useReducedMotion();
  const dialogRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [category, setCategory] = useState('all');
  const [now, setNow] = useState(() => new Date());

  const activeTf = useMemo(
    () => CANDLE_TIMEFRAMES.find((t) => t.id === timeframe) || CANDLE_TIMEFRAMES[2],
    [timeframe]
  );

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      setNow(new Date());
      try {
        el.showModal();
      } catch {
        el.setAttribute('open', '');
      }
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return undefined;
    const handleCancel = (event) => {
      event.preventDefault();
      closeRef.current?.();
    };
    el.addEventListener('cancel', handleCancel);
    return () => el.removeEventListener('cancel', handleCancel);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, [open]);

  const localTz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
    } catch {
      return 'Local';
    }
  }, []);

  const clocks = useMemo(
    () => [
      { label: `Tu hora (${localTz.replace(/_/g, ' ')})`, value: getZonedParts(now, undefined).clock },
      { label: 'Nueva York (ET)', value: getZonedParts(now, 'America/New_York').clock },
      { label: 'Londres (UK)', value: getZonedParts(now, 'Europe/London').clock },
      { label: 'UTC', value: getZonedParts(now, 'UTC').clock },
    ],
    [localTz, now]
  );

  const evaluated = useMemo(
    () => MARKETS.map((m) => evaluateMarket(m, now, activeTf)),
    [now, activeTf]
  );
  const openCount = useMemo(
    () => evaluated.filter((m) => m.status === 'open').length,
    [evaluated]
  );
  const visibleMarkets = useMemo(
    () => (category === 'all' ? evaluated : evaluated.filter((m) => m.category === category)),
    [category, evaluated]
  );

  return (
    <dialog
      ref={dialogRef}
      id="nt8-markets-dialog"
      className="nt8-manual-dialog nt8-markets-dialog"
      aria-labelledby="nt8-markets-title"
      aria-describedby="nt8-markets-desc"
      onPointerDown={(event) => {
        if (event.target === dialogRef.current) {
          closeRef.current?.();
        }
      }}
    >
      {open ? (
        <motion.div
          className="nt8-manual-card nt8-markets-card"
          initial={reduced ? false : { opacity: 0, y: 10, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={reduced ? { duration: 0 } : { duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
        >
          <div className="nt8-manual-head">
            <div className="nt8-manual-head-title">
              <span className="nt8-manual-head-icon" aria-hidden="true">
                <MarketClockIcon size={20} />
              </span>
              <div>
                <p className="nt8-manual-eyebrow">
                  Horarios y velas en vivo · {openCount} de {evaluated.length} mercados abiertos
                </p>
                <h2 id="nt8-markets-title" className="nt8-manual-h2">
                  Horas de todos los mercados
                </h2>
              </div>
            </div>
            <button
              type="button"
              className="nt8-manual-close"
              aria-label="Cerrar horarios de mercados"
              onClick={() => closeRef.current?.()}
            >
              <X size={18} strokeWidth={1.85} aria-hidden="true" />
            </button>
          </div>

          <div className="nt8-manual-body nt8-markets-body">
            <p id="nt8-markets-desc" className="nt8-manual-intro">
              Reloj sincronizado por plaza financiera con <strong>cuenta regresiva en vivo por apertura de vela</strong>{' '}
              según la sesión real de cada mercado y convertido a tu zona horaria.
            </p>

            {/* Live reference clocks */}
            <div className="nt8-markets-clocks" aria-label="Relojes mundiales en vivo">
              {clocks.map((clock) => (
                <div key={clock.label} className="nt8-market-clock-cell">
                  <span className="nt8-market-clock-label">{clock.label}</span>
                  <strong className="nt8-market-clock-val">{clock.value}</strong>
                </div>
              ))}
            </div>

            {/* Candle timeframe selector */}
            <div className="nt8-candle-tf-bar" role="group" aria-label="Temporalidad de cuenta regresiva por apertura de vela">
              <span className="nt8-candle-tf-label">Apertura de vela:</span>
              <div className="nt8-candle-tf-pills">
                {CANDLE_TIMEFRAMES.map((tf) => {
                  const active = tf.id === activeTf.id;
                  return (
                    <button
                      key={tf.id}
                      type="button"
                      className={`nt8-chip nt8-candle-tf-btn${active ? ' is-active' : ''}`}
                      aria-pressed={active}
                      onClick={() => onTimeframeChange?.(tf.id)}
                    >
                      {tf.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Category filter */}
            <div className="nt8-manual-tabs">
              <AnimatedSegmentedControl
                layoutId="nt8-markets-cat-pill"
                value={category}
                onChange={setCategory}
                options={CATEGORY_OPTIONS}
                ariaLabel="Filtrar mercados por tipo"
              />
            </div>

            {/* Markets grid */}
            <div className="nt8-markets-grid" role="list" aria-label="Estado, horario y apertura de vela de mercados">
              {visibleMarkets.map((market) => (
                <article
                  key={market.id}
                  role="listitem"
                  className={`nt8-market-item nt8-market-item--${market.status}`}
                >
                  <div className="nt8-market-item-top">
                    <div className="nt8-market-item-head">
                      <h3 className="nt8-market-name">{market.name}</h3>
                      <p className="nt8-market-region">{market.region}</p>
                    </div>
                    <span className={`nt8-market-badge nt8-market-badge--${market.status}`}>
                      <span className="nt8-market-dot" aria-hidden="true" />
                      {market.badge}
                    </span>
                  </div>

                  {/* Per-market candle open countdown box */}
                  <div
                    className={`nt8-candle-timer${market.candle.active ? ' is-live' : ' is-waiting'}${market.candle.imminent ? ' is-imminent' : ''}`}
                  >
                    <div className="nt8-candle-timer-head">
                      <span className="nt8-candle-timer-caption">{market.candle.caption}</span>
                      <span className="nt8-candle-timer-next">Abre {market.candle.nextAtLocal}</span>
                    </div>
                    <div className="nt8-candle-timer-row">
                      <strong className="nt8-candle-timer-digits">{market.candle.formatted}</strong>
                      <span className="nt8-candle-timer-tf">{activeTf.label}</span>
                    </div>
                    <div className="nt8-candle-progress" aria-hidden="true">
                      <div
                        className="nt8-candle-progress-fill"
                        style={{ width: `${market.candle.progressPct.toFixed(1)}%` }}
                      />
                    </div>
                  </div>

                  <div className="nt8-market-times">
                    <div className="nt8-market-time-row">
                      <span>Tu hora local</span>
                      <strong>{market.localRange}</strong>
                    </div>
                    <div className="nt8-market-time-row">
                      <span>Horario oficial</span>
                      <strong>{market.scheduleNative}</strong>
                    </div>
                    <div className="nt8-market-time-row">
                      <span>Hora en plaza ({market.tzShort})</span>
                      <strong>{market.marketClock}</strong>
                    </div>
                  </div>

                  <p className="nt8-market-countdown">{market.detail}</p>
                </article>
              ))}
            </div>
          </div>

          <div className="nt8-manual-foot">
            <span className="nt8-manual-foot-note">
              <Globe size={14} strokeWidth={1.85} aria-hidden="true" />
              Velas sincronizadas al ancla de sesión de cada mercado (CME 18:00 ET, NYSE 09:30 ET, Cripto 00:00 UTC).
            </span>
            <button
              type="button"
              className="nt8-btn nt8-btn--primary nt8-btn--sm"
              onClick={() => closeRef.current?.()}
            >
              Cerrar
            </button>
          </div>
        </motion.div>
      ) : null}
    </dialog>
  );
}
