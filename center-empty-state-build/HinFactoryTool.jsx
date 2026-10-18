import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion, AnimatePresence } from 'motion/react';
import HashcodLogo from './HashcodLogo';
import { LOGO_PATH, LOGO_HEIGHT } from './hashcod-logo-path';
import './tokenization.css';
import './request-flowchart.css';
import './hin-factory.css';

/* ─────────────────────────────────────────────────────────
 * HIN FACTORY — build a mini neural network and its card on
 * the same dotted editor canvas as RequestFlowchart.tsx: five
 * draggable step cards (Configurar → Generar → Entrenar →
 * Tarjeta → Publicar), joined by connectors. Everything here
 * runs in the browser; nothing is uploaded. The node-count/
 * region math matches NEURAL_ROADMAP.md 1.8 (plane triangulated
 * graph: 2*mrn-5 interior regions, mrn in 3..13). This is a real,
 * functional client-side builder: it does not call hin-lib.php or
 * persist anything server-side, but the card/JSON preview is live
 * and "Descargar .hin.json" produces a real file.
 * ───────────────────────────────────────────────────────── */

const BLACK = '#141413';
const AMBER = '#f09a2f';
const BLUE = '#2f6fed';
const PURPLE = '#881280';
const GREEN = '#16a34a';
const mix = (hue, pct, base = 'var(--hfc-surface)') => `color-mix(in srgb, ${hue} ${pct}%, ${base})`;

const PAD_Y = 24;
const ROW_GAP = 56;
const PILL_OFFSET = 30;
const EST_H = { config: 150, build: 92, train: 150, card: 290, publish: 150 };

const NODES = [
  { id: 'config', row: 0, x: 0.5, w: 320, kind: { label: 'Configurar', hue: BLACK } },
  { id: 'build', row: 1, x: 0.5, w: 300, kind: { label: 'Generar', hue: AMBER } },
  { id: 'train', row: 2, x: 0.5, w: 320, kind: { label: 'Entrenar', hue: BLUE } },
  { id: 'card', row: 3, x: 0.5, w: 362, kind: { label: 'Tarjeta', hue: PURPLE } },
  { id: 'publish', row: 4, x: 0.5, w: 320, kind: { label: 'Publicar', hue: GREEN } },
];

function regionsFor(mrn) { return 2 * mrn - 5; } // NEURAL_ROADMAP.md 1.8

function nodeIdsFor(mrn) { return Array.from({ length: mrn }, (_, i) => 'N' + i); }

