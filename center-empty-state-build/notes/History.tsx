// Historial de una página (viaje en el tiempo del motor): versiones encadenadas con hash, vista previa de solo lectura,
// cambios línea a línea (diff en Rust), restaurar la página o volver todo el espacio a ese momento.
import { useEffect, useState } from 'react';
import { notesApi } from './api';
import { relTime } from './blocks';
import { Editor } from './Editor';
import { CloseIcon, RestoreIcon } from './icons';
import { Skeleton } from './motion';
import type { DiffLine, Page, Summary, Version } from './types';
import { Glyph } from './glyph';

const NOTE: Record<Version['note'], string> = { edit: 'Edición', code: 'Código nuevo', restore: 'Restauración', rollback: 'Vuelta atrás', compact: 'Compactación' };

export function History({ page, pages, container, onClose, onRestored, onRolledBack }: {
  page: Page; pages: readonly Summary[]; container: HTMLElement | null; onClose: () => void;
  onRestored: (p: Page) => void; onRolledBack: () => void;
}) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [error, setError] = useState('');
  const [sel, setSel] = useState<Version | null>(null);
  const [snap, setSnap] = useState<Page | null>(null);
  const [diff, setDiff] = useState<DiffLine[] | null>(null);
  const [tab, setTab] = useState<'preview' | 'diff'>('preview');
  const [busy, setBusy] = useState('');
  const [confirmAll, setConfirmAll] = useState(false);

  useEffect(() => {
    let alive = true;
    notesApi.history(page.id).then(r => { if (alive) setVersions(r.versions); }, e => { if (alive) setError(e instanceof Error ? e.message : 'No se pudo leer el historial.'); });
    return () => { alive = false; };
  }, [page.id]);

  useEffect(() => {
    if (!sel) return;
    let alive = true;
    setSnap(null);
    setDiff(null);
    setConfirmAll(false);
    notesApi.version(sel.id, page.id).then(r => { if (alive) setSnap(r.page); }, e => { if (alive) setError(e instanceof Error ? e.message : 'No se pudo abrir la versión.'); });
    notesApi.diff(sel.id, page.id).then(r => { if (alive) setDiff(r.diff); }, () => { if (alive) setDiff([]); });
    return () => { alive = false; };
  }, [sel, page.id]);

  const restore = async () => {
    if (!sel) return;
    setBusy('restore');
    try { const r = await notesApi.restore(sel.id, page.id); onRestored(r.page); } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo restaurar.'); } finally { setBusy(''); }
  };
  const rollback = async () => {
    if (!sel) return;
    setBusy('rollback');
    try { await notesApi.rollback(sel.id); onRolledBack(); } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo volver atrás.'); } finally { setBusy(''); }
  };

  const changed = diff ? diff.filter(d => d.op !== 'eq').length : 0;
  return (
    <aside className="hnt-history" aria-label="Historial de la página">
      <header className="hnt-history-head">
        <h2>Historial</h2>
        <button type="button" className="hnt-icon-btn" onClick={onClose} aria-label="Cerrar historial"><CloseIcon /></button>
      </header>
      <div className="hnt-history-body">
        <ol className="hnt-history-list" aria-label="Versiones">
          {versions === null ? <li><Skeleton lines={5} /></li> : versions.length === 0 ? <li className="hnt-muted">Sin versiones guardadas aún.</li> : versions.map(v => (
            <li key={v.id}>
              <button type="button" className={sel?.id === v.id ? 'is-current' : ''} aria-pressed={sel?.id === v.id} onClick={() => setSel(v)}>
                <span className={`hnt-history-dot is-${v.note}`} aria-hidden="true" />
                <span className="hnt-history-text"><strong>{NOTE[v.note] ?? v.note}</strong><small>{relTime(v.at)} · versión {v.seq}</small></span>
              </button>
            </li>
          ))}
        </ol>
        <div className="hnt-history-view">
          {!sel ? <p className="hnt-muted hnt-history-hint">Elige una versión para verla como era.</p> : (
            <>
              <div className="hnt-tabs" role="tablist" aria-label="Ver la versión">
                <button type="button" role="tab" aria-selected={tab === 'preview'} onClick={() => setTab('preview')}>Vista previa</button>
                <button type="button" role="tab" aria-selected={tab === 'diff'} onClick={() => setTab('diff')}>Cambios{diff ? ` (${changed})` : ''}</button>
              </div>
              <div className="hnt-history-pane" role="tabpanel">
                {tab === 'preview' ? (snap ? (
                  <div className="hnt-history-preview">
                    <h3>{snap.icon ? <><Glyph icon={snap.icon} />{' '}</> : null}{snap.title || 'Sin título'}</h3>
                    <Editor blocks={snap.blocks} onChange={() => {}} readOnly pageId={snap.id} pages={pages} onOpenPage={() => {}} onCreateSubpage={async () => null} videoTool={false} container={container} onNotice={() => {}} />
                  </div>
                ) : <Skeleton lines={6} />) : (diff ? (
                  diff.length === 0 || changed === 0 ? <p className="hnt-muted">Sin cambios de texto respecto a la versión actual.</p> : (
                    <pre className="hnt-diff">{diff.map((d, i) => <div key={i} className={`is-${d.op}`}><span aria-hidden="true">{d.op === 'add' ? '+' : d.op === 'del' ? '−' : ' '}</span>{d.text || ' '}</div>)}</pre>
                  )
                ) : <Skeleton lines={6} />)}
              </div>
              <footer className="hnt-history-actions">
                <button type="button" className="hnt-btn hnt-btn--primary" disabled={!!busy || !snap} onClick={restore}><RestoreIcon /> {busy === 'restore' ? 'Restaurando…' : 'Restaurar esta página'}</button>
                {confirmAll ? (
                  <span className="hnt-confirm" role="alert">Todas tus páginas volverán a este momento (se guarda como versión nueva).
                    <button type="button" className="hnt-btn hnt-btn--danger" disabled={!!busy} onClick={rollback}>{busy === 'rollback' ? 'Volviendo…' : 'Sí, volver todo'}</button>
                    <button type="button" className="hnt-btn" onClick={() => setConfirmAll(false)}>Cancelar</button>
                  </span>
                ) : <button type="button" className="hnt-btn" disabled={!!busy} onClick={() => setConfirmAll(true)}>Volver todo el espacio aquí…</button>}
              </footer>
            </>
          )}
          {error ? <p className="hnt-inline-error" role="alert">{error}</p> : null}
        </div>
      </div>
    </aside>
  );
}
