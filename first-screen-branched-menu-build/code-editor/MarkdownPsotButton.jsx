// «Constancia PSOT» en la barra de Markdown (docs/CODE_EDITOR.md), a la derecha de «Exportar como skill (ZIP)»: abre la ventana que
// emite el mismo certificado que OpencriptG › PSOT con el documento abierto como activo (code-editor/psot/PsotWindow.jsx).
import React from 'react';
import MarkdownPsotIcon from './MarkdownPsotIcon';
import PsotWindow from './psot/PsotWindow';

export default function MarkdownPsotButton({ dark, getCurrent, onToast, loadCatalog }) {
  const anchor = React.useRef(null), [open, setOpen] = React.useState(false);
  const close = React.useCallback(() => { anchor.current?.focus(); setOpen(false); requestAnimationFrame(() => anchor.current?.focus()); }, []);
  return <>
    <button type="button" ref={anchor} className={`hce-md-btn${open ? ' is-on' : ''}`} data-md="psot" aria-label="Emitir constancia PSOT"
      title="Emitir constancia PSOT de este documento (el mismo certificado que OpencriptG)" aria-haspopup="dialog" aria-expanded={open}
      onMouseDown={e => e.preventDefault()} onClick={() => setOpen(v => !v)}>
      <MarkdownPsotIcon />
    </button>
    {open && <PsotWindow dark={dark} getCurrent={getCurrent} onToast={onToast} loadCatalog={loadCatalog} onClose={close} />}
  </>;
}