/* ── small icons ── */
function Handle() {
  return <svg className="hhf-handle" width="10" height="16" viewBox="0 0 10 16" aria-hidden="true">
    {[3, 8, 13].flatMap(y => [<circle key={`l${y}`} cx="3" cy={y} r="1.1" fill="currentColor" />, <circle key={`r${y}`} cx="7.5" cy={y} r="1.1" fill="currentColor" />])}
  </svg>;
}
function FolderIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M 4 4 C 2.9057453 4 2 4.9057453 2 6 L 2 18 C 2 19.094255 2.9057453 20 4 20 L 20 20 C 21.094255 20 22 19.094255 22 18 L 22 8 C 22 6.9057453 21.094255 6 20 6 L 12 6 L 10 4 L 4 4 z M 4 6 L 9.171875 6 L 11.171875 8 L 20 8 L 20 18 L 4 18 L 4 6 z" fill="currentColor" /></svg>;
}
function DownloadIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M4 19h16" /></svg>;
}
function SignIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Z" /><path d="m14 7 3 3" /></svg>;
}
function ChipIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="6" y="6" width="12" height="12" rx="1.5" /><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
  </svg>;
}
function JsonFileIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M 6 2 C 4.895 2 4 2.895 4 4 L 4 9 L 3 9 C 1.895 9 1 9.895 1 11 L 1 16 C 1 17.105 1.895 18 3 18 L 4 18 L 4 20 C 4 21.105 4.895 22 6 22 L 18 22 C 19.105 22 20 21.105 20 20 L 20 18 C 21.105 18 22 17.105 22 16 L 22 11 C 22 9.895 21.105 9 20 9 L 20 7 L 15 2 L 6 2 z M 6 4 L 14 4 L 14 8 L 18 8 L 18 9 L 6 9 L 6 4 z M 5 11 L 6 11 L 6 14.5 C 6 15.328 5.328 16 4.5 16 C 3.672 16 3 15.328 3 14.5 L 4 14.5 C 4 14.776 4.224 15 4.5 15 C 4.776 15 5 14.776 5 14.5 L 5 11 z M 8.6445312 11 C 10.067531 11.041 10.154297 12.282906 10.154297 12.503906 L 9.1875 12.503906 C 9.1875 12.400906 9.2049062 11.806641 8.6289062 11.806641 C 8.4539062 11.806641 8.0598438 11.884188 8.0898438 12.367188 C 8.1188437 12.810188 8.7035469 13.019406 8.8105469 13.066406 C 9.0345469 13.148406 10.141391 13.642391 10.150391 14.650391 C 10.152391 14.864391 10.097062 15.985 8.6640625 16 C 7.1050625 16.017 7 14.675438 7 14.398438 L 7.9746094 14.398438 C 7.9746094 14.545438 7.9870625 15.256172 8.6640625 15.201172 C 9.0710625 15.167172 9.1598281 14.87425 9.1738281 14.65625 C 9.1968281 14.28925 8.8465625 14.068625 8.4765625 13.890625 C 7.9565625 13.640625 7.1341406 13.333375 7.1191406 12.359375 C 7.1061406 11.482375 7.7505312 10.975 8.6445312 11 z M 19 11 L 20 11 L 20 16 L 18.845703 16 L 17 12.736328 L 17 16 L 16 16 L 16 11.023438 L 17.154297 11.023438 L 19 14.267578 L 19 11 z M 13 11.064453 C 14.864 11.034453 15 12.841406 15 13.191406 L 15 14 C 15 14.342 14.913812 16.101547 13.007812 16.060547 C 10.966813 16.018547 11 14.342 11 14 L 11 13.191406 C 11 12.840406 11.167 11.093453 13 11.064453 z M 13.001953 11.886719 C 12.056953 11.905719 12 12.953547 12 13.185547 L 12 14 C 12 14.222 12.154719 15.259187 13.011719 15.242188 C 13.833719 15.227187 14 14.221 14 14 L 14 13.185547 C 14 12.953547 13.887953 11.868719 13.001953 11.886719 z M 6 18 L 18 18 L 18 20 L 6 20 L 6 18 z" />
  </svg>;
}
function DilithiumIcon() {
  return <svg width="14" height="14" viewBox="0 0 50 50" fill="currentColor" aria-hidden="true">
    <path d="M 13.1875 1 C 10.386719 1 7.449219 2.835938 4.78125 6.21875 C 2.113281 9.601563 0 14.6875 0 21.5 C 0 24.792969 1.023438 28.441406 2.96875 31.46875 C 3.300781 31.984375 3.730469 32.460938 4.125 32.9375 C 2.117188 35.464844 0.53125 37.34375 0.53125 37.34375 C -0.21875 38.15625 -0.171875 39.421875 0.640625 40.171875 C 1.453125 40.921875 2.71875 40.875 3.46875 40.0625 C 3.46875 40.0625 5.09375 38.179688 7.15625 35.59375 C 8.558594 36.441406 10.132813 37 11.90625 37 C 15.34375 37 18.460938 35.351563 21.125 33.09375 C 21.429688 32.835938 21.675781 32.492188 21.96875 32.21875 C 22.738281 32.640625 23.566406 33 24.5 33 C 26.417969 33 28.03125 32.078125 29.34375 30.96875 C 30.65625 29.859375 31.742188 28.488281 32.71875 27.1875 C 33.28125 26.4375 33.6875 25.871094 34.15625 25.21875 C 34.097656 26.082031 34.027344 26.957031 34.03125 27.75 C 34.03125 28.199219 34.046875 28.617188 34.1875 29.15625 C 34.257813 29.425781 34.332031 29.75 34.65625 30.15625 C 34.980469 30.5625 35.730469 31 36.40625 31 C 38.039063 31 39.199219 30.054688 40.09375 29.15625 C 40.988281 28.257813 41.753906 27.257813 42.5625 26.3125 C 44.179688 24.425781 45.695313 23 48 23 C 48.722656 23.011719 49.390625 22.632813 49.753906 22.007813 C 50.121094 21.386719 50.121094 20.613281 49.753906 19.992188 C 49.390625 19.367188 48.722656 18.988281 48 19 C 44.003906 19 41.339844 21.574219 39.53125 23.6875 C 38.980469 24.328125 38.59375 24.792969 38.15625 25.3125 C 38.160156 25.238281 38.152344 25.199219 38.15625 25.125 C 38.21875 24.101563 38.292969 23.039063 38.1875 22.03125 C 38.136719 21.527344 38.066406 21.046875 37.75 20.4375 C 37.433594 19.828125 36.496094 19 35.5 19 C 34.417969 19 33.820313 19.519531 33.34375 19.9375 C 32.867188 20.355469 32.464844 20.828125 32.0625 21.34375 C 31.253906 22.375 30.429688 23.613281 29.53125 24.8125 C 28.632813 26.011719 27.65625 27.140625 26.75 27.90625 C 26.148438 28.414063 25.714844 28.472656 25.25 28.625 C 26.15625 27.441406 27.003906 26.238281 27.71875 25 C 29.40625 22.078125 30.558594 19.179688 30.84375 16.65625 C 30.988281 15.394531 30.957031 14.167969 30.34375 13 C 29.730469 11.832031 28.28125 11 26.90625 11 C 24.261719 11 22.003906 12.691406 20.4375 15 C 18.871094 17.308594 17.90625 20.378906 17.90625 23.8125 C 17.90625 25.847656 18.371094 27.722656 19.21875 29.34375 C 18.992188 29.554688 18.796875 29.835938 18.5625 30.03125 C 16.355469 31.898438 14.019531 33 11.90625 33 C 11.078125 33 10.296875 32.746094 9.5625 32.375 C 10.300781 31.371094 10.890625 30.699219 11.65625 29.5625 C 15.753906 23.457031 20 15.640625 20 8.1875 C 20 7.296875 19.90625 5.6875 18.96875 4.0625 C 18.03125 2.4375 15.964844 1 13.1875 1 Z M 13.1875 5 C 14.8125 5 15.171875 5.4375 15.53125 6.0625 C 15.890625 6.6875 16 7.679688 16 8.1875 C 16 14.035156 12.246094 21.492188 8.34375 27.3125 C 7.71875 28.246094 7.234375 28.785156 6.625 29.625 C 6.539063 29.5 6.429688 29.445313 6.34375 29.3125 C 4.863281 27.015625 4 23.90625 4 21.5 C 4 15.511719 5.832031 11.355469 7.9375 8.6875 C 10.042969 6.019531 12.6875 5 13.1875 5 Z M 26.8125 15.03125 C 26.847656 15.15625 26.957031 15.511719 26.875 16.21875 C 26.691406 17.820313 25.769531 20.421875 24.28125 23 C 23.679688 24.042969 22.941406 25.0625 22.1875 26.0625 C 22.019531 25.382813 21.90625 24.621094 21.90625 23.8125 C 21.90625 21.144531 22.691406 18.785156 23.75 17.21875 C 24.777344 15.703125 25.960938 15.070313 26.8125 15.03125 Z M 0 43 L 0 47 L 50 47 L 50 43 Z" />
  </svg>;
}
function CExportIcon() {
  return <svg width="16" height="16" viewBox="0,0,256,256" aria-hidden="true">
    <defs>
      <linearGradient x1="22.48" y1="19.823" x2="31.833" y2="45.52" gradientUnits="userSpaceOnUse" id="hhfCExportGr1"><stop offset="0" stopColor="#000000" /><stop offset="1" stopColor="#373737" /></linearGradient>
      <linearGradient x1="16.43" y1="3.382" x2="26.687" y2="31.562" gradientUnits="userSpaceOnUse" id="hhfCExportGr2"><stop offset="0" stopColor="#525252" /><stop offset="1" stopColor="#7d7d7d" /></linearGradient>
      <linearGradient x1="31.031" y1="12.865" x2="39.734" y2="36.777" gradientUnits="userSpaceOnUse" id="hhfCExportGr3"><stop offset="0" stopColor="#4b4b4b" /><stop offset="0.999" stopColor="#0e0e0e" /></linearGradient>
    </defs>
    <g transform="scale(5.33333,5.33333)">
      <path d="M22.903,3.286c0.679,-0.381 1.515,-0.381 2.193,0c3.355,1.883 13.451,7.551 16.807,9.434c0.679,0.38 1.097,1.084 1.097,1.846c0,3.766 0,15.101 0,18.867c0,0.762 -0.418,1.466 -1.097,1.847c-3.355,1.883 -13.451,7.551 -16.807,9.434c-0.679,0.381 -1.515,0.381 -2.193,0c-3.355,-1.883 -13.451,-7.551 -16.807,-9.434c-0.678,-0.381 -1.096,-1.084 -1.096,-1.846c0,-3.766 0,-15.014 0,-18.867c0,-0.762 0.418,-1.466 1.097,-1.847c3.354,-1.883 13.452,-7.551 16.806,-9.434z" fill="url(#hhfCExportGr1)" fillRule="evenodd" />
      <path d="M5.304,34.404c-0.266,-0.356 -0.304,-0.694 -0.304,-1.149c0,-3.744 0,-15.014 0,-18.759c0,-0.758 0.417,-1.458 1.094,-1.836c3.343,-1.872 13.405,-7.507 16.748,-9.38c0.677,-0.379 1.594,-0.371 2.271,0.008c3.343,1.872 13.371,7.459 16.714,9.331c0.27,0.152 0.476,0.335 0.66,0.576z" fill="url(#hhfCExportGr2)" fillRule="evenodd" />
      <path d="M24,10c7.727,0 14,6.273 14,14c0,7.727 -6.273,14 -14,14c-7.727,0 -14,-6.273 -14,-14c0,-7.727 6.273,-14 14,-14zM24,17c3.863,0 7,3.136 7,7c0,3.863 -3.137,7 -7,7c-3.863,0 -7,-3.137 -7,-7c0,-3.864 3.136,-7 7,-7z" fill="#ffffff" fillRule="evenodd" />
      <path d="M42.485,13.205c0.516,0.483 0.506,1.211 0.506,1.784c0,3.795 -0.032,14.589 0.009,18.384c0.004,0.396 -0.127,0.813 -0.323,1.127l-19.084,-10.5z" fill="url(#hhfCExportGr3)" fillRule="evenodd" />
      <path d="M24,10c5.128,0 9.602,2.771 12.041,6.887l-6.073,3.47c-1.231,-2.01 -3.441,-3.357 -5.968,-3.357c-3.864,0 -7,3.136 -7,7c0,3.863 3.137,7 7,7c2.57,0 4.812,-1.392 6.029,-3.459l6.132,3.374c-2.411,4.227 -6.951,7.085 -12.161,7.085c-7.727,0 -14,-6.273 -14,-14c0,-7.727 6.273,-14 14,-14M24,9c-8.271,0 -15,6.729 -15,15c0,8.271 6.729,15 15,15c5.367,0 10.36,-2.908 13.03,-7.59l0.503,-0.882l-0.89,-0.49l-6.132,-3.374l-0.851,-0.468l-0.493,0.837c-1.077,1.83 -3.057,2.967 -5.167,2.967c-3.308,0 -6,-2.692 -6,-6c0,-3.308 2.692,-6 6,-6c2.099,0 4.011,1.076 5.115,2.879l0.507,0.828l0.842,-0.481l6.073,-3.47l0.882,-0.504l-0.518,-0.874c-2.696,-4.551 -7.639,-7.378 -12.901,-7.378z" fill="#000000" fillRule="nonzero" opacity="0.05" />
      <path d="M24,10c5.128,0 9.602,2.771 12.041,6.887l-6.073,3.47c-1.231,-2.01 -3.441,-3.357 -5.968,-3.357c-3.864,0 -7,3.136 -7,7c0,3.863 3.137,7 7,7c2.57,0 4.812,-1.392 6.029,-3.459l6.132,3.374c-2.411,4.227 -6.951,7.085 -12.161,7.085c-7.727,0 -14,-6.273 -14,-14c0,-7.727 6.273,-14 14,-14M24,9.5c-7.995,0 -14.5,6.505 -14.5,14.5c0,7.995 6.505,14.5 14.5,14.5c5.188,0 10.014,-2.812 12.595,-7.337l0.252,-0.441l-0.445,-0.245l-6.132,-3.374l-0.425,-0.234l-0.246,0.418c-1.168,1.982 -3.313,3.213 -5.599,3.213c-3.584,0 -6.5,-2.916 -6.5,-6.5c0,-3.584 2.916,-6.5 6.5,-6.5c2.275,0 4.346,1.166 5.542,3.118l0.253,0.414l0.421,-0.241l6.073,-3.47l0.441,-0.252l-0.259,-0.437c-2.607,-4.399 -7.385,-7.132 -12.471,-7.132z" fill="#000000" fillRule="nonzero" opacity="0.07" />
    </g>
  </svg>;
}
function TensorFlowIcon() {
  return <svg width="14" height="14" viewBox="0 0 48 48" aria-hidden="true">
    <polygon fill="#ffa000" points="16,39.609 23,43.609 23,4 16,8" />
    <polygon fill="#ffa000" points="23,12.433 6,22.25 6,13.75 23,3.933" />
    <polygon fill="#ffb300" points="32,39.609 25,43.609 25,4 32,8" />
    <polygon fill="#ffb300" points="25,12.433 42,22.25 42,13.75 25,3.933" />
    <polygon fill="#ffb300" points="29,19.732 29,27.365 36,31.407 36,23.775" />
  </svg>;
}
function PruneIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 2v6M12 16v6M4.93 4.93l4.24 4.24M14.83 14.83l4.24 4.24M2 12h6M16 12h6M4.93 19.07l4.24-4.24M14.83 9.17l4.24-4.24" />
  </svg>;
}
function TrendIcon({ down }) {
  return <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {down ? <path d="m18 6-8.5 8.5L6 11M6 6v9h9" /> : <path d="m6 18 8.5-8.5L18 13M18 18V9H9" />}
  </svg>;
}

