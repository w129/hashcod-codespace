import React, { useCallback, useEffect, useRef, useState } from 'react';

// Usuarios > Invitaciones: the live, single-use invitation to hand a new user so they can create their
// own account (AuthScreen's "Crear cuenta" tab). No button — the panel polls POST /api/platform-auth
// {action:'pq-invite'} (admin-gated like every other /api/admin/* action here) on a timer and shows
// whatever the server says is "the current one": the same invitation until it gets used or 10 minutes
// pass, whichever comes first, then the server mints a fresh one on the next poll. The file itself is an
// ordinary `hashcod_pq_key` public-key envelope — DIKTATCART mints a key pair, keeps nothing, hands out
// the public half.

const POLL_MS = 10000;

function download(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function mmss(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function InvitationsView() {
  const [state, setState] = useState({ status: 'loading', invitation: null, fingerprint: '', expiresAt: 0, error: '' });
  const [now, setNow] = useState(Date.now());
  const timer = useRef(null);

  const poll = useCallback(async () => {
    try {
      const response = await fetch('/api/platform-auth', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'pq-invite' }) });
      const data = await response.json().catch(() => ({}));
      if (response.status === 403) { window.location.assign('/'); return; }
      if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo leer la invitación.');
      const fp = data.invitation?.hashcod_pq_key?.fingerprints?.sha256 || '';
      setState({ status: 'ok', invitation: data.invitation, fingerprint: fp, expiresAt: (data.expiresAt || 0) * 1000, error: '' });
    } catch (e) { setState(s => ({ ...s, status: 'error', error: e?.message || 'No se pudo leer la invitación.' })); }
  }, []);

  useEffect(() => {
    poll();
    timer.current = setInterval(poll, POLL_MS);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(timer.current); clearInterval(tick); };
  }, [poll]);

  // Once the displayed countdown hits zero, poll immediately instead of waiting for the next tick so the
  // screen never sits on an expired invitation.
  useEffect(() => {
    if (state.status === 'ok' && state.expiresAt && now >= state.expiresAt) poll();
  }, [now, state.status, state.expiresAt, poll]);

  const remaining = state.expiresAt ? (state.expiresAt - now) / 1000 : 0;
  const filename = state.fingerprint ? `hashcod-invitacion-${state.fingerprint.slice(0, 12)}.json` : 'hashcod-invitacion.json';

  return <section className="hadm-card" aria-labelledby="hadm-invitations-title">
    <header className="hadm-card-head">
      <h2 id="hadm-invitations-title">Invitaciones</h2>
      {state.status === 'ok' && <span className="hadm-invite-countdown">Cambia en {mmss(remaining)}</span>}
    </header>
    <p className="hadm-note">Esta es la invitación vigente: un archivo .json (clave pública Dilithium5/ML-DSA-87) de un solo uso. Entrégaselo a la persona invitada para que lo suba en «Crear cuenta». En cuanto alguien la use, o pasen 10 minutos, aparece una nueva automáticamente.</p>
    {state.status === 'loading' && <p className="hadm-note">Generando…</p>}
    {state.status === 'error' && <p className="hadm-error-text" role="alert">{state.error}</p>}
    {state.status === 'ok' && <div className="hadm-invite-current">
      <code>{state.fingerprint}</code>
      <button type="button" className="hadm-btn" onClick={() => download(state.invitation, filename)}>Descargar</button>
    </div>}
  </section>;
}
