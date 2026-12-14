import React from 'react';
import { createRoot } from 'react-dom/client';
import { NinjaTraderApp } from './NinjaTraderApp.jsx';

function readInitialData(root) {
  let scripts = [];
  let categories = [];
  try {
    const raw = root.getAttribute('data-nt8-scripts');
    if (raw) scripts = JSON.parse(raw);
  } catch (_) {
    scripts = [];
  }
  try {
    const rawCats = root.getAttribute('data-nt8-categories');
    if (rawCats) categories = JSON.parse(rawCats);
  } catch (_) {
    categories = [];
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

  return { scripts, categories, bars };
}

function mount() {
  const root = document.getElementById('nt8-root');
  if (!root) return;
  const cspNonce = root.getAttribute('data-csp-nonce') || '';
  const { scripts, categories, bars } = readInitialData(root);
  createRoot(root).render(
    <NinjaTraderApp
      initialScripts={scripts}
      initialCategories={categories}
      initialBars={bars}
      cspNonce={cspNonce}
    />
  );
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mount, { once: true });
} else {
  mount();
}
