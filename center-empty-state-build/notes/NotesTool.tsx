// Notas de Hashcod: una galería de notas al estilo de Notion, privada para cada cuenta. Pantalla completa, con barra lateral,
// inicio en galería, páginas con editor de bloques, historial, buscador y la página «Códigos», donde Hashcod Send guarda solo
// cada código de subida. Todo va por https a /api/notes (Caddy → puerta en el gateway de Rust → motor en Go con TLS mutuo).
// Estilo: tokens de Notion (DESIGN.md de awesome-design-md) como tokens hnt propios; patrones de menú y estados de Watermelon UI
// y Beautiful UI; carga en esqueleto y gráficos al estilo de Bklit UI; animaciones de marked.dev en motion.tsx.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { notesApi, NotesError } from './api';
import { breadcrumbs, duplicatePage, newId, newPage, relTime } from './blocks';
import { History } from './History';
import { Home } from './Home';
import { ClockIcon, CloseIcon, DownloadIcon, DuplicateIcon, ExpandIcon, LockIcon, MenuIcon, MoreIcon, NotionLogo, PageIcon, RestoreIcon, SearchIcon, SmallTextIcon, StarIcon, TrashIcon, UnlockIcon, UploadIcon } from './icons';
import { FilePill, Skeleton, StepsPill, type Step } from './motion';
import { PageView } from './PageView';
import { anchorOf, Popover, type Anchor } from './Popover';
import { SearchPalette } from './Search';
import { Sidebar, type View } from './Sidebar';
import type { Page, Summary, ToolStatus } from './types';
import { descendants, split, summaryOf, titleFromFile, upsert } from './workspace';
import './notes.css';
import { Glyph } from './glyph';

type Status = 'loading' | 'ready' | 'signin' | 'error';
type Save = { state: 'saved' | 'dirty' | 'saving' | 'error'; message?: string; at?: number };
interface Toast { id: number; text: string }

const SAVE_DELAY = 600;
const narrow = () => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 820px)').matches;

