import React from 'react';
import TokenizationTool from '../TokenizationTool';

// Negocio > Solicitudes de tokenización. The private requests area (contact details, states, certificates)
// lives only here: accounts can send a request from Files but can no longer open this area, and
// /api/hashcod-tokenization refuses auth/list/update/logout without the administrator credential.
export default function TokenizationRequestsView() {
  return <div className="hadm-grid hadm-tokenization"><TokenizationTool admin /></div>;
}
