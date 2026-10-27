import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { HIGHLIGHT_LANGUAGES } from './markdown-highlight-client.js';
import { findMarkdownMatches } from './markdown-find.js';
import './markdown-highlighting.css';

export default function MarkdownHighlightTools({ content, documentKey, disabled, editorRef, onChange, onRevealEditor }) {
  const [query, setQuery] = useState(''), [language, setLanguage] = useState('markdown'), [caseSensitive, setCaseSensitive] = useState(false), [active, setActive] = useState(0);
  const input = useRef(null), latest = useRef(null);
  const normalized = content.replace(/\r\n?/g, '\n');
  const result = useMemo(() => findMarkdownMatches(normalized, query, caseSensitive), [normalized, query, caseSensitive]);
  const current = Math.min(active, Math.max(0, result.matches.length - 1));
  useEffect(() => { setQuery(''); setActive(0); setLanguage('markdown'); }, [documentKey]);
  useEffect(() => { setActive(0); }, [query, caseSensitive]);
  useEffect(() => { onChange({ query, language, caseSensitive, activeIndex: current }); }, [query, language, caseSensitive, current, onChange]);
  function navigate(direction) {
    if (!result.matches.length || disabled) return;
    const index = (current + direction + result.matches.length) % result.matches.length;
    setActive(index); onRevealEditor();
    requestAnimationFrame(() => {
      const editor = editorRef.current, match = result.matches[index];
      if (!editor || !match) return;
      editor.focus(); editor.setSelectionRange(match.start, match.end);
      editor.dispatchEvent(new CustomEvent('hashcod-markdown-reveal-match', { detail: match }));
    });
  }
  latest.current = { disabled, navigate };
  useEffect(() => {
    const keyboard = event => {
      if (!event.target?.closest?.('.hmd-shell') || latest.current.disabled) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') { event.preventDefault(); input.current?.focus(); input.current?.select(); }
      else if (event.key === 'F3') { event.preventDefault(); latest.current.navigate(event.shiftKey ? -1 : 1); }
    };
    window.addEventListener('keydown', keyboard, true); return () => window.removeEventListener('keydown', keyboard, true);
  }, []);
  return <div className="hmdh-toolbar" aria-label="Resaltado permanente">
    <label>Resaltado automático<select aria-label="Lenguaje del texto fuente" value={language} disabled={disabled} onChange={event => setLanguage(event.target.value)}>{HIGHLIGHT_LANGUAGES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    <div className="hmdh-find"><Search size={14} /><input ref={input} type="search" aria-label="Buscar y resaltar texto" placeholder="Buscar y resaltar… (Ctrl+F)" value={query} maxLength={200} disabled={disabled} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); navigate(event.shiftKey ? -1 : 1); } if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setQuery(''); } }} /><button type="button" aria-label="Distinguir mayúsculas" aria-pressed={caseSensitive} disabled={disabled} onClick={() => setCaseSensitive(value => !value)}>Aa</button><button type="button" aria-label="Coincidencia anterior" disabled={disabled || !result.matches.length} onClick={() => navigate(-1)}><ChevronUp size={14} /></button><button type="button" aria-label="Coincidencia siguiente" disabled={disabled || !result.matches.length} onClick={() => navigate(1)}><ChevronDown size={14} /></button>{query && <button type="button" aria-label="Limpiar búsqueda resaltada" onClick={() => setQuery('')}><X size={13} /></button>}</div>
    <span className="hmdh-counter" role="status">{query ? `${result.matches.length ? current + 1 : 0}/${result.matches.length}${result.truncated ? '+' : ''} en el texto fuente` : 'Sintaxis siempre activa · Búsqueda literal'}</span>
  </div>;
}
