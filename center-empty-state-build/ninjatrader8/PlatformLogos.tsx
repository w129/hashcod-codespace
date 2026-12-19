import React from 'react';
import { motion, useReducedMotion } from 'motion/react';

const SPRING_HOVER = { type: 'spring' as const, stiffness: 450, damping: 28 };

function NinjaTraderIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" className="nt8-plat-svg">
      <rect x="1.5" y="1.5" width="21" height="21" rx="5.5" fill="#FF5A1F" />
      <path
        d="M7 17.2V6.8h2.6l5.2 6.8V6.8H17v10.4h-2.5l-5.2-6.8v6.8H7Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

function TradingViewIcon() {
  /* TradingView mark (CC0-1.0, thesvg.org / tradingview.com) */
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" className="nt8-plat-svg">
      <path
        fill="currentColor"
        d="M15.8654 8.2789c0 1.3541-1.0978 2.4519-2.452 2.4519-1.354 0-2.4519-1.0978-2.4519-2.452 0-1.354 1.0978-2.4518 2.452-2.4518 1.3541 0 2.4519 1.0977 2.4519 2.4519zM9.75 6H0v4.9038h4.8462v7.2692H9.75Zm8.5962 0H24l-5.1058 12.173h-5.6538z"
      />
    </svg>
  );
}

function MetaTrader5Icon() {
  /* MetaTrader 5 mark adapted from Arcticons by Donnnno (CC BY-SA 4.0) */
  return (
    <svg viewBox="0 0 48 48" width="21" height="21" fill="none" aria-hidden="true" className="nt8-plat-svg">
      <circle cx="24" cy="26.158" r="8.28" stroke="#F59E0B" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="24" cy="9.597" r="4.3" stroke="#2563EB" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      <path
        stroke="#2563EB"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M20.108 18.85v-2.618h7.764v2.619m.766-9.254a5.177 5.177 0 0 1 5.175 5.176v3.83a2.97 2.97 0 0 1-2.94 2.98m-13.786 0a2.98 2.98 0 0 1-2.94-2.98v-3.83a5.177 5.177 0 0 1 5.175-5.176"
      />
      <circle cx="9.658" cy="34.439" r="4.3" stroke="#16A34A" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      <path
        stroke="#16A34A"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M19.4 33.3l-2.053 1.185-3.881-6.723 2.053-1.185m-8.187 3.83a5.177 5.177 0 0 1 1.894-7.07l3.317-1.915a2.97 2.97 0 0 1 4.051 1.056m6.894 11.94a2.98 2.98 0 0 1-1.112 4.036l-3.317 1.915a5.177 5.177 0 0 1-7.07-1.894"
      />
      <circle cx="38.342" cy="34.439" r="4.3" stroke="#0EA5E9" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      <path
        stroke="#0EA5E9"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M32.48 26.57l2.053 1.185-3.881 6.723-2.053-1.185m7.31 5.175a5.177 5.177 0 0 1-7.07 1.894l-3.316-1.915a2.97 2.97 0 0 1-1.112-4.036m6.894-11.94a2.98 2.98 0 0 1 4.051-1.055l3.317 1.914a5.177 5.177 0 0 1 1.894 7.07"
      />
      <path
        stroke="currentColor"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M21.244 29.9c.621.52 1.224.758 2.73.758h.26a2.523 2.523 0 0 0 2.522-2.523 2.523 2.523 0 0 0-2.523-2.523h-2.99v-3.954h5.513"
      />
    </svg>
  );
}

function ForexIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" className="nt8-plat-svg">
      <rect x="1.5" y="1.5" width="21" height="21" rx="5.5" fill="#059669" />
      <path
        d="M6.2 15.8V8.2h5.1v1.7H8.1v1.4h2.7v1.6H8.1v2.9H6.2Zm6.3 0 2.3-3.9-2.2-3.7h2.1l1.2 2.3 1.2-2.3h2.1l-2.2 3.7 2.3 3.9h-2.2l-1.2-2.4-1.3 2.4h-2.1Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

const PLATFORMS = [
  { id: 'ninjatrader8', label: 'NinjaTrader 8', Icon: NinjaTraderIcon },
  { id: 'tradingview', label: 'TradingView', Icon: TradingViewIcon },
  { id: 'metatrader5', label: 'MetaTrader 5', Icon: MetaTrader5Icon },
  { id: 'forex', label: 'Forex', Icon: ForexIcon },
];

export function PlatformLogos() {
  const reduced = useReducedMotion();
  return (
    <div className="nt8-platform-strip" role="list" aria-label="Plataformas y mercados compatibles">
      {PLATFORMS.map(({ id, label, Icon }, index) => (
        <React.Fragment key={id}>
          {index > 0 && (
            <span className="nt8-platform-plus" aria-hidden="true">
              +
            </span>
          )}
          <motion.span
            role="listitem"
            className="nt8-platform-pill"
            data-platform={id}
            whileHover={reduced ? undefined : { y: -1 }}
            transition={SPRING_HOVER}
          >
            <Icon />
            <span className="nt8-platform-name">{label}</span>
          </motion.span>
        </React.Fragment>
      ))}
    </div>
  );
}
