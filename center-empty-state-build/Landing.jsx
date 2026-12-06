import React, { useEffect, useState } from 'react';
import { DitherField } from './DitherField';
import './landing.css';

// Public visitor-only introduction. The authenticated platform is not changed.
const DISMISSED_KEY = 'hashcodLandingDone';
export const START_MODE_KEY = 'hashcodAuthStartMode';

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

/** Inline monochrome ChatGPT mark, used for identifying the named service in the supplied copy. */
function ChatGPTMark() {
  return (
    <svg className="hdf-chatgpt-mark" role="img" aria-label="ChatGPT" viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" xmlns="http://www.w3.org/2000/svg">
      <title>ChatGPT</title>
      <path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z" />
    </svg>
  );
}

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
    <DitherField
      pattern="horizon"
      color={['var(--dither-low)', 'var(--dither-mid)', 'var(--dither-high)']}
      className="hlp hdf-landing"
      role="region"
      aria-label="Hashcod Codespace introduction"
      tabIndex={-1}
    >
      <main className="hdf-content">
        <h1>Ready for a shift toward ensuring quality and tokenization in what you create with AI?</h1>
        <p className="hdf-subtitle">
          Did you know that <ChatGPTMark /> has over 10 billion users? Imagine if each one created 10 platforms—that would be 100 billion platforms created by AI. But the question is: how many of these are tokenized? Less than 50%!
        </p>
        <div className="hdf-actions">
          <button type="button" className="hdf-button hdf-button--primary" onClick={() => go('login')}>Sign in</button>
          <button type="button" className="hdf-button hdf-button--secondary" onClick={() => go('signup')}>Create account</button>
        </div>
      </main>
    </DitherField>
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