export default function NotesTool({ onClose }: { onClose: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState('');
  const [pages, setPages] = useState<Summary[] | null>(null);
  const [tools, setTools] = useState<ToolStatus | null>(null);
  const [view, setView] = useState<View>({ kind: 'home' });
  const [current, setCurrent] = useState<Page | null>(null);
  const [pageLoading, setPageLoading] = useState(false);
  const [save, setSave] = useState<Save>({ state: 'saved' });
  const [sideOpen, setSideOpen] = useState(() => !narrow());
  const [searchOpen, setSearchOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [more, setMore] = useState<Anchor | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [job, setJob] = useState<{ steps: Step[]; started: number } | null>(null);
  const [closing, setClosing] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);

  const pending = useRef<Page | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const retry = useRef(0);
  const alive = useRef(true);

  const toast = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setToasts(t => [...t.slice(-2), { id, text }]);
    window.setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 4200);
  }, []);

  // Ventana modal como las demás herramientas: lo de detrás queda inerte y el foco vuelve al cerrar.
  useLayoutEffect(() => {
    setRootEl(rootRef.current);
    const previous = document.activeElement as HTMLElement | null;
    const targets = Array.from(document.querySelectorAll<HTMLElement>('body > main, body > footer'));
    const states = targets.map(n => n.inert);
    const overflow = document.body.style.overflow;
    targets.forEach(n => { n.inert = true; });
    document.body.style.overflow = 'hidden';
    return () => { targets.forEach((n, i) => { n.inert = states[i]; }); document.body.style.overflow = overflow; previous?.focus?.(); };
  }, []);
  useEffect(() => () => { alive.current = false; window.clearTimeout(timer.current); }, []);

  // ------------------------------------------------------------ cargar

  const load = useCallback(async () => {
    setStatus(s => (s === 'ready' ? s : 'loading'));
    try {
      const ws = await notesApi.workspace();
      if (!alive.current) return;
      setPages(ws.pages);
      setTools(ws.tools);
      setStatus('ready');
      if (ws.newCodes > 0) toast(ws.newCodes === 1 ? 'Se guardó 1 código nuevo en Códigos.' : `Se guardaron ${ws.newCodes} códigos nuevos en Códigos.`);
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof NotesError && e.signedOut) setStatus('signin');
      else { setError(e instanceof Error ? e.message : 'No se pudo abrir Notas.'); setStatus('error'); }
    }
  }, [toast]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const again = () => { void load(); };
    window.addEventListener('hashcod:signed-in', again);
    window.addEventListener('hashcod:notes-changed', again);
    return () => { window.removeEventListener('hashcod:signed-in', again); window.removeEventListener('hashcod:notes-changed', again); };
  }, [load]);

  // ------------------------------------------------------------ guardar (cola con un envío a la vez y reintentos)

  const flush = useCallback(async (): Promise<void> => {
    window.clearTimeout(timer.current);
    if (inflight.current) { await inflight.current; if (pending.current) return flush(); return; }
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    setSave({ state: 'saving' });
    const run = (async () => {
      try {
        const r = await notesApi.save(p);
        retry.current = 0;
        setPages(list => (list ? upsert(list, summaryOf(r.page)) : list));
        // Los códigos los agrega el servidor: si llegó uno mientras se editaba, se toma su lista.
        setCurrent(c => (c && c.id === r.page.id ? { ...c, codes: r.page.codes, updated: r.page.updated } : c));
        if (!pending.current) setSave({ state: 'saved', at: Date.now() });
      } catch (e) {
        if (e instanceof NotesError && e.signedOut) { setStatus('signin'); return; }
        if (!pending.current) pending.current = p; // se reintenta con lo último
        const wait = Math.min(30000, 2000 * 2 ** retry.current++);
        setSave({ state: 'error', message: `${e instanceof Error ? e.message : 'No se pudo guardar.'} Reintento en ${Math.round(wait / 1000)} s.` });
        timer.current = window.setTimeout(() => { void flush(); }, wait);
      }
    })();
    inflight.current = run;
    await run;
    inflight.current = null;
    if (pending.current && retry.current === 0) await flush();
  }, []);

  const edit = useCallback((p: Page) => {
    setCurrent(p);
    setPages(list => (list ? upsert(list, summaryOf(p)) : list));
    pending.current = p;
    setSave({ state: 'dirty' });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void flush(); }, SAVE_DELAY);
  }, [flush]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (pending.current || inflight.current) { e.preventDefault(); } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  // ------------------------------------------------------------ navegar

  const openPage = useCallback(async (id: string) => {
    await flush();
    setHistoryOpen(false);
    setView({ kind: 'page', id });
    if (narrow()) setSideOpen(false);
    setPageLoading(true);
    try {
      const r = await notesApi.page(id);
      if (!alive.current) return;
      setCurrent(r.page);
      setPages(list => (list ? upsert(list, summaryOf(r.page)) : list));
    } catch (e) {
      if (e instanceof NotesError && e.signedOut) setStatus('signin');
      else { toast(e instanceof Error ? e.message : 'No se pudo abrir la página.'); setView({ kind: 'home' }); }
    } finally {
      if (alive.current) setPageLoading(false);
    }
  }, [flush, toast]);

  const goHome = useCallback(async () => { await flush(); setView({ kind: 'home' }); setCurrent(null); setHistoryOpen(false); if (narrow()) setSideOpen(false); }, [flush]);
  const goTrash = useCallback(async () => { await flush(); setView({ kind: 'trash' }); setCurrent(null); setHistoryOpen(false); if (narrow()) setSideOpen(false); }, [flush]);

  const create = useCallback(async (parent?: string): Promise<string | null> => {
    const p = newPage(parent ? { parent } : {});
    setPages(list => (list ? upsert(list, summaryOf(p)) : list));
    try {
      const r = await notesApi.save(p);
      setPages(list => (list ? upsert(list, summaryOf(r.page)) : list));
      return r.page.id;
    } catch (e) {
      setPages(list => (list ? list.filter(x => x.id !== p.id) : list));
      toast(e instanceof Error ? e.message : 'No se pudo crear la página.');
      return null;
    }
  }, [toast]);

  const createAndOpen = useCallback(async (parent?: string) => { const id = await create(parent); if (id) await openPage(id); }, [create, openPage]);

  // Duplicar: copia con ids nuevos junto a la original (mismo padre); sus subpáginas quedan como enlaces a las originales.
  const duplicateCurrent = useCallback(async () => {
    if (!current || current.kind === 'codes') return;
    const base = pending.current?.id === current.id ? pending.current : current;
    const copy = duplicatePage(base);
    try {
      const r = await notesApi.save(copy);
      setPages(list => (list ? upsert(list, summaryOf(r.page)) : list));
      toast('Página duplicada.');
      await openPage(r.page.id);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'No se pudo duplicar la página.');
    }
  }, [current, openPage, toast]);

  // ------------------------------------------------------------ papelera, favoritos, exportar, importar

  const withPage = async (id: string, change: (p: Page) => Page): Promise<Page> => {
    const base = current?.id === id ? (pending.current?.id === id ? pending.current : current) : (await notesApi.page(id)).page;
    const next = change(base);
    if (current?.id === id) pending.current = null;
    const r = await notesApi.save(next);
    setPages(list => (list ? upsert(list, summaryOf(r.page)) : list));
    if (current?.id === id) setCurrent(r.page);
    return r.page;
  };

  const trash = async (id: string) => {
    try {
      await flush();
      await withPage(id, p => ({ ...p, trashed: true, favorite: false }));
      toast('Página movida a la papelera.');
      if (view.kind === 'page' && (view.id === id || (pages && descendants(pages, id).includes(view.id)))) void goHome();
    } catch (e) { toast(e instanceof Error ? e.message : 'No se pudo mover a la papelera.'); }
  };
  const restoreFromTrash = async (id: string) => {
    try { await withPage(id, p => ({ ...p, trashed: false })); toast('Página restaurada.'); } catch (e) { toast(e instanceof Error ? e.message : 'No se pudo restaurar.'); }
  };
  const purge = async (id: string) => {
    const r = await notesApi.purge(id);
    setPages(list => (list ? list.filter(x => !r.purged.includes(x.id)) : list));
  };

  const exportAll = async () => {
    setMore(null);
    await flush();
    const started = performance.now();
    setJob({ started, steps: [{ id: 'x', label: 'Exportando: instantánea, auditoría y documento', state: 'running' }] });
    try {
      const blob = await notesApi.exportZip();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `notas-hashcod-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setJob({ started, steps: [{ id: 'x', label: 'Exportación lista', state: 'done', detail: `${(blob.size / 1024).toFixed(0)} KB · Markdown, HTML y CSV de códigos` }] });
    } catch (e) {
      setJob({ started, steps: [{ id: 'x', label: e instanceof Error ? e.message : 'No se pudo exportar', state: 'failed' }] });
    }
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 1024 * 1024) { toast('El archivo pesa más de 1 MB.'); return; }
    try {
      const text = await file.text();
      const r = await notesApi.importMarkdown(newId('p'), titleFromFile(file.name), text, '');
      setPages(list => (list ? upsert(list, summaryOf(r.page)) : list));
      toast(`«${r.page.title}» importada.`);
      await openPage(r.page.id);
    } catch (e) { toast(e instanceof Error ? e.message : 'No se pudo importar.'); }
  };

  const removeCode = async (code: string) => {
    if (!current || current.kind !== 'codes') return;
    await withPage(current.id, p => ({ ...p, codes: (p.codes ?? []).filter(c => c.code !== code) }));
  };

  const close = async () => {
    setClosing(true);
    try { await flush(); } finally { setClosing(false); }
    if (pending.current && !window.confirm('Hay cambios sin guardar. ¿Cerrar de todos modos?')) return;
    onClose();
  };

  // Atajos globales: Ctrl/Cmd+K buscar, Ctrl/Cmd+\ barra lateral.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const m = e.metaKey || e.ctrlKey;
      if (m && e.key.toLowerCase() === 'k' && !(e.target instanceof HTMLElement && e.target.closest('.hnt-editable'))) { e.preventDefault(); setSearchOpen(true); }
      else if (m && e.key === '\\') { e.preventDefault(); setSideOpen(o => !o); }
      else if (m && e.key.toLowerCase() === 'p') { e.preventDefault(); setSearchOpen(true); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const parts = useMemo(() => split(pages ?? []), [pages]);
  const crumbs = view.kind === 'page' && pages ? breadcrumbs(pages, view.id) : [];
  const saveLabel = save.state === 'saving' ? 'Guardando…' : save.state === 'dirty' ? 'Cambios sin guardar' : save.state === 'error' ? 'No se guardó' : save.at ? `Guardado ${relTime(save.at)}` : 'Guardado';

  let main: React.ReactNode;
  if (status === 'loading') {
    main = <div className="hnt-center"><Skeleton lines={4} className="hnt-center-skel" /><p className="hnt-muted">Abriendo tus notas…</p></div>;
  } else if (status === 'signin') {
    main = (
      <div className="hnt-center hnt-empty hnt-empty--big">
        <span className="hnt-empty-icon" aria-hidden="true"><LockIcon /></span>
        <strong>Inicia sesión para ver tus notas</strong>
        <p>Tus notas son privadas: se cifran con una llave de tu cuenta y solo se abren cuando entras con ella.</p>
        <button type="button" className="hnt-btn" onClick={() => void load()}>Ya inicié sesión</button>
      </div>
    );
  } else if (status === 'error') {
    main = (
      <div className="hnt-center hnt-empty hnt-empty--big">
        <span className="hnt-empty-icon is-error" aria-hidden="true"><CloseIcon /></span>
        <strong>No se pudo abrir Notas</strong>
        <p>{error}</p>
        <button type="button" className="hnt-btn hnt-btn--primary" onClick={() => void load()}>Volver a intentar</button>
      </div>
    );
  } else if (view.kind === 'trash') {
    main = (
      <div className="hnt-trash">
        <h1><TrashIcon /> Papelera</h1>
        <p className="hnt-muted">Las páginas de la papelera no se muestran en la barra lateral. «Eliminar para siempre» las borra con sus subpáginas (el historial guarda versiones anteriores hasta la limpieza).</p>
        {parts.trash.length === 0 ? (
          <div className="hnt-empty"><span className="hnt-empty-icon" aria-hidden="true"><TrashIcon /></span><strong>La papelera está vacía</strong></div>
        ) : (
          <ul className="hnt-trash-list">
            {parts.trash.map(p => (
              <li key={p.id}>
                <span className="hnt-trash-icon" aria-hidden="true"><Glyph icon={p.icon} fallback={<PageIcon />} /></span>
                <span className="hnt-trash-title">{p.title || 'Sin título'}<small>Movida {relTime(p.updated)}</small></span>
                <button type="button" className="hnt-btn" onClick={() => void restoreFromTrash(p.id)}><RestoreIcon /> Restaurar</button>
                <FilePill name={p.title || 'Sin título'} deleteLabel="Eliminar para siempre" onDelete={() => purge(p.id)} onGone={() => {}} />
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  } else if (view.kind === 'page') {
    main = pageLoading || !current || current.id !== view.id ? (
      <div className="hnt-page"><div className="hnt-page-inner"><Skeleton lines={1} className="hnt-title-skel" /><Skeleton lines={6} /></div></div>
    ) : (
      <PageView page={current} pages={pages ?? []} videoTool={!!tools?.video} container={rootEl} onChange={edit}
        onOpenPage={id => void openPage(id)} onCreateSubpage={() => create(current.id)} onRemoveCode={removeCode} onNotice={toast} />
    );
  } else {
    main = <Home pages={pages ? parts.live : null} loading={status !== 'ready'} tools={tools} onOpen={id => void openPage(id)} onNew={() => void createAndOpen()} onImport={() => importInput.current?.click()} />;
  }

  const node = (
    <div ref={rootRef} className={`hnt-root ${sideOpen ? 'side-open' : 'side-closed'}`} role="dialog" aria-modal="true" aria-label="Notas" id="d5NotesTool">
      {status === 'ready' ? (
        <Sidebar pages={parts.live} trashCount={parts.trash.length} view={view} open={sideOpen} onClose={() => setSideOpen(false)}
          onOpen={id => void openPage(id)} onHome={() => void goHome()} onTrash={() => void goTrash()} onSearch={() => setSearchOpen(true)} onNew={parent => void createAndOpen(parent)} />
      ) : null}
      <div className="hnt-main">
        <header className="hnt-top">
          {!sideOpen && status === 'ready' ? <button type="button" className="hnt-icon-btn" onClick={() => setSideOpen(true)} aria-label="Abrir la barra lateral" title="Barra lateral (Ctrl+\)"><MenuIcon /></button> : null}
          <nav className="hnt-crumbs" aria-label="Ruta">
            <span className="hnt-crumbs-brand"><NotionLogo className="hnt-brand-logo" /> <span>Notas</span></span>
            {view.kind === 'trash' ? <><span aria-hidden="true">/</span><span>Papelera</span></> : null}
            {crumbs.map((c, i) => (
              <React.Fragment key={c.id}>
                <span aria-hidden="true">/</span>
                {i === crumbs.length - 1 ? <span aria-current="page" className="hnt-crumbs-current">{c.icon ? <><Glyph icon={c.icon} />{' '}</> : null}{c.title || 'Sin título'}</span>
                  : <button type="button" onClick={() => void openPage(c.id)}>{c.icon ? <><Glyph icon={c.icon} />{' '}</> : null}{c.title || 'Sin título'}</button>}
              </React.Fragment>
            ))}
          </nav>
          <div className="hnt-top-end">
            {view.kind === 'page' && current ? (
              <span className={`hnt-save is-${save.state}`} role="status" aria-live="polite" title={save.message}>
                {save.state === 'saving' ? <span className="hnt-dots-mini" aria-hidden="true"><i /><i /><i /></span> : null}{saveLabel}
              </span>
            ) : null}
            <span className="hnt-private" title="Cifrado con una llave propia de tu cuenta. Nadie más puede abrirlas."><LockIcon /> Solo tú</span>
            {status === 'ready' ? <button type="button" className="hnt-icon-btn" onClick={() => setSearchOpen(true)} aria-label="Buscar (Ctrl+K)" title="Buscar · Ctrl+K"><SearchIcon /></button> : null}
            {view.kind === 'page' && current && current.kind !== 'codes' ? (
              <>
                <button type="button" className="hnt-icon-btn" aria-pressed={!!current.favorite} aria-label={current.favorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                  title="Favorito" onClick={() => edit({ ...current, favorite: !current.favorite })}><StarIcon filled={!!current.favorite} /></button>
                <button type="button" className="hnt-icon-btn" aria-pressed={historyOpen} aria-label="Historial" title="Historial" onClick={() => setHistoryOpen(o => !o)}><ClockIcon /></button>
              </>
            ) : null}
            {view.kind === 'page' && current?.kind === 'codes' ? <button type="button" className="hnt-icon-btn" aria-pressed={historyOpen} aria-label="Historial" title="Historial" onClick={() => setHistoryOpen(o => !o)}><ClockIcon /></button> : null}
            {status === 'ready' ? <button type="button" className="hnt-icon-btn" aria-label="Más opciones" aria-haspopup="menu" onClick={e => setMore(anchorOf(e.currentTarget))}><MoreIcon /></button> : null}
            <button type="button" className="hnt-icon-btn hnt-close" onClick={() => void close()} disabled={closing} aria-label="Cerrar Notas" title="Cerrar"><CloseIcon /></button>
          </div>
        </header>
        {save.state === 'error' && save.message ? <div className="hnt-banner" role="alert">{save.message}</div> : null}
        <div className="hnt-scroll">{main}</div>
        {job ? <div className="hnt-job"><StepsPill steps={job.steps} startedAt={job.started} label="Exportando" /><button type="button" className="hnt-icon-btn" aria-label="Cerrar aviso" onClick={() => setJob(null)}><CloseIcon /></button></div> : null}
      </div>
      {historyOpen && current ? (
        <History page={current} pages={pages ?? []} container={rootEl} onClose={() => setHistoryOpen(false)}
          onRestored={p => { pending.current = null; setCurrent(p); setPages(list => (list ? upsert(list, summaryOf(p)) : list)); setSave({ state: 'saved', at: Date.now() }); toast('Versión restaurada.'); }}
          onRolledBack={() => { pending.current = null; setHistoryOpen(false); toast('Todo el espacio volvió a ese momento.'); void load().then(() => current && openPage(current.id)); }} />
      ) : null}
      {more ? (
        <Popover anchor={more} onClose={() => setMore(null)} label="Más opciones" container={rootEl}>
          <div className="hnt-menu" role="menu">
            {view.kind === 'page' && current && current.kind !== 'codes' ? (
              <>
                <div className="hnt-menu-label">Tipo de letra</div>
                <div className="hnt-fonts" role="radiogroup" aria-label="Tipo de letra">
                  {([['', 'Predeterminada', 'is-default'], ['serif', 'Serif', 'is-serif'], ['mono', 'Mono', 'is-mono']] as const).map(([f, label, cls]) => (
                    <button key={f || 'default'} type="button" role="radio" aria-checked={(current.font ?? '') === f} className={cls}
                      onClick={() => edit({ ...current, font: f })}><span className="hnt-fonts-ag" aria-hidden="true">Ag</span><span>{label}</span></button>
                  ))}
                </div>
                <div className="hnt-menu-sep" role="separator" />
                <button type="button" role="menuitemcheckbox" aria-checked={!!current.small} onClick={() => edit({ ...current, small: !current.small })}><SmallTextIcon /> <span className="hnt-menu-label-text">Texto pequeño</span></button>
                <button type="button" role="menuitemcheckbox" aria-checked={!!current.fullWidth} onClick={() => edit({ ...current, fullWidth: !current.fullWidth })}><ExpandIcon /> <span className="hnt-menu-label-text">Ancho completo</span></button>
                <button type="button" role="menuitemcheckbox" aria-checked={!!current.locked} onClick={() => { edit({ ...current, locked: !current.locked }); setMore(null); }}>
                  {current.locked ? <UnlockIcon /> : <LockIcon />} <span className="hnt-menu-label-text">{current.locked ? 'Desbloquear página' : 'Bloquear página'}</span>
                </button>
                <div className="hnt-menu-sep" role="separator" />
                <button type="button" role="menuitem" onClick={() => { setMore(null); void duplicateCurrent(); }}><DuplicateIcon /> <span className="hnt-menu-label-text">Duplicar página</span></button>
                <button type="button" role="menuitem" onClick={() => { setMore(null); void createAndOpen(current.id); }}><PageIcon /> <span className="hnt-menu-label-text">Nueva subpágina</span></button>
              </>
            ) : null}
            <button type="button" role="menuitem" onClick={() => { setMore(null); importInput.current?.click(); }}><UploadIcon /> <span className="hnt-menu-label-text">Importar Markdown</span></button>
            <button type="button" role="menuitem" onClick={() => void exportAll()} disabled={!tools?.export}><DownloadIcon /> <span className="hnt-menu-label-text">Exportar todo (.zip)</span></button>
            {view.kind === 'page' && current && current.kind !== 'codes' ? (
              <>
                <div className="hnt-menu-sep" role="separator" />
                <button type="button" role="menuitem" className="is-danger" onClick={() => { setMore(null); void trash(current.id); }}><TrashIcon /> <span className="hnt-menu-label-text">Mover a la papelera</span></button>
              </>
            ) : null}
          </div>
        </Popover>
      ) : null}
      {searchOpen && pages ? <SearchPalette pages={parts.live} container={rootEl} onOpen={id => void openPage(id)} onClose={() => setSearchOpen(false)} /> : null}
      <input ref={importInput} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden onChange={e => { void importFile(e.target.files?.[0]); e.target.value = ''; }} />
      <div className="hnt-toasts" aria-live="polite">{toasts.map(t => <div key={t.id} className="hnt-toast">{t.text}</div>)}</div>
    </div>
  );
  return createPortal(node, document.body);
}