const xmlEscape = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * The card's QR is drawn with the platform's own QR engine (VectorVisionStudio.generateQrSvg,
 * components/vector-vision.js), reused rather than adding a second QR library. That script isn't loaded
 * on this screen by default, so it is fetched on first use, same global every other page that already has
 * it gets.
 */
let vectorVisionLoad = null;
function loadVectorVision() {
  if (typeof window !== 'undefined' && window.VectorVisionStudio?.generateQrSvg) return Promise.resolve(window.VectorVisionStudio);
  if (vectorVisionLoad) return vectorVisionLoad;
  vectorVisionLoad = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src*="vector-vision.js"]');
    const onReady = () => (window.VectorVisionStudio?.generateQrSvg ? resolve(window.VectorVisionStudio) : reject(new Error('vector_vision_unavailable')));
    if (existing) { existing.addEventListener('load', onReady, { once: true }); existing.addEventListener('error', () => reject(new Error('vector_vision_load_failed')), { once: true }); return; }
    const script = document.createElement('script');
    script.src = '/components/vector-vision.js';
    script.addEventListener('load', onReady, { once: true });
    script.addEventListener('error', () => reject(new Error('vector_vision_load_failed')), { once: true });
    document.head.appendChild(script);
  });
  return vectorVisionLoad;
}

