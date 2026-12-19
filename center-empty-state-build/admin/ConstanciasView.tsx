import React from 'react';
import SealTool from '../SealTool';

// Negocio > Constancias. Sealing and fabrication of constancias live only here: each one is destined to the
// account typed by the administrator and then shows up, approved, in that account's "Mis constancias".
// /api/constancia/{status,seal,list,file,revoke,assign} refuse anyone without the administrator credential.
// La emisión con códigos del certificado (QR, código de texto y Code 128) se hace en OpencriptG › PSOT (opencriptg-web/src/psot.ts),
// que emite contra el mismo /api/constancia/seal: este aviso lleva allí. El formulario de abajo sigue disponible (sin códigos).
export default function ConstanciasView() {
  return <div className="hadm-grid hadm-tokenization hadm-constancias">
    <a className="hadm-psot-cta" href="/hashcod-admin#opencriptg-psot">
      <span className="hadm-psot-cta-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" /><path d="M7 8v8M10 8v8M13 8v8M17 8v8" /></svg></span>
      <span className="hadm-psot-cta-t"><strong>Emitir con QR, códigos de texto y códigos de barras</strong><small>Se hace en OpencriptG › PSOT: eliges los códigos, los ves en la página 3 del certificado y se firman dentro de la constancia.</small></span>
      <span className="hadm-psot-cta-go">Abrir en OpencriptG →</span>
    </a>
    <SealTool admin />
  </div>;
}
