import React, { useEffect, useMemo, useRef, useState } from 'react';
import { tokenizeToParts } from './hatch-language-syntax';
import HatchShareDialog, { SparkleMark } from './HatchShareDialog';
import { registerPane, unregisterPane } from './hatch-pane-registry';
import { pushRunCommand } from './hatch-run-bus';
import { buildRunCommand } from './hatch-run-command';
import CodeToFilesButton from './CodeToFilesButton';
import TustSelectButton from './TustSelectButton';
import './extra-language-tablets.css';

// Extra language tablets for the Hatch Command code grid: same editable mechanics as the
// React/JavaScript/CSS/Java/HTML/Python panes above (textarea + highlighted overlay, Tab inserts two
// spaces, scroll stays in sync, Copy button) — just driven by hatch-extra-languages-data.js instead of
// per-language hand-written state, and using the lightweight tokenizer config instead of 6 bespoke ones.

function DownloadIcon() {
  return (
    <svg viewBox="0 0 512 512" aria-hidden="true">
      <path d="m344.284 0h-248.284c-33.084 0-60 26.916-60 60v392c0 33.084 26.916 60 60 60h320c33.084 0 60-26.916 60-60v-320.284zm11.716 68.284 51.716 51.716h-31.716c-11.028 0-20-8.972-20-20zm60 403.716h-320c-11.028 0-20-8.972-20-20v-392c0-11.028 8.972-20 20-20h220v60c0 33.084 26.916 60 60 60h60v292c0 11.028-8.972 20-20 20z" />
      <path d="m350.142 270.142-28.284-28.284-45.858 45.858v-131.716h-40v131.716l-45.858-45.858-28.284 28.284 94.142 94.142z" />
      <path d="m156 396h200v40h-200z" />
    </svg>
  );
}

function CopyIcon({ checked }) {
  if (checked) {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="m5 12 4 4L19 6" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="8" y="8" width="10" height="10" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </svg>
  );
}

function RunIcon() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <rect x="2" y="2" width="28" height="28" rx="7" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M12.5 10.5v11l9-5.5z" fill="currentColor" stroke="none" />
    </svg>
  );
}

function renderParts(parts) {
  let key = 0;
  return parts.map((part) => (part.cls
    ? <span className={part.cls} key={key++}>{part.text}</span>
    : <React.Fragment key={key++}>{part.text}</React.Fragment>));
}

