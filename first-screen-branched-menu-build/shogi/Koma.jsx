// Pieza de shogi (koma) dibujada en SVG: pentágono de madera con su kanji, del tamaño relativo de las piezas reales (el rey es la
// más grande, el peón la más pequeña) y apuntando hacia el rival. Diseño propio: las imágenes de piezas de shogi-board
// (github.com/murosan/shogi-board) son CC BY-NC-SA y no se usan. Kanji en Noto Serif JP (OFL, assets/shogi/shogi-kanji.woff2).
import React from 'react';
import { KANJI, KANJI_GOTE_KING, MOVES, pieceKind, pieceSide } from './rules';

const SCALE = { K: 1, R: 0.96, B: 0.96, '+R': 0.96, '+B': 0.96, G: 0.93, S: 0.93, '+S': 0.93, N: 0.9, '+N': 0.9, L: 0.88, '+L': 0.88, P: 0.86, '+P': 0.86 };

/** Las definiciones (degradado de madera) van una sola vez en la ventana. */
export function KomaDefs() {
  return <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="hsg-wood" x1="0" y1="0" x2="0.35" y2="1">
        <stop offset="0" stopColor="#fbecc7" />
        <stop offset="0.55" stopColor="#f1d79f" />
        <stop offset="1" stopColor="#e2bd78" />
      </linearGradient>
      <linearGradient id="hsg-edge" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#b98a3e" />
        <stop offset="1" stopColor="#8a6123" />
      </linearGradient>
    </defs>
  </svg>;
}

function Guide({ kind }) {
  const m = MOVES[kind];
  if (!m) return null;
  const pos = ([dr, dc]) => [50 + dc * 31, 58 + dr * 31];
  return <g className="hsg-koma-guide">
    {m.step.map(([dr, dc]) => {
      if (Math.abs(dr) === 2) return <circle key={`n${dc}`} cx={50 + dc * 20} cy={12} r="3.6" />;
      const [x, y] = pos([dr, dc]);
      return <circle key={`s${dr}${dc}`} cx={x} cy={Math.max(y, 22)} r="3.6" />;
    })}
    {m.slide.map(([dr, dc]) => {
      const [x, y] = pos([dr, dc]);
      const cy = Math.max(y, 22), ang = Math.atan2(dr, dc) * 180 / Math.PI;
      return <path key={`l${dr}${dc}`} d="M-5 -3.6 L4 0 L-5 3.6 Z" transform={`translate(${x} ${cy}) rotate(${ang})`} />;
    })}
  </g>;
}

/**
 * code: la pieza en notación SFEN («P», «+p», «k»…). up: true si apunta hacia arriba en pantalla. guide: puntos de movimiento.
 */
export default function Koma({ code, up = true, guide = false, className = '' }) {
  const kind = pieceKind(code);
  const promoted = code.startsWith('+');
  const scale = SCALE[kind] ?? 0.9;
  const glyph = kind === 'K' && pieceSide(code) === 'w' ? KANJI_GOTE_KING : KANJI[kind];
  return <svg className={`hsg-koma${promoted ? ' is-promoted' : ''} ${className}`} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
    <g transform={`translate(50 52) scale(${scale}) rotate(${up ? 0 : 180}) translate(-50 -52)`}>
      <path className="hsg-koma-shadow" d="M50 6 L83 18 L93 97 L7 97 L17 18 Z" transform="translate(1.6 2.4)" />
      <path className="hsg-koma-body" d="M50 4 L83 16 L93 95 L7 95 L17 16 Z" fill="url(#hsg-wood)" stroke="url(#hsg-edge)" strokeWidth="2.2" strokeLinejoin="round" />
      <path className="hsg-koma-shine" d="M50 9 L78 19.5 L80 30 Q50 22 20 30 L22 19.5 Z" />
      <text x="50" y="66" textAnchor="middle" className="hsg-koma-text" fontSize={kind === 'K' ? 50 : 47}>{glyph}</text>
      {guide && <Guide kind={kind} />}
    </g>
  </svg>;
}
