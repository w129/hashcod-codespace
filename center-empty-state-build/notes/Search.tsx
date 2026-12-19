// Buscador (Ctrl+K): primero filtra los títulos al instante; luego pide al motor la búsqueda de texto completo (BM25 en Rust,
// con acentos plegados y prefijo en la última palabra) y muestra el fragmento donde aparece.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { notesApi } from './api';
import { relTime } from './blocks';
import { PageIcon, SearchIcon } from './icons';
import type { SearchHit, Summary } from './types';
import { Glyph } from './glyph';

const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function SearchPalette({ pages, container, onOpen, onClose }: { pages: readonly Summary[]; container: HTMLElement | null; onOpen: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [engine, setEngine] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) { setHits([]); setEngine(''); setError(''); return; }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await notesApi.search(text, ctrl.signal);
        setHits(r.hits);
        setEngine(r.engine);
        setError('');
      } catch (e) {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : 'No se pudo buscar.');
      } finally {
        if (!ctrl.signal.aborted) setBusy(false);
      }
    }, 180);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q]);

  const results = useMemo(() => {
    const by = new Map(pages.map(p => [p.id, p] as const));
    const f = fold(q.trim());
    const out: Array<{ page: Summary; snippet: string }> = [];
    const seen = new Set<string>();
    for (const h of hits) { const p = by.get(h.id); if (p && !seen.has(p.id)) { out.push({ page: p, snippet: h.snippet }); seen.add(p.id); } }
    const local = f ? pages.filter(p => fold(p.title || 'Sin título').includes(f)) : pages.slice().sort((a, b) => b.updated - a.updated).slice(0, 8);
    for (const p of local) if (!seen.has(p.id)) { out.push({ page: p, snippet: p.preview ?? '' }); seen.add(p.id); }
    return out.slice(0, 30);
  }, [hits, pages, q]);

  useEffect(() => { setIndex(0); }, [q]);
  const go = (id: string) => { onOpen(id); onClose(); };
  const node = (
    <div className="hnt-palette-back" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="hnt-palette" role="dialog" aria-modal="true" aria-label="Buscar en tus notas">
        <div className="hnt-palette-input">
          <SearchIcon />
          <input ref={input} value={q} onChange={e => setQ(e.target.value)} placeholder="Busca en tus notas…" aria-label="Buscar"
            role="combobox" aria-expanded="true" aria-controls="hnt-palette-list" aria-activedescendant={results[index] ? `hnt-res-${results[index].page.id}` : undefined}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setIndex(i => Math.min(results.length - 1, i + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setIndex(i => Math.max(0, i - 1)); }
              else if (e.key === 'Enter' && results[index]) { e.preventDefault(); go(results[index].page.id); }
              else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
            }} />
          {busy ? <span className="hnt-dots-mini" aria-label="Buscando"><i /><i /><i /></span> : null}
        </div>
        <div className="hnt-palette-meta">
          {q.trim().length < 2 ? 'Recientes' : engine === 'rust-bm25' ? 'Texto completo · motor BM25 (Rust)' : engine ? 'Texto completo · búsqueda simple' : 'Títulos'}
        </div>
        {error ? <p className="hnt-inline-error" role="alert">{error}</p> : null}
        <ul id="hnt-palette-list" role="listbox" className="hnt-palette-list">
          {results.length === 0 ? <li className="hnt-palette-empty">Nada coincide con «{q.trim()}».</li> : results.map((r, i) => (
            <li key={r.page.id} id={`hnt-res-${r.page.id}`} role="option" aria-selected={i === index}>
              <button type="button" className={i === index ? 'is-active' : ''} onMouseEnter={() => setIndex(i)} onClick={() => go(r.page.id)}>
                <span className="hnt-palette-icon" aria-hidden="true"><Glyph icon={r.page.icon} fallback={<PageIcon />} /></span>
                <span className="hnt-palette-text">
                  <strong>{r.page.title || 'Sin título'}</strong>
                  {r.snippet ? <small>{r.snippet}</small> : null}
                </span>
                <span className="hnt-palette-when">{relTime(r.page.updated)}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="hnt-palette-foot"><kbd>↑</kbd><kbd>↓</kbd> moverse · <kbd>Intro</kbd> abrir · <kbd>Esc</kbd> cerrar</div>
      </div>
    </div>
  );
  return container ? createPortal(node, container) : node;
}
