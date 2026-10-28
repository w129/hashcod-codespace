import React, { useState } from 'react';

// Usuarios > Invitaciones: a one-click, one-use key file to hand to a new user so they can create their
// own account (AuthScreen's "Crear cuenta" tab). Issued via POST /api/platform-auth {action:'pq-invite'}
// (admin-gated the same way every other /api/admin/* action here is); the file itself is an ordinary
// `hashcod_pq_key` public-key envelope — DIKTATCART mints a key pair, keeps nothing, hands out the public half.

function download(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export default function InvitationsView() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [issued, setIssued] = useState([]); // most recent first, this session only

  async function issue() {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/platform-auth', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'pq-invite' }) });
      const data = await response.json().catch(() => ({}));
      if (response.status === 403) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo generar la invitación.');
      const fp = data.invitation?.hashcod_pq_key?.fingerprints?.sha256 || '';
      const filename = `hashcod-invitacion-${fp.slice(0, 12)}.json`;
      setIssued(list => [{ file: data.invitation, filename, fingerprint: fp, at: Date.now() }, ...list]);
      download(data.invitation, filename);
    } catch (e) { setError(e?.message || 'No se pudo generar la invitación.'); }
    finally { setBusy(false); }
  }

  return <section className="hadm-card" aria-labelledby="hadm-invitations-title">
    <header className="hadm-card-head">
      <h2 id="hadm-invitations-title">Invitaciones</h2>
      <button type="button" className="hadm-btn" disabled={busy} onClick={issue}>{busy ? 'Generando…' : 'Generar invitación'}</button>
    </header>
    <p className="hadm-note">Cada invitación es un archivo .json (clave pública Dilithium5/ML-DSA-87) de un solo uso. Entrégaselo a la persona invitada para que lo suba en «Crear cuenta»; al usarse, se invalida.</p>
    {error && <p className="hadm-error-text" role="alert">{error}</p>}
    {issued.length > 0 && <ul className="hadm-invite-list">
      {issued.map(item => <li key={item.fingerprint + item.at}>
        <code>{item.fingerprint.slice(0, 16)}…</code>
        <span>{new Date(item.at).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}</span>
        <button type="button" className="hadm-btn" onClick={() => download(item.file, item.filename)}>Descargar de nuevo</button>
      </li>)}
    </ul>}
  </section>;
}
