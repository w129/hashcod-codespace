import React, { useState } from 'react';

/**
 * Renders the user's unique QSL / SIL-188 label together with a crisp SVG preview of the
 * exact horizontal vector line tracks printed on page 3 of their certificate.
 */
export default function QslBadge({ qsl, compact = false }) {
  const [copied, setCopied] = useState(false);
  if (!qsl || !qsl.label) return null;

  const tracks = Array.isArray(qsl.tracks) ? qsl.tracks : [];
  const gridN = Number(qsl.gridBlocks) || 24;
  const w = 144;
  const h = tracks.length > 2 ? 32 : 24;
  const padX = 4;
  const colW = (w - padX * 2) / gridN;

  const copyLabel = async () => {
    try {
      await navigator.clipboard.writeText(`${qsl.label} (${qsl.formula})`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch { /* ignore clipboard denial */ }
  };

  return (
    <div className={`hst-qsl-badge${compact ? ' is-compact' : ''}`} data-testid="qsl-user-badge">
      <svg
        className="hst-qsl-svg"
        viewBox={`0 0 ${w} ${h}`}
        width={w}
        height={h}
        aria-label={`Líneas QSL ${qsl.formula}`}
        role="img"
      >
        <rect x="0.5" y="0.5" width={w - 1} height={h - 1} rx="4" fill="#fafafa" stroke="#e4e4e7" />
        {tracks.map((segs, rowIdx) => {
          const ty = tracks.length > 1 ? 6 + ((h - 12) * rowIdx) / (tracks.length - 1) : h / 2;
          return (Array.isArray(segs) ? segs : []).map((seg, sIdx) => {
            if (!Array.isArray(seg) || seg.length !== 2) return null;
            const x1 = padX + Math.max(0, Math.min(gridN, Number(seg[0]))) * colW + 0.8;
            const x2 = padX + Math.max(0, Math.min(gridN, Number(seg[1]))) * colW - 0.8;
            if (x2 <= x1) return null;
            return (
              <line
                key={`${rowIdx}-${sIdx}`}
                x1={x1}
                y1={ty}
                x2={x2}
                y2={ty}
                stroke="#09090b"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            );
          });
        })}
      </svg>
      <div className="hst-qsl-meta">
        <span className="hst-qsl-eyebrow">Etiqueta QSL · SIL-188</span>
        <strong className="hst-qsl-label" data-testid="qsl-label-value">{qsl.label}</strong>
        <small className="hst-qsl-formula">{qsl.formula} · ‖z‖₂={qsl.norm}</small>
      </div>
      <button type="button" className="hst-share-btn" onClick={copyLabel}>
        {copied ? 'Etiqueta copiada' : 'Copiar etiqueta QSL'}
      </button>
    </div>
  );
}
