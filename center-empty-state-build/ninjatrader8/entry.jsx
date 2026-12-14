import React from 'react';
import { createRoot } from 'react-dom/client';
import { NinjaTraderApp } from './NinjaTraderApp.jsx';

function readInitialData(root) {
  let scripts = [];
  try {
    const raw = root.getAttribute('data-nt8-scripts');
    if (raw) scripts = JSON.parse(raw);
  } catch (_) {
    scripts = [];
  }

  const bars = [];
  root.querySelectorAll('details.bar').forEach((details) => {
    const n = details.querySelector('.index')?.textContent?.trim() || String(bars.length + 1);
    const title = details.querySelector('summary strong')?.textContent?.trim() || '';
    const about = details.querySelector('summary .about')?.textContent?.trim() || '';
    const code = details.querySelector('pre')?.textContent || '';
    const lineCount = code ? code.split(/\r?\n/).length : 0;
    bars.push({ n, title, about, code, lineCount });
  });

  return { scripts, bars };
}

function mount() {
  const root = document.getElementById('nt8-root');
  if (!root) return;
  const cspNonce = root.getAttribute('data-csp-nonce') || '';
  const { scripts, bars } = readInitialData(root);
  createRoot(root).render(
    <NinjaTraderApp initialScripts={scripts} initialBars={bars} cspNonce={cspNonce} />
  );
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mount, { once: true });
} else {
  mount();
}
