import React from 'react';
import TokenizationTool, { TokenizationIcon } from '../TokenizationTool';
import { UploadedDocuments } from './ReviewRequestsView';

// Negocio > Solicitudes de tokenización. Lives only here: accounts can send a request from Files but cannot open
// this area, and /api/hashcod-tokenization refuses open/auth/list/update/logout without the administrator
// credential. Nothing is locked for the administrator: the requests open by themselves (the server unlocks them
// with HASHCOD_TOKENIZATION_AREA_KEY) and the files users upload are listed below, openable without their code.
export default function TokenizationRequestsView() {
  return <div className="hadm-grid hadm-tokenization">
    <TokenizationTool admin />
    <UploadedDocuments title="Archivos subidos" titleId="hadm-tok-docs-title" mark={<TokenizationIcon />} className="hadm-tok-docs" />
  </div>;
}
