import React from 'react';
import SealTool from '../SealTool';

// Negocio > Constancias. Sealing and fabrication of constancias live only here: each one is destined to the
// account typed by the administrator and then shows up, approved, in that account's "Mis constancias".
// /api/constancia/{status,seal,list,file,revoke,assign} refuse anyone without the administrator credential.
export default function ConstanciasView() {
  return <div className="hadm-grid hadm-tokenization hadm-constancias"><SealTool admin /></div>;
}
