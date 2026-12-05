// GitDock en la barra de Markdown (docs/GITDOCK.md): Hashcod habla el protocolo HTTPS + WSS de gitdock, así que gitdock.exe se
// sincroniza con la bóveda de tu cuenta. Desde esta ventanita: subir el .md abierto, abrir en el editor lo que gitdock subió, borrar,
// y crear o revocar el token que usa gitdock.exe (se muestra una sola vez, con los comandos listos para PowerShell).
// Acabado adaptado de los paneles de Watermelon UI (cabecera con estado en vivo, secciones con título pequeño, listas con acciones
// al pasar) y de los estados vacío/cargando/error de Beautiful UI, con los tokens .hce-* del editor, modo oscuro y «reducir movimiento».
import React from 'react';
import Popover from './Popover';
import MarkdownGitDockIcon from './MarkdownGitDockIcon';
import { call } from './gitdock/api.mjs';
import { ago, kb } from './gitdock/shared';
import Connect from './gitdock/Connect';
import GitDockWindow from './gitdock/GitDockWindow';

/** El título del recurso: «name:» de la cabecera YAML, o el primer título del documento, o el nombre del archivo. */
export function gitdockTitle(name, doc) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(doc || '');
  const fromFront = front && /^(?:name|title):\s*["']?(.+?)["']?\s*$/mi.exec(front[1]);
  const heading = /^#{1,3}\s+(.+?)\s*#*\s*$/m.exec((doc || '').replace(/^---\r?\n[\s\S]*?\r?\n---/, ''));
  return (fromFront?.[1] || heading?.[1] || String(name || '').replace(/^.*\//, '').replace(/\.(md|markdown)$/i, '') || 'Documento').slice(0, 200);
}

function Panel({ getCurrent, onOpen, onToast }) {
  const [state, setState] = React.useState({ status: 'loading' });
  const [busy, setBusy] = React.useState('');           // acción en curso: 'push' | 'token' | 'open:<id>' | 'del:<id>' | 'revoke:<id>'
  const [confirm, setConfirm] = React.useState('');     // id del recurso que pide confirmar el borrado
  const [pushed, setPushed] = React.useState(null);
  const [note, setNote] = React.useState('');           // error de una acción (el panel sigue)
  const live = React.useRef(true), root = React.useRef(null);
  React.useEffect(() => () => { live.current = false; }, []);
  React.useEffect(() => { if (confirm) root.current?.querySelector(`[data-id="${confirm}"] .hgd-btn--danger`)?.focus(); }, [confirm]);

  const load = React.useCallback(async (quiet) => {
    try { const d = await call(); if (live.current) setState({ status: 'ready', data: d }); }
    catch (e) { if (live.current && !quiet) setState({ status: 'error', error: e.message, code: e.code }); }
  }, []);
  React.useEffect(() => {
    load(false);
    // lo que gitdock.exe sube aparece aquí sin cerrar la ventanita
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, 10000);
    return () => clearInterval(t);
  }, [load]);

  const act = async (key, body, after) => {
    setBusy(key); setNote('');
    try { const d = await call(body); if (!live.current) return; setState({ status: 'ready', data: d }); after?.(d); }
    catch (e) { if (live.current) setNote(e.message); }
    finally {
      if (live.current) setBusy('');
      // si el botón pulsado desapareció (revocar, borrar), el foco vuelve a la ventanita: así Esc y Tab siguen funcionando
      requestAnimationFrame(() => { const el = root.current; if (el && el.isConnected && !el.contains(document.activeElement)) el.querySelector('button:not(:disabled), input')?.focus(); });
    }
  };

  if (state.status === 'loading') return <div className="hgd-body" aria-busy="true">
    <span className="hgd-sr" role="status">Cargando tu bóveda de GitDock…</span>
    {[0, 1, 2].map(i => <span key={i} className="hgd-skel" style={{ width: `${88 - i * 18}%` }} aria-hidden="true" />)}
  </div>;
  if (state.status === 'error') return <div className="hgd-body hgd-empty" role="alert">
    <b>{state.code === 'login' ? 'Necesitas tu cuenta' : 'No se pudo abrir GitDock'}</b>
    <p>{state.error}</p>
    {state.code !== 'login' && <button type="button" className="hgd-btn" onClick={() => { setState({ status: 'loading' }); load(false); }}>Reintentar</button>}
  </div>;

  const d = state.data, cur = getCurrent();

  return <div className="hgd-body" ref={root}>
    {note && <p className="hgd-note" role="alert">{note}</p>}

    <section className="hgd-sec" aria-labelledby="hgd-s1">
      <h3 id="hgd-s1">Este archivo</h3>
      <div className="hgd-file">
        <span className="hgd-file-name" title={cur.name}>{cur.name}</span>
        <button type="button" className="hgd-btn hgd-btn--primary" data-gitdock="push" disabled={Boolean(busy)} aria-busy={busy === 'push'}
          onClick={() => act('push', { action: 'push', name: cur.name, title: gitdockTitle(cur.name, cur.doc), body: cur.doc }, r => { setPushed({ ...r.pushed, file: cur.name }); onToast?.(`Subido a GitDock como «${r.pushed.id}».`); })}>
          {busy === 'push' ? 'Subiendo…' : 'Subir a GitDock'}
        </button>
      </div>
      {pushed?.file === cur.name && <p className="hgd-ok" role="status">Subido como <code>{pushed.id}</code> · sha256 <code>{pushed.sha256.slice(0, 10)}</code> · gitdock.exe lo baja en su próxima sincronización.</p>}
    </section>

    <section className="hgd-sec" aria-labelledby="hgd-s2">
      <h3 id="hgd-s2">En tu bóveda <span className="hgd-count">{d.resources.length}</span></h3>
      {d.resources.length === 0
        ? <p className="hgd-empty-line">Aún no hay nada. Sube este archivo o sincroniza desde gitdock.exe.</p>
        : <ul className="hgd-list" data-gitdock="resources">
          {d.resources.map(r => <li key={r.id} className="hgd-item" data-id={r.id}>
            <span className="hgd-item-main"><b title={r.title}>{r.title}</b><small>{r.id} · {kb(r.bytes)} · {ago(r.updated_at)}</small></span>
            {confirm === r.id
              ? <span className="hgd-item-actions">
                <button type="button" className="hgd-btn hgd-btn--danger" disabled={Boolean(busy)} onClick={() => act('del:' + r.id, { action: 'delete', id: r.id }, () => { setConfirm(''); onToast?.(`Borrado de GitDock: «${r.title}».`); })}>{busy === 'del:' + r.id ? 'Borrando…' : '¿Borrar?'}</button>
                <button type="button" className="hgd-btn hgd-btn--ghost" onClick={e => { const li = e.currentTarget.closest('li'); setConfirm(''); requestAnimationFrame(() => li?.querySelector('[data-gitdock="open"]')?.focus()); }}>No</button>
              </span>
              : <span className="hgd-item-actions">
                <button type="button" className="hgd-btn" data-gitdock="open" disabled={Boolean(busy)} aria-busy={busy === 'open:' + r.id}
                  onClick={() => act('open:' + r.id, { action: 'pull', id: r.id }, x => { if (onOpen?.(x.resource.id + '.md', x.resource.body)) onToast?.(`Abierto desde GitDock: «${x.resource.title}».`); })}>
                  {busy === 'open:' + r.id ? 'Abriendo…' : 'Abrir'}
                </button>
                <button type="button" className="hgd-btn hgd-btn--ghost hgd-btn--icon" aria-label={`Borrar «${r.title}» de GitDock`} title="Borrar de GitDock" disabled={Boolean(busy)} onClick={() => setConfirm(r.id)}>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12.5A1.5 1.5 0 0 0 8.5 21h7a1.5 1.5 0 0 0 1.5-1.5L18 7M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7" /></svg>
                </button>
              </span>}
          </li>)}
        </ul>}
    </section>

    <Connect d={d} busy={busy} act={act} onToast={onToast} />
  </div>;
}

export default function MarkdownGitDockButton({ dark, getCurrent, onOpen, onToast, renderMarkdown }) {
  const anchor = React.useRef(null), [open, setOpen] = React.useState(false), [win, setWin] = React.useState(false);
  const close = React.useCallback(focus => { setOpen(false); if (focus) anchor.current?.focus(); }, []);
  const closeWin = React.useCallback(() => { setWin(false); requestAnimationFrame(() => anchor.current?.focus()); }, []);
  return <>
    <button type="button" ref={anchor} className={`hce-md-btn hce-md-btn--gitdock${open || win ? ' is-on' : ''}`} data-md="gitdock" aria-label="GitDock: sincronizar con gitdock.exe"
      title="GitDock: subir y abrir tus .md con gitdock.exe" aria-haspopup="dialog" aria-expanded={open} onMouseDown={e => e.preventDefault()} onClick={() => setOpen(v => !v)}>
      <MarkdownGitDockIcon />
    </button>
    {open && <Popover anchor={anchor} dark={dark} width={372} label="GitDock" role="dialog" className="hgd-popover" onClose={close} keepTab focusFirst="button, input">
      {/* El título es solo el icono (pedido del dueño): sin nombre a la vista. */}
      <header className="hgd-head">
        <span className="hgd-logo" aria-hidden="true"><MarkdownGitDockIcon size={18} /></span>
        <span className="hgd-live" title="Conexión HTTPS + WSS">HTTPS · WSS</span>
        <button type="button" className="hgd-btn hgd-expand" data-gitdock="expand" onClick={() => { setOpen(false); setWin(true); }}>
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /></svg>
          Abrir completo</button>
      </header>
      <Panel getCurrent={getCurrent} onOpen={onOpen} onToast={onToast} />
    </Popover>}
    {win && <GitDockWindow dark={dark} getCurrent={getCurrent} onOpen={onOpen} onToast={onToast} renderMarkdown={renderMarkdown} onClose={closeWin} />}
  </>;
}
