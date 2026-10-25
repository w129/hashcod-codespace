import React, { useEffect, useMemo, useRef, useState } from 'react';
import { tokenizeToParts } from './hatch-language-syntax';
import './extra-language-tablets.css';

// Read-only, animated-typing code tablets, one per extra programming language — same chrome and
// hatch-token-* coloring classes as the editable CodePane grid above, no textarea/editing state.

function CopyIcon({ checked }) {
  return checked ? (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
  ) : (
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" /></svg>
  );
}

function renderParts(parts, maxChars) {
  const nodes = [];
  let used = 0;
  let key = 0;
  for (const part of parts) {
    if (used >= maxChars) break;
    const remain = maxChars - used;
    const text = part.text.length > remain ? part.text.slice(0, remain) : part.text;
    used += text.length;
    nodes.push(part.cls ? <span className={part.cls} key={key++}>{text}</span> : <React.Fragment key={key++}>{text}</React.Fragment>);
  }
  return nodes;
}

function ExtraCodeTablet({ id, lang, label, filename, icon, code, index }) {
  const hostRef = useRef(null);
  const [started, setStarted] = useState(false);
  const [visible, setVisible] = useState(0);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef(null);
  const parts = useMemo(() => tokenizeToParts(code, lang), [code, lang]);
  const total = code.length;

  useEffect(() => {
    const node = hostRef.current;
    if (!node) return undefined;
    const io = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) { setStarted(true); io.disconnect(); }
    }, { threshold: 0.2 });
    io.observe(node);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!started || total === 0) return undefined;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setVisible(total); return undefined; }
    const delay = Math.min(index * 90, 900);
    const duration = Math.max(900, Math.min(2400, total * 9));
    let raf = 0;
    let startTime;
    const timer = window.setTimeout(() => {
      const step = (ts) => {
        if (startTime === undefined) startTime = ts;
        const elapsed = ts - startTime;
        const next = Math.min(total, Math.round((elapsed / duration) * total));
        setVisible(next);
        if (next < total) raf = window.requestAnimationFrame(step);
      };
      raf = window.requestAnimationFrame(step);
    }, delay);
    return () => { window.clearTimeout(timer); if (raf) window.cancelAnimationFrame(raf); };
  }, [started, total, index]);

  useEffect(() => () => { if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current); }, []);

  const done = visible >= total;

  const copyCode = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(code);
      ok = true;
    } catch (_) {
      const fallback = document.createElement('textarea');
      fallback.value = code;
      fallback.setAttribute('readonly', '');
      fallback.style.position = 'fixed';
      fallback.style.opacity = '0';
      document.body.appendChild(fallback);
      fallback.select();
      ok = document.execCommand('copy');
      fallback.remove();
    }
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <section ref={hostRef} className="hatch-code-pane hatch-code-pane--extra" data-code-pane={id}>
      <div className="hatch-code-header">
        <div className="hatch-code-file">
          {/^https?:\/\//.test(icon)
            ? <img className="hatch-code-extra-icon" src={icon} alt="" aria-hidden="true" loading="lazy" />
            : <span className="hatch-code-extra-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon }} />}
          <span>{filename}</span>
        </div>
        <div className="hatch-code-header-actions">
          <button
            className="hatch-code-copy"
            type="button"
            aria-label={copied ? 'Copied' : `Copy ${filename}`}
            title={copied ? 'Copied' : 'Copy code'}
            onClick={copyCode}
          >
            <CopyIcon checked={copied} />
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>
      <div className="hatch-code-editor-wrap">
        <pre className="hatch-code-highlight" aria-label={`${label} example code`}>
          <code>
            {renderParts(parts, started ? visible : 0)}
            {started && !done && <span className="hatch-code-extra-cursor" aria-hidden="true" />}
          </code>
        </pre>
      </div>
    </section>
  );
}

export default function ExtraLanguageTablets({ tablets }) {
  return <>{tablets.map((tablet, index) => <ExtraCodeTablet key={tablet.id} index={index} {...tablet} />)}</>;
}
