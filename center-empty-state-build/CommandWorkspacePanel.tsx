import { useEffect, useState } from 'react';
import { Blocks, Search } from 'lucide-react';
import { getPanes, subscribePanes } from './hatch-pane-registry.js';
import { describeWorkspace } from './command-workspace-data.js';
import WorkspaceArchiveControls from './WorkspaceArchiveControls';

export default function CommandWorkspacePanel({ codeAccess, onCodeAccess, onRestore, commandBusy }) {
  const [panes, setPanes] = useState(getPanes), [query, setQuery] = useState('');
  useEffect(() => subscribePanes(() => setPanes(getPanes())) as () => void, []);
  const rows = describeWorkspace(panes), search = query.trim().toLocaleLowerCase();
  const filtered = rows.filter(row => `${row.id} ${row.label} ${row.filename}`.toLocaleLowerCase().includes(search));
  function focusBlock(id) {
    // Un bloque oculto se muestra primero (Hashcod Command no enseña los bloques al abrir) y se enfoca en el siguiente fotograma.
    window.dispatchEvent(new CustomEvent('hashcod:reveal-block', { detail: { id } }));
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const node = [...document.querySelectorAll<HTMLElement>('[data-code-pane]')].find(pane => pane.dataset.codePane === id);
      node?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      node?.querySelector('textarea')?.focus({ preventScroll: true });
    }));
  }
  return <details className="hcc-workspace">
    <summary><Blocks size={14} aria-hidden="true" />Espacio de trabajo<span>{rows.length} bloques · {rows.filter(row => row.modified).length} modificados</span></summary>
    <div className="hcc-workspace-body">
      <WorkspaceArchiveControls onRestore={onRestore} commandBusy={commandBusy} />
      <label className="hcc-workspace-search"><Search size={14} aria-hidden="true" /><input type="search" value={query} maxLength={80} onChange={event => setQuery(event.target.value)} placeholder="Buscar lenguaje o archivo" aria-label="Buscar bloque de código" /></label>
      <div className="hcc-workspace-list" aria-label="Bloques del espacio de trabajo">{filtered.map(row => <button key={row.id} type="button" onClick={() => focusBlock(row.id)} aria-label={`Ir al bloque ${row.id}`}><span><strong>{row.label}</strong><code>{row.filename}</code></span><small>{row.modified ? 'Modificado · ' : ''}{row.lines} líneas{row.execution === 'editor-only' ? ' · Solo editor' : ''}</small></button>)}{!filtered.length && <p>No hay bloques con ese nombre.</p>}</div>
      <label className="hcc-workspace-access" data-webmcp-control><input type="checkbox" checked={codeAccess} onChange={event => { if (event.nativeEvent.isTrusted) onCodeAccess(event.target.checked); }} />Permitir que la IA lea el código de estos bloques durante esta apertura</label>
      <p>La IA puede consultar el catálogo y preparar comandos. La lectura del código requiere esta opción. Los comandos locales siguen necesitando tu compilador; Carbon permite edición y exportación.</p>
    </div>
  </details>;
}
