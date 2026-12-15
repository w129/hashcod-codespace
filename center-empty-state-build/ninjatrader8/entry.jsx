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

  const parseBars = (selector) => {
    const out = [];
    root.querySelectorAll(selector).forEach((details) => {
      const n = details.querySelector('.index')?.textContent?.trim() || String(out.length + 1);
      const title = details.querySelector('summary strong')?.textContent?.trim() || '';
      const about = details.querySelector('summary .about')?.textContent?.trim() || '';
      const code = details.querySelector('pre')?.textContent || '';
      const lineCount = code ? code.split(/\r?\n/).length : 0;
      out.push({ n, title, about, code, lineCount });
    });
    return out;
  };

  const bars = parseBars('details.bar');
  const propGuardBars = parseBars('details.bar-pg');
  const v2Bars = parseBars('details.bar-v2');

  const shadowUnlocked = root.getAttribute('data-nt8-shadow-unlocked') === '1';
  const barsCount = Number(root.getAttribute('data-nt8-bars-count') || bars.length || 9);
  const propGuardBarsCount = Number(
    root.getAttribute('data-nt8-propguard-bars-count') || propGuardBars.length || 9
  );
  const v2BarsCount = Number(root.getAttribute('data-nt8-v2-bars-count') || v2Bars.length || 9);
  const v2WhatsappUrl = root.getAttribute('data-nt8-v2-whatsapp-url') || '';
  const whatsappUrl = root.getAttribute('data-nt8-whatsapp-url') || '';
  const propGuardWhatsappUrl = root.getAttribute('data-nt8-propguard-whatsapp-url') || '';
  let profiles = [];
  try {
    const rawProfiles = root.getAttribute('data-nt8-profiles');
    if (rawProfiles) profiles = JSON.parse(rawProfiles);
  } catch (_) {
    profiles = [];
  }
  if (!Array.isArray(profiles)) profiles = [];

  return {
    scripts,
    categories,
    bars,
    propGuardBars,
    v2Bars,
    shadowUnlocked,
    barsCount,
    propGuardBarsCount,
    v2BarsCount,
    whatsappUrl,
    propGuardWhatsappUrl,
    v2WhatsappUrl,
    profiles,
  };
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
  const {
    scripts,
    categories,
    bars,
    propGuardBars,
    v2Bars,
    shadowUnlocked,
    barsCount,
    propGuardBarsCount,
    v2BarsCount,
    whatsappUrl,
    propGuardWhatsappUrl,
    v2WhatsappUrl,
    profiles,
  } = readInitialData(root);
  createRoot(root).render(
    <NinjaTraderApp
      initialScripts={scripts}
      initialCategories={categories}
      initialBars={bars}
      initialPropGuardBars={propGuardBars}
      initialV2Bars={v2Bars}
      initialV2BarsCount={v2BarsCount}
      v2WhatsappUrl={v2WhatsappUrl}
      initialShadowUnlocked={shadowUnlocked}
      initialBarsCount={barsCount}
      initialPropGuardBarsCount={propGuardBarsCount}
      initialTheme={initialTheme}
      whatsappUrl={whatsappUrl}
      propGuardWhatsappUrl={propGuardWhatsappUrl}
      cspNonce={cspNonce}
      initialProfiles={profiles}
    />
  );
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mount, { once: true });
} else {
  mount();
}
