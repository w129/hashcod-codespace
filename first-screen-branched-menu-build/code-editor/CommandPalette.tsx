// Paleta de comandos del editor (Ctrl+Shift+P, como en VS Code): todas las acciones con buscador, su atajo y manejo con teclado.
// Patrón Command de shadcn/ui (cmdk): lista filtrable con grupos y el elemento activo resaltado.
import React from 'react';
import { createPortal } from 'react-dom';

const fold = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export default function CommandPalette({ commands, onClose }) {
  const [query, setQuery] = React.useState('');
  const [active, setActive] = React.useState(0);
  const list = React.useRef(null);
  const items = React.useMemo(() => {
    const q = fold(query.trim());
    return commands.filter(c => !q || fold(`${c.group} ${c.label} ${c.keywords || ''}`).includes(q));
  }, [commands, query]);
  React.useEffect(() => setActive(i => Math.min(Math.max(0, items.findIndex(c => !c.disabled)), items.length - 1)), [query]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const runAt = i => { const c = items[i]; if (!c || c.disabled) return; onClose(); setTimeout(() => c.run(), 0); };
  const move = d => setActive(i => { let n = i; for (let k = 0; k < items.length; k++) { n = (n + d + items.length) % items.length; if (!items[n].disabled) return n; } return i; });
  const onKey = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); runAt(active); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
  };
  let last = '';
  return createPortal(<div className="hce-modal-backdrop hce-modal-backdrop--top" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="hce-palette" role="dialog" aria-modal="true" aria-label="Paleta de comandos">
      <div className="hce-picker-search">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M3 8h10M3 11.5h6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" fill="none" /></svg>
        <input autoFocus value={query} onChange={e => setQuery(e.target.value)} onKeyDown={onKey} placeholder="Escribe un comando…" role="combobox" aria-expanded="true"
          aria-controls="hceCommands" aria-activedescendant={items[active] ? `hce-cmd-${items[active].id}` : undefined} aria-label="Buscar comando" spellCheck={false} autoComplete="off" />
        <kbd>Esc</kbd>
      </div>
      <div ref={list} id="hceCommands" className="hce-picker-list" role="listbox" aria-label="Comandos">
        {items.length === 0 && <p className="hce-picker-empty">Ningún comando coincide con «{query}».</p>}
        {items.map((c, i) => {
          const head = c.group !== last ? <p key={`g-${c.group}`} className="hce-picker-group" aria-hidden="true">{c.group}</p> : null;
          last = c.group;
          return <React.Fragment key={c.id}>{head}
            <div id={`hce-cmd-${c.id}`} data-index={i} role="option" aria-selected={i === active} aria-disabled={c.disabled || undefined}
              className={`hce-picker-option hce-cmd${i === active ? ' is-active' : ''}`} onMouseEnter={() => !c.disabled && setActive(i)} onMouseDown={e => e.preventDefault()} onClick={() => runAt(i)}>
              <span className="hce-cmd-icon" aria-hidden="true">{c.icon}</span>
              <span className="hce-picker-label">{c.label}{c.disabled && c.why ? <small> · {c.why}</small> : null}</span>
              {c.keys ? <span className="hce-cmd-keys">{c.keys.split('+').map(k => <kbd key={k}>{k}</kbd>)}</span> : <span />}
            </div>
          </React.Fragment>;
        })}
      </div>
    </div>
  </div>, document.body);
}
