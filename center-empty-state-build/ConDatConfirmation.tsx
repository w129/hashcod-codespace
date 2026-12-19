import { useEffect, useRef } from 'react';
import './condat-confirmation.css';

export default function ConDatConfirmation({ data, onConfirm, onCancel }) {
  const panel = useRef(null), cancel = useRef(null);
  useEffect(() => { cancel.current?.focus(); }, []);
  useEffect(() => { if (data.verifying) cancel.current?.focus(); }, [data.verifying]);
  function keyboard(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel(); }
    if (event.key !== 'Tab') return;
    const buttons = panel.current.querySelectorAll('button:not(:disabled)');
    if (!buttons.length) return;
    if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons[buttons.length - 1].focus(); }
    else if (!event.shiftKey && document.activeElement === buttons[buttons.length - 1]) { event.preventDefault(); buttons[0].focus(); }
  }
  return <div className="hcc-replace-overlay" onMouseDown={event => event.stopPropagation()}>
    <section className="hcc-replace" data-hashcod-command-confirmation={!data.archive || undefined} data-command-archive-confirmation={data.archive || undefined} ref={panel} role="alertdialog" aria-modal="true" aria-labelledby="hcc-replace-title" aria-describedby="hcc-replace-description" onKeyDown={keyboard}>
      <h2 id="hcc-replace-title">{data.archive ? 'Restaurar copia del espacio de trabajo' : `Reemplazar código de ${data.label}`}</h2>
      <p id="hcc-replace-description">{data.archive ? `${data.count} bloques en la copia · ${data.changed} con cambios respecto al editor. Se sustituirá el contenido de esos destinos; los demás se conservan. No se ejecutará código.` : data.batch ? `${data.count} bloque(s) contienen cambios propios. La confirmación aplica el lote completo; cancelar conserva todos los borradores.` : 'Este bloque contiene cambios propios. Reemplázalos por el siguiente código solo si quieres descartar su borrador actual.'}</p>
      <pre aria-label="Código que se importará" data-webmcp-private={data.archive || undefined}>{data.code.slice(0, 2000)}{data.code.length > 2000 ? '\n… Vista parcial; se importará el código completo.' : ''}</pre>
      <div data-webmcp-control={data.archive || undefined}><button type="button" ref={cancel} onClick={onCancel}>Conservar borrador</button><button type="button" className="hcc-replace-accept" disabled={data.verifying} onClick={onConfirm}>{data.verifying ? 'Comprobando sesión…' : data.archive ? 'Restaurar copia' : 'Reemplazar código'}</button></div>
    </section>
  </div>;
}


