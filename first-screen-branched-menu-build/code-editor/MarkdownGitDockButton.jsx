// GitDock en la barra de Markdown (docs/GITDOCK.md): el botón abre directamente la ventana completa (code-editor/gitdock/), con todo lo
// de gitdock sin gitdock.exe: subir el .md abierto, bóveda, sello, búsqueda, skills, contexto, resumen y conectar la app de escritorio.
import React from 'react';
import MarkdownGitDockIcon from './MarkdownGitDockIcon';
import GitDockWindow from './gitdock/GitDockWindow';

export { gitdockTitle } from './gitdock/shared';

export default function MarkdownGitDockButton({ dark, getCurrent, onOpen, onToast, renderMarkdown }) {
  const anchor = React.useRef(null), [open, setOpen] = React.useState(false);
  const close = React.useCallback(() => { anchor.current?.focus(); setOpen(false); requestAnimationFrame(() => anchor.current?.focus()); }, []);
  return <>
    <button type="button" ref={anchor} className={`hce-md-btn hce-md-btn--gitdock${open ? ' is-on' : ''}`} data-md="gitdock" aria-label="GitDock: sincronizar con gitdock.exe"
      title="GitDock: tus .md, skills y memoria para agentes" aria-haspopup="dialog" aria-expanded={open} onMouseDown={e => e.preventDefault()} onClick={() => setOpen(v => !v)}>
      <MarkdownGitDockIcon />
    </button>
    {open && <GitDockWindow dark={dark} getCurrent={getCurrent} onOpen={onOpen} onToast={onToast} renderMarkdown={renderMarkdown} onClose={close} />}
  </>;
}
