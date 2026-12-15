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

  const shadowUnlocked = root.getAttribute('data-nt8-shadow-unlocked') === '1';
  const barsCount = Number(root.getAttribute('data-nt8-bars-count') || bars.length || 9);
  const whatsappUrl = root.getAttribute('data-nt8-whatsapp-url') || '';

  return { scripts, categories, bars, shadowUnlocked, barsCount, whatsappUrl };
}

function readInitialTheme() {
  try {
    const saved = window.localStorage.getItem('nt8-theme');
    if (saved === 'dark' || saved === 'light') return saved;
  } catch (_) {
    // Ignore storage access restrictions.
  }
  return 'light';
}

function applyDocumentTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', next === 'dark' ? '#09090b' : '#ffffff');
  }
}

function mount() {
  const root = document.getElementById('nt8-root');
  if (!root) return;
  const initialTheme = readInitialTheme();
  applyDocumentTheme(initialTheme);
  const cspNonce = root.getAttribute('data-csp-nonce') || '';
  const { scripts, categories, bars, shadowUnlocked, barsCount, whatsappUrl } =
    readInitialData(root);
  createRoot(root).render(
    <NinjaTraderApp
      initialScripts={scripts}
      initialCategories={categories}
      initialBars={bars}
      initialShadowUnlocked={shadowUnlocked}
      initialBarsCount={barsCount}
      initialTheme={initialTheme}
      whatsappUrl={whatsappUrl}
      cspNonce={cspNonce}
    />
  );
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mount, { once: true });
} else {
  mount();
}
