import React, { useState } from 'react';
import { useTust } from './TustContext';
import HatchShareDialog from './HatchShareDialog';
import TustIcon from './TustIcon';
import './tust.css';

export default function TustTray() {
  const tust = useTust();
  const [open, setOpen] = useState(false);
  return <>
    <div className="tust-tray" role="region" aria-label="Pila Tust">
      <span className="tust-tray-label"><TustIcon /><strong>Tust</strong><span aria-live="polite">{tust.ids.length} {tust.ids.length === 1 ? 'bloque' : 'bloques'}</span></span>
      <span className="tust-tray-actions"><button type="button" disabled={!tust.ids.length || tust.busy} onClick={() => setOpen(true)}>Compartir pila</button><button type="button" className="tust-tray-clear" disabled={!tust.ids.length || tust.busy} onClick={tust.clear}>Vaciar</button></span>
      {tust.notice && <span className="tust-tray-notice" role="status">{tust.notice}</span>}
    </div>
    {open && <HatchShareDialog stackMode onClose={() => setOpen(false)} />}
  </>;
}
