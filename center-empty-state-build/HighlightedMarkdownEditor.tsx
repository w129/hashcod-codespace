import React, { useEffect, useMemo, useRef, useState } from 'react';
import { highlightSource } from './markdown-highlight-client.js';
import { findMarkdownMatches, markSourceSegments } from './markdown-find.js';
import './markdown-highlighting.css';

export default function HighlightedMarkdownEditor({ value, onChange, editorRef, disabled, style, settings, documentKey, placeholder }) {
  const normalized = value.replace(/\r\n?/g, '\n');
  const [result, setResult] = useState(null), [composing, setComposing] = useState(false);
  const overlay = useRef(null), scrollbar = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { highlightSource(normalized, settings.language, { signal: controller.signal }).then(tokens => { if (!controller.signal.aborted) setResult({ text: normalized, language: settings.language, ...tokens }); }).catch(() => { if (!controller.signal.aborted) setResult({ text: normalized, language: settings.language, segments: [{ text: normalized, types: [] }], engine: 'plain', truncated: true }); }); }, 80);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [normalized, settings.language, documentKey]);
  const segments = result?.text === normalized && result?.language === settings.language ? result.segments : [{ text: normalized, types: [] }];
  const matches = useMemo(() => findMarkdownMatches(normalized, settings.query, settings.caseSensitive).matches, [normalized, settings.query, settings.caseSensitive]);
  const marked = useMemo(() => markSourceSegments(segments, matches, settings.activeIndex), [segments, matches, settings.activeIndex]);
  function synchronize() { if (overlay.current && editorRef.current) { overlay.current.scrollTop = editorRef.current.scrollTop; overlay.current.scrollLeft = editorRef.current.scrollLeft; } }
  useEffect(() => {
    const editor = editorRef.current; if (!editor) return;
    const reveal = event => {
      const start = event.detail?.start;
      if (!Number.isSafeInteger(start) || !overlay.current) return;
      const mark = overlay.current.querySelector(`mark[data-find-start="${start}"]`);
      if (!mark) return;
      const top = mark.getBoundingClientRect().top - overlay.current.getBoundingClientRect().top + overlay.current.scrollTop;
      editor.scrollTop = Math.max(0, top - editor.clientHeight / 2); synchronize();
    };
    editor.addEventListener('hashcod-markdown-reveal-match', reveal); return () => editor.removeEventListener('hashcod-markdown-reveal-match', reveal);
  }, [editorRef]);
  useEffect(() => {
    const editor = editorRef.current; if (!editor) return;
    const resize = () => { scrollbar.current = Math.max(0, editor.offsetWidth - editor.clientWidth); if (overlay.current) overlay.current.style.width = `calc(100% - ${scrollbar.current}px)`; synchronize(); };
    const observer = new ResizeObserver(resize); observer.observe(editor); resize();
    return () => observer.disconnect();
  }, [editorRef]);
  useEffect(synchronize, [marked, style?.fontFamily, style?.fontSize]);
  return <div className={`hmdh-editor${composing ? ' is-composing' : ''}`} style={style} data-highlight-engine={result?.text === normalized ? result.engine : 'pending'}>
    <pre ref={overlay} className="hmdh-overlay" aria-hidden="true">{marked.map((item, index) => { const className = (item.types || []).filter(type => /^[a-z0-9_-]+$/i.test(type)).map(type => `token ${type}`).join(' '); const token = <span className={className || undefined}>{item.text}</span>; return item.match >= 0 ? <mark key={index} data-find-start={matches[item.match].start} className={item.active ? 'is-current' : undefined}>{token}</mark> : <React.Fragment key={index}>{token}</React.Fragment>; })}{'\u200b'}</pre>
    <textarea ref={editorRef} aria-label="Contenido Markdown" spellCheck={false} placeholder={placeholder} value={value} disabled={disabled} onChange={onChange} onScroll={synchronize} onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} />
    <div className="hmdh-scroll-marks" aria-hidden="true">{matches.slice(0, 300).map((match, index) => <i key={index} className={index === settings.activeIndex ? 'is-current' : undefined} style={{ top: `${Math.min(99, match.start / Math.max(1, normalized.length) * 100)}%` }} />)}</div>
    {result?.text === normalized && result.truncated && <span className="hmdh-engine-status" role="status">Resaltado simplificado para mantener la edición fluida.</span>}
  </div>;
}