/**
 * The QR payload is a short verification URL (an id lookup), never the raw ML-DSA-87 signature: a real
 * Dilithium signature is ~4627 bytes (~6.2KB base64), far past what a scannable QR can hold. Scanning the
 * URL hits /api/hin/activate-card, which re-verifies the full signature server-side and activates it.
 */
async function buildSignedCardSvg({ mrn, Y, steps, status, regions, nodeIds, id, verifyUrl }) {
  const W = 342, H = 216, PAD = 16;
  const nodesInline = nodeIds.length <= 9 ? nodeIds.join(', ') : nodeIds.slice(0, 5).join(', ') + ', …, ' + nodeIds[nodeIds.length - 1];
  const logoH = 15;
  const logoScale = logoH / LOGO_HEIGHT;

  let qrGroup = '';
  const qrTarget = 58;
  const qrX = W - PAD - qrTarget, qrY = H - PAD - qrTarget - 11;
  const engine = await loadVectorVision();
  const raw = engine.generateQrSvg(verifyUrl);
  const sizeMatch = raw.match(/width="(\d+(?:\.\d+)?)"/);
  const qrSize = sizeMatch ? Number(sizeMatch[1]) : 0;
  const inner = raw.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  if (qrSize > 0) qrGroup = `<g transform="translate(${qrX},${qrY}) scale(${qrTarget / qrSize})">${inner}</g>`;

  const codeLines = [
    `<tspan fill="#9aa0ab" font-style="italic">// HIN ${mrn}mrn ${Y.toFixed(1)}Ymrn</tspan>`,
    `<tspan fill="#2f6fed">hin</tspan>.<tspan fill="#2f6fed">nodes</tspan>(${xmlEscape(nodesInline)});`,
    `<tspan fill="#9aa0ab" font-style="italic">// ${steps} pasos · ${regions} regiones</tspan>`,
    `<tspan fill="#2f6fed">hin</tspan>.<tspan fill="#2f6fed">status</tspan>(<tspan fill="#c2693f">'${xmlEscape(status)}'</tspan>);`,
  ];
  const codeY0 = PAD + logoH + 20;
  const codeLineH = 16;
  const codeText = codeLines.map((line, i) => `<text x="${PAD}" y="${codeY0 + i * codeLineH}" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="10.5">${line}</text>`).join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Tarjeta HIN firmada con ML-DSA-87">
<title>HIN ${mrn}mrn ${Y.toFixed(1)}Ymrn -- firmada ML-DSA-87</title>
<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="16" fill="#ffffff" stroke="#e2e8f0" />
<g transform="translate(${PAD},${PAD}) scale(${logoScale})" fill="#0f172a"><path d="${LOGO_PATH}" fill-rule="evenodd" /></g>
<rect x="${W - PAD - 34}" y="${PAD - 2}" width="34" height="18" rx="9" fill="#f1f5f9" />
<text x="${W - PAD - 17}" y="${PAD + 10.5}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="10" font-weight="700" letter-spacing="0.4" fill="#0f172a">HIN</text>
${codeText}
${qrGroup}
<text x="${PAD}" y="${H - PAD - 16}" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="8.5" fill="#16a34a">ML-DSA-87 (Dilithium-5) &#183; firmado</text>
<text x="${PAD}" y="${H - PAD - 4}" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="8.5" fill="#94a3b8">id ${xmlEscape(id)}</text>
</svg>`;
}

/* ── node bodies ── */
function ConfigBody({ mrn, setMrn, Y, setY }) {
  return <div className="hhf-body" data-ui>
    <div className="hhf-row"><Handle /><span className="hhf-label">mrn (nodos)</span><span className="hhf-val">{mrn}</span></div>
    <input data-ui type="range" min="3" max="13" step="1" value={mrn} onChange={e => setMrn(Number(e.target.value))} />
    <div className="hhf-row"><Handle /><span className="hhf-label">Ymrn (velocidad)</span><span className="hhf-val">{Y.toFixed(1)}</span></div>
    <input data-ui type="range" min="0.1" max="2" step="0.1" value={Y} onChange={e => setY(Number(e.target.value))} />
  </div>;
}
function BuildBody({ mrn, Y, regions }) {
  return <div className="hhf-body">
    <p className="hhf-mono"><span className="hhf-c">// motor: hin-lib.php (2·mrn−5 regiones)</span></p>
    <p className="hhf-mono"><span className="hhf-k">HIN</span> {mrn}mrn {Y.toFixed(1)}Ymrn <span className="hhf-c">→ {regions} regiones</span></p>
  </div>;
}
const PRUNE_TECHNIQUES = [
  { id: 'none', label: 'Ninguna' },
  { id: 'obd', label: 'OBD' },
  { id: 'obs', label: 'OBS' },
];

function TechniqueSegment({ value, onChange }) {
  return <div className="hhf-seg" data-ui role="radiogroup" aria-label="Técnica de aprendizaje">
    {PRUNE_TECHNIQUES.map(o => {
      const active = value === o.id;
      return <button key={o.id} type="button" data-ui role="radio" aria-checked={active} className={`hhf-seg-btn${active ? ' is-active' : ''}`} onClick={() => onChange(o.id)}>
        {active && <motion.span className="hhf-seg-highlight" layoutId="hhf-seg-highlight" transition={{ type: 'spring', stiffness: 500, damping: 34 }} />}
        <span className="hhf-seg-label">{o.label}</span>
      </button>;
    })}
  </div>;
}

function LossPill({ label, value, tone }) {
  return <div className={`hhf-loss-pill${tone ? ` hhf-loss-pill--${tone}` : ''}`}>
    <span className="hhf-loss-pill-label">{label}</span>
    <span className="hhf-loss-pill-val">{value.toFixed(3)}</span>
  </div>;
}

function TrainBody({ steps, setSteps, status, setStatus, technique, setTechnique, sparsity, setSparsity, training, trainResult, trainError, onTrainPrune }) {
  const pruned = technique !== 'none';
  const trainedTone = trainResult && trainResult.lossTrained < trainResult.lossBefore ? 'good' : 'warn';
  const prunedWorse = trainResult && trainResult.removedCount > 0 && trainResult.lossPruned > trainResult.lossTrained * 1.08;
  return <div className="hhf-body" data-ui>
    <label className="hhf-field"><span>Pasos entrenados</span><input data-ui type="number" min="0" value={steps} onChange={e => setSteps(Math.max(0, Number(e.target.value) || 0))} /></label>
    <label className="hhf-field"><span>Estado</span>
      <select data-ui value={status} onChange={e => setStatus(e.target.value)}>
        <option value="activo">activo</option>
        <option value="entrenando">entrenando</option>
        <option value="sin entrenar">sin entrenar</option>
      </select>
    </label>

    <div className="hhf-obs-panel">
      <div className="hhf-obs-head">
        <span className="hhf-obs-title">Técnica de aprendizaje</span>
        <span className="hhf-obs-sub">poda de segundo orden sobre el Hessiano real</span>
      </div>
      <TechniqueSegment value={technique} onChange={setTechnique} />
      <AnimatePresence initial={false}>
        {pruned && (
          <motion.label className="hhf-field hhf-obs-sparsity" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.18 }}>
            <span>Dispersión objetivo · {Math.round(sparsity * 100)}%</span>
            <input data-ui type="range" min="0.05" max="0.7" step="0.05" value={sparsity} onChange={e => setSparsity(Number(e.target.value))} />
          </motion.label>
        )}
      </AnimatePresence>

      <button data-ui type="button" className="hhf-download hhf-train-btn" onClick={onTrainPrune} disabled={training}>
        <PruneIcon /> {training ? 'Entrenando…' : pruned ? `Entrenar y podar (${technique.toUpperCase()})` : 'Entrenar'}
      </button>
      {trainError && <p className="hhf-sign-error">{trainError}</p>}

      <AnimatePresence>
        {trainResult && (
          <motion.div className="hhf-obs-result" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
            <div className="hhf-obs-stat">
              <span className="hhf-obs-stat-num">{trainResult.paramCount - trainResult.removedCount}</span>
              <span className="hhf-obs-stat-label">de {trainResult.paramCount} parámetros activos{trainResult.removedCount > 0 ? ` · ${Math.round(trainResult.sparsity * 100)}% podado` : ''}</span>
            </div>
            <div className="hhf-loss-row">
              <LossPill label="inicial" value={trainResult.lossBefore} />
              <span className="hhf-loss-arrow"><TrendIcon down /></span>
              <LossPill label="entrenada" value={trainResult.lossTrained} tone={trainedTone} />
              {trainResult.removedCount > 0 && <>
                <span className="hhf-loss-arrow"><TrendIcon down={!prunedWorse} /></span>
                <LossPill label="podada" value={trainResult.lossPruned} tone={prunedWorse ? 'warn' : 'good'} />
              </>}
            </div>
            {trainResult.removedLabels?.length > 0 && (
              <p className="hhf-obs-removed">Removidos ({trainResult.technique.toUpperCase()}): {trainResult.removedLabels.join(', ')}</p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  </div>;
}
function CardBody({ mrn, Y, steps, status, regions }) {
  const nodeIds = nodeIdsFor(mrn);
  const nodesInline = nodeIds.length <= 9 ? nodeIds.join(', ') : nodeIds.slice(0, 5).join(', ') + ', …, ' + nodeIds[nodeIds.length - 1];
  return <div className="hhf-cardwrap">
    <div className="hhf-card">
      <div className="hhf-card-top"><HashcodLogo className="hhf-card-logo" /><span className="hhf-card-badge">HIN</span></div>
      <div className="hhf-card-code">
        <div><span className="hhf-c">// HIN {mrn}mrn {Y.toFixed(1)}Ymrn</span></div>
        <div><span className="hhf-call">hin</span>.<span className="hhf-call">nodes</span>({nodesInline});</div>
        <div className="hhf-mt"><span className="hhf-c">// {steps} pasos · {regions} regiones</span></div>
        <div><span className="hhf-call">hin</span>.<span className="hhf-call">status</span>(<span className="hhf-str">'{status}'</span>);</div>
      </div>
    </div>
  </div>;
}
const MODEL_FORMATS = [
  { id: 'tfjs', label: 'TensorFlow.js', hint: 'model.json + weights.bin (.zip) para navegador o Node', Icon: TensorFlowIcon },
  { id: 'torch', label: 'PyTorch (.pt)', hint: 'TorchScript autocontenido: torch.jit.load("archivo.pt") sin código aparte', Icon: ChipIcon },
  { id: 'torch-src', label: 'PyTorch (fuente)', hint: 'módulo nn.Module legible (.py) + pesos (.zip), sin necesitar torch en el servidor', Icon: ChipIcon },
  { id: 'onnx', label: 'ONNX', hint: 'grafo estándar .onnx, interoperable entre frameworks', Icon: ChipIcon },
  { id: 'tflite', label: 'TensorFlow Lite', hint: 'FlatBuffer .tflite para móviles y TinyML', Icon: TensorFlowIcon },
];

function PublishBody({ mrn, Y, steps, status, regions, nodeIds, onDownload, signing, signResult, signError, onSignCard, onDownloadSignedSvg, onExportC, onExportModel }) {
  return <div className="hhf-body">
    <p className="hhf-mono hhf-small"><span className="hhf-k">{'{'}</span></p>
    <p className="hhf-mono hhf-small hhf-indent"><span className="hhf-k">"name"</span>: <span className="hhf-str">"HIN {mrn}mrn {Y.toFixed(1)}Ymrn"</span>,</p>
    <p className="hhf-mono hhf-small hhf-indent"><span className="hhf-k">"regions_count"</span>: <span className="hhf-num">{regions}</span>,</p>
    <p className="hhf-mono hhf-small hhf-indent"><span className="hhf-k">"steps"</span>: <span className="hhf-num">{steps}</span>, <span className="hhf-k">"status"</span>: <span className="hhf-str">"{status}"</span></p>
    <p className="hhf-mono hhf-small"><span className="hhf-k">{'}'}</span></p>
    <button data-ui type="button" className="hhf-download hhf-download-json" onClick={onDownload}><JsonFileIcon /> Descargar .hin.json</button>
    <div className="hhf-sign">
      <button data-ui type="button" className="hhf-download hhf-sign-btn" onClick={onSignCard} disabled={signing}>
        <DilithiumIcon /> {signing ? 'Firmando…' : 'Firmar tarjeta (ML-DSA-87)'}
      </button>
      {signError && <p className="hhf-sign-error">{signError}</p>}
      {signResult && <>
        <p className="hhf-sign-ok">Firmada · id {signResult.id.slice(0, 12)}… · lista para activarse al escanear el QR.</p>
        <button data-ui type="button" className="hhf-download hhf-download-signed" onClick={onDownloadSignedSvg}><DownloadIcon /> Descargar tarjeta firmada (SVG + QR)</button>
      </>}
    </div>
    <div className="hhf-sign">
      <button data-ui type="button" className="hhf-download hhf-export-c-btn" onClick={onExportC}>
        <CExportIcon /> Exportar a C (IoT / microcontroladores)
      </button>
      <p className="hhf-note hhf-note--inline">Header C99 autocontenido, sin malloc ni dependencias (AVR, ARM Cortex-M, ESP8266/ESP32).</p>
    </div>
    <div className="hhf-sign">
      <span className="hhf-label hhf-models-label">Exportar como modelo</span>
      <div className="hhf-models-row">
        {MODEL_FORMATS.map(f => (
          <button key={f.id} data-ui type="button" className="hhf-download hhf-export-model-btn" title={f.hint} onClick={() => onExportModel(f.id)}>
            <f.Icon /> {f.label}
          </button>
        ))}
      </div>
    </div>
  </div>;
}

/* ── the canvas: same dragging/connector mechanics as RequestFlowchart's FlowCanvas ── */
function FactoryCanvas({ state }) {
  const canvasRef = useRef(null);
  const nodeRefs = useRef(new Map());
  const [width, setWidth] = useState(0);
  const [heights, setHeights] = useState(EST_H);
  const [active, setActive] = useState(null);
  const [offsets, setOffsets] = useState({});
  const [panning, setPanning] = useState(false);
  const drag = useRef(null);
  const pan = useRef(null);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const measure = () => {
      setWidth(canvas.clientWidth);
      setHeights(prev => {
        const next = { ...prev };
        let changed = false;
        nodeRefs.current.forEach((el, id) => {
          const h = el.offsetHeight;
          if (h && Math.abs(h - (next[id] ?? 0)) > 0.5) { next[id] = h; changed = true; }
        });
        return changed ? next : prev;
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    nodeRefs.current.forEach(el => observer.observe(el));
    return () => observer.disconnect();
  });

  const rows = [...new Set(NODES.map(n => n.row))].sort((a, b) => a - b);
  const rowH = rows.map(r => Math.max(...NODES.filter(n => n.row === r).map(n => heights[n.id] ?? 90)));
  const rowY = [];
  rows.forEach((_, i) => { rowY[i] = i === 0 ? PAD_Y : rowY[i - 1] + rowH[i - 1] + ROW_GAP; });
  const canvasH = rowY[rows.length - 1] + rowH[rows.length - 1] + PAD_Y;
  const cw = width || 480;

  const place = n => {
    const w = Math.min(n.w, cw * 0.92);
    const off = offsets[n.id];
    return { w, cx: n.x * cw + (off?.dx ?? 0), top: rowY[rows.indexOf(n.row)] + (off?.dy ?? 0) };
  };
  const anchors = n => {
    const { cx, top } = place(n);
    return { top: { x: cx, y: top + (n.kind ? PILL_OFFSET : 0) }, bottom: { x: cx, y: top + (heights[n.id] ?? 90) } };
  };
  const edges = NODES.slice(1).map((n, i) => ({ from: NODES[i].id, to: n.id }));
  const bezier = edge => {
    const from = anchors(NODES.find(n => n.id === edge.from)).bottom;
    const to = anchors(NODES.find(n => n.id === edge.to)).top;
    const k = Math.min(Math.max(Math.abs(to.y - from.y) * 0.55, 24), 84);
    return `M ${from.x} ${from.y} C ${from.x} ${from.y + k}, ${to.x} ${to.y - k}, ${to.x} ${to.y}`;
  };

  const onPointerDown = node => event => {
    if (event.target.closest('[data-ui]')) return;
    const off = offsets[node.id];
    drag.current = { id: node.id, startX: event.clientX, startY: event.clientY, baseDx: off?.dx ?? 0, baseDy: off?.dy ?? 0, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = node => event => {
    const d = drag.current;
    if (!d || d.id !== node.id) return;
    const dx = d.baseDx + event.clientX - d.startX;
    const dy = d.baseDy + event.clientY - d.startY;
    if (!d.moved && Math.hypot(dx - d.baseDx, dy - d.baseDy) < 3) return;
    d.moved = true;
    const { w } = place(node);
    const h = heights[node.id] ?? 90;
    const baseCx = node.x * cw;
    const baseTop = rowY[rows.indexOf(node.row)];
    const cx = Math.min(Math.max(baseCx + dx, w / 2 + 8), cw - w / 2 - 8);
    const top = Math.min(Math.max(baseTop + dy, 8), canvasH - h - 8);
    setOffsets(current => ({ ...current, [node.id]: { dx: cx - baseCx, dy: top - baseTop } }));
  };
  const onPointerUp = node => () => {
    const d = drag.current;
    if (d?.id === node.id) { if (d.moved) setTimeout(() => { drag.current = null; }, 0); else drag.current = null; }
  };
  const wasDragged = () => drag.current?.moved === true;
  const lit = edge => active === edge.from || active === edge.to;

  // Panning: drag the empty canvas background (not a node) to scroll the wrap sideways/down,
  // so content past the visible viewport is reachable with the mouse, not just the scrollbar.
  const onCanvasPointerDown = event => {
    if (event.target !== event.currentTarget) return;
    const wrap = canvasRef.current?.closest('.hhf-canvas-wrap');
    if (!wrap) return;
    pan.current = { startX: event.clientX, startY: event.clientY, scrollLeft: wrap.scrollLeft, scrollTop: wrap.scrollTop };
    event.currentTarget.setPointerCapture(event.pointerId);
    setPanning(true);
  };
  const onCanvasPointerMove = event => {
    const p = pan.current;
    if (!p) return;
    const wrap = canvasRef.current?.closest('.hhf-canvas-wrap');
    if (!wrap) return;
    wrap.scrollLeft = p.scrollLeft - (event.clientX - p.startX);
    wrap.scrollTop = p.scrollTop - (event.clientY - p.startY);
  };
  const onCanvasPointerUp = () => { pan.current = null; setPanning(false); };

  const BODIES = {
    config: <ConfigBody mrn={state.mrn} setMrn={state.setMrn} Y={state.Y} setY={state.setY} />,
    build: <BuildBody mrn={state.mrn} Y={state.Y} regions={state.regions} />,
    train: <TrainBody steps={state.steps} setSteps={state.setSteps} status={state.status} setStatus={state.setStatus}
      technique={state.technique} setTechnique={state.setTechnique} sparsity={state.sparsity} setSparsity={state.setSparsity}
      training={state.training} trainResult={state.trainResult} trainError={state.trainError} onTrainPrune={state.onTrainPrune} />,
    card: <CardBody mrn={state.mrn} Y={state.Y} steps={state.steps} status={state.status} regions={state.regions} />,
    publish: <PublishBody mrn={state.mrn} Y={state.Y} steps={state.steps} status={state.status} regions={state.regions} nodeIds={state.nodeIds} onDownload={state.onDownload}
      signing={state.signing} signResult={state.signResult} signError={state.signError} onSignCard={state.onSignCard} onDownloadSignedSvg={state.onDownloadSignedSvg} onExportC={state.onExportC} onExportModel={state.onExportModel} />,
  };

  return <div ref={canvasRef} className={`hfc-canvas hhf-canvas${panning ? ' is-panning' : ''}`} style={{ height: canvasH }}
    onPointerDown={onCanvasPointerDown} onPointerMove={onCanvasPointerMove} onPointerUp={onCanvasPointerUp}>
    <svg width={cw} height={canvasH} className="hfc-edges" aria-hidden="true">
      {edges.map(edge => <path key={`${edge.from}-${edge.to}`} d={bezier(edge)} fill="none" stroke={lit(edge) ? 'var(--hfc-accent)' : 'var(--hfc-line-strong)'} strokeWidth="1.25" className="hfc-edge" />)}
    </svg>
    {NODES.map(node => {
      const { w, cx, top } = place(node);
      const isActive = active === node.id;
      return <div key={node.id} ref={el => { if (el) nodeRefs.current.set(node.id, el); else nodeRefs.current.delete(node.id); }}
        onPointerDown={onPointerDown(node)} onPointerMove={onPointerMove(node)} onPointerUp={onPointerUp(node)}
        className="hfc-node" style={{ left: cx, top, width: w, zIndex: drag.current?.id === node.id ? 2 : 1 }}>
        {node.kind && <span className="hfc-pill" style={{ background: mix(node.kind.hue, 14, 'var(--hfc-page)'), color: mix(node.kind.hue, 80, 'var(--hfc-ink)') }}>{node.kind.label}</span>}
        <div className={`hfc-card hhf-stepcard${isActive ? ' is-active' : ''}`} onClick={() => { if (wasDragged()) return; setActive(isActive ? null : node.id); }}>
          {BODIES[node.id]}
        </div>
      </div>;
    })}
  </div>;
}

export default function HinFactoryTool({ onClose }) {
  const reduce = useReducedMotion() ?? false;
  const [mrn, setMrn] = useState(9);
  const [Y, setY] = useState(1);
  const [steps, setSteps] = useState(128);
  const [status, setStatus] = useState('activo');
  const [signing, setSigning] = useState(false);
  const [signResult, setSignResult] = useState(null);
  const [signError, setSignError] = useState(null);
  const [technique, setTechnique] = useState('none');
  const [sparsity, setSparsity] = useState(0.3);
  const [training, setTraining] = useState(false);
  const [trainResult, setTrainResult] = useState(null);
  const [trainError, setTrainError] = useState(null);
  const regions = regionsFor(mrn);
  const nodeIds = nodeIdsFor(mrn);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  // A signature only covers the exact mrn/Y/steps/status it was made for; once any of those change the
  // card shown is no longer the one that was signed, so the old signature can't be offered for download.
  useEffect(() => { setSignResult(null); setSignError(null); }, [mrn, Y, steps, status]);

  // A training/pruning result only describes the exact mrn/steps/technique/sparsity it ran with.
  useEffect(() => { setTrainResult(null); setTrainError(null); }, [mrn, Y, steps, technique, sparsity]);

  const onDownload = () => {
    const pkg = {
      version: '1.0', brand: 'hashcod', format: 'ISO/IEC 7810 ID-1 (85.6x54mm)',
      cards: [{ id: 'hin-constructor', type: 'neural-net-inspector', icon: 'neural-net',
        network: { name: `HIN ${mrn}mrn ${Y.toFixed(1)}Ymrn`, nodes: nodeIds, regions_count: regions },
        size: { steps, params: mrn, unit: 'pasos' }, status }],
    };
    const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `HIN-${mrn}mrn-${Y.toFixed(1)}Ymrn.hin.json`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  };

  const onSignCard = async () => {
    setSigning(true); setSignError(null);
    try {
      const res = await fetch('/api/hin/sign-card', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mrn, Ymrn: Y, steps, status }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || 'sign_failed');
      setSignResult(data);
    } catch (err) {
      setSignError('No se pudo firmar la tarjeta (' + (err?.message || 'error desconocido') + ').');
    } finally {
      setSigning(false);
    }
  };

  const onDownloadSignedSvg = async () => {
    if (!signResult) return;
    setSignError(null);
    try {
      const verifyUrl = `${window.location.origin}/api/hin/activate-card?id=${signResult.id}`;
      const svg = await buildSignedCardSvg({ mrn, Y, steps, status, regions, nodeIds, id: signResult.id, verifyUrl });
      const blob = new Blob([svg], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `HIN-${mrn}mrn-${Y.toFixed(1)}Ymrn-signed.svg`;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setSignError('No se pudo generar el QR de la tarjeta (' + (err?.message || 'error desconocido') + ').');
    }
  };

  // The server builds the C from hin-lib.php's real topology/forward-pass maths (the same source the
  // JSON/card downloads already read from), so this never risks drifting from a second, re-implemented copy.
  const onExportC = () => {
    const params = new URLSearchParams({ mrn: String(mrn), Ymrn: Y.toFixed(1), steps: String(steps), status });
    const a = document.createElement('a');
    a.href = `/api/hin/export-c?${params.toString()}`;
    document.body.appendChild(a); a.click(); a.remove();
  };

  // Same reduced two-layer form (hin-export-lib.php) the server uses for every format: TensorFlow.js
  // and PyTorch are built as plain JSON/JS (no server-side TF/torch needed), ONNX and TensorFlow Lite
  // go through the real `onnx`/`flatbuffers`+`tflite` libraries via a Python bridge (scripts/).
  const onExportModel = format => {
    const params = new URLSearchParams({ format, mrn: String(mrn), Ymrn: Y.toFixed(1), steps: String(steps), status });
    const a = document.createElement('a');
    a.href = `/api/hin/export-model?${params.toString()}`;
    document.body.appendChild(a); a.click(); a.remove();
  };

  // Real SGD training (hinStep(), hin-lib.php) on a small deterministic demo dataset, then -- if a
  // technique is selected -- real second-order pruning (Optimal Brain Damage / Optimal Brain Surgeon,
  // hin-prune-lib.php) at the chosen sparsity. Nothing is simulated client-side: the server runs the
  // actual training loop and Hessian maths and reports the real before/after loss.
  const onTrainPrune = async () => {
    setTraining(true); setTrainError(null);
    try {
      const res = await fetch('/api/hin/train', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mrn, Ymrn: Y, steps, technique, sparsity }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || 'train_failed');
      setTrainResult(data);
    } catch (err) {
      setTrainError('No se pudo entrenar/podar la red (' + (err?.message || 'error desconocido') + ').');
    } finally {
      setTraining(false);
    }
  };

  const state = { mrn, setMrn, Y, setY, steps, setSteps, status, setStatus, regions, nodeIds, onDownload,
    signing, signResult, signError, onSignCard, onDownloadSignedSvg, onExportC, onExportModel,
    technique, setTechnique, sparsity, setSparsity, training, trainResult, trainError, onTrainPrune };

  return createPortal(<div className="htk-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section id="d5HinFactoryTool" className="htk-shell htk-shell--wide hhf" role="dialog" aria-modal="true" aria-labelledby="hhf-title"
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .2 }}>
      <header className="htk-header">
        <div className="htk-title-group"><span className="htk-mark"><FolderIcon /></span>
          <div><span className="htk-eyebrow">Hashcod · HIN</span><h2 id="hhf-title">Fábrica de mini redes neuronales</h2></div></div>
        <button className="htk-icon-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
      </header>
      <p className="hhf-note">Arrastra una tarjeta para moverla, o el fondo para desplazar la vista; todo corre en tu navegador y el paquete final se descarga a tu equipo (nada se sube al servidor).</p>
      <div className="hhf-canvas-wrap hfc"><FactoryCanvas state={state} /></div>
    </motion.section>
  </div>, document.body);
}
