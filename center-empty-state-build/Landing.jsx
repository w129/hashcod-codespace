import React, { useEffect, useState } from 'react';
import './landing.css';

// Public visitor-only introduction (second screen after #hashcodPlatformIntro).
// The authenticated platform is not changed.
const DISMISSED_KEY = 'hashcodLandingDone';
export const START_MODE_KEY = 'hashcodAuthStartMode';

const HERO_ART_SRC = '/assets/landing/hashcod-neoclassical-hero.webp';

function isPlatformIntroActive() {
  if (typeof document === 'undefined') return false;
  const intro = document.getElementById('hashcodPlatformIntro');
  return Boolean(intro && !intro.classList.contains('is-leaving'));
}

function go(mode) {
  try {
    sessionStorage.setItem(DISMISSED_KEY, '1');
    sessionStorage.setItem(START_MODE_KEY, mode);
  } catch (_) {
    // Storage can be disabled; still open the existing authentication flow.
  }
  window.dispatchEvent(new CustomEvent('hashcod:landing-done', { detail: { mode } }));
}

function scrollToSection(id) {
  const el = document.getElementById(id);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** Monochrome Hashcod Codespace geometric mark (adapted from favicon.svg). */
function HashcodMark({ className = 'hlp-brand-mark' }) {
  return (
    <svg className={className} viewBox="0 0 512 512" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M128 344H80C60.118 344 44 327.882 44 308V104C44 84.118 60.118 68 80 68H432C451.882 68 468 84.118 468 104V308C468 327.882 451.882 344 432 344H384"
        stroke="currentColor"
        strokeWidth="38"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M247.5 278.5C251.2 272.1 260.8 272.1 264.5 278.5L380.5 448.2C384.5 454.9 379.7 460 372 460H140C132.3 460 127.5 454.9 131.5 448.2L247.5 278.5Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** Minimal geometric icons for the cryptographic standards strip. */
function StandardIcon({ kind }) {
  switch (kind) {
    case 'mldsa':
      return (
        <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M9 1.75L15 4.25V8.9C15 12.6 12.4 15.4 9 16.5C5.6 15.4 3 12.6 3 8.9V4.25L9 1.75Z" stroke="currentColor" strokeWidth="1.5" />
          <path d="M6.5 9L8.2 10.7L11.8 7.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'sha':
      return (
        <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <rect x="3" y="3" width="12" height="12" rx="2" stroke="currentColor" strokeWidth="1.5" />
          <path d="M7 6.5V11.5M11 6.5V11.5M5.8 8.2H12.2M5.8 9.8H12.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );
    case 'aes':
      return (
        <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <rect x="4" y="8" width="10" height="7" rx="1.6" stroke="currentColor" strokeWidth="1.5" />
          <path d="M6.5 8V5.8C6.5 4.4 7.6 3.3 9 3.3C10.4 3.3 11.5 4.4 11.5 5.8V8" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case 'merkle':
      return (
        <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <circle cx="9" cy="4" r="2" fill="currentColor" />
          <circle cx="4.5" cy="13.5" r="2" fill="currentColor" />
          <circle cx="13.5" cy="13.5" r="2" fill="currentColor" />
          <path d="M8.1 5.7L5.4 11.7M9.9 5.7L12.6 11.7" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
    case 'webauthn':
      return (
        <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <circle cx="7" cy="9" r="3.2" stroke="currentColor" strokeWidth="1.5" />
          <path d="M10.2 9H15.5M13.5 9V11.4M15.2 9V10.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case 'vault':
      return (
        <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <polygon points="9,2 15.2,5.5 15.2,12.5 9,16 2.8,12.5 2.8,5.5" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="9" cy="9" r="2.2" fill="currentColor" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2.5 2.5" />
          <circle cx="9" cy="9" r="2.2" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
  }
}

const STANDARDS = [
  { id: 'mldsa', label: 'ML-DSA-87', faded: true },
  { id: 'sha', label: 'SHA-512', faded: false },
  { id: 'aes', label: 'AES-GCM', faded: false },
  { id: 'merkle', label: 'Merkle Seal', faded: false },
  { id: 'webauthn', label: 'WebAuthn', faded: false },
  { id: 'vault', label: 'Token Vault', faded: false },
  { id: 'zerotrust', label: 'Zero-Trust', faded: true },
];

// Segmented vertical bars for Card 1 ("Tokenization Coverage").
const COVERAGE_BARS = [
  ...Array.from({ length: 7 }, (_, i) => ({ key: `d-${i}`, group: 'draft' })),
  ...Array.from({ length: 9 }, (_, i) => ({ key: `h-${i}`, group: 'hash' })),
  ...Array.from({ length: 4 }, (_, i) => ({ key: `a-${i}`, group: 'audit' })),
  ...Array.from({ length: 8 }, (_, i) => ({ key: `t-${i}`, group: 'token' })),
];

export default function Landing({ onDone }) {
  useEffect(() => {
    const prevOverflow = document.getElementById('hashcodPlatformIntro') ? '' : document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.documentElement.classList.add('hlp-open');
    const done = () => onDone?.();
    window.addEventListener('hashcod:landing-done', done);
    return () => {
      document.documentElement.style.overflow = prevOverflow;
      document.documentElement.classList.remove('hlp-open');
      window.removeEventListener('hashcod:landing-done', done);
    };
  }, [onDone]);

  return (
    <div
      className="hlp hdf-landing"
      role="region"
      aria-label="Hashcod Codespace introduction"
      tabIndex={-1}
    >
      {/* ── HERO BAND: Deep oxblood → crimson → fiery vermilion → warm peach ── */}
      <section className="hlp-hero-band">
        <div className="hlp-ascii-layer" aria-hidden="true" />

        <div className="hlp-frame hlp-frame--hero">
          {/* Top Navigation Bar */}
          <header className="hlp-nav">
            <a
              href="#hlp-top"
              className="hlp-brand"
              aria-label="Hashcod Codespace — PSOT Registro de comprobación"
              onClick={(e) => { e.preventDefault(); }}
            >
              <img
                src="/assets/brand/hashcod-codespace-logo.png"
                width="519"
                height="142"
                alt="Hashcod Codespace"
                className="hlp-brand-logo"
                decoding="async"
              />
              <span className="hlp-brand-psot-lockup" aria-hidden="true">
                <span className="hlp-brand-psot-badge">PSOT</span>
                <span className="hlp-brand-psot-label">Registro de comprobación</span>
              </span>
            </a>

            <nav className="hlp-nav-links" aria-label="Primary">
              <button type="button" className="hlp-nav-link" onClick={() => scrollToSection('hlp-overview')}>
                Platform
              </button>
              <button type="button" className="hlp-nav-link" onClick={() => scrollToSection('hlp-tokenization')}>
                Tokenization
              </button>
              <button type="button" className="hlp-nav-link" onClick={() => scrollToSection('hlp-security')}>
                Security
              </button>
              <a className="hlp-nav-link" href="/docs">
                Docs
              </a>
              <button type="button" className="hlp-nav-cta" onClick={() => go('signup')}>
                <span aria-hidden="true">→</span> Start free
              </button>
            </nav>
          </header>

          {/* Hero Split Stage */}
          <main id="hlp-top" className="hlp-hero-stage">
            <div className="hlp-hero-art" aria-hidden="true">
              <img
                src={HERO_ART_SRC}
                alt=""
                loading="eager"
                decoding="async"
                className="hlp-hero-sculpture"
              />
            </div>

            <div className="hlp-hero-copy">
              <div className="hlp-eyebrow">
                <span>Secured by</span>
                <span className="hlp-eyebrow-badge" aria-hidden="true">PQ</span>
                <span>ML-DSA-87 · SHA-512</span>
              </div>

              <h1 className="hlp-h1">
                <span className="hlp-h1-bright">Ensure quality &amp; tokenization</span>{' '}
                <span className="hlp-h1-muted">in what you create with AI.</span>
              </h1>

              <p className="hlp-subtitle">
                Hashcod Codespace validates, seals, and tokenizes AI-built platforms with post-quantum cryptography and deterministic custody.
              </p>

              <div className="hlp-actions">
                <button
                  type="button"
                  className="hlp-btn hlp-btn--ghost"
                  onClick={() => go('login')}
                >
                  <span className="hlp-btn-arrow" aria-hidden="true">→</span>
                  <span>Sign in</span>
                </button>
                <button
                  type="button"
                  className="hlp-btn hlp-btn--solid"
                  onClick={() => go('signup')}
                >
                  <span className="hlp-btn-arrow" aria-hidden="true">→</span>
                  <span>Create account</span>
                </button>
              </div>
            </div>
          </main>
        </div>
      </section>

      {/* ── LOWER EDITORIAL BAND: Warm pale peach canvas ── */}
      <div className="hlp-lower-band">
        <div className="hlp-frame hlp-frame--lower">
          {/* Cryptographic & Architecture Standards Strip */}
          <section className="hlp-standards" aria-label="Cryptographic standards">
            <p className="hlp-standards-caption">
              Built on deterministic custody &amp; post-quantum standards
            </p>
            <ul className="hlp-standards-row">
              {STANDARDS.map((item) => (
                <li
                  key={item.id}
                  className={`hlp-standard-item${item.faded ? ' is-faded' : ''}`}
                >
                  <StandardIcon kind={item.id} />
                  <span>{item.label}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* Platform Overview Section */}
          <section id="hlp-overview" className="hlp-overview" aria-labelledby="hlp-overview-title">
            <div className="hlp-section-pill">
              <HashcodMark className="hlp-pill-mark" />
              <span>Platform Overview</span>
            </div>

            <h2 id="hlp-overview-title" className="hlp-h2">
              <span className="hlp-h2-dark">Everything you need</span>{' '}
              <span className="hlp-h2-muted">to</span>
              <br />
              <span className="hlp-h2-muted">validate &amp; tokenize AI work.</span>
            </h2>

            <div className="hlp-cards-grid">
              {/* Card 1: AI Tokenization & Seal */}
              <article id="hlp-tokenization" className="hlp-card">
                <div className="hlp-card-stage" aria-hidden="true">
                  <div className="hlp-mock-chart">
                    <div className="hlp-mock-top">
                      <span className="hlp-mock-title">Tokenization Coverage</span>
                      <span className="hlp-mock-dots">···</span>
                    </div>

                    <div className="hlp-chart-markers">
                      <span className="hlp-pill-stat" style={{ left: '4%' }}>
                        <i className="hlp-dot hlp-dot--white" /> 26%
                      </span>
                      <span className="hlp-pill-stat" style={{ left: '29%' }}>
                        <i className="hlp-dot hlp-dot--peach" /> 33%
                      </span>
                      <span className="hlp-pill-stat" style={{ left: '61%' }}>
                        <i className="hlp-dot hlp-dot--fire" /> 13%
                      </span>
                      <span className="hlp-pill-stat" style={{ left: '78%' }}>
                        <i className="hlp-dot hlp-dot--rose" /> 28%
                      </span>
                    </div>

                    <div className="hlp-chart-bars">
                      {COVERAGE_BARS.map((bar) => (
                        <span key={bar.key} className={`hlp-bar hlp-bar--${bar.group}`} />
                      ))}
                    </div>

                    <div className="hlp-chart-legend">
                      <span><i className="hlp-swatch hlp-dot--white" /> Drafted</span>
                      <span><i className="hlp-swatch hlp-dot--peach" /> Hashing</span>
                      <span><i className="hlp-swatch hlp-dot--fire" /> Audited</span>
                      <span><i className="hlp-swatch hlp-dot--rose" /> Tokenized</span>
                    </div>
                  </div>
                </div>
                <h3 className="hlp-card-title">AI Tokenization &amp; Seal</h3>
                <p className="hlp-card-desc">
                  Seal every AI-generated platform with deterministic SHA-512 Merkle roots and verifiable token custody.
                </p>
              </article>

              {/* Card 2: Post-Quantum Verification */}
              <article id="hlp-security" className="hlp-card">
                <div className="hlp-card-stage" aria-hidden="true">
                  <div className="hlp-mock-kanban">
                    <div className="hlp-kb-header">
                      <span className="hlp-kb-count">87</span>
                      <span className="hlp-kb-label">ML-DSA-87 Active</span>
                      <span className="hlp-kb-plus">+</span>
                    </div>

                    <div className="hlp-kb-card">
                      <div className="hlp-kb-meta">
                        <span>Verified: SHA-512</span>
                        <span>···</span>
                      </div>
                      <div className="hlp-kb-name">
                        <span className="hlp-kb-flag" />
                        <strong>Deterministic Audit</strong>
                      </div>
                      <div className="hlp-kb-sub">Hashcod Seal Engine</div>
                      <div className="hlp-kb-prog-row">
                        <span>Integrity</span>
                        <strong>98%</strong>
                      </div>
                      <div className="hlp-kb-bar">
                        <span style={{ width: '98%' }} />
                      </div>
                      <div className="hlp-kb-foot">
                        <span className="hlp-kb-seal-badge">
                          <HashcodMark className="hlp-kb-seal-mark" />
                        </span>
                        <span className="hlp-kb-stats">12 files · 4 seals</span>
                      </div>
                    </div>

                    <div className="hlp-kb-card hlp-kb-card--peek">
                      <div className="hlp-kb-meta">
                        <span>Custody: AES-256-GCM</span>
                        <span>···</span>
                      </div>
                    </div>
                  </div>
                </div>
                <h3 className="hlp-card-title">Post-Quantum Verification</h3>
                <p className="hlp-card-desc">
                  Protect repositories and releases with NIST ML-DSA-87 signatures, WebAuthn keys, and isolated vaults.
                </p>
              </article>

              {/* Card 3: Deterministic Custody */}
              <article className="hlp-card">
                <div className="hlp-card-stage" aria-hidden="true">
                  <div className="hlp-mock-timeline">
                    <div className="hlp-tl-head">Custody Timeline</div>
                    <div className="hlp-tl-cols">
                      <span>S1</span>
                      <span>S2</span>
                      <span>S3</span>
                      <span>S4</span>
                      <span className="is-active">S5</span>
                    </div>

                    <div className="hlp-tl-rows">
                      <div className="hlp-tl-item" style={{ left: '4%', width: '62%' }}>
                        <span className="hlp-tl-tag">S1</span>
                        <span>Source Snapshot</span>
                      </div>
                      <div className="hlp-tl-item" style={{ left: '34%', width: '64%' }}>
                        <span className="hlp-tl-tag is-dark">S3</span>
                        <span>SHA-512 Merkle Tree</span>
                      </div>
                      <div className="hlp-tl-item" style={{ left: '28%', width: '58%' }}>
                        <span className="hlp-tl-tag is-soft">S3</span>
                        <span>ML-DSA-87 Sign</span>
                      </div>
                      <div className="hlp-tl-item" style={{ left: '14%', width: '74%' }}>
                        <span className="hlp-tl-tag is-dark">S5</span>
                        <span>Tokenized Release</span>
                      </div>
                    </div>
                  </div>
                </div>
                <h3 className="hlp-card-title">Deterministic Custody</h3>
                <p className="hlp-card-desc">
                  Store, inspect, and audit all project artifacts in one sovereign workspace. Access verified builds anytime.
                </p>
              </article>
            </div>
          </section>

          {/* Subtle Editorial Footer */}
          <footer className="hlp-footer">
            <span className="hlp-footer-brand">
              Hashcod Codespace® · Deterministic Custody &amp; AI Tokenization
            </span>
            <div className="hlp-footer-links">
              <a
                href="#entrar"
                onClick={(e) => { e.preventDefault(); go('login'); }}
              >
                Access workspace
              </a>
              <span aria-hidden="true">·</span>
              <a
                href="#crear-cuenta"
                onClick={(e) => { e.preventDefault(); go('signup'); }}
              >
                Register account
              </a>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}

/** Display only to visitors after the first-page welcome button is pressed, before entering the account / policy flow. */
export function LandingRoot() {
  const [show, setShow] = useState(() => {
    try {
      return sessionStorage.getItem(DISMISSED_KEY) !== '1' && !/^#(entrar|crear-cuenta)$/.test(window.location.hash);
    } catch (_) {
      return true;
    }
  });
  const [introActive, setIntroActive] = useState(isPlatformIntroActive);
  const [visitor, setVisitor] = useState(null);

  useEffect(() => {
    if (!introActive) return undefined;
    const release = () => setIntroActive(false);
    if (!isPlatformIntroActive()) {
      release();
      return undefined;
    }
    window.addEventListener('hashcod:platform-intro-enter', release, { once: true });
    window.addEventListener('hashcod:platform-intro-done', release, { once: true });
    return () => {
      window.removeEventListener('hashcod:platform-intro-enter', release);
      window.removeEventListener('hashcod:platform-intro-done', release);
    };
  }, [introActive]);

  useEffect(() => {
    if (!show) return undefined;
    let live = true;
    fetch('/api/platform-auth?action=session', { credentials: 'same-origin', cache: 'no-store' })
      .then(r => r.json())
      .then(d => { if (live) setVisitor(!!(d?.ok && d.required && !d.signedIn && !(d.guest?.active))); })
      .catch(() => { if (live) setVisitor(false); });
    return () => { live = false; };
  }, [show]);

  if (!show || !visitor || introActive) return null;
  return <Landing onDone={() => setShow(false)} />;
}