function ExtraCodeTablet({ id, lang, label, filename, icon, badge, docs, note, run, code: initialCode, value, onChange, ready = true, onFilesAccepted, hidden = false }) {
  const [draft, setDraft] = useState(initialCode);
  const code = value === undefined ? draft : value;
  const setCode = onChange || setDraft;
  const textareaRef = useRef(null);
  const highlightRef = useRef(null);
  const copyTimerRef = useRef(null);
  const [copied, setCopied] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const parts = useMemo(() => tokenizeToParts(code, lang), [code, lang]);

  useEffect(() => {
    registerPane({ id, label, filename, lang, code, originalCode: initialCode, group: 'languages', ready, setCode });
  }, [id, label, filename, lang, code, initialCode, ready, setCode]);
  useEffect(() => () => unregisterPane(id), [id]);

  useEffect(() => () => { if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current); }, []);

  const handleEditorKeyDown = (event) => {
    if (event.key !== 'Tab') return;
    event.preventDefault();
    const node = event.currentTarget;
    const start = node.selectionStart;
    const end = node.selectionEnd;
    const next = code.slice(0, start) + '  ' + code.slice(end);
    setCode(next);
    requestAnimationFrame(() => { node.selectionStart = node.selectionEnd = start + 2; });
  };

  const syncScroll = (event) => {
    if (!highlightRef.current) return;
    highlightRef.current.scrollTop = event.currentTarget.scrollTop;
    highlightRef.current.scrollLeft = event.currentTarget.scrollLeft;
  };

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

  const downloadCode = () => {
    const blob = new Blob([code], { type: 'text/plain' });
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  const runCode = () => {
    pushRunCommand({ commands: buildRunCommand({ lang, filename, code }), label: filename });
  };

  return (
    <section className={`hatch-code-pane hatch-code-pane--extra${docs ? ' hatch-code-pane--modern' : ''}`} data-code-pane={id} hidden={hidden || undefined}>
      <div className="hatch-code-header">
        <div className="hatch-code-file">
          {badge ? <span className="hatch-language-badge" title={label} aria-hidden="true">{badge}</span> : /^https?:\/\//.test(icon)
            ? <img className="hatch-code-extra-icon" src={icon} alt="" aria-hidden="true" loading="lazy" />
            : <span className="hatch-code-extra-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon }} />}
          <span>{filename}</span>
        </div>
        <div className="hatch-code-header-actions">
          <TustSelectButton id={id} filename={filename} disabled={!ready} />
          <CodeToFilesButton code={code} filename={filename} disabled={!ready} onAccepted={onFilesAccepted} />
          <button
            className="hatch-code-run"
            type="button"
            aria-label={`Run ${filename}`}
            title={run === null ? note : docs ? `Preparar comando local para ${label}` : `Run ${filename}`}
            disabled={!ready || run === null}
            onClick={runCode}
          >
            <RunIcon />
          </button>
          <button
            className="hatch-code-share"
            type="button"
            aria-label={`Share ${filename}`}
            title={`Share ${filename}`}
            onClick={() => setShareOpen(true)}
          >
            <SparkleMark />
          </button>
          <button
            className="hatch-code-download"
            type="button"
            aria-label={`Download ${filename}`}
            title={`Download ${filename}`}
            onClick={downloadCode}
          >
            <DownloadIcon />
          </button>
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
      {docs && <p className="hatch-language-note">{label} · {note || 'Requiere el compilador local.'} <a href={docs} target="_blank" rel="noopener noreferrer">Documentación</a></p>}
      <div className="hatch-code-editor-wrap">
        <pre ref={highlightRef} className="hatch-code-highlight" aria-hidden="true">
          <code>{renderParts(parts)}</code>
        </pre>
        <textarea
          ref={textareaRef}
          id={docs ? `hatch-modern-${id}` : undefined}
          disabled={!ready}
          maxLength={docs ? 65536 : undefined}
          className="hatch-code-input"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          onKeyDown={handleEditorKeyDown}
          onScroll={syncScroll}
          spellCheck="false"
          autoCapitalize="off"
          autoCorrect="off"
          aria-label={`Editable ${label} code`}
        />
      </div>
      {shareOpen && (
        <HatchShareDialog openId={id} onClose={() => setShareOpen(false)} />
      )}
    </section>
  );
}

export default function ExtraLanguageTablets({ tablets, drafts, epochs, isVisible = () => true, onFilesAccepted }: { tablets: any[]; drafts?: any; epochs?: Record<string, any>; isVisible?: (id: string) => boolean; onFilesAccepted?: (...args: any[]) => void }) {
  // Keep legacy drafts above filtered children: hiding a pane must not reset its source.
  const [legacy, setLegacy] = useState(() => Object.fromEntries(tablets.filter(item => !item.docs).map(item => [item.id, item.code])));
  const legacySetters = useMemo(() => Object.fromEntries(tablets.filter(item => !item.docs).map(item => [item.id, code => setLegacy(current => ({ ...current, [item.id]: code }))])), [tablets]);
  return <>{tablets.map(tablet => <ExtraCodeTablet hidden={!isVisible(tablet.id)} onFilesAccepted={onFilesAccepted} key={`${tablet.id}-${tablet.docs ? epochs?.[tablet.id] || 0 : 0}`} {...tablet} value={tablet.docs ? drafts?.values[tablet.id] : legacy[tablet.id]} onChange={tablet.docs && drafts ? value => drafts.set(tablet.id, value) : legacySetters[tablet.id]} ready={!tablet.docs || drafts?.ready !== false} />)}</>;
}

